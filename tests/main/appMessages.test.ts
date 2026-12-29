// What an app wrote in Slack makes no ticket, opens none, asks nobody and alerts nobody; and what a person wrote beside it still does.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultSettings, type LeftOutChat } from '@shared/settings'
import { isWaiting, openAsks } from '@shared/slackThread'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { createToolHandlers } from '../../src/main/ipc'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { createLeftAside, MAX_OF_ONE, type LeftAside } from '../../src/main/watcher/leftAside'
import { createSlackApps, type KeptAuthors, type SlackApps } from '../../src/main/watcher/slackApps'
import { markDone } from '../../src/main/watcher/slackTicket'

const NOW = 1_800_000_000_000
const ME = 'U0EXAMPLE1'
const IDS = { users: [ME], groups: [] }
const [DM, CH] = ['D0EXAMPLE1', 'C0EXAMPLE1']
const ts = (n: number): string => `17000000${String(n).padStart(2, '0')}.000100`
const linkOf = (channel: string, n: number, thread?: number): string => `https://example.slack.com/archives/${channel}/p${ts(n).replace('.', '')}${thread === undefined ? '' : `?thread_ts=${ts(thread)}&cid=${channel}`}`

const app = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Calendar App', text: `Standup ${n} begins`, ...over })
const jane = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text: `can you look at ${n}?`, ...over })
const mine = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Sam Roe', text: `on it ${n}`, mine: true, ...over })
const asked = `<@${ME}|sam> `
/** A report about the last of these that is not the user's, as a model makes it: it says nothing of apps. */
const report = (channel: string, messages: SlackMessage[], thread?: number): InboxItemInput => {
  const about = messages.findLast((m) => !m.mine) ?? messages.at(-1)!
  return { channel: channel === CH ? '#web-shop' : about.author, author: about.author, permalink: linkOf(channel, Number(about.ts.slice(8, 10)), thread), threadTs: '', text: about.text, messages }
}

let dir: string
let store: TicketStore
let alerts: string[]
let apps: SlackApps
let tools: ReturnType<typeof createToolHandlers>
let running: string[]
let aside: LeftAside
let now: number
const make = (): ReturnType<typeof createToolHandlers> =>
  createToolHandlers({ store, isWatcherSession: () => true, now: () => now, mentionIds: () => IDS, apps: () => apps, aside: (aside = createLeftAside({ file: join(dir, 'left-out.json'), onError: () => undefined })), isRunning: (id) => running.includes(id), onSlackAsk: (t) => alerts.push(t.id) })

/** The searches of this check have found these messages. */
function finds(channel: string, ...messages: SlackMessage[]): void {
  findsFrom(() => undefined, channel, ...messages)
}
/** `ada`: a person who sends through an app, and so has the mark of one. */
const ada = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Ada Example', text: `can you look at ${n}?`, ...over })
const [MARKED, PLAIN] = ['Ada Example (ID: U0EXAMPLE3)  [BOT]', 'Ada Example (ID: U0EXAMPLE3)']
function findsFrom(who: (m: SlackMessage) => string | undefined, channel: string, ...messages: SlackMessage[]): void {
  const hits = messages.map((m) => {
    const from = who(m) ?? (m.author === 'Calendar App' ? 'Calendar App (ID: U0EXAMPLE7)  [BOT]' : m.mine ? `Sam Roe (ID: ${ME})` : 'Jane Doe (ID: U0EXAMPLE2)')
    return ['### Result 1 of 1', `Channel: x (ID: ${channel})`, `From: ${from}`, `Message_ts: ${m.ts}`, `Permalink: [link](${linkOf(channel, Number(m.ts.slice(8, 10)))})`, 'Text: ', `> ${m.text}`].join('\n')
  })
  apps.heard([JSON.stringify({ results: hits.join('\n') })])
}
/** One check: what its searches found, its reports, and its end. */
async function check(reports: Array<{ channel: string; messages: SlackMessage[]; thread?: number }>): Promise<{ said: string[]; end: Awaited<ReturnType<typeof tools.finishReports>> }> {
  apps = createSlackApps({ user: () => ME, people: [], marked: [] })
  for (const r of reports) finds(r.channel, ...r.messages)
  const said: string[] = []
  for (const r of reports) said.push(await tools.addToInbox(report(r.channel, r.messages, r.thread), { sessionId: 'check' }))
  return { said, end: await tools.finishReports('check', true) }
}
const all = (): Promise<Ticket[]> => store.list()
const only = async (): Promise<Ticket> => {
  const list = await all()
  expect(list).toHaveLength(1)
  return list[0]!
}
const leaveOut = (...leftOutChats: LeftOutChat[]): Promise<unknown> => store.writeSettings({ ...defaultSettings, leftOutChats })

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-apps-'))
  store = createTicketStore(dir)
  alerts = []
  running = []
  apps = createSlackApps({ user: () => ME, people: [], marked: [] })
  now = NOW
  tools = make()
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

