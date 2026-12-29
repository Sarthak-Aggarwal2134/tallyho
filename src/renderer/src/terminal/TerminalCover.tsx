import type { RefObject } from 'react'
import type { Ticket } from '@shared/ticket'
import { ResumeOutButton } from '../popout/OutLine'
import { selectRunning, useUi } from '../store'
import { resumeTicket } from '../tickets/startTicket'
import { onPress } from '../tickets/TodoButton'
import { noRepeat } from './presses'
import { StartingView } from './StartingView'
import { StartProblemView } from './StartProblemView'

/** What lies over a ticket's terminal: that it starts, why it could not, or that its session is over. Nothing while one runs. */
export function TerminalCover({ ticket, reasonRef }: { ticket: Ticket; reasonRef?: RefObject<HTMLDivElement | null> }) {
  const running = useUi((s) => selectRunning(s, ticket.id))
  const since = useUi((s) => s.startingSince[ticket.id])
  const problem = useUi((s) => s.startProblem[ticket.id])
  const claudeProblem = useUi((s) => s.claudeProblem)
  // One takes the other's place: the next try takes the problem away, and a problem ends the start-up view.
  if (since !== undefined || problem !== undefined) {
    return (
      <>
        {since !== undefined && <StartingView since={since} />}
        {problem !== undefined && <StartProblemView key={ticket.id} ticket={ticket} problem={problem} reasonRef={reasonRef} />}
      </>
    )
  }
  if (ticket.sessionId === undefined || running !== false) return null
  return (
    <div className="drawer-overlay" role="status">
      <p>Session not running</p>
      <div className="cover-ways">
        <button type="button" className="btn btn-primary" disabled={claudeProblem !== null} onKeyDown={noRepeat} onClick={onPress(() => void resumeTicket(ticket.id))}>
          Resume
        </button>
        <ResumeOutButton ticket={ticket} />
      </div>
    </div>
  )
}
