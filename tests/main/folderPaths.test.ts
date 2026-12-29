// By which path could a ticket lose the folder that the user has put it into? One test for everything that changes a ticket, as in
// todoPaths.test.ts. Only the user sets it and takes it off.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { reopened, withTodo } from '@shared/todo'
import { asIssue } from '../../src/main/jira/newIssue'
import { applyJiraToStore, takeNewIssue } from '../../src/main/jira/applySync'
import type { JiraSyncInput } from '../../src/main/server/mcpTools'
import { mergeDuplicates, mergeOne } from '../../src/main/store/mergeDuplicates'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { applyInboxItem } from '../../src/main/watcher/inbox'
import { hiddenAs, hiddenFor, splitOff, takeIn } from '../../src/main/watcher/joining'
import { markDone } from '../../src/main/watcher/slackTicket'

const NOW = 1_700_100_000_000
const CHANNEL = 'C0123ABCD'
const DM = 'D0123ABCD'
const ts = (n: number): string => `${1_700_000_000 + n}.000100`
const link = (channelId: string, n: number, root?: number): string => `https://x.slack.com/archives/${channelId}/p${ts(n).replace('.', '')}${root === undefined ? '' : `?thread_ts=${ts(root)}&cid=${channelId}`}`
const asks = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text: `message ${n}`, mentionsMe: true, ...over })
const ref = (channelId: string, messages: SlackMessage[]): SlackRef => {
  const root = Number(messages[0]!.ts.slice(0, 10)) - 1_700_000_000
  return { channel: '#x', channelId, author: 'Jane Doe', permalink: link(channelId, root), threadTs: ts(root), messages, readAt: 5 }
}
const slack = (id: string, channelId: string, messages: SlackMessage[], over: Partial<Ticket> = {}): Ticket => ({
  id, source: 'slack', key: id.toUpperCase(), title: `Jane Doe: ${messages[0]!.text}`, description: messages[0]!.text, slack: ref(channelId, messages), createdAt: 10, updatedAt: 10, done: false, ...over
})
const jira = (over: Partial<Ticket> = {}): Ticket => ({ id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'Refunds', sourceStatus: 'To Do', url: 'https://x.atlassian.net/browse/ABC-1', createdAt: 1, updatedAt: 1, done: false, ...over })
const report = (channelId: string, messages: SlackMessage[], root?: number) => {
  const last = messages.at(-1)!
  return { channel: '#x', author: last.author, permalink: link(channelId, Number(last.ts.slice(0, 10)) - 1_700_000_000, root), threadTs: '', text: last.text, messages }
}
const list = (over: Partial<JiraSyncInput['tickets'][number]> = {}): JiraSyncInput => ({ tickets: [{ key: 'ABC-1', title: 'Refunds', status: 'To Do', statusCategory: 'todo', url: 'https://x.atlassian.net/browse/ABC-1', updated: '', ...over }] })

const A = { inFolder: 'own-a' }
const B = { inFolder: 'own-b' }

let root: string
let store: TicketStore
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-folders-'))
  store = createTicketStore(root)
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('the user', () => {
  it('marks it done, opens it again, or tags it: it stays where it is', () => {
    const t = slack('s', CHANNEL, [asks(1)], A)
    const done = markDone(t, NOW)
    expect([done, reopened(done, NOW), withTodo(t, true, NOW), withTodo(done, true, NOW)].map((x) => x.inFolder)).toEqual(Array(4).fill('own-a'))
  })
})

describe('a check', () => {
  it('brings news, also to a done one', () => {
    const t = slack('s', CHANNEL, [asks(1)], A)
    for (const at of [t, markDone(t, 20)]) {
      const { ticket, change } = applyInboxItem([at], report(CHANNEL, [asks(2, { threadTs: ts(1) })], 1), NOW)
      expect([change, ticket.id, ticket.inFolder]).toEqual(['asked', 's', 'own-a'])
    }
  })

  it('attaches a new thread to a ticket, which stays in its folder', () => {
    const { ticket } = applyInboxItem([jira(A)], report(CHANNEL, [asks(1, { text: 'see ABC-1' })]), NOW)
    expect(ticket).toMatchObject({ id: 'ABC-1', linked: [{ channelId: CHANNEL }], ...A })
  })
})

