import { memo, useId, useLayoutEffect, useRef, useState } from 'react'
import { appNames, ownAppName, type AppName } from '@shared/appName'
import { jiraStatusShort } from '@shared/jira'
import { othersIn, partsOf } from '@shared/joined'
import { NOTE_MAY_BE_THERE } from '@shared/newTicket'
import { slackThreads } from '@shared/slackConversation'
import { groupName, groupsAsked, isToGroup } from '@shared/slackGroups'
import { isWaiting, slackPreview, slackSource } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { isTodo, todoLabel, todoPreview } from '@shared/todo'
import { useJiraStatus } from '../dashboard/JiraStatus'
import { stateWords, threadsOf } from '../dashboard/TicketHeader'
import { UnreadDot } from '../notices/UnreadDot'
import { useGlow } from '../notices/useGlow'
import { SameSign } from '../same/SameSign'
import { Icon, type IconName } from '../shell/Icon'
import { selectRowStatus, useUi } from '../store'
import { openBeside } from '../terminal/rest'
import { rowTime, shortAge, sourceTimeLabel } from '../util/time'
import { carryTicket } from './dragRow'
import { JoinedNames, JoinedRows, JoinedSign, whyUnder } from './JoinedRows'
import { repoFilterOf } from './searchTickets'
import { TickButton, TodoButton } from './TodoButton'

const LIST = new Intl.ListFormat('en-GB')
const APP_ICON: Record<AppName, IconName> = { Slack: 'message-circle', Teams: 'message-square' }
const SOURCE_ICON: Record<'jira' | 'manual', IconName> = { jira: 'diamond', manual: 'pencil' }

/** What a row says of a ticket. One from Slack reads like an inbox: who wrote, and the message. In To do it is the tagged message. */
export function rowOf(t: Ticket, inTodo: boolean): { label: string; tooltip: string; text: string } {
  const slack = t.source === 'slack' ? (inTodo ? todoPreview(t) : slackPreview(t)) : undefined
  if (!slack) return { label: t.key, tooltip: t.key, text: inTodo ? todoLabel(t) : t.title }
  return { label: slack.author ?? slack.where, tooltip: slackSource(slack), text: slack.text }
}

/** "Waiting on your reply in Slack and Teams": only the apps of the threads that wait. */
const waitsIn = (t: Ticket): string => `Waiting on your reply in ${appNames(slackThreads(t).flatMap((x) => (x.waits && x.ticket.slack ? [x.ticket.slack] : []))).join(' and ')}`

interface RowBase {
  ticket: Ticket
  inTodo?: boolean
  now: number
  isStop?: boolean
  under?: string
}
/** Whoever draws a row with a card beside it also takes the ask for its menu: a right click that did nothing would not be noticed. */
type RowProps = RowBase & ({ hasCard: true; onMenu(id: string): void } | { hasCard?: false; onMenu?: undefined })

/**
 * One ticket in the sidebar. A status dot, a tile that says where it is from, and beside them line 1: key or who wrote in Slack or Teams, what Jira says of it, age. Below it the
 * title on one line, or a Slack message on two. Long text ends in an ellipsis with the full text as a tooltip. The status has words
 * for screen readers and a shape of its own, never colour alone. News glows once and leaves a dot beside the age. The Slack threads
 * of a ticket that is not from Slack have a bubble at the end of the title. A bubble is filled while a thread waits. Drawn again
 * only for its own ticket and when time goes on (`now`): the list draws itself for each notice.
 *
 * What is tagged for later has a mark. Beside the row's own button is one that sets the tag and takes it off, and in the group To
 * do (`inTodo`) one that ticks it; there the age is that of the tag. Both are described by who and what the row says, and Tab reaches
 * them, as the row itself, only on the one row where it stops (`isStop`, useRowStop.ts). `hasCard`: a card beside the list says all of
 * it (TicketCard.tsx), so there is no tooltip with the same words. There too it can be opened beside the ticket at hand: with ⌥, in the
 * menu of a right click, or by dragging it into the page (DropBeside.tsx). Of one that leads others a small sign has their number, and shows them
 * below it (JoinedRows.tsx). Dragged onto the heading of a folder it goes into that. `under`: the task it stands under in a folder, one step in.
 */
