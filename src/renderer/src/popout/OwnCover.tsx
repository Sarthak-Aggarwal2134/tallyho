// What lies over the terminal of a small window: that it starts, why it could not, or that its session is over. What needs more than one
// click, such as a folder that is gone or another way to start, is answered in the app.
import { FOLDER_GONE, HALF_MADE, isOpenElsewhere } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { getApi } from '../api'
import { selectDone, selectRunning, useUi } from '../store'
import { StartingView } from '../terminal/StartingView'
import { WAITS } from '../terminal/StartProblemView'
import { noRepeat } from '../terminal/presses'
import { resumeTicket } from '../tickets/startTicket'

export function OwnCover({ ticket }: { ticket: Ticket }) {
  const { id } = ticket
  const running = useUi((s) => selectRunning(s, id))
  const isDone = useUi((s) => selectDone(s, id))
  const since = useUi((s) => s.startingSince[id])
  const problem = useUi((s) => s.startProblem[id])
  const claudeProblem = useUi((s) => s.claudeProblem)
  /** By the pointer or a key: pressed for this session, so it gets the keyboard when it is up. */
  const resume = (): void => {
    useUi.getState().select(id)
    void resumeTicket(id)
  }
  if (since !== undefined) return <StartingView since={since} />
  if (problem !== undefined) {
    const isFolder = problem.folder !== undefined || [FOLDER_GONE, HALF_MADE].some((words) => problem.message.startsWith(words))
    return (
      <div className="drawer-overlay term-problem">
        <div className="term-problem-said" role="alert">
          <p className="term-problem-title">{isFolder ? 'Its folder is gone or not complete' : problem.options ? "Couldn't start Claude Code" : isOpenElsewhere(problem.message) ? WAITS : "Couldn't resume"}</p>
          <div className={`term-problem-reason${isFolder ? ' is-folder' : ''}`} role="region" aria-label="Reason" tabIndex={0}>
            {isFolder ? 'The app says what can be made again, and what cannot.' : problem.message}
          </div>
        </div>
        <div className="term-problem-actions">
          {!isFolder && !problem.options && (
            <button type="button" onKeyDown={noRepeat} className="btn btn-primary" disabled={claudeProblem !== null} title={claudeProblem ?? undefined} onClick={resume}>
              {isOpenElsewhere(problem.message) ? 'Resume' : 'Try again'}
            </button>
          )}
          <button type="button" onKeyDown={noRepeat} className={`btn${isFolder ? ' btn-primary' : ''}`} onClick={() => getApi().popouts.openPage(isFolder ? 'folder' : undefined)}>
            {isFolder ? 'See it in the app' : 'Open the page in the app'}
          </button>
          <button type="button" onKeyDown={noRepeat} className="btn btn-ghost" onClick={() => useUi.getState().setStartProblem(id, null)}>
            Dismiss
          </button>
        </div>
      </div>
    )
  }
  if (ticket.sessionId === undefined || running !== false) return null
  return (
    <div className="drawer-overlay" role="status">
      <p>{isDone ? 'This ticket is done' : 'Session not running'}</p>
      <button type="button" onKeyDown={noRepeat} className="btn btn-primary" disabled={claudeProblem !== null} title={claudeProblem ?? undefined} onClick={resume}>
        Resume
      </button>
    </div>
  )
}
