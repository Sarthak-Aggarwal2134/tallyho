// From the click to the ticket, with real files and the real way of a Jira list, and a stand-in for Jira: the ticket that is there before
// the call, one call and never a second, one ticket for one issue whatever a check brings meanwhile, and none after a refusal.
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { JiraField, NewIssueRequest, NewIssueResult } from '@shared/newTicket'
import { visibleTickets } from '@shared/sameWork'
import type { Ticket } from '@shared/ticket'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import { createIssueStore } from '../../src/main/jira/issueStore'
import type { IssueContent, IssueEnd, IssueWay } from '../../src/main/jira/issueWays'
import { JiraError } from '../../src/main/jira/jiraCloud'
import { CREATING, createNewIssues, type NewIssueService } from '../../src/main/jira/newIssues'
import type { FoundIssue } from '../../src/main/search/jiraHits'
import type { JiraSyncInput } from '../../src/main/server/mcpTools'
import { createTicketMaker } from '../../src/main/store/newTicket'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'

const NOW = Date.parse('2026-12-26T10:00:00Z')
const SITE = 'example.atlassian.net'
const ME = '5b10ac8d82e05b22cc7d4ef5'
const project = { site: SITE, key: 'SHOP' }
const TITLE = 'Refund the second payment'
const components: JiraField = { id: 'components', name: 'Components', kind: 'many', options: [{ id: '100', name: 'Checkout' }] }
const known: Ticket = { id: 'SHOP-1', source: 'jira', key: 'SHOP-1', title: 'Old', url: `https://${SITE}/browse/SHOP-1`, sourceStatus: 'To Do', createdAt: 1, updatedAt: 1, done: false }
const issue = (key: string, over: Partial<FoundIssue> = {}): FoundIssue => ({ key, title: TITLE, status: 'To Do', url: `https://${SITE}/browse/${key}`, updated: '', created: '2026-12-26T10:00:05Z', ...over })

let dir: string
let store: TicketStore
let clock: number
let isOnline: boolean
let made: IssueContent[]
let atCall: Ticket[]
let told: Ticket[]
let reads: string[]
let answer: () => IssueEnd | Promise<IssueEnd>
let inJira: FoundIssue[] | Error
let service: NewIssueService

const way: IssueWay = {
  via: 'claude',
  who: 'mcp__x__',
  types: async () => (reads.push('types'), [{ id: '3', name: 'Task' }]),
  fields: async (_p, typeId) => (reads.push(`fields ${typeId}`), [components]),
  account: async () => (reads.push('account'), ME),
  async create(content) {
    made.push(content)
    atCall = await store.listAll()
    return answer()
  },
  async madeSince(p, minutes) {
    reads.push(`look ${p.key} ${minutes}`)
    if (inJira instanceof Error) throw inJira
    return inJira
  }
}
const start = (over: Partial<TicketStore> = {}, itsWay: IssueWay = way): NewIssueService => {
  const its = { ...store, ...over }
  return createNewIssues({
    store: its,
    makeTicket: createTicketMaker({ store: its, now: () => clock }),
    kept: createIssueStore(join(dir, 'new-issue.json'), () => clock),
    credentials: async () => null,
    connector: { find: async () => ({ way: itsWay }), stop: () => undefined },
    hooks: { now: () => clock, onTicketChanged: (t) => told.push(t) },
    isOnline: () => isOnline,
    now: () => clock,
    settleMs: 0
  })
}
const request = async (over: Partial<NewIssueRequest> = {}): Promise<NewIssueRequest> => {
  const r = await service.form(project, '3', false)
  return { project, typeId: '3', readAt: r.ok ? r.form.readAt : -1, title: TITLE, description: 'Paid twice', values: { components: ['100'] }, todo: false, ...over }
}
const click = async (over: Partial<NewIssueRequest> = {}): Promise<NewIssueResult> => service.createIssue(await request(over))
const sync = (tickets: JiraSyncInput['tickets'], complete = true): Promise<string> => applyJiraToStore(store, { tickets, complete }, { now: () => clock, onTicketChanged: (t) => told.push(t) })
/** The tickets that somebody sees, but for the old one. */
const others = async (): Promise<Ticket[]> => visibleTickets(await store.listAll()).filter((t) => t.id !== known.id)

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-issues-'))
  store = createTicketStore(dir)
  await store.upsert(known)
  clock = NOW
  isOnline = true
  made = []
  atCall = []
  told = []
  reads = []
  inJira = []
  answer = () => ({ is: 'made', key: 'SHOP-12' })
  service = start()
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

