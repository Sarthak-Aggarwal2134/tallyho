// Full graph → visible graph. Pure, deterministic functions: output order follows input order
// (the layout uses model order, so a stable order means a stable picture), and each function is
// linear in nodes + edges apart from ordering work (foldBusy sorts each hub's leaves; capNodes grows
// through a priority heap, O((n + e) log e)).
import type { DiagramEdge, DiagramGraph, DiagramNode, Tone } from './types'

/** Which tone a folded box shows when its contents differ: the most telling one wins. */
const TONE_RANK: Record<Tone, number> = { changed: 5, impacted: 4, running: 3, queued: 2, done: 1, neutral: 0 }

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** How many nodes a node on screen stands for: a "+N" bubble or a card of folded nodes says so; any other item is itself. */
export const standsFor = (n: DiagramNode): number => n.hidden ?? (n.kind === 'item' ? 1 : 0)

function indexById(nodes: readonly DiagramNode[]): Map<string, DiagramNode> {
  return new Map(nodes.map((n) => [n.id, n]))
}

/** Edges whose endpoints both survive and differ, in input order. */
function keepEdges(edges: readonly DiagramEdge[], present: ReadonlySet<string>): DiagramEdge[] {
  return edges.filter((e) => e.source !== e.target && present.has(e.source) && present.has(e.target))
}

/**
 * Re-points each edge through `to` (null drops it), drops self-loops, and merges edges that end up
 * with the same endpoints: counts summed, the relation kept only when all of them share it, the first
 * edge's id kept. Order of first appearance is kept; an edge nothing happened to keeps its object.
 * Shared by every fold (folders here, helper folds in the Agents tab).
 */
export function repointEdges(edges: readonly DiagramEdge[], to: (e: DiagramEdge) => readonly [string, string] | null): DiagramEdge[] {
  const buckets = new Map<string, Map<string, { source: string; target: string; edges: DiagramEdge[] }>>()
  const order: Array<{ source: string; target: string; edges: DiagramEdge[] }> = []
  for (const e of edges) {
    const ends = to(e)
    if (!ends || ends[0] === ends[1]) continue
    const [source, target] = ends
    let bySource = buckets.get(source)
    if (!bySource) buckets.set(source, (bySource = new Map()))
    let bucket = bySource.get(target)
    if (!bucket) {
      bySource.set(target, (bucket = { source, target, edges: [] }))
      order.push(bucket)
    }
    bucket.edges.push(e)
  }
  return order.map(({ source, target, edges: merged }): DiagramEdge => {
    const first = merged[0] as DiagramEdge
    if (merged.length === 1 && source === first.source && target === first.target) return first
    const count = merged.reduce((sum, e) => sum + (e.count ?? 1), 0)
    const relation = merged.every((e) => e.relation === first.relation) ? first.relation : undefined
    return {
      id: first.id,
      source,
      target,
      ...(relation !== undefined ? { relation } : {}),
      ...(count > 1 ? { count } : {})
    }
  })
}

/**
 * Collapsed groups become one item each, which counts what was inside ("+N" bubbles and cards of folded nodes by what
 * they stand for); everything inside disappears.
 * Edges are re-pointed to the box they now come from or go to, edges that end up inside one box are
 * dropped, and edges that end up with the same endpoints are merged (counts summed; the relation is
 * kept only when all merged edges share it; the merged edge keeps the first edge's id).
 * When collapsed groups are nested, the outermost one wins.
 */
