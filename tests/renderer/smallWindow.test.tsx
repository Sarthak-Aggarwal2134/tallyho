// The page of a small window: one ticket's terminal, and nothing of the app around it.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Notice } from '@shared/alerts'
import type { TdEvent } from '@shared/events'
import { FOLDER_GONE, type TdApi, type WindowSelf } from '@shared/ipc'
import type { TicketPlan } from '@shared/plans'
import { defaultSettings, type Settings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { resetPlans } from '../../src/renderer/src/dashboard/planStore'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { pageFor } from '../../src/renderer/src/popout/pageFor'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { flushEvents, useUi } from '../../src/renderer/src/store'
import { FakeTerminal } from './fakeXterm'
import { keyDown, keyUp, mouse, press } from './input'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const initial = useUi.getState()
const make = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...more })

/** What the page asked main for, in this order. */
let calls: string[] = []
const write = vi.fn<(id: string, d: string) => void>()
const resize = vi.fn<(id: string, cols: number, rows: number) => void>()
const lastScreen = vi.fn<(id: string, lines: string[]) => void>()
const popouts = { bringBack: vi.fn(), setOnTop: vi.fn(), openPage: vi.fn(), seen: vi.fn(), rested: vi.fn(), covered: vi.fn() }
let resume: { resolve(t: Ticket): void; reject(e: Error): void }
interface Told {
  ticket(t: Ticket): void
  running(ids: string[]): void
  data(id: string, d: string, seq: number): void
  event(id: string, e: TdEvent): void
  saved(s: Settings): void
  notices(batch: Notice[], inFront: boolean): void
  plan(p: TicketPlan): void
  choose(): void
  rest(): void
}
let main: Told
let observed: Array<() => void> = []
/** The output that main has kept. */
let soFar = 'so far'
const storage = { ...Object.fromEntries((['getItem', 'setItem', 'removeItem', 'clear'] as const).map((k) => [k, Object.getOwnPropertyDescriptor(Storage.prototype, k)!])) }

async function open({ list, self = { is: 'small', ticketId: 'A', face: 'terminal', isChosen: true, isOnTop: false }, ticket = make('A'), running = ['A', 'B'], meanwhile = () => undefined }: { self?: WindowSelf; ticket?: Ticket; /** What main says of all tickets, when that is not `ticket` and another one. */ list?: () => Promise<Ticket[]>; running?: string[]; /** Between main's answer and the first drawing. */ meanwhile?: () => void } = {}): Promise<void> {
  const base = createPreviewApi({ empty: true })
  const told = {} as Record<string, unknown>
  const take =
    (name: keyof Told) =>
    (cb: unknown): (() => void) => {
      calls.push(`listens for ${name}`)
      told[name] = (...a: unknown[]) => act(() => void (cb as (...a: unknown[]) => void)(...a))
      return () => undefined
    }
  main = told as unknown as Told
  setApi({
    ...base,
    tickets: {
      ...base.tickets,
      list: list ?? (async () => [ticket, make('B')]),
      onChanged: take('ticket'),
      resume: () => new Promise((resolve, reject) => (resume = { resolve, reject })),
      lookAtFolder: async () => ({ is: 'there' })
    },
    events: { read: async () => [], onEvent: take('event') },
    settings: { ...base.settings, read: async () => defaultSettings, onSaved: take('saved') },
    terminal: {
      ...base.terminal,
      write,
      resize,
      lastScreen,
      scrollback: async (id) => {
        calls.push(`output so far of ${id}`)
        return { text: soFar, seq: 3 }
      },
      onData: take('data'),
      running: async () => running,
      onRunningChanged: take('running')
    },
    plans: { ...base.plans, onChanged: take('plan') },
    popouts: { ...base.popouts, ...popouts, self: async () => self, onChoose: take('choose'), onRest: take('rest') },
    system: { ...base.system, onNotices: take('notices') }
  } as TdApi)
  const page = await pageFor(<p>The app itself</p>)
  meanwhile()
  await act(async () => void render(page))
  await act(async () => void vi.advanceTimersByTime(200))
}
const field = (): HTMLTextAreaElement => document.querySelector<HTMLTextAreaElement>('.own-host textarea')!
const terminal = (): FakeTerminal => FakeTerminal.instances.filter((t) => !t.disposed).at(-1)!

