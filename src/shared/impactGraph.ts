// Changed ranges + code graph -> the folder-grouped diagram of what the change touches.
// Pure: no Node APIs, so the browser preview can run it too.
import type { ChangedRange, CodeGraph, CodeNode } from './codeGraph'
import type { DiagramEdge, DiagramGraph, DiagramNode, Tone } from './diagram/types'
import { capNodes, foldBusy, foldChanged, standsFor } from './diagram/visible'

/** The code relations that mean "depends on" (source depends on target). */
export const DEFAULT_RELATIONS: ReadonlySet<string> = new Set(['calls', 'imports', 'imports_from', 'inherits', 'uses', 'indirect_call'])

export const MAX_GROUP_LEVELS = 3
const MIN_DEGREE = 12
/** More changed nodes than this fold into one card per folder: the layout takes too long for many more. */
const MAX_CHANGED = 240

interface GraphIndex {
  byId: Map<string, CodeNode>
  /** Per file: nodes with a line, ascending, each with the last line it is taken to cover; or all nodes when none has a line. */
  byFile: Map<string, { spans: Array<{ node: CodeNode; start: number; end: number }>; unlined: CodeNode[] }>
}

const indexes = new WeakMap<CodeGraph, GraphIndex>()

function indexOf(g: CodeGraph): GraphIndex {
  const known = indexes.get(g)
  if (known) return known
  const byId = new Map(g.nodes.map((n) => [n.id, n]))
  const files = new Map<string, CodeNode[]>()
  for (const n of g.nodes) {
    const list = files.get(n.file)
    if (list) list.push(n)
    else files.set(n.file, [n])
  }
  const byFile: GraphIndex['byFile'] = new Map()
  for (const [file, nodes] of files) {
    const lined = nodes.filter((n): n is CodeNode & { line: number } => n.line !== undefined).sort((a, b) => a.line - b.line)
    // A node has no end line: it covers up to the next node that starts later in the same file. Found in one pass from the
    // last node back, as a minified file can hold tens of thousands of nodes on one line.
    const spans: Array<{ node: CodeNode; start: number; end: number }> = []
    let end = Infinity
    let below = Infinity // the start line of the node after this one
    for (const node of lined.toReversed()) {
      if (node.line < below) end = below - 1
      below = node.line
      spans.push({ node, start: node.line, end })
    }
    spans.reverse()
    byFile.set(file, { spans, unlined: nodes.filter((n) => n.line === undefined) })
  }
  const index = { byId, byFile }
  indexes.set(g, index)
  return index
}

const CONTAINER_RELATIONS: ReadonlySet<string> = new Set(['contains', 'method'])
/** A field, or a case of an enum, that is a node of its own. */
const FIELD_RELATIONS: ReadonlySet<string> = new Set(['defines', 'case_of'])

/**
 * The node that stands for a file as a whole. Its line is 1, so it also covers what stands above the first function. It has the name of
 * the file, and as many of its folders as it takes to tell it from another file of that name (`shared/index.ts`).
 */
export const isFileNode = (n: CodeNode): boolean => n.label !== '' && `/${n.file}`.endsWith(`/${n.label}`)

const nameOf = (n: CodeNode): string => n.label.replace(/^\./, '').replace(/\(\)$/, '')
/** As the graph names a function. What a class or a constant holds one step in is not the body of one. */
const isFunction = (n: CodeNode): boolean => n.label.endsWith('()')

/** The whole file is new, gone, or was not compared line by line. */
const isWhole = (r: ChangedRange): boolean => r.end >= Number.MAX_SAFE_INTEGER

const INITS: ReadonlySet<string> = new Set(['constructor', '__init__', '__new__', '__construct', 'initialize', 'init'])
/** `.constructor()`, `.__init__()` and what else languages call it, also the class's own name. Nobody calls it by that name: they use the class. */
const isConstructor = (method: CodeNode, of: CodeNode): boolean => {
  const name = nameOf(method)
  return INITS.has(name) || name === of.label
}

export interface Seeds {
  /** All nodes the change touches, in the graph's order: those that the drawing of every function has as changed. */
  ids: string[]
  /** Of these, and of what goes with them, those that changed for certain, each with the changed files that it comes from. */
  sure: Map<string, Set<string>>
  /** Those of which nobody can say whether their callers use what changed. */
  partly: Map<string, Set<string>>
  /** Files with a change that lies in nothing the graph knows. */
  unsure: Set<string>
}

/**
 * Nodes the change touches: those whose lines meet a changed range; the unlined nodes of a changed
 * file when no lined node of it was hit; and the code containers (outer function, class) of every
 * seeded node. A container needs a line of its own and must not be the file itself.
 *
 * `partly` is a class when one of its methods changed; a file with functions when lines outside them did; and a function when a line
 * below it did that stands outside of it. An outer function is not one of them: what changed inside it is its own code. A class is
 * `sure` when its constructor, its head or a field of its own changed. Then all of its methods and its subclasses are. A method that is
 * new or gone (`holds`) makes it `partly`; where nobody can tell what a line of the class is, its methods and subclasses are that too.
 */
