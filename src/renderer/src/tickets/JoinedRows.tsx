// What a row of the list has of the tickets that are joined to its own: the small sign with their number, and below the row each of them, with the
// way back (docs/architecture/joined.md).
import { useState, type JSX } from 'react'
import { createPortal } from 'react-dom'
import { ownAppName } from '@shared/appName'
import { knows, othersIn } from '@shared/joined'
import { isWaiting } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { getApi } from '../api'
import { isOwnWindow } from '../popout/ownWindow'
import { Icon, type IconName } from '../shell/Icon'
import { usePhone } from '../shell/usePhone'
import { noRepeat } from '../terminal/presses'
import { selectRunning, shownFor, useUi } from '../store'
import { Dialog } from './Dialog'
import { separateTicket, toggleJoined, keysOf, useJoins } from './joinTickets'
import { isItselfFrom, type SourceFilter } from './sourceFilter'
import { onPress } from './TodoButton'
import { rowOf } from './TicketRow'
import { repoName, sameRepo } from '../util/repoPath'

/** Where a ticket is from: its sign on a tile of its colour, as on a row. Only a bubble is filled, while somebody waits. */
export function SourceTile({ ticket }: { ticket: Ticket }): JSX.Element {
  const app = ticket.source === 'slack' ? ownAppName(ticket) : undefined
  const waits = app !== undefined && isWaiting(ticket)
  const icon: IconName = app === 'Slack' ? 'message-circle' : app === 'Teams' ? 'message-square' : ticket.source === 'jira' ? 'diamond' : 'pencil'
  const name = app ?? (ticket.source === 'jira' ? 'Jira' : 'Your own')
  return (
    <span className={`row-source is-${app === undefined ? ticket.source : app.toLowerCase()}${waits ? ' is-waiting' : ''}`} role="img" aria-label={name} title={name}>
      <Icon name={icon} size={12} />
    </span>
  )
}

/** "2 joined tickets: SLACK-8 and SLACK-10". */
const joinedWords = (ticket: Ticket): string => `${othersIn(ticket).length} joined ${othersIn(ticket).length === 1 ? 'ticket' : 'tickets'}: ${keysOf(othersIn(ticket))}`

/** What the sign says, for a screen reader, in a narrow window: there it is no button (joined.css). */
export const JoinedNames = ({ ticket }: { ticket: Ticket }): JSX.Element | null => (usePhone() ? <span className="sr-only">{joinedWords(ticket)}</span> : null)

/** "+2". It lies over a place of the same size at the end of the row's line, as no button can stand in the row's own. */
export function JoinedSign({ ticket, tabIndex, describedBy }: { ticket: Ticket; tabIndex: number; describedBy: string }): JSX.Element | null {
  const others = othersIn(ticket)
  const isOpen = useJoins((s) => ticket.id in s.open)
  if (others.length === 0) return null
  const words = joinedWords(ticket)
  return (
    <button type="button" className="row-joined" data-control="joined" data-tour="joined" tabIndex={tabIndex} aria-label={words} aria-describedby={describedBy} aria-expanded={isOpen} title={words} onKeyDown={noRepeat} onClick={onPress(() => toggleJoined(ticket.id))}>
      +{others.length}
    </button>
  )
}

/** The key of the lead whose Claude has read of this ticket: it goes on knowing that. */
function readBy(ticket: Ticket): string | undefined {
  const ui = useUi.getState()
  const lead = ui.tickets[shownFor(ui, ticket.id) ?? '']
  return lead && knows(lead, ticket, ui.events[lead.id] ?? [], selectRunning(ui, lead.id) !== false) ? lead.key : undefined
}

/**
 * "Separate" for one ticket: it is by itself again, with all that it has. It asks only where something of it stays behind, in what Claude knows.
 * `onError`: why it was not separated, for the place around it.
 */