describe('a direct message of an app', () => {
  it('makes no ticket and alerts nobody, and the check says what it left out', async () => {
    const { said, end } = await check([{ channel: DM, messages: [app(1), app(2)] }])
    expect(await all()).toEqual([])
    expect(alerts).toEqual([])
    expect(said).toEqual(['Left out: only an app wrote it.'])
    expect(end).toEqual({ added: 0, leftOut: 0, fromApps: { messages: 2, names: ['Calendar App'] } })
  })

  it('is said also when Claude did not report it', async () => {
    finds(DM, app(1))
    expect(await tools.finishReports('check', true)).toMatchObject({ fromApps: { messages: 1, names: ['Calendar App'] } })
  })

  it('without the mark it makes one as before: nobody but Slack says that somebody is an app', async () => {
    apps = createSlackApps({ user: () => ME, people: [], marked: [] })
    await tools.addToInbox(report(DM, [app(1)]), { sessionId: 'check' })
    expect(isWaiting(await only())).toBe(true)
  })

  it('one that comes once more, or with a link alone, is no other', async () => {
    await check([{ channel: DM, messages: [app(1)] }])
    finds(DM, app(1))
    const bare = report(DM, [app(1)])
    delete bare.messages
    expect(await tools.addToInbox(bare, { sessionId: 'check' })).toBe('Left out: only an app wrote it.')
    expect(await all()).toEqual([])
  })
})

describe('a conversation with a person in which an app has also written', () => {
  it.each([
    ['before it', [app(1), jane(2)]],
    ['after it', [jane(1), app(2)]],
    ['on both sides', [app(1), jane(2), app(3)]]
  ])("the person's ask waits, and what the app wrote stays as text: %s", async (_n, messages) => {
    await check([{ channel: DM, messages }])
    const t = await only()
    const ask = messages.find((m) => m.author === 'Jane Doe')!
    expect(isWaiting(t)).toBe(true)
    expect(openAsks(t.slack!).map((m) => m.ts)).toEqual([ask.ts])
    expect(t.slack!.messages).toHaveLength(messages.length)
    expect([t.title, t.slack!.author]).toEqual([`Jane Doe: ${ask.text}`, 'Jane Doe'])
    expect(t.description).toBe(ask.text)
    expect(alerts).toEqual([t.id])
  })

  it('what the app writes later changes neither who waits nor when anything was new', async () => {
    await check([{ channel: DM, messages: [jane(1)] }])
    const before = await only()
    await check([{ channel: DM, messages: [jane(1), app(2)] }])
    const t = await only()
    expect(t).toMatchObject({ title: before.title, description: before.description, updatedAt: before.updatedAt, sourceTime: before.sourceTime })
    expect(t.slack!.messages).toHaveLength(2)
    expect(alerts).toHaveLength(1)
  })

  it('an app does not answer for the user, whatever the report says of it', async () => {
    await check([{ channel: DM, messages: [jane(1), app(2, { mine: true })] }])
    expect(isWaiting(await only())).toBe(true)
  })

  it('a person who writes where only an app had written gets a ticket', async () => {
    await check([{ channel: DM, messages: [app(1)] }])
    await check([{ channel: DM, messages: [app(1), jane(2)] }])
    expect(isWaiting(await only())).toBe(true)
    expect(alerts).toHaveLength(1)
  })

  it('answered by the user, nothing waits any more', async () => {
    await check([{ channel: DM, messages: [jane(1), mine(2), app(3)] }])
    expect(isWaiting(await only())).toBe(false)
  })
})

