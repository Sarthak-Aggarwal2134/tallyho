// Which files rely directly on what a ticket changed, by the code graph. Pure: the preview runs it too.
import type { ChangedRange, CodeGraph, CodeNode } from './codeGraph'
import { DEFAULT_RELATIONS, isFileNode, seedsOf } from './impactGraph'

/** A file of the ticket, as git has it. */
export interface ChangedFile {
  /** From the root of the repository. */
  path: string
  state: 'new' | 'changed' | 'deleted'
  /** Lines; both absent for a binary file, and for one whose lines nobody counted. */
  added?: number
  removed?: number
  /** Some of it is not committed yet. */
  uncommitted?: true
  untracked?: true
}

export interface UsingFunction {
  name: string
  line?: number
}

/** A file that relies on what changed. */
export interface Dependant {
  path: string
  /** Those that do. Empty when it is known only that the file imports it. */
  functions: UsingFunction[]
  /** The changed files that it relies on. */
  from: string[]
  isTest?: true
}

export interface ChangeImpact {
  /** Changed files that the graph does not know: nothing can be said about who relies on them. */
  unknown: string[]
  /** Those that it knows, with a change in nothing that it knows, such as a line between two functions. The same holds for that. */
  unsure: string[]
  /** Files that call or import what changed. Changed files are not among them. */
  direct: Dependant[]
  /** Files that rely on a class, file or function of which only another part may have changed. */
  partly: Dependant[]
  /** Changed files that rely on what changed in another one. */
  among: Dependant[]
  /** Files that rely on the direct ones. */
  further: Dependant[]
}

const TEST_FOLDER = /(^|\/)(__tests__|tests?|specs?|e2e)\//i
const TEST_NAME = /([._-](test|tests|spec)\.[^./]+|(^|\/)(test_[^/]*|conftest\.py)|[a-z0-9](Test|Tests|Spec)\.[a-z]+)$/
/** By its name and folder, as every language has a custom of its own. */
export const isTestFile = (path: string): boolean => TEST_FOLDER.test(path) || TEST_NAME.test(path)

/**
 * What makes one piece of code rely on another. The drawing of every function has only the first of these. The others are a class that is only named, as
 * the type of a field or, in Java, where one is made; and a file that passes another one on or loads it later.
 */
const RELIES: ReadonlySet<string> = new Set([...DEFAULT_RELATIONS, 'references', 're_exports', 'dynamic_import'])

/** Files with the functions in them, collected node by node. */
function createGroup(): { add(n: CodeNode, from: Iterable<string>): void; list(): Dependant[]; has(path: string): boolean } {
  const files = new Map<string, { functions: Map<string, UsingFunction>; from: Set<string> }>()
  return {
    add(n, from) {
      let entry = files.get(n.file)
      if (!entry) files.set(n.file, (entry = { functions: new Map(), from: new Set() }))
      if (!isFileNode(n)) entry.functions.set(n.id, { name: n.label, ...(n.line !== undefined && { line: n.line }) })
      for (const path of from) entry.from.add(path)
    },
    has: (path) => files.has(path),
    list: () =>
      [...files]
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([path, { functions, from }]) => ({
          path,
          functions: [...functions.values()].sort((a, b) => (a.line ?? 0) - (b.line ?? 0)),
          from: [...from].sort(),
          ...(isTestFile(path) && { isTest: true as const })
        }))
  }
}

/** `paths`: the ticket's files. Nobody relies on a file by a relation that is not in RELIES. */
export function changeImpact(g: CodeGraph, changed: readonly ChangedRange[], paths: readonly string[]): ChangeImpact {
  const seeds = seedsOf(g, changed)
  const nodes = new Map(g.nodes.map((n) => [n.id, n]))
  const known = new Set(g.nodes.map((n) => n.file))
  const own = new Set(paths)

  const usedBy = new Map<string, string[]>()
  for (const e of g.edges) {
    if (!RELIES.has(e.relation) || e.source === e.target) continue
    const list = usedBy.get(e.target)
    if (list) list.push(e.source)
    else usedBy.set(e.target, [e.source])
  }
  /** Who relies on these, each with the files it was found from. */
  const usersOf = (from: Iterable<readonly [string, Iterable<string>]>): Map<string, Set<string>> => {
    const users = new Map<string, Set<string>>()
    for (const [id, files] of from) {
      for (const user of usedBy.get(id) ?? []) {
        let set = users.get(user)
        if (!set) users.set(user, (set = new Set()))
        for (const file of files) set.add(file)
      }
    }
    return users
  }
  const sure = usersOf(seeds.sure)
  const [direct, among, partly, further] = [createGroup(), createGroup(), createGroup(), createGroup()]
  for (const [id, from] of sure) {
    const n = nodes.get(id)
    if (!n?.file) continue
    if (!own.has(n.file)) direct.add(n, from)
    else {
      const others = [...from].filter((path) => path !== n.file)
      if (others.length > 0) among.add(n, others)
    }
  }
  for (const [id, from] of usersOf(seeds.partly)) {
    const n = nodes.get(id)
    if (n?.file && !own.has(n.file) && !direct.has(n.file)) partly.add(n, from)
  }

  // One step on. Through a file as a whole only where no function of it is known to rely on the change: whoever imports it for
  // something else would be counted otherwise.
  const directFiles = new Map(direct.list().map((d) => [d.path, d.functions.length > 0]))
  const steps = [...sure].filter(([id]) => {
    const n = nodes.get(id)
    return n !== undefined && !(isFileNode(n) && directFiles.get(n.file) !== false)
  })
  for (const [id, files] of usersOf(steps)) {
    const n = nodes.get(id)
    if (n?.file && !own.has(n.file) && !direct.has(n.file) && !partly.has(n.file)) further.add(n, files)
  }

  const compared = new Set(changed.map((r) => r.file))
  return {
    unknown: paths.filter((path) => !known.has(path)),
    unsure: paths.filter((path) => known.has(path) && (seeds.unsure.has(path) || !compared.has(path))),
    direct: direct.list(),
    partly: partly.list(),
    among: among.list(),
    further: further.list()
  }
}
