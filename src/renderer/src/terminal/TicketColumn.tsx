// One of the tickets, up to four, that stand beside each other: a line that says which it is and what it does now, over its live terminal. The
// terminal itself stays in the one host (TerminalDrawer.tsx); this lies over its place, and lets the pointer through to it.
import { useMemo, useRef, useState, type MouseEvent } from 'react'
import { createPortal, flushSync } from 'react-dom'
import type { TdEvent } from '@shared/events'
import type { Ticket } from '@shared/ticket'
import { showPlan, usePlan } from '../dashboard/planStore'
import { ColumnMemory } from '../memory/MemoryMeter'
import { OutItems } from '../popout/OutItems'
import { TakeOutButton } from '../popout/OutLine'
import { ChipMenu } from '../shell/ChipMenu'
import { Icon } from '../shell/Icon'
import { selectDone, selectRunning, selectStatus, useUi } from '../store'
import { StartDialog } from '../tickets/StartDialog'
import { TicketText } from '../tickets/TicketCard'
import { statusWords } from '../util/statusWords'
import { ColumnTests } from '../testing/ColumnTests'
import { AttachButton } from './AttachButton'
import { latestActivityLine } from './latestActivity'
import { openTerminalOf } from './openTerminal'
import { noRepeat } from './presses'
import { rest } from './rest'
import { TerminalCover } from './TerminalCover'
import { TerminalDot, TerminalRing, TerminalSweep } from './TerminalFrame'

const NO_EVENTS: TdEvent[] = []

/** A ticket without a session: what it says, and Start. */
function NotStarted({ ticket }: { ticket: Ticket }) {
  const claudeProblem = useUi((s) => s.claudeProblem)
  const [isAsking, setAsking] = useState(false)
  return (
    <div className="column-text">
      <TicketText ticket={ticket} isBelowTitle />
      <button type="button" className="btn btn-primary" disabled={claudeProblem !== null} title={claudeProblem ?? undefined} onClick={() => setAsking(true)}>
        Start
      </button>
      {/* On the page itself: the column has the terminal's colours. */}
      {isAsking && createPortal(<StartDialog ticket={ticket} onClose={() => setAsking(false)} />, document.body)}
    </div>
  )
}

