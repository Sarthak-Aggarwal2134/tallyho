import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultSettings, type Settings } from '@shared/settings'
import type { TicketSummary } from '@shared/summary'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { Dashboard } from '../../src/renderer/src/dashboard/Dashboard'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'
import { fakeSide } from './sideFake'
import { fakeMemory } from './memoryFake'

const ticket = (id: string): Ticket => ({ id, source: 'manual', key: id, title: `Title ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false })

beforeEach(() => {
  // Never resolves for B and rejects for A, so A has a problem and B stays untouched.
  const resume = vi.fn((id: string) => (id === 'A' ? Promise.reject(new Error('A would not resume')) : new Promise<Ticket>(() => undefined)))
  setApi({
    memory: fakeMemory(),
    tickets: { resume },
    side: fakeSide(),
    summary: { read: async () => null, requestRefresh: async () => undefined },
    terminal: { prefillPending: async () => false },
    system: { onNotice: () => () => undefined }
  } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  useUi.getState().setTickets([ticket('A'), ticket('B')])
  useUi.setState({ running: [], tab: 'why', selectedId: 'A' })
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('Dashboard actions', () => {
  it('does not carry one ticket\'s error or busy state over to the next', async () => {
    render(<Dashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    // Kept with A, for its terminal area: the header shows nothing, since Flip hides it by then.
    await waitFor(() => expect(useUi.getState().startProblem).toEqual({ A: { message: 'A would not resume' } }))
    expect(screen.queryByRole('alert')).toBeNull()

    act_select('B')
    await waitFor(() => expect(screen.getByText('Title B')).toBeTruthy())
    expect(screen.queryByRole('alert')).toBeNull()
    expect((screen.getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('does not disable the next ticket\'s Resume while the first one is resuming', async () => {
    useUi.setState({ selectedId: 'B' }) // B's resume never settles: it stays busy
    render(<Dashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    await waitFor(() => expect((screen.getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(true))
    act_select('A')
    await waitFor(() => expect(screen.getByText('Title A')).toBeTruthy())
    expect((screen.getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(false)
  })
})

// The ticket rows are two lines with no buttons (v1.1 shell), so Start, Resume and Mark done live in the header.
describe('Dashboard header actions', () => {
  const plain = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: `Title ${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })

  it('offers Start without a session and Resume for an ended session', () => {
    useUi.getState().setTickets([plain('N'), plain('E', { sessionId: 's-e' })])
    useUi.setState({ selectedId: 'N' })
    const { rerender } = render(<Dashboard />)
    expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Mark done' })).toBeTruthy()
    act_select('E')
    rerender(<Dashboard />)
    expect(screen.getByRole('button', { name: 'Resume' })).toBeTruthy()
  })

  it('offers neither Start nor Resume while the session is running', () => {
    useUi.setState({ running: ['A'] })
    render(<Dashboard />)
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull()
  })

  it('disables Start and explains why when Claude Code has a problem', () => {
    useUi.getState().setTickets([plain('N')])
    useUi.setState({ selectedId: 'N', claudeProblem: 'Claude Code is not installed' })
    render(<Dashboard />)
    const start = screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement
    expect(start.disabled).toBe(true)
    expect(start.title).toBe('Claude Code is not installed')
  })
})

function act_select(id: string): void {
  act(() => useUi.getState().select(id))
}

