// "Make a ticket" on a hit of a search: the way that every report takes, but for the one gate that a click opens.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isWaiting } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { whereTicketsStand } from '@shared/folders'
import { createToolHandlers } from '../../src/main/ipc'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import { tasksIn } from '../../src/main/search/epicTasks'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'

const NOW = 1_800_000_000_000
const ME = { users: ['U0999WXYZ'], groups: ['S0123ABCD'] }
const link = (channel: string, ts: string, thread?: string): string => `https://example.slack.com/archives/${channel}/p${ts.replace('.', '')}${thread ? `?thread_ts=${thread}&cid=${channel}` : ''}`
const TS = '1700000000.000100'
const item = (over: Partial<InboxItemInput> = {}): InboxItemInput => ({ channel: '#payments', author: 'Jane Doe', permalink: link('C0123ABCD', TS), threadTs: TS, text: 'the refund page is slow', ...over })

let dir: string
let store: TicketStore
let changed: string[]
let alerts: string[]
let tools: ReturnType<typeof createToolHandlers>

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-found-'))
  store = createTicketStore(dir)
  changed = []
  alerts = []
  tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW, mentionIds: () => ME, onTicketChanged: (t) => changed.push(t.id), onSlackAsk: (t) => alerts.push(t.id) })
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

describe('a ticket from a hit', () => {
  it('a thread of a channel in which nobody mentions the user makes one, which waits for nobody; a check would leave it out', async () => {
    await expect(tools.addToInbox(item(), { sessionId: 'check' })).rejects.toThrow('No message of this thread mentions the user')
    const t = (await tools.addFound(item(), ME))!
    expect(t).toMatchObject({ source: 'slack', key: 'SLACK-1', done: false, slack: { channelId: 'C0123ABCD', permalink: link('C0123ABCD', TS), messages: [{ ts: TS, author: 'Jane Doe', text: 'the refund page is slow' }] } })
    expect(isWaiting(t)).toBe(false)
    // One message is not the thread: the next check reads the rest.
    expect(t.slack?.readAt).toBeUndefined()
    expect(await store.list()).toHaveLength(1)
    expect(changed).toEqual([t.id])
  })

  it('one that does mention the user waits, and one that the user made is told to nobody', async () => {
    const t = (await tools.addFound(item({ text: '<@U0999WXYZ|sam> can you look?' }), ME))!
    expect(isWaiting(t)).toBe(true)
    expect(alerts).toEqual([])
  })

  it('nothing is there twice: a second click, another message of the thread, two at the same moment', async () => {
    const [a, b] = await Promise.all([tools.addFound(item(), ME), tools.addFound(item(), ME)])
    const reply = await tools.addFound(item({ permalink: link('C0123ABCD', '1700000050.000100', TS), text: 'still slow', author: 'Bob Loe' }), ME)
    expect(new Set([a?.id, b?.id, reply?.id]).size).toBe(1)
    expect(await store.list()).toHaveLength(1)
    expect((await store.list())[0]?.slack?.messages).toHaveLength(2)
  })

  it('one that names a Jira ticket goes there, and that one is what is opened', async () => {
    const jira: Ticket = { id: 'PAY-7', source: 'jira', key: 'PAY-7', title: 'Refunds', url: 'https://team.atlassian.net/browse/PAY-7', createdAt: 1, updatedAt: 1, done: false }
    await store.upsert(jira)
    const t = await tools.addFound(item({ text: 'the refund page is slow, see PAY-7' }), ME)
    expect(t?.id).toBe('PAY-7')
    expect(t?.linked).toHaveLength(1)
    expect(alerts).toEqual([])
  })

  it('a direct message makes one too', async () => {
    const t = await tools.addFound(item({ channel: 'Jane Doe', permalink: link('D0123ABCD', TS), text: 'lunch?' }), ME)
    expect(t).toMatchObject({ source: 'slack', slack: { channelId: 'D0123ABCD' } })
  })

  it('a check that comes later still has to have a mention for a thread of its own, and goes on with this one', async () => {
    const t = (await tools.addFound(item(), ME))!
    const other = item({ permalink: link('C0123ABCD', '1700009999.000100'), threadTs: '1700009999.000100' })
    await expect(tools.addToInbox(other, { sessionId: 'check' })).rejects.toThrow('mentions the user')
    await tools.addToInbox(item({ messages: [{ ts: TS, author: 'Jane Doe', text: 'the refund page is slow' }, { ts: '1700000090.000100', author: 'Bob Loe', text: 'fixed', threadTs: TS }] }), { sessionId: 'check' })
    expect((await store.get(t.id))?.slack?.messages).toHaveLength(2)
  })
})

describe("a ticket of one of everybody's tasks under an epic", () => {
  it('stands in the folder of the epic, and stays there when the own list of Jira does not have it', async () => {
    const mine: Ticket = { id: 'PAY-1', source: 'jira', key: 'PAY-1', title: 'Mine', url: 'https://team.atlassian.net/browse/PAY-1', parent: { key: 'PAY-100', title: 'Refunds' }, createdAt: 1, updatedAt: 1, done: false }
    await store.upsert(mine)
    const answer = JSON.stringify({ issues: [{ key: 'PAY-7', fields: { summary: 'Theirs', status: { name: 'To Do', statusCategory: { key: 'new' } }, assignee: { displayName: 'Tess Okoro' }, updated: '2026-12-09T20:15:00.000+0530' } }], isLast: true })
    const { hits } = tasksIn([[answer]], 'team.atlassian.net', 'PAY-100', 50)!
    const deps = { now: () => NOW, isRunning: () => false, isFolderThere: async () => true, onTicketChanged: () => undefined }
    const folderOf = async (): Promise<unknown> => whereTicketsStand(await store.list(), []).places.get('PAY-7')?.folder
    await applyJiraToStore(store, { tickets: [hits[0]!.issue], complete: false }, deps)
    expect(await folderOf()).toBe('PAY-100')
    // The own ticket is not marked as missing, and keeps the name of the epic.
    expect(await store.get('PAY-1')).toEqual(mine)
    const list = [{ key: 'PAY-1', title: 'Mine', status: 'To Do', url: mine.url!, parent: { key: 'PAY-100', title: 'Refunds' }, updated: '2026-12-09T20:15:00.000+0530' }]
    await applyJiraToStore(store, { tickets: list, complete: true }, deps)
    expect(await store.get('PAY-7')).toMatchObject({ done: false, parent: { key: 'PAY-100' } })
    expect(await folderOf()).toBe('PAY-100')
  })
})
