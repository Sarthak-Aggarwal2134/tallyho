// Terminals of sessions that have ended are let go once they are out of sight, and made again from what main has kept.
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { act, cleanup, render, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultAppearance, defaultSettings } from '@shared/settings'
import type { TdApi } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'
import { getApi, setApi } from '../../src/renderer/src/api'
import { useUi } from '../../src/renderer/src/store'
import { useLetGo, type Kept } from '../../src/renderer/src/terminal/letGo'
import { TerminalDrawer } from '../../src/renderer/src/terminal/TerminalDrawer'
import { FakeTerminal } from './fakeXterm'
import { fakeMemory } from './memoryFake'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const MINUTE = 60_000
const make = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: id, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...more })
const ui = () => useUi.getState()

/** What main does: it keeps each session's output, counts it, and tells the window. */
const main = { kept: {} as Record<string, string>, seqs: {} as Record<string, number>, tell: (() => undefined) as (id: string, d: string, seq: number) => void }
const output = (id: string, d: string): void => {
  main.kept[id] = (main.kept[id] ?? '') + d
  main.seqs[id] = (main.seqs[id] ?? 0) + 1
  act(() => main.tell(id, d, main.seqs[id]!))
}
let answer: Array<() => void> | null = null
const write = vi.fn()

/** The ids of the terminals that are in the page, by its elements. */
const there = (): string[] => [...document.querySelectorAll<HTMLElement>('.term-pane')].map((el) => el.dataset['ticket']!).sort()
const terminal = (id: string): FakeTerminal => FakeTerminal.instances.findLast((t) => t.el?.dataset['ticket'] === id && !t.disposed)!
const select = async (id: string | null): Promise<void> => act(async () => ui().select(id))
const running = async (...ids: string[]): Promise<void> => act(async () => ui().setRunning(ids))
const pass = async (ms: number): Promise<void> => act(async () => void vi.advanceTimersByTime(ms))

async function open(ids: string[], alive = ids, more: Partial<ReturnType<typeof ui>> = {}): Promise<void> {
  useUi.setState({ tickets: Object.fromEntries(ids.map((id) => [id, make(id)])), selectedId: ids[0]!, running: alive, room: 3, settings: defaultSettings, ...more })
  await act(async () => void render(<TerminalDrawer />))
}
/** Each was looked at once, and the first one is at hand again. */
async function lookAt(ids: string[]): Promise<void> {
  for (const id of [...ids, ids[0]!]) await select(id)
}

