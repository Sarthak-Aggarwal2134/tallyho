// Hiding the sidebar, looking in, and the two keys of the window, as on a Mac. The rule above all: neither key, nor what a held one
// repeats, reaches a session, and nobody is put into a terminal that they did not choose.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import { defaultSettings, type Appearance } from '@shared/settings'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { FEATURES, type Feature } from '../../src/renderer/src/onboarding/features'
import { newsStore } from '../../src/renderer/src/onboarding/NewsCard'
import { closeGuide, guideStore, openGuide, showFromGuide } from '../../src/renderer/src/onboarding/useGuide'
import { closeWalk, showOne, tourStore } from '../../src/renderer/src/onboarding/useTour'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { handleAppKey } from '../../src/renderer/src/shell/appKeys'
import { EDGE_MS, LEAVE_MS } from '../../src/renderer/src/shell/Sidebar'
import { flushEvents, useUi } from '../../src/renderer/src/store'
import { FakeTerminal } from './fakeXterm'
import { keyDown, keyUp, mouse, press } from './input'

vi.hoisted(() => Object.defineProperty(navigator, 'platform', { configurable: true, value: 'MacIntel' }))
vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const initial = useUi.getState()
const make = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...more })
const LIST = [make('A'), make('B'), make('C'), make('N', { sessionId: undefined }), make(WATCHER_TICKET_ID, { sessionId: undefined })]

const write = vi.fn<(id: string, d: string) => void>()
const resize = vi.fn<(id: string, cols: number, rows: number) => void>()
let notices: Parameters<TdApi['system']['onNotices']>[0] = () => undefined
let choose: Parameters<TdApi['system']['onSelectTicket']>[0] = () => undefined
let observed: Array<(seen: never[]) => void> = []
let isNarrow = false
let onWidth: Array<() => void> = []

const ui = () => useUi.getState()
const one = (selector: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(selector)
  if (!el) throw new Error(`no ${selector}`)
  return el
}
const row = (id: string): HTMLElement => one(`[data-row-id="${id}"] .ticket-main`)
const field = (id: string): HTMLElement => one(`.term-pane[data-ticket="${id}"] textarea`)
const order = (): Array<string | undefined> => [...document.querySelectorAll<HTMLElement>('.column')].map((el) => el.dataset['ticket'])
const button = (): HTMLElement => one('.sidebar-toggle')
const side = (): HTMLElement => one('.side')
/** 'beside' the page, 'over' it, or 'away'. */
const place = (): string => (side().classList.contains('is-away') ? 'away' : side().classList.contains('is-over') ? 'over' : 'beside')
const wait = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
const dialog = (): HTMLElement | null => screen.queryByRole('dialog', { name: 'New ticket' })
const event = (id: string, e: Partial<TdEvent> & { kind: TdEvent['kind'] }): void =>
  act(() => {
    ui().appendEvent(id, { at: 5, sessionId: `s-${id}`, ...e } as TdEvent)
    flushEvents()
  })
const asks = (id: string): void => event(id, { kind: 'permission-request', tool: 'Bash' } as Partial<TdEvent> & { kind: 'permission-request' })

/** ⌘ and a letter, to whatever has the keyboard. */
function command(letter: string, o: KeyboardEventInit = {}): boolean {
  return fireEvent.keyDown(document.activeElement ?? document.body, { key: letter, code: `Key${letter.toUpperCase()}`, metaKey: true, ...o })
}
/** The pointer goes to the edge and waits there. */
function lookIn(): void {
  fireEvent.pointerMove(one('.side-edge'), { buttons: 0 })
  wait(EDGE_MS)
}
const pointAt = (el: Element): boolean => fireEvent.pointerMove(el, { buttons: 0 })

