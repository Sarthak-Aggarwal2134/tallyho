// By which path could joined tickets come apart, or lose something? One test for everything that main does with a ticket by itself, as in
// folderPaths.test.ts: reports, the Jira list, merging, attaching, splitting. Only the user joins, and only the user separates.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { whereRowsStand } from '@shared/joined'
import { isWaiting, openAsks } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { createRowBook } from '../../src/main/joined/rowBook'
import { createToolHandlers } from '../../src/main/ipc'
import { applyJiraToStore, takeNewIssue } from '../../src/main/jira/applySync'
import type { InboxItemInput, JiraSyncInput } from '../../src/main/server/mcpTools'
import { mergeDuplicates, planMerges } from '../../src/main/store/mergeDuplicates'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { applyInboxItem } from '../../src/main/watcher/inbox'
import { belongsTo, splitOff } from '../../src/main/watcher/joining'
import { markDone } from '../../src/main/watcher/slackTicket'

const NOW = 1_700_100_000_000
const [PAY, OPS, DM] = ['C0PAYMENT1', 'C0ONCALL01', 'D0123ABCD']
const ts = (n: number): string => `${1_700_000_000 + n}.000100`
const link = (channelId: string, n: number, root?: number): string => `https://x.slack.com/archives/${channelId}/p${ts(n).replace('.', '')}${root === undefined ? '' : `?thread_ts=${ts(root)}&cid=${channelId}`}`
const asks = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Ann Poe', text: `message ${n}`, mentionsMe: true, ...over })
const mine = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Sam Roe', text: `answer ${n}`, mine: true, ...over })
const ref = (channelId: string, messages: SlackMessage[]): SlackRef => {
  const root = Number(messages[0]!.ts.slice(0, 10)) - 1_700_000_000
  return { channel: '#x', channelId, author: 'Ann Poe', permalink: link(channelId, root), threadTs: ts(root), messages, readAt: 5 }
}
const slack = (id: string, channelId: string, messages: SlackMessage[], over: Partial<Ticket> = {}): Ticket => ({
  id, source: 'slack', key: id.toUpperCase(), title: `Ann Poe: ${messages[0]!.text}`, description: messages[0]!.text, slack: ref(channelId, messages), permissionMode: 'plan', createdAt: 10, updatedAt: 10, done: false, ...over
})
const jira = (over: Partial<Ticket> = {}): Ticket => ({ id: 'SHOP-1', source: 'jira', key: 'SHOP-1', title: 'Refunds', sourceStatus: 'To Do', url: 'https://x.atlassian.net/browse/SHOP-1', createdAt: 1, updatedAt: 1, done: false, ...over })
const report = (channelId: string, messages: SlackMessage[], root?: number): InboxItemInput => {
  const last = messages.findLast((m) => !m.mine) ?? messages.at(-1)!
  return { channel: '#x', author: last.author, permalink: link(channelId, Number(last.ts.slice(0, 10)) - 1_700_000_000, root), threadTs: '', text: last.text, messages }
}
const list = (over: Partial<JiraSyncInput['tickets'][number]> = {}): JiraSyncInput => ({ tickets: [{ key: 'SHOP-1', title: 'Refunds', status: 'To Do', statusCategory: 'todo', url: 'https://x.atlassian.net/browse/SHOP-1', updated: '', ...over }] })
const TO = { joinedTo: 'SHOP-1' }