describe('what Jira wants', () => {
  it('is read once for a project and a type, kept for a day also over a restart, and read again when asked', async () => {
    await Promise.all([service.types(project, false), service.form(project, '3', false)])
    expect(reads.toSorted()).toEqual(['account', 'fields 3', 'types'])
    service = start()
    await service.form(project, '3', false)
    expect(reads).toHaveLength(3)
    await service.form(project, '3', true)
    expect(reads.filter((r) => r === 'fields 3')).toHaveLength(2)
    // He may have signed in as somebody else.
    expect(reads.filter((r) => r === 'account')).toHaveLength(2)
    clock += 25 * 3_600_000
    await service.form(project, '3', false)
    expect(reads.filter((r) => r === 'fields 3')).toHaveLength(3)
  })

  it('a damaged file of it is only read again', async () => {
    await writeFile(join(dir, 'new-issue.json'), '{')
    expect(await service.form(project, '3', false)).toMatchObject({ ok: true, form: { type: { name: 'Task' }, fields: [components] } })
  })

  it('projects are those of his own Jira tickets, and no other is asked for', async () => {
    expect(await service.way()).toEqual({ ok: true, via: 'claude', projects: [project] })
    expect(await service.form({ ...project, key: 'PAY' }, '3', false)).toMatchObject({ ok: false })
    expect(await service.form({ ...project, site: 'other.atlassian.net' }, '3', false)).toMatchObject({ ok: false })
    expect(reads).toEqual([])
    await store.update(known.id, (t) => ({ ...t, source: 'manual' }))
    expect(await service.way()).toMatchObject({ ok: false, reason: expect.stringContaining('from your tickets') as string })
  })
})

describe('nothing is made before the types, the fields and the account were read', () => {
  type Part = 'types' | 'fields' | 'account'
  const GOOD = { types: [{ id: '3', name: 'Task' }], fields: [components], account: ME }
  /** Each answer comes when the test says so. Whoever asks for the same thing after that gets the same: on a slow computer the second asks late. */
  const byHand = (): { answer(part: Part, value: unknown): Promise<void>; way: IssueWay } => {
    const open: Record<Part, Array<(v: unknown) => void>> = { types: [], fields: [], account: [] }
    const given = new Map<Part, unknown>()
    const wait = (part: Part) => (): Promise<never> =>
      new Promise((resolve, reject) => {
        const say = (v: unknown): void => (v instanceof Error ? reject(v) : resolve(v as never))
        if (given.has(part)) say(given.get(part))
        else open[part].push(say)
      })
    return {
      answer: async (part, value) => {
        await expect.poll(() => open[part].length).toBeGreaterThan(0)
        given.set(part, value)
        for (const say of open[part].splice(0)) say(value)
        // What it is kept with is written to disk.
        await new Promise((r) => setTimeout(r, 20))
      },
      way: { ...way, types: wait('types'), fields: wait('fields'), account: wait('account') }
    }
  }
  const ORDERS: Part[][] = [['types', 'fields', 'account'], ['types', 'account', 'fields'], ['fields', 'types', 'account'], ['fields', 'account', 'types'], ['account', 'types', 'fields'], ['account', 'fields', 'types']]
  const filled = (readAt = NOW): NewIssueRequest => ({ project, typeId: '3', readAt, title: TITLE, description: '', values: { components: ['100'] }, todo: false })

  it.each(ORDERS)('%s, %s, %s', async (...order) => {
    const jira = byHand()
    service = start({}, jira.way)
    const [types, form] = [service.types(project, false), service.form(project, '3', false)]
    for (const part of order) {
      expect(await service.createIssue(filled())).toMatchObject({ ok: false })
      await jira.answer(part, GOOD[part])
    }
    expect([(await types).ok, (await form).ok, made]).toEqual([true, true, []])
    expect(await service.createIssue(filled())).toMatchObject({ ok: true })
  })

  it.each(ORDERS.flatMap((order) => order.map((bad) => [bad, order.join(', '), order] as const)))('%s cannot be read (%s), also when it could the time before', async (bad, _name, order) => {
    for (const again of [false, true]) {
      const jira = byHand()
      if (again) expect(await service.form(project, '3', false)).toMatchObject({ ok: true })
      clock += again ? 1000 : 0
      const its = start({}, jira.way)
      const [types, form] = [its.types(project, again), its.form(project, '3', again)]
      for (const part of order) await jira.answer(part, part === bad ? new JiraError('Signed out.') : GOOD[part])
      expect([(await types).ok, (await form).ok]).toEqual([bad !== 'types', false])
      for (const readAt of [NOW, clock]) expect(await its.createIssue(filled(readAt))).toMatchObject({ ok: false })
    }
    expect(made).toEqual([])
  })

  it('a type that is gone, or has another name, since its fields were read is refused', async () => {
    const r = await request()
    for (const types of [[{ id: '4', name: 'Task' }], [{ id: '3', name: 'Epic task' }]]) {
      const its = start({}, { ...way, types: async () => types })
      await its.types(project, true)
      expect(await its.createIssue(r)).toMatchObject({ ok: false, reason: expect.stringContaining('Read again') as string })
    }
    expect(made).toEqual([])
  })

  it('"Read again" takes the name of the type from the new list, whichever is asked for first', async () => {
    await request()
    clock += 1000
    const jira = byHand()
    service = start({}, jira.way)
    const form = service.form(project, '3', true)
    void service.types(project, true)
    await jira.answer('types', [{ id: '3', name: 'Chore' }])
    await jira.answer('fields', [components])
    await jira.answer('account', ME)
    expect(await form).toMatchObject({ ok: true, form: { type: { id: '3', name: 'Chore' } } })
  })
})

