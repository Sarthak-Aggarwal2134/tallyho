// The app's own window beside the small ones: what it hears of them, and who has the keyboard in it.
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Notice } from '@shared/alerts'
import type { TdEvent } from '@shared/events'
import { MAX_OUT, type TdApi } from '@shared/ipc'
import { defaultSettings, type Appearance } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { getApi, setApi } from '../../src/renderer/src/api'
import { resetPlans } from '../../src/renderer/src/dashboard/planStore'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { pageFor } from '../../src/renderer/src/popout/pageFor'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { flushEvents, useUi } from '../../src/renderer/src/store'
import { openTerminalOf } from '../../src/renderer/src/terminal/openTerminal'
import { FakeTerminal } from './fakeXterm'
import { keyDown, keyUp, mouse, press } from './input'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const initial = useUi.getState()
const make = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...more })
const LIST = [make('A'), make('B'), make('C'), make('N', { sessionId: undefined, description: 'The words of N.' })]

const write = vi.fn<(id: string, d: string) => void>()
const resize = vi.fn<(id: string, cols: number, rows: number) => void>()
const scrollback = vi.fn<TdApi['terminal']['scrollback']>(async () => ({ text: '', seq: 0 }))
const rested = vi.fn<() => void>()
/** What main sends, by the name of its call. */
let main: {
  running(ids: string[]): void
  begun(id: string): void
  rest(): void
  out(ids: string[]): void
  seen(id: string): void
  select(id: string, opts?: { terminal?: boolean; part?: 'plan' | 'folder' }): void
  notices(batch: Notice[], inFront: boolean): void
  event(id: string, e: TdEvent): void
}
const popouts = { open: vi.fn<TdApi['popouts']['open']>(async () => ({ ok: true })), show: vi.fn(), bringBack: vi.fn() }

const ui = () => useUi.getState()
const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
const one = (selector: string): HTMLElement => {
  const el = all(selector)[0]
  if (!el) throw new Error(`no ${selector}`)
  return el
}
const row = (id: string): HTMLElement => one(`[data-row-id="${id}"] .ticket-main`)
const field = (id: string): HTMLElement => one(`.term-pane[data-ticket="${id}"] textarea`)
const into = (id: string): void => mouse(one(`.term-pane[data-ticket="${id}"] .xterm`))

