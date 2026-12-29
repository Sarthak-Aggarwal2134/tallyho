// A start or a Resume that comes to nothing puts back what it has changed: a done ticket is done again. Not so when an ask came
// meanwhile that would have opened it, or it would stand under Done although the app has told of it. Through the real handlers, the
// real session manager and the real store; only the process is a stand-in, which ends when a test says so.
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import { slackRefs } from '@shared/sameWork'
import { isWaiting, slackPreview, waitingAsks } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { git } from '../../src/main/git/git'
import { createToolHandlers, registerIpc, type IpcDeps } from '../../src/main/ipc'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { createSessionManager, type SessionManager } from '../../src/main/sessions/sessionManager'
import { createSettingsWriter } from '../../src/main/store/settingsWriter'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { seeded } from '../shared/random'

const START = 1_700_000_000
const ts = (n: number): string => `${START + n * 10}.000100`
const [C, OTHER, D] = ['C0123ABCD', 'C0999WXYZ', 'D0123ABCD']
const S1 = '11111111-1111-4111-8111-111111111111'
const caps = { version: '2.1.352', supported: true, verified: true, floor: '2.1.259', sessionIdFlag: true, appendSystemPromptFile: true, pluginDir: true, permissionModeFlag: true, permissionModeDontAsk: true, httpHooks: true, toolsFlag: true, permissionRequestHook: true, extendedHookEvents: false, noSessionPersistence: false, outputStyleSetting: false, attributionSetting: false, loadSettings: false, planHook: false, sideChat: false, sessionList: false, memoryHooks: false }

/** The n-th message of all. `root`: the first message of its thread. */
const said = (n: number, root?: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text: `message ${n}`, ...(root !== undefined && { threadTs: ts(root) }), ...over })
const asks = (n: number, root?: number): SlackMessage => said(n, root, { mentionsMe: true })
const mine = (n: number, root?: number): SlackMessage => said(n, root, { author: 'Sam Roe', mine: true })

interface App {
  store: TicketStore
  sessions: SessionManager
  /** What the app has told of. */
  told: string[]
  failures: string[]
  report(channelId: string, ...messages: SlackMessage[]): Promise<string>
  call(channel: string, ...args: unknown[]): Promise<unknown>
  /** The process prints this and ends with an error. */
  end(says?: string): void
  close(): Promise<void>
}

/** `hold`: each write of a ticket asks it, and waits for what it gives. */
async function openApp(hold: () => Promise<void> = async () => undefined): Promise<App> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'td-failed-')))
  await mkdir(join(root, 'work'))
  await git(join(root, 'work'), ['init', '-q'])
  const real = createTicketStore(join(root, 'data'))
  const store: TicketStore = { ...real, update: async (id, fn) => (await hold(), real.update(id, fn)) }
  let clock = (START + 1_000_000) * 1000
  const now = (): number => ++clock
  const told: string[] = []
  const failures: string[] = []
  let print: (d: string) => void = () => undefined
  let exit: (e: { exitCode: number }) => void = () => undefined
  const sessions = createSessionManager({
    store,
    pty: () => ({ pid: 1, onData: (cb) => void (print = cb), onExit: (cb) => void (exit = cb), write: () => undefined, resize: () => undefined, kill: () => undefined }),
    claudeBinary: async () => '/bin/claude',
    caps: async () => caps,
    server: { port: 1, registerSession: () => undefined, revokeSession: () => undefined },
    pluginDir: join(root, 'plugin'),
    promptsDir: join(root, 'prompts'),
    now
  })
  sessions.onStartFailed((_id, problem) => failures.push(problem.message))
  const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
  registerIpc({
    ipcMain: { handle: (c, fn) => void handlers.set(c, fn), on: () => undefined },
    broadcast: () => undefined,
    store,
    settings: createSettingsWriter({ store }),
    sessions,
    claude: { info: async () => ({ binary: '/bin/claude', version: caps.version, caps }), invalidate: () => undefined },
    pickRepo: async () => join(root, 'work'),
    now
  } as Partial<IpcDeps> as IpcDeps)
  const call: App['call'] = async (channel, ...args) => handlers.get(channel)!({}, ...args)
  const tools = createToolHandlers({ store, isWatcherSession: () => true, now, isRunning: (id) => sessions.isRunning(id), onSlackAsk: (t) => told.push(t.id) })
  return {
    store,
    sessions,
    told,
    failures,
    call,
    report(channelId, ...messages) {
      const last = messages.findLast((m) => !m.mine) ?? messages.at(-1)!
      const permalink = `https://x.slack.com/archives/${channelId}/p${last.ts.replace('.', '')}${last.threadTs ? `?thread_ts=${last.threadTs}&cid=${channelId}` : ''}`
      return tools.addToInbox({ channel: '#x', author: last.author, permalink, threadTs: '', text: last.text, messages } as InboxItemInput, { sessionId: 'w' })
    },
    end(says = '') {
      print(says)
      exit({ exitCode: 1 })
    },
    async close() {
      sessions.stopAll()
      await rm(root, { recursive: true, force: true, maxRetries: 5 })
    }
  }
}

