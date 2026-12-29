// What the story of a board shows beside Claude's words. Pure: lines of git, values of the board, and what the app knows of the tests and of the pull
// request go in, and what stands there comes out. Where the app does not know something for certain it says less, never more.
import { hasChanged, type BoardService, type BoardStory, type BoardValue, type StoryBox, type StoryChip, type StoryColumn } from '@shared/board'
import { isTestFile } from '@shared/changeImpact'
import type { DiffFile, DiffHunk } from '@shared/diff'
import { linePrint } from '@shared/linePrint'
import { plainText, showUnseen } from '@shared/sanitize'
import type { OwnPull } from '@shared/saw'
import type { TestsNow } from '@shared/testing/judge'
import { commentReader } from './comments'

/** A sentence in three: what stands before its key words, these, and what stands behind them. */
export function partsOf(text: string, key: string | undefined): [string, string, string] {
  const at = key === undefined || key === '' ? -1 : text.indexOf(key)
  return at < 0 ? [text, '', ''] : [text.slice(0, at), key!, text.slice(at + key!.length)]
}

export interface CodeRow {
  sign: '+' | '-'
  /** Its number in the file as it is now. A line that is gone has none. */
  at?: number
  /** Of one that is gone: the line that it stood behind. */
  behind?: number
  text: string
  /** What it does, in plain words. */
  says?: string
}
/** Lines that stand together, or how many changed lines are left out here: 0 where only lines that did not change stand between two parts. */
export type CodePart = { rows: CodeRow[] } | { hidden: number }

/** With more changed lines than this, only those around the explained ones are shown. */
const MANY = 18
/** So many lines before and behind an explained one. */
const AROUND = { before: 1, behind: 2 }
/** Words at a line that did not change belong to the next one that did, so far away at most. */
const NEAR = 3

interface Run {
  rows: CodeRow[]
  /** Those that are only a comment, or an empty line below one. */
  quiet: Set<number>
}
/** The runs of changed lines, by where they stand. */
function runsOf(hunks: readonly DiffHunk[], file: string): Run[] {
  const runs: Run[] = []
  for (const h of hunks) {
    // What went and what came are two texts, and each has the lines between them.
    const [was, is] = [commentReader(file), commentReader(file)]
    let now = h.newStart
    let run: Run | undefined
    for (const line of h.lines) {
      const sign = line[0]
      const text = line.slice(1).replace(/\r$/, '')
      const wasQuiet = sign !== '+' && was(text)
      const isQuiet = sign !== '-' && is(text)
      if (sign !== '+' && sign !== '-') {
        run = undefined
        now++
        continue
      }
      if (!run) runs.push((run = { rows: [], quiet: new Set() }))
      if (wasQuiet || isQuiet || (text.trim() === '' && run.quiet.has(run.rows.length - 1))) run.quiet.add(run.rows.length)
      run.rows.push({ sign, ...(sign === '+' ? { at: now++ } : { behind: now - 1 }), text: showUnseen(text) })
    }
  }
  // When nothing else has changed, they are the change.
  if (runs.every((r) => r.quiet.size === r.rows.length)) for (const r of runs) r.quiet.clear()
  return runs
}
/** Without the spaces that all of its lines begin with. */
function dedented(rows: CodeRow[]): CodeRow[] {
  const all = rows.filter((r) => r.text.trim() !== '').map((r) => /^\s*/.exec(r.text)![0].length)
  const most = all.length > 0 ? Math.min(...all) : 0
  return most === 0 ? rows : rows.map((r) => ({ ...r, text: r.text.slice(most) }))
}

/** One of so many lines stands there whole beside an explained line, and a longer one folds. */
const SHORT_HEAD = 4
/** So many lines are looked through for its end. */
const LONGEST_HEAD = 40
/**
 * What begins a block and goes over several lines, as the signature of a function with a line for each of its values: from the line that opens the bracket
 * to the one that closes it and ends with ":", "{" or "=>". Each by its first and last row.
 */
