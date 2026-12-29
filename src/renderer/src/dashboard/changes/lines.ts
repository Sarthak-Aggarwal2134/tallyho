// The parts of a file as react-diff-view draws them: with what was unfolded between them, and with a sign for what nobody would see.
import type { ChangeData, HunkData, HunkTokens } from 'react-diff-view'
import type { DiffHunk } from '@shared/diff'
import type { Side } from '@shared/review'
import { eachUnseen, signOf } from '@shared/sanitize'

/** Lines that did not change and are not shown, by their number in the file as it is now. `to` is Infinity while nobody knows how many follow. */
export interface Gap {
  from: number
  to: number
}
export type Range = readonly [from: number, to: number]

const CONTEXT = 3
const newEnd = (h: DiffHunk): number => h.newStart + h.newLines
/** Behind the last part something can follow only when it ends with as many unchanged lines as git gives. */
const isAtEnd = (h: DiffHunk): boolean => h.lines.slice(-CONTEXT).some((l) => l[0] !== ' ') || h.lines.length < CONTEXT

/** What is hidden before each part, and behind the last one: null where nothing is. */
export function gapsOf(hunks: readonly DiffHunk[], after?: readonly string[]): Array<Gap | null> {
  const gap = (from: number, to: number): Gap | null => (to >= from ? { from, to } : null)
  const last = hunks.at(-1)
  if (!last || last.newLines === 0) return hunks.map(() => null).concat(null)
  return [
    ...hunks.map((h, i) => gap(i === 0 ? 1 : newEnd(hunks[i - 1]!), h.newStart - 1)),
    after ? gap(newEnd(last), after.length) : isAtEnd(last) ? null : { from: newEnd(last), to: Infinity }
  ]
}

/** The parts with these lines between them, joined where they touch. */
export function unfolded(hunks: readonly DiffHunk[], after: readonly string[] | undefined, ranges: readonly Range[]): DiffHunk[] {
  if (!after || ranges.length === 0) return [...hunks]
  const parts: DiffHunk[] = []
  const add = (h: DiffHunk): void => {
    const prev = parts.at(-1)
    if (prev && newEnd(prev) === h.newStart && prev.oldStart + prev.oldLines === h.oldStart) {
      parts[parts.length - 1] = { ...prev, oldLines: prev.oldLines + h.oldLines, newLines: prev.newLines + h.newLines, lines: [...prev.lines, ...h.lines] }
    } else parts.push(h)
  }
  gapsOf(hunks, after).forEach((gap, i) => {
    if (gap) {
      const [h, prev] = [hunks[i], hunks[i - 1]]
      const shift = h ? h.oldStart - h.newStart : prev!.oldStart + prev!.oldLines - newEnd(prev!)
      const shown = ranges.map(([from, to]) => [Math.max(from, gap.from), Math.min(to, gap.to)] as const).filter(([from, to]) => to >= from)
      let next = gap.from
      for (const [from, to] of shown.sort((a, b) => a[0] - b[0])) {
        const start = Math.max(from, next)
        if (to < start) continue
        add({ oldStart: start + shift, oldLines: to - start + 1, newStart: start, newLines: to - start + 1, head: '', lines: after.slice(start - 1, to).map((l) => ` ${l}`) })
        next = to + 1
      }
    }
    if (hunks[i]) add(hunks[i]!)
  })
  return parts
}

/** Whether each line ends as on Windows. Then nothing is said of it at the lines. */
export const endsWithReturn = (hunks: readonly DiffHunk[]): boolean => hunks.some((h) => h.lines.length > 0) && hunks.every((h) => h.lines.every((l) => l.endsWith('\r')))

/**
 * What nobody sees has a character of its own here, from the last private range of Unicode: a whole sign would be taken apart as if it were
 * code when the line is coloured. `piecesOf()` makes the sign of it.
 */
const PRIVATE = 0x100000
/** What stands for each: by its place in here. */
const kept: string[] = ['\u240D']
function standIn(sign: string): string {
  if (!kept.includes(sign)) kept.push(sign)
  return String.fromCodePoint(PRIVATE + kept.indexOf(sign))
}
export const shownLine = (line: string, allReturn: boolean): string =>
  eachUnseen(allReturn ? line.replace(/\r$/, '') : line, (code) => standIn(signOf(code))).replaceAll('\r', standIn('\u240D'))

/** A text of a line, and the signs in it. */
export function piecesOf(shown: string): Array<{ text: string; isSign: boolean }> {
  return shown
    .split(/([\u{100000}-\u{10FFFF}])/u)
    .filter((text) => text !== '')
    .map((text) => {
      const sign = kept[text.codePointAt(0)! - PRIVATE]
      return sign === undefined ? { text, isSign: false } : { text: sign, isSign: true }
    })
}
export const plainOf = (shown: string): string => piecesOf(shown).map((p) => p.text).join('')

