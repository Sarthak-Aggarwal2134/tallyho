// What goes over the lines of "How it connects", and where its arrows run. Pure: the parts of the board and measured boxes go in.
import { hasChanged, type BoardNeighbour, type BoardService, type BoardValue } from '@shared/board'
import { plainText } from '@shared/sanitize'
import type { Box } from '../../change/sceneLines'
import { EMPTY } from '../boardView'

export interface WireRow {
  name: string
  type?: string
  /** Undefined: it is gone, or the board has no example. */
  now?: string
  /** What stood there before, where that is another one. */
  was?: string
  /** The old one was the problem. */
  fails?: true
  isChanged?: true
}
/** What goes one way. `in`: with the call. `out`: what comes back. */
export interface Way {
  id: string
  way: 'in' | 'out'
  isChanged: boolean
  /** What failed first, then what is another one now, then what is the same. */
  rows: WireRow[]
}
export interface Wire {
  id: string
  neighbour: BoardNeighbour
  /** What the one does with the other: "Writes to". */
  verb: string
  ways: Way[]
}

const textOf = (v: string): string => plainText(v) || EMPTY
function rowOf(v: BoardValue): WireRow {
  const its = { name: plainText(v.name), ...(v.type !== undefined && { type: plainText(v.type) }), ...(v.now !== undefined && { now: textOf(v.now) }) }
  return hasChanged(v) ? { ...its, ...(v.before !== undefined && { was: textOf(v.before) }), ...(v.fails && { fails: true as const }), isChanged: true } : its
}
const weightOf = (r: WireRow): number => (r.fails ? 2 : r.isChanged ? 1 : 0)

function verbOf({ kind, in: goesIn, out }: BoardNeighbour, isCaller: boolean): string {
  if (isCaller) return kind === 'clock' ? 'Starts it' : kind === 'person' ? 'Uses it' : 'Calls it'
  const onlyBack = goesIn.length === 0 && out.length > 0
  switch (kind) {
    case 'log':
      return 'Writes to'
    case 'store':
    case 'file':
      return onlyBack ? 'Reads from' : out.length === 0 ? 'Writes to' : 'Asks'
    case 'queue':
      return onlyBack ? 'Takes from' : 'Puts into'
    case 'person':
      return 'Tells'
    case 'model':
      return 'Asks'
    default:
      return 'Calls'
  }
}

function wireOf(n: BoardNeighbour, id: string, isCaller: boolean): Wire {
  const call: WireRow[] = n.howBefore === undefined ? [] : [{ name: 'the call', ...(n.how !== undefined && { now: plainText(n.how) }), was: plainText(n.howBefore), isChanged: true }]
  const way = (its: 'in' | 'out', first: WireRow[] = []): Way => {
    const rows = [...first, ...n[its].map(rowOf).toSorted((a, b) => weightOf(b) - weightOf(a))]
    return { id: `${id}-${its}`, way: its, isChanged: n.mark !== undefined || rows.some((r) => r.isChanged), rows }
  }
  const [goesIn, comesBack] = [way('in', call), way('out')]
  return { id, neighbour: n, verb: verbOf(n, isCaller), ways: [...(goesIn.rows.length > 0 || comesBack.rows.length === 0 ? [goesIn] : []), ...(comesBack.rows.length > 0 ? [comesBack] : [])] }
}
export const wiresOf = ({ calledBy, calls }: BoardService): { callers: Wire[]; calls: Wire[] } => ({ callers: calledBy.map((n, i) => wireOf(n, `l${i}`, true)), calls: calls.map((n, i) => wireOf(n, `r${i}`, false)) })

/** One way of a line as it stands there. `to`: whose end has the tip. `note`: the values on it, null without any. */
export interface WireSpot {
  id: string
  side: 'left' | 'right'
  to: 'main' | 'peer'
  card: Box
  note: Box | null
}
export interface WireLine {
  id: string
  d: string
  tip: string
}
/** Room between an arrow and the boxes. */
const GAP = 4
/** So far inside of its corners it leaves the box in the middle, and so near to an edge it comes to a card. */
const [INSIDE, EDGE] = [0.2, 8]
const middle = (b: Box): number => b.top + b.height / 2
const n = (...all: number[]): string => all.map((x) => Math.round(x * 10) / 10).join(' ')
const curve = (x1: number, y1: number, x2: number, y2: number): string => {
  const half = (x1 + x2) / 2
  return Math.abs(y1 - y2) < 1 ? `M${n(x1, y1)}L${n(x2, y2)}` : `M${n(x1, y1)}C${n(half, y1)} ${n(half, y2)} ${n(x2, y2)}`
}
/** Open, as in the first view. `x`: which way it points. */
const tip = (x: number, y: number, to: 1 | -1): string => `M${n(x - 9 * to, y - 6)}L${n(x, y)}L${n(x - 9 * to, y + 6)}`

/** The arrows of one side leave the box in the middle in the order in which they stand there, so none crosses another one. */
export function wireLines(main: Box, spots: readonly WireSpot[]): WireLine[] {
  if (main.width === 0) return []
  return spots.map(({ id, side, to, card, note }) => {
    const its = spots.filter((s) => s.side === side)
    const at = its.findIndex((s) => s.id === id)
    const y = main.top + main.height * (its.length === 1 ? 0.5 : INSIDE + ((1 - 2 * INSIDE) * at) / (its.length - 1))
    const isRight = side === 'right'
    const [from, end] = isRight ? [main.left + main.width + GAP, card.left - GAP] : [main.left - GAP, card.left + card.width + GAP]
    const level = note ? middle(note) : middle(card)
    const last = Math.min(Math.max(level, card.top + EDGE), card.top + card.height - EDGE)
    const [near, far] = note ? (isRight ? [note.left, note.left + note.width] : [note.left + note.width, note.left]) : [end, end]
    return { id, d: note ? curve(from, y, near, level) + curve(far, level, end, last) : curve(from, y, end, last), tip: to === 'main' ? tip(from, y, isRight ? -1 : 1) : tip(end, last, isRight ? 1 : -1) }
  })
}