async function open({ appearance = {}, tourSeen = 99, tickets = LIST, addTodo }: { appearance?: Partial<Appearance>; tourSeen?: number; tickets?: Ticket[]; addTodo?: TdApi['tickets']['addTodo'] } = {}): Promise<void> {
  const base = createPreviewApi({ empty: true })
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => tickets, create: async (t) => make('Z', { title: t.title, sessionId: undefined }), ...(addTodo && { addTodo }) },
    events: { read: async () => [], onEvent: () => () => undefined },
    settings: {
      ...base.settings,
      read: async () => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, ...appearance }, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen } }),
      notices: async () => []
    },
    terminal: { ...base.terminal, write, resize, scrollback: async () => ({ text: '', seq: 0 }), onData: () => () => undefined, running: async () => ['A', 'B', 'C'], onRunningChanged: () => () => undefined, onDisk: () => false },
    system: {
      ...base.system,
      testRun: async () => false,
      onNotices: (cb) => ((notices = cb), () => undefined),
      onSelectTicket: (cb) => ((choose = cb), () => undefined)
    }
  })
  await act(async () => void render(<App />))
  await act(async () => void vi.advanceTimersByTime(20))
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  observed = []
  isNarrow = false
  onWidth = []
  FakeTerminal.instances.length = 0
  FakeTerminal.width = () => (document.querySelector('.has-no-sidebar') ? 1200 : 800)
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 })
  window.matchMedia = ((media: string) => ({ matches: isNarrow && media === '(max-width: 899px)', media, addEventListener: (_: string, cb: () => void) => void onWidth.push(cb), removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    constructor(cb: (seen: never[]) => void) {
      observed.push(cb)
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] })
  useUi.setState(initial, true)
  noticeStore.setState(noticeStore.getInitialState(), true)
  tourStore.setState(tourStore.getInitialState(), true)
  guideStore.setState(guideStore.getInitialState(), true)
  newsStore.setState(newsStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  setApi(null)
})

describe('⌘S', () => {
  it('hides the rail and the list together, and brings them back; the button does the same and says the key', async () => {
    await open()
    expect([place(), one('.layout').classList.contains('has-no-sidebar')]).toEqual(['beside', false])
    expect(button().getAttribute('title')).toBe('Hide sidebar (⌘S)')
    const list = one('.tickets')
    command('s')
    expect([place(), side().hasAttribute('inert'), one('.layout').classList.contains('has-no-sidebar')]).toEqual(['away', true, true])
    expect(side().contains(one('.rail')) && side().contains(one('.sidebar'))).toBe(true)
    expect(button().getAttribute('aria-label')).toBe('Show sidebar')
    mouse(button())
    expect([place(), side().hasAttribute('inert')]).toEqual(['beside', false])
    // What is typed or scrolled in there is still so.
    expect(one('.tickets')).toBe(list)
  })

  it('is remembered, and there from the first frame', async () => {
    await open()
    command('s')
    expect(localStorage.getItem('td.sidebarHidden')).toBe('1')
    vi.resetModules()
    expect((await import('../../src/renderer/src/store')).useUi.getState().sidebarHidden).toBe(true)
    command('s')
    expect(localStorage.getItem('td.sidebarHidden')).toBeNull()
  })

  it('goes by the letter, or by the place on another layout, and not with ⌥, ⇧ or ⌃', async () => {
    await open()
    fireEvent.keyDown(document.body, { key: 'ы', code: 'KeyS', metaKey: true })
    expect(place()).toBe('away')
    // Dvorak: the key at the place of S types an o, and that at the place of ; types an s.
    fireEvent.keyDown(document.body, { key: 'o', code: 'KeyS', metaKey: true })
    expect(place()).toBe('away')
    fireEvent.keyDown(document.body, { key: 's', code: 'Semicolon', metaKey: true })
    expect(place()).toBe('beside')
    for (const more of [{ altKey: true }, { shiftKey: true }, { ctrlKey: true }, { metaKey: false }, { metaKey: false, ctrlKey: true }]) command('s', more)
    expect(place()).toBe('beside')
  })

  it('held down it does it once, and nothing under a dialog, the guide or the tour', async () => {
    await open()
    command('s')
    for (let i = 0; i < 3; i++) command('s', { repeat: true })
    expect(place()).toBe('away')
    act(() => openGuide())
    command('s')
    act(() => closeGuide())
    expect(ui().sidebarHidden).toBe(true)
    act(() => showOne(FEATURES[0]!))
    command('s')
    act(() => closeWalk())
    command('t')
    command('s')
    expect(ui().sidebarHidden).toBe(true)
  })

  it('below 900 px there is no button, the key does nothing, and a hidden sidebar is there', async () => {
    localStorage.setItem('td.sidebarHidden', '1')
    isNarrow = true
    useUi.setState({ sidebarHidden: true })
    await open()
    expect([document.querySelector('.sidebar-toggle'), document.querySelector('.side-edge'), place()]).toEqual([null, null, 'beside'])
    command('s')
    expect(ui().sidebarHidden).toBe(true)
  })
})