let app: App
/** Holds up the next write of a ticket, and none after it. */
let held: Promise<void> | undefined
beforeEach(async () => {
  held = undefined
  app = await openApp(() => {
    const its = held
    held = undefined
    return its ?? Promise.resolve()
  })
})
afterEach(() => app.close())

/** As long as a busy Mac may need: what is waited for always comes. */
const until = <T>(what: () => T | Promise<T>): Promise<T> => vi.waitFor(what, { timeout: 20_000, interval: 5 })

const NOT_FOUND = `No conversation found with session ID: ${S1}\r\n`
type Way = 'a start' | 'a Resume' | 'a Resume that starts over'
const WAYS: Way[] = ['a start', 'a Resume', 'a Resume that starts over']

/** Presses Start or Resume; the process is there then. */
async function begin(a: App, id: string, way: Way): Promise<void> {
  const folder = (await a.call('settings:pickRepo')) as string
  if (way === 'a start') {
    await git(folder, ['init', '-b', 'main'])
    await a.call(IPC.ticketsStart, id, { mode: 'no-copy', repoPath: folder })
    return
  }
  await a.store.update(id, (t) => ({ ...t, sessionId: S1, worktreePath: folder, repoPath: folder, startMode: 'no-copy' }))
  // Without a prompt since then nothing was sent, and Claude Code may have kept no conversation.
  await a.store.appendEvent(id, { kind: 'session-launched', at: 1, sessionId: S1, mode: 'new' })
  if (way === 'a Resume') await a.store.appendEvent(id, { kind: 'prompt', at: 2, sessionId: S1, text: 'go', fromHelper: false })
  await a.call(IPC.ticketsResume, id)
}

/** Claude Code has no such conversation, and a new one has begun: all of that is written, and the window has heard of it. */
async function startsOver(a: App): Promise<void> {
  let isSaid = false
  const stop = a.sessions.onTicketChanged((t) => (isSaid ||= t.sessionId !== S1))
  a.end(NOT_FOUND)
  await until(() => expect(isSaid).toBe(true))
  stop()
}

/** It comes to nothing, and what that has changed is written. */
async function fails(a: App, id: string, way: Way): Promise<void> {
  if (way === 'a Resume that starts over') await startsOver(a)
  const heard = a.failures.length
  let isWritten = false
  const stop = a.sessions.onTicketChanged(() => (isWritten = true))
  a.end()
  await until(() => expect([a.failures.length, isWritten]).toEqual([heard + 1, true]))
  stop()
}

interface Case {
  channelId: string
  /** Makes the ticket, done, whose one ask is answered or not, and gives its id. */
  make(a: App): Promise<string>
  /** A new ask in it. */
  ask(a: App): Promise<string>
}
const done = async (a: App, id: string): Promise<string> => (await a.call(IPC.ticketsMarkDone, id), id)
const only = async (a: App): Promise<string> => (await a.store.list())[0]!.id
const JIRA: Ticket = { id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'The export fails', createdAt: 1, updatedAt: 1, done: false }

const CHANNEL: Case = {
  channelId: C,
  make: async (a) => (await a.report(C, asks(1)), done(a, await only(a))),
  ask: (a) => a.report(C, asks(9, 1))
}
const ATTACHED: Case = {
  channelId: C,
  async make(a) {
    await a.store.upsert(JIRA)
    await a.report(C, { ...asks(1), text: 'see ABC-1' })
    expect((await a.store.get('ABC-1'))?.linked).toHaveLength(1)
    return done(a, 'ABC-1')
  },
  ask: (a) => a.report(C, asks(9, 1))
}
/** A thread of a direct message that has a ticket of its own. */
const DIRECT: Case = {
  channelId: D,
  async make(a) {
    await a.report(D, said(1), said(2, 1), said(3))
    return done(a, ((await a.call(IPC.ticketsSplitThread, await only(a), D, ts(1))) as Ticket).id)
  },
  ask: (a) => a.report(D, said(9, 1))
}
const CASES: Array<[string, Case]> = [
  ['a thread of a channel', CHANNEL],
  ['an attached thread', ATTACHED],
  ['a thread of a direct message', DIRECT]
]
const now = async (id: string): Promise<Ticket> => (await app.store.get(id))!
/** Whether it is done, whether it waits, and how often the app has told of an ask in it. */
const state = async (id: string): Promise<[done: boolean, waits: boolean, told: number]> => [(await now(id)).done, isWaiting(await now(id)), app.told.filter((x) => x === id).length]