export function SeparateButton({ ticket, className = 'btn btn-small', tabIndex, onError }: { ticket: Ticket; className?: string; tabIndex?: number; onError(message: string | null): void }): JSX.Element {
  const [isGoing, setGoing] = useState(false)
  /** The key of the ticket whose Claude knows of it, while the dialog says so. */
  const [asks, setAsks] = useState<string | null>(null)
  const press = (): void => {
    // That gives it a row, which is for the app to show.
    if (isOwnWindow()) return getApi().popouts.openPage('thread')
    const lead = readBy(ticket)
    if (lead === undefined) void separate()
    else setAsks(lead)
  }
  const separate = async (): Promise<void> => {
    if (isGoing) return
    setAsks(null)
    setGoing(true)
    onError(null)
    const reason = await separateTicket(ticket.id)
    setGoing(false)
    if (reason !== undefined) onError(reason)
  }
  return (
    <>
      <button type="button" className={className} data-control={`separate ${ticket.id}`} tabIndex={tabIndex} aria-label={`Separate ${ticket.key}`} aria-disabled={isGoing || undefined} title="It has its own row and page again, as before" onKeyDown={noRepeat} onClick={onPress(press)}>
        Separate
      </button>
      {asks !== null &&
        createPortal(
          <Dialog title={`Separate ${ticket.key}?`} onClose={() => setAsks(null)}>
            <div className="form">
              <p>
                {ticket.key} has its own row and page again, with all that it had. Claude in {asks} still knows what it was told of it.
              </p>
              <div className="dialog-actions">
                <button type="button" className="btn" onClick={() => setAsks(null)}>
                  Cancel
                </button>
                <button type="button" className="btn btn-primary" onClick={onPress(() => void separate())}>
                  Separate
                </button>
              </div>
            </div>
          </Dialog>,
          document.body
        )}
    </>
  )
}

/** Below the row of the lead, once its sign was pressed. */
export function JoinedRows({ ticket, tabIndex, onError }: { ticket: Ticket; tabIndex: number; onError(message: string | null): void }): JSX.Element | null {
  const isOpen = useJoins((s) => ticket.id in s.open)
  const others = othersIn(ticket)
  if (!isOpen || others.length === 0) return null
  return (
    <ul className="row-others" aria-label={`Joined to ${ticket.key}`}>
      {others.map((t) => {
        const { label, text } = rowOf(t, false)
        const words = t.source === 'slack' ? `${label}: ${text}` : text
        return (
          <li key={t.id} className="row-other">
            <SourceTile ticket={t} />
            <span className="other-key">
              {t.key}
              {isWaiting(t) && <span className="sr-only"> Waiting on your reply</span>}
            </span>
            <span className="other-text" dir="auto" title={words}>
              {words}
            </span>
            <SeparateButton ticket={t} className="btn btn-small btn-ghost" tabIndex={tabIndex} onError={onError} />
          </li>
        )
      })}
    </ul>
  )
}

const FROM: Record<Exclude<SourceFilter, 'all'>, string> = { slack: 'Slack', teams: 'Teams', jira: 'Jira', manual: 'your own' }
/** The same for the filter for a repo: "With SLACK-8 in tax". */
function whyInRepo(ticket: Ticket, repo: string): string | undefined {
  const isOf = (t: Ticket): boolean => t.repoPath !== undefined && sameRepo(t.repoPath, repo)
  const its = othersIn(ticket).filter(isOf)
  return its.length === 0 || isOf(ticket) ? undefined : `With ${keysOf(its)} in ${repoName(repo)}`
}

/** Why a row stands under a filter that its own ticket does not pass: "With SLACK-8 from Slack". */
export function whyUnder(ticket: Ticket, source: SourceFilter, repo?: string): string | undefined {
  if (source === 'all' || isItselfFrom(ticket, source)) return repo === undefined ? undefined : whyInRepo(ticket, repo)
  const its = othersIn(ticket).filter((t) => isItselfFrom(t, source))
  return its.length === 0 ? undefined : `With ${keysOf(its)} ${source === 'manual' ? 'of your own' : `from ${FROM[source]}`}`
}
