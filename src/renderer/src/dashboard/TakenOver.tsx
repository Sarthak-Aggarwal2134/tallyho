// Where a session works that the user had begun himself, and since when the app knows of it.
import { isClaudesPlace, KEEP_WORKTREE } from '@shared/ipc'
import { isInUsersWorktree, isTakenOver, takenPlace, type TakenOver, type Ticket } from '@shared/ticket'
import { useUi } from '../store'
import { atTime } from '../util/time'
import { useMinuteClock } from '../util/useMinuteClock'
import type { HeadLine } from './HeadLines'

const WHERE: Record<TakenOver['place'], string> = { main: 'In your main folder.', worktree: 'In your own worktree.', none: 'In a folder without a repo.' }

/** The session runs in the app by now, or did. Before that it may still be open where the user had begun it. */
const useWasHere = (id: string): boolean => useUi((s) => s.events[id]?.some((e) => e.kind === 'session-launched')) === true

/** Below the title, for as long as the ticket works in that folder. */
export function TakenOverLine({ ticket }: { ticket: Ticket }) {
  return isTakenOver(ticket) && ticket.takenOver ? <Line ticket={ticket} mark={ticket.takenOver} /> : null
}

/** Apart, so that no clock runs for any other ticket. */
function Line({ ticket, mark: { at } }: { ticket: Ticket; mark: TakenOver }) {
  const now = useMinuteClock()
  const place = takenPlace(ticket)
  const wasHere = useWasHere(ticket.id)
  return (
    <p className="t-cap taken-over">
      {place ? WHERE[place] : 'In your own folder.'} Taken over{Number.isFinite(at) ? ` ${atTime(at, now)}` : ''}.{wasHere && ' The tabs show only what came after. The whole conversation is in the terminal.'}
    </p>
  )
}

/** Under the header, while the user has something to do before the app can go on with it. It goes with the Resume. */
export function useElsewhereLine(ticket: Ticket): HeadLine | undefined {
  const wasHere = useWasHere(ticket.id)
  if (!isTakenOver(ticket) || !ticket.takenOver || wasHere) return undefined
  const isAsked = isInUsersWorktree(ticket) && isClaudesPlace(ticket.takenOver.folder)
  return { id: 'elsewhere', kind: 'elsewhere', words: `Close this session in its terminal, then press Resume here.${isAsked ? ` ${KEEP_WORKTREE}` : ''}` }
}
