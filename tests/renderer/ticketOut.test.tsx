// The app's own window while all of a ticket is in a window of its own: its place there, the ways out and back, and where presses lead.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Notice } from '@shared/alerts'
import type { AppPart, TdApi } from '@shared/ipc'
import type { PullResult } from '@shared/pulls'
import { defaultSettings, type Appearance } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { resetPlans } from '../../src/renderer/src/dashboard/planStore'
import { chooseSource, pullStore, readPull, resetPulls } from '../../src/renderer/src/dashboard/changes/pullStore'
import { resetReplies } from '../../src/renderer/src/dashboard/replyStore'
import { resetSide } from '../../src/renderer/src/dashboard/why/sideStore'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { pageFor } from '../../src/renderer/src/popout/pageFor'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { resetQuestions } from '../../src/renderer/src/questions/questionsStore'
import { flushEvents, queueEvent, useUi } from '../../src/renderer/src/store'
import { FakeTerminal } from './fakeXterm'
import { mouse, press } from './input'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const initial = useUi.getState()
const make = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...more })
const LIST = [make('A'), make('B'), make('C'), make('N', { sessionId: undefined, description: 'The words of N.' })]
const write = vi.fn<(id: string, d: string) => void>()
const popouts = { open: vi.fn<TdApi['popouts']['open']>(async () => ({ ok: true })), openTicket: vi.fn<TdApi['popouts']['openTicket']>(async () => ({ ok: true })), show: vi.fn(), bringBack: vi.fn() }
let main: {
  running(ids: string[]): void
  out(ids: string[], whole?: string[]): void
  seen(id: string, isWhole: boolean): void
  select(id: string, opts?: { terminal?: boolean; part?: AppPart }): void
  notices(batch: Notice[], inFront: boolean): void
}
const ui = () => useUi.getState()
const all = (selector: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(selector)]
const one = (selector: string): HTMLElement => all(selector)[0] ?? (() => { throw new Error(`no ${selector}`) })()
const row = (id: string): HTMLElement => one(`[data-row-id="${id}"] .ticket-main`)
const place = (): HTMLElement | undefined => all('.ticket-out')[0]
const terminals = (): FakeTerminal[] => FakeTerminal.instances.filter((t) => !t.disposed)

async function open(appearance: Partial<Appearance> = {}, over: (base: TdApi) => Partial<TdApi> = () => ({})): Promise<void> {
  const base = createPreviewApi({ empty: true })
  const told = {} as typeof main
  const take = <K extends keyof typeof main>(name: K) => (cb: (typeof main)[K]): (() => void) => {
    // Two parts of the app hear where the tickets are.
    const before = told[name] as ((...a: never[]) => void) | undefined
    told[name] = ((...a: never[]) => act(() => (before?.(...a), (cb as (...a: never[]) => void)(...a)))) as (typeof main)[K]
    return () => undefined
  }
  main = told
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => LIST },
    events: { read: async () => [], onEvent: () => () => undefined },
    settings: { ...base.settings, read: async () => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, ...appearance }, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: 99 } }), notices: async () => [] },
    terminal: { ...base.terminal, write, scrollback: async () => ({ text: '', seq: 0 }), onData: () => () => undefined, running: async () => ['A', 'B', 'C'], onRunningChanged: take('running') },
    popouts: { ...base.popouts, ...popouts, onChanged: take('out'), onSeen: take('seen') },
    system: { ...base.system, onSelectTicket: take('select'), onNotices: take('notices') },
    ...over(base)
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
  resetSide()
  resetReplies()
  resetPulls()
  resetQuestions()
  noticeStore.setState(noticeStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the way out', () => {
  it.each([['A', 'one that runs'], ['N', 'one that was never started']])('a button in the header of %s, %s', async (id) => {
    await open()
    mouse(row(id))
    mouse(screen.getByRole('button', { name: `Open ${id}-1 in its own window` }))
    expect(popouts.openTicket.mock.calls).toEqual([[id]])
  })

  it('the menu of a row, and that of a column', async () => {
    await open()
    fireEvent.contextMenu(row('N'))
    mouse(screen.getByRole('menuitem', { name: 'Open the ticket in its own window' }))
    mouse(row('A'))
    act(() => ui().openBeside('B'))
    fireEvent.contextMenu(one('.column[data-ticket="B"] .column-head'))
    expect(screen.getAllByRole('menuitem').map((b) => b.textContent)).toEqual(['Open the page', 'Open the terminal in its own window', 'Open the ticket in its own window'])
    mouse(screen.getByRole('menuitem', { name: 'Open the ticket in its own window' }))
    expect(popouts.openTicket.mock.calls).toEqual([['N'], ['B']])
  })

  it('is greyed when three others are out, and stays when it is the terminal of this very ticket that is out', async () => {
    await open()
    mouse(row('A'))
    const button = (): HTMLButtonElement => screen.getByRole('button', { name: 'Open A-1 in its own window' })
    main.out(['B', 'C', 'X'])
    expect([button().disabled, button().title]).toEqual([true, 'Three are out already'])
    main.out(['A', 'B', 'C'])
    expect(button().disabled).toBe(false)
  })

  it('a second click of a double click opens nothing more', async () => {
    await open()
    mouse(row('A'))
    fireEvent.click(screen.getByRole('button', { name: 'Open A-1 in its own window' }), { detail: 2 })
    expect(popouts.openTicket).not.toHaveBeenCalled()
  })
})

