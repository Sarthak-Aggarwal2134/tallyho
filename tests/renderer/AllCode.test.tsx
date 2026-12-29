import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiagramGraph } from '@shared/diagram/types'
import type { TdEvent } from '@shared/events'
import { changedCountOf, DEFAULT_RELATIONS, impactGraph } from '@shared/impactGraph'
import type { ImpactResult, TdApi } from '@shared/ipc'
import { defaultSettings, type Appearance } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { AllCode } from '../../src/renderer/src/dashboard/AllCode'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

// A stand-in canvas: lists the node labels (with a folded box's count), lets a test click a "+N" bubble and toggle a folder.
vi.mock('../../src/renderer/src/diagram/DiagramCanvas', () => ({
  DiagramCanvas: ({
    graph,
    preset,
    onMoreClick,
    onToggleGroup
  }: {
    graph: DiagramGraph
    preset?: string
    onMoreClick?(id: string): void
    onToggleGroup?(id: string): void
  }) => (
    <div data-testid="canvas" data-preset={preset ?? 'folders'} data-nested={String(graph.nodes.some((n) => n.parentId !== undefined))}>
      <ul>
        {graph.nodes.map((n) => (
          <li key={n.id}>{n.meta?.['folded'] === 'true' ? `${n.label} (${n.sublabel ?? ''})` : n.label}</li>
        ))}
      </ul>
      <button onClick={() => onMoreClick?.('x')}>bubble</button>
      <button onClick={() => onToggleGroup?.('dir:client')}>toggle client</button>
    </div>
  )
}))

const graph: DiagramGraph = {
  nodes: [
    { id: 'dir:client', kind: 'group', label: 'client/', tone: 'neutral' },
    { id: 'backoff', parentId: 'dir:client', kind: 'item', label: 'backoff()', tone: 'changed' },
    { id: 'req', parentId: 'dir:client', kind: 'item', label: '.request()', tone: 'impacted' },
    { id: 'm', kind: 'more', label: '+9', tone: 'neutral', hidden: 9 }
  ],
  edges: []
}
const ok = (over: Partial<Extract<ImpactResult, { kind: 'ok' }>> = {}): ImpactResult => ({
  kind: 'ok',
  graph,
  changedCount: 1,
  total: 11,
  truncated: true,
  ...over
})

