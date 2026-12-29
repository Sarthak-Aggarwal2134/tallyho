// The user joins tickets, takes that back, and separates them: what is written then, and what never is.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '@shared/ipc'
import { othersIn } from '@shared/joined'
import type { TdEvent } from '@shared/events'
import type { Ticket } from '@shared/ticket'
import type { Busy } from '@shared/whoLeads'
import { createJoinDesk, registerJoined, type JoinDesk, type JoinDeskDeps } from '../../src/main/joined/joinDesk'
import { rowIn } from '../../src/main/joined/rowBook'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { whyRefused } from '../../src/main/windows/gate'
import { asks, slackLink, slackTicket, SENT } from '../shared/slackTickets'

const S = '11111111-1111-4111-8111-111111111111'
const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: 'Refunds', createdAt: n, updatedAt: n, done: false, ...over })
/** With all that a ticket can have of the user's: tags, a folder of the list, a branch. */
const slack = (n: number, over: Partial<Ticket> = {}): Ticket =>
  slackTicket([asks('Ann Poe', `Ask ${n}`)], { channelId: `C0CHAN0${n}`, permalink: slackLink(SENT, `C0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: 10 + n, updatedAt: 10 + n, todo: { at: 5 }, inFolder: 'own-1', ...over })

let root: string
let store: TicketStore
let running: string[]
let changed: string[]
let desk: JoinDesk
/** What is typed into which session, and what stands in the way of that. */
let typed: string[]
let inTheWay: 'question' | 'paste' | 'text' | undefined
let pasted: 'ok' | 'not-ready' | 'trust-question'
/** By its id: what an end of its session would cut off. */
let busy: Record<string, Busy[]>
let ended: string[]
const others = (): Pick<JoinDeskDeps, 'now' | 'sessions' | 'work'> => ({
  now: () => 500,
  sessions: {
    inTheWay: () => inTheWay,
    paste: (id, text) => (pasted === 'ok' && typed.push(`${id}: ${text}`), pasted),
    busy: (id) => busy[id] ?? [],
    // Its process is still there for a moment.
    end: (id) => void ended.push(id)
  },
  work: { look: async (ids) => ids.map((ticketId) => ({ ticketId, folder: 'gone' })), page: async () => undefined, handover: async (t) => (t.sessionId === undefined ? undefined : { text: `(what ${t.key} knew)` }) }
})
const fileOf = (id: string): string => join(root, 'tickets', id, 'ticket.json')
const textOf = (id: string): Promise<string> => readFile(fileOf(id), 'utf8')
const put = async (...tickets: Ticket[]): Promise<void> => void (await Promise.all(tickets.map((t) => store.upsert(t))))
/** "SHOP-1: slack-2, slack-3", for each row with more than one ticket. */
const groups = async (): Promise<string[]> => {
  const all = await store.listAll()
  return all.map((t) => rowIn(all, t.id)!).filter((row, i, rows) => rows.findIndex((x) => x.id === row.id) === i && othersIn(row).length > 0).map((row) => `${row.id}: ${othersIn(row).map((t) => t.id).join(', ')}`)
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-join-'))
  store = createTicketStore(root)
  running = []
  changed = []
  ;[typed, inTheWay, pasted] = [[], undefined, 'ok']
  ;[busy, ended] = [{}, []]
  desk = createJoinDesk({ store, isRunning: (id) => running.includes(id), onTicketChanged: (t) => void changed.push(t.id), ...others() })
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

describe('joining', () => {
  it('writes who leads into the other one, and nothing else, whichever of the two was asked on', async () => {
    for (const [a, b] of [['SHOP-1', 'slack-2'], ['slack-2', 'SHOP-1']] as const) {
      await put(jira(1), slack(2))
      const [lead, other] = [await textOf('SHOP-1'), JSON.parse(await textOf('slack-2')) as object]
      changed = []
      expect(await desk.join(a, b, 'SHOP-1')).toMatchObject({ lead: 'SHOP-1' })
      expect(await textOf('SHOP-1')).toBe(lead)
      expect(JSON.parse(await textOf('slack-2'))).toEqual({ ...other, joinedTo: 'SHOP-1' })
      expect([await groups(), changed]).toEqual([['SHOP-1: slack-2'], ['slack-2']])
      await desk.separate('slack-2')
    }
  })

  it('several with one press, and one "Undo" takes back all of it', async () => {
    await put(jira(1), slack(2), slack(3), slack(4, { joinedTo: 'slack-3' }))
    const before = await Promise.all(['slack-2', 'slack-3', 'slack-4'].map(textOf))
    const r = (await desk.join('SHOP-1', 'slack-2', 'SHOP-1', ['slack-4'])) as { n: number }
    expect(await groups()).toEqual(['SHOP-1: slack-2, slack-3, slack-4'])
    expect(await desk.join('SHOP-1', 'slack-2', 'SHOP-1', ['slack-4'])).toEqual({ refused: 'Two of these are joined already.' })
    await desk.undo(r.n)
    expect(await Promise.all(['slack-2', 'slack-3', 'slack-4'].map(textOf))).toEqual(before)
  })

  it('says of a ticket that was separated which are apart now', async () => {
    await put(jira(1), slack(2, { joinedTo: 'SHOP-1' }), slack(3, { joinedTo: 'SHOP-1' }))
    const told: unknown[] = []
    const telling = createJoinDesk({ store, isRunning: () => false, onTicketChanged: () => undefined, ...others(), onApart: (ids) => void told.push(ids) })
    await telling.separate('slack-2')
    expect(told).toEqual([['slack-2', 'SHOP-1', 'slack-3']])
  })

  it('says of an "Undo" too what was taken apart, and of a join nothing', async () => {
    await put(jira(1), slack(2), slack(3), slack(4, { joinedTo: 'slack-3' }))
    const told: string[][] = []
    const telling = createJoinDesk({ store, isRunning: () => false, onTicketChanged: () => undefined, ...others(), onApart: (ids) => void told.push(ids) })
    const r = (await telling.join('SHOP-1', 'slack-2', 'SHOP-1', ['slack-3'])) as { n: number }
    expect(told).toEqual([])
    await telling.undo(r.n)
    expect(told).toEqual([['SHOP-1', 'slack-2', 'slack-3', 'slack-4']])
  })

  it('with one that is joined means its lead, and a lead brings its own along: there is no chain', async () => {
    await put(jira(1), slack(2), slack(3), slack(4))
    await desk.join('slack-2', 'slack-3', 'slack-2')
    expect(await groups()).toEqual(['slack-2: slack-3'])
    await desk.join('slack-3', 'SHOP-1', 'SHOP-1')
    expect(await groups()).toEqual(['SHOP-1: slack-2, slack-3'])
    await desk.join('slack-4', 'slack-3', 'SHOP-1')
    expect((await store.listAll()).map((t) => [t.id, t.joinedTo]).filter(([, to]) => to !== undefined).sort()).toEqual([['slack-2', 'SHOP-1'], ['slack-3', 'SHOP-1'], ['slack-4', 'SHOP-1']])
  })

  it('one that has the session leads, also when it was joined to another one until now', async () => {
    await put(jira(1), slack(2, { sessionId: S, joinedTo: 'SHOP-1' }), slack(3))
    expect(await desk.join('slack-3', 'SHOP-1', 'slack-2')).toMatchObject({ lead: 'slack-2' })
    expect(await groups()).toEqual(['slack-2: SHOP-1, slack-3'])
    expect((await store.get('slack-2'))!.joinedTo).toBeUndefined()
  })

  it('two with a session are not joined by a press that has not said which one is paused', async () => {
    await put(jira(1, { sessionId: S }), slack(2), slack(3))
    await desk.join('SHOP-1', 'slack-2', 'SHOP-1')
    running = ['slack-3']
    expect(await desk.join('slack-2', 'slack-3', 'SHOP-1')).toEqual({ refused: 'SLACK-3 has a session of its own, so nothing was joined. Look again, then press Join.' })
    expect([await groups(), ended]).toEqual([['SHOP-1: slack-2'], []])
  })

  it('when another one would lead by now than the window has said, nothing is joined', async () => {
    await put(jira(1), slack(2, { sessionId: S }))
    expect(await desk.join('SHOP-1', 'slack-2', 'SHOP-1')).toEqual({ refused: 'SLACK-2 leads, as it has the session. That is new, so nothing was joined. Look again, then press Join.' })
    expect(await groups()).toEqual([])
  })

  it('what is joined already, gone, or waits for its issue in Jira is refused in words', async () => {
    await put(jira(1), slack(2), { ...jira(3), source: 'manual', key: 'TD-3', jiraNew: { site: 'https://x.atlassian.net', key: 'SHOP', title: 'x', at: 1, isOpen: true } })
    await desk.join('SHOP-1', 'slack-2', 'SHOP-1')
    expect(await desk.join('SHOP-1', 'slack-2', 'SHOP-1')).toEqual({ refused: 'These two are joined already.' })
    expect(await desk.join('SHOP-1', 'SHOP-1', 'SHOP-1')).toEqual({ refused: 'These two are joined already.' })
    expect(await desk.join('SHOP-1', 'SHOP-9', 'SHOP-1')).toEqual({ refused: 'One of these tickets is not there any more.' })
    expect(await desk.join('SHOP-1', 'SHOP-3', 'SHOP-1')).toEqual({ refused: 'Jira may have made an issue for TD-3. Say on its page first whether it is there.' })
    expect(await groups()).toEqual(['SHOP-1: slack-2'])
  })

  describe('a `joinedTo` in a form that this version does not know', () => {
    const REFUSED = (key: string): object => ({ refused: `${key} is joined in a way that this version of the app does not know, as a newer one wrote it. So nothing was joined.` })
    it.each<[string, unknown]>([['a group', { group: 'g-1' }], ['a list', ['SHOP-9']], ['a word that is no id', '../x'], ['null', null]])('%s is never written over: joining is refused, on either side, and says why', async (_name, joinedTo) => {
      await put(jira(1, { joinedTo }), slack(2), slack(3, { joinedTo }))
      const before = await Promise.all(['SHOP-1', 'slack-2', 'slack-3'].map(textOf))
      expect(await desk.join('SHOP-1', 'slack-2', 'SHOP-1')).toEqual(REFUSED('SHOP-1'))
      expect(await desk.join('slack-2', 'SHOP-1', 'SHOP-1')).toEqual(REFUSED('SHOP-1'))
      expect(await desk.join('slack-2', 'slack-3', 'slack-2')).toEqual(REFUSED('SLACK-3'))
      expect(await desk.separate('SHOP-1')).toEqual({ refused: 'SHOP-1 is joined to no other ticket.' })
      expect([await Promise.all(['SHOP-1', 'slack-2', 'slack-3'].map(textOf)), changed]).toEqual([before, []])
    })

    it('that is written in this very moment is seen too, and what the join has written by then is taken back', async () => {
      await put(jira(1), slack(2), slack(3, { joinedTo: 'slack-2' }))
      const { update } = store
      store.update = async (id, fn) => {
        if (id === 'slack-3') await update('slack-3', (t) => ({ ...t, joinedTo: { group: 'g-1' } }))
        return update(id, fn)
      }
      expect(await desk.join('SHOP-1', 'slack-2', 'SHOP-1')).toEqual(REFUSED('SLACK-3'))
      expect([(await store.get('slack-2'))!.joinedTo, (await store.get('slack-3'))!.joinedTo]).toEqual([undefined, { group: 'g-1' }])
    })
  })

  it('a file that cannot be written leaves all as it was', async () => {
    await put(jira(1), slack(2), slack(3))
    await desk.join('slack-2', 'slack-3', 'slack-2')
    const before = [await textOf('slack-2'), await textOf('slack-3')]
    const failing: TicketStore = { ...store, update: (id, fn) => (id === 'slack-3' ? Promise.reject(new Error('disk full')) : store.update(id, fn)) }
    const broken = createJoinDesk({ store: failing, isRunning: () => false, onTicketChanged: () => undefined, ...others() })
    await expect(broken.join('SHOP-1', 'slack-2', 'SHOP-1')).rejects.toThrow('disk full')
    expect([await textOf('slack-2'), await textOf('slack-3')]).toEqual(before)
    expect(await groups()).toEqual(['slack-2: slack-3'])
  })

  it('one that is started in this very moment is not joined under another one', async () => {
    await put(jira(1), slack(2))
    const late: TicketStore = { ...store, update: (id, fn) => store.update(id, (cur) => ((running = ['slack-2']), fn(cur))) }
    const slow = createJoinDesk({ store: late, isRunning: (id) => running.includes(id), onTicketChanged: () => undefined, ...others() })
    expect(await slow.join('SHOP-1', 'slack-2', 'SHOP-1')).toEqual({ refused: 'SLACK-2 was started just now, so nothing was joined. Look again, then press Join.' })
    expect(await groups()).toEqual([])
  })
})

describe('separating', () => {
  it('brings a ticket back to the byte, and the others stay', async () => {
    await put(jira(1), slack(2), slack(3))
    // As the app writes it, whoever wrote it before.
    await store.update('slack-2', (t) => t)
    const before = await textOf('slack-2')
    await desk.join('SHOP-1', 'slack-2', 'SHOP-1')
    await desk.join('SHOP-1', 'slack-3', 'SHOP-1')
    await store.update('slack-2', (t) => ({ ...t, toldIn: { sessionId: S, at: 1 } }))
    expect(await desk.separate('slack-2')).toMatchObject({ id: 'slack-2' })
    expect(await textOf('slack-2')).toBe(before)
    expect(await groups()).toEqual(['SHOP-1: slack-3'])
  })

  it('of the lead, or of one that is joined to nobody, does nothing', async () => {
    await put(jira(1), slack(2, { joinedTo: 'SHOP-1' }))
    expect(await desk.separate('SHOP-1')).toEqual({ refused: 'SHOP-1 is joined to no other ticket.' })
    expect(await desk.separate('SHOP-9')).toEqual({ refused: 'That ticket is not there any more.' })
    expect(await groups()).toEqual(['SHOP-1: slack-2'])
  })
})

describe('"Undo" right after a join', () => {
  it('brings back all that the press has changed, to the byte', async () => {
    await put(jira(1), slack(2), slack(3))
    for (const id of ['SHOP-1', 'slack-2', 'slack-3']) await store.update(id, (t) => t)
    await desk.join('slack-2', 'slack-3', 'slack-2')
    const before = await Promise.all(['SHOP-1', 'slack-2', 'slack-3'].map(textOf))
    const joined = await desk.join('slack-2', 'SHOP-1', 'SHOP-1')
    expect(await groups()).toEqual(['SHOP-1: slack-2, slack-3'])
    expect(await desk.undo('n' in joined ? joined.n : 0)).toEqual({ ok: true })
    expect(await Promise.all(['SHOP-1', 'slack-2', 'slack-3'].map(textOf))).toEqual(before)
    expect(await groups()).toEqual(['slack-2: slack-3'])
  })

  it('says when the text for Claude may still stand in its prompt, and says nothing once that was sent, or went with the session', async () => {
    const at = (kind: 'prompt' | 'session-end') => store.appendEvent('SHOP-1', (kind === 'prompt' ? { kind, at: 600, sessionId: S, text: 'x', fromHelper: false } : { kind, at: 600, sessionId: S }) as TdEvent)
    await put(jira(1, { sessionId: S }), slack(2), slack(3), slack(4), slack(5))
    running = ['SHOP-1']
    const undone = async (id: string, between: () => Promise<unknown> = async () => undefined): Promise<object> => {
      const joined = await desk.join('SHOP-1', id, 'SHOP-1')
      await between()
      return desk.undo('n' in joined ? joined.n : 0)
    }
    expect(await undone('slack-2')).toEqual({ ok: true, draftStays: true })
    // Typed by "Tell Claude", after something was in the way.
    inTheWay = 'text'
    expect(await undone('slack-3')).toEqual({ ok: true })
    inTheWay = 'text'
    expect(await undone('slack-3', async () => ((inTheWay = undefined), desk.tell('SHOP-1')))).toEqual({ ok: true, draftStays: true })
    expect(await undone('slack-4', async () => (running = []))).toEqual({ ok: true })
    running = ['SHOP-1']
    expect(await undone('slack-5', () => at('prompt'))).toEqual({ ok: true })
    await store.settled('SHOP-1')
  })

  it('is refused once a ticket was started that would be behind the row of another one again', async () => {
    await put(slack(2, { joinedTo: 'SHOP-9' }), slack(3))
    const r = await desk.join('slack-3', 'slack-2', 'slack-2')
    await store.update('slack-2', (t) => ({ ...t, sessionId: S }))
    expect(await desk.undo('n' in r ? r.n : 0)).toEqual({ refused: 'SLACK-2 was started since, so nothing was taken back. "Separate" brings back each of the others.' })
    expect(await groups()).toEqual(['slack-2: slack-3'])
  })

  it('counts for the last join alone, once, and leaves what was changed since', async () => {
    await put(jira(1), slack(2), slack(3))
    const first = await desk.join('SHOP-1', 'slack-2', 'SHOP-1')
    const second = await desk.join('SHOP-1', 'slack-3', 'SHOP-1')
    const [n1, n2] = [first, second].map((r) => ('n' in r ? r.n : 0)) as [number, number]
    const over = { refused: 'There is nothing to take back any more. "Separate" does it.' }
    expect(await desk.undo(n1)).toEqual(over)
    await desk.separate('slack-3')
    await store.update('slack-3', (t) => ({ ...t, joinedTo: 'slack-2' }))
    expect(await desk.undo(n2)).toEqual({ ok: true })
    expect((await store.get('slack-3'))!.joinedTo).toBe('slack-2')
    expect(await desk.undo(n2)).toEqual(over)
  })

  describe('when a write fails half way', () => {
    /** The writes that fail, as "slack-5#1": the first one of that ticket. */
    let failing: string[]
    let told: string[][]
    let shaky: JoinDesk
    const ids = ['SHOP-1', 'slack-2', 'slack-3', 'slack-4', 'slack-5', 'slack-6']
    let before: string[]
    beforeEach(async () => {
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      ;[failing, told] = [[], []]
      await put(jira(1), slack(2), slack(3), slack(4, { joinedTo: 'slack-3' }), slack(5), slack(6))
      before = await Promise.all(ids.map(textOf))
      const writes: string[] = []
      const update: TicketStore['update'] = (id, change) => (writes.push(id), failing.includes(`${id}#${writes.filter((x) => x === id).length}`) ? Promise.reject(new Error('EIO')) : store.update(id, change))
      shaky = createJoinDesk({ store: { ...store, update }, isRunning: () => false, onTicketChanged: () => undefined, ...others(), onApart: (x) => void told.push(x) })
    })
    afterEach(() => vi.restoreAllMocks())
    const five = (): ReturnType<JoinDesk['join']> => shaky.join('SHOP-1', 'slack-2', 'SHOP-1', ['slack-3', 'slack-5', 'slack-6'])

    it('puts back each one that it can, names what is still joined, and "Undo" takes back the rest', async () => {
      failing = ['slack-5#1', 'slack-2#2']
      const r = await five()
      expect(r).toEqual({ refused: 'A file could not be written, so not all of these were joined. SLACK-2 is still joined to SHOP-1. “Undo” takes that back.', still: { lead: 'SHOP-1', n: 1, ids: ['slack-2'] } })
      expect((await groups()).toSorted()).toEqual(['SHOP-1: slack-2', 'slack-3: slack-4'])
      expect(await shaky.undo(1)).toEqual({ ok: true })
      expect(await Promise.all(ids.map(textOf))).toEqual(before)
      // The user wanted them joined.
      expect(told).toEqual([])
    })

    it('names those too that stand behind one that could not be put back', async () => {
      failing = ['slack-5#1', 'slack-3#2']
      expect(await five()).toMatchObject({ refused: expect.stringContaining('SLACK-3 and SLACK-4 are still joined to SHOP-1.'), still: { ids: ['slack-3', 'slack-4'] } })
      expect(await groups()).toEqual(['SHOP-1: slack-3, slack-4'])
      await shaky.undo(1)
      expect(await Promise.all(ids.map(textOf))).toEqual(before)
    })

    it('is as before when all could be put back, and the error is the answer', async () => {
      failing = ['slack-5#1']
      await expect(five()).rejects.toThrow('EIO')
      expect(await Promise.all(ids.map(textOf))).toEqual(before)
    })

    it('an "Undo" that fails half way goes on with the others, says which are still joined, and can be pressed again', async () => {
      failing = ['slack-3#2', 'slack-5#2', 'slack-5#3']
      const { n } = (await five()) as { n: number }
      expect(await shaky.undo(n)).toMatchObject({ refused: 'A file could not be written. SLACK-3, SLACK-4 and SLACK-5 are still joined to SHOP-1. “Undo” takes that back.', still: { n } })
      expect(await groups()).toEqual(['SHOP-1: slack-3, slack-4, slack-5'])
      expect(await shaky.undo(n)).toMatchObject({ still: { ids: ['slack-5'] } })
      expect(told).toEqual([])
      expect(await shaky.undo(n)).toEqual({ ok: true })
      expect(await Promise.all(ids.map(textOf))).toEqual(before)
      expect(told).toEqual([ids])
    })
  })
})

