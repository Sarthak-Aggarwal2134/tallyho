// What main knows of the rows without reading a file, and who goes by it: the badge, the banners, the windows of their own.
import { describe, expect, it, vi } from 'vitest'
import { noticeWords, type Notice } from '@shared/alerts'
import { othersIn } from '@shared/joined'
import { defaultNotifications } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { createAlertService, slackAsk, type OsNotification } from '../../src/main/alerts/alertService'
import { createRowBook } from '../../src/main/joined/rowBook'
import { createOwnPages, PAGE_GONE } from '../../src/main/windows/ownPages'
import { createPopouts } from '../../src/main/windows/popouts'
import { createWindows } from '../../src/main/windows/registry'
import { asks, directTicket, slackTicket } from '../shared/slackTickets'

const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: 'Refunds', createdAt: n, updatedAt: n, done: false, ...over })
const slack = (over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Ann Poe', 'can you look?')], {}, { id: 'slack-2', key: 'SLACK-2', ...over })

describe('the book', () => {
  it('knows the row of each ticket, and goes along with each change', () => {
    const book = createRowBook()
    book.load([jira(1), slack({ joinedTo: 'SHOP-1' })])
    expect([book.rowOf('slack-2'), book.rowOf('SHOP-1'), book.rowOf('unknown')]).toEqual(['SHOP-1', 'SHOP-1', 'unknown'])
    expect(othersIn(book.row('slack-2')!).map((t) => t.id)).toEqual(['slack-2'])
    book.heard(jira(1, { title: 'Renamed' }))
    expect(book.row('SHOP-1')!.title).toBe('Renamed')
    const renamed = slack({ joinedTo: 'SHOP-1', title: 'Also renamed' })
    book.heard(renamed)
    expect(othersIn(book.row('SHOP-1')!)[0]).toBe(renamed)
    book.heard(slack())
    expect([book.rowOf('slack-2'), othersIn(book.row('SHOP-1')!)]).toEqual(['slack-2', []])
    book.heard(slack({ joinedTo: 'SHOP-9' }))
    expect(book.rowOf('slack-2')).toBe('slack-2')
    book.heard(jira(9))
    expect([book.rowOf('slack-2'), book.row('unknown')]).toEqual(['SHOP-9', undefined])
  })

  it('a change that came before the first list is newer than that', () => {
    const book = createRowBook()
    book.heard(slack({ joinedTo: 'SHOP-1' }))
    book.load([jira(1), slack()])
    expect(book.rowOf('slack-2')).toBe('SHOP-1')
  })
})

describe('the badge and the banners', () => {
  function world(book = createRowBook()) {
    const [sent, glows, badges]: [OsNotification[], Notice[], number[]] = [[], [], []]
    const asked: string[] = []
    const alerts = createAlertService({
      notify: (n) => sent.push(n),
      glow: (batch) => glows.push(...batch),
      front: () => undefined,
      beep: () => undefined,
      setBadge: (n) => badges.push(n),
      isInFront: (id) => (id !== undefined && asked.push(id), false),
      settings: () => ({ ...defaultNotifications, dockBadge: true }),
      now: () => 0,
      setTimer: () => () => undefined,
      rowOf: book.rowOf
    })
    return { book, alerts, sent, glows, badges, asked }
  }

  it('the badge counts the rows, as the status bar does, and a done one of them does not count', () => {
    const { book, alerts, badges } = world()
    book.load([jira(1), slack({ joinedTo: 'SHOP-1' }), jira(3)])
    for (const id of ['SHOP-1', 'slack-2', 'SHOP-3']) alerts.onStatus(id, 'needs-you')
    expect(badges.at(-1)).toBe(2)
    alerts.onTicket({ id: 'SHOP-1', done: true })
    expect(badges.at(-1)).toBe(2)
    alerts.onTicket({ id: 'slack-2', done: true })
    expect(badges.at(-1)).toBe(1)
  })

  it('joining and separating change it without another status', () => {
    const { book, alerts, badges } = world()
    book.load([jira(1), slack()])
    for (const id of ['SHOP-1', 'slack-2']) alerts.onStatus(id, 'needs-you')
    expect(badges.at(-1)).toBe(2)
    book.heard(slack({ joinedTo: 'SHOP-1' }))
    alerts.onTicket(slack({ joinedTo: 'SHOP-1' }))
    expect(badges.at(-1)).toBe(1)
  })

  it('a question of a joined ticket is told of the lead: whether that can be seen counts, and a click leads there', () => {
    const { book, alerts, sent, glows, asked } = world()
    book.load([jira(1), slack({ joinedTo: 'SHOP-1' })])
    alerts.onStatus('slack-2', 'working')
    alerts.onStatus('slack-2', 'needs-you', { key: 'SLACK-2', message: 'May I?', cause: 'question' })
    expect(glows.map((n) => n.ticketId)).toEqual(['SHOP-1'])
    expect(sent.map((n) => [n.title, n.ticketIds])).toEqual([['SLACK-2 needs you', ['SHOP-1']]])
    expect(new Set(asked)).toEqual(new Set(['SHOP-1']))
  })

  it('a message of a joined direct message says who asked and what, and is of the lead', () => {
    const joined = directTicket([asks('Bob Loe', 'any news?')], { channel: 'Bob Loe' }, { id: 'dm', key: 'SLACK-3', joinedTo: 'SHOP-1' })
    expect(slackAsk(jira(1), joined.slack, joined)).toMatchObject({ id: 'SHOP-1', key: 'SHOP-1', message: 'any news?', title: 'Bob Loe', from: 'Bob Loe', thread: { channelId: 'D0123ABCD' } })
  })

  it('an issue that is in the list again is named by its own key, on the row of its lead', () => {
    const { alerts, glows } = world()
    alerts.onReopened('slack-2', 'SHOP-1')
    alerts.onReopened('SHOP-3', 'SHOP-3')
    expect(glows.map((n) => [n.ticketId, noticeWords(n, slack())])).toEqual([['slack-2', 'SHOP-1 is in your Jira list again'], ['SHOP-3', 'SHOP-3 is in your Jira list again']])
  })

  it('a text that stands in the description of a joined ticket alone is told too', () => {
    const joined = slack({ joinedTo: 'SHOP-1', description: 'Only here' })
    delete joined.slack!.messages
    expect(slackAsk(jira(1), joined.slack, joined).message).toBe('Only here')
  })
})

describe('a window of its own', () => {
  const opened: string[] = []
  const window = () => ({ id: 7, isDestroyed: () => false, isFocused: () => false, canBeSeen: () => true, send: () => undefined, show: () => undefined, onMinimize: () => undefined, size: () => ({ width: 1, height: 1 }), reshape: () => undefined, setOnTop: () => undefined, close: () => opened.push('closed'), destroy: () => undefined, onClose: () => undefined, onLost: () => undefined })

  it('is none for a ticket that has no row: it closes when the ticket is joined, and does not open again', async () => {
    const tickets: Record<string, Ticket> = { 'SHOP-1': jira(1), 'slack-2': slack() }
    const book = createRowBook()
    book.load(Object.values(tickets))
    const deps = { windows: createWindows(), openWindow: window, ticket: async (id: string) => tickets[id], hasRow: (id: string) => book.rowOf(id) === id, isQuitting: () => false, isRunning: () => false, save: () => undefined, tell: vi.fn(), wentAway: () => undefined, setTimer: () => () => undefined }
    const [popouts, pages] = [createPopouts(deps as never), createOwnPages(deps as never)]
    expect(await popouts.openTicket('slack-2')).toEqual({ ok: true })
    const joined = slack({ joinedTo: 'SHOP-1' })
    tickets['slack-2'] = joined
    book.heard(joined)
    popouts.onTicket(joined)
    expect(opened).toEqual(['closed'])
    expect(await popouts.openTicket('slack-2')).toEqual({ ok: false, reason: PAGE_GONE })
    expect(await pages.open('slack-2', 'graph')).toEqual({ ok: false, reason: PAGE_GONE })
    await popouts.restore([{ ticketId: 'slack-2', place: 1, face: 'ticket' } as never])
    expect(popouts.show('slack-2')).toBe(false)
  })
})