describe('in a channel', () => {
  it('a mention by an app makes no ticket', async () => {
    const { said, end } = await check([{ channel: CH, messages: [app(1, { text: `${asked}was assigned` })] }])
    expect(said).toEqual(['Left out: only an app wrote it.'])
    expect(await all()).toEqual([])
    expect(end).toMatchObject({ leftOut: 0, fromApps: { messages: 1, names: ['Calendar App'] } })
  })

  it('people who talk below it ask nobody, and the report comes back once, as a mark of theirs may be missing', async () => {
    const messages = [app(1, { text: `${asked}was assigned`, mentionsMe: true }), jane(2, { threadTs: ts(1) })]
    finds(CH, ...messages)
    await expect(tools.addToInbox(report(CH, messages, 1), { sessionId: 'check' })).rejects.toThrow('No message of this thread mentions the user')
    expect(await all()).toEqual([])
    const marked = [messages[0]!, { ...messages[1]!, mentionsMe: true }]
    await tools.addToInbox(report(CH, marked, 1), { sessionId: 'check' })
    expect(openAsks((await only()).slack!).map((m) => m.ts)).toEqual([ts(2)])
  })

  it('a mention by a person in its thread waits', async () => {
    await check([{ channel: CH, messages: [app(1, { text: `${asked}was assigned` }), jane(2, { text: `${asked}can you?`, threadTs: ts(1) })], thread: 1 }])
    const t = await only()
    expect(openAsks(t.slack!).map((m) => m.ts)).toEqual([ts(2)])
    expect(t.title).toContain('Jane Doe')
  })

  it('an app opens no ticket that is done, and a person does', async () => {
    const first = jane(1, { text: `${asked}look` })
    await check([{ channel: CH, messages: [first] }])
    const { id } = await only()
    await store.update(id, (t) => markDone(t, NOW))
    await check([{ channel: CH, messages: [first, app(2, { text: `${asked}still open`, threadTs: ts(1) })], thread: 1 }])
    expect((await only()).done).toBe(true)
    await check([{ channel: CH, messages: [first, jane(3, { text: `${asked}and now?`, threadTs: ts(1) })], thread: 1 }])
    expect((await only()).done).toBe(false)
  })
})

describe('a ticket that is there from before the app knew of apps', () => {
  /** As an older version read it: without a mark. */
  async function older(channel: string, messages: SlackMessage[], over: Partial<Ticket> = {}): Promise<Ticket> {
    apps = createSlackApps({ user: () => ME, people: [], marked: [] })
    await tools.addToInbox(report(channel, messages, channel === CH ? 1 : undefined), { sessionId: 'old' })
    alerts = []
    const t = (await all()).at(-1)!
    return Object.keys(over).length > 0 ? store.update(t.id, (cur) => ({ ...cur, ...over })) : t
  }

  it('stays until a check brings the mark, then goes to Done, and the check says so', async () => {
    const t = await older(DM, [app(1)])
    await tools.finishReports('check', true)
    expect(await only()).toMatchObject({ done: false })
    finds(DM, app(1))
    // Claude need not report it.
    expect(await tools.finishReports('check', true)).toMatchObject({ fromApps: { messages: 1, names: ['Calendar App'] }, closed: [t.key] })
    expect(await only()).toMatchObject({ id: t.id, done: true, slack: { messages: [{ byApp: 'U0EXAMPLE7' }] } })
    expect(alerts).toEqual([])
  })

  it('goes there also when it is reported, and once only: opened by hand it stays open', async () => {
    const t = await older(DM, [app(1)])
    expect((await check([{ channel: DM, messages: [app(1)] }])).end).toMatchObject({ closed: [t.key] })
    await store.update(t.id, (cur) => ({ ...cur, done: false }))
    expect((await check([{ channel: DM, messages: [app(1)] }])).end).not.toHaveProperty('closed')
    expect((await only()).done).toBe(false)
  })

  it('a person has written in it: it stays, and waits for the person alone', async () => {
    await older(DM, [jane(1), app(2)])
    finds(DM, app(2))
    expect(await tools.finishReports('check', true)).not.toHaveProperty('closed')
    const t = await only()
    expect(t).toMatchObject({ done: false, title: 'Jane Doe: can you look at 1?', description: 'can you look at 1?' })
    expect(openAsks(t.slack!).map((m) => m.ts)).toEqual([ts(1)])
  })

  it.each<[string, Partial<Ticket>]>([
    ['it was started', { sessionId: '11111111-1111-4111-8111-111111111111' }],
    ['it is in To do', { todo: { at: 5 } }],
    ['another thread is attached to it', { linked: [{ channel: '#web-shop', author: 'Jane Doe', permalink: linkOf(CH, 9), threadTs: ts(9), channelId: CH, messages: [jane(9)] }] }],
    ['messages were left out of it that nobody can look at any more', { slack: { channel: 'Calendar App', author: 'Calendar App', permalink: linkOf(DM, 1), threadTs: '', channelId: DM, messages: [app(1)], leftOut: [ts(0)] } }]
  ])('does not go to Done by itself when %s, but waits no more', async (_n, over) => {
    await older(DM, [app(1)], over)
    finds(DM, app(1))
    expect(await tools.finishReports('check', true)).not.toHaveProperty('closed')
    const t = await only()
    expect(t.done).toBe(false)
    expect(openAsks(t.slack!)).toEqual([])
  })

  it('nor while its start is still running', async () => {
    running = [(await older(DM, [app(1)])).id]
    finds(DM, app(1))
    await tools.finishReports('check', true)
    expect((await only()).done).toBe(false)
  })

  it('of one that went to Done by itself, a later find of what a person wrote before the app opens it again', async () => {
    const t = await older(CH, [app(5, { text: `${asked}look`, threadTs: ts(1) })])
    finds(CH, app(5, { text: `${asked}look` }))
    expect(await tools.finishReports('check', true)).toMatchObject({ closed: [t.key] })
    await check([{ channel: CH, messages: [jane(1, { text: `${asked}can you?` }), app(5, { text: `${asked}look`, threadTs: ts(1) })], thread: 1 }])
    const now = await only()
    expect([now.done, isWaiting(now)]).toEqual([false, true])
    expect(alerts).toEqual([t.id])
  })

  it('one whose file cannot be written now costs no report and no check', async () => {
    const t = await older(DM, [app(1)])
    const broken: TicketStore = { ...store, update: (id, fn) => (id === t.id ? Promise.reject(new Error('disk')) : store.update(id, fn)) }
    tools = createToolHandlers({ store: broken, isWatcherSession: () => true, now: () => NOW, mentionIds: () => IDS, apps: () => apps })
    finds(DM, app(1))
    await tools.addToInbox(report(CH, [jane(3, { text: `${asked}look` })]), { sessionId: 'check' })
    expect(await tools.finishReports('check', true)).toMatchObject({ added: 0 })
    expect(await all()).toHaveLength(2)
  })

  it('a ticket of version 1.1, which has no messages but a link', async () => {
    const t = await older(DM, [app(1)])
    await store.update(t.id, (cur) => ({ ...cur, slack: { channel: 'Calendar App', author: 'Calendar App', permalink: linkOf(DM, 1), threadTs: '' } }))
    finds(DM, app(1))
    expect(await tools.finishReports('check', true)).toMatchObject({ closed: [t.key] })
  })
})