async function open(appearance: Partial<Appearance> = {}): Promise<void> {
  const base = createPreviewApi({ empty: true })
  const told = {} as typeof main
  const take =
    <K extends keyof typeof main>(name: K) =>
    (cb: (typeof main)[K]): (() => void) => {
      told[name] = ((...a: never[]) => act(() => (cb as (...a: never[]) => void)(...a))) as (typeof main)[K]
      return () => undefined
    }
  main = told
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => LIST, lookAtFolder: async () => ({ is: 'blocked', why: 'outside', said: 'It lies outside the repo.' }) },
    events: { read: async () => [], onEvent: take('event') },
    settings: {
      ...base.settings,
      read: async () => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, ...appearance }, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: 99 } }),
      notices: async () => []
    },
    terminal: { ...base.terminal, write, resize, scrollback, onData: () => () => undefined, onBegun: take('begun'), running: async () => ['A', 'B', 'C'], onRunningChanged: take('running') },
    popouts: { ...base.popouts, ...popouts, onRest: take('rest'), onChanged: take('out'), onSeen: take('seen'), rested },
    system: { ...base.system, onSelectTicket: take('select'), onNotices: take('notices') }
  })
  const page = await pageFor(<App />)
  await act(async () => void render(page))
  await act(async () => void vi.advanceTimersByTime(20))
}

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  FakeTerminal.instances.length = 0
  FakeTerminal.width = () => 800
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 })
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] })
  useUi.setState(initial, true)
  resetPlans()
  noticeStore.setState(noticeStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('a session whose terminal is in another window', () => {
  it('ends "Starting" here once it writes there', async () => {
    await open()
    mouse(row('A'))
    act(() => ui().markStarting('A'))
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
    main.begun('A')
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
  })
})

describe('a window that comes to the front by itself', () => {
  it.each([[['A']], [['A', 'B']]])('has nobody in a terminal, tells main so, and a click goes in again (%s)', async (ids) => {
    await open()
    mouse(row('A'))
    if (ids.length > 1) act(() => ui().openBeside('B'))
    into('A')
    press('a')
    expect(document.activeElement).toBe(field('A'))
    expect(rested).not.toHaveBeenCalled()
    main.rest()
    expect(rested).toHaveBeenCalledTimes(1)
    expect(document.activeElement?.closest('.term-pane')).toBeNull()
    for (const key of ['x', 'Enter', 'Tab', 'y']) press(key)
    // Whatever gives it back to the terminal is no choice.
    act(() => field('A').focus())
    press('z')
    expect(write.mock.calls).toEqual([['A', 'a']])
    into('A')
    press('b')
    expect(write.mock.calls).toEqual([['A', 'a'], ['A', 'b']])
  })

  it('takes no Enter that went down in the window before it, on whatever button the keyboard rests', async () => {
    await open()
    mouse(row('A'))
    act(() => ui().showTerminal())
    const hide = within(one('.drawer')).getByRole('button', { name: 'Hide terminal' })
    act(() => hide.focus())
    main.rest()
    // "Bring it back" was pressed with it in the small window.
    for (let i = 0; i < 3; i++) keyDown('Enter', { repeat: true })
    keyUp('Enter')
    expect([ui().terminalCollapsed, hide.isConnected]).toEqual([false, true])
    press('Enter')
    expect(ui().terminalCollapsed).toBe(true)
  })

  it('leaves the keyboard in a field that somebody types in', async () => {
    await open()
    mouse(row('A'))
    const search = one('input[type="search"], .titlebar input')
    act(() => search.focus())
    main.rest()
    expect(document.activeElement).toBe(search)
  })
})

const heard = (): string | undefined => document.activeElement?.closest<HTMLElement>('.term-pane')?.dataset['ticket']
const order = (): Array<string | undefined> => all('.column').map((el) => el.dataset['ticket'])
const line = (): HTMLElement | undefined => all('.out-line')[0]
const layouts = ['dashboard-first', 'side-by-side', 'flip'] as const

describe('a terminal that goes out', () => {
  it.each(layouts)('%s: a line stands in its place, the page has the room, and no terminal of it is left', async (layout) => {
    await open({ layout })
    mouse(row('A'))
    act(() => ui().showTerminal())
    into('A')
    const kept = [ui().terminalCollapsed, ui().flipView]
    main.out(['A'])
    expect(line()!.textContent).toBe('In its own windowShow the windowBring it back')
    expect(all('.term-pane[data-ticket="A"]')).toEqual([])
    expect(FakeTerminal.instances.every((t) => t.disposed)).toBe(true)
    expect(one('.main').hasAttribute('inert')).toBe(false)
    if (layout !== 'flip') expect(one('.drawer').className).toContain('is-collapsed')
    press('x')
    expect(write).not.toHaveBeenCalled()
    // ⌘J has nothing to open, and what the user wants for the page of other tickets stays.
    act(() => ui().toggleTerminalCollapsed())
    act(() => ui().toggleFlipView())
    expect([ui().terminalCollapsed, ui().flipView]).toEqual(kept)
    fireEvent.click(within(line()!).getByRole('button', { name: 'Show the window of A-1' }))
    fireEvent.click(within(line()!).getByRole('button', { name: 'Bring the terminal of A-1 back' }))
    expect([popouts.show.mock.calls, popouts.bringBack.mock.calls]).toEqual([[['A']], [['A']]])
  })

  it.each(layouts)('%s: back, it is a new terminal that asks for the output and tells its size once, and nobody is in it', async (layout) => {
    await open({ layout })
    mouse(row('A'))
    act(() => ui().showTerminal())
    main.out(['A'])
    scrollback.mockClear()
    resize.mockClear()
    main.out([])
    act(() => void vi.advanceTimersByTime(300))
    expect(line()).toBeUndefined()
    expect(scrollback.mock.calls).toEqual([['A']])
    expect(resize.mock.calls).toEqual([['A', 100, 32]])
    expect(heard()).toBeUndefined()
    for (const key of ['x', 'Enter']) press(key)
    expect(write).not.toHaveBeenCalled()
    into('A')
    press('y')
    expect(write.mock.calls).toEqual([['A', 'y']])
  })

  it('and comes back while its row was chosen anew meanwhile: still nobody is in it', async () => {
    await open()
    mouse(row('A'))
    main.out(['A'])
    mouse(row('B'))
    mouse(row('A'))
    main.out([])
    expect(heard()).toBeUndefined()
    press('x')
    expect(write).not.toHaveBeenCalled()
  })

  it('leaves whoever types in another ticket alone, both ways', async () => {
    await open()
    mouse(row('B'))
    into('B')
    main.out(['A'])
    main.out([])
    press('b')
    expect(write.mock.calls).toEqual([['B', 'b']])
  })
})

describe('with columns', () => {
  const beside = async (...ids: string[]): Promise<void> => {
    await open()
    mouse(row(ids[0]!))
    for (const id of ids.slice(1)) act(() => ui().openBeside(id))
    into(ids[0]!)
  }
  it('its column closes, and the next one is active without the keyboard', async () => {
    await beside('A', 'B', 'C')
    main.out(['A'])
    expect([order().includes('A'), order()]).toEqual([false, expect.arrayContaining(['B', 'C']) as string[]])
    expect(heard()).toBeUndefined()
    press('x')
    expect(write).not.toHaveBeenCalled()
  })

  it('a click on its row opens its page over them, and they are still there behind it', async () => {
    await beside('B', 'C')
    main.out(['A'])
    mouse(row('A'))
    expect([ui().selectedId, order(), line() !== undefined]).toEqual(['A', [], true])
    mouse(screen.getByRole('button', { name: 'Back to the 2 columns' }))
    expect(order()).toEqual(['B', 'C'])
  })

  it('back while its page is open: the page stays, and it is one of the columns behind it', async () => {
    await beside('B', 'C')
    main.out(['A'])
    mouse(row('A'))
    main.out([])
    expect([ui().selectedId, order(), one('.main').hasAttribute('inert')]).toEqual(['A', [], false])
    expect(heard()).toBeUndefined()
    mouse(screen.getByRole('button', { name: 'Back to the 3 columns' }))
    expect(order().toSorted()).toEqual(['A', 'B', 'C'])
  })

  it('it opens beside nothing: the menu says why, ⌥click opens its page, and its row cannot be dropped there', async () => {
    await beside('B', 'C')
    main.out(['A'])
    fireEvent.contextMenu(row('A'))
    const items = screen.getAllByRole<HTMLButtonElement>('menuitem')
    expect(items.map((b) => [b.textContent, b.disabled])).toEqual([
      ['Open', false],
      ['Open besideIt is in its own window', true],
      ['Open the terminal in its own windowIt is in its own window', true],
      ['Open the ticket in its own window', false],
      ['Move to folder', false],
      ['Join with …Another ticket about the same work', false]
    ])
    press('Escape')
    const drag = createEvent.dragStart(row('A'))
    Object.defineProperty(drag, 'dataTransfer', { value: { setData: () => undefined } })
    fireEvent(row('A'), drag)
    act(() => void vi.advanceTimersByTime(10))
    expect(all('.drop-beside')).toEqual([])
    fireEvent.click(row('A'), { altKey: true })
    expect([ui().selectedId, order()]).toEqual(['A', []])
  })
})

describe('one that is stopped', () => {
  const LOOK = 'Resume A-1 in its own window'
  let up: (isUp: boolean) => void
  const resume = vi.fn<TdApi['tickets']['resume']>()
  /** The page of A, whose session has ended. */
  async function stopped(): Promise<void> {
    resume.mockReset().mockResolvedValue(make('A'))
    await open()
    Object.assign(getApi().tickets, { resume })
    Object.assign(getApi().terminal, { whenUp: () => new Promise<boolean>((resolve) => void (up = resolve)) })
    mouse(row('A'))
    act(() => ui().showTerminal())
    main.running(['B', 'C'])
  }
  const pressIt = async (): Promise<void> => act(async () => mouse(within(one('.drawer')).getByRole('button', { name: LOOK })))
  const comesUp = async (): Promise<void> => {
    main.running(['A', 'B', 'C'])
    await act(async () => up(true))
  }

  it('says so on its buttons, over its terminal and in the menu of its row', async () => {
    await stopped()
    expect(within(one('.drawer')).getByRole('button', { name: LOOK }).title).toBe('Resume in its own window')
    expect(within(one('.drawer-overlay')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Resume', 'Resume in its own window'])
    fireEvent.contextMenu(row('A'))
    await act(async () => mouse(screen.getByRole('menuitem', { name: 'Resume in its own window' })))
    expect(resume.mock.calls).toEqual([['A']])
  })

  it('is resumed here, and goes out with the keyboard once it is up, not before', async () => {
    await stopped()
    await pressIt()
    main.running(['A', 'B', 'C'])
    expect(popouts.open).not.toHaveBeenCalled()
    await act(async () => up(true))
    expect(popouts.open.mock.calls).toEqual([['A', { isChosen: true }]])
  })

  it('goes out without the keyboard when the user has gone on: to another ticket, or into a field', async () => {
    await stopped()
    await pressIt()
    mouse(row('B'))
    await comesUp()
    expect(popouts.open.mock.calls).toEqual([['A', { isChosen: false }]])
    cleanup()
    popouts.open.mockClear()
    useUi.setState(initial, true)
    await stopped()
    await pressIt()
    act(() => one('.search-input').focus())
    await comesUp()
    expect(popouts.open.mock.calls).toEqual([['A', { isChosen: false }]])
  })

  it('stays here when he has taken it out and brought it back meanwhile: that is where he wants it now', async () => {
    await stopped()
    await pressIt()
    main.running(['A', 'B', 'C'])
    main.out(['A'])
    main.out([])
    await act(async () => up(true))
    expect(popouts.open).not.toHaveBeenCalled()
  })

  it('stays here when it ends before it was up', async () => {
    await stopped()
    await pressIt()
    await act(async () => up(false))
    expect(popouts.open).not.toHaveBeenCalled()
  })

  it('what it asks on the way is asked here, and the answer leads out all the same', async () => {
    await stopped()
    resume.mockRejectedValueOnce(new Error('Setup command failed:\nno'))
    await pressIt()
    expect(popouts.open).not.toHaveBeenCalled()
    await act(async () => mouse(within(one('.drawer')).getByRole('button', { name: 'Try again' })))
    await comesUp()
    expect(popouts.open.mock.calls).toEqual([['A', { isChosen: true }]])
  })

  it('a plain Resume stays here', async () => {
    await stopped()
    await act(async () => mouse(within(one('.drawer-overlay')).getByRole('button', { name: 'Resume' })))
    main.running(['A', 'B', 'C'])
    expect(popouts.open).not.toHaveBeenCalled()
  })
})

describe('the ways out', () => {
  it('the button in the header of the terminal, that of a column, and the menu of a row', async () => {
    await open()
    mouse(row('A'))
    act(() => ui().showTerminal())
    mouse(within(one('.drawer')).getByRole('button', { name: 'Open the terminal of A-1 in its own window' }))
    act(() => ui().openBeside('B'))
    mouse(within(one('.column[data-ticket="B"]')).getByRole('button', { name: 'Open the terminal of B-1 in its own window' }))
    fireEvent.contextMenu(row('C'))
    mouse(screen.getByRole('menuitem', { name: 'Open the terminal in its own window' }))
    expect(popouts.open.mock.calls).toEqual([['A'], ['B'], ['C']])
  })

  it('are greyed without a session and without a free place, and the row says that it is out', async () => {
    await open()
    fireEvent.contextMenu(row('N'))
    expect(screen.getByRole<HTMLButtonElement>('menuitem', { name: /Open the terminal in its own window/ }).textContent).toBe('Open the terminal in its own windowIt has no session yet')
    press('Escape')
    main.out(['B', 'C', 'X'].slice(0, MAX_OUT))
    fireEvent.contextMenu(row('A'))
    const item = screen.getByRole<HTMLButtonElement>('menuitem', { name: /Open the terminal in its own window/ })
    expect([item.disabled, item.textContent]).toEqual([true, 'Open the terminal in its own windowThree are out already'])
    press('Escape')
    main.out(['A'])
    expect(within(one('[data-row-id="A"]')).getByRole('img', { name: 'In its own window' })).toBeTruthy()
    expect(within(one('[data-row-id="N"]')).queryByRole('img', { name: 'In its own window' })).toBeNull()
  })
})

describe('what is meant for its terminal', () => {
  it('goes to its own window: "Open the terminal", ⌘⇧N and a banner of Claude', async () => {
    await open()
    mouse(row('A'))
    main.out(['A'])
    act(() => openTerminalOf('A'))
    expect(popouts.show).toHaveBeenCalledTimes(1)
    mouse(row('B'))
    main.event('A', { kind: 'permission-request', at: 5, sessionId: 's-A', tool: 'Bash' } as TdEvent)
    act(() => flushEvents())
    const isMac = /Mac/.test(navigator.platform || navigator.userAgent)
    act(() => void fireEvent.keyDown(document.body, { key: 'N', code: 'KeyN', shiftKey: true, ...(isMac ? { metaKey: true } : { ctrlKey: true }) }))
    expect([popouts.show.mock.calls.length, ui().selectedId]).toEqual([2, 'A'])
    main.select('A', { terminal: true })
    expect(popouts.show.mock.calls).toEqual([['A'], ['A'], ['A']])
    main.select('B', { terminal: true })
    expect(popouts.show).toHaveBeenCalledTimes(3)
  })

  it('but its page opens here, from its own window too: with the plan, or with what became of its folder', async () => {
    await open()
    main.running(['B', 'C'])
    main.out(['A'])
    main.select('A')
    expect([ui().selectedId, popouts.show.mock.calls]).toEqual(['A', []])
    main.select('A', { part: 'folder' })
    await act(async () => undefined)
    // The reason has the terminal's place, under the line.
    expect(line()).toBeTruthy()
    expect(within(one('.drawer')).getByText('It lies outside the repo.')).toBeTruthy()
    expect(one('.drawer').className).not.toContain('is-collapsed')
    fireEvent.click(within(one('.drawer')).getByRole('button', { name: 'Dismiss' }))
    expect(one('.drawer').className).toContain('is-collapsed')
  })
})

describe('news of it', () => {
  it('has a dot on its row, which goes when it was looked at in its own window, also when nobody could see this one', async () => {
    await open()
    mouse(row('B'))
    main.out(['A'])
    for (const visible of [true, false]) {
      main.notices([{ ticketId: 'A', kind: 'finished' }], visible)
      expect(Object.keys(noticeStore.getState().unread)).toEqual(['A'])
      main.seen('A')
      expect([noticeStore.getState().unread, noticeStore.getState().held]).toEqual([{}, {}])
    }
  })

  it('of Slack keeps its dot, whatever was looked at there: its words stand here alone', async () => {
    await open()
    mouse(row('B'))
    main.out(['A'])
    main.notices([{ ticketId: 'A', kind: 'new', from: 'Ann' }], true)
    main.seen('A')
    expect(noticeStore.getState().unread).toEqual({ A: 'new' })
    // What waits to be shown here goes but for that.
    main.notices([{ ticketId: 'A', kind: 'new', from: 'Ann' }], false)
    main.notices([{ ticketId: 'A', kind: 'finished' }], false)
    main.seen('A')
    expect([noticeStore.getState().unread, noticeStore.getState().held['A']?.map((n) => n.kind)]).toEqual([{ A: 'new' }, ['new']])
    // Shown here and not opened, with what Claude did after it: the message is still not read.
    main.notices([{ ticketId: 'A', kind: 'finished' }], true)
    main.seen('A')
    expect(noticeStore.getState().unread).toEqual({ A: 'new' })
    mouse(row('A'))
    act(() => void vi.advanceTimersByTime(2000))
    expect(noticeStore.getState().unread).toEqual({})
    // It was read on the page. From then on what is looked at there is seen again.
    mouse(row('B'))
    main.notices([{ ticketId: 'A', kind: 'finished' }], true)
    main.seen('A')
    expect(noticeStore.getState().unread).toEqual({})
  })
})
