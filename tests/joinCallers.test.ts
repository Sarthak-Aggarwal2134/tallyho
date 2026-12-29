// The app joins nothing without the user's press (docs/architecture/joined.md). So this looks at the source: whoever joins, or writes who leads into a
// ticket, stands here by name. A new one is a decision, not a side effect.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'

const SRC = join(import.meta.dirname, '../src')
const linesWith = (what: RegExp): string[] =>
  readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.tsx?$/.test(f))
    .flatMap((f) => readFileSync(join(SRC, f), 'utf8').split('\n').filter((line) => what.test(line)).map((line) => `${f}: ${line.trim()}`))
    .sort()

it('a press on "Join" is the only thing that joins, and one on "Create in Jira" for a ticket, which has said so', () => {
  // With the issue that this very press has made, or that "Look again" there has found.
  expect(linesWith(/\bd\.join\(|joinDesk\.join\b/)).toEqual(['main/index.ts: const issueFor = createIssueFor({ store, issues: newIssues, join: joinDesk.join })', 'main/jira/issueFor.ts: const join = await d.join(ticketId, id, leads ?? id).catch((err: unknown) => {'])
  expect(linesWith(/\bjoinedJoin\b|\bjoined\.join\(|\bdesk\.join\(/)).toEqual([
    'main/joined/joinDesk.ts: ipcMain.handle(IPC.joinedJoin, async (_e, ...args) => desk.join(...z.tuple([ticketId, ticketId, ticketId, z.array(ticketId).max(MAX_ALIKE).default([]), pauseSaid.optional()]).parse(args)))',
    'preload/index.ts: join: (id, withId, leads, also = [], said) => invoke(IPC.joinedJoin, id, withId, leads, also, said),',
    'renderer/src/tickets/joinTickets.ts: const r = await ask(() => getApi().joined.join(ticketId, withId, leads.id, also, ...(said ? [said] : [])))',
    "shared/ipc.ts: joinedJoin: 'joined:join',"
  ])
  // The question about tickets that look like the same work has a "Join" of its own; what found them has none.
  expect(linesWith(/\bjoinTickets\(/)).toEqual([
    'renderer/src/matches/MatchQuestion.tsx: const reason = await joinTickets(first.id, second.id, lead, goes, also.map((t) => t.id), pauses)',
    'renderer/src/tickets/JoinWith.tsx: const reason = await joinTickets(ticket.id, chosen.id, leads, goes, [], goesOn.said)',
    // "Use KEY" in the Start window, only where Claude has worked in neither: what "Join with …" would say stands beside it.
    'renderer/src/tickets/ThreadKeys.tsx: const reason = await joinTickets(ticket.id, row.id, direct.lead, direct.goes)',
    'renderer/src/tickets/joinTickets.ts: export async function joinTickets(ticketId: string, withId: string, leads: Ticket, others: readonly Ticket[], also: readonly string[] = [], said?: PauseSaid): Promise<string | undefined> {'
  ])
})

it('who leads is written into a file in one place', () => {
  const inApp = (what: RegExp): string[] => linesWith(what).filter((line) => !line.startsWith('renderer/src/preview/'))
  expect(inApp(/joinedTo: (?!unknown|z\.)/)).toEqual(['main/joined/joinDesk.ts: return withFields(cur, to === undefined ? {} : { ...fieldsOf(cur), joinedTo: to })'])
  // Nor set or taken out in another way.
  expect(inApp(/(joinedTo['"]?\]?\s*=(?!=))|delete .*joinedTo/)).toEqual(['main/joined/joinDesk.ts: delete next.joinedTo', 'main/watcher/joining.ts: delete made.joinedTo'])
})