beforeEach(() => {
  localStorage.clear()
  FakeTerminal.instances.length = 0
  Object.assign(main, { kept: {}, seqs: {} })
  answer = null
  write.mockClear()
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  setApi({
    memory: fakeMemory(),
    terminal: {
      write,
      resize: () => undefined,
      onDisk: () => false,
      scrollback: (id: string) => {
        const now = { text: main.kept[id] ?? '', seq: main.seqs[id] ?? 0 }
        return answer === null ? Promise.resolve(now) : new Promise((done) => answer!.push(() => done(now)))
      },
      onData: (cb: typeof main.tell) => ((main.tell = cb), () => undefined)
    }
  } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  setApi(null)
})

describe('a terminal is let go', () => {
  it('a minute after its session has ended, when it is out of sight', async () => {
    await open(['A', 'B'])
    await lookAt(['A', 'B'])
    const old = terminal('B')
    await running('A')
    await pass(MINUTE - 1)
    expect(there()).toEqual(['A', 'B'])
    await pass(1)
    expect([there(), old.disposed]).toEqual([['A'], true])
  })
  it('when it goes out of sight later than that', async () => {
    await open(['A', 'B'])
    await lookAt(['A', 'B'])
    await running('B')
    await pass(2 * MINUTE)
    expect(there()).toEqual(['A', 'B'])
    await select('B')
    expect(there()).toEqual(['B'])
  })
  it('also when its ticket is done, or went into another one', async () => {
    await open(['A', 'B', 'C'])
    await lookAt(['A', 'B', 'C'])
    await act(async () => {
      ui().upsertTicket(make('B', { done: true, updatedAt: 2 }))
      ui().upsertTicket(make('C', { mergedInto: 'A', updatedAt: 2 }))
    })
    await running('A')
    await pass(MINUTE)
    expect(there()).toEqual(['A'])
  })
  it('when its column closes, also behind Settings', async () => {
    for (const view of ['dashboard', 'settings'] as const) {
      await open(['A', 'B', 'C'], ['A'])
      await act(async () => ui().openBeside('B'))
      await act(async () => ui().setView(view))
      expect(there()).toEqual(['A', 'B'])
      await act(async () => ui().closeColumn('B'))
      expect(there(), view).toEqual(['A'])
      cleanup()
    }
  })
  it('40 sessions that have ended leave no more than those in sight', async () => {
    const ids = Array.from({ length: 40 }, (_, i) => `T${i}`)
    await open(ids)
    await lookAt(ids)
    await act(async () => ui().openBeside('T1'))
    await running()
    expect(there()).toHaveLength(40)
    await pass(MINUTE)
    expect(there()).toEqual(['T0', 'T1'])
    expect(FakeTerminal.instances.filter((t) => !t.disposed)).toHaveLength(2)
    // Nor do they gather again when each is looked at once more.
    await lookAt(ids)
    expect(there().length).toBeLessThanOrEqual(2)
  })
  it('and nothing keeps it: not the page, not the list of terminals, not an answer of main that is still to come', async () => {
    setFlagsFromString('--expose-gc')
    const gc = runInNewContext('gc') as () => void
    await open(['A', 'B', 'C'])
    await lookAt(['A', 'B', 'C'])
    const held = ['A', 'B', 'C'].map((id) => [new WeakRef(terminal(id)), new WeakRef(terminal(id).el!)] as const)
    await running('A')
    await pass(MINUTE)
    // What the test's own fake keeps.
    FakeTerminal.instances.length = 0
    vi.useRealTimers()
    for (let i = 0; i < 5; i++) {
      await new Promise((done) => setTimeout(done, 5))
      gc()
    }
    // The one that stays says that the question can tell the two apart.
    expect(held.map((refs) => refs.map((ref) => ref.deref() !== undefined))).toEqual([[true, true], [false, false], [false, false]])
  })
  it('and hears of nothing any more: output, a font, a theme, or what main had kept', async () => {
    await open(['A', 'B'], ['A'])
    output('B', 'early')
    answer = []
    await select('B')
    const old = terminal('B')
    await select('A')
    expect(old.disposed).toBe(true)
    const options = { ...old.options }
    output('B', 'late')
    await act(async () => answer!.forEach((go) => go()))
    await act(async () => ui().setSettings({ ...defaultSettings, appearance: { ...defaultAppearance, themeMode: 'light', terminalFontSize: 18 } }))
    expect([old.written, old.options]).toEqual(['', options])
  })
})

describe('a terminal stays', () => {
  it('while its session runs, out of sight too, with a done ticket too, as long as it may be', async () => {
    await open(['A', 'B', 'C'])
    await lookAt(['A', 'B', 'C'])
    const [b, c] = [terminal('B'), terminal('C')]
    await act(async () => ui().upsertTicket(make('C', { done: true, updatedAt: 2 })))
    await pass(60 * MINUTE)
    await select('B')
    await select('C')
    expect([terminal('B'), terminal('C')]).toEqual([b, c])
    expect(FakeTerminal.instances).toHaveLength(3)
  })
  it('while nobody knows yet which sessions run', async () => {
    await open(['A', 'B'], ['A', 'B'], { running: null })
    await lookAt(['A', 'B'])
    await pass(2 * MINUTE)
    expect(there()).toEqual(['A', 'B'])
  })
  it('when its session comes back within the minute, and the minute begins anew with the next end', async () => {
    await open(['A', 'B'])
    await lookAt(['A', 'B'])
    const old = terminal('B')
    await running('A')
    await pass(MINUTE - 10)
    await running('A', 'B')
    await pass(5)
    expect(terminal('B')).toBe(old)
    await running('A')
    await pass(MINUTE - 1)
    expect(terminal('B')).toBe(old)
    await pass(1)
    expect(there()).toEqual(['A'])
  })
  it('while a Resume is on its way', async () => {
    await open(['A', 'B'])
    await lookAt(['A', 'B'])
    await running('A')
    await act(async () => ui().markStarting('B'))
    await pass(2 * MINUTE)
    expect(there()).toEqual(['A', 'B'])
    // It came to nothing.
    await act(async () => ui().setStartProblem('B', { message: 'No.' }))
    expect(there()).toEqual(['A'])
  })
  it('while something is marked in it', async () => {
    await open(['A', 'B', 'C'])
    await lookAt(['A', 'B', 'C'])
    terminal('B').selection = 'words'
    await running('A', 'C')
    await pass(2 * MINUTE)
    expect(there()).toEqual(['A', 'B', 'C'])
    await select('B')
    terminal('B').selection = ''
    await select('A')
    expect(there()).toEqual(['A', 'C'])
  })
  it('when its session ended in the second screen: what is on it may be nowhere else', async () => {
    await open(['A', 'B', 'C'])
    await lookAt(['A', 'B', 'C'])
    terminal('B').buffer.active.type = 'alternate'
    await running('A')
    await pass(2 * MINUTE)
    expect(there()).toEqual(['A', 'B'])
    // Claude Code left it at its end, as it does when it quits by itself.
    terminal('B').buffer.active.type = 'normal'
    await select('C')
    await select('A')
    expect(there()).toEqual(['A'])
  })
  it('in a column, also one that waits: behind Settings, behind the page, behind the watcher, and in a narrow window', async () => {
    await open(['A', 'B', 'C'], [])
    await act(async () => ui().openBeside('B'))
    await act(async () => ui().openBeside('C'))
    const all = [terminal('A'), terminal('B'), terminal('C')]
    for (const [away, back] of [
      [() => ui().setView('settings'), () => ui().setView('dashboard')],
      [() => ui().setPageOpen(true), () => ui().setPageOpen(false)],
      [() => ui().setRoom(1), () => ui().setRoom(3)],
      [() => ui().select(null), () => ui().setPageOpen(false)]
    ] as const) {
      await act(async () => away())
      await pass(2 * MINUTE)
      await act(async () => back())
      expect([terminal('A'), terminal('B'), terminal('C')]).toEqual(all)
    }
  })
  it('of the ticket at hand when it is folded, or behind the other face of Flip', async () => {
    await open(['A'], [], { terminalCollapsed: true })
    await pass(2 * MINUTE)
    expect(there()).toEqual(['A'])
    await act(async () => ui().setSettings({ ...defaultSettings, appearance: { ...defaultAppearance, layout: 'flip' } }))
    await pass(2 * MINUTE)
    expect(there()).toEqual(['A'])
  })
})

// The store can be a step ahead of the page. What the page still draws is not taken from under it, nor what it is about to draw.
describe('while the page and the store are not of one mind', () => {
  const look = (selectedId: string, live: string[]): string[] => {
    useUi.setState({ selectedId, running: [] })
    const entries = { current: new Map<string, Kept>(['A', 'B', 'C'].map((id) => [id, { term: { hasSelection: () => false, buffer: { active: { type: 'normal' } } }, dispose: () => undefined }])) }
    renderHook(() => useLetGo(entries, { current: live }))
    return [...entries.current.keys()]
  }
  it('both keep theirs', () => expect(look('A', ['B'])).toEqual(['A', 'B']))
})

describe('a terminal that was let go and is opened again', () => {
  it('shows what main has kept, as after a reload', async () => {
    await open(['A', 'B'])
    await lookAt(['A', 'B'])
    output('B', 'one ')
    output('B', 'two ')
    expect(terminal('B').written).toBe('one two ')
    await running('A')
    await pass(MINUTE)
    // What a process still wrote as it went.
    output('B', 'bye')
    await select('B')
    expect([terminal('B').written, terminal('B').el!.getAttribute('aria-label'), terminal('B').el!.style.display]).toEqual(['one two bye', 'B-1', 'block'])
  })
  it('of a session that has come back meanwhile: all of it once, and a key goes in', async () => {
    await open(['A', 'B'])
    await lookAt(['A', 'B'])
    await running('A')
    await pass(MINUTE)
    expect(there()).toEqual(['A'])
    main.kept['B'] = ''
    await running('A', 'B')
    output('B', 'hello ')
    answer = []
    await select('B')
    output('B', 'again ')
    await act(async () => answer!.forEach((go) => go()))
    output('B', 'and on')
    expect(terminal('B').written).toBe('hello again and on')
    expect(document.activeElement).toBe(terminal('B').textarea)
    act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true })))
    expect(write.mock.calls).toEqual([['B', 'x']])
    // It runs, so it stays.
    await select('A')
    await pass(2 * MINUTE)
    expect(there()).toEqual(['A', 'B'])
  })
  it('hears the size of the pane when its session comes back while it is in sight', async () => {
    const resize = vi.fn()
    await open(['A', 'B'])
    await lookAt(['A', 'B'])
    await running('A')
    await pass(MINUTE)
    const api = getApi()
    setApi({ ...api, terminal: { ...api.terminal, resize } })
    await select('B')
    resize.mockClear()
    await running('A', 'B')
    expect(resize.mock.calls).toEqual([['B', 100, 32]])
  })
})
