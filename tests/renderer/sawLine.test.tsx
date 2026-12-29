// "What the app saw", at the top of Why / Impact and in the tab Testing: when it is there, what it says, and when main is asked.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import type { Saw } from '@shared/saw'
import { defaultSettings } from '@shared/settings'
import type { CodeLook } from '@shared/testing/look'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'
import { useTestingStore } from '../../src/renderer/src/testing/testingStore'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const now = Date.now()
const ticket: Ticket = { id: 'A', source: 'manual', key: 'A-1', title: 'Ticket A', sessionId: 's', worktreePath: '/r/A', repoPath: '/r', startMode: 'new-branch', createdAt: 1, updatedAt: 1, done: false }
const at = (ago: number, e: object): TdEvent => ({ at: now - ago, sessionId: 's', ...e }) as TdEvent
const RUN = { command: 'npx vitest run' }
const over = (ago = 100): TdEvent => at(ago, { kind: 'turn-stop', backgroundTasks: [] })
/** A turn in which a test ran on this code. */
const TURN: TdEvent[] = [
  at(900, { kind: 'session-launched', mode: 'new' }),
  at(800, { kind: 'prompt', text: 'x', fromHelper: false }),
  at(700, { kind: 'tool-start', toolUseId: 't', tool: 'Bash', input: RUN }),
  at(699, { kind: 'code-seen', toolUseId: 't', when: 'start', tree: 'now', dir: '' }),
  at(600, { kind: 'tool-end', toolUseId: 't', tool: 'Bash', ok: true, end: 'whole', counts: { passed: 4, failed: 0, runs: 1 } }),
  at(599, { kind: 'code-seen', toolUseId: 't', when: 'end', tree: 'now' }),
  over()
]

let saw: Saw
let look: CodeLook
let asked: number
/** Main's answer waits for it. */
let held: Promise<void> | undefined
let tell: (e: TdEvent) => void
async function open({ events = TURN, tab = 'why' as 'why' | 'testing' } = {}): Promise<void> {
  useUi.setState(useUi.getInitialState(), true)
  const base = createPreviewApi({ empty: true })
  const all = new Set<(id: string, e: TdEvent) => void>()
  tell = (e) => act(() => all.forEach((f) => f('A', e)))
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => [ticket] },
    terminal: { ...base.terminal, running: async () => ['A'] },
    events: { read: async () => events, onEvent: (cb) => (all.add(cb), () => void all.delete(cb)) },
    settings: { ...base.settings, read: async () => ({ ...defaultSettings, repos: [{ path: '/r' }], slackScope: 'all', onboarding: { tourSeen: 99 } }) as never },
    testing: { ...base.testing, look: async () => ({ ...look, at: Date.now() }), saw: async () => (asked++, await held, saw) }
  } as TdApi)
  await act(async () => void render(<App />))
  await act(async () => (useUi.getState().select('A'), useUi.getState().setTab(tab)))
  // The first look waits until the ticket has been on screen for a moment.
  await act(async () => new Promise((r) => setTimeout(r, 330)))
  if (events.at(-1)?.kind === 'turn-stop') await until(() => asked > 0)
  await act(async () => undefined)
}
/** On a busy Mac a frame can take long, so what is to come is waited for, and not only a moment. */
async function until(done: () => boolean): Promise<void> {
  const from = performance.now()
  while (!done() && performance.now() - from < 5000) await act(async () => new Promise((r) => setTimeout(r, 20)))
}
/** What happens in a session is drawn with the next frame. */
async function settle(done = (): boolean => true): Promise<void> {
  await act(async () => new Promise((r) => setTimeout(r, 90)))
  await until(done)
}
const line = (): HTMLElement | null => screen.queryByRole('region', { name: 'What the app saw' })
const parts = (): string[] => within(line()!).getAllByRole('listitem').map((el) => el.textContent ?? '')

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  useTestingStore.setState({ looks: {}, notes: {} })
  ;[saw, look, asked] = [{ at: now, hasChange: true, commits: 2, uncommitted: 3, unpushed: 2 }, { at: now, tree: 'now' }, 0]
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  localStorage.clear()
  held = undefined
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
})

