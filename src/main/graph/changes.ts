// What the ticket changed, as line ranges in the files as the graph saw them (old-side lines): the
// diff against the commit that the graph is of, when the worktree contains it; else against
// the merge-base of that commit and the worktree, or with the default branch (flagged approximate).
// Committed plus uncommitted, plus untracked files as whole-file changes. Files that only teammates
// changed, in commits of the default branch, are left out.
import type { BigIntStats } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import { join } from 'node:path'
import type { ChangedFile } from '@shared/changeImpact'
import type { ChangedRange } from '@shared/codeGraph'
import { git, GitError, type GitOptions } from '../git/git'
import { defaultBranch } from '../git/worktrees'
import { declaredIn, goesOn, isNested, isNote, isSilent, partOf, type Part } from './hunkLines'

export type { ChangedRange }

/** A file that is entirely new or gone: every line counts. */
export const WHOLE_FILE_END = Number.MAX_SAFE_INTEGER

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+\d+(?:,\d+)? @@/

const stripPrefix = (path: string, prefix: 'a/' | 'b/'): string => {
  const bare = path.split('\t')[0] ?? path
  return bare.startsWith(prefix) ? bare.slice(prefix.length) : bare
}

/** What the lines on one side of a hunk say, from the first one on. What stands below a line and further in than it belongs to it. */
interface Side {
  /** The first line that belongs to what stands above the hunk; the first one step in; and the first at the left edge. */
  deep?: number
  inside?: number
  edge?: number
  /** While all that is deep are functions, how far in they stand: methods of a class inside a class, or functions in a function. */
  nested?: number | undefined
  /** Of the lines one step in, the one that says most. */
  part?: Part
  /** At the left edge stands something else than a new function or class. */
  isOther?: true
  /** The methods, functions and classes of which the first line is here. */
  names?: string[]
}
const SAYS: readonly Part[] = ['note', 'method', 'unclear', 'own']

/** How far in the text of a line of a diff stands, in characters; undefined for an empty line. A loop, as there can be millions of them. */
function indentOf(line: string): number | undefined {
  for (let i = 1; i < line.length; i++) {
    const c = line.charCodeAt(i)
    if (c !== 32 && c !== 9 && c !== 13) return i - 1
  }
  return undefined
}

/** `step`: how far in one step is in this file, in characters. */
function readLine(side: Side, line: string, at: number, file: string, step: number | undefined): void {
  const indent = indentOf(line)
  if (indent === undefined) return
  if (indent > 0) {
    // Most lines of a long hunk say nothing new.
    if (side.edge !== undefined) return
    if (indent !== step && (side.deep ?? side.inside) !== undefined && (side.nested === undefined || indent > side.nested)) return
  }
  const text = line.slice(1 + indent)
  if (isSilent(text, indent)) return
  if ((indent > 0 && indent !== step) || goesOn(text, indent, file)) {
    if (side.inside !== undefined || side.edge !== undefined) return
    const isFirst = side.deep === undefined
    side.deep ??= at
    if (isNested(text, file) || isNote(text)) {
      if (isFirst) side.nested = indent
    } else side.nested = undefined
  } else if (indent > 0) {
    side.inside ??= at
    const { part, name } = partOf(text, file)
    if (name !== undefined) (side.names ??= []).push(name)
    if (side.part === undefined || SAYS.indexOf(part) > SAYS.indexOf(side.part)) side.part = part
  } else {
    side.edge ??= at
    const name = declaredIn(text, file)
    if (name !== undefined) (side.names ??= []).push(name)
    else if (!isNote(text)) side.isOther = true
  }
}

/** One step in: with what stands there, unless it is a field or a constructor. A note without what it stands above could be of either. */
const insideOf = ({ part }: Side): Pick<ChangedRange, 'level' | 'holds'> => ({ level: 1, ...(part !== 'own' && { holds: part === 'method' ? part : 'unclear' }) })