describe('a person who sent through an app, and turns out to be one', () => {
  let kept: KeptAuthors
  /** A new check, which knows what the ones before have kept, as watcher-state.json has it. */
  const begin = (): void => void (apps = createSlackApps({ user: () => ME, ...kept }))
  const end = async (): Promise<Awaited<ReturnType<typeof tools.finishReports>>> => {
    const said = await tools.finishReports('check', true)
    const { people, marked } = apps.toKeep()
    kept = { people: [...new Set([...kept.people, ...people])], marked: [...new Set([...kept.marked, ...marked])] }
    return said
  }
  beforeEach(() => {
    kept = { people: [], marked: [] }
    begin()
  })
  const report1 = (messages = [ada(1)]): InboxItemInput => report(DM, messages)
  const hearsHerPlainly = (): void => findsFrom(() => PLAIN, CH, ada(5, { text: 'something else' }))

  it('in the same check: the report that was refused makes its ticket at the end', async () => {
    findsFrom(() => MARKED, DM, ada(1))
    expect(await tools.addToInbox(report1(), { sessionId: 'check' })).toBe('Left out: only an app wrote it.')
    hearsHerPlainly()
    expect(await end()).toMatchObject({ added: 1 })
    expect(openAsks((await only()).slack!).map((m) => m.ts)).toEqual([ts(1)])
    expect(alerts).toHaveLength(1)
  })

  it.each([['reported it', true], ['did not report it, as it has the mark of an app', false]])('checks later, also after a start of the app, where Claude %s; with what the user has answered since', async (_n, isReported) => {
    findsFrom(() => MARKED, DM, ada(1))
    if (isReported) await tools.addToInbox(report1(), { sessionId: 'check' })
    expect(await end()).toMatchObject({ fromApps: { messages: 1, names: ['Ada Example'] } })
    expect(await all()).toEqual([])
    tools = make()
    begin()
    finds(DM, mine(3))
    await end()
    begin()
    hearsHerPlainly()
    expect(await end()).not.toHaveProperty('fromApps')
    const t = await only()
    expect(t.slack!.messages!.map((m) => [m.ts, m.byApp, m.mine])).toEqual([[ts(1), undefined, undefined], [ts(3), undefined, true]])
    expect(isWaiting(t)).toBe(false)
    // And only once.
    begin()
    hearsHerPlainly()
    await end()
    expect(await all()).toHaveLength(1)
  })

  it('her ticket that went to Done for the mark comes back with its ask, and is told', async () => {
    apps = createSlackApps({ user: () => ME, people: [], marked: [] })
    await tools.addToInbox(report1(), { sessionId: 'old' })
    alerts = []
    begin()
    findsFrom(() => MARKED, DM, ada(1))
    const { key, id } = await only()
    expect(await end()).toMatchObject({ closed: [key] })
    begin()
    hearsHerPlainly()
    expect(await end()).not.toHaveProperty('closed')
    const t = await only()
    expect([t.done, isWaiting(t)]).toEqual([false, true])
    expect(t).toMatchObject({ title: 'Ada Example: can you look at 1?', updatedAt: NOW })
    expect(alerts).toEqual([id])
  })

  it('but not one that the user has marked done himself', async () => {
    findsFrom((m) => (m.author === 'Ada Example' ? MARKED : undefined), DM, ada(1), jane(2))
    await tools.addToInbox(report(DM, [ada(1), jane(2)]), { sessionId: 'check' })
    await end()
    await store.update((await only()).id, (t) => markDone(t, NOW))
    alerts = []
    begin()
    hearsHerPlainly()
    await end()
    expect((await only()).done).toBe(true)
    expect(alerts).toEqual([])
  })

  it('nor does it matter that he had marked it done before she wrote: a later ask opens a ticket again', async () => {
    const first = jane(1, { text: `${asked}look` })
    await tools.addToInbox(report(CH, [first]), { sessionId: 'check' })
    await end()
    const { id } = await only()
    await store.update(id, (t) => markDone(t, NOW))
    alerts = []
    begin()
    const hers = ada(3, { text: `${asked}and mine?`, threadTs: ts(1) })
    findsFrom((m) => (m.author === 'Ada Example' ? MARKED : undefined), CH, hers)
    await tools.addToInbox(report(CH, [first, hers], 1), { sessionId: 'check' })
    await end()
    expect((await only()).done).toBe(true)
    begin()
    hearsHerPlainly()
    await end()
    const t = await only()
    expect([t.done, openAsks(t.slack!).map((m) => m.ts)]).toEqual([false, [ts(1), ts(3)]])
    expect(alerts).toEqual([id])
  })

  it('in an open ticket her message asks again, beside that of another', async () => {
    findsFrom((m) => (m.author === 'Ada Example' ? MARKED : undefined), DM, ada(1), jane(2))
    await tools.addToInbox(report(DM, [ada(1), jane(2)]), { sessionId: 'check' })
    await end()
    expect(openAsks((await only()).slack!).map((m) => m.ts)).toEqual([ts(2)])
    begin()
    hearsHerPlainly()
    await end()
    expect(openAsks((await only()).slack!).map((m) => m.ts)).toEqual([ts(1), ts(2)])
    expect(alerts).toHaveLength(2)
  })

  it('a mention in a channel, with people who only talk', async () => {
    const messages = [ada(1, { text: `${asked}can you?` }), jane(2, { threadTs: ts(1) })]
    findsFrom((m) => (m.author === 'Ada Example' ? MARKED : undefined), CH, ...messages)
    await expect(tools.addToInbox(report(CH, messages, 1), { sessionId: 'check' })).rejects.toThrow('mentions the user')
    await end()
    begin()
    hearsHerPlainly()
    await end()
    expect(openAsks((await only()).slack!).map((m) => m.ts)).toEqual([ts(1)])
  })

  it('the user himself, whom nobody knew yet: what he sent through an app is his own again', async () => {
    let me: string | undefined = undefined
    apps = createSlackApps({ user: () => me, people: [], marked: [] })
    findsFrom((m) => (m.author === 'Sam Roe' ? `Sam Roe (ID: ${ME})  [BOT]` : undefined), DM, jane(1), mine(2))
    await tools.addToInbox(report(DM, [jane(1), { ...mine(2), mine: undefined }]), { sessionId: 'check' })
    expect(isWaiting(await only())).toBe(true)
    me = ME
    await tools.finishReports('check', true)
    expect(isWaiting(await only())).toBe(false)
  })

  it('what an app wrote stays away; it pushes out only what is its own, and what she asked comes back however late', async () => {
    findsFrom(() => MARKED, DM, ada(1))
    await end()
    for (let i = 0; i < 30; i++) {
      begin()
      finds('D0EXAMPLE4', app(10 + i))
      await end()
    }
    expect((await aside.read()).map((x) => x.authors)).toEqual([['U0EXAMPLE3'], ...Array.from({ length: MAX_OF_ONE }, () => ['U0EXAMPLE7'])])
    expect((await aside.read()).at(-1)?.item.text).toBe('Standup 39 begins')
    expect(await all()).toEqual([])
    now += 60 * 24 * 60 * 60_000
    begin()
    hearsHerPlainly()
    await end()
    expect((await only()).title).toBe('Ada Example: can you look at 1?')
  })
})

