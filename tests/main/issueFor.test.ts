// An issue in Jira for a ticket from Slack, from the press to the row of both: with real files, the real service and the real desk that joins, and a
// stand-in for Jira. What comes between the two steps, and what a day without luck brings.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { IssueForResult } from '@shared/ipc'
import { partsOf } from '@shared/joined'
import { matchesByRule, standingOf } from '@shared/matches'
import type { IssueFor, NewIssueRequest } from '@shared/newTicket'
import type { Ticket } from '@shared/ticket'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import { createIssueFor, type IssueForDesk } from '../../src/main/jira/issueFor'
import { createIssueStore } from '../../src/main/jira/issueStore'
import type { IssueEnd, IssueWay } from '../../src/main/jira/issueWays'
import { createNewIssues, type NewIssueService } from '../../src/main/jira/newIssues'
import { createJoinDesk, type JoinDesk } from '../../src/main/joined/joinDesk'
import { rowIn } from '../../src/main/joined/rowBook'
import type { FoundIssue } from '../../src/main/search/jiraHits'
import { createTicketMaker } from '../../src/main/store/newTicket'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { whyRefused } from '../../src/main/windows/gate'
import { IPC } from '@shared/ipc'
import { asks, slackLink, slackTicket, SENT } from '../shared/slackTickets'

const NOW = Date.parse('2026-12-29T10:00:00Z')
const SITE = 'example.atlassian.net'
const TITLE = 'Refund of printed gift cards fails'
const project = { site: SITE, key: 'SHOP' }
const LINK = slackLink(SENT, 'C0CHAN02')
const SESSION = '11111111-1111-4111-8111-111111111111'
const slack = (over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Ann Poe', 'Can you look at the refunds?')], { channelId: 'C0CHAN02', permalink: LINK }, { id: 'slack-2', key: 'SLACK-2', createdAt: 12, updatedAt: 12, ...over })
const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: 'Old', url: `https://${SITE}/browse/SHOP-${n}`, createdAt: n, updatedAt: n, done: false, ...over })
const found = (key: string, over: Partial<FoundIssue> = {}): FoundIssue => ({ key, title: TITLE, status: 'To Do', url: `https://${SITE}/browse/${key}`, updated: '', created: new Date(NOW + 5000).toISOString(), ...over })

let dir: string
let store: TicketStore
let running: string[]
let calls: number
/** What Jira does with the call, and what its search finds. */
let answer: () => IssueEnd | Promise<IssueEnd>
let inJira: FoundIssue[]
let clock: number
let service: NewIssueService
let joins: JoinDesk
let desk: IssueForDesk
let typed: string[]

