// Sessions that somebody had begun in a terminal, for "From a Claude Code session" in New ticket: one at work, one in a main folder, one without a repo.
import type { OpenSession } from '@shared/newTicket'
import type { TakenOver, Ticket } from '@shared/ticket'
import { DEMO_REPO } from './demoData'

const MINUTE = 60_000
const idOf = (n: number): string => `${String(n).repeat(8)}-0000-4000-8000-000000000000`

interface DemoSession extends OpenSession {
  place: TakenOver['place']
  branch?: string
}
const all = (now: number): DemoSession[] => [
  { sessionId: idOf(1), name: 'Find why the cart forgets its coupons', folder: `${DEMO_REPO}/.claude/worktrees/cart-coupons`, since: now - 24 * MINUTE, status: 'busy', place: 'worktree', branch: 'worktree-cart-coupons' },
  { sessionId: idOf(2), name: 'Tidy the build scripts', folder: DEMO_REPO, since: now - 3 * 60 * MINUTE, status: 'idle', place: 'main', branch: 'main' },
  { sessionId: idOf(3), name: 'Compare three ways to write release notes', folder: '/demo/notes', since: now - 27 * 60 * MINUTE, status: 'waiting', place: 'none' }
]

/** Those that no ticket has. */
export const demoOpenSessions = (now: number, tickets: Iterable<Ticket>): OpenSession[] => {
  const had = new Set([...tickets].map((t) => t.sessionId))
  return all(now)
    .filter((s) => !had.has(s.sessionId))
    .map(({ sessionId, name, folder, since, status }) => ({ sessionId, name, folder, since, ...(status && { status }) }))
}

/** What a ticket knows that is made from one. */
export function demoTakenOver(sessionId: string, now: number): (Pick<Ticket, 'title' | 'startMode' | 'worktreePath' | 'sessionId' | 'takenOver'> & Pick<Ticket, 'repoPath' | 'branch'>) | undefined {
  const its = all(now).find((s) => s.sessionId === sessionId)
  if (!its) return undefined
  return {
    title: its.name,
    startMode: 'taken-over',
    worktreePath: its.folder,
    sessionId,
    takenOver: { at: now, folder: its.folder, place: its.place },
    ...(its.place !== 'none' && { repoPath: DEMO_REPO }),
    ...(its.branch !== undefined && { branch: its.branch })
  }
}
export const demoWhyNoGit = (t: Ticket): string | undefined => (t.takenOver?.place === 'none' ? `${t.worktreePath} is not a git repository.` : undefined)
