import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import { defaultAppearance, defaultSettings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import { AgentsTab } from '../../src/renderer/src/dashboard/AgentsTab'
import { useUi } from '../../src/renderer/src/store'

// A stand-in canvas: one button per node, so no ELK or React Flow in jsdom.
vi.mock('../../src/renderer/src/diagram/DiagramCanvas', () => ({
  DiagramCanvas: ({ graph, onNodeClick }: { graph: { nodes: Array<{ id: string; label: string; sublabel?: string }> }; onNodeClick(id: string): void }) => (
    <div>
      {graph.nodes.map((n) => (
        <button key={n.id} type="button" title={n.sublabel} onClick={() => onNodeClick(n.id)}>
          {n.label}
        </button>
      ))}
    </div>
  )
}))

const b = { sessionId: 's' }
const helperEvents = (): TdEvent[] => [
  { kind: 'tool-start', at: 1000, ...b, toolUseId: 'u', tool: 'Agent', input: { description: 'look around', prompt: 'P'.repeat(500), subagent_type: 'Explore' }, model: 'opus', effort: 'high' },
  { kind: 'tool-end', at: 1001, ...b, toolUseId: 'u', tool: 'Agent', launchedAgentId: 'a1' },
  { kind: 'tool-start', at: 2000, ...b, toolUseId: 'r', tool: 'Read', input: { file_path: '/src/a.ts' }, agentId: 'a1', agentType: 'Explore' },
  { kind: 'helper-stop', at: 71_000, ...b, agentId: 'a1', agentType: 'Explore', lastMessage: 'found it' }
]

let openFile: ReturnType<typeof vi.fn>
beforeEach(() => {
  openFile = vi.fn().mockRejectedValue(new Error('nope'))
  setApi({ system: { openFile } } as unknown as TdApi)
  useUi.setState({ events: {}, status: {}, tickets: {}, running: null })
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('AgentsTab', () => {
  it('shows dashes and the empty state with only Main', () => {
    render(<AgentsTab ticketId="t" />)
    expect(screen.getAllByText('—')).toHaveLength(3)
    expect(screen.getByText('No helpers yet.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Main session' })).toBeTruthy()
  })

  it('says of a done ticket that it is done, as the header does, unless its session still runs', () => {
    const main = (): string | null => screen.getByRole('button', { name: 'Main session' }).getAttribute('title')
    const done = { id: 't', source: 'manual', key: 'T-1', title: 'Fix it', createdAt: 1, updatedAt: 1, done: true } as const
    useUi.setState({ tickets: { t: done }, running: [] })
    render(<AgentsTab ticketId="t" />)
    expect(main()).toBe('Done')
    act(() => useUi.setState({ tickets: { t: { ...done, sessionId: 's' } }, status: { t: 'your-turn' } }))
    expect(main()).toBe('Done')
    act(() => useUi.setState({ running: ['t'] }))
    expect(main()).toBe('Your turn')
  })

  it.each(['flow', 'tree', 'timeline'] as const)('the note about helpers has a place of its own beside or below the %s, and lies on no card', (agentsView) => {
    const style = document.createElement('style')
    style.textContent = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/dashboard.css'), 'utf8')
    document.head.append(style)
    try {
      useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultAppearance, agentsView } } })
      render(<AgentsTab ticketId="t" />)
      const [view, note] = [...document.querySelector('.agents-stage')!.children] as [HTMLElement, HTMLElement]
      expect(note.className).toBe('agents-empty')
      // One above the other. What is left is the view's.
      const stage = getComputedStyle(note.parentElement!)
      expect([stage.display, stage.flexDirection]).toEqual(['flex', 'column'])
      expect(getComputedStyle(note).position).not.toBe('absolute')
      expect([getComputedStyle(note).flexShrink, getComputedStyle(view).flexGrow, getComputedStyle(view).minHeight]).toEqual(['0', '1', '0px'])
      // In a low, wide stage it stands beside the view, which gives way by just as much. No container query is applied here, so by its text.
      const beside = /@container agents-stage \(max-height: 160px\) and \(min-width: 890px\) \{([\s\S]*?)\n\}/.exec(style.textContent)?.[1] ?? ''
      expect(beside).toMatch(/> :first-child \{\s*width: calc\(100% - var\(--note-w\)\);/)
      expect(beside).toMatch(/\.agents-empty \{\s*position: absolute;\s*inset: 0 0 0 auto;\s*width: var\(--note-w\);/)
    } finally {
      style.remove()
      useUi.setState({ settings: null })
    }
  })

  it('leads to the terminal only while that is out of sight (W6)', () => {
    useUi.setState({ terminalCollapsed: false })
    render(<AgentsTab ticketId="t" />)
    const button = (): HTMLElement | null => screen.queryByRole('button', { name: 'Open the terminal' })
    expect(button()).toBeNull()
    expect(screen.getByText('No helpers yet.')).toBeTruthy()
    act(() => useUi.getState().setTerminalCollapsed(true))
    fireEvent.click(button()!)
    expect(useUi.getState().terminalCollapsed).toBe(false)
    expect(button()).toBeNull()
  })

  it('so it is in a narrow window, where the terminal opens over the page', () => {
    window.matchMedia = ((query: string) => ({ matches: query === '(max-width: 899px)', media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
    try {
      // Whatever the wide layout has.
      useUi.setState({ terminalCollapsed: false, phoneTerminalOpen: false })
      render(<AgentsTab ticketId="t" />)
      fireEvent.click(screen.getByRole('button', { name: 'Open the terminal' }))
      expect(useUi.getState().phoneTerminalOpen).toBe(true)
      expect(screen.queryByRole('button', { name: 'Open the terminal' })).toBeNull()
    } finally {
      Reflect.deleteProperty(window, 'matchMedia')
      useUi.setState({ phoneTerminalOpen: false })
    }
  })

  it('header shows model, effort and helper counts', () => {
    useUi.setState({ events: { t: helperEvents() } })
    render(<AgentsTab ticketId="t" />)
    // By the name that the ticket's header has for it, and Claude Code's own in the tooltip.
    expect(screen.getByText('Opus').title).toBe('opus')
    expect(screen.getByText('high')).toBeTruthy()
    expect(screen.getByText('0 running · 1 done')).toBeTruthy()
    expect(screen.queryByText('No helpers yet.')).toBeNull()
  })

  it('opens a popover on node click and closes with Esc and the close button', () => {
    useUi.setState({ events: { t: helperEvents() } })
    render(<AgentsTab ticketId="t" />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore' }))
    const pop = screen.getByLabelText('Details for Explore')
    expect(pop.textContent).toContain('look around')
    expect(pop.textContent).toContain('1m 10s')
    expect(pop.textContent).toContain('found it')
    expect(pop.textContent).toContain('P'.repeat(400))
    expect(pop.textContent).not.toContain('P'.repeat(401))
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByLabelText('Details for Explore')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Explore' }))
    fireEvent.click(screen.getByRole('button', { name: 'Close details' }))
    expect(screen.queryByLabelText('Details for Explore')).toBeNull()
  })

  it('Main popover names it once, and Esc is ignored while typing in the terminal drawer', () => {
    useUi.setState({ events: { t: helperEvents() } })
    render(
      <div>
        <AgentsTab ticketId="t" />
        <div className="drawer">
          <textarea aria-label="term" />
        </div>
      </div>
    )
    fireEvent.click(screen.getByRole('button', { name: 'Main session' }))
    const pop = screen.getByLabelText('Details for Main session')
    expect(pop.textContent?.match(/Main session/g)).toHaveLength(1)
    fireEvent.keyDown(screen.getByLabelText('term'), { key: 'Escape' })
    expect(screen.queryByLabelText('Details for Main session')).not.toBeNull()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByLabelText('Details for Main session')).toBeNull()
  })

  it('Esc leaves the card open while a modal dialog shows, or when something already handled the key', () => {
    useUi.setState({ events: { t: helperEvents() } })
    render(<AgentsTab ticketId="t" />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore' }))
    // A modal dialog (the onboarding tour, New ticket, Start): its Esc is its own.
    const modal = document.createElement('div')
    modal.setAttribute('role', 'dialog')
    modal.setAttribute('aria-modal', 'true')
    document.body.append(modal)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByLabelText('Details for Explore')).not.toBeNull()
    modal.remove()
    // An earlier handler took the key.
    const take = (e: KeyboardEvent): void => e.preventDefault()
    document.addEventListener('keydown', take, true)
    fireEvent.keyDown(document.body, { key: 'Escape' })
    document.removeEventListener('keydown', take, true)
    expect(screen.queryByLabelText('Details for Explore')).not.toBeNull()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(screen.queryByLabelText('Details for Explore')).toBeNull()
  })

  it('only absolute paths are file buttons; patterns are labelled', () => {
    const evs = helperEvents()
    evs.splice(3, 0,
      { kind: 'tool-start', at: 2100, ...b, toolUseId: 'g', tool: 'Grep', input: { pattern: '**/*.ts' }, agentId: 'a1', agentType: 'Explore' },
      { kind: 'tool-start', at: 2200, ...b, toolUseId: 'r2', tool: 'Read', input: { file_path: 'rel/x.ts' }, agentId: 'a1', agentType: 'Explore' })
    useUi.setState({ events: { t: evs } })
    render(<AgentsTab ticketId="t" />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore' }))
    // The Latest list names the same paths as activities; the file buttons live in Files touched.
    const files = screen.getByRole('list', { name: 'Files touched' })
    expect(within(files).getByRole('button', { name: '/src/a.ts' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /rel\/x\.ts|\*\*/ })).toBeNull()
    expect(within(files).getByText('rel/x.ts')).toBeTruthy()
    expect(within(files).getByText('**/*.ts (pattern)')).toBeTruthy()
  })

  it('does not split an emoji when cutting the prompt', () => {
    const evs = helperEvents()
    evs[0] = { ...evs[0]!, input: { description: 'd', subagent_type: 'Explore', prompt: '😀'.repeat(500) } } as TdEvent
    useUi.setState({ events: { t: evs } })
    render(<AgentsTab ticketId="t" />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore' }))
    expect(screen.getByLabelText('Details for Explore').textContent).toContain('😀'.repeat(400))
    expect(screen.getByLabelText('Details for Explore').textContent).not.toContain('😀'.repeat(401))
  })

  it('file buttons call openFile and ignore a rejection', async () => {
    useUi.setState({ events: { t: helperEvents() } })
    render(<AgentsTab ticketId="t" />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore' }))
    fireEvent.click(screen.getByRole('button', { name: '/src/a.ts' }))
    expect(openFile).toHaveBeenCalledWith('/src/a.ts')
    await Promise.resolve()
  })

  describe('helper detail panel', () => {
    const t0 = 1_000_000
    // One running helper with four real tool calls and one plumbing call.
    const runningEvents = (): TdEvent[] => [
      { kind: 'prompt', at: t0, ...b, text: 'go', fromHelper: false },
      { kind: 'tool-start', at: t0 + 1_000, ...b, toolUseId: 'u', tool: 'Agent', input: { description: 'Update the webhook handler', subagent_type: 'general-purpose' } },
      { kind: 'tool-end', at: t0 + 1_100, ...b, toolUseId: 'u', tool: 'Agent', launchedAgentId: 'g1' },
      { kind: 'tool-start', at: t0 + 2_000, ...b, toolUseId: 'r1', tool: 'Read', input: { file_path: 'sdk/v5/events.ts' }, agentId: 'g1', agentType: 'general-purpose' },
      { kind: 'tool-start', at: t0 + 3_000, ...b, toolUseId: 'e1', tool: 'Edit', input: { file_path: 'src/payments/webhook.ts' }, agentId: 'g1', agentType: 'general-purpose' },
      { kind: 'tool-start', at: t0 + 4_000, ...b, toolUseId: 'b1', tool: 'Bash', input: { command: 'npm test webhook' }, agentId: 'g1', agentType: 'general-purpose' },
      { kind: 'tool-start', at: t0 + 5_000, ...b, toolUseId: 'g2', tool: 'Grep', input: { pattern: 'WebhookEvent' }, agentId: 'g1', agentType: 'general-purpose' },
      { kind: 'tool-start', at: t0 + 5_500, ...b, toolUseId: 'h', tool: 'ToolSearch', input: { query: 'q' }, agentId: 'g1', agentType: 'general-purpose' }
    ]
    // The panel docks by the width of the dashboard column it sits in (the panel's `main`), not the window's: in Side
    // by side a wide window still has a narrow dashboard column.
    let width = 0
    let observed: Array<() => void> = []
    const columnWidth = (px: number): void => {
      width = px
      for (const cb of observed) cb()
    }
    const Column = ({ children }: { children: ReactNode }) => <main className="main">{children}</main>
    beforeEach(() => {
      observed = []
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const w = this.classList.contains('main') ? width : 0
        return { x: 0, y: 0, left: 0, top: 0, right: w, bottom: 0, width: w, height: 0, toJSON: () => ({}) } as DOMRect
      })
      vi.stubGlobal(
        'ResizeObserver',
        class {
          cb: () => void
          constructor(cb: () => void) {
            this.cb = cb
          }
          observe(): void {
            observed.push(this.cb)
          }
          disconnect(): void {
            observed = observed.filter((cb) => cb !== this.cb)
          }
        }
      )
    })
    afterEach(() => {
      vi.restoreAllMocks()
      vi.unstubAllGlobals()
      vi.useRealTimers()
      Reflect.deleteProperty(window, 'matchMedia')
    })

    it('detail panel shows Type, Running, Tools and 3 activities for the selected helper', () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(t0 + 1_000 + 100_000)
      // A 1280 px window in Dashboard first: a 994 px dashboard column (ruling P17: docks from 820 px).
      columnWidth(994)
      useUi.setState({ events: { t: runningEvents() } })
      render(<AgentsTab ticketId="t" />, { wrapper: Column })
      expect(screen.queryByRole('complementary')).toBeNull()

      fireEvent.click(screen.getByRole('button', { name: 'general-purpose' }))
      const panel = screen.getByRole('complementary', { name: 'Details for general-purpose' })
      expect(panel.className).toContain('is-docked')
      expect(within(panel).getByRole('heading', { name: 'Update the webhook handler' })).toBeTruthy()
      const facts = Object.fromEntries(
        [...panel.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent])
      )
      expect(facts).toEqual({ Type: 'general-purpose', Running: '1m 40s', Tools: '5 calls' })
      const latest = within(panel).getByRole('list', { name: 'Latest' })
      expect([...latest.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
        'Grep WebhookEvent',
        'Bash npm test webhook',
        'Edit src/payments/webhook.ts'
      ])
      expect([...latest.querySelectorAll('[data-icon]')].map((i) => i.getAttribute('data-icon'))).toEqual(['search', 'terminal', 'pencil'])

      // Clicking the selected helper again, or Esc, clears the selection and hides the panel.
      fireEvent.click(screen.getByRole('button', { name: 'general-purpose' }))
      expect(screen.queryByRole('complementary')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'general-purpose' }))
      fireEvent.keyDown(document.body, { key: 'Escape' })
      expect(screen.queryByRole('complementary')).toBeNull()
    })

    it('the docked panel keeps Latest in view: extra sections sit behind "More"; the overlay card shows them inline', () => {
      columnWidth(994)
      const evs = runningEvents()
      evs.push({ kind: 'helper-stop', at: t0 + 6_000, ...b, agentId: 'g1', agentType: 'general-purpose', lastMessage: 'all done' })
      useUi.setState({ events: { t: evs } })
      const { unmount } = render(<AgentsTab ticketId="t" />, { wrapper: Column })
      fireEvent.click(screen.getByRole('button', { name: 'general-purpose' }))
      const panel = screen.getByRole('complementary', { name: 'Details for general-purpose' })
      const more = panel.querySelector('details.helper-detail-more')
      expect(more).not.toBeNull()
      expect(more?.querySelector('summary')?.textContent).toBe('More')
      expect(more?.hasAttribute('open')).toBe(false)
      // Latest comes before More and is not inside it; the v1 sections are inside it only.
      const latest = within(panel).getByRole('list', { name: 'Latest' })
      expect(more?.contains(latest)).toBe(false)
      expect(latest.compareDocumentPosition(more!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      for (const h of ['Last message', 'Files touched']) expect(more?.textContent).toContain(h)
      expect([...panel.querySelectorAll('h3')].filter((h) => !more?.contains(h)).map((h) => h.textContent)).toEqual(['Latest'])
      unmount()
      columnWidth(700)
      render(<AgentsTab ticketId="t" />, { wrapper: Column })
      fireEvent.click(screen.getByRole('button', { name: 'general-purpose' }))
      expect(screen.getByRole('complementary').querySelector('details')).toBeNull()
      expect(screen.getByRole('complementary').textContent).toContain('Files touched')
    })

    it('under 820 px of column the panel is not docked beside the canvas; the click opens the card over it', () => {
      columnWidth(819)
      useUi.setState({ events: { t: runningEvents() } })
      render(<AgentsTab ticketId="t" />, { wrapper: Column })
      fireEvent.click(screen.getByRole('button', { name: 'general-purpose' }))
      const card = screen.getByRole('complementary', { name: 'Details for general-purpose' })
      expect(card.className).not.toContain('is-docked')
      expect(card.className).toContain('is-overlay')
    })

    it('docks by the dashboard column, not the window, and follows it as it resizes', () => {
      // A 1440 px window in Side by side: the dashboard column is about 570 px.
      window.matchMedia = ((query: string) => {
        const min = /min-width:\s*(\d+)px/.exec(query)
        return { matches: min ? 1440 >= Number(min[1]) : false, media: query, addEventListener() {}, removeEventListener() {} }
      }) as unknown as typeof window.matchMedia
      columnWidth(570)
      useUi.setState({ events: { t: runningEvents() } })
      render(<AgentsTab ticketId="t" />, { wrapper: Column })
      fireEvent.click(screen.getByRole('button', { name: 'general-purpose' }))
      const panel = (): HTMLElement => screen.getByRole('complementary', { name: 'Details for general-purpose' })
      expect(panel().className).toContain('is-overlay')
      // The divider dragged, or the layout switched to Dashboard first: the column is wide enough now.
      act(() => columnWidth(994))
      expect(panel().className).toContain('is-docked')
      act(() => columnWidth(819))
      expect(panel().className).toContain('is-overlay')
      act(() => columnWidth(820))
      expect(panel().className).toContain('is-docked')
    })

    it('a done helper reads "Ran" with its whole duration', () => {
      columnWidth(1154)
      useUi.setState({ events: { t: helperEvents() } })
      render(<AgentsTab ticketId="t" />, { wrapper: Column })
      fireEvent.click(screen.getByRole('button', { name: 'Explore' }))
      const panel = screen.getByRole('complementary', { name: 'Details for Explore' })
      const facts = Object.fromEntries([...panel.querySelectorAll('dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]))
      expect(facts).toEqual({ Type: 'Explore', Ran: '1m 10s', Tools: '1 call' })
    })
  })

  it('clicking a fold expands it', () => {
    const evs: TdEvent[] = []
    for (let i = 0; i < 6; i++) {
      evs.push(
        { kind: 'tool-start', at: 10 * i + 1, ...b, toolUseId: `u${i}`, tool: 'Agent', input: { description: `d${i}`, subagent_type: 'Explore' } },
        { kind: 'tool-end', at: 10 * i + 2, ...b, toolUseId: `u${i}`, tool: 'Agent', launchedAgentId: `a${i}` },
        { kind: 'helper-stop', at: 10 * i + 3, ...b, agentId: `a${i}`, agentType: 'Explore' }
      )
    }
    useUi.setState({ events: { t: evs } })
    render(<AgentsTab ticketId="t" />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore ×6 done' }))
    expect(screen.getAllByRole('button', { name: 'Explore' })).toHaveLength(6)
  })
})

describe('after a Resume or a /clear', () => {
  const read = (at: number, agentId?: string): TdEvent => ({ kind: 'tool-start', at, ...b, toolUseId: `r${at}`, tool: 'Read', input: { file_path: `/src/f${at}.ts` }, ...(agentId ? { agentId, agentType: 'Explore' } : {}) })
  const cleared: TdEvent[] = [
    { kind: 'session-launched', at: 1, ...b, mode: 'new' },
    ...helperEvents().slice(0, 2),
    read(2000, 'a1'),
    read(3000, 'a1'),
    { kind: 'helper-stop', at: 4000, ...b, agentId: 'a1', agentType: 'Explore' },
    { kind: 'session-launched', at: 500_000, ...b, mode: 'clear' },
    { kind: 'prompt', at: 500_001, ...b, text: 'go', fromHelper: false },
    read(560_000)
  ]
  const facts = (name: string): string | null | undefined => screen.getByRole('complementary', { name: `Details for ${name}` }).querySelector('.helper-detail-facts')?.textContent

  it("a finished helper's card still counts its own tool calls", () => {
    useUi.setState({ events: { t: cleared } })
    render(<AgentsTab ticketId="t" />)
    fireEvent.click(screen.getByRole('button', { name: 'Explore' }))
    const card = screen.getByRole('complementary', { name: 'Details for Explore' })
    expect(within(card).getByText('Latest')).toBeTruthy()
    expect(within(card).getByText(/calls?$/).textContent).toBe('2 calls')
  })

  it("Main's card shows its time and calls in the current session", () => {
    useUi.setState({ events: { t: [...cleared, { kind: 'turn-stop', at: 570_000, ...b, backgroundTasks: [] }] }, status: { t: 'your-turn' } })
    render(<AgentsTab ticketId="t" />)
    fireEvent.click(screen.getByRole('button', { name: 'Main session' }))
    expect(facts('Main session')).toBe('TypemainRan1m 10sTools1 call')
  })
})

it('a helper continued the next day shows the time since then, in the Tree and on its card', () => {
  const night = 40_000_000
  const again: TdEvent = { kind: 'tool-start', at: night, ...b, toolUseId: 'r9', tool: 'Read', input: { file_path: '/src/b.ts' }, agentId: 'a1', agentType: 'Explore' }
  const stop: TdEvent = { kind: 'helper-stop', at: night + 65_000, ...b, agentId: 'a1', agentType: 'Explore' }
  useUi.setState({ events: { t: [...helperEvents(), again, stop] }, settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, agentsView: 'tree' } } })
  render(<AgentsTab ticketId="t" />)
  const row = screen.getAllByRole('treeitem')[1]!
  expect(row.querySelector('.tree-time')?.textContent).toBe('ran 1m 5s')
  fireEvent.click(row)
  expect(screen.getByRole('complementary').querySelector('.helper-detail-facts')?.textContent).toContain('Ran1m 5s')
  act(() => useUi.setState({ settings: null }))
})

it('a ticket whose process is gone has no running helper, though quitting the app wrote no event', () => {
  useUi.setState({ events: { t: helperEvents().slice(0, 3) }, status: { t: 'working' }, tickets: { t: { id: 't', source: 'manual', key: 'TD-1', title: 'x', sessionId: 's', createdAt: 1, updatedAt: 1, done: false } }, running: ['t'] })
  render(<AgentsTab ticketId="t" />)
  expect(screen.getByText('1 running · 0 done')).toBeTruthy()
  act(() => useUi.setState({ running: [] }))
  expect(screen.getByText('0 running · 1 done')).toBeTruthy()
})
