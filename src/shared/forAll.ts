// What a press on the row of joined tickets does to each of them (docs/architecture/joined.md). Pure: each `edit` is worked out again on the fresh copy
// of its ticket, as something can have come between.
import { openedBy } from './slackThread'
import type { Ticket } from './ticket'
import { holdsMessage, reopened, withTodo } from './todo'

export interface Edit {
  id: string
  edit(t: Ticket): Ticket
}

/** Whether the next press on To do gives back what the last one took out. */
const givesBack = (t: Ticket): boolean => t.takenOut !== undefined && t.takenOut.ticketAt === t.updatedAt

/**
 * "To do" on a row, or on one of its messages. `parts`: the tickets of the row, the lead first. A message is tagged in each open one that has it, as
 * two of the same direct message can, or in the done ones when all of them are; its tag is taken off wherever it stands. All of the row is taken out
 * at once, as it has one button; put there again the messages come back that it had, or else the lead is tagged. A done row is open again by it: those
 * of them that `opens` names, as with "Reopen". What was finished in a done lead stays so where the row is open for the others.
 */
export function todoEdits(parts: readonly Ticket[], on: boolean, now: number, messageTs?: string, opens: (t: Ticket) => boolean = () => true): Edit[] {
  const [lead] = parts
  if (!lead) return []
  const tag = (t: Ticket): Edit => ({ id: t.id, edit: (cur) => withTodo(cur, on, now, messageTs) })
  const tagAlone = (t: Ticket): Edit => ({ id: t.id, edit: (cur) => (cur.done && parts.length > 1 ? openedBy(withTodo(cur, on, now), () => false) : withTodo(cur, on, now)) })
  if (messageTs !== undefined) {
    const its = parts.filter((t) => holdsMessage(t, messageTs) || (!on && t.todo?.messages?.includes(messageTs)))
    const open = its.filter((t) => !t.done)
    const all = on && open.length > 0 ? open : its
    return (all.length > 0 ? all : [lead]).map(tag)
  }
  if (!on) return parts.filter((t) => t === lead || t.todo !== undefined).map(tag)
  if (parts.every((t) => t.done)) return parts.flatMap((t) => (!opens(t) ? (t === lead ? [tagAlone(t)] : []) : t === lead || t.ticked ? [tag(t)] : [{ id: t.id, edit: (cur) => reopened(cur, now) }]))
  const back = parts.filter(givesBack)
  return (back.length > 0 ? back : [lead]).map(tagAlone)
}