describe('the click', () => {
  it('writes the ticket first, then makes one call with what stood on the screen, and the ticket is that issue', async () => {
    const r = await click({ todo: true, title: ` ${TITLE} ` })
    const [before] = atCall.filter((t) => t.id !== known.id)
    expect(before).toMatchObject({ source: 'manual', key: 'TD-1', title: TITLE, jiraNew: { ...project, title: TITLE, at: NOW, isOpen: true } })
    expect(made).toEqual([{ project, type: { id: '3', name: 'Task' }, title: TITLE, text: 'Paid twice', assignee: ME, fields: [{ field: components, value: ['100'] }] }])
    expect(r).toMatchObject({ ok: true, ticket: { id: before!.id, source: 'jira', key: 'SHOP-12', url: `https://${SITE}/browse/SHOP-12`, title: TITLE, description: 'Paid twice', todo: { at: NOW } } })
    const [saved, ...more] = await others()
    expect([saved!.jiraNew, more]).toEqual([undefined, []])
    // Nobody heard of it before it was an issue.
    expect(told.map((t) => t.key)).toEqual(['SHOP-12'])
  })

  it('a list that knows the issue later finds its ticket, and one that does not know it yet says nothing of it', async () => {
    await click()
    clock += 60_000
    await sync([{ ...issue('SHOP-1'), title: 'Old' }])
    expect((await others())[0]!.sourceStatus).toBeUndefined()
    clock += 60_000
    await sync([{ ...issue('SHOP-1'), title: 'Old' }, issue('SHOP-12', { status: 'Ready' })])
    expect(await others()).toMatchObject([{ key: 'SHOP-12', sourceStatus: 'Ready' }])
    clock += 3_600_000
    await sync([{ ...issue('SHOP-1'), title: 'Old' }])
    expect((await others())[0]!.sourceStatus).toBe('Not in your open Jira list')
  })

  it.each<[string, IssueEnd, string]>([
    ['refused by Jira', { is: 'refused', said: 'Components is required' }, 'Jira did not take it: Components is required.'],
    ['never made', { is: 'not-made', reason: 'Claude Code made no call.' }, 'Claude Code made no call.']
  ])('%s: no ticket is left, not even its folder, and the window never heard of one', async (_name, end, reason) => {
    answer = () => end
    expect(await click()).toEqual({ ok: false, reason })
    expect(await others()).toEqual([])
    expect(await readdir(join(dir, 'tickets'))).toEqual([known.id])
    expect(told).toEqual([])
    answer = () => ({ is: 'made', key: 'SHOP-12' })
    expect(await click()).toMatchObject({ ok: true })
  })

  it('a refusal that only a hint tells of is looked at in Jira first: an issue that is there all the same is taken', async () => {
    answer = () => ({ is: 'refused', said: 'The sprint is closed.', isHintAlone: true })
    inJira = [issue('SHOP-12')]
    expect(await click()).toMatchObject({ ok: true, ticket: { key: 'SHOP-12' } })
    expect([made.length, (await others()).length]).toEqual([1, 1])
  })

  it('without one it was refused, and when the app cannot look nobody knows', async () => {
    answer = () => ({ is: 'refused', said: 'The sprint is closed.', isHintAlone: true })
    expect(await click()).toMatchObject({ ok: false, reason: expect.stringContaining('Jira did not take it: The sprint is closed.') as string })
    expect([await others(), told]).toEqual([[], []])
    inJira = new JiraError('Signed out.')
    expect(await click({ title: 'Another' })).toMatchObject({ ok: false, reason: expect.stringContaining('Jira may have made it.') as string, ticket: { jiraNew: { isOpen: true } } })
  })

  it('one that cannot be taken away stays as a ticket of his own, and asks nothing', async () => {
    answer = async () => {
      const [t] = await others()
      await writeFile(join(dir, 'tickets', t!.id, 'notes.txt'), 'x')
      return { is: 'refused', said: 'No' }
    }
    expect(await click()).toEqual({ ok: false, reason: 'Jira did not take it: No.' })
    const [left] = await others()
    expect([left!.source, left!.jiraNew]).toEqual(['manual', undefined])
  })

  it.each<[string, Partial<NewIssueRequest>]>([
    ['no title', { title: ' ' }],
    ['a missing field', { values: {} }],
    ['an option that Jira did not name', { values: { components: ['999'] } }],
    ['a field that was not shown', { values: { components: ['100'], customfield_9: 'x' } }],
    ['fields that were read at another time', { readAt: 5 }],
    ['a type that was not read', { typeId: '4' }],
    ['another project', { project: { ...project, key: 'PAY' } }]
  ])('%s: nothing goes out, and there is no ticket', async (_name, over) => {
    expect(await click(over)).toMatchObject({ ok: false })
    expect([made, await others()]).toEqual([[], []])
  })

  it('nothing goes out offline, or when the ticket cannot be saved', async () => {
    const r = await request()
    isOnline = false
    expect(await service.createIssue(r)).toMatchObject({ ok: false })
    isOnline = true
    service = start({ upsert: async () => Promise.reject(new Error('disk full')) })
    expect(await service.createIssue(r)).toEqual({ ok: false, reason: 'The app could not save the ticket, so nothing went to Jira.' })
    expect(made).toEqual([])
  })

  it('two at once are one', async () => {
    const r = await request()
    const [first, second] = await Promise.all([service.createIssue(r), service.createIssue(r)])
    expect([first.ok, second]).toEqual([true, { ok: false, reason: CREATING }])
    expect(made).toHaveLength(1)
  })
})

