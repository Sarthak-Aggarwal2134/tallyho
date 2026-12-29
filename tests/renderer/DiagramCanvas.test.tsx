import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import type { DiagramGraph, LayoutBox, LayoutEngine } from '@shared/diagram/types'
import { DiagramCanvas } from '../../src/renderer/src/diagram/DiagramCanvas'
import { THREAD_STEPS } from '../../src/renderer/src/diagram/threadPoints'

// React Flow itself, with the zoom floor it is given recorded on each render.
const flowMinZoom = vi.hoisted((): Array<number | undefined> => [])
vi.mock('@xyflow/react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@xyflow/react')>()
  const { createElement } = await import('react')
  return {
    ...actual,
    ReactFlow: (props: { minZoom?: number }) => {
      flowMinZoom.push(props.minZoom)
      return createElement(actual.ReactFlow as unknown as (p: object) => null, props)
    }
  }
})

// The canvas's own size (its `.diagram` wrapper); tests set it to 0 to stand for a hidden tab.
let canvasSize = 800
/** Its height, where that is another one than its width; React Flow itself is as large as the canvas then, and not 100 by 100. */
let canvasHeight: number | null = null
const isCanvas = (el: HTMLElement): boolean => el.classList.contains('diagram') || (canvasHeight !== null && el.classList.contains('react-flow__renderer'))
// Every live observer, so a test can announce a size change.
const observers = new Set<{ fire(): void }>()
const announceResize = (): void => observers.forEach((o) => o.fire())

// React Flow needs a few browser APIs jsdom lacks (see reactflow.dev "Testing").
beforeAll(() => {
  class ResizeObserverShim {
    private readonly targets = new Set<Element>()
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element): void {
      this.targets.add(target)
      observers.add(this)
      setTimeout(() => this.callback([{ target } as ResizeObserverEntry], this as unknown as ResizeObserver), 0)
    }
    fire(): void {
      if (this.targets.size > 0) this.callback([...this.targets].map((target) => ({ target }) as ResizeObserverEntry), this as unknown as ResizeObserver)
    }
    unobserve(target: Element): void {
      this.targets.delete(target)
    }
    disconnect(): void {
      this.targets.clear()
      observers.delete(this)
    }
  }
  class DOMMatrixReadOnlyShim {
    m22 = 1
  }
  vi.stubGlobal('ResizeObserver', ResizeObserverShim)
  vi.stubGlobal('DOMMatrixReadOnly', DOMMatrixReadOnlyShim)
  Object.defineProperties(HTMLElement.prototype, {
    offsetHeight: { configurable: true, get(this: HTMLElement) { return isCanvas(this) ? (canvasHeight ?? canvasSize) : parseFloat(this.style.height) || 1 } },
    offsetWidth: { configurable: true, get(this: HTMLElement) { return isCanvas(this) ? canvasSize : parseFloat(this.style.width) || 1 } }
  })
  Object.defineProperty(SVGElement.prototype, 'getBBox', {
    configurable: true,
    value: () => ({ x: 0, y: 0, width: 0, height: 0 })
  })
  if (!window.matchMedia) {
    vi.stubGlobal('matchMedia', (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
      onchange: null,
      dispatchEvent: () => false
    }))
  }
})
afterEach(() => {
  cleanup()
  canvasSize = 800
  canvasHeight = null
})

/** Lays nodes out in a column; counts calls. */
function countingEngine(): LayoutEngine & { calls: number } {
  const engine = {
    calls: 0,
    layout(g: DiagramGraph): Promise<Map<string, LayoutBox>> {
      engine.calls += 1
      const boxes = new Map<string, LayoutBox>()
      g.nodes.forEach((n, i) => {
        const size = n.kind === 'group' ? { width: 400, height: 400 } : n.kind === 'more' ? { width: 96, height: 32 } : { width: 180, height: 48 }
        boxes.set(n.id, { x: 12, y: 28 + i * 60, ...size })
      })
      return Promise.resolve(boxes)
    }
  }
  return engine
}

