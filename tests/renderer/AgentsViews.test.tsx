import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import { defaultSettings, type Appearance } from '@shared/settings'
import { deriveStatus, type TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { TimelineView } from '../../src/renderer/src/dashboard/agents/TimelineView'
import { deriveAgentTree } from '@shared/agents'
import { AgentsTab } from '../../src/renderer/src/dashboard/AgentsTab'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

vi.mock('../../src/renderer/src/diagram/DiagramCanvas', () => ({ DiagramCanvas: () => <div data-testid="flow" /> }))

const b = { sessionId: 's' }
const t0 = 1_000_000
const launch = (at: number, id: string, type: string, description: string): TdEvent[] => [
  { kind: 'tool-start', at, ...b, toolUseId: `u-${id}`, tool: 'Agent', input: { description, subagent_type: type } },
  { kind: 'tool-end', at: at + 1, ...b, toolUseId: `u-${id}`, tool: 'Agent', launchedAgentId: id }
]
const call = (at: number, id: string, tool: string, input: Record<string, unknown>): TdEvent => ({ kind: 'tool-start', at, ...b, toolUseId: `c${at}`, tool, input, agentId: id, agentType: 'Explore' })
// Launched out of start order on purpose: Timeline lanes follow start time; the Tree keeps launch order.
const events = (): TdEvent[] => [
  ...launch(t0 + 10_000, 'b', 'Plan', 'Write the plan'),
  ...launch(t0 + 1_000, 'a', 'Explore', 'Find call sites'),
  call(t0 + 2_000, 'a', 'Grep', { pattern: 'x' }),
  call(t0 + 3_000, 'a', 'Read', { file_path: '/src/a.ts' }),
  { kind: 'helper-stop', at: t0 + 5_000, ...b, agentId: 'a', agentType: 'Explore' },
  call(t0 + 12_000, 'b', 'Read', { file_path: 'docs/m.md' })
]

function show(view: Appearance['agentsView'], status: TicketStatus = 'helpers-running', evs: TdEvent[] = events()): void {
  useUi.setState({ events: { t: evs }, status: { t: status }, settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, agentsView: view } } })
}

beforeEach(() => {
  setApi({ settings: fakeSettings(), system: { openFile: vi.fn() } } as unknown as TdApi)
  useUi.setState({ events: {}, status: {}, tickets: {}, running: null })
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('Agents Tree and Timeline views', () => {
  it('Tree view rows are keyboard-navigable and open the same detail panel', () => {
    show('tree')
    render(<AgentsTab ticketId="t" />)
    expect(screen.queryByTestId('flow')).toBeNull()
    const tree = screen.getByRole('tree', { name: 'Agents' })
    const rows = within(tree).getAllByRole('treeitem')
    expect(rows.map((r) => r.getAttribute('aria-level'))).toEqual(['1', '2', '2'])
    expect(rows[0]?.textContent).toContain('Main session')
    // One tab stop (roving), then the arrows move focus.
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1, -1])
    rows[0]?.focus()
    fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(rows[1])
    fireEvent.keyDown(rows[1]!, { key: 'End' })
    expect(document.activeElement).toBe(rows[2])
    fireEvent.keyDown(rows[2]!, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(rows[1])
    fireEvent.keyDown(rows[1]!, { key: 'Home' })
    expect(document.activeElement).toBe(rows[0])
    // Enter opens the same HelperDetail panel as the Flow view's node click.
    fireEvent.click(rows[1]!)
    const panel = screen.getByRole('complementary', { name: 'Details for Plan' })
    expect(within(panel).getByRole('heading', { name: 'Write the plan' })).toBeTruthy()
    expect(screen.getAllByRole('treeitem')[1]?.getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByRole('complementary')).toBeNull()
  })

  it('Timeline renders one lane per helper in start order with ticks', () => {
    show('timeline')
    render(<AgentsTab ticketId="t" />)
    expect(screen.queryByTestId('flow')).toBeNull()
    const lanes = within(screen.getByRole('list', { name: 'Helper timeline' })).getAllByRole('listitem')
    // Main is the top lane, then the helpers by start time.
    expect(lanes.map((l) => l.getAttribute('data-agent'))).toEqual(['main', 'a', 'b'])
    expect(lanes.map((l) => l.querySelectorAll('.tl-tick').length)).toEqual([2, 2, 1])
    // Only what is working pulses: helper b. Main waits on it (helpers running), so its lane stays open but still.
    expect(lanes.map((l) => l.querySelector('.tl-bar')?.classList.contains('is-running'))).toEqual([false, false, true])
    expect(screen.getByRole('group', { name: 'Time axis' }).querySelectorAll('.tl-mark').length).toBeGreaterThan(1)
    fireEvent.click(within(lanes[2]!).getByRole('button', { name: /Write the plan/ }))
    expect(screen.getByRole('complementary', { name: 'Details for Plan' })).toBeTruthy()
  })

  it('while Main works alone, now moves on, so its bar reaches each new tool call (final review I4)', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      vi.setSystemTime(t0)
      const prompt: TdEvent = { kind: 'prompt', at: t0, ...b, text: 'go', fromHelper: false }
      show('timeline', 'working', [prompt])
      render(<AgentsTab ticketId="t" />)
      // Two seconds in, Main calls a tool; a second later, the view is looked at again.
      await act(async () => void vi.advanceTimersByTime(2_000))
      const read: TdEvent = { kind: 'tool-start', at: t0 + 2_500, ...b, toolUseId: 'm1', tool: 'Read', input: { file_path: '/a.ts' } }
      act(() => useUi.setState({ events: { t: [prompt, read] } }))
      await act(async () => void vi.advanceTimersByTime(1_000))
      const lane = within(screen.getByRole('list', { name: 'Helper timeline' })).getAllByRole('listitem')[0]!
      const bar = lane.querySelector<HTMLElement>('.tl-bar')!
      const tick = lane.querySelector<HTMLElement>('.tl-tick')!
      expect(parseFloat(bar.style.left) + parseFloat(bar.style.width)).toBeGreaterThanOrEqual(parseFloat(tick.style.left))
      expect(bar.classList.contains('is-running')).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the Flow canvas for the flow view', () => {
    show('flow')
    render(<AgentsTab ticketId="t" />)
    expect(screen.getByTestId('flow')).toBeTruthy()
  })
})

