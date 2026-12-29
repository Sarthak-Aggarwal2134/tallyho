// The user keeps the sessions of two tickets that are the same work: what is written then, and what each Claude hears of the other.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { BesideNews } from '@shared/beside'
import { standingOf } from '@shared/matches'
import type { Ticket } from '@shared/ticket'
import { createBesideDesk, type BesideDesk, type BesideDeskDeps } from '../../src/main/joined/besideDesk'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { asks, slackLink, slackTicket, SENT } from '../shared/slackTickets'

const [S, T] = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
const jira: Ticket = { id: 'SHOP-1', source: 'jira', key: 'SHOP-1', title: 'Refunds', createdAt: 1, updatedAt: 1, done: false, sessionId: S }
const slack = slackTicket([asks('Ann Poe', 'Refunds fail')], { channelId: 'C0CHAN02', permalink: slackLink(SENT, 'C0CHAN02') }, { id: 'slack-2', key: 'SLACK-2', createdAt: 2, updatedAt: 2, sessionId: T })

let root: string
let store: TicketStore
let desk: BesideDesk
let running: string[]
let typed: string[]
let page: string | undefined
let given: unknown[]
let apart: string[][]
let clock: number
const make = (over: Partial<BesideDeskDeps> = {}): BesideDesk =>
  createBesideDesk({
    store,
    isRunning: (id) => running.includes(id),
    onTicketChanged: () => undefined,
    now: () => ++clock,
    sessions: { inTheWay: () => undefined, paste: (id, text) => (typed.push(`${id}: ${text}`), 'ok') },
    work: { look: async () => [], page: async () => page, handover: async (t, how) => (given.push(how), { text: `> (what ${t.key} knows)` }) },
    onApart: (ids) => void apart.push(ids),
    ...over
  })
const textOf = (id: string): Promise<string> => readFile(join(root, 'tickets', id, 'ticket.json'), 'utf8')
const newsOf = async (id: string): Promise<BesideNews[] | undefined> => (await desk.besides(id))[0]?.news
const sent = (id: string, sessionId: string): Promise<void> => store.appendEvent(id, { kind: 'prompt', at: ++clock, sessionId, text: 'x', fromHelper: false })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-beside-'))
  store = createTicketStore(root)
  ;[running, typed, page, given, apart, clock] = [['SHOP-1', 'slack-2'], [], 'p1', [], [], 1000]
  await store.upsert(jira)
  await store.upsert(slack)
  desk = make()
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

it('each has the other beside it, nothing else changes, and "No longer together" brings both files back to the byte', async () => {
  const was = await Promise.all(['SHOP-1', 'slack-2'].map(textOf))
  expect(await desk.keepBoth(['SHOP-1', 'slack-2'])).toEqual({ ok: true })
  expect((await Promise.all(['SHOP-1', 'slack-2'].map(textOf))).map((x) => JSON.parse(x) as object)).toEqual([{ ...(JSON.parse(was[0]!) as object), besides: ['slack-2'] }, { ...(JSON.parse(was[1]!) as object), besides: ['SHOP-1'] }])
  expect([await desk.besides('SHOP-1'), await desk.besides('slack-2')]).toEqual([[{ ticketId: 'slack-2', news: ['all'] }], [{ ticketId: 'SHOP-1', news: ['all'] }]])
  // The matches do not ask about such a pair, whoever of the two says it.
  const found = [{ ids: ['SHOP-1', 'slack-2'], why: 'both name it', by: 'rule' as const, isSure: true }]
  const none = { apart: new Set<string>(), asked: new Set<string>() }
  expect(standingOf(found, await store.listAll(), none)).toEqual({ question: [], lines: {} })
  expect(standingOf(found, [jira, slack], none).question).toHaveLength(1)
  await desk.tell('SHOP-1', 'slack-2')
  expect(await desk.apart('slack-2', 'SHOP-1')).toEqual({ ok: true })
  expect(await Promise.all(['SHOP-1', 'slack-2'].map(textOf))).toEqual(was)
  expect(apart).toEqual([['slack-2', 'SHOP-1']])
})