export function TicketColumn({ ticket, from, to, sweeps, isOver, note }: { ticket: Ticket; /** Its edges, as shares of the width. */ from: number; to: number; sweeps: boolean; isOver: boolean; note?: { key: number; text: string } }) {
  const { id } = ticket
  const head = useRef<HTMLElement>(null)
  const [isMenuOpen, setMenuOpen] = useState(false)
  const isActive = useUi((s) => s.selectedId === id)
  const status = useUi((s) => selectStatus(s, id))
  const isDone = useUi((s) => selectDone(s, id))
  const events = useUi((s) => s.events[id]) ?? NO_EVENTS
  // On its way, failed, or up before the ticket has come back with its session: none of that is "not started".
  const isUnstarted = useUi((s) => ticket.sessionId === undefined && selectRunning(s, id) !== true && !(id in s.startingSince) && !(id in s.startProblem))
  const line = useMemo(() => latestActivityLine(events, status, isDone) ?? statusWords(status, events, isDone), [events, status, isDone])

  const planState = usePlan(id)?.state
  const hasPlan = planState === 'open'
  /** The status says "Needs you" until Claude goes on, so what the user has done about its plan is said here. */
  const planLine = hasPlan ? 'A plan is waiting' : planState === 'sent' ? 'Sent. Claude is changing the plan.' : undefined

  /**
   * A press anywhere in it makes it the active one, but not the one on its ×. The mouse's own event, since a pointerdown does not say
   * that it is the second half of a double click (presses.ts).
   */
  const onPress = (e: MouseEvent): void => {
    // Its menu hangs on the page beside it, and React tells the column of that too.
    if (!(e.target instanceof Node) || !e.currentTarget.contains(e.target)) return
    if (e.target instanceof Element && e.target.closest('.column-close')) return
    useUi.getState().select(id)
  }
  /** By the keyboard too, a button over its terminal is a press meant for it, such as Resume. Those in the header say themselves. */
  const onButton = (e: MouseEvent): void => {
    if (e.target instanceof Element && e.currentTarget.contains(e.target) && !e.target.closest('.column-head')) useUi.getState().select(id)
  }
  const close = (): void => {
    flushSync(() => useUi.getState().closeColumn(id))
    rest()
  }
  const openPage = (): void => {
    flushSync(() => {
      useUi.getState().select(id)
      useUi.getState().setPageOpen(true)
    })
    rest()
  }

  return (
    <section
      className={`column${isActive ? ' is-active' : ''}`}
      style={{ left: `${from * 100}%`, width: `${(to - from) * 100}%` }}
      data-ticket={id}
      aria-label={`${ticket.key}, ${ticket.title}`}
      aria-current={isActive ? 'true' : undefined}
      tabIndex={-1}
      onMouseDownCapture={onPress}
      onClickCapture={onButton}
    >
      <header
        ref={head}
        className="column-head"
        onContextMenu={(e) => {
          e.preventDefault()
          setMenuOpen(true)
        }}
        onMouseDown={(e) => {
          if (e.target instanceof Element && e.target.closest('button')) return
          // The keyboard goes into its terminal, and the press does not take it away again.
          e.preventDefault()
          openTerminalOf(id)
        }}
      >
        {sweeps && (status === 'working' || status === 'helpers-running') && <TerminalSweep />}
        <TerminalDot status={status} />
        <span className="column-key">{ticket.key}</span>
        <span className="column-title" title={ticket.title} dir="auto">
          {ticket.title}
        </span>
        <span className="column-line" title={planLine === undefined ? line : undefined}>
          {planLine ?? line}
        </span>
        {hasPlan && (
          // On the page, as a column is too narrow for a plan.
          <button type="button" className="column-button column-plan" aria-label={`Read the plan of ${ticket.key}`} onKeyDown={noRepeat} onClick={() => (showPlan(id), openPage())}>
            Read it
          </button>
        )}
        {!isUnstarted && <ColumnMemory ticketId={id} />}
        <ColumnTests ticketId={id} ticketKey={ticket.key} onOpen={openPage} />
        <button type="button" className="column-button" aria-label={`Open the page of ${ticket.key}`} title="Open the page" onKeyDown={noRepeat} onClick={openPage}>
          <Icon name="layout-dashboard" size={13} />
        </button>
        <AttachButton ticketId={id} className="column-button" name={`Attach to ${ticket.key}`} />
        <TakeOutButton ticket={ticket} className="column-button" />
        <button
          type="button"
          className="column-button column-close"
          aria-label={`Close the column of ${ticket.key}`}
          title="Close the column"
          // A press with the pointer leaves the keyboard where it is.
          onMouseDown={(e) => e.preventDefault()}
          onKeyDown={noRepeat}
          onClick={(e) => e.detail <= 1 && close()}
        >
          ×
        </button>
      </header>
      {isMenuOpen && head.current && (
        <ChipMenu
          chip={head.current}
          label={ticket.key}
          onClose={(toColumn) => {
            setMenuOpen(false)
            if (toColumn) head.current?.closest<HTMLElement>('.column')?.focus()
          }}
        >
          {() => (
            <>
              <button
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="jira-item"
                onClick={() => {
                  setMenuOpen(false)
                  openPage()
                }}
              >
                <span className="jira-text">Open the page</span>
              </button>
              <OutItems ticketId={id} onPick={() => setMenuOpen(false)} />
            </>
          )}
        </ChipMenu>
      )}
      <div className="column-body">
        {isUnstarted ? <NotStarted ticket={ticket} /> : <TerminalCover ticket={ticket} />}
        {isOver && (
          <div className="term-drop" aria-hidden="true">
            Drop to add to Claude Code
          </div>
        )}
        <div className="term-note" aria-live="polite">
          {note && <span key={note.key}>{note.text}</span>}
        </div>
      </div>
      <TerminalRing ticketId={id} />
    </section>
  )
}

/** Over a page that is open in the place of the columns: the way back to them. */
export function ColumnsBack() {
  const count = useUi((s) => s.places.length)
  const back = (): void => {
    flushSync(() => useUi.getState().setPageOpen(false))
    rest()
  }
  return (
    <div className="columns-back">
      <button type="button" className="btn btn-small btn-ghost" onKeyDown={noRepeat} onClick={back}>
        <Icon name="columns-2" size={13} />
        {count === 1 ? 'Back to the column' : `Back to the ${count} columns`}
      </button>
    </div>
  )
}
