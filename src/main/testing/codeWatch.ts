// Looks at the code when a check begins and when it is over, so that a run can be said to belong to some code. Claude Code waits for
// the look before a check, and only for that one, and never for long.
import type { TdEvent } from '@shared/events'
import { isCheck, startsUnknownScript } from '@shared/testing/command'
import type { CodeLook } from '@shared/testing/look'
import type { Ticket } from '@shared/ticket'
import { fingerprint, type Fingerprint } from './fingerprint'
import { readStart, type PlaceDeps } from './place'

/** The longest that a look before a check may take, from when it begins. On 50,000 files one took 0.5 s. */
export const BEFORE_LIMIT_MS = 800
/** The longest that a check of Claude waits in all, also when the looks of other checks are before it. The server and the hook wait longer. */
export const WAIT_LIMIT_MS = 2000
/** With less time than this no look is begun. */
const LEAST_MS = 20
const LIMIT_MS = 10_000
/** Checks whose end never came are forgotten in the end. */
const MAX_PENDING = 200

type ToolStart = Extract<TdEvent, { kind: 'tool-start' }>
type ToolEnd = Extract<TdEvent, { kind: 'tool-end' }>

export interface CodeWatchDeps {
  ticket(id: string): Promise<Pick<Ticket, 'worktreePath' | 'takenOver'> | undefined>
  append(ticketId: string, e: TdEvent): Promise<void>
  now(): number
  /**
   * Whether Claude Code tells of a call that failed. Without that hook nobody knows what it says after a check that went wrong, so
   * the app does not look at the code then, and nothing can pass. Absent: yes.
   */
  tellsFailures?(): Promise<boolean>
  /** Defaults to git. Tests pass fakes. */
  fingerprint?(folder: string, limitMs: number): Promise<Fingerprint>
  beforeLimitMs?: number
  waitLimitMs?: number
  /** Defaults to the disk and git. Tests pass fakes. */
  places?: Partial<PlaceDeps>
  onError?(err: unknown): void
}

export interface CodeWatch {
  /** Resolves when the check may begin: at once for every other call, and after the limit at the latest. Never rejects. `cwd`: where it runs. */
  starts(ticketId: string, e: ToolStart, cwd: string | undefined): Promise<void>
  /** The end as it is to be written down. What the look finds is written after it. */
  ends(ticketId: string, e: ToolEnd): { event: ToolEnd; look(): Promise<void> }
  /** The code as it is now: a look that begins after this call. Never rejects. */
  look(ticketId: string): Promise<CodeLook>
}

const wait = (ms: number): Promise<{ problem: 'slow' }> => new Promise((r) => setTimeout(() => r({ problem: 'slow' }), ms).unref())

