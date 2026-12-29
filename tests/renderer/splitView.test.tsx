import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { PasteResult, TdApi } from '@shared/ipc'
import type { TicketPlan } from '@shared/plans'
import { defaultSettings, type Appearance } from '@shared/settings'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { resetPlans } from '../../src/renderer/src/dashboard/planStore'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { openFound } from '../../src/renderer/src/search/foundStore'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { flushEvents, useUi } from '../../src/renderer/src/store'
import { FakeTerminal } from './fakeXterm'
import { keyDown, keyUp, mouse, press } from './input'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const initial = useUi.getState()
const make = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...more })
const LIST = [make('A'), make('B'), make('C'), make('N', { sessionId: undefined, description: 'The words of N.' }), make(WATCHER_TICKET_ID, { sessionId: undefined })]

const write = vi.fn<(id: string, d: string) => void>()
const resize = vi.fn<(id: string, cols: number, rows: number) => void>()
const pasteImage = vi.fn<TdApi['terminal']['pasteImage']>()
const dropped = vi.fn<TdApi['terminal']['dropFiles']>(async () => ({ ok: true }))
let running: (ids: string[]) => void = () => undefined
let started: (t: Ticket) => void = () => undefined
let notices: Parameters<TdApi['system']['onNotices']>[0] = () => undefined
let tellPlan: (plan: TicketPlan) => void = () => undefined
const approve = vi.fn<TdApi['plans']['approve']>(async () => ({ ok: true }))
let observed: Array<(seen: never[]) => void> = []

const ui = () => useUi.getState()
const one = (selector: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(selector)
  if (!el) throw new Error(`no ${selector}`)
  return el
}
const row = (id: string): HTMLElement => one(`[data-row-id="${id}"] .ticket-main`)
const column = (id: string): HTMLElement => one(`.column[data-ticket="${id}"]`)
const pane = (id: string): HTMLElement => one(`.term-pane[data-ticket="${id}"]`)
const field = (id: string): HTMLElement => pane(id).querySelector<HTMLElement>('textarea')!
const order = (): Array<string | undefined> => [...document.querySelectorAll<HTMLElement>('.column')].map((el) => el.dataset['ticket'])
const beside = (id: string): boolean => fireEvent.click(row(id), { altKey: true })
const event = (id: string, e: Partial<TdEvent> & { kind: TdEvent['kind'] }): void =>
  act(() => {
    ui().appendEvent(id, { at: 5, sessionId: `s-${id}`, ...e } as TdEvent)
    flushEvents()
  })