it('what is new in one is told in the other once, and then only what has come since', async () => {
  await desk.keepBoth(['SHOP-1', 'slack-2'])
  expect(await desk.tell('SHOP-1', 'slack-2')).toEqual({ ok: true })
  expect(typed[0]).toMatch(/^SHOP-1: SLACK-2 is about the same work as this ticket, and has a session of its own that goes on beside this one\.[^]*\(what SLACK-2 knows\)[^]*What SLACK-2 asked for\. Its own session works on that[^]*> Refunds fail[^]*no go-ahead from me/)
  expect([await newsOf('SHOP-1'), await newsOf('slack-2')]).toEqual([[], ['all']])
  expect(await desk.tell('SHOP-1', 'slack-2')).toEqual({ ok: true })
  expect(typed).toHaveLength(1)
  await sent('SHOP-1', S)
  page = 'p2'
  await store.update('slack-2', (t) => ({ ...t, lastSeen: { commit: 'c'.repeat(40), branch: 'b' }, slack: { ...t.slack!, messages: [...t.slack!.messages!, { ts: '1700009999.000100', author: 'Ben Roe', text: 'Also in the export', mentionsMe: true }, { ts: '1700009999.000200', author: 'me', text: 'I look', mentionsMe: false, mine: true }] } }))
  expect(await newsOf('SHOP-1')).toEqual(['page', 'commits', 'messages'])
  await desk.tell('SHOP-1', 'slack-2')
  expect(typed[1]).toMatch(/^SHOP-1: News of SLACK-2\.[^]*\(what SLACK-2 knows\)[^]*Also in the export/)
  expect(typed[1]).not.toContain('Refunds fail')
  expect(given.at(-1)).toEqual({ news: ['page', 'commits', 'messages'], after: undefined })
  expect(await newsOf('SHOP-1')).toEqual([])
  // With another conversation nobody knows of any of it.
  await store.update('SHOP-1', (t) => ({ ...t, sessionId: T }))
  expect(await newsOf('SHOP-1')).toEqual(['all'])
})

it('what was not typed, or not read, is not noted as told', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await desk.keepBoth(['SHOP-1', 'slack-2'])
  const blocked = make({ sessions: { inTheWay: () => 'question', paste: () => 'ok' } })
  expect(await blocked.tell('SHOP-1', 'slack-2')).toMatchObject({ ok: false, reason: expect.stringContaining('waits for an answer') as string })
  running = []
  expect(await desk.tell('SHOP-1', 'slack-2')).toMatchObject({ ok: false, reason: expect.stringContaining('not running') as string })
  running = ['SHOP-1']
  const broken = make({ work: { look: async () => [], page: async () => page, handover: () => Promise.reject(new Error('no')) } })
  expect(await broken.tell('SHOP-1', 'slack-2')).toMatchObject({ ok: true, unread: expect.stringContaining('could not be read') as string })
  expect(typed.at(-1)).toContain('Its page could not be read.')
  expect(await newsOf('SHOP-1')).toEqual(['all'])
  // Two presses at one moment type it once.
  typed = []
  await Promise.all([desk.tell('SHOP-1', 'slack-2'), desk.tell('SHOP-1', 'slack-2')])
  expect(typed).toHaveLength(1)
  vi.restoreAllMocks()
})

it('a write that fails leaves both as they were, and what a newer version has noted stays', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const was = await Promise.all(['SHOP-1', 'slack-2'].map(textOf))
  let left = 1
  const failing = make({ store: { ...store, update: (id, fn) => (left-- === 0 ? Promise.reject(new Error('disk full')) : store.update(id, fn)) } })
  expect(await failing.keepBoth(['SHOP-1', 'slack-2'])).toEqual({ refused: 'A file could not be written.' })
  expect(await Promise.all(['SHOP-1', 'slack-2'].map(textOf))).toEqual(was)
  await store.update('slack-2', (t) => ({ ...t, besides: { group: 'g-1' } }))
  const odd = await textOf('slack-2')
  for (const r of [await desk.keepBoth(['SHOP-1', 'slack-2']), await desk.apart('SHOP-1', 'slack-2')]) expect(r).toEqual({ refused: expect.stringMatching(/^SLACK-2 has others beside it in a way that this version/) as string })
  expect(await textOf('slack-2')).toBe(odd)
  vi.restoreAllMocks()
})

it('one that is joined to it is no news beside it', async () => {
  await desk.keepBoth(['SHOP-1', 'slack-2'])
  await store.update('slack-2', (t) => ({ ...t, joinedTo: 'SHOP-1' }))
  expect(await desk.besides('SHOP-1')).toEqual([])
  expect(await desk.keepBoth(['SHOP-1', 'slack-2'])).toEqual({ refused: 'These are joined already.' })
})