export function foldGroups(g: DiagramGraph, collapsed: ReadonlySet<string>): DiagramGraph {
  const byId = indexById(g.nodes)
  const active = new Set([...collapsed].filter((id) => byId.get(id)?.kind === 'group'))
  if (active.size === 0) return g

  // The outermost collapsed ancestor-or-self of each node, if any.
  const memo = new Map<string, string | null>()
  const visiting = new Set<string>()
  const foldedInto = (id: string): string | null => {
    const known = memo.get(id)
    if (known !== undefined) return known
    if (visiting.has(id)) return null // a parent cycle in bad input: treat as top level
    visiting.add(id)
    const parent = byId.get(id)?.parentId
    const above = parent !== undefined && byId.has(parent) ? foldedInto(parent) : null
    const result = above ?? (active.has(id) ? id : null)
    visiting.delete(id)
    memo.set(id, result)
    return result
  }

  const inside = new Map<string, { items: number; rank: number; tone: Tone | null }>()
  for (const n of g.nodes) {
    const box = foldedInto(n.id)
    if (box === null || box === n.id || n.kind === 'group') continue
    const acc = inside.get(box) ?? { items: 0, rank: -1, tone: null }
    acc.items += standsFor(n)
    if (n.kind === 'item' && TONE_RANK[n.tone] > acc.rank) {
      acc.rank = TONE_RANK[n.tone]
      acc.tone = n.tone
    }
    inside.set(box, acc)
  }

  const nodes: DiagramNode[] = []
  for (const n of g.nodes) {
    const box = foldedInto(n.id)
    if (box === null) nodes.push(n)
    else if (box === n.id) {
      const acc = inside.get(n.id)
      const folded: DiagramNode = { ...n, kind: 'item', sublabel: plural(acc?.items ?? 0, 'item'), tone: acc?.tone ?? n.tone }
      delete folded.hidden
      nodes.push(folded)
    }
  }

  const present = new Set(nodes.map((n) => n.id))
  const edges = repointEdges(g.edges, (e) => {
    const ends = [foldedInto(e.source) ?? e.source, foldedInto(e.target) ?? e.target] as const
    return present.has(ends[0]) && present.has(ends[1]) ? ends : null
  })
  return { nodes, edges }
}

/**
 * The graph without folders, for the views that draw none (Left to right, Rings): every group goes, and so does every
 * parent link, bubbles' included. Order and edges between what is left stay. A graph without folders comes back as is.
 */
export function ungroup(g: DiagramGraph): DiagramGraph {
  if (!g.nodes.some((n) => n.kind === 'group' || n.parentId !== undefined)) return g
  const nodes = g.nodes.flatMap((n): DiagramNode[] => {
    if (n.kind === 'group') return []
    if (n.parentId === undefined) return [n]
    const flat = { ...n }
    delete flat.parentId
    return [flat]
  })
  return { nodes, edges: keepEdges(g.edges, new Set(nodes.map((n) => n.id))) }
}

/** Removes groups that had children before but have none left, bottom-up. */
function pruneEmptiedGroups(before: readonly DiagramNode[], nodes: DiagramNode[]): DiagramNode[] {
  const hadChildren = new Set<string>()
  for (const n of before) if (n.parentId !== undefined) hadChildren.add(n.parentId)
  const byId = indexById(nodes)
  const childCount = new Map<string, number>()
  for (const n of nodes) {
    if (n.parentId !== undefined && byId.has(n.parentId)) childCount.set(n.parentId, (childCount.get(n.parentId) ?? 0) + 1)
  }
  const queue = nodes.filter((n) => n.kind === 'group' && hadChildren.has(n.id) && !childCount.get(n.id))
  const removed = new Set<string>()
  for (let group = queue.pop(); group; group = queue.pop()) {
    if (removed.has(group.id)) continue
    removed.add(group.id)
    const parent = group.parentId !== undefined ? byId.get(group.parentId) : undefined
    if (!parent || removed.has(parent.id)) continue
    const left = (childCount.get(parent.id) ?? 1) - 1
    childCount.set(parent.id, left)
    if (left === 0) queue.push(parent)
  }
  return removed.size === 0 ? nodes : nodes.filter((n) => !removed.has(n.id))
}

function uniqueId(wanted: string, taken: ReadonlySet<string>): string {
  if (!taken.has(wanted)) return wanted
  for (let i = 2; ; i++) if (!taken.has(`${wanted}#${i}`)) return `${wanted}#${i}`
}

/**
 * Past `max` changed items, all of them fold into one card per folder ("50 changed in client/api/", `hidden: 50`), placed
 * where the folder's first one was. When that is still more than `max` cards, the cards stand for the folders one level
 * up, and so on; at the top one card is left. A card that stands for more than one folder says how many in `meta.folders`.
 * Edges are re-pointed to the cards and merged as in `foldGroups`; groups left empty are removed. A graph within `max` comes
 * back as it is.
 */
