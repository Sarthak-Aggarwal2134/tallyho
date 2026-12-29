// Random days with two, three and four tickets beside each other. The one rule: a key arrives in the session that the person has chosen, or
// nowhere. Chosen is the ticket whose terminal or column their last press was meant for. The test keeps that for itself, from what it
// presses, and never reads it from the store or from what has the keyboard. What was typed is sent to whatever has the keyboard in the
// page, never to a terminal that the test picks.
import { act, cleanup, createEvent, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import type { TicketPlan } from '@shared/plans'
import { defaultSettings } from '@shared/settings'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { resetPlans } from '../../src/renderer/src/dashboard/planStore'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { openFound } from '../../src/renderer/src/search/foundStore'
import { flushEvents, useUi } from '../../src/renderer/src/store'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { EDGE_MS } from '../../src/renderer/src/shell/Sidebar'
import { FakeTerminal } from './fakeXterm'
import { keyDown, keyUp, mouse, press } from './input'

// MAC=1: with the keys of a Mac. Without it Ctrl+S and Ctrl+T in a terminal are the session's own.
vi.hoisted(() => {
  if (process.env['MAC']) Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' })
})
vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const SEEDS = Number(process.env['SEEDS'] ?? 40)
/** The first random day: several runs side by side can share a long look. */
const FIRST = Number(process.env['FIRST'] ?? 1)
const STEPS = 120
const initial = useUi.getState()
const IDS = ['A', 'B', 'C', 'D', 'E', 'N', 'M'] as const
const make = (id: string): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, createdAt: 1, updatedAt: 1, done: false, ...('NM'.includes(id) ? {} : { sessionId: `s-${id}` }) })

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

let written: Array<{ id: string; d: string }> = []
/** Texts that were pasted and have arrived; each is the name of the ticket it was pasted for. */
let pasted: Array<{ id: string; for: string }> = []
/** Files that reached a session, and whose terminal each was dropped on, which is its name. */
let dropped: Array<{ id: string; for: string }> = []
let changed: (t: Ticket) => void = () => undefined
let running: (ids: string[]) => void = () => undefined
let failed: Parameters<TdApi['tickets']['onStartFailed']>[0] = () => undefined
let notice: (id: string, text: string) => void = () => undefined
let tellPlan: (plan: TicketPlan) => void = () => undefined
let notices: Parameters<TdApi['system']['onNotices']>[0] = () => undefined
let choose: Parameters<TdApi['system']['onSelectTicket']>[0] = () => undefined
let release: Array<() => void> = []
/** The tickets that are in a window of their own, as main has it, and how the page hears of a change. */
let outs: string[] = []
let tellOut: (out: string[]) => void = () => undefined
const nowOut = (next: string[]): void => tellOut((outs = next))
/**
 * Steps with two columns or more, with three or more, with four, and those in which the column with the keyboard went. Then how often each kind of step that
 * could lead a key astray really happened, and how often a press led into the terminal that it was meant for.
 */
const seen = { columns: 0, three: 0, four: 0, lost: 0, held: 0, heldOnRow: 0, twice: 0, upOnButton: 0, upInMenu: 0, cancelled: 0, back: 0, found: 0, late: 0, entered: 0, answered: 0, putThere: 0, letGo: 0, madeAgain: 0, out: 0, backByItself: 0, backInPage: 0, hidden: 0, looks: 0, escaped: 0, keyInTerminal: 0, newTicket: 0, cardFirst: 0 }
const on =
  <T,>(set: (cb: T) => void) =>
  (cb: T): (() => void) => {
    set(cb)
    return () => undefined
  }