describe('Main in the Tree view', () => {
  const MIN = 60_000
  const HOUR = 60 * MIN
  const NOW = 1_797_900_000_000
  const launched = (at: number, mode: 'new' | 'resume' | 'clear'): TdEvent => ({ kind: 'session-launched', at, ...b, mode })
  const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, ...b, text: 'go', fromHelper: false })
  const read = (at: number): TdEvent => ({ kind: 'tool-start', at, ...b, toolUseId: `r${at}`, tool: 'Read', input: { file_path: '/src/f.ts' } })
  const turnStop = (at: number): TdEvent => ({ kind: 'turn-stop', at, ...b, backgroundTasks: [] })
  const ticket: Ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'Fix it', sessionId: 's', createdAt: 1, updatedAt: 1, done: false }
  /** A ticket with these events; its status is worked out from them, as the store does. */
  function load(evs: TdEvent[], t: Ticket = ticket, running = true): void {
    show('tree', deriveStatus(evs), evs)
    useUi.setState({ tickets: { t }, running: running ? ['t'] : [] })
    render(<AgentsTab ticketId="t" />)
  }
  const mainRow = (): HTMLElement => screen.getAllByRole('treeitem')[0]!
  const mainTime = (): string => mainRow().querySelector('.tree-time')?.textContent ?? ''
  const pulses = (): boolean => mainRow().querySelector('.tree-dot')!.classList.contains('is-running')

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('Main is running while Claude works after a /clear', () => {
    load([launched(NOW - HOUR, 'new'), prompt(NOW - HOUR + 1), { kind: 'session-end', at: NOW - 59 * MIN, ...b, reason: 'clear' }, launched(NOW - 58 * MIN, 'clear'), prompt(NOW - 57 * MIN), read(NOW - 1000)])
    expect(mainTime()).toMatch(/^running/)
    expect(pulses()).toBe(true)
  })

  it("Main's time is the current session's, and counts up while Main works alone", async () => {
    load([launched(NOW - 20 * HOUR, 'new'), prompt(NOW - 20 * HOUR), turnStop(NOW - 19 * HOUR), launched(NOW - 2 * MIN, 'resume'), prompt(NOW - MIN)])
    expect(mainTime()).toBe('running 2m 0s')
    await act(async () => void vi.advanceTimersByTime(3_000))
    expect(mainTime()).toBe('running 2m 3s')
  })

  it('Main is not running once the session has ended', () => {
    load([launched(NOW - 20 * HOUR, 'new'), prompt(NOW - 20 * HOUR), read(NOW - 19 * HOUR), turnStop(NOW - 19 * HOUR + 1)], ticket, false)
    expect(mainTime()).not.toMatch(/^running/)
    expect(mainTime()).toBe('ran 60m 0s')
    expect(pulses()).toBe(false)
  })

  it('Main is not running while it is your turn', () => {
    load([launched(NOW - 9 * MIN, 'new'), prompt(NOW - 9 * MIN), turnStop(NOW - 5 * MIN)])
    expect(mainTime()).toBe('ran 4m 0s')
  })

  it('Main is not running on a ticket that has not started', () => {
    const fresh: Ticket = { ...ticket }
    delete fresh.sessionId
    load([], fresh, false)
    expect(mainTime()).not.toMatch(/^running/)
    expect(mainTime()).toBe('ran 0s')
  })
})

