import { describe, expect, it } from 'vitest'
import { concentricLayout } from '@shared/diagram/concentric'
import type { DiagramEdge, DiagramGraph, DiagramNode, LayoutBox, Tone } from '@shared/diagram/types'

const item = (id: string, tone: Tone = 'impacted'): DiagramNode => ({ id, kind: 'item', label: id, tone })
const more = (id: string): DiagramNode => ({ id, kind: 'more', label: '+5', tone: 'neutral', hidden: 5 })

function box(boxes: Map<string, LayoutBox>, id: string): LayoutBox {
  const b = boxes.get(id)
  if (!b) throw new Error(`no box for ${id}`)
  return b
}
const centreOf = (b: LayoutBox): { x: number; y: number } => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })
const distance = (p: { x: number; y: number }, q: { x: number; y: number }): number => Math.hypot(p.x - q.x, p.y - q.y)
const overlaps = (p: LayoutBox, q: LayoutBox): boolean =>
  p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height

/** The centre of the circle through three cards' centres (three cards on one ring give the rings' centre). */
function circleCentre(boxes: Map<string, LayoutBox>, ids: string[]): { x: number; y: number } {
  const [a, b, c] = ids.slice(0, 3).map((id) => centreOf(box(boxes, id)))
  if (!a || !b || !c) throw new Error('three cards needed')
  const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y))
  const sq = (p: { x: number; y: number }): number => p.x * p.x + p.y * p.y
  return {
    x: (sq(a) * (b.y - c.y) + sq(b) * (c.y - a.y) + sq(c) * (a.y - b.y)) / d,
    y: (sq(a) * (c.x - b.x) + sq(b) * (a.x - c.x) + sq(c) * (b.x - a.x)) / d
  }
}

/** The rings' centre: the one changed card, or the circle through three cards of one ring; null when neither exists. */
function ringsCentre(boxes: Map<string, LayoutBox>, depthOf: Map<string, number>): { x: number; y: number } | null {
  const ring = (k: number): string[] => [...depthOf].filter(([, d]) => d === k).map(([id]) => id)
  if (ring(0).length === 1) return centreOf(box(boxes, ring(0)[0] ?? ''))
  for (let k = 0; ring(k).length > 0; k++) if (ring(k).length >= 3) return circleCentre(boxes, ring(k))
  return null
}

/** Whether the segment p–q passes through the box (Liang–Barsky clipping). */
function crosses(p: { x: number; y: number }, q: { x: number; y: number }, b: LayoutBox): boolean {
  const [dx, dy] = [q.x - p.x, q.y - p.y]
  let [from, to] = [0, 1]
  for (const [step, room] of [[-dx, p.x - b.x], [dx, b.x + b.width - p.x], [-dy, p.y - b.y], [dy, b.y + b.height - p.y]] as const) {
    if (step === 0) {
      if (room < 0) return false
    } else if (step < 0) from = Math.max(from, room / step)
    else to = Math.min(to, room / step)
  }
  return from <= to
}

/** Distance from `centre` per ring, rounded to 0.01 px. */
function radiiByRing(boxes: Map<string, LayoutBox>, depthOf: Map<string, number>, centre: { x: number; y: number }): Map<number, number[]> {
  const out = new Map<number, number[]>()
  for (const [id, ring] of depthOf) {
    const list = out.get(ring) ?? []
    list.push(Math.round(distance(centreOf(box(boxes, id)), centre) * 100) / 100)
    out.set(ring, list)
  }
  return out
}

