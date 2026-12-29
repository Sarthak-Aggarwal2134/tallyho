// What a run of tests is about: which command it is, and what narrows it to a part of its tests. A pass takes back what failed before it only when it
// ran at least the same tests, and of that the words are the one thing that the app has.
import { baseOf, MANAGERS, programOf, readCommand, scriptOf, type Part } from './command'

export interface Scope {
  /** The command with each flag that the app does not know to narrow it: with another one it can be other tests. */
  base: string
  /** Files and folders. With several it is the tests of all of them, without one those of every file. */
  paths: string[]
  projects: string[]
  /** Parts of the names of tests. Each makes it fewer. */
  names: string[]
}

/** The words that come before what narrows it. */
const COMMANDS: Record<string, readonly string[]> = { vitest: ['run', 'watch', 'dev', 'related', 'bench'], playwright: ['test'], cypress: ['run'], go: ['test'], cargo: ['test'], dotnet: ['test'], swift: ['test'] }
/** What stands alone behind these is a file, or a part of the name of one. */
const TAKES_FILES = new Set(['vitest', 'jest', 'playwright', 'cypress', 'pytest', 'py.test', 'mocha', 'ava', 'rspec', 'phpunit', 'node'])
const NAMES = new Set(['-t', '--testNamePattern', '--test-name-pattern', '-k', '--grep', '-g', '-run'])
const PATHS = new Set(['--testPathPattern', '--testPathPatterns', '--spec'])
const PROJECTS = new Set(['--project', '--selectProjects'])
/** They change what is printed, and neither which tests run nor how it ends. */
const QUIET = new Set(['--silent', '--verbose', '--no-color', '--color', '--colors'])
const QUIET_OF: Record<string, readonly string[]> = { pytest: ['-v', '-vv', '-q', '-qq', '-s', '--tb'], 'py.test': ['-v', '-vv', '-q', '-s', '--tb'], go: ['-v'], cargo: ['-q', '--quiet', '--nocapture'] }
/** No value follows them. After any other flag the next word is taken for its value. */
const ALONE = new Set(['--run', '--coverage', '--no-coverage', '--runInBand', '-i', '--ci', '-x', '--headed', '--bail', '--race', '-race', '--test'])

const plainPath = (path: string): string => path.replace(/^(?:\.\/)+/, '').replace(/\/+$/, '')
/** Of go a path is one package, and only with `/...` also all below it. Without one it is the package of the folder. */
function goPaths(paths: string[]): string[] {
  const all = (paths.length === 0 ? ['.'] : paths).map(plainPath)
  return all.includes('...') ? [] : all.map((p) => (p.endsWith('/...') ? p.slice(0, -4) : p === '.' || p === '' ? '.' : `${p}/.`))
}

/** `runs`: what the script of package.json comes down to, when main could follow it to one plain command. */
export function scopeOf(part: Part, runs?: string): Scope {
  const inner = runs === undefined ? undefined : readCommand(runs).parts[0]
  const script = scriptOf(part)
  const at = script ? part.words.indexOf(script.name === 'test' && part.words.includes('t') && !part.words.includes('test') ? 't' : script.name) + 1 : 0
  const words = programOf(inner ? [...inner.words, ...part.words.slice(at)] : part.words)
  const program = baseOf(words[0] ?? '')
  const isScript = MANAGERS.has(program) && !inner && at > 0
  let from = 1
  if (isScript) from = at
  else if (COMMANDS[program]?.includes(words[1] ?? '')) from = 2
  const base = [...(part.env ?? []), ...(inner?.env ?? []), ...(part.package === undefined ? [] : [`of ${part.package}`]), program, ...(isScript ? [script!.name] : words.slice(1, from))]
  const found = { paths: [] as string[], projects: [] as string[], names: [] as string[] }
  if (!isScript && !TAKES_FILES.has(program) && COMMANDS[program] === undefined) return { base: [...base, ...words.slice(from)].join('\u0001'), ...found }
  for (let i = from; i < words.length; i++) {
    const word = words[i]!
    if (word === '--') continue
    if (!word.startsWith('-')) {
      if (program === 'cargo') found.names.push(word)
      else if (program === 'go' || TAKES_FILES.has(program) || /[/.]/.test(word)) found.paths.push(word)
      else base.push(word)
      continue
    }
    const flag = word.replace(/=.*$/, '')
    const own = word === flag ? undefined : word.slice(flag.length + 1)
    const next = words[i + 1]
    if (QUIET.has(flag) || QUIET_OF[program]?.includes(flag)) continue
    // One of the runner's own. A file of the user's could do anything.
    if (flag === '--reporter' && /^[a-z-]+$/.test(own ?? next ?? '')) {
      if (own === undefined) i++
      continue
    }
    const into = NAMES.has(flag) ? found.names : PATHS.has(flag) ? found.paths : PROJECTS.has(flag) ? found.projects : undefined
    const hasNext = own === undefined && next !== undefined && !next.startsWith('-')
    if (into && (own !== undefined || hasNext)) into.push(own ?? next!)
    else base.push(word, ...(hasNext && !ALONE.has(flag) ? [next] : []))
    if (hasNext && (into || !ALONE.has(flag))) i++
  }
  const paths = program === 'go' ? goPaths(found.paths) : found.paths.map(plainPath)
  const plain = (list: string[]): string[] => [...new Set(list)].sort()
  return { base: base.join('\u0001'), paths: paths.includes('.') && program !== 'go' ? [] : plain(paths), projects: plain(found.projects), names: plain(found.names) }
}