async function open(appearance: Partial<Appearance> = {}): Promise<void> {
  const base = createPreviewApi({ empty: true })
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => LIST, start: () => new Promise((done) => (started = done)) },
    events: { read: async () => [], onEvent: () => () => undefined },
    settings: {
      ...base.settings,
      read: async () => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, ...appearance }, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: 99 } }),
      notices: async () => []
    },
    plans: { ...base.plans, onChanged: (cb) => ((tellPlan = cb), () => undefined), approve },
    terminal: {
      ...base.terminal,
      write,
      resize,
      pasteImage,
      dropFiles: dropped,
      scrollback: async () => ({ text: '', seq: 0 }),
      onData: () => () => undefined,
      running: async () => ['A', 'B', 'C'],
      onRunningChanged: (cb) => {
        running = cb
        return () => undefined
      },
      onDisk: () => false
    },
    system: {
      ...base.system,
      onNotices: (cb) => {
        notices = cb
        return () => undefined
      }
    }
  })
  await act(async () => void render(<App />))
  await act(async () => void vi.advanceTimersByTime(20))
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  pasteImage.mockResolvedValue({ ok: true })
  observed = []
  FakeTerminal.instances.length = 0
  FakeTerminal.width = () => 800
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 })
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    constructor(cb: (seen: never[]) => void) {
      observed.push(cb)
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] })
  useUi.setState(initial, true)
  resetPlans()
  noticeStore.setState(noticeStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('opening beside', () => {
  it('with ⌥ on a row: the ticket stands right of the active one, which keeps its terminal, and the keyboard goes into neither', async () => {
    await open()
    mouse(row('A'))
    expect(document.activeElement).toBe(field('A'))
    const terminal = pane('A')
    act(() => row('B').focus())
    beside('B')
    expect(order()).toEqual(['A', 'B'])
    expect(column('A').getAttribute('aria-current')).toBe('true')
    expect(document.activeElement).toBe(row('B'))
    // Neither moved nor made again.
    expect(pane('A')).toBe(terminal)
    expect(terminal.parentElement).toBe(one('.term-host'))
    expect(FakeTerminal.instances).toHaveLength(2)
    // The page is still there behind them, and nothing in it can be reached.
    expect(one('.main').hasAttribute('inert')).toBe(true)
  })
  it('in the menu of a right click, which says why it cannot in a narrow window', async () => {
    await open()
    mouse(row('A'))
    fireEvent.contextMenu(row('B'))
    fireEvent.click(screen.getByRole('menuitem', { name: /Open beside/ }))
    expect(order()).toEqual(['A', 'B'])
    act(() => ui().setRoom(1))
    fireEvent.contextMenu(row('C'))
    const item = screen.getByRole<HTMLButtonElement>('menuitem', { name: /Open beside/ })
    expect([item.disabled, item.textContent]).toEqual([true, 'Open besideNeeds a wider window'])
  })
  it('by dragging the row into the page, at the place where it is let go', async () => {
    await open()
    mouse(row('A'))
    const data: Record<string, string> = {}
    const dataTransfer = { setData: (k: string, v: string) => void (data[k] = v), getData: (k: string) => data[k] ?? '', get types() { return Object.keys(data) }, effectAllowed: '', dropEffect: '' }
    fireEvent.dragStart(row('B').closest('li')!, { dataTransfer })
    act(() => void vi.advanceTimersByTime(1))
    const target = screen.getByText('Drop to open it beside')
    target.getBoundingClientRect = () => ({ left: 0, width: 1200 }) as DOMRect
    const drop = createEvent.drop(target, { dataTransfer })
    Object.defineProperty(drop, 'clientX', { value: 100 })
    act(() => void fireEvent(target, drop))
    expect(order()).toEqual(['B', 'A'])
    // Nothing that a terminal or a text field would take for words.
    expect(data['text/plain']).toBeUndefined()
    expect(screen.queryByText('Drop to open it beside')).toBeNull()
  })
})

describe('who has the keyboard', () => {
  beforeEach(async () => {
    await open()
    mouse(row('A'))
    beside('B')
    mouse(pane('A').querySelector('.xterm')!)
  })
  it('a press into a column makes it the active one, and what is typed goes there', () => {
    press('a')
    mouse(pane('B').querySelector('.xterm')!)
    press('b')
    mouse(column('A').querySelector('.column-title')!)
    press('c')
    expect(write.mock.calls).toEqual([['A', 'a'], ['B', 'b'], ['A', 'c']])
    expect(column('A').getAttribute('aria-current')).toBe('true')
  })
  it('a session that comes up in the other column leaves it where it is, and gets its size', () => {
    act(() => running(['A', 'C']))
    resize.mockClear()
    act(() => running(['A', 'B', 'C']))
    expect(document.activeElement).toBe(field('A'))
    expect(resize.mock.calls.map(([id]) => id)).toEqual(['B'])
  })
  it('the active column that closes gives it to no terminal; an Enter that is held down there does nothing', () => {
    const close = within(column('A')).getByRole('button', { name: 'Close the column of A-1' })
    act(() => close.focus())
    press('Enter')
    expect([ui().selectedId, order()]).toEqual(['B', []])
    expect(document.activeElement).toBe(one('.drawer'))
    press('Enter')
    press('x')
    expect(write).not.toHaveBeenCalled()
    mouse(pane('B').querySelector('.xterm')!)
    press('y')
    expect(write.mock.calls).toEqual([['B', 'y']])
  })
  it('closing the other one with the pointer leaves it in the terminal', () => {
    mouse(within(column('B')).getByRole('button', { name: 'Close the column of B-1' }))
    expect(document.activeElement).toBe(field('A'))
    press('a')
    expect(write.mock.calls).toEqual([['A', 'a']])
  })
  it('given to the terminal of another column by anything but the user, it is taken away, and no key goes in', () => {
    act(() => field('B').focus())
    expect(document.activeElement).toBe(document.body)
    expect(fireEvent.keyDown(field('B'), { key: 'Enter' })).toBe(false)
    expect(write).not.toHaveBeenCalled()
    // Tab does not lead there either.
    expect([field('A').tabIndex, field('B').tabIndex]).toEqual([0, -1])
  })
  it('⌃⌘→ goes to the next column and takes it along, and the arrow never reaches Claude', () => {
    const mods = /Mac/.test(navigator.platform || navigator.userAgent) ? { ctrlKey: true, metaKey: true } : { ctrlKey: true, altKey: true }
    act(() => void fireEvent.keyDown(field('A'), { key: 'ArrowRight', ...mods }))
    expect(document.activeElement).toBe(field('B'))
    act(() => void fireEvent.keyDown(field('B'), { key: 'ArrowRight', repeat: true, ...mods }))
    fireEvent.keyUp(field('B'), { key: 'ArrowRight' })
    press('b')
    expect(write.mock.calls).toEqual([['B', 'b']])
  })
})

describe('a press that is not meant for a terminal gives it no keyboard', () => {
  /** Whose terminal has it. */
  const heard = (): string | undefined => document.activeElement?.closest<HTMLElement>('.term-pane')?.dataset['ticket']
  const focus = (el: HTMLElement): void => act(() => el.focus())
  const nothing = (): void => expect(write.mock.calls).toEqual([])

  it.each(['Enter', ' '])('⌥ and %j held on a row, with ⌥ let go first', async (key) => {
    await open()
    mouse(row('A'))
    mouse(pane('A').querySelector('.xterm')!)
    focus(row('B'))
    keyDown(key, { altKey: true })
    for (let i = 0; i < 3; i++) keyDown(key, { altKey: true, repeat: true })
    keyUp('Alt')
    for (let i = 0; i < 3; i++) keyDown(key, { repeat: true })
    // jsdom knows no modifiers of a click that a Space makes: this one opens B in the place of A.
    if (key === 'Enter') expect([ui().selectedId, order(), document.activeElement]).toEqual(['A', ['A', 'B'], row('B')])
    keyUp(key)
    nothing()
  })
  it('a repeated key on a row does nothing at all', async () => {
    await open()
    mouse(row('A'))
    focus(row('B'))
    for (const altKey of [false, true]) for (const key of ['Enter', ' ']) keyDown(key, { altKey, repeat: true })
    expect([ui().selectedId, order(), heard()]).toEqual(['A', [], undefined])
  })
  it('Enter held on a row leads into its terminal, and is not heard there, whatever else is pressed or let go', async () => {
    await open()
    focus(row('A'))
    keyDown('Enter')
    expect(heard()).toBe('A')
    for (const key of ['Alt', 'Meta', 'Control', 'Shift']) {
      keyDown(key)
      keyDown('Enter', { repeat: true })
      keyUp(key)
      keyDown('Enter', { repeat: true })
    }
    nothing()
    keyUp('Enter')
    press('Enter')
    expect(write.mock.calls).toEqual([['A', '\r']])
  })
  it('"Open beside" on a ticket that has a column: it is the active one, and the keyboard rests on its column until somebody goes in', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    focus(row('B'))
    press('Enter', { altKey: true })
    expect([ui().selectedId, document.activeElement]).toEqual(['B', column('B')])
    press('Enter')
    act(() => running(['A', 'C']))
    act(() => running(['A', 'B', 'C']))
    expect(document.activeElement).toBe(column('B'))
    nothing()
    // Enter on its row is meant for it.
    focus(row('B'))
    press('Enter')
    press('b')
    expect(write.mock.calls).toEqual([['B', 'b']])
  })
  it('"Open beside" in the menu, on a ticket that has a column', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    fireEvent.contextMenu(row('B'))
    fireEvent.click(screen.getByRole('menuitem', { name: /Open beside/ }))
    expect([ui().selectedId, document.activeElement]).toEqual(['B', column('B')])
  })
  it('a key of the columns goes in where the keyboard only rests, also at the last one', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    focus(row('B'))
    press('Enter', { altKey: true })
    const mods = /Mac/.test(navigator.platform || navigator.userAgent) ? { ctrlKey: true, metaKey: true } : { ctrlKey: true, altKey: true }
    act(() => void fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight', ...mods }))
    expect(heard()).toBe('B')
    // The arrow is still down when its modifiers are let go.
    keyUp('Meta')
    keyUp('Control')
    keyDown('ArrowRight', { repeat: true })
    nothing()
  })
  it('a double click with ⌥ opens it beside, and no more', async () => {
    await open()
    mouse(row('A'))
    mouse(row('B'), 1, { altKey: true })
    mouse(row('B'), 2, { altKey: true })
    expect([ui().selectedId, order(), heard()]).toEqual(['A', ['A', 'B'], undefined])
  })

  it('"Back to the 2 columns", pressed twice, from the watcher and from the page', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    for (const away of [() => ui().select(WATCHER_TICKET_ID), () => ui().setPageOpen(true)]) {
      act(away)
      focus(screen.getByRole('button', { name: 'Back to the 2 columns' }))
      press('Enter')
      expect(document.activeElement).toBe(column('A'))
      press('Enter')
      // Nor when its session comes up now.
      act(() => running(['B', 'C']))
      act(() => running(['A', 'B', 'C']))
      expect(document.activeElement).toBe(column('A'))
    }
    nothing()
  })
  it('"Open the page" leads to the page, by key and by pointer', async () => {
    await open()
    for (const go of [(el: HTMLElement) => mouse(el), (el: HTMLElement) => (focus(el), press('Enter'))]) {
      mouse(row('A'))
      beside('B')
      go(within(column('B')).getByRole('button', { name: 'Open the page of B-1' }))
      expect([ui().selectedId, document.activeElement]).toEqual(['B', screen.getByRole('button', { name: 'Back to the 2 columns' })])
      act(() => ui().closeColumn('B'))
    }
  })

  it('the tests in a header lead to the page at Testing, by key and by pointer, and nothing is typed', async () => {
    await open()
    const at = Date.now()
    const failed: TdEvent[] = [
      { kind: 'tool-start', at, sessionId: 's', toolUseId: 'u', tool: 'Bash', input: { command: 'npm run lint' } },
      { kind: 'tool-end', at: at + 1, sessionId: 's', toolUseId: 'u', tool: 'Bash', ok: false, end: 'whole' }
    ]
    mouse(row('A'))
    beside('B')
    // Without a check there is nothing to say.
    expect(within(column('B')).queryByRole('button', { name: /Testing/ })).toBeNull()
    act(() => ui().appendEvents(failed.map((e) => ['B', e] as const)))
    for (const go of [(el: HTMLElement) => mouse(el), (el: HTMLElement) => (focus(el), press('Enter'))]) {
      act(() => ui().setTab('agents'))
      go(within(column('B')).getByRole('button', { name: 'No test seen, 1 check failed. Open Testing of B-1' }))
      expect([ui().selectedId, ui().pageOpen, ui().tab]).toEqual(['B', true, 'testing'])
      expect(screen.getByRole('tab', { selected: true }).textContent).toContain('Testing')
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Back to the 2 columns' }))
      act(() => ui().setPageOpen(false))
      mouse(row('A'))
    }
    expect(write).not.toHaveBeenCalled()
  })

  it.each(['Open the page of B-1', 'Close the column of B-1', 'Resume'])('a session that comes up while it is on "%s" of another column', async (name) => {
    await open()
    mouse(row('A'))
    beside('B')
    act(() => running(['C']))
    const button = within(column('B')).getByRole('button', { name })
    focus(button)
    act(() => running(['A', 'C']))
    expect(document.activeElement).toBe(button)
    // From nowhere it still takes it: that is what somebody who pressed Resume waits for.
    act(() => running(['C']))
    act(() => button.blur())
    act(() => running(['A', 'C']))
    expect(heard()).toBe('A')
  })
  it('a session that comes up while it is on a button of its own column, or of the page', async () => {
    await open()
    mouse(row('A'))
    act(() => running(['B', 'C']))
    const tab = document.querySelector<HTMLElement>('.main button')!
    focus(tab)
    act(() => running(['A', 'B', 'C']))
    expect(document.activeElement).toBe(tab)
    act(() => running(['B', 'C']))
    beside('B')
    const page = within(column('A')).getByRole('button', { name: 'Open the page of A-1' })
    focus(page)
    act(() => running(['A', 'B', 'C']))
    expect(document.activeElement).toBe(page)
  })
  it('a session that comes up while a menu is open: the menu stays, and its Enter is not for Claude', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    act(() => running(['B', 'C']))
    fireEvent.contextMenu(row('C'))
    const menu = screen.getByRole('menu')
    expect(menu.contains(document.activeElement)).toBe(true)
    act(() => running(['A', 'B', 'C']))
    expect(menu.isConnected && menu.contains(document.activeElement)).toBe(true)
    press('ArrowDown')
    press('Enter')
    expect(write).not.toHaveBeenCalled()
  })
  it('the menu of the very ticket whose session comes up stays too, though its row goes to another group', async () => {
    await open()
    mouse(row('A'))
    // Claude asks, so the row goes from "Not running" to "Needs you" when the session is back.
    event('A', { kind: 'permission-request', tool: 'Bash' } as Partial<TdEvent> & { kind: 'permission-request' })
    act(() => running(['B', 'C']))
    const before = row('A')
    fireEvent.contextMenu(before)
    const menu = screen.getByRole('menu')
    act(() => running(['A', 'B', 'C']))
    // Or this would show nothing.
    expect(row('A')).not.toBe(before)
    expect(menu.isConnected && menu.contains(document.activeElement)).toBe(true)
    press('Enter')
    expect(write).not.toHaveBeenCalled()
    // Escape leads back to the row as it stands now.
    press('Escape')
    expect(document.activeElement).toBe(row('A'))
    expect(screen.queryByRole('menu')).toBeNull()
  })
  it('a menu whose row goes away closes, and no terminal gets the keyboard', async () => {
    await open()
    mouse(row('A'))
    fireEvent.contextMenu(row('B'))
    act(() => useUi.setState((s) => ({ tickets: Object.fromEntries(Object.entries(s.tickets).filter(([id]) => id !== 'B')) })))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(heard()).toBeUndefined()
    expect(document.activeElement).not.toBe(document.body)
  })
  it('a session that comes up while it is in a panel that is no modal one', async () => {
    await open()
    mouse(row('A'))
    act(() => running(['B', 'C']))
    const panel = document.body.appendChild(document.createElement('div'))
    panel.setAttribute('role', 'dialog')
    panel.tabIndex = -1
    act(() => panel.focus())
    act(() => running(['A', 'B', 'C']))
    expect(document.activeElement).toBe(panel)
    panel.remove()
  })
  it('a keypress alone, whose key went down somewhere else, is not heard in a terminal', async () => {
    await open()
    mouse(row('A'))
    act(() => (document.activeElement as HTMLElement).blur())
    keyDown('Enter')
    act(() => field('A').focus())
    const heardThere = vi.fn()
    field('A').addEventListener('keypress', heardThere)
    fireEvent.keyPress(field('A'), { key: 'Enter', charCode: 13 })
    expect(heardThere).not.toHaveBeenCalled()
    keyUp('Enter')
    // One that went down there is.
    keyDown('x')
    fireEvent.keyPress(field('A'), { key: 'x', charCode: 120 })
    expect(heardThere).toHaveBeenCalledTimes(1)
  })
  it('the wheel over a terminal that is not at hand sends it no arrows', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    const wheel = (id: string): boolean | undefined => FakeTerminal.instances.find((t) => t.el === pane(id))!.wheel?.(new WheelEvent('wheel'))
    // In the usual screen it scrolls what was written, which nobody but the user sees.
    expect([wheel('A'), wheel('B')]).toEqual([true, true])
    for (const t of FakeTerminal.instances) t.buffer.active.type = 'alternate'
    expect([wheel('A'), wheel('B')]).toEqual([true, false])
  })
  it.each(['the page', 'its column'])('a session that was started by key in %s gets it when it comes up', async (where) => {
    await open()
    mouse(row(where === 'the page' ? 'N' : 'A'))
    if (where === 'its column') beside('N')
    focus(within(where === 'the page' ? one('.main') : column('N')).getByRole('button', { name: 'Start' }))
    press('Enter')
    await act(async () => undefined)
    focus(within(screen.getByRole('dialog')).getByRole('button', { name: 'Start' }))
    keyDown('Enter')
    await act(async () => undefined)
    act(() => running(['A', 'B', 'C', 'N']))
    await act(async () => started({ ...LIST[3]!, sessionId: 's-N', updatedAt: 9 }))
    expect(heard()).toBe('N')
    keyDown('Enter', { repeat: true })
    keyUp('Enter')
    press('n')
    expect(write.mock.calls).toEqual([['N', 'n']])
  })
  it('a session that comes up while it is on the row of another ticket', async () => {
    await open()
    mouse(row('A'))
    act(() => running(['B', 'C']))
    focus(row('B'))
    act(() => running(['A', 'B', 'C']))
    expect(document.activeElement).toBe(row('B'))
  })

  it('a double click on ×: its second half lands on the next column, and does nothing there', async () => {
    await open()
    mouse(row('A'))
    beside('C')
    beside('B')
    expect(order()).toEqual(['A', 'B', 'C'])
    mouse(pane('C').querySelector('.xterm')!)
    mouse(within(column('A')).getByRole('button', { name: 'Close the column of A-1' }))
    mouse(column('B').querySelector('.column-title')!, 2)
    expect([ui().selectedId, document.activeElement]).toEqual(['C', field('C')])
    mouse(pane('B').querySelector('.xterm')!, 3)
    expect([ui().selectedId, document.activeElement]).toEqual(['C', field('C')])
    // Nor any button that stands there by then.
    act(() => running(['A', 'C']))
    mouse(within(column('B')).getByRole('button', { name: 'Resume' }), 4)
    expect(ui().startingSince).toEqual({})
    // A double click within one terminal is one, as for a word.
    mouse(pane('B').querySelector('.xterm')!)
    mouse(pane('B').querySelector('.xterm')!, 2)
    expect(document.activeElement).toBe(field('B'))
    nothing()
  })
  it('a double click on "Back to the 2 columns": its second half lands on a column', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    act(() => ui().setPageOpen(true))
    mouse(screen.getByRole('button', { name: 'Back to the 2 columns' }))
    mouse(column('B').querySelector('.column-title')!, 2)
    expect([ui().selectedId, document.activeElement]).toEqual(['A', column('A')])
  })
})

