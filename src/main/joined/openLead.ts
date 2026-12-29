// What a joined ticket asks is told of its lead, whose row stands for it (docs/architecture/joined.md).
import { whereRowsStand } from '@shared/joined'
import { openedBy } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import type { TicketStore } from '../store/ticketStore'

/**
 * Something in `t` has just come up that opens a done ticket: an ask, or its issue is open in Jira again. The ticket whose row stands for `t`,
 * which is open from now on too: what was finished in its own threads stays so. `t` itself when it has its own row. It never fails: the window
 * goes by all files of a row, so nothing is hidden when this one could not be written. The lead is told of each time: its file may be one that
 * could not be read when the app began, and then neither the window nor main's book has it. `tickets`: all that there are. Only in turn.
 */
export async function openLead(store: Pick<TicketStore, 'get' | 'update'>, tickets: readonly Ticket[], t: Ticket, now: number, onTicketChanged?: (t: Ticket) => void): Promise<Ticket> {
  const id = whereRowsStand(tickets).rowOf.get(t.id)
  const known = tickets.find((x) => x.id === id)
  if (!known || known.id === t.id) return t
  try {
    const lead = (await store.get(known.id)) ?? known
    const saved = lead.done ? await store.update(lead.id, (cur) => (cur.done ? { ...openedBy(cur, () => false), updatedAt: now } : cur)) : lead
    onTicketChanged?.(saved)
    return saved
  } catch (err) {
    console.error(`${known.id} was not opened with ${t.id}`, err)
    return known
  }
}
