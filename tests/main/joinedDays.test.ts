// Random days with joined tickets, over real files and the real handlers: reports, lists from Jira, done, reopen, To do, join, "Undo", "Separate",
// starts and ends of sessions, files that are damaged, put back and deleted, a new start of the app, and two windows that hear of it all a little
// later. Writes fail, a press comes twice, or from a window that is behind. The books of the test are its own: which messages nobody has answered,
// who was joined to whom by which press, what stood in a row right before it was marked done, and what Claude was told.
// What must hold is said at `judge`.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { areBeside, besidesOf } from '@shared/beside'
import type { TdEvent } from '@shared/events'
import { IPC, type Joined, type Refusal, type TellResult } from '@shared/ipc'
import { othersIn, partsOf, rowsFrom, whereRowsStand } from '@shared/joined'
import { pairOf } from '@shared/matches'
import { byId, homeOf, slackRefs } from '@shared/sameWork'
import { defaultSettings } from '@shared/settings'
import { isWaiting } from '@shared/slackThread'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { startingMessage } from '../../src/main/claude/firstMessage'
import { createToolHandlers, registerIpc, type IpcDeps } from '../../src/main/ipc'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import { createJoinDesk, registerJoined } from '../../src/main/joined/joinDesk'
import { createBesideDesk, registerBesides } from '../../src/main/joined/besideDesk'
import { createRowBook } from '../../src/main/joined/rowBook'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { mergeDuplicates } from '../../src/main/store/mergeDuplicates'
import { createTicketStore } from '../../src/main/store/ticketStore'
import { seeded } from '../shared/random'

const FIRST = Number(process.env['FIRST'] ?? 1)
const SEEDS = Number(process.env['SEEDS'] ?? 80)
const STEPS = 60
const START = 1_700_000_000
const CHANNELS = ['C0PAYMENT1', 'C0ONCALL01', 'C0SUPPORT1']
const DM = 'D0123ABCD'
const ISSUES = ['SHOP-1', 'SHOP-2']
const DAMAGED = '{ "id": '

/**
 * What the user has seen right before he marked a row done: each ticket that was open then, and whether it waited. A press that failed, or whose
 * "Undo" did, is not over: the next one belongs to it. "Undo" is to give back what stood there.
 */
interface Press {
  n: number
  row: Set<string>
  before: Map<string, { waits?: boolean; messages: number }>
  isOver: boolean
}
interface Said {
  ts: string
  place: string
  mine: boolean
  /** It names an issue, for which the app attaches a thread to the ticket of that. */
  names?: string
  /** The user has answered it, or marked done what it stood in. */
  isAnswered?: true
  /** By which press. By none that anybody knows after another start of the app. */
  finishedBy?: Press
}
const tsOf = (s: number): string => `${START + s}.000100`
const linkOf = (channelId: string, ts: string, root?: string): string => `https://x.slack.com/archives/${channelId}/p${ts.replace('.', '')}${root === undefined || root === ts ? '' : `?thread_ts=${root}&cid=${channelId}`}`
const textOf = (m: Said): string => `message ${m.ts}${m.names === undefined ? '' : `, about ${m.names}`}`
const uuid = (n: number): string => `${String(n).padStart(8, '0')}-1111-4111-8111-111111111111`
const withoutBeside = (t: Ticket): string => JSON.stringify({ ...t, besides: undefined, toldBesides: undefined })
const withoutJoin = (t: Ticket): string => JSON.stringify({ ...t, joinedTo: undefined, toldIn: undefined })

