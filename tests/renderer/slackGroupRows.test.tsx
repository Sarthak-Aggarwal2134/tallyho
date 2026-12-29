import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { SlackThread } from '../../src/renderer/src/dashboard/SlackThread'
import { useUi } from '../../src/renderer/src/store'
import { groupOf } from '../../src/renderer/src/tickets/searchTickets'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { mine, MINUTE, slackTicket, tsAt } from '../shared/slackTickets'

const GROUP = 'S0EXAMPLE1'
const DAY = 86_400_000
const tag = (at: number): SlackMessage => ({ ts: tsAt(at), author: 'Ravi Oduya', text: `<!subteam^${GROUP}> can somebody look?`, groups: [GROUP] })
const now = Date.now()
const row = (id: string, messages: SlackMessage[], over: Partial<Ticket> = {}): Ticket => ({ ...slackTicket(messages), id, key: `SLACK-${id}`, ...over })
const show = (...tickets: Ticket[]): void => {
  useUi.setState({ tickets: Object.fromEntries(tickets.map((t) => [t.id, t])), settings: { ...defaultSettings, teamHandles: [GROUP], groupNames: { [GROUP]: 'shop-devs' } }, mentionsOpen: true, listView: 'status' })
  render(<TicketList onNew={() => undefined} />)
}
const under = (heading: RegExp): HTMLElement => screen.getByRole('heading', { name: heading }).closest('section') ?? screen.getByRole('heading', { name: heading }).parentElement!.parentElement!

const notForMe = vi.fn()
beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  setApi({ tickets: { notForMe } } as unknown as TdApi)
})
afterEach(cleanup)

it('goes by the time: a tag of a group has its place for three days, and To do or a session go before it', () => {
  const t = row('1', [tag(now - 5 * MINUTE)])
  expect(groupOf(t, 'not-started', now)).toBe('toGroups')
  expect(groupOf(t, 'not-started', now + 3 * DAY)).toBe('mentions')
  expect(groupOf({ ...t, todo: { at: 1 } }, 'not-started', now)).toBe('todo')
  expect(groupOf({ ...t, sessionId: 's' }, 'working', now)).toBe('working')
  expect(groupOf(row('1', [tag(now - 5 * MINUTE), mine('on it', now - MINUTE)]), 'not-started', now)).toBe('mentions')
})

it('stands below "Waiting on your reply" with the name of the group, and another ticket has only the sign', () => {
  const jira: Ticket = { id: 'SHOP-1', source: 'jira', key: 'SHOP-1', title: 'Retry rules', linked: [slackTicket([tag(now - MINUTE)]).slack!], createdAt: 1, updatedAt: 1, done: false }
  show(row('1', [tag(now - 5 * MINUTE)]), jira)
  expect(within(under(/^To your Slack groups/)).getByText('shop-devs')).toBeTruthy()
  expect(within(under(/^Not running/)).getByRole('img', { name: 'shop-devs was asked in its thread' })).toBeTruthy()
  expect(screen.queryByText('Waiting on your reply')).toBeNull()
})

it('"Not for me" sends it to "Other mentions"', async () => {
  const t = row('1', [tag(now - 5 * MINUTE)])
  notForMe.mockResolvedValue({ ...t, slack: { ...t.slack!, notForMe: true } })
  show(t)
  fireEvent.contextMenu(document.querySelector('[data-row-id="1"]')!)
  await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name: /^Not for me/ })))
  expect(notForMe).toHaveBeenCalledWith('1')
  expect(under(/^Other mentions/)).toBeTruthy()
  expect(screen.queryByText('To your Slack groups')).toBeNull()
})

it('says on the message which group was asked', () => {
  const t = row('1', [tag(now - 5 * MINUTE)])
  useUi.setState({ tickets: { 1: t }, settings: { ...defaultSettings, groupNames: { [GROUP]: 'shop-devs' } } })
  render(<SlackThread ticket={t} />)
  expect(screen.getByText('Asked shop-devs')).toBeTruthy()
  expect(screen.queryByText('Asked you')).toBeNull()
})
