import { useState, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { FOLDER_GONE, isOpenElsewhere, saysNoConversation, type StartProblem } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { useUi } from '../store'
import { StartDialog } from '../tickets/StartDialog'
import { resumeTicket, restoreFolder } from '../tickets/startTicket'
import { onPress } from '../tickets/TodoButton'
import { canStartAgain, FolderTitle, FolderWords, startAgainWith } from './FolderGone'
import { dismissProblem } from './openTerminal'
import { noRepeat } from './presses'

/** The conversation is open somewhere else: nothing has failed. */
export const WAITS = 'Not resumed yet'

/** The folded terminal's line. */
export const problemInBar = (p: StartProblem): string => `${isOpenElsewhere(p.message) ? WAITS : `Couldn't ${p.options ? 'start' : 'resume'}`}. Open to see why.`

/** For a ticket whose terminal area is out of sight: its key and the reason's first line. */
export function problemNotice(key: string, p: StartProblem): string {
  if (isOpenElsewhere(p.message)) return `${key}: ${p.message}`
  // A setup command's output comes after "Setup command failed:".
  const reason = (p.message.split('\n')[0] ?? '').replace(/:$/, '')
  return `${key} couldn't ${p.options ? 'start' : 'resume'}: ${reason}`
}

/** Why the ticket's last Start or Resume failed, in place of the start-up view, with the next thing to do. */
export function StartProblemView({ ticket, problem, reasonRef }: { ticket: Ticket; problem: StartProblem; reasonRef?: RefObject<HTMLDivElement | null> }) {
  const claudeProblem = useUi((s) => s.claudeProblem)
  const [asking, setAsking] = useState(false)
  const { folder, goesOut } = problem
  /** The next try ends where the first one was to. */
  const again = { goesOut }
  // Main could not say what became of the folder: the ticket starts again, in a new one.
  const folderGone = folder === undefined && problem.message.startsWith(FOLDER_GONE)
  // Claude Code may have deleted the conversation, and then every Resume ends like this one.
  const conversationGone = !problem.options && saysNoConversation(problem.message)
  const isWaiting = isOpenElsewhere(problem.message)
  const blocked = { disabled: claudeProblem !== null, title: claudeProblem ?? undefined }
  return (
    <div className="drawer-overlay term-problem">
      <div className="term-problem-said" role="alert">
        <p className="term-problem-title">{folder ? <FolderTitle folder={folder} /> : problem.options ? "Couldn't start Claude Code" : isWaiting ? WAITS : "Couldn't resume"}</p>
        {/* Focusable, so that a long reason can be scrolled with the keyboard. */}
        <div ref={reasonRef} className={`term-problem-reason${folder ? ' is-folder' : ''}`} role="region" aria-label="Reason" tabIndex={0}>
          {folder ? <FolderWords folder={folder} /> : problem.message}
        </div>
      </div>
      <div className="term-problem-actions">
        {folder?.is === 'gone' && (
          <button type="button" className="btn btn-primary" {...blocked} onClick={() => void restoreFolder(ticket.id, folder.seal, again)}>
            Restore and resume
          </button>
        )}
        {folder?.is !== 'gone' && !folderGone && (
          <button type="button" className="btn btn-primary" {...blocked} onKeyDown={noRepeat} onClick={onPress(() => (problem.options ? setAsking(true) : void resumeTicket(ticket.id, again)))}>
            {folder?.is === 'there' || isWaiting ? 'Resume' : 'Try again'}
          </button>
        )}
        {(folderGone || conversationGone || (folder && canStartAgain(folder))) && (
          <button type="button" className={`btn${folderGone ? ' btn-primary' : ''}`} {...blocked} onClick={() => setAsking(true)}>
            Start again
          </button>
        )}
        <button type="button" className="btn btn-ghost" onClick={() => dismissProblem(ticket.id)}>
          Dismiss
        </button>
      </div>
      {/* On the page itself: the drawer has the terminal's colours, and Flip hides the header's own dialog. */}
      {asking && createPortal(<StartDialog ticket={ticket} options={problem.options ?? (folder && startAgainWith(ticket, folder))} onClose={() => setAsking(false)} />, document.body)}
    </div>
  )
}