let root: string
let store: TicketStore
let told: Array<[id: string, change: string, thread: string | undefined, of: string | undefined]>
let running: string[]
let tools: ReturnType<typeof createToolHandlers>
const put = async (...tickets: Ticket[]): Promise<void> => void (await Promise.all(tickets.map((t) => store.upsert(t))))
const get = async (id: string): Promise<Ticket> => (await store.get(id))!
const rowOf = async (id: string): Promise<string | undefined> => whereRowsStand(await store.listAll()).rowOf.get(id)
const says = (item: InboxItemInput): Promise<string> => tools.addToInbox(item, { sessionId: 'check' })

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-joined-'))
  store = createTicketStore(root)
  told = []
  running = []
  tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW, isRunning: (id) => running.includes(id), onSlackAsk: (t, change, thread, of) => void told.push([t.id, change, thread?.channelId, of?.id]) })
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('a report', () => {
  it('goes into the joined ticket that has the thread, which stays joined, and is told of the lead', async () => {
    await put(jira(), slack('slack-2', PAY, [asks(1), mine(2)], TO))
    await says(report(PAY, [asks(1), mine(2), asks(3)], 1))
    const joined = await get('slack-2')
    expect([joined.joinedTo, isWaiting(joined), joined.slack!.messages!.length]).toEqual(['SHOP-1', true, 3])
    expect(told).toEqual([['SHOP-1', 'asked', PAY, 'slack-2']])
    expect(await store.listAll()).toHaveLength(2)
  })

  it('that asks opens a done lead with it, and what was finished in that one stays finished', async () => {
    const lead = markDone(slack('slack-1', OPS, [asks(1)]), 20)
    await put(lead, markDone(slack('slack-2', PAY, [asks(1), mine(2)], { joinedTo: 'slack-1' }), 20))
    await says(report(PAY, [asks(1), mine(2), asks(3)], 1))
    const [opened, joined] = [await get('slack-1'), await get('slack-2')]
    expect([opened.done, isWaiting(opened), joined.done, isWaiting(joined)]).toEqual([false, false, false, true])
    expect(openAsks(opened.slack!)).toHaveLength(1)
    expect(told).toEqual([['slack-1', 'asked', PAY, 'slack-2']])
  })

  it('tells the window and the book of main of the lead too: its file may be one that could not be read when the app began', async () => {
    await put(slack('slack-2', PAY, [asks(1)], TO))
    const book = createRowBook()
    book.load(await store.listAll())
    tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW, isRunning: () => false, onTicketChanged: book.heard, onSlackAsk: (t) => expect(book.row(t.id)?.id).toBe('SHOP-1') })
    await put(jira())
    expect(book.rowOf('slack-2')).toBe('slack-2')
    await says(report(PAY, [asks(1), asks(3)], 1))
    expect([book.rowOf('slack-2'), book.row('slack-2')?.key]).toEqual(['SHOP-1', 'SHOP-1'])
    expect.assertions(3)
  })

  it('that asks nothing opens none', async () => {
    await put(markDone(jira(), 20), markDone(slack('slack-2', PAY, [asks(1)], TO), 20))
    await says(report(PAY, [asks(1), mine(4)], 1))
    expect([(await get('SHOP-1')).done, (await get('slack-2')).done, told]).toEqual([true, true, []])
  })

  it('in a thread of the lead itself is told as ever', async () => {
    await put(slack('slack-1', OPS, [asks(1), mine(2)]), slack('slack-2', PAY, [asks(1)], { joinedTo: 'slack-1' }))
    await says(report(OPS, [asks(1), mine(2), asks(3)], 1))
    expect(told).toEqual([['slack-1', 'asked', undefined, undefined]])
  })

  it('about a thread that names the key of a joined Jira ticket goes into that one, and is told of its lead', async () => {
    await put(slack('slack-1', OPS, [asks(1)], { sessionId: '11111111-1111-4111-8111-111111111111' }), jira({ joinedTo: 'slack-1' }))
    await says(report(PAY, [asks(5, { text: 'SHOP-1 fails again' })]))
    expect((await get('SHOP-1')).linked?.map((x) => x.channelId)).toEqual([PAY])
    expect(told).toEqual([['slack-1', 'asked', PAY, 'SHOP-1']])
  })
})