describe('the two keys and a session', () => {
  it.each(['s', 't'])('⌘%s in a terminal is not heard there, nor what it repeats once ⌘ is let go', async (letter) => {
    await open()
    mouse(row('A'))
    expect(document.activeElement).toBe(field('A'))
    const heard = vi.fn()
    field('A').addEventListener('keydown', heard)
    command(letter)
    // ⌘ goes up first, and the letter goes on by itself.
    fireEvent.keyUp(document.activeElement!, { key: 'Meta' })
    for (let i = 0; i < 3; i++) fireEvent.keyDown(document.activeElement!, { key: letter, code: `Key${letter.toUpperCase()}`, repeat: true })
    act(() => field('A').focus())
    for (let i = 0; i < 3; i++) fireEvent.keyDown(field('A'), { key: letter, code: `Key${letter.toUpperCase()}`, repeat: true })
    expect(heard).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
    // Pressed anew it is a letter like any other.
    if (dialog()) return
    fireEvent.keyUp(field('A'), { key: letter, code: `Key${letter.toUpperCase()}` })
    fireEvent.keyDown(field('A'), { key: letter, code: `Key${letter.toUpperCase()}` })
    expect(write.mock.calls).toEqual([['A', letter]])
  })

  it('any other letter that went down with ⌘ is not typed either when ⌘ is let go first', async () => {
    await open()
    mouse(row('A'))
    command('g')
    fireEvent.keyDown(field('A'), { key: 'g', code: 'KeyG', repeat: true })
    expect(write).not.toHaveBeenCalled()
  })

  it('with Ctrl, as elsewhere, neither does anything inside a terminal, and both go on to it', async () => {
    await open()
    const newTicket = vi.fn()
    const ctrl = (on: Element, letter: string): { isOurs: boolean; isLeft: boolean } => {
      let isOurs = false
      const hear = (e: KeyboardEvent): void => void (isOurs = handleAppKey(e, false, newTicket))
      on.addEventListener('keydown', hear as EventListener, { once: true })
      const isLeft = fireEvent.keyDown(on, { key: letter, code: `Key${letter.toUpperCase()}`, ctrlKey: true })
      return { isOurs, isLeft }
    }
    mouse(row('A'))
    for (const letter of ['s', 't']) expect(ctrl(field('A'), letter)).toEqual({ isOurs: false, isLeft: true })
    expect([newTicket.mock.calls.length, place()]).toEqual([0, 'beside'])
    for (const letter of ['s', 't']) expect(ctrl(document.body, letter)).toEqual({ isOurs: true, isLeft: false })
    expect([newTicket.mock.calls.length, place()]).toEqual([1, 'away'])
  })
})

describe('the keyboard', () => {
  it('stays in the terminal, and the button gets it from the list', async () => {
    await open()
    mouse(row('A'))
    command('s')
    expect(document.activeElement).toBe(field('A'))
    command('s')
    expect(document.activeElement).toBe(field('A'))
    act(() => row('B').focus())
    command('s')
    expect(document.activeElement).toBe(button())
    command('s')
    act(() => one('.rail button').focus())
    command('s')
    expect(document.activeElement).toBe(button())
    expect(write).not.toHaveBeenCalled()
  })

  it('goes to the button from the menu of a row too', async () => {
    await open()
    act(() => row('B').focus())
    fireEvent.contextMenu(row('B'))
    expect(document.activeElement?.closest('[role="menu"]')).not.toBeNull()
    command('s')
    expect(document.activeElement).toBe(button())
    expect(document.querySelector('[role="menu"]')).toBeNull()
  })

  it('goes to the button when a window that grows past 900 px puts the list away, and stays anywhere else', async () => {
    const grow = (): void => {
      isNarrow = false
      // In a browser each part of the page is drawn anew by itself, the sidebar before the title bar with the button.
      onWidth.slice().forEach((cb) => act(cb))
      wait(20)
    }
    for (const [from, to] of [[() => row('B'), button], [() => field('A'), () => field('A')]] as const) {
      isNarrow = true
      useUi.setState({ sidebarHidden: true })
      await open()
      act(() => choose('A', { terminal: true }))
      act(() => from().focus())
      expect(document.activeElement).toBe(from())
      grow()
      expect([place(), document.activeElement]).toEqual(['away', to()])
      cleanup()
    }
  })

  it('stays with the header of the page when a menu of it was open, which closes', async () => {
    await open()
    mouse(row('A'))
    for (const isHidden of [true, false]) {
      const chip = one('.model-chip')
      act(() => chip.focus())
      mouse(chip)
      expect(document.activeElement?.closest('[role="menu"]')).not.toBeNull()
      command('s')
      expect([ui().sidebarHidden, document.querySelector('[role="menu"]'), document.activeElement]).toEqual([isHidden, null, chip])
    }
    expect(write).not.toHaveBeenCalled()
  })

  it('an Enter that is held on the button presses it once', async () => {
    await open()
    act(() => button().focus())
    fireEvent.click(button())
    expect(fireEvent.keyDown(button(), { key: 'Enter', repeat: true })).toBe(false)
  })
})