function headsOf(rows: readonly CodeRow[]): Array<[from: number, to: number]> {
  const heads: Array<[number, number]> = []
  for (let from = 0; from < rows.length; from++) {
    let depth = 0
    for (let to = from; to < rows.length && to - from < LONGEST_HEAD && rows[to]!.sign === rows[from]!.sign; to++) {
      const text = rows[to]!.text.replace(/(["'`]).*?\1/g, '')
      depth += text.split('(').length - text.split(')').length
      if (depth > 0) continue
      if (to > from && depth === 0 && /(:|\{|=>)\s*$/.test(text)) {
        heads.push([from, to])
        from = to
      }
      break
    }
  }
  return heads
}

interface CodeLook {
  /** By its name the marks of a comment are known. */
  file?: string | undefined
  /** The place that Claude named, for a file without explained lines. */
  at?: number | undefined
  /** Up to here, when it is one function: of the rest of the file only an explained line stands there. */
  to?: number | undefined
  isAll?: boolean
}
/** `explains`: of this file, in the order in which they are to be read. */
export function codeOf(hunks: readonly DiffHunk[], explains: ReadonlyArray<{ line: number; text: string }>, { file = '', at, to: until, isAll = false }: CodeLook = {}): CodePart[] {
  const runs = runsOf(hunks, file)
  /** The explained lines of each run, by their place in it, and the first of the words. */
  const marks = new Map<number, Set<number>>()
  const first = new Map<number, number>()
  const mark = (line: number, words?: { text: string; order: number }): void => {
    let best: { run: number; row: number; far: number } | undefined
    for (const [run, { rows }] of runs.entries())
      for (const [row, r] of rows.entries()) {
        const far = r.at === undefined ? Infinity : r.at - line
        if (far >= 0 && far <= NEAR && (!best || far < best.far)) best = { run, row, far }
      }
    if (!best) return
    marks.set(best.run, (marks.get(best.run) ?? new Set()).add(best.row))
    if (!words) return
    const row = runs[best.run]!.rows[best.row]!
    row.says = row.says === undefined ? words.text : `${row.says} ${words.text}`
    if (!first.has(best.run)) first.set(best.run, words.order)
  }
  explains.forEach((e, order) => mark(e.line, { text: plainText(e.text), order }))
  if (marks.size === 0 && at !== undefined) mark(at)

  const order = [...runs.keys()].toSorted((a, b) => (first.get(a) ?? Infinity) - (first.get(b) ?? Infinity) || a - b)
  const isOwn = ({ at: its, behind }: CodeRow): boolean => at === undefined || until === undefined || (its === undefined ? behind! >= at - 1 : its >= at) && (its ?? behind!) <= until
  const isMany = runs.reduce((n, r) => n + r.rows.filter((row, i) => isOwn(row) && !r.quiet.has(i)).length, 0) > MANY && marks.size > 0
  const parts: CodePart[] = []
  const hide = (n: number): void => {
    const last = parts.at(-1)
    if (last && 'hidden' in last) last.hidden += n
    else if (n > 0 || last) parts.push({ hidden: n })
  }
  for (const i of order) {
    const { rows, quiet } = runs[i]!
    const its = marks.get(i) ?? new Set<number>()
    hide(0)
    if (isAll) {
      parts.push({ rows: dedented(rows) })
      continue
    }
    /** The lines that are code, and those of the words. */
    const loud = [...rows.keys()].filter((n) => !quiet.has(n) || its.has(n))
    const near = new Set<number>()
    if (isMany)
      for (const m of its) {
        const [from, to] = [loud.indexOf(firstOf(rows, m)), loud.indexOf(m)]
        // Without words it goes on from the named place as far as there is room.
        const end = first.size === 0 ? to - AROUND.before + MANY - 2 : to + AROUND.behind + 1
        for (const n of loud.slice(Math.max(0, (from < 0 ? to : from) - AROUND.before), end)) near.add(n)
      }
    const kept = isMany ? near : new Set(loud)
    // Its last line alone says nothing.
    for (const [from, to] of headsOf(rows)) {
      const all = rows.slice(from, to + 1).map((_, n) => from + n)
      if (!all.some((n) => kept.has(n))) continue
      const isWhole = !isMany || all.length <= SHORT_HEAD || all.some((n) => its.has(n))
      for (const n of all) if (isWhole) kept.add(n)
        else kept.delete(n)
    }
    const shown = rows.map((r, n) => kept.has(n) && (isOwn(r) || (first.size > 0 && its.has(n))))
    for (let n = 0; n < rows.length; ) {
      const end = shown.indexOf(!shown[n], n)
      const to = end === -1 ? rows.length : end
      if (shown[n]) parts.push({ rows: dedented(rows.slice(n, to)) })
      else hide(to - n)
      n = to
    }
  }
  while (parts.length > 0 && isEmptyGap(parts.at(-1)!)) parts.pop()
  while (parts.length > 0 && isEmptyGap(parts[0]!)) parts.shift()
  return parts
}
const isEmptyGap = (p: CodePart): boolean => 'hidden' in p && p.hidden === 0
/** The lines that went for this one stand right before it, and belong to it. */
function firstOf(rows: readonly CodeRow[], at: number): number {
  let n = at
  while (n > 0 && rows[n - 1]!.sign === '-') n--
  // Nothing went for it.
  return n === at ? at : n + AROUND.before
}

/** "The user sees", "Whoever asks gets", "The disk has". */
export const headOf = ({ who, verb = 'sees' }: StoryColumn): string => `${plainText(who)} ${plainText(verb)}`

export interface ValueRow {
  /** "To Storage", "From Storage". Absent: it is a setting, or a limit, of the part itself. */
  who?: string
  name: string
  before?: string
  now?: string
  /** The old one was the problem. */
  fails?: true
  /** It is as it was, and stands there as somebody could ask for it. */
  isSame?: true
}
const MAX_VALUES = 4
/** Of those that are the same as before. */
const MOST_CALM = 2
/**
 * What is another value now, of all that goes into the part and comes out of it, and of its own settings. What was the problem is never left out. Where
 * there is room some that are the same as before come behind them.
 */
export function valuesOf(s: BoardService): ValueRow[] {
  const rowOf = (v: BoardValue, who?: string): ValueRow => ({ ...(who !== undefined && { who }), name: plainText(v.name), ...(v.before !== undefined && { before: plainText(v.before) }), ...(v.now !== undefined && { now: plainText(v.now) }), ...(v.fails && { fails: true as const }), ...(!hasChanged(v) && { isSame: true as const }) })
  const passed = [...s.calledBy.map((n) => ({ n, into: 'From', out: 'To' })), ...s.calls.map((n) => ({ n, into: 'To', out: 'From' }))].flatMap(({ n, into, out }) =>
    ([[into, n.in], [out, n.out]] as const).flatMap(([way, values]) => values.map((v) => rowOf(v, `${way} ${plainText(n.name)}`)))
  )
  // One without an example says nothing here.
  const all = [...passed, ...s.facts.map((v) => rowOf(v))].filter((r) => r.before !== undefined || r.now !== undefined)
  const changed = all.filter((r) => !r.isSame)
  const kept = new Set(changed.toSorted((a, b) => Number(b.fails ?? false) - Number(a.fails ?? false)).slice(0, MAX_VALUES))
  // The settings first: what is passed along says less where it did not change.
  const calm = all.filter((r) => r.isSame).toSorted((a, b) => Number(a.who !== undefined) - Number(b.who !== undefined))
  return kept.size === 0 ? [] : [...changed.filter((r) => kept.has(r)), ...calm.slice(0, Math.min(MOST_CALM, MAX_VALUES - kept.size))]
}

/** Whether only comments differ, in a file of which that can be told. */
export function isOnlyComments(hunks: readonly DiffHunk[], file: string): boolean {
  const rows = hunks.flatMap((h) => {
    const [was, is] = [commentReader(file), commentReader(file)]
    return h.lines.flatMap((line) => {
      const text = line.slice(1)
      const [wasQuiet, isQuiet] = [line[0] !== '+' && was(text), line[0] !== '-' && is(text)]
      return line[0] === '+' || line[0] === '-' ? [text.trim() === '' || wasQuiet || isQuiet] : []
    })
  })
  return rows.length > 0 && rows.every(Boolean)
}

export type ChangedFileRow = Pick<DiffFile, 'path' | 'added' | 'removed'>
/** Two by their name: the one where the story says that it changed, or else the largest; then the largest of the tests, or the next one. The others are counted. */
export function filesOf(files: readonly DiffFile[], { place, onlyComments = new Set() }: { place?: string | undefined; onlyComments?: ReadonlySet<string> | undefined } = {}): { shown: ChangedFileRow[]; comments: number; more: number } {
  const size = (f: DiffFile): number => (f.path === place ? Infinity : (f.added ?? 0) + (f.removed ?? 0))
  const said = files.filter((f) => !onlyComments.has(f.path)).toSorted((a, b) => size(b) - size(a))
  const [tests, code] = [said.filter((f) => isTestFile(f.path)), said.filter((f) => !isTestFile(f.path))]
  const shown = [code[0], tests[0] ?? code[1]].filter((f) => f !== undefined)
  return { shown, comments: files.length - said.length, more: said.length - shown.length }
}

/** What the app itself knows, for the one line under the headline. */
export interface Known {
  /** As the user read it last. `none`: there is no pull request. Undefined: nobody has looked. */
  pull: OwnPull | 'none' | undefined
  /** Whether the folder is at the commit that was read, with nothing on top of it. Undefined: nobody can tell. */
  isPullOfNow: boolean | undefined
  /** By git (newTests.ts). Undefined: it cannot be told. */
  newTests: number | undefined
  tests: TestsNow['is']
}
export interface StateLine {
  chip?: string
  items: Array<{ text: string; sign?: 'good' | 'bad' }>
}

/** "#12" of "acme/shop #12". */
const numberOf = ({ name }: OwnPull): string => /#\d+/.exec(name)?.[0] ?? name
const WAITS = { waits: 'needs a review', approved: 'is approved', changes: 'has changes to make' } as const
function chipOf(pull: Known['pull']): string | undefined {
  if (pull === undefined) return undefined
  if (pull === 'none') return 'No pull request yet'
  const pr = `PR ${numberOf(pull)}`
  if (pull.state === 'merged') return `Merged · ${pr}`
  if (pull.state === 'closed') return `${pr} was closed without a merge`
  return `Not merged yet · ${pr} ${pull.state === 'draft' ? 'is a draft' : pull.decision ? WAITS[pull.decision] : 'is open'}`
}

export function stateOf({ pull, isPullOfNow, newTests, tests }: Known): StateLine {
  const items: StateLine['items'] = []
  const checks = typeof pull === 'object' ? pull.checks : undefined
  const all = checks ? checks.passed + checks.failed + checks.running + (checks.skipped ?? 0) : 0
  if (checks && all > 0) {
    const where = isPullOfNow === undefined ? ' on what was pushed' : isPullOfNow ? '' : ', but this folder has other code'
    if (checks.failed > 0) items.push({ text: `${checks.failed} of ${all} checks failed${where}`, ...(isPullOfNow && { sign: 'bad' as const }) })
    else if (checks.running > 0) items.push({ text: `${checks.running} of ${all} checks still run${where}` })
    else if (checks.passed === 0) items.push({ text: `checks skipped${where}` })
    else items.push({ text: `checks passed${where}`, ...(isPullOfNow && { sign: 'good' as const }) })
  }
  if (newTests !== undefined && newTests > 0) items.push({ text: `${newTests} new test${newTests === 1 ? '' : 's'}` })
  if (tests === 'passed') items.push({ text: 'tests passed on this code', sign: 'good' })
  if (tests === 'failed') items.push({ text: 'tests failed on this code', sign: 'bad' })
  const chip = chipOf(pull)
  return { ...(chip !== undefined && { chip }), items }
}

/** The boxes of a story, by the name that the window gives them. */
export type BoxId = 'start' | 'before' | 'now' | `${'before' | 'now'}-${number}`
export function boxOf(story: BoardStory, id: BoxId): StoryBox | undefined {
  const [side, at] = id.split('-') as ['before' | 'now', string | undefined]
  return id === 'start' ? story.start : at === undefined ? story[side] : story.columns[Number(at)]?.[side]
}
/** The place in the code that a box tells of. One without a place is told by the one that changed. */
export function placeOf(story: BoardStory, id: BoxId): { file?: string; line?: number } {
  const box = boxOf(story, id)
  return box?.file !== undefined ? box : story.now
}

/** The parts of the start that a box has. What is kept stands at the end, and in the lane only when no end has it. What Before keeps stands in the start. */
export function chipsIn(story: BoardStory, id: Exclude<BoxId, 'start'>): Array<{ chip: StoryChip; isGone: boolean }> {
  const box = boxOf(story, id)
  const its = (list: number[] | undefined, isGone: boolean): Array<{ chip: StoryChip; isGone: boolean }> => (list ?? []).flatMap((i) => (story.start.chips[i] ? [{ chip: story.start.chips[i], isGone }] : []))
  const atEnd = new Set(id === 'before' || id === 'now' ? story.columns.flatMap((c) => c[id]?.keeps ?? []) : [])
  return [...its(id === 'before' ? [] : box?.keeps?.filter((i) => !atEnd.has(i)), false), ...its(box?.drops, true)]
}

const plain = (s: string): string => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
/** Whether the second says all that the first says. */
const isIn = (a: string, b: string | undefined): boolean => b !== undefined && plain(a).trim() !== '' && plain(b).includes(plain(a))
/** The real thing of a box, where nothing right beside it says the same: a part of the start in it, an end behind it, or the end before it. */
export function realOf(story: BoardStory, id: BoxId): string | undefined {
  const real = boxOf(story, id)?.real
  if (real === undefined || id === 'start') return real
  const [side, at] = id.split('-') as ['before' | 'now', string | undefined]
  const beside = story.columns.slice(0, at === undefined ? undefined : Number(at)).map((c) => c[side]?.real)
  const chips = chipsIn(story, id).flatMap(({ chip }) => [chip.text, chip.real])
  return [...beside, ...chips].some((other) => isIn(real, other)) ? undefined : real
}

type Explained = BoardStory['explains'][number]
export type Placed = Explained & { isLost?: true }
/** Each with the number that its line has now. `isLost`: it is not among the lines, so the words stand at none. A board of before has no fingerprint of it. */
export function placedIn(hunks: readonly DiffHunk[], explains: readonly Explained[]): Placed[] {
  const prints = new Map<number, string>()
  for (const h of hunks) {
    let now = h.newStart
    for (const l of h.lines) if (l[0] === '+' || l[0] === ' ') prints.set(now++, linePrint(l.slice(1)))
  }
  const empty = linePrint('')
  return explains.map((e) => {
    if (e.print === undefined || prints.get(e.line) === e.print) return e
    const same = e.print === empty ? [] : [...prints].flatMap(([n, print]) => (print === e.print ? [n] : []))
    return same.length === 0 ? { ...e, isLost: true as const } : { ...e, line: same.toSorted((a, b) => Math.abs(a - e.line) - Math.abs(b - e.line))[0]! }
  })
}
