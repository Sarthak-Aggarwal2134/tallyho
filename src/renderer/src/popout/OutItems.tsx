// The two ways out in a menu, that of a row and that of a column: the ticket's terminal alone, or all of the ticket.
import type { JSX } from 'react'
import { useUi } from '../store'
import { outWords, takeOut, useOut } from './OutLine'
import { takeTicketOut, TICKET_OUT_WORDS, useWhyNoTicketOut } from './TicketOut'

/** `onPick`: the menu closes, before anything goes. */
export function OutItems({ ticketId, onPick }: { ticketId: string; onPick(): void }): JSX.Element {
  const { why, resumes } = useOut(useUi((s) => s.tickets[ticketId]))
  const whyNoTicket = useWhyNoTicketOut(ticketId)
  const item = (words: string, whyNot: string | undefined, press: () => void): JSX.Element => (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      className="jira-item"
      disabled={whyNot !== undefined}
      onClick={() => {
        onPick()
        press()
      }}
    >
      <span className="jira-text">
        {words}
        {whyNot !== undefined && <span className="jira-needs">{whyNot}</span>}
      </span>
    </button>
  )
  return (
    <>
      {item(outWords(resumes), why, () => takeOut(ticketId, resumes))}
      {item(TICKET_OUT_WORDS, whyNoTicket, () => takeTicketOut(ticketId))}
    </>
  )
}