describe('Claude hears of it', () => {
  const started = jira(1, { sessionId: S })
  const toldIn = async (id: string): Promise<unknown> => (await store.get(id))!.toldIn

  it('at once when a session runs: as a draft for the lead, and it is noted that it was told', async () => {
    await put(started, slack(2))
    running = ['SHOP-1']
    expect(await desk.join('slack-2', 'SHOP-1', 'SHOP-1')).toEqual({ lead: 'SHOP-1', n: 1, told: { ok: true } })
    expect(typed).toEqual([expect.stringMatching(/^SHOP-1: SLACK-2 belongs to this ticket too\.[^]*> Ask 2[^]*go-ahead/)])
    expect(await toldIn('slack-2')).toEqual({ sessionId: S, at: 500 })
  })

  it('without a session nothing is typed, and the answer says nothing of it', async () => {
    await put(started, slack(2), jira(3), slack(4))
    expect(await desk.join('SHOP-1', 'slack-2', 'SHOP-1')).toEqual({ lead: 'SHOP-1', n: 1 })
    expect(await desk.join('SHOP-3', 'slack-4', 'SHOP-3')).toEqual({ lead: 'SHOP-3', n: 2 })
    expect([typed, await toldIn('slack-2')]).toEqual([[], undefined])
    expect(await desk.tell('SHOP-1')).toEqual({ ok: false, reason: 'Claude Code is not running. Press Resume, then press “Tell Claude”.' })
  })

  it.each([
    ['question', 'ok', /waits for an answer/],
    ['text', 'ok', /was not sent/],
    ['paste', 'ok', /still being typed/],
    [undefined, 'not-ready', /isn't ready/],
    [undefined, 'trust-question', /trust question/]
  ] as const)('not while there is a %s in the way (%s): it is joined, and it says why Claude does not know', async (way, outcome, words) => {
    await put(started, slack(2))
    ;[running, inTheWay, pasted] = [['SHOP-1'], way, outcome]
    const r = await desk.join('SHOP-1', 'slack-2', 'SHOP-1')
    expect(r).toMatchObject({ lead: 'SHOP-1', told: { ok: false, reason: expect.stringMatching(words) as string } })
    expect([typed, await toldIn('slack-2'), await groups()]).toEqual([[], undefined, ['SHOP-1: slack-2']])
  })

  it('nothing is told twice, also by two presses at once; only what is new', async () => {
    await put(started, slack(2), slack(3))
    running = ['SHOP-1']
    await desk.join('SHOP-1', 'slack-2', 'SHOP-1')
    expect(await Promise.all([desk.tell('SHOP-1'), desk.tell('SHOP-1')])).toEqual([{ ok: true }, { ok: true }])
    expect(typed).toHaveLength(1)
    await desk.join('SHOP-1', 'slack-3', 'SHOP-1')
    expect([typed.length, typed[1]!.includes('SLACK-3'), typed[1]!.includes('SLACK-2')]).toEqual([2, true, false])
  })

  it('one whose own lead was joined while its file could not be read is noted too, or it would be told with each press', async () => {
    await put(started, slack(2, { joinedTo: 'SHOP-1' }), slack(3, { joinedTo: 'slack-2' }))
    running = ['SHOP-1']
    expect(await desk.tell('SHOP-1')).toEqual({ ok: true })
    expect(await desk.tell('SHOP-1')).toEqual({ ok: true })
    expect([typed.length, await toldIn('slack-3'), (await store.get('slack-3'))!.joinedTo]).toEqual([1, { sessionId: S, at: 500 }, 'slack-2'])
  })

  it('one that a later join only gives its lead anew is not told again', async () => {
    await put(started, slack(2, { joinedTo: 'SHOP-1' }), slack(3, { joinedTo: 'slack-2', toldIn: { sessionId: S, at: 100 } }), slack(4))
    running = ['SHOP-1']
    await desk.join('SHOP-1', 'slack-4', 'SHOP-1')
    expect([typed.length, typed[0]!.includes('SLACK-3'), (await store.get('slack-3'))!.joinedTo, await toldIn('slack-3')]).toEqual([1, false, 'SHOP-1', { sessionId: S, at: 100 }])
  })

  it('again in another conversation, which knows nothing of it, and after a draft that was never sent', async () => {
    await put(started, slack(2))
    running = ['SHOP-1']
    await desk.join('SHOP-1', 'slack-2', 'SHOP-1')
    await store.update('SHOP-1', (t) => ({ ...t, sessionId: '22222222-2222-4222-8222-222222222222' }))
    await desk.tell('SHOP-1')
    expect(typed).toHaveLength(2)
    await store.appendEvent('SHOP-1', { kind: 'session-end', at: 600, sessionId: '22222222-2222-4222-8222-222222222222' })
    await desk.tell('SHOP-1')
    expect(typed).toHaveLength(3)
  })

  it('what a Jira ticket says of itself is asked for first; when that fails Claude is told where it is', async () => {
    for (const [answer, words] of [['Two refunds', '> Two refunds'], [undefined, 'Read SHOP-5 through your Jira connector. If you have none here, ask me for its text.']] as const) {
      await put(started, jira(5))
      running = ['SHOP-1']
      const describe = (id: string): Promise<void> => (answer === undefined ? Promise.reject(new Error('offline')) : store.update(id, (t) => ({ ...t, description: answer })).then(() => undefined))
      const asking = createJoinDesk({ store, isRunning: (id) => running.includes(id), onTicketChanged: () => undefined, ...others(), describe })
      await asking.join('SHOP-1', 'SHOP-5', 'SHOP-1')
      expect(typed.at(-1)).toContain(words)
      await asking.separate('SHOP-5')
    }
  })
})

describe('what cannot be read', () => {
  it('is never written over, and a ticket that is joined to it can be separated', async () => {
    await put(jira(1), slack(2, { joinedTo: 'SHOP-1' }))
    await writeFile(fileOf('SHOP-1'), '{ "id": ')
    expect(await desk.join('slack-2', 'SHOP-1', 'SHOP-1')).toEqual({ refused: 'One of these tickets is not there any more.' })
    await desk.separate('slack-2')
    expect([await textOf('SHOP-1'), (await store.get('slack-2'))!.joinedTo]).toEqual(['{ "id": ', undefined])
  })
})

describe('the calls of the window', () => {
  it('name tickets by their ids alone, and only the app\'s own window may join', async () => {
    const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>()
    registerJoined({ ipcMain: { handle: (c, f) => void handlers.set(c, f), on: () => undefined }, desk })
    const call = async (channel: string, ...args: unknown[]): Promise<unknown> => handlers.get(channel)!({}, ...args)
    await put(jira(1), slack(2))
    for (const args of [['../x', 'slack-2', 'SHOP-1'], ['SHOP-1', 'slack-2'], ['SHOP-1', 'watcher', 'SHOP-1'], [1, 2, 3]]) await expect(call(IPC.joinedJoin, ...args)).rejects.toThrow()
    expect(await call(IPC.joinedJoin, 'SHOP-1', 'slack-2', 'SHOP-1')).toMatchObject({ lead: 'SHOP-1' })
    expect(await call(IPC.joinedSeparate, 'slack-2')).toMatchObject({ id: 'slack-2' })
    const windows = { whose: vi.fn(() => ({ is: 'small', face: 'ticket', ticketId: 'SHOP-1' })), holderOf: vi.fn(), isResting: () => false, cameByItself: () => false, leavingFrom: () => undefined }
    for (const channel of [IPC.joinedJoin, IPC.joinedSeparate, IPC.joinedUndo]) expect(whyRefused(windows as never, channel, 1, 'SHOP-1'), channel).toBe('This is done in the main window.')
  })
})

describe('Claude has worked in both', () => {
  const T = '22222222-2222-4222-8222-222222222222'
  const both = async (): Promise<void> => {
    await put(jira(1, { sessionId: S }), slack(2, { sessionId: T, worktreePath: '/w/2', branch: 'b-2' }), slack(3, { sessionId: '33333333-3333-4333-8333-333333333333' }))
    running = ['SHOP-1', 'slack-2']
  }

  it('the one that goes on gets what the other one knew, whose session is ended and which keeps all that it has', async () => {
    await both()
    const before = JSON.parse(await textOf('slack-2')) as object
    expect(await desk.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'] })).toEqual({ lead: 'SHOP-1', n: 1, told: { ok: true } })
    expect(ended).toEqual(['slack-2'])
    expect(typed).toHaveLength(1)
    expect(typed[0]).toMatch(/^SHOP-1: SLACK-2 belongs to this ticket too\.[^]*\(what SLACK-2 knew\)[^]*no go-ahead from me/)
    expect(JSON.parse(await textOf('slack-2'))).toEqual({ ...before, joinedTo: 'SHOP-1', toldIn: { sessionId: S, at: 500 } })
    // Said once in this conversation.
    expect(await desk.tell('SHOP-1')).toEqual({ ok: true })
    expect(typed).toHaveLength(1)
  })

  it('"Undo" and "Separate" give it back with its session, to the byte, and "Undo" says that the session has ended', async () => {
    await both()
    const was = await textOf('slack-2')
    const joined = await desk.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'] })
    running = ['SHOP-1']
    expect(await desk.undo((joined as { n: number }).n)).toEqual({ ok: true, draftStays: true, ended: ['SLACK-2'] })
    expect(await textOf('slack-2')).toBe(was)
    await desk.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'] })
    // It did not run any more: nothing was ended by this one.
    expect(ended).toEqual(['slack-2'])
    await desk.separate('slack-2')
    expect(await textOf('slack-2')).toBe(was)
  })

  it('no session at work, with a question or with a text is ended without a word of the user for it, and one that is starting never', async () => {
    await both()
    for (const [state, words] of [['works', /SLACK-2 is working\. Wait for its turn, or end it now\./], ['asks', /Claude waits for your answer in SLACK-2/], ['text', /text in the prompt of SLACK-2/], ['starting', /SLACK-2 is starting/]] as const) {
      busy = { 'slack-2': [state] }
      expect(await desk.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'] })).toEqual({ refused: expect.stringMatching(words) as string })
      expect(await groups()).toEqual([])
    }
    expect(await desk.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'], endsNow: [{ id: 'slack-2', busy: ['starting'] }] })).toHaveProperty('refused')
    expect([ended, typed]).toEqual([[], []])
    busy = { 'slack-2': ['works'], 'SHOP-1': ['works'] }
    expect(await desk.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'], endsNow: [{ id: 'slack-2', busy: ['works'] }] })).toMatchObject({ lead: 'SHOP-1' })
    expect(ended).toEqual(['slack-2'])
  })

  it('the word for one reason, and for one ticket, is none for another', async () => {
    await both()
    const press = (id: string, said: Busy[]): ReturnType<JoinDesk['join']> => desk.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'], endsNow: [{ id, busy: said }] })
    busy = { 'slack-2': ['asks'] }
    expect(await press('slack-2', ['works'])).toEqual({ refused: 'Claude waits for your answer in SLACK-2. Give it first, or end it now. Nothing was joined.' })
    expect(await press('SHOP-1', ['asks'])).toHaveProperty('refused')
    busy = { 'slack-2': ['text', { runs: ['npm run dev', 'npm test'] }] }
    expect(await press('slack-2', ['text'])).toEqual({ refused: 'SLACK-2 has 2 commands running (npm run dev and npm test). They end with the session. Nothing was joined.' })
    expect(await press('slack-2', ['text', { runs: ['npm run dev'] }])).toHaveProperty('refused')
    expect([ended, typed, await groups()]).toEqual([[], [], []])
    // One of them has ended by itself since.
    busy = { 'slack-2': [{ runs: ['npm test'] }] }
    expect(await press('slack-2', ['text', { runs: ['npm run dev', 'npm test'] }])).toMatchObject({ lead: 'SHOP-1' })
    expect(ended).toEqual(['slack-2'])
  })

  it('one that begins to work while the files are written keeps its session, and nothing is joined', async () => {
    await both()
    const was = await Promise.all(['SHOP-1', 'slack-2', 'slack-3'].map(textOf))
    const slow = createJoinDesk({ store: { ...store, update: async (id, fn) => { const t = await store.update(id, fn); if (id === 'slack-3') busy = { 'slack-2': ['works'] }; return t } }, isRunning: (id) => running.includes(id), onTicketChanged: () => undefined, ...others() })
    expect(await slow.join('slack-2', 'SHOP-1', 'SHOP-1', ['slack-3'], { pauses: ['slack-2', 'slack-3'] })).toEqual({ refused: expect.stringContaining('SLACK-2 is working') as string })
    expect(await Promise.all(['SHOP-1', 'slack-2', 'slack-3'].map(textOf))).toEqual(was)
    expect([ended, typed]).toEqual([[], []])
  })

  it('a write that fails ends no session', async () => {
    await both()
    let left = 1
    const failing = createJoinDesk({ store: { ...store, update: (id, fn) => (left-- === 0 ? Promise.reject(new Error('disk full')) : store.update(id, fn)) }, isRunning: (id) => running.includes(id), onTicketChanged: () => undefined, ...others() })
    await expect(failing.join('slack-2', 'SHOP-1', 'SHOP-1', ['slack-3'], { pauses: ['slack-2', 'slack-3'] })).rejects.toThrow('disk full')
    expect([ended, typed, await groups()]).toEqual([[], [], []])
  })

  it('three: one goes on, each of the others hands over, in one join and one "Undo"', async () => {
    await both()
    const joined = await desk.join('slack-2', 'SHOP-1', 'slack-2', ['slack-3'], { pauses: ['SHOP-1', 'slack-3'] })
    expect(joined).toMatchObject({ lead: 'slack-2', told: { ok: true } })
    // The third one did not run.
    expect([ended, typed.length]).toEqual([['SHOP-1'], 1])
    for (const key of ['SHOP-1', 'SLACK-3']) expect(typed[0]).toContain(`(what ${key} knew)`)
    expect(await desk.undo((joined as { n: number }).n)).toMatchObject({ ok: true, ended: ['SHOP-1'] })
    expect(await groups()).toEqual([])
  })

  it('one that was paused before goes along with its lead, whoever goes on, and is told there', async () => {
    await both()
    await desk.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'] })
    running = ['SHOP-1', 'slack-3']
    expect(await desk.join('SHOP-1', 'slack-3', 'slack-3', [], { pauses: ['SHOP-1'] })).toMatchObject({ lead: 'slack-3', told: { ok: true } })
    expect(ended).toEqual(['slack-2', 'SHOP-1'])
    expect(await groups()).toEqual(['slack-3: SHOP-1, slack-2'])
    for (const key of ['SHOP-1', 'SLACK-2']) expect(typed[1]).toContain(`(what ${key} knew)`)
  })

  it('"Undo" is refused only for one that it would write back, and says of none that runs again that its session has ended', async () => {
    await both()
    running = ['SHOP-1', 'slack-2', 'slack-3']
    await desk.join('slack-3', 'slack-2', 'slack-3', [], { pauses: ['slack-2'] })
    running = ['SHOP-1', 'slack-3']
    const second = (await desk.join('SHOP-1', 'slack-3', 'SHOP-1', [], { pauses: ['slack-3'] })) as { n: number }
    // SLACK-2 is out of the row again by the user's hand, and goes on by itself.
    running = ['SHOP-1', 'slack-2']
    await desk.separate('slack-2')
    expect(await desk.undo(second.n)).toMatchObject({ ok: true, ended: ['SLACK-3'] })
    expect(await groups()).toEqual([])

    running = ['SHOP-1', 'slack-3']
    const third = (await desk.join('SHOP-1', 'slack-3', 'SHOP-1', [], { pauses: ['slack-3'] })) as { n: number }
    await desk.separate('slack-3')
    await store.appendEvent('slack-3', { kind: 'session-launched', at: 501, sessionId: S, mode: 'resume' })
    expect(await desk.undo(third.n)).not.toHaveProperty('ended')
  })

  const deskWith = (over: Partial<JoinDeskDeps>, work: Partial<JoinDeskDeps['work']> = {}): JoinDesk => {
    const its = others()
    return createJoinDesk({ store, isRunning: (id) => running.includes(id), onTicketChanged: () => undefined, ...its, ...over, work: { ...its.work, ...work } })
  }

  it('a handover that cannot be read is told as that, counts as not told, and comes with the next press', async () => {
    await both()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let fails = true
    const broken = deskWith({}, { handover: async (t) => (fails ? Promise.reject(new Error('no')) : { text: `(what ${t.key} knew)` }) })
    const unread = 'The page of SLACK-2 could not be read, and the text says so. Once you have sent it, press “Tell Claude” to try it again.'
    expect(await broken.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'] })).toMatchObject({ told: { ok: true, unread } })
    expect(typed[0]).toMatch(/^SHOP-1: SLACK-2 belongs to this ticket too\.[^]*Its session has worked on this already, but its page could not be read\./)
    expect((await store.get('slack-2'))?.toldIn).toBeUndefined()
    // A page of which only a part could be read is no whole one either.
    const half = deskWith({}, { handover: async () => ({ text: '(a half)', isPart: true }) })
    expect(await half.tell('SHOP-1')).toEqual({ ok: true, unread })
    expect((await store.get('slack-2'))?.toldIn).toBeUndefined()
    fails = false
    expect(await broken.tell('SHOP-1')).toEqual({ ok: true })
    expect(typed[2]).toContain('(what SLACK-2 knew)')
    expect(await broken.tell('SHOP-1')).toEqual({ ok: true })
    expect(typed).toHaveLength(3)
    vi.restoreAllMocks()
  })

  it('one that is joined while the handover of another one is read is told with its own', async () => {
    await both()
    running = ['SHOP-1', 'slack-2', 'slack-3']
    let free: () => void = () => undefined
    const waits = new Promise<void>((resolve) => (free = resolve))
    const slow = deskWith({}, { handover: async (t) => (await (t.key === 'SLACK-2' ? waits : undefined), { text: `(what ${t.key} knew)` }) })
    const first = slow.join('SHOP-1', 'slack-2', 'SHOP-1', [], { pauses: ['slack-2'] })
    await vi.waitFor(() => expect(ended).toEqual(['slack-2']))
    const second = slow.join('SHOP-1', 'slack-3', 'SHOP-1', [], { pauses: ['slack-3'] })
    await vi.waitFor(() => expect(ended).toEqual(['slack-2', 'slack-3']))
    free()
    for (const r of [await first, await second]) expect(r).toMatchObject({ told: { ok: true } })
    for (const key of ['SLACK-2', 'SLACK-3']) expect(typed.join('\n').split(`(what ${key} knew)`)).toHaveLength(2)
    expect(typed.join('\n').match(/belongs to this ticket too/g)).toHaveLength(2)
  })

  it('what fails after the sessions have ended leaves the join, with its "Undo" and why nothing was typed', async () => {
    await both()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    let fails = 1
    const shaky = deskWith({ store: { ...store, listAll: () => (ended.length > 0 && fails-- > 0 ? Promise.reject(new Error('EMFILE')) : store.listAll()) } })
    const joined = await shaky.join('slack-2', 'SHOP-1', 'SHOP-1', [], { pauses: ['slack-2'] })
    expect(joined).toEqual({ lead: 'SHOP-1', n: 1, told: { ok: false, reason: 'What was written there could not be read. Wait a moment, then press “Tell Claude”.' } })
    expect([ended, typed, await groups()]).toEqual([['slack-2'], [], ['SHOP-1: slack-2']])
    expect(await shaky.undo(1)).toMatchObject({ ok: true, ended: ['SLACK-2'] })
    vi.restoreAllMocks()
  })
})