/** Each line as one piece, until its colours are there. */
export function plainTokens(hunks: readonly HunkData[]): HunkTokens {
  const tokens: HunkTokens = { old: [], new: [] }
  for (const c of hunks.flatMap((h) => h.changes)) {
    const line = [{ type: 'text', value: c.content }]
    if (c.type !== 'insert') tokens.old[(c.type === 'normal' ? c.oldLineNumber : c.lineNumber) - 1] = line
    if (c.type !== 'delete') tokens.new[(c.type === 'normal' ? c.newLineNumber : c.lineNumber) - 1] = line
  }
  return tokens
}

/** Of lines that were replaced, the first beside the first, for two columns: the order in which react-diff-view puts them beside each other. */
export function paired(hunk: HunkData): HunkData {
  const changes: ChangeData[] = []
  for (let i = 0; i < hunk.changes.length; ) {
    const run = hunk.changes.slice(i).findIndex((c) => c.type === 'normal')
    const end = run === -1 ? hunk.changes.length : i + run
    if (end === i) {
      changes.push(hunk.changes[i++]!)
      continue
    }
    const [gone, added] = [hunk.changes.slice(i, end).filter((c) => c.type === 'delete'), hunk.changes.slice(i, end).filter((c) => c.type === 'insert')]
    for (let k = 0; k < Math.max(gone.length, added.length); k++) changes.push(...[gone[k], added[k]].filter((c) => c !== undefined))
    i = end
  }
  return { ...hunk, changes }
}

export function toHunkData(h: DiffHunk, allReturn: boolean): HunkData {
  let [old, now] = [h.oldStart, h.newStart]
  const changes = h.lines.map((l): ChangeData => {
    const content = shownLine(l.slice(1), allReturn)
    if (l[0] === '+') return { type: 'insert', isInsert: true, lineNumber: now++, content }
    if (l[0] === '-') return { type: 'delete', isDelete: true, lineNumber: old++, content }
    return { type: 'normal', isNormal: true, oldLineNumber: old++, newLineNumber: now++, content }
  })
  return { content: `@@ -${h.oldStart},${h.oldLines} +${h.newStart},${h.newLines} @@`, oldStart: h.oldStart, newStart: h.newStart, oldLines: h.oldLines, newLines: h.newLines, changes }
}

/** The file as it was, worked out from how it is now. */
export function linesBefore(hunks: readonly DiffHunk[], after: readonly string[]): string[] {
  const before: string[] = []
  let next = 1
  for (const h of hunks) {
    const start = h.newLines === 0 ? h.newStart + 1 : h.newStart
    before.push(...after.slice(next - 1, start - 1), ...h.lines.filter((l) => l[0] !== '+').map((l) => l.slice(1)))
    next = start + h.newLines
  }
  return [...before, ...after.slice(next - 1)]
}

export interface Spot {
  side: Side
  line: number
}
/** Which line a press means. One that did not change is that of now, on whichever side it was pressed. */
export const spotOf = (c: ChangeData): Spot => (c.type === 'insert' ? { side: 'new', line: c.lineNumber } : c.type === 'delete' ? { side: 'old', line: c.lineNumber } : { side: 'new', line: c.newLineNumber })
/** Its number on that side; undefined when it is not there. */
export const numberOn = (c: ChangeData, side: Side): number | undefined =>
  c.type === 'normal' ? (side === 'old' ? c.oldLineNumber : c.newLineNumber) : (c.type === 'insert') === (side === 'new') ? c.lineNumber : undefined

const LANGUAGES: Record<string, string> = {
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  json: 'json', jsonc: 'json', css: 'css', scss: 'scss', sass: 'sass', less: 'less', html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup', vue: 'markup', plist: 'markup',
  md: 'markdown', mdx: 'markdown', py: 'python', pyi: 'python', rb: 'ruby', go: 'go', rs: 'rust', java: 'java', kt: 'kotlin', kts: 'kotlin', scala: 'scala', groovy: 'groovy', gradle: 'groovy',
  c: 'c', h: 'c', cc: 'cpp', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', swift: 'swift', m: 'objectivec', php: 'php', pl: 'perl', lua: 'lua', r: 'r', sql: 'sql', vb: 'vbnet',
  sh: 'bash', bash: 'bash', zsh: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'toml', ini: 'ini', cfg: 'ini', properties: 'ini', tf: 'hcl', hcl: 'hcl', proto: 'protobuf', graphql: 'graphql', gql: 'graphql', diff: 'diff', patch: 'diff'
}
const NAMED: Record<string, string> = { dockerfile: 'docker', makefile: 'makefile', '.zshrc': 'bash', '.bashrc': 'bash' }
/** The language of a file by its name; undefined for one without colours. */
export function languageOf(path: string): string | undefined {
  const name = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  return NAMED[name] ?? LANGUAGES[/\.([a-z0-9]+)$/.exec(name)?.[1] ?? '']
}
