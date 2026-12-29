// How Go finds a name: the package, which is all files of a folder; the modules of the repo by their go.mod; and what the language brings along.
import { GO_INTERFACES } from './goInterfaces'
import { folderOf, join, type Repo, upFrom } from './repo'
import { allOf, type Evaluator, type Found, type Known, type LinkedFile, NONE, PLAIN, type Rules, UNKNOWN, type Val, type Value } from './values'

/** What is kept of a go.mod (`read/config.ts`). */
export interface GoMod {
  kind: 'gomod'
  module: string
}
const isGoMod = (c: unknown): c is GoMod => (c as GoMod | undefined)?.kind === 'gomod'

const UNIVERSE: ReadonlySet<string> = new Set(
  'bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr comparable true false iota nil append cap clear close complex copy delete imag len max min panic print println real recover'.split(' ')
)
const FUZZED = /\(\s*\w*\s*\[\]byte\s*\)\s*\(?(?:\w+\s+)?int\b/
const GIVES_FIRST: ReadonlySet<string> = new Set(['append', 'make', 'new'])
/** Of Go's own packages those that give back what they were given. */
const PASSES_ON = /^(?:slices|maps|iter|cmp|container|sync|reflect|context|errors|unique|weak)(?:\/|$)/

export function createGoRules(repo: Repo, languages: ReadonlySet<string>): Rules {
  /** By folder: its packages by name, each with its files. A folder can have `client` and `client_test`. */
  const folders = new Map<string, Map<string, LinkedFile[]>>()
  const modules: Array<{ folder: string; module: string }> = []
  for (const file of repo.files.values()) {
    const folder = folderOf(file.path)
    if (isGoMod(file.facts.config)) modules.push({ folder, module: file.facts.config.module })
    if (!languages.has(file.facts.language)) continue
    let packages = folders.get(folder)
    if (!packages) folders.set(folder, (packages = new Map()))
    const name = file.facts.package ?? ''
    const files = packages.get(name)
    if (files) files.push(file)
    else packages.set(name, [file])
  }
  modules.sort((a, b) => b.module.length - a.module.length)

  const scopes = new Map<LinkedFile[], Map<string, Known[]>>()
  /** The names of a package, and the methods by the name of their type. */
  const scopeOf = (files: LinkedFile[]): Map<string, Known[]> => {
    let scope = scopes.get(files)
    if (!scope) {
      scopes.set(files, (scope = new Map()))
      for (const file of files) {
        for (const d of file.definitions) {
          if (d.raw.owner !== undefined) continue
          const key = d.raw.ownerName === undefined ? d.raw.name : `${d.raw.ownerName}.`
          const list = scope.get(key)
          if (list) list.push(d)
          else scope.set(key, [d])
        }
      }
    }
    return scope
  }
  const packageOf = (file: LinkedFile): LinkedFile[] => folders.get(folderOf(file.path))?.get(file.facts.package ?? '') ?? [file]

  /** What others get who import the folder. */
  const importable = (folder: string): LinkedFile[] | undefined => {
    const packages = [...(folders.get(folder) ?? [])].filter(([name]) => !name.endsWith('_test'))
    const [first] = packages.length > 1 ? packages.filter(([name]) => name !== 'main') : packages
    return first?.[1]
  }

  const known = new Map<string, LinkedFile[] | 'outside' | 'plain' | undefined>()
  const resolve = (file: LinkedFile, path: string): LinkedFile[] | 'outside' | 'plain' | undefined => {
    const fitting = modules.filter(({ module }) => path === module || path.startsWith(`${module}/`))
    const best = fitting.filter(({ module }) => module === fitting[0]!.module)
    if (best.length > 0) {
      // Two modules of one name, as in a folder of examples: the one that the file itself is in. From elsewhere nobody can say.
      const own = [...upFrom(folderOf(file.path))].map((folder) => modules.find((m) => m.folder === folder)).find((m) => m !== undefined)
      const meant = best.length === 1 ? best[0] : best.find((m) => m === own)
      const at = meant && join(meant.folder, path.slice(meant.module.length))
      return at === undefined ? undefined : importable(at)
    }
    for (const folder of upFrom(folderOf(file.path))) {
      const files = importable(folder === '' ? `vendor/${path}` : `${folder}/vendor/${path}`)
      if (files) return files
    }
    if (!path.split('/')[0]!.includes('.')) return PASSES_ON.test(path) ? 'outside' : 'plain'
    if (modules.length > 0) return 'outside'
    // Without a go.mod: the folder with which the path ends.
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) {
      const files = importable(parts.slice(i).join('/'))
      if (files) return files
    }
    return 'outside'
  }

  const found = (defs: readonly Known[]): Found => (defs.length > 0 ? allOf(evaluator, defs) : UNKNOWN)
  let evaluator: Evaluator | undefined

  /** The methods of a type with those of the types that it embeds, of which the nearest counts. */
  const methodsOf = (d: Known): Map<string, Known> => {
    const methods = new Map<string, Known>()
    const seen = new Set([d])
    for (let level = [d]; level.length > 0; ) {
      const next: Known[] = []
      const here = new Map<string, Known>()
      for (const type of level) {
        for (const [name, all] of evaluator!.membersOf(type)) {
          const method = all.find((m) => m.raw.kind === 'method')
          if (method && !methods.has(name) && !here.has(name)) here.set(name, method)
        }
        for (const base of type.raw.bases ?? []) {
          const value = evaluator!.evaluate(base, type.file)
          if (value?.v === 'one' && !seen.has(value.d)) {
            seen.add(value.d)
            next.push(value.d)
          }
        }
      }
      for (const [name, method] of here) methods.set(name, method)
      level = next
    }
    return methods
  }
  /** By a method of a type: the methods of interfaces that it stands in for. */
  const fills = new Map<Known, Known[]>()
  /** Those with which it fills an interface of Go's own library. */
  const isAskedFor = new Set<Known>()
  /** The same words, and of a type of the repo the same one: a name can stand in many packages. With type parameters the words differ. */
  const takesTheSame = (a: Known, b: Known, hasParams: boolean): boolean => {
    if (hasParams) return true
    if (a.raw.shape !== b.raw.shape) return false
    const same = (x: Value, y: Value): boolean => {
      if (!x || !y || x.v !== y.v) return true
      if (x.v === 'one' && y.v === 'one') return x.d === y.d
      if ((x.v === 'list' || x.v === 'map' || x.v === 'promise') && x.v === y.v) return same(x.of, y.of)
      return x.v !== 'tuple' || y.v !== 'tuple' || x.of.every((z, i) => same(z, y.of[i]))
    }
    const all = (d: Known): Value[] => [...(d.raw.takes ?? []), d.raw.gives].map((term) => evaluator!.bounded(d.file, () => evaluator!.evaluate(term, d.file)))
    const [mine, asked] = [all(a), all(b)]
    return mine.every((x, i) => same(x, asked[i]))
  }
  const prepare = (): void => {
    const ownBy = new Map<string, Array<Array<readonly [name: string, shape: string]>>>()
    for (const line of GO_INTERFACES.trim().split('\n')) {
      const methods = line.split('; ').map((m) => [m.slice(0, m.indexOf(' ')), m.slice(m.indexOf(' ') + 1)] as const)
      ownBy.set(methods[0]![0], [...(ownBy.get(methods[0]![0]) ?? []), methods])
    }
    // By one of their methods: a type that does not have it is not looked at.
    const interfaces = new Map<string, Array<{ d: Known; methods: Map<string, Known> }>>()
    const types: Array<Map<string, Known>> = []
    for (const file of repo.ofLanguages(languages)) {
      for (const d of file.definitions) {
        if (!['class', 'type', 'interface'].includes(d.raw.kind)) continue
        const methods = evaluator!.bounded(file, () => methodsOf(d))
        const [first] = methods?.keys() ?? []
        if (!methods || first === undefined) continue
        if (d.raw.kind !== 'interface') types.push(methods)
        else interfaces.set(first, [...(interfaces.get(first) ?? []), { d, methods }])
      }
    }
    for (const own of types) {
      for (const name of own.keys()) {
        for (const asked of ownBy.get(name) ?? []) if (asked.every(([n, shape]) => own.get(n)?.raw.shape === shape)) for (const [n] of asked) isAskedFor.add(own.get(n)!)
        for (const { d, methods } of interfaces.get(name) ?? []) {
          if (![...methods].every(([n, asked]) => own.has(n) && takesTheSame(own.get(n)!, asked, d.raw.params !== undefined))) continue
          for (const [n, asked] of methods) {
            const list = fills.get(own.get(n)!) ?? []
            if (!list.includes(asked)) fills.set(own.get(n)!, [...list, asked])
          }
        }
      }
    }
  }

  const rules: Rules = {
    start: (e) => void (evaluator = e),
    prepare,
    fillsOf: (d) => fills.get(d) ?? [],
    isOpenName: (name) => /^\p{Lu}/u.test(name),
    knowsOwnLibrary: true,
    byContract(d) {
      const { name, kind, owner } = d.raw
      // go-fuzz, which is older than Go's own.
      if (kind === 'function' && /^Fuzz(?!\p{Ll})/u.test(name) && FUZZED.test(d.raw.signature)) return 'library'
      if (kind === 'function') return (name === 'main' && d.file.facts.package === 'main') || name === 'init' || (/^(?:Test|Benchmark|Fuzz|Example)(?![\p{Ll}])/u.test(name) && d.file.path.endsWith('_test.go')) ? 'language' : undefined
      if (kind !== 'method' || owner !== undefined) return undefined
      return isAskedFor.has(d) ? 'language' : undefined
    },
    filesOf(file, { from }) {
      const key = `${folderOf(file.path)}\0${from}`
      if (!known.has(key)) known.set(key, resolve(file, from))
      return known.get(key)
    },
    free(file, name) {
      if (name === '') return UNKNOWN
      const own = scopeOf(packageOf(file)).get(name)
      if (own) return found(own)
      for (const [at, from] of file.facts.imports.entries()) {
        if (from.as !== undefined && from.as !== name) continue
        const files = rules.filesOf(file, from)
        const isMeant = from.as === name || (files && typeof files !== 'string' ? files[0]?.facts.package === name : nameOf(from.from).includes(name))
        if (isMeant) return evaluator!.find({ is: 'import', at }, file)
      }
      for (const at of file.facts.passesOn) {
        const files = rules.filesOf(file, file.facts.imports[at]!)
        const given = files && typeof files !== 'string' ? scopeOf(files as LinkedFile[]).get(name) : undefined
        if (given) return found(given)
      }
      // They give back what they are given first: a list, or one of a type. A package can have an `append` of its own.
      if (GIVES_FIRST.has(name)) return { ...NONE, value: { v: 'native', gives: ([first]) => first } }
      return UNIVERSE.has(name) ? { ...NONE, value: PLAIN } : UNKNOWN
    },
    exported: (_e, files, name) => found(scopeOf(files as LinkedFile[]).get(name) ?? []),
    moreMembers: (d) => (d.raw.owner === undefined ? scopeOf(packageOf(d.file)).get(`${d.raw.name}.`) : undefined) ?? [],
    ownerOf: (d) => (d.raw.ownerName === undefined ? undefined : scopeOf(packageOf(d.file)).get(d.raw.ownerName)?.find((x) => ['class', 'type', 'interface'].includes(x.raw.kind))),
    constructors: [],
    isByDepth: true,
    callMakes: true,
    typeNamed: (name, [first]) => (name === 'chan' ? { v: 'promise', of: first } : UNIVERSE.has(name) ? PLAIN : undefined),
    // A loop gets the place and what is there; of a channel what comes out.
    eachOf(on): Val | undefined {
      if (on.v === 'map') return { v: 'tuple', of: [on.key ?? PLAIN, on.of] }
      if (on.v === 'list') return { v: 'tuple', of: [PLAIN, on.of] }
      if (on.v === 'promise') return { v: 'tuple', of: [on.of, PLAIN] }
      // A function that is handed each of them: `func(yield func(K, V) bool)`.
      if (on.v !== 'function') return undefined
      const step = evaluator!.takes(on, 0)
      return { v: 'tuple', of: [evaluator!.takes(step, 0), evaluator!.takes(step, 1)] }
    }
  }
  return rules
}

/** What a package from outside is called, by its path: `gopkg.in/yaml.v3` is yaml, and `github.com/x/go-redis/v9` redis or go-redis. */
function nameOf(path: string): string[] {
  const parts = path.split('/')
  const last = (/^v\d+$/.test(parts.at(-1)!) ? parts.at(-2) : parts.at(-1)) ?? ''
  const plain = last.replace(/\.v\d+$/, '')
  return [last, plain, plain.replace(/^go-/, ''), plain.replace(/[-.]go$/, ''), plain.replaceAll('-', ''), plain.replaceAll('-', '_'), plain.split('-').at(-1)!]
}