describe('without an answer', () => {
  beforeEach(() => void (answer = () => ({ is: 'unsure', reason: 'Claude Code did not answer in time.' })))

  it('the app looks in Jira, and takes the one that has the very same title and was made since', async () => {
    inJira = [issue('SHOP-12'), issue('SHOP-11', { title: `${TITLE}!` }), issue('SHOP-10', { created: '2026-12-26T09:00:00Z' }), issue('PAY-9')]
    expect(await click()).toMatchObject({ ok: true, ticket: { source: 'jira', key: 'SHOP-12', sourceStatus: 'To Do' } })
    expect([made.length, (await others()).length]).toEqual([1, 1])
    expect(reads.at(-1)).toBe('look SHOP 3')
  })

  it('without one it says so, on a ticket that keeps all that was typed, and never creates it again by itself', async () => {
    const r = await click()
    expect(r).toMatchObject({ ok: false, reason: 'Jira may have made it. Claude Code did not answer in time. The app has looked in Jira and does not find it. Its search can lag behind.', ticket: { key: 'TD-1', description: 'Paid twice', jiraNew: { isOpen: true, tries: 1 } } })
    service = start()
    await service.lookOpen()
    await service.lookOpen()
    await service.lookOpen()
    expect(reads.filter((x) => x.startsWith('look'))).toHaveLength(3)
    expect(made).toHaveLength(1)
  })

  it('a look that finds it later, after a restart too, makes the ticket that issue', async () => {
    const r = await click()
    service = start()
    inJira = [issue('SHOP-12')]
    expect(await service.look(r.ok ? '' : r.ticket!.id)).toMatchObject({ ok: true, ticket: { key: 'SHOP-12' } })
    expect(await others()).toHaveLength(1)
  })

  it('with several the user says which, and only one of those', async () => {
    inJira = [issue('SHOP-12'), issue('SHOP-13')]
    const r = await click()
    const { id } = (r as { ticket: Ticket }).ticket
    expect(r).toMatchObject({ ok: false, ticket: { jiraNew: { maybe: ['SHOP-12', 'SHOP-13'] } } })
    expect(await service.take(id, 'SHOP-1')).toMatchObject({ ok: false })
    expect(await service.take(id, 'SHOP-13')).toMatchObject({ ok: true, ticket: { source: 'jira', key: 'SHOP-13' } })
    await sync([issue('SHOP-12'), issue('SHOP-13')])
    expect((await others()).map((t) => t.key).toSorted()).toEqual(['SHOP-12', 'SHOP-13'])
  })

  it('a look that fails says why, and the ticket asks on', async () => {
    inJira = new JiraError('The Jira connector is signed out.')
    expect(await click()).toMatchObject({ ok: false, reason: expect.stringContaining('signed out') as string, ticket: { jiraNew: { isOpen: true } } })
  })

  it('another click for the same title waits until that is settled', async () => {
    await click()
    expect(await click()).toMatchObject({ ok: false, ticket: { key: 'TD-1' }, reason: expect.stringContaining('TD-1 waits') as string })
    expect(made).toHaveLength(1)
    const [t] = await others()
    await service.notThere(t!.id)
    await click()
    expect(made).toHaveLength(2)
  })

  it('an app that ended during the call finds the mark at its next start', async () => {
    const called = new Promise<void>((resolve) => {
      answer = () => (resolve(), new Promise(() => undefined))
    })
    void click()
    await called
    inJira = [issue('SHOP-12')]
    await start().lookOpen()
    expect(await others()).toMatchObject([{ source: 'jira', key: 'SHOP-12' }])
  })
})

