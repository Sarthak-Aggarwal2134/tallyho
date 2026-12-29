import ELK, { type ElkNode } from 'elkjs/lib/elk.bundled.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangedRange } from '@shared/codeGraph'
import type { DiagramGraph, DiagramNode, LayoutBox } from '@shared/diagram/types'
import { ungroup } from '@shared/diagram/visible'
import { DEFAULT_RELATIONS, impactGraph, impactRanks } from '@shared/impactGraph'
import { smallGraph } from '../shared/smallGraph'
import { layoutGraph, type LayoutRequest } from '../../src/renderer/src/diagram/elkGraph'
import { cappedUsesGraph } from '../shared/cappedGraph'
import { createElkEngine, LayoutSupersededError } from '../../src/renderer/src/diagram/elkEngine'

const group = (id: string, parentId?: string): DiagramNode => ({ id, parentId, kind: 'group', label: id, tone: 'neutral' })
const item = (id: string, parentId?: string): DiagramNode => ({ id, parentId, kind: 'item', label: id, tone: 'neutral' })

// G1 { a, b, more, G2 { c, d } }, G3 { e }, f at the top level.
const nested: DiagramGraph = {
  nodes: [
    group('G1'),
    item('a', 'G1'),
    item('b', 'G1'),
    { id: 'm', parentId: 'G1', kind: 'more', label: '+7', tone: 'neutral', hidden: 7 },
    group('G2', 'G1'),
    item('c', 'G2'),
    item('d', 'G2'),
    group('G3'),
    item('e', 'G3'),
    item('f')
  ],
  edges: [
    { id: 'ab', source: 'a', target: 'b' },
    { id: 'bc', source: 'b', target: 'c' },
    { id: 'cd', source: 'c', target: 'd' },
    { id: 'de', source: 'd', target: 'e' },
    { id: 'mb', source: 'm', target: 'b' },
    { id: 'ef', source: 'e', target: 'f' }
  ]
}

function box(boxes: Map<string, LayoutBox>, id: string): LayoutBox {
  const b = boxes.get(id)
  if (!b) throw new Error(`no box for ${id}`)
  return b
}

const overlaps = (p: LayoutBox, q: LayoutBox): boolean =>
  p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height

describe('createElkEngine (in-process elk.bundled.js, same interface as the worker)', () => {
  it('returns child boxes inside their parent box, with fixed item sizes and room for the group label', async () => {
    const boxes = await createElkEngine({ worker: false }).layout(nested, { direction: 'DOWN' })
    expect([...boxes.keys()].sort()).toEqual(nested.nodes.map((n) => n.id).sort())
    expect(box(boxes, 'a')).toMatchObject({ width: 180, height: 48 })
    expect(box(boxes, 'm')).toMatchObject({ width: 96, height: 32 })

    for (const n of nested.nodes) {
      if (!n.parentId) continue
      const child = box(boxes, n.id)
      const parent = box(boxes, n.parentId)
      // Child coordinates are relative to the parent's top-left corner.
      expect(child.x, n.id).toBeGreaterThanOrEqual(12)
      expect(child.y, n.id).toBeGreaterThanOrEqual(28)
      expect(child.x + child.width, n.id).toBeLessThanOrEqual(parent.width - 12 + 0.001)
      expect(child.y + child.height, n.id).toBeLessThanOrEqual(parent.height - 12 + 0.001)
    }
    // Siblings never overlap.
    const siblings = (pid: string | undefined): LayoutBox[] => nested.nodes.filter((n) => n.parentId === pid).map((n) => box(boxes, n.id))
    for (const pid of [undefined, 'G1', 'G2', 'G3']) {
      const list = siblings(pid)
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) expect(overlaps(list[i]!, list[j]!)).toBe(false)
    }
    // DOWN: an edge's target sits below its source.
    expect(box(boxes, 'b').y).toBeGreaterThan(box(boxes, 'a').y)
  })

  it('lays edges left to right for RIGHT', async () => {
    const boxes = await createElkEngine({ worker: false }).layout(nested, { direction: 'RIGHT' })
    expect(box(boxes, 'b').x).toBeGreaterThan(box(boxes, 'a').x)
    expect(box(boxes, 'd').x).toBeGreaterThan(box(boxes, 'c').x)
  })

  it('ignores edges to unknown nodes and self-loops', async () => {
    const g: DiagramGraph = {
      nodes: [item('a'), item('b')],
      edges: [
        { id: 'ab', source: 'a', target: 'b' },
        { id: 'ghost', source: 'a', target: 'nope' },
        { id: 'loop', source: 'b', target: 'b' }
      ]
    }
    const boxes = await createElkEngine({ worker: false }).layout(g, { direction: 'DOWN' })
    expect([...boxes.keys()].sort()).toEqual(['a', 'b'])
  })

  it('keeps only the latest request: an older one in flight is rejected as superseded', async () => {
    const engine = createElkEngine({ worker: false })
    const first = engine.layout(nested, { direction: 'DOWN' })
    const second = engine.layout(nested, { direction: 'RIGHT' })
    await expect(first).rejects.toBeInstanceOf(LayoutSupersededError)
    const boxes = await second
    expect(box(boxes, 'b').x).toBeGreaterThan(box(boxes, 'a').x)
  })

  it('tracks the latest request per engine, so two canvases do not cancel each other', async () => {
    const [one, two] = [createElkEngine({ worker: false }), createElkEngine({ worker: false })]
    const results = await Promise.all([one.layout(nested, { direction: 'DOWN' }), two.layout(nested, { direction: 'DOWN' })])
    expect(results.map((r) => r.size)).toEqual([nested.nodes.length, nested.nodes.length])
  })
})