function fakeApi(): TdApi {
  const base = createPreviewApi({ empty: true })
  return {
    ...base,
    tickets: {
      ...base.tickets,
      list: async () => [...IDS.map(make), make(WATCHER_TICKET_ID)],
      onChanged: on((cb: typeof changed) => (changed = cb)),
      onStartFailed: on((cb: typeof failed) => (failed = cb)),
      resume: () => new Promise<never>(() => undefined)
    },
    events: { read: async () => [], onEvent: () => () => undefined },
    settings: { ...base.settings, read: async () => ({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: 99 } }), notices: async () => [] },
    terminal: {
      ...base.terminal,
      write: (id, d) => {
        const text = /^\x1b\[200~(.*)\x1b\[201~$/.exec(d)?.[1]
        if (text === undefined) written.push({ id, d })
        else pasted.push({ id, for: text })
      },
      pasteImage: () => new Promise((done) => release.push(() => done({ ok: true }))),
      resize: () => undefined,
      scrollback: async () => ({ text: '', seq: 0 }),
      onData: () => () => undefined,
      running: async () => ['A', 'B', 'C', 'D'],
      onRunningChanged: on((cb: typeof running) => (running = cb)),
      onDisk: (files) => files.every((f) => f.type === ''),
      dropFiles: (id, files) => {
        dropped.push({ id, for: files[0]!.name })
        // Main answers when it likes.
        return new Promise((done) => release.push(() => done({ ok: false, reason: 'Not now.' })))
      }
    },
    popouts: {
      ...base.popouts,
      list: async () => ({ out: outs, whole: [] }),
      onChanged: on((cb: typeof tellOut) => (tellOut = cb)),
      open: async (id) => {
        nowOut([...outs, id])
        seen.out++
        return { ok: true }
      },
      bringBack: (id) => nowOut(outs.filter((x) => x !== id))
    },
    plans: { ...base.plans, onChanged: on((cb: typeof tellPlan) => (tellPlan = cb)), approve: async () => ({ ok: true }), toTerminal: async () => ({ ok: true }) },
    system: { ...base.system, onNotice: on((cb: typeof notice) => (notice = cb)), onNotices: on((cb: typeof notices) => (notices = cb)), onSelectTicket: on((cb: typeof choose) => (choose = cb)) }
  }
}

const all = <T extends HTMLElement = HTMLElement>(selector: string): T[] => [...document.querySelectorAll<T>(selector)]
const columns = (): HTMLElement[] => all('.column')
/** Whose terminal has the keyboard in the page. */
const heard = (): string | undefined => document.activeElement?.closest<HTMLElement>('.term-pane')?.dataset['ticket']
/** The ticket that the page marks as the active one: its column, or the terminal or the row of the one that has the page. */
const activeInPage = (): string | undefined => {
  const marked = all('.column[aria-current="true"]')
  if (columns().length > 0) expect(marked).toHaveLength(1)
  return marked[0]?.dataset['ticket'] ?? all('.term-pane').find((el) => el.style.display !== 'none')?.dataset['ticket'] ?? all('.ticket-row.is-selected')[0]?.dataset['rowId']
}
const order = (): string => columns().map((c) => c.dataset['ticket']).join()
/** The buttons of the columns, and the way back to them. */
const buttons = (): HTMLButtonElement[] => all<HTMLButtonElement>('.column button, .columns-back button').filter((b) => !b.disabled)
const isMac = /Mac/.test(navigator.platform || navigator.userAgent)

beforeEach(() => {
  localStorage.clear()
  written = []
  pasted = []
  dropped = []
  release = []
  outs = []
  FakeTerminal.instances.length = 0
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 2560 })
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  useUi.setState(initial, true)
  resetPlans()
  noticeStore.setState(noticeStore.getInitialState(), true)
  setApi(fakeApi())
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function day(seed: number): Promise<void> {
  const next = dice(seed)
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(next() * list.length)]!
  await act(async () => void render(<App />))
  await act(async () => void vi.advanceTimersByTime(10))
  let alive = ['A', 'B', 'C', 'D']
  const goes = (ids: string[]): void => act(() => running((alive = ids)))
  const log: string[] = []
  let letter = 0
  /** The ticket whose comments were just put into its terminal. */
  let putFor: string | undefined
  /** The ticket that the last press was meant for, if it was meant for a terminal or a column at all. */
  let chosen: string | undefined
  /** Tickets that went into another one. */
  const into: Record<string, string> = {}
  const say = (): string => `seed ${seed}: ${log.slice(-8).join(', ')}; active ${activeInPage()}, chosen ${chosen}, keyboard ${heard()}`
  /** The terminals that were in the page, and the tickets whose terminal went meanwhile. */
  const had = new Map<string, HTMLElement>()
  const went = new Set<string>()
  /** Whoever runs keeps the terminal that it has, and what is on screen has one. Only one that has ended goes, or that goes out, and comes again when it is opened. */
  const terminals = (where: string): void => {
    const now = new Map(all('.term-pane').map((el) => [el.dataset['ticket']!, el]))
    for (const [id, el] of had) {
      if (now.get(id) === el) continue
      // It is in a window of its own, and back it is a new one.
      if (outs.includes(id)) {
        had.delete(id)
        continue
      }
      expect(alive, `${where}: the terminal of ${id}`).not.toContain(id)
      had.delete(id)
      went.add(id)
      seen.letGo++
    }
    for (const [id, el] of now) {
      had.set(id, el)
      if (went.delete(id)) seen.madeAgain++
    }
    const onScreen = columns().length > 0 ? columns().map((c) => c.dataset['ticket']!) : all('.ticket-row.is-selected').map((el) => el.dataset['rowId']!)
    for (const id of onScreen) if ('ABCDE'.includes(id) && !outs.includes(id)) expect(now.get(id)?.style.display, `${where}: ${id} is on screen`).toBe('block')
  }
  /** What a repeat and a second click may not change. */
  const now = (): unknown[] => [activeInPage(), order(), document.activeElement]
  /** A press that was meant for this ticket's terminal: it is there, unless there is nothing to type in, or a reason lies over it. */
  const leadsInto = (id: string | undefined): void => {
    chosen = id
    const pane = all('.term-pane').find((el) => el.dataset['ticket'] === id && el.style.display !== 'none')
    if (!pane || all(columns().length > 0 ? `.column[data-ticket="${id}"] .term-problem-reason` : '.drawer .term-problem-reason').length > 0) return
    expect(heard(), say()).toBe(id)
    seen.entered++
  }
  /** What a press on a button of the columns means. Asked before the press, since most of them are gone after it. */
  const meaningOf = (el: HTMLElement): (() => void) => {
    log.push(`(${el.getAttribute('aria-label') ?? el.textContent})`)
    const id = el.closest<HTMLElement>('.column')?.dataset['ticket']
    const isClose = el.matches('.column-close')
    // "Resume in its own window" and "Attach" stand in the header too, and are meant for its session, as each Resume is.
    const isWay = id === undefined || (el.closest('.column-head') !== null && !/^(Resume|Attach) /.test(el.getAttribute('aria-label') ?? ''))
    return () => {
      if (id === undefined) seen.back++
      if (isClose ? id === chosen : isWay) chosen = undefined
      else if (!isClose) chosen = id
    }
  }
  /** Goes down once, and then repeats and repeats. With `first` the ⌥ is let go before it. */
  const hold = (key: 'Enter' | ' ', altKey: boolean, meant: () => void): void => {
    const first = next() < 0.5
    log.push(`(${altKey ? '⌥' : ''}${key === ' ' ? 'Space' : key}${first ? ', a modifier' : ''})`)
    if (altKey) keyDown('Alt', { altKey })
    keyDown(key, { altKey })
    if (key === 'Enter') meant()
    const before = now()
    for (let i = 0; i < 3; i++) keyDown(key, { altKey, repeat: true })
    if (altKey && first) keyUp('Alt')
    // Another modifier that is touched meanwhile.
    else if (first) press(pick(['Shift', 'Meta', 'Control', 'Alt']))
    for (let i = 0; i < 3; i++) keyDown(key, { altKey: altKey && !first, repeat: true })
    expect(now(), `${say()}, held`).toEqual(before)
    seen.held++
    keyUp(key, { altKey: altKey && !first })
    if (key === ' ') meant()
    if (altKey && !first) keyUp('Alt')
  }
  /** "Open beside": a new column leaves everything as it is; one that is there already is the active one, and nobody is in it. */
  const besides = (id: string, before: string | undefined): void => {
    if (activeInPage() !== before || (activeInPage() === id && columns().length > 0)) chosen = undefined
  }
  const closeDialog = (): void => {
    if (all('[aria-modal="true"]').length > 0) press('Escape')
  }

  const event = (id: string, e: Partial<TdEvent> & { kind: TdEvent['kind'] }): void =>
    act(() => {
      useUi.getState().appendEvent(id, { at: ++letter, sessionId: `s-${id}`, ...e } as TdEvent)
      flushEvents()
    })
  const isAway = (): boolean => all('.side.is-away').length > 0
  /** Of a hidden sidebar nobody can press anything: the pointer goes to the edge of the window first. */
  const lookIn = (): void => {
    if (!isAway()) return
    fireEvent.pointerMove(all('.side-edge')[0]!, { buttons: 0 })
    act(() => void vi.advanceTimersByTime(EDGE_MS))
    expect(isAway(), say()).toBe(false)
    seen.looks++
  }
  const row = (id: string): HTMLElement | undefined => (lookIn(), all(`[data-row-id="${id}"] .ticket-main`)[0])
  /** ⌘ and a letter, held a little too long, and ⌘ is let go before it. True when it was pressed in a terminal. */
  const command = (letter: 's' | 't'): boolean => {
    const isInTerminal = heard() !== undefined
    const key = { key: letter, code: `Key${letter.toUpperCase()}` }
    const at = (): Element => document.activeElement ?? document.body
    const mod = isMac ? { metaKey: true } : { ctrlKey: true }
    act(() => void fireEvent.keyDown(at(), { ...key, ...mod }))
    for (let i = 0; i < 2; i++) act(() => void fireEvent.keyDown(at(), { ...key, ...mod, repeat: true }))
    const wrote = written.length
    if (isMac || !isInTerminal) for (let i = 0; i < 2; i++) act(() => void fireEvent.keyDown(at(), { ...key, repeat: true }))
    expect(written.slice(wrote), `${say()}, ${letter} held`).toEqual([])
    // On a Mac nobody hears that the letter goes up while ⌘ is down.
    if (!isMac || next() < 0.5) act(() => void fireEvent.keyUp(at(), key))
    if (isInTerminal) seen.keyInTerminal++
    return isInTerminal
  }
  const drop = (target: Element): void => {
    const e = createEvent.drop(target)
    Object.defineProperty(e, 'dataTransfer', { value: { types: ['Files'], files: [new File(['x'], target.closest<HTMLElement>('.term-pane')!.dataset['ticket']!)], dropEffect: 'none' } })
    fireEvent(target, e)
  }

  /** What the user does. Only these may take the keyboard to another session. */
  const own: Record<string, () => void> = {
    row: () => {
      const id = pick(IDS)
      const el = row(id)
      if (!el) return
      const isOther = activeInPage() !== id
      mouse(el)
      if (isOther) leadsInto(id)
      else chosen = id
    },
    beside: () => {
      const id = pick(IDS)
      const el = row(id)
      if (!el) return
      const active = activeInPage()
      mouse(el, 1, { altKey: true })
      besides(id, active)
      if (next() < 0.5) return
      const before = [activeInPage(), order()]
      mouse(el, 2, { altKey: true })
      expect([activeInPage(), order()], `${say()}, twice`).toEqual(before)
    },
    rowKey: () => {
      const id = pick(IDS)
      const el = row(id)
      if (!el) return
      act(() => el.focus())
      const active = activeInPage()
      hold(pick(['Enter', ' ']), false, () => (active === id ? (chosen = id) : leadsInto(id)))
      seen.heldOnRow++
    },
    besideKey: () => {
      const id = pick(IDS)
      const el = row(id)
      if (!el) return
      act(() => el.focus())
      const active = activeInPage()
      hold('Enter', true, () => besides(id, active))
      seen.heldOnRow++
    },
    pane: () => {
      const seen = all('.term-pane').filter((el) => el.style.display !== 'none')
      if (seen.length === 0) return
      const el = pick(seen)
      mouse(el.querySelector('.xterm')!)
      leadsInto(el.dataset['ticket'])
    },
    head: () => {
      const el = pick([undefined, ...all('.column-title')])
      if (!el) return
      mouse(el)
      leadsInto(el.closest<HTMLElement>('.column')!.dataset['ticket'])
    },
    close: () => {
      const el = pick([undefined, ...all('.column-close'), ...all('.column.is-active .column-close')])
      if (!el) return
      meaningOf(el)()
      mouse(el)
    },
    // Whatever is there by the time of the second click: another column, its button, the way back.
    twice: () => {
      const el = pick([undefined, ...buttons()])
      if (!el) return
      meaningOf(el)()
      mouse(el)
      closeDialog()
      const under = pick([undefined, ...[...all('.column-title, .column-text'), ...buttons(), ...all('.term-pane').filter((p) => p.style.display !== 'none')].filter((x) => x !== el)])
      if (!under) return
      const before = now()
      mouse(under, 2)
      expect(now(), `${say()}, twice`).toEqual(before)
      seen.twice++
    },
    button: () => {
      const el = pick([undefined, ...buttons()])
      if (!el) return
      meaningOf(el)()
      mouse(el)
      closeDialog()
    },
    // On the page: reading a plan and answering it. Neither is a press for a terminal.
    readPlan: () => {
      act(() => void vi.advanceTimersByTime(1000))
      const free = (selector: string): HTMLButtonElement[] => all<HTMLButtonElement>(selector).filter((b) => !b.disabled && !b.closest('[inert]'))
      const answers = free('.plan-foot button')
      const el = pick([undefined, ...free('.plan-line button'), ...answers, ...answers, ...answers])
      if (!el) return
      act(() => el.focus())
      if (el.closest('.plan-foot')) seen.answered++
      // Its comments go into the terminal, and the keyboard with them once main has answered.
      if (el.textContent?.startsWith('Put your')) putFor = activeInPage()
      hold(pick(['Enter', ' ']), false, () => undefined)
    },
    // A dialog that opens from wherever the keyboard is, and is closed by an Enter that is held too long.
    cancelKey: () => {
      // Given back to a button, a held Enter presses that again and again, as in every page.
      if (document.activeElement instanceof HTMLButtonElement) return
      act(() => all<HTMLButtonElement>('.side-new')[0]?.click())
      const cancel = all<HTMLButtonElement>('[aria-modal="true"] button').find((b) => b.textContent === 'Cancel')
      if (!cancel) return
      act(() => cancel.focus())
      hold('Enter', false, () => undefined)
      seen.cancelled++
    },
    buttonKey: () => {
      const el = pick([undefined, ...buttons(), ...all<HTMLButtonElement>('.columns-back button')])
      if (!el) return
      act(() => el.focus())
      hold(pick(['Enter', ' ']), next() < 0.3, meaningOf(el))
      closeDialog()
    },
    arrow: () => {
      const key = pick(['ArrowLeft', 'ArrowRight'])
      const at = (): Element => document.activeElement ?? document.body
      const mods = isMac ? { ctrlKey: true, metaKey: true } : { ctrlKey: true, altKey: true }
      // In a text field the keys are the field's, and lead to no column.
      const isInField = at() instanceof HTMLInputElement
      const places = columns().map((c) => c.dataset['ticket'])
      const to = places.indexOf(activeInPage()) + (key === 'ArrowRight' ? 1 : -1)
      let isLeft = true
      act(() => void (isLeft = fireEvent.keyDown(at(), { key, ...mods })))
      // Columns that wait behind a page, or have no room: the key goes from one to the next all the same.
      if (places.length === 0 && !isLeft) chosen = activeInPage()
      for (let i = 0; i < 2; i++) act(() => void fireEvent.keyDown(at(), { key, repeat: true, ...mods }))
      if (places.length > 0) {
        // One that has no room now can stand between two that are on screen: the key leads to it, and it comes on screen.
        const active = activeInPage()
        if (!isInField) chosen = places.includes(active) ? places[Math.min(places.length - 1, Math.max(0, to))] : active
        // The arrow is let go last.
        for (const mod of isMac ? ['Meta', 'Control'] : ['Control', 'Alt']) keyUp(mod)
        keyDown(key, { repeat: true })
      }
      act(() => void fireEvent.keyUp(at(), { key }))
    },
    nextNeedsYou: () => {
      act(() => {
        const isLeft = fireEvent.keyDown(document.activeElement ?? document.body, { key: 'N', code: 'KeyN', shiftKey: true, ...(isMac ? { metaKey: true } : { ctrlKey: true }) })
        // It says itself when there is none to go to.
        if (!isLeft) chosen = useUi.getState().selectedId ?? undefined
      })
    },
    banner: () => {
      const id = pick(IDS)
      act(() => choose(id, { terminal: true }))
      chosen = into[id] ?? id
    },
    found: () => {
      const id = pick(IDS)
      const isAtMessage = next() < 0.7
      const wasBeside = columns().length > 0
      act(() => openFound(id, isAtMessage ? { thread: 't', entry: 'e' } : undefined))
      chosen = isAtMessage && wasBeside ? undefined : (into[id] ?? id)
      if (!isAtMessage || !wasBeside) return
      expect([order(), all('.main')[0]!.hasAttribute('inert')], say()).toEqual(['', false])
      seen.found++
    },
    // A picture that takes its time, and a text behind it, which has to wait for it.
    paste: () => {
      const id = heard()
      if (id === undefined) return
      const picture = new File(['x'], 'x.png', { type: 'image/png' })
      picture.slice = () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) as Blob
      for (const [files, text] of [[[picture], ''], [[], id]] as const) act(() => void fireEvent.paste(document.activeElement!, { clipboardData: { files, getData: () => text } }))
      // And on to another column meanwhile.
      if (next() < 0.7) own['pane']!()
    },
    tab: () => press('Tab'),
    // By the key or by its button. Whoever is in a terminal that is still on screen stays in it.
    hide: () => {
      const [before, wasHidden] = [heard(), useUi.getState().sidebarHidden]
      const isByKey = next() < 0.8 && (isMac || before === undefined)
      // In Settings the key saves, and the sidebar stays as it is.
      const isSave = isByKey && useUi.getState().view === 'settings'
      if (isByKey) command('s')
      else mouse(all('.sidebar-toggle')[0]!)
      expect(useUi.getState().sidebarHidden, say()).toBe(isSave ? wasHidden : !wasHidden)
      if (isByKey && before !== undefined && all('.drawer.is-collapsed').length === 0) expect(heard(), `${say()}, hidden`).toBe(before)
      expect(document.activeElement?.closest('[inert]') ?? null, say()).toBeNull()
      seen.hidden++
    },
    // The pointer leaves a sidebar that lies over the page, or somebody who is in there presses Esc. In a terminal that is Claude's.
    lookAway: () => {
      if (all('.side.is-over').length === 0) return
      if (heard() === undefined && next() < 0.5) {
        const wrote = written.length
        // Every second day somebody has just looked at that card.
        const ring = all<HTMLButtonElement>('.side [aria-haspopup="dialog"][data-tour="usage"][aria-expanded="false"]')[0]
        if (seed % 2 === 0 && ring) mouse(ring)
        // The card of the ring above Settings goes first, and the sidebar stays for that key, as with a menu.
        if (all('.side [aria-haspopup="dialog"][aria-expanded="true"]').length > 0) {
          press('Escape')
          expect([all('.usage-card').length, isAway(), written.slice(wrote)], `${say()}, Esc in the card`).toEqual([0, false, []])
          seen.cardFirst++
        }
        keyDown('Escape')
        for (let i = 0; i < 3; i++) keyDown('Escape', { repeat: true })
        keyUp('Escape')
        expect([isAway(), written.slice(wrote)], `${say()}, Esc`).toEqual([true, []])
        seen.escaped++
        return
      }
      fireEvent.pointerMove(all('.workspace')[0]!, { buttons: 0 })
      act(() => void vi.advanceTimersByTime(1000))
    },
    // Opened and given up: the keyboard is where it was.
    newTicket: () => {
      const [before, el] = [heard(), document.activeElement]
      if (command('t') && !isMac) return
      if (all('[aria-modal="true"]').length === 0) return
      expect(heard(), say()).toBeUndefined()
      press('Escape')
      expect(heard(), `${say()}, given up`).toBe(before)
      if (el?.isConnected && !el.closest('[inert]')) expect(document.activeElement, say()).toBe(el)
      seen.newTicket++
    },
    watcher: () => {
      act(() => useUi.getState().select(WATCHER_TICKET_ID))
      chosen = undefined
    },
    settings: () => {
      lookIn()
      const el = pick(all('.rail button, .icon-rail button'))
      if (el) mouse(el)
      // The tour is one of them.
      closeDialog()
    },
    // From the menu of a row, or on the line that stands in its place.
    outByMenu: () => {
      const of = row(pick(IDS))
      if (!of) return
      act(() => of.focus())
      act(() => void fireEvent.contextMenu(of))
      const item = all<HTMLButtonElement>('[role="menuitem"]').find((b) => b.textContent?.startsWith('Open the terminal in its own window'))
      if (!item || item.disabled) press('Escape')
      else mouse(item)
    },
    bringBack: () => {
      const el = all('.out-line button').find((b) => b.textContent === 'Bring it back')
      if (el) mouse(el)
    },
    dismiss: () => {
      const el = all('.toast [aria-label="Dismiss"]')[0]
      if (el) mouse(el)
    }
  }
  /** What happens by itself. */
  const other: Record<string, () => void> = {
    up: () => {
      const ended = columns().flatMap((c) => ('ABCDE'.includes(c.dataset['ticket']!) && !alive.includes(c.dataset['ticket']!) ? [c.dataset['ticket']!] : []))
      goes([...new Set([...alive, pick(ended.length > 0 ? ended : ['A', 'B', 'C', 'D', 'E'])])])
    },
    down: () => {
      const id = pick([...alive, ...columns().map((c) => c.dataset['ticket']!)])
      goes(alive.filter((x) => x !== id))
    },
    asks: () => event(pick(alive.length > 0 ? alive : ['A']), { kind: 'permission-request', tool: 'Bash' } as Partial<TdEvent> & { kind: 'permission-request' }),
    says: () => act(() => notice(pick(IDS), 'Something happened.')),
    news: () => act(() => notices([{ ticketId: pick(IDS), kind: pick(['new', 'finished', 'needs-you'] as const) }], next() < 0.7)),
    fails: () => act(() => failed(pick(IDS), { message: 'Setup command failed.' })),
    starts: () => {
      const id = pick(['N', 'M'])
      delete into[id]
      act(() => useUi.getState().upsertTicket({ ...make(id), sessionId: 's-new', updatedAt: ++letter + 10 }))
    },
    done: () => {
      const id = pick(IDS)
      const t = useUi.getState().tickets[id]
      if (t) act(() => changed({ ...t, done: !t.done, updatedAt: ++letter + 10 }))
    },
    merged: () => {
      const t = useUi.getState().tickets[pick(['N', 'M'])]
      if (!t || t.sessionId !== undefined) return
      into[t.id] = pick(['A', 'B', 'C'])
      act(() => changed({ ...t, mergedInto: into[t.id], updatedAt: ++letter + 10 }))
    },
    // Claude presents a plan, or one that waited is over.
    plan: () => {
      const id = pick(['A', 'B', 'C'])
      const state = pick(['open', 'open', 'closed', 'closed', 'sent', 'approving'] as const)
      const planId = `plan-${++letter}`
      const comments = state === 'closed' ? [{ id: 'c', planId, version: 1, step: null, title: '', text: 'x', at: 1 }] : []
      // Mostly the next version of the same, which takes the place of one that is being read.
      act(() => tellPlan({ ticketId: id, id: planId, version: pick([1, 2, 2]), at: 1, text: '1. One\n2. Two', state, comments }))
    },
    // The session at hand comes back while the keyboard is on a button anywhere, whose next Enter is meant for that.
    upOnButton: () => {
      const id = activeInPage()
      if (id === undefined || !'ABCD'.includes(id)) return
      goes(alive.filter((x) => x !== id))
      const el = pick([undefined, ...all<HTMLButtonElement>('.column button, .columns-back button, .main button, .ticket-main').filter((b) => !b.disabled && !b.closest('[inert]') && b !== row(id))])
      act(() => el?.focus())
      goes([...alive, id])
      if (!el?.isConnected) return
      expect(document.activeElement, `${say()}, on "${el.getAttribute('aria-label') ?? el.textContent}"`).toBe(el)
      seen.upOnButton++
    },
    // The same while the menu of a row is open: its next Enter is meant for that.
    upInMenu: () => {
      const id = activeInPage()
      const of = row(pick(IDS))
      if (id === undefined || !'ABCD'.includes(id) || !of) return
      goes(alive.filter((x) => x !== id))
      act(() => of.focus())
      act(() => void fireEvent.contextMenu(of))
      const menu = all('[role="menu"]')[0]
      goes([...alive, id])
      if (!menu) return
      expect(menu.isConnected && menu.contains(document.activeElement), `${say()}, in a menu`).toBe(true)
      seen.upInMenu++
      press('Escape')
    },
    // Closed by nobody's press, as when it has nothing to show any more.
    gone: () => {
      const id = pick([undefined, ...[...columns(), ...all('.column.is-active'), ...all('.column.is-active')].map((c) => c.dataset['ticket']!)])
      if (id !== undefined) act(() => useUi.getState().closeColumn(id))
    },
    window: () => {
      Object.defineProperty(window, 'innerWidth', { configurable: true, value: pick([1100, 1440, 1920, 2560, 2560, 2560]) })
      act(() => void fireEvent(window, new Event('resize')))
      // The columns can lie over the page now. Chrome takes the keyboard out of what is inert, and jsdom does not.
      const el = document.activeElement
      if (el instanceof HTMLElement && el.closest('.main[inert]')) act(() => el.blur())
    },
    // A dialog that opens from wherever the keyboard is, and gives it back there when it goes.
    dialog: () => {
      act(() => all<HTMLButtonElement>('.side-new')[0]?.click())
      const id = pick(IDS)
      if (next() < 0.5) {
        act(() => choose(id, { terminal: true }))
        chosen = into[id] ?? id
      }
      act(() => void fireEvent.keyDown(document, { key: 'Escape' }))
    },
    // Anything at all that gives the keyboard back to where it came from.
    givenBack: () => {
      const el = pick([undefined, ...all('.xterm-helper-textarea')])
      act(() => el?.focus())
    },
    // Its own window is closed over there, or breaks. Nobody chose its terminal here.
    backByItself: () => {
      const id = pick([undefined, ...outs, ...outs])
      if (id === undefined) return
      const inPage = activeInPage() === id
      act(() => nowOut(outs.filter((x) => x !== id)))
      seen.backByItself++
      if (inPage) seen.backInPage++
      if (chosen === id) chosen = undefined
    },
    answers: () => act(() => release.splice(0).forEach((go) => go())),
    // Also more than a minute, after which a terminal is let go whose session has ended.
    time: () => act(() => void vi.advanceTimersByTime(pick([50, 200, 2000, 61_000])))
  }

  const type = (): void => {
    const active = activeInPage()
    const whose = heard()
    const before = written.length
    const d = String.fromCharCode(0x4e00 + letter++)
    press(d)
    const got = written.slice(before)
    const where = `${say()}, was ${whose}`
    expect(got.every((w) => w.id === active && w.id === chosen), `${where}, arrived in ${got.map((w) => w.id).join()}`).toBe(true)
    expect(got.length, where).toBeLessThanOrEqual(1)
    if (whose !== undefined) expect([whose, whose], where).toEqual([active, chosen])
  }

  for (let step = 0; step < STEPS; step++) {
    const isOwn = next() < 0.5
    // Some things more often than others, or the columns would be closed most of the day.
    const often = columns().length < 4 ? [...Array<string>(14).fill('beside'), 'pane', 'paste', 'paste', 'hide', 'newTicket'] : ['pane', 'pane', 'arrow', 'twice', 'buttonKey', 'button', 'paste', 'paste', 'hide', 'newTicket']
    const name = pick([...Object.keys(isOwn ? own : other), ...(isOwn ? [...often, ...(all('.main:not([inert]) :is(.plan-line, .plan-foot)').length > 0 ? Array<string>(48).fill('readPlan') : [])] : heard() !== undefined && columns().length > 1 ? ['gone', 'up', 'up', 'answers', 'answers'] : outs.includes(activeInPage() ?? '') ? Array<string>(8).fill('backByItself') : [])])
    const run = (isOwn ? own : other)[name]!
    const control = document.activeElement instanceof HTMLButtonElement ? document.activeElement : null
    if (columns().length > 1) seen.columns++
    if (columns().length > 2) seen.three++
    if (columns().length > 3) seen.four++
    const before = heard()
    const wrote = written.length
    log.push(name)
    run()
    terminals(`seed ${seed}, step ${step}: ${log.slice(-8).join(', ')}`)
    // Another ticket is at hand by itself: nobody has chosen that one.
    if (activeInPage() !== undefined && activeInPage() !== chosen) chosen = undefined
    const where = `seed ${seed}, step ${step}: ${log.slice(-8).join(', ')}`
    // A held key that led somewhere is typed nowhere. The arrows with no column beside are Claude's, as they always were.
    if (name === 'arrow') for (const w of written.slice(wrote)) expect(w.id, where).toBe(before)
    else expect(written.slice(wrote), where).toEqual([])
    // What nobody pressed leaves the keyboard where it was, or takes it from a terminal that is gone. Only the session of the active
    // column that comes up may get it, when nothing else has it.
    if (!isOwn && !['dialog', 'upOnButton', 'upInMenu'].includes(name)) {
      const after = heard()
      if (after !== before) expect([undefined, ...(before === undefined ? [activeInPage()] : [])], `${where}: ${before} to ${after}`).toContain(after)
      // It keeps it for as long as its column is the active one, unless a reason of a failed start lies over it now.
      if (before !== undefined && before === activeInPage() && !['fails', 'givenBack'].includes(name)) expect(after, where).toBe(before)
    }
    // Nor from a button, whatever comes up. The ticket's own row is the one that may lead into it.
    if (!isOwn && !['dialog', 'givenBack', 'upOnButton', 'upInMenu'].includes(name) && control?.isConnected && !control.disabled && !control.closest('[inert]') && !control.matches('.ticket-row.is-selected .ticket-main')) expect(document.activeElement, where).toBe(control)
    if (heard() !== undefined) expect(heard(), `${where}: ${say()}`).toBe(chosen)
    const late = pasted.length
    await act(async () => undefined)
    if (putFor !== undefined) {
      leadsInto(putFor)
      putFor = undefined
      seen.putThere++
    }
    if (pasted.slice(late).some((text) => text.for !== activeInPage())) seen.late++
    for (const text of pasted) expect(text.id, where).toBe(text.for)
    for (const file of dropped) expect(file.id, where).toBe(file.for)
    // Nor does a column that is closed hand it to the terminal of the next one, also when the user closes it: they chose none.
    if (['close', 'gone'].includes(name)) {
      expect([before, undefined], where).toContain(heard())
      if (before !== undefined && heard() === undefined) seen.lost++
    }
    // It is a column no more, and nothing of its terminal is left here. That of a session that has ended stays for what is on its screen, which may
    // be nowhere else: nobody sees it or is in it, and it goes when the session runs.
    for (const id of outs) {
      expect(all(`.column[data-ticket="${id}"]`), `${where}: ${id} is out`).toEqual([])
      const left = all(`.term-pane[data-ticket="${id}"]`).filter((el) => alive.includes(id) || el.style.display !== 'none' || el.contains(document.activeElement))
      expect(left, `${where}: the terminal of ${id}, which is out`).toEqual([])
    }
    if (next() < 0.7) type()
    if (next() < 0.15) {
      const target = pick([undefined, ...all('.term-pane').filter((el) => el.style.display !== 'none')])
      if (target) {
        const keyboard = heard()
        const id = target.dataset['ticket']!
        log.push('drop')
        drop(target.querySelector('.xterm')!)
        // One dropped on another column leaves the keyboard where it is.
        if (id !== activeInPage()) expect(heard(), where).toBe(keyboard)
        else if (heard() === id) chosen = id
      }
    }
  }
}