describe('an issue that was there before the click', () => {
  const UNSURE: IssueEnd = { is: 'unsure', reason: 'Claude Code did not answer in time.' }
  const HINT: IssueEnd = { is: 'refused', said: 'The sprint is closed.', isHintAlone: true }

  it('that the app knows is never the new one: a second one with the same title a minute later keeps its own ticket', async () => {
    inJira = [issue('SHOP-12')]
    await click()
    clock += 60_000
    answer = () => UNSURE
    expect(await click({ description: 'Another customer' })).toMatchObject({ ok: false, ticket: { source: 'manual', description: 'Another customer', jiraNew: { isOpen: true, others: ['SHOP-12', 'SHOP-1'] } } })
    expect((await others()).map((t) => t.source).toSorted()).toEqual(['jira', 'manual'])
  })

  it('nor is it when Jira refuses the second one: its words are shown, and no ticket is left', async () => {
    inJira = [issue('SHOP-12')]
    await click()
    clock += 60_000
    answer = () => HINT
    const r = await click({ description: 'Another customer' })
    expect([r.ok ? '' : r.reason, r.ticket]).toEqual([expect.stringContaining('Jira did not take it: The sprint is closed.'), undefined])
    expect((await others()).map((t) => t.key)).toEqual(['SHOP-12'])
  })

  it('knows it from a hidden ticket, a done one, the epic of one, and what another ticket asks about, but not from another site', async () => {
    await store.upsert({ ...known, id: 'a', key: 'SHOP-2', url: `https://${SITE}/browse/SHOP-2`, done: true, parent: { key: 'SHOP-3' } })
    await store.upsert({ ...known, id: 'b', key: 'SHOP-4', url: `https://${SITE}/browse/SHOP-4`, mergedInto: 'a' })
    await store.upsert({ ...known, id: 'c', source: 'manual', key: 'TD-9', url: undefined, jiraNew: { ...project, title: 'x', at: 1, maybe: ['SHOP-5'], others: ['SHOP-6'] } })
    await store.upsert({ ...known, id: 'd', key: 'SHOP-7', url: 'https://other.atlassian.net/browse/SHOP-7' })
    await store.upsert({ ...known, id: 'e', key: 'PAY-8', url: `https://${SITE}/browse/PAY-8` })
    await click()
    expect(atCall.find((t) => t.jiraNew?.isOpen)!.jiraNew!.others!.toSorted()).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3', 'SHOP-4', 'SHOP-5', 'SHOP-6'])
  })

  it.each([
    ['no answer came', UNSURE],
    ['only a hint says that Jira refused it', HINT]
  ])('that he made by hand a minute earlier is asked about, and never taken by the app: %s', async (_name, end) => {
    answer = () => end
    inJira = [issue('SHOP-11', { created: '2026-12-26T09:59:30Z' })]
    const r = await click()
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('SHOP-11') as string, ticket: { source: 'manual', jiraNew: { isOpen: true, maybe: ['SHOP-11'] } } })
    const { id } = (r as { ticket: Ticket }).ticket
    // Not at the next start either.
    await start().lookOpen()
    expect(await others()).toMatchObject([{ source: 'manual' }])
    expect(await service.take(id, 'SHOP-11')).toMatchObject({ ok: true, ticket: { key: 'SHOP-11' } })
  })

  it('one before and one after the click: the user says which', async () => {
    answer = () => UNSURE
    inJira = [issue('SHOP-11', { created: '2026-12-26T09:59:30Z' }), issue('SHOP-12')]
    expect(await click()).toMatchObject({ ok: false, ticket: { jiraNew: { maybe: ['SHOP-11', 'SHOP-12'] } } })
  })
})