describe('what the user himself makes a ticket of', () => {
  it('counts, though an app wrote it, and no later check takes that back', async () => {
    const hit = report(DM, [app(1)])
    delete hit.messages
    const t = (await tools.addFound({ ...hit, byApp: false }, IDS))!
    expect(isWaiting(t)).toBe(true)
    const { end } = await check([{ channel: DM, messages: [app(1)] }])
    expect(end).not.toHaveProperty('closed')
    expect(isWaiting(await only())).toBe(true)
  })
})

describe('a conversation that the user leaves out by hand', () => {
  const said = 'Left out: the user does not want messages of this conversation.'

  it('makes no ticket, whoever wrote in it, and is told of', async () => {
    await leaveOut({ channelId: DM, name: 'Build Status' })
    const { said: answers, end } = await check([{ channel: DM, messages: [jane(1), mine(2), jane(3)] }])
    expect(answers).toEqual([said])
    expect(await all()).toEqual([])
    expect(alerts).toEqual([])
    expect(end).toEqual({ added: 0, leftOut: 0, byHand: { messages: 2, names: ['Build Status'] } })
  })

  it('goes by its id: another conversation with somebody of that name is told as before', async () => {
    await leaveOut({ channelId: 'D0EXAMPLE2', name: 'Jane Doe' })
    await check([{ channel: DM, messages: [jane(1)] }])
    expect(isWaiting(await only())).toBe(true)
    expect(alerts).toHaveLength(1)
  })

  it('a ticket of it that was started hears what the user has answered, and nothing else', async () => {
    await check([{ channel: DM, messages: [jane(1)] }])
    const { id } = await only()
    await store.update(id, (t) => ({ ...t, sessionId: '11111111-1111-4111-8111-111111111111' }))
    await leaveOut({ channelId: DM, name: 'Jane Doe' })
    alerts = []
    const { said: answers } = await check([{ channel: DM, messages: [jane(1), mine(2), jane(3)] }])
    expect(answers).toEqual([said])
    const t = await only()
    expect(t.slack!.messages!.map((m) => m.ts)).toEqual([ts(1), ts(2)])
    expect(isWaiting(t)).toBe(false)
    expect(alerts).toEqual([])
    // Nor does the user's own message make a ticket where there is none.
    await store.update(id, (cur) => ({ ...cur, slack: { ...cur.slack!, channelId: 'D0EXAMPLE9', permalink: linkOf('D0EXAMPLE9', 1) } }))
    await check([{ channel: DM, messages: [jane(1), mine(4)] }])
    expect(await all()).toHaveLength(1)
  })

  it('taken back, what comes from then on is there again', async () => {
    await leaveOut({ channelId: DM, name: 'Jane Doe' })
    await check([{ channel: DM, messages: [jane(1)] }])
    await leaveOut()
    await check([{ channel: DM, messages: [jane(2)] }])
    expect(openAsks((await only()).slack!).map((m) => m.ts)).toEqual([ts(2)])
  })

  it('settings that cannot be read leave nothing out', async () => {
    const broken: TicketStore = { ...store, readSettings: () => Promise.reject(new Error('damaged')) }
    tools = createToolHandlers({ store: broken, isWatcherSession: () => true, now: () => NOW, mentionIds: () => IDS, apps: () => apps })
    await tools.addToInbox(report(DM, [jane(1)]), { sessionId: 'check' })
    expect(await all()).toHaveLength(1)
  })
})
