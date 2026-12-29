import type { RefObject } from 'react'
import type { TicketStatus } from '@shared/status'
import { Icon } from '../shell/Icon'
import { TerminalDot, TerminalSweep } from './TerminalFrame'
import { COLLAPSE_KEYS, COLLAPSE_SHORTCUT } from './useCollapseShortcut'

/**
 * The terminal folded to a 40 px bar (spec §5.0): the live dot and the latest activity line. The terminal itself stays
 * mounted underneath. A click anywhere on the bar opens it; the "⌘J open" button is the keyboard way in.
 */
export function CollapsedBar({
  ticketKey,
  status,
  words,
  line,
  problem,
  sweep,
  showRef,
  onOpen
}: {
  /** Whose terminal it is, where the page above says nothing of that ticket. */
  ticketKey?: string | undefined
  status: TicketStatus | null
  /** The status in words, for as long as there is no activity to tell. */
  words: string
  line: string | null
  /** A Start or Resume that failed, in a few words: it takes the activity's place. */
  problem?: string
  sweep: boolean
  /** The "⌘J open" button, which takes focus when the user folds the terminal. */
  showRef?: RefObject<HTMLButtonElement | null>
  onOpen(): void
}) {
  const text = line ?? words
  return (
    <div className="term-bar" onClick={onOpen}>
      {sweep && <TerminalSweep />}
      <span className="term-title">
        <Icon name="terminal" />
        Claude Code
      </span>
      {ticketKey !== undefined && <span className="term-key">{ticketKey}</span>}
      {status && <TerminalDot status={status} />}
      {problem ? (
        <span className="term-activity is-problem" role="alert">
          {problem}
        </span>
      ) : (
        <span className="term-activity" title={text}>
          {text}
        </span>
      )}
      <button
        ref={showRef}
        type="button"
        className="term-toggle"
        aria-label="Show terminal"
        aria-keyshortcuts={COLLAPSE_KEYS}
        aria-controls="drawer-body"
        aria-expanded="false"
        onClick={(e) => {
          e.stopPropagation()
          onOpen()
        }}
      >
        {COLLAPSE_SHORTCUT} open
      </button>
    </div>
  )
}