beforeEach(() => {
  localStorage.clear()
  calls = []
  observed = []
  vi.clearAllMocks()
  FakeTerminal.instances.length = 0
  FakeTerminal.width = () => 560
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 560 })
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    constructor(cb: () => void) {
      observed.push(cb)
    }
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] })
  useUi.setState(initial, true)
  resetPlans()
  noticeStore.setState(noticeStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  for (const [name, own] of Object.entries(storage)) Object.defineProperty(Storage.prototype, name, own)
  setApi(null)
})

describe('which page a window gets', () => {
  it('the app has its own, a small window its ticket, and one that is going none', async () => {
    await open({ self: { is: 'app' } })
    expect(document.body.textContent).toBe('The app itself')
    cleanup()
    await open({ self: { is: 'none' } })
    expect(document.body.textContent).toBe('')
    cleanup()
    await open()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('A-1Ticket A')
  })
})

describe('an answer in Slack', () => {
  it('has no field here, though the ticket has a thread that waits: it is written in the app', async () => {
    const ts = '1766700010.000100'
    const slack = { channel: 'support', author: 'Robin', channelId: 'C0EXAMPLE1', permalink: 'https://example.slack.com/archives/C0EXAMPLE1/p1766700010000100', threadTs: ts, readAt: 1, messages: [{ ts, author: 'Robin', text: 'Can you look?', mentionsMe: true }] }
    const ticket = { ...make('A'), source: 'slack' as const, slack }
    await open({ list: async () => [ticket] })
    main.ticket(ticket)
    expect(screen.getByRole('heading', { level: 1 })).toBeTruthy()
    expect(document.querySelector('.slack-reply')).toBeNull()
    expect([...document.querySelectorAll('textarea')]).toEqual([field()])
  })
})

describe('a ticket that cannot be shown', () => {
  it.each([
    ['is not in the list, as its file cannot be read', async () => [make('B')]],
    ['cannot be asked for', () => Promise.reject(new Error('EACCES'))]
  ])('that %s: the window says so, and where the chat is', async (_why, list) => {
    await open({ list })
    expect(document.querySelector('.own-window')!.textContent).toBe('This ticket cannot be shown now. Close this window to have it back in the app.')
    // It can be read again.
    main.ticket(make('A'))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('A-1Ticket A')
  })

  it('says nothing of the kind while nobody has answered yet', async () => {
    await open({ list: () => new Promise(() => undefined) })
    expect(document.querySelector('.own-window')!.textContent).toBe('')
  })
})

describe('what the app remembers', () => {
  it('is not touched by a small window, whatever happens in it', async () => {
    const kept = { 'td.columns': '{"selectedId":"A","beside":["B"],"places":["A","B"],"edges":[]}', 'td.fonts': '{"codeFont":"Menlo"}', 'td.tab': 'why', 'td.listWidth': '300' }
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value)
    await open()
    press('a')
    main.event('A', { kind: 'permission-request', at: 2, sessionId: 's-A', tool: 'Bash' } as TdEvent)
    main.saved({ ...defaultSettings, appearance: { ...defaultSettings.appearance, codeFont: 'Menlo', terminalFontSize: 16 } })
    main.running([])
    main.ticket(make('A', { done: true, updatedAt: 9 }))
    act(() => useUi.getState().setTab('graph'))
    expect(useUi.getState().settings?.appearance.terminalFontSize).toBe(16)
    expect({ ...localStorage }).toEqual(kept)
  })
})