describe('after a refusal that only a hint tells of', () => {
  /** Jira had made it all the same, and its search does not know that yet. */
  const refuse = async (): Promise<void> => {
    answer = () => ({ is: 'refused', said: 'The sprint is closed.', isHintAlone: true })
    expect(await click()).toEqual({ ok: false, reason: expect.stringMatching(/^Jira did not take it: The sprint is closed\. .*looks in Jira first/) as string, looksUntil: clock + 10 * 60_000 })
    expect(await others()).toEqual([])
    answer = () => ({ is: 'made', key: 'SHOP-13' })
  }

  it.each([['at once', 0, false], ['nine minutes later', 9 * 60_000, false], ['after a restart of the app', 60_000, true]])('the app looks again before it makes one with that title: one that is there is asked about, and no second one is made (%s)', async (_name, ms, isNewStart) => {
    await refuse()
    clock += ms
    if (isNewStart) service = start()
    inJira = [issue('SHOP-12')]
    const r = await click({ description: 'Written anew' })
    expect(r).toMatchObject({ ok: false, reason: expect.stringContaining('SHOP-12') as string, ticket: { source: 'manual', description: 'Written anew', jiraNew: { isOpen: true, maybe: ['SHOP-12'] } } })
    expect(made).toHaveLength(1)
    expect(await service.take((r as { ticket: Ticket }).ticket.id, 'SHOP-12')).toMatchObject({ ok: true, ticket: { key: 'SHOP-12' } })
    // That is settled: another one with this title is one like any other.
    expect(await click()).toMatchObject({ ok: true, ticket: { key: 'SHOP-13' } })
    expect(made).toHaveLength(2)
  })

  it('also one that a check has brought meanwhile, which has a ticket of its own', async () => {
    await refuse()
    await sync([issue('SHOP-12')], false)
    inJira = [issue('SHOP-12')]
    const r = await click()
    expect(r).toMatchObject({ ok: false, ticket: { jiraNew: { maybe: ['SHOP-12'] } } })
    expect(await service.take((r as { ticket: Ticket }).ticket.id, 'SHOP-12')).toMatchObject({ ok: true, ticket: { id: 'SHOP-12' } })
    expect([made.length, (await others()).length]).toEqual([1, 1])
  })

  it('when he says that it is another one, the next press makes his, and does not ask about that one again', async () => {
    await refuse()
    inJira = [issue('SHOP-12')]
    const r = await click()
    await service.notThere((r as { ticket: Ticket }).ticket.id)
    expect(await click()).toMatchObject({ ok: true, ticket: { key: 'SHOP-13' } })
    expect(made).toHaveLength(2)
  })

  it('refused once more, it still counts from the first press', async () => {
    await refuse()
    clock += 5 * 60_000
    await refuse()
    clock += 6 * 60_000
    inJira = [issue('SHOP-12')]
    expect(await click()).toMatchObject({ ok: false, ticket: { jiraNew: { maybe: ['SHOP-12'] } } })
  })

  it('the app is closed before the second one is made: its ticket still says that Jira may have made the first', async () => {
    await refuse()
    answer = () => (service.stop(), { is: 'not-made', reason: 'Stopped by the app.' })
    await click()
    const [t] = await others()
    expect([t!.jiraNew!.isOpen, t!.jiraNew!.failed]).toEqual([true, undefined])
  })

  it('when the app cannot look nothing is made, and no ticket is left', async () => {
    await refuse()
    inJira = new JiraError('The Jira connector is signed out.')
    expect(await click()).toEqual({ ok: false, reason: expect.stringMatching(/could not look in Jira.*signed out/) as string })
    expect([made.length, await others()]).toEqual([1, []])
  })

  it.each<[string, Partial<NewIssueRequest>, number]>([['another title', { title: 'Another' }, 0], ['more than ten minutes later', {}, 11 * 60_000]])('%s: it does not look', async (_name, over, ms) => {
    await refuse()
    const looks = reads.filter((x) => x.startsWith('look')).length
    clock += ms
    expect(await click(over)).toMatchObject({ ok: true })
    expect(reads.filter((x) => x.startsWith('look'))).toHaveLength(looks)
  })
})

describe('the app is closed while it is on its way', () => {
  const closing = (end: IssueEnd) => (): IssueEnd => (service.stop(), end)

  it.each<[string, IssueEnd, RegExp]>([
    ['before the call', { is: 'not-made', reason: 'Stopped by the app.' }, /^The app was closed before/],
    ['after a refusal', { is: 'refused', said: 'Components is required' }, /^Jira did not take it: Components is required\./]
  ])('%s: the ticket with all that was typed stays, only here, and says that nothing went to Jira', async (_name, end, failed) => {
    answer = closing(end)
    expect(await click({ todo: true })).toMatchObject({ ok: false, ticket: { key: 'TD-1' } })
    const [t] = await others()
    expect(t).toMatchObject({ source: 'manual', title: TITLE, description: 'Paid twice', todo: {}, jiraNew: { failed: expect.stringMatching(failed) as string } })
    expect(t!.jiraNew!.isOpen).toBeUndefined()
    // It waits for no issue: nothing is looked for, none is held back, and he can go on with it.
    service = start()
    await service.lookOpen()
    expect(reads.filter((x) => x.startsWith('look'))).toEqual([])
    await sync([issue('SHOP-12')], false)
    expect((await others()).map((x) => x.key).toSorted()).toEqual(['SHOP-12', 'TD-1'])
    expect(await service.look(t!.id)).toMatchObject({ ok: false })
    expect(await service.notThere(t!.id)).toMatchObject({ ok: true, ticket: { key: 'TD-1' } })
    expect((await store.get(t!.id))!.jiraNew).toBeUndefined()
  })

  it.each<[string, IssueEnd]>([['no answer came', { is: 'unsure', reason: 'Stopped by the app.' }], ['only a hint says that Jira refused it', { is: 'refused', said: 'The sprint is closed.', isHintAlone: true }]])('%s: it stays, and says that Jira may have made it', async (_name, end) => {
    answer = closing(end)
    await click()
    expect(await others()).toMatchObject([{ source: 'manual', description: 'Paid twice', jiraNew: { isOpen: true } }])
  })
})

