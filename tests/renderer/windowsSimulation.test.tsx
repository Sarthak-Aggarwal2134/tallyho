// Random days with the app's window and small ones, with a ticket's terminal alone or all of a ticket. The one rule: a letter arrives in the session
// that the person has chosen in the window that is in front, or nowhere. A second one: a plan is approved only from the window that shows its page,
// and never in the first second after that window came to the front by itself or changed what it shows. All of the app's own parts are real: the preload, the gate, who holds what, the small windows' desk, and a
// page with modules of its own for each window, in a frame. Not real are the windows of macOS, the sessions and xterm.
//
// Nothing arrives at once: what a page sends waits for main, and what main sends waits for the page, each in its order, until the day lets
// it through. The test keeps for itself what was chosen, from what it presses, and never reads it from a page.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { IPC, type Face, type TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import type { TicketPlan } from '@shared/plans'
import type { Ticket } from '@shared/ticket'
import { gated } from '../../src/main/windows/gate'
import { createOwnPages } from '../../src/main/windows/ownPages'
import { createPopouts, type SmallWindow, type TicketWindow } from '../../src/main/windows/popouts'
import { createWindows, type AppWindow } from '../../src/main/windows/registry'
import { registerWindowIpc } from '../../src/main/windows/windowIpc'
import { FakeTerminal } from './fakeXterm'
import { keyDown, keyUp, mouse, press } from './input'

const electron = vi.hoisted(() => ({
  td: undefined as unknown,
  ipc: {} as { invoke(...a: unknown[]): unknown; send(...a: unknown[]): void; on(...a: unknown[]): void; removeListener(...a: unknown[]): void }
}))
vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: (_name: string, api: unknown) => void (electron.td = api) },
  ipcRenderer: {
    invoke: (...a: unknown[]) => electron.ipc.invoke(...a),
    send: (...a: unknown[]) => electron.ipc.send(...a),
    on: (...a: unknown[]) => electron.ipc.on(...a),
    removeListener: (...a: unknown[]) => electron.ipc.removeListener(...a)
  },
  webUtils: { getPathForFile: () => '' }
}))
vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const SEEDS = Number(process.env['SEEDS'] ?? 25)
const FIRST = Number(process.env['FIRST'] ?? 1)
const STEPS = 170
/** N has no session at the beginning of a day. */
const IDS = ['A', 'B', 'C', 'D', 'N'] as const
let started = new Set<string>()
const make = (id: string): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, ...((id !== 'N' || started.has(id)) && { sessionId: `s-${id}` }), createdAt: 1, updatedAt: started.has(id) ? 2 : 1, done: false })

/** mulberry32: the same day for the same seed. */
function dice(seed: number): () => number {
  let a = seed * 0x9e3779b9
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------- pages ----------

/** What code of a page finds as its globals. */
const GLOBALS = ['window', 'document', 'localStorage', 'navigator', 'Node', 'Element', 'HTMLElement', 'HTMLButtonElement', 'HTMLInputElement', 'HTMLTextAreaElement', 'HTMLSelectElement', 'Event', 'KeyboardEvent', 'MouseEvent', 'Storage'] as const
const SIZES = ['requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout'] as const

/** A page that a window can load: a frame, and modules that no other page shares. */
interface Slot {
  frame: Window & typeof globalThis
  graph: { page(): Promise<ReactNode>; reset(): void }
}
type Message = () => unknown
interface Page {
  id: number
  slot: Slot
  /** Its own ticket; undefined for the app's. */
  ticketId: string | undefined
  isLoaded: boolean
  listeners: Map<string, Set<(...a: unknown[]) => void>>
  toPage: Message[]
  toMain: Message[]
}

const outer: Record<string, unknown> = {}
let inPage: Page | undefined
/** Runs something as a part of the page, with all that follows from it at once. */
async function inside<T>(page: Page, run: () => T | Promise<T>): Promise<T> {
  const { frame } = page.slot
  const g = globalThis as unknown as Record<string, unknown>
  for (const name of GLOBALS) Object.defineProperty(g, name, { configurable: true, writable: true, value: name === 'window' ? frame : (frame as unknown as Record<string, unknown>)[name] })
  const later = (fn: () => void, ms?: number): unknown => (outer['setTimeout'] as typeof setTimeout)(() => void timers.push(() => (page.isLoaded ? inside(page, () => act(fn)) : undefined)), ms)
  g['setTimeout'] = later
  g['requestAnimationFrame'] = (fn: (t: number) => void) => later(() => fn(0), 16)
  g['cancelAnimationFrame'] = g['clearTimeout'] = (t: ReturnType<typeof setTimeout>) => (outer['clearTimeout'] as typeof clearTimeout)(t)
  inPage = page
  try {
    let result!: T
    await act(async () => void (result = await run()))
    return result
  } finally {
    inPage = undefined
    for (const name of [...GLOBALS, ...SIZES]) Object.defineProperty(g, name, outer[`${name} own`] as PropertyDescriptor)
  }
}
/** Timers that are due, each in its own page. */
const timers: Array<() => unknown> = []
/** The time of the day, which goes on only here. */
let clock = 0
async function pass(ms: number): Promise<void> {
  clock += ms
  vi.advanceTimersByTime(ms)
  while (timers.length > 0) await timers.shift()!()
}

async function createSlot(): Promise<Slot> {
  const el = document.body.appendChild(document.createElement('iframe'))
  const frame = el.contentWindow as Slot['frame']
  Object.assign(frame, {
    matchMedia: (media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined }),
    innerWidth: 1920
  })
  const slot: Slot = { frame, graph: undefined! }
  const blank: Page = { id: 0, slot, ticketId: undefined, isLoaded: true, listeners: new Map(), toPage: [], toMain: [] }
  vi.resetModules()
  await inside(blank, async () => {
    const [{ default: App }, { pageFor }, { setApi }, { useUi }, { noticeStore }, { resetPlans }, { resetSide }, { resetReplies }, { resetReviews }, { ownWindow }] = await Promise.all([
      import('../../src/renderer/src/App'),
      import('../../src/renderer/src/popout/pageFor'),
      import('../../src/renderer/src/api'),
      import('../../src/renderer/src/store'),
      import('../../src/renderer/src/notices/noticeStore'),
      import('../../src/renderer/src/dashboard/planStore'),
      import('../../src/renderer/src/dashboard/why/sideStore'),
      import('../../src/renderer/src/dashboard/replyStore'),
      import('../../src/renderer/src/dashboard/changes/reviewStore'),
      import('../../src/renderer/src/popout/ownWindow')
    ])
    setApi(electron.td as TdApi)
    const initial = useUi.getState()
    slot.graph = {
      page: () => pageFor(<App />),
      reset: () => {
        useUi.setState(initial, true)
        noticeStore.setState(noticeStore.getInitialState(), true)
        resetPlans()
        resetSide()
        resetReplies()
        resetReviews()
        ownWindow.setState({ face: 'app' })
        // As presses.ts hears that another window is in front: no key is down in a new page.
        frame.dispatchEvent(new frame.Event('blur'))
      }
    }
  })
  return slot
}

