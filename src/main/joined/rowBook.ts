// Which row stands for a ticket, for what cannot wait for the files: the badge, a banner, a window that may ask for something. It hears of each
// ticket as the window does, so both say the same (docs/architecture/joined.md).
import { asRow, whereRowsStand, type Rows } from '@shared/joined'
import { byId } from '@shared/sameWork'
import type { Ticket } from '@shared/ticket'

export interface RowBook {
  /** All that there are, at the start. */
  load(tickets: readonly Ticket[]): void
  /** One was made or changed. */
  heard(t: Ticket): void
  /** The id of the ticket whose row stands for this one: its own, also of one that is not known. */
  rowOf(ticketId: string): string
  /** The row of a ticket, with those that are joined to it (`asRow()`). Undefined while it is not known. */
  row(ticketId: string): Ticket | undefined
}

export function createRowBook(): RowBook {
  const all = new Map<string, Ticket>()
  let known: Rows | undefined
  const rows = (): Rows => (known ??= whereRowsStand([...all.values()]))
  const rowOf = (id: string): string => rows().rowOf.get(id) ?? id
  const put = (t: Ticket): void => {
    // Most changes of a ticket change nothing of that.
    const was = all.get(t.id)
    if (!was || was.joinedTo !== t.joinedTo || was.mergedInto !== t.mergedInto || t.mergedInto !== undefined || rows().othersOf.size > 0) known = undefined
    all.set(t.id, t)
  }
  return {
    // What was heard meanwhile is newer.
    load: (tickets) => tickets.forEach((t) => all.has(t.id) || put(t)),
    heard: put,
    rowOf,
    row(id) {
      const lead = all.get(rowOf(id))
      return lead && asRow(lead, rows().othersOf.get(lead.id) ?? [])
    }
  }
}

/** Every ticket as its row, for a rule that goes by one ticket: with it all that is joined to it. */
export const rowIn = (tickets: readonly Ticket[], ticketId: string): Ticket | undefined => {
  const { rowOf, othersOf } = whereRowsStand(tickets)
  const lead = byId(tickets).get(rowOf.get(ticketId) ?? '')
  return lead && asRow(lead, othersOf.get(lead.id) ?? [])
}