const graph = (): DiagramGraph => ({
  nodes: [
    { id: 'G', kind: 'group', label: 'client', tone: 'neutral' },
    { id: 'a', parentId: 'G', kind: 'item', label: 'retry', sublabel: 'client/retry.py', tone: 'changed' },
    { id: 'b', kind: 'item', label: 'backoff', tone: 'impacted' },
    { id: 'm', kind: 'more', label: '+12', tone: 'neutral', hidden: 12 }
  ],
  edges: [
    { id: 'ab', source: 'a', target: 'b' },
    { id: 'mb', source: 'm', target: 'b', count: 3 }
  ]
})

const ready = (container: HTMLElement): Promise<void> =>
  waitFor(() => expect(container.querySelector('.diagram')?.getAttribute('data-layout')).toBe('ready'))

describe('DiagramCanvas', () => {
  it('lays out once per structure: tone and label changes re-render in place, an added edge lays out again', async () => {
    const engine = countingEngine()
    const { container, rerender } = render(<DiagramCanvas graph={graph()} direction="RIGHT" engine={engine} />)
    await ready(container)
    expect(await screen.findByText('retry')).toBeTruthy()
    expect(engine.calls).toBe(1)

    const restyled = graph()
    restyled.nodes[1] = { ...restyled.nodes[1]!, label: 'retry (edited)', tone: 'done' }
    rerender(<DiagramCanvas graph={restyled} direction="RIGHT" engine={engine} />)
    expect(await screen.findByText('retry (edited)')).toBeTruthy()
    expect(container.querySelector('.diagram-item.tone-done')).not.toBeNull()
    expect(engine.calls).toBe(1)

    const grown = graph()
    grown.edges.push({ id: 'Gb', source: 'G', target: 'b' })
    rerender(<DiagramCanvas graph={grown} direction="RIGHT" engine={engine} />)
    await waitFor(() => expect(engine.calls).toBe(2))

    rerender(<DiagramCanvas graph={grown} direction="DOWN" engine={engine} />)
    await waitFor(() => expect(engine.calls).toBe(3))
  })

  it('passes the preset to the engine, and lays out again when the preset or, outside Folders, a rank changes', async () => {
    const engine = countingEngine()
    const seen: Array<string | undefined> = []
    const recording: LayoutEngine = {
      layout: (g, o) => {
        seen.push(o.preset)
        return engine.layout(g, o)
      }
    }
    const flat = (): DiagramGraph => ({
      nodes: [
        { id: 'a', kind: 'item', label: 'retry', tone: 'changed', meta: { depth: '0' } },
        { id: 'b', kind: 'item', label: 'backoff', tone: 'impacted', meta: { depth: '1' } }
      ],
      edges: [{ id: 'ba', source: 'b', target: 'a' }]
    })
    const { container, rerender } = render(<DiagramCanvas graph={flat()} direction="RIGHT" preset="left-right" engine={recording} />)
    await ready(container)
    expect(seen).toEqual(['left-right'])
    rerender(<DiagramCanvas graph={flat()} direction="RIGHT" preset="rings" engine={recording} />)
    await waitFor(() => expect(seen).toEqual(['left-right', 'rings']))
    // backoff() joins the change: the same structure, but it moves to the centre.
    const moved = flat()
    moved.nodes[1] = { ...moved.nodes[1]!, tone: 'changed', meta: { depth: '0' } }
    rerender(<DiagramCanvas graph={moved} direction="RIGHT" preset="rings" engine={recording} />)
    await waitFor(() => expect(seen).toEqual(['left-right', 'rings', 'rings']))
    rerender(<DiagramCanvas graph={moved} direction="RIGHT" engine={recording} />)
    await waitFor(() => expect(seen).toEqual(['left-right', 'rings', 'rings', undefined]))
    // Folders places by structure only: a tone change re-renders in place.
    rerender(<DiagramCanvas graph={flat()} direction="RIGHT" engine={recording} />)
    expect(await screen.findByText('backoff')).toBeTruthy()
    expect(seen).toHaveLength(4)
  })

  it('in Rings, draws each edge straight from border to border, with its arrowhead and ×N label', async () => {
    // countingEngine stacks the cards in a column: a at y 28, b at y 88, m at y 148, all from x 12.
    const flat: DiagramGraph = {
      nodes: [
        { id: 'a', kind: 'item', label: 'retry', tone: 'changed', meta: { depth: '0' } },
        { id: 'b', kind: 'item', label: 'backoff', tone: 'impacted', meta: { depth: '1' } },
        { id: 'm', kind: 'more', label: '+12', tone: 'neutral', hidden: 12 }
      ],
      edges: [
        { id: 'ba', source: 'b', target: 'a', count: 2 },
        { id: 'mb', source: 'm', target: 'b' }
      ]
    }
    const { container } = render(<DiagramCanvas graph={flat} direction="RIGHT" preset="rings" engine={countingEngine()} />)
    await ready(container)
    const path = (id: string): string | null | undefined =>
      container.querySelector(`.react-flow__edge[data-id="${id}"] .react-flow__edge-path`)?.getAttribute('d')
    // b's top border (x 102, y 88) up to a's bottom border (y 76).
    await waitFor(() => expect(path('ba')).toBe('M 102,88 L 102,76'))
    // m (96 × 32, centre 60,164) towards b's centre (102,112): it leaves m's top border and meets b's bottom border.
    const [x1, y1, x2, y2] = (path('mb')?.match(/-?[\d.]+/g) ?? []).map(Number)
    expect([y1, y2]).toEqual([148, 136])
    expect(x1).toBeCloseTo(60 + (42 * 16) / 52, 6)
    expect(x2).toBeCloseTo(102 - (42 * 24) / 52, 6)
    expect(container.querySelector('.react-flow__edge[data-id="ba"] .react-flow__edge-path')?.getAttribute('marker-end')).toMatch(/^url\(/)
    expect(screen.getByText('×2')).toBeTruthy()
  })

  it('Rings can zoom out to 0.05 to fit a crowded picture; the other views stop at 0.1', async () => {
    // jsdom cannot run d3-zoom, so this checks the zoom floor React Flow is given (its fits and the zoom-out control clamp to it).
    for (const [preset, zoom] of [['rings', 0.05], ['left-right', 0.1], ['folders', 0.1], [undefined, 0.1]] as const) {
      flowMinZoom.length = 0
      const { container, unmount } = render(<DiagramCanvas graph={graph()} direction="RIGHT" {...(preset ? { preset } : {})} engine={countingEngine()} />)
      await ready(container)
      expect(flowMinZoom.at(-1), String(preset)).toBe(zoom)
      unmount()
    }
  })

  it('renders labels as plain text with the full text in a hover title', async () => {
    const g = graph()
    g.nodes[2] = { ...g.nodes[2]!, label: '<img src=x onerror=alert(1)>', sublabel: '<b>bold</b>' }
    const { container } = render(<DiagramCanvas graph={g} direction="DOWN" engine={countingEngine()} />)
    await ready(container)
    const label = await screen.findByText('<img src=x onerror=alert(1)>')
    expect(container.querySelector('.diagram img, .diagram b')).toBeNull()
    expect(label.closest('[title]')?.getAttribute('title')).toBe('<img src=x onerror=alert(1)>\n<b>bold</b>')
  })

  it('shows a ×N label on merged edges and routes clicks to onNodeClick and onMoreClick', async () => {
    const onNodeClick = vi.fn()
    const onMoreClick = vi.fn()
    const { container } = render(
      <DiagramCanvas graph={graph()} direction="DOWN" engine={countingEngine()} onNodeClick={onNodeClick} onMoreClick={onMoreClick} />
    )
    await ready(container)
    fireEvent.click(await screen.findByRole('button', { name: '+12' }))
    expect(onMoreClick).toHaveBeenCalledWith('m')
    fireEvent.click(screen.getByRole('button', { name: /backoff/ }))
    expect(onNodeClick).toHaveBeenCalledWith('b')
    await waitFor(() => expect(screen.getByText('×3')).toBeTruthy())
  })

  it('a folder label folds the folder, and a folded box opens it again, through onToggleGroup (M5)', async () => {
    const onToggleGroup = vi.fn()
    const folded = graph()
    folded.nodes = [{ id: 'G', kind: 'item', label: 'client', sublabel: '1 item', tone: 'changed', meta: { folded: 'true' } }, ...folded.nodes.slice(2)]
    folded.edges = [{ id: 'mb', source: 'm', target: 'b', count: 3 }]
    const { container, rerender } = render(<DiagramCanvas graph={graph()} direction="DOWN" engine={countingEngine()} onToggleGroup={onToggleGroup} />)
    await ready(container)
    fireEvent.click(await screen.findByRole('button', { name: 'Fold client' }))
    expect(onToggleGroup).toHaveBeenLastCalledWith('G')
    // Plain items stay plain: only folders and folded boxes act.
    expect(screen.queryByRole('button', { name: /backoff/ })).toBeNull()
    rerender(<DiagramCanvas graph={folded} direction="DOWN" engine={countingEngine()} onToggleGroup={onToggleGroup} />)
    fireEvent.click(await screen.findByRole('button', { name: /^Open client/ }))
    expect(onToggleGroup).toHaveBeenLastCalledWith('G')
  })

  it('says so when the layout fails instead of showing an empty canvas', async () => {
    const failing: LayoutEngine = { layout: () => Promise.reject(new Error('worker could not load')) }
    render(<DiagramCanvas graph={graph()} direction="DOWN" engine={failing} />)
    expect((await screen.findByRole('status')).textContent).toContain('worker could not load')
  })

  it('keeps nodes in place while a new layout is pending', async () => {
    let release: (() => void) | undefined
    const engine = countingEngine()
    const slow: LayoutEngine = {
      layout: (g, o) =>
        engine.calls === 0 ? engine.layout(g, o) : new Promise((resolve) => (release = () => void engine.layout(g, o).then(resolve)))
    }
    const { container, rerender } = render(<DiagramCanvas graph={graph()} direction="DOWN" engine={slow} />)
    await ready(container)
    const grown = graph()
    grown.nodes.push({ id: 'c', kind: 'item', label: 'newcomer', tone: 'neutral' })
    rerender(<DiagramCanvas graph={grown} direction="DOWN" engine={slow} />)
    expect(screen.getByText('retry')).toBeTruthy()
    expect(screen.queryByText('newcomer')).toBeNull()
    await act(async () => release?.())
    expect(await screen.findByText('newcomer')).toBeTruthy()
  })

  it('says "Laying out…" until the first layout arrives', async () => {
    let release: (() => void) | undefined
    const engine = countingEngine()
    const slow: LayoutEngine = { layout: (g, o) => new Promise((resolve) => (release = () => void engine.layout(g, o).then(resolve))) }
    const { container } = render(<DiagramCanvas graph={graph()} direction="DOWN" engine={slow} />)
    expect(screen.getByText('Laying out…')).toBeTruthy()
    await act(async () => release?.())
    await ready(container)
    expect(screen.queryByText('Laying out…')).toBeNull()
  })

  it.each<[string, number, Partial<DiagramGraph['nodes'][number]>, number, number]>([
    // The card is 180 by 48.
    ['alone', 60, {}, 1, 6],
    ['alone, with its label above it', 96, { hud: 'WORKING' }, 1, 42]
  ])('a card that is %s is shown in full size in a low canvas too', async (_what, height, over, scale, above) => {
    canvasHeight = height
    const { container } = render(<DiagramCanvas graph={{ nodes: [{ id: 'main', kind: 'item', label: 'Main session', tone: 'queued', ...over }], edges: [] }} direction="RIGHT" engine={countingEngine()} />)
    await ready(container)
    const at = (): number[] => /translate\(([-\d.]+)px, ?([-\d.]+)px\) scale\(([\d.]+)\)/.exec(container.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform ?? '')?.slice(1).map(Number) ?? []
    await waitFor(() => expect(at()[2]).toBe(scale))
    // It begins at 28 in the layout, and has room for its label above it.
    expect((at()[1] ?? 0) + 28).toBeGreaterThanOrEqual(above)
    expect((at()[1] ?? 0) + 28 + 48).toBeLessThanOrEqual(height)
  })

  it('fits only once it has a size: a canvas laid out while hidden fits when it is shown', async () => {
    canvasSize = 0
    const { container } = render(<DiagramCanvas graph={graph()} direction="DOWN" engine={countingEngine()} />)
    const viewport = (): string | undefined => container.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform
    const unfitted = viewport()
    await ready(container)
    await new Promise((r) => setTimeout(r, 50))
    expect(viewport()).toBe(unfitted)

    canvasSize = 800
    act(() => announceResize())
    await waitFor(() => expect(viewport()).not.toBe(unfitted))
  })

  describe('the thread', () => {
    const threadGraph = (): DiagramGraph => ({
      nodes: [
        { id: 'main', kind: 'item', label: 'Main session', tone: 'running' },
        { id: 'run', kind: 'item', label: 'general-purpose', tone: 'running' },
        { id: 'done', kind: 'item', label: 'Explore', tone: 'done' }
      ],
      edges: [
        { id: 'main->run', source: 'main', target: 'run', live: true },
        { id: 'main->done', source: 'main', target: 'done' }
      ]
    })
    const edgeEl = (c: HTMLElement, id: string): Element | null => c.querySelector(`.react-flow__edge[data-id="${id}"]`)
    let original: typeof window.matchMedia
    afterEach(() => {
      window.matchMedia = original
    })
    const prefersReducedMotion = (reduce: boolean): void => {
      original = window.matchMedia
      window.matchMedia = ((query: string) => ({
        matches: reduce && query === '(prefers-reduced-motion: reduce)',
        media: query,
        addEventListener() {},
        removeEventListener() {},
        addListener() {},
        removeListener() {},
        onchange: null,
        dispatchEvent: () => false
      })) as unknown as typeof window.matchMedia
    }

    /** The dots' still boxes. They stand beside the edges, in React Flow's layer for HTML on edges. */
    const dots = (c: HTMLElement): HTMLElement[] => [...c.querySelectorAll<HTMLElement>('.react-flow__edgelabel-renderer .thread-dot')]

    it('live edge renders glow + moving dot; reduced motion renders no dot', async () => {
      prefersReducedMotion(false)
      const { container, unmount } = render(<DiagramCanvas graph={threadGraph()} direction="RIGHT" engine={countingEngine()} />)
      await ready(container)
      await waitFor(() => expect(edgeEl(container, 'main->run')).not.toBeNull())
      const live = edgeEl(container, 'main->run') as Element
      expect(live.querySelector('filter feGaussianBlur')).not.toBeNull()
      const glowId = live.querySelector('filter')?.id ?? ''
      expect(glowId).not.toBe('')
      expect(live.querySelector('.react-flow__edge-path')?.getAttribute('filter')).toBe(`url(#${glowId})`)
      // One dot, for the one live edge. diagram.css moves it through these points; its box stands still over the edge.
      expect(dots(container)).toHaveLength(1)
      const box = dots(container)[0] as HTMLElement
      const numbers = (text: string): number[] => (text.match(/-?[\d.]+/g) ?? []).map(Number)
      const [left = NaN, top = NaN] = [parseFloat(box.style.left), parseFloat(box.style.top)]
      const along = numbers(live.querySelector('.react-flow__edge-path')?.getAttribute('d') ?? '')
      const placed = (step: number): number[] => {
        const [x = NaN, y = NaN] = numbers(box.style.getPropertyValue(`--thread-${step}`))
        return [x + left, y + top]
      }
      const near = (at: number[], want: number[]): void => at.forEach((v, i) => expect(v).toBeCloseTo(want[i] ?? NaN, 0))
      near(placed(0), along.slice(0, 2))
      near(placed(THREAD_STEPS.length - 1), along.slice(-2))
      // It has a size, also over a level edge, so that the browser can say whether it is in view.
      expect(parseFloat(box.style.width)).toBeGreaterThan(4)
      expect(parseFloat(box.style.height)).toBeGreaterThan(4)
      // On whole pixels: the browser rounds a box to them, and a rounded 4 px dot is an oval.
      expect([left, top].every(Number.isInteger)).toBe(true)
      expect(box.getAttribute('aria-hidden')).toBe('true')
      // A done edge is the plain muted edge: no glow, no dot.
      const done = edgeEl(container, 'main->done') as Element
      expect(done).not.toBeNull()
      expect(done.querySelector('filter')).toBeNull()
      unmount()

      prefersReducedMotion(true)
      const again = render(<DiagramCanvas graph={threadGraph()} direction="RIGHT" engine={countingEngine()} />)
      await ready(again.container)
      await waitFor(() => expect(edgeEl(again.container, 'main->run')).not.toBeNull())
      const still = edgeEl(again.container, 'main->run') as Element
      expect(still.querySelector('filter feGaussianBlur')).not.toBeNull()
      expect(dots(again.container)).toEqual([])
    })

    it('the dot goes on through the renders of every second, and follows its edge to a new place', async () => {
      prefersReducedMotion(false)
      const engine = countingEngine()
      const { container, rerender } = render(<DiagramCanvas graph={threadGraph()} direction="RIGHT" engine={engine} />)
      await ready(container)
      await waitFor(() => expect(dots(container)).toHaveLength(1))
      const box = dots(container)[0]
      const style = box?.getAttribute('style')
      const later = threadGraph()
      later.nodes[1] = { id: 'run', kind: 'item', label: 'general-purpose', tone: 'running', aside: '12s' }
      rerender(<DiagramCanvas graph={later} direction="RIGHT" engine={engine} />)
      await screen.findByText('12s')
      // A new element would start again at the source.
      expect(dots(container)).toEqual([box])
      expect(box?.getAttribute('style')).toBe(style)
      rerender(<DiagramCanvas graph={later} direction="DOWN" engine={engine} />)
      await waitFor(() => expect(dots(container)[0]?.getAttribute('style')).not.toBe(style))
      expect(dots(container)).toEqual([box])
    })

    it('an edge that stops being live goes back to the muted edge without a new layout', async () => {
      prefersReducedMotion(false)
      const engine = countingEngine()
      const { container, rerender } = render(<DiagramCanvas graph={threadGraph()} direction="RIGHT" engine={engine} />)
      await ready(container)
      // `?? null` twice: a missing edge must fail the first wait and the second alike.
      const glow = (): Element | null => edgeEl(container, 'main->run')?.querySelector('filter') ?? null
      await waitFor(() => expect(glow()).not.toBeNull())
      const finished = threadGraph()
      finished.edges[0] = { id: 'main->run', source: 'main', target: 'run' }
      rerender(<DiagramCanvas graph={finished} direction="RIGHT" engine={engine} />)
      await waitFor(() => expect(edgeEl(container, 'main->run')).not.toBeNull())
      await waitFor(() => expect(glow()).toBeNull())
      expect(dots(container)).toEqual([])
      expect(engine.calls).toBe(1)
    })

    it('cards show a mono type tag, a duration, the selection, and at most 2 HUD labels', async () => {
      prefersReducedMotion(false)
      const g: DiagramGraph = {
        nodes: [
          { id: 'main', kind: 'item', label: 'Main session', tone: 'running', primary: true, hud: '12 MIN · 41 TOOL CALLS' },
          { id: 'run', kind: 'item', label: 'general-purpose', labelStyle: 'tag', aside: '1m 40s', tone: 'running', hud: 'second' },
          { id: 'done', kind: 'item', label: 'Explore', labelStyle: 'tag', aside: '2m 10s', tone: 'done', hud: 'third' }
        ],
        edges: []
      }
      const { container } = render(<DiagramCanvas graph={g} direction="RIGHT" engine={countingEngine()} selectedId="run" />)
      await ready(container)
      await screen.findByText('general-purpose')
      expect(screen.getByText('general-purpose').className).toContain('diagram-tag')
      expect(screen.getByText('Main session').className).not.toContain('diagram-tag')
      expect(container.querySelector('.diagram-item.is-primary')?.textContent).toContain('Main session')
      expect(container.querySelector('.diagram-item.is-selected')?.textContent).toContain('general-purpose')
      expect(screen.getByText('1m 40s').closest('.diagram-item-aside')).not.toBeNull()
      const huds = [...container.querySelectorAll('.diagram-hud')].map((h) => h.textContent)
      expect(huds).toEqual(['12 MIN · 41 TOOL CALLS', 'second'])
    })
  })

  describe('refits when the graph grows', () => {
    const column = (n: number): DiagramGraph => ({
      nodes: Array.from({ length: n }, (_, i) => ({ id: `n${i}`, kind: 'item' as const, label: `node ${i}`, tone: 'neutral' as const })),
      edges: Array.from({ length: Math.max(0, n - 1) }, (_, i) => ({ id: `e${i}`, source: `n${i}`, target: `n${i + 1}` }))
    })
    const viewport = (c: HTMLElement): string | undefined => c.querySelector<HTMLElement>('.react-flow__viewport')?.style.transform

    it('follows new nodes while the user has not moved the view', async () => {
      const engine = countingEngine()
      const { container, rerender } = render(<DiagramCanvas graph={column(2)} direction="DOWN" engine={engine} />)
      await ready(container)
      await waitFor(() => expect(viewport(container)).toMatch(/scale/))
      await new Promise((r) => setTimeout(r, 50))
      const first = viewport(container)
      rerender(<DiagramCanvas graph={column(8)} direction="DOWN" engine={engine} />)
      await waitFor(() => expect(viewport(container)).not.toBe(first))
    })

    it('leaves the view alone after the user moved it, until Fit is pressed', async () => {
      const engine = countingEngine()
      const { container, rerender } = render(<DiagramCanvas graph={column(2)} direction="DOWN" engine={engine} />)
      await ready(container)
      await new Promise((r) => setTimeout(r, 50))
      const fitted = viewport(container)
      const pane = container.querySelector('.react-flow__pane') as HTMLElement
      fireEvent.wheel(pane, { deltaY: -400, ctrlKey: true, clientX: 100, clientY: 100 })
      await new Promise((r) => setTimeout(r, 50))
      const moved = viewport(container)
      expect(moved).not.toBe(fitted) // the simulated wheel really moved the view
      rerender(<DiagramCanvas graph={column(8)} direction="DOWN" engine={engine} />)
      await waitFor(() => expect(engine.calls).toBe(2))
      await new Promise((r) => setTimeout(r, 100))
      expect(viewport(container)).toBe(moved)

      fireEvent.click(screen.getByRole('button', { name: /fit view/i }))
      await waitFor(() => expect(viewport(container)).not.toBe(moved))
    })
  })
})
