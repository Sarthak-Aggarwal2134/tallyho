// The change of a ticket as Claude gets it for a board, or for "What people get": the files and lines of the Changes tab, from the branch point to the folder as it is,
// committed or not. What is too much goes file by file, and Claude is told which.
import { isTestFile } from '@shared/changeImpact'
import type { DiffBody, DiffFile } from '@shared/diff'
import { showUnseen, showUnseenName, signOf } from '@shared/sanitize'
import { ticketBody } from '../diff/ticketLines'
import { describeChanges, renamedIn, type DescribedChanges } from '../graph/changes'
import type { ChangeLook } from './steps'

export interface ToldFile {
  diff: string
  missing: Array<{ path: string; lines?: number }>
}

/** Some 40,000 tokens: with what Claude reads besides, that leaves room in every model. And no more files than git can read in a few seconds. */
const MOST = { chars: 150_000, files: 200 }
/** So many gits at once. */
const AT_ONCE = 4

/** Written by a program: nobody would draw it. */
const GENERATED = /(^|\/)(package-lock\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|go\.sum|[^/]+\.(lock|lockb|snap|map|min\.js|min\.css))$/i
export const isGenerated = (path: string): boolean => GENERATED.test(path)
const GENERATED_RANK = 2
const rankOf = (path: string): number => (isGenerated(path) ? GENERATED_RANK : isTestFile(path) ? 1 : 0)
const sizeOf = ({ added, removed }: DiffFile): number => (added === undefined ? Infinity : added + (removed ?? 0))

