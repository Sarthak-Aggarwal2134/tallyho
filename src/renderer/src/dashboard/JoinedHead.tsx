// In the header of a ticket: those that are joined to it, each with the way to where it came from and the way back, and the way to join another one
// (docs/architecture/joined.md).
import { useState, type JSX } from 'react'
import { othersIn } from '@shared/joined'
import { slackAbout, slackSource } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { isOwnWindow } from '../popout/ownWindow'
import { Icon } from '../shell/Icon'
import { selectStatus, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { SeparateButton, SourceTile } from '../tickets/JoinedRows'
import { JoinWith } from '../tickets/JoinWith'
import { onPress } from '../tickets/TodoButton'
import { stripHeadingMarkers } from './captionOf'
import { JiraStatus, useJiraStatus } from './JiraStatus'
import { sourceOf, stateWords } from './TicketHeader'

const JOIN_WORDS = 'Join with another ticket about the same work'

export function JoinButton({ ticket }: { ticket: Ticket }): JSX.Element | null {
  const [isOpen, setOpen] = useState(false)
  // What makes one row of two is for the app to show.
  if (isOwnWindow()) return null
  return (
    <>
      <button type="button" className="btn btn-small btn-ghost join-button" aria-label={`Join ${ticket.key} with another ticket`} title={JOIN_WORDS} data-tour="join" onKeyDown={noRepeat} onClick={onPress(() => setOpen(true))}>
        <Icon name="link-2" size={13} />
      </button>
      {isOpen && (
        <JoinWith
          ticket={ticket}
          onClose={() => setOpen(false)}
          onJoined={() => {
            setOpen(false)
            // The page can be that of the lead by now, with a button of its own.
            setTimeout(() => (document.activeElement === null || document.activeElement === document.body) && document.querySelector<HTMLElement>('.join-button')?.focus())
          }}
        />
      )}
    </>
  )
}

function Other({ ticket, onError }: { ticket: Ticket; onError(message: string | null): void }): JSX.Element {
  const status = useUi((s) => selectStatus(s, ticket.id))
  const inJira = useJiraStatus(ticket)
  // Who and where: what was written there stands below.
  const about = slackAbout(ticket)
  const words = about ? slackSource(about) : ticket.title
  const url = ticket.url
  const name = (
    <>
      <SourceTile ticket={ticket} />
      <span className="other-key">{ticket.key}</span>
      <span className="other-text" dir="auto" title={ticket.branch === undefined ? words : `${words} (${ticket.branch})`}>
        {words}
      </span>
    </>
  )
  const openLink = (): void => {
    onError(null)
    getApi()
      .system.openLink(url ?? '')
      .catch((err: unknown) => onError(errorMessage(err)))
  }
  return (
    <li className="joined-other">
      {url ? (
        <button type="button" className="joined-open" aria-label={`${sourceOf(ticket).link.replace('Open', `Open ${ticket.key}`)}`} title={sourceOf(ticket).link} onClick={openLink}>
          {name}
        </button>
      ) : (
        <span className="joined-open">{name}</span>
      )}
      {/* Paused by the join. One that runs all the same was begun by an older version of the app, or while its lead could not be read. */}
      {ticket.sessionId !== undefined && <span className="muted small">{status === 'ended' ? 'Its session is paused' : `Has a session of its own: ${stateWords(ticket, status)}`}</span>}
      {/* The window of one ticket changes that one alone. */}
      {isOwnWindow() ? inJira && <span className="muted small">{inJira}</span> : <JiraStatus ticket={ticket} />}
      <SeparateButton ticket={ticket} className="btn btn-small btn-ghost" onError={onError} />
    </li>
  )
}

export function JoinedHead({ ticket }: { ticket: Ticket }): JSX.Element | null {
  const [error, setError] = useState<string | null>(null)
  const others = othersIn(ticket)
  if (others.length === 0) return null
  // Those of Slack stand below, with the threads.
  const described = others.flatMap((t) => (t.source === 'slack' || !t.description?.trim() ? [] : [{ t, text: stripHeadingMarkers(t.description) }]))
  return (
    <section className="joined-head" aria-label={`Joined to ${ticket.key}`}>
      <ul className="joined-list">
        {others.map((t) => (
          <Other key={t.id} ticket={t} onError={setError} />
        ))}
      </ul>
      {described.map(({ t, text }) => (
        <details key={t.id} className="dash-description">
          <summary className="muted small">
            {t.key}: {sourceOf(t).text}
          </summary>
          <p className="dash-description-text">{text}</p>
        </details>
      ))}
      {error !== null && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