/**
 * One hunk as the ranges that it touches: git makes a single one of a changed function and a new one below it. The lines that are gone
 * say most, as the graph knows them. Of the new ones only what these do not say already.
 */
function rangesOf(file: string, start: number, count: number, was: Side, is: Side): ChangedRange[] {
  const above = Math.max(1, count === 0 ? start : start - 1)
  const end = count === 0 ? above : start + count - 1
  const out: ChangedRange[] = []
  const names = was.names && { names: was.names }
  const added = (at: number, rest: Partial<ChangedRange>): void => void out.push({ file, start: at, end: at, isInsert: true, ...rest })

  if (was.deep !== undefined) out.push({ file, start: was.deep, end: (was.inside ?? was.edge ?? end + 1) - 1 })
  else if (is.deep !== undefined) added(above, is.nested !== undefined ? { holds: 'method' } : {})
  if (was.inside !== undefined) out.push({ file, start: was.inside, end: (was.edge ?? end + 1) - 1, ...insideOf(was), ...names })
  if (is.inside !== undefined && (was.inside === undefined || (is.part === 'own' && was.part !== 'own'))) added(above, insideOf(is))
  if (was.edge !== undefined) out.push({ file, start: was.edge, end, level: 0, ...names })
  // Nobody relies on a new function yet. Alone it is all that there is to say.
  else if (is.edge !== undefined && (is.isOther || out.length === 0)) added(end, { level: 0 })

  // Empty lines, comments and brackets alone.
  if (out.length === 0) out.push({ file, start: Math.max(1, start), end, ...(count === 0 && { isInsert: true }) })
  return out
}

/**
 * Parses `git diff -U0 --no-renames` output into old-side ranges, the lines the graph knows. A pure
 * insertion (no old lines) anchors to the old line before it, so the enclosing function is hit.
 */
export function parseDiff(diff: string, steps?: ReadonlyMap<string, number | undefined>): ChangedRange[] {
  const out: ChangedRange[] = []
  let inHeader = false
  let oldFile = ''
  let file: string | null = null
  let step: number | undefined
  let hunk: { start: number; count: number; was: Side; is: Side } | undefined
  let at = 0 // the old line that comes next in the hunk
  const close = (): void => {
    if (hunk && file !== null) for (const r of rangesOf(file, hunk.start, hunk.count, hunk.was, hunk.is)) out.push(r)
    hunk = undefined
  }
  for (const line of diff.split('\n')) {
    // In a hunk first: these are nearly all of the lines.
    if (hunk && file !== null && (line[0] === '-' || line[0] === '+')) {
      if (line[0] === '-') readLine(hunk.was, line, at++, file, step)
      else readLine(hunk.is, line, 0, file, step)
    } else if (line.startsWith('diff --git ')) {
      close()
      inHeader = true
      oldFile = ''
      file = null
    } else if (inHeader && line.startsWith('--- ')) {
      oldFile = line.slice(4) === '/dev/null' ? '' : stripPrefix(line.slice(4), 'a/')
    } else if (inHeader && line.startsWith('+++ ')) {
      if (line.slice(4) === '/dev/null') {
        if (oldFile) out.push({ file: oldFile, start: 1, end: WHOLE_FILE_END })
        file = null
      } else file = stripPrefix(line.slice(4), 'b/')
      step = file === null ? undefined : steps?.get(file)
    } else if (line.startsWith('@@')) {
      close()
      inHeader = false
      const m = HUNK.exec(line)
      if (!m || file === null) continue
      hunk = { start: Number(m[1]), count: m[2] === undefined ? 1 : Number(m[2]), was: {}, is: {} }
      at = hunk.start
    }
  }
  close()
  return out
}