/** Names and lines of others: what nobody sees has a sign, and none of them can break a line, or leave the backticks that it stands in. */
const inBackticks = (s: string): string => s.replace(/`/g, signOf(0x60))
export const pathOf = (path: string): string => inBackticks(showUnseenName(path))
const nameOf = (path: string): string => `\`${pathOf(path)}\``
const lineOf = (line: string): string => showUnseen(line.replace(/\r/g, ''))
/** The line of code that a part stands under, which has no mark in front of it. */
const headingOf = (head: string): string => (head === '' ? '' : ` \`${inBackticks(lineOf(head))}\``)

function told({ path, state, was }: DiffFile, body: DiffBody): string | undefined {
  const head = (more = ''): string => `=== ${nameOf(path)} (${was === undefined ? state : `renamed, was ${nameOf(was)}`}${more})`
  switch (body.is) {
    case 'lines':
      return [head(), ...body.hunks.flatMap((h) => [`@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@${headingOf(h.head)}`, ...h.lines.map(lineOf)])].join('\n')
    case 'binary':
      return head(', no text')
    case 'nothing':
      return head(body.why === 'empty' ? ', empty' : ', the same lines')
    default:
      return undefined
  }
}

/**
 * The code first, then the tests, and of each the small ones first, so that most of the files are there. What a program wrote comes last, and
 * not at all once another file had no room.
 */
export async function tellFiles(files: readonly DiffFile[], read: (f: DiffFile) => Promise<DiffBody>, most = MOST): Promise<ToldFile> {
  const all = files.filter((f) => f.isNow === undefined)
  const waiting = all.toSorted((a, b) => rankOf(a.path) - rankOf(b.path) || (sizeOf(a) < sizeOf(b) ? -1 : sizeOf(a) > sizeOf(b) ? 1 : 0)).slice(0, most.files)
  const texts = new Map<string, string>()
  // The line break between two is counted with the second.
  let left = most.chars + 1
  /** So many changed lines had no room. */
  let noRoom = Infinity
  const mayCome = (f: DiffFile): boolean => noRoom === Infinity || (sizeOf(f) < noRoom && rankOf(f.path) < GENERATED_RANK)
  while (waiting.length > 0) {
    const some = waiting.splice(0, AT_ONCE).filter(mayCome)
    const bodies = await Promise.all(some.map((f) => read(f).then((body) => told(f, body), () => undefined)))
    for (const [i, text] of bodies.entries()) {
      const file = some[i]!
      if (text === undefined || !mayCome(file)) continue
      if (text.length + 1 > left) noRoom = Math.min(noRoom, sizeOf(file))
      else {
        left -= text.length + 1
        texts.set(file.path, text)
      }
    }
  }
  return {
    diff: all.flatMap((f) => texts.get(f.path) ?? []).join('\n'),
    missing: all.filter((f) => !texts.has(f.path)).map((f) => ({ path: pathOf(f.path), ...(f.added !== undefined && { lines: sizeOf(f) }) }))
  }
}

export type TicketChange = Pick<DescribedChanges, 'files' | 'since' | 'sameAs'>
export const listChange = (worktree: string): Promise<TicketChange> => describeChanges(worktree, { hasGraph: false })

export async function tellChange(worktree: string, { files, since }: TicketChange): Promise<ToldFile> {
  // Without it they are a new file and a deleted one.
  const was = await renamedIn(worktree, since, files).catch(() => new Map<string, string>())
  const nowOf = new Map([...was].map(([now, before]) => [before, now]))
  const named = files.map((f): DiffFile => ({ ...f, ...(was.has(f.path) && { was: was.get(f.path)! }), ...(f.state === 'deleted' && nowOf.has(f.path) && { isNow: nowOf.get(f.path)! }) }))
  return tellFiles(named, (f) => ticketBody(worktree, since, f, false))
}

/** What git says of the files of this change, for the steps of a path. Each is read once. */
export function changedLinesOf(worktree: string, { files, since }: TicketChange): ChangeLook {
  let names: Promise<Map<string, string> | undefined> | undefined
  const known = new Map<string, ReturnType<ChangeLook['of']>>()
  const read = async (path: string): ReturnType<ChangeLook['of']> => {
    const file = files.find((f) => f.path === path)
    if (!file) return []
    if (file.state === 'new') {
      // git tells one that only has another name as a new one.
      const was = await (names ??= renamedIn(worktree, since, files).catch(() => undefined))
      if (!was) return 'unknown'
      if (!was.has(path)) return 'new'
      return hunksOf({ ...file, was: was.get(path)! })
    }
    return hunksOf(file)
  }
  const hunksOf = async (file: DiffFile): ReturnType<ChangeLook['of']> => {
    const body = await ticketBody(worktree, since, file, true).catch(() => undefined)
    return body?.is === 'lines' ? body.hunks : body?.is === 'nothing' ? [] : 'unknown'
  }
  const of = (path: string): ReturnType<ChangeLook['of']> => {
    const its = known.get(path) ?? read(path)
    known.set(path, its)
    return its
  }
  let went: Promise<ReadonlySet<string>> | undefined
  const readGone = async (): Promise<ReadonlySet<string>> => {
    const lines = new Set<string>()
    const waiting = files.filter((f) => f.state !== 'new' && rankOf(f.path) < GENERATED_RANK).slice(0, MOST.files)
    while (waiting.length > 0)
      for (const hunks of await Promise.all(waiting.splice(0, AT_ONCE).map((f) => of(f.path)))) if (typeof hunks !== 'string') for (const h of hunks) for (const l of h.lines) if (l[0] === '-') lines.add(l.slice(1).trim())
    return lines
  }
  return { of, gone: () => (went ??= readGone()) }
}

/** So many files are named to Claude. */
const MAX_NAMED = 100
/** What of the change had no room, for Claude. */
export function missed(missing: ToldFile['missing']): string {
  if (missing.length === 0) return ''
  const [names, more] = [missing.slice(0, MAX_NAMED).map((m) => `- \`${m.path}\`${m.lines === undefined ? '' : ` (${m.lines} changed lines)`}`), missing.length - MAX_NAMED]
  return `${missing.length} files of the change are missing below, as there is no room for them:\n${names.join('\n')}${more > 0 ? `\n- and ${more} more` : ''}\n\n`
}