describe('two, three and four tickets beside each other', () => {
  it(
    `a key arrives in the session that was chosen or nowhere (${SEEDS} random days)`,
    async () => {
      let arrived = 0
      let files = 0
      for (let seed = FIRST; seed < FIRST + SEEDS; seed++) {
        useUi.setState(initial, true)
        noticeStore.setState(noticeStore.getInitialState(), true)
        // Of the day before nothing is left, or a seed alone would do something else.
        resetPlans()
        localStorage.clear()
        written = []
        pasted = []
        release = []
        outs = []
        await day(seed)
        arrived += written.length
        files += dropped.length
        dropped = []
        cleanup()
        FakeTerminal.instances.length = 0
      }
      if (process.env['SHOW']) process.stderr.write(`${JSON.stringify(seen)}\n`)
      // Or it would prove nothing.
      expect(arrived).toBeGreaterThan(SEEDS * 5)
      expect(files).toBeGreaterThan(SEEDS)
      expect(seen.columns).toBeGreaterThan(SEEDS * 12)
      expect(seen.three).toBeGreaterThan(SEEDS * 3)
      expect(seen.four).toBeGreaterThan(SEEDS * 2)
      expect(seen.lost).toBeGreaterThan(SEEDS / 8)
      for (const [kind, least] of Object.entries({ held: 1.5, heldOnRow: 1, twice: 0.2, upOnButton: 0.5, upInMenu: 0.3, cancelled: 0.3, back: 0.1, found: 0.1, late: 0.05, entered: 2, answered: 0.1, putThere: 0.03, letGo: 0.5, madeAgain: 0.2, out: 0.5, backByItself: 0.2, backInPage: 0.02, hidden: 1, looks: 1, escaped: 0.05, cardFirst: 0.02, newTicket: 0.5, ...(isMac && { keyInTerminal: 0.5 }) })) expect(seen[kind as keyof typeof seen], kind).toBeGreaterThan(SEEDS * least)
    },
    300_000
  )
})
