// All of a ticket in a window of its own, seen from the app: the button that takes it out, and its place here meanwhile. The page is in one window
// at a time, or there would be two cards for one plan and two fields for one answer.
import { useEffect, useLayoutEffect, useRef } from 'react'
import { create } from 'zustand'
import { MAX_OUT } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { getApi } from '../api'
import { Icon } from '../shell/Icon'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { useIsWholeTicket } from './ownWindow'

/** Why the ticket cannot go out as a whole now; undefined when it can. One whose terminal is out goes into that window. */
export function useWhyNoTicketOut(ticketId: string): string | undefined {
  return useUi((s) => (s.whole.includes(ticketId) ? 'It is in its own window' : s.out.length >= MAX_OUT && !s.out.includes(ticketId) ? 'Three are out already' : undefined))
}
export const TICKET_OUT_WORDS = 'Open the ticket in its own window'
/** A press of the user on this ticket. If not, main says why. */
export const takeTicketOut = (ticketId: string): void => void getApi().popouts.openTicket(ticketId).catch(() => undefined)

/** In the header of the ticket, always, whether it was started or not. */
export function TicketOutButton({ ticket: { id, key } }: { ticket: Ticket }) {
  const why = useWhyNoTicketOut(id)
  if (useIsWholeTicket()) return null
  return (
    <button
      type="button"
      className="btn btn-small btn-ghost ticket-out-button"
      aria-label={`Open ${key} in its own window`}
      title={why ?? TICKET_OUT_WORDS}
      disabled={why !== undefined}
      data-tour="ticket-window"
      onKeyDown={noRepeat}
      onClick={(e) => e.detail <= 1 && takeTicketOut(id)}
    >
      <Icon name="picture-in-picture-2" size={13} />
    </button>
  )
}

/** The ticket whose window led here to give a thread a ticket of its own, which only the app can do, and only with the page here. */
const askedForThread = create<{ id: string | null }>(() => ({ id: null }))
export const askForThread = (id: string): void => askedForThread.setState({ id })

export function TicketOut({ ticket: { id, key } }: { ticket: Ticket }) {
  const root = useRef<HTMLElement>(null)
  const isForThread = askedForThread((s) => s.id === id)
  useEffect(() => () => askedForThread.setState({ id: null }), [])
  // The button that was pressed went with the page.
  useLayoutEffect(() => {
    if (document.activeElement === null || document.activeElement === document.body) root.current?.focus({ preventScroll: true })
  }, [])
  return (
    <section ref={root} className="ticket-out" aria-labelledby="ticket-out" tabIndex={-1}>
      <Icon name="picture-in-picture-2" size={22} />
      <h1 id="ticket-out">{key} is in its own window</h1>
      <p role="status">{isForThread ? 'To give a thread a ticket of its own, bring this ticket back first.' : 'Its page and its terminal are there.'}</p>
      <div className="ticket-out-ways">
        <button type="button" className="btn btn-primary" onKeyDown={noRepeat} onClick={() => getApi().popouts.show(id, {})}>
          Show the window
        </button>
        <button type="button" className="btn" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && getApi().popouts.bringBack(id)}>
          Bring it back
        </button>
      </div>
    </section>
  )
}
