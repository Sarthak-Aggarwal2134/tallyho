// What the window's clicks do when tickets are joined: a Start goes to the one that leads, and "Mark done", "Reopen" and To do are for all of them.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC, type Joined } from '@shared/ipc'
import { othersIn } from '@shared/joined'
import { defaultSettings } from '@shared/settings'
import { isWaiting } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { registerFolders } from '../../src/main/folders/foldersIpc'
import { createDoneDesk, type DoneDesk } from '../../src/main/git/doneDesk'
import { registerIpc, type IpcDeps } from '../../src/main/ipc'
import { createJoinDesk, registerJoined } from '../../src/main/joined/joinDesk'
import { rowIn } from '../../src/main/joined/rowBook'
import { inTurn } from '../../src/main/store/inTurn'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { asks, directTicket, mine, MINUTE, SENT, slackLink, slackTicket, tsAt } from '../shared/slackTickets'

const S = '11111111-1111-4111-8111-111111111111'
const jira = (over: Partial<Ticket> = {}): Ticket => ({ id: 'SHOP-1', source: 'jira', key: 'SHOP-1', title: 'Refunds', createdAt: 1, updatedAt: 1, done: false, ...over })
const slack = (n: number, over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Ann Poe', `Ask ${n}`)], { channelId: `C0CHAN0${n}`, permalink: slackLink(SENT, `C0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: n, updatedAt: n, ...over })
const TO = { joinedTo: 'SHOP-1' }

let root: string
let store: TicketStore
let handlers: Map<string, (e: unknown, ...args: unknown[]) => unknown>
let running: Set<string>
let calls: string[]
let changed: Ticket[]
let said: unknown[][]
let now: number
const call = async <T = Ticket>(channel: string, ...args: unknown[]): Promise<T> => (await handlers.get(channel)!({}, ...args)) as T
const put = async (...tickets: Ticket[]): Promise<void> => void (await Promise.all(tickets.map((t) => store.upsert(t))))
const get = async (id: string): Promise<Ticket> => (await store.get(id))!
const row = async (id: string): Promise<Ticket> => rowIn(await store.listAll(), id)!
/** Its ids, "done" behind each that is. */
const state = async (...ids: string[]): Promise<string[]> => Promise.all(ids.map(async (id) => `${id}${(await get(id)).done ? ' done' : ''}`))

function setup(extra: Partial<IpcDeps> = {}): void {
  handlers = new Map()
  const ipcMain = { handle: (c: string, f: (e: unknown, ...args: unknown[]) => unknown) => void handlers.set(c, f), on: () => undefined }
  const off = () => () => undefined
  const isRunning = (id: string): boolean => running.has(id)
  const sessions = {
    isRunning,
    start: (id: string) => (running.add(id), calls.push(`start ${id}`), store.update(id, (t) => ({ ...t, sessionId: S, done: false }))),
    resume: (id: string) => (running.add(id), calls.push(`resume ${id}`), store.update(id, (t) => ({ ...t, done: false }))),
    lookAtFolder: async (id: string) => void calls.push(`look ${id}`),
    stop: (id: string) => (running.delete(id), void calls.push(`stop ${id}`)),
    ...Object.fromEntries(['onRunningChanged', 'onData', 'onNotice', 'onTicketChanged', 'onStartFailed'].map((name) => [name, off]))
  }
  const heard = (t: Ticket): void => void changed.push(t)
  registerIpc({
    ipcMain,
    broadcast: (channel, ...args) => (channel === IPC.ticketsOnChanged ? heard(args[0] as Ticket) : channel === IPC.systemOnNotice && said.push(args)),
    store,
    settings: {} as IpcDeps['settings'],
    sessions: sessions as unknown as IpcDeps['sessions'],
    claude: { info: async () => ({ problem: undefined }), invalidate: () => undefined } as unknown as IpcDeps['claude'],
    pickRepo: async () => null,
    openFile: async () => undefined,
    now: () => now,
    ...extra
  })
  registerJoined({ ipcMain, desk: createJoinDesk({ store, isRunning, onTicketChanged: heard, now: () => now, sessions: { inTheWay: () => undefined, paste: () => 'ok', busy: () => [], end: () => undefined }, work: { look: async () => [], handover: async () => undefined, page: async () => undefined }, keepFolders: (ids) => ids.forEach((id) => (extra.doneDesk as DoneDesk | undefined)?.keep(id)) }) })
  registerFolders({ ipcMain, desk: { list: () => [{ id: 'own-1', name: 'Pay', madeAt: 1, conversations: [] }] } as never, store, onTicketChanged: heard })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-joined-ipc-'))
  store = createTicketStore(root)
  await store.writeSettings(defaultSettings)
  running = new Set()
  calls = []
  changed = []
  said = []
  now = 1000
  setup()
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('nothing begins behind the row of another ticket', () => {
  it.each([
    ['Start', IPC.ticketsStart, [{ mode: 'no-copy' }]],
    ['Resume', IPC.ticketsResume, []],
    ['a look at its folder', IPC.ticketsLookAtFolder, []],
    ['another folder', IPC.foldersPut, [{ folder: 'own-1' }, false]]
  ])('%s of a joined ticket is refused with the way to it', async (_name, channel, args) => {
    await put(jira(), slack(2, TO))
    await expect(call(channel, 'slack-2', ...args)).rejects.toThrow('SLACK-2 is joined to SHOP-1. Go on there, or separate it first.')
    expect([calls, (await get('slack-2')).inFolder]).toEqual([[], undefined])
    await call(channel, 'SHOP-1', ...args)
  })

  it('one whose lead cannot be found is a ticket like any other, and by itself once it is begun: with the lead back its session is behind no other row', async () => {
    await put(slack(2, { ...TO, toldIn: { sessionId: S, at: 1 } }), slack(3, { ...TO, sessionId: S }), slack(4, TO))
    await call(IPC.ticketsStart, 'slack-2', { mode: 'no-copy' })
    await call(IPC.ticketsResume, 'slack-3')
    expect(calls).toEqual(['start slack-2', 'resume slack-3'])
    // The join is gone for good, and that is said.
    expect(said).toEqual(['slack-2', 'slack-3'].map((id) => [id, expect.stringMatching(/^SLACK-\d was joined to a ticket that is not there, or cannot be read now\. .*joined to nobody from here on\.$/)]))
    await put(jira())
    expect([(await row('slack-2')).id, (await row('slack-3')).id, (await row('slack-4')).id]).toEqual(['slack-2', 'slack-3', 'SHOP-1'])
    expect((await get('slack-2')).toldIn).toBeUndefined()
  })

  it('a join and a Start pressed at the same moment never leave a session under another lead', async () => {
    for (const first of ['join', 'start'] as const) {
      await put(jira(), slack(2))
      running.clear()
      const press = { join: () => call<Joined | { refused: string }>(IPC.joinedJoin, 'SHOP-1', 'slack-2', 'SHOP-1'), start: () => call(IPC.ticketsStart, 'slack-2', { mode: 'no-copy' }) }
      const second = first === 'join' ? 'start' : 'join'
      await Promise.allSettled([press[first](), press[second]()])
      const its = await row('slack-2')
      if (running.has('slack-2')) expect(its.id, first).toBe('slack-2')
      else expect(othersIn(its).map((t) => t.id), first).toEqual(['slack-2'])
    }
  })
})

describe('"Mark done" and the way back are for all of them', () => {
  /** Notes what the desk for the folders hears, and opens the ticket as it does. */
  const deskOf = () => {
    const heard: string[] = []
    return { heard, desk: { marked: async (id: string) => void heard.push(`marked ${id}`), keep: () => undefined, undo: async (id: string, reopen: () => Promise<Ticket>) => (heard.push(`undo ${id}`), reopen()), list: () => [], answer: () => undefined, putAway: () => undefined, removeNow: async () => ({ ok: true as const }) } }
  }

  it('each is noted as today, the session ends, and the answer is the lead', async () => {
    await put(jira({ sessionId: S, todo: { at: 5 } }), slack(2, { ...TO, todo: { at: 6 } }), slack(3, TO), slack(4))
    running.add('SHOP-1')
    const done = await call(IPC.ticketsMarkDone, 'SHOP-1')
    expect([done.id, done.done, await state('SHOP-1', 'slack-2', 'slack-3', 'slack-4')]).toEqual(['SHOP-1', true, ['SHOP-1 done', 'slack-2 done', 'slack-3 done', 'slack-4']])
    const joined = await get('slack-2')
    expect([joined.slack!.doneUpTo, joined.ticked, joined.todo, joined.updatedAt, joined.joinedTo]).toEqual([tsAt(SENT), { at: 6 }, undefined, 1000, 'SHOP-1'])
    expect([calls.includes('stop SHOP-1'), (await row('SHOP-1')).done]).toEqual([true, true])
    expect(changed.map((t) => t.id).sort()).toEqual(['SHOP-1', 'slack-2', 'slack-3'])
  })

  it('"Reopen" opens all: what is not answered waits again, wherever it stands', async () => {
    await put(jira(), slack(2, TO))
    await call(IPC.ticketsMarkDone, 'SHOP-1')
    expect(isWaiting(await row('SHOP-1'))).toBe(false)
    expect((await call(IPC.ticketsReopen, 'SHOP-1')).id).toBe('SHOP-1')
    expect([await state('SHOP-1', 'slack-2'), isWaiting(await row('SHOP-1'))]).toEqual([['SHOP-1', 'slack-2'], true])
  })

  it('right after "Mark done" it takes back that press alone: one that was done before stays so', async () => {
    await put(jira(), slack(2, TO), slack(3, { ...TO, done: true }))
    await call(IPC.ticketsMarkDone, 'SHOP-1')
    expect((await get('slack-3')).updatedAt).toBe(3)
    await call(IPC.doneFolderUndo, 'SHOP-1')
    expect(await state('SHOP-1', 'slack-2', 'slack-3')).toEqual(['SHOP-1', 'slack-2', 'slack-3 done'])
    // Another day nobody knows which press that was.
    await call(IPC.ticketsMarkDone, 'SHOP-1')
    setup()
    await call(IPC.ticketsReopen, 'SHOP-1')
    expect(await state('SHOP-1', 'slack-2', 'slack-3')).toEqual(['SHOP-1', 'slack-2', 'slack-3'])
  })

  it('the clean-up asks for the folder of each by itself, and Undo is for each too', async () => {
    const { heard, desk } = deskOf()
    setup({ doneDesk: desk })
    await put(jira(), slack(2, TO), slack(3, { ...TO, done: true }))
    await call(IPC.ticketsMarkDone, 'SHOP-1')
    expect(heard.sort()).toEqual(['marked SHOP-1', 'marked slack-2'])
    heard.length = 0
    // "Undo" stands at the folder of one of them.
    await call(IPC.doneFolderUndo, 'slack-2')
    expect([heard.sort(), await state('SHOP-1', 'slack-2', 'slack-3')]).toEqual([['undo SHOP-1', 'undo slack-2'], ['SHOP-1', 'slack-2', 'slack-3 done']])
  })

  it('when one cannot be written the row stays open, and says so', async () => {
    await put(jira(), slack(2, TO))
    const update = store.update
    store.update = (id, fn) => (id === 'SHOP-1' ? Promise.reject(new Error('disk full')) : update(id, fn))
    await expect(call(IPC.ticketsMarkDone, 'SHOP-1')).rejects.toThrow('disk full')
    expect([await state('SHOP-1', 'slack-2'), (await row('SHOP-1')).done]).toEqual([['SHOP-1', 'slack-2 done'], false])
    store.update = update
    await call(IPC.ticketsMarkDone, 'SHOP-1')
    expect((await row('SHOP-1')).done).toBe(true)
  })

  describe('"Undo" gives back all that the user had marked, and only that', () => {
    /** Of the row of SHOP-1: which are done, and whether somebody waits there. */
    const seen = async (...ids: string[]): Promise<unknown[]> => [...(await state(...ids)), isWaiting(await row('SHOP-1'))]
    /** The writes of these tickets fail while `work` runs. */
    async function failing<T>(ids: string[], work: () => Promise<T>): Promise<T> {
      const { update } = store
      store.update = (id, fn) => (ids.includes(id) ? Promise.reject(new Error('disk full')) : update(id, fn))
      return work().finally(() => (store.update = update))
    }

    it('after a second press, right after the first or in the same moment from another window', async () => {
      await put(jira(), slack(2, TO))
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await call(IPC.doneFolderUndo, 'SHOP-1')
      expect(await seen('SHOP-1', 'slack-2')).toEqual(['SHOP-1', 'slack-2', true])
      await Promise.all([call(IPC.ticketsMarkDone, 'SHOP-1'), call(IPC.ticketsMarkDone, 'slack-2'), call(IPC.ticketsMarkDone, 'SHOP-1')])
      expect(await state('SHOP-1', 'slack-2')).toEqual(['SHOP-1 done', 'slack-2 done'])
      await call(IPC.doneFolderUndo, 'slack-2')
      expect(await seen('SHOP-1', 'slack-2')).toEqual(['SHOP-1', 'slack-2', true])
    })

    it('after a press that failed half way, and the same press again', async () => {
      await put(jira(), slack(2, TO), slack(3, { ...TO, done: true }))
      await expect(failing(['SHOP-1'], () => call(IPC.ticketsMarkDone, 'SHOP-1'))).rejects.toThrow('disk full')
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await call(IPC.doneFolderUndo, 'SHOP-1')
      expect(await seen('SHOP-1', 'slack-2', 'slack-3')).toEqual(['SHOP-1', 'slack-2', 'slack-3 done', true])
    })

    it('after an Undo that failed at one of them: it opens the others and names that one, and the next press goes on with it', async () => {
      await put(jira(), slack(2, TO), slack(4, TO))
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await expect(failing(['slack-2'], () => call(IPC.doneFolderUndo, 'SHOP-1'))).rejects.toThrow('SLACK-2 is still done, as this went wrong: disk full. “Mark done” and then “Reopen” tries it again.')
      expect(await state('SHOP-1', 'slack-2', 'slack-4')).toEqual(['SHOP-1', 'slack-2 done', 'slack-4'])
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await call(IPC.ticketsReopen, 'SHOP-1')
      expect(await seen('SHOP-1', 'slack-2', 'slack-4')).toEqual(['SHOP-1', 'slack-2', 'slack-4', true])
    })

    it('when none could be opened it says so, and "Reopen" is still there', async () => {
      await put(jira(), slack(2, TO))
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await expect(failing(['SHOP-1', 'slack-2'], () => call(IPC.ticketsReopen, 'SHOP-1'))).rejects.toThrow(/^SHOP-1 is still done, as this went wrong: disk full\. SLACK-2 is still done, as this went wrong: disk full\.$/)
      await call(IPC.ticketsReopen, 'SHOP-1')
      expect(await state('SHOP-1', 'slack-2')).toEqual(['SHOP-1', 'slack-2'])
    })

    it('a second Undo, from a window that is behind, opens nothing more', async () => {
      await put(jira(), slack(2, TO), slack(3, { ...TO, done: true }))
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await call(IPC.doneFolderUndo, 'SHOP-1')
      expect((await call(IPC.doneFolderUndo, 'SHOP-1')).id).toBe('SHOP-1')
      expect(await state('SHOP-1', 'slack-2', 'slack-3')).toEqual(['SHOP-1', 'slack-2', 'slack-3 done'])
    })

    it('one that a report has opened since is a new beginning: what an earlier press had marked stays done', async () => {
      await put(jira(), slack(2, TO), slack(3, TO))
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      for (const id of ['SHOP-1', 'slack-2']) await store.update(id, (t) => ({ ...t, done: false }))
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await call(IPC.doneFolderUndo, 'SHOP-1')
      expect(await state('SHOP-1', 'slack-2', 'slack-3')).toEqual(['SHOP-1', 'slack-2', 'slack-3 done'])
    })

    it('goes by the ticket and not by its row: what was marked by itself is no matter of the row that it is joined to later', async () => {
      await put(jira(), slack(2), slack(3))
      await call(IPC.ticketsMarkDone, 'slack-2')
      await store.update('slack-2', (t) => ({ ...t, ...TO }))
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await call(IPC.doneFolderUndo, 'SHOP-1')
      expect(await state('SHOP-1', 'slack-2')).toEqual(['SHOP-1', 'slack-2 done'])
      // Its own Undo is still there, and "Reopen" of a row that nobody has marked as one opens all of it.
      await call(IPC.doneFolderUndo, 'slack-2')
      expect(await state('SHOP-1', 'slack-2')).toEqual(['SHOP-1', 'slack-2'])
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await call(IPC.ticketsMarkDone, 'slack-3')
      await store.update('slack-3', (t) => ({ ...t, ...TO }))
      await call(IPC.ticketsReopen, 'SHOP-1')
      expect(await state('SHOP-1', 'slack-2', 'slack-3')).toEqual(['SHOP-1', 'slack-2', 'slack-3'])
    })

    it('a lead that was done already stays so, with all that was finished in it; the row is open for the other one', async () => {
      await put({ ...slack(1), sessionId: S, done: true, slack: { ...slack(1).slack!, doneUpTo: tsAt(SENT) } }, slack(2, { joinedTo: 'slack-1' }))
      await call(IPC.ticketsMarkDone, 'slack-1')
      await call(IPC.doneFolderUndo, 'slack-1')
      expect([await state('slack-1', 'slack-2'), (await row('slack-1')).done, isWaiting(await get('slack-1'))]).toEqual([['slack-1 done', 'slack-2'], false, false])
    })

    it('what a report had left finished in an open one is finished again', async () => {
      const finished = { ...slack(1), slack: { ...slack(1).slack!, doneUpTo: tsAt(SENT), finished: true as const } }
      await put(finished, slack(2, { joinedTo: 'slack-1' }))
      await call(IPC.ticketsMarkDone, 'slack-1')
      await call(IPC.doneFolderUndo, 'slack-1')
      expect([await state('slack-1', 'slack-2'), isWaiting(await get('slack-1')), isWaiting(await get('slack-2'))]).toEqual([['slack-1', 'slack-2'], false, true])
    })
  })

  describe('the folder of a joined ticket', () => {
    /** The real desk, with the ten seconds of all in `timers`. */
    async function withDesk(): Promise<{ removed: string[]; states: () => string[]; wait: () => Promise<void> }> {
      const removed: string[] = []
      const timers = new Set<() => void>()
      const desk = createDoneDesk({
        choice: async () => 'remove',
        remover: { mayGo: async () => ({ ok: true }), removeOf: async (id, isStill) => ((await isStill()) ? (removed.push(id), { ok: true }) : { ok: false, reason: 'not wanted' }) },
        makeAgain: async () => ({ ok: false }) as never,
        onTicket: () => undefined,
        onChanged: () => undefined,
        setTimer: (fn) => (timers.add(fn), () => void timers.delete(fn)),
        onError: () => undefined
      })
      setup({ doneDesk: desk })
      const wait = async (): Promise<void> => {
        for (const fn of [...timers]) fn()
        await desk.ending()
      }
      return { removed, states: () => desk.list().map((x) => `${x.ticketId} ${x.state.is}`).sort(), wait }
    }
    const FOLDER = { worktreePath: '/x/w', repoPath: '/x', branch: 'b' }

    it('stays after "Undo" though another one could not be opened', async () => {
      const { removed, states, wait } = await withDesk()
      await put(jira(FOLDER), slack(2, { ...TO, ...FOLDER }), slack(3, { ...TO, ...FOLDER }))
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await vi.waitFor(() => expect(states()).toEqual(['SHOP-1 waits', 'slack-2 waits', 'slack-3 waits']))
      const { update } = store
      store.update = (id, fn) => (id === 'SHOP-1' ? Promise.reject(new Error('disk full')) : update(id, fn))
      await expect(call(IPC.doneFolderUndo, 'slack-2')).rejects.toThrow('SHOP-1 is still done')
      await wait()
      expect([removed, await state('slack-2', 'slack-3')]).toEqual([[], ['slack-2', 'slack-3']])
    })

    it.each<[string, Ticket[], string]>([
      ['a ticket by itself', [slack(1, FOLDER)], 'slack-1'],
      ['all of a row', [jira(FOLDER), slack(2, { ...TO, ...FOLDER })], 'slack-2']
    ])('of %s stays when "Undo" has to wait for its turn past the ten seconds', async (_n, tickets, pressed) => {
      const { removed, states, wait } = await withDesk()
      await put(...tickets)
      await call(IPC.ticketsMarkDone, tickets[0]!.id)
      await vi.waitFor(() => expect(states()).toEqual(tickets.map((t) => `${t.id} waits`)))
      let go = (): void => undefined
      const busy = inTurn(() => new Promise<void>((done) => (go = done)))
      await vi.waitFor(() => expect(go.name).not.toBe('go'))
      const undone = call(IPC.doneFolderUndo, pressed)
      await wait()
      go()
      await Promise.all([busy, undone])
      expect([removed, await state(...tickets.map((t) => t.id))]).toEqual([[], tickets.map((t) => t.id)])
    })

    it('is asked for once more when the press that failed half way is pressed again', async () => {
      const { states } = await withDesk()
      await put(jira(FOLDER), slack(2, { ...TO, ...FOLDER }))
      const { update } = store
      store.update = (id, fn) => (id === 'SHOP-1' ? Promise.reject(new Error('disk full')) : update(id, fn))
      await expect(call(IPC.ticketsMarkDone, 'SHOP-1')).rejects.toThrow('disk full')
      store.update = update
      expect(states()).toEqual([])
      await call(IPC.ticketsMarkDone, 'SHOP-1')
      await vi.waitFor(() => expect(states()).toEqual(['SHOP-1 waits', 'slack-2 waits']))
    })

    it.each([['the lead', 'SHOP-1'], ['the one that is joined to it', 'slack-2']])('stays when a join comes within the ten seconds of %s', async (_name, done) => {
      const { removed, states, wait } = await withDesk()
      await put(jira({ sessionId: S, ...FOLDER }), slack(2, FOLDER))
      await call(IPC.ticketsMarkDone, done)
      await vi.waitFor(() => expect(states()).toEqual([`${done} waits`]))
      expect(await call<Joined>(IPC.joinedJoin, 'SHOP-1', 'slack-2', 'SHOP-1')).toMatchObject({ lead: 'SHOP-1' })
      expect([(await row('SHOP-1')).done, states()]).toEqual([false, []])
      await wait()
      expect(removed).toEqual([])
    })
  })

  it('one by itself is marked as before, also when it is done already', async () => {
    await put(slack(2))
    await call(IPC.ticketsMarkDone, 'slack-2')
    now = 2000
    expect((await call(IPC.ticketsMarkDone, 'slack-2')).updatedAt).toBe(2000)
  })
})

describe('To do', () => {
  const [FIRST, SECOND] = [tsAt(SENT), tsAt(SENT + MINUTE)]
  const two = (over: Partial<Ticket> = {}): Ticket => ({ ...slack(2, over), slack: { ...slack(2).slack!, messages: [asks('Ann Poe', 'one'), asks('Ann Poe', 'two', SENT + MINUTE)] } })

  it('a message is tagged in the ticket that has it, whichever of them is named', async () => {
    await put(jira(), two(TO))
    await call(IPC.ticketsSetTodo, 'SHOP-1', true, FIRST)
    await call(IPC.ticketsSetTodo, 'slack-2', true, SECOND)
    expect([(await get('slack-2')).todo?.messages, (await get('SHOP-1')).todo, (await row('SHOP-1')).todo?.messages]).toEqual([[FIRST, SECOND], undefined, [FIRST, SECOND]])
    await call(IPC.ticketsSetTodo, 'SHOP-1', false, FIRST)
    expect((await get('slack-2')).todo?.messages).toEqual([SECOND])
    await expect(call(IPC.ticketsSetTodo, 'SHOP-1', true, '1700009999.000100')).rejects.toThrow('not in this ticket')
  })

  it('the button of the row takes all out, and the next press gives the messages back', async () => {
    await put(jira({ todo: { at: 5 } }), two({ ...TO, todo: { at: 6, messages: [FIRST] } }))
    await call(IPC.ticketsSetTodo, 'SHOP-1', false)
    expect((await row('SHOP-1')).todo).toBeUndefined()
    await call(IPC.ticketsSetTodo, 'SHOP-1', true)
    expect([(await get('slack-2')).todo, (await get('SHOP-1')).todo]).toEqual([{ at: 6, messages: [FIRST] }, undefined])
    await call(IPC.ticketsSetTodo, 'SHOP-1', false)
    await store.update('slack-2', (t) => ({ ...t, updatedAt: 77 }))
    // After news it is about something else.
    await call(IPC.ticketsSetTodo, 'SHOP-1', true)
    expect([(await get('slack-2')).todo, (await get('SHOP-1')).todo]).toEqual([undefined, { at: 1000 }])
  })

  it('a done row that is put there is open again, all of it, with what was ticked off', async () => {
    await put(jira(), two({ ...TO, todo: { at: 6, messages: [FIRST] } }))
    await call(IPC.ticketsMarkDone, 'SHOP-1')
    await call(IPC.ticketsSetTodo, 'SHOP-1', true)
    expect([await state('SHOP-1', 'slack-2'), (await get('slack-2')).todo?.messages, isWaiting(await row('SHOP-1'))]).toEqual([['SHOP-1', 'slack-2'], [FIRST], true])
  })

  it('on the row leaves finished what was: of a done lead, and of a done one of them that the last press has not marked', async () => {
    const own = { ...slack(1), done: true, slack: { ...slack(1).slack!, doneUpTo: FIRST } }
    await put(own, slack(2, { joinedTo: 'slack-1', slack: { ...slack(2).slack!, messages: [asks('Ann Poe', 'x'), mine('done', SENT + MINUTE)] } }), slack(3, { joinedTo: 'slack-1', done: true }))
    await call(IPC.ticketsSetTodo, 'slack-1', true)
    expect([await state('slack-1', 'slack-2', 'slack-3'), (await row('slack-1')).todo !== undefined, isWaiting(await row('slack-1'))]).toEqual([['slack-1', 'slack-2', 'slack-3 done'], true, false])
    await call(IPC.ticketsMarkDone, 'slack-1')
    await call(IPC.ticketsSetTodo, 'slack-1', true)
    expect([await state('slack-1', 'slack-2', 'slack-3'), (await row('slack-1')).todo !== undefined, isWaiting(await row('slack-1'))]).toEqual([['slack-1', 'slack-2', 'slack-3 done'], true, false])
  })

  describe('of a message that two of them have, as the user\'s own in two tickets of one direct message', () => {
    const at = SENT + 5 * MINUTE
    const one = (n: number, over: Partial<Ticket> = {}): Ticket => directTicket([asks('Jane Doe', `ask ${n}`, SENT + n), mine('I look at both', at)], {}, { id: `dm-${n}`, key: `SLACK-${n}`, createdAt: n, updatedAt: n, ...over })
    const tags = async (): Promise<unknown[]> => [(await get('dm-1')).todo?.messages, (await get('dm-2')).todo?.messages]

    it('it is set at each, and taken off at each, whichever was named', async () => {
      await put(one(1), one(2, { joinedTo: 'dm-1' }))
      await call(IPC.ticketsSetTodo, 'dm-2', true, tsAt(at))
      expect(await tags()).toEqual([[tsAt(at)], [tsAt(at)]])
      await call(IPC.ticketsSetTodo, 'dm-1', false, tsAt(at))
      expect([await tags(), (await row('dm-1')).todo]).toEqual([[undefined, undefined], undefined])
    })

    it('one that has it alone, from before the join, gives it back at the message too', async () => {
      await put(one(1), one(2, { joinedTo: 'dm-1', todo: { at: 5, messages: [tsAt(at)] } }))
      await call(IPC.ticketsSetTodo, 'dm-1', false, tsAt(at))
      expect((await row('dm-1')).todo).toBeUndefined()
    })

    it('a done one of them is not opened for it while another one is open, and when it cannot be set at one it is at none', async () => {
      await put(one(1), one(2, { joinedTo: 'dm-1', done: true }), one(3, { joinedTo: 'dm-1', todo: { at: 5, messages: Array.from({ length: 30 }, (_, i) => tsAt(SENT + i * 1000 + 7)) } }))
      await expect(call(IPC.ticketsSetTodo, 'dm-1', true, tsAt(at))).rejects.toThrow('At most 30')
      expect(await tags()).toEqual([undefined, undefined])
      await store.update('dm-3', (t) => ({ ...t, todo: undefined }))
      await call(IPC.ticketsSetTodo, 'dm-1', true, tsAt(at))
      expect([await tags(), await state('dm-1', 'dm-2', 'dm-3')]).toEqual([[[tsAt(at)], undefined], ['dm-1', 'dm-2 done', 'dm-3']])
    })
  })

  it('a message of a done joined ticket that is tagged opens that one, and the lead with it', async () => {
    await put({ ...jira(), done: true }, { ...two(TO), done: true }, slack(3, { ...TO, done: true, slack: { ...slack(3).slack!, messages: [asks('Bob Loe', 'x', SENT + 5 * MINUTE), mine('y', SENT + 6 * MINUTE)] } }))
    await call(IPC.ticketsSetTodo, 'slack-2', true, FIRST)
    expect(await state('SHOP-1', 'slack-2', 'slack-3')).toEqual(['SHOP-1', 'slack-2', 'slack-3 done'])
  })
})