/** Enough of a file to see how it is indented. */
const INDENT_BYTES = 32 * 1024
/** How far in one step is in this file: the least that any line of it has. One space alone is the body of a comment. */
async function stepIn(path: string): Promise<number | undefined> {
  const text = (await headOf(path, INDENT_BYTES))?.toString('utf8') ?? ''
  let least: number | undefined
  for (const [, white = ''] of text.matchAll(/^([ \t]+)[^\s*]/gm)) if (white !== ' ' && (least === undefined || white.length < least)) least = white.length
  return least
}

/** Where the ticket's own work starts: the commits it shares with its default branch. */
interface BranchPoint {
  /** The default branch's name; absent without one. */
  branch?: string
  /** Empty without a default branch or shared history. More than one after merging main and origin/main that had each moved on. */
  commits: string[]
}

/**
 * The best common ancestors of HEAD and the default branch, here and on origin taken together: main here is often behind the
 * origin/main that was merged or branched from. One call for both, not one each: next to a newer ancestor, an older one
 * would hide a ticket's undo of what teammates changed in between.
 */
async function branchPointOf(worktree: string): Promise<BranchPoint> {
  const { branch, tips } = await defaultTips(worktree)
  return { ...(branch !== undefined && { branch }), commits: tips.length === 0 ? [] : await sharedCommits(worktree, ['HEAD', ...tips]) }
}

/** The default branch and where it stands, here and on origin, as far as each is there. */
export async function defaultTips(worktree: string): Promise<{ branch?: string; tips: string[] }> {
  const branch = await defaultBranch(worktree).catch(() => undefined)
  if (branch === undefined) return { tips: [] }
  // Full names, as a local branch may be called origin/main.
  const wanted = [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]
  const refs = (await git(worktree, ['for-each-ref', '--format=%(objectname) %(refname)', ...wanted])).split('\n').map((line) => line.split(' '))
  return { branch, tips: refs.flatMap(([commit, name]) => (commit && name && wanted.includes(name) ? [commit] : [])) }
}

/** The best common ancestors of the first commit and the others taken together. Empty when they share no history. */
export const sharedCommits = (worktree: string, commits: string[]): Promise<string[]> =>
  git(worktree, ['merge-base', '--all', ...commits]).then((out) => out.split('\n').filter(Boolean), () => [])

const SHA = /^[0-9a-f]{7,64}$/i

/** Whether the ticket's branch has this commit in it. Undefined when git cannot say. */
export const hasCommit = (worktree: string, commit: string): Promise<boolean | undefined> =>
  git(worktree, ['merge-base', '--is-ancestor', commit, 'HEAD']).then(() => true, (e: unknown) => (e instanceof GitError && e.exitCode === 1 ? false : undefined))

/**
 * Where the ticket's diff starts. The graph's own commit, if the worktree's history contains it. A graph rebuilt on a main
 * that has moved on is not an ancestor: diffing from it would show main's newer commits, in reverse, as the ticket's, so
 * the diff starts at the merge-base of the two instead (I10), roughly in the graph's coordinates.
 */
async function diffBase(worktree: string, builtAtCommit: string | undefined, branchPoint: Promise<BranchPoint>): Promise<{ base: string; approximate: boolean }> {
  // Any one of the branch points will do as a start. Without one: uncommitted changes only.
  const fallback = async (): Promise<string> => (await branchPoint).commits[0] ?? 'HEAD'
  const ok = (args: string[]): Promise<boolean> => git(worktree, args).then(() => true, () => false)
  if (builtAtCommit === undefined || !SHA.test(builtAtCommit) || !(await ok(['cat-file', '-e', `${builtAtCommit}^{commit}`]))) {
    return { base: await fallback(), approximate: true }
  }
  if (await hasCommit(worktree, builtAtCommit)) return { base: builtAtCommit, approximate: false }
  const shared = (await git(worktree, ['merge-base', builtAtCommit, 'HEAD']).catch(() => '')).trim()
  return { base: shared || (await fallback()), approximate: true }
}

