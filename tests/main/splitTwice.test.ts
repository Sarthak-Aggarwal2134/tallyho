// "Show as its own ticket" for a thread that has its ticket already: a direct message's thread can stand in two tickets, as later
// messages go to a new one once the first is started, and any thread does after a write that failed. All through the real handlers
// and the real store. What must hold is told from what the tickets said before, never from the rules that are tested.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { IPC, type Refusal } from '@shared/ipc'
import { byId, homeOf, slackRefs, visibleTickets } from '@shared/sameWork'
import { slackConversation } from '@shared/slackConversation'
import { isWaiting, openAsks, slackPreview, waitingAsks } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { createToolHandlers, registerIpc, type IpcDeps } from '../../src/main/ipc'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { createSettingsWriter } from '../../src/main/store/settingsWriter'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { rootOf } from '../../src/main/watcher/slackTicket'
import { seeded } from '../shared/random'

const START = 1_700_000_000
const NOW = (START + 1_000_000) * 1000
const ts = (n: number): string => `${START + n * 10}.000100`
const D = 'D0123ABCD'
const C = 'C0123ABCD'
const JIRA: Ticket = { id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'The export fails', description: 'From Jira.', createdAt: 1, updatedAt: 1, done: false }

/** A message of someone else, the n-th of all. `root`: the first message of its thread. */
const said = (n: number, text: string, root?: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text, ...(root !== undefined && { threadTs: ts(root) }), ...over })
const mine = (n: number, text: string, root?: number): SlackMessage => said(n, text, root, { author: 'Sam Roe', mine: true })
const asks = (n: number, text: string, root?: number): SlackMessage => said(n, text, root, { mentionsMe: true })
const reportOf = (channelId: string, messages: SlackMessage[]): InboxItemInput => {
  const last = messages.findLast((m) => !m.mine) ?? messages.at(-1)!
  const permalink = `https://x.slack.com/archives/${channelId}/p${last.ts.replace('.', '')}${last.threadTs ? `?thread_ts=${last.threadTs}&cid=${channelId}` : ''}`
  return { channel: channelId === D ? 'DM with Jane' : '#x', author: last.author, permalink, threadTs: '', text: last.text, messages }
}

type Outcome = 'split' | 'failed' | 'refused' | 'not there'

/** The app with a tickets folder of its own, so that several can run at once: nearly all of the time goes to waiting for the disk. */
interface App {
  store: TicketStore
  /** The tickets whose start is still running. */
  running: Set<string>
  /** Time goes on. */
  pass(ms: number): void
  split(id: string, channelId: string, thread: number): Promise<Ticket>
  /** Why the app does not split it: an answer, and no error. */
  refusal(id: string, channelId: string, thread: number): Promise<unknown>
  /** Splits, and says what is wrong after it. `outcome`: whether both writes went through, one failed, or the app refused. */
  judged(id: string, channelId: string, thread: number): Promise<{ outcome: Outcome; wrong: string[]; wasThere: boolean }>
  markDone(id: string): Promise<unknown>
  /** Puts a ticket, or one of its messages by its `ts`, in To do, or takes it out. */
  tag(id: string, on: boolean, messageTs?: string): Promise<Ticket>
  add(channelId: string, ...messages: SlackMessage[]): Promise<string>
  edit(id: string, over: Partial<Ticket>): Promise<Ticket>
  close(): Promise<void>
}

