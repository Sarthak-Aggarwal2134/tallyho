// What both the picture and the cards of a board ask of its parts. Pure: it draws nothing.
import type { BoardCase, BoardNeighbour } from '@shared/board'
import { plainText } from '@shared/sanitize'

/** The words for a value that is there and has nothing in it. */
export const EMPTY = '(empty)'

/** `new`: nothing went over it before. `gone`: nothing goes over it now. */
export type LineState = 'there' | 'new' | 'gone'
export const lineOf = (n: BoardNeighbour): LineState => n.mark ?? 'there'

/** What happens now, or undefined when it is as before, also where that was said twice. */
export const nowOf = (c: BoardCase): string | undefined => (c.now === undefined || (c.before !== undefined && plainText(c.now) === plainText(c.before)) ? undefined : plainText(c.now))

const wordsOf = (s: string): string => plainText(s).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
/** Which of the cases the examples on the board show: by its words, or by the only one that has them in it. */
export function shownCase(cases: readonly BoardCase[], situation: string | undefined): number | null {
  const said = wordsOf(situation ?? '')
  if (said === '') return null
  const all = cases.map((c) => wordsOf(c.when))
  const same = all.indexOf(said)
  if (same >= 0) return same
  const near = all.flatMap((w, i) => (w !== '' && (` ${w} `.includes(` ${said} `) || ` ${said} `.includes(` ${w} `)) ? [i] : []))
  return near.length === 1 ? near[0]! : null
}