/**
 * `git diff` in the ticket's worktree. autoRefreshIndex: with it, git diff locks and rewrites the index after a file was
 * only touched, and a commit made here at that moment fails. GIT_OPTIONAL_LOCKS does not stop it.
 */
export const diffIn = (worktree: string, args: string[], o?: GitOptions): Promise<string> =>
  git(worktree, ['-c', 'core.quotepath=false', '-c', 'diff.autoRefreshIndex=false', 'diff', '--no-color', '--no-ext-diff', '--no-renames', ...args], o)

/** What is known of a file as it was at a commit against what it is now. */
interface Facts {
  /** Null when it is the same, and only was touched. */
  lines?: Pick<ChangedFile, 'added' | 'removed'> | null
  ranges?: ChangedRange[]
}
/** By file and by what it was and is, so it is never out of date: a file that is edited gets another name. The one asked for last is last. */
export type Known = Map<string, Facts>
const MAX_KNOWN = 20_000
const KNOWN: Known = new Map()

/** A file that is not the same as at a commit, by git's word. */
interface Differs {
  path: string
  state: ChangedFile['state']
  facts: Facts
}

/** `:<mode> <mode> <sha> <sha> <status>`; the path is the next record. */
export const RAW = /^:(\d+) (\d+) (\S+) (\S+) ([A-Z])\d*$/
const STATES: Record<string, ChangedFile['state']> = { A: 'new', D: 'deleted' }

const stampOf = ({ size, mtimeNs, ctimeNs, ino }: BigIntStats): string => [size, mtimeNs, ctimeNs, ino].join(' ')
const statOf = (worktree: string, path: string): Promise<BigIntStats | undefined> => lstat(join(worktree, path), { bigint: true }).catch(() => undefined)

function factsOf(known: Known, key: string): Facts {
  const facts = known.get(key) ?? {}
  known.delete(key)
  known.set(key, facts)
  if (known.size > MAX_KNOWN) for (const oldest of [...known.keys()].slice(0, known.size - MAX_KNOWN)) known.delete(oldest)
  return facts
}

/**
 * The files that differ between a commit and the working tree, or were only touched. It reads none of them: git compares their names
 * and times with its index, and that takes as long for 400 large files as for small ones.
 */
async function differing(worktree: string, commit: string, known: Known): Promise<Map<string, Differs>> {
  const records = (await diffIn(worktree, ['--raw', '--no-abbrev', '-z', commit, '--'])).split('\0')
  const found: Array<Promise<Differs>> = []
  for (let i = 0; i + 1 < records.length; i += 2) {
    const [, modeWas = '', modeIs = '', was = '', is = '', status = ''] = RAW.exec(records[i]!) ?? []
    const path = records[i + 1]!
    // Of a file that is not in the index as it is, git gives no name. Its time is taken before it is read.
    const now = status === 'D' ? Promise.resolve('gone') : /[^0]/.test(is) ? Promise.resolve(is) : statOf(worktree, path).then((s) => `${worktree} ${s ? stampOf(s) : 'gone'}`)
    found.push(now.then((stamp) => ({ path, state: STATES[status] ?? 'changed', facts: factsOf(known, [path, modeWas, was, modeIs, stamp].join('\0')) })))
  }
  return new Map((await Promise.all(found)).map((f) => [f.path, f]))
}

/** What `git diff --numstat -z` says of each file: "<added>\t<deleted>\t<path>", with "-" for a binary one. */
export function parseCounts(out: string): Map<string, Pick<ChangedFile, 'added' | 'removed'>> {
  const counts = new Map<string, Pick<ChangedFile, 'added' | 'removed'>>()
  for (const record of out.split('\0')) {
    const [added, removed, ...name] = record.split('\t')
    if (added !== undefined && removed !== undefined && name.length > 0) counts.set(name.join('\t'), added === '-' ? {} : { added: Number(added), removed: Number(removed) })
  }
  return counts
}