describe.each(WAYS)('%s of a done ticket that comes to nothing', (way) => {
  describe.each(CASES)('%s', (_name, { channelId, make, ask }) => {
    it('without an ask it is done again, with its old time, though what was finished is not answered', async () => {
      const id = await make(app)
      const before = await now(id)
      await begin(app, id, way)
      expect((await now(id)).done).toBe(false)
      await fails(app, id, way)
      const after = await now(id)
      expect([after.done, after.updatedAt, after.slack, after.linked]).toEqual([true, before.updatedAt, before.slack, before.linked])
    })

    it('with an ask before, it was open already, and stays so', async () => {
      const id = await make(app)
      app.told.length = 0
      await ask(app)
      expect(await state(id)).toEqual([false, true, 1])
      await begin(app, id, way)
      await fails(app, id, way)
      expect(await state(id)).toEqual([false, true, 1])
    })

    it('with an ask while it starts, it stays open and says so', async () => {
      const id = await make(app)
      app.told.length = 0
      await begin(app, id, way)
      await ask(app)
      await fails(app, id, way)
      expect(await state(id)).toEqual([false, true, 1])
      const t = await now(id)
      expect(slackPreview(t.slack ? t : { ...t, source: 'slack', slack: t.linked![0]! })?.text).toBe('message 9')
    })

    it('with an ask that comes once the process is gone, and before the ticket is put back', async () => {
      const id = await make(app)
      app.told.length = 0
      await begin(app, id, way)
      if (way === 'a Resume that starts over') await startsOver(app)
      let goOn = (): void => undefined
      held = new Promise((resolve) => (goOn = resolve))
      app.end()
      // What puts the ticket back is held up, and the ask is saved before it.
      await until(() => expect(held).toBeUndefined())
      await ask(app)
      expect((await now(id)).done).toBe(false)
      let isPutBack = false
      app.sessions.onTicketChanged(() => (isPutBack = true))
      goOn()
      await until(() => expect([isPutBack, app.failures.length]).toEqual([true, 1]))
      expect(await state(id)).toEqual([false, true, 1])
    })

    it('with an ask after it, that opens it as ever', async () => {
      const id = await make(app)
      app.told.length = 0
      await begin(app, id, way)
      await fails(app, id, way)
      expect((await now(id)).done).toBe(true)
      await ask(app)
      expect(await state(id)).toEqual([false, true, 1])
    })

    it('with an ask meanwhile that I have answered by then, it is done again', async () => {
      const id = await make(app)
      await begin(app, id, way)
      await ask(app)
      await app.report(channelId, mine(12, 1))
      await fails(app, id, way)
      expect((await state(id)).slice(0, 2)).toEqual([true, false])
    })
  })

  it.each([['done', true], ['open', false]])('news while it starts keep their time (the ticket was %s)', async (_name, isDone) => {
    await app.report(C, asks(1))
    const id = await only(app)
    if (isDone) await done(app, id)
    const before = await now(id)
    await begin(app, id, way)
    const started = await now(id)
    await app.report(C, asks(9, 1))
    const { updatedAt } = await now(id)
    expect(new Set([before.updatedAt, started.updatedAt, updatedAt]).size).toBe(3)
    await fails(app, id, way)
    expect(await now(id)).toMatchObject({ done: false, updatedAt })
  })

  it('a tag that was set meanwhile stays, and the ticket with it, as before', async () => {
    const id = await CHANNEL.make(app)
    await begin(app, id, way)
    await app.call(IPC.ticketsSetTodo, id, true)
    await fails(app, id, way)
    expect(await now(id)).toMatchObject({ done: false, todo: { at: expect.any(Number) as number } })
  })
})

