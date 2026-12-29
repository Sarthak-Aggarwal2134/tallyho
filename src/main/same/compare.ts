// Whether two versions of a file clash. git says it, by a merge in a temporary folder that is a repo of its own and knows nothing of the user's:
// with his objects beside it, git puts a new time on each one, or on a whole pack, that the merge would make again. So what the merge needs is
// copied there first. That repo has no settings, no hooks and no attributes, so no program of anybody runs. What was compared is kept by the ids of
// the versions, so that the same is never merged twice.
import type { BigIntStats } from 'node:fs'
import { lstat, mkdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { Lines } from '@shared/sameFile'
import { git, type GitOptions } from '../git/git'
import { LITERAL } from '../graph/changes'
import { filesNow, newLookFolder, type FileState } from '../testing/fingerprint'
import { mergedOtherwise, oddLineEnds, type Quietly } from './changedIn'

/** A larger file is not copied for this: nobody reads its lines, and each version of it would be written at each look. */
export const MAX_FILE_BYTES = 2 * 1024 * 1024

/** One of the two tickets. */
export interface Side {
  folder: string
  quiet: Quietly
  /** Its files as git's own list has them: null for one that is not there, undefined for one that lies in the folder otherwise than in the index. */
  states: ReadonlyMap<string, FileState | null | undefined>
  /** Where its branch began, when that is after `base`: it has taken in what main had by then. */
  took?: string | undefined
}
export interface Compared {
  /** A commit that both have: what they are compared with. */
  base: string
  paths: readonly string[]
  one: Side
  two: Side
}
export interface Comparison {
  /**
   * By path, for those that both have changed since `base`: whether they changed the same lines, or undefined where nobody can say. Rejects when
   * git cannot, also after `limitMs`.
   */
  compare(what: Compared, limitMs: number): Promise<ReadonlyMap<string, Lines | undefined>>
  /** Takes its folder away, if it needed one. */
  close(): Promise<void>
}

/** The one that was asked for last is last, and beyond `most` the first one goes. */
class Kept<T> extends Map<string, T> {
  constructor(private readonly most: number) {
    super()
  }
  override get(key: string): T | undefined {
    const value = super.get(key)
    if (value === undefined) return undefined
    this.delete(key)
    super.set(key, value)
    return value
  }
  keep(key: string, value: T): void {
    this.set(key, value)
    if (this.size > this.most) this.delete(this.keys().next().value!)
  }
}
/** What outlives a look. None of it is ever out of date, as each is kept by what it was made of. */
export const createKept = () => ({
  /** By the ids of the versions: 'none' when nobody can say. */
  words: new Kept<Lines | 'none'>(5000),
  /** By file, and by its size and times. */
  files: new Kept<FileState>(5000),
  /** By commit and file, null for one that was not there. */
  commits: new Kept<Committed>(20_000)
})
interface Committed {
  state: FileState | null
  isLarge: boolean
}

type Version = FileState | null
const isText = (s: Version): s is FileState => s?.mode.startsWith('100') === true
const isSame = (a: Version, b: Version): boolean => a?.id === b?.id && a?.mode === b?.mode
const stampOf = (folder: string, path: string, { size, mtimeNs, ctimeNs, ino }: BigIntStats): string => [folder, path, size, mtimeNs, ctimeNs, ino].join('\0')
/** By an own quoting, or git would take a ":" in it for the end of a folder. */
const asAlternate = (folder: string): string => `"${folder.replace(/["\\]/g, '\\$&').replaceAll('\n', '\\n')}"`

/** `objects`: where the user's repo has its own; they are only read. */
export function openComparison({ objects, kept, root }: { objects: string; kept: ReturnType<typeof createKept>; root?: string | undefined }): Comparison {
  let made: Promise<string> | undefined
  /** By folder, the files that were copied as they are now. */
  const copied = new Map<string, Set<string>>()
  const ENV = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_ATTR_NOSYSTEM: '1', GIT_NO_LAZY_FETCH: '1', LC_ALL: 'C' }
  const folderOf = (): Promise<string> => (made ??= newLookFolder(root))
  async function run(args: string[], o: GitOptions): Promise<string> {
    const dir = await folderOf()
    return git(dir, ['-c', 'core.attributesFile=/dev/null', ...args], { ...o, env: { ...ENV, GIT_DIR: dir, ...o.env } })
  }
  /** A repo is these few files. It is made for the ids of the user's one. */
  async function makeRepo(isLong: boolean): Promise<string> {
    const dir = await folderOf()
    await Promise.all([mkdir(join(dir, 'objects', 'pack'), { recursive: true }), mkdir(join(dir, 'refs'), { recursive: true })])
    await writeFile(join(dir, 'config'), `[core]\n\trepositoryformatversion = ${isLong ? 1 : 0}\n\tbare = true\n${isLong ? '[extensions]\n\tobjectformat = sha256\n' : ''}`)
    await writeFile(join(dir, 'HEAD'), 'ref: refs/heads/none\n')
    return dir
  }

  async function stateAt(commit: string, paths: readonly string[], { folder, quiet }: Side, timeoutMs: number): Promise<(path: string) => Committed> {
    const keyOf = (path: string): string => `${commit}\0${path}`
    const missing = paths.filter((path) => kept.commits.get(keyOf(path)) === undefined)
    if (missing.length > 0) {
      const listed = await git(folder, ['ls-tree', '-l', '-z', '--full-tree', commit, '--', ...missing], { ...quiet, env: { ...quiet.env, ...LITERAL.env }, timeoutMs })
      // `<mode> <type> <id> <size>\t<path>`
      const found = new Map([...listed.matchAll(/(\d+) \S+ (\S+) +(\S+)\t([^\0]+)\0/g)].map(([, mode, id, size, path]): [string, Committed] => [path!, { state: { mode: mode!, id: id! }, isLarge: Number(size) > MAX_FILE_BYTES }]))
      for (const path of missing) kept.commits.keep(keyOf(path), found.get(path) ?? { state: null, isLarge: false })
    }
    return (path) => kept.commits.get(keyOf(path)) ?? { state: null, isLarge: false }
  }
  async function copy({ folder }: Side, paths: readonly string[], limitMs: number): Promise<ReadonlyMap<string, FileState>> {
    const states = await filesNow(folder, paths, join(await folderOf(), 'objects'), limitMs, root)
    copied.set(folder, new Set([...(copied.get(folder) ?? []), ...paths]))
    return states
  }
  /** The files as they are in the folder. One that is not committed is copied to be told, once for each time that it was written. */
  async function statesOf(side: Side, paths: readonly string[], limitMs: number): Promise<{ of(path: string): Version; isLarge(path: string): boolean }> {
    const [found, large, toRead] = [new Map<string, Version>(), new Set<string>(), new Map<string, string>()]
    for (const path of paths) {
      const known = side.states.get(path)
      if (known !== undefined) {
        found.set(path, known)
        continue
      }
      // Its time is taken before it is read.
      const info = await lstat(join(side.folder, path), { bigint: true }).catch(() => undefined)
      const stamp = info && stampOf(side.folder, path, info)
      const before = stamp === undefined ? null : kept.files.get(stamp)
      if (before !== undefined) found.set(path, before)
      else if (info!.size > MAX_FILE_BYTES) large.add(path)
      else toRead.set(path, stamp!)
    }
    if (toRead.size > 0) {
      const states = await copy(side, [...toRead.keys()], limitMs)
      for (const [path, stamp] of toRead) {
        const state = states.get(path) ?? null
        found.set(path, state)
        if (state) kept.files.keep(stamp, state)
      }
    }
    return { of: (path) => found.get(path) ?? null, isLarge: (path) => large.has(path) }
  }

  return {
    async compare({ base, paths, one, two }, limitMs) {
      const end = performance.now() + limitMs
      const left = (): number => Math.max(1, end - performance.now())
      const wasAt = (commit: string | undefined): Promise<((path: string) => Committed) | undefined> => (commit === undefined ? Promise.resolve(undefined) : stateAt(commit, paths, one, left()))
      const [was, ofOne, ofTwo, mine, theirs] = await Promise.all([stateAt(base, paths, one, left()), wasAt(one.took), wasAt(two.took), statesOf(one, paths, left()), statesOf(two, paths, left())])

      const found = new Map<string, Lines | undefined>()
      const toMerge: Array<{ path: string; key: string; b: FileState; x: FileState; y: FileState; tookOne: Version; tookTwo: Version }> = []
      for (const path of paths) {
        const [b, x, y] = [was(path).state, mine.of(path), theirs.of(path)]
        const isLarge = mine.isLarge(path) || theirs.isLarge(path)
        // One of them has it as both had it: that one has not gone on in it.
        if (!isLarge && (isSame(x, b) || isSame(y, b))) continue
        found.set(path, undefined)
        // A file that is new in both can have come from elsewhere, and then git merges it by that.
        if (isLarge || was(path).isLarge || !isText(b) || !isText(x) || !isText(y) || x.id === y.id) continue
        const [tookOne, tookTwo] = [ofOne?.(path), ofTwo?.(path)]
        if (tookOne?.isLarge || tookTwo?.isLarge) continue
        // The same for both of them, whichever is looked at.
        const nameOf = (s: Version | undefined): string => (s ? `${s.mode} ${s.id}` : '')
        const key = [nameOf(b), ...[`${nameOf(x)}\0${nameOf(tookOne?.state)}`, `${nameOf(y)}\0${nameOf(tookTwo?.state)}`].sort()].join('\0')
        const known = kept.words.get(key)
        if (known === undefined) toMerge.push({ path, key, b, x, y, tookOne: tookOne?.state ?? null, tookTwo: tookTwo?.state ?? null })
        else if (known !== 'none') found.set(path, known)
      }
      if (toMerge.length === 0) return found

      const inFolder = (side: Side): string[] => toMerge.flatMap(({ path }) => (side.states.get(path) === undefined ? [path] : []))
      const odd = new Set((await Promise.all([oddLineEnds(one.folder, inFolder(one), one.quiet), oddLineEnds(two.folder, inFolder(two), two.quiet), mergedOtherwise(two.folder, toMerge.map((m) => m.path), two.quiet)])).flat())
      const merged = toMerge.filter(({ path }) => !odd.has(path))
      for (const side of [one, two]) {
        const missing = inFolder(side).filter((path) => !odd.has(path) && !copied.get(side.folder)?.has(path))
        if (missing.length > 0) await copy(side, missing, left())
      }
      const words = merged.length > 0 ? await mergeAll(merged, left) : new Map<string, Lines>()
      for (const { path, key } of toMerge) {
        const word = words.get(path)
        kept.words.keep(key, word ?? 'none')
        if (word) found.set(path, word)
      }
      return found
    },

    async close() {
      const dir = await made?.catch(() => undefined)
      if (dir !== undefined) await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
    }
  }

  async function mergeAll(files: ReadonlyArray<{ path: string; b: FileState; x: FileState; y: FileState; tookOne: Version; tookTwo: Version }>, left: () => number): Promise<Map<string, Lines>> {
    const dir = await makeRepo(files[0]!.b.id.length === 64)
    /** Each by its number, and by the same with a letter one of the two with what the other has from main. */
    const merges = files.flatMap(({ path, b, x, y, tookOne, tookTwo }, i) => [
      { name: `${i}`, path, sides: [b, x, y] },
      ...([['a', x, tookTwo], ['b', y, tookOne]] as const).flatMap(([letter, own, theirs]) => (isText(theirs) && theirs.id !== b.id && theirs.id !== own.id ? [{ name: `${i}${letter}`, path, sides: [b, own, theirs] }] : []))
    ])
    const ids = [...new Set(merges.flatMap(({ sides }) => sides.map((s) => s.id)))]
    // Only for what reads objects, and never for what makes any.
    const beside = { GIT_ALTERNATE_OBJECT_DIRECTORIES: asAlternate(objects) }
    await run(['-c', 'pack.compression=0', 'pack-objects', '-q', '--window=0', join(dir, 'objects', 'pack', 'pack')], { input: `${ids.join('\n')}\n`, env: beside, timeoutMs: left() })
    // By these names alone: neither the folders of a file nor its own name say anything about its lines.
    const trees = [0, 1, 2].map((side) => merges.map(({ name, sides }) => `100644 blob ${sides[side]!.id}\t${name}\n`).join('') + '\n')
    const [before, mine, theirs] = (await run(['mktree', '--batch'], { input: trees.join(''), timeoutMs: left() })).split('\n')
    const { clashes, unlike } = readMerge(await run(['-c', 'merge.renames=false', 'merge-tree', '--write-tree', '--name-only', '-z', `--merge-base=${before}`, mine!, theirs!], { alsoFine: [1], timeoutMs: left() }))
    const words = new Map<string, Lines>()
    for (const { name, path } of merges) {
      if (/[ab]$/.test(name) || unlike.has(name)) continue
      // When one of them clashes with what the other has from main, nobody can say whether it does with the other's own lines too.
      if (!clashes.has(name)) words.set(path, 'other')
      else if (!clashes.has(`${name}a`) && !clashes.has(`${name}b`)) words.set(path, 'same')
    }
    return words
  }
}

/**
 * What `merge-tree -z --name-only` says: the tree, the names that clash, and after an empty one its messages, each as how many names it has, these,
 * its kind, and words. `unlike`: clashes that are not about lines, as of two pictures.
 */
function readMerge(out: string): { clashes: Set<string>; unlike: Set<string> } {
  const [, ...rest] = out.split('\0')
  const end = rest.indexOf('')
  const clashes = new Set(rest.slice(0, end))
  const unlike = new Set<string>()
  for (let i = end + 1; i < rest.length - 1; ) {
    const names = rest.slice(i + 1, i + 1 + Number(rest[i]))
    const kind = rest[i + 1 + names.length] ?? ''
    if (kind.startsWith('CONFLICT') && kind !== 'CONFLICT (contents)') for (const name of names) unlike.add(name)
    i += names.length + 3
  }
  return { clashes, unlike }
}