/** Of these files only: a name is no pattern. */
export const LITERAL: GitOptions = { env: { GIT_LITERAL_PATHSPECS: '1' } }

/** Leaves those that differ in more than their time, with their lines counted. Only what is not known yet is compared. */
async function counted(worktree: string, commit: string, files: Iterable<Differs>): Promise<Map<string, Differs>> {
  const all = [...files]
  for (const some of inParts(all.filter((f) => f.facts.lines === undefined), (f) => f.path.length + 1, NAMES_CAP)) {
    const counts = parseCounts(await diffIn(worktree, ['--numstat', '-z', commit, '--', ...some.map((f) => f.path)], LITERAL))
    for (const { path, facts } of some) facts.lines = counts.get(path) ?? null
  }
  return new Map(all.filter((f) => f.facts.lines !== null).map((f) => [f.path, f]))
}

/** The same in order, in lists that weigh no more than `cap` each, unless a single one does. */
export function inParts<T>(list: readonly T[], weigh: (it: T) => number, cap: number): T[][] {
  const parts: T[][] = []
  let weight = Infinity
  for (const it of list) {
    weight += weigh(it)
    if (weight > cap) {
      parts.push([])
      weight = weigh(it)
    }
    parts.at(-1)!.push(it)
  }
  return parts
}

/**
 * The files that differ between `to` and its merge-base with `from`: with a graph older than the branch point, what
 * teammates merged since the graph; with a graph built on the ticket's own branch, nothing. Null when the two share no history.
 */
const filesMergedSince = (worktree: string, from: string, to: string): Promise<Set<string> | null> =>
  diffIn(worktree, ['--name-only', '-z', `${from}...${to}`, '--']).then((out) => new Set(out.split('\0').filter(Boolean)), () => null)

/** The most names for one command, in characters: far below what a Mac or Linux takes. */
export const NAMES_CAP = 100_000

/** So many changed lines are asked for at once, which is less than git() takes unless they are long. */
const LINES_CAP = 100_000

/**
 * What changed in these files since `base`. Only these are asked for: with a graph some hundred commits old, everything since then is
 * more than git() takes. A file whose own change is still more than that, as a generated one, counts as a whole.
 */
async function rangesIn(worktree: string, base: string, files: readonly Differs[]): Promise<ChangedRange[]> {
  const ask = async (some: readonly Differs[]): Promise<void> => {
    let diff: string
    try {
      // What parseDiff reads, whatever diff.noprefix, diff.mnemonicPrefix and diff.interHunkContext say.
      diff = await diffIn(worktree, ['-U0', '--inter-hunk-context=0', '--src-prefix=a/', '--dst-prefix=b/', base, '--', ...some.map((f) => f.path)], LITERAL)
    } catch (e) {
      if (!(e instanceof GitError) || !e.isTooLong) throw e
      const half = Math.ceil(some.length / 2)
      if (some.length > 1) await Promise.all([ask(some.slice(0, half)), ask(some.slice(half))])
      else some[0]!.facts.ranges = [{ file: some[0]!.path, start: 1, end: WHOLE_FILE_END }]
      return
    }
    // Of a new file the graph knows no line, so nobody asks how far in one stands.
    const steps = new Map(await Promise.all(some.filter((f) => f.state !== 'new').map(async ({ path }) => [path, await stepIn(join(worktree, path))] as const)))
    const found = new Map<string, ChangedRange[]>()
    for (const range of parseDiff(diff, steps)) {
      const list = found.get(range.file)
      if (list) list.push(range)
      else found.set(range.file, [range])
    }
    // git puts quotes around a name with a tab or a quote in it, and no graph knows such a one.
    for (const { path, facts } of some) facts.ranges = found.get(path) ?? []
  }
  const linesOf = ({ facts: { lines } }: Differs): number => (lines?.added ?? 0) + (lines?.removed ?? 0) + 1
  const parts = inParts(files.filter((f) => f.facts.ranges === undefined), (f) => Math.max(linesOf(f) / LINES_CAP, (f.path.length + 1) / NAMES_CAP), 1)
  // A few at a time, so that a large change leaves the Mac some room.
  await Promise.all(Array.from({ length: 3 }, async () => {
    for (let part = parts.shift(); part; part = parts.shift()) await ask(part)
  }))
  return files.flatMap((f) => f.facts.ranges ?? [])
}

