// Rings (spec §5.4): the change at the centre, each depth on a ring around it. Pure and deterministic.
// ELK's radial algorithm (bundled in elkjs 0.12.2) was tried first; it can put a deeper ring inside a shallower one
// and overlap cards (tests/renderer/elkEngine.test.ts), so this small placement stands in behind the same engine.
import { ITEM_SIZE, MORE_SIZE, type DiagramGraph, type DiagramNode, type LayoutBox } from './types'

/** Clearance between neighbouring cards on one ring. */
const CARD_GAP = 24
/** Clearance between one ring's cards and the next ring's: room for arrowheads, as between ELK's layers. */
const RING_GAP = 48

const sizeOf = (n: DiagramNode): { width: number; height: number } => (n.kind === 'more' ? MORE_SIZE : ITEM_SIZE)
const compareIds = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)
const byId = (a: DiagramNode, b: DiagramNode): number => compareIds(a.id, b.id)

/**
 * Ring k holds the nodes of depth k (`depthOf`); a node without one goes on a ring of its own outside the deepest.
 * One node of depth 0 sits exactly at the centre; several share a small inner ring.
 *
 * Angles come from subtree wedges (ruling P21; review I2), so a node's callers sit beside it rather than across the
 * picture. A node hangs off a neighbour (by any edge) on the ring just inside: on ring 1, when several changed nodes
 * share the centre, the changed node it has the most edges with (ties by id); further out, the first by id. The
 * wedge owners are the changed nodes when there are several (the ring-1 nodes when there is one), plus every node
 * with nothing just inside to hang off. Each owner gets a wedge of the circle in proportion to its leaves; the first
 * is centred on the top and the rest follow clockwise in ring then id order. A node sits in the middle of its wedge,
 * and its children split it by their own leaves, in id order, so an only child sits at its parent's angle.
 * Everything is ordered by id, so the same graph always gives the same picture, whatever the order of its nodes and
 * edges.
 *
 * Every card fits inside a circle of the largest card's half-diagonal, and the radii keep those circles apart (each
 * ring is wide enough for its closest pair of angles), so no two cards overlap and every ring stays clear of the one
 * inside it. Groups are left out. Boxes are measured from the top-left corner of the whole picture.
 */
export function concentricLayout(g: DiagramGraph, depthOf: Map<string, number>): Map<string, LayoutBox> {
  const nodes: DiagramNode[] = []
  const seen = new Set<string>()
  for (const n of g.nodes) {
    if (n.kind === 'group' || seen.has(n.id)) continue // duplicate id: the first one wins
    seen.add(n.id)
    nodes.push(n)
  }
  if (nodes.length === 0) return new Map()

  const known = (d: number | undefined): d is number => d !== undefined && Number.isInteger(d) && d >= 0
  const depths = nodes.map((n) => depthOf.get(n.id)).filter(known)
  const outside = (depths.length > 0 ? Math.max(...depths) : -1) + 1
  const rings: DiagramNode[][] = []
  for (const n of nodes) {
    const d = depthOf.get(n.id)
    const ring = known(d) ? d : outside
    const list = rings[ring] ?? []
    list.push(n)
    rings[ring] = list
  }

  for (const ring of rings) ring?.sort(byId)
  const ringOf = new Map<string, number>()
  rings.forEach((ring, k) => ring?.forEach((n) => ringOf.set(n.id, k)))
  const angles = wedgeAngles(g, rings, ringOf)

  const reach = Math.max(...nodes.map((n) => Math.hypot(sizeOf(n).width, sizeOf(n).height) / 2))
  const apart = 2 * reach + CARD_GAP
  const step = 2 * reach + RING_GAP
  const centres = new Map<string, { x: number; y: number }>()
  let radius = 0
  for (let k = 0; k < rings.length; k++) {
    const ring = rings[k] ?? []
    // Two cards on a ring, an angle δ apart, are a chord 2r·sin(δ/2) apart; the closest neighbours set the radius.
    const sorted = ring.map((n) => angles.get(n.id) ?? 0).sort((a, b) => a - b)
    const closest = Math.min(...sorted.map((a, i) => (i === 0 ? 2 * Math.PI - (sorted.at(-1) ?? a) + a : a - (sorted[i - 1] ?? a))))
    const fit = ring.length < 2 ? 0 : apart / (2 * Math.sin(closest / 2))
    radius = k === 0 ? fit : Math.max(radius + step, fit)
    for (const n of ring) {
      const angle = angles.get(n.id) ?? 0
      centres.set(n.id, { x: radius * Math.cos(angle), y: radius * Math.sin(angle) })
    }
  }

  const boxes = new Map<string, LayoutBox>()
  for (const n of nodes) {
    const c = centres.get(n.id) ?? { x: 0, y: 0 }
    const { width, height } = sizeOf(n)
    boxes.set(n.id, { x: c.x - width / 2, y: c.y - height / 2, width, height })
  }
  const left = Math.min(...[...boxes.values()].map((b) => b.x))
  const top = Math.min(...[...boxes.values()].map((b) => b.y))
  for (const b of boxes.values()) {
    b.x -= left
    b.y -= top
  }
  return boxes
}

