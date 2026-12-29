// How TypeScript and JavaScript find a name: modules, tsconfig paths, packages of the same repo, and what the language brings along.
import { folderOf, join, type Repo, upFrom } from './repo'
import { type Evaluator, type Found, type Known, type LinkedFile, NONE, PLAIN, type Rules, UNKNOWN, type Val, type Value } from './values'

const ENDINGS = ['.ts', '.tsx', '.d.ts', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']
/** What is written as the file that will be built is the one that it is built from. */
const BUILT_FROM: ReadonlyArray<[RegExp, string[]]> = [
  [/\.js$/, ['.ts', '.tsx', '.d.ts']],
  [/\.jsx$/, ['.tsx']],
  [/\.mjs$/, ['.mts', '.d.mts']],
  [/\.cjs$/, ['.cts', '.d.cts']]
]

const NODE: ReadonlySet<string> = new Set(
  'assert async_hooks buffer child_process cluster console constants crypto dgram diagnostics_channel dns domain events fs http http2 https inspector module net os path perf_hooks process punycode querystring readline repl stream string_decoder timers tls tty url util v8 vm wasi worker_threads zlib'.split(' ')
)

/** What is kept of a tsconfig.json or jsconfig.json (`read/config.ts`). */
export interface TsConfig {
  kind: 'tsconfig'
  extends?: string[]
  baseUrl?: string
  paths?: Record<string, string[]>
}
/** And of a package.json. */
export interface PackageJson {
  kind: 'package'
  name?: string
  /** Files that stand for the package, the most telling first. */
  entries: string[]
  /** `./sub` to its files. */
  exports?: Record<string, string[]>
  /** `#name` to its files. */
  imports?: Record<string, string[]>
  /** What it needs, with the version or the place as it is written. */
  needs?: Record<string, string>
  /** The folders of the packages that belong together, as patterns. */
  workspaces?: string[]
}
/** And of a pnpm-workspace.yaml. */
export interface Workspace {
  kind: 'workspace'
  folders: string[]
}

const isTsConfig = (c: unknown): c is TsConfig => (c as TsConfig | undefined)?.kind === 'tsconfig'
const isPackage = (c: unknown): c is PackageJson => (c as PackageJson | undefined)?.kind === 'package'
const isWorkspace = (c: unknown): c is Workspace => (c as Workspace | undefined)?.kind === 'workspace'

/** `packages/*`, `libs/**`, `!libs/old`: whether a folder is one of them. The last pattern that fits decides. */
function isAmong(folder: string, patterns: readonly string[]): boolean {
  let isIn = false
  for (const pattern of patterns) {
    const plain = pattern.replace(/^!/, '').replace(/^\.\//, '').replace(/\/+$/, '')
    const fits = new RegExp(`^${plain.split(/(\*\*|\*)/).map((x) => (x === '**' ? '.*' : x === '*' ? '[^/]*' : x.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))).join('')}$`)
    if (fits.test(folder)) isIn = !pattern.startsWith('!')
  }
  return isIn
}

/** `@app/*` against `@app/x/y`: what the star stands for; '' without a star; undefined when it does not fit. */
function fits(pattern: string, name: string): string | undefined {
  const star = pattern.indexOf('*')
  if (star < 0) return pattern === name ? '' : undefined
  const [before, after] = [pattern.slice(0, star), pattern.slice(star + 1)]
  return name.length >= before.length + after.length && name.startsWith(before) && name.endsWith(after) ? name.slice(before.length, name.length - after.length) : undefined
}

export function createTypeScriptRules(repo: Repo, languages: ReadonlySet<string>): Rules {
  const configs = new Map<string, Array<{ path: string; config: TsConfig }>>() // by folder
  const packages = new Map<string, Array<{ folder: string; config: PackageJson }>>()
  const workspaces: Array<{ folder: string; patterns: string[] }> = []
  const packageIn = new Map<string, PackageJson>()
  for (const { path, facts } of repo.files.values()) {
    const folder = folderOf(path)
    if (isTsConfig(facts.config)) configs.set(folder, [...(configs.get(folder) ?? []), { path, config: facts.config }])
    if (isPackage(facts.config)) {
      packageIn.set(folder, facts.config)
      if (facts.config.name) packages.set(facts.config.name, [...(packages.get(facts.config.name) ?? []), { folder, config: facts.config }])
      if (facts.config.workspaces) workspaces.push({ folder, patterns: facts.config.workspaces })
    } else if (isWorkspace(facts.config)) workspaces.push({ folder, patterns: facts.config.folders })
  }

  /** `isFolder`: written as `./lib/` or `..`, which is never lib.ts. */
  const fileAt = (path: string | undefined, isFolder = false): LinkedFile | undefined => {
    if (path === undefined) return undefined
    if (isFolder) return inFolder(path)
    const exact = repo.files.get(path)
    if (exact && languages.has(exact.facts.language)) return exact
    for (const [built, from] of BUILT_FROM) {
      if (!built.test(path)) continue
      for (const ending of from) {
        const file = repo.files.get(path.replace(built, ending))
        if (file) return file
      }
    }
    for (const ending of ENDINGS) {
      const file = repo.files.get(path + ending)
      if (file) return file
    }
    return inFolder(path)
  }
  const inFolder = (path: string): LinkedFile | undefined => {
    const inside = packageIn.get(path)
    for (const entry of inside?.entries ?? []) {
      const file: LinkedFile | undefined = entry === '.' ? undefined : fileAt(join(path, entry))
      if (file) return file
    }
    for (const ending of ENDINGS) {
      const file = repo.files.get(path === '' ? `index${ending}` : `${path}/index${ending}`)
      if (file) return file
    }
    return undefined
  }

  /** The paths that a tsconfig says, its own or of those that it extends. */
  const pathsOf = (path: string, config: TsConfig, depth = 0): Array<{ folder: string; paths?: Record<string, string[]>; baseUrl?: string }> => {
    const folder = folderOf(path)
    if (config.paths || config.baseUrl !== undefined) return [{ folder, ...(config.paths && { paths: config.paths }), ...(config.baseUrl !== undefined && { baseUrl: config.baseUrl }) }]
    if (depth > 5) return []
    return (config.extends ?? []).toReversed().flatMap((from) => {
      const at = join(folder, from)
      const file = at === undefined ? undefined : (repo.files.get(at) ?? repo.files.get(`${at}.json`))
      return isTsConfig(file?.facts.config) ? pathsOf(file.path, file.facts.config, depth + 1) : []
    })
  }

  /** By the paths of the nearest settings that name it. Two in one folder can lead to two places, and which one counts is not looked up: undefined then. */
  const byPaths = (file: LinkedFile, from: string): LinkedFile | 'none' | undefined => {
    for (const folder of upFrom(folderOf(file.path))) {
      const found = new Set<LinkedFile>()
      for (const { path, config } of configs.get(folder) ?? []) {
        const one = byConfig(path, config, from)
        if (one) found.add(one)
      }
      if (found.size > 0) return found.size === 1 ? [...found][0] : undefined
    }
    return 'none'
  }
  const byConfig = (path: string, config: TsConfig, from: string): LinkedFile | undefined => {
    for (const { folder: home, paths, baseUrl } of pathsOf(path, config)) {
      const base = join(home, baseUrl ?? '.')
      if (base === undefined) continue
      const best = Object.keys(paths ?? {}).filter((p) => fits(p, from) !== undefined).sort((a, b) => b.indexOf('*') - a.indexOf('*') || b.length - a.length)[0]
      for (const target of best === undefined ? [] : paths![best]!) {
        const found = fileAt(join(base, target.replace('*', () => fits(best!, from)!)))
        if (found) return found
      }
      const found = baseUrl === undefined ? undefined : fileAt(join(base, from))
      if (found) return found
    }
    return undefined
  }

  /** `dist/index.js` is built from a source that nobody names: `src/index.ts`, where there is one. */
  const entryOf = (folder: string, entries: readonly string[]): LinkedFile | undefined => {
    for (const entry of entries) {
      const file = fileAt(join(folder, entry))
      if (file) return file
    }
    for (const entry of entries) {
      const parts = entry.replace(/^\.\//, '').split('/')
      if (parts.length < 2) continue
      const source = ['src', ...parts.slice(1)].join('/').replace(/\.d\.[cm]?ts$|\.[cm]?js$/, '')
      const file = fileAt(join(folder, source))
      if (file) return file
    }
    return undefined
  }

  const isIn = (path: string, folder: string): boolean => folder === '' || path === folder || path.startsWith(`${folder}/`)
  /**
   * Which package of the repo a name means: the one that the file is in, one that is needed by its place, or one of the workspace. A name that
   * is needed by its version comes from outside, whatever has the same name in a folder of tests. Undefined when nobody can say.
   */
  const packageOf = (file: LinkedFile, name: string): { folder: string; config: PackageJson } | 'outside' | undefined => {
    const all = packages.get(name)
    if (!all) return 'outside'
    const around = all.filter((p) => isIn(file.path, p.folder)).sort((a, b) => b.folder.length - a.folder.length)[0]
    if (around) return around
    let isNeeded = false
    for (const folder of upFrom(folderOf(file.path))) {
      const need = packageIn.get(folder)?.needs?.[name]
      if (need === undefined) continue
      isNeeded = true
      const place = /^(?:file|link|portal):(.+)$/.exec(need)?.[1]
      const at = place === undefined ? undefined : join(folder, place)
      const meant = all.find((p) => p.folder === at) ?? (need.startsWith('workspace:') && all.length === 1 ? all[0] : undefined)
      if (meant) return meant
    }
    const members = all.filter((p) => workspaces.some((w) => isIn(p.folder, w.folder) && isAmong(w.folder === '' ? p.folder : p.folder.slice(w.folder.length + 1), w.patterns)))
    return members.length === 1 ? members[0] : isNeeded && members.length === 0 ? 'outside' : undefined
  }

  const inPackage = (from: string, by: LinkedFile): readonly LinkedFile[] | 'outside' | undefined => {
    const name = from.startsWith('@') ? from.split('/').slice(0, 2).join('/') : from.split('/')[0]!
    const own = packageOf(by, name)
    if (!own || own === 'outside') return own
    const { folder, config } = own
    const sub = from.slice(name.length + 1)
    let file: LinkedFile | undefined
    if (sub === '') file = entryOf(folder, config.entries) ?? fileAt(join(folder, 'src/index')) ?? fileAt(folder)
    else {
      for (const [pattern, targets] of Object.entries(config.exports ?? {})) {
        const star = fits(pattern, `./${sub}`)
        if (star !== undefined) file ??= entryOf(folder, targets.map((x) => x.replaceAll('*', () => star)))
      }
      file ??= fileAt(join(folder, sub)) ?? fileAt(join(folder, `src/${sub}`))
    }
    return file && [file]
  }

  const known = new Map<string, readonly LinkedFile[] | 'outside' | 'plain' | undefined>()
  const resolve = (file: LinkedFile, from: string): readonly LinkedFile[] | 'outside' | 'plain' | undefined => {
    if (from.startsWith('.')) {
      const plain = from.replace(/\?.*$/, '')
      const at = join(folderOf(file.path), plain)
      const found = fileAt(at, /(?:^|\/)\.{0,2}$/.test(plain))
      if (found) return [found]
      // A picture, a style sheet, or a file in another language.
      return at !== undefined && (repo.paths.has(at) || /\.(?:css|scss|sass|less|svg|png|jpe?g|webp|gif|json|html?|txt|md|wasm|graphql|gql)$/.test(at)) ? 'outside' : undefined
    }
    const mapped = byPaths(file, from)
    if (mapped !== 'none') return mapped && [mapped]
    if (from.startsWith('#')) {
      for (const folder of upFrom(folderOf(file.path))) {
        const own = packageIn.get(folder)
        if (!own) continue
        for (const [pattern, targets] of Object.entries(own.imports ?? {})) {
          const star = fits(pattern, from)
          const found = star === undefined ? undefined : entryOf(folder, targets.map((x) => x.replaceAll('*', () => star)))
          if (found) return [found]
        }
        break
      }
      return undefined
    }
    return from.startsWith('node:') || NODE.has(from.split('/')[0]!) ? 'plain' : inPackage(from, file)
  }

  /** Names that a file without imports and exports declares are there for all: for sure from a `.d.ts`, and from a script for those that run beside it. */
  let globals: Record<'declared' | 'scripts', Map<string, Known[]>> | undefined
  const globalsOf = (): NonNullable<typeof globals> => {
    if (globals) return globals
    globals = { declared: new Map(), scripts: new Map() }
    for (const file of repo.ofLanguages(languages)) {
      if (file.facts.imports.length > 0 || Object.keys(file.facts.exports).length > 0) continue
      const names = file.path.endsWith('.d.ts') ? globals.declared : globals.scripts
      for (const d of file.definitions) if (d.raw.owner === undefined) names.set(d.raw.name, [...(names.get(d.raw.name) ?? []), d])
    }
    return globals
  }

  const exported = (e: Evaluator, files: readonly LinkedFile[], name: string, space: 'value' | 'type', seen = new Set<LinkedFile>()): Found => {
    let isOutside = false
    for (const file of files) {
      if (seen.has(file)) continue
      seen.add(file)
      const { facts } = file
      const own = Object.hasOwn(facts.exports, name) ? facts.exports[name]! : undefined
      const term = own && (space === 'type' ? own.type : (own.value ?? own.type))
      if (term) return e.find(term, file)
      // Named as a type, and only a value over there: `Text` is that of the browser then.
      if (own) return NONE
      // CommonJS: what the module is itself, taken as its default.
      if (name === 'default' && Object.keys(facts.exports).length > 0 && facts.language === 'javascript') return { defs: [], value: { v: 'module', files: [file] }, state: 'none' }
      if (name === 'default') continue
      for (const at of facts.passesOn) {
        const next = rules.filesOf(file, facts.imports[at]!)
        if (next === 'outside' || next === 'plain') isOutside = true
        else if (next) {
          const found = exported(e, next, name, space, seen)
          if (found.state !== 'unknown') return found
        }
      }
      const whole = facts.exports['=']?.value
      if (whole) {
        const found = e.look(e.evaluate(whole, file), name)
        if (found.state !== 'unknown') return found
      }
    }
    return isOutside ? NONE : UNKNOWN
  }

  const rules: Rules = {
    filesOf(file, { from }) {
      const key = `${folderOf(file.path)}\0${from}`
      if (!known.has(key)) known.set(key, resolve(file, from))
      return known.get(key)
    },
    free(_file, name) {
      if (name === '') return UNKNOWN
      const { declared, scripts } = globalsOf()
      const defs = declared.get(name)
      if (defs) return { defs, value: defs[0]!.raw.kind === 'variable' ? undefined : { v: 'def', d: defs[0]! }, state: 'known' }
      const shared = scripts.get(name)
      if (shared) return { defs: shared, value: undefined, state: 'partly' }
      // Nothing of the repo comes out of `JSON` or `document`.
      return { defs: [], value: LIBRARIES.has(name) ? { v: 'library', name } : name === 'structuredClone' ? { v: 'native', gives: ([x]) => x } : PLAIN, state: 'none' }
    },
    exported: (e, files, name, space) => exported(e, files, name, space),
    constructors: ['constructor'],
    callsDown: true,
    byContract: ({ raw }) => (raw.kind === 'method' && ['toString', 'toJSON', 'valueOf', 'then'].includes(raw.name) ? 'language' : undefined),
    typeNamed(name, types, args) {
      const [first, second] = types
      if (name === 'Promise' || name === 'PromiseLike') return { v: 'promise', of: first }
      if (['Array', 'Set', 'WeakSet', 'ReadonlyArray', 'ReadonlySet'].includes(name)) return { v: 'list', of: first ?? itemOf(args[0]) }
      if (name === 'Map' || name === 'WeakMap' || name === 'ReadonlyMap') {
        const pair = itemOf(args[0])
        return { v: 'map', key: first ?? (pair?.v === 'tuple' ? pair.of[0] : undefined), of: second ?? (pair?.v === 'tuple' ? pair.of[1] : undefined) }
      }
      return undefined
    },
    native
  }
  return rules
}

const itemOf = (on: Value): Value => (on?.v === 'list' ? on.of : on?.v === 'map' ? { v: 'tuple', of: [on.key, on.of] } : undefined)

const SAME = new Set(['filter', 'slice', 'concat', 'sort', 'reverse', 'toSorted', 'toReversed', 'splice', 'fill', 'toSpliced', 'with', 'copyWithin', 'union', 'intersection', 'difference', 'add', 'values', 'take', 'drop'])
const ONE = new Set(['find', 'findLast', 'at', 'pop', 'shift'])
const ASKS = new Set(['forEach', 'some', 'every', 'findIndex', 'findLastIndex'])

/** The members of what the language brings along, as far as something of the repo can come out of them. */
function native(e: Evaluator, on: Val, name: string): Value {
  if (on.v === 'list' || on.v === 'tuple') {
    const of = e.each(on)
    const list: Val = on.v === 'list' ? on : { v: 'list', of }
    const callback: Val = { v: 'native', takes: name === 'sort' || name === 'toSorted' ? [of, of] : name.startsWith('reduce') ? [undefined, of, PLAIN, list] : [of, PLAIN, list] }
    if (name === 'map') return { v: 'native', takes: [callback], gives: ([f]) => ({ v: 'list', of: e.call(f, [of, PLAIN]) }) }
    if (name === 'flatMap') return { v: 'native', takes: [callback], gives: ([f]) => flat(e, e.call(f, [of, PLAIN])) }
    if (name === 'flat') return { v: 'native', gives: flat(e, of) }
    if (name.startsWith('reduce')) return { v: 'native', takes: [callback], gives: ([, start]) => (start?.v === 'outside' ? PLAIN : start) }
    if (name === 'entries') return { v: 'native', gives: { v: 'list', of: { v: 'tuple', of: [PLAIN, of] } } }
    if (SAME.has(name)) return { v: 'native', takes: [callback], gives: list }
    if (ONE.has(name)) return { v: 'native', takes: [callback], gives: of }
    return ASKS.has(name) ? { v: 'native', takes: [callback], gives: PLAIN } : PLAIN
  }
  if (on.v === 'map') {
    if (name === 'get') return { v: 'native', gives: on.of }
    if (name === 'values') return { v: 'native', gives: { v: 'list', of: on.of } }
    if (name === 'keys') return { v: 'native', gives: { v: 'list', of: on.key } }
    if (name === 'entries') return { v: 'native', gives: { v: 'list', of: { v: 'tuple', of: [on.key, on.of] } } }
    if (name === 'set') return { v: 'native', gives: on }
    return name === 'forEach' ? { v: 'native', takes: [{ v: 'native', takes: [on.of, on.key] }], gives: PLAIN } : PLAIN
  }
  if (on.v === 'promise') {
    const of = e.awaited(on)
    if (name === 'then') return { v: 'native', takes: [{ v: 'native', takes: [of] }], gives: ([f]) => ({ v: 'promise', of: f ? e.awaited(e.call(f, [of])) : of }) }
    return name === 'catch' || name === 'finally' ? { v: 'native', gives: on } : PLAIN
  }
  return on.v === 'library' ? libraryMember(e, on.name, name) : undefined
}

const flat = (e: Evaluator, on: Value): Value => ({ v: 'list', of: e.either((on?.v === 'either' ? on.of : [on]).map((x) => (x?.v === 'list' || x?.v === 'tuple' ? e.each(x) : x))) })

function libraryMember(e: Evaluator, library: string, name: string): Value {
  const settledList = (x: Value): Value => (x?.v === 'tuple' ? { v: 'tuple', of: x.of.map((y) => e.awaited(y)) } : { v: 'list', of: e.awaited(e.each(x)) })
  if (library === 'Promise') {
    if (name === 'all') return { v: 'native', gives: ([x]) => ({ v: 'promise', of: settledList(x) }) }
    if (name === 'race' || name === 'any') return { v: 'native', gives: ([x]) => ({ v: 'promise', of: e.awaited(e.each(x)) }) }
    return name === 'resolve' ? { v: 'native', gives: ([x]) => ({ v: 'promise', of: e.awaited(x) }) } : undefined
  }
  if (library === 'Array') return name === 'from' ? { v: 'native', gives: ([x, f]) => ({ v: 'list', of: f ? e.call(f, [e.each(x), PLAIN]) : e.each(x) }) } : name === 'of' ? { v: 'native', gives: (args) => ({ v: 'tuple', of: args }) } : PLAIN
  const valueIn = (x: Value): Value => (x?.v === 'map' ? x.of : x?.v === 'object' ? e.either(x.term.members.map(([key]) => e.look(x, key).value)) : undefined)
  if (name === 'values') return { v: 'native', gives: ([x]) => ({ v: 'list', of: valueIn(x) }) }
  if (name === 'entries') return { v: 'native', gives: ([x]) => ({ v: 'list', of: { v: 'tuple', of: [PLAIN, valueIn(x)] } }) }
  return ['freeze', 'seal', 'assign', 'create'].includes(name) ? { v: 'native', gives: ([x]) => x } : ['fromEntries', 'getPrototypeOf'].includes(name) ? undefined : PLAIN
}

const LIBRARIES: ReadonlySet<string> = new Set(['Promise', 'Array', 'Object'])
