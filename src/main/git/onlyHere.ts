// What would be gone with a worktree's folder, though git has none of it: for a folder that goes without anybody having looked into it, as after
// "Mark done" (doneFolder.ts). It stands beside `whyItStays()`, which every Remove asks. Nothing here guesses: what git or the disk does not say
// rejects, and then the folder stays.
import { lstat, open, readdir, readFile, readlink, realpath } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { showUnseenName } from '@shared/sanitize'
import { shorten } from '@shared/text'
import { git } from './git'
import { lostByFilter, type Tracked } from './filtered'
import { mustBeInTime, OutOfTime } from './inTime'
import { repoAround, repoBelow } from './reposInside'
import { areStill, stampOf, type Stamps } from './stamps'
import { checkoutOf, entryOf, isWorktreeOf, listWorktrees, samePath } from './worktrees'

/**
 * The folders that a build, a package manager or a cache writes and makes again: the one list of them. One counts only where git ignores that very folder
 * by its name (`madeAgainOf()`), and while git has no file in it, as a repo can have a `build` of its own. A name that is not here keeps the folder, `out`
 * among them: people and Claude put results there too.
 */
export const MADE_AGAIN: ReadonlySet<string> = new Set(['node_modules', '.venv', 'venv', 'Pods', 'dist', 'build', 'target', 'DerivedData', '.next', '.nuxt', '.svelte-kit', 'coverage', '.nyc_output', '__pycache__', '.cache', '.gradle', '.turbo', '.parcel-cache', '.vite', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox'])
/** Of these, what a package manager puts there: a setup command does it again. */
const INSTALLED: ReadonlySet<string> = new Set(['node_modules', '.venv', 'venv', 'Pods'])
/** What comes back by itself, so that nobody misses it. The others somebody has to build again. */
const CACHES: ReadonlySet<string> = new Set(['__pycache__', '.cache', '.gradle', '.turbo', '.parcel-cache', '.vite', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.tox'])
/** Of these, the ones that Python tools hide by a `.gitignore` of their own, so that git has no line for the folder. Each has a `CACHEDIR.TAG` in it. */
const TAGGED: ReadonlySet<string> = new Set(['.pytest_cache', '.mypy_cache', '.ruff_cache'])
/** Its first line, by the rule for such folders (bford.info/cachedir). */
const TAG = 'Signature: 8a477f597d28d172789f06886806bc55'
/** The same of single files. */
const FILES_MADE_AGAIN: ReadonlySet<string> = new Set(['.eslintcache', 'tsconfig.tsbuildinfo'])
/** macOS writes it into each folder that is opened in the Finder. */
const OF_THE_FINDER = '.DS_Store'

/** For the look at the ignored files. After that the folder stays, whatever is in the rest. */
export const LOOK_MS = 5000
/** For the walk through the folders that are made again: a disk that has not read them for long needs a multiple of what is measured there. */
export const WALK_MS = 10_000
/** For files that go through a filter: one of Git LFS can be very big, and any other filter is a program that runs once for a file. */
export const FILTER_MS = 10_000
/** So long may each call of git take. */
const GIT_MS = 10_000
/** Of a very big repo. */
const LISTING_CAP = 256 * 1024 * 1024
/** Enough to say that there are many. */
const MAX_FOUND = 100
const PIECE = 256 * 1024

export const TOO_LONG = 'it has so many files that git ignores that the app did not get through them in time'
export const TOO_SLOW = 'it has files that go through a filter of git, and the app did not get through them in time'
export const TOO_MANY = 'it has so many folders that the app did not get through them in time'

/** Only "not there" counts as that. */
const isMissing = (e: unknown): boolean => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')
async function unlessMissing<T>(work: Promise<T>): Promise<T | undefined> {
  try {
    return await work
  } catch (e) {
    if (isMissing(e)) return undefined
    throw e
  }
}
const isThere = async (path: string): Promise<boolean> => (await unlessMissing(lstat(path))) !== undefined

const inSmallLetters: ReadonlySet<string> = new Set([...MADE_AGAIN].map((name) => name.toLowerCase()))

const shown = (path: string): string => showUnseenName(shorten(path, 120))
const count = (n: number, one: string, many: string): string => (n === 1 ? `1 ${one}` : `${n} ${many}`)

/** Git's word on the folder, as it is on the disk now: no watcher of files and no list that git has kept is asked. */
async function statusOf(path: string): Promise<{ open: string[]; ignored: string[] }> {
  const plain = ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false']
  // "matching": a folder that is ignored as a whole is one line, and git does not look into it.
  const said = await git(path, [...plain, 'status', '--porcelain=v1', '-z', '--no-renames', '--untracked-files=all', '--ignored=matching', '--ignore-submodules=none'], { isWhole: true, maxBuffer: LISTING_CAP, timeoutMs: GIT_MS })
  const lines = said.split('\0').filter((l) => l !== '')
  const isIgnored = (l: string): boolean => l.startsWith('!! ')
  return { open: lines.filter((l) => !isIgnored(l)), ignored: lines.filter(isIgnored).map((l) => l.slice(3)) }
}

/** What git has of the folder in its list of files. */
async function trackedIn(path: string): Promise<{ hasSubmodule: boolean; files: Tracked[]; ownFolders: Set<string> }> {
  const listed = (await git(path, ['ls-files', '-s', '-z'], { isWhole: true, maxBuffer: LISTING_CAP, timeoutMs: GIT_MS })).split('\0').filter((l) => l !== '')
  /** Folders with a name of the list in which git has files. In small letters, as a Mac's disk makes no difference. */
  const ownFolders = new Set<string>()
  // `100644 <id> 0<tab><path>`
  const files = listed.map((l): Tracked => ({ mode: l.slice(0, 6), id: l.slice(7, l.indexOf(' ', 7)), path: l.slice(l.indexOf('\t') + 1) }))
  for (const { path: file } of files) {
    const parts = file.split('/')
    parts.slice(0, -1).forEach((name, i) => inSmallLetters.has(name.toLowerCase()) && ownFolders.add(parts.slice(0, i + 1).join('/').toLowerCase()))
  }
  return { hasSubmodule: files.some((f) => f.mode === '160000'), files, ownFolders }
}

/** Half done, beside what `halfDoneIn()` knows: git keeps these with the folder, too. */
async function alsoHalfDone(path: string, entry: string): Promise<string | undefined> {
  if (await isThere(join(entry, 'BISECT_START'))) return 'a bisect is half done in it'
  if (await isThere(join(entry, 'sequencer'))) return 'a cherry-pick or a revert is half done in it'
  const refs = await git(path, ['for-each-ref', '--count=1', '--format=%(refname)', 'refs/worktree', 'refs/bisect'], { timeoutMs: GIT_MS })
  return refs.trim() === '' ? undefined : 'git has marks in it that belong to this folder alone'
}

/** Settings of git, and a choice of files, that this worktree alone has. A new one gets those of the main checkout by itself. */
async function hasOwnSettings(entry: string, shared: string): Promise<boolean> {
  for (const file of ['config.worktree', join('info', 'sparse-checkout')]) {
    const its = await unlessMissing(readFile(join(entry, file)))
    if (its === undefined || its.length === 0) continue
    const main = await unlessMissing(readFile(join(shared, file)))
    if (main === undefined || !main.equals(its)) return true
  }
  return false
}

/** What makes a commit of the user's or Claude's. Those that a rebase makes on its way are in its result, which counts where it is left (`LEAVES`). */
const MAKES_ONE = /^(commit|cherry-pick|revert|merge|am)\b/
/** What goes on elsewhere, wherever it was before: that can be the result of a rebase or of a pull. */
const LEAVES = /^checkout: moving from |^reset: moving to | \(start\): checkout /
/** Said by git only where no branch was checked out. */
const LEAVES_NONE = /^checkout: moving from ([0-9a-f]{40}|[0-9a-f]{64}) to /

/**
 * A commit that is on no branch: it was made on none, or its branch was deleted. The log of what was checked out here is all that leads to it, and git
 * throws it away some weeks after that is gone. One that was replaced on a branch is in the branch's own log, which stays; one that was left while no
 * branch was checked out has to be on one, or have a tag.
 */
async function strayCommit(path: string): Promise<string | undefined> {
  const read = async (args: string[], input?: string): Promise<string[]> => (await git(path, args, { maxBuffer: LISTING_CAP, timeoutMs: GIT_MS, env: { GIT_NO_LAZY_FETCH: '1' }, ...(input !== undefined && { input }) })).split('\n').filter((l) => l !== '')
  // The last one first, so the next line has what was there before.
  const log = (await read(['-c', 'log.showSignature=false', 'log', '-g', '--format=%H %gs', 'HEAD', '--'])).map((l) => ({ id: l.slice(0, l.indexOf(' ')), what: l.slice(l.indexOf(' ') + 1) }))
  const onNone = log.flatMap(({ what }) => LEAVES_NONE.exec(what)?.[1] ?? [])
  const made = log.flatMap(({ id, what }, i) => [...(MAKES_ONE.test(what) ? [id] : []), ...(LEAVES.test(what) && log[i + 1] ? [log[i + 1]!.id] : [])])
  const all = new Set([...onNone, ...made])
  if (all.size === 0) return undefined
  const nowhere = new Set(await read(['rev-list', '--stdin', '--not', '--branches', '--remotes', '--tags'], [...all, ''].join('\n')))
  const left = onNone.find((id) => nowhere.has(id))
  if (left !== undefined) return left
  const stray = made.filter((id) => nowhere.has(id))
  if (stray.length === 0) return undefined
  const inLogs = new Set(await read(['-c', 'log.showSignature=false', 'log', '-g', '--format=%H', '--branches', '--']))
  return stray.find((id) => !inLogs.has(id))
}

interface Look {
  /** The folder, and the main checkout, by their real paths. */
  top: string
  main: string
  until: number
}

/** Whether both files have the same in them, to the last byte. They are of one size. */
async function hasSame(a: string, b: string, look: Look): Promise<boolean> {
  const x = await open(a, 'r')
  try {
    const y = await open(b, 'r')
    try {
      const [one, two] = [Buffer.alloc(PIECE), Buffer.alloc(PIECE)]
      for (let at = 0; ; ) {
        mustBeInTime(look.until)
        const [n, m] = [(await x.read(one, 0, PIECE, at)).bytesRead, (await y.read(two, 0, PIECE, at)).bytesRead]
        // A read may bring less than it was asked for: then only what both have is compared, and the rest is read again.
        const both = Math.min(n, m)
        if (both === 0) return n === m
        if (one.compare(two, 0, both, 0, both) !== 0) return false
        at += both
      }
    } finally {
      await y.close()
    }
  } finally {
    await x.close()
  }
}

/** Whether the main checkout has at the same place what stands here. `path`: from the top of the folder. */
async function isInMain(path: string, look: Look): Promise<boolean> {
  const [here, there] = [join(look.top, path), join(look.main, path)]
  const its = await lstat(here)
  const main = await unlessMissing(lstat(there))
  if (main === undefined) return false
  if (its.isSymbolicLink()) {
    if (main.isSymbolicLink() && (await readlink(here)) === (await readlink(there))) return true
    const [to, mains] = [await unlessMissing(realpath(here)), await unlessMissing(realpath(there))]
    // A link to what the main checkout has at this very place.
    return to !== undefined && to === mains && !isIn(to, look.top)
  }
  if (!its.isFile()) return false
  // What the main checkout has there can lead back into this folder.
  const real = await unlessMissing(realpath(there))
  if (real === undefined || isIn(real, look.top)) return false
  const target = await lstat(real)
  return target.isFile() && target.size === its.size && (await hasSame(here, real, look))
}
const isIn = (path: string, folder: string): boolean => path === folder || path.startsWith(folder + sep)

const nameOf = (path: string): string => path.replace(/\/$/, '').split('/').at(-1)!

/** The folder of `TAGGED` around what this line of git's has, if there is one. The folder itself is no line then. */
function taggedAround(line: string): string | undefined {
  const parts = line.split('/')
  const at = parts.findIndex((name) => TAGGED.has(name))
  return at < 0 || parts.slice(at + 1).join('/') === '' ? undefined : parts.slice(0, at + 1).join('/')
}
/** Whether a tool has made it: a real folder with the tag of a cache. The tag alone says nothing, as anybody can write one. */
async function hasTag(folder: string): Promise<boolean> {
  const tag = join(folder, 'CACHEDIR.TAG')
  if (!(await lstat(folder)).isDirectory() || !(await unlessMissing(lstat(tag)))?.isFile()) return false
  const file = await open(tag, 'r')
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(TAG.length + 1), 0, TAG.length + 1, 0)
    return buffer.toString('latin1', 0, bytesRead).split('\n')[0] === TAG
  } finally {
    await file.close()
  }
}

/**
 * Which of git's lines are made again, and the folders that they are in or are. A name counts only in a line of its own, never deeper in another ignored
 * folder: in a `data/` that git ignores, `data/target` was put there by somebody. With `data/*` that one has a line of its own too, so the pattern has to
 * name it. One of `TAGGED` counts also when its own `.gitignore` hides all that is in it, and it has the tag.
 */
async function madeAgainOf(path: string, lines: string[], ownFolders: ReadonlySet<string>): Promise<{ lines: Set<string>; folders: string[] }> {
  const isFree = (folder: string): boolean => !ownFolders.has(folder.toLowerCase())
  const named = lines.filter((l) => (l.endsWith('/') ? MADE_AGAIN.has(nameOf(l)) && isFree(l.slice(0, -1)) : FILES_MADE_AGAIN.has(nameOf(l))))
  const tagged = new Map<string, string[]>()
  for (const l of lines) {
    const folder = taggedAround(l)
    if (folder !== undefined && isFree(folder)) tagged.set(folder, [...(tagged.get(folder) ?? []), l])
  }
  const asked = [...new Set([...named, ...[...tagged.values()].flat()])]
  if (asked.length === 0) return { lines: new Set(), folders: [] }
  const said = (await git(path, ['check-ignore', '-v', '-z', '--stdin'], { input: asked.map((l) => `${l}\0`).join(''), maxBuffer: LISTING_CAP, timeoutMs: GIT_MS, alsoFine: [1], isWhole: true })).split('\0')
  /** The file with the pattern, and the pattern, by what was asked for. The second of each four is the line in that file. */
  const by = new Map<string, { file: string; pattern: string }>()
  for (let i = 0; i + 3 < said.length; i += 4) by.set(said[i + 3]!, { file: said[i]!, pattern: said[i + 2]! })

  const its = named.filter((l) => /[a-z]/i.test(nameOf(by.get(l)?.pattern ?? '')))
  const folders = its.filter((l) => l.endsWith('/')).map((l) => l.slice(0, -1))
  for (const [folder, inIt] of tagged) {
    if (!inIt.every((l) => by.get(l)?.file === `${folder}/.gitignore`) || !(await hasTag(join(path, folder)))) continue
    its.push(...inIt)
    folders.push(folder)
  }
  return { lines: new Set(its), folders }
}

/** All files and links in these lines of git's, by their paths. `visit` gives false when that is enough. A folder ends with `/`, as git writes it. */
async function walkIgnored(lines: readonly string[], { top, until }: Look, visit: (path: string, line: string) => Promise<boolean>): Promise<void> {
  for (const line of lines) {
    const open = [line]
    for (let path = open.pop(); path !== undefined; path = open.pop()) {
      mustBeInTime(until)
      if (path.split('/').at(-1) === OF_THE_FINDER) continue
      if (!path.endsWith('/')) {
        if (!(await visit(path, line))) return
        continue
      }
      const all = (await readdir(join(top, path), { withFileTypes: true })).sort((a, b) => (a.name < b.name ? 1 : -1))
      for (const e of all) open.push(`${path}${e.name}${e.isDirectory() ? '/' : ''}`)
    }
  }
}

/** The ignored files that only this folder has, `MAX_FOUND` at most. With one of them already found, the time that is up is no matter. `seen` gets what was compared, `inBoth` the lines in which something was. */
async function onlyIgnoredHere(lines: readonly string[], look: Look, seen: Stamps, inBoth: Set<string>): Promise<string[]> {
  const found: string[] = []
  try {
    await walkIgnored(lines, look, async (path, line) => {
      inBoth.add(line)
      for (const file of [join(look.top, path), join(look.main, path)]) seen.set(file, await stampOf(file))
      if (!(await isInMain(path, look))) found.push(path)
      return found.length < MAX_FOUND
    })
  } catch (e) {
    if (!(e instanceof OutOfTime) || found.length === 0) throw e
  }
  return found
}

function ignoredWords(found: string[]): string {
  const [first, ...more] = found
  const others = found.length >= MAX_FOUND ? ' and many more' : more.length > 0 ? ` and ${more.length} more` : ''
  return `only this folder has ${shown(first!)}${others}, which git ignores`
}

/** What goes with a folder, and is not in one that git makes: each name once. */
export interface Goes {
  /** Ignored files, and folders of them, that the main checkout has too. */
  files: string[]
  installed: string[]
  built: string[]
}
export type Seen =
  /** Why it must not go without a look, in words that can stand behind "Its folder stays:". */
  | { stays: string }
  /** git has all that is in it, or the main checkout has, or it is made again. `isAsItWas()` looks once more whether that still holds, without comparing anything again. */
  | { goes: Goes; isAsItWas(): Promise<boolean> }

/** What only the worktree at `path` has. Rejects when that cannot be told. */
export async function onlyHere(repo: string, path: string, { lookMs = LOOK_MS, filterMs = FILTER_MS, walkMs = WALK_MS }: { lookMs?: number; filterMs?: number; walkMs?: number } = {}): Promise<Seen> {
  const stays = (why: string): Seen => ({ stays: why })
  // In a plain folder git would speak of the main checkout around it.
  if (!(await isWorktreeOf(path, repo))) return stays('git does not know it as a worktree of this repo any more')
  const worktrees = await listWorktrees(repo)
  for (const w of worktrees) if (w.locked && (await samePath(w.path, path))) return stays('it is locked in git')
  const [entry, shared] = [await entryOf(repo, path), (await checkoutOf(repo))?.shared]
  if (entry === undefined || shared === undefined) throw new Error('Git has nothing of its own for this folder')

  const { open: changed, ignored } = await statusOf(path)
  if (changed.length > 0) return stays(`${count(changed.length, 'file is', 'files are')} not committed`)
  const { hasSubmodule, files, ownFolders } = await trackedIn(path)
  if (hasSubmodule) return stays('it has submodules, which git does not remove')
  const half = await alsoHalfDone(path, entry)
  if (half !== undefined) return stays(half)
  const stray = await strayCommit(path)
  if (stray !== undefined) return stays(`only this folder knows commit ${stray.slice(0, 10)}, which is on no branch`)
  if (await hasOwnSettings(entry, shared)) return stays('it has git settings of its own')

  const top = await realpath(path)
  const main = await realpath(worktrees[0]!.path)
  const lookFor = (ms: number): Look => ({ top, main, until: performance.now() + ms })
  const madeAgain = await madeAgainOf(path, ignored, ownFolders)
  const others = ignored.filter((l) => !madeAgain.lines.has(l))
  const seen: Stamps = new Map()
  const inBoth = new Set<string>()
  let words = TOO_SLOW
  try {
    const lost = await lostByFilter(top, shared, files, performance.now() + filterMs, seen)
    if (lost !== undefined) return stays(`git does not have all of ${shown(lost)}, which goes through a filter`)
    words = TOO_LONG
    const found = await onlyIgnoredHere(others, lookFor(lookMs), seen, inBoth)
    if (found.length > 0) return stays(ignoredWords(found))
    // Last of all: of what is written there meanwhile `isAsItWas()` sees nothing.
    words = TOO_MANY
    const until = performance.now() + walkMs
    const own = (await repoAround(top, files.map((f) => f.path), until)) ?? (await repoBelow(top, madeAgain.folders, until))
    if (own !== undefined) return stays(`has another git repository in it, at ${shown(own)}`)
  } catch (e) {
    if (e instanceof OutOfTime) return stays(words)
    throw e
  }

  const names = [...new Set(madeAgain.folders.map(nameOf))]
  return {
    goes: { files: [...inBoth].map((l) => shown(l.replace(/\/$/, ''))), installed: names.filter((n) => INSTALLED.has(n)), built: names.filter((n) => !INSTALLED.has(n) && !CACHES.has(n)) },
    async isAsItWas() {
      // Whatever is in the lines of before is in `seen`, so a file that has come to them is not.
      const areSame = async (): Promise<boolean> => {
        let isKnown = true
        await walkIgnored(others, lookFor(lookMs), async (file) => (isKnown = seen.has(join(top, file))))
        return isKnown && (await areStill(seen))
      }
      // At the same time, as each of them ages while the other one runs.
      const [now, isSame] = await Promise.all([statusOf(path), areSame()])
      return isSame && now.open.length === 0 && now.ignored.join('\0') === ignored.join('\0')
    }
  }
}