export function createCodeWatch(deps: CodeWatchDeps): CodeWatch {
  const measure = deps.fingerprint ?? fingerprint
  const limit = deps.beforeLimitMs ?? BEFORE_LIMIT_MS
  const waitLimit = deps.waitLimitMs ?? WAIT_LIMIT_MS
  const fail = deps.onError ?? ((err: unknown) => console.error('A look at the code was not written down', err))
  /** Per folder, the look that runs and the one that waits for it. Two at once would only make both slower. */
  const running = new Map<string, Promise<CodeLook>>()
  const waiting = new Map<string, Promise<CodeLook>>()
  /** The checks that run, by ticket and call. `isSeen`: the app sees the code that they look at. */
  const pending = new Map<string, { command: string; isSeen: boolean }>()

  function begin(folder: string, limitMs: number): Promise<CodeLook> {
    const at = deps.now()
    const look = measure(folder, limitMs)
      .catch((): Fingerprint => ({ problem: 'failed' }))
      .then((f): CodeLook => ({ at, ...f }))
      .finally(() => {
        if (running.get(folder) === look) running.delete(folder)
      })
    running.set(folder, look)
    return look
  }
  function lookAfterNow(folder: string): Promise<CodeLook> {
    const current = running.get(folder)
    if (!current) return begin(folder, LIMIT_MS)
    const known = waiting.get(folder)
    if (known) return known
    const next = current.then(() => {
      waiting.delete(folder)
      return begin(folder, LIMIT_MS)
    })
    waiting.set(folder, next)
    return next
  }
  /** None where git could not look at the code. */
  const folderOf = async (ticketId: string): Promise<string | undefined> => {
    const t = await deps.ticket(ticketId).catch(() => undefined)
    return t?.takenOver?.place === 'none' && t.worktreePath === t.takenOver.folder ? undefined : t?.worktreePath
  }

  /** The looks before checks go one after the other: many at once made each other so slow that none was in time. */
  let turn: Promise<unknown> = Promise.resolve()
  function lookBefore(folder: string, until: number): Promise<CodeLook | undefined> {
    const next = turn.then(async (): Promise<CodeLook | undefined> => {
      const left = Math.min(limit, until - performance.now())
      if (left < LEAST_MS) return undefined
      const at = deps.now()
      // One that began a little earlier will do: what is edited since then is seen by the look after the check.
      return Promise.race([running.get(folder) ?? begin(folder, left), wait(left).then((slow) => ({ at, ...slow }))])
    })
    turn = next.catch(() => undefined)
    return next
  }

  /** A script with any name can run tests. Then the log says so, and nothing more: such a run is one that nobody can tell. */
  async function noteTests(ticketId: string, e: ToolStart, cwd: string | undefined, command: string): Promise<void> {
    const folder = await folderOf(ticketId)
    if (folder === undefined) return
    const { isTest, dir } = await readStart(folder, cwd, command, deps.places)
    if (isTest) await deps.append(ticketId, { kind: 'code-seen', at: deps.now(), sessionId: e.sessionId, toolUseId: e.toolUseId, when: 'start', isTest, doubt: 'unknown', ...(dir !== undefined && { dir }) })
  }

  return {
    async starts(ticketId, e, cwd) {
      const command = e.input['command']
      if (e.tool !== 'Bash' || typeof command !== 'string') return
      if (!isCheck(command)) {
        // It holds nothing: what is read of a script here can also be written down later.
        if (startsUnknownScript(command)) void noteTests(ticketId, e, cwd, command).catch(fail)
        return
      }
      for (const old of pending.keys()) if (pending.size >= MAX_PENDING) pending.delete(old)
      const check = { command, isSeen: true }
      pending.set(`${ticketId} ${e.toolUseId}`, check)
      const until = performance.now() + waitLimit
      // What comes after the limit is of no use: the check has begun by then, and may have changed the code.
      let isLate = false
      const work = async (): Promise<void> => {
        if ((await deps.tellsFailures?.()) === false) return
        const folder = await folderOf(ticketId)
        if (folder === undefined) return
        const facts = await readStart(folder, cwd, command, deps.places)
        // No look where it would say nothing of the code that is checked.
        check.isSeen = facts.dir !== undefined && (facts.doubt === undefined || facts.script === 'doubted')
        const look = check.isSeen && !isLate ? await lookBefore(folder, until) : undefined
        if (isLate) return
        await deps.append(ticketId, { kind: 'code-seen', at: deps.now(), sessionId: e.sessionId, toolUseId: e.toolUseId, when: 'start', ...(look?.tree !== undefined && { tree: look.tree }), ...facts, ...(look?.problem === 'big' && { doubt: 'big' }) })
      }
      try {
        await Promise.race([work(), wait(waitLimit).then(() => void (isLate = true))])
      } catch (err) {
        fail(err)
      }
    },

    ends(ticketId, e) {
      const { command, ...event } = e
      const key = `${ticketId} ${e.toolUseId}`
      const began = pending.get(key)
      pending.delete(key)
      if (began === undefined) return { event, look: async () => undefined }
      return {
        event: command === began.command ? event : { ...event, isOther: true },
        async look() {
          if (!began.isSeen) return
          try {
            const folder = await folderOf(ticketId)
            if (folder === undefined) return
            const { tree } = await lookAfterNow(folder)
            await deps.append(ticketId, { kind: 'code-seen', at: deps.now(), sessionId: e.sessionId, toolUseId: e.toolUseId, when: 'end', ...(tree !== undefined && { tree }) })
          } catch (err) {
            fail(err)
          }
        }
      }
    },

    async look(ticketId) {
      const at = deps.now()
      const folder = await folderOf(ticketId)
      return folder === undefined ? { at, problem: 'no-folder' } : lookAfterNow(folder)
    }
  }
}