describe('a direct message that is joined counts as started', () => {
  const chat = (over: Partial<Ticket> = {}): Ticket => slack('dm-1', DM, [asks(1), asks(2)], over)

  it.each([
    ['joined to another one', [jira(), chat(TO)]],
    ['with another one joined to it', [chat(), jira({ joinedTo: 'dm-1' })]]
  ])('%s: what is written later in the chat makes a ticket of its own', async (_name, tickets) => {
    await put(...tickets)
    await says(report(DM, [asks(1), asks(2), asks(9, { text: 'something else' })]))
    expect((await get('dm-1')).slack!.messages!.map((m) => m.ts)).toEqual([ts(1), ts(2)])
    const made = (await store.listAll()).find((t) => !['dm-1', 'SHOP-1'].includes(t.id))!
    expect([made.slack!.messages!.map((m) => m.text), made.joinedTo, await rowOf(made.id)]).toEqual([['something else'], undefined, made.id])
    expect(told.map(([id, change]) => [id, change])).toEqual([[made.id, 'new']])
    // And the next goes to that one, as it is not begun.
    await says(report(DM, [asks(9, { text: 'something else' }), asks(12)]))
    expect((await get(made.id)).slack!.messages).toHaveLength(2)
  })

  it('an answer in one of its threads goes along, of somebody else and of the user', async () => {
    await put(jira(), chat(TO))
    await says(report(DM, [asks(1), asks(2), asks(5, { threadTs: ts(2), text: 'in the thread' })], 2))
    const joined = await get('dm-1')
    expect(joined.slack!.messages!.map((m) => m.text)).toEqual(['message 1', 'message 2', 'in the thread'])
    expect([joined.joinedTo, await store.listAll()]).toEqual(['SHOP-1', expect.objectContaining({ length: 2 })])
    expect(told).toEqual([['SHOP-1', 'asked', DM, 'dm-1']])
    // It has no session: with a Start after "Separate" Claude is to have it.
    expect(joined.description).toContain('in the thread')
    await says(report(DM, [asks(1), asks(2), asks(5, { threadTs: ts(2) }), mine(6, { threadTs: ts(2) })], 2))
    expect(isWaiting({ ...(await get('dm-1')), slack: { ...(await get('dm-1')).slack!, messages: (await get('dm-1')).slack!.messages!.filter((m) => m.ts !== ts(1)) } })).toBe(false)
  })

  it('a thread that two of the same chat could have goes into one of them alone', async () => {
    const own = mine(1)
    await put(jira(), slack('dm-1', DM, [asks(2), own], { ...TO, slack: ref(DM, [own, asks(2)]) }), slack('dm-2', DM, [asks(3)], { ...TO, slack: ref(DM, [own, asks(3)]), updatedAt: 11 }))
    await says(report(DM, [own, asks(7, { threadTs: ts(1), text: 'under mine' })], 1))
    const having = (await store.listAll()).filter((t) => t.slack?.messages?.some((m) => m.text === 'under mine'))
    expect(having).toHaveLength(1)
    expect(await store.listAll()).toHaveLength(3)
  })

  it('a done one gets none of it: what is new there would wait nowhere', async () => {
    await put(markDone(jira(), 20), markDone(chat(TO), 20))
    await says(report(DM, [asks(1), asks(2), asks(5, { threadTs: ts(2), text: 'in the thread' })], 2))
    const made = (await store.listAll()).find((t) => !['dm-1', 'SHOP-1'].includes(t.id))!
    expect(isWaiting(made)).toBe(true)
  })

  it('one that is not joined takes in the chat as before', () => {
    const r = applyInboxItem([jira(), chat()], report(DM, [asks(1), asks(2), asks(9)]), NOW)
    expect([r.change, r.ticket.id, r.ticket.slack!.messages!.length]).toEqual(['asked', 'dm-1', 3])
  })
})

describe('the app itself neither merges nor attaches what the user has joined', () => {
  const named = (over: Partial<Ticket> = {}): Ticket => slack('slack-2', PAY, [asks(1, { text: 'SHOP-1 fails' })], over)

  it('a thread that names one key stays where he has joined it', () => {
    const other = jira({ id: 'SHOP-9', key: 'SHOP-9' })
    expect(belongsTo([jira(), other, named()], named(), NOW)).toBe('SHOP-1')
    const joined = named({ joinedTo: 'SHOP-9' })
    expect(belongsTo([jira(), other, joined], joined, NOW)).toBeUndefined()
    expect(planMerges([jira(), other, joined], NOW)).toEqual([])
    const lead = named()
    const its = [jira(), lead, slack('slack-3', OPS, [asks(4)], { joinedTo: 'slack-2' })]
    expect(belongsTo(its, lead, NOW)).toBeUndefined()
    expect(planMerges(its, NOW)).toEqual([])
  })

  it('and at the next launch no later ticket of a chat goes into the joined one', async () => {
    for (const [first, second] of [[slack('dm-1', DM, [asks(1)], TO), jira()], [slack('dm-1', DM, [asks(1)]), jira({ joinedTo: 'dm-1', createdAt: 99 })]] as const) {
      const later = slack('dm-2', DM, [asks(9)], { createdAt: 20 })
      expect(planMerges([first, second, later], NOW)).toEqual([])
      // Without the user's press it is as before.
      expect(planMerges([{ ...first, joinedTo: undefined }, { ...second, joinedTo: undefined }, later], NOW)).toEqual([{ from: 'dm-2', into: 'dm-1' }])
    }
    await put(jira(), slack('dm-1', DM, [asks(1)], TO), slack('dm-2', DM, [asks(9)], { createdAt: 20 }))
    expect(await mergeDuplicates(store, NOW)).toBe(0)
  })

  it('a ticket that waits for its issue in Jira does not go into that when others are joined to it', async () => {
    const waits = jira({ id: 'td-1', key: 'TD-1', source: 'manual', jiraNew: { site: 'https://x.atlassian.net', key: 'SHOP', title: 'Refunds', at: 1, isOpen: true } })
    await put(jira(), waits, slack('slack-2', PAY, [asks(1)], { joinedTo: 'td-1' }))
    expect(await takeNewIssue(store, 'td-1', { key: 'SHOP-1' }, { now: () => NOW })).toBeUndefined()
    expect(await rowOf('slack-2')).toBe('td-1')
  })
})

