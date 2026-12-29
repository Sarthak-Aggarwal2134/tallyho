// An issue that is reopened in Jira comes back (D2): a ticket that is done here, and that the user's list in Jira did not have any
// more, is open again once a whole list has it as not done, whoever had closed it. Through the real store, as both ways to read
// Jira save their lists.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isWaiting } from '@shared/slackThread'
import type { SlackRef, Ticket } from '@shared/ticket'
import { reopened } from '@shared/todo'
import { applyJiraToStore, type ApplyHooks } from '../../src/main/jira/applySync'
import type { JiraSyncInput, ToolHandlers } from '../../src/main/server/mcpTools'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { DONE_IN_JIRA, NOT_IN_JIRA_LIST } from '../../src/main/watcher/inbox'
import { createJiraFound, withFoundIssues } from '../../src/main/watcher/jiraFound'
import { markDone } from '../../src/main/watcher/slackTicket'
import { seeded } from '../shared/random'

const MIN = 60_000
type Issue = JiraSyncInput['tickets'][number]
const issue = (key: string, over: Partial<Issue> = {}): Issue =>
  ({ key, title: `Issue ${key}`, status: 'In Progress', statusCategory: 'in-progress', url: `https://x.atlassian.net/browse/${key}`, updated: '', ...over })
const OTHER = issue('PAY-9')
const DONE = { status: 'Done', statusCategory: 'done' } as const

let root: string
let store: TicketStore
let clock: number
/** What the window hears, in this order. */
let heard: string[]
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-reopened-'))
  store = createTicketStore(root)
  clock = 1_700_000_000_000
  heard = []
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const get = async (id = 'PAY-1'): Promise<Ticket> => (await store.get(id))!
const edit = (over: Partial<Ticket>): Promise<Ticket> => store.update('PAY-1', (t) => ({ ...t, ...over }))
const done = (): Promise<Ticket> => store.update('PAY-1', (t) => markDone(t, clock))
/** Half an hour later a list comes. */
async function sync(tickets: Issue[], over: { complete?: boolean } & Partial<ApplyHooks> = {}): Promise<Ticket> {
  const { complete = true, ...hooks } = over
  clock += 30 * MIN
  heard = []
  await applyJiraToStore(store, { tickets, complete }, {
    now: () => clock,
    onTicketChanged: (t) => void heard.push(`changed ${t.key}${t.done ? ' done' : ''}`),
    onReopened: (t) => void heard.push(`reopened ${t.key}`),
    ...hooks
  })
  return get()
}

/** A thread that is attached to the ticket, and asks. */
const thread: SlackRef = {
  channel: '#x',
  channelId: 'C0123ABCD',
  author: 'Jane Doe',
  permalink: 'https://x.slack.com/archives/C0123ABCD/p1700000000000100',
  threadTs: '1700000000.000100',
  messages: [{ ts: '1700000000.000100', author: 'Jane Doe', text: 'please look', mentionsMe: true }]
}

describe('a ticket that is done here, once its issue is open in Jira again', () => {
  it('marked done by the user: it stays so while Jira lists it, and comes back with news after it had left the list', async () => {
    await sync([issue('PAY-1'), OTHER])
    await done()
    for (const status of ['In Progress', 'In Review']) expect((await sync([issue('PAY-1', { status }), OTHER])).done).toBe(true)
    expect(heard).toEqual(['changed PAY-1 done'])
    const gone = await sync([OTHER])
    // Under Done nothing about it looks different.
    expect(gone).toMatchObject({ done: true, sourceStatus: 'In Review' })
    await sync([OTHER])
    expect(heard).toEqual([])
    const back = await sync([issue('PAY-1', { status: 'Reopened', statusCategory: 'todo' }), OTHER])
    expect(back).toMatchObject({ done: false, sourceStatus: 'Reopened', updatedAt: clock })
    expect(heard).toEqual(['changed PAY-1', 'reopened PAY-1'])
    // Once. Marked done again it stays so, as Jira lists it.
    await done()
    expect((await sync([issue('PAY-1', { status: 'Reopened', statusCategory: 'todo' }), OTHER])).done).toBe(true)
    expect(heard).toEqual([])
  })

  it('closed by a list that has it as done, and also when it had left before', async () => {
    await sync([issue('PAY-1'), OTHER])
    expect(await sync([issue('PAY-1', DONE), OTHER])).toMatchObject({ done: true, sourceStatus: 'Done' })
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(false)
    expect(heard).toEqual(['changed PAY-1', 'reopened PAY-1'])
    await sync([issue('PAY-1', DONE), OTHER])
    await sync([OTHER])
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(false)
  })

  it.each<[string, Issue[], string, Partial<Ticket>]>([
    ['it was not listed when the user marked it done', [OTHER], NOT_IN_JIRA_LIST, {}],
    ['Jira had it as done, and it was open for its session', [issue('PAY-1', DONE), OTHER], DONE_IN_JIRA, { sessionId: '11111111-1111-4111-8111-111111111111' }]
  ])('%s', async (_name, list, words, over) => {
    await sync([issue('PAY-1'), OTHER])
    await edit(over)
    expect((await sync(list)).sourceStatus).toBe(words)
    await done()
    expect(await sync([issue('PAY-1'), OTHER])).toMatchObject({ done: false, sourceStatus: 'In Progress' })
    expect(heard).toEqual(['changed PAY-1', 'reopened PAY-1'])
  })

  it('what the user had finished in its threads stays finished, and what was ticked off stays ticked; what a sync closed waits', async () => {
    await sync([issue('PAY-1'), OTHER])
    await edit({ linked: [thread], todo: { at: 5 } })
    await done()
    await sync([OTHER])
    const back = await sync([issue('PAY-1'), OTHER])
    expect([back.done, isWaiting(back), back.todo, back.ticked]).toEqual([false, false, undefined, { at: 5 }])
    // Closed by a sync and by nobody else, a thread has no done mark.
    await edit({ linked: [thread], done: true, jiraClosed: true })
    expect(isWaiting(await sync([issue('PAY-1'), OTHER]))).toBe(true)
  })
})

