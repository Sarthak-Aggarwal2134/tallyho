import { useState } from 'react'
import { partsOf } from '@shared/joined'
import type { Ticket } from '@shared/ticket'
import { getApi } from '../api'
import { say } from '../notices/noticeStore'
import { cameByItself } from '../popout/front'
import { noRepeat } from '../terminal/presses'
import { selectResumable, selectRunning, useUi } from '../store'
import { Dialog } from './Dialog'
import { whyFailed } from './goneTicket'
import { StartDialog } from './StartDialog'
import { resumeTicket } from './startTicket'
import { onPress, TodoButton } from './TodoButton'

/**
 * Marks a ticket done, and asks first when that would stop a running session (M9). On one that is done it opens the ticket again, as
 * its main button. It is one button whose words change: the focus stays on it, and what takes a press back is where that press was.
 */
export function DoneButton({ ticket, label = 'Mark done', className = 'btn btn-small btn-ghost', tour, onDone, onError }: { ticket: Ticket; label?: string; className?: string; /** Its `data-tour`. */ tour?: string; onDone?(): void; onError(message: string): void }) {
  /** The key of a session that this would stop: of the ticket, or of one that is joined to it. */
  const running = useUi((s) => partsOf(ticket).find((t) => selectRunning(s, t.id) === true)?.key)
  const [isAsking, setAsking] = useState(false)

  async function markDone(): Promise<void> {
    if (cameByItself()) return
    setAsking(false)
    try {
      useUi.getState().upsertTicket(await getApi().tickets.markDone(ticket.id))
      say(['Marked done'])
      onDone?.()
    } catch (err) {
      onError(whyFailed(err, ticket))
    }
  }
  async function reopen(): Promise<void> {
    try {
      useUi.getState().upsertTicket(await getApi().tickets.reopen(ticket.id))
      say(['Reopened'])
    } catch (err) {
      onError(whyFailed(err, ticket))
    }
  }

  return (
    <>
      <button
        type="button"
        className={ticket.done ? 'btn btn-small btn-primary' : className}
        data-tour={tour}
        // The second half of a double click, or an Enter held down, would take the first back. Any other key held down goes on, such as Tab.
        onClick={onPress(() => (ticket.done ? void reopen() : running !== undefined ? setAsking(true) : void markDone()))}
        onKeyDown={(e) => e.repeat && e.key === 'Enter' && e.preventDefault()}
      >
        {ticket.done ? 'Reopen' : label}
      </button>
      {isAsking && (
        <Dialog title="Stop Claude Code and mark done?" onClose={() => setAsking(false)}>
          <p>Claude Code is still running for {running ?? ticket.key}. Marking it done stops that session.</p>
          <div className="dialog-actions">
            <button type="button" className="btn" onClick={() => setAsking(false)}>
              Cancel
            </button>
            <button type="button" className="btn btn-danger" onClick={() => void markDone()}>
              Stop and mark done
            </button>
          </div>
        </Dialog>
      )}
    </>
  )
}

/**
 * Start / Resume / To do / Mark done for one ticket, with its Start dialog. On a done one Reopen is the main button, and Start a quiet
 * one. A failed Start or Resume shows in the terminal area.
 */
export function TicketActions({ ticket, className }: { ticket: Ticket; className: string }) {
  const claudeProblem = useUi((s) => s.claudeProblem)
  const resumable = useUi((s) => selectResumable(s, ticket.id))
  const running = useUi((s) => selectRunning(s, ticket.id)) === true
  const starting = useUi((s) => ticket.id in s.startingSince)
  const [error, setError] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)

  const hasSession = ticket.sessionId !== undefined
  // A first start is running before main has answered with its session.
  const canStart = !running && (!hasSession || resumable)

  return (
    <>
      <div className={className}>
        {canStart && (
          <button
            type="button"
            className={`btn btn-small ${ticket.done ? 'btn-ghost' : 'btn-primary'}`}
            disabled={claudeProblem !== null || starting}
            title={claudeProblem ?? undefined}
            data-tour="start"
            // It is there again in the moment in which a Resume is refused: neither a held key nor the second half of a double click is an answer to that.
            onKeyDown={noRepeat}
            onClick={onPress(() => (hasSession ? void resumeTicket(ticket.id) : setAsking(true)))}
          >
            {hasSession ? 'Resume' : 'Start'}
          </button>
        )}
        <TodoButton ticket={ticket} word className="btn btn-small btn-ghost btn-todo" onError={setError} />
        <DoneButton ticket={ticket} tour="done" onError={setError} />
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {asking && <StartDialog ticket={ticket} onClose={() => setAsking(false)} />}
    </>
  )
}
