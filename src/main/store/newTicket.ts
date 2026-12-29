// A new ticket of the user's own, from the dialog, the line in To do, and before a note or an issue goes out for it.
import { randomUUID } from 'node:crypto'
import { nextManualKey, type NewTicketInput, type Ticket } from '@shared/ticket'
import type { TicketStore } from './ticketStore'

/** What the ticket has to know from its first moment on. The last five are those of a session that is taken over. */
export type TicketMarks = Pick<Ticket, 'note' | 'jiraNew' | 'startMode' | 'worktreePath' | 'branch' | 'sessionId' | 'takenOver'>
/** `before`: called with it before it is saved. Tells nobody. */
export type MakeTicket = (input: NewTicketInput, marks?: TicketMarks, before?: (ticket: Ticket) => void) => Promise<Ticket>

/** One at a time, so that two quick ones cannot pick the same key. So the app has one of these. */
export function createTicketMaker(d: { store: Pick<TicketStore, 'listAll' | 'upsert'>; now(): number }): MakeTicket {
  let queue: Promise<unknown> = Promise.resolve()
  async function make({ title, key, description, repoPath, todo }: NewTicketInput, marks: Parameters<MakeTicket>[1] = {}, before?: Parameters<MakeTicket>[2]): Promise<Ticket> {
    const existing = await d.store.listAll()
    const at = d.now()
    const ticket: Ticket = {
      id: randomUUID(),
      source: 'manual',
      key: key ?? nextManualKey(existing),
      title,
      ...(description !== undefined && { description }),
      ...(repoPath !== undefined && { repoPath }),
      ...(todo && { todo: { at } }),
      ...marks,
      createdAt: at,
      updatedAt: at,
      done: false
    }
    before?.(ticket)
    await d.store.upsert(ticket)
    return ticket
  }
  return (input, marks, before) => {
    const run = queue.then(() => make(input, marks, before))
    queue = run.catch(() => undefined)
    return run
  }
}
