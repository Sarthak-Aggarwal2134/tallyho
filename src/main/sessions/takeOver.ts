// "From a Claude Code session" in New ticket: the sessions that the user had begun himself, and a ticket made from one of them. Only his click on one
// makes it. What Claude Code lists is private: it goes to the window, never into a log, and of what he does not choose nothing is kept on disk.
import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'
import { basename } from 'node:path'
import type { OpenSessions, TakeOverResult } from '@shared/newTicket'
import { plainText } from '@shared/sanitize'
import { shorten } from '@shared/text'
import { isTakenOver, type Ticket } from '@shared/ticket'
import type { ClaudeSession, ListSessions } from '../claude/sessionList'
import { mustNotBeGoing, samePath, whereIs } from '../git/worktrees'
import type { MakeTicket } from '../store/newTicket'
import type { TicketStore } from '../store/ticketStore'
import { isProcess, openWords } from './openElsewhere'

/** The user waits for it, and nothing else does. */
const LIST_MS = 10_000
const NAME_CHARS = 200

export interface TakeOverDeps {
  list: ListSessions
  store: Pick<TicketStore, 'listAll'>
  /** The app's one maker of tickets: it gives the key, as for one made by hand. */
  makeTicket: MakeTicket
  /** The live processes of the app's own sessions. */
  appPids(): number[]
  /** Of each process on this Mac the one that started it. */
  parents?(): Promise<ReadonlyMap<number, number>>
  isThere?(pid: number): boolean
  now(): number
}

export interface TakeOver {
  sessions(): Promise<OpenSessions>
  takeOver(sessionId: string): Promise<TakeOverResult>
}

const readParents = (): Promise<ReadonlyMap<number, number>> =>
  new Promise((resolve) => {
    execFile('/bin/ps', ['-axo', 'pid=,ppid='], { timeout: 3000, maxBuffer: 4 * 1024 * 1024 }, (_err, stdout) => {
      resolve(new Map(stdout.split('\n').flatMap((line) => (/^\s*(\d+)\s+(\d+)\s*$/.exec(line) ? [line.trim().split(/\s+/).map(Number) as [number, number]] : []))))
    })
  })

/** Whether one of `own` is the process itself, or has started it: Claude Code can be behind a script. */
function isBelow(pid: number, own: ReadonlySet<number>, parents: ReadonlyMap<number, number>): boolean {
  const seen = new Set<number>()
  for (let at: number | undefined = pid; at !== undefined && !seen.has(at); at = parents.get(at)) {
    if (own.has(at)) return true
    seen.add(at)
  }
  return false
}

const nameOf = ({ name, cwd }: ClaudeSession): string => shorten(plainText(name ?? ''), NAME_CHARS) || `Session in ${plainText(basename(cwd)) || plainText(cwd)}`

export function createTakeOver({ list, store, makeTicket, appPids, parents = readParents, isThere = isProcess, now }: TakeOverDeps): TakeOver {
  /** What the window shows now. The window names one by its id, and everything else of it is taken from here. */
  let shown = new Map<string, ClaudeSession>()
  /** One after another, so that no conversation gets two tickets. */
  let turn: Promise<unknown> = Promise.resolve()

  async function make(sessionId: string): Promise<TakeOverResult> {
    const tickets = await store.listAll()
    const has = tickets.find((t) => t.sessionId === sessionId)
    if (has) return { ok: false, reason: `${has.key} has this conversation already.` }
    const its = shown.get(sessionId)
    if (!its) return { ok: false, reason: 'That session is not in the list any more. Look again.' }
    const { cwd } = its
    if (!(await stat(cwd).then((s) => s.isDirectory(), () => false))) return { ok: false, reason: `The folder of this session is gone: ${plainText(cwd)}.` }
    const { folder, place, repo, branch, entry } = await whereIs(cwd)
    await mustNotBeGoing(folder)
    // A folder that the app has made stays the app's, and is never said to be the user's own.
    for (const t of tickets) {
      const isTheApps = t.worktreePath !== undefined && t.startMode !== 'no-copy' && !isTakenOver(t)
      if (isTheApps && (await samePath(t.worktreePath!, folder))) return { ok: false, reason: `This session works in the folder of ${t.key}. One folder has one session, so go on with that ticket.` }
    }
    const ticket = await makeTicket(
      { title: nameOf(its), ...(repo !== undefined && { repoPath: repo }) },
      {
        startMode: 'taken-over',
        worktreePath: folder,
        ...(branch !== undefined && { branch }),
        sessionId,
        takenOver: { at: now(), folder, ...(!(await samePath(cwd, folder)) && { cwd }), ...(entry !== undefined && { entry }), place }
      }
    )
    shown.delete(sessionId)
    return { ok: true, ticket, ...((its.pid === undefined || isThere(its.pid)) && { says: openWords(its, place === 'worktree' ? folder : undefined) }) }
  }

  return {
    async sessions() {
      const [all, tickets, above] = await Promise.all([list(LIST_MS), store.listAll(), parents().catch(() => new Map<number, number>())])
      if (!all.ok) return all
      const had = new Set(tickets.map((t: Ticket) => t.sessionId))
      const own = new Set(appPids())
      const free = all.sessions.filter((s) => !had.has(s.sessionId) && (s.pid === undefined || !isBelow(s.pid, own, above)))
      shown = new Map(free.map((s) => [s.sessionId, s]))
      const isBusy = (s: ClaudeSession): number => (s.status === 'busy' ? 1 : 0)
      return {
        ok: true,
        isWhole: all.isWhole,
        sessions: [...shown.values()]
          .sort((a, b) => isBusy(b) - isBusy(a) || b.startedAt - a.startedAt)
          .map((s) => ({
            sessionId: s.sessionId,
            name: nameOf(s),
            folder: plainText(s.cwd),
            since: s.startedAt,
            ...(s.status !== undefined && { status: s.status }),
            ...(s.kind === 'background' && { isInBackground: true as const })
          }))
      }
    },
    takeOver(sessionId) {
      const run = turn.then(() => make(sessionId)).catch((e: unknown): TakeOverResult => ({ ok: false, reason: e instanceof Error ? e.message : String(e) }))
      turn = run
      return run
    }
  }
}