describe('a window that is asked to let go while its page is still being drawn', () => {
  it('answers, and nobody is in its terminal, though a press opened it', async () => {
    const list: string[] = []
    await open({ self: { is: 'small', ticketId: 'A', face: 'terminal', isChosen: true, isOnTop: false }, meanwhile: () => (list.push(...calls), main.rest()) })
    // It listened before main had said which window this is.
    expect(list).toEqual(['listens for rest'])
    expect(popouts.rested).toHaveBeenCalledTimes(1)
    press('x')
    expect(write).not.toHaveBeenCalled()
  })
})

describe('the terminal', () => {
  it('listens first and then asks for the output so far, shows each piece once, and tells one size', async () => {
    const written: string[] = []
    const real = FakeTerminal.prototype.write as (this: FakeTerminal, d?: string) => void
    FakeTerminal.prototype.write = ((d: string) => void written.push(d)) as never
    await open()
    FakeTerminal.prototype.write = real as never
    expect(calls.indexOf('listens for data')).toBeGreaterThan(-1)
    expect(calls.indexOf('listens for data')).toBeLessThan(calls.indexOf('output so far of A'))
    expect(calls.filter((c) => c.startsWith('output so far'))).toEqual(['output so far of A'])
    const live = vi.spyOn(terminal(), 'write')
    main.data('A', 'in it already', 3)
    main.data('B', 'of another', 9)
    main.data('A', 'new', 4)
    expect([written, live.mock.calls]).toEqual([['so far'], [['new']]])
    expect(resize.mock.calls).toEqual([['A', 70, 32]])
  })

  it('answers what the session asks now, and not what stands in the output so far, while all that the user does goes through', async () => {
    const read = (FakeTerminal.toRead = [] as Array<() => void>)
    const next = (): void => act(() => read.shift()!())
    try {
      soFar = 'old \x1b[c\x1b[?1004h'
      await open()
      main.data('A', 'new \x1b[c', 4)
      press('a')
      press('ArrowLeft')
      act(() => terminal().paste('b'))
      expect(write.mock.calls.map(([, d]) => d)).toEqual(['a', '\x1b[D', '\x1b[200~b\x1b[201~'])
      write.mockClear()
      // It is filled: the old question is not answered again. Whether somebody is in it is true now, and said once.
      next()
      expect(write.mock.calls).toEqual([['A', '\x1b[I']])
      next()
      expect(write.mock.calls).toEqual([['A', '\x1b[I'], ['A', '\x1b[?1;2c']])
    } finally {
      FakeTerminal.toRead = undefined
      soFar = 'so far'
    }
  })

  it('tells a new size once the window has come to rest, and nothing when it is the same', async () => {
    await open()
    resize.mockClear()
    for (const width of [600, 640, 720]) {
      FakeTerminal.width = () => width
      act(() => observed.forEach((cb) => cb()))
      act(() => void vi.advanceTimersByTime(50))
    }
    expect(resize).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(200))
    act(() => observed.forEach((cb) => cb()))
    act(() => void vi.advanceTimersByTime(200))
    expect(resize.mock.calls).toEqual([['A', 90, 32]])
  })
})