describe('it stays done', () => {
  const gone = async (): Promise<void> => {
    await sync([issue('PAY-1'), OTHER])
    await done()
    await sync([OTHER])
  }

  it('when only a part of the list came: neither does it say that the issue is gone, nor that it is back. The next whole one does', async () => {
    await sync([issue('PAY-1'), OTHER])
    await done()
    await sync([OTHER], { complete: false })
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(true)
    await sync([OTHER])
    expect((await sync([issue('PAY-1')], { complete: false })).done).toBe(true)
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(false)
    // Also when only the words of its status said that it was gone.
    await sync([OTHER])
    await done()
    expect((await sync([issue('PAY-1')], { complete: false })).done).toBe(true)
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(false)
  })

  it('while a change of its status from the app may be newer than the list', async () => {
    // Moved to Done here, and marked done. The list lags behind.
    await sync([issue('PAY-1'), OTHER])
    await edit({ sourceStatus: 'Done', jiraChange: { at: clock + 29 * MIN, from: ['In Progress'] } })
    await done()
    expect(await sync([issue('PAY-1'), OTHER])).toMatchObject({ done: true, sourceStatus: 'Done' })
    // Nor is a list from then a word that it is gone.
    await edit({ jiraChange: { at: clock + 29 * MIN, from: ['In Progress'] } })
    await sync([OTHER])
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(true)
    // One that had left before stays done for the list that lags, and comes back with the next.
    await sync([OTHER])
    await edit({ jiraChange: { at: clock + 29 * MIN, from: ['In Progress'], isOpen: true } })
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(true)
    expect(heard.filter((x) => x.startsWith('reopened'))).toEqual([])
    const back = await sync([issue('PAY-1'), OTHER])
    expect(back.done).toBe(false)
    expect(back).not.toHaveProperty('jiraChange')
  })

  it('for the same key on another site: that is another issue, and a list of that site does not say that this one is gone', async () => {
    const elsewhere = (key: string): Issue => issue(key, { url: `https://y.atlassian.net/browse/${key}` })
    await gone()
    expect((await sync([elsewhere('PAY-1'), OTHER])).done).toBe(true)
    await edit({ url: 'https://x.atlassian.net/browse/PAY-1' })
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(true)
    for (const list of [[elsewhere('PAY-9')], [issue('PAY-9', { url: 'nowhere' })], []]) {
      await sync(list)
      expect((await sync([issue('PAY-1'), OTHER])).done).toBe(true)
    }
    // An empty list says whose it is only when the app read it itself.
    await sync([], { site: 'https://y.atlassian.net' })
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(true)
    await sync([], { site: 'https://x.atlassian.net' })
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(false)
  })

  it('without an address: nobody knows which issue it is', async () => {
    await gone()
    await store.update('PAY-1', (t) => {
      const next = { ...t }
      delete next.url
      return next
    })
    expect((await sync([issue('PAY-1'), OTHER])).done).toBe(true)
  })

  it('when the user marks it done while the list is on its way; and it is no news when the user opens it then', async () => {
    await sync([issue('PAY-1'), OTHER])
    await sync([OTHER])
    /** The user's click comes between the read of the tickets and the write. */
    const clicked = (click: (t: Ticket) => Ticket): TicketStore => {
      const { get: read, update } = store
      return { ...store, get: async (id) => (id === 'PAY-1' ? update(id, click) : read(id)) }
    }
    const real = store
    store = clicked((t) => markDone(t, clock))
    await sync([issue('PAY-1'), OTHER])
    store = real
    expect((await get()).done).toBe(true)
    expect(heard).toEqual(['changed PAY-1 done'])
    await edit({ linked: [thread], done: false })
    await done()
    await sync([OTHER])
    store = clicked((t) => reopened(t, clock))
    await sync([issue('PAY-1'), OTHER])
    store = real
    expect(heard).toEqual(['changed PAY-1'])
    // Opened by hand, it waits for all that is not answered.
    expect([(await get()).done, isWaiting(await get())]).toEqual([false, true])
  })
})

