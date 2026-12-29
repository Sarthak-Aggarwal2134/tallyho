// DiagramGraph → ELK JSON → layout boxes (or, for Rings, the concentric placement). Takes the ELK instance as an
// argument, so the worker (static elk import) and the in-process path (lazy import) share it without pulling the
// 1.6 MB ELK bundle into the main chunk.
import type { ELK, ElkExtendedEdge, ElkNode, LayoutOptions } from 'elkjs/lib/elk-api'
import { concentricLayout } from '@shared/diagram/concentric'
import { ITEM_SIZE, MORE_SIZE, type DiagramGraph, type DiagramNode, type LayoutBox, type LayoutDirection, type LayoutPreset } from '@shared/diagram/types'
import { ungroup } from '@shared/diagram/visible'
import { impactRanks } from '@shared/impactGraph'

/** Worker message protocol: `{ id, graph, direction, preset? }` → `{ id, boxes }` | `{ id, error }`. */
export interface LayoutRequest {
  id: number
  graph: DiagramGraph
  direction: LayoutDirection
  /** Absent: 'folders'. */
  preset?: LayoutPreset
}
export type LayoutResponse = { id: number; boxes: Map<string, LayoutBox> } | { id: number; error: string }

/** Applied to every node in the hierarchy. */
export const ELK_OPTIONS: LayoutOptions = {
  'elk.algorithm': 'layered',
  'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
  'elk.spacing.nodeNode': '24',
  // Room between layers for arrowheads and "×N" labels.
  'elk.layered.spacing.nodeNodeBetweenLayers': '48'
}
/**
 * Set on the root only: ELK 0.12 rejects a model order strategy on a nested node laid out with
 * INCLUDE_CHILDREN, but the root's setting covers the whole single-pass layout, nested groups included.
 */
export const ROOT_OPTIONS: LayoutOptions = {
  'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES'
}
/** Left to right: on the root, with each node's `elk.partitioning.partition` (its band, from `impactRanks`). */
export const PARTITION_OPTIONS: LayoutOptions = { 'elk.partitioning.activate': 'true' }
/** Room for the folder label at the top of a group box. */
export const GROUP_PADDING = '[top=28,left=12,bottom=12,right=12]'

function freshId(base: string, taken: ReadonlySet<string>): string {
  let id = base
  while (taken.has(id)) id += '_'
  return id
}

/** Each node's parent in the layout tree: its parentId when that is an existing group, with any parent cycle cut. */
export function layoutParents(nodes: readonly DiagramNode[]): Map<string, string | null> {
  const byId = new Map(nodes.map((n) => [n.id, n]))
  const parents = new Map<string, string | null>()
  for (const n of nodes) {
    const p = n.parentId
    parents.set(n.id, p !== undefined && p !== n.id && byId.get(p)?.kind === 'group' ? p : null)
  }
  const state = new Map<string, 'walking' | 'done'>()
  for (const n of nodes) {
    const chain: string[] = []
    for (let at: string | null = n.id; at !== null && state.get(at) !== 'done'; at = parents.get(at) ?? null) {
      if (state.get(at) === 'walking') {
        parents.set(at, null) // bad input: a parent cycle; this node moves to the top level
        break
      }
      state.set(at, 'walking')
      chain.push(at)
    }
    for (const id of chain) state.set(id, 'done')
  }
  return parents
}

/**
 * With `partitions` (Left to right), the layout is partitioned: a node of a lower partition always sits in an earlier
 * layer. Every node needs one, as ELK only guarantees the order when all nodes have a partition.
 */
