// Looks for the other tickets at work that change a file of this one, in one repo and each in a worktree of its own. It asks git and not the log, as
// a command, a formatter or the user's editor changes files too. For one ticket alone, one other after the other, and it only reads.
import { realpath } from 'node:fs/promises'
import { join } from 'node:path'
import type { Lines, SharedFile } from '@shared/sameFile'
import type { Ticket } from '@shared/ticket'
import { hasOwnSettings, listWorktrees, ownersOf, sharedGitOf } from '../git/worktrees'
import { defaultTips, sharedCommits } from '../graph/changes'
import { changedIn, committedIn, quietly, readAttributes, type Changed, type Quietly } from './changedIn'
import { createKept, openComparison, type Side } from './compare'

/** The longest that it may take to say whether two tickets change the same lines. */
export const LIMIT_MS = 2000
/** Of more files than these nobody asks for the lines. */
export const MAX_COMPARED = 200
const MAX_KNOWN = 500

export interface PairLook {
  /** Those that share a file with it. */
  found: Array<{ ticketId: string; files: SharedFile[] }>
  /** Those that could not be read just now: nothing new is known of them. */
  failed: string[]
}
/** `isOver`: nobody wants to know any more, as the ticket is done. Gives undefined then, and when this very ticket could not be read. Never rejects. */
export type ReadPairs = (self: Ticket, all: readonly Ticket[], isOver: () => boolean) => Promise<PairLook | undefined>

/** One ticket in its folder. `points`: where its branch began. */
interface Home {
  path: string
  head: string
  points: string[]
  /** Its options for git, as its folder can have settings of its own. */
  quiet: Quietly
  /** What it changes, of the files that were asked for. */
  files: Changed
}
/** Another one that changes a file of the ticket at hand. */
interface Sharing extends Home {
  t: Ticket
  paths: string[]
}
class Over extends Error {}
const NONE: PairLook = { found: [], failed: [] }

