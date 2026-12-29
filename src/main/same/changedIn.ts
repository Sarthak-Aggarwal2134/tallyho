// Which files a ticket changes, asked while nobody has pressed anything. It is the list of the tab Changes (readChanges() in graph/changes.ts) without
// its lines, and with everything turned off that git would run for it: a plain `git diff` runs the filters of the repo, and that of Git LFS
// writes into it.
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { git, type GitError, type GitOptions } from '../git/git'
import { diffIn, inParts, LITERAL, NAMES_CAP, parseCounts, RAW } from '../graph/changes'
import { programsOff, type FileState } from '../testing/fingerprint'

const MAX_OUTPUT = 64 * 1024 * 1024
/** Where the app puts the folders of the tickets, inside the repo. */
const OTHER_TICKETS = ':(exclude,top).claude/worktrees'

export interface Quietly extends GitOptions {
  /** The filters that the config has a program for. What goes through one is not what lies in the folder. */
  filters: ReadonlySet<string>
  /** A merge of the user's goes by a program of his own for every file, so nobody can say what git would do. */
  hasOwnMerge: boolean
  /** They hold for every worktree of the repo, unless one has settings of its own. False when some go by the branch or by the worktree. */
  isEverywhere: boolean
}

/** The options for every git of a look in this folder. The names go by the environment, which carries any of them. */
export async function quietly(folder: string): Promise<Quietly> {
  const names = await git(folder, ['config', '--null', '--name-only', '--get-regexp', '^((filter|hook|includeif)\\.|merge\\.default$)']).catch((e: GitError) => {
    // Exits with 1 when there is none.
    if (e.exitCode === 1) return ''
    throw e
  })
  const all = names.split('\0').filter(Boolean)
  const off = [['core.hooksPath', '/dev/null'], ['core.fsmonitor', 'false'], ['core.untrackedCache', 'false'], ...programsOff(all)]
  const env = Object.fromEntries(off.flatMap(([name, value], i) => [[`GIT_CONFIG_KEY_${i}`, name], [`GIT_CONFIG_VALUE_${i}`, value]]))
  const filters = new Set(all.flatMap((name) => /^filter\.([\s\S]*)\.(?:clean|process)$/i.exec(name)?.[1] ?? []))
  // What goes by the branch or by the folder, in whatever pattern, can name another program for another worktree.
  const isEverywhere = !all.some((name) => /^includeif\.(?:onbranch|gitdir)/i.test(name))
  return { filters, isEverywhere, hasOwnMerge: all.includes('merge.default'), maxBuffer: MAX_OUTPUT, env: { ...env, GIT_CONFIG_COUNT: String(off.length), GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' } }
}

/** One file of a ticket. */
export interface ChangedFile {
  /** The ticket made it. */
  isNew: boolean
  /** git takes it for a file without lines. */
  isBinary: boolean
  /** As it is in the index, when the folder has the same: null for one that is not there. Undefined for one that lies in the folder otherwise. */
  state?: FileState | null
}
export type Changed = ReadonlyMap<string, ChangedFile>

const withPaths = async (folder: string, before: string[], paths: readonly string[], quiet: GitOptions, take: (out: string) => void): Promise<void> => {
  for (const some of inParts(paths, (path) => path.length + 1, NAMES_CAP)) take(await git(folder, [...before, '--', ...some], { ...quiet, env: { ...quiet.env, ...LITERAL.env } }))
}

/**
 * The files that differ from each of these commits, where the ticket's branch began, or that git does not know. Without a commit it is what is not
 * committed. `among`: only of these files of another ticket, which is one git for all of them. `isApart`: that one began at another commit, so that
 * a file which it only changed can be new here.
 */
export async function changedIn(folder: string, commits: readonly string[], quiet: GitOptions, among?: Changed, isApart = false): Promise<Map<string, ChangedFile>> {
  const lists: Array<Map<string, ChangedFile>> = []
  for (const commit of commits.length > 0 ? commits : ['HEAD']) {
    const list = new Map<string, ChangedFile>()
    for (const some of among ? inParts([...among.keys()], (path) => path.length + 1, NAMES_CAP) : [[]]) {
      const out = await diffIn(folder, ['--raw', '--numstat', '--no-abbrev', '--no-textconv', '--ignore-submodules=dirty', '-z', commit, '--', ...some], { ...quiet, env: { ...quiet.env, ...LITERAL.env } })
      const records = out.split('\0')
      const states = new Map<string, Pick<ChangedFile, 'isNew' | 'state'>>()
      let i = 0
      // First a line for each file with what became of it, and its name; then the counts, without those that were only touched.
      for (let raw = RAW.exec(records[i] ?? ''); raw; raw = RAW.exec(records[(i += 2)] ?? '')) {
        const [, , mode = '', , id = '', status] = raw
        states.set(records[i + 1]!, { isNew: status === 'A', ...(status === 'D' ? { state: null } : /[^0]/.test(id) && { state: { mode, id } }) })
      }
      for (const [path, { added }] of parseCounts(records.slice(i).join('\0'))) list.set(path, { ...(states.get(path) ?? { isNew: false }), isBinary: added === undefined })
    }
    lists.push(list)
  }
  const [first, ...others] = lists
  const files = new Map([...first!].filter(([path]) => others.every((list) => list.has(path))))
  const untracked = (out: string): void => {
    // One that ends so is a repo of its own in a folder, and no file.
    for (const path of out.split('\0')) if (path !== '' && !path.endsWith('/') && !files.has(path)) files.set(path, { isNew: true, isBinary: false })
  }
  const list = ['ls-files', '--others', '--exclude-standard', '-z']
  if (!among) untracked(await git(folder, [...list, '--', '.', OTHER_TICKETS], quiet))
  else {
    // Only a file that can be new there can be one here of which git does not know.
    const maybe: string[] = []
    for (const [path, { isNew }] of among) if ((isNew || isApart) && !files.has(path) && (await lstat(join(folder, path)).then(() => true, () => false))) maybe.push(path)
    await withPaths(folder, list, maybe, quiet, untracked)
  }
  return files
}

/** Of these files those that are committed, or in the index, otherwise than at each of these commits. Nothing in the folder is read, so no filter is needed. */
export async function committedIn(folder: string, commits: readonly string[], paths: readonly string[], quiet: GitOptions): Promise<Set<string>> {
  let found = new Set(paths)
  for (const commit of commits.length > 0 ? commits : ['HEAD']) {
    const its = new Set<string>()
    await withPaths(folder, ['diff', '--cached', '--no-ext-diff', '--no-renames', '--name-only', '-z', commit], [...found], quiet, (out) => out.split('\0').forEach((path) => its.add(path)))
    found = new Set([...found].filter((path) => its.has(path)))
  }
  return found
}

const triples = (out: string): Array<[path: string, name: string, value: string]> => {
  const said = out.split('\0')
  return Array.from({ length: Math.floor(said.length / 3) }, (_, i) => [said[i * 3]!, said[i * 3 + 1]!, said[i * 3 + 2]!])
}
const attributesOf = async (folder: string, names: string[], paths: readonly string[], quiet: GitOptions): Promise<Array<[path: string, name: string, value: string]>> =>
  paths.length === 0 ? [] : triples(await git(folder, ['check-attr', '-z', '--stdin', ...names], { ...quiet, input: paths.join('\0') + '\0' }))
/** `set` is git's own way, by lines. */
const isOwnMerge = (value: string): boolean => value !== 'unspecified' && value !== 'set'

/** Those that git merges by another way than by their lines, as with `merge=union`. */
export const mergedOtherwise = async (folder: string, paths: readonly string[], quiet: GitOptions): Promise<string[]> => (await attributesOf(folder, ['merge'], paths, quiet)).flatMap(([path, , value]) => (isOwnMerge(value) ? [path] : []))

/** Those whose line ends in the folder are others than git has: it would change them when they are committed. */
export async function oddLineEnds(folder: string, paths: readonly string[], quiet: GitOptions): Promise<string[]> {
  const odd: string[] = []
  await withPaths(folder, ['ls-files', '--eol', '-z'], paths, quiet, (out) => {
    // `i/lf    w/crlf  attr/text=auto \t<path>`
    for (const [, index, now, path] of out.matchAll(/i\/(\S*)\s+w\/(\S*)\s+attr\/[^\t]*\t([^\0]+)\0/g)) if (index !== now && [index, now].every((ends) => ['lf', 'crlf', 'mixed'].includes(ends!))) odd.push(path!)
  })
  return odd
}

/**
 * Files that lie otherwise in the folder than git has them. `hidden`: they go through a program, as with Git LFS, and none is run here, so nobody
 * can say whether they were changed since they were committed. `unlike`: git writes or merges them in its own way, so nobody can say which lines are the same.
 */
export async function readAttributes(folder: string, paths: readonly string[], quiet: Quietly): Promise<{ hidden: Set<string>; unlike: Set<string> }> {
  const [hidden, unlike] = [new Set<string>(), new Set<string>()]
  for (const [path, name, value] of await attributesOf(folder, ['filter', 'ident', 'working-tree-encoding', 'merge'], paths, quiet)) {
    if (value === 'unspecified' || value === 'unset') {
      // Without a merge at all, as for what counts as binary.
      if (name === 'merge' && value === 'unset') unlike.add(path)
      continue
    }
    if (name === 'filter' && quiet.filters.has(value)) hidden.add(path)
    if (name === 'ident' || name === 'working-tree-encoding' || (name === 'merge' && isOwnMerge(value))) unlike.add(path)
  }
  return { hidden, unlike }
}
