// What somebody sees of a ticket from Microsoft Teams: every word that names an app names Teams there, and Slack's own words stay.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { TicketHeader } from '../../src/renderer/src/dashboard/TicketHeader'
import { SlackArea } from '../../src/renderer/src/dashboard/SlackThread'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { useUi } from '../../src/renderer/src/store'
import { TicketCard, REST_MS } from '../../src/renderer/src/tickets/TicketCard'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { TicketRow } from '../../src/renderer/src/tickets/TicketRow'
import { asks as asksSlack, slackTicket } from '../shared/slackTickets'
import { asks, linkTo, mine, said, teamsRef, teamsTicket, tsOf } from '../shared/teams'
import { fakeMemory } from './memoryFake'

const fromSlack = (id = 's1'): Ticket => ({ ...slackTicket([asksSlack('Jane Doe', 'the refunds fail')]), id, key: id.toUpperCase() })
const fromJira = (linked: Ticket['linked']): Ticket => ({ id: 'j1', source: 'jira', key: 'ABC-1', title: 'Refunds', linked, createdAt: 1, updatedAt: 1, done: false })
const slackRefOf = (t: Ticket): NonNullable<Ticket['slack']> => ({ ...t.slack!, channelId: 'C0123ABCD' })
const cut = { ...asks(2, 'the first part…'), threadTs: tsOf(1), cut: true as const }

let openLink: ReturnType<typeof vi.fn>
beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
  openLink = vi.fn(async () => undefined)
  setApi({ memory: fakeMemory(), system: { openLink }, tickets: {}, terminal: { prefillPending: async () => false }, summary: { read: async () => null } } as unknown as TdApi)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  setApi(null)
})

const words = (el: HTMLElement): string => `${el.textContent} ${[...el.querySelectorAll('[aria-label], [title]')].map((x) => `${x.getAttribute('aria-label') ?? ''} ${x.getAttribute('title') ?? ''}`).join(' ')}`

describe('a ticket from Teams', () => {
  const t = teamsTicket('channel', [said(1, 'Budget for the spring'), cut], { url: linkTo('channel', 2) })

  it('is never called one of Slack: on its row, in its header, in its conversation', () => {
    for (const ticket of [t, { ...t, slack: { ...t.slack!, app: undefined } }, { ...t, sessionId: 's' }, { ...t, done: true }]) {
      const { container } = render(
        <>
          <ul>
            <TicketRow ticket={ticket} now={1} />
          </ul>
          <TicketHeader ticket={ticket} />
          <SlackArea ticket={ticket} />
        </>
      )
      expect(words(container)).toContain('Teams')
      expect(words(container)).not.toContain('Slack')
      // A # before a channel is Slack's.
      expect(words(container)).not.toContain('#')
      cleanup()
    }
  })

  it('has a mark of its own on the row, and says whose reply is waited for and where', () => {
    const { container, rerender } = render(<ul><TicketRow ticket={t} now={1} /></ul>)
    expect(screen.getByRole('img', { name: 'Waiting on your reply in Teams' })).toBeTruthy()
    expect(container.querySelector('.row-source [data-icon="message-square"]')).toBeTruthy()
    rerender(<ul><TicketRow ticket={{ ...t, slack: { ...t.slack!, messages: [...t.slack!.messages!, mine(3)] } }} now={1} /></ul>)
    expect(screen.getByRole('img', { name: 'Teams' })).toBeTruthy()
    rerender(<ul><TicketRow ticket={fromSlack()} now={1} /></ul>)
    expect(screen.getByRole('img', { name: 'Waiting on your reply in Slack' })).toBeTruthy()
    expect(container.querySelector('.row-source [data-icon="message-circle"]')).toBeTruthy()
  })

  it('opens in Teams from the header', () => {
    render(<TicketHeader ticket={t} />)
    fireEvent.click(screen.getByRole('button', { name: 'Open in Teams' }))
    expect(openLink).toHaveBeenCalledWith(linkTo('channel', 2))
  })

  it('says of a message that Teams cut that it did, and opens that message', () => {
    render(<SlackArea ticket={t} />)
    expect(screen.getByRole('region', { name: 'Teams conversation' })).toBeTruthy()
    const note = screen.getByText(/gave only the beginning/)
    expect(note.textContent).toContain('Teams gave only the beginning.')
    expect(note.textContent).not.toContain('The app saved')
    fireEvent.click(within(note).getByRole('button', { name: 'Open in Teams' }))
    expect(openLink).toHaveBeenCalledWith(linkTo('channel', 2))
  })

  it('says it on the card beside the list too', () => {
    vi.useFakeTimers()
    const list = { current: document.createElement('div') }
    list.current.innerHTML = `<div data-row-id="${t.id}"><button class="ticket-main"></button></div>`
    document.body.append(list.current)
    act(() => useUi.getState().setTickets([t]))
    render(<TicketCard listRef={list} />)
    fireEvent.keyDown(list.current.querySelector('button')!, { key: 'ArrowRight' })
    act(() => void vi.advanceTimersByTime(REST_MS))
    const card = screen.getByRole('dialog')
    expect(card.textContent).toContain('Teams gave only the beginning.')
    expect(card.textContent).not.toContain('Slack')
    list.current.remove()
  })

  it('promises no rest of its thread, as nothing says that a check reads it again', () => {
    act(() => useUi.setState({ settings: { ...useUi.getState().settings!, slackScope: 'all', watcherTools: ['mcp__claude_ai_Slack__slack_read_thread'] }, watcher: { state: 'idle' } }))
    render(<SlackArea ticket={{ ...t, slack: teamsRef('channel', [asks(2, 'hello')], { readAt: undefined }) }} />)
    expect(screen.queryByText(/arrives with one of the next checks/)).toBeNull()
    expect(screen.getByText('Only this message was saved')).toBeTruthy()
  })
})