export function foldChanged(g: DiagramGraph, max: number): DiagramGraph {
  const changed = g.nodes.filter((n) => n.kind === 'item' && n.tone === 'changed')
  if (changed.length <= max) return g

  const byId = indexById(g.nodes)
  /** A folder and those around it, outermost first; empty at the top level. */
  const trailOf = (folder: string | undefined): string[] => {
    const trail: string[] = []
    for (let p = folder; p !== undefined && byId.get(p)?.kind === 'group' && !trail.includes(p); p = byId.get(p)?.parentId) trail.unshift(p)
    return trail
  }
  const trails = changed.map((n) => trailOf(n.parentId))
  // '' = the top level.
  const foldersAt = (level: number): string[] => trails.map((trail) => trail[Math.min(level, trail.length) - 1] ?? '')
  let level = trails.reduce((deepest, trail) => Math.max(deepest, trail.length), 0)
  let folders = foldersAt(level)
  while (level > 0 && new Set(folders).size > max) folders = foldersAt(--level)

  const held = new Map<string, DiagramNode[]>()
  changed.forEach((n, i) => {
    const folder = folders[i] ?? ''
    const list = held.get(folder)
    if (list) list.push(n)
    else held.set(folder, [n])
  })
  const taken = new Set(g.nodes.map((n) => n.id))
  const cards = new Map<string, DiagramNode>()
  for (const [folder, nodes] of held) {
    const id = uniqueId(`${folder}::changed`, taken)
    taken.add(id)
    // The whole path, as the views without folder boxes show only the card.
    const path = trailOf(folder).map((p) => byId.get(p)?.label ?? '').join('')
    const own = new Set(nodes.map((n) => n.parentId)).size
    cards.set(folder, {
      id,
      ...(folder ? { parentId: folder } : {}),
      kind: 'item',
      label: byId.get(folder)?.label ?? './',
      sublabel: `${nodes.length} changed${path ? ` in ${path}` : ''}`,
      tone: 'changed',
      hidden: nodes.length,
      ...(own > 1 ? { meta: { folders: String(own) } } : {})
    })
  }
  const cardOf = new Map(changed.map((n, i) => [n.id, cards.get(folders[i] ?? '') as DiagramNode]))

  const nodes: DiagramNode[] = []
  const placed = new Set<DiagramNode>()
  for (const n of g.nodes) {
    const card = cardOf.get(n.id)
    if (!card) nodes.push(n)
    else if (!placed.has(card)) {
      placed.add(card)
      nodes.push(card)
    }
  }
  return {
    nodes: pruneEmptiedGroups(g.nodes, nodes),
    edges: repointEdges(g.edges, (e) => [cardOf.get(e.source)?.id ?? e.source, cardOf.get(e.target)?.id ?? e.target])
  }
}

/**
 * A busy item keeps at most `maxDegree` neighbours on screen; its leaf neighbours (items whose only
 * connection is this hub) beyond that fold into one 'more' bubble ("+N") in the hub's group, placed
 * right after the hub, with its edge pointing the way most of the folded edges did. Neighbours with
 * other connections, neighbours in `keep`, groups and bubbles are never folded (hiding them would
 * strand what they connect to) and use up the visible slots first; the remaining slots go to leaves
 * in input order. A bubble is only made when it hides at least two nodes; its `meta.hub` is the hub's
 * id, plus whatever `describe` says about the nodes it hides. Groups left empty are removed.
 */
