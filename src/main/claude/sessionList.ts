// The sessions that Claude Code knows on this Mac, by `claude agents --json`, its own list for scripts (code.claude.com/docs/en/agent-view). It
// is only read. Names and folders in it are the user's own and private: they are shown, and never written into a log, an error among them.
import { execFile } from 'node:child_process'
import { mkdir } from 'node:fs/promises'
import { isAbsolute } from 'node:path'
import * as z from 'zod'
import type { ClaudeInfo } from '@shared/ipc'
import { isSessionId } from '@shared/sessionId'
import { buildClaudeEnv } from './args'
import { SESSION_LIST_SINCE } from './capabilities'

export interface ClaudeSession {
  sessionId: string
  cwd: string
  kind: 'interactive' | 'background'
  startedAt: number
  /** Claude wrote it, or the user. */
  name?: string
  /** Only while its process lives. */
  pid?: number
  status?: 'idle' | 'busy' | 'waiting'
  /** Of one in the background: for `claude stop`. */
  id?: string
}

/**
 * `isWhole`: false when there are entries that this version cannot read. `unnamed`: those that say no `sessionId`, as one that has only just begun: nobody can
 * take it up, but where it works is known. `reason`: one or more whole sentences, for a Resume as well as for the list in New ticket.
 * `hasNoList`: there is no Claude Code, or one that is known to be older than its list.
 */
export type SessionList = { ok: true; sessions: ClaudeSession[]; isWhole: boolean; unnamed: Array<Pick<ClaudeSession, 'cwd' | 'pid'>> } | { ok: false; reason: string; hasNoList?: true }

/**
 * An entry: what the app cannot do without, and what it can. A process that is over has neither `pid` nor `status`, and a session that was
 * only just begun may have no `sessionId` yet: that one cannot be taken up, and is no sign of another form.
 */
const entry = z.looseObject({
  cwd: z.string().refine(isAbsolute),
  kind: z.enum(['interactive', 'background']),
  startedAt: z.number().positive().max(8.64e15),
  sessionId: z.string().refine(isSessionId).optional(),
  name: z.string().optional().catch(undefined),
  pid: z.number().int().positive().optional(),
  status: z.enum(['idle', 'busy', 'waiting']).optional().catch(undefined),
  id: z.string().regex(/^[A-Za-z0-9-]{4,64}$/).optional().catch(undefined)
})

export const OTHER_FORM = "Claude Code's list of its sessions has another form than this version of the app knows."
const TOO_OLD = `Claude Code cannot list its sessions before version ${SESSION_LIST_SINCE}.`
const FAILED = 'Claude Code could not list its sessions.'
const TOO_LATE = 'Claude Code did not answer in time.'

/** What the command has printed. */
export function readSessionList(printed: string): SessionList {
  let all: unknown
  try {
    all = JSON.parse(printed)
  } catch {
    return { ok: false, reason: OTHER_FORM }
  }
  if (!Array.isArray(all)) return { ok: false, reason: OTHER_FORM }
  const read = all.map((one) => entry.safeParse(one).data)
  if (all.length > 0 && read.every((e) => e === undefined)) return { ok: false, reason: OTHER_FORM }
  const unnamed: Array<Pick<ClaudeSession, 'cwd' | 'pid'>> = []
  const sessions = read.flatMap((e): ClaudeSession[] => {
    if (e?.sessionId === undefined) {
      if (e) unnamed.push({ cwd: e.cwd, ...(e.pid !== undefined && { pid: e.pid }) })
      return []
    }
    const { sessionId, cwd, kind, startedAt, name, pid, status, id } = e
    return [{ sessionId, cwd, kind, startedAt, ...(name !== undefined && { name }), ...(pid !== undefined && { pid }), ...(status !== undefined && { status }), ...(id !== undefined && { id }) }]
  })
  return { ok: true, sessions, isWhole: !read.includes(undefined), unnamed }
}

export interface SessionListerDeps {
  /** `caps`: null when Claude Code could not say its version. */
  claude(): Promise<Pick<ClaudeInfo, 'binary' | 'caps'>>
  /** A folder of the app: the command looks at the settings of where it runs. */
  cwd: string
  env?: NodeJS.ProcessEnv
}

/** `limitMs`: how long the caller waits, with all that comes before. It never rejects. */
export type ListSessions = (limitMs: number) => Promise<SessionList>

/** The program itself is ended after this. Whoever asks waits as long as he likes. */
const PROGRAM_MS = 10_000
/** Those who ask within this time have one answer: a Resume of several tickets at once is one question. A later one asks anew, as something can have changed. */
const SAME_MS = 500

export function createSessionLister(d: SessionListerDeps): ListSessions {
  async function ask(): Promise<SessionList> {
    const { binary, caps } = await d.claude()
    if (binary === null) return { ok: false, reason: 'Claude Code is not installed.', hasNoList: true }
    if (!caps?.sessionList) return { ok: false, reason: TOO_OLD, ...(caps && { hasNoList: true as const }) }
    await mkdir(d.cwd, { recursive: true, mode: 0o700 })
    const env = buildClaudeEnv(d.env ?? process.env, { token: '' })
    delete env['TD_TOKEN']
    return new Promise((resolve) => {
      // A time limit ends this one process, and nothing that Claude Code itself may have started for it.
      const child = execFile(binary, ['agents', '--json'], { cwd: d.cwd, env, timeout: PROGRAM_MS, killSignal: 'SIGKILL', maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => {
        if (!err) return resolve(readSessionList(stdout))
        // What it printed is not passed on.
        resolve({ ok: false, reason: err.killed ? TOO_LATE : FAILED })
      })
      // It is asked nothing.
      child.stdin?.end()
    })
  }
  let last: { at: number; answer: Promise<SessionList> } | undefined
  function shared(): Promise<SessionList> {
    const at = performance.now()
    if (last && at - last.at < SAME_MS) return last.answer
    const mine = { at, answer: ask().catch((): SessionList => ({ ok: false, reason: FAILED })) }
    last = mine
    // Only while it runs: what was said is not kept.
    void mine.answer.then(() => last === mine && (last = undefined))
    return mine.answer
  }
  return async (limitMs) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<SessionList>((resolve) => (timer = setTimeout(() => resolve({ ok: false, reason: TOO_LATE }), limitMs)))
    return Promise.race([shared(), late]).finally(() => clearTimeout(timer))
  }
}
