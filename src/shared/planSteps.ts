// A plan of Claude's as the parts that the window shows. A plan is text of others (it can quote a repo or a message), so it is only
// ever cut into pieces of plain text here. Whatever the shape, every line of it ends up in one of the parts: nobody may approve what
// they were not shown.
import { hasUnseen, plainParagraphs, plainText } from './sanitize'
import { shorten } from './text'

/** What is over either is cut, and the card says so. */
export const MAX_PLAN_CHARS = 200_000
export const MAX_PLAN_LINES = 5_000
/** With more of them the plan is shown whole, with one place for a comment. */
const MAX_STEPS = 60
/** Of a step's title in a message to Claude. */
const MAX_TITLE = 80

export interface PlanStep {
  /** The number that Claude gave it, or its place. */
  n: number
  title: string
  body: string
}
export interface PlanParts {
  /** `list`: the steps have numbers. `headings`: they are the plan's sections. `whole`: none were found, and all is in `before`. */
  kind: 'list' | 'headings' | 'whole'
  before: string
  steps: PlanStep[]
  after: string
}

/** The plan's text as it is saved and shown. `isCut`: the end is missing. `hadHidden`: it had characters that hide text or change how it looks. */
export function cleanPlan(raw: string): { text: string; isCut: boolean; hadHidden: boolean } {
  const start = raw.slice(0, MAX_PLAN_CHARS)
  const lines = plainParagraphs(start.replace(/\t/g, '    ')).split('\n')
  const text = lines.slice(0, MAX_PLAN_LINES).join('\n')
  return { text, isCut: raw.length > MAX_PLAN_CHARS || lines.length > MAX_PLAN_LINES, hadHidden: hasUnseen(raw) }
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const HEADING = /^ {0,3}(#{1,6}) +(.*)$/
const NUMBERED = /^ {0,3}(\d{1,4})[.)] +(\S.*)$/

interface Line {
  text: string
  /** Not in a block of code. */
  heading?: { level: number; title: string }
  item?: { n: number; text: string }
}

function linesOf(plan: string): Line[] {
  let fence = ''
  return plan.split('\n').map((text) => {
    const mark = FENCE.exec(text)?.[1]
    if (fence !== '') {
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && text.trim() === mark) fence = ''
      return { text }
    }
    if (mark !== undefined) {
      fence = mark
      return { text }
    }
    const h = HEADING.exec(text)
    if (h) return { text, heading: { level: h[1]!.length, title: h[2]!.trim().replace(/ #+$/, '').trim() } }
    const i = NUMBERED.exec(text)
    return i ? { text, item: { n: Number(i[1]), text: i[2]! } } : { text }
  })
}

/** Without the empty lines around it, and moved to the left as far as all its lines allow. */
function dedent(lines: string[]): string {
  const from = lines.findIndex((l) => l.trim() !== '')
  if (from === -1) return ''
  let to = lines.length
  while (lines[to - 1]!.trim() === '') to--
  const kept = lines.slice(from, to)
  const indent = kept.reduce((least, l) => (l.trim() === '' ? least : Math.min(least, l.length - l.trimStart().length)), Infinity)
  return kept.map((l) => l.slice(indent)).join('\n')
}
const join = (lines: Line[]): string => dedent(lines.map((l) => l.text))

/** The bold words that a step begins with are its title; without them its first line is. */
function titled(first: string): { title: string; rest: string } {
  const bold = /^\*\*([^*]+)\*\*[:.]?\s*(.*)$/.exec(first)
  return bold && bold[1]!.trim() !== '' ? { title: bold[1]!.trim(), rest: bold[2]! } : { title: first.trim(), rest: '' }
}

/** The lists of numbered items at the left edge, each as the lines on which its items begin. A heading, or a number that is not higher than the last one, ends a list; "1." on every line is one list too. */
function listsIn(lines: Line[], from: number, to: number): number[][] {
  const lists: number[][] = []
  let last: number | undefined
  let allOnes = true
  for (let i = from; i < to; i++) {
    const { heading, item } = lines[i]!
    if (heading) last = undefined
    if (!item) continue
    if (last === undefined || (item.n <= last && !(allOnes && item.n === 1))) {
      lists.push([])
      allOnes = item.n === 1
    } else if (item.n !== 1) allOnes = false
    lists.at(-1)!.push(i)
    last = item.n
  }
  return lists
}

/** The last item ends at a heading, or where after an empty line a text begins at the left edge that is no point of a list. */
function endOf(lines: Line[], start: number, to: number): number {
  let inCode = false
  for (let i = start + 1; i < to; i++) {
    const { text, heading } = lines[i]!
    if (heading) return i
    if (FENCE.test(text)) inCode = !inCode
    else if (!inCode && lines[i - 1]!.text.trim() === '' && /^[^\s\-*+]/.test(text)) return i
  }
  return to
}

function fromList(lines: Line[], starts: number[], to: number): PlanParts {
  const numbers = starts.map((i) => lines[i]!.item!.n)
  const areGiven = numbers.every((n, k) => k === 0 || n > numbers[k - 1]!)
  const end = endOf(lines, starts.at(-1)!, to)
  const steps = starts.map((at, k): PlanStep => {
    const { title, rest } = titled(lines[at]!.item!.text)
    const body = join(lines.slice(at + 1, starts[k + 1] ?? end))
    return { n: areGiven ? numbers[k]! : k + 1, title, body: [rest, body].filter((s) => s !== '').join('\n') }
  })
  return { kind: 'list', before: join(lines.slice(0, starts[0])), steps, after: join(lines.slice(end)) }
}

function fromHeadings(lines: Line[]): PlanParts | undefined {
  const found = lines.flatMap((l, at) => (l.heading ? [{ at, ...l.heading }] : []))
  // The highest level that has more than one: a title above them all is no section.
  const level = [1, 2, 3, 4, 5, 6].find((n) => found.filter((h) => h.level === n).length > 1)
  if (level === undefined) return undefined
  const starts = found.filter((h) => h.level === level)
  const steps = starts.map((h, k) => ({ n: k + 1, title: h.title, body: join(lines.slice(h.at + 1, starts[k + 1]?.at)) }))
  return { kind: 'headings', before: join(lines.slice(0, starts[0]!.at)), steps, after: '' }
}

/** Looks for the list under "Steps", then for the one numbered list of the plan, then for headings; else it is one whole. */
export function planParts(plan: string): PlanParts {
  const lines = linesOf(plan)
  const whole: PlanParts = { kind: 'whole', before: join(lines), steps: [], after: '' }
  const inTime = (parts: PlanParts | undefined): PlanParts => (parts && parts.steps.length <= MAX_STEPS ? parts : whole)

  const at = lines.findIndex((l) => l.heading !== undefined && /^\W*(the )?steps\W*$/i.test(l.heading.title))
  if (at !== -1) {
    const next = lines.findIndex((l, i) => i > at && l.heading !== undefined && l.heading.level <= lines[at]!.heading!.level)
    const to = next === -1 ? lines.length : next
    const [first] = listsIn(lines, at + 1, to)
    if (first) return inTime(fromList(lines, first, to))
  }
  const lists = listsIn(lines, 0, lines.length)
  // Several lists under several headings: no number would say which step is meant.
  const headings = lists.length === 1 ? undefined : fromHeadings(lines)
  return inTime(headings ?? (lists[0] ? fromList(lines, lists[0], lines.length) : undefined))
}

/** What a step is called in a message to Claude: on one line, cut, and without a quote that would end it. */
export const quotedTitle = (title: string): string => `"${shorten(plainText(title).replace(/\*\*|`/g, '').replaceAll('"', "'"), MAX_TITLE)}"`