describe('its place in the app', () => {
  it.each(['dashboard-first', 'side-by-side', 'flip'] as const)('%s: says where the ticket is, with two buttons, and nothing of its page or terminal', async (layout) => {
    await open({ layout })
    mouse(row('A'))
    act(() => ui().showTerminal())
    main.out(['A'], ['A'])
    expect(place()?.textContent).toContain('A-1 is in its own window')
    expect([all('.t-head').length, all('[role="tab"]').length, all('.out-line').length, terminals().length]).toEqual([0, 0, 0, 0])
    expect(one('.main').hasAttribute('inert')).toBe(false)
    mouse(within(place()!).getByRole('button', { name: 'Show the window' }))
    mouse(within(place()!).getByRole('button', { name: 'Bring it back' }))
    expect([popouts.show.mock.calls, popouts.bringBack.mock.calls]).toEqual([[['A', {}]], [['A']]])
    // The keyboard is not left in what is gone, nor in a terminal.
    press('x')
    expect(write).not.toHaveBeenCalled()
    main.out([])
    expect([place(), all('.t-head').length]).toEqual([undefined, 1])
  })

  it('has the keyboard when the button that was pressed went with the page', async () => {
    await open()
    mouse(row('A'))
    act(() => screen.getByRole('button', { name: 'Open A-1 in its own window' }).focus())
    main.out(['A'], ['A'])
    expect(document.activeElement).toBe(place())
  })

  it('a column of it closes, and another ticket is as it was', async () => {
    await open()
    mouse(row('A'))
    act(() => ui().openBeside('B'))
    main.out(['B'], ['B'])
    expect(all('.column').map((c) => c.dataset['ticket'])).toEqual([])
    expect([ui().selectedId, all('.t-head').length + all('.term-pane').length > 0]).toEqual(['A', true])
  })

  it('the terminal alone that grows, and shrinks again, changes what stands here', async () => {
    await open()
    mouse(row('A'))
    main.out(['A'])
    expect([all('.out-line').length, all('.t-head').length, place()]).toEqual([1, 1, undefined])
    main.out(['A'], ['A'])
    expect([all('.out-line').length, all('.t-head').length, place() !== undefined]).toEqual([0, 0, true])
    main.out(['A'], [])
    expect([all('.out-line').length, all('.t-head').length, place()]).toEqual([1, 1, undefined])
  })

  it('the terminal of a session that has ended stays here, as what is on its screen is nowhere else, until another session runs there', async () => {
    await open()
    mouse(row('A'))
    act(() => ui().showTerminal())
    const [term] = terminals()
    main.running(['B', 'C'])
    main.out(['A'], ['A'])
    expect(terminals()).toEqual([term])
    main.out([])
    expect(terminals()).toEqual([term])
    main.out(['A'], ['A'])
    main.running(['A', 'B', 'C'])
    expect(terminals()).toEqual([])
  })
})

describe('where a press leads', () => {
  it('to Settings, and to what a thread needs first', async () => {
    await open()
    main.out(['A'], ['A'])
    main.select('A', { part: 'thread' })
    expect(place()?.textContent).toContain('To give a thread a ticket of its own, bring this ticket back first.')
    mouse(row('B'))
    mouse(row('A'))
    expect(place()?.textContent).not.toContain('To give a thread')
    main.select('A', { part: 'settings' })
    expect(ui().view).toBe('settings')
  })

  it('"Read the plan" of a question goes to the window that has the page, and "Open the terminal" into its terminal', async () => {
    const asked = { kind: 'permission-request', at: 2, sessionId: 's-A', tool: 'ExitPlanMode', input: '{}' }
    await open({}, () => ({ events: { read: async (id) => (id === 'A' ? ([{ kind: 'session-launched', at: 1, sessionId: 's-A', mode: 'new' }, asked] as never) : []), onEvent: () => () => undefined } }))
    main.out(['A'], ['A'])
    act(() => ui().setView('questions'))
    mouse(screen.getByRole('button', { name: 'Read the plan' }))
    expect(popouts.show.mock.calls).toEqual([['A', { part: 'plan' }]])
    act(() => ui().setView('questions'))
    mouse(screen.getByRole('button', { name: 'Open the terminal' }))
    expect(popouts.show.mock.calls.at(-1)).toEqual(['A'])
  })
})