/** The Graph tab's picture of the fixture graph for a change, without folders (as Left to right and Rings draw it). */
async function fixtureImpact(changed: ChangedRange[], o: { depth: number; cap: number }): Promise<DiagramGraph> {
  return ungroup(impactGraph(await smallGraph(), changed, { ...o, relations: DEFAULT_RELATIONS }))
}

const labelled = (g: DiagramGraph, label: string): DiagramNode => {
  const n = g.nodes.find((m) => m.label === label)
  if (!n) throw new Error(`no node ${label}`)
  return n
}
const depthOf = (n: DiagramNode): number => Number(n.meta?.['depth'])
const centreOf = (b: LayoutBox): { x: number; y: number } => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })

describe('Graph tab presets (in-process ELK)', () => {
  it('left-right puts nodes in partition columns by depth on the fixture graph', async () => {
    // log() changed. .request() and backoff() call it (depth 1), and .request() also calls backoff(); with_retry()
    // calls only backoff() (depth 2). Plain layering puts with_retry() level with .request(); the partitions keep
    // each depth in its own band: depth-2 dependents | depth-1 dependents | changed | uses.
    const band = (n: DiagramNode): number => (n.tone === 'changed' ? 2 : n.tone === 'neutral' ? 3 : 2 - depthOf(n))
    const engine = createElkEngine({ worker: false })
    for (const cap of [240, 60]) {
      const g = await fixtureImpact([{ file: 'shared/log.py', start: 5, end: 6 }], { depth: 2, cap })
      expect(depthOf(labelled(g, 'with_retry()'))).toBe(2)
      expect(depthOf(labelled(g, '.request()'))).toBe(1)
      expect(g.edges.some((e) => e.source === labelled(g, '.request()').id && e.target === labelled(g, 'backoff()').id)).toBe(true)

      const boxes = await engine.layout(g, { direction: 'RIGHT', preset: 'left-right' })
      expect([...boxes.keys()].sort()).toEqual(g.nodes.map((n) => n.id).sort())
      const items = g.nodes.filter((n) => n.kind === 'item')
      expect(new Set(items.map(band))).toEqual(cap === 240 ? new Set([0, 1, 2, 3]) : new Set([0, 1, 2]))
      for (const p of items) {
        for (const q of items) {
          if (band(p) >= band(q)) continue
          expect(box(boxes, p.id).x + box(boxes, p.id).width, `${p.label} before ${q.label}`).toBeLessThanOrEqual(box(boxes, q.id).x)
        }
      }
      // At the default cap, most callers of log() fold into "+N", which sits in the depth-1 column.
      if (cap === 60) {
        const more = g.nodes.find((n) => n.kind === 'more')
        if (!more) throw new Error('no +N bubble')
        const right = (b: number): number => Math.max(...items.filter((n) => band(n) === b).map((n) => box(boxes, n.id).x + box(boxes, n.id).width))
        const left = (b: number): number => Math.min(...items.filter((n) => band(n) === b).map((n) => box(boxes, n.id).x))
        expect(box(boxes, more.id).x).toBeGreaterThanOrEqual(right(0))
        expect(box(boxes, more.id).x + box(boxes, more.id).width).toBeLessThanOrEqual(left(2))
      }
    }
  })

  it('rings lay the fixture graph out around the change, each depth on its own ring', async () => {
    const g = await fixtureImpact([{ file: 'client/retry.py', start: 10, end: 12 }], { depth: 2, cap: 60 })
    const boxes = await createElkEngine({ worker: false }).layout(g, { direction: 'RIGHT', preset: 'rings' })
    expect([...boxes.keys()].sort()).toEqual(g.nodes.map((n) => n.id).sort())
    const centre = centreOf(box(boxes, labelled(g, 'backoff()').id))
    const radii = new Map<number, Set<number>>()
    for (const n of g.nodes) {
      const ring = n.tone === 'changed' ? 0 : depthOf(n)
      const r = Math.round(Math.hypot(centreOf(box(boxes, n.id)).x - centre.x, centreOf(box(boxes, n.id)).y - centre.y))
      radii.set(ring, (radii.get(ring) ?? new Set()).add(r))
    }
    // backoff() at the centre; .request(), with_retry(), RETRY_MAX and log() on ring 1; their callers on ring 2.
    expect([...radii.keys()].sort()).toEqual([0, 1, 2])
    expect([...(radii.get(0) ?? [])]).toEqual([0])
    expect(radii.get(1)?.size).toBe(1)
    expect(radii.get(2)?.size).toBe(1)
    expect([...(radii.get(2) ?? [])][0]).toBeGreaterThan([...(radii.get(1) ?? [])][0] ?? Infinity)
  })

  it('an edge from parent to child never crosses another ring-1 wedge on the fixture', async () => {
    // log() changed, at the default cap: backoff(), .request(), ten handlers and a "+N" for the other callers on ring 1;
    // with_retry() (under backoff()) and .get(), create_order(), charge(), sync_all() (under .request()) on ring 2.
    const g = await fixtureImpact([{ file: 'shared/log.py', start: 5, end: 6 }], { depth: 2, cap: 60 })
    const boxes = await createElkEngine({ worker: false }).layout(g, { direction: 'RIGHT', preset: 'rings' })
    const centre = centreOf(box(boxes, labelled(g, 'log()').id))
    const polar = (id: string): { r: number; a: number } => {
      const p = centreOf(box(boxes, id))
      return { r: Math.hypot(p.x - centre.x, p.y - centre.y), a: Math.atan2(p.y - centre.y, p.x - centre.x) }
    }
    const ring1 = g.nodes.filter((n) => n.kind === 'more' || (n.tone !== 'changed' && depthOf(n) === 1))
    // Rings honours the same cap: the folded callers are one "+N" bubble, on ring 1 with the rest.
    const more = g.nodes.find((n) => n.kind === 'more')
    if (!more) throw new Error('no +N bubble')
    expect(polar(more.id).r).toBeCloseTo(polar(labelled(g, 'backoff()').id).r, 6)
    expect(new Set(ring1.map((n) => Math.round(polar(n.id).r))).size).toBe(1)

    const ids = new Set(ring1.map((n) => n.id))
    let checked = 0
    for (const child of g.nodes.filter((n) => n.kind === 'item' && n.tone !== 'changed' && depthOf(n) === 2)) {
      const inside = g.edges.flatMap((e) => (e.source === child.id && ids.has(e.target) ? [e.target] : e.target === child.id && ids.has(e.source) ? [e.source] : []))
      if (inside.length !== 1) continue
      const parent = inside[0] as string
      // The shorter arc from the parent's angle to the child's holds no other ring-1 card.
      const turn = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from))
      const span = turn(polar(parent).a, polar(child.id).a)
      for (const other of ids) {
        if (other === parent) continue
        const at = turn(polar(parent).a, polar(other).a)
        const between = span >= 0 ? at > 0 && at < span : at < 0 && at > span
        expect(between, `${child.label} under ${parent} passes ${other}`).toBe(false)
      }
      checked += 1
    }
    expect(checked).toBe(5)
  })

  describe('"+N" bubbles (review I1)', () => {
    const capped = (order: 'callers-first' | 'change-first'): DiagramGraph =>
      ungroup(impactGraph(cappedUsesGraph(order), [{ file: 'a/s.py', start: 1, end: 1 }], { depth: 2, cap: 60, relations: DEFAULT_RELATIONS }))
    const bubbles = (g: DiagramGraph): { uses: DiagramNode; callers: DiagramNode } => {
      const uses = g.nodes.find((n) => n.kind === 'more' && n.hidden === 1)
      const callers = g.nodes.find((n) => n.kind === 'more' && n.hidden === 11)
      if (!uses || !callers) throw new Error('expected a +1 for u() and a +11 for the callers')
      return { uses, callers }
    }

    it('a +N bubble is never ranked with the change', async () => {
      const elk = new ELK()
      for (const order of ['callers-first', 'change-first'] as const) {
        const g = capped(order)
        const { uses, callers } = bubbles(g)
        // Rings: s() alone at the centre; the callers, their "+11" and u()'s "+1" all on ring 1.
        const rings = await layoutGraph(elk, g, 'RIGHT', 'rings')
        const centre = centreOf(box(rings, 's'))
        const radius = (id: string): number => Math.hypot(centreOf(box(rings, id)).x - centre.x, centreOf(box(rings, id)).y - centre.y)
        const ring1 = radius('d0')
        expect(ring1, order).toBeGreaterThan(0)
        for (const n of g.nodes) if (n.id !== 's') expect(radius(n.id), `${order}: ${n.label}`).toBeCloseTo(ring1, 6)
        // Left to right: the callers' "+11" in the callers' column, u()'s "+1" in the uses column.
        const columns = await layoutGraph(elk, g, 'RIGHT', 'left-right')
        expect(box(columns, callers.id).x + box(columns, callers.id).width, order).toBeLessThanOrEqual(box(columns, 's').x)
        expect(box(columns, 's').x + box(columns, 's').width, order).toBeLessThanOrEqual(box(columns, uses.id).x)
      }
    })

    it('bubble depth is independent of edge order', async () => {
      const [one, two] = [capped('callers-first'), capped('change-first')]
      expect(two.nodes.map((n) => n.id)).toEqual(one.nodes.map((n) => n.id))
      expect(impactRanks(two)).toEqual(impactRanks(one))
      expect([impactRanks(one).get(bubbles(one).uses.id), impactRanks(one).get(bubbles(one).callers.id)]).toEqual([1, -1])
      const elk = new ELK()
      expect(await layoutGraph(elk, two, 'RIGHT', 'rings')).toEqual(await layoutGraph(elk, one, 'RIGHT', 'rings'))
    })
  })

  it('elkjs 0.12.2 bundles radial and partitioning, but radial can put a deeper ring inside a shallower one', async () => {
    // The check behind Rings (spec §5.4, §6b item 8): ELK radial is there, but on this small tree (a centre with
    // five children, seven grandchildren under the first, three great-grandchildren under the first of those)
    // ring 3 lands inside ring 2, so Rings uses concentricLayout instead. If an elkjs upgrade fixes this, reconsider.
    const elk = new ELK()
    expect((await elk.knownLayoutAlgorithms()).map((a) => a.id)).toEqual(expect.arrayContaining(['org.eclipse.elk.layered', 'org.eclipse.elk.radial']))
    expect((await elk.knownLayoutOptions()).map((o) => o.id)).toEqual(
      expect.arrayContaining(['org.eclipse.elk.partitioning.activate', 'org.eclipse.elk.partitioning.partition'])
    )
    const ring = new Map<string, number>([['c', 0]])
    const edges: Array<[string, string]> = []
    const add = (id: string, k: number, parent: string): void => {
      ring.set(id, k)
      edges.push([parent, id])
    }
    for (let i = 1; i <= 5; i++) add(`a${i}`, 1, 'c')
    for (let i = 1; i <= 7; i++) add(`b${i}`, 2, 'a1')
    for (let i = 1; i <= 3; i++) add(`d${i}`, 3, 'b1')
    const laid: ElkNode = await elk.layout({
      id: 'root',
      layoutOptions: { 'elk.algorithm': 'radial' },
      children: [...ring.keys()].map((id) => ({ id, width: 180, height: 48 })),
      edges: edges.map(([s, t]) => ({ id: `${s}-${t}`, sources: [s], targets: [t] }))
    })
    const at = new Map((laid.children ?? []).map((c) => [c.id, { x: (c.x ?? 0) + 90, y: (c.y ?? 0) + 24 }]))
    const centre = at.get('c') ?? { x: 0, y: 0 }
    const radiiOf = (k: number): number[] =>
      [...ring].filter(([, r]) => r === k).map(([id]) => Math.hypot((at.get(id)?.x ?? 0) - centre.x, (at.get(id)?.y ?? 0) - centre.y))
    expect(Math.min(...radiiOf(3))).toBeLessThan(Math.max(...radiiOf(2)))
  })
})

