// Tickets that the user has joined by hand (docs/architecture/joined.md): which row stands for each, and what that row says. Pure, and the one
// rule for all of it: every list, count, alert and click asks here. Whatever the files say, each ticket has a row that stands for it. A joined
// ticket stays a ticket in main: its thread is read, its folder and its links are its own.
import type { TdEvent } from './events'
import { byId, homeOf, leadIdOf } from './sameWork'
import { openedBy } from './slackThread'
import type { TicketStatus } from './status'
import { ROW, type Ticket } from './ticket'
import { joinTodo, withTag } from './todo'

export { isUnknownJoin, joinedIds, leadIdOf } from './sameWork'

const byAge = (a: Ticket, b: Ticket): number => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)

export interface Rows {
  /** Of each ticket the id of the one whose row stands for it: its own, that of the one it went into (`homeOf()`), or that of the lead. */
  rowOf: Map<string, string>
  /** Of each lead those that are joined to it, the oldest first. */
  othersOf: Map<string, Ticket[]>
}

/**
 * Of all the tickets there are. First where a ticket went that was merged: what that one is joined to counts, and what itself was joined to says
 * nothing meanwhile. Then from lead to lead, over any number of steps. A lead that is not here, as its file is gone or cannot be read, leads
 * nobody, and those that name each other in a ring each have a row of their own: rather one row too many than a ticket that nobody sees.
 */
export function whereRowsStand(tickets: readonly Ticket[]): Rows {
  const rowOf = new Map<string, string>()
  const othersOf: Rows['othersOf'] = new Map()
  const all = byId(tickets)
  const homeIdOf = (id: string): string | undefined => {
    const t = all.get(id)
    return t?.mergedInto === undefined ? t?.id : homeOf(all, id)?.id
  }
  /** Of one that is shown at all. */
  const leadOf = (id: string): string | undefined => {
    const named = leadIdOf(all.get(id)!)
    const lead = named === undefined ? undefined : homeIdOf(named)
    return lead === id ? undefined : lead
  }
  for (const { id } of tickets) {
    const path = [homeIdOf(id)!]
    let lead = leadOf(path[0]!)
    while (lead !== undefined && !path.includes(lead)) {
      path.push(lead)
      lead = leadOf(lead)
    }
    // The way ends at the first one of a ring.
    rowOf.set(id, lead ?? path.at(-1)!)
  }
  for (const t of tickets) {
    const row = rowOf.get(t.id)!
    if (row === t.id || homeIdOf(t.id) !== t.id) continue
    const its = othersOf.get(row)
    if (its) its.push(t)
    else othersOf.set(row, [t])
  }
  for (const its of othersOf.values()) its.sort(byAge)
  return { rowOf, othersOf }
}

/** The ticket as its file has it, of a row too. */
export const fileOf = (t: Ticket): Ticket => t[ROW]?.file ?? t
/** The tickets that are joined to the one of this row, whole. */
export const othersIn = (t: Ticket): readonly Ticket[] => t[ROW]?.others ?? []
/** The lead first. Each as its file has it: what is done with one goes to that one. */
export const partsOf = (t: Ticket): Ticket[] => [fileOf(t), ...othersIn(t)]

/**
 * The row of a lead, with those that are joined to it: only to be shown, and never saved or sent. Its fields are the lead's own, but for what is
 * said of all: it is done once each of them is, and in To do when an open one is. A lead that is done while another one is not is finished with
 * its own threads, as after a report that opens it.
 */
export function asRow(lead: Ticket, others: readonly Ticket[]): Ticket {
  if (others.length === 0) return lead
  const open = [lead, ...others].filter((t) => !t.done)
  const own = lead.done && open.length > 0 ? openedBy(lead, () => false) : lead
  const todo = open.map((t) => t.todo).reduce(joinTodo, undefined)
  return { ...withTag(own, todo), [ROW]: { file: lead, others } }
}

/** One for each row: the tickets of the window, in the order of `tickets`. */
export function rowsFrom(tickets: readonly Ticket[], { rowOf, othersOf }: Rows = whereRowsStand(tickets)): Ticket[] {
  return tickets.filter((t) => rowOf.get(t.id) === t.id).map((t) => asRow(t, othersOf.get(t.id) ?? []))
}

/** What is answered when something is to begin in a ticket whose work goes on in its lead. */
export const JOINED_TO = (its: Pick<Ticket, 'key'>, lead: Pick<Ticket, 'key'>): string => `${its.key} is joined to ${lead.key}. Go on there, or separate it first.`

/** That Claude was told of a joined ticket: in which conversation, and when the draft for it was typed. Another version may have noted it in a form of its own. */
export function toldOf({ toldIn }: Pick<Ticket, 'toldIn'>): { sessionId: string; at: number } | undefined {
  const t = toldIn as Partial<{ sessionId: string; at: number }> | null | undefined
  return typeof t === 'object' && typeof t?.sessionId === 'string' && typeof t.at === 'number' ? { sessionId: t.sessionId, at: t.at } : undefined
}

/**
 * Whether the conversation of the lead has what was written in a ticket that is joined to it. The app only types it, and the user sends it: so a
 * draft whose session ended before anything was sent is gone, and one that still stands in the prompt counts. With another conversation, as after
 * /clear, nobody knows of it. `events`: the lead's own log.
 */
export function knows(lead: Pick<Ticket, 'sessionId'>, joined: Pick<Ticket, 'toldIn'>, events: readonly TdEvent[], isRunning: boolean): boolean {
  const told = toldOf(joined)
  if (!told || told.sessionId !== lead.sessionId) return false
  const isSent = (e: TdEvent): boolean => e.kind === 'prompt' && !e.fromHelper
  // A quit writes no end: then the next Resume says it.
  const isOver = (e: TdEvent): boolean => e.kind === 'session-end' || (e.kind === 'session-launched' && e.mode === 'resume' && e.at > told.at)
  const next = events.find((e) => e.sessionId === told.sessionId && e.at >= told.at && (isSent(e) || isOver(e)))
  return next ? isSent(next) : isRunning
}

/** From what needs the user most. What is over or was never begun says nothing beside it. */
const URGENT: readonly TicketStatus[] = ['needs-you', 'working', 'helpers-running', 'your-turn']
/** The state of a row by those of its sessions, the lead's first. */
export const rowStatus = (states: readonly TicketStatus[]): TicketStatus => URGENT.find((s) => states.includes(s)) ?? states[0] ?? 'not-started'
