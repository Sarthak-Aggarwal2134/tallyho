// What a command line does not say of itself: whether the app sees the code at the place where it runs and at those it names, and what the
// scripts of package.json do that it starts. Read when the command begins. Every doubt is a reason why its end proves nothing.
import { lstat, readFile, stat } from 'node:fs/promises'
import { dirname, join, relative, resolve, sep } from 'node:path'
import type { TdEvent } from '@shared/events'
import { nameOfDoubt, pathsOf, readCommand, runsOthers, scriptOf, type CommandLine, type DoubtName, type Part } from '@shared/testing/command'
import { git } from '../git/git'
import { realPathOf } from '../git/worktrees'
import { codeOf } from '../store/files'

export type StartFacts = Pick<Extract<TdEvent, { kind: 'code-seen' }>, 'dir' | 'place' | 'doubt' | 'script' | 'isTest' | 'runs'>

export interface PlaceDeps {
  /** Whether git ignores one of these paths, given from the folder. Rejects when git cannot say. */
  isIgnored(folder: string, paths: string[]): Promise<boolean>
  /** Undefined when there is no such file. */
  readText(path: string): Promise<string | undefined>
  /** Each package.json of the folder that git does not ignore, given from there. */
  packages(folder: string): Promise<string[]>
}

const MAX_PACKAGE_JSON = 1024 * 1024
/** A repo with more packages is not looked through for one name: that would hold the command. */
const MAX_PACKAGES = 300
/** A longer script is not kept. */
const MAX_RUNS = 300
/** A script that runs a script. What that one runs is not read any more. */
const MAX_DEPTH = 2

const isMissing = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes(codeOf(e) ?? '')

const onDisk: PlaceDeps = {
  isIgnored: (folder, paths) =>
    git(folder, ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', 'check-ignore', '-q', '-z', '--stdin'], { env: { GIT_OPTIONAL_LOCKS: '0' }, input: paths.join('\0') + '\0', timeoutMs: 2000 }).then(
      () => true,
      (e: { exitCode?: number }) => {
        if (e.exitCode === 1) return false
        throw e
      }
    ),
  packages: async (folder) =>
    (await git(folder, ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'package.json', '*/package.json'], { env: { GIT_OPTIONAL_LOCKS: '0' }, timeoutMs: 2000 })).split('\0').filter(Boolean),
  async readText(path) {
    try {
      if ((await stat(path)).size > MAX_PACKAGE_JSON) throw new Error('package.json is too large')
      return await readFile(path, 'utf8')
    } catch (e) {
      if (isMissing(e)) return undefined
      throw e
    }
  }
}

const isThere = (path: string): Promise<boolean> =>
  lstat(path).then(() => true, (e: unknown) => {
    if (isMissing(e)) return false
    throw e
  })
const isInside = (top: string, path: string): boolean => path === top || path.startsWith(top + sep)

/** Why the app does not see the code at one of these real paths; undefined when it does. */
async function unseen(top: string, paths: string[], deps: PlaceDeps): Promise<DoubtName | undefined> {
  const inside: string[] = []
  for (const path of new Set(paths)) {
    if (!isInside(top, path)) return 'elsewhere'
    if (path === top) continue
    const names = relative(top, path).split(sep)
    if (names.some((n, i) => n === '.claude' && names[i + 1] === 'worktrees')) return 'helperTree'
    for (let at = path; at !== top; at = dirname(at)) if (await isThere(join(at, '.git'))) return 'otherRepo'
    inside.push(names.join('/'))
  }
  return inside.length > 0 && (await deps.isIgnored(top, inside)) ? 'ignored' : undefined
}

/** What stands in a word and is a place: with a slash, or there on disk. A name alone can be a test or a target that is called like an ignored folder. */
async function namedPlaces(part: Part, from: string): Promise<string[]> {
  const found = await Promise.all(
    pathsOf(part).map(async (p) => {
      const path = resolve(from, p)
      return p.includes('/') || (await isThere(path).catch(() => true)) ? [await realPathOf(path)] : []
    })
  )
  return found.flat()
}

/** Of a part that runs where nobody can tell its words name no place. */
const placesIn = async (line: CommandLine, from: string): Promise<string[]> =>
  (
    await Promise.all(
      line.parts.map((p) => {
        const at = placeOf(from, p)
        return at === undefined ? [] : namedPlaces(p, at)
      })
    )
  ).flat()

interface Scripts {
  places: string[]
  tests: number
  hasScript: boolean
  doubt?: DoubtName
  /** The one plain test command that the script comes down to. */
  runs?: string
}
interface Package {
  dir: string
  scripts: Record<string, unknown>
}

/** The package.json that a package manager takes from here: the next one above, but none outside of the folder. */
async function packageAt(top: string, from: string, deps: PlaceDeps): Promise<Package | undefined> {
  for (let dir = from; isInside(top, dir); dir = dirname(dir)) {
    const text = await deps.readText(join(dir, 'package.json'))
    if (text === undefined) continue
    const { scripts } = JSON.parse(text) as { scripts?: Record<string, unknown> }
    return { dir, scripts: scripts ?? {} }
  }
  return undefined
}