describe('what goes to the ticket it was meant for', () => {
  it('a picture and the text pasted behind it, whichever column is active when main has the picture', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    mouse(pane('A').querySelector('.xterm')!)
    let answer: (r: PasteResult) => void = () => undefined
    pasteImage.mockReturnValue(new Promise((done) => (answer = done)))
    const paste = (files: File[], text: string): void => void fireEvent.paste(field('A'), { clipboardData: { files, getData: () => text } })
    const picture = new File(['x'], 'x.png', { type: 'image/png' })
    picture.slice = () => ({ arrayBuffer: async () => new ArrayBuffer(1) }) as Blob
    paste([picture], '')
    paste([], 'behind it')
    await act(async () => undefined)
    mouse(pane('B').querySelector('.xterm')!)
    await act(async () => answer({ ok: true }))
    await act(async () => undefined)
    expect(pasteImage.mock.calls[0]?.[0]).toBe('A')
    expect(write.mock.calls).toEqual([['A', '\x1b[200~behind it\x1b[201~']])
    expect(document.activeElement).toBe(field('B'))
  })
})

describe('Attach over a column', () => {
  it('gives the files and the keyboard to its own column, also pressed by keyboard while another is active', async () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    await open()
    mouse(row('A'))
    beside('B')
    mouse(pane('A').querySelector('.xterm')!)
    const button = within(column('B')).getByRole('button', { name: 'Attach to B-1' })
    expect(button.textContent).toBe('')
    fireEvent.click(button)
    const input = document.querySelector<HTMLInputElement>('input[type="file"]')!
    Object.defineProperty(input, 'files', { value: [new File(['x'], 'a')] })
    await act(async () => void fireEvent.change(input))
    expect(dropped.mock.calls.map(([id]) => id)).toEqual(['B'])
    expect(document.activeElement).toBe(field('B'))
    click.mockRestore()
  })

  it('is disabled over a ticket that is not started', async () => {
    await open()
    mouse(row('A'))
    beside('N')
    expect((within(column('N')).getByRole('button', { name: 'Attach to N-1' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('sizes', () => {
  it('a session hears of a new size once, after the line was let go, and one that has no column never', async () => {
    let width = 640
    FakeTerminal.width = () => width
    await open()
    mouse(row('C'))
    mouse(row('A'))
    beside('B')
    act(() => void vi.advanceTimersByTime(500))
    resize.mockClear()
    const line = document.createElement('div')
    line.className = 'divider'
    one('.drawer-body').append(line)
    fireEvent.pointerDown(line)
    for (let i = 0; i < 20; i++) {
      width += 8
      act(() => {
        observed.forEach((cb) => cb([]))
        vi.advanceTimersByTime(200)
      })
    }
    expect(resize).not.toHaveBeenCalled()
    fireEvent.pointerUp(line)
    act(() => void vi.advanceTimersByTime(500))
    expect(resize.mock.calls).toEqual([['A', 100, 24], ['B', 100, 24]].map(([id, cols]) => [id, cols, expect.any(Number)]))
  })
})

describe('what a column says', () => {
  beforeEach(async () => {
    await open()
    mouse(row('A'))
    beside('B')
  })
  it('its key, title, state and what it does now', () => {
    event('B', { kind: 'prompt', text: 'go', fromHelper: false } as Partial<TdEvent> & { kind: 'prompt' })
    event('B', { kind: 'tool-start', at: 6, toolUseId: 'u', tool: 'Edit', input: { file_path: 'src/search.ts' } } as Partial<TdEvent> & { kind: 'tool-start' })
    expect(column('B').querySelector('.column-head')!.textContent).toMatch(/^B-1Ticket BWorking · Edit .*search\.ts/)
    expect(screen.getByRole('region', { name: 'B-1, Ticket B' })).toBe(column('B'))
  })
  it('a ticket that is not started: its words, and Start', () => {
    beside('N')
    expect(within(column('N')).getByText('The words of N.')).toBeTruthy()
    fireEvent.click(within(column('N')).getByRole('button', { name: 'Start' }))
    expect(screen.getByRole('dialog', { name: /Start/ }).closest('.drawer')).toBeNull()
  })
  it('a session that has ended: Resume, for that ticket', () => {
    act(() => running(['A', 'C']))
    expect(within(column('B')).getByRole('button', { name: 'Resume' })).toBeTruthy()
    expect(within(column('A')).queryByRole('button', { name: 'Resume' })).toBeNull()
  })
  it('a ticket that is marked done stays, and says so', () => {
    act(() => {
      running(['A'])
      ui().upsertTicket({ ...LIST[1]!, done: true })
    })
    expect(column('B').querySelector('.column-line')!.textContent).toBe('Done')
  })
})

describe('a search hit at a message', () => {
  const at = { thread: 't', entry: 'e' }
  it.each(['dashboard-first', 'side-by-side', 'flip'] as const)('opens the page in the place of the columns, in the layout "%s"', async (layout) => {
    await open({ layout })
    act(() => ui().setFlipView('terminal'))
    mouse(row('A'))
    beside('B')
    act(() => openFound('B', at))
    expect([order(), one('.main').hasAttribute('inert'), one('.main').textContent?.includes('Ticket B')]).toEqual([[], false, true])
    expect(document.activeElement?.closest('.term-pane') ?? null).toBeNull()
    // From one page to the next, as well.
    act(() => openFound('A', at))
    expect(one('.main').hasAttribute('inert')).toBe(false)
    // The face that the user has chosen is still that one.
    expect(ui().flipView).toBe('terminal')
    mouse(screen.getByRole('button', { name: 'Back to the 2 columns' }))
    expect([order(), ui().selectedId]).toEqual([['A', 'B'], 'A'])
    act(() => ui().closeColumn('B'))
    if (layout === 'flip') expect(one('.main').hasAttribute('inert')).toBe(true)
  })
  it('without one, the ticket opens in its column', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    act(() => openFound('B'))
    expect([order(), ui().selectedId]).toEqual([['A', 'B'], 'B'])
  })
  it('in Flip, the switch still turns the page that is open in their place', async () => {
    await open({ layout: 'flip' })
    mouse(row('A'))
    beside('B')
    act(() => openFound('B', at))
    act(() => ui().setFlipView('terminal'))
    expect(one('.main').hasAttribute('inert')).toBe(true)
  })
})

describe('words', () => {
  it('each terminal is a group with the key of its ticket', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    for (const id of ['A', 'B']) expect(screen.getByRole('group', { name: `${id}-1` })).toBe(pane(id))
    act(() => ui().upsertTicket({ ...LIST[0]!, key: 'ABC-7', updatedAt: 9 }))
    expect(screen.getByRole('group', { name: 'ABC-7' })).toBe(pane('A'))
  })
  it('"Back to the column" for one', async () => {
    await open()
    mouse(row('A'))
    beside('N')
    act(() => ui().select(WATCHER_TICKET_ID))
    act(() => ui().upsertTicket({ ...LIST[3]!, mergedInto: 'A', updatedAt: 9 }))
    expect(one('.columns-back').textContent).toBe('Back to the column')
  })
})

describe('news', () => {
  const glows = (id: string): boolean => column(id).querySelector('.term-frame')!.className.includes('is-glowing')
  beforeEach(async () => {
    await open()
    mouse(row('A'))
    beside('B')
  })
  it('in the column that is seen but not active it glows once there and not on its row, and its dot stays until the user goes in', () => {
    act(() => notices([{ ticketId: 'B', kind: 'finished' }], true))
    expect([glows('B'), one('[data-row-id="B"]').className.includes('is-glowing')]).toEqual([true, false])
    act(() => void vi.advanceTimersByTime(5000))
    expect(glows('B')).toBe(false)
    expect(noticeStore.getState().unread).toEqual({ B: 'finished' })
    mouse(pane('B').querySelector('.xterm')!)
    expect(noticeStore.getState().unread).toEqual({})
  })
  it('in the active one it glows there and leaves no dot', () => {
    act(() => notices([{ ticketId: 'A', kind: 'finished' }], true))
    expect([glows('A'), noticeStore.getState().unread]).toEqual([true, {}])
  })
  it('a question in the other one says "Needs you" in its header, and the keyboard stays', () => {
    mouse(pane('A').querySelector('.xterm')!)
    event('B', { kind: 'permission-request', tool: 'Bash' } as Partial<TdEvent> & { kind: 'permission-request' })
    act(() => notices([{ ticketId: 'B', kind: 'needs-you' }], true))
    expect(column('B').querySelector('.column-line')!.textContent).toContain('Needs you')
    expect(column('B').querySelector('.term-dot')!.className).toContain('dot-needs-you')
    expect(document.activeElement).toBe(field('A'))
  })
})

describe('the page', () => {
  it.each(['dashboard-first', 'side-by-side', 'flip'] as const)('one click away and one back, in the layout "%s"', async (layout) => {
    await open({ layout })
    mouse(row('A'))
    beside('B')
    expect(one('.layout').className).toBe('layout layout-split')
    mouse(within(column('B')).getByRole('button', { name: 'Open the page of B-1' }))
    expect([order(), one('.layout').className.includes(`layout-${layout}`), one('.main').textContent?.includes('Ticket B')]).toEqual([[], true, true])
    const back = screen.getByRole('button', { name: 'Back to the 2 columns' })
    act(() => back.focus())
    press('Enter')
    expect(order()).toEqual(['A', 'B'])
    // The keyboard rests on the active column. An Enter that is pressed again answers nobody.
    expect(document.activeElement).toBe(column('B'))
    press('Enter')
    expect(write).not.toHaveBeenCalled()
  })
  it('the watcher has the page alone, and the columns wait', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    act(() => ui().select(WATCHER_TICKET_ID))
    expect(order()).toEqual([])
    mouse(screen.getByRole('button', { name: 'Back to the 2 columns' }))
    expect(order()).toEqual(['A', 'B'])
  })
})

describe('the arrows between columns, from a text field', () => {
  it('⌃⌘→ in the search field chooses no column: the one that was chosen keeps the keys when the keyboard comes back', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    act(() => field('A').focus())
    act(() => one('.search-input').focus())
    const mods = /Mac/.test(navigator.platform || navigator.userAgent) ? { ctrlKey: true, metaKey: true } : { ctrlKey: true, altKey: true }
    act(() => void fireEvent.keyDown(one('.search-input'), { key: 'ArrowRight', ...mods }))
    expect(column('A').getAttribute('aria-current')).toBe('true')
    act(() => field('B').focus())
    press('x')
    expect(write).not.toHaveBeenCalled()
    act(() => field('A').focus())
    press('y')
    expect(write.mock.calls).toEqual([['A', 'y']])
  })
})

describe('a plan that waits', () => {
  const plan = (id: string, over: Partial<TicketPlan> = {}): void => act(() => tellPlan({ ticketId: id, id: `plan-${id}`, version: 1, at: 1, text: '1. One\n2. Two', state: 'open', comments: [], ...over }))

  it('is said in its column, which opens the page with the plan, and answering it gives the keyboard to no terminal', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    act(() => field('A').focus())
    plan('B')
    expect(column('B').querySelector('.column-line')?.textContent).toBe('A plan is waiting')
    expect(column('A').textContent).not.toContain('plan')
    expect(document.activeElement).toBe(field('A'))
    const read = within(column('B')).getByRole('button', { name: 'Read the plan of B-1' })
    act(() => read.focus())
    keyDown('Enter')
    keyDown('Enter', { repeat: true })
    keyUp('Enter')
    expect(one('.main').textContent).toContain('Ticket B')
    expect(screen.getByRole('region', { name: /plan, version 1/ })).toBeTruthy()
    act(() => void vi.advanceTimersByTime(1000))
    const button = screen.getByRole('button', { name: 'Approve, ask before each edit' })
    act(() => button.focus())
    await act(async () => press('Enter'))
    expect(approve.mock.calls).toEqual([['B', 'plan-B', 'ask']])
    plan('B', { state: 'approving' })
    expect(document.activeElement?.closest('.term-pane')).toBeNull()
    press('Enter')
    expect(write).not.toHaveBeenCalled()
  })

  it('that is over is no longer said', async () => {
    await open()
    mouse(row('A'))
    beside('B')
    plan('B')
    plan('B', { state: 'sent' })
    expect(column('B').querySelector('.column-line')?.textContent).toBe('Sent. Claude is changing the plan.')
    expect(column('B').querySelector('.column-plan')).toBeNull()
    plan('B', { state: 'closed' })
    expect(column('B').textContent).not.toContain('A plan is waiting')
  })
})