export const TicketRow = memo(function TicketRow({ ticket, inTodo = false, now, isStop = true, hasCard = false, under, onMenu }: RowProps) {
  const status = useUi((s) => selectRowStatus(s, ticket.id))
  const selected = useUi((s) => s.selectedId === ticket.id)
  const isBeside = useUi((s) => s.beside.includes(ticket.id))
  const isOut = useUi((s) => s.out.includes(ticket.id))
  const why = useUi((s) => (hasCard ? whyUnder(ticket, s.sourceFilter, repoFilterOf(s.repoFilter, s.settings?.repos)) : undefined))
  const maybeSent = partsOf(ticket).find((t) => t.note?.isOpen && !t.note.isRead)
  const glow = useGlow(ticket.id)
  const rowRef = useRef<HTMLLIElement>(null)
  const [error, setError] = useState<string | null>(null)
  const { label, tooltip, text } = rowOf(ticket, inTodo)
  const state = stateWords(ticket, status)
  const inJira = useJiraStatus(ticket)
  const isShort = inJira !== undefined && jiraStatusShort(inJira) !== inJira
  const isSlack = ticket.source === 'slack'
  const app = ownAppName(ticket)
  const from = isSlack ? (app === 'Teams' ? 'teams' : 'slack') : ticket.source
  const refs = isSlack ? [] : slackThreads(ticket).flatMap((x) => x.ticket.slack ?? [])
  const threads = refs.length
  const joined = othersIn(ticket).length
  const apps = appNames(refs)
  const waits = isWaiting(ticket)
  const waitWords = waits ? waitsIn(ticket) : undefined
  const threadWords = waitWords ?? (threads === 1 ? `${apps[0]} thread` : `${threads} ${threadsOf(apps)}`)
  const names = useUi((s) => s.settings?.groupNames)
  const asked = groupsAsked(ticket, now).map((id) => groupName(id, names))
  // There it is what the row is about. On any other row it is a sign.
  const isForGroup = asked.length > 0 && isToGroup(ticket, now)
  const askedWords = `${LIST.format([...new Set(asked)])} ${asked.length === 1 ? 'was' : 'were'} asked in its thread`
  const [whoId, whatId] = [useId(), useId()]
  const own = { tabIndex: isStop ? 0 : -1, describedBy: `${whoId} ${whatId}`, onError: setError }
  const title = (
    <span id={whatId} className={`ticket-title${isSlack ? ' two-lines' : ''}`} title={hasCard ? undefined : text}>
      {text}
    </span>
  )

  // In the phone layout the list scrolls sideways; keep the chosen ticket in view. In a layout effect, so before the list
  // makes the row glide (useListMotion): it scrolls to the row's place, not to where the glide starts.
  useLayoutEffect(() => {
    if (selected) rowRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [selected])

  const open = (isBesideWanted: boolean): void => {
    if (isBesideWanted) return openBeside(ticket.id)
    const ui = useUi.getState()
    ui.setView('dashboard')
    ui.select(ticket.id)
  }

  return (
    <li
      ref={rowRef}
      data-row-id={ticket.id}
      className={`ticket-row${selected ? ' is-selected' : isBeside ? ' is-beside' : ''}${under === undefined ? '' : ' is-under'} ${glow.className}`}
      style={glow.style}
      draggable={hasCard}
      onDragStart={(e) => carryTicket(e, ticket.id)}
      onContextMenu={(e) => {
        if (!onMenu) return
        e.preventDefault()
        onMenu(ticket.id)
      }}
    >
      <button
        type="button"
        className="ticket-main"
        tabIndex={own.tabIndex}
        aria-current={selected}
        aria-keyshortcuts={hasCard ? 'ArrowRight Alt+Enter' : undefined}
        // A key that is held down opens it once, and so does a double click.
        onKeyDown={(e) => {
          if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault()
        }}
        onClick={(e) => e.detail <= 1 && open(e.altKey)}
      >
        <span className={`row-dot dot-${status}`} role="img" aria-label={`Status: ${state}`} />
        {/* In a colour of its own for each app, and a sign too. The key says the source of the other two. */}
        <span className={`row-source is-${from}${isSlack && waits ? ' is-waiting' : ''}`} {...(isSlack ? { role: 'img', 'aria-label': waitWords ?? app, title: waitWords } : { 'aria-hidden': true })}>
          <Icon name={isSlack ? APP_ICON[app] : SOURCE_ICON[ticket.source as 'jira' | 'manual']} size={12} />
        </span>
        <span className="row-body">
          <span className="row-meta">
            <span id={isSlack ? undefined : whoId} className={`row-key${isSlack ? ' is-person' : ''}`} title={tooltip} aria-hidden={isSlack || undefined}>
              {label}
            </span>
            {/* Where the message was written is not on the row, but it is spoken. */}
            {isSlack && (
              <span id={whoId} className="sr-only">
                {tooltip}
              </span>
            )}
            {inJira && (
              <span className="row-jira" title={`Jira: ${inJira}`} aria-hidden={isShort || undefined}>
                {jiraStatusShort(inJira)}
              </span>
            )}
            {isShort && <span className="sr-only">{inJira}</span>}
            <span className="row-status" aria-hidden="true">
              {state}
            </span>
            {isTodo(ticket) && (
              <span className="row-mark" role="img" aria-label="To do">
                <Icon name="bookmark" size={11} />
              </span>
            )}
            {asked.length > 0 && !isForGroup && (
              <span className="row-group-sign" role="img" aria-label={askedWords} title={askedWords}>
                <Icon name="users" size={11} />
              </span>
            )}
            <SameSign ticketId={ticket.id} />
            {isOut && (
              <span className="row-out" role="img" aria-label="In its own window" title="In its own window">
                <Icon name="picture-in-picture-2" size={11} />
              </span>
            )}
            {glow.unread && <UnreadDot needsYou={glow.needsYou} />}
            <span className="row-age" title={sourceTimeLabel(ticket, now, inTodo)}>
              {shortAge(rowTime(ticket, inTodo).at, now)}
            </span>
          </span>
          {threads === 0 && joined === 0 ? (
            title
          ) : (
            <span className="row-line">
              {title}
              {threads > 0 && (
                <span className={`row-thread${waits ? ' is-waiting' : ''}`} role="img" aria-label={threadWords} title={threadWords}>
                  <Icon name={apps.length === 1 ? APP_ICON[apps[0]!] : 'message-circle'} size={12} />
                </span>
              )}
              {joined > 0 && (
                <span className="row-joined-place" aria-hidden="true">
                  +{joined}
                </span>
              )}
              {joined > 0 && <JoinedNames ticket={ticket} />}
            </span>
          )}
          {isForGroup && (
            <span className="row-group">
              <Icon name="users" size={11} />
              <span className="sr-only">To </span>
              <span className="row-group-name" dir="auto">{[...new Set(asked)].join(', ')}</span>
            </span>
          )}
          {why && <span className="row-why">{why}</span>}
          {maybeSent && <span className="row-why">{maybeSent.id === ticket.id ? '' : `${maybeSent.key}: `}{NOTE_MAY_BE_THERE}</span>}
        </span>
      </button>
      <JoinedSign ticket={ticket} tabIndex={own.tabIndex} describedBy={own.describedBy} />
      {under !== undefined && <span className="sr-only">Under {under}</span>}
      {isBeside && <span className="sr-only">Open beside</span>}
      {inTodo && <TickButton ticket={ticket} className="row-tick" {...own} />}
      <TodoButton ticket={ticket} className="row-todo" {...own} />
      <JoinedRows ticket={ticket} tabIndex={own.tabIndex} onError={setError} />
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </li>
  )
})