export function foldBusy(
  g: DiagramGraph,
  opts: { maxDegree: number; keep: ReadonlySet<string>; describe?: (hidden: DiagramNode[]) => Record<string, string> }
): DiagramGraph {
  const byId = indexById(g.nodes)
  const position = new Map(g.nodes.map((n, i) => [n.id, i]))
  // Per node: neighbour id → +1 for each edge out of the node, -1 for each edge into it.
  const adjacency = new Map<string, Map<string, number>>()
  const link = (from: string, to: string, way: number): void => {
    let m = adjacency.get(from)
    if (!m) adjacency.set(from, (m = new Map()))
    m.set(to, (m.get(to) ?? 0) + way)
  }
  for (const e of g.edges) {
    if (e.source === e.target || !byId.has(e.source) || !byId.has(e.target)) continue
    link(e.source, e.target, 1)
    link(e.target, e.source, -1)
  }
  const foldable = (id: string): boolean => !opts.keep.has(id) && byId.get(id)?.kind === 'item' && adjacency.get(id)?.size === 1

  // A folded node is a leaf of exactly one hub, so hubs never compete for the same node.
  const folded = new Set<string>()
  const bubbles = new Map<string, { node: DiagramNode; edge: DiagramEdge }>()
  const taken = new Set(g.nodes.map((n) => n.id))
  for (const edge of g.edges) taken.add(edge.id)

  for (const hub of g.nodes) {
    const around = adjacency.get(hub.id)
    if (hub.kind !== 'item' || !around || around.size <= opts.maxDegree) continue
    const leaves = [...around.keys()].filter(foldable)
    leaves.sort((a, b) => (position.get(a) ?? 0) - (position.get(b) ?? 0))
    const slots = Math.max(0, opts.maxDegree - (around.size - leaves.length))
    const hide = leaves.slice(slots)
    if (hide.length < 2) continue
    let way = 0
    for (const id of hide) {
      folded.add(id)
      way += around.get(id) ?? 0
    }
    const id = uniqueId(`${hub.id}::more`, taken)
    taken.add(id)
    const edgeId = uniqueId(`${id}::edge`, taken)
    taken.add(edgeId)
    const node: DiagramNode = {
      id,
      ...(hub.parentId !== undefined ? { parentId: hub.parentId } : {}),
      kind: 'more',
      label: `+${hide.length}`,
      tone: 'neutral',
      hidden: hide.length,
      meta: { hub: hub.id, ...opts.describe?.(hide.flatMap((h) => byId.get(h) ?? [])) }
    }
    // way < 0: most folded edges pointed into the hub, so the bubble does too.
    const edge: DiagramEdge = way < 0 ? { id: edgeId, source: id, target: hub.id } : { id: edgeId, source: hub.id, target: id }
    bubbles.set(hub.id, { node, edge })
  }
  if (bubbles.size === 0) return g

  const nodes: DiagramNode[] = []
  for (const n of g.nodes) {
    if (folded.has(n.id)) continue
    nodes.push(n)
    const bubble = bubbles.get(n.id)
    if (bubble) nodes.push(bubble.node)
  }
  const kept = pruneEmptiedGroups(g.nodes, nodes)
  const present = new Set(kept.map((n) => n.id))
  const edges = keepEdges(g.edges, present)
  for (const { edge } of bubbles.values()) edges.push(edge)
  return { nodes: kept, edges }
}

/** A binary max-heap of ids under `before(a, b)` ("a comes out first"). */
function idHeap(before: (a: string, b: string) => boolean): { push(id: string): void; pop(): string | undefined } {
  const heap: string[] = []
  const swap = (i: number, j: number): void => {
    const t = heap[i] as string
    heap[i] = heap[j] as string
    heap[j] = t
  }
  return {
    push(id) {
      heap.push(id)
      for (let i = heap.length - 1; i > 0; ) {
        const parent = (i - 1) >> 1
        if (!before(heap[i] as string, heap[parent] as string)) break
        swap(i, parent)
        i = parent
      }
    },
    pop() {
      const top = heap[0]
      const last = heap.pop()
      if (heap.length > 0 && last !== undefined) {
        heap[0] = last
        for (let i = 0; ; ) {
          const [l, r] = [2 * i + 1, 2 * i + 2]
          let best = i
          if (l < heap.length && before(heap[l] as string, heap[best] as string)) best = l
          if (r < heap.length && before(heap[r] as string, heap[best] as string)) best = r
          if (best === i) break
          swap(i, best)
          i = best
        }
      }
      return top
    }
  }
}

/**
 * Caps the items at `cap` by connected growth (ruling R13), so nothing kept is cut off:
 * - Seeds (priority `Infinity`) are always kept, even past the cap. Without any seed, the
 *   highest-priority item seeds the growth.
 * - Then, until the cap, the highest-priority item (ties: earlier in the input) that has an edge to
 *   a kept item is kept.
 * - Dropped items become one 'more' bubble ("+N", `hidden: N`) per folder, placed where the folder's
 *   first dropped item was. 'more' bubbles already in the graph stay next to a kept node, or are
 *   dropped and counted into their folder's bubble. Edges between a kept node and a dropped one are
 *   re-pointed to that bubble and merged (counts summed); edges between dropped nodes go.
 * - Groups survive when they contain something kept or a bubble. Bubbles and groups do not count
 *   against the cap. A graph within the cap is returned as it is.
 * - With `describe`, each new bubble's `meta` is what it says about the nodes the bubble stands for (dropped items and
 *   dropped bubbles, in input order).
 */