/** As after a start of the app: nothing is left but the files. */
function start(): void {
  const way: IssueWay = { via: 'claude', who: 'mcp__x__', types: async () => [{ id: '3', name: 'Task' }], fields: async () => [], account: async () => 'me-1', create: async () => (calls++, answer()), madeSince: async () => inJira }
  const isRunning = (id: string): boolean => running.includes(id)
  service = createNewIssues({
    store,
    makeTicket: createTicketMaker({ store, now: () => clock }),
    kept: createIssueStore(join(dir, 'new-issue.json'), () => clock),
    credentials: async () => null,
    connector: { find: async () => ({ way }), stop: () => undefined },
    hooks: { now: () => clock, isRunning, onTicketChanged: () => undefined },
    isOnline: () => true,
    now: () => clock,
    settleMs: 0
  })
  joins = createJoinDesk({
    store,
    isRunning,
    onTicketChanged: () => undefined,
    now: () => clock,
    sessions: { inTheWay: () => undefined, paste: (id, text) => (typed.push(`${id}: ${text}`), 'ok'), busy: () => [], end: () => undefined },
    work: { look: async () => [], page: async () => undefined, handover: async () => undefined } as never
  })
  desk = createIssueFor({ store, issues: service, join: joins.join })
}
const request = async (over: Partial<NewIssueRequest> = {}): Promise<NewIssueRequest> => {
  const r = await service.form(project, '3', false)
  return { project, typeId: '3', readAt: r.ok ? r.form.readAt : -1, title: TITLE, description: `From Slack: ${LINK}`, values: {}, todo: false, ...over }
}
const press = async (it: Partial<IssueFor> = {}): Promise<IssueForResult> => desk.create(await request(), { ticketId: 'slack-2', ...it })
/** The keys of each row, its lead first. */
const rows = async (): Promise<string[]> => {
  const all = await store.listAll()
  return [...new Set(all.filter((t) => t.mergedInto === undefined).map((t) => partsOf(rowIn(all, t.id)!).map((x) => x.key).join('+')))].sort()
}
const nobody = { apart: new Set<string>(), asked: new Set<string>() }
const asked = async (): Promise<string[]> => {
  const all = await store.listAll()
  return standingOf(matchesByRule(all), all, nobody).question.map((q) => q.why)
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-issue-for-'))
  store = createTicketStore(dir)
  ;[running, typed, calls, inJira, clock] = [[], [], 0, [], NOW]
  answer = () => ({ is: 'made', key: 'SHOP-241' })
  start()
  await store.upsert(jira(1, { done: true }))
  await store.upsert(slack())
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

describe('made', () => {
  it('the two are one row, the new issue leads, and nothing is written into the ticket from Slack but that', async () => {
    const before = JSON.parse(await readFile(join(dir, 'tickets/slack-2/ticket.json'), 'utf8')) as object
    const r = await press()
    expect(r).toMatchObject({ ok: true, ticket: { key: 'SHOP-241', source: 'jira', madeFor: 'slack-2' }, joined: { lead: r.ok ? r.ticket.id : '' } })
    expect([await rows(), calls]).toEqual([['SHOP-1', 'SHOP-241+SLACK-2'], 1])
    expect(JSON.parse(await readFile(join(dir, 'tickets/slack-2/ticket.json'), 'utf8'))).toEqual({ ...before, joinedTo: r.ok && r.ticket.id })
    expect(await asked()).toEqual([])
  })

  it('a ticket with a session leads, as the dialog has said, and its running Claude gets the key as a draft', async () => {
    await store.upsert(slack({ sessionId: SESSION, worktreePath: '/x/SLACK-2', branch: 'slack-2' }))
    running = ['slack-2']
    expect(await press({ leads: 'slack-2' })).toMatchObject({ ok: true, joined: { lead: 'slack-2', told: { ok: true } } })
    expect(await rows()).toEqual(['SHOP-1', 'SLACK-2+SHOP-241'])
    expect(await store.get('slack-2')).toMatchObject({ branch: 'slack-2', key: 'SLACK-2' })
    expect(typed).toEqual([expect.stringContaining('SHOP-241')])
  })
})

describe('not made', () => {
  it('refused: nothing is left of it, and the ticket is as it was', async () => {
    const before = await store.listAll()
    answer = () => ({ is: 'refused', said: 'Summary is too short' })
    expect(await press()).toEqual({ ok: false, reason: 'Jira did not take it: Summary is too short.' })
    expect(await store.listAll()).toEqual(before)
  })

  it('no answer: the open mark stands on a ticket of its own, that is asked about by nobody, and a second press makes no second one', async () => {
    answer = () => ({ is: 'unsure', reason: 'No answer' })
    const r = await press()
    expect(r).toMatchObject({ ok: false, ticket: { source: 'manual', jiraNew: { isOpen: true, for: 'slack-2' } } })
    expect((await store.get('slack-2'))?.jiraNew).toBeUndefined()
    // It links to the thread, and could not be joined now.
    expect(await asked()).toEqual([])
    expect(await desk.create(await request({ title: 'Another title' }), { ticketId: 'slack-2' })).toMatchObject({ ok: false, reason: expect.stringContaining('may have made one'), ticket: { jiraNew: { isOpen: true } } })
    expect(calls).toBe(1)
  })

  it('"Look again" joins them once Jira has it, and creates nothing', async () => {
    answer = () => ({ is: 'unsure', reason: 'No answer' })
    await press()
    expect(await desk.look({ ticketId: 'slack-2' })).toMatchObject({ ok: false, reason: expect.stringContaining('does not find it') })
    inJira = [found('SHOP-241')]
    expect(await desk.look({ ticketId: 'slack-2' })).toMatchObject({ ok: true, joined: { lead: expect.any(String) } })
    expect([await rows(), calls]).toEqual([['SHOP-1', 'SHOP-241+SLACK-2'], 1])
  })

  it.each(['the look at the next start', 'a list'])('found later by %s: the app joins nothing and asks, also without a link in it', async (how) => {
    answer = () => ({ is: 'unsure', reason: 'No answer' })
    await desk.create(await request({ description: '' }), { ticketId: 'slack-2' })
    // Started without it meanwhile.
    await store.upsert(slack({ sessionId: SESSION, worktreePath: '/x/SLACK-2', branch: 'slack-2' }))
    inJira = [found('SHOP-241')]
    start()
    if (how === 'a list') await applyJiraToStore(store, { tickets: [{ ...found('SHOP-241'), title: 'Another title by now' }] } as never, { now: () => clock })
    await service.lookOpen()
    expect(await rows()).toEqual(['SHOP-1', 'SHOP-241', 'SLACK-2'])
    expect(await asked()).toEqual(['you made SHOP-241 for SLACK-2'])
    // Nor does a list that comes later take that away.
    clock += 3_600_000
    await applyJiraToStore(store, { tickets: [{ ...found('SHOP-241'), title: 'Another title by now', status: 'In Progress' }] } as never, { now: () => clock })
    expect((await store.listAll()).filter((t) => t.key === 'SHOP-241')).toMatchObject([{ madeFor: 'slack-2', sourceStatus: 'In Progress' }])
    expect(await asked()).toEqual(['you made SHOP-241 for SLACK-2'])
  })
})

describe('meanwhile', () => {
  it('joined with an issue by another press: before the call nothing goes to Jira, after it nothing is joined and both rows stay', async () => {
    await store.upsert(jira(9))
    const other = async (): Promise<void> => void (await joins.join('slack-2', 'SHOP-9', 'SHOP-9'))
    answer = async () => (await other(), { is: 'made', key: 'SHOP-241' })
    expect(await press()).toMatchObject({ ok: true, ticket: { key: 'SHOP-241' }, joined: { refused: expect.stringContaining('SHOP-9 leads') } })
    expect(await rows()).toEqual(['SHOP-1', 'SHOP-241', 'SHOP-9+SLACK-2'])
    expect(await press()).toEqual({ ok: false, reason: 'SHOP-9 is joined with it by now, so nothing went to Jira.' })
    expect(calls).toBe(1)
  })

  it('begun by another press: it is not put behind the row of the new issue, and "Join" does it with who leads now', async () => {
    answer = async () => (await store.upsert(slack({ sessionId: SESSION })), { is: 'made', key: 'SHOP-241' })
    const r = await press()
    expect(r).toMatchObject({ ok: true, joined: { refused: expect.stringContaining('SLACK-2 leads, as it has the session.') } })
    expect(await asked()).toEqual(['you made SHOP-241 for SLACK-2'])
    // Another press makes no second one.
    expect(await press({ leads: 'slack-2' })).toEqual({ ok: false, reason: 'SHOP-241 was made for it already, so nothing went to Jira.' })
    expect(await desk.look({ ticketId: 'slack-2', leads: 'slack-2' })).toMatchObject({ ok: true, joined: { lead: 'slack-2' } })
    expect([await rows(), calls]).toEqual([['SHOP-1', 'SLACK-2+SHOP-241'], 1])
  })

  it('the app is closed between the two steps: the issue is there, and the next start asks', async () => {
    desk = createIssueFor({ store, issues: service, join: () => Promise.reject(new Error('quit')) })
    expect(await press()).toMatchObject({ ok: true, joined: { refused: 'A file could not be written, so the two are not joined.' } })
    start()
    expect([await rows(), await asked()]).toEqual([['SHOP-1', 'SHOP-241', 'SLACK-2'], ['you made SHOP-241 for SLACK-2']])
  })

  it('deleted: nothing goes to Jira', async () => {
    expect(await press({ ticketId: 'slack-7' })).toEqual({ ok: false, reason: 'That ticket is not there any more, so nothing went to Jira.' })
    expect(calls).toBe(0)
  })

  it('two presses at once make one issue', async () => {
    const [a, b] = await Promise.all([press(), press()])
    // Whichever comes first.
    expect([Number(a.ok) + Number(b.ok), calls, await rows()]).toEqual([1, 1, ['SHOP-1', 'SHOP-241+SLACK-2']])
  })
})

it('a window of a ticket cannot ask for it, nor the app when it has just come to the front by itself', () => {
  const from = (whose: object, isByItself = false): string | undefined => whyRefused({ whose: () => whose, rowOf: (id: string) => id, holderOf: () => undefined, isResting: () => false, cameByItself: () => isByItself, leavingFrom: () => undefined } as never, IPC.newTicketCreateIssueFor, 1, {})
  expect(from({ is: 'app' })).toBeUndefined()
  expect(from({ is: 'app' }, true)).toContain('just come to the front')
  expect(from({ is: 'small', ticketId: 'slack-2', face: 'ticket' })).toBeDefined()
})

describe('random days', () => {
  /** The same numbers for the same day. */
  const dice = (seed: number) => (n: number): number => ((seed = (seed * 1103515245 + 12345) % 2147483648), Math.floor(seed / 65536) % n)
  it('one press never makes two issues, no doubt stands on the ticket from Slack, and one that is there is joined or asked about', async () => {
    for (let day = 1; day <= 40; day++) {
      const roll = dice(day)
      for (const t of await store.listAll()) if (t.id !== 'SHOP-1') await rm(join(dir, 'tickets', t.id), { recursive: true, force: true, maxRetries: 5 })
      await store.upsert(slack())
      ;[running, inJira, calls] = [[], [], 0]
      const key = `SHOP-${240 + day}`
      let presses = 0
      const between = [async () => undefined, async () => void (await store.upsert(slack({ sessionId: SESSION }))), async () => start(), async () => void (await store.upsert(slack({ worktreePath: '/x', branch: 'slack-2' })))]
      answer = async () => {
        await between[roll(between.length)]!()
        const isThere = roll(3) > 0
        if (isThere) inJira = [found(key)]
        return isThere && roll(2) === 0 ? { is: 'made', key } : roll(2) === 0 ? { is: 'refused', said: 'No' , ...(isThere && { isHintAlone: true as const }) } : { is: 'unsure', reason: 'No answer' }
      }
      for (let step = 0; step < 5; step++) {
        const it = { ticketId: 'slack-2', ...(roll(2) === 0 && { leads: 'slack-2' }) }
        const what = roll(4)
        if (what === 0) start()
        else if (what === 1) await service.lookOpen()
        else if (what === 2) await desk.look(it)
        else {
          presses++
          const isThere = (await store.listAll()).some((t) => t.key === key)
          const before = calls
          await press(it)
          if (isThere) expect(calls, `day ${day}`).toBe(before)
        }
        const all = await store.listAll()
        expect(calls, `day ${day}`).toBeLessThanOrEqual(presses)
        expect(all.find((t) => t.id === 'slack-2')?.jiraNew, `day ${day}`).toBeUndefined()
        expect(all.filter((t) => t.jiraNew?.isOpen).length, `day ${day}`).toBeLessThanOrEqual(1)
        const issue = all.filter((t) => t.key === key)
        expect(issue.length, `day ${day}`).toBeLessThanOrEqual(1)
        if (issue.length === 1) expect(partsOf(rowIn(all, 'slack-2')!).includes(issue[0]!) || (await asked()).includes(`you made ${key} for SLACK-2`), `day ${day}: ${(await rows()).join()}`).toBe(true)
      }
    }
  })
})