describe('a start in its own window', () => {
  it('one that was pressed here and fails once the ticket is out is said there alone', async () => {
    let fail: (err: Error) => void = () => undefined
    const resume = vi.fn(() => new Promise<Ticket>((_resolve, reject) => void (fail = reject)))
    await open({}, (base) => ({ tickets: { ...base.tickets, list: async () => LIST, resume } }))
    main.running([])
    mouse(row('A'))
    mouse(screen.getAllByRole('button', { name: 'Resume' })[0]!)
    expect(resume).toHaveBeenCalledTimes(1)
    main.out(['A'], ['A'])
    await act(async () => fail(new Error('Setup command failed')))
    expect([ui().startProblem, ui().startingSince, document.body.textContent?.includes('Setup command failed')]).toEqual([{}, {}, false])
  })

  it('is on its way here too once the page is back, and Start is off', async () => {
    let starting: (id: string, since: number | null) => void = () => undefined
    await open({}, (base) => ({ tickets: { ...base.tickets, list: async () => LIST, starting: async () => ({}), onStarting: (cb) => ((starting = (...a) => act(() => cb(...a))), () => undefined) } }))
    mouse(row('N'))
    main.out(['N'], ['N'])
    starting('N', Date.now())
    main.out([], [])
    const start = (): HTMLButtonElement => screen.getByRole('button', { name: 'Start' })
    expect([start().disabled, document.body.textContent?.includes('Starting Claude Code')]).toEqual([true, true])
    starting('N', null)
    expect(start().disabled).toBe(false)
  })
})

describe('"Leave out" in the menu of its row', () => {
  const direct = (id: string, at: string): Ticket => make(id, { source: 'slack', sessionId: undefined, slack: { channel: 'Direct message', author: 'Robin', channelId: 'D0EXAMPLE1', permalink: `https://example.slack.com/archives/D0EXAMPLE1/p${at.replace('.', '')}`, threadTs: at, readAt: 1, messages: [{ ts: at, author: 'Robin', text: 'Hello' }] } })

  it('does what it says while the ticket is in its own window; one whose start is on its way there stays, as it is work', async () => {
    const list = [direct('A', '1766700010.000100'), { ...direct('B', '1766700020.000100'), ownThread: '1766700020.000100' }]
    let starting: (id: string, since: number | null) => void = () => undefined
    const markDone = vi.fn(async (id: string) => ({ ...list.find((t) => t.id === id)!, done: true, updatedAt: 9 }))
    const patch = vi.fn(async (p: object) => ({ ...defaultSettings, onboarding: { tourSeen: 99 }, ...p }) as never)
    await open({}, (base) => ({ tickets: { ...base.tickets, list: async () => list, markDone, starting: async () => ({}), onStarting: (cb) => ((starting = (...a) => act(() => cb(...a))), () => undefined) }, settings: { ...base.settings, read: async () => ({ ...defaultSettings, onboarding: { tourSeen: 99 } }), notices: async () => [], patch } }))
    main.running([])
    mouse(row('A'))
    main.out(['A', 'B'], ['A', 'B'])
    starting('B', Date.now())
    act(() => void fireEvent.contextMenu(row('A')))
    const item = screen.getByRole('menuitem', { name: /^Leave out messages from Robin/ })
    expect(item.textContent).toContain('A-1 goes to Done.')
    await act(async () => void fireEvent.click(item, { detail: 1 }))
    await act(async () => undefined)
    expect(patch).toHaveBeenCalledWith({ leftOutChats: [{ channelId: 'D0EXAMPLE1', name: 'Robin' }] })
    expect(markDone.mock.calls).toEqual([['A', true]])
    expect([ui().tickets['A']?.done, place()?.textContent?.includes('A-1 is in its own window')]).toEqual([true, true])
  })
})