describe('a check meanwhile', () => {
  it('that brings the issue before Jira has answered makes no second ticket', async () => {
    answer = async () => {
      await sync([{ ...issue('SHOP-1'), title: 'Old' }, issue('SHOP-12')])
      expect((await others()).map((t) => t.source)).toEqual(['manual'])
      return { is: 'made', key: 'SHOP-12' }
    }
    expect(await click()).toMatchObject({ ok: true, ticket: { key: 'SHOP-12' } })
    await sync([issue('SHOP-12')])
    expect(await others()).toMatchObject([{ key: 'SHOP-12', source: 'jira' }])
  })

  it('that brings it with another title is taken together with it all the same: one ticket is shown, and To do goes along', async () => {
    answer = async () => {
      await sync([issue('SHOP-12', { title: 'Something a model made of it' })])
      return { is: 'made', key: 'SHOP-12' }
    }
    expect(await click({ todo: true })).toMatchObject({ ok: true, ticket: { id: 'SHOP-12', key: 'SHOP-12', todo: { at: NOW } } })
    expect(await others()).toMatchObject([{ id: 'SHOP-12' }])
  })

  it('that brings it while nobody knows asks the user, and neither a click nor a later list makes two', async () => {
    answer = () => ({ is: 'unsure', reason: 'x' })
    const r = await click()
    const { id } = (r as { ticket: Ticket }).ticket
    await sync([issue('SHOP-12', { title: `  ${TITLE.toUpperCase()}.` })])
    expect(await others()).toMatchObject([{ id, source: 'manual', jiraNew: { maybe: ['SHOP-12'] } }])
    expect(told.findLast((t) => t.id === id)).toMatchObject({ jiraNew: { maybe: ['SHOP-12'] } })
    expect(await service.take(id, 'SHOP-12')).toMatchObject({ ok: true })
    await sync([issue('SHOP-12')])
    expect(await others()).toMatchObject([{ id, key: 'SHOP-12' }])
  })

  it('one that he said is not there is asked about when a list brings it, and one that is not it gets its own ticket', async () => {
    answer = () => ({ is: 'unsure', reason: 'x' })
    const r = await click()
    const { id } = (r as { ticket: Ticket }).ticket
    await service.notThere(id)
    await sync([issue('SHOP-12')])
    expect(await others()).toMatchObject([{ id, jiraNew: { maybe: ['SHOP-12'] } }])
    await service.notThere(id)
    await sync([issue('SHOP-12')])
    expect((await others()).map((t) => t.key).toSorted()).toEqual(['SHOP-12', 'TD-1'])
  })

  it('other issues come as ever: an older one with this title, one of another project, and any once the ticket is done', async () => {
    answer = () => ({ is: 'unsure', reason: 'x' })
    const r = await click()
    await sync([issue('SHOP-9', { created: '2026-12-01T10:00:00Z' }), issue('PAY-3'), issue('SHOP-20', { title: 'Another' })], false)
    expect((await others()).map((t) => t.key).toSorted()).toEqual(['PAY-3', 'SHOP-20', 'SHOP-9', 'TD-1'])
    await store.update((r as { ticket: Ticket }).ticket.id, (t) => ({ ...t, done: true }))
    await sync([issue('SHOP-12')], false)
    expect((await others()).map((t) => t.key)).toContain('SHOP-12')
  })

  it('that holds one back while its ticket is being taken away goes on, and the issue gets a ticket of its own', async () => {
    answer = () => ({ is: 'unsure', reason: 'x' })
    const r = await click()
    // The ticket goes between the look at the list and the note on it.
    const its: TicketStore = { ...store, update: async (id, fn) => (id === r.ticket!.id ? (await store.remove(id, () => true), store.update(id, fn)) : store.update(id, fn)) }
    await applyJiraToStore(its, { tickets: [issue('SHOP-12'), issue('SHOP-20', { title: 'Another' })], complete: false }, { now: () => clock })
    expect((await others()).map((t) => t.key).toSorted()).toEqual(['SHOP-12', 'SHOP-20'])
  })

  it('of more issues than a ticket asks about, none is lost', async () => {
    answer = () => ({ is: 'unsure', reason: 'x' })
    await click()
    await sync(['SHOP-12', 'SHOP-13', 'SHOP-14', 'SHOP-15', 'SHOP-16', 'SHOP-17'].map((key) => issue(key)), false)
    const [asked, own] = [(await others()).find((t) => t.source === 'manual')!.jiraNew!.maybe!, (await others()).filter((t) => t.source === 'jira').map((t) => t.key)]
    expect([...asked, ...own]).toEqual(['SHOP-12', 'SHOP-13', 'SHOP-14', 'SHOP-15', 'SHOP-16', 'SHOP-17'])
  })

  it('once he said that it is not there an issue with that title is asked about for one more day, and then it is one like any other', async () => {
    answer = () => ({ is: 'unsure', reason: 'x' })
    const r = await click()
    // He says so three days later: from then on it counts.
    clock += 3 * 86_400_000
    await service.notThere(r.ticket!.id)
    clock += 23 * 3_600_000
    await sync([issue('SHOP-12')], false)
    expect(await others()).toMatchObject([{ source: 'manual', jiraNew: { maybe: ['SHOP-12'] } }])
    // What is asked is asked on, and has no ticket beside it meanwhile.
    clock += 2 * 3_600_000
    await sync([issue('SHOP-12'), issue('SHOP-13')], false)
    expect((await others()).map((t) => t.key).toSorted()).toEqual(['SHOP-13', 'TD-1'])
  })

  it('a Slack thread that names the new key goes to its ticket', async () => {
    const slack: Ticket = { id: 'SLACK-1', source: 'slack', key: 'SLACK-1', title: 's', createdAt: 1, updatedAt: 1, done: false, slack: { channel: 'support', author: 'Robin', channelId: 'C0EXAMPLE1', permalink: 'https://example.slack.com/archives/C0EXAMPLE1/p1766700000000100', threadTs: '1766700000.000100', messages: [{ ts: '1766700000.000100', author: 'Robin', text: 'Is SHOP-12 yours?', mentionsMe: true }] } }
    await store.upsert(slack)
    expect(await click()).toMatchObject({ ok: true, ticket: { key: 'SHOP-12', linked: [{ channelId: 'C0EXAMPLE1' }] } })
  })
})