describe('who has the keyboard', () => {
  it('opened by a press: the terminal, and what is typed goes to its session', async () => {
    await open()
    expect(document.activeElement).toBe(field())
    press('a')
    expect(write.mock.calls).toEqual([['A', 'a']])
  })

  it('a key that was down when the window came is typed only when it is pressed anew', async () => {
    await open()
    // The keydown itself was in the app's window.
    for (let i = 0; i < 3; i++) keyDown('Enter', { repeat: true })
    keyUp('Enter')
    expect(write).not.toHaveBeenCalled()
    press('Enter')
    expect(write.mock.calls).toEqual([['A', '\r']])
  })

  it.each(['s', 't'])('⌘%s is typed nowhere, nor the letter alone when ⌘ is let go first', async (key) => {
    await open()
    const letter = { key, code: `Key${key.toUpperCase()}` }
    fireEvent.keyDown(field(), { ...letter, metaKey: true })
    for (let i = 0; i < 3; i++) fireEvent.keyDown(field(), { ...letter, repeat: true })
    expect(write).not.toHaveBeenCalled()
    fireEvent.keyDown(field(), letter)
    expect(write.mock.calls).toEqual([['A', key]])
  })

  it('opened by itself, as after a restart: nobody, until a click or Enter on it, which is not typed', async () => {
    await open({ self: { is: 'small', ticketId: 'A', face: 'terminal', isChosen: false, isOnTop: false } })
    expect(document.activeElement).toBe(document.body)
    act(() => field().focus())
    press('x')
    expect(write).not.toHaveBeenCalled()
    const way = screen.getByRole('group', { name: 'Terminal of A-1. Press Enter to type in it.' })
    expect([way.tabIndex, field().tabIndex]).toEqual([0, -1])
    act(() => way.focus())
    keyDown('Enter')
    keyDown('Enter', { repeat: true })
    keyUp('Enter')
    expect(write).not.toHaveBeenCalled()
    press('b')
    expect(write.mock.calls).toEqual([['A', 'b']])
    expect([way.tabIndex, field().tabIndex]).toEqual([-1, 0])
  })

  it('come to the front by itself: nobody, and main hears so; a click goes in', async () => {
    await open()
    main.rest()
    expect(popouts.rested).toHaveBeenCalledTimes(1)
    for (const key of ['x', 'Enter']) press(key)
    expect(write).not.toHaveBeenCalled()
    mouse(document.querySelector('.own-host .xterm')!)
    press('c')
    expect(write.mock.calls).toEqual([['A', 'c']])
  })

  it('chosen in the app ("Show the window"): its terminal', async () => {
    await open()
    main.rest()
    main.choose()
    press('d')
    expect(write.mock.calls).toEqual([['A', 'd']])
  })
})

describe('the second click of a double click whose first one closed the window over this one', () => {
  const at = (): Element => document.querySelector('.own-host .xterm')!
  const typed = (key: string): number => (press(key), write.mock.calls.length)
  /** Another window lies over this one, and goes with the first click. */
  const wasBehind = (): void => {
    act(() => void window.dispatchEvent(new Event('blur')))
    main.rest()
  }

  it('chooses nothing here, also when somebody has clicked into this terminal before', async () => {
    await open()
    wasBehind()
    mouse(at(), 2)
    expect(typed('q')).toBe(0)
    mouse(at())
    expect(typed('a')).toBe(1)
    wasBehind()
    mouse(at(), 2)
    expect(typed('r')).toBe(1)
  })

  it('and presses no button that stands there now', async () => {
    await open({ running: [] })
    wasBehind()
    mouse(screen.getByRole('button', { name: 'Resume' }), 2)
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
  })

  it('one within the terminal is left alone: it marks a word', async () => {
    await open()
    mouse(at())
    const heard = vi.fn()
    at().addEventListener('mousedown', heard)
    mouse(at(), 2)
    expect(heard).toHaveBeenCalledTimes(1)
  })
})