describe('threads attached to a ticket from Jira', () => {
  const teams = teamsRef('channel', [asks(1, 'hello')])
  const answered = teamsRef('channel', [asks(1, 'hello'), mine(2)])

  it.each<[string, Ticket['linked'], string, string, string]>([
    ['one of Teams', [teams], 'Waiting on your reply in Teams', 'Teams thread (1)', 'Teams conversation'],
    ['one of Slack', [slackRefOf(fromSlack())], 'Waiting on your reply in Slack', 'Slack thread (1)', 'Slack conversation'],
    ['one of each', [teams, slackRefOf(fromSlack())], 'Waiting on your reply in Slack and Teams', '2 threads', 'Conversation'],
    ['one of each, of which that of Slack waits', [answered, slackRefOf(fromSlack())], 'Waiting on your reply in Slack', '2 threads', 'Conversation']
  ])('%s', (_, linked, waits, fold, region) => {
    const t = { ...fromJira(linked), sessionId: 's' }
    render(
      <>
        <ul>
          <TicketRow ticket={t} now={1} />
        </ul>
        <TicketHeader ticket={t} />
      </>
    )
    expect(screen.getByRole('img', { name: waits })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: fold }))
    expect(screen.getByRole('region', { name: region })).toBeTruthy()
  })

  it('each opens in its own app', () => {
    render(<SlackArea ticket={fromJira([teams, slackRefOf(fromSlack())])} />)
    const links = screen.getAllByRole('button', { name: /^Open in/ }).map((b) => `${b.textContent} ${new URL(b.title).hostname}`)
    expect(links.toSorted()).toEqual(['Open in Slack x.slack.com', 'Open in Teams teams.microsoft.com'])
  })
})

describe('the filter Teams', () => {
  const pills = (): string[] => within(screen.getByRole('group', { name: 'Source' })).getAllByRole('button').map((b) => b.textContent ?? '')
  const rows = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-row-id]')].map((r) => r.dataset['rowId']!).toSorted()
  const teams = teamsTicket('chat', [asks(1, 'hello')], { id: 't1' })
  const set = (tickets: Ticket[]): void => act(() => useUi.setState({ tickets: Object.fromEntries(tickets.map((t) => [t.id, t])) }))

  it('is there once there is a ticket of Teams, and each app has its own tickets', () => {
    set([fromSlack(), fromJira(undefined)])
    render(<TicketList onNew={() => undefined} />)
    expect(pills()).toEqual(['All', 'Slack', 'Jira'])
    set([fromSlack(), teams, fromJira([teamsRef('group', [asks(1, 'hello')])])])
    // The small sign says that nobody has tried it with a real account; the name of the button stays.
    expect(pills()).toEqual(['All', 'Slack', 'Teamsβ', 'Jira'])
    expect(screen.getByRole('button', { name: 'Teams' }).title).toBe('Beta: not yet tried with a real Teams account')
    fireEvent.click(screen.getByRole('button', { name: 'Teams' }))
    expect(rows()).toEqual(['j1', 't1'])
    fireEvent.click(screen.getByRole('button', { name: 'Slack' }))
    expect(rows()).toEqual(['s1'])
  })

  it('goes with the last such ticket, and then hides nothing', async () => {
    set([fromSlack(), teams])
    render(<TicketList onNew={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: 'Teams' }))
    set([fromSlack()])
    await waitFor(() => expect(rows()).toEqual(['s1']))
    // With Slack alone there is nothing to choose any more.
    expect(screen.queryByRole('group', { name: 'Source' })).toBeNull()
  })
})