describe('what the app saw', () => {
  it.each(['why', 'testing'] as const)('stands in the tab %s once a turn is over and the ticket has a change', async (tab) => {
    await open({ tab })
    expect(parts()).toEqual(['Tests passed on this code', '3 files not committed', '2 commits not pushed, by the last fetch'])
    expect(line()!.textContent).toContain('just now')
  })

  it('is not there without a change, before the first turn is over, while Claude works, and in the other tabs', async () => {
    saw = { at: now, hasChange: false }
    await open()
    expect(line()).toBeNull()
    cleanup()
    saw = { at: now, hasChange: true, uncommitted: 1 }
    await open({ events: TURN.slice(0, -1) })
    expect(line()).toBeNull()
    tell(over(0))
    await settle(() => line() !== null)
    expect(line()).not.toBeNull()
    tell(at(-1, { kind: 'prompt', text: 'go on', fromHelper: false }))
    await settle(() => line() === null)
    expect(line()).toBeNull()
    cleanup()
    await open()
    await act(async () => useUi.getState().setTab('graph'))
    expect(line()).toBeNull()
  })

  it('where Claude says something else that part stands out, and where they agree nothing more is said', async () => {
    saw = { ...saw, claims: { tests: 'passed', committed: 'yes', pushed: 'no' }, tree: 'now' }
    await open()
    expect(parts()).toEqual(['Tests passed on this code', '2 commits not pushed, by the last fetch', 'Claude says all is committed. The app saw 3 files that are not.'])
    expect([...line()!.querySelectorAll('.is-differing')]).toHaveLength(1)
  })

  it('holds nothing against what was said of code that has changed since the look', async () => {
    saw = { ...saw, claims: { committed: 'yes' }, tree: 'before' }
    await open()
    expect(parts()).toEqual(['Tests passed on this code', '3 files not committed', '2 commits not pushed, by the last fetch'])
  })

  it('asks main again after a turn, when Claude has written something, and when the window comes back, and never by a clock', async () => {
    await open()
    const first = asked
    tell(at(-5, { kind: 'prompt', text: 'x', fromHelper: false }))
    tell(over(-10))
    await settle(() => asked > first + 0)
    expect(asked).toBe(first + 1)
    tell(at(-11, { kind: 'summary-updated' }))
    await settle(() => asked > first + 1)
    expect(asked).toBe(first + 2)
    // The window comes back: that is said twice, and one look will do.
    await act(async () => void (fireEvent.focus(window), fireEvent(document, new Event('visibilitychange'))))
    await settle(() => asked > first + 2)
    expect(asked).toBe(first + 3)
    vi.useFakeTimers()
    await act(async () => void vi.advanceTimersByTime(60_000))
    vi.useRealTimers()
    expect(asked).toBe(first + 3)
  })

  it('starts no look beside one that runs, and one more after it, however often it was asked for meanwhile', async () => {
    let answer = (): void => undefined
    held = new Promise((r) => (answer = r))
    await open()
    expect(asked).toBe(1)
    for (let i = 0; i < 3; i++) {
      await act(async () => void fireEvent.focus(window))
      await settle()
    }
    expect(asked).toBe(1)
    held = undefined
    answer()
    await settle(() => asked > 1)
    expect(asked).toBe(2)
  })

  it('asks for no ticket that somebody only steps over', async () => {
    await open()
    const before = asked
    for (let i = 0; i < 3; i++) {
      await act(async () => useUi.getState().setTab('graph'))
      await act(async () => useUi.getState().setTab('why'))
    }
    await act(async () => useUi.getState().setTab('graph'))
    await act(async () => new Promise((r) => setTimeout(r, 330)))
    expect(asked).toBe(before)
  })

  it('says when the pull request was read, and not that it is so now', async () => {
    saw = { ...saw, pull: { name: 'acme/shop #12', state: 'open', head: 'a', readAt: now - 3 * 3_600_000 } }
    await open()
    expect(parts().at(-1)).toBe('acme/shop #12 was open, read 3 h ago')
  })

  it('says that what is pushed is what this Mac knows since the last fetch', async () => {
    saw = { ...saw, uncommitted: 0, unpushed: 0 }
    await open()
    expect(parts()).toEqual(['Tests passed on this code', 'All committed', 'Pushed, by the last fetch'])
    expect(within(line()!).getByText('Pushed, by the last fetch').closest('li')!.title).toContain('The app fetches nothing')
  })
})