/** The package of the workspace that a command names, by its folder or its name. Undefined when it is none, or could be several. */
async function packageNamed(top: string, from: string, name: string, deps: PlaceDeps): Promise<Package | undefined> {
  const read = async (dir: string): Promise<(Package & { name: unknown }) | undefined> => {
    const text = isInside(top, dir) ? await deps.readText(join(dir, 'package.json')) : undefined
    if (text === undefined) return undefined
    const { name: its, scripts } = JSON.parse(text) as { name?: unknown; scripts?: Record<string, unknown> }
    return { dir, scripts: scripts ?? {}, name: its }
  }
  const byFolder = name.startsWith('@') ? undefined : await read(resolve(from, name))
  if (byFolder || name.startsWith('.')) return byFolder
  const files = await deps.packages(top)
  if (files.length > MAX_PACKAGES) return undefined
  const all = (await Promise.all(files.map((file) => read(dirname(join(top, file))).catch(() => undefined)))).filter((p) => p !== undefined)
  const [its, ...others] = all.filter((p) => p.name === name)
  // pnpm takes `web` for `@acme/web` too, when that is the only one.
  const [scoped, ...more] = its ? [] : all.filter((p) => typeof p.name === 'string' && p.name.startsWith('@') && p.name.endsWith(`/${name}`))
  return others.length + more.length > 0 ? undefined : (its ?? scoped)
}

/** Where a part of a line runs, when the line begins at `from`; undefined when its words do not say it. */
const placeOf = (from: string, { into }: Part): string | undefined => (into === null ? undefined : (into ?? []).reduce((at, to) => resolve(at, to), from))

/** Follows the scripts that a line runs, as if Claude had typed what stands in them. `depth`: how many scripts led to this line. */
async function follow(top: string, from: string, line: CommandLine, depth: number, found: Scripts, deps: PlaceDeps): Promise<void> {
  const doubts = (d: DoubtName): void => void (found.doubt ??= d)
  for (const part of line.parts) {
    const script = scriptOf(part)
    const isProgram = (): void => {
      if (part.kind === 'test') found.tests++
      // The line itself is judged by the judge.
      if (depth > 0 && part.kind === 'other') doubts('unknown')
      else if (depth > 0 && runsOthers(part)) doubts('others')
    }
    if (!script) {
      isProgram()
      continue
    }
    const at = placeOf(from, part)
    if (at === undefined) {
      if (part.kind === 'test') found.tests++
      found.hasScript = true
      doubts('place')
      continue
    }
    const read = await (part.package === undefined ? packageAt(top, at, deps) : packageNamed(top, at, part.package, deps)).catch(() => null)
    const text = read && Object.hasOwn(read.scripts, script.name) ? read.scripts[script.name] : undefined
    if (read !== null && text === undefined && script.mayBeProgram) {
      isProgram()
      continue
    }
    found.hasScript = true
    if (!read || typeof text !== 'string') {
      doubts('unread')
      continue
    }
    if (depth >= MAX_DEPTH) {
      doubts('deep')
      continue
    }
    if (depth > 0 && part.kind === 'other') doubts('unknown')
    // npm runs these two around it by themselves.
    const names = [`pre${script.name}`, script.name, `post${script.name}`]
    const only = names.filter((name) => Object.hasOwn(read.scripts, name)).length === 1 ? readCommand(text) : undefined
    const [plain, ...rest] = only?.parts ?? []
    if (depth === 0 && line.parts.length === 1 && rest.length === 0 && plain?.kind === 'test' && !scriptOf(plain) && only?.doubt === undefined && only?.into.length === 0 && text.length <= MAX_RUNS && (read.dir === at || part.package !== undefined)) found.runs = text
    for (const name of names) {
      const own = Object.hasOwn(read.scripts, name) ? read.scripts[name] : undefined
      if (own === undefined) continue
      const inner = readCommand(typeof own === 'string' ? own : '')
      if (inner.doubt !== undefined) doubts(nameOfDoubt(inner.doubt))
      if (inner.parts.length === 0) doubts('unknown')
      if (inner.mayTest) found.tests++
      const place = await realPathOf(inner.into.reduce((at, to) => resolve(at, to), read.dir))
      found.places.push(place, ...(await placesIn(inner, place)))
      await follow(top, place, inner, depth + 1, found, deps)
    }
  }
}

/** Never rejects. `cwd`: where the command begins. */
export async function readStart(folder: string, cwd: string | undefined, command: string, given: Partial<PlaceDeps> = {}): Promise<StartFacts> {
  const deps = { ...onDisk, ...given }
  try {
    const line = readCommand(command)
    if (cwd === undefined) return {}
    const [top, place] = await Promise.all([realPathOf(folder), realPathOf(line.into.reduce((at, to) => resolve(at, to), cwd))])
    const dir = relative(top, place)
    // Outside of it that there is no `dir` says so.
    if (!isInside(top, place)) return { place: dir }
    const here = await unseen(top, [place], deps)
    if (here !== undefined) return { doubt: here, place: dir }
    const named = await unseen(top, await placesIn(line, place), deps)
    if (named !== undefined) return { dir, doubt: named }
    const found: Scripts = { places: [], tests: 0, hasScript: false }
    await follow(top, place, line, 0, found, deps)
    if (!found.hasScript) return { dir }
    if (found.tests > 1) found.doubt ??= 'several'
    const doubt = found.doubt ?? (await unseen(top, found.places, deps))
    return { dir, script: doubt === undefined ? 'followed' : 'doubted', ...(doubt !== undefined && { doubt }), ...(found.tests > 0 && { isTest: true }), ...(doubt === undefined && found.runs !== undefined && { runs: found.runs }) }
  } catch {
    return { doubt: 'place' }
  }
}