describe('a session that is over', () => {
  it('shows Resume, and the press was meant for its terminal once that is up', async () => {
    await open({ self: { is: 'small', ticketId: 'A', face: 'terminal', isChosen: false, isOnTop: false }, running: [] })
    mouse(screen.getByRole('button', { name: 'Resume' }))
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
    resize.mockClear()
    main.running(['A'])
    await act(async () => resume.resolve(make('A', { updatedAt: 2 })))
    main.data('A', 'hi', 4)
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
    // The new process has the first size.
    expect(resize.mock.calls).toEqual([['A', 70, 32]])
    press('e')
    expect(write.mock.calls).toEqual([['A', 'e']])
  })

  it('starts by no Enter that was down when the window came: "Show the window" was pressed with it, and Resume has the keyboard', async () => {
    await open({ running: [] })
    const isStarting = (): boolean => screen.queryByText('Starting Claude Code') !== null
    expect(document.activeElement?.textContent).toBe('Resume')
    for (let i = 0; i < 3; i++) keyDown('Enter', { repeat: true })
    keyUp('Enter')
    expect(isStarting()).toBe(false)
    press('Enter')
    expect(isStarting()).toBe(true)
    await act(async () => resume.reject(new Error('Claude Code ended at once.')))
    for (const name of ['Try again', 'Open the page in the app', 'Dismiss']) {
      const button = within(document.querySelector<HTMLElement>('.term-problem')!).getByRole('button', { name })
      act(() => button.focus())
      keyDown('Enter', { repeat: true })
      keyUp('Enter')
      expect([button.isConnected, isStarting(), popouts.openPage.mock.calls.length], name).toEqual([true, false, 0])
    }
  })

  it('of a ticket that is done says so', async () => {
    await open({ ticket: make('A', { done: true }), running: [] })
    expect(screen.getByText('This ticket is done')).toBeTruthy()
    expect(screen.getByText('Done')).toBeTruthy()
  })

  it('whose folder is gone leads to the app, and makes nothing again here', async () => {
    await open({ running: [] })
    mouse(screen.getByRole('button', { name: 'Resume' }))
    await act(async () => resume.reject(new Error(`${FOLDER_GONE}: /w/A`)))
    expect(screen.getByRole('alert').textContent).toContain('Its folder is gone or not complete')
    expect(screen.queryByRole('button', { name: /Restore|Start again/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'See it in the app' }))
    expect(popouts.openPage.mock.calls).toEqual([['folder']])
  })

  it('that does not come up says why, and can be tried again', async () => {
    await open({ running: [] })
    mouse(screen.getByRole('button', { name: 'Resume' }))
    await act(async () => resume.reject(new Error('Claude Code ended at once.')))
    expect(screen.getByRole('region', { name: 'Reason' }).textContent).toBe('Claude Code ended at once.')
    mouse(screen.getByRole('button', { name: 'Try again' }))
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
  })
})

describe('a session that ends in the second screen', () => {
  /** What stands on its screen now. */
  const draw = (...lines: string[]): void => {
    terminal().buffer.active = { type: 'alternate', length: lines.length, getLine: (i) => ({ translateToString: () => lines[i]! }) }
  }
  it('gives main its lines while the window is there, and again when more of it comes late', async () => {
    await open()
    draw('', 'Fixed the retry.', '  It waits.', '', '')
    main.data('A', 'x', 4)
    expect(lastScreen).not.toHaveBeenCalled()
    main.running(['B'])
    expect(lastScreen.mock.calls).toEqual([['A', ['Fixed the retry.', '  It waits.']]])
    draw('Fixed the retry.', 'Bye')
    main.data('A', 'y', 5)
    expect(lastScreen.mock.lastCall).toEqual(['A', ['Fixed the retry.', 'Bye']])
    // The next session is another one.
    main.running(['A', 'B'])
    main.data('A', 'z', 6)
    expect(lastScreen).toHaveBeenCalledTimes(2)
  })

  it('gives 200 lines at most, the last ones, and nothing of an empty screen', async () => {
    await open()
    draw('', '  ')
    main.running([])
    expect(lastScreen).not.toHaveBeenCalled()
    main.running(['A'])
    draw(...Array.from({ length: 250 }, (_, i) => `line ${i}`))
    main.running([])
    expect(lastScreen.mock.lastCall![1]).toHaveLength(200)
    expect(lastScreen.mock.lastCall![1].at(-1)).toBe('line 249')
  })

  it('gives nothing of a first screen, which main has, nor of a session that ended before this page was there', async () => {
    await open()
    main.running([])
    expect(lastScreen).not.toHaveBeenCalled()
    cleanup()
    await open({ running: [] })
    draw('* spin')
    main.running(['B'])
    main.data('A', 'x', 4)
    expect(lastScreen).not.toHaveBeenCalled()
  })
})