describe('a Jira sync', () => {
  it.each<[string, JiraSyncInput]>([
    ['another title', list({ title: 'Refunds fail' })],
    ['another epic', list({ parent: { key: 'ABC-90', title: 'Money' } })],
    ['no epic any more', list({ parent: null })],
    ['it is done', list({ status: 'Done', statusCategory: 'done' })],
    ['it is gone from the list', { tickets: [{ ...list().tickets[0]!, key: 'ABC-2' }] }]
  ])('says %s', async (_name, input) => {
    await store.upsert(jira({ ...A, parent: { key: 'ABC-80', title: 'Old' } }))
    await applyJiraToStore(store, input, { now: () => NOW })
    expect(await store.get('ABC-1')).toMatchObject(A)
    // And has it again as open.
    await applyJiraToStore(store, list(), { now: () => NOW + 1 })
    expect(await store.get('ABC-1')).toMatchObject({ done: false, ...A })
  })
})

describe('a merge', () => {
  const into = slack('s1', CHANNEL, [asks(1)])
  const from = slack('s2', CHANNEL, [asks(3)], { slack: { ...ref(CHANNEL, [asks(3)]), permalink: link(CHANNEL, 3, 1), threadTs: ts(1) } })
  const naming = slack('s1', CHANNEL, [asks(1, { text: 'see ABC-1' })])

  it.each<[string, object, object, string | undefined]>([
    ['neither has one', {}, {}, undefined],
    ['the one that goes', {}, B, 'own-b'],
    ['the one that stays', A, {}, 'own-a'],
    ['both: that of the one that stays', A, B, 'own-a']
  ])('%s', (_name, x, y, folder) => {
    expect(takeIn({ ...into, ...x }, { ...from, ...y }, NOW)!.inFolder).toBe(folder)
    expect(takeIn({ ...jira(), ...x }, { ...naming, ...y }, NOW)!.inFolder).toBe(folder)
    expect('inFolder' in takeIn({ ...into, ...x }, { ...from, ...y }, NOW)!).toBe(folder !== undefined)
    expect(hiddenAs({ ...from, ...y }, 's1', NOW).inFolder).toBe((y as Ticket).inFolder)
  })

  it('a folder that is gone does not stand before one that is there', async () => {
    const isFolderThere = (folder: string): boolean => folder === 'own-b'
    await store.upsert({ ...into, ...A })
    await store.upsert({ ...from, ...B })
    expect(await mergeOne(store, { from: 's2', into: 's1' }, NOW, { isFolderThere })).toMatchObject(B)
    // Both are gone, or nobody knows: it stays noted, for the day when the folder is back.
    expect(takeIn({ ...into, ...A }, { ...from, inFolder: 'own-c' }, NOW, undefined, isFolderThere)!.inFolder).toBe('own-a')
  })

  it('at launch', async () => {
    await store.upsert({ ...into, ...A })
    await store.upsert({ ...from, ...B })
    expect(await mergeDuplicates(store, NOW, { isFolderThere: (folder) => folder === 'own-b' })).toBe(1)
    expect((await store.list()).map((t) => [t.id, t.inFolder])).toEqual([['s1', 'own-b']])
  })
})

describe('a thread that gets a ticket of its own', () => {
  it('stands where its ticket did before, and the other one stays', () => {
    const before = slack('s1', CHANNEL, [asks(1, { text: 'see ABC-1' })], B)
    const host = takeIn(jira(A), before, NOW)!
    const { own, rest } = splitOff([host, hiddenAs(before, 'ABC-1', NOW)], 'ABC-1', { channelId: CHANNEL, threadTs: ts(1) }, NOW)!
    expect([own.id, own.inFolder, rest!.inFolder]).toEqual(['s1', 'own-b', 'own-a'])
  })

  it('out of a direct message, that I had put into a folder with all that is in it', () => {
    const t = slack('s1', DM, [asks(1), asks(2), asks(3, { threadTs: ts(1) })], A)
    const { own, rest } = splitOff([t], 's1', { channelId: DM, threadTs: ts(1) }, NOW)!
    expect([own.inFolder, rest!.inFolder]).toEqual(['own-a', 'own-a'])
    const { own: free } = splitOff([{ ...t, inFolder: undefined }], 's1', { channelId: DM, threadTs: ts(1) }, NOW)!
    expect(free).not.toHaveProperty('inFolder')
  })

  it('and its hidden ticket keeps its own at each report', () => {
    const before = slack('s1', CHANNEL, [asks(1, { text: 'see ABC-1' })], B)
    const host = takeIn(jira(), before, NOW)!
    const { ticket } = applyInboxItem([host], report(CHANNEL, [asks(2, { threadTs: ts(1) })], 1), NOW)
    expect(hiddenFor([ticket, hiddenAs(before, 'ABC-1', NOW)], ticket, ticket.linked![0]!, NOW)).toMatchObject({ id: 's1', ...B })
  })
})