export function seedsOf(g: CodeGraph, changed: readonly ChangedRange[]): Seeds {
  const { byFile, byId } = indexOf(g)
  const seeds = new Set<string>()
  const [sure, partly] = [new Map<string, Set<string>>(), new Map<string, Set<string>>()]
  const unsure = new Set<string>()
  /** False when nothing was new in it. */
  const mark = (map: typeof sure, id: string, files: Iterable<string>): boolean => {
    let known = map.get(id)
    const before = known?.size
    if (!known) map.set(id, (known = new Set()))
    for (const file of files) known.add(file)
    return known.size !== before
  }

  const outside = new Map<string, Array<{ id: string; relation: string }>>() // contained -> containers
  const [methods, subclasses] = [new Map<string, string[]>(), new Map<string, string[]>()]
  const put = <T>(map: Map<string, T[]>, key: string, value: T): void => void (map.get(key)?.push(value) ?? map.set(key, [value]))
  for (const { source, target, relation } of g.edges) {
    if (CONTAINER_RELATIONS.has(relation) || FIELD_RELATIONS.has(relation)) put(outside, target, { id: source, relation })
    if (relation === 'method') put(methods, source, target)
    if (relation === 'inherits') put(subclasses, target, source)
  }
  /** The outermost code around it that is not the file, or itself. */
  const outermostOf = (node: CodeNode): CodeNode => {
    const passed = new Set<CodeNode>()
    for (let at: CodeNode | undefined = node; at && !passed.has(at); ) {
      passed.add((node = at))
      at = outside.get(at.id)?.map((o) => byId.get(o.id)).find((n) => n && !isFileNode(n))
    }
    return node
  }
  /** Classes with a change of which nobody can tell what it is. */
  const unclear = new Set<string>()

  for (const r of changed) {
    const file = r.file.replace(/^(\.\/)+/, '')
    const entry = byFile.get(file)
    if (!entry) continue
    const nodes = [...entry.spans.map((s) => s.node), ...entry.unlined]
    // A file of which the graph knows nothing smaller, such as one with settings, is as close as it gets.
    const isAll = isWhole(r) || nodes.length === 1
    let isKnown = false
    const touched = entry.spans.filter((s) => s.start <= r.end && s.end >= r.start)
    const beginsIn = ({ node, start }: (typeof touched)[number]): boolean => !r.isInsert && (start >= r.start || (r.names?.includes(nameOf(node)) ?? false))
    // A method that is gone took the empty line and the notes above it along: they are not of the one before.
    const hits = r.holds === 'method' && touched.some(beginsIn) ? touched.filter(beginsIn) : touched
    for (const hit of hits) {
      const { node } = hit
      seeds.add(node.id)
      // One step in is a line of the class around, or of the function around.
      const outer = r.level === 1 && !isFileNode(node) ? outermostOf(node) : undefined
      const home = outer && !isFunction(outer) ? outer.id : undefined
      const isOwn = beginsIn(hit) || (r.level === undefined ? r.holds === undefined : r.level === 1 && home === undefined)
      if (isAll || (!isFileNode(node) && isOwn)) mark(sure, node.id, [file])
      else {
        mark(partly, node.id, [file])
        if (home === undefined && (r.level !== undefined || r.holds === undefined || isFileNode(node))) continue
      }
      isKnown = true
      if (home === undefined) continue
      mark(r.holds === undefined ? sure : partly, home, [file])
      if (r.holds === 'unclear') unclear.add(home)
    }
    if (hits.length === 0) {
      for (const n of entry.unlined) mark(isAll ? sure : partly, n.id, [file])
      isKnown = isAll
    }
    if (isKnown) continue
    unsure.add(file)
    // Who imports the file may use what the graph does not know of it.
    for (const n of nodes) if (isFileNode(n)) mark(partly, n.id, [file])
  }
  // Unlined nodes only when no lined one of their file was hit.
  for (const file of new Set(changed.map((r) => r.file.replace(/^(\.\/)+/, '')))) {
    const entry = byFile.get(file)
    if (entry && !entry.spans.some((s) => seeds.has(s.node.id))) for (const n of entry.unlined) seeds.add(n.id)
  }

  // Outwards: the function around a function changed with it, and a class with a method that says how it is made.
  const queue = [...seeds]
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    for (const { id: outer, relation } of outside.get(id) ?? []) {
      const n = byId.get(outer)
      if (!n || n.line === undefined || isFileNode(n)) continue
      const files = sure.get(id)
      const isSure = files !== undefined && (relation !== 'method' || isConstructor(byId.get(id)!, n))
      const isNews = isSure ? mark(sure, outer, files) : !FIELD_RELATIONS.has(relation) && mark(partly, outer, files ?? partly.get(id) ?? [])
      if (!FIELD_RELATIONS.has(relation)) seeds.add(outer)
      // Reached once more, and with something new: so are those around it.
      if (isNews) queue.push(outer)
    }
  }
  // Inwards: a class that changed takes along its methods, and each class that is made of it. So does one that may have.
  const takeAlong = (map: typeof sure, taken: string[]): void => {
    for (let id = taken.pop(); id !== undefined; id = taken.pop()) {
      for (const inner of [...(methods.get(id) ?? []), ...(subclasses.get(id) ?? [])]) if (mark(map, inner, map.get(id)!)) taken.push(inner)
    }
  }
  takeAlong(sure, [...sure.keys()])
  takeAlong(partly, [...unclear])
  for (const id of sure.keys()) partly.delete(id)
  return { ids: g.nodes.filter((n) => seeds.has(n.id)).map((n) => n.id), sure, partly, unsure }
}