/** Each node's angle, by subtree wedges (see concentricLayout). Rings sorted by id. */
function wedgeAngles(g: DiagramGraph, rings: DiagramNode[][], ringOf: Map<string, number>): Map<string, number> {
  // How many edges join each pair of nodes, either way.
  const links = new Map<string, Map<string, number>>()
  const link = (from: string, to: string): void => {
    const counts = links.get(from) ?? new Map<string, number>()
    counts.set(to, (counts.get(to) ?? 0) + 1)
    links.set(from, counts)
  }
  for (const e of g.edges) {
    if (e.source === e.target || !ringOf.has(e.source) || !ringOf.has(e.target)) continue
    link(e.source, e.target)
    link(e.target, e.source)
  }

  const ring0 = rings[0] ?? []
  const severalChanged = ring0.length > 1
  const owners: string[] = severalChanged ? ring0.map((n) => n.id) : []
  const children = new Map<string, string[]>()
  for (let k = 1; k < rings.length; k++) {
    for (const n of rings[k] ?? []) {
      const inside = [...(links.get(n.id) ?? [])].filter(([m]) => ringOf.get(m) === k - 1)
      // Most edges first on ring 1 (which change it belongs with); by id alone further out.
      inside.sort(([a, countA], [b, countB]) => (k === 1 && countA !== countB ? countB - countA : compareIds(a, b)))
      const parent = k === 1 && !severalChanged ? undefined : inside[0]?.[0]
      if (parent === undefined) owners.push(n.id)
      else {
        const list = children.get(parent)
        if (list) list.push(n.id)
        else children.set(parent, [n.id])
      }
    }
  }
  const leaves = new Map<string, number>()
  for (let k = rings.length - 1; k >= 0; k--) {
    for (const n of rings[k] ?? []) leaves.set(n.id, (children.get(n.id) ?? []).reduce((sum, c) => sum + (leaves.get(c) ?? 1), 0) || 1)
  }

  const angles = new Map<string, number>()
  for (const n of ring0) angles.set(n.id, -Math.PI / 2) // one changed node: the centre, where the angle does not matter
  const place = (id: string, from: number, width: number): void => {
    angles.set(id, from + width / 2)
    const total = leaves.get(id) ?? 1
    let at = from
    for (const child of children.get(id) ?? []) {
      const share = (width * (leaves.get(child) ?? 1)) / total
      place(child, at, share)
      at += share
    }
  }
  const total = owners.reduce((sum, r) => sum + (leaves.get(r) ?? 1), 0)
  const first = owners[0]
  if (first !== undefined) {
    let at = -Math.PI / 2 - (Math.PI * (leaves.get(first) ?? 1)) / total
    for (const r of owners) {
      const width = (2 * Math.PI * (leaves.get(r) ?? 1)) / total
      place(r, at, width)
      at += width
    }
  }
  return angles
}