describe('Dashboard time lines', () => {
  const NOW = 1_700_000_000_000
  const sum = { why: { short: 'W.' }, what: { short: 'x' }, sideEffects: { short: 'x' }, architecture: { short: 'x' }, impact: { short: 'x' }, updatedAt: NOW - 2 * 60_000 }

  beforeEach(() => {
    vi.spyOn(Date, 'now').mockReturnValue(NOW)
    setApi({
      memory: fakeMemory(),
      settings: fakeSettings(),
      side: fakeSide(),
      summary: { read: async () => sum, requestRefresh: async () => undefined },
      terminal: { prefillPending: async () => false },
      system: { onNotice: () => () => undefined }
    } as unknown as TdApi)
    useUi.getState().setTickets([{ ...ticket('A'), updatedAt: NOW - 12 * 60_000 }])
    useUi.setState({ running: [], selectedId: 'A' })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('why tab shows one "summary from" line and no second updated line', async () => {
    useUi.setState({ tab: 'why' })
    render(<Dashboard />)
    await screen.findByText('W.')
    expect(await screen.findByText('summary from 2 min ago')).toBeTruthy()
    expect(screen.queryByText(/updated 12 min ago/i)).toBeNull()
    expect(screen.queryByText(/^Updated /)).toBeNull()
  })

  it('why tab shows no time line when there is no summary', async () => {
    setApi({ memory: fakeMemory(), side: fakeSide(), settings: fakeSettings(), summary: { read: async () => null, requestRefresh: async () => undefined }, terminal: { prefillPending: async () => false }, system: { onNotice: () => () => undefined } } as unknown as TdApi)
    useUi.setState({ tab: 'why' })
    render(<Dashboard />)
    await screen.findByText(/hasn't written about this change yet/)
    expect(screen.queryByText(/summary from/)).toBeNull()
    expect(screen.queryByText(/updated/i)).toBeNull()
  })

  it('other tabs keep "updated N ago"', () => {
    vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
    useUi.setState({ tab: 'agents' })
    render(<Dashboard />)
    expect(screen.getByText('updated 12 min ago')).toBeTruthy()
    expect(screen.queryByText(/summary from/)).toBeNull()
  })

  it.each([
    ['a second ago', NOW - 1_000, 'updated just now'],
    ['after the last tick of the 30 s clock', NOW + 20_000, 'updated just now'],
    ['three minutes ago', NOW - 3 * 60_000, 'updated 3 min ago'],
    ['before the ticket itself changed', NOW - 60 * 60_000, 'updated 12 min ago']
  ])('"updated N ago" follows the work: an event %s', (_name, at, text) => {
    vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
    useUi.setState({ tab: 'agents', running: ['A'], events: { A: [{ kind: 'prompt', at, sessionId: 's-A', text: 'go', fromHelper: false }] }, status: { A: 'working' } })
    render(<Dashboard />)
    expect(document.querySelector('.tabs-updated')?.textContent).toBe(text)
  })
})

describe('Graph view switch', () => {
  it('the Graph tab opens on the board, and Every function offers Folders, Left to right and Rings, and leads back; each choice is saved', async () => {
    const settings = fakeSettings()
    setApi({
      memory: fakeMemory(),
      settings,
      graph: { change: () => new Promise(() => undefined), impact: () => new Promise(() => undefined), refresh: vi.fn() },
      side: fakeSide(),
      summary: { read: async () => null, requestRefresh: async () => undefined },
      terminal: { prefillPending: async () => false },
      system: { onNotice: () => () => undefined }
    } as unknown as TdApi)
    useUi.getState().setSettings(defaultSettings)
    useUi.setState({ tab: 'graph', selectedId: 'A' })
    render(<Dashboard />)
    const shows = screen.getByRole('radiogroup', { name: 'What the graph shows' })
    expect(within(shows).getAllByRole('radio').map((r) => [r.textContent, r.getAttribute('aria-checked')])).toEqual([['Board', 'true'], ['Story', 'false']])
    expect(screen.getByRole('button', { name: 'Open the board in its own window' })).toBeTruthy()
    expect(screen.queryByRole('radiogroup', { name: 'Graph view' })).toBeNull()
    fireEvent.click(within(shows).getByRole('radio', { name: 'Story' }))
    await waitFor(() => expect(settings.patch).toHaveBeenCalledWith({ appearance: { graphPage: 'story' } }))
    fireEvent.click(screen.getByRole('button', { name: 'Every function', pressed: false }))
    await waitFor(() => expect(settings.patch).toHaveBeenCalledWith({ appearance: { graphPage: 'functions' } }))
    expect(document.querySelector('.tab-panel.is-fill .graph-tab')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Open the graph in its own window' })).toBeTruthy()
    settings.patch.mockClear()
    const group = screen.getByRole('radiogroup', { name: 'Graph view' })
    expect(within(group).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Folders', 'Left to right', 'Rings'])
    expect(within(group).getByRole('radio', { name: 'Folders' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(within(group).getByRole('radio', { name: 'Rings' }))
    expect(useUi.getState().settings?.appearance.graphView).toBe('rings')
    await waitFor(() => expect(settings.patch).toHaveBeenCalledTimes(1))
    expect(settings.patch).toHaveBeenCalledWith({ appearance: { graphView: 'rings' } })
    fireEvent.click(screen.getByRole('button', { name: 'Every function', pressed: true }))
    // Back to where one came from.
    expect(useUi.getState().settings?.appearance.graphPage).toBe('story')
    // Only the Graph tab has it.
    act(() => useUi.setState({ tab: 'why' }))
    expect(screen.queryByRole('radiogroup', { name: 'Graph view' })).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'What the graph shows' })).toBeNull()
  })
})

describe('the mark for a story that nobody has opened', () => {
  const NEWS = 'Story, with something you have not opened'
  const field = { short: '' }
  const told = (headline: string, over: Partial<TicketSummary> = {}): TicketSummary => ({
    ...{ why: field, what: field, sideEffects: field, architecture: field, impact: field, updatedAt: 1 },
    story: { headline, scenes: [{ when: 'It fails', steps: [{ side: 'after', kind: 'again', text: 'It tries again' }] }] },
    ...over
  })
  let summaries: Record<string, TicketSummary | null>
  const saves = (graphPage: 'board' | 'functions'): Settings => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, graphPage } })
  const mount = async (): Promise<void> => {
    render(<Dashboard />)
    await settle()
  }
  const settle = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 5))))
  const isMarked = (): boolean => screen.queryByRole('radio', { name: NEWS }) !== null
  const show = async (name: string | RegExp): Promise<void> => {
    fireEvent.click(screen.getByRole('radio', { name }))
    await settle()
  }
  beforeEach(() => {
    localStorage.clear()
    summaries = { A: told('One'), B: null }
    setApi({
      memory: fakeMemory(),
      settings: fakeSettings(saves('functions')),
      graph: { change: async () => ({ kind: 'ok', files: [], repo: '/r', graph: { kind: 'none' } }), impact: () => new Promise(() => undefined) },
      side: fakeSide(),
      summary: { read: async (id: string) => summaries[id] ?? null },
      terminal: { prefillPending: async () => false },
      system: { onNotice: () => () => undefined }
    } as unknown as TdApi)
    useUi.getState().setSettings(saves('functions'))
    useUi.setState({ tab: 'graph', selectedId: 'A' })
  })
  afterEach(() => localStorage.clear())

  it('stands on "Story" until it was opened once, also after a restart', async () => {
    await mount()
    expect(isMarked()).toBe(true)
    await show(NEWS)
    expect(isMarked()).toBe(false)
    await show('Board')
    expect(isMarked()).toBe(false)
    cleanup()
    await mount()
    expect(isMarked()).toBe(false)
  })

  it('comes back with another story, but not when the same one is sent again', async () => {
    await mount()
    await show(NEWS)
    await show('Board')
    const written = async (summary: TicketSummary): Promise<void> => {
      summaries['A'] = summary
      act(() => useUi.getState().appendEvent('A', { kind: 'summary-updated', at: summary.updatedAt, sessionId: 's-A' }))
      await settle()
    }
    await written(told('One', { updatedAt: 2, storyAt: 2 }))
    expect(isMarked()).toBe(false)
    await written(told('Two', { updatedAt: 3 }))
    expect(isMarked()).toBe(true)
  })

  it('is each ticket\'s own, and there is none without a story that can be played', async () => {
    summaries['B'] = told('One')
    await mount()
    await show(NEWS)
    await show('Board')
    act(() => useUi.setState({ selectedId: 'B' }))
    await settle()
    expect(isMarked()).toBe(true)
    for (const none of [null, told('x', { story: undefined }), told('x', { story: { headline: 'Same as before', scenes: [] } })]) {
      cleanup()
      summaries['B'] = none
      await mount()
      expect(isMarked()).toBe(false)
    }
  })

  it('does not count as opened while the settings are on their way, as the board is only the first guess then', async () => {
    useUi.setState({ settings: null })
    await mount()
    act(() => useUi.getState().setSettings(saves('functions')))
    await settle()
    expect(isMarked()).toBe(true)
  })

  it('is on no other tab, and bears a damaged note of what was opened', async () => {
    localStorage.setItem('td.storiesOpened', '[1,')
    await mount()
    expect(isMarked()).toBe(true)
    await show(NEWS)
    await show('Board')
    expect(isMarked()).toBe(false)
    act(() => useUi.setState({ tab: 'why' }))
    expect(document.querySelector('.preset-mark')).toBeNull()
  })
})

