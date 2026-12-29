// What the window makes of tickets that are joined: one row stands for all of them, in every view, filter, count and way there. The rule itself is
// in tests/shared/joined.test.ts.
import { beforeEach, describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { fileOf, othersIn } from '@shared/joined'
import type { Ticket } from '@shared/ticket'
import { nextNeedsYou, selectNeedYou, selectRowStatus, selectStatus, shownFor, useUi } from '../../src/renderer/src/store'
import { selectQuestionCount, waitingIn } from '../../src/renderer/src/questions/questionsStore'
import { inFolders, needsOf } from '../../src/renderer/src/tickets/folders'
import { headingOf } from '../../src/renderer/src/tickets/headingOf'
import { ticketsOfChat } from '../../src/renderer/src/tickets/leaveOut'
import { membersOf, pageOf, pageWords } from '../../src/renderer/src/tickets/pageTickets'
import { filterTickets, groupOf, groupTickets, searchTickets, waitsElsewhere, whyFound } from '../../src/renderer/src/tickets/searchTickets'
import { isFrom } from '../../src/renderer/src/tickets/sourceFilter'
import { asks, directTicket, MINUTE, mine, SENT, slackLink, slackTicket } from '../shared/slackTickets'

const [ONE, TWO] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Refunds ${n}`, createdAt: n, updatedAt: n, done: false, ...over })
const slack = (n: number, over: Partial<Ticket> = {}, text = `Ask ${n}`): Ticket => slackTicket([asks('Ann Poe', text)], { channelId: `C0CHAN0${n}`, permalink: slackLink(SENT, `C0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: n, updatedAt: n, ...over })
const answered = (n: number, over: Partial<Ticket> = {}): Ticket =>
  slackTicket([asks('Ann Poe', `Ask ${n}`), mine('On it', SENT + MINUTE)], { channelId: `C0CHAN0${n}`, permalink: slackLink(SENT, `C0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: n, updatedAt: n, ...over })
const ui = useUi.getState
const rowIds = (): string[] => Object.keys(ui().tickets).sort()
const launched = (sessionId: string): TdEvent => ({ kind: 'session-launched', at: 1, sessionId, mode: 'new' })
const asksNow = (sessionId: string, at: number): TdEvent => ({ kind: 'permission-request', at, sessionId, tool: 'Bash', input: { command: 'ls' } }) as TdEvent
const works = (sessionId: string): TdEvent => ({ kind: 'prompt', at: 2, sessionId, text: 'Go' }) as TdEvent

beforeEach(() => useUi.setState(useUi.getInitialState(), true))

describe('the tickets of the window', () => {
  it('have one entry for all that are joined, and the others are kept whole beside them', () => {
    const [lead, joined, alone] = [jira(1), slack(2, { joinedTo: 'SHOP-1' }), slack(3)]
    ui().setTickets([lead, joined, alone])
    expect(rowIds()).toEqual(['SHOP-1', 'slack-3'])
    expect(othersIn(ui().tickets['SHOP-1']!)).toEqual([joined])
    expect(ui().merged['slack-2']).toBe(joined)
    expect(shownFor(ui(), 'slack-2')).toBe('SHOP-1')
  })

  it('a ticket that is joined or separated while the window is open goes at once, and the files are what main sent', () => {
    const [lead, other] = [jira(1), slack(2)]
    ui().setTickets([lead, other])
    ui().select('slack-2')
    ui().upsertTicket({ ...other, joinedTo: 'SHOP-1' })
    expect([rowIds(), ui().selectedId]).toEqual([['SHOP-1'], 'SHOP-1'])
    const renamed = { ...lead, title: 'Another title', updatedAt: 9 }
    ui().upsertTicket(renamed)
    expect(ui().tickets['SHOP-1']!.title).toBe('Another title')
    expect(fileOf(ui().tickets['SHOP-1']!)).toBe(renamed)
    ui().upsertTicket(other)
    expect(ui().tickets).toEqual({ 'SHOP-1': renamed, 'slack-2': other })
    expect([ui().tickets['SHOP-1'], ui().merged]).toEqual([renamed, {}])
  })

  it('a row that nothing has changed is the same object, so that it is not drawn again', () => {
    ui().setTickets([jira(1), slack(2, { joinedTo: 'SHOP-1' }), slack(3)])
    const row = ui().tickets['SHOP-1']
    ui().upsertTicket(slack(3, { updatedAt: 50 }))
    expect(ui().tickets['SHOP-1']).toBe(row)
    ui().upsertTicket(answered(2, { joinedTo: 'SHOP-1' }))
    expect(ui().tickets['SHOP-1']).not.toBe(row)
  })

  it('a list from main that was read before a change is not taken for newer than it', () => {
    ui().setTickets([jira(1, { updatedAt: 5 }), slack(2, { joinedTo: 'SHOP-1' })])
    ui().upsertTicket(jira(1, { updatedAt: 9, title: 'Newer' }))
    ui().setTickets([jira(1, { updatedAt: 5 }), slack(2)])
    expect(ui().tickets['SHOP-1']!.title).toBe('Newer')
  })

  it('when the lead is gone from the list the others are there again', () => {
    ui().setTickets([slack(2, { joinedTo: 'SHOP-1' }), slack(3, { joinedTo: 'SHOP-1' })])
    expect(rowIds()).toEqual(['slack-2', 'slack-3'])
  })

  it('columns go along: of two that become one the place of one is left', () => {
    ui().setTickets([jira(1), slack(2), jira(5)])
    useUi.setState({ room: 3 })
    ui().select('SHOP-1')
    ui().openBeside('slack-2')
    ui().openBeside('SHOP-5')
    ui().upsertTicket(slack(2, { joinedTo: 'SHOP-1' }))
    expect(ui().places).toEqual(['SHOP-1', 'SHOP-5'])
  })
})

describe('the row says what counts for all', () => {
  it('it waits, and stands under that heading, when a joined thread does', () => {
    ui().setTickets([jira(1), slack(2, { joinedTo: 'SHOP-1' })])
    const row = ui().tickets['SHOP-1']!
    expect(groupOf(row)).toBe('waiting')
    expect(headingOf(ui(), 'SHOP-1')).toBe('waiting')
    ui().upsertTicket(answered(2, { joinedTo: 'SHOP-1' }))
    expect(headingOf(ui(), 'SHOP-1')).toBe('other')
    expect(waitsElsewhere({ ...jira(1, { sessionId: ONE }) }, 'working')).toBe(false)
  })

  it('it needs the user when any session of it asks, and is counted once', () => {
    ui().setTickets([jira(1, { sessionId: ONE }), slack(2, { joinedTo: 'SHOP-1', sessionId: TWO }), jira(3, { sessionId: '33333333-3333-4333-8333-333333333333' })])
    ui().setRunning(['SHOP-1', 'slack-2', 'SHOP-3'])
    ui().appendEvents([['SHOP-1', launched(ONE)], ['SHOP-1', works(ONE)], ['slack-2', launched(TWO)], ['slack-2', works(TWO)], ['slack-2', asksNow(TWO, 5)], ['SHOP-3', launched('33333333-3333-4333-8333-333333333333')]])
    expect([selectStatus(ui(), 'SHOP-1'), selectRowStatus(ui(), 'SHOP-1')]).toEqual(['working', 'needs-you'])
    expect([selectNeedYou(ui()), nextNeedsYou(ui(), 'SHOP-3'), headingOf(ui(), 'SHOP-1')]).toEqual([1, 'SHOP-1', 'needsYou'])
    ui().appendEvent('SHOP-1', asksNow(ONE, 9))
    expect(selectNeedYou(ui())).toBe(1)
  })

  it('a done one of them says nothing of the state, and the row is done once all are', () => {
    ui().setTickets([jira(1), slack(2, { joinedTo: 'SHOP-1', sessionId: TWO, done: true })])
    ui().setRunning(['slack-2'])
    ui().appendEvents([['slack-2', launched(TWO)], ['slack-2', works(TWO)], ['slack-2', asksNow(TWO, 5)]])
    expect([selectRowStatus(ui(), 'SHOP-1'), selectNeedYou(ui())]).toEqual(['not-started', 0])
    ui().upsertTicket(jira(1, { done: true }))
    expect(groupOf(ui().tickets['SHOP-1']!)).toBe('done')
    ui().upsertTicket(slack(2, { joinedTo: 'SHOP-1' }))
    expect(groupOf(ui().tickets['SHOP-1']!)).toBe('waiting')
  })

  it('the questions of all sessions have a card for each, and the number at the bell counts them', () => {
    ui().setTickets([jira(1, { sessionId: ONE }), slack(2, { joinedTo: 'SHOP-1', sessionId: TWO })])
    ui().setRunning(['SHOP-1', 'slack-2'])
    ui().appendEvents([['SHOP-1', launched(ONE)], ['SHOP-1', asksNow(ONE, 9)], ['slack-2', launched(TWO)], ['slack-2', asksNow(TWO, 5)]])
    expect(waitingIn(ui(), {}).map((w) => w.ticket.key)).toEqual(['SLACK-2', 'SHOP-1'])
    expect(selectQuestionCount(ui())).toBe(2)
  })
})

describe('once in each view and each filter', () => {
  const all = (): Ticket[] => Object.values(ui().tickets)

  it('the filter for Slack finds a Jira lead with a joined Slack ticket, and that for Jira a Slack lead with a Jira ticket', () => {
    ui().setTickets([jira(1), slack(2, { joinedTo: 'SHOP-1' }), slack(3), jira(4, { joinedTo: 'slack-3' }), jira(5)])
    const from = (source: 'slack' | 'jira' | 'teams' | 'manual'): string[] => all().filter((t) => isFrom(t, source)).map((t) => t.id)
    expect(from('slack')).toEqual(['SHOP-1', 'slack-3'])
    expect(from('jira')).toEqual(['SHOP-1', 'slack-3', 'SHOP-5'])
    expect([from('teams'), from('manual')]).toEqual([[], []])
  })

  it('the filter for a repo goes by the repos that they have, and one without any fits all', () => {
    ui().setTickets([jira(1, { repoPath: '/w/shop' }), slack(2, { joinedTo: 'SHOP-1' }), jira(3), slack(4, { joinedTo: 'SHOP-3', repoPath: '/w/other' }), jira(5)])
    const inRepo = (repo: string): string[] => filterTickets(all(), { repo }).map((t) => t.id)
    expect(inRepo('/w/shop')).toEqual(['SHOP-1', 'SHOP-5'])
    expect(inRepo('/w/other')).toEqual(['SHOP-3', 'SHOP-5'])
  })

  it('in folders the row stands where the lead does, and a closed folder keeps it in sight for a joined thread that waits', () => {
    ui().setTickets([jira(1, { parent: { key: 'SHOP-9' } }), slack(2, { joinedTo: 'SHOP-1' }), jira(3, { parent: { key: 'SHOP-9' } })])
    const { folders, rest } = inFolders(all(), ui().tickets, {}, [])
    expect([folders.map((f) => [f.key, f.rows.map((r) => r.ticket.id), f.inSight.map((r) => r.ticket.id)]), rest]).toEqual([[['SHOP-9', ['SHOP-1', 'SHOP-3'], ['SHOP-1']]], []])
    expect(needsOf(folders, groupTickets(rest, {}), {}).waits.map((t) => t.id)).toEqual(['SHOP-1'])
    const page = pageOf(membersOf(ui().tickets, [], 'SHOP-9'), ui().tickets, {}, [], 'SHOP-9')!
    expect([page.needs.map((t) => t.id), pageWords(page, {})]).toEqual([['SHOP-1'], '1 waiting on your reply, 1 more open'])
  })

  it('the search finds the lead by the key, the words and the people of a joined one, once', () => {
    ui().setTickets([jira(1), slack(2, { joinedTo: 'SHOP-1' }, 'the gift cards are broken')])
    const found = (typed: string) => searchTickets(all(), typed, Object.values(ui().merged))
    const byKey = found('slack-2').hits
    expect(byKey.map((h) => [h.ticket.id, h.went?.key])).toEqual([['SHOP-1', 'SLACK-2']])
    expect(whyFound(byKey[0]!, 'slack-2')).toEqual({ kind: 'joined', key: 'SLACK-2' })
    expect(byKey[0]!.ticket).toBe(ui().tickets['SHOP-1'])
    const byWords = found('gift cards').hits
    expect(byWords.map((h) => h.ticket.id)).toEqual(['SHOP-1'])
    expect(whyFound(byWords[0]!, 'gift cards')).toMatchObject({ kind: 'message', where: [{ text: '#payments' }] })
    expect(found('refunds').counts).toMatchObject({ all: 1, slack: 1, jira: 1 })
  })

  it('"Leave out messages from" brings none to Done that is joined, as that would take the others along', () => {
    const chat = { channelId: 'D0123ABCD', name: 'Bob Loe' }
    const direct = (id: string, over: Partial<Ticket> = {}): Ticket => directTicket([asks('Bob Loe', id)], {}, { id, key: id, ...over })
    ui().setTickets([direct('a'), direct('b'), jira(1, { joinedTo: 'b' }), direct('c', { joinedTo: 'SHOP-9' }), jira(9)])
    expect(ticketsOfChat(chat, ui()).map((t) => t.id)).toEqual(['a'])
  })
})