it('the Tree names a helper without a title by its type, once', () => {
  show('tree', 'working', [...launch(t0, 'a', 'Explore', 'Find call sites'), call(t0 + 5, 'b', 'Read', { file_path: '/b.ts' })])
  render(<AgentsTab ticketId="t" />)
  const rows = screen.getAllByRole('treeitem')
  expect(rows).toHaveLength(3)
  expect(rows[2]?.textContent?.match(/Explore/g)).toHaveLength(1)
})

describe('Timeline layout bounds', () => {
  const evs = events()
  const tree = deriveAgentTree(evs)
  const view = (now: number) => <TimelineView tree={tree} events={evs} now={now} status="helpers-running" selectedId={null} onOpen={() => undefined} />

  it('a far-future now cannot blow up the width', () => {
    render(view(t0 + 1e13))
    const canvas = document.querySelector<HTMLElement>('.tl-canvas')!
    expect(parseFloat(canvas.style.width)).toBeLessThanOrEqual(172 + 200_000)
    for (const l of screen.getAllByRole('listitem')) expect(parseFloat(l.querySelector<HTMLElement>('.tl-track')!.style.width)).toBeLessThanOrEqual(200_000)
  })

  it('axis marks never sit under the name column', () => {
    render(view(t0 + 20_000))
    const axis = screen.getByRole('group', { name: 'Time axis' })
    // The axis starts where the tracks start, so mark 0 is at the track's left edge, never under a lane name.
    expect(axis.style.marginLeft).toBe('172px')
    expect(axis.querySelector<HTMLElement>('.tl-mark')?.style.left).toBe('0px')
  })
})

describe('Timeline name column', () => {
  const evs = events()
  const tree = deriveAgentTree(evs)
  const dashboardCss = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/dashboard.css'), 'utf8')
  afterEach(() => {
    document.head.innerHTML = ''
  })

  it('the CSS declares the width once, as --tl-name-w, and the name column reads it', () => {
    expect(dashboardCss).toMatch(/--tl-name-w:\s*160px/)
    const name = dashboardCss.match(/\.tl-name \{[^}]*\}/)?.[0] ?? ''
    expect(name).toContain('var(--tl-name-w)')
    expect(name).not.toMatch(/width:\s*\d/)
  })

  it('the track offset follows the stylesheet value, not a number in the component', () => {
    const css = document.createElement('style')
    css.textContent = '.timeline-view { --tl-name-w: 200px; --tl-gap: 12px }'
    document.head.append(css)
    render(<TimelineView tree={tree} events={evs} now={t0 + 20_000} status="helpers-running" selectedId={null} onOpen={() => undefined} />)
    expect(screen.getByRole('group', { name: 'Time axis' }).style.marginLeft).toBe('212px')
  })
})