describe('sizes', () => {
  /** The browser tells of the new size, and everything has settled. */
  const settle = (): void => {
    act(() => observed.forEach((cb) => cb([])))
    wait(500)
  }
  it.each(['dashboard-first', 'side-by-side', 'flip'] as const)('a terminal hears of one new size for each hide and show, in the layout "%s"', async (layout) => {
    await open({ appearance: { layout } })
    act(() => ui().setFlipView('terminal'))
    mouse(row('A'))
    settle()
    for (const cols of [150, 100]) {
      resize.mockClear()
      command('s')
      settle()
      expect(resize.mock.calls).toEqual([['A', cols, 24]].map(([id, n]) => [id, n, expect.any(Number)]))
    }
  })

  it('and with columns beside each other each of them', async () => {
    await open()
    mouse(row('A'))
    fireEvent.click(row('B'), { altKey: true })
    settle()
    for (const cols of [150, 100]) {
      resize.mockClear()
      command('s')
      settle()
      expect(resize.mock.calls.map(([id, n]) => [id, n])).toEqual([
        ['A', cols],
        ['B', cols]
      ])
    }
  })

  it('looking in tells no session of anything', async () => {
    await open()
    mouse(row('A'))
    command('s')
    settle()
    resize.mockClear()
    lookIn()
    settle()
    pointAt(one('.main'))
    wait(LEAVE_MS)
    settle()
    expect([resize.mock.calls, place()]).toEqual([[], 'away'])
  })

  it('without the sidebar there is room for one more column, which goes when it is back', async () => {
    // Two fit from 1,276 px, three from 1,777, with the list at its narrowest.
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 })
    await open()
    mouse(row('A'))
    for (const id of ['B', 'C']) fireEvent.click(row(id), { altKey: true })
    expect(order()).toHaveLength(3)
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 })
    act(() => void fireEvent(window, new Event('resize')))
    expect(order()).toHaveLength(2)
    mouse(field('A'))
    command('s')
    expect(order()).toHaveLength(3)
    expect(document.activeElement).toBe(field('A'))
    command('s')
    expect(order()).toHaveLength(2)
    expect(document.activeElement).toBe(field('A'))
  })

  it('the list is as wide over the page as the user has made it, whatever stands behind it', async () => {
    await open()
    act(() => ui().setListWidth(400, 1920))
    mouse(row('A'))
    for (const id of ['B', 'C']) fireEvent.click(row(id), { altKey: true })
    expect(one('.sidebar').style.width).not.toBe('400px')
    command('s')
    expect(one('.sidebar').style.width).toBe('400px')
  })
})