describe.each(WAYS)('%s of an open ticket with a tagged message, that comes to nothing', (way) => {
  const press = (id: string, on: boolean): Promise<unknown> => app.call(IPC.ticketsSetTodo, id, on)
  const tagged = async (): Promise<string> => {
    await app.report(C, asks(1), asks(2, 1))
    const id = await only(app)
    await app.call(IPC.ticketsSetTodo, id, true, ts(2))
    return id
  }

  it.each(['before it', 'while it starts'])('taken out of To do %s, the next press gives the message back', async (when) => {
    const id = await tagged()
    const { todo, updatedAt } = await now(id)
    expect(todo?.messages).toEqual([ts(2)])
    if (when === 'before it') await press(id, false)
    await begin(app, id, way)
    if (when !== 'before it') await press(id, false)
    await fails(app, id, way)
    expect(await now(id)).toMatchObject({ done: false, updatedAt })
    expect(await now(id)).not.toHaveProperty('todo')
    await press(id, true)
    expect((await now(id)).todo).toEqual(todo)
  })

  it('but not once something new came after that press, as ever', async () => {
    const id = await tagged()
    await begin(app, id, way)
    await press(id, false)
    await app.report(C, asks(9, 1))
    await fails(app, id, way)
    await press(id, true)
    expect((await now(id)).todo).not.toHaveProperty('messages')
  })
})

describe('what came meanwhile, and what a done mark covers', () => {
  // While the ticket is open for the start, the app tells of one that is later than those that wait: that is so as ever.
  it.each<[string, SlackMessage[], number]>([
    ['and older than one that waited', [], 0],
    ['and the app has told of it, as nothing waited then', [mine(4, 1)], 1]
  ])('an older ask of a channel, found only now, is covered by the mark: done again; %s', async (_name, more, told) => {
    await app.report(C, asks(1), ...more, more.length > 0 ? said(9, 1) : asks(9, 1))
    const id = await done(app, await only(app))
    app.told.length = 0
    await begin(app, id, 'a Resume')
    await app.report(C, asks(more.length > 0 ? 6 : 3, 1))
    await fails(app, id, 'a Resume')
    expect(await state(id)).toEqual([true, false, told])
    expect((await now(id)).slack?.messages).toHaveLength(3 + more.length)
  })

  it('the latest message itself, when only now somebody sees that it asks, is not', async () => {
    await app.report(C, asks(1), said(5, 1))
    const id = await done(app, await only(app))
    await begin(app, id, 'a Resume')
    await app.report(C, asks(1), asks(5, 1))
    await fails(app, id, 'a Resume')
    expect((await state(id)).slice(0, 2)).toEqual([false, true])
  })

  it('an older one in a thread of a direct message that nobody has shown yet is not either', async () => {
    await app.report(D, said(1), said(5, 1), said(6))
    const { id } = (await app.call(IPC.ticketsSplitThread, await only(app), D, ts(1))) as Ticket
    await done(app, id)
    await begin(app, id, 'a Resume')
    await app.report(D, said(3, 1))
    await fails(app, id, 'a Resume')
    expect((await state(id)).slice(0, 2)).toEqual([false, true])
  })

  it.each(WAYS)('a whole conversation of direct messages is done again after %s: what is new there has another ticket, which waits', async (way) => {
    await app.report(D, said(1))
    const id = await done(app, await only(app))
    await begin(app, id, way)
    await app.report(D, said(9))
    await fails(app, id, way)
    expect((await app.store.list()).map((t) => [t.id === id, t.done, isWaiting(t)]).sort()).toEqual([[false, false, true], [true, true, false]])
  })

  it('nor does one there come back because my answer turns out to belong to a thread: no report opens it for that', async () => {
    await app.report(D, said(1), said(2), mine(5))
    const id = await done(app, await only(app))
    await begin(app, id, 'a Resume')
    await app.report(D, said(1), said(2), mine(5, 1))
    await fails(app, id, 'a Resume')
    expect((await now(id)).done).toBe(true)
  })

  it('what I had finished in the other threads does not begin to wait with it', async () => {
    await app.store.upsert(JIRA)
    await app.report(C, { ...asks(1), text: 'see ABC-1' })
    await app.report(OTHER, { ...asks(2), text: 'and ABC-1' })
    await done(app, 'ABC-1')
    await begin(app, 'ABC-1', 'a Resume')
    await app.report(OTHER, asks(9, 2))
    await fails(app, 'ABC-1', 'a Resume')
    const waiting = (await now('ABC-1')).linked!.map((ref) => isWaiting({ slack: ref, done: false }))
    expect([(await now('ABC-1')).done, waiting]).toEqual([false, [false, true]])
  })

  it('a thread that was attached only meanwhile, and asks, keeps it open', async () => {
    await app.store.upsert({ ...JIRA, done: true })
    await begin(app, 'ABC-1', 'a Resume')
    await app.report(C, { ...asks(1), text: 'see ABC-1' })
    expect((await now('ABC-1')).linked).toHaveLength(1)
    await fails(app, 'ABC-1', 'a Resume')
    expect((await state('ABC-1')).slice(0, 2)).toEqual([false, true])
  })

  it('a ticket without Slack is done again', async () => {
    await app.store.upsert({ ...JIRA, done: true })
    await begin(app, 'ABC-1', 'a Resume')
    await fails(app, 'ABC-1', 'a Resume')
    expect(await now('ABC-1')).toMatchObject({ done: true, updatedAt: 1 })
  })
})