describe('⌘⇧N, and a banner of Claude', () => {
  it('go to the window that has the ticket', async () => {
    await open()
    mouse(row('A'))
    main.out(['A'], ['A'])
    mouse(row('B'))
    act(() => (queueEvent('A', { kind: 'permission-request', at: 5, sessionId: 's-A', tool: 'Bash' } as never), flushEvents()))
    const isMac = /Mac/.test(navigator.platform || navigator.userAgent)
    act(() => void fireEvent.keyDown(document.body, { key: 'N', code: 'KeyN', shiftKey: true, ...(isMac ? { metaKey: true } : { ctrlKey: true }) }))
    expect([popouts.show.mock.calls, ui().selectedId, place() !== null]).toEqual([[['A']], 'A', true])
    main.select('A', { terminal: true })
    expect(popouts.show.mock.calls).toEqual([['A'], ['A']])
  })
})

describe('a start that failed', () => {
  it('there is said there, and not once more here', async () => {
    let failed: (id: string, problem: { message: string }) => void = () => undefined
    await open({}, (base) => ({ tickets: { ...base.tickets, list: async () => LIST, onStartFailed: (cb) => ((failed = (...a) => act(() => cb(...a))), () => undefined) } }))
    mouse(row('A'))
    main.out(['A'], ['A'])
    failed('A', { message: 'Claude Code ended at once.' })
    expect([ui().startProblem, screen.queryByText(/couldn't resume/)]).toEqual([{}, null])
    main.out([])
    failed('A', { message: 'Claude Code ended at once.' })
    expect(Object.keys(ui().startProblem)).toEqual(['A'])
  })
})

describe('what was read for its page', () => {
  it('is read anew when the page is back, as another one can have been read there: the pull request', async () => {
    const URL = 'https://github.com/demo/shop/pull/12'
    const pull = vi.fn(async (): Promise<PullResult> => ({ ok: true, pull: { on: URL, name: 'demo/shop #12', title: 'Pull 12', body: '', state: 'open', author: 'demo-user', base: 'main', head: 'day', commit: 'c'.repeat(40), files: [] } }))
    await open({}, (base) => ({ diff: { ...base.diff, pull } }))
    mouse(row('A'))
    await act(() => readPull('A', URL))
    await act(() => readPull('B', URL))
    pull.mockClear()
    main.out(['A'], ['A'])
    expect([Object.keys(pullStore.getState().read), pullStore.getState().again]).toEqual([['B'], { A: URL }])
    main.out([], [])
    act(() => chooseSource('A', 'pull'))
    mouse(screen.getByRole('tab', { name: /Changes/ }))
    await act(async () => undefined)
    expect(pull.mock.calls.map((c) => (c as unknown[]).slice(0, 2))).toEqual([['A', URL]])
    expect(pullStore.getState().again).toEqual({})
  })
})

describe('the dot of a message that nobody has seen', () => {
  const dots = (): string[] => Object.keys(noticeStore.getState().unread)

  it('stays while its place alone is here, and the row glows: the page with its words is in the other window', async () => {
    await open()
    mouse(row('A'))
    main.out(['A'], ['A'])
    main.notices([{ ticketId: 'A', kind: 'new' }], true)
    expect([dots(), 'A' in noticeStore.getState().glowing]).toEqual([['A'], true])
    main.notices([], true)
    act(() => void window.dispatchEvent(new Event('focus')))
    expect(dots()).toEqual(['A'])
    mouse(row('B'))
    mouse(row('A'))
    expect(dots()).toEqual(['A'])
  })

  it('stays when it came while he was away, until he sees the page: there, or here once it is back', async () => {
    await open()
    mouse(row('A'))
    main.out(['A'], ['A'])
    main.notices([{ ticketId: 'A', kind: 'new' }], false)
    main.notices([], true)
    expect(dots()).toEqual(['A'])
    main.out([], [])
    act(() => void vi.advanceTimersByTime(50))
    expect(dots()).toEqual([])
    main.out(['A'], ['A'])
    main.notices([{ ticketId: 'A', kind: 'new' }], true)
    main.seen('A', true)
    expect(dots()).toEqual([])
  })

  it('goes as before where the terminal alone is out, as the page is here', async () => {
    await open()
    mouse(row('A'))
    main.out(['A'], [])
    main.notices([{ ticketId: 'A', kind: 'new' }], true)
    expect(dots()).toEqual([])
  })
})

describe('what is news', () => {
  it('a message that was looked at there takes the dot off here; with the terminal alone it stays', async () => {
    await open()
    main.notices([{ ticketId: 'A', kind: 'new' }, { ticketId: 'B', kind: 'new' }], false)
    expect(Object.keys(noticeStore.getState().unread).toSorted()).toEqual(['A', 'B'])
    main.seen('A', true)
    main.seen('B', false)
    expect(Object.keys(noticeStore.getState().unread)).toEqual(['B'])
  })
})
