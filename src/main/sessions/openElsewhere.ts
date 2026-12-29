// Whether a conversation is open somewhere else. Claude Code lets a second process take one up without a word, and the first never hears of what
// is said in the other (measured on 28 December 2026), so each Resume asks its list first.
import { sep } from 'node:path'
import { isClaudesPlace, KEEP_WORKTREE, NOBODY_KNOWS, STILL_OPEN, STILL_RUNNING } from '@shared/ipc'
import type { ClaudeSession, ListSessions } from '../claude/sessionList'
import { realPathOf } from '../git/worktrees'

export type Elsewhere = { is: 'free' } | { is: 'open'; kind: ClaudeSession['kind']; id?: string } | { is: 'unknown'; reason: string }

/** A Resume of the app's own tickets waits no longer than this. */
export const GUARD_MS = 2000

/** Whether the process is there. Signal 0 is none: it only asks. One of another user counts as there. */
export function isProcess(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

/** `folder`: that of the ticket. `isOwn`: a process that the app itself had started for this ticket, and that has ended by what the app knows. */
export const createOpenElsewhere =
  ({ list, isThere = isProcess }: { list: ListSessions; isThere?(pid: number): boolean }) =>
  async ({ sessionId, folder }: { sessionId: string; folder: string }, isOwn: (pid: number) => boolean): Promise<Elsewhere> => {
    const all = await list(GUARD_MS)
    if (!all.ok) return { is: 'unknown', reason: all.reason }
    // One in the background without a process is listed only while it is at work or waits for him: Claude Code brings it back.
    const lives = ({ pid }: { pid?: number }): boolean => pid === undefined || (!isOwn(pid) && isThere(pid))
    const its = all.sessions.find((s) => s.sessionId === sessionId && lives(s))
    if (its) return { is: 'open', kind: its.kind, ...(its.id !== undefined && { id: its.id }) }
    // It can be this very conversation that somebody takes up there.
    const root = await realPathOf(folder)
    for (const s of all.unnamed.filter(lives)) {
      const at = await realPathOf(s.cwd)
      if (at === root || at.startsWith(root + sep)) return { is: 'unknown', reason: 'A session has just begun in this folder, and does not say yet which conversation it has.' }
    }
    return all.isWhole ? { is: 'free' } : { is: 'unknown', reason: "Claude Code's list has entries that this version of the app cannot read." }
  }

const keepWords = (worktree: string | undefined): string => (worktree !== undefined && isClaudesPlace(worktree) ? ` ${KEEP_WORKTREE}` : '')

/** What a Resume says then, and the page of a ticket that was just taken over. `worktree`: of the user's own, in which it was begun. */
export const openWords = ({ kind, id }: Pick<Extract<Elsewhere, { is: 'open' }>, 'kind' | 'id'>, worktree?: string): string =>
  kind === 'interactive'
    ? `${STILL_OPEN}. Close it there, then press Resume.${keepWords(worktree)}`
    : `${STILL_RUNNING}. Stop it there${id === undefined ? '' : ` with “claude stop ${id}”`}, then press Resume.`

export const unknownWords = (reason: string, worktree?: string): string =>
  `${NOBODY_KNOWS} whether this conversation is still open in another terminal. ${reason} If you have closed it there, press Resume again.${keepWords(worktree)}`