async function day(seed: number, reached: Map<string, number>): Promise<void> {
  const next = seeded(seed)
  const pick = <T>(list: readonly T[]): T | undefined => list[Math.floor(next() * list.length)]
  const reach = (what: string): void => void reached.set(what, (reached.get(what) ?? 0) + 1)
  const root = await mkdtemp(join(tmpdir(), 'td-joined-days-'))
  /** Which of the next writes fails, counted from now. */
  let failAt = 0
  const openStore = (): ReturnType<typeof createTicketStore> => {
    const files = createTicketStore(root)
    return {
      ...files,
      update: (id, fn) => {
        if (workAt > 0 && --workAt === 0) for (const x of running) working.add(x)
        return failAt > 0 && --failAt === 0 ? Promise.reject(new Error('disk full')) : files.update(id, fn)
      }
    }
  }
  const running = new Set<string>()
  /** Those of them in which Claude works now, and with which of the next writes all of them begin to. */
  const working = new Set<string>()
  let workAt = 0
  let store = openStore()
  await store.writeSettings(defaultSettings)
  let clock = START * 1000 + 10_000_000
  let sessions = 0
  const now = (): number => (clock += 1000)

  // --- What the app does ---
  /** Of which tickets each conversation has a draft or knows. A second entry for the same is one too many. */
  const typed: Array<{ sessionId: string; key: string; at: number }> = []
  /** By the address too: while a file cannot be read, another ticket can get its key. */
  const keysIn = (text: string): string[] => [...text.matchAll(/^(\S+) belongs to this ticket too\.\n(\S+)/gm)].map((m) => `${m[1]} ${m[2]}`)
  const noteText = (sessionId: string, text: string): void => keysIn(text).forEach((key) => typed.push({ sessionId, key, at: clock }))
  let inTheWay = false
  const handlers = new Map<string, (e: unknown, ...args: unknown[]) => unknown>()
  let book = createRowBook()
  /** Of which tickets an ask was told since the last look. */
  const toldOf: string[] = []
  /** Two windows, each with what it has heard, and what is still on its way to it. */
  const windows = [1, 2].map(() => ({ files: new Map<string, Ticket>(), late: [] as Ticket[] }))
  const heard = (t: Ticket): void => {
    book.heard(t)
    for (const w of windows) w.late.push(t)
  }
  let tools: ReturnType<typeof createToolHandlers>
  const isRunning = (id: string): boolean => running.has(id)
  const get = async (id: string): Promise<Ticket | undefined> => store.get(id).catch(() => undefined)
  const event = (id: string, kind: 'prompt' | 'session-end', sessionId: string): Promise<void> => store.appendEvent(id, (kind === 'prompt' ? { kind, at: now(), sessionId, text: 'x', fromHelper: false } : { kind, at: now(), sessionId }) as TdEvent)
  async function begin(id: string, isNew: boolean): Promise<Ticket> {
    running.add(id)
    const sessionId = isNew ? uuid(++sessions) : (await store.get(id))!.sessionId!
    const all = await store.listAll()
    const its = othersIn(rowsFrom(all).find((r) => r.id === id) ?? all.find((t) => t.id === id)!)
    const saved = await store.update(id, (t) => ({ ...t, sessionId, done: false, updatedAt: now() }))
    if (!isNew) await store.appendEvent(id, { kind: 'session-launched', at: now(), sessionId, mode: 'resume' })
    else {
      noteText(sessionId, startingMessage(saved, its))
      for (const t of its) heard(await store.update(t.id, (cur) => ({ ...cur, toldIn: { sessionId, at: now() } })))
    }
    return saved
  }
  function setUp(): void {
    store = openStore()
    handlers.clear()
    const off = () => () => undefined
    const ipcMain = { handle: (c: string, f: (e: unknown, ...args: unknown[]) => unknown) => void handlers.set(c, f), on: () => undefined }
    registerIpc({
      ipcMain,
      broadcast: (channel: string, ...args: unknown[]) => channel === IPC.ticketsOnChanged && heard(args[0] as Ticket),
      store,
      settings: {},
      sessions: { isRunning, start: (id: string) => begin(id, true), resume: (id: string) => begin(id, false), stop: (id: string) => running.delete(id), ...Object.fromEntries(['onRunningChanged', 'onData', 'onNotice', 'onTicketChanged', 'onStartFailed'].map((name) => [name, off])) },
      claude: { info: async () => ({}), invalidate: () => undefined },
      now
    } as unknown as IpcDeps)
    const paste = (id: string, text: string): 'ok' => {
      pasted = { id, text }
      return 'ok'
    }
    registerJoined({ ipcMain, desk: createJoinDesk({ store, isRunning, onTicketChanged: heard, now, sessions: { inTheWay: () => (inTheWay ? 'text' : undefined), paste, busy: (id) => (working.has(id) ? ['works'] : []), end: (id) => void (ended.push(id), running.delete(id), working.delete(id)) }, work: { look: async () => [], page: async () => undefined, handover: async (t) => (t.sessionId === undefined ? undefined : { text: `(what ${t.id} knew)` }) } }) })
    registerBesides({ ipcMain, desk: createBesideDesk({ store, isRunning, onTicketChanged: heard, now, sessions: { inTheWay: () => (inTheWay ? 'text' : undefined), paste }, work: { look: async () => [], page: async () => undefined, handover: async () => undefined } }) })
    tools = createToolHandlers({
      store,
      isWatcherSession: () => true,
      now,
      isRunning,
      onTicketChanged: heard,
      onSlackAsk: (t) => void toldOf.push(t.id)
    })
  }
  let pasted: { id: string; text: string } | undefined
  /** The sessions that joins have ended since the last look. */
  const ended: string[] = []
  const call = async <T>(channel: string, ...args: unknown[]): Promise<T> => (await handlers.get(channel)!({}, ...args)) as T
  setUp()

  // --- The books of the test ---
  const said: Said[] = []
  let second = 0
  /** Which ticket was joined to which lead by a press; and files that cannot be read now, or are gone. */
  const leads = new Map<string, string>()
  /** The pairs that are kept side by side, whatever is joined, done or started meanwhile. */
  const beside = new Set<string>()
  const besidesNow = async (): Promise<string[]> => (await store.listAll()).flatMap((t) => besidesOf(t).map((id) => `${t.id} ${id}`)).sort()
  const damaged = new Map<string, string>()
  let lastJoin: { n: number; before: Map<string, string>; begun: Set<string>; ended: number } | undefined
  let presses = new Map<string, Press>()
  let pressed = 0
  const fileOf = (id: string): string => join(root, 'tickets', id, 'ticket.json')

  /** The groups by the books: a lead that cannot be read leads nobody. */
  const expectedRow = (id: string, all: ReadonlyMap<string, Ticket>): string => {
    const lead = leads.get(id)
    if (lead === undefined || !all.has(lead)) return id
    // While this file could not be read its lead can have been joined to another one, or have gone into the ticket whose key it names.
    return expectedRow(homeOf(all, lead)!.id, all)
  }
  const messagesOf = (t: Ticket): number => slackRefs(t).reduce((sum, r) => sum + (r.messages?.length ?? 0), 0)
  const withoutTime = (t: Ticket): string => JSON.stringify({ ...t, updatedAt: 0 })
  /** "Mark done" on a row. A second press on a done one is none, but for a ticket by itself, which is marked anew. */
  function begins(parts: readonly Ticket[]): Press {
    const known = parts.flatMap((t) => (t.done ? (presses.get(t.id) ?? []) : []))
    const goesOn = known.find((p) => !p.isOver)
    if (!goesOn && parts.length > 1 && parts.every((t) => t.done)) return { n: 0, row: new Set(), before: new Map(), isOver: true }
    const press: Press = goesOn ?? { n: 0, row: new Set(), before: new Map(), isOver: false }
    press.n = ++pressed
    for (const t of parts) press.row.add(t.id)
    // Two rows with a press each that is not over can have been joined.
    for (const [id, p] of presses) if (p !== press && !p.isOver && known.includes(p)) {
      press.before.set(id, p.before.get(id)!)
      presses.set(id, press)
    }
    for (const x of said) if (x.finishedBy && known.includes(x.finishedBy) && !x.finishedBy.isOver) x.finishedBy = press
    for (const t of parts.filter((x) => !x.done || parts.length === 1)) {
      // One that was done already and is marked anew says nothing of how it waited.
      press.before.set(t.id, { ...(!t.done && { waits: isWaiting(t) }), messages: messagesOf(t) })
      presses.set(t.id, press)
    }
    return press
  }
  /** What "Undo" at the line of `named`, or "Reopen", is to open. */
  function toBeOpened(parts: readonly Ticket[], named?: string): Ticket[] {
    if (parts.length === 1) return parts.filter((t) => t.done)
    const done = parts.filter((t) => t.done)
    const last = (named !== undefined && done.some((t) => t.id === named) ? presses.get(named) : undefined) ?? done.flatMap((t) => presses.get(t.id) ?? []).sort((x, y) => y.n - x.n)[0]
    if (!last) return done.length === parts.length ? done : []
    return done.filter((t) => presses.get(t.id) === last || (named === undefined && !last.row.has(t.id)))
  }
  /** The ticket waits as it did before the press. By itself it waits for all that is not answered. */
  function isOpenAgain(t: Ticket, now: Ticket, isJoined: boolean): void {
    const press = presses.get(t.id)
    const was = press?.before.get(t.id)
    expect(now.done, `seed ${seed}: ${t.id} is open again`).toBe(false)
    if (isJoined && was?.waits !== undefined && was.messages === messagesOf(now)) expect(isWaiting(now), `seed ${seed}: ${t.id} waits as before the press`).toBe(was.waits)
    for (const x of said) if (holds(t, x) && (!isJoined || !press || x.finishedBy === press)) delete x.finishedBy
    presses.delete(t.id)
  }
  /** Now and then one of the next writes fails. True when the call did. */
  async function withFault(work: () => Promise<unknown>, howOften = 0.25): Promise<boolean> {
    failAt = next() < howOften ? 1 + Math.floor(next() * 3) : 0
    const failed = await work().then(
      () => false,
      (err: Error) => {
        expect(err.message, `seed ${seed}`).toContain('disk full')
        return true
      }
    )
    failAt = 0
    return failed
  }
  /** What was noted with a ticket goes with "Separate": joined again, Claude is told again. */
  const forget = async (id: string): Promise<void> => {
    const t = await get(id)
    const key = `${t?.key} ${t?.url}`
    for (let i = typed.length - 1; i >= 0; i--) if (typed[i]!.key === key) typed.splice(i, 1)
  }
  const placeOf = (t: Ticket, m: SlackMessage): string | undefined => {
    const ref = slackRefs(t).find((r) => r.messages?.some((x) => x.ts === m.ts))
    return ref && (ref.channelId === DM ? DM : `${ref.channelId}/${ref.threadTs}`)
  }
  const holds = (t: Ticket, x: Said): boolean => slackRefs(t).some((r) => r.messages?.some((m) => m.ts === x.ts) && placeOf(t, { ts: x.ts } as SlackMessage) === x.place)

  async function judge(what: string): Promise<void> {
    const all = await store.listAll()
    const there = new Set(all.map((t) => t.id))
    const { rowOf } = whereRowsStand(all)
    const rows = rowsFrom(all)
    const say = (words: string): string => `seed ${seed}, after ${what}: ${words}`
    // Every ticket stands where the presses have put it, and nowhere else.
    for (const t of all) if (homeOf(byId(all), t.id) === t) expect(rowOf.get(t.id), say(`the row of ${t.id}`)).toBe(expectedRow(t.id, byId(all)))
    // Nobody who waits is without a row that says so.
    for (const x of said.filter((m) => !m.mine && !m.isAnswered && !m.finishedBy)) {
      const holders = all.filter((t) => holds(t, x))
      if (holders.length === 0) {
        // Its file cannot be read: that is the one place where it can be.
        expect(damaged.size, say(`${x.place} ${x.ts} is in a ticket`)).toBeGreaterThan(0)
        continue
      }
      // It is attached to a ticket whose file cannot be read. What the hidden one of the thread says then is no matter of joining
      // (tickets-and-slack.md): it can have been marked done another time when it stood in for that one.
      if (holders.every((t) => t.mergedInto !== undefined && damaged.has(t.mergedInto))) continue
      expect(holders.some((t) => isWaiting(rows.find((r) => r.id === rowOf.get(t.id))!)), say(`${x.place} ${x.ts} waits in a row`)).toBe(true)
    }
    // Those that are kept side by side are that for both, and nobody else is: also when a ticket was deleted, and its issue came anew.
    for (const [i, x] of all.entries()) for (const y of all.slice(i + 1)) expect(areBeside(x, y), say(`${x.id} beside ${y.id}`)).toBe(beside.has(pairOf(x.id, y.id)))
    // A session is never behind the row of another ticket.
    for (const id of running) if (there.has(id)) expect(rowOf.get(id), say(`the session of ${id}`)).toBe(id)
    // What cannot be read is not written over.
    for (const id of damaged.keys()) expect(await readFile(fileOf(id), 'utf8'), say(`the file of ${id}`)).toBe(DAMAGED)
    // Claude hears of each ticket once in a conversation, unless its draft went with the process.
    const told = typed.map((x) => `${x.key} in ${x.sessionId}`)
    expect(told.filter((x, i) => told.indexOf(x) !== i), say('told twice')).toEqual([])
    for (const id of toldOf.splice(0)) expect(rowOf.get(id), say(`an ask was told of ${id}, which has a row`)).toBe(id)
    // Both windows show the same once they have heard all, and what is in main's book.
    for (const w of windows) {
      if (w.late.length > 0) continue
      const its = [...w.files.values()].filter((t) => there.has(t.id))
      if (damaged.size === 0) expect(rowsFrom(its).map((r) => [r.id, othersIn(r).map((t) => t.id)]).sort(), say('a window')).toEqual(rows.map((r) => [r.id, othersIn(r).map((t) => t.id)]).sort())
    }
  }

  // --- What happens ---
  const report = (place: string, root_: string | undefined, messages: Said[]): InboxItemInput => {
    const channelId = place.split('/')[0]!
    const about = messages.findLast((m) => !m.mine) ?? messages.at(-1)!
    const its = messages.map((m): SlackMessage => ({ ts: m.ts, author: m.mine ? 'me' : 'Ann Poe', text: textOf(m), ...(m.mine && { mine: true }), mentionsMe: !m.mine, ...(root_ !== undefined && m.ts !== root_ && { threadTs: root_ }) }))
    return { channel: channelId === DM ? 'Ann Poe' : '#x', author: 'Ann Poe', permalink: linkOf(channelId, about.ts, channelId === DM ? undefined : root_), threadTs: '', text: textOf(about), messages: its }
  }
  /** Nobody can answer what stands in a ticket that nobody can read, and the books would say otherwise. */
  const isReadable = async (place: string): Promise<boolean> => damaged.size === 0 || (await store.listAll()).some((t) => said.some((x) => x.place === place && holds(t, x)))
  /** `on`: a ticket of the row that was pressed just now. After a failure the user mostly tries that one again. */
  const actions: Record<string, (on?: string) => Promise<void>> = {
    async speaks() {
      const known = [...new Set(said.map((x) => x.place))]
      const channelId = pick([...CHANNELS, DM])!
      const isNew = channelId !== DM && (next() < 0.35 || !known.some((p) => p.startsWith(`${channelId}/`)))
      const ts = tsOf((second += 100))
      const place = channelId === DM ? DM : isNew ? `${channelId}/${ts}` : pick(known.filter((p) => p.startsWith(`${channelId}/`)))!
      if (!isNew && !(await isReadable(place)) && known.includes(place)) return
      const mine = known.includes(place) && next() < 0.35
      said.push({ ts, place, mine, ...(isNew && next() < 0.3 && { names: pick(ISSUES)! }) })
      if (mine) for (const x of said) if (x.place === place && !x.mine && x.ts < ts) x.isAnswered = true
      const all = said.filter((x) => x.place === place)
      // As a check does: the thread as it is, or of a long chat its end.
      await tools.addToInbox(report(place, place.split('/')[1], channelId === DM ? all.slice(-6) : all.slice(-20)), { sessionId: 'check' })
    },
    async sync() {
      const statusCategory = pick(['todo', 'in-progress', 'done'] as const)!
      await applyJiraToStore(store, { tickets: ISSUES.map((key) => ({ key, title: `${key} ${Math.floor(next() * 3)}`, status: statusCategory, statusCategory, url: `https://x.atlassian.net/browse/${key}`, updated: '' })) }, { now, isRunning, onTicketChanged: heard })
    },
    async joins() {
      const rows = rowsFrom(await store.listAll())
      // Two in which Claude has worked are rare by themselves.
      const worked = next() < 0.55 ? rows.filter((r) => r.sessionId !== undefined) : []
      const [a, b] = worked.length > 1 ? [pick(worked), pick(worked)] : [pick(rows), pick(rows)]
      if (!a || !b) return
      const parts = [...partsOf(a), ...(a === b ? [] : partsOf(b))]
      const inSession = parts.filter((t) => t.sessionId !== undefined || running.has(t.id))
      const byAge = (list: Ticket[]): Ticket | undefined => list.toSorted((x, y) => x.createdAt - y.createdAt || (x.id < y.id ? -1 : 1))[0]
      // One that was paused by an earlier press goes along with its lead.
      const own = inSession.filter((t) => !inSession.some((x) => x.id === leads.get(t.id)))
      const lead = pick(own) ?? byAge(parts.filter((t) => t.source === 'jira')) ?? byAge(parts)!
      const before = new Map(parts.flatMap((t) => (leads.has(t.id) ? [[t.id, leads.get(t.id)!] as const] : [])))
      const files = new Map((await store.listAll()).map((t) => [t.id, withoutJoin(t)]))
      const count = typed.length
      pasted = undefined
      inTheWay = next() < 0.3
      let r: Joined | Refusal | undefined
      const names = [pick(partsOf(a))!.id, pick(partsOf(b))!.id]
      const pauses = own.filter((t) => t !== lead).map((t) => t.id)
      working.clear()
      for (const id of running) if (next() < 0.3) working.add(id)
      // The window has said who is paused, or was behind and has not; and the user lets it end those at work, or not.
      const [isSaid, isNow] = [pauses.length === 0 || next() < 0.85, next() < 0.5]
      const said = isSaid ? [[], { pauses, ...(isNow && { endsNow: pauses.map((id) => ({ id, busy: ['works'] })) }) }] : []
      const isFree = a !== b && isSaid && (isNow || !pauses.some((id) => working.has(id)))
      const wasRunning = [...running].sort()
      const nothingEnded = (why: string): void => expect([[...running].sort(), ended], `seed ${seed}: ${why} ends no session`).toEqual([wasRunning, []])
      const join = async (): Promise<void> => void (r = await call<Joined | Refusal>(IPC.joinedJoin, ...names, lead.id, ...said))
      const unchanged = async (why: string): Promise<void> => {
        nothingEnded(why)
        for (const t of await store.listAll()) expect([withoutJoin(t), leads.get(t.id)], `seed ${seed}: ${why} leaves ${t.id}`).toEqual([files.get(t.id), typeof t.joinedTo === 'string' ? t.joinedTo : undefined])
      }
      if (isFree && !isNow && pauses.some((id) => running.has(id)) && next() < 0.6) {
        // Work begins while the files are written.
        workAt = 1
        await join()
        workAt = 0
        expect(r, `seed ${seed}: work began in ${pauses.join()}`).toHaveProperty('refused')
        return void (await unchanged('work in the middle'), reach('work begins in the middle'))
      }
      if (isFree && !inTheWay && !running.has(lead.id) && (await withFault(join))) {
        await unchanged('a join that failed')
        return reach(pauses.length > 0 ? 'a join of two sessions fails' : 'a join fails')
      }
      if (!r) await join()
      if (!isFree) {
        expect(r, `seed ${seed}: joining ${a.id} and ${b.id}`).toHaveProperty('refused')
        await unchanged('a join that is refused')
        return reach(a === b ? 'already joined' : isSaid ? 'at work' : 'nobody has said who is paused')
      }
      expect(r, `seed ${seed}: joining ${a.id} and ${b.id}`).toMatchObject({ lead: lead.id })
      // Those that were named, and no other.
      expect(ended.splice(0).sort(), `seed ${seed}: the sessions that end`).toEqual(pauses.filter((id) => wasRunning.includes(id)).sort())
      if (pauses.length > 0) reach('one is paused')
      for (const t of parts) if (t.id === lead.id) leads.delete(t.id)
        else leads.set(t.id, lead.id)
      lastJoin = { n: (r as Joined).n, begun: new Set(inSession.map((t) => t.id)), ended: pauses.filter((id) => wasRunning.includes(id)).length, before: new Map([...parts.map((t) => [t.id, before.get(t.id) ?? ''] as const)]) }
      for (const t of await store.listAll()) expect(withoutJoin(t), `seed ${seed}: a join changes nothing else in ${t.id}`).toBe(files.get(t.id))
      await noteTyped(lead.id)
      reach(parts.length > 2 ? 'a group joins' : 'two join')
      if (typed.length > count) reach('told by a join')
    },
    async tells() {
      const lead = pick((await store.listAll()).filter((t) => running.has(t.id)))
      if (!lead) return
      pasted = undefined
      inTheWay = next() < 0.3
      const r = await call<TellResult>(IPC.joinedTell, lead.id)
      await noteTyped(lead.id)
      if (pasted) reach('told by a press')
      if (inTheWay) expect(pasted, `seed ${seed}: nothing is typed behind text`).toBeUndefined()
      if (!inTheWay) expect(r).toEqual({ ok: true })
    },
    async keepsBoth() {
      const rows = rowsFrom(await store.listAll()).filter((t) => t.sessionId !== undefined)
      const [a, b] = [pick(rows), pick(rows)]
      if (!a || !b || a === b) return
      const [before, was] = [new Map((await store.listAll()).map((t) => [t.id, withoutBeside(t)])), [...running].sort()]
      const isNew = next() < 0.6
      let r: { ok: true } | Refusal | undefined
      failAt = next() < 0.25 ? 1 + Math.floor(next() * 3) : 0
      const [mayFail, all] = [failAt > 0, JSON.stringify(await besidesNow())]
      r = isNew ? await call(IPC.joinedKeepBoth, [a.id, b.id]) : await call(IPC.joinedNotBeside, a.id, b.id)
      failAt = 0
      if ('refused' in r!) {
        expect(mayFail, `seed ${seed}: ${r.refused}`).toBe(true)
        // Its way back can fail too: then the next press does it.
        if (JSON.stringify(await besidesNow()) !== all) r = isNew ? await call(IPC.joinedKeepBoth, [a.id, b.id]) : await call(IPC.joinedNotBeside, a.id, b.id)
        else reach('keep both fails')
      }
      if (!('refused' in r!)) {
        if (isNew) beside.add(pairOf(a.id, b.id))
        else beside.delete(pairOf(a.id, b.id))
        reach(isNew ? 'both are kept' : 'no longer together')
      }
      expect([[...running].sort(), ended], `seed ${seed}: to keep both ends no session`).toEqual([was, []])
      for (const t of await store.listAll()) expect(withoutBeside(t), `seed ${seed}: to keep both changes nothing else in ${t.id}`).toBe(before.get(t.id))
    },
    async separates() {
      const id = pick([...leads.keys()].filter((x) => !damaged.has(x)))
      if (id === undefined) return
      const before = withoutJoin((await store.get(id))!)
      await call(IPC.joinedSeparate, id)
      leads.delete(id)
      await forget(id)
      const t = (await store.get(id))!
      expect([withoutJoin(t), t.joinedTo, t.toldIn], `seed ${seed}: ${id} is as it was`).toEqual([before, undefined, undefined])
      reach('separated')
    },
    async undoes() {
      if (!lastJoin || [...lastJoin.before.keys()].some((id) => damaged.has(id))) return
      const lead = [...lastJoin.before.keys()].find((id) => !leads.has(id))
      // Only right after it: what has been separated or joined since is another press.
      const isLast = [...lastJoin.before.keys()].every((id) => id === lead || leads.get(id) === lead)
      if (!isLast) return
      const begun = (await Promise.all([...lastJoin.before].map(async ([id, was]) => (was === '' ? undefined : await get(id))))).some((t) => t !== undefined && (running.has(t.id) || (t.sessionId !== undefined && !lastJoin!.begun.has(t.id))))
      const r = await call<{ ended?: string[] }>(IPC.joinedUndo, lastJoin.n)
      if (begun) {
        expect(r, `seed ${seed}: nothing is taken back`).toHaveProperty('refused')
        return reach('too late to take back')
      }
      expect(r.ended ?? [], `seed ${seed}: whose session it had ended`).toHaveLength(lastJoin.ended)
      if (lastJoin.ended > 0) reach('a pause is taken back')
      for (const id of lastJoin.before.keys()) await forget(id)
      for (const [id, was] of lastJoin.before) if (was === '') leads.delete(id)
        else leads.set(id, was)
      lastJoin = undefined
      reach('taken back')
    },
    async finishes(on) {
      const all = await store.listAll()
      // From a window that may be behind: the lead that it knows, of a row that can be another one by now, or done.
      const seen = pick(rowsFrom([...pick(windows)!.files.values()]).filter((r) => !r.done))
      const isBehind = on === undefined && seen !== undefined && next() < 0.4 && all.some((t) => t.id === seen.id && t.mergedInto === undefined)
      const id = on ?? (isBehind ? seen.id : pick(rowsFrom(all).filter((r) => !r.done))?.id)
      const row = rowsFrom(all).find((r) => partsOf(r).some((t) => t.id === id))
      if (!id || !row) return
      const parts = partsOf(row)
      const ended = parts.filter((t) => running.has(t.id))
      const press = begins(parts)
      const failed = await withFault(() => call(IPC.ticketsMarkDone, isBehind ? id : pick(parts)!.id), parts.length > 1 ? 0.5 : 0.1)
      for (const t of ended) {
        await lost(t)
        await event(t.id, 'session-end', t.sessionId!)
      }
      const after = await Promise.all(parts.map(async (t) => (await store.get(t.id))!))
      for (const t of after) if (t.done && press.before.has(t.id)) for (const x of said) if (holds(t, x)) x.finishedBy ??= press
      if (row.done && parts.length > 1) expect(after.map(withoutTime), `seed ${seed}: a press on ${row.id}, which is done, changes nothing`).toEqual(parts.map(withoutTime))
      expect(after.every((t) => t.done), `seed ${seed}: all of ${row.id} are done, or it says why not`).toBe(!failed || row.done)
      press.isOver = !failed
      if (row.done) reach('a press on a done row')
      if (failed) {
        reach('"Mark done" fails')
        return next() < 0.7 ? actions['finishes']!(id) : undefined
      }
      if (parts.length > 1) reach('all of a row are done')
      if (next() < 0.3) {
        await call(IPC.ticketsMarkDone, id)
        if (parts.length === 1) begins([after[0]!]).isOver = true
        reach('a second press')
      }
      if (on !== undefined && next() < 0.7) await actions['reopens']!(id)
    },
    async reopens(on) {
      const rows = rowsFrom(await store.listAll())
      const row = on === undefined ? pick(next() < 0.8 ? rows.filter((r) => r.done) : rows) : rows.find((r) => partsOf(r).some((t) => t.id === on))
      if (!row) return
      const parts = partsOf(row)
      const isUndo = next() < 0.5
      const id = pick(parts)!.id
      const its = toBeOpened(parts, isUndo ? id : undefined)
      let words = ''
      const failed = await withFault(() => call(isUndo ? IPC.doneFolderUndo : IPC.ticketsReopen, id).catch((err: Error) => ((words = err.message), Promise.reject(err))), parts.length > 1 ? 0.5 : 0.1)
      for (const t of parts) {
        const now = (await store.get(t.id))!
        if (!its.includes(t)) {
          expect(withoutTime(now), `seed ${seed}: ${t.id} is none of those that the press had marked`).toEqual(withoutTime(t))
          continue
        }
        if (now.done) {
          expect(failed && (parts.length === 1 || words.includes(`${t.key} is still done`)), `seed ${seed}: ${t.id} is open again, or named: ${words}`).toBe(true)
          const press = presses.get(t.id)
          if (press) press.isOver = false
          reach('an Undo fails')
          continue
        }
        isOpenAgain(t, now, parts.length > 1)
      }
      if (failed && next() < 0.7) return actions['finishes']!(id)
      if (parts.length > 1 && !failed) reach('a row is opened again')
    },
    async tags() {
      const row = pick(rowsFrom(await store.listAll()))
      if (!row) return
      const isOn = row.todo !== undefined
      const parts = partsOf(row)
      const its = row.done && !isOn ? toBeOpened(parts) : []
      await call(IPC.ticketsSetTodo, row.id, !isOn)
      const rows = rowsFrom(await store.listAll())
      expect(rows.find((r) => r.id === row.id)!.todo !== undefined, `seed ${seed}: To do of ${row.id}`).toBe(!isOn)
      for (const t of parts.filter((x) => x.done)) {
        const now = (await store.get(t.id))!
        // The lead is open for its tag. What was finished in it stays so, unless the press that is taken back had marked it.
        expect(now.done, `seed ${seed}: ${t.id} after "To do" on ${row.id}`).toBe(isOn || !(its.includes(t) || t === parts[0]))
        if (its.includes(t)) isOpenAgain(t, now, parts.length > 1)
        else if (!now.done && parts.length > 1) expect(isWaiting(now), `seed ${seed}: ${t.id} was finished before`).toBe(false)
      }
    },
    async starts() {
      const row = pick(rowsFrom(await store.listAll()).filter((r) => !running.has(r.id)))
      if (!row || partsOf(row).some((t) => running.has(t.id))) return
      const joined = othersIn(row)[0]
      if (joined && next() < 0.3) {
        await expect(call(IPC.ticketsStart, joined.id, { mode: 'no-copy' })).rejects.toThrow('joined to')
        return reach('a start behind a row is refused')
      }
      const wasDone = partsOf(row)[0]!.done
      // It has its own row though it was joined: its lead cannot be read. From here on it is by itself.
      if (leads.delete(row.id)) {
        await forget(row.id)
        reach('a freed one is started')
      }
      await call(row.sessionId === undefined ? IPC.ticketsStart : IPC.ticketsResume, row.id, ...(row.sessionId === undefined ? [{ mode: 'no-copy' }] : []))
      if (wasDone) for (const x of said) if (holds(partsOf(row)[0]!, x)) delete x.finishedBy
      if (joined) reach('a lead is started')
    },
    async sends() {
      const lead = pick((await store.listAll()).filter((t) => running.has(t.id)))
      if (lead) await event(lead.id, 'prompt', lead.sessionId!)
    },
    async ends() {
      const lead = pick((await store.listAll()).filter((t) => running.has(t.id)))
      if (!lead) return
      running.delete(lead.id)
      await lost(lead)
      await event(lead.id, 'session-end', lead.sessionId!)
    },
    async damages() {
      const t = pick((await store.listAll()).filter((x) => !running.has(x.id)))
      if (!t || damaged.size > 1) return
      damaged.set(t.id, await readFile(fileOf(t.id), 'utf8'))
      await writeFile(fileOf(t.id), DAMAGED)
      lastJoin = undefined
      if ([...leads.values()].includes(t.id)) reach('a lead cannot be read')
    },
    async mends() {
      const id = pick([...damaged.keys()])
      if (id === undefined) return
      await writeFile(fileOf(id), damaged.get(id)!)
      damaged.delete(id)
      heard((await store.get(id))!)
      if ([...leads.values()].includes(id)) reach('a lead can be read again')
    },
    async deletes() {
      const t = pick((await store.listAll()).filter((x) => !running.has(x.id)))
      if (!t || next() < 0.5) return
      await forget(t.id)
      await rm(join(root, 'tickets', t.id), { recursive: true })
      // What stood there alone is gone with it, by the user's own hand.
      const all = await store.listAll()
      for (let i = said.length - 1; i >= 0; i--) if (holds(t, said[i]!) && !all.some((x) => holds(x, said[i]!))) said.splice(i, 1)
      if ([...leads.values()].includes(t.id)) reach('a lead is deleted')
      leads.delete(t.id)
      for (const w of windows) {
        w.files.delete(t.id)
        w.late = w.late.filter((x) => x.id !== t.id)
      }
      lastJoin = undefined
    },
    async restarts() {
      for (const t of await store.listAll()) if (running.has(t.id)) await lost(t)
      running.clear()
      presses = new Map()
      for (const x of said) if (x.finishedBy) x.finishedBy = { n: 0, row: new Set(), before: new Map(), isOver: true }
      lastJoin = undefined
      setUp()
      const before = await store.listAll()
      await mergeDuplicates(store, now())
      // The app itself neither merges a joined ticket, nor puts another conversation into it.
      const inGroups = new Set([...leads].flat())
      for (const t of before) {
        if (!inGroups.has(t.id) || t.source !== 'slack') continue
        const after = (await store.get(t.id))!
        expect([after.mergedInto, after.slack?.messages?.map((m) => m.ts)], `seed ${seed}: ${t.id} after a start of the app`).toEqual([t.mergedInto, t.slack?.messages?.map((m) => m.ts)])
      }
      book = createRowBook()
      const all = await store.listAll()
      book.load(all)
      for (const w of windows) {
        w.late = []
        w.files = new Map([...w.files].filter(([id]) => damaged.has(id)))
        for (const t of all) w.files.set(t.id, t)
      }
    },
    async hears() {
      for (const w of windows) if (next() < 0.7) for (const t of w.late.splice(0)) w.files.set(t.id, t)
    }
  }
  /** What was typed went into the conversation that the lead has now. */
  async function noteTyped(leadId: string): Promise<void> {
    if (!pasted) return
    expect(pasted.id, `seed ${seed}: typed into the lead's session`).toBe(leadId)
    noteText((await get(leadId))!.sessionId!, pasted.text)
  }
  /** A draft that was not sent goes with its process: what it told may be told again. */
  async function lost(lead: Ticket): Promise<void> {
    const sent = (await store.readEvents(lead.id)).filter((e) => e.kind === 'prompt' && e.sessionId === lead.sessionId)
    for (let i = typed.length - 1; i >= 0; i--) if (typed[i]!.sessionId === lead.sessionId && !sent.some((e) => e.at >= typed[i]!.at)) typed.splice(i, 1)
  }

  try {
    await actions['sync']!()
    const often = ['speaks', 'speaks', 'speaks', 'speaks', 'joins', 'joins', 'joins', 'undoes', 'hears', 'hears', 'starts', 'sends', 'tells', 'tells', 'finishes', 'reopens', 'damages', 'mends']
    const all = [...often, ...Object.keys(actions)]
    for (let step = 0; step < STEPS; step++) {
      const what = pick(all)!
      await actions[what]!()
      await judge(`step ${step} (${what})`)
    }
    for (const w of windows) for (const t of w.late.splice(0)) w.files.set(t.id, t)
    await judge('the end')
  } finally {
    for (const t of await store.listAll()) await store.settled(t.id)
    await rm(root, { recursive: true, force: true, maxRetries: 5 })
  }
}

describe('random days', () => {
  beforeEach(() => void vi.spyOn(console, 'error').mockImplementation(() => undefined))
  afterEach(() => void vi.restoreAllMocks())
  it(`lose nothing and hide nobody (${SEEDS} from ${FIRST} on)`, async () => {
    const reached = new Map<string, number>()
    for (let seed = FIRST; seed < FIRST + SEEDS; seed++) await day(seed, reached)
    // A rare state that no day comes to proves nothing.
    if (SEEDS >= 80) {
      const wanted = ['both are kept', 'no longer together', 'keep both fails', 'two join', 'a group joins', 'already joined', 'one is paused', 'at work', 'work begins in the middle', 'nobody has said who is paused', 'a join of two sessions fails', 'a pause is taken back', 'told by a join', 'told by a press', 'separated', 'taken back', 'all of a row are done', 'a row is opened again', 'a lead is started', 'a start behind a row is refused', 'a lead cannot be read', 'a lead can be read again', 'a lead is deleted', '"Mark done" fails', 'an Undo fails', 'a join fails', 'a second press', 'a press on a done row']
      expect(wanted.filter((x) => (reached.get(x) ?? 0) < 2), JSON.stringify([...reached])).toEqual([])
    }
  }, 120_000)
})