export interface TicketChanges {
  /** Changed old-side ranges. */
  ranges: ChangedRange[]
  /** The ranges are only approximately in the graph's coordinates, or some of the ticket's changes may be missing from them. */
  approximate: boolean
  /** Nothing of the ticket's own: no file differs from this, its default branch. */
  sameAs?: string
}

/**
 * What the ticket changed. The diff starts at the graph's commit, so it also holds what teammates merged between that commit
 * and the ticket's branch point. A file is the ticket's only when it differs from the branch point too (from each, when there
 * are several), or is untracked. The result is approximate when teammates changed such a file as well: its lines mix both, or,
 * where the ticket undid their change, there is no difference from the graph to show.
 */
export async function resolveChanges(worktree: string, builtAtCommit?: string): Promise<TicketChanges> {
  const { ranges, approximate, sameAs } = await readChanges(worktree, { hasGraph: true, builtAtCommit }, KNOWN)
  return { ranges, approximate, ...(sameAs !== undefined && { sameAs }) }
}

/** `files`: each file of the ticket, by path, as compared with `since`, its branch point. */
async function readChanges(worktree: string, { hasGraph, builtAtCommit }: { hasGraph: boolean; builtAtCommit?: string | undefined }, known: Known): Promise<DescribedChanges> {
  const branchPoint = branchPointOf(worktree)
  const [{ base, approximate }, { branch, commits }] = await Promise.all([diffBase(worktree, builtAtCommit, branchPoint), branchPoint])
  const [first] = commits
  // Without a branch point, all that differs from the graph is the ticket's.
  const [start, ...others] = first === undefined ? [base] : commits
  const changedSince = async (commit: string): Promise<Map<string, Differs>> => counted(worktree, commit, (await differing(worktree, commit, known)).values())
  const [untracked, sinceStart, sinceOthers, sinceBase, mergedFiles] = await Promise.all([
    git(worktree, ['ls-files', '--others', '--exclude-standard', '-z']),
    changedSince(start!),
    Promise.all(others.map(changedSince)),
    hasGraph && base !== start ? differing(worktree, base, known) : undefined,
    first !== undefined && !approximate ? filesMergedSince(worktree, base, first) : undefined
  ])
  const newFiles = untracked.split('\0').filter(Boolean)
  const own = [...sinceStart.values()].filter(({ path }) => sinceOthers.every((files) => files.has(path)))
  const alsoTeammates = commits.length > 1 || mergedFiles === null || own.some(({ path }) => mergedFiles?.has(path))
  const nothing = first !== undefined && own.length === 0 && newFiles.length === 0
  // One that git was told to forget, and that is still there, is in both lists: git calls it deleted, and it is not.
  const files = new Map(own.map(({ path, state, facts }): [string, ChangedFile] => [path, { path, state, ...facts.lines }]))
  for (const path of newFiles) files.set(path, { path, state: files.has(path) ? 'changed' : 'new', untracked: true })
  // One that is the same as at the graph's commit has no lines to show there.
  const compared = own.flatMap((f) => (sinceBase ? (sinceBase.get(f.path) ?? []) : f))
  return {
    ranges: hasGraph ? [...(await rangesIn(worktree, base, compared)), ...newFiles.map((file) => ({ file, start: 1, end: WHOLE_FILE_END }))] : [],
    approximate: approximate || alsoTeammates,
    ...(nothing && branch !== undefined ? { sameAs: branch } : {}),
    files: [...files.values()].sort((a, b) => (a.path < b.path ? -1 : 1)),
    since: start!
  }
}