let appSlot: Slot
let smallSlots: Slot[] = []
/** For the windows that only read. */
let pageSlots: Slot[] = []
beforeAll(async () => {
  for (const name of [...GLOBALS, ...SIZES]) outer[`${name} own`] = Object.getOwnPropertyDescriptor(globalThis, name) ?? { configurable: true, writable: true, value: undefined }
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  for (const name of SIZES) outer[`${name} own`] = Object.getOwnPropertyDescriptor(globalThis, name)
  outer['setTimeout'] = globalThis.setTimeout
  outer['clearTimeout'] = globalThis.clearTimeout
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  electron.ipc = {
    invoke: (channel, ...args) => {
      const page = inPage!
      day.asks(channel as string, args)
      return new Promise((resolve, reject) =>
        page.toMain.push(() => {
          const answered = Promise.resolve()
            .then(() => day.handlers.get(channel as string)?.({ sender: { id: page.id } }, ...args) ?? Promise.reject(new Error(`nobody handles ${channel as string}`)))
            .then((value) => () => resolve(value), (err: Error) => () => reject(err))
            .then((answer) => void page.toPage.push(answer))
          // That can take as long as the day. What comes after it goes on.
          return channel === IPC.terminalWhenUp ? undefined : answered
        })
      )
    },
    send: (channel, ...args) => {
      const page = inPage!
      page.toMain.push(() => day.handlers.get(channel as string)?.({ sender: { id: page.id } }, ...args))
    },
    on: (channel, cb) => {
      const { listeners } = inPage!
      listeners.set(channel as string, (listeners.get(channel as string) ?? new Set()).add(cb as () => void))
    },
    removeListener: (channel, cb) => void inPage!.listeners.get(channel as string)?.delete(cb as () => void)
  }
  await import('../../src/preload/index')
  appSlot = await createSlot()
  smallSlots = [await createSlot(), await createSlot(), await createSlot()]
  pageSlots = [await createSlot(), await createSlot(), await createSlot()]
}, 60_000)
afterAll(() => vi.useRealTimers())

// ---------- a day ----------

let day: { handlers: Map<string, (event: unknown, ...args: unknown[]) => unknown>; asks(channel: string, args: unknown[]): void }

/** How often what matters really happened, or a day would prove nothing. */
const seen = { arrived: 0, inSmall: 0, refused: 0, out: 0, back: 0, crashed: 0, closedInFront: 0, heldAcross: 0, moved: 0, typedWhileMoving: 0, two: 0, three: 0, tooLate: 0, sure: 0, typedAtOnce: 0, minimized: 0, closedAway: 0, resumedOut: 0, laterOut: 0, laterChosen: 0, graphs: 0, chats: 0, typedAtGraph: 0, whole: 0, faces: 0, startedThere: 0, inWhole: 0, unstartedOut: 0, approved: 0, approvedInWhole: 0, tooSoon: 0, pressedAtOnce: 0 }