describe('looking in', () => {
  beforeEach(async () => {
    await open()
    mouse(row('A'))
    command('s')
  })

  it('the pointer at the edge for a moment brings it over the page, and it goes when the pointer has left', () => {
    const edge = one('.side-edge')
    pointAt(edge)
    wait(EDGE_MS - 10)
    fireEvent.pointerOut(edge, { relatedTarget: one('.main') })
    wait(1000)
    expect(place()).toBe('away')
    lookIn()
    expect([place(), side().hasAttribute('inert'), one('.layout').classList.contains('has-no-sidebar'), ui().sidebarHidden]).toEqual(['over', false, true, true])
    pointAt(row('B'))
    wait(5000)
    expect(place()).toBe('over')
    pointAt(one('.main'))
    wait(LEAVE_MS - 10)
    pointAt(row('B'))
    wait(5000)
    expect(place()).toBe('over')
    pointAt(one('.main'))
    wait(LEAVE_MS)
    expect(place()).toBe('away')
    // The keyboard was in the terminal all the time.
    expect(document.activeElement).toBe(field('A'))
  })

  it('it stays for a pointer that rests at the edge while it slides in, and is not under it yet', () => {
    lookIn()
    Object.defineProperty(side(), 'offsetWidth', { configurable: true, value: 278 })
    fireEvent.pointerMove(one('.main'), { buttons: 0, clientX: 3, clientY: 300 })
    wait(5000)
    expect(place()).toBe('over')
    fireEvent.pointerMove(one('.main'), { buttons: 0, clientX: 279, clientY: 300 })
    wait(LEAVE_MS)
    expect(place()).toBe('away')
  })

  it('a finger, or a pointer that drags something past, brings nothing', () => {
    fireEvent.pointerMove(one('.side-edge'), { buttons: 1 })
    wait(1000)
    expect(place()).toBe('away')
  })

  it('it goes when the pointer leaves the window', () => {
    lookIn()
    fireEvent.pointerLeave(document.documentElement)
    wait(LEAVE_MS)
    expect(place()).toBe('away')
  })

  it('it stays while a menu is open, while somebody types in it, and while a row or its line is dragged', () => {
    lookIn()
    fireEvent.contextMenu(row('B'))
    pointAt(one('.main'))
    wait(5000)
    expect(place()).toBe('over')
    press('Escape')
    act(() => (document.activeElement as HTMLElement).blur())
    wait(LEAVE_MS)
    expect(place()).toBe('away')

    lookIn()
    fireEvent.dragStart(row('B').closest('[data-row-id]')!, { dataTransfer: { setData: () => undefined } })
    fireEvent.pointerLeave(document.documentElement)
    wait(5000)
    expect(place()).toBe('over')
    act(() => void fireEvent.dragEnd(row('B').closest('[data-row-id]')!))
    wait(LEAVE_MS)
    expect(place()).toBe('away')

    lookIn()
    fireEvent.pointerDown(one('.list-divider'), { pointerId: 1, buttons: 1 })
    pointAt(one('.main'))
    wait(5000)
    expect(place()).toBe('over')
    fireEvent.pointerUp(one('.main'))
    wait(LEAVE_MS)
    expect(place()).toBe('away')

    lookIn()
    act(() => one('.filter-pill').focus())
    pointAt(one('.main'))
    wait(5000)
    expect(place()).toBe('over')
    act(() => field('A').focus())
    wait(LEAVE_MS)
    expect(place()).toBe('away')
  })

  it('a drag that is given up in it leaves it open under a pointer that rests there', () => {
    lookIn()
    Object.defineProperty(side(), 'offsetWidth', { configurable: true, value: 278 })
    const dragged = row('B').closest('[data-row-id]')!
    /** jsdom gives a drag no place. */
    const end = (clientX: number, clientY: number): void => {
      fireEvent.dragStart(dragged, { dataTransfer: { setData: () => undefined } })
      const e = createEvent.dragEnd(dragged)
      Object.defineProperties(e, { clientX: { value: clientX }, clientY: { value: clientY } })
      act(() => void fireEvent(dragged, e))
      wait(5000)
    }
    end(100, 300)
    expect(place()).toBe('over')
    // For the browser the pointer has left the page when a drag begins.
    fireEvent.pointerLeave(document.documentElement)
    end(100, 300)
    expect(place()).toBe('over')
    pointAt(one('.side-new'))
    end(-5, 300)
    expect(place()).toBe('away')
    lookIn()
    end(500, 300)
    expect(place()).toBe('away')
  })

  it('picking a ticket there closes it, and the keyboard goes into that terminal', () => {
    lookIn()
    mouse(row('B'))
    expect([place(), ui().selectedId]).toEqual(['away', 'B'])
    expect(document.activeElement).toBe(field('B'))
    lookIn()
    act(() => row('C').focus())
    press('Enter')
    expect([place(), document.activeElement]).toEqual(['away', field('C')])
    // By the menu as well.
    lookIn()
    fireEvent.contextMenu(row('A'))
    mouse(screen.getByRole('menuitem', { name: 'Open' }))
    expect([place(), ui().selectedId]).toEqual(['away', 'A'])
    expect(write).not.toHaveBeenCalled()
  })

  it('of a ticket without a session, or the one that is open, the button gets the keyboard', () => {
    lookIn()
    mouse(row('A'))
    expect([place(), document.activeElement]).toEqual(['away', button()])
    lookIn()
    mouse(row('N'))
    expect([place(), ui().selectedId, document.activeElement]).toEqual(['away', 'N', button()])
  })

  it('"Open beside" leaves it open, for the next one', () => {
    lookIn()
    fireEvent.click(row('B'), { altKey: true })
    expect([place(), order()]).toEqual(['over', ['A', 'B']])
  })

  it('the second click of a double click does nothing in the page that is there by then', () => {
    lookIn()
    mouse(row('N'))
    const under = one('.main button')
    const pressed = vi.fn()
    under.addEventListener('click', pressed)
    mouse(under, 2)
    expect(pressed).not.toHaveBeenCalled()
    mouse(under)
    expect(pressed).toHaveBeenCalledTimes(1)
  })

  it('Settings, Worktrees and Watcher are reached from there', () => {
    for (const [name, view] of [['Settings', 'settings'], ['Worktrees', 'worktrees'], ['Watcher', 'dashboard']] as const) {
      lookIn()
      mouse(within(one('.rail')).getByRole('button', { name }))
      expect([place(), ui().view]).toEqual(['away', view])
    }
  })

  it('Esc closes it and gives the keyboard back to where it was, and what Esc repeats is not heard there', () => {
    lookIn()
    mouse(one('.side-new'))
    // The first one is the dialog's own.
    press('Escape')
    expect([dialog(), place(), document.activeElement]).toEqual([null, 'over', one('.side-new')])
    keyDown('Escape')
    expect([place(), document.activeElement]).toEqual(['away', field('A')])
    for (let i = 0; i < 3; i++) keyDown('Escape', { repeat: true })
    keyUp('Escape')
    expect(write).not.toHaveBeenCalled()
  })

  it('Esc is the menu’s first, then that of the sidebar, and one that is held closes only the first', () => {
    lookIn()
    act(() => row('B').focus())
    fireEvent.contextMenu(row('B'))
    keyDown('Escape')
    for (let i = 0; i < 3; i++) keyDown('Escape', { repeat: true })
    keyUp('Escape')
    expect([document.querySelector('[role="menu"]'), place(), document.activeElement]).toEqual([null, 'over', row('B')])
    press('Escape')
    expect([place(), document.activeElement]).toEqual(['away', field('A')])
  })

  it('Esc gives the keyboard to the button when the place it came from is gone, or was none', () => {
    act(() => ui().setView('settings'))
    const box = one('.settings input, .settings button')
    act(() => box.focus())
    lookIn()
    act(() => one('.side-new').focus())
    act(() => ui().setView('worktrees'))
    press('Escape')
    expect([place(), document.activeElement]).toEqual(['away', button()])
    act(() => button().blur())
    lookIn()
    act(() => one('.side-new').focus())
    press('Escape')
    expect([place(), document.activeElement]).toEqual(['away', button()])
  })

  it('Esc in a terminal is Claude’s, and the sidebar stays for the pointer', () => {
    lookIn()
    const heard = vi.fn()
    field('A').addEventListener('keydown', heard)
    press('Escape')
    expect([heard.mock.calls.length, place(), document.activeElement]).toEqual([1, 'over', field('A')])
  })

  it('with a to-do half typed the first Esc is the field’s own; the next one closes it, and the text stays', async () => {
    const ticket = make('T', { sessionId: undefined, todo: { at: 1 } })
    act(() => ui().upsertTicket(ticket))
    lookIn()
    const line = one('.add-todo-input') as HTMLInputElement
    act(() => line.focus())
    fireEvent.change(line, { target: { value: 'Water the plants' } })
    // It ends a word that is being put together.
    fireEvent.keyDown(line, { key: 'Escape', isComposing: true })
    press('Escape')
    expect([place(), document.activeElement]).toEqual(['over', line])
    // Whoever types on is still in it.
    press('s')
    press('Escape')
    expect(place()).toBe('over')
    press('Escape')
    expect([place(), document.activeElement, line.value]).toEqual(['away', field('A'), 'Water the plants'])
    lookIn()
    act(() => line.focus())
    fireEvent.change(line, { target: { value: '' } })
    press('Escape')
    expect(place()).toBe('away')
  })

  it('⌘S while it is open brings it back for good', () => {
    lookIn()
    command('s')
    expect([place(), ui().sidebarHidden, ui().sidebarPeek]).toEqual(['beside', false, false])
  })
})