describe('a list from Jira', () => {
  it('changes a joined ticket as any, and leaves it where it is', async () => {
    await put(slack('slack-1', PAY, [asks(1)]), jira({ joinedTo: 'slack-1' }))
    await applyJiraToStore(store, list({ title: 'Refunds fail', status: 'In Progress', statusCategory: 'in-progress' }), { now: () => NOW })
    expect(await get('SHOP-1')).toMatchObject({ title: 'Refunds fail', sourceStatus: 'In Progress', joinedTo: 'slack-1' })
  })

  it('that has the issue as done closes that ticket alone: the row stays for the other one', async () => {
    await put(jira(), slack('slack-2', PAY, [asks(1)], TO))
    await applyJiraToStore(store, list({ status: 'Done', statusCategory: 'done' }), { now: () => NOW })
    expect([(await get('SHOP-1')).done, (await get('slack-2')).done, await rowOf('slack-2')]).toEqual([true, false, 'SHOP-1'])
  })

  it('that has the issue of a done joined ticket as open again opens the lead too, and says it of that one', async () => {
    const reopened: string[] = []
    await put(markDone(slack('slack-1', PAY, [asks(1)]), 20), { ...markDone(jira({ joinedTo: 'slack-1' }), 20), jiraClosed: true })
    await applyJiraToStore(store, list(), { now: () => NOW, onReopened: (t, issue) => void reopened.push(`${t.id} for ${issue.key}`) })
    const lead = await get('slack-1')
    expect([(await get('SHOP-1')).done, lead.done, isWaiting(lead), reopened]).toEqual([false, false, false, ['slack-1 for SHOP-1']])
  })
})

describe('a split', () => {
  it('of a thread that is attached to a joined ticket gives that a ticket of its own, which is joined to nobody', () => {
    const joined = slack('slack-2', PAY, [asks(1)], { ...TO, linked: [ref(OPS, [asks(4)])] })
    // Its hidden ticket was joined itself once, as an older version merged it.
    const hidden = slack('slack-3', OPS, [asks(4)], { mergedInto: 'slack-2', joinedTo: 'SHOP-1', toldIn: { sessionId: 's', at: 1 } })
    const split = splitOff([jira(), joined, hidden], 'slack-2', { channelId: OPS, threadTs: ts(4) }, NOW)!
    expect([split.own.id, split.own.joinedTo, split.own.toldIn, split.rest!.joinedTo]).toEqual(['slack-3', undefined, undefined, 'SHOP-1'])
  })

  it('of a thread in a joined direct message leaves the rest joined', () => {
    const joined = slack('dm-1', DM, [asks(1), asks(2), asks(3, { threadTs: ts(2) })], TO)
    const split = splitOff([jira(), joined], 'dm-1', { channelId: DM, threadTs: ts(2) }, NOW)!
    expect([split.own.joinedTo, split.rest!.joinedTo]).toEqual([undefined, 'SHOP-1'])
  })
})

describe('files', () => {
  it('that an older version writes keep what it does not know, and both are there', async () => {
    await put(jira(), slack('slack-2', PAY, [asks(1)], { ...TO, toldIn: { sessionId: 's', at: 1 } }))
    // It takes a file apart and writes it again, with the fields that it does not know.
    const path = join(root, 'tickets', 'slack-2', 'ticket.json')
    await writeFile(path, JSON.stringify({ ...JSON.parse(await readFile(path, 'utf8')), title: 'Renamed there' }))
    expect(await get('slack-2')).toMatchObject({ title: 'Renamed there', joinedTo: 'SHOP-1', toldIn: { sessionId: 's', at: 1 } })
  })

  it('a lead whose file cannot be read frees the others, and nothing is written over: with the file they are joined again', async () => {
    await put(jira(), slack('slack-2', PAY, [asks(1), mine(2)], TO))
    const path = join(root, 'tickets', 'SHOP-1', 'ticket.json')
    const whole = await readFile(path, 'utf8')
    await writeFile(path, '{ "id": ')
    expect(await rowOf('slack-2')).toBe('slack-2')
    await says(report(PAY, [asks(1), mine(2), asks(3)], 1))
    expect(told).toEqual([['slack-2', 'asked', undefined, undefined]])
    expect(await readFile(path, 'utf8')).toBe('{ "id": ')
    await writeFile(path, whole)
    expect([await rowOf('slack-2'), (await get('slack-2')).slack!.messages!.length]).toEqual(['SHOP-1', 3])
  })
})
