import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { listenForNotices, noticeStore, receive } from '../../src/renderer/src/notices/noticeStore'
import { NoticeVoice } from '../../src/renderer/src/notices/NoticeVoice'
import { selectQuestionCount } from '../../src/renderer/src/questions/questionsStore'
import { useUi } from '../../src/renderer/src/store'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { MINUTE, slackTicket, tsAt } from '../shared/slackTickets'

// Invented.
const GROUP = 'S0EXAMPLE1'
const now = Date.now()
const tag = (ago: number, author = 'Ravi Oduya'): SlackMessage => ({ ts: tsAt(now - ago * MINUTE), author, text: `<!subteam^${GROUP}> can somebody look?`, groups: [GROUP] })
const row = (id: string, messages: SlackMessage[]): Ticket => ({ ...slackTicket(messages), id, key: id })
const tell = (visible: boolean, selectedId: string | null, ...ids: string[]): void => act(() => receive(ids.map((ticketId) => ({ ticketId, kind: 'new', quiet: true })), { visible, selectedId, now }))
const dots = (): Array<string | null | undefined> => [...document.querySelectorAll('.unread-dot')].map((el) => el.closest('[data-row-id]')?.getAttribute('data-row-id'))
const first = noticeStore.getInitialState()
beforeEach(() => {
  setApi({ tickets: { notForMe: vi.fn() } } as unknown as TdApi)
  noticeStore.setState(first, true)
  const tickets = Object.fromEntries(['A', 'B', 'C', 'D', 'E'].map((id, i) => [id, row(id, [tag(5 + i)])]))
  useUi.setState({ ...useUi.getInitialState(), tickets, settings: { ...defaultSettings, teamHandles: [GROUP] }, listView: 'status' }, true)
  render(<><TicketList onNew={() => undefined} /><NoticeVoice /></>)
})
afterEach(cleanup)

it.each([true, false])('a message to a group gives its row the dot, and neither glows, waits to glow nor is said (window seen: %s)', (visible) => {
  tell(visible, null, 'A', 'B', 'C', 'D', 'E')
  expect(dots().sort()).toEqual(['A', 'B', 'C', 'D', 'E'])
  // The number at the bell.
  expect(selectQuestionCount(useUi.getState())).toBe(0)
  // Once the window is seen again nothing of it comes after.
  tell(true, null)
  const { held, glowing, groupGlow, crowds, recent, said } = noticeStore.getState()
  expect([held, glowing, groupGlow, crowds, recent, said, document.querySelectorAll('.is-glowing').length]).toEqual([{}, {}, {}, {}, [], [], 0])
})

it('the ticket on screen has none, and a dot of a question stays one', () => {
  tell(true, 'A', 'A')
  expect(dots()).toEqual([])
  act(() => noticeStore.setState({ unread: { B: 'needs-you' } }))
  tell(true, null, 'B')
  expect(noticeStore.getState().unread).toEqual({ B: 'needs-you' })
})

it('the dot goes with the row, once somebody else has answered or it is not for the user', () => {
  const off = listenForNotices({ system: { onNotices: () => () => undefined } } as unknown as TdApi)
  tell(true, null, 'A', 'B')
  const t = useUi.getState().tickets
  act(() => useUi.getState().upsertTicket({ ...t['A']!, slack: { ...t['A']!.slack!, messages: [tag(5), { ts: tsAt(now), author: 'Mina Sato', text: 'on it' }] } }))
  act(() => useUi.getState().upsertTicket({ ...t['B']!, slack: { ...t['B']!.slack!, notForMe: true } }))
  expect(noticeStore.getState().unread).toEqual({})
  off()
})