describe('concentricLayout', () => {
  it('rings put changed at the centre and depth on ring index', () => {
    // One change, three callers and one thing it uses at depth 1, five callers of callers at depth 2.
    const g: DiagramGraph = {
      nodes: [item('c', 'changed'), item('a1'), item('a2'), item('a3'), item('u', 'neutral'), ...['b1', 'b2', 'b3', 'b4', 'b5'].map((id) => item(id))],
      edges: [
        { id: 'a1c', source: 'a1', target: 'c' },
        { id: 'cu', source: 'c', target: 'u' },
        { id: 'b1a1', source: 'b1', target: 'a1' }
      ]
    }
    const depthOf = new Map<string, number>([['c', 0], ['a1', 1], ['a2', 1], ['a3', 1], ['u', 1], ['b1', 2], ['b2', 2], ['b3', 2], ['b4', 2], ['b5', 2]])
    const boxes = concentricLayout(g, depthOf)
    const radii = radiiByRing(boxes, depthOf, centreOf(box(boxes, 'c')))
    expect(radii.get(0)).toEqual([0])
    const [r1, r2] = [radii.get(1) ?? [], radii.get(2) ?? []]
    // Every node of a depth sits on that depth's ring, and the rings go outwards with depth.
    expect(new Set(r1).size).toBe(1)
    expect(new Set(r2).size).toBe(1)
    expect(r1[0]).toBeGreaterThan(0)
    expect(r2[0]).toBeGreaterThan(r1[0] ?? Infinity)

    // Several changes share the centre: the innermost ring, around the same point as every other ring.
    const many: DiagramGraph = { nodes: [item('c1', 'changed'), item('c2', 'changed'), item('c3', 'changed'), item('a1'), item('a2'), item('a3'), item('a4')], edges: [] }
    const manyDepths = new Map<string, number>([['c1', 0], ['c2', 0], ['c3', 0], ['a1', 1], ['a2', 1], ['a3', 1], ['a4', 1]])
    const manyBoxes = concentricLayout(many, manyDepths)
    const centre = circleCentre(manyBoxes, ['c1', 'c2', 'c3'])
    const ring1Centre = circleCentre(manyBoxes, ['a1', 'a2', 'a3'])
    expect(ring1Centre.x).toBeCloseTo(centre.x, 6)
    expect(ring1Centre.y).toBeCloseTo(centre.y, 6)
    const manyRadii = radiiByRing(manyBoxes, manyDepths, centre)
    expect(new Set(manyRadii.get(0)).size).toBe(1)
    expect(new Set(manyRadii.get(1)).size).toBe(1)
    expect(Math.min(...(manyRadii.get(1) ?? []))).toBeGreaterThan(Math.max(...(manyRadii.get(0) ?? [])))
  })

  it('with no subtrees, spaces a ring evenly by angle in id order, clockwise from the top, whatever the input order', () => {
    const nodes = [item('c', 'changed'), item('d'), item('a'), item('c2'), item('b')]
    const depthOf = new Map<string, number>([['c', 0], ['d', 1], ['a', 1], ['c2', 1], ['b', 1]])
    const boxes = concentricLayout({ nodes, edges: [] }, depthOf)
    const centre = centreOf(box(boxes, 'c'))
    const angle = (id: string): number => {
      const p = centreOf(box(boxes, id))
      const degrees = Math.round((Math.atan2(p.y - centre.y, p.x - centre.x) * 180) / Math.PI)
      return degrees === -180 ? 180 : degrees
    }
    // a, b, c2, d: top, right, bottom, left (screen y points down).
    expect(['a', 'b', 'c2', 'd'].map(angle)).toEqual([-90, 0, 90, 180])
    const shuffled = concentricLayout({ nodes: [nodes[3]!, nodes[1]!, nodes[0]!, nodes[4]!, nodes[2]!], edges: [] }, depthOf)
    expect(shuffled).toEqual(boxes)
  })

  it('never overlaps two cards and keeps every ring clear of the one inside it', () => {
    let seed = 7
    const random = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648
    for (let trial = 0; trial < 120; trial++) {
      const nodes: DiagramNode[] = []
      const edges: DiagramEdge[] = []
      const depthOf = new Map<string, number>()
      const levels = Math.floor(random() * 5)
      let inside: string[] = []
      for (let ring = 0; ring <= levels; ring++) {
        const count = ring === 0 ? 1 + Math.floor(random() * 4) : 1 + Math.floor(random() * 30)
        const here: string[] = []
        for (let i = 0; i < count; i++) {
          const id = `r${ring}-${i}`
          nodes.push(ring > 0 && random() < 0.15 ? more(id) : item(id, ring === 0 ? 'changed' : 'impacted'))
          depthOf.set(id, ring)
          here.push(id)
          // Most nodes hang off one inside the ring before (skewed towards the first few), some off two, a few off none.
          const roll = random()
          const pick = (): string => inside[Math.floor(random() * random() * inside.length)] ?? ''
          if (inside.length > 0 && roll < 0.9) edges.push({ id: `${id}>1`, source: id, target: pick() })
          if (inside.length > 0 && roll < 0.2) edges.push({ id: `${id}>2`, source: id, target: pick() })
        }
        inside = here
      }
      const boxes = concentricLayout({ nodes, edges }, depthOf)
      const list = [...boxes.values()]
      for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) expect(overlaps(list[i]!, list[j]!), `trial ${trial}`).toBe(false)
      const centre = ringsCentre(boxes, depthOf)
      if (!centre) continue // two changed cards and no ring of three: nothing pins the centre
      const radii = radiiByRing(boxes, depthOf, centre)
      for (let ring = 1; ring <= levels; ring++) {
        expect(Math.min(...(radii.get(ring) ?? [])), `trial ${trial} ring ${ring}`).toBeGreaterThan(Math.max(...(radii.get(ring - 1) ?? [])))
      }
    }
  })

  it('children sit within their parent\'s wedge', () => {
    // a has three callers, x one, z none: 3 + 1 + 1 leaves, so a's wedge is 3/5 of the circle (216°), x's and z's 72°.
    // The first wedge is centred on the top; children split their parent's wedge by leaves, in id order.
    const g: DiagramGraph = {
      nodes: [item('c', 'changed'), item('z'), item('x'), item('a'), item('b3'), item('b1'), item('y'), item('b2')],
      edges: [
        { id: 'ac', source: 'a', target: 'c' },
        { id: 'xc', source: 'x', target: 'c' },
        { id: 'zc', source: 'z', target: 'c' },
        { id: 'b1a', source: 'b1', target: 'a' },
        { id: 'b2a', source: 'b2', target: 'a' },
        { id: 'b3a', source: 'b3', target: 'a' },
        // b3 also calls x: it stays under a, the inside neighbour first by id.
        { id: 'b3x', source: 'b3', target: 'x' },
        { id: 'yx', source: 'y', target: 'x' }
      ]
    }
    const depthOf = new Map<string, number>([['c', 0], ['a', 1], ['x', 1], ['z', 1], ['b1', 2], ['b2', 2], ['b3', 2], ['y', 2]])
    const boxes = concentricLayout(g, depthOf)
    const centre = centreOf(box(boxes, 'c'))
    const angle = (id: string): number => {
      const p = centreOf(box(boxes, id))
      const degrees = Math.round((Math.atan2(p.y - centre.y, p.x - centre.x) * 180) / Math.PI)
      return degrees <= -180 ? degrees + 360 : degrees
    }
    // Wedges: a [-198°, 18°), x [18°, 90°), z [90°, 162°); each node at the middle of its own.
    expect(['a', 'x', 'z'].map(angle)).toEqual([-90, 54, 126])
    // a's callers split its wedge in thirds, in id order; x's one caller sits at x's own angle.
    expect(['b1', 'b2', 'b3'].map(angle)).toEqual([-162, -90, -18])
    expect(angle('y')).toBe(54)
    // Every ring is still one ring: the wedges change angles, never radii.
    const radii = radiiByRing(boxes, depthOf, centre)
    expect(new Set(radii.get(1)).size).toBe(1)
    expect(new Set(radii.get(2)).size).toBe(1)
  })

  it('layout is stable for the same input', () => {
    const nodes = [item('c', 'changed'), item('a'), item('x'), item('b1'), item('b2'), item('y'), more('m')]
    const edges: DiagramEdge[] = [
      { id: 'ac', source: 'a', target: 'c' },
      { id: 'xc', source: 'x', target: 'c' },
      { id: 'b1a', source: 'b1', target: 'a' },
      { id: 'b2x', source: 'b2', target: 'x' },
      { id: 'b2a', source: 'b2', target: 'a' },
      { id: 'yx', source: 'y', target: 'x' },
      { id: 'ma', source: 'm', target: 'a' }
    ]
    const depthOf = new Map<string, number>([['c', 0], ['a', 1], ['x', 1], ['b1', 2], ['b2', 2], ['y', 2], ['m', 2]])
    const once = concentricLayout({ nodes, edges }, depthOf)
    expect(concentricLayout({ nodes, edges }, depthOf)).toEqual(once)
    // Node and edge order do not matter.
    expect(concentricLayout({ nodes: [...nodes].reverse(), edges: [...edges].reverse() }, new Map([...depthOf].reverse()))).toEqual(once)
  })

  describe('several changed nodes (review I2)', () => {
    // c1 and c2 changed. b, x and y call c1; a calls only c2, and a2 calls a; w calls c1 once and c2 twice (c2 also
    // uses it), so it goes with c2. Before, every caller was a wedge of its own and ring 0 was spaced by id: a sat
    // across the inner ring from c2, and its spoke ran behind c1.
    const edge = (source: string, target: string): DiagramEdge => ({ id: `${source}->${target}`, source, target })
    const nodes = [item('c1', 'changed'), item('c2', 'changed'), item('a'), item('b'), item('x'), item('y'), item('w'), item('a2')]
    const edges = [edge('a', 'c2'), edge('b', 'c1'), edge('x', 'c1'), edge('y', 'c1'), edge('w', 'c1'), edge('w', 'c2'), edge('c2', 'w'), edge('a2', 'a')]
    const depthOf = new Map<string, number>([['c1', 0], ['c2', 0], ['a', 1], ['b', 1], ['x', 1], ['y', 1], ['w', 1], ['a2', 2]])

    it('each changed node\'s callers sit within its wedge', () => {
      const boxes = concentricLayout({ nodes, edges }, depthOf)
      const centre = circleCentre(boxes, ['a', 'b', 'x'])
      const angle = (id: string): number => {
        const p = centreOf(box(boxes, id))
        const degrees = Math.round((Math.atan2(p.y - centre.y, p.x - centre.x) * 180) / Math.PI)
        return degrees <= -180 ? degrees + 360 : degrees
      }
      // c1 has three callers' leaves, c2 two (a's subtree and w): wedges of 216° and 144°, the first centred on the top.
      // c1 [-198°, 18°), c2 [18°, 162°); each changed node at its wedge's middle, its callers splitting it by leaves.
      expect(['c1', 'c2'].map(angle)).toEqual([-90, 90])
      expect(['b', 'x', 'y'].map(angle)).toEqual([-162, -90, -18])
      expect(['a', 'w', 'a2'].map(angle)).toEqual([54, 126, 54])
      const radii = radiiByRing(boxes, depthOf, centre)
      expect(new Set(radii.get(0)).size).toBe(1)
      expect(Math.min(...(radii.get(1) ?? []))).toBeGreaterThan(Math.max(...(radii.get(0) ?? [])))
    })

    it('with several changed nodes, a caller\'s spoke never passes through another changed card', () => {
      const cases: Array<{ nodes: DiagramNode[]; edges: DiagramEdge[]; depthOf: Map<string, number> }> = [
        { nodes, edges, depthOf },
        // The review's reproduction: a calls only c2; b, x and y call c1.
        {
          nodes: [item('c1', 'changed'), item('c2', 'changed'), item('a'), item('b'), item('x'), item('y')],
          edges: [edge('a', 'c2'), edge('b', 'c1'), edge('x', 'c1'), edge('y', 'c1')],
          depthOf: new Map([['c1', 0], ['c2', 0], ['a', 1], ['b', 1], ['x', 1], ['y', 1]])
        },
        // Three changes (a method, its class, a helper), callers spread unevenly.
        {
          nodes: [item('m', 'changed'), item('k', 'changed'), item('h', 'changed'), ...['p1', 'p2', 'p3', 'p4', 'p5', 'q1', 'r1'].map((id) => item(id))],
          edges: [...['p1', 'p2', 'p3', 'p4', 'p5'].map((id) => edge(id, 'm')), edge('q1', 'k'), edge('r1', 'h')],
          depthOf: new Map([['m', 0], ['k', 0], ['h', 0], ['p1', 1], ['p2', 1], ['p3', 1], ['p4', 1], ['p5', 1], ['q1', 1], ['r1', 1]])
        }
      ]
      for (const c of cases) {
        const boxes = concentricLayout({ nodes: c.nodes, edges: c.edges }, c.depthOf)
        const changed = [...c.depthOf].filter(([, d]) => d === 0).map(([id]) => id)
        for (const e of c.edges) {
          const [inner, outer] = changed.includes(e.target) ? [e.target, e.source] : [e.source, e.target]
          if (!changed.includes(inner) || c.depthOf.get(outer) !== 1) continue
          for (const other of changed) {
            if (other === inner) continue
            expect(crosses(centreOf(box(boxes, outer)), centreOf(box(boxes, inner)), box(boxes, other)), `${outer} → ${inner} passes ${other}`).toBe(false)
          }
        }
      }
    })

    it('still stable for the same input', () => {
      const once = concentricLayout({ nodes, edges }, depthOf)
      expect(concentricLayout({ nodes, edges }, depthOf)).toEqual(once)
      expect(concentricLayout({ nodes: [...nodes].reverse(), edges: [...edges].reverse() }, new Map([...depthOf].reverse()))).toEqual(once)
    })
  })

  it('gives items and bubbles their fixed sizes, leaves out groups, and puts nodes without a depth outside the deepest ring', () => {
    const g: DiagramGraph = {
      nodes: [{ id: 'G', kind: 'group', label: 'client/', tone: 'neutral' }, item('c', 'changed'), item('a'), more('m'), item('stray')],
      edges: []
    }
    const depthOf = new Map<string, number>([['c', 0], ['a', 1], ['m', 1]])
    const boxes = concentricLayout(g, depthOf)
    expect([...boxes.keys()].sort()).toEqual(['a', 'c', 'm', 'stray'])
    expect(box(boxes, 'a')).toMatchObject({ width: 180, height: 48 })
    expect(box(boxes, 'm')).toMatchObject({ width: 96, height: 32 })
    // Laid out from the top-left corner.
    expect(Math.min(...[...boxes.values()].map((b) => b.x))).toBe(0)
    expect(Math.min(...[...boxes.values()].map((b) => b.y))).toBe(0)
    const centre = centreOf(box(boxes, 'c'))
    expect(distance(centreOf(box(boxes, 'stray')), centre)).toBeGreaterThan(distance(centreOf(box(boxes, 'a')), centre))
    expect(concentricLayout({ nodes: [], edges: [] }, new Map()).size).toBe(0)
  })
})
