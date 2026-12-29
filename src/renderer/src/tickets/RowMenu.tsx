import { useLayoutEffect, useState, type RefObject } from 'react'
import { othersIn } from '@shared/joined'
import { isToGroup } from '@shared/slackGroups'
import { OutItems } from '../popout/OutItems'
import { ChipMenu } from '../shell/ChipMenu'
import { useUi } from '../store'
import { openBeside } from '../terminal/rest'
import { useCanHaveIssue } from './JiraFirst'
import { openJiraFlow } from './jiraFlow'
import { keysOf } from './joinTickets'
import { chatToLeaveOut, leaveOut, notForMe, ticketsOfChat } from './leaveOut'
import { nameOfFolder } from './moveTicket'

const LIST = new Intl.ListFormat('en-GB')

/**
 * What a menu of the list hangs on, a row or a heading, as it stands after each drawing: a row that goes to another group is a new
 * element, and a menu of its own would go with the old one. The keyboard would then be nowhere, and a session that comes up at that moment
 * would get the next Enter. Null at first, and once there is none any more (`onGone`).
 */
export function useMenuPlace(listRef: RefObject<HTMLElement | null>, selector: string, onGone: () => void): HTMLElement | null {
  const [place, setPlace] = useState<HTMLElement | null>(null)
  // Before anybody can press a key.
  useLayoutEffect(() => {
    const now = listRef.current?.querySelector<HTMLElement>(selector) ?? null
    if (now === null) onGone()
    else setPlace(now)
  })
  return place
}

/** The menu of a row belongs to the list and knows its ticket. An id has only letters, digits, dots, dashes and underscores (TICKET_ID_PATTERN). */
export function ListMenu({ listRef, ticketId, name, onOpen, onMove, onJoin, onClose }: { listRef: RefObject<HTMLElement | null>; ticketId: string; name: string; onOpen(): void; onMove(): void; onJoin(): void; onClose(isRowGone: boolean): void }) {
  const row = useMenuPlace(listRef, `[data-row-id="${ticketId}"] .ticket-main`, () => onClose(true))
  if (!row) return null
  return (
    <RowMenu
      row={row}
      ticketId={ticketId}
      name={name}
      onOpen={onOpen}
      onMove={onMove}
      onJoin={onJoin}
      onClose={(toRow) => {
        onClose(false)
        if (toRow) row.focus()
      }}
    />
  )
}

/** What a right click on a row offers. The keyboard has Enter and ⌥Enter on the row itself. */
function RowMenu({ row, ticketId, name, onOpen, onMove, onJoin, onClose }: { row: HTMLElement; ticketId: string; name: string; onOpen(): void; onMove(): void; onJoin(): void; onClose(toRow: boolean): void }) {
  const hasRoom = useUi((s) => s.room > 1)
  const isActive = useUi((s) => s.selectedId === ticketId)
  const isOut = useUi((s) => s.out.includes(ticketId))
  const ticket = useUi((s) => s.tickets[ticketId])
  const tickets = useUi((s) => s.tickets)
  const running = useUi((s) => s.running)
  const startingSince = useUi((s) => s.startingSince)
  const chat = ticket && chatToLeaveOut(ticket, Object.values(tickets))
  const toDone = chat ? ticketsOfChat(chat, { tickets, running, startingSince }).map((t) => t.key) : []
  const isLeftOut = useUi((s) => s.settings?.leftOutChats.some((c) => c.channelId === chat?.channelId) !== false)
  const folder = useUi((s) => nameOfFolder(s, ticketId))
  const others = ticket ? othersIn(ticket) : []
  const canHaveIssue = useCanHaveIssue(ticket)
  const why = isOut ? 'It is in its own window' : !hasRoom ? 'Needs a wider window' : isActive ? 'It is open' : undefined
  return (
    <ChipMenu chip={row} label={name} onClose={onClose}>
      {() => (
        <>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="jira-item"
            onClick={() => {
              onClose(false)
              onOpen()
            }}
          >
            <span className="jira-text">Open</span>
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="jira-item"
            disabled={why !== undefined}
            onClick={() => {
              onClose(true)
              openBeside(ticketId)
            }}
          >
            <span className="jira-text">
              Open beside
              <span className="jira-needs">{why ?? '⌥Enter or ⌥click on the row'}</span>
            </span>
          </button>
          <OutItems ticketId={ticketId} onPick={() => onClose(true)} />
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="jira-item"
            // The dialog gives the keyboard back to the row.
            onClick={() => {
              onClose(true)
              onMove()
            }}
          >
            <span className="jira-text">
              Move to folder
              {folder !== undefined && (
                <span className="jira-needs" dir="auto">
                  Now in {folder}
                </span>
              )}
            </span>
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="jira-item"
            // As with the folder, the dialog gives the keyboard back.
            onClick={() => {
              onClose(true)
              onJoin()
            }}
          >
            <span className="jira-text">
              Join with …
              <span className="jira-needs">{others.length > 0 ? `${keysOf(others)} ${others.length === 1 ? 'is' : 'are'} joined to it` : 'Another ticket about the same work'}</span>
            </span>
          </button>
          {ticket && isToGroup(ticket, Date.now()) && (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="jira-item"
              onClick={() => {
                onClose(true)
                void notForMe(ticketId)
              }}
            >
              <span className="jira-text">
                Not for me
                <span className="jira-needs">It goes to Other mentions, and comes back only when somebody mentions you</span>
              </span>
            </button>
          )}
          {canHaveIssue && (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="jira-item"
              onClick={() => {
                onClose(true)
                openJiraFlow({ ticketId, is: 'page' })
              }}
            >
              <span className="jira-text">
                Create a Jira ticket
                <span className="jira-needs">Joined with this one</span>
              </span>
            </button>
          )}
          {chat && !isLeftOut && (
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className="jira-item"
              onClick={() => {
                onClose(true)
                void leaveOut(chat)
              }}
            >
              <span className="jira-text">
                Leave out messages from {chat.name}
                <span className="jira-needs">No tickets and no alerts from now on.{toDone.length > 0 && ` ${LIST.format(toDone)} ${toDone.length === 1 ? 'goes' : 'go'} to Done.`}</span>
              </span>
            </button>
          )}
        </>
      )}
    </ChipMenu>
  )
}