/** `isBroken`: the tickets whose file cannot be written for now. */
async function openApp(isBroken: (id: string) => boolean): Promise<App> {
  const root = await mkdtemp(join(tmpdir(), 'td-split-'))
  const store = createTicketStore(root)
  const running = new Set<string>()
  let clock = NOW
  const refused = <T>(id: string, write: () => Promise<T>): Promise<T> => (isBroken(id) ? Promise.reject(new Error('EACCES')) : write())
  const failing: TicketStore = { ...store, update: (id, fn) => refused(id, () => store.update(id, fn)), add: (t) => refused(t.id, () => store.add(t)) }
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  const isRunning = (id: string): boolean => running.has(id)
  const quiet = (): (() => void) => () => undefined
  const deps = {
    ipcMain: { handle: (c: string, fn: (event: unknown, ...args: unknown[]) => unknown) => void handlers.set(c, fn), on: () => undefined },
    broadcast: () => undefined,
    store: failing,
    settings: createSettingsWriter({ store }),
    sessions: { isRunning, stop: () => undefined, onRunningChanged: quiet, onData: quiet, onNotice: quiet, onTicketChanged: quiet, onStartFailed: quiet },
    claude: { info: async () => ({}), invalidate: () => undefined },
    now: () => clock
  } as unknown as IpcDeps
  registerIpc(deps)
  const call = async (channel: string, ...args: unknown[]): Promise<unknown> => handlers.get(channel)!({}, ...args)
  const tools = createToolHandlers({ store: failing, isWatcherSession: () => true, now: () => clock, isRunning })
  const split: App['split'] = (id, channelId, thread) => call(IPC.ticketsSplitThread, id, channelId, ts(thread)) as Promise<Ticket>
  const refusal: App['refusal'] = async (id, channelId, thread) => ((await split(id, channelId, thread)) as Partial<Refusal>).refused
  return {
    store,
    running,
    pass: (ms) => void (clock += ms),
    split,
    refusal,
    judged: (id, channelId, thread) => judgedSplit(store, refusal, id, channelId, thread),
    markDone: (id) => call(IPC.ticketsMarkDone, id),
    tag: (id, on, messageTs) => call(IPC.ticketsSetTodo, id, on, messageTs) as Promise<Ticket>,
    add: (channelId, ...messages) => tools.addToInbox(reportOf(channelId, messages), { sessionId: 'w' }),
    edit: (id, over) => store.update(id, (t) => ({ ...t, ...over })),
    close: () => rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}

let { store, running, split, refusal, judged, markDone, tag, add, edit }: App = {} as App
let close: App['close']
let broken: (id: string) => boolean
beforeEach(async () => {
  broken = () => false
  ;({ store, running, split, refusal, judged, markDone, tag, add, edit, close } = await openApp((id) => broken(id)))
})
afterEach(() => close())

const get = async (id: string): Promise<Ticket> => (await store.get(id))!
const byKey = async (key: string): Promise<Ticket> => (await store.list()).find((t) => t.key === key)!
const texts = (t: Ticket): string[] => slackRefs(t).flatMap((ref) => (ref.messages ?? []).map((m) => m.text))
const STARTED = { sessionId: '11111111-1111-4111-8111-111111111111', worktreePath: '/work/tree', branch: 'td/mine', title: 'My own title', description: 'My own words' } as const
/** What the row of a ticket says: the group it stands in by itself, and the text. */
const row = (t: Ticket): [waits: boolean, text: string | undefined] => [isWaiting(t), slackPreview(t)?.text]

// --- What must hold ---

const refsOf = (t: Ticket | undefined, channelId: string, thread: string): SlackRef[] =>
  !t ? [] : slackRefs(t).filter((ref) => ref.channelId === channelId && (channelId === D || ref.threadTs === thread))
const messagesOf = (t: Ticket | undefined, channelId: string, thread: string): SlackMessage[] => refsOf(t, channelId, thread).flatMap((ref) => ref.messages ?? [])
/** The asks of that thread that wait in a ticket: open there, and not finished. */
const waitingIn = (t: Ticket | undefined, channelId: string, thread: string): string[] =>
  !t || t.done
    ? []
    : refsOf(t, channelId, thread).flatMap((ref) => openAsks(ref).filter((m) => rootOf(m) === thread && !(ref.finished && ref.doneUpTo !== undefined && m.ts <= ref.doneUpTo)).map((m) => m.ts))
const ownOf = (tickets: Ticket[], channelId: string, thread: string): Ticket[] =>
  tickets.filter((t) => t.ownTicket && (channelId === D ? t.ownThread === thread : refsOf(t, channelId, thread).length > 0))
/** What is tagged has books of its own (`Books`). */
const WRITTEN = ['id', 'key', 'source', 'createdAt', 'sessionId', 'worktreePath', 'branch', 'startMode'] as const

async function judgedSplit(store: TicketStore, refusal: App['refusal'], id: string, channelId: string, thread: number): ReturnType<App['judged']> {
  const its = ts(thread)
  const before = await store.list()
  const host = before.find((t) => t.id === id)!
  const [has] = ownOf(before, channelId, its)
  // Only a write that failed is an error.
  const [refused, failed] = await refusal(id, channelId, thread).then(
    (reason) => [reason, undefined],
    (err: unknown) => [undefined, (err as Error).message]
  )
  const after = await store.list()
  const wrong: string[] = []
  if (failed !== undefined && failed !== 'EACCES') wrong.push(`it fails: ${failed}`)
  const outcome = failed !== undefined ? 'failed' : refused === undefined ? 'split' : refused === 'That thread is not in this ticket any more.' ? 'not there' : 'refused'
  const own = ownOf(after, channelId, its)
  if (own.length > Math.max(1, ownOf(before, channelId, its).length)) wrong.push('one thread has two tickets of its own')
  // 1. Nothing that was said is lost, whatever was written.
  const there = new Set(after.flatMap((t) => slackRefs(t).flatMap((ref) => (ref.messages ?? []).map((m) => m.ts))))
  for (const t of before) for (const m of slackRefs(t).flatMap((ref) => ref.messages ?? [])) if (!there.has(m.ts)) wrong.push(`${m.text} of ${t.key} is lost`)
  if (outcome === 'refused' || outcome === 'not there') {
    if (JSON.stringify(after) !== JSON.stringify(before)) wrong.push('it says no and changes something')
    return { outcome, wrong, wasThere: has !== undefined }
  }
  if (outcome === 'failed') return { outcome, wrong, wasThere: has !== undefined }
  const [now] = own
  if (!now) return { outcome, wrong: [...wrong, 'the thread has no ticket of its own'], wasThere: has !== undefined }
  const rest = after.find((t) => t.id === id && t !== now)
  const kept = new Set([...messagesOf(now, channelId, its), ...messagesOf(rest, channelId, its)].map((m) => m.ts))
  for (const m of [...messagesOf(host, channelId, its), ...messagesOf(has, channelId, its)]) if (!kept.has(m.ts)) wrong.push(`${m.text} is in neither of the two`)
  if (rest && messagesOf(rest, channelId, its).some((m) => rootOf(m) === its && !m.mine)) wrong.push('the thread is still in the ticket it left')
  // 2. It waits for what waited and is not answered: an ask that was finished in its own ticket does not begin again.
  const had = (m: string): boolean => messagesOf(has, channelId, its).some((x) => x.ts === m && (channelId === D || x.mentionsMe))
  const due = [...waitingIn(has, channelId, its), ...waitingIn(host, channelId, its).filter((m) => !had(m))]
  const open = refsOf(now, channelId, its).flatMap(openAsks)
  const dueNow = open.filter((m) => due.includes(m.ts))
  if (isWaiting(now) !== dueNow.length > 0) wrong.push(dueNow.length > 0 ? `${dueNow.map((m) => m.text)} waits and its ticket does not` : 'its ticket waits for nothing')
  if (dueNow.length > 0 && !open.some((m) => m.text === slackPreview(now)?.text)) wrong.push('the row does not say what waits')
  // Every other ticket waits for what it waited for, but for the thread that left.
  const others = (t: Ticket): string[] => (t.done ? [] : slackRefs(t).flatMap((ref) => waitingAsks(ref).filter((m) => t.id !== id || ref.channelId !== channelId || rootOf(m) !== its).map((m) => m.text)))
  for (const t of before) {
    const then = after.find((x) => x.id === t.id)
    if (t.id !== now.id && then && JSON.stringify(others(then)) !== JSON.stringify(others(t))) wrong.push(`${t.key} waits for something else`)
  }
  // 4. What was there stays what it was.
  if (has) {
    if (now.id !== has.id) wrong.push('it is another ticket')
    for (const field of WRITTEN) if (JSON.stringify((now as unknown as Record<string, unknown>)[field]) !== JSON.stringify((has as unknown as Record<string, unknown>)[field])) wrong.push(`its ${field} changed`)
    if (has.sessionId && (now.title !== has.title || now.description !== has.description)) wrong.push('the words of a started ticket changed')
  }
  return { outcome, wrong, wasThere: has !== undefined }
}

describe('a thread of a direct message that stands in two tickets', () => {
  /** SLACK-1, started, and SLACK-2 have it; SLACK-3 is its own since it was split off the first. */
  const twoWithIt = async (): Promise<{ own: Ticket; second: Ticket }> => {
    await add(D, said(1, 'the plan'), said(2, 'page 1 ok?', 1), said(3, 'something else'))
    await edit((await byKey('SLACK-1')).id, { sessionId: STARTED.sessionId })
    await add(D, said(4, 'lunch?'), said(5, 'can you fix page 2?', 1))
    const second = await byKey('SLACK-2')
    expect(texts(second)).toEqual(['lunch?', 'can you fix page 2?'])
    const own = await split((await byKey('SLACK-1')).id, D, 1)
    expect([own.key, texts(own)]).toEqual(['SLACK-3', ['the plan', 'page 1 ok?']])
    return { own, second }
  }

  it('split off both, it has what both had, and no message is gone', async () => {
    const { own, second } = await twoWithIt()
    expect(await judged(second.id, D, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    const now = await get(own.id)
    expect([texts(now), texts(await get(second.id))]).toEqual([['the plan', 'page 1 ok?', 'can you fix page 2?'], ['lunch?']])
    expect(row(now)).toEqual([true, 'can you fix page 2?'])
    // Claude gets all that waits when it is started.
    expect(now.description).toBe('the plan\n\npage 1 ok?\n\ncan you fix page 2?')
    expect(await store.list()).toHaveLength(3)
  })

  it('its own ticket is done: it is open again for what waits, and says so', async () => {
    const { own, second } = await twoWithIt()
    await markDone(own.id)
    expect(await judged(second.id, D, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    const now = await get(own.id)
    expect([now.done, ...row(now)]).toEqual([false, true, 'can you fix page 2?'])
    expect(slackConversation(now).entries.flatMap((e) => [e, ...e.replies]).filter((e) => e.asked).map((e) => e.id)).toEqual([ts(5)])
  })

  it('its own ticket is done, and what comes was answered or finished: it stays done, with all of it', async () => {
    const { own, second } = await twoWithIt()
    await markDone(own.id)
    await add(D, mine(6, 'fixed', 1))
    expect(isWaiting(await get(second.id))).toBe(true)
    expect(await judged(second.id, D, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    expect([(await get(own.id)).done, texts(await get(own.id))]).toEqual([true, ['the plan', 'page 1 ok?', 'can you fix page 2?', 'fixed']])
  })

  it('what I finished in the ticket it leaves does not begin to wait in its own', async () => {
    const { own, second } = await twoWithIt()
    await add(D, mine(6, 'yes', 1))
    await add(D, said(7, 'page 3?', 1))
    await add(D, mine(8, 'yes', 1))
    expect(isWaiting(await get(own.id))).toBe(false)
    // An ask that only the second ticket has, finished there.
    await edit(second.id, { slack: { ...second.slack!, messages: [...second.slack!.messages!, said(9, 'and page 4?', 1)] } })
    await markDone(second.id)
    expect(await judged(second.id, D, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    const now = await get(own.id)
    expect([now.done, isWaiting(now), texts(now).at(-1)]).toEqual([false, false, 'and page 4?'])
    // The next one waits.
    await add(D, said(10, 'and page 5?', 1))
    expect(row(await get(own.id))).toEqual([true, 'and page 5?'])
  })

  it.each<[string, Partial<Ticket>, boolean]>([
    ['started', STARTED, false],
    ['done and started', STARTED, true],
    ['with a folder, and no session yet', { repoPath: '/work', title: STARTED.title, description: STARTED.description }, false]
  ])('its own ticket is %s: it stays what the user made of it, and shows what waits', async (_name, over, done) => {
    const { own, second } = await twoWithIt()
    // Fields of a later version are kept too.
    const was = await edit(own.id, { ...over, ...({ snoozedUntil: 5 } as Partial<Ticket>) })
    if (done) await markDone(own.id)
    expect(await judged(second.id, D, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    const now = await get(own.id)
    expect(now).toMatchObject({ ...over, id: was.id, key: was.key, createdAt: was.createdAt, snoozedUntil: 5, done: false })
    expect(row(now)).toEqual([true, 'can you fix page 2?'])
  })

  it('a start that is still running counts as started: its title and its words stay', async () => {
    const { own, second } = await twoWithIt()
    running.add(own.id)
    await split(second.id, D, 1)
    expect(await get(own.id)).toMatchObject({ title: own.title, description: own.description })
    expect(row(await get(own.id))).toEqual([true, 'can you fix page 2?'])
  })

  it('a message that comes between two tries is in it, wherever it went', async () => {
    await add(D, said(1, 'the plan'), said(2, 'page 1 ok?', 1), said(3, 'something else'))
    const { id } = await byKey('SLACK-1')
    broken = (x) => x === id
    expect((await judged(id, D, 1)).outcome).toBe('failed')
    broken = () => false
    const [own] = ownOf(await store.list(), D, ts(1))
    await markDone(own!.id)
    await add(D, said(4, 'and page 2?', 1))
    await add(D, mine(5, 'a moment', 1), said(6, 'now?', 1))
    expect(await judged(id, D, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    const now = await get(own!.id)
    expect([texts(now), row(now)]).toEqual([['the plan', 'page 1 ok?', 'and page 2?', 'a moment', 'now?'], [true, 'now?']])
    expect(texts(await get(id))).toEqual(['something else'])
  })

  it('a ticket that has nothing but that thread is no second one of its own: the app says which one is, and nothing changes', async () => {
    const { own, second } = await twoWithIt()
    await edit(second.id, { slack: { ...second.slack!, messages: second.slack!.messages!.filter((m) => m.threadTs) } })
    expect(await refusal(second.id, D, 1)).toBe(`${second.key} has nothing but this thread, and ${own.key} is its own ticket already.`)
    expect((await store.list()).filter((t) => t.ownTicket)).toHaveLength(1)
  })

  it('more than one ticket keeps: the app says so, and nothing is written', async () => {
    const page = (n: number): SlackMessage => said(n, `page ${n}?`, 1)
    await add(D, said(1, 'the plan'), said(2, 'something else'), ...Array.from({ length: 18 }, (_, i) => page(3 + i)))
    await edit((await byKey('SLACK-1')).id, { sessionId: STARTED.sessionId })
    await add(D, said(40, 'lunch?'), ...Array.from({ length: 18 }, (_, i) => page(41 + i)))
    await split((await byKey('SLACK-1')).id, D, 1)
    const { id } = await byKey('SLACK-2')
    const before = await store.list()
    expect(await refusal(id, D, 1)).toBe('This thread has more messages than one ticket keeps. A part of it is in SLACK-3.')
    expect(await store.list()).toEqual(before)
  })
})

describe('what is tagged, when a thread is split off a second time', () => {
  const tagsOf = async (id: string): Promise<string[] | undefined> => (await get(id)).todo?.messages

  it('of a direct message: a tag goes to its own ticket, and the thread leaves the other one', async () => {
    await add(D, said(1, 'the plan'), said(2, 'page 1 ok?', 1), said(3, 'something else'))
    await edit((await byKey('SLACK-1')).id, { sessionId: STARTED.sessionId })
    await add(D, said(4, 'lunch?'), said(5, 'can you fix page 2?', 1))
    const second = await byKey('SLACK-2')
    await tag((await byKey('SLACK-1')).id, true, ts(2))
    const own = await split((await byKey('SLACK-1')).id, D, 1)
    expect(own.todo?.messages).toEqual([ts(2)])
    for (const n of [4, 5]) await tag(second.id, true, ts(n))
    await tag(second.id, true)
    expect(await judged(second.id, D, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    expect([await tagsOf(own.id), (await get(second.id)).todo]).toEqual([[ts(2), ts(5)], { at: NOW, messages: [ts(4)], whole: true }])
  })

  it.each([
    ['the tag was set after the first try', true],
    ['before it', false]
  ])('of an attached one, when the second write failed and %s: the next try takes it along, and once is enough', async (_name, isLater) => {
    await store.upsert(JIRA)
    await add(C, asks(1, 'see ABC-1'))
    if (!isLater) await tag('ABC-1', true, ts(1))
    broken = (id) => id === 'ABC-1'
    expect((await judged('ABC-1', C, 1)).outcome).toBe('failed')
    broken = () => false
    if (isLater) await tag('ABC-1', true, ts(1))
    const [own] = ownOf(await store.list(), C, ts(1))
    expect(await judged('ABC-1', C, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    expect(await tagsOf(own!.id)).toEqual([ts(1)])
    const rest = await get('ABC-1')
    expect([rest.linked, rest.todo]).toEqual([undefined, undefined])
  })

  it('the same press takes out and gives back in each of the two after it', async () => {
    await add(D, said(1, 'the plan'), said(2, 'page 1 ok?', 1), said(3, 'something else'))
    const { id } = await byKey('SLACK-1')
    for (const n of [2, 3]) await tag(id, true, ts(n))
    await tag(id, false)
    const own = await split(id, D, 1)
    expect([(await tag(own.id, true)).todo?.messages, (await tag(id, true)).todo?.messages]).toEqual([[ts(2)], [ts(3)]])
  })
})

describe('an attached thread whose first try failed at the second write', () => {
  const halfSplit = async (...messages: SlackMessage[]): Promise<Ticket> => {
    await store.upsert(JIRA)
    await add(C, ...messages)
    broken = (id) => id === 'ABC-1'
    expect((await judged('ABC-1', C, 1)).outcome).toBe('failed')
    broken = () => false
    return ownOf(await store.list(), C, ts(1))[0]!
  }

  it('its own ticket is done and a new message came: the second try loses nothing, and it waits', async () => {
    const own = await halfSplit(asks(1, 'see ABC-1'))
    await markDone(own.id)
    await add(C, asks(1, 'see ABC-1'), asks(3, 'and now?', 1))
    expect(texts(await get('ABC-1'))).toEqual(['see ABC-1', 'and now?'])
    expect(await judged('ABC-1', C, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    const now = await get(own.id)
    expect([now.done, texts(now), row(now)]).toEqual([false, ['see ABC-1', 'and now?'], [true, 'and now?']])
    expect((await get('ABC-1')).linked).toBeUndefined()
  })

  it('an ask that waits there waits in its own ticket too, when that was marked done with a later message', async () => {
    const own = await halfSplit(asks(1, 'see ABC-1'), said(9, 'thanks all', 1))
    await markDone(own.id)
    const { linked } = await get('ABC-1')
    await edit('ABC-1', { linked: [{ ...linked![0]!, messages: [...linked![0]!.messages!, asks(4, 'which case?', 1)].sort((a, b) => (a.ts < b.ts ? -1 : 1)) }] })
    expect(await judged('ABC-1', C, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    expect((await get(own.id)).done).toBe(false)
  })

  it('what was finished in its own ticket stays finished, though the other one still waits for it', async () => {
    const own = await halfSplit(asks(1, 'see ABC-1'))
    await markDone(own.id)
    expect(isWaiting(await get('ABC-1'))).toBe(true)
    expect(await judged('ABC-1', C, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    expect((await store.list()).map((t) => [t.id, t.done, isWaiting(t)])).toEqual([['ABC-1', false, false], [own.id, true, false]])
  })

  it('and when a message that asks nothing came to the other one, it is there, and the ticket stays done', async () => {
    const own = await halfSplit(asks(1, 'see ABC-1'))
    await markDone(own.id)
    await add(C, asks(1, 'see ABC-1'), said(3, 'by the way', 1))
    expect([texts(await get('ABC-1')), isWaiting(await get('ABC-1'))]).toEqual([['see ABC-1', 'by the way'], true])
    expect(await judged('ABC-1', C, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    expect([(await get(own.id)).done, texts(await get(own.id))]).toEqual([true, ['see ABC-1', 'by the way']])
  })

  it('a message that both have, and that only the other one knows as an ask, waits', async () => {
    // A model forgets the mark in one report and has it in the next, which goes to the open one.
    const own = await halfSplit(asks(1, 'see ABC-1'), said(2, 'and you, Sam?', 1))
    await markDone(own.id)
    await add(C, asks(1, 'see ABC-1'), asks(2, 'and you, Sam?', 1))
    expect([await get('ABC-1'), await get(own.id)].map((t) => slackRefs(t)[0]!.messages![1]!.mentionsMe)).toEqual([true, undefined])
    expect(await judged('ABC-1', C, 1)).toEqual({ outcome: 'split', wrong: [], wasThere: true })
    expect(row(await get(own.id))).toEqual([true, 'and you, Sam?'])
  })

  it.each([
    ['nothing is tagged', false, true],
    ['a message of it is tagged there', true, false]
  ])('its own ticket has left out an ask by now and is done, and %s: one press, and the other one has given it up', async (_name, isTagged, done) => {
    const own = await halfSplit(asks(1, 'see ABC-1'), asks(2, 'and page 2?', 1), said(5, 'by the way', 1))
    for (const first of [10, 30]) await add(C, ...Array.from({ length: 20 }, (_, i) => (i === 19 ? asks : said)(first + i, `later ${first + i}`, 1)))
    await markDone(own.id)
    expect((await get(own.id)).slack?.leftOut).toEqual(expect.arrayContaining([ts(2), ts(5)]))
    if (isTagged) await tag('ABC-1', true, ts(5))
    expect(await split('ABC-1', C, 1)).toMatchObject({ id: own.id, done })
    const [now, rest] = [await get(own.id), await get('ABC-1')]
    expect([now.done, isWaiting(now), now.todo?.messages, rest.linked, rest.todo]).toEqual([done, false, isTagged ? [ts(5)] : undefined, undefined, undefined])
  })

  it('a long one, of which its own ticket has left out more by now: it leaves the other one all the same', async () => {
    const long = Array.from({ length: 34 }, (_, i) => (i === 0 ? asks(1, 'see ABC-1') : said(1 + i, `aside ${1 + i}`, 1)))
    const own = await halfSplit(...long)
    await edit(own.id, { slack: { ...own.slack!, messages: [...own.slack!.messages!.filter((m) => m.ts !== ts(8)), asks(40, 'and now?', 1)], leftOut: [...own.slack!.leftOut!, ts(8)] } })
    await split('ABC-1', C, 1)
    expect((await get('ABC-1')).linked).toBeUndefined()
    expect(row(await get(own.id))).toEqual([true, 'and now?'])
  })
})

/** What a ticket has in To do: itself, and messages by their ts. */
interface Tags {
  whole: boolean
  messages: string[]
}
const joinedTags = (a: Tags | undefined, b: Tags): Tags => ({ whole: a?.whole === true || b.whole, messages: [...new Set([...(a?.messages ?? []), ...b.messages])] })

/**
 * What the user last said of To do, by the ticket that has to say so. A thread that stands in two tickets, as after a write that
 * failed, is tagged in each for itself, and has the tags of both once they are one: a to-do too many rather than one that is lost.
 */
class Books {
  readonly tagged = new Map<string, Tags>()
  /** What was tagged when the ticket was marked done. */
  readonly ticked = new Map<string, Tags>()
  /** What one press took out, and the `updatedAt` for which the next one gives it back. */
  readonly out = new Map<string, { tags: Tags; updatedAt: number }>()

  set(t: Ticket, on: boolean, messageTs?: string): void {
    const had = this.tagged.get(t.id)
    const note = this.out.get(t.id)
    if (on || had) this.out.delete(t.id)
    if (!on) {
      const left = messageTs === undefined ? [] : (had?.messages ?? []).filter((x) => x !== messageTs)
      if (messageTs === undefined && had && had.messages.length > 0) this.out.set(t.id, { tags: had, updatedAt: t.updatedAt })
      this.put(this.tagged, t.id, { whole: had?.whole === true && messageTs !== undefined, messages: left })
    } else if (messageTs !== undefined) this.tagged.set(t.id, joinedTags(had, { whole: false, messages: [messageTs] }))
    else {
      const back = t.done ? this.ticked.get(t.id) : !had && note?.updatedAt === t.updatedAt ? note.tags : undefined
      this.tagged.set(t.id, back ?? joinedTags(had, { whole: true, messages: [] }))
    }
    // A done one is open again, and its tick is undone.
    if (on && t.done) this.ticked.delete(t.id)
  }
  done({ id, done }: Ticket): void {
    // A second time it is done already.
    if (done) return
    const had = this.tagged.get(id)
    if (had) this.ticked.set(id, had)
    else this.ticked.delete(id)
    this.tagged.delete(id)
    this.out.delete(id)
  }
  /** `goes`: the messages of the thread. `isLeft`: the ticket has given it up; else, as its write failed, both have it. */
  split(host: Ticket, own: Ticket, has: Ticket | undefined, goes: (ts: string) => boolean, isLeft: boolean, rest?: Ticket): void {
    if (own.id === host.id) return
    const part = (tags: Tags | undefined, isGone: boolean): Tags => ({ whole: !isGone && tags?.whole === true, messages: (tags?.messages ?? []).filter((x) => goes(x) === isGone) })
    const [live, over, note] = [this.tagged.get(host.id), this.ticked.get(host.id), this.out.get(host.id)]
    const isNoted = note?.updatedAt === host.updatedAt
    if (part(live, true).messages.length > 0) {
      this.tagged.set(own.id, joinedTags(this.tagged.get(own.id), part(live, true)))
      this.ticked.delete(own.id)
      // A thread that the user had finished with the other one is done in its own, also when that one is open again since.
    } else if (own.done && part(over, true).messages.length > 0) this.ticked.set(own.id, joinedTags(this.ticked.get(own.id), part(over, true)))
    if (this.tagged.has(own.id)) this.out.delete(own.id)
    else if (!has && isNoted && part(note.tags, true).messages.length > 0) this.out.set(own.id, { tags: part(note.tags, true), updatedAt: own.updatedAt })
    if (!isLeft) return
    this.put(this.tagged, host.id, part(live, false))
    this.put(this.ticked, host.id, part(over, false))
    this.out.delete(host.id)
    if (isNoted && rest && part(note.tags, false).messages.length > 0) this.out.set(host.id, { tags: part(note.tags, false), updatedAt: rest.updatedAt })
  }
  /** Tickets that went into another one since. */
  follow(all: Ticket[]): void {
    const at = byId(all)
    for (const [id, tags] of this.tagged) {
      const home = homeOf(at, id)
      if (!home || home.id === id) continue
      this.tagged.set(home.id, joinedTags(this.tagged.get(home.id), tags))
      this.tagged.delete(id)
    }
  }
  /** What the tickets say otherwise. */
  judge(all: Ticket[]): string[] {
    const wrong: string[] = []
    const visible = visibleTickets(all)
    const ids = visible.map((t) => t.id)
    for (const id of this.tagged.keys()) if (!ids.includes(id)) wrong.push(`the to-do ${id} is nowhere`)
    for (const t of visible) {
      const due = this.tagged.get(t.id) ?? { whole: false, messages: [] }
      const has = t.todo?.messages ?? []
      const isWhole = t.todo !== undefined && (t.todo.whole === true || has.length === 0)
      for (const x of due.messages) if (!has.includes(x)) wrong.push(`${t.key}: ${x} is not in To do any more`)
      for (const x of has) if (!due.messages.includes(x)) wrong.push(`${t.key}: nobody tagged ${x}`)
      if (isWhole !== due.whole) wrong.push(`${t.key}: ${isWhole ? 'nobody tagged it' : 'it is not in To do any more'}`)
      if (t.todo && t.done) wrong.push(`${t.key}: a to-do is under Done`)
      const held = slackRefs(t).flatMap((ref) => (ref.messages ?? []).map((m) => m.ts))
      for (const x of due.messages.slice(-10)) if (!held.includes(x)) wrong.push(`${t.key}: the tagged ${x} is not in the ticket`)
    }
    return wrong
  }
  private put(into: Map<string, Tags>, id: string, tags: Tags): void {
    if (tags.whole || tags.messages.length > 0) into.set(id, tags)
    else into.delete(id)
  }
}

/** Invented days: messages in one conversation and in two threads about ABC-1, and a user who starts, finishes, opens and splits, and `tags`. */
async function play(seed: number, fails: boolean, count: Record<string, number>, tags = false): Promise<string[]> {
  const random = seeded(seed)
  const books = new Books()
  const pick = <T>(all: readonly T[]): T => all[Math.floor(random() * all.length)]!
  const wrong: string[] = []
  let broken: (id: string) => boolean = () => false
  const { store, pass, judged, markDone, tag, add, edit, close } = await openApp((id) => broken(id))
  await store.upsert(JIRA)
  const all: Array<{ channelId: string; m: SlackMessage }> = []
  let n = 0
  const isDirect = random() < 0.7
  for (let step = 0; step < 14; step++) {
    if (tags) {
      pass(1000)
      for (let left = Math.floor(random() * 4); left > 0; left--) {
        const t = pick(await store.list())
        const its = slackRefs(t).flatMap((ref) => (ref.messages ?? []).map((m) => m.ts))
        const messageTs = its.length > 0 && random() < 0.75 ? pick(its) : undefined
        const on = random() < 0.7
        books.set(t, on, messageTs)
        await tag(t.id, on, messageTs)
        count.tagged!++
      }
      wrong.push(...books.judge(await store.listAll()).map((w) => `seed ${seed}, before step ${step}: ${w}`))
    }
    const visible = await store.list()
    // Mostly a ticket is started between two checks in the beginning: so the same thread stands in two.
    const act = step === 0 || (step === 2 && random() < 0.8) ? 0 : step === 1 && random() < 0.8 ? 0.5 : random()
    if (act < 0.4) {
      const fresh: SlackMessage[] = []
      const channelId = isDirect ? D : pick([C, 'C0999WXYZ'])
      for (let left = (isDirect ? 2 : 1) + Math.floor(random() * 3); left > 0; left--) {
        n++
        const roots = [...all.filter((x) => x.channelId === channelId).map((x) => x.m), ...fresh].filter((m) => m.threadTs === undefined)
        const first = isDirect ? (roots.length > 0 && random() < 0.65 ? pick(roots.slice(0, 2)) : undefined) : roots[0]
        const thread = first && (Number(first.ts.slice(0, 10)) - START) / 10
        fresh.push(random() < 0.25 && first ? mine(n, `mine ${n}`, thread) : isDirect || random() < 0.7 || !first ? asks(n, `number ${n}${first ? '?' : ' of ABC-1'}`, thread) : said(n, `aside ${n}`, thread))
      }
      all.push(...fresh.map((m) => ({ channelId, m })))
      // A check may bring what is known again, and misses some, which a later one finds.
      const known = all.filter((x) => x.channelId === channelId && random() < 0.7).map((x) => x.m)
      const list = [...new Set([...known, ...fresh.filter(() => random() < 0.85)])].sort((a, b) => (a.ts < b.ts ? -1 : 1))
      // Now and then a model forgets a mark, and has it the next time.
      const told = list.map((m) => (m.mentionsMe && random() < 0.15 ? said(0, m.text, undefined, { ...m, mentionsMe: false }) : m))
      if (told.length > 0) await add(channelId, ...told)
    } else if (act < 0.55) {
      await edit(pick(visible).id, { ...STARTED, title: `Mine ${step}`, description: `My words ${step}` })
    } else if (act < 0.65) {
      const t = pick(visible)
      books.done(t)
      await markDone(t.id)
    } else if (act < 0.7) {
      await edit(pick(visible).id, { done: false })
    } else {
      const places = visible.flatMap((t) => [
        ...(t.linked ?? []).map((ref) => ({ id: t.id, channelId: ref.channelId!, thread: ref.threadTs })),
        // Where the button stands, and now and then where it stood a moment ago.
        ...(t.slack?.channelId === D && t.ownThread === undefined
          ? (random() < 0.1 ? (t.slack.messages ?? []).map((m) => m.threadTs) : slackConversation(t).entries.map((e) => e.splits)).flatMap((thread) => (thread ? [{ id: t.id, channelId: D, thread }] : []))
          : [])
      ])
      if (places.length === 0) continue
      const twice = places.filter((x) => ownOf(visible, x.channelId, x.thread).length > 0)
      const at = pick(twice.length > 0 && random() < 0.8 ? twice : places)
      let hostFails = false
      if (fails && random() < 0.5) {
        const [first, only] = [random() < 0.5, at.id]
        hostFails = first
        broken = (id) => (id === only) === first
        count.failing!++
      }
      const host = visible.find((t) => t.id === at.id)!
      const [has] = ownOf(visible, at.channelId, at.thread)
      const r = await judged(at.id, at.channelId, (Number(at.thread.slice(0, 10)) - START) / 10)
      broken = () => false
      count[r.outcome]!++
      if (r.wasThere && r.outcome === 'split') count.again!++
      const now = await store.list()
      const [own] = ownOf(now, at.channelId, at.thread)
      if (tags && own && (r.outcome === 'split' || (r.outcome === 'failed' && hostFails))) {
        const thread = new Set(all.filter((x) => x.channelId === at.channelId && (at.channelId === D ? rootOf(x.m) === at.thread : true)).map((x) => x.m.ts))
        if ([...(books.tagged.get(host.id)?.messages ?? [])].some((x) => thread.has(x))) count[has ? 'tagsAgain' : 'tagsSplit']!++
        books.split(host, own, has, (x) => thread.has(x), r.outcome === 'split', now.find((t) => t.id === host.id))
      }
      wrong.push(...r.wrong.map((w) => `seed ${seed}, step ${step}: ${w}`))
    }
    if (tags) {
      const now = await store.listAll()
      books.follow(now)
      wrong.push(...books.judge(now).map((w) => `seed ${seed}, step ${step}: ${w}`))
    }
    // Nothing that a ticket had is gone, whatever happened. A report of more than 30 leaves some out, and notes them.
    const refs = (await store.list()).flatMap(slackRefs)
    const there = new Set(refs.flatMap((ref) => [...(ref.messages ?? []).map((m) => m.ts), ...(act < 0.4 ? (ref.leftOut ?? []) : [])]))
    count.long! += Number(refs.some((ref) => ref.leftOut !== undefined))
    for (const t of visible) for (const m of slackRefs(t).flatMap((ref) => ref.messages ?? [])) if (!there.has(m.ts)) wrong.push(`seed ${seed}, step ${step}: ${m.text} is gone`)
  }
  await close()
  return wrong
}

const AT_ONCE = 8

describe('random days with splits: no message is lost, what waited waits, and one thread has one ticket of its own', () => {
  it.each([
    ['when every write goes through', false, false],
    ['with writes that fail', true, false],
    ['with messages and tickets in To do', false, true],
    ['with these, and writes that fail', true, true]
  ])('%s', async (_name, fails, tags) => {
    const count = { split: 0, failed: 0, refused: 0, 'not there': 0, again: 0, failing: 0, long: 0, tagged: 0, tagsSplit: 0, tagsAgain: 0 }
    const [from, to] = (process.env.SPLIT_SEEDS ?? '1-120').split('-').map(Number)
    const wrong: string[][] = []
    const seeds = Array.from({ length: to! - from! + 1 }, (_, i) => from! + i).values()
    const one = async (): Promise<void> => {
      for (const seed of seeds) wrong[seed] = await play(seed, fails, count, tags)
    }
    await Promise.all(Array.from({ length: AT_ONCE }, one))
    if (process.env.SPLIT_SEEDS) console.log(JSON.stringify(count))
    expect(wrong.flat().slice(0, 12)).toEqual([])
    // It would also find nothing if nothing was split twice, or if every second split was refused.
    expect([count.split > 70, count.again > 15, count.refused < count.again, count.failed > 0]).toEqual([true, true, true, fails])
    expect([count.tagsSplit > 10, count.tagsAgain > 5]).toEqual([tags, tags])
  }, 120_000)
})