describe('nothing goes unseen', () => {
  it('the button counts who needs the user, and has a dot for other news, while the sidebar is hidden', async () => {
    await open()
    mouse(row('A'))
    asks('B')
    expect([button().getAttribute('aria-label'), button().textContent]).toEqual(['Hide sidebar', ''])
    command('s')
    expect([button().getAttribute('aria-label'), button().textContent]).toEqual(['Show sidebar, 1 ticket needs you', '1'])
    expect([button().querySelector('.sb-dot.is-needs') !== null, button().querySelector('.unread-dot')]).toEqual([true, null])
    asks('C')
    expect(button().getAttribute('aria-label')).toBe('Show sidebar, 2 tickets need you')
    // News of one that is counted is no other news.
    act(() => notices([{ ticketId: 'B', kind: 'needs-you' }], true))
    expect(button().querySelector('.unread-dot')).toBeNull()
    act(() => notices([{ ticketId: 'N', kind: 'new' }], true))
    expect(button().getAttribute('aria-label')).toBe('Show sidebar, 2 tickets need you, other news')
    expect(button().querySelector('.unread-dot')).not.toBeNull()
    // Looked at, the dot goes.
    act(() => choose('N', {}))
    expect(button().getAttribute('aria-label')).toBe('Show sidebar, 2 tickets need you')
  })

  it('a to-do that could not be saved is said in the window’s corner while the sidebar is away, and only then', async () => {
    let refuse: (e: Error) => void = () => undefined
    await open({ tickets: [...LIST, make('T', { sessionId: undefined, todo: { at: 1 } })], addTodo: () => new Promise((_ok, no) => (refuse = no)) })
    mouse(row('A'))
    command('s')
    const toast = (): string | undefined => document.querySelector('.toast [role="alert"], .toast [role="status"]')?.textContent ?? undefined
    const line = (): HTMLInputElement => one('.add-todo-input') as HTMLInputElement
    const send = (text: string): void => {
      if (place() === 'away') lookIn()
      act(() => line().focus())
      fireEvent.change(line(), { target: { value: text } })
      press('Enter')
    }
    send('Water the plants')
    await act(async () => refuse(new Error('The disk is full.')))
    expect([place(), toast(), within(side()).getByRole('alert').textContent]).toEqual(['over', undefined, 'The disk is full.'])
    fireEvent.change(line(), { target: { value: '' } })
    send('Call the vet')
    mouse(field('A'))
    pointAt(one('.main'))
    wait(LEAVE_MS)
    expect(place()).toBe('away')
    await act(async () => refuse(new Error('The disk is full.')))
    expect([toast(), line().value]).toEqual(['“Call the vet” was not added to To do. The disk is full. The text is still in the sidebar.', 'Call the vet'])
    expect(document.activeElement).toBe(field('A'))
  })

  it('unsaved changes in Settings are a dot on the button, in words too, while the sidebar is hidden', async () => {
    await open()
    act(() => useUi.setState({ jiraDraft: {} as never }))
    const dot = (): Element | null => button().querySelector('.unsaved-dot')
    expect([button().getAttribute('aria-label'), dot()]).toEqual(['Hide sidebar', null])
    command('s')
    expect([button().getAttribute('aria-label'), button().getAttribute('title')]).toEqual(['Show sidebar, unsaved changes in Settings', 'Show sidebar, unsaved changes in Settings (⌘S)'])
    expect(dot()?.getAttribute('aria-hidden')).toBe('true')
    act(() => notices([{ ticketId: 'N', kind: 'new' }], true))
    expect(button().getAttribute('aria-label')).toBe('Show sidebar, unread news, unsaved changes in Settings')
    act(() => useUi.setState({ jiraDraft: null }))
    expect([button().getAttribute('aria-label'), dot()]).toEqual(['Show sidebar, unread news', null])
  })

  it('⌘⇧N, a banner and ⌘K work as before, and leave it hidden', async () => {
    await open()
    mouse(row('A'))
    asks('B')
    command('s')
    // The terminal of the tests keeps every key to itself, which xterm does not.
    fireEvent.keyDown(document.body, { key: 'N', code: 'KeyN', shiftKey: true, metaKey: true })
    expect([ui().selectedId, document.activeElement]).toEqual(['B', field('B')])
    act(() => choose('C', { terminal: true }))
    expect([ui().selectedId, document.activeElement]).toEqual(['C', field('C')])
    act(() => (document.activeElement as HTMLElement).blur())
    command('k')
    expect(document.activeElement).toBe(one('.search-input'))
    expect(place()).toBe('away')
  })
})