const groupId = (path: string): string => `dir:${path}`

function groupsFor(files: Iterable<string>): DiagramNode[] {
  const paths = new Set<string>()
  for (const file of files) {
    const dirs = file.split('/').slice(0, -1).slice(0, MAX_GROUP_LEVELS)
    for (let i = 1; i <= dirs.length; i++) paths.add(dirs.slice(0, i).join('/'))
  }
  // A parent's path is a prefix of its children's, so it sorts first.
  return [...paths].sort().map((path): DiagramNode => {
    const cut = path.lastIndexOf('/')
    return {
      id: groupId(path),
      ...(cut >= 0 ? { parentId: groupId(path.slice(0, cut)) } : {}),
      kind: 'group',
      label: `${path.slice(cut + 1)}/`,
      tone: 'neutral'
    }
  })
}

const folderOf = (file: string): string | undefined => {
  const dirs = file.split('/').slice(0, -1).slice(0, MAX_GROUP_LEVELS)
  return dirs.length > 0 ? groupId(dirs.join('/')) : undefined
}

/** Which side of the change a node is on, and how far: what depends on it (callers) or what it uses. */
function sideOf(n: DiagramNode): { side: 'dependents' | 'uses'; depth: number } {
  const depth = Number(n.meta?.['depth'])
  const side = n.kind === 'more' ? (n.meta?.['side'] === 'uses' ? 'uses' : 'dependents') : n.tone === 'neutral' ? 'uses' : 'dependents'
  return { side, depth: Number.isInteger(depth) && depth >= 1 ? depth : 1 }
}

/**
 * What a "+N" bubble stands for, so Left to right and Rings can place it without looking at its edges: callers when any
 * member is a caller, else uses; and the nearest depth of those members, at least 1 (a bubble never stands for the change).
 */
function describeHidden(members: readonly DiagramNode[]): Record<string, string> {
  const sides = members.map(sideOf)
  const callers = sides.filter((m) => m.side === 'dependents')
  const pool = callers.length > 0 ? callers : sides
  return { side: callers.length > 0 ? 'dependents' : 'uses', depth: String(Math.max(1, Math.min(...pool.map((m) => m.depth)))) }
}

function priorityOf(n: DiagramNode): number {
  if (n.tone === 'changed') return Infinity
  const depth = Number(n.meta?.['depth'] ?? 1)
  return (n.tone === 'impacted' ? 100 : 50) - 10 * depth
}

const isChange = (n: DiagramNode): boolean => n.kind === 'item' && n.tone === 'changed'

/** How many pieces of code the drawing shows, those that a card of changed ones stands for included. The rest is in its "+N". */
export const shownCountOf = (g: DiagramGraph): number => g.nodes.reduce((sum, n) => (n.kind === 'item' ? sum + standsFor(n) : sum), 0)

/** How many code nodes the change touches, those folded into cards included. */
export const changedCountOf = (g: DiagramGraph): number => g.nodes.reduce((sum, n) => (isChange(n) ? sum + standsFor(n) : sum), 0)

/**
 * Starts from the code the change touches and walks, up to `depth` steps, to what depends on it
 * (callers, importers, subclasses: tone `impacted`) and, one step only, to what it uses (`neutral`).
 * Nodes sit in nested folder boxes (at most three levels); past MAX_CHANGED changed nodes, those fold into one card per
 * folder; busy hubs fold into "+N" and the whole is capped at `cap` items (the changed ones, or their cards, are always
 * kept). Edges point from dependant to dependency.
 */
export const impactGraph = (g: CodeGraph, changed: readonly ChangedRange[], o: ImpactOptions): DiagramGraph => drawImpact(g, changed, o).graph

interface ImpactOptions {
  depth: number
  cap: number
  relations: ReadonlySet<string>
}