describe('the mark on Overview, for whoever has Why / Impact open on "Change by change"', () => {
  const NEWS = 'Overview, with something you have not opened'
  const field = { short: 'x' }
  const told = (over: Partial<TicketSummary> = {}): TicketSummary => ({ why: field, what: field, sideEffects: field, architecture: field, impact: field, updatedAt: 1, ...over })
  const WAYS = [{ name: 'Wait', gist: 'g', isTaken: true, weighed: 'working' as const }]
  const IDEAS = [{ name: 'Safe twice', kind: 'twice' as const, what: 'w' }]
  let summaries: Record<string, TicketSummary | null>
  const saves = (whyView: 'cards' | 'by-change'): Settings => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, whyView } })
  const settle = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 5))))
  const isMarked = (): boolean => screen.queryByRole('radio', { name: NEWS }) !== null
  const show = async (name: string | RegExp): Promise<void> => {
    fireEvent.click(screen.getByRole('radio', { name }))
    await settle()
  }
  const go = async (selectedId: string): Promise<void> => {
    act(() => useUi.setState({ selectedId }))
    await settle()
  }
  const written = async (id: string, summary: TicketSummary): Promise<void> => {
    summaries[id] = summary
    act(() => useUi.getState().appendEvent(id, { kind: 'summary-updated', at: summary.updatedAt, sessionId: `s-${id}` }))
    await settle()
  }
  const mount = async (view: 'cards' | 'by-change' = 'by-change'): Promise<void> => {
    useUi.getState().setSettings(saves(view))
    render(<Dashboard />)
    await settle()
  }
  beforeEach(() => {
    localStorage.clear()
    summaries = { A: told({ ways: WAYS }), B: told() }
    setApi({
      memory: fakeMemory(),
      settings: fakeSettings(saves('by-change')),
      graph: { change: async () => ({ kind: 'empty', reason: 'no-worktree' }) },
      side: fakeSide(),
      summary: { read: async (id: string) => summaries[id] ?? null },
      terminal: { prefillPending: async () => false },
      system: { onNotice: () => () => undefined }
    } as unknown as TdApi)
    useUi.setState({ tab: 'why', selectedId: 'A' })
  })
  afterEach(() => localStorage.clear())

  it('stands there until Overview was opened once, also after a restart', async () => {
    await mount()
    expect(isMarked()).toBe(true)
    expect(document.querySelectorAll('.preset-mark')).toHaveLength(1)
    await show(NEWS)
    expect(isMarked()).toBe(false)
    await show('Change by change')
    expect(isMarked()).toBe(false)
    cleanup()
    await mount()
    expect(isMarked()).toBe(false)
  })

  it('is there once for all tickets for the chat, and for the ways and the ideas on each ticket that has them', async () => {
    summaries['A'] = told()
    await mount()
    expect(isMarked()).toBe(true)
    await show(NEWS)
    await show('Change by change')
    await go('B')
    expect(isMarked()).toBe(false)
    await written('B', told({ updatedAt: 2, ways: [], ideas: [] }))
    expect(isMarked()).toBe(false)
    await written('B', told({ updatedAt: 3, ideas: IDEAS }))
    expect(isMarked()).toBe(true)
    await show(NEWS)
    await show('Change by change')
    // The same ones again are nothing new, and others are.
    await written('B', told({ updatedAt: 4, waysAt: 4, ideasAt: 4, ideas: IDEAS }))
    expect(isMarked()).toBe(false)
    await written('B', told({ updatedAt: 5, ideas: IDEAS, ways: WAYS }))
    expect(isMarked()).toBe(true)
    await go('A')
    expect(isMarked()).toBe(false)
  })

  it('never stands on the view that is open, and what is written while that is Overview was seen there', async () => {
    await mount('cards')
    expect(isMarked()).toBe(false)
    await written('A', told({ updatedAt: 2, ways: WAYS, ideas: IDEAS }))
    await show('Change by change')
    expect(isMarked()).toBe(false)
  })

  it('does not go while the settings are on their way, as Overview is only the first guess then', async () => {
    useUi.setState({ settings: null })
    render(<Dashboard />)
    await settle()
    act(() => useUi.getState().setSettings(saves('by-change')))
    await settle()
    expect(isMarked()).toBe(true)
  })
})