let impact: ReturnType<typeof vi.fn>
beforeEach(() => {
  impact = vi.fn().mockResolvedValue(ok())
  setApi({ graph: { impact }, settings: fakeSettings() } as unknown as TdApi)
  useUi.setState({ tickets: {}, events: {}, settings: null })
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('AllCode', () => {
  it('loads with depth 2 and cap 60 and draws the graph with the legend, with nothing to build or wait for', async () => {
    render(<AllCode ticketId="t" />)
    expect(screen.getByText('Reading the code…')).toBeTruthy()
    expect(await screen.findByText('backoff()')).toBeTruthy()
    expect(impact).toHaveBeenCalledWith('t', { depth: 2, cap: 60 })
    expect(screen.queryByRole('button', { name: /graph/i })).toBeNull()
    expect(screen.queryByText(/matched roughly/)).toBeNull()
    expect(screen.getByRole('list', { name: 'Legend' }).textContent).toMatch(/Changed.*Depends on it.*Uses.*More/)
    expect(screen.getByText('1 changed · 2 of 11 shown')).toBeTruthy()
  })

  it('says when lines are matched roughly', async () => {
    impact.mockResolvedValue(ok({ approximate: true }))
    render(<AllCode ticketId="t" />)
    expect((await screen.findByText('Some lines are matched roughly.')).className).not.toContain('is-error')
  })

  it('a failed reload keeps the last picture and says why', async () => {
    render(<AllCode ticketId="t" />)
    await screen.findByText('backoff()')
    impact.mockRejectedValueOnce(new Error('boom'))
    fireEvent.change(screen.getByRole('slider', { name: 'Depth' }), { target: { value: '3' } })
    await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent?.includes('boom'))).toBe(true))
    expect(screen.getByText('backoff()')).toBeTruthy()
  })

  it('says how many folders the changed nodes are folded into', async () => {
    const card = (id: string, hidden: number): DiagramGraph['nodes'][number] => ({ id, kind: 'item', label: `${id}/`, tone: 'changed', hidden })
    const caller = graph.nodes.filter((n) => n.id === 'req')
    impact.mockResolvedValue(ok({ changedCount: 300, total: 400, graph: { nodes: [card('api', 200), card('db', 100), ...caller], edges: [] } }))
    render(<AllCode ticketId="t" />)
    expect(await screen.findByText('300 changed, in 2 folders · 301 of 400 shown')).toBeTruthy()
    cleanup()
    impact.mockResolvedValue(ok({ changedCount: 300, total: 300, graph: { nodes: [card('api', 300)], edges: [] } }))
    render(<AllCode ticketId="t" />)
    expect(await screen.findByText('300 changed, in 1 folder · 300 of 300 shown')).toBeTruthy()
  })

  it.each([
    ['cards when they stand for more than one folder each', (i: number) => `app${i % 3}/p${i}/x.ts`, '300 changed, in 3 cards · 300 of 300 shown'],
    ['one card for folders that have nothing around them', (i: number) => `top${i}/x.ts`, '300 changed, in 1 card · 300 of 300 shown'],
    ['folders while each has a card of its own', (i: number) => `src/p${i % 20}/x.ts`, '300 changed, in 20 folders · 300 of 300 shown']
  ])('counts %s', async (_what, fileOf, words) => {
    const nodes = Array.from({ length: 300 }, (_, i) => ({ id: `n${i}`, label: `f${i}()`, file: fileOf(i), line: 1 }))
    const source = { dir: '/r', path: '/r/graph.json', stamp: '1' }
    const folded = impactGraph({ nodes, edges: [], source }, nodes.map((n) => ({ file: n.file, start: 1, end: 1 })), { depth: 2, cap: 60, relations: DEFAULT_RELATIONS })
    impact.mockResolvedValue(ok({ changedCount: changedCountOf(folded), total: 300, graph: folded }))
    render(<AllCode ticketId="t" />)
    expect(await screen.findByText(words)).toBeTruthy()
  })

  it('names the default branch when nothing differs from it', async () => {
    impact.mockResolvedValue({ kind: 'empty', reason: 'no-changes', sameAs: 'develop' })
    render(<AllCode ticketId="t" />)
    expect(await screen.findByText('Everything here is already in develop.')).toBeTruthy()
    expect(screen.queryByText('Nothing changed yet')).toBeNull()
    expect(screen.queryByText(/Once this ticket edits code/)).toBeNull()
  })

  it('says nothing about the line matching when everything is in the default branch', async () => {
    impact.mockResolvedValue({ kind: 'empty', reason: 'no-changes', sameAs: 'main', approximate: true })
    render(<AllCode ticketId="t" />)
    expect(await screen.findByText('Everything here is already in main.')).toBeTruthy()
    expect(screen.queryByText(/matched roughly/)).toBeNull()
  })

  it('says so when nothing can be drawn and the lines are matched roughly', async () => {
    impact.mockResolvedValue({ kind: 'empty', reason: 'no-changes', approximate: true })
    render(<AllCode ticketId="t" />)
    expect(await screen.findByText('Nothing changed yet')).toBeTruthy()
    expect(screen.getByText('Some lines are matched roughly.')).toBeTruthy()
  })

  it('re-queries when the depth slider moves', async () => {
    render(<AllCode ticketId="t" />)
    await screen.findByText('backoff()')
    fireEvent.change(screen.getByRole('slider', { name: 'Depth' }), { target: { value: '3' } })
    await waitFor(() => expect(impact).toHaveBeenLastCalledWith('t', { depth: 3, cap: 60 }))
  })

  it('Show more raises the cap by 60 up to 240, and is off when nothing was cut', async () => {
    render(<AllCode ticketId="t" />)
    await screen.findByText('backoff()')
    const more = screen.getByRole('button', { name: 'Show more' }) as HTMLButtonElement
    for (const cap of [120, 180, 240]) {
      fireEvent.click(more)
      await waitFor(() => expect(impact).toHaveBeenLastCalledWith('t', { depth: 2, cap }))
    }
    expect(more.disabled).toBe(true)
    cleanup()
    impact.mockResolvedValue(ok({ truncated: false }))
    render(<AllCode ticketId="t" />)
    await screen.findByText('backoff()')
    expect((screen.getByRole('button', { name: 'Show more' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('a +N bubble opens up more, like Show more', async () => {
    render(<AllCode ticketId="t" />)
    await screen.findByText('backoff()')
    fireEvent.click(screen.getByRole('button', { name: 'bubble' }))
    await waitFor(() => expect(impact).toHaveBeenLastCalledWith('t', { depth: 2, cap: 120 }))
  })

  it('says in one line that it knows no language here, and that the rest still works', async () => {
    impact.mockResolvedValue({ kind: 'empty', reason: 'no-code' })
    render(<AllCode ticketId="t" />)
    const line = await screen.findByText('The app knows no language in this repository, so there is nothing to draw. The board and the story still work.')
    expect(line.tagName).toBe('P')
    expect(screen.queryByRole('button', { name: /Build|Refresh/ })).toBeNull()
  })

  it('shows the other empty states', async () => {
    impact.mockResolvedValue({ kind: 'empty', reason: 'no-changes' })
    render(<AllCode ticketId="t" />)
    expect(await screen.findByText('Nothing changed yet')).toBeTruthy()
    cleanup()
    impact.mockResolvedValue({ kind: 'empty', reason: 'no-worktree' })
    render(<AllCode ticketId="t" />)
    expect(await screen.findByText("This ticket hasn't started")).toBeTruthy()
  })

  it('says so when the graph cannot be loaded, and retries', async () => {
    impact.mockRejectedValueOnce(new Error('The code index stopped.'))
    render(<AllCode ticketId="t" />)
    expect((await screen.findByRole('alert')).textContent).toContain('The code index stopped.')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('backoff()')).toBeTruthy()
  })

  it('folds a folder into one box when its label is clicked, and opens it again (M5)', async () => {
    render(<AllCode ticketId="t" />)
    await screen.findByText('backoff()')
    fireEvent.click(screen.getByRole('button', { name: 'toggle client' }))
    expect(await screen.findByText('client/ (2 items)')).toBeTruthy()
    expect(screen.queryByText('backoff()')).toBeNull()
    // Folding is drawn here: nothing is asked of main again.
    const calls = impact.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'toggle client' }))
    expect(await screen.findByText('backoff()')).toBeTruthy()
    expect(impact.mock.calls.length).toBe(calls)
  })

  it('re-queries after each turn-stop', async () => {
    render(<AllCode ticketId="t" />)
    await screen.findByText('backoff()')
    const before = impact.mock.calls.length
    act(() => useUi.setState({ events: { t: [{ kind: 'turn-stop', at: 1, sessionId: 's', backgroundTasks: [] }] } }))
    await waitFor(() => expect(impact.mock.calls.length).toBe(before + 1))
  })

  it('depth slider, cap and "+N" bubbles work in all three presets', async () => {
    const views: Array<Appearance['graphView']> = ['folders', 'left-right', 'rings']
    for (const view of views) {
      cleanup()
      impact.mockClear()
      useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, graphView: view } } })
      render(<AllCode ticketId="t" />)
      await screen.findByText('backoff()')
      const canvas = screen.getByTestId('canvas')
      expect(canvas.getAttribute('data-preset'), view).toBe(view)
      // Folders draws the folder boxes; Left to right and Rings draw none.
      expect(screen.queryByText('client/') !== null, view).toBe(view === 'folders')
      expect(canvas.getAttribute('data-nested'), view).toBe(String(view === 'folders'))
      expect(screen.getByText('+9')).toBeTruthy()
      expect(screen.getByRole('list', { name: 'Legend' })).toBeTruthy()

      fireEvent.change(screen.getByRole('slider', { name: 'Depth' }), { target: { value: '3' } })
      await waitFor(() => expect(impact).toHaveBeenLastCalledWith('t', { depth: 3, cap: 60 }))
      fireEvent.click(screen.getByRole('button', { name: 'Show more' }))
      await waitFor(() => expect(impact).toHaveBeenLastCalledWith('t', { depth: 3, cap: 120 }))
      fireEvent.click(screen.getByRole('button', { name: 'bubble' }))
      await waitFor(() => expect(impact).toHaveBeenLastCalledWith('t', { depth: 3, cap: 180 }))
    }
  })

  it('folds folders only in the Folders view', async () => {
    useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, graphView: 'rings' } } })
    render(<AllCode ticketId="t" />)
    await screen.findByText('backoff()')
    fireEvent.click(screen.getByRole('button', { name: 'toggle client' }))
    expect(screen.queryByText('client/ (2 items)')).toBeNull()
    expect(screen.getByText('backoff()')).toBeTruthy()
  })
})