export function toElkGraph(g: DiagramGraph, partitions?: ReadonlyMap<string, number>): { root: ElkNode; rootId: string } {
  const nodeIds = new Set(g.nodes.map((n) => n.id))
  const rootId = freshId('root', nodeIds)
  const root: ElkNode = { id: rootId, layoutOptions: { ...ROOT_OPTIONS, ...(partitions ? PARTITION_OPTIONS : {}) }, children: [], edges: [] }
  const parents = layoutParents(g.nodes)

  const elkNodes = new Map<string, ElkNode>()
  for (const n of g.nodes) {
    if (elkNodes.has(n.id)) continue // duplicate id: the first one wins
    const partition = partitions?.get(n.id)
    const options: LayoutOptions = {
      ...(n.kind === 'group' ? { 'elk.padding': GROUP_PADDING } : {}),
      ...(partition !== undefined ? { 'elk.partitioning.partition': String(partition) } : {})
    }
    const base: ElkNode = { id: n.id, ...(Object.keys(options).length > 0 ? { layoutOptions: options } : {}) }
    if (n.kind === 'group') elkNodes.set(n.id, { ...base, children: [], edges: [] })
    else elkNodes.set(n.id, { ...base, ...(n.kind === 'more' ? MORE_SIZE : ITEM_SIZE) })
  }
  // Children in input order: that is the model order ELK keeps.
  const placed = new Set<string>()
  for (const n of g.nodes) {
    if (placed.has(n.id)) continue
    placed.add(n.id)
    const parentId = parents.get(n.id) ?? null
    const parent = parentId === null ? root : (elkNodes.get(parentId) ?? root)
    const child = elkNodes.get(n.id)
    if (child) parent.children?.push(child)
  }

  // Each edge lives in the lowest common ancestor of its endpoints (an endpoint counts as its own ancestor).
  const ancestry = (id: string): string[] => {
    const chain: string[] = []
    for (let at: string | null = id; at !== null; at = parents.get(at) ?? null) chain.push(at)
    return chain
  }
  g.edges.forEach((e, i) => {
    if (e.source === e.target || !nodeIds.has(e.source) || !nodeIds.has(e.target)) return
    const fromSource = new Set(ancestry(e.source))
    const common = ancestry(e.target).find((id) => fromSource.has(id))
    const container = common !== undefined ? elkNodes.get(common) : undefined
    const holder = container?.children ? container : root
    const edge: ElkExtendedEdge = { id: freshId(`edge:${i}`, nodeIds), sources: [e.source], targets: [e.target] }
    holder.edges?.push(edge)
  })
  return { root, rootId }
}

/** Boxes for every laid-out node, relative to the parent's top-left corner. */
export function readBoxes(laidOut: ElkNode): Map<string, LayoutBox> {
  const boxes = new Map<string, LayoutBox>()
  const walk = (node: ElkNode): void => {
    for (const c of node.children ?? []) {
      boxes.set(c.id, { x: c.x ?? 0, y: c.y ?? 0, width: c.width ?? 0, height: c.height ?? 0 })
      walk(c)
    }
  }
  walk(laidOut)
  return boxes
}

/** Left to right's bands: each node's rank, shifted so the lowest (the deepest dependents) is partition 0. */
function partitionsOf(g: DiagramGraph): Map<string, number> {
  const ranks = impactRanks(g)
  const lowest = Math.min(0, ...ranks.values())
  return new Map([...ranks].map(([id, rank]) => [id, rank - lowest]))
}

/**
 * Boxes for a preset (see `LayoutPreset`): 'folders' and 'left-right' through ELK layered; 'rings' through
 * `concentricLayout`, ring |rank|. Left to right and Rings lay out the graph without its folders.
 */
export async function layoutGraph(elk: ELK, g: DiagramGraph, direction: LayoutDirection, preset: LayoutPreset = 'folders'): Promise<Map<string, LayoutBox>> {
  if (g.nodes.length === 0) return new Map()
  if (preset === 'rings') {
    const flat = ungroup(g)
    return concentricLayout(flat, new Map([...impactRanks(flat)].map(([id, rank]) => [id, Math.abs(rank)])))
  }
  const flat = preset === 'left-right' ? ungroup(g) : g
  const { root } = toElkGraph(flat, preset === 'left-right' ? partitionsOf(flat) : undefined)
  const laidOut = await elk.layout(root, { layoutOptions: { ...ELK_OPTIONS, 'elk.direction': direction } })
  return readBoxes(laidOut)
}