describe('in a check, where a model sends the list', () => {
  const SEARCH = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
  /** A check whose search brings `brought` (nothing: it made none), and whose model then sends `listed` and calls it whole, or says nothing of that. */
  async function check(brought: Issue[] | undefined, listed: Issue[], complete?: boolean): Promise<Ticket> {
    const found = createJiraFound([SEARCH])
    if (brought) found.heard(SEARCH, [JSON.stringify({ issues: brought.map(({ key, title }) => ({ key, fields: { summary: title } })), isLast: true })], { jql: 'x' })
    const tools = withFoundIssues({ syncJira: async (list: JiraSyncInput) => (await sync(list.tickets, { complete: list.complete }), 'Synced.') } as unknown as ToolHandlers, () => found)
    await tools.syncJira({ tickets: listed, ...(complete !== undefined && { complete }) }, { sessionId: 'run-1' })
    return get()
  }

  it.each([[true], [undefined]])('marked done by the user, then left out by the model although Jira has it (complete: %s), then listed again: it stays done', async (complete) => {
    const both = [issue('PAY-1'), OTHER]
    await check(both, both, complete)
    await done()
    const left = await check(both, [OTHER], complete)
    expect(left.done).toBe(true)
    expect(left).not.toHaveProperty('jiraClosed')
    expect((await check(both, both, complete)).done).toBe(true)
    expect(heard).toEqual([])
    // But once its own search does not bring it any more it is gone, and may come back.
    await check([OTHER], [OTHER], complete)
    expect((await check(both, both, complete)).done).toBe(false)
    expect(heard).toEqual(['changed PAY-1', 'reopened PAY-1'])
  })

  it('an open one is not marked as missing when the model leaves it out, nor by an empty list without a search', async () => {
    const both = [issue('PAY-1'), OTHER]
    await check(both, both)
    expect((await check(both, [OTHER], true)).sourceStatus).toBe('In Progress')
    expect((await check(undefined, [], true)).sourceStatus).toBe('In Progress')
    expect((await check([OTHER], [OTHER], true)).sourceStatus).toBe(NOT_IN_JIRA_LIST)
  })
})

it('some weeks of Jira and of the user: after each whole list a ticket is done exactly when it should be', async () => {
  const count = { back: 0, stays: 0 }
  for (let seed = 1; seed <= 25; seed++) {
    await rm(join(root, 'tickets'), { recursive: true, force: true, maxRetries: 5 })
    const random = seeded(seed)
    await sync([issue('PAY-1'), OTHER])
    let jira = 'open' as 'open' | 'done' | 'gone'
    /** What the lists have said of it last. */
    let last = jira
    const trail: string[] = []
    for (let step = 0; step < 30; step++) {
      const what = random()
      if (what < 0.3) jira = (['open', 'done', 'gone'] as const)[Math.floor(random() * 3)]!
      else if (what < 0.45) await done()
      else if (what < 0.55) await store.update('PAY-1', (t) => reopened(t, clock))
      if (what < 0.55) {
        trail.push(what < 0.3 ? `(${jira})` : what < 0.45 ? 'marked done' : 'opened')
        continue
      }
      const complete = random() < 0.8
      const before = await get()
      const after = await sync([...(jira === 'gone' ? [] : [issue('PAY-1', jira === 'done' ? DONE : {})]), OTHER], { complete })
      trail.push(`list: ${jira}${complete ? '' : ', in part'}`)
      if (before.done) {
        const comesBack = complete && jira === 'open' && last !== 'open'
        expect([after.done, heard.includes('reopened PAY-1')], `seed ${seed}: ${trail.join('; ')}`).toEqual([!comesBack, comesBack])
        count[comesBack ? 'back' : 'stays']++
      } else if (jira !== 'done') expect(after.done, `seed ${seed}: ${trail.join('; ')}`).toBe(false)
      // A part of the list says less, but it closes a ticket too, and what is open here it has as open.
      if (complete || jira === 'done' || (jira === 'open' && !before.done)) last = jira
    }
  }
  expect([count.back > 10, count.stays > 60]).toEqual([true, true])
})