describe('the key of a ticket of his own', () => {
  const make = (over: object = {}): Promise<Ticket> => createTicketMaker({ store, now: () => clock })({ title: 'x', ...over })

  it('is the highest number that was ever used, and one more: not that of a done, hidden or typed one, nor of one that is an issue by now', async () => {
    expect((await make()).key).toBe('TD-1')
    await store.upsert({ ...known, id: 'a', source: 'manual', key: 'TD-4', done: true })
    expect((await make()).key).toBe('TD-5')
    await store.upsert({ ...known, id: 'b', source: 'manual', key: 'TD-7', mergedInto: 'a' })
    expect((await make()).key).toBe('TD-8')
    await make({ key: 'td-11' })
    answer = () => ({ is: 'unsure', reason: 'x' })
    const r = await click()
    expect(r.ticket!.key).toBe('TD-12')
    await store.update(r.ticket!.id, (t) => ({ ...t, jiraNew: { ...t.jiraNew!, maybe: ['SHOP-12'] } }))
    expect(await service.take(r.ticket!.id, 'SHOP-12')).toMatchObject({ ok: true, ticket: { key: 'SHOP-12' } })
    expect((await make()).key).toBe('TD-13')
  })

  it('a to-do that is added while an issue is on its way, and one after it, have two', async () => {
    const keys: string[] = []
    answer = async () => (keys.push((await make()).key), { is: 'made', key: 'SHOP-12' })
    await click()
    keys.push((await make()).key, (await make()).key)
    expect(keys).toEqual(['TD-2', 'TD-3', 'TD-4'])
  })

  it('a key that is no number of the app says nothing', async () => {
    for (const [id, key] of [['a', 'TD-99999999999999999999'], ['b', 'TD-x'], ['c', 'STD-50']] as const) await store.upsert({ ...known, id, source: 'manual', key })
    expect((await make()).key).toBe('TD-1')
  })
})

describe('taking a ticket away for good', () => {
  it('needs a ticket that is as it was made, and that has no other file', async () => {
    expect(await store.remove(known.id, () => false)).toBe(false)
    await writeFile(join(dir, 'tickets', known.id, 'summary.json'), '{}')
    expect(await store.remove(known.id, () => true)).toBe(false)
    expect(await store.get(known.id)).toEqual(known)
    expect(await store.remove('nobody', () => true)).toBe(false)
  })
})