/** A piece of a plan's text. Only these are drawn, all as text: anything else, a link and HTML too, stands there as it was written. */
export type PlanBlock =
  | { kind: 'heading' | 'text' | 'code'; text: string }
  | { kind: 'item'; depth: number; mark: string; text: string }

/** `isAnswer`: it is no plan, so the language of a block of code, one word behind its mark, is left out. */
export function planBlocks(text: string, { isAnswer = false } = {}): PlanBlock[] {
  const blocks: PlanBlock[] = []
  let fence = ''
  let isOpen = false // the last block goes on with the next line
  const add = (block: PlanBlock, goesOn: boolean): void => {
    blocks.push(block)
    isOpen = goesOn
  }
  for (const line of text.split('\n')) {
    const mark = FENCE.exec(line)?.[1]
    const last = blocks.at(-1)
    if (fence !== '') {
      if (mark !== undefined && mark[0] === fence[0] && mark.length >= fence.length && line.trim() === mark) {
        fence = ''
        isOpen = false
      } else if (last) last.text += `${last.text === '' ? '' : '\n'}${line}`
      continue
    }
    if (mark !== undefined) {
      fence = mark
      // What stands behind the mark, mostly a language, is part of the plan too.
      const behind = line.trim().slice(mark.length).trim()
      add({ kind: 'code', text: isAnswer && !/\s/.test(behind) ? '' : behind }, false)
      continue
    }
    const heading = HEADING.exec(line)
    const item = /^( *)([-*+]|\d{1,4}[.)]) +(\S.*)$/.exec(line)
    if (line.trim() === '') isOpen = false
    else if (heading) add({ kind: 'heading', text: heading[2]! }, false)
    else if (item) add({ kind: 'item', depth: Math.min(4, Math.floor(item[1]!.length / 2)), mark: /\d/.test(item[2]!) ? item[2]! : '•', text: item[3]! }, true)
    else if (/^ *\|/.test(line)) {
      // A table keeps its columns.
      if (isOpen && last?.kind === 'code') last.text += `\n${line}`
      else add({ kind: 'code', text: line }, true)
    } else if (isOpen && last && last.kind !== 'code') last.text += `\n${line.trim()}`
    else add({ kind: 'text', text: line.trim() }, true)
  }
  return blocks
}

export interface PlanWords {
  text: string
  isBold?: true
  isCode?: true
}
/** Bold words and code in a line. Marks that belong to nothing stay as they are. */
export function planWords(text: string): PlanWords[] {
  const words: PlanWords[] = []
  let at = 0
  for (const m of text.matchAll(/`([^`\n]+)`|\*\*([^*\n]+)\*\*/g)) {
    if (m.index > at) words.push({ text: text.slice(at, m.index) })
    if (m[1] !== undefined) words.push({ text: m[1], isCode: true })
    else words.push(...planWords(m[2]!).map((w) => ({ ...w, isBold: true as const })))
    at = m.index + m[0].length
  }
  if (at < text.length) words.push({ text: text.slice(at) })
  return words
}