/** The asks that wait in a ticket, by thread. */
const waitingIn = (t: Ticket): string[] => (t.done ? [] : slackRefs(t).flatMap((ref: SlackRef) => waitingAsks(ref).map((m) => `${ref.channelId} ${m.ts}`))).sort()

describe('random reports around a failed Resume', () => {
  /** The same reports to a done ticket, with a Resume around them that comes to nothing, or without. */
  async function play(seed: number, way: Way | undefined): Promise<{ ticket: Ticket; finished: string[] }> {
    const random = seeded(seed)
    const a = await openApp()
    const kind = (['channel', 'attached', 'direct'] as const)[seed % 3]!
    let n = 20
    const pick = <T>(all: readonly T[]): T => all[Math.floor(random() * all.length)]!
    // What was there before: some answered, some asked, some neither; 1 and 2 begin the threads.
    const known = new Map<string, SlackMessage>()
    const some = (channelId: string, root: number, count: number, from: () => number): SlackMessage[] =>
      Array.from({ length: count }, () => from()).map((x) => {
        const chance = random()
        const m = known.get(`${channelId} ${x}`) ?? (chance < 0.3 ? mine(x, root) : channelId === D || chance < 0.7 ? asks(x, root) : said(x, root))
        known.set(`${channelId} ${x}`, m)
        return m
      })
    const early = (root: number) => (): number => root + 2 * pick([2, 3, 4, 5, 6, 7])
    if (kind === 'attached') await a.store.upsert(JIRA)
    const places: Array<[string, number]> = kind === 'attached' ? [[C, 1], [OTHER, 2]] : [[kind === 'direct' ? D : C, 1]]
    for (const [channelId, root] of places) await a.report(channelId, { ...asks(root), text: `see ABC-1 ${root}` }, ...some(channelId, root, 1 + Math.floor(random() * 2), early(root)), ...(kind === 'direct' ? [said(18)] : []))
    let id = kind === 'attached' ? 'ABC-1' : await only(a)
    if (kind === 'direct') id = ((await a.call(IPC.ticketsSplitThread, id, D, ts(1))) as Ticket).id
    const finished = waitingIn((await a.store.get(id))!)
    await done(a, id)
    if (way) await begin(a, id, way)
    else await a.store.update(id, (t) => ({ ...t, sessionId: S1 }))
    for (let left = 1 + Math.floor(random() * 3); left > 0; left--) {
      const [channelId, root] = pick(places)
      await a.report(channelId, ...some(channelId, root, 1 + Math.floor(random() * 2), random() < 0.3 ? early(root) : () => ++n))
    }
    if (way) await fails(a, id, way)
    const ticket = (await a.store.get(id))!
    await a.close()
    return { ticket, finished }
  }

  it('leave waiting what they leave waiting without it, and it is done when that is nothing', async () => {
    const wrong: string[] = []
    let [waits, over] = [0, 0]
    const [from, to] = (process.env['START_SEEDS'] ?? '1-150').split('-').map(Number)
    const seeds = Array.from({ length: to! - from! + 1 }, (_, i) => from! + i).values()
    const one = async (): Promise<void> => {
      for (const seed of seeds) {
        const { ticket: t } = await play(seed, seed % 2 ? 'a Resume' : 'a Resume that starts over')
        const { ticket: u, finished } = await play(seed, undefined)
        // An older ask can open a thread of a direct message and be answered, and then it waits for what was finished before it. A
        // start that comes to nothing is no reason for that.
        const due = waitingIn(u).every((x) => finished.includes(x)) ? [] : waitingIn(u)
        if (JSON.stringify(waitingIn(t)) !== JSON.stringify(due)) wrong.push(`seed ${seed}: waits for ${waitingIn(t).join(', ') || 'nothing'}, and not for ${due.join(', ') || 'nothing'}`)
        if (t.done === isWaiting(t)) wrong.push(`seed ${seed}: done is ${t.done} and it ${isWaiting(t) ? 'waits' : 'does not wait'}`)
        if (isWaiting(t)) waits++
        else over++
      }
    }
    await Promise.all(Array.from({ length: 6 }, one))
    expect(wrong).toEqual([])
    // It would also find nothing if nothing ever asked, or everything did.
    expect([waits > (to! - from!) / 5, over > (to! - from!) / 5]).toEqual([true, true])
  }, 120_000)
})