describe('what points into the sidebar', () => {
  const feature = (id: string): Feature => FEATURES.find((f) => f.id === id)!

  it('a walk of the guide brings it over the page for as long as it points there, and changes nothing that is set', async () => {
    await open()
    mouse(row('A'))
    command('s')
    resize.mockClear()
    for (const id of ['tickets', 'folders', 'worktrees', 'watcher', 'settings', 'new-ticket']) {
      act(() => openGuide())
      act(() => showFromGuide(feature(id)))
      expect([place(), side().classList.contains('is-pointed-at')], id).toEqual(['over', true])
      act(() => closeWalk())
      expect(place(), id).toBe('away')
    }
    act(() => showOne(feature('search')))
    expect(place()).toBe('away')
    act(() => closeWalk())
    expect([ui().sidebarHidden, resize.mock.calls]).toEqual([true, []])
  })

  it('"What is new" waits until the sidebar can be seen, as it comes only once', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    useUi.setState({ sidebarHidden: true })
    await open({ tourSeen: 1 })
    await act(async () => void (await vi.advanceTimersByTimeAsync(3000)))
    expect([newsStore.getState().open, localStorage.getItem('td.newsTold')]).toEqual([false, null])
    command('s')
    await act(async () => void (await vi.advanceTimersByTimeAsync(3000)))
    expect(newsStore.getState().open).toBe(true)
    expect(side().querySelector('.news')).not.toBeNull()
  })
})