/** Of untracked files git counts no lines, so the app does: in so many of them, and in none that is larger. */
const MAX_COUNTED = 500
const MAX_COUNTED_BYTES = 1024 * 1024

/** The first bytes of a file; undefined for one that cannot be read, and for what is no file: a link could lead anywhere, and a pipe would never end. */
export async function headOf(path: string, bytes: number): Promise<Buffer | undefined> {
  const info = await lstat(path).catch(() => undefined)
  const file = info?.isFile() ? await open(path, 'r').catch(() => undefined) : undefined
  if (!info || !file) return undefined
  const size = Math.min(bytes, info.size)
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(size), 0, size, 0)
    return buffer.subarray(0, bytesRead)
  } catch {
    return undefined
  } finally {
    await file.close()
  }
}

/** How many lines a new file has, as git would count them; none for a binary or large one. */
async function linesIn(worktree: string, path: string, known: Known): Promise<Pick<ChangedFile, 'added' | 'removed'>> {
  const info = await statOf(worktree, path)
  if (!info || info.size > MAX_COUNTED_BYTES) return {}
  const facts = factsOf(known, [path, 'untracked', worktree, stampOf(info)].join('\0'))
  if (facts.lines) return facts.lines
  const text = await headOf(join(worktree, path), MAX_COUNTED_BYTES)
  if (!text || text.includes(0)) return (facts.lines = {})
  let lines = 0
  for (let at = text.indexOf(10); at >= 0; at = text.indexOf(10, at + 1)) lines++
  return (facts.lines = { added: lines + (text.length > 0 && text[text.length - 1] !== 10 ? 1 : 0), removed: 0 })
}

export interface DescribedChanges extends TicketChanges {
  files: ChangedFile[]
  /** The commit that each file's lines are counted against. */
  since: string
}

/**
 * As `resolveChanges()`, with each file: what became of it, its lines, and whether it is committed. Without a graph no lines are asked for.
 * What did not change since the last time is not read again (`known`).
 */
export async function describeChanges(worktree: string, o: { hasGraph: boolean; builtAtCommit?: string }, known: Known = KNOWN): Promise<DescribedChanges> {
  const [changes, sinceHead] = await Promise.all([readChanges(worktree, o, known), differing(worktree, 'HEAD', known)])
  // Most of them are the same as against the branch point, so their lines are known by now.
  const uncommitted = await counted(worktree, 'HEAD', sinceHead.values())
  let asked = 0
  const files: ChangedFile[] = []
  for (const file of changes.files) {
    if (!file.untracked) files.push(uncommitted.has(file.path) ? { ...file, uncommitted: true } : file)
    else files.push({ ...file, uncommitted: true, ...(file.state === 'new' && asked++ < MAX_COUNTED && (await linesIn(worktree, file.path, known))) })
  }
  return { ...changes, files }
}

/**
 * Of files that git calls new and deleted: those that are one file with another name, the new name to the old one. The list has both, as
 * the Graph tab does. A new file that git was not told of is never among them.
 */
export async function renamedIn(worktree: string, since: string, files: readonly ChangedFile[]): Promise<Map<string, string>> {
  const found = new Map<string, string>()
  const names = files.filter((f) => !f.untracked && f.state !== 'changed').map((f) => f.path)
  if (!files.some((f) => f.state === 'new' && !f.untracked) || !files.some((f) => f.state === 'deleted')) return found
  if (names.reduce((sum, name) => sum + name.length + 1, 0) > NAMES_CAP) return found
  const records = (await diffIn(worktree, ['-M', '-l400', '--diff-filter=R', '--name-status', '-z', since, '--', ...names], LITERAL)).split('\0')
  for (let i = 0; i + 2 < records.length; i += 3) found.set(records[i + 2]!, records[i + 1]!)
  return found
}