export const keyOf = ({ base, paths, projects, names }: Scope): string => [base, paths.join('\u0002'), projects.join('\u0002'), names.join('\u0002')].join('\u0003')

/** A path, and each folder or file that it is in: `a/b.py::x` is in `a/b.py` and in `a`. */
function placesOf(path: string): string[] {
  const all = [path]
  for (let i = path.length - 1; i > 0; i--) if (path[i] === '/' || (path[i] === ':' && path[i - 1] !== ':')) all.push(path.slice(0, i))
  return all
}
/** All that the one runs, the other runs too. */
export function isWithin(inner: Scope, outer: Scope): boolean {
  const isIn = (a: string[], b: string[], places: (x: string) => string[]): boolean => b.length === 0 || (a.length > 0 && a.every((x) => places(x).some((p) => b.includes(p))))
  return inner.base === outer.base && isIn(inner.paths, outer.paths, placesOf) && isIn(inner.projects, outer.projects, (x) => [x]) && outer.names.every((n) => inner.names.includes(n))
}

interface Pass {
  scope: Scope
  key: string
  at: number
  size: number | undefined
}
function add<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** The passes on the code of now, found by what they ran: a long log has thousands of runs, and nobody goes through all passes for each. */
export class Passes {
  /** Of each command the last one. */
  private readonly latest = new Map<string, Pass>()
  /** By the command, and by a path that it names; '' for one without. */
  private readonly byPath = new Map<string, Pass[]>()
  /** By the command, and by each folder that it is in. */
  private readonly below = new Map<string, Pass[]>()

  /** `where`: the folder. `size`: how many tests ran, when it said so. */
  add(where: string, scope: Scope, at: number, size: number | undefined): void {
    const key = `${where}\u0004${keyOf(scope)}`
    const known = this.latest.get(key)
    if (known) return void Object.assign(known, { at, size })
    const pass = { scope, key, at, size }
    this.latest.set(key, pass)
    const base = `${where}\u0004${scope.base}\u0004`
    for (const path of scope.paths.length === 0 ? [''] : scope.paths) add(this.byPath, base + path, pass)
    for (const place of new Set(['', ...scope.paths.flatMap(placesOf)])) add(this.below, base + place, pass)
  }
  /**
   * A pass since then ran all of it. Not one that ran fewer tests than it, as then the words do not say what they seem to; the very same command can have
   * lost some.
   */
  covers(where: string, scope: Scope, since: number, size?: number): boolean {
    const key = `${where}\u0004${keyOf(scope)}`
    const base = `${where}\u0004${scope.base}\u0004`
    const [first] = scope.paths
    return ['', ...(first === undefined ? [] : placesOf(first))].some((place) =>
      this.byPath.get(base + place)?.some((p) => p.at > since && isWithin(scope, p.scope) && (p.key === key || size === undefined || p.size === undefined || p.size >= size))
    )
  }
  /** Some pass ran a part of it. */
  hasPartOf(where: string, scope: Scope): boolean {
    const base = `${where}\u0004${scope.base}\u0004`
    return (scope.paths.length === 0 ? [''] : scope.paths).some((path) => this.below.get(base + path)?.some((p) => isWithin(p.scope, scope)))
  }
}