export function createPairReader({ limitMs = LIMIT_MS, root, onError = () => undefined }: { limitMs?: number; root?: string; onError?(err: unknown): void } = {}): ReadPairs {
  /** Where two commits part. It never changes, so it is asked for once. */
  const known = new Map<string, Promise<string[]>>()
  const kept = createKept()
  function partOf(folder: string, commits: string[]): Promise<string[]> {
    const key = commits.join(' ')
    const it = known.get(key) ?? sharedCommits(folder, commits)
    known.delete(key)
    known.set(key, it)
    if (known.size > MAX_KNOWN) known.delete(known.keys().next().value!)
    return it
  }

  async function read(self: Ticket, all: readonly Ticket[], isOver: () => boolean): Promise<PairLook> {
    /** Between any two gits it may end. */
    const next: Next = async (step) => {
      const value = await step
      if (isOver()) throw new Over()
      return value
    }
    const folder = self.worktreePath!
    const shared = await sharedGitOf(folder)
    if (shared === undefined) return NONE
    const near: Ticket[] = []
    for (const t of all) if (t.id !== self.id && t.worktreePath !== undefined && (await sharedGitOf(t.worktreePath)) === shared) near.push(t)
    if (near.length === 0) return NONE

    const real = (path: string): Promise<string> => realpath(path).catch(() => path)
    const places = new Map(await Promise.all((await next(listWorktrees(folder))).map(async (w) => [await real(w.path), w] as const)))
    const claims = new Map<string, Ticket[]>()
    for (const t of [self, ...near]) claims.set(await real(t.worktreePath!), [...(claims.get(await real(t.worktreePath!)) ?? []), t])
    /** The folder of each that has one for itself. When two tickets name one and nothing tells them apart, nobody knows whose work it is. */
    const homes = new Map<string, { path: string; head: string }>()
    for (const [path, its] of claims) {
      const place = places.get(path)
      const owners = place ? ownersOf(its, place.branch) : []
      if (place && owners.length === 1) homes.set(owners[0]!.id, { path, head: place.head })
    }
    const home = homes.get(self.id)
    const others = near.flatMap((t) => (homes.has(t.id) ? [{ t, ...homes.get(t.id)! }] : []))
    if (!home || others.length === 0) return NONE

    const quiet = await next(quietly(folder))
    const { tips } = await next(defaultTips(folder))
    const beganAt = (head: string): Promise<string[]> => (tips.length === 0 ? Promise.resolve([]) : partOf(folder, [head, ...tips]))
    const points = await next(beganAt(home.head))
    const mine: Home = { ...home, points, quiet, files: await next(changedIn(home.path, points, quiet)) }
    if (mine.files.size === 0) return NONE

    const look: PairLook = { found: [], failed: [] }
    const sharing: Sharing[] = []
    for (const other of others) {
      try {
        const asThere = quiet.isEverywhere && !(await hasOwnSettings(other.path)) ? quiet : await next(quietly(other.path))
        const its = await next(beganAt(other.head))
        const files = await next(changedIn(other.path, its, asThere, mine.files, its.join() !== points.join()))
        const paths = [...files.keys()].filter((path) => mine.files.has(path))
        if (paths.length > 0) sharing.push({ ...other, points: its, quiet: asThere, files, paths })
      } catch (e) {
        if (e instanceof Over) throw e
        onError(e)
        look.failed.push(other.t.id)
      }
    }
    if (sharing.length === 0) return look
    const { hidden, unlike } = await next(readAttributes(mine.path, [...new Set(sharing.flatMap((s) => s.paths))], quiet))
    const comparison = openComparison({ objects: join(shared, 'objects'), kept, root })
    try {
      for (const one of sharing) {
        const files = await next(pairOf(folder, mine, one, hidden, unlike, comparison, next))
        if (files.length > 0) look.found.push({ ticketId: one.t.id, files })
      }
    } finally {
      await comparison.close()
    }
    return look
  }

  type Next = <T>(step: Promise<T>) => Promise<T>
  /** What of the files is a change of both, and whether it is on the same lines. A file of which nobody can say that stands there without a word. */
  async function pairOf(folder: string, mine: Home, one: Sharing, hidden: ReadonlySet<string>, unlike: ReadonlySet<string>, comparison: ReturnType<typeof openComparison>, next: Next): Promise<SharedFile[]> {
    const orElse = <T,>(value: T) => (e: unknown): T => {
      if (e instanceof Over) throw e
      onError(e)
      return value
    }
    // What goes through a filter looks changed when it was only touched. Once it is committed git has its id, and no filter is needed.
    let paths = one.paths.filter((path) => !hidden.has(path))
    const filtered = one.paths.filter((path) => hidden.has(path))
    if (filtered.length > 0) {
      const [ofMine, ofIts] = [await next(committedIn(mine.path, mine.points, filtered, mine.quiet).catch(() => new Set<string>())), await next(committedIn(one.path, one.points, filtered, one.quiet).catch(() => new Set<string>()))]
      paths = [...paths, ...filtered.filter((path) => ofMine.has(path) && ofIts.has(path))]
    }
    const parted = await sinceParted(folder, mine, one, paths, next).catch(orElse<{ base?: string; paths: string[] }>({ paths }))
    const { base } = parted
    const comparable = mine.quiet.hasOwnMerge || one.quiet.hasOwnMerge ? [] : parted.paths.filter((path) => !hidden.has(path) && !unlike.has(path) && !mine.files.get(path)?.isBinary && !one.files.get(path)?.isBinary).slice(0, MAX_COMPARED)
    const lines = base === undefined || comparable.length === 0 ? undefined : await next(compare(folder, mine, one, base, comparable, comparison, next).catch(orElse(undefined)))
    // One that was compared and is not among them, one of the two has as both had it.
    const files = lines ? parted.paths.filter((path) => lines.has(path) || !comparable.includes(path)) : parted.paths
    return files.map((path) => ({ path, ...(lines?.get(path) !== undefined && { lines: lines.get(path)! }) }))
  }

  /**
   * The commit where the two part, and of these files those that each has changed since. A branch that began on the other's branch has all of its
   * files, and has gone on in none of them by that. Without one such commit, or with several, there is no `base`.
   */
  async function sinceParted(folder: string, mine: Home, one: Home, shared: string[], next: Next): Promise<{ base?: string; paths: string[] }> {
    const [base, ...more] = await next(partOf(folder, [mine.head, one.head].sort()))
    if (base === undefined || more.length > 0) return { paths: shared }
    let paths = shared
    for (const side of [mine, one]) {
      // Where its own branch began, it has been compared with already.
      if (side.points.includes(base) || paths.length === 0) continue
      const its = await next(changedIn(side.path, [base], side.quiet, new Map(paths.map((path) => [path, { isNew: true, isBinary: false }]))))
      paths = paths.filter((path) => its.has(path))
    }
    return { base, paths }
  }

  async function compare(folder: string, mine: Home, one: Home, base: string, paths: string[], comparison: ReturnType<typeof openComparison>, next: Next): Promise<ReadonlyMap<string, Lines | undefined>> {
    /** Where a branch began, when that is after what both have. One that began on the other's branch has more in common with it than that. */
    const took = async ([point, ...others]: string[]): Promise<string | undefined> => {
      if (point === undefined || point === base) return undefined
      if (others.length > 0) throw new Error('A branch that began at several commits')
      return (await partOf(folder, [base, point])).includes(base) ? point : undefined
    }
    const sideOf = async ({ path, quiet, files, points }: Home): Promise<Side> => ({ folder: path, quiet, states: new Map([...files].map(([name, { state }]) => [name, state])), took: await next(took(points)) })
    return comparison.compare({ base, paths, one: await sideOf(mine), two: await sideOf(one) }, limitMs)
  }

  return async (self, all, isOver) => {
    try {
      return await read(self, all, isOver)
    } catch (e) {
      if (!(e instanceof Over)) onError(e)
      return undefined
    }
  }
}
