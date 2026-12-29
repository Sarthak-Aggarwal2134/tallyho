// The index as the graph that the Graph tab works on (`src/shared/codeGraph.ts`).
import type { CodeIndex, CodeLink, Definition } from '@shared/codeIndex'
import type { CodeEdge, CodeGraph, CodeNode } from '@shared/codeGraph'

const CALLED: ReadonlySet<Definition['kind']> = new Set(['function', 'method', 'constructor'])

/** `name()` and `.name()`: the drawing and `seedsOf()` tell by them what is a function and what is a method. */
const labelOf = (d: Definition, owner: Definition | undefined): string => (!CALLED.has(d.kind) ? d.name : owner && !CALLED.has(owner.kind) && owner.kind !== 'namespace' ? `.${d.name}()` : `${d.name}()`)

/** `shared/index.ts` where there are more of that name. */
function fileLabels(paths: readonly string[]): Map<string, string> {
  const count = new Map<string, number>()
  const base = (path: string): string => path.slice(path.lastIndexOf('/') + 1)
  for (const path of paths) count.set(base(path), (count.get(base(path)) ?? 0) + 1)
  return new Map(paths.map((path) => [path, count.get(base(path))! > 1 ? path.split('/').slice(-2).join('/') : base(path)]))
}

function relationOf(link: CodeLink, to: Definition | undefined, isFile: boolean): string {
  if (link.kind === 'calls') return 'calls'
  if (link.kind === 'extends') return 'inherits'
  if (link.kind === 'imports') return 'imports_from'
  if (link.kind === 'type') return 'references'
  // At the top of a file that is nearly always the line that imports it.
  if (isFile) return 'imports'
  return to && CALLED.has(to.kind) ? 'indirect_call' : 'uses'
}

interface Asked {
  dir: string
  /** The commit that `index` is of. */
  commit?: string
  /** The folder as it is, for what the files that differ use by now. */
  now?: CodeIndex
}

/**
 * Only what is sure is in it: whoever reads a graph takes each line for a fact. Fields are left out: a line of a class that is no method
 * belongs to the class. So are the files that the index has no rules for: nothing can be said of who relies on them, and `changeImpact()` says so. With `now`, the lines of every definition are those of the commit, as the changes are told in them, and what
 * a changed file uses since is added.
 */
export function graphOf(index: CodeIndex, { dir, commit, now }: Asked): CodeGraph {
  const nodes: CodeNode[] = []
  const edges: CodeEdge[] = []
  const byId = new Map(index.definitions.map((d) => [d.id, d]))
  const code = index.files.filter((f) => f.language !== undefined)
  const labels = fileLabels(code.map((f) => f.path))
  for (const { path } of code) nodes.push({ id: path, label: labels.get(path)!, file: path, line: 1 })
  const isShown = (d: Definition): boolean => d.kind !== 'field'
  for (const d of index.definitions) {
    if (!isShown(d)) continue
    let owner = d.owner === undefined ? undefined : byId.get(d.owner)
    // A method of an object that a field holds is one of the class around.
    while (owner && !isShown(owner)) owner = owner.owner === undefined ? undefined : byId.get(owner.owner)
    const label = labelOf(d, owner)
    nodes.push({ id: d.id, label, file: d.file, line: d.line })
    edges.push({ source: owner?.id ?? d.file, target: d.id, relation: owner && label.startsWith('.') ? 'method' : 'contains' })
  }

  const known = new Set(nodes.map((n) => n.id))
  const seen = new Set<string>()
  const add = (link: CodeLink, of: ReadonlyMap<string, Definition>, isLate: boolean): void => {
    const [target] = link.to
    if (!link.isSure || link.kind === 'fills' || target === undefined || !known.has(target)) return
    // Of a field: what stands around it. Of a function that the commit does not have: its file.
    let source = link.from
    while (!known.has(source)) {
      const d = of.get(source)
      if (!d) return
      source = d.owner ?? d.file
    }
    const relation = relationOf(link, byId.get(target), source === link.file)
    if (source === target || (isLate && relation === 'inherits')) return
    const key = `${source}\0${target}\0${relation}`
    if (seen.has(key)) return
    seen.add(key)
    edges.push({ source, target, relation })
  }
  for (const link of index.links) add(link, byId, false)
  if (now) {
    const changed = differing(index, now)
    const late = new Map(now.definitions.map((d) => [d.id, d]))
    for (const link of now.links) if (changed.has(link.file)) add(link, late, true)
  }
  const stamp = `${commit ?? 'now'}:${nodes.length}:${edges.length}:${textStamp(edges)}`
  return { nodes, edges, ...(commit !== undefined && { builtAtCommit: commit }), source: { dir, path: dir, stamp } }
}

/** The files of which the two know something else. */
function differing(was: CodeIndex, is: CodeIndex): Set<string> {
  const gather = (index: CodeIndex): Map<string, string> => {
    const all = new Map<string, string[]>()
    for (const l of index.links) (all.get(l.file) ?? all.set(l.file, []).get(l.file)!).push(`${l.from} ${l.kind} ${l.to[0] ?? ''}`)
    return new Map([...all].map(([file, links]) => [file, links.join('\n')]))
  }
  const [before, after] = [gather(was), gather(is)]
  return new Set([...after].filter(([file, links]) => before.get(file) !== links).map(([file]) => file))
}

/** Tells one set of lines from another, for a result that is kept. */
function textStamp(edges: readonly CodeEdge[]): string {
  let sum = 0
  for (const { source, target, relation } of edges) for (const text of [source, target, relation]) for (let i = 0; i < text.length; i++) sum = (Math.imul(sum, 31) + text.charCodeAt(i)) | 0
  return (sum >>> 0).toString(36)
}
