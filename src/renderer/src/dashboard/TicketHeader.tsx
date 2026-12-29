import { useId, useMemo, useState } from 'react'
import { deriveAgentTree } from '@shared/agents'
import type { TdEvent } from '@shared/events'
import { ownAppName, type AppName } from '@shared/appName'
import { slackConversation, slackThreads, type ShownThread } from '@shared/slackConversation'
import { slackAbout, slackSource } from '@shared/slackThread'
import { backgroundCommands, turnStartedAt, type TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { MemoryMeter } from '../memory/MemoryMeter'
import { useGlow } from '../notices/useGlow'
import { TicketOutButton } from '../popout/TicketOut'
import { useFoundOn, type FoundAt } from '../search/foundStore'
import { Icon } from '../shell/Icon'
import { selectRowStatus, useUi } from '../store'
import { CreateJiraButton } from '../tickets/JiraFirstDialogs'
import { TicketActions } from '../tickets/TicketActions'
import { captionOf, stripHeadingMarkers } from './captionOf'
import { JiraStatus } from './JiraStatus'
import { JoinButton, JoinedHead } from './JoinedHead'
import { ModelChips, ModelNote } from './ModelChoice'
import { OriginalSwitch } from './OriginalSwitch'
import { PortChip } from './PortChip'
import { SlackArea, useThreadApps } from './SlackThread'
import { TakenOverLine } from './TakenOver'
import { TurnClock } from './TurnClock'

/** Where a ticket came from, for its link and its text. Slack and Jira text is other people's (M10): who wrote in Slack is said beside it. */
export const SOURCE: Record<AppName | 'jira' | 'manual', { name: string; link: string; text: string }> = {
  Slack: { name: 'Slack', link: 'Open in Slack', text: 'Slack thread' },
  Teams: { name: 'Teams', link: 'Open in Teams', text: 'Teams thread' },
  jira: { name: 'Jira', link: 'Open in Jira', text: 'Jira description (written by others)' },
  manual: { name: 'Manual', link: 'Open link', text: 'Description' }
}
export const sourceOf = (t: Ticket): (typeof SOURCE)[AppName] => SOURCE[t.source === 'slack' ? ownAppName(t) : t.source]

const NO_EVENTS: never[] = []

/** The status chip's words. Working counts the running helpers; the chip's dot keeps its own status colour. */
export function chipText(status: TicketStatus, helpers: number): string {
  switch (status) {
    case 'working':
    case 'helpers-running':
      return helpers > 0 ? `Working · ${helpers} ${helpers === 1 ? 'helper' : 'helpers'}` : 'Working'
    case 'needs-you':
      return 'Needs you'
    case 'your-turn':
      return 'Your turn'
    case 'ended':
      return 'Ended'
    default:
      return 'Not started'
  }
}

/** What a ticket is called by its state: on the chip, and without the number of helpers on its row. Done says more than how its session ended. */
export const stateWords = (t: Pick<Ticket, 'done'>, status: TicketStatus, helpers = 0): string => (t.done ? 'Done' : chipText(status, helpers))

/** What the last Stop left running, such as a dev server. Only while that is still known: no turn has begun since (backgroundCommands), and the process lives. */
function BackgroundNote({ status, events }: { status: TicketStatus; events: readonly TdEvent[] }) {
  const afterStop = status === 'your-turn' || status === 'helpers-running'
  const commands = useMemo(() => (afterStop ? backgroundCommands(events) : 0), [afterStop, events])
  if (commands === 0) return null
  return <span className="t-background">{`${commands} ${commands === 1 ? 'command' : 'commands'} running in the background`}</span>
}

/** "Slack threads", or without an app when they are from both. */
export const threadsOf = (apps: AppName[]): string => (apps.length === 1 ? `${apps[0]} threads` : 'threads')

/** What the folded threads of a ticket are called. When the last one got a ticket of its own, that is still said under it. */
function foldName(threads: ShownThread[], apps: AppName[]): string {
  const [only] = threads
  if (!only) return threadsOf(apps)
  if (threads.length === 1) return `${ownAppName(only.ticket)} thread (${slackConversation(only.ticket).count})`
  return `${threads.length} ${threadsOf(apps)}`
}

/**
 * The ticket's link, and what others wrote about it, folded: the text of a Jira ticket, always as plain text, and the Slack
 * threads of a started ticket. Before the start they have the main area, and nothing of them is here. What is here glows for a new
 * message; of a ticket that has none to show, the line of its link, or without one the header.
 */
function TicketSource({ ticket, isTextBelow }: { ticket: Ticket; isTextBelow: boolean }) {
  const [error, setError] = useState<string | null>(null)
  const [isOpen, setOpen] = useState(false)
  /** What became of a thread that gets a ticket of its own is said there until it is folded, also when it was the last. */
  const [hasSplit, setHasSplit] = useState(false)
  const areaId = useId()
  const source = sourceOf(ticket)
  const url = ticket.url
  const isSlack = ticket.source === 'slack'
  const text = useMemo(() => (isSlack || isTextBelow ? '' : stripHeadingMarkers(ticket.description ?? '')), [isSlack, isTextBelow, ticket.description])
  const threads = useMemo(() => slackThreads(ticket), [ticket])
  const apps = useThreadApps(ticket)
  const name = useMemo(() => foldName(threads, apps), [threads, apps])
  const hasFold = ticket.sessionId !== undefined && (threads.length > 0 || (isOpen && hasSplit))
  // One that comes later is folded, as any.
  if (isOpen && !hasFold) setOpen(false)
  // A search led to one of its messages: open, once.
  const found = useFoundOn(ticket.id)
  const [ledTo, setLedTo] = useState<FoundAt | null>(null)
  if (found && found !== ledTo) {
    setLedTo(found)
    if (hasFold) setOpen(true)
  }
  const foldGlow = useGlow(ticket.id, 'conversation', hasFold && !isOpen)
  const areaGlow = useGlow(ticket.id, 'conversation', hasFold && isOpen)
  const lineGlow = useGlow(ticket.id, 'conversation', threads.length === 0 && !hasFold)
  if (!url && !text && !hasFold) return lineGlow.className === '' ? null : <div className={`t-head-ring ${lineGlow.className}`} style={lineGlow.style} />
  const openLink = (): void => {
    if (!url) return
    setError(null)
    getApi()
      .system.openLink(url)
      .catch((err: unknown) => setError(errorMessage(err)))
  }
  return (
    <>
      <div className={`dash-source ${lineGlow.className}`.trimEnd()} style={lineGlow.style}>
        {url && (
          <button type="button" className="btn btn-small btn-ghost" title={url} onClick={openLink}>
            {source.link}
          </button>
        )}
        {hasFold && (
          <button
            type="button"
            className={`group-toggle muted small${isOpen ? ' is-open' : ''} ${foldGlow.className}`.trimEnd()}
            style={foldGlow.style}
            aria-expanded={isOpen}
            aria-controls={isOpen ? areaId : undefined}
            onClick={() => {
              setOpen(!isOpen)
              setHasSplit(false)
            }}
          >
            {name}
          </button>
        )}
        {hasFold && isOpen && threads.length > 0 && <OriginalSwitch ticketId={ticket.id} />}
        {text && (
          <details className="dash-description">
            <summary className="muted small">{source.text}</summary>
            <p className="dash-description-text">{text}</p>
          </details>
        )}
        {error && (
          <p className="inline-error small" role="alert">
            {error}
          </p>
        )}
      </div>
      {hasFold && isOpen && <SlackArea id={areaId} ticket={ticket} className={areaGlow.className} style={areaGlow.style} onSplit={() => setHasSplit(true)} />}
    </>
  )
}

/**
 * Eyebrow (key, a glowing rule, source · repo · branch, and once it is started its port, the model and effort at work and how full Claude's memory is), the light title, the caption, the status chip, for a Jira ticket the
 * chip with its status there, and the actions. The title of a Slack ticket is who wrote and where, as its conversation stands
 * below; once it is started, the title is the start of what was asked, also when the user has answered since, and who and where
 * are in the eyebrow. `isTextBelow`: the description has the page below, and is not said here again.
 */
export function TicketHeader({ ticket, isTextBelow = false }: { ticket: Ticket; isTextBelow?: boolean }) {
  const status = useUi((s) => selectRowStatus(s, ticket.id))
  const events = useUi((s) => s.events[ticket.id]) ?? NO_EVENTS
  const helpers = useMemo(() => deriveAgentTree(events).filter((n) => n.parentId !== null && n.status === 'running').length, [events])
  const repo = ticket.repoPath?.split(/[\\/]/).filter(Boolean).pop()
  const glow = useGlow(ticket.id, 'status')
  const slack = useMemo(() => slackAbout(ticket), [ticket])
  const started = ticket.sessionId !== undefined
  const heading = slack ? (started ? slack.text : slackSource(slack)) : ticket.title
  const from = slack && started ? slackSource(slack) : sourceOf(ticket).name
  const parts = [from, repo, ticket.branch].filter((p): p is string => Boolean(p))
  const caption = slack || isTextBelow ? null : captionOf(ticket.description)
  const chip = stateWords(ticket, status, helpers)
  const works = status === 'working' || status === 'helpers-running'
  const since = useMemo(() => (works ? turnStartedAt(events) : undefined), [works, events])

  return (
    <header className="t-head">
      <div className="t-eyebrow">
        <span className="t-key" title={ticket.key}>
          {ticket.key}
        </span>
        <span className="rule" aria-hidden="true" />
        <span className="t-eyebrow-rest" title={parts.join(' · ')}>
          {parts.join(' · ')}
        </span>
        <PortChip ticket={ticket} />
        <ModelChips ticket={ticket} />
        <MemoryMeter ticket={ticket} />
      </div>
      <div className="t-titlerow">
        <h1 className={`t-title${slack ? ' two-lines' : ''}`} title={slack && heading}>
          {heading}
        </h1>
        {/* The time is not in the label: a screen reader would have a new one every second. */}
        <span className={`t-chip chip-${ticket.done ? 'done' : status} ${glow.className}`} style={glow.style} role="img" aria-label={`Status: ${chip}`}>
          {ticket.done ? <Icon name="check" size={10} strokeWidth={3} /> : <i className="t-chip-dot" aria-hidden="true" />}
          <span>
            {chip}
            {since !== undefined && (
              <>
                {' · '}
                <TurnClock since={since} />
              </>
            )}
          </span>
        </span>
        <BackgroundNote status={status} events={events} />
        <JiraStatus ticket={ticket} />
        <TicketActions key={ticket.id} ticket={ticket} className="dash-actions" />
        <JoinButton ticket={ticket} />
        <CreateJiraButton ticket={ticket} />
        <TicketOutButton ticket={ticket} />
      </div>
      <ModelNote ticket={ticket} />
      <TakenOverLine ticket={ticket} />
      <JoinedHead ticket={ticket} />
      {caption && <p className="t-cap">{caption}</p>}
      <TicketSource key={ticket.id} ticket={ticket} isTextBelow={isTextBelow} />
    </header>
  )
}