/** The same, with how many pieces of code there are to show, before any is folded or cut. */
export function drawImpact(g: CodeGraph, changed: readonly ChangedRange[], o: ImpactOptions): { graph: DiagramGraph; total: number } {
  const { ids: seeds } = seedsOf(g, changed)
  if (seeds.length === 0) return { graph: { nodes: [], edges: [] }, total: 0 }
  const { byId } = indexOf(g)

  const dependants = new Map<string, string[]>() // target -> sources that depend on it
  const dependencies = new Map<string, string[]>() // source -> targets it depends on
  const allowed: CodeGraph['edges'] = []
  for (const e of g.edges) {
    if (!o.relations.has(e.relation) || e.source === e.target || !byId.has(e.source) || !byId.has(e.target)) continue
    allowed.push(e)
    const up = dependants.get(e.target)
    if (up) up.push(e.source)
    else dependants.set(e.target, [e.source])
    const down = dependencies.get(e.source)
    if (down) down.push(e.target)
    else dependencies.set(e.source, [e.target])
  }

  const reached = new Map<string, { tone: Tone; depth: number }>()
  for (const id of seeds) reached.set(id, { tone: 'changed', depth: 0 })
  let frontier = seeds
  for (let depth = 1; depth <= o.depth && frontier.length > 0; depth++) {
    const next: string[] = []
    for (const id of frontier) {
      for (const caller of dependants.get(id) ?? []) {
        if (reached.has(caller)) continue
        reached.set(caller, { tone: 'impacted', depth })
        next.push(caller)
      }
    }
    frontier = next
  }
  for (const id of seeds) {
    for (const used of dependencies.get(id) ?? []) if (!reached.has(used)) reached.set(used, { tone: 'neutral', depth: 1 })
  }

  const items: DiagramNode[] = []
  const files = new Map<string, string>()
  for (const [id, { tone, depth }] of reached) {
    const n = byId.get(id) as CodeNode
    const base = n.file.split('/').pop() ?? n.file
    const parent = folderOf(n.file)
    files.set(id, n.file)
    items.push({
      id,
      ...(parent !== undefined ? { parentId: parent } : {}),
      kind: 'item',
      label: n.label,
      ...(n.file ? { sublabel: n.line !== undefined ? `${base}:${n.line}` : base } : {}),
      tone,
      meta: { file: n.file, depth: String(depth), ...(n.line !== undefined ? { line: String(n.line) } : {}) }
    })
  }

  const seen = new Set<string>()
  const edges: DiagramEdge[] = []
  for (const e of allowed) {
    if (!reached.has(e.source) || !reached.has(e.target)) continue
    const id = `${e.source}->${e.target}`
    if (seen.has(id)) continue
    seen.add(id)
    edges.push({ id, source: e.source, target: e.target, relation: e.relation })
  }

  const full = foldChanged({ nodes: [...groupsFor(files.values()), ...items], edges }, MAX_CHANGED)
  const change = new Set(full.nodes.filter(isChange).map((n) => n.id))
  // 12 neighbours at the default cap of 60; a bigger cap ("Show more") lets a hub show proportionally more.
  const folded = foldBusy(full, { maxDegree: Math.max(MIN_DEGREE, Math.floor(o.cap / 5)), keep: change, describe: describeHidden })
  return { graph: capNodes(folded, o.cap, priorityOf, describeHidden), total: reached.size }
}

/**
 * Where each node of an impact diagram sits in Left to right and Rings, as a signed rank: 0 for the change, -d for what
 * depends on it at depth d, +1 for what it uses. Left to right draws one band per rank, lowest on the left; Rings puts
 * rank r on ring |r|. A "+N" bubble takes the side and depth of what it stands for (`meta.side`, `meta.depth`, written
 * by impactGraph), never its edges, so it is never ranked with the change and the order of the edges does not matter;
 * a bubble that does not say joins the deepest callers shown (at least a ring out). Groups get no rank.
 */
export function impactRanks(g: DiagramGraph): Map<string, number> {
  const ranks = new Map<string, number>()
  for (const n of g.nodes) {
    if (n.kind !== 'item' || ranks.has(n.id)) continue
    const depth = Number(n.meta?.['depth'])
    ranks.set(n.id, n.tone === 'changed' ? 0 : n.tone === 'neutral' ? 1 : -(Number.isInteger(depth) && depth > 0 ? depth : 1))
  }
  const deepest = Math.min(-1, ...ranks.values())
  for (const n of g.nodes) {
    if (n.kind !== 'more' || ranks.has(n.id)) continue
    if (n.meta?.['side'] === undefined) {
      ranks.set(n.id, deepest)
      continue
    }
    const { side, depth } = sideOf(n)
    ranks.set(n.id, side === 'uses' ? depth : -depth)
  }
  return ranks
}