describe('a ticket that becomes an issue in Jira', () => {
  const asked = (over: Partial<Ticket> = {}): Ticket => ({ id: 'TD-1', source: 'manual', key: 'TD-1', title: 'Refunds', jiraNew: { site: 'x.atlassian.net', key: 'ABC', title: 'Refunds', at: 5, isOpen: true }, createdAt: 1, updatedAt: 1, done: false, ...over })

  it('is that ticket from then on', () => {
    expect(asIssue(asked(A), { key: 'ABC-1' }, NOW)).toMatchObject({ key: 'ABC-1', source: 'jira', ...A })
  })

  it('goes into the one that a list was quicker with, and takes its folder along', async () => {
    for (const [its, folder] of [[{}, 'own-a'], [B, 'own-b']] as const) {
      await store.upsert(jira(its))
      await store.upsert(asked(A))
      await takeNewIssue(store, 'TD-1', { key: 'ABC-1' }, { now: () => NOW })
      expect((await store.list()).map((t) => [t.id, t.inFolder])).toEqual([['ABC-1', folder]])
    }
  })
})

describe('another version of the app', () => {
  it('meets no field `folder` on a ticket: it would take a started one for one whose worktree is gone', async () => {
    const isThere: 'folder' extends keyof Ticket ? true : false = false
    await store.upsert(jira(A))
    expect([isThere, 'folder' in (await store.get('ABC-1'))!]).toEqual([false, false])
  })

  it('may write what this one does not know: it stays in the file', async () => {
    await store.upsert(jira({ inFolder: 'shared/7:x' }))
    await applyJiraToStore(store, list({ title: 'Refunds fail' }), { now: () => NOW })
    expect(JSON.parse(await readFile(join(root, 'tickets/ABC-1/ticket.json'), 'utf8'))).toMatchObject({ title: 'Refunds fail', inFolder: 'shared/7:x' })
  })

  it.each([['a list', ['own-1', 'own-2']], ['a record', { is: 'own-1' }], ['a number', 7], ['nothing', null]])('also in a form that this one does not know, as %s, whoever writes the ticket', async (_name, inFolder) => {
    const file = join(root, 'tickets/ABC-1/ticket.json')
    const onDisk = async (): Promise<unknown> => JSON.parse(await readFile(file, 'utf8')).inFolder
    await store.upsert(jira())
    await writeFile(file, JSON.stringify({ ...jira(), inFolder }))
    await store.update('ABC-1', (t) => ({ ...t, updatedAt: 5 }))
    expect(await onDisk()).toEqual(inFolder)
    await applyJiraToStore(store, list({ title: 'Refunds fail' }), { now: () => NOW })
    expect([(await store.get('ABC-1'))!.title, await onDisk()]).toEqual(['Refunds fail', inFolder])
    const t = markDone((await store.get('ABC-1'))!, NOW)
    await store.upsert(t)
    expect(await onDisk()).toEqual(inFolder)
    // It is no choice here: of two that become one it does not stand before a folder that is there, and stays noted beside one that is gone.
    const from = { ...slack('s1', CHANNEL, [asks(1, { text: 'see ABC-1' })]), ...B }
    expect(takeIn(jira({ inFolder }), from, NOW)!.inFolder).toBe('own-b')
    expect(takeIn(jira({ inFolder }), from, NOW, undefined, () => false)!.inFolder).toEqual(inFolder)
  })
})