describe('⌘T', () => {
  it('opens "New ticket" from a terminal with the keyboard in the title, and gives it back', async () => {
    await open()
    mouse(row('A'))
    command('t')
    expect(document.activeElement).toBe(within(dialog()!).getByRole('textbox', { name: 'Title' }))
    // Not a second one.
    command('t')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    press('Escape')
    expect([dialog(), document.activeElement]).toEqual([null, field('A')])
    expect(write).not.toHaveBeenCalled()
  })

  it('and from Settings, from the list, from a menu, and in a narrow window', async () => {
    await open()
    act(() => ui().setView('settings'))
    const box = one('.settings input, .settings button')
    act(() => box.focus())
    command('t')
    expect(dialog()).not.toBeNull()
    press('Escape')
    expect([document.activeElement, ui().view]).toEqual([box, 'settings'])
    act(() => row('B').focus())
    fireEvent.contextMenu(row('B'))
    command('t')
    expect([dialog() === null, document.querySelector('[role="menu"]')]).toEqual([false, null])
    press('Escape')
    // The menu is gone: its keyboard is not lost.
    expect(document.activeElement).not.toBe(document.body)
    cleanup()
    isNarrow = true
    await open()
    command('t')
    expect(dialog()).not.toBeNull()
  })

  it('the buttons that open it say the key', async () => {
    await open()
    expect(one('.side-new').getAttribute('title')).toBe('New ticket (⌘T)')
  })

  it('with a ticket made, the keyboard is in no session', async () => {
    await open()
    for (const isHidden of [false, true]) {
      if (ui().sidebarHidden !== isHidden) command('s')
      act(() => choose('A', { terminal: true }))
      command('t')
      fireEvent.change(document.activeElement!, { target: { value: 'Something' } })
      await act(async () => void fireEvent.submit(document.activeElement!.closest('form')!))
      expect([dialog(), ui().selectedId]).toEqual([null, 'Z'])
      expect(document.activeElement).toBe(isHidden ? button() : row('Z'))
    }
    press('x')
    expect(write).not.toHaveBeenCalled()
  })

  it('"New" in a sidebar that lies over the page: it stays for the dialog, and goes with a ticket that is made', async () => {
    await open()
    mouse(row('A'))
    command('s')
    lookIn()
    mouse(one('.side-new'))
    pointAt(one('.overlay'))
    wait(5000)
    expect([dialog() === null, place()]).toEqual([false, 'over'])
    press('Escape')
    expect(document.activeElement).toBe(one('.side-new'))
    mouse(one('.side-new'))
    fireEvent.change(document.activeElement!, { target: { value: 'Something' } })
    await act(async () => void fireEvent.submit(document.activeElement!.closest('form')!))
    expect([place(), document.activeElement]).toEqual(['away', button()])
  })
})

describe('the button in the title bar', () => {
  const css = (file: string): string => readFileSync(resolve(process.cwd(), 'src/renderer/src/styles', file), 'utf8')
  const px = (text: string, rule: RegExp): number => Number(rule.exec(text)?.[1])

  it('stands clear of the traffic lights of macOS, which end at 72 px, and so does its column at the least width', () => {
    const bar = px(css('shell.css'), /\n\.titlebar \{[^}]*?padding: 0 (\d+)px/)
    const room = px(css('sidebar.css'), /\.has-traffic-lights > \.titlebar-start \{\s*padding-left: (\d+)px/)
    const width = px(css('sidebar.css'), /\.sidebar-toggle \{[^}]*?min-width: (\d+)px/)
    expect(bar + room).toBeGreaterThanOrEqual(72 + 8)
    expect(px(css('shell.css'), /\.titlebar\.has-traffic-lights \{\s*grid-template-columns: minmax\((\d+)px/)).toBeGreaterThanOrEqual(room + width)
  })
})