export function capNodes(
  g: DiagramGraph,
  cap: number,
  priority: (n: DiagramNode) => number,
  describe?: (members: DiagramNode[]) => Record<string, string>
): DiagramGraph {
  const itemNodes = g.nodes.filter((n) => n.kind === 'item')
  if (itemNodes.length <= cap) return g

  const byId = indexById(g.nodes)
  const position = new Map(g.nodes.map((n, i) => [n.id, i]))
  const rank = new Map<string, number>()
  for (const n of itemNodes) {
    const p = priority(n)
    rank.set(n.id, Number.isNaN(p) ? -Infinity : p)
  }
  const neighbours = new Map<string, string[]>()
  const link = (from: string, to: string): void => {
    let list = neighbours.get(from)
    if (!list) neighbours.set(from, (list = []))
    list.push(to)
  }
  for (const e of g.edges) {
    if (e.source === e.target || !rank.has(e.source) || !rank.has(e.target)) continue
    link(e.source, e.target)
    link(e.target, e.source)
  }
  const before = (a: string, b: string): boolean => {
    const [pa, pb] = [rank.get(a) ?? -Infinity, rank.get(b) ?? -Infinity]
    return pa !== pb ? pa > pb : (position.get(a) ?? 0) < (position.get(b) ?? 0)
  }

  const kept = new Set<string>()
  const frontier = idHeap(before)
  const admit = (id: string): void => {
    kept.add(id)
    for (const next of neighbours.get(id) ?? []) if (!kept.has(next)) frontier.push(next)
  }
  for (const n of itemNodes) if (rank.get(n.id) === Infinity) admit(n.id)
  if (kept.size === 0) {
    const best = itemNodes.reduce((a, b) => (before(b.id, a.id) ? b : a))
    if (cap >= 1) admit(best.id)
  }
  while (kept.size < cap) {
    const next = frontier.pop()
    if (next === undefined) break
    if (!kept.has(next)) admit(next)
  }

  // Bubbles already in the graph stay only next to a kept node.
  for (const e of g.edges) {
    if (kept.has(e.source) && byId.get(e.target)?.kind === 'more') kept.add(e.target)
    if (kept.has(e.target) && byId.get(e.source)?.kind === 'more') kept.add(e.source)
  }

  // One bubble per folder for what was dropped there ('' = the top level).
  const folderOf = (n: DiagramNode): string => (n.parentId !== undefined && byId.get(n.parentId)?.kind === 'group' ? n.parentId : '')
  const dropped = new Map<string, number>()
  const firstDrop = new Map<string, string>()
  const members = new Map<string, DiagramNode[]>()
  for (const n of g.nodes) {
    if (n.kind === 'group' || kept.has(n.id)) continue
    const folder = folderOf(n)
    dropped.set(folder, (dropped.get(folder) ?? 0) + standsFor(n))
    if (!firstDrop.has(folder)) firstDrop.set(folder, n.id)
    const list = members.get(folder)
    if (list) list.push(n)
    else members.set(folder, [n])
  }
  const taken = new Set(g.nodes.map((n) => n.id))
  const bubbleOf = new Map<string, DiagramNode>()
  for (const [folder, count] of dropped) {
    if (count === 0) continue
    const id = uniqueId(`${folder}::more`, taken)
    taken.add(id)
    const meta = describe?.(members.get(folder) ?? [])
    bubbleOf.set(folder, { id, ...(folder ? { parentId: folder } : {}), kind: 'more', label: `+${count}`, tone: 'neutral', hidden: count, ...(meta ? { meta } : {}) })
  }

  // Every group that contains something kept or a bubble, walking up until a group is already known.
  const groups = new Set<string>()
  const keepAncestors = (parentId: string | undefined): void => {
    for (let p = parentId; p !== undefined && !groups.has(p) && byId.has(p); p = byId.get(p)?.parentId) groups.add(p)
  }
  for (const id of kept) keepAncestors(byId.get(id)?.parentId)
  for (const folder of bubbleOf.keys()) keepAncestors(folder || undefined)

  const nodes: DiagramNode[] = []
  const bubbleAt = new Map([...bubbleOf].map(([folder, bubble]) => [firstDrop.get(folder), bubble]))
  for (const n of g.nodes) {
    if (kept.has(n.id) || groups.has(n.id)) nodes.push(n)
    const bubble = bubbleAt.get(n.id)
    if (bubble) nodes.push(bubble)
  }

  const present = new Set(nodes.map((n) => n.id))
  const edges = repointEdges(g.edges, (e) => {
    const end = (id: string): { id: string; dropped: boolean } | null => {
      if (present.has(id)) return { id, dropped: false }
      const n = byId.get(id)
      const bubble = n && n.kind !== 'group' ? bubbleOf.get(folderOf(n)) : undefined
      return bubble ? { id: bubble.id, dropped: true } : null
    }
    const [source, target] = [end(e.source), end(e.target)]
    if (!source || !target || (source.dropped && target.dropped)) return null
    return [source.id, target.id]
  })
  return { nodes, edges }
}
