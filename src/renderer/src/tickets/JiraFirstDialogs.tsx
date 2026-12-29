// The dialogs of "Create a Jira ticket" that stand in the app itself, and the button on a page that opens one: the page that asked can go with its row
// once the two are joined (JiraFirst.tsx).
import type { JSX } from 'react'
import { becomesWords } from '@shared/issueFor'
import { ticketLabel } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { Icon } from '../shell/Icon'
import { ticketWith, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { Dialog } from './Dialog'
import { JoinWith } from './JoinWith'
import { NOTHING_YET, useCanHaveIssue, useJiraFirst, useJiraPart } from './JiraFirst'
import { closeJiraFlow, openJiraFlow, useJiraFlow } from './jiraFlow'
import { StartDialog } from './StartDialog'
import { goOnAs } from './ThreadKeys'
import { onPress } from './TodoButton'

/** From the page, or the menu of the row: the issue alone. "Start" is on the page as before. */
function CreateJiraDialog({ ticket, onClose }: { ticket: Ticket; onClose(): void }): JSX.Element {
  const first = useJiraFirst(ticket, true)
  const part = useJiraPart(ticket, first, { onCreate: () => undefined })
  return (
    <Dialog title="Create a Jira ticket" onClose={onClose}>
      <form className="form jira-first" onSubmit={(e) => e.preventDefault()} onKeyDown={part.onKey}>
        <p className="muted small two-lines" dir="auto">
          {`${ticket.key} ${ticketLabel(ticket)}`}
        </p>
        <p className="note">{`${becomesWords(first.on)} ${NOTHING_YET}`}</p>
        {part.body}
        <div className="dialog-actions">
          {part.notes}
          <button type="button" className="btn" onClick={onClose}>
            {part.closes}
          </button>
          {part.button}
        </div>
      </form>
    </Dialog>
  )
}

/** Once in the app. The page that asked can have gone meanwhile. */
export function JiraFirstDialogs(): JSX.Element | null {
  const { flow } = useJiraFlow()
  const id = flow?.made?.lead ?? flow?.ticketId
  const ticket = useUi((s) => ticketWith(s, id))
  if (!flow || !ticket) return null
  if (flow.is === 'join') return <JoinWith ticket={ticket} picked={flow.other} onClose={closeJiraFlow} onJoined={(leadId) => goOnAs(leadId, ticket, flow.other!, flow.options)} />
  if (flow.is === 'page') return <CreateJiraDialog key={ticket.id} ticket={ticket} onClose={closeJiraFlow} />
  return <StartDialog key={`${ticket.id} ${flow.made !== undefined}`} ticket={ticket} options={flow.options} isJiraFirst={!flow.made} made={flow.made} onClose={closeJiraFlow} />
}

export function CreateJiraButton({ ticket }: { ticket: Ticket }): JSX.Element | null {
  if (!useCanHaveIssue(ticket)) return null
  return (
    <button type="button" className="btn btn-small btn-ghost join-button create-jira" aria-label={`Create a Jira ticket for ${ticket.key}`} title="Create a Jira ticket" data-tour="create-jira" onKeyDown={noRepeat} onClick={onPress(() => openJiraFlow({ ticketId: ticket.id, is: 'page' }))}>
      <Icon name="plus" size={11} />
      <Icon name="diamond" size={13} />
    </button>
  )
}
