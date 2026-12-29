// In the app's window, for a ticket whose live terminal is in a window of its own: the line in the terminal's place, and the button that
// takes a terminal out.
import { MAX_OUT } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { getApi } from '../api'
import { Icon } from '../shell/Icon'
import { usePhone } from '../shell/usePhone'
import { selectRunning, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { isOwnWindow } from './ownWindow'
import { resumeTicket } from '../tickets/startTicket'

/** What the button for the ticket's own window does now: `why` it can do nothing, and whether the session is resumed first. */
export function useOut(ticket: Ticket | undefined): { why: string | undefined; resumes: boolean } {
  const isOut = useUi((s) => ticket !== undefined && s.out.includes(ticket.id))
  const isFull = useUi((s) => s.out.length >= MAX_OUT)
  const isEnded = useUi((s) => ticket !== undefined && selectRunning(s, ticket.id) === false && !(ticket.id in s.startingSince))
  const claudeProblem = useUi((s) => s.claudeProblem)
  const why = ticket?.sessionId === undefined ? 'It has no session yet' : isOut ? 'It is in its own window' : isFull ? 'Three are out already' : isEnded ? (claudeProblem ?? undefined) : undefined
  return { why, resumes: isEnded && ticket?.sessionId !== undefined && !isOut }
}
/** The words of that button. */
export const outWords = (resumes: boolean): string => (resumes ? 'Resume in its own window' : 'Open the terminal in its own window')

/**
 * A press of the user on this ticket. The new window comes to the front with the keyboard in its terminal. If not, main says why. One that
 * is stopped is resumed in the app, with all that a Resume asks, and goes out once it is up.
 */
export const takeOut = (ticketId: string, resumes: boolean): void =>
  void (resumes ? resumeTicket(ticketId, { goesOut: true }) : getApi().popouts.open(ticketId)).catch(() => undefined)

export function TakeOutButton({ ticket, className }: { ticket: Ticket; className: string }) {
  const { why, resumes } = useOut(ticket)
  return (
    <button
      type="button"
      className={className}
      aria-label={resumes ? `Resume ${ticket.key} in its own window` : `Open the terminal of ${ticket.key} in its own window`}
      title={why ?? outWords(resumes)}
      disabled={why !== undefined}
      data-tour="popout"
      onKeyDown={noRepeat}
      onClick={(e) => e.detail <= 1 && takeOut(ticket.id, resumes)}
    >
      <Icon name="picture-in-picture-2" size={13} />
    </button>
  )
}

/** Over the terminal of a session that is stopped, beside Resume. Not in a narrow window, which has the terminal over its page. */
export function ResumeOutButton({ ticket }: { ticket: Ticket }) {
  const { why, resumes } = useOut(ticket)
  if (usePhone() || isOwnWindow() || !resumes) return null
  return (
    <button type="button" className="btn" disabled={why !== undefined} title={why} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && takeOut(ticket.id, true)}>
      {outWords(true)}
    </button>
  )
}

export function OutLine({ ticket }: { ticket: Ticket }) {
  return (
    <div className="out-line">
      <span className="out-words">
        <Icon name="picture-in-picture-2" />
        In its own window
      </span>
      <button type="button" onKeyDown={noRepeat} className="btn btn-small" aria-label={`Show the window of ${ticket.key}`} onClick={() => getApi().popouts.show(ticket.id)}>
        Show the window
      </button>
      <button type="button" onKeyDown={noRepeat} className="btn btn-small btn-ghost" aria-label={`Bring the terminal of ${ticket.key} back`} onClick={() => getApi().popouts.bringBack(ticket.id)}>
        Bring it back
      </button>
    </div>
  )
}
