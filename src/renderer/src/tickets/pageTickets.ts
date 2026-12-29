// What stands on the page of a folder: the tickets that the list has in it, in the order in which somebody wants to read them, and the line on
// top. Pure. Who is in the folder, and who needs the user, is the list's own answer (folders.ts): there is no second rule for either.
import type { OwnFolder } from '@shared/folders'
import { plainText } from '@shared/sanitize'
import type { TicketStatus } from '@shared/status'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { inFolders, standingOf, type Folder } from './folders'
import { groupOf, newestFirst } from './searchTickets'

export interface FolderPage {
  /** As the list has it, without a filter. */
  folder: Folder
  /** What a closed folder of the list keeps in sight: first those in which Claude asks, then those in which somebody waits for a reply. */
  needs: Ticket[]
  /** All others that are open: the user's turn, then what works, then the rest. */
  others: Ticket[]
}

/** All tickets in a folder, done ones too, the newest first. A filter of the list says nothing here. */
export function membersOf(tickets: Record<string, Ticket>, own: readonly OwnFolder[], key: string): Ticket[] {
  const { places } = standingOf(tickets, own)
  return newestFirst(Object.values(tickets).filter((t) => t.id !== WATCHER_TICKET_ID && places.get(t.id)?.folder === key))
}

const RANK: Partial<Record<ReturnType<typeof groupOf>, number>> = { needsYou: 0, yourTurn: 1, working: 2 }

/** `members`: from `membersOf()`. Undefined when there is no such folder: one of the user's own that is gone, or an epic that no ticket names any more. */
export function pageOf(members: readonly Ticket[], tickets: Record<string, Ticket>, status: Record<string, TicketStatus>, own: readonly OwnFolder[], key: string): FolderPage | undefined {
  const known = inFolders(members, tickets, status, own).folders.find((f) => f.key === key)
  if (!known && members.length === 0) return undefined
  // An epic with nothing but done tickets is none in the list any more. On its page, if that is open, they are still to be seen.
  const folder: Folder = known ?? { key, isOwn: false, title: standingOf(tickets, own).titles.get(key) ?? key, rows: [], inSight: [], done: [...members] }
  const needing = new Set(folder.inSight.map((r) => r.ticket.id))
  const rank = (t: Ticket): number => RANK[groupOf(t, status[t.id])] ?? 3
  const inOrder = members.filter((t) => !t.done).toSorted((a, b) => rank(a) - rank(b))
  return { folder, needs: inOrder.filter((t) => needing.has(t.id)), others: inOrder.filter((t) => !needing.has(t.id)) }
}

/** "2 need you, 1 waiting on your reply, 1 working, 3 more open, 4 done": each ticket once, in the words that the list has for its groups. */
export function pageWords({ folder, needs, others }: FolderPage, status: Record<string, TicketStatus>): string {
  const inGroup = (list: readonly Ticket[], group: ReturnType<typeof groupOf>): number => list.filter((t) => groupOf(t, status[t.id]) === group).length
  const asks = inGroup(needs, 'needsYou')
  const waits = needs.length - asks
  const [yourTurn, working] = [inGroup(others, 'yourTurn'), inGroup(others, 'working')]
  const rest = others.length - yourTurn - working
  const said = [asks > 0 && `${asks} ${asks === 1 ? 'needs' : 'need'} you`, waits > 0 && `${waits} waiting on your reply`, yourTurn > 0 && `${yourTurn} your turn`, working > 0 && `${working} working`].filter(Boolean)
  const all = [...said, rest > 0 && `${rest} ${said.length > 0 ? 'more open' : 'open'}`, folder.done.length > 0 && `${folder.done.length} done`].filter(Boolean)
  return all.length === 0 ? 'Empty' : all.join(', ')
}

/** Where a sentence ends: not in "file.ts", nor in "e.g. this". */
const SENTENCE_END = /[.!?\u2026]["')\]]*(?=\s+["'(`[]*[\p{Lu}\p{N}]|$)/u

/** The first sentence of what Claude wrote about the change. How much of it is seen is a question of width alone. */
export function saidLast(short: string): string {
  const text = plainText(short)
  const end = SENTENCE_END.exec(text)
  return end ? text.slice(0, end.index + end[0].length) : text
}