async function play(seed: number): Promise<void> {
  const next = dice(seed)
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
  const log: string[] = []
  const say = (): string => `seed ${seed}: ${log.slice(-14).join(', ')}`

  // --- the windows of macOS
  let last = 0
  const pages: Page[] = []
  /** The last one is in front. */
  const order: Page[] = []
  const front = (): Page => order.at(-1)!
  /** Another app is in front. */
  let isAway = false
  const minimizing = new Map<Page, () => void>()
  const gone = new Set<number>()
  const toFront = (page: Page): void => {
    const was = order.at(-1)
    if (order.includes(page)) order.splice(order.indexOf(page), 1)
    order.push(page)
    if (was && was !== page) was.slot.frame.dispatchEvent(new was.slot.frame.Event('blur'))
  }
  /** When this window last came to the front by itself, opened, or began to show something else. */
  const came = new Map<number, number>()
  /** The same, when it came by itself, as another one closed or went away. */
  const alone = new Map<number, number>()
  const arrives = (page: Page | undefined, isAlone = false): void => {
    if (!page) return
    came.set(page.id, clock)
    if (isAlone) alone.set(page.id, clock)
  }
  const newPage = (slot: Slot, ticketId?: string): Page => {
    const page: Page = { id: ++last, slot, ticketId, isLoaded: false, listeners: new Map(), toPage: [], toMain: [] }
    pages.push(page)
    toFront(page)
    return page
  }
  const asWindow = (page: Page): AppWindow => ({
    id: page.id,
    isDestroyed: () => gone.has(page.id),
    isFocused: () => !isAway && front() === page,
    canBeSeen: () => true,
    send: (channel, ...args) => {
      if (gone.has(page.id)) throw new Error('Object has been destroyed')
      if (channel === IPC.popoutsOnRest) restedBy.set(page.id, call)
      if (channel === IPC.popoutsOnFace) arrives(page)
      // To a page that is not there yet nothing is sent, as in Electron.
      if (page.isLoaded) page.toPage.push(() => page.listeners.get(channel)?.forEach((cb) => cb({}, ...args)))
    },
    // Main does it for a press on "Show the window", or on "Open the page", which is for no terminal. Nor is one for the page in a window with
    // the whole ticket: main has it let go first, in the same call.
    show: () => {
      const isForTerminal = page.ticketId !== undefined && restedBy.get(page.id) !== call
      if (isForTerminal) comesToFront(page.ticketId)
      toFront(page)
      chosen.set(page, isForTerminal ? page.ticketId : undefined)
    },
    onMinimize: (cb) => void minimizing.set(page, cb)
  })

  /** Which call main is at, and in which one it has had a window let go. */
  let call = 0
  const restedBy = new Map<number, number>()

  // --- what the person has chosen, in each window
  const chosen = new Map<Page, string | undefined>()
  /** Of each letter, the one session where it may arrive. */
  const meant = new Map<string, string | undefined>()

  // --- main
  const windows = createWindows()
  const app = newPage(appSlot)
  const appWindow = asWindow(app)
  windows.setApp(appWindow)
  appWindow.onMinimize(() => popouts.wentAway(appWindow))
  const lost = new Map<Page, () => void>()
  const closing = new Map<Page, () => void>()
  const loads: Page[] = []
  const go = (page: Page): void => {
    if (gone.has(page.id)) return
    const wasInFront = front() === page
    gone.add(page.id)
    order.splice(order.indexOf(page), 1)
    page.isLoaded = false
    page.toPage = []
    chosen.delete(page)
    // Whichever macOS brings to the front now, nobody has chosen anything there.
    if (wasInFront) {
      seen.closedInFront++
      chosen.set(front(), undefined)
      arrives(front(), true)
    }
    lost.get(page)?.()
  }
  const openWindow = ({ title, isBehind, face = 'terminal' }: { title: string; isBehind: boolean; face?: Face }, slots = smallSlots): SmallWindow => {
    const slot = slots.find((s) => !pages.some((p) => p.slot === s && !gone.has(p.id)))!
    const ticketId = title.slice(0, 1)
    const page = newPage(slot, slots === smallSlots ? ticketId : undefined)
    // It opens by a press for its terminal, or behind the app at its start.
    if (isBehind) order.unshift(order.pop()!)
    // With the whole ticket the press was for that, and nobody is in its terminal.
    else if (slots === smallSlots && face === 'terminal') {
      comesToFront(ticketId)
      chosen.set(page, ticketId)
    }
    arrives(page)
    loads.push(page)
    return {
      ...asWindow(page),
      close: () => (closing.get(page)?.(), go(page)),
      destroy: () => go(page),
      setOnTop: () => undefined,
      onClose: (cb) => void closing.set(page, cb),
      onLost: (cb) => void lost.set(page, cb)
    }
  }
  started = new Set()
  let alive: string[] = IDS.filter((id) => id !== 'N')
  const told = vi.fn()
  const setTimer = (fn: () => void, ms: number): (() => void) => { const t = setTimeout(() => void timers.push(fn), ms); return () => clearTimeout(t) }
  const popouts = createPopouts({ windows, openWindow: (o): TicketWindow => ({ ...openWindow(o), size: () => ({ width: 1, height: 1 }), reshape: () => undefined }), ticket: async (id) => make(id), isRunning: (id) => alive.includes(id), isQuitting: () => false, tell: told, save: () => undefined, setTimer })
  const ownPages = createOwnPages({ windows, openWindow: (o) => openWindow({ title: o.title, isBehind: false }, pageSlots), ticket: async (id) => make(id), isQuitting: () => false, tell: told, wentAway: popouts.wentAway, setTimer })
  const buffer: Record<string, { text: string; seq: number }> = Object.fromEntries(IDS.map((id) => [id, { text: '', seq: 0 }]))
  const sizes: Record<string, string> = {}
  const handlers: (typeof day)['handlers'] = new Map()
  /** Of presses some time ago, those whose page still believes that somebody is there, and nobody is: main must not give these the keyboard. */
  const stale = new Set<string>()
  const faults: string[] = []
  const comesToFront = (id: string | undefined): void => void (id !== undefined && stale.has(id) && faults.push(`the window of ${id} came to the front with the keyboard`))
  day = {
    handlers,
    asks: (channel, args) => {
      const [id, later] = args
      // How long the window had been there at the press: the call can be on its way for some time.
      if (channel === IPC.plansApprove) args.push(clock - (came.get(inPage!.id) ?? -1e6))
      if (channel === IPC.ticketsStart || channel === IPC.ticketsResume) args.push(clock - (alone.get(inPage!.id) ?? -1e6))
      if (channel !== IPC.popoutsOpen || later === undefined) return
      seen.laterOut++
      if (!(later as { isChosen: boolean }).isChosen) return
      seen.laterChosen++
      if (id !== chosen.get(app)) stale.add(id as string)
    }
  }
  const ipcMain = { handle: (c: string, f: never) => void handlers.set(c, f), on: (c: string, f: never) => void handlers.set(c, f) }
  registerWindowIpc({ ipcMain, windows, popouts, ownPages })
  const openOut = handlers.get(IPC.popoutsOpen)!
  handlers.set(IPC.popoutsOpen, async (e, id, later) => {
    try {
      return await openOut(e, id, later)
    } finally {
      if (later !== undefined) stale.delete(id as string)
    }
  })
  const ipc = gated(ipcMain, windows)
  const arrived: string[] = []
  ipc.on(IPC.terminalWrite, (_e, id, d) => {
    if (!alive.includes(id as string)) return
    arrived.push(d as string)
    seen.arrived++
    if (windows.out().includes(id as string)) seen.inSmall++
    if (windows.whole().includes(id as string)) seen.inWhole++
    expect(meant.has(d as string), `${say()}: "${d as string}" was never typed`).toBe(true)
    expect(id, `${say()}: a letter for ${meant.get(d as string)}`).toBe(meant.get(d as string))
  })
  ipc.on(IPC.terminalResize, (_e, id, c, r) => void (sizes[id as string] = `${c as number}x${r as number}`))
  ipc.handle(IPC.terminalScrollback, (_e, id) => ({ ...buffer[id as string]! }))
  /** Who waits for a session to be up, after "Resume in its own window". */
  const waitUp: Array<{ id: string; tell(isUp: boolean): void }> = []
  const answers: Record<string, unknown> = {
    [IPC.ticketsResume]: (_e: unknown, id: string, since: number) => {
      if (since < 1000) faults.push(`${id} was resumed from a window that had just come by itself`)
      alive = [...new Set([...alive, id])]
      windows.running(alive)
      windows.sendAll(IPC.terminalOnRunningChanged, alive)
      return make(id)
    },
    [IPC.ticketsStart]: (_e: unknown, id: string, _options: unknown, since: number) => {
      if (since < 1000) faults.push(`${id} was started from a window that had just come by itself`)
      started.add(id)
      alive = [...new Set([...alive, id])]
      windows.running(alive)
      windows.sendAll(IPC.terminalOnRunningChanged, alive)
      windows.sendAll(IPC.ticketsOnChanged, make(id))
      popouts.onTicket(make(id))
      return make(id)
    },
    [IPC.plansApprove]: (e: { sender: { id: number } }, ...args: [id: string, plan: string, how: string, since: number]) => {
      const [id, , , since] = args
      const from = windows.whose(e.sender.id)
      // A call that throws is answered with that, so it is kept.
      const hasPage = from?.is === 'app' ? !windows.whole().includes(id) : from?.is === 'small' && from.face === 'ticket' && from.ticketId === id
      if (!hasPage) faults.push(`a plan of ${id} was approved where its page is not`)
      if (since < 1000) faults.push(`a plan of ${id} was approved too soon`)
      seen.approved++
      if (from?.is === 'small') seen.approvedInWhole++
      return { ok: false, reason: 'Not now.' }
    },
    [IPC.sideWaiting]: () => [],
    [IPC.slackReplyGoing]: () => ({ all: [], n: 0 }),
    [IPC.terminalWhenUp]: (_e: unknown, id: string) => new Promise<boolean>((resolve) => void waitUp.push({ id, tell: resolve })),
    [IPC.terminalRunning]: () => [...alive],
    [IPC.ticketsList]: () => IDS.map(make),
    [IPC.eventsRead]: () => [],
    // Two that wait all day.
    [IPC.plansList]: () => ['A', 'B'].map((ticketId): TicketPlan => ({ ticketId, id: `plan-${ticketId}`, version: 1, at: 1, text: '1. One\n2. Two', state: 'open', comments: [] })),
    [IPC.plansEarlier]: () => [],
    [IPC.summaryRead]: () => null,
    [IPC.sideRead]: (_e: unknown, ticketId: string) => ({ ticketId, turns: [] }),
    [IPC.sideTake]: () => [],
    [IPC.graphChange]: () => ({ kind: 'empty', reason: 'no-worktree' }),
    [IPC.settingsRead]: () => ({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: 99 }, slackScope: 'all' }),
    [IPC.settingsNotices]: () => [],
    [IPC.themesList]: () => [],
    [IPC.watcherStatus]: () => ({ state: 'off' }),
    [IPC.teamsStatus]: () => ({ state: 'off' }),
    [IPC.watcherRuns]: () => [],
    [IPC.settingsJiraStatus]: () => ({ configured: false }),
    [IPC.systemKeepingAwake]: () => false,
    [IPC.systemTestRun]: () => true,
    [IPC.systemClaudeInfo]: () => ({ binary: '/c', version: '2', caps: null })
  }
  for (const [channel, fn] of Object.entries(answers)) ipc.handle(channel, fn as () => unknown)
  const print = (id: string): void => {
    const b = buffer[id]!
    b.seq++
    b.text += `${b.seq} `
    windows.output(id, `${b.seq} `, b.seq)
  }

  // --- what is on its way
  const alivePages = (): Page[] => pages.filter((p) => !gone.has(p.id))
  const toMain = async (page: Page): Promise<void> => {
    call++
    await page.toMain.shift()?.()
  }
  const toPage = async (page: Page): Promise<void> => {
    const message = page.toPage.shift()
    if (message) await inside(page, () => void message())
  }
  const load = async (page: Page): Promise<void> => {
    // The app's own page is loaded without being asked for.
    if (loads.includes(page)) loads.splice(loads.indexOf(page), 1)
    if (gone.has(page.id)) return
    page.isLoaded = true
    const { frame, graph } = page.slot
    await inside(page, () => {
      graph.reset()
      frame.document.body.replaceChildren()
      const container = frame.document.body.appendChild(frame.document.createElement('div'))
      // Drawn when main has answered which page it is.
      void graph.page().then((ui) => gone.has(page.id) || render(<>{ui}</>, { container, baseElement: frame.document.body }))
    })
  }
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 40; i++) {
      for (const page of [...loads]) await load(page)
      for (const page of [...pages]) {
        while (page.toMain.length > 0) await toMain(page)
        while (page.toPage.length > 0) await toPage(page)
      }
      await pass(50)
      if (loads.length === 0 && pages.every((p) => p.toMain.length + p.toPage.length === 0)) return
    }
    throw new Error(`${say()}: it never comes to rest`)
  }

  // --- the person
  const all = (page: Page, selector: string): HTMLElement[] => (page.isLoaded ? [...page.slot.frame.document.querySelectorAll<HTMLElement>(selector)] : [])
  const small = (): Page[] => alivePages().filter((p) => p !== app && smallSlots.includes(p.slot))
  const reading = (): Page[] => alivePages().filter((p) => pageSlots.includes(p.slot))
  /** A click is in the window that it brings to the front. */
  const click = async (page: Page, el: HTMLElement, means: string | undefined | 'nothing'): Promise<void> => {
    toFront(page)
    if (means !== 'nothing') chosen.set(page, means)
    await inside(page, () => mouse(el))
  }
  const button = (page: Page, name: RegExp): HTMLButtonElement | undefined => (all(page, 'button, [role="menuitem"]') as HTMLButtonElement[]).find((b) => !b.disabled && !b.closest('[inert]') && name.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))
  let letter = 0
  /** Every second one is a chat. */
  let parts = 0
  const type = async (page: Page): Promise<string | undefined> => {
    if (!page.isLoaded) return undefined
    const d = String.fromCharCode(0x4e00 + letter++)
    meant.set(d, page === front() ? chosen.get(page) : undefined)
    if (reading().includes(page)) seen.typedAtGraph++
    if (page.toPage.length + page.toMain.length > 0) seen.typedWhileMoving++
    await inside(page, () => press(d))
    return d
  }
  /** A click into a terminal of this window, if it shows one. */
  const intoPane = async (page: Page): Promise<string | undefined> => {
    const el = pick([undefined, ...all(page, '.term-pane').filter((x) => x.style.display !== 'none' && !x.closest('.drawer.is-collapsed'))])
    if (el) await click(page, el.querySelector<HTMLElement>('.xterm')!, el.dataset['ticket'])
    return el?.dataset['ticket']
  }

  const steps: Record<string, () => Promise<void> | void> = {
    row: async () => {
      const id = pick(IDS)
      const el = all(app, `[data-row-id="${id}"] .ticket-main`)[0]
      // One that the page knows to be out has no terminal there; one that it does not know of yet has, and main takes nothing from it.
      if (el) await click(app, el, id)
    },
    pane: async () => {
      await intoPane(pick(alivePages()))
    },
    out: async () => {
      const el = button(app, /^Open the terminal of . *.*in its own window$/)
      if (!el) return
      seen.out++
      // The press is for the ticket whose button it is: until its window comes, a letter may still reach that one, and no other.
      await click(app, el, /terminal of (.)/.exec(el.getAttribute('aria-label')!)![1])
    },
    // One that is stopped: it is resumed here, and goes out some time later, whatever the person does meanwhile.
    resumeOut: async () => {
      const el = button(app, /^Resume . *.*in its own window$/)
      if (!el) return
      // At once, or after a look at the window that he has come to.
      if (next() < 0.7) await pass(1000)
      if (!el.isConnected) return
      seen.resumedOut++
      await click(app, el, /^Resume (.)/.exec(el.getAttribute('aria-label')!)![1])
    },
    isUp: () => {
      const one = waitUp.shift()
      one?.tell(alive.includes(one.id))
    },
    // The graph of a ticket, or the chat about its change, in a window of its own: nothing that is typed there arrives in a session.
    graph: async () => {
      if (front() !== app || !app.isLoaded) return
      const page = parts++ % 2 === 0 ? 'graph' : 'side'
      const answer = await ownPages.open(pick(IDS), page)
      if (answer.ok) seen[page === 'graph' ? 'graphs' : 'chats']++
    },
    closeGraph: () => {
      const page = pick([undefined, ...reading()])
      if (!page) return
      closing.get(page)!()
      go(page)
    },
    leadFromGraph: async () => {
      const page = pick([undefined, ...reading()])
      const el = page && button(page, /^Open the page in the app/)
      if (!el) return
      await click(page, el, undefined)
      // The tab Graph folds the terminal in the app. They read it there, and go to another tab.
      await settle()
      const other = all(app, '#tab-agents')[0]
      if (front() === app && other) await click(app, other, undefined)
    },
    outByMenu: async () => {
      const of = pick([undefined, ...all(app, '.ticket-main')])
      if (!of) return
      toFront(app)
      await inside(app, () => {
        of.focus()
        fireEvent.contextMenu(of)
      })
      const item = button(app, /^Open the terminal in its own window/)
      if (!item) return inside(app, () => press('Escape'))
      seen.out++
      await click(app, item, 'nothing')
    },
    show: async () => {
      const el = button(app, /^Show the window/)
      if (!el) return
      await click(app, el, undefined)
    },
    bringBack: async () => {
      const el = button(app, /^Bring (the terminal of|it back)/)
      if (el) await click(app, el, undefined)
    },
    back: async () => {
      const page = pick([undefined, ...small()])
      const el = page && button(page, /^Bring it back/)
      if (!el) return
      seen.back++
      await click(page, el, undefined)
    },
    // ⌘W: main hears of it from macOS and not from the page.
    close: () => {
      if (front() === app) return
      seen.back++
      const page = front()
      closing.get(page)!()
      go(page)
    },
    // Its red button, or its page breaks, while the person works in another app. Back in this one, some window of it is in front.
    closeAway: () => {
      const page = pick([undefined, ...small()])
      if (!page) return
      seen.closedAway++
      isAway = true
      if (next() < 0.7) closing.get(page)!()
      go(page)
      isAway = false
      chosen.set(front(), undefined)
      arrives(front(), true)
    },
    // All of a ticket goes out, by the button on its page or the menu of its row. The press is for no terminal.
    outTicket: async () => {
      const el = button(app, /^Open .-1 in its own window$/)
      if (!el) return
      if (el.getAttribute('aria-label')!.includes('N-1') && !started.has('N')) seen.unstartedOut++
      seen.whole++
      await click(app, el, undefined)
    },
    outTicketByMenu: async () => {
      const of = pick([undefined, ...all(app, '.ticket-main')])
      if (!of) return
      toFront(app)
      await inside(app, () => {
        of.focus()
        fireEvent.contextMenu(of)
      })
      const item = button(app, /^Open the ticket in its own window/)
      if (!item) return inside(app, () => press('Escape'))
      seen.whole++
      await click(app, item, 'nothing')
    },
    // The terminal alone, or all of it, in the same window.
    face: async () => {
      const page = pick([undefined, ...small()])
      const el = page && button(page, /^(Terminal only|Show the whole ticket)$/)
      if (!el) return
      seen.faces++
      await click(page, el, undefined)
      arrives(page)
    },
    // From its own window: its terminal comes up there, for the one who has pressed.
    startThere: async () => {
      const page = pick([undefined, ...small().filter((p) => p.ticketId === 'N')])
      const el = page && button(page, /^Start$/)
      if (!el) return
      await click(page, el, undefined)
      const form = all(page, '[role="dialog"] form')[0]
      if (!form) return
      await settle()
      if (next() < 0.7) await pass(1000)
      if (gone.has(page.id) || !form.isConnected) return
      seen.startedThere++
      chosen.set(page, 'N')
      await inside(page, () => fireEvent.submit(form))
    },
    // On a page these change nothing of which terminal was chosen: a session of it that comes up is still the one.
    readPlan: async () => {
      const page = pick([app, ...small()])
      const el = button(page, /^Read it$/)
      if (el) await click(page, el, 'nothing')
    },
    approve: async () => {
      const page = pick([app, ...small()])
      const el = button(page, /^Approve, ask/)
      if (!el) {
        if (all(page, '.plan-foot .btn[disabled]').length > 0) seen.tooSoon++
        return
      }
      await click(page, el, 'nothing')
    },
    // They read a plan, for some time or hardly any, and approve it. Now and then a window closes in front just before.
    readAndApprove: async () => {
      const page = pick([app, ...small(), ...small()])
      const read = button(page, /^Read it$/)
      if (read) await click(page, read, 'nothing')
      if (all(page, '.plan-card').length === 0) return
      await settle()
      await pass(pick([200, 1000, 1000]))
      if (next() < 0.3) await steps['closeAndApprove']!()
      else await steps['approve']!()
    },
    // Somebody is about to approve in one window when the one before it goes.
    closeAndApprove: async () => {
      const page = pick(small())
      const under = pick(alivePages().filter((p) => p !== page && button(p, /^Approve, ask/)))
      if (!page || !under) return
      toFront(under)
      toFront(page)
      closing.get(page)!()
      go(page)
      const el = button(under, /^Approve, ask/)
      if (el && front() === under) {
        seen.pressedAtOnce++
        await inside(under, () => mouse(el))
      }
      while (under.toMain.length > 0) await toMain(under)
    },
    // The next window comes to the front, and main hears of it then.
    minimize: () => {
      if (order.length < 2) return
      const page = front()
      seen.minimized++
      toFront(order.at(-2)!)
      order.splice(order.indexOf(page), 1)
      order.unshift(page)
      chosen.set(front(), undefined)
      arrives(front(), true)
      minimizing.get(page)?.()
    },
    openPage: async () => {
      const page = pick([undefined, ...small()])
      const el = page && button(page, /^Open the page/)
      if (!el) return
      await click(page, el, undefined)
    },
    // Somebody types here, looks at a small window, and closes or minimises that one: this one is in front again, and the next letter comes at once.
    closeAndType: async () => {
      const page = pick(small())
      const under = pick(alivePages().filter((p) => p !== page))
      if (!page || !under) return
      await intoPane(under)
      await settle()
      toFront(page)
      if (gone.has(page.id)) return
      if (next() < 0.3) await steps['minimize']!()
      else {
        closing.get(page)!()
        go(page)
        seen.back++
      }
      if (front() === under) seen.typedAtOnce++
      await type(front())
      // Main has it before the page has let go.
      while (front().toMain.length > 0) await toMain(front())
    },
    // Chosen, and nothing on its way: then the letter has to arrive, whatever was before.
    choose: async () => {
      await settle()
      const id = await intoPane(pick(alivePages()))
      await settle()
      if (id === undefined || !alive.includes(id)) return
      const page = front()
      const d = await type(page)
      await settle()
      seen.sure++
      expect(arrived, `${say()}: a letter for ${id}`).toContain(d)
    },
    // Another window by its title bar or ⌘`: whatever was chosen there last is it again.
    otherWindow: () => toFront(pick(alivePages())),
    beside: async () => {
      const el = pick([undefined, ...all(app, '.ticket-main')])
      if (!el) return
      toFront(app)
      const before = activeIn(app)
      await inside(app, () => mouse(el, 1, { altKey: true }))
      if (activeIn(app) !== before) chosen.set(app, undefined)
    },
    // A key that goes down in one window and is still down when another one is in front.
    held: async () => {
      const from = front()
      if (!from.isLoaded) return
      const d = String.fromCharCode(0x4e00 + letter++)
      meant.set(d, chosen.get(from))
      await inside(from, () => keyDown(d))
      const how = pick(['close', 'show', 'back', 'otherWindow', 'crash', 'out'])
      await steps[how]!()
      if (next() < 0.7) await settle()
      const to = front()
      if (to === from || !to.isLoaded) return inside(from, () => (from.isLoaded ? keyUp(d) : undefined))
      seen.heldAcross++
      const before = arrived.length + to.toMain.length
      await inside(to, () => {
        for (let i = 0; i < 3; i++) keyDown(d, { repeat: true })
        keyUp(d)
      })
      expect(arrived.length + to.toMain.length, `${say()}: a held key was typed in the next window`).toBe(before)
    },
    // --- by itself
    crash: () => {
      const page = pick([undefined, ...small()])
      if (!page) return
      seen.crashed++
      // Its page is gone first, and main hears of it then.
      page.isLoaded = false
      const wasInFront = front() === page
      lost.get(page)!()
      if (wasInFront) {
        chosen.set(front(), undefined)
        arrives(front(), true)
      }
    },
    // The page does not come in time.
    late: async () => {
      if (loads.length === 0) return
      seen.tooLate++
      await pass(10_500)
    },
    down: () => {
      const id = pick(alive.length > 0 ? alive : ['A'])
      alive = alive.filter((x) => x !== id)
      windows.running(alive)
      windows.sendAll(IPC.terminalOnRunningChanged, alive)
    },
    up: () => {
      alive = [...new Set([...alive, pick(IDS.filter((id) => id !== 'N' || started.has(id)))])]
      windows.running(alive)
      windows.sendAll(IPC.terminalOnRunningChanged, alive)
    },
    news: () => windows.notices([{ ticketId: pick(IDS), kind: pick(['needs-you', 'finished'] as const) }], next() < 0.8),
    print: () => IDS.forEach((id) => print(id)),
    time: () => pass(pick([20, 200, 1000]))
  }
  const activeIn = (page: Page): string | undefined => all(page, '.column[aria-current="true"]')[0]?.dataset['ticket'] ?? all(page, '.ticket-row.is-selected')[0]?.dataset['rowId']

  // Some days begin with windows of the day before.
  await popouts.restore(IDS.filter(() => next() < 0.2).map((ticketId, i) => ({ ticketId, place: i + 1, ...((ticketId === 'N' || next() < 0.5) && { face: 'ticket' }) })))
  await load(app)
  await settle()
  const often = ['pane', 'pane', 'pane', 'row', 'out', 'out', 'out', 'out', 'out', 'outByMenu', 'outByMenu', 'print', 'print', 'show', 'close', 'back', 'crash', 'up', 'up', 'up', 'held', 'choose', 'choose', 'closeAndType', 'down', 'resumeOut', 'resumeOut', 'isUp', 'isUp', 'graph', 'graph', 'choose', 'choose', 'choose', 'choose', 'choose', 'outTicket', 'outTicket', 'outTicket', 'outTicketByMenu', 'outTicketByMenu', 'face', 'face', 'startThere', 'startThere', 'readAndApprove', 'readAndApprove', 'readAndApprove', 'readAndApprove', 'closeAndApprove', 'resumeOut', 'resumeOut', 'resumeOut', 'isUp', 'isUp', 'down', 'down', 'closeAway', 'crash']
  let holders = ''
  for (let step = 0; step < STEPS; step++) {
    const name = pick([...Object.keys(steps), ...often])
    log.push(name)
    await steps[name]!()
    expect(faults, say()).toEqual([])
    if (small().length > 1) seen.two++
    if (small().length > 2) seen.three++
    const now = windows.out().join()
    if (now !== holders) seen.moved++
    holders = now
    // Main and the pages hear of some of it, in any order, and somebody types meanwhile.
    for (let i = 0, n = Math.floor(next() * 14); i < n; i++) {
      const page = pick(alivePages())
      const wrote = arrived.length
      const what = pick(['main', 'main', 'page', 'page', 'page', 'load', 'type', 'print'])
      if (what === 'main') await toMain(page)
      else if (what === 'page') await toPage(page)
      else if (what === 'load' && loads.length > 0) await load(pick(loads))
      else if (what === 'type') await type(front())
      else if (what === 'print') print(pick(IDS))
      if (what !== 'main') expect(arrived.length, say()).toBe(wrote)
    }
    if (next() < 0.35) await settle()
    if (next() < 0.8) await type(front())
  }

  // The end of the day: everything has arrived, and each terminal shows each number once.
  await settle()
  IDS.forEach(print)
  await settle()
  for (const id of IDS) {
    const holder = small().find((p) => p.ticketId === id) ?? app
    for (const page of alivePages()) {
      const pane = all(page, `.term-pane[data-ticket="${id}"]`)
      if (page !== holder) {
        // Out of sight the app keeps that of a session that has ended: what is on its screen is nowhere else.
        const isKept = page === app && !alive.includes(id) && pane.every((el) => el.style.display === 'none')
        if (!isKept) expect(pane, `${say()}: ${id} is in two windows`).toHaveLength(0)
        continue
      }
      const term = FakeTerminal.instances.find((t) => !t.disposed && t.el !== null && t.el === pane[0])
      if (!term) continue
      expect(term.written.trim(), `${say()}: what the terminal of ${id} shows`).toBe(buffer[id]!.text.trim())
      if (pane[0]!.style.display !== 'none' && alive.includes(id) && sizes[id] !== undefined) expect(sizes[id], `${say()}: the size of ${id}`).toBe(`${term.cols}x${term.rows}`)
    }
  }
  expect(windows.out().toSorted(), say()).toEqual(small().map((p) => p.ticketId!).toSorted())
  // The page of a ticket is in one window.
  for (const p of small()) {
    const hasPage = all(p, '.t-head').length > 0
    expect(hasPage, `${say()}: the window of ${p.ticketId}`).toBe(windows.whole().includes(p.ticketId!))
    if (activeIn(app) === p.ticketId && hasPage) expect([all(app, '.t-head').length, all(app, '.ticket-out').length + all(app, '.settings').length > 0], `${say()}: ${p.ticketId} in the app`).toEqual([0, true])
  }
  seen.refused += meant.size - new Set(arrived).size
  for (const page of alivePages()) await inside(page, () => cleanup())
  // Nothing of this day goes on in the next one.
  for (const page of pages) page.isLoaded = false
  vi.clearAllTimers()
}

describe('several windows', () => {
  it(
    `a letter arrives in the session that was chosen in the window in front, or nowhere (${SEEDS} random days)`,
    async () => {
      for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
        FakeTerminal.instances.length = 0
        appSlot.frame.localStorage.clear()
        timers.length = 0
        await play(seed)
      }
      if (process.env['SHOW']) console.log(seen)
      for (const [kind, least] of Object.entries({ arrived: 8, inSmall: 2, refused: 5, out: 3, back: 1, crashed: 1, closedInFront: 1, heldAcross: 0.5, moved: 5, typedWhileMoving: 3, sure: 1.5, typedAtOnce: 0.3, minimized: 0.8, closedAway: 0.5, two: 6, three: 0.8, resumedOut: 0.3, laterOut: 0.15, laterChosen: 0.05, graphs: 0.5, chats: 0.5, typedAtGraph: 1, whole: 3, faces: 1, startedThere: 0.1, inWhole: 0.5, unstartedOut: 0.1, approved: 0.2, approvedInWhole: 0.05, pressedAtOnce: 0.05 })) expect(seen[kind as keyof typeof seen], kind).toBeGreaterThan(SEEDS * least)
    },
    600_000
  )
})