describe('every function keeps up with the ticket', () => {
  const NOW = 1_797_900_000_000
  const s = { sessionId: 's' }
  const ticket: Ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'Fix it', sessionId: 's', repoPath: '/r', worktreePath: '/r/wt', createdAt: 1, updatedAt: 1, done: false }
  const launched: TdEvent = { kind: 'session-launched', at: NOW, ...s, mode: 'new' }
  const prompt: TdEvent = { kind: 'prompt', at: NOW + 1, ...s, text: 'go', fromHelper: false }
  const settle = (): Promise<void> => act(async () => void (await Promise.resolve()))
  it('asks again when the ticket gets its worktree', async () => {
    impact.mockResolvedValue({ kind: 'empty', reason: 'no-worktree' })
    const fresh: Ticket = { ...ticket }
    delete fresh.worktreePath
    delete fresh.sessionId
    useUi.getState().setTickets([fresh])
    render(<AllCode ticketId="t" />)
    await settle()
    expect(screen.getByText("This ticket hasn't started")).toBeTruthy()
    act(() => {
      useUi.getState().upsertTicket({ ...ticket, updatedAt: 2 })
      useUi.getState().setRunning(['t'])
      useUi.getState().appendEvents([['t', launched], ['t', prompt]])
    })
    await settle()
    expect(impact).toHaveBeenCalledTimes(2)
  })

  it.each<[string, TdEvent]>([
    ['by Esc', { kind: 'interrupt', at: NOW + 3, ...s }],
    ['on an error', { kind: 'turn-failed', at: NOW + 3, ...s }]
  ])('asks again when a turn ends %s, and not before', async (_how, end) => {
    useUi.getState().setTickets([ticket])
    useUi.setState({ events: { t: [launched, prompt] } })
    render(<AllCode ticketId="t" />)
    await settle()
    act(() => useUi.getState().appendEvents([['t', { kind: 'tool-end', at: NOW + 2, ...s, toolUseId: 'e', tool: 'Edit' }]]))
    await settle()
    expect(impact).toHaveBeenCalledTimes(1)
    act(() => useUi.getState().appendEvents([['t', end]]))
    await settle()
    expect(impact).toHaveBeenCalledTimes(2)
  })
})