describe('the two lines', () => {
  it.each(['terminal', 'ticket'] as const)('have "Attach" over the terminal, of the %s face, for this ticket', async (face) => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click')
    await open({ self: { is: 'small', ticketId: 'A', face, isChosen: true, isOnTop: false } })
    fireEvent.click(screen.getByRole('button', { name: 'Attach' }))
    expect(click).toHaveBeenCalledOnce()
    click.mockRestore()
  })

  it('say what it is and does, and lead to the page and back into the app', async () => {
    await open({ ticket: make('A', { model: 'opus' }) })
    main.event('A', { kind: 'tool-start', at: 2, sessionId: 's-A', toolUseId: 't', tool: 'Bash', input: { command: 'npm test' } } as TdEvent)
    act(() => flushEvents())
    expect(document.querySelector('.own-state')!.textContent).toMatch(/^Working · .*npm test.*OpusAttach$/)
    fireEvent.click(screen.getByRole('button', { name: 'Open the page in the app' }))
    fireEvent.click(screen.getByRole('button', { name: 'Bring it back into the app' }))
    expect([popouts.openPage.mock.calls, popouts.bringBack.mock.calls]).toEqual([[[]], [['A']]])
  })

  it('have a pin, off or as it was left, that says whether it is on', async () => {
    await open()
    const pin = (): HTMLElement => screen.getByRole('button', { name: 'Keep on top of other windows' })
    expect(pin().getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(pin())
    expect([pin().getAttribute('aria-pressed'), popouts.setOnTop.mock.calls]).toEqual(['true', [[true]]])
    cleanup()
    await open({ self: { is: 'small', ticketId: 'A', face: 'terminal', isChosen: false, isOnTop: true } })
    fireEvent.click(pin())
    expect(popouts.setOnTop.mock.calls).toEqual([[true], [false]])
  })

  it('name a plan that waits, which is read in the app, and approve nothing', async () => {
    await open()
    const plan: TicketPlan = { ticketId: 'A', id: 'p', version: 1, at: 1, text: '1. One\n2. Two', state: 'open', comments: [] }
    main.plan(plan)
    main.plan({ ...plan, ticketId: 'B' })
    expect(screen.getByText('Claude has a plan for you')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Approve|Send/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Read it in the app' }))
    expect(popouts.openPage.mock.calls).toEqual([['plan']])
    main.plan({ ...plan, state: 'closed' })
    expect(screen.queryByText('Claude has a plan for you')).toBeNull()
  })
})

describe('a window that lies wholly behind others', () => {
  it('tells main, which hears of it from nobody else', async () => {
    await open()
    expect(popouts.covered.mock.lastCall).toEqual([false])
    const state = vi.spyOn(document, 'visibilityState', 'get')
    for (const [is, isCovered] of [['hidden', true], ['visible', false]] as const) {
      state.mockReturnValue(is)
      document.dispatchEvent(new Event('visibilitychange'))
      expect(popouts.covered.mock.lastCall).toEqual([isCovered])
    }
    state.mockRestore()
  })
})

describe('news', () => {
  it('of its ticket glows, and counts as seen once somebody is at this window', async () => {
    await open()
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(false)
    main.notices([{ ticketId: 'B', kind: 'needs-you' }], true)
    expect(document.querySelector('.own-ring')!.className).not.toMatch(/is-glowing/)
    main.notices([{ ticketId: 'A', kind: 'needs-you' }], true)
    expect(document.querySelector('.own-ring')!.className).toMatch(/is-glowing.* is-needs-you/)
    expect(popouts.seen).not.toHaveBeenCalled()
    hasFocus.mockReturnValue(true)
    act(() => void window.dispatchEvent(new Event('focus')))
    expect(popouts.seen).toHaveBeenCalledTimes(1)
    main.notices([{ ticketId: 'A', kind: 'finished' }], true)
    expect(popouts.seen).toHaveBeenCalledTimes(2)
    hasFocus.mockRestore()
  })

  it('of Slack does not count as seen when it comes: its words do not stand here', async () => {
    await open()
    const hasFocus = vi.spyOn(document, 'hasFocus').mockReturnValue(true)
    main.notices([{ ticketId: 'A', kind: 'new', from: 'Ann' }], true)
    expect(popouts.seen).not.toHaveBeenCalled()
    main.notices([{ ticketId: 'A', kind: 'finished' }], true)
    expect(popouts.seen).toHaveBeenCalledTimes(1)
    hasFocus.mockRestore()
  })
})