describe('Timeline follow-now', () => {
  const sizes = { client: 500, scroll: 1_000 }
  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => sizes.client })
    Object.defineProperty(HTMLElement.prototype, 'scrollWidth', { configurable: true, get: () => sizes.scroll })
  })
  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth')
    Reflect.deleteProperty(HTMLElement.prototype, 'scrollWidth')
  })

  const evs = events()
  const tree = deriveAgentTree(evs)
  const view = (now: number) => <TimelineView tree={tree} events={evs} now={now} status="helpers-running" selectedId={null} onOpen={() => undefined} />
  /** jsdom ignores scrollLeft writes, so give the scroller a plain writable one. */
  const scroller = (): HTMLElement => {
    const el = document.querySelector<HTMLElement>('.timeline-view')!
    Object.defineProperty(el, 'scrollLeft', { configurable: true, writable: true, value: 0 })
    return el
  }

  it('auto-scroll follows now while running', () => {
    const { rerender } = render(view(t0 + 20_000))
    const el = scroller()
    rerender(view(t0 + 21_000))
    expect(el.scrollLeft).toBe(sizes.scroll)
    rerender(view(t0 + 22_000))
    expect(el.scrollLeft).toBe(sizes.scroll)
  })

  it('a user scroll left stops auto-scroll until back at the end', () => {
    const { rerender } = render(view(t0 + 20_000))
    const el = scroller()
    el.scrollLeft = 100
    fireEvent.scroll(el)
    rerender(view(t0 + 21_000))
    expect(el.scrollLeft).toBe(100)
    // Back at the end: scrollLeft + clientWidth reaches scrollWidth, so it follows again.
    el.scrollLeft = sizes.scroll - sizes.client
    fireEvent.scroll(el)
    rerender(view(t0 + 22_000))
    expect(el.scrollLeft).toBe(sizes.scroll)
  })
})

describe('Timeline ticks (Task 12 M8)', () => {
  it('at the fixed 4 px/s scale, a new "now" does not draw the tick rows again', () => {
    // Two hours of Main calling a tool every two seconds: the scale is the fixed 4 px/s, so no tick moves as now does.
    const prompt: TdEvent = { kind: 'prompt', at: t0, ...b, text: 'go', fromHelper: false }
    const calls: TdEvent[] = Array.from({ length: 3_600 }, (_, i) => ({ kind: 'tool-start', at: t0 + 2_000 * (i + 1), ...b, toolUseId: `m${i}`, tool: 'Read', input: {} }))
    const evs = [prompt, ...calls]
    const tree = deriveAgentTree(evs)
    const commits: Array<{ actual: number; base: number }> = []
    const view = (now: number) => (
      <Profiler id="timeline" onRender={(_id, _phase, actual, base) => void commits.push({ actual, base })}>
        <TimelineView tree={tree} events={evs} now={now} status="working" selectedId={null} onOpen={() => undefined} />
      </Profiler>
    )
    const { rerender } = render(view(t0 + 7_210_000))
    expect(document.querySelectorAll('.tl-tick')).toHaveLength(3_600)
    const shares = Array.from({ length: 10 }, (_, second) => {
      commits.length = 0
      rerender(view(t0 + 7_211_000 + 1000 * second))
      return commits.reduce((n, c) => n + c.actual, 0) / Math.max(...commits.map((c) => c.base))
    })
    // The ticks are skipped: drawing a second costs a fraction of drawing the whole view. React measures by the clock, which goes on
    // while other programs have the processor, so the best of ten seconds counts: were the ticks drawn, each would cost all of it.
    expect(Math.min(...shares)).toBeLessThan(0.5)
  })
})

describe('the Timeline of a ticket worked on for two days', () => {
  it('does not move every tick each second', () => {
    const MIN = 60_000
    const HOUR = 60 * MIN
    const NOW = 1_797_900_000_000
    const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, ...b, text: 'go', fromHelper: false })
    const read = (at: number): TdEvent => ({ kind: 'tool-start', at, ...b, toolUseId: `r${at}`, tool: 'Read', input: {} })
    const evs: TdEvent[] = [{ kind: 'session-launched', at: NOW - 20 * HOUR, ...b, mode: 'new' }, prompt(NOW - 20 * HOUR), ...Array.from({ length: 50 }, (_, i) => read(NOW - 10 * HOUR + i * MIN)), prompt(NOW - 1000)]
    const tree = deriveAgentTree(evs)
    const view = (now: number) => <TimelineView tree={tree} events={evs} now={now} status="working" selectedId={null} onOpen={() => undefined} />
    const lefts = (): string[] => [...document.querySelectorAll<HTMLElement>('.tl-tick')].map((t) => t.style.left)
    const { rerender } = render(view(NOW))
    const before = lefts()
    rerender(view(NOW + 1000))
    expect(before).toHaveLength(50)
    expect(lefts()).toEqual(before)
  })
})
