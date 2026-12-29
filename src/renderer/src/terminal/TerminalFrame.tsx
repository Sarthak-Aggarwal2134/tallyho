import type { RefObject } from 'react'
import type { TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { useGlow } from '../notices/useGlow'
import { TakeOutButton } from '../popout/OutLine'
import { Icon } from '../shell/Icon'
import { AttachButton } from './AttachButton'
import { COLLAPSE_KEYS, COLLAPSE_SHORTCUT } from './useCollapseShortcut'

/** The 1 px accent line that runs along the top of the terminal while Claude works (hidden under Reduce motion). */
export function TerminalSweep() {
  return <span className="term-sweep" aria-hidden="true" />
}

/** The status dot, in its semantic colour and shape; the words sit next to it. */
export function TerminalDot({ status }: { status: TicketStatus }) {
  return <span className={`term-dot dot-${status}`} aria-hidden="true" />
}

/** The ring around the terminal, open or folded to its bar, which glows when Claude asks something in it (styles/notices.css). */
export function TerminalRing({ ticketId }: { ticketId: string }) {
  const { className, style } = useGlow(ticketId, 'terminal')
  return <span className={`term-frame ${className}`} style={style} aria-hidden="true" />
}

/**
 * The header of the terminal's rounded inset (spec §5.0): icon, "Claude Code", the ticket key, the live status and
 * "⌘J hide". `status` is null when there is no session to describe (the watcher), and `words` says it (util/statusWords.ts).
 */
export function TerminalFrame({
  ticket,
  attachTo,
  status,
  words,
  sweep,
  hideRef,
  onHide
}: {
  /** The one whose terminal it is. */
  ticket?: Ticket
  /** The ticket at hand, with a terminal or without one yet; none for the watcher. */
  attachTo?: string | undefined
  status: TicketStatus | null
  words: string
  sweep: boolean
  /** The "⌘J hide" button, which has the keyboard when the user opens a terminal that has no session. */
  hideRef?: RefObject<HTMLButtonElement | null>
  onHide(): void
}) {
  return (
    <header className="term-head">
      {sweep && <TerminalSweep />}
      <span className="term-title">
        <Icon name="terminal" />
        Claude Code
      </span>
      {ticket && <span className="term-key">{ticket.key}</span>}
      {status && (
        <span className="term-live">
          <TerminalDot status={status} />
          {words}
        </span>
      )}
      {attachTo !== undefined && <AttachButton ticketId={attachTo} className="term-toggle term-attach" />}
      {ticket && <TakeOutButton ticket={ticket} className="term-toggle term-out" />}
      <button ref={hideRef} type="button" className="term-toggle" aria-label="Hide terminal" aria-keyshortcuts={COLLAPSE_KEYS} aria-controls="drawer-body" aria-expanded="true" onClick={onHide}>
        {COLLAPSE_SHORTCUT} hide
      </button>
    </header>
  )
}