/** Stands in for the browser Worker; the test plays the worker's side. */
class FakeWorker {
  static instances: FakeWorker[] = []
  static throwOnPost: Error | null = null
  onmessage: ((e: MessageEvent) => void) | null = null
  onerror: ((e: ErrorEvent) => void) | null = null
  onmessageerror: ((e: MessageEvent) => void) | null = null
  readonly posted: LayoutRequest[] = []
  terminated = false
  constructor(
    readonly url: URL | string,
    readonly options?: WorkerOptions
  ) {
    FakeWorker.instances.push(this)
  }
  postMessage(message: LayoutRequest): void {
    if (FakeWorker.throwOnPost) throw FakeWorker.throwOnPost
    this.posted.push(message)
  }
  terminate(): void {
    this.terminated = true
  }
  answer(data: unknown): void {
    this.onmessage?.({ data } as MessageEvent)
  }
  fail(message: string): void {
    this.onerror?.({ message, preventDefault() {} } as ErrorEvent)
  }
}

describe('createElkEngine (default: the layout worker)', () => {
  // A fresh module per test, so the shared worker starts unset every time.
  let engineModule: typeof import('../../src/renderer/src/diagram/elkEngine')
  const small: DiagramGraph = { nodes: [item('a'), item('b')], edges: [{ id: 'ab', source: 'a', target: 'b' }] }
  const boxesA = new Map([['a', { x: 0, y: 0, width: 180, height: 48 }]])
  const boxesB = new Map([['b', { x: 1, y: 1, width: 180, height: 48 }]])
  const worker = (i = 0): FakeWorker => {
    const w = FakeWorker.instances[i]
    if (!w) throw new Error(`no worker #${i}`)
    return w
  }

  beforeEach(async () => {
    FakeWorker.instances = []
    FakeWorker.throwOnPost = null
    vi.stubGlobal('Worker', FakeWorker)
    vi.resetModules()
    engineModule = await import('../../src/renderer/src/diagram/elkEngine')
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('creates one module worker on first use and resolves with the answer whose id matches', async () => {
    const engine = engineModule.createElkEngine()
    expect(FakeWorker.instances).toHaveLength(0)
    const pending = engine.layout(small, { direction: 'RIGHT' })
    expect(FakeWorker.instances).toHaveLength(1)
    expect(worker().options).toEqual({ type: 'module' })
    // Vite rewrites the URL (…/layout.worker.ts?worker_file&type=module), so only the file is checked.
    expect(String(worker().url)).toContain('/diagram/layout.worker.ts')
    const [request] = worker().posted
    expect(request).toEqual({ id: expect.any(Number), graph: small, direction: 'RIGHT' })
    worker().answer({ id: (request?.id ?? 0) + 100, boxes: boxesB }) // not ours: ignored
    worker().answer({ id: request?.id, boxes: boxesA })
    await expect(pending).resolves.toBe(boxesA)
    // A second engine shares the worker.
    void engineModule.createElkEngine().layout(small, { direction: 'DOWN' })
    expect(FakeWorker.instances).toHaveLength(1)
  })

  it('sends the preset with the request, and leaves it out when there is none', () => {
    void engineModule.createElkEngine().layout(small, { direction: 'RIGHT', preset: 'left-right' })
    void engineModule.createElkEngine().layout(small, { direction: 'RIGHT' })
    expect(worker().posted.map((r) => r.preset)).toEqual(['left-right', undefined])
    expect('preset' in (worker().posted[1] ?? {})).toBe(false)
  })

  it('ignores the late answer to a superseded request', async () => {
    const engine = engineModule.createElkEngine()
    const first = engine.layout(small, { direction: 'DOWN' })
    const second = engine.layout(small, { direction: 'RIGHT' })
    await expect(first).rejects.toBeInstanceOf(engineModule.LayoutSupersededError)
    const [old, latest] = worker().posted
    worker().answer({ id: old?.id, boxes: boxesA })
    worker().answer({ id: latest?.id, boxes: boxesB })
    await expect(second).resolves.toBe(boxesB)
  })

  it('rejects with the message of an { id, error } answer', async () => {
    const pending = engineModule.createElkEngine().layout(small, { direction: 'DOWN' })
    worker().answer({ id: worker().posted[0]?.id, error: 'UnsupportedConfigurationException' })
    await expect(pending).rejects.toThrow('UnsupportedConfigurationException')
  })

  it('on a worker error, rejects everything in flight, terminates it, and the next request starts a new worker', async () => {
    const one = engineModule.createElkEngine().layout(small, { direction: 'DOWN' })
    const two = engineModule.createElkEngine().layout(small, { direction: 'RIGHT' })
    worker().fail('Failed to fetch the worker script')
    await expect(one).rejects.toThrow('Failed to fetch the worker script')
    await expect(two).rejects.toThrow('Failed to fetch the worker script')
    expect(worker().terminated).toBe(true)
    void engineModule.createElkEngine().layout(small, { direction: 'DOWN' })
    expect(FakeWorker.instances).toHaveLength(2)
    expect(worker(1).posted).toHaveLength(1)
  })

  it('rejects when posting the request throws', async () => {
    void engineModule.createElkEngine().layout(small, { direction: 'DOWN' })
    FakeWorker.throwOnPost = new Error('could not be cloned')
    await expect(engineModule.createElkEngine().layout(small, { direction: 'DOWN' })).rejects.toThrow('could not be cloned')
  })

  it('rejects what is in flight when an answer cannot be read', async () => {
    const pending = engineModule.createElkEngine().layout(small, { direction: 'DOWN' })
    worker().onmessageerror?.({ data: null } as MessageEvent)
    await expect(pending).rejects.toThrow(/could not be read/)
  })

  it('gives up after 10 s and replaces the stuck worker', async () => {
    vi.useFakeTimers()
    const pending = engineModule.createElkEngine().layout(small, { direction: 'DOWN' })
    const settled = expect(pending).rejects.toThrow(/timed out/)
    await vi.advanceTimersByTimeAsync(9_999)
    expect(worker().terminated).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await settled
    expect(worker().terminated).toBe(true)
    void engineModule.createElkEngine().layout(small, { direction: 'DOWN' })
    expect(FakeWorker.instances).toHaveLength(2)
  })
})
