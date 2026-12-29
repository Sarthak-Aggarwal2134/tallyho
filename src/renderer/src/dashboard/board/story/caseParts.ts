// The cases of a board in the order in which somebody asks for them. Pure.
import type { BoardCase } from '@shared/board'
import { plainText } from '@shared/sanitize'
import { nowOf } from '../boardView'

export interface CaseRow {
  /** Which of the board's cases it is. */
  at: number
  its: BoardCase
  /** What happens now, where that is something else than before. */
  now: string | undefined
}
export interface CasePart {
  is: 'different' | 'risk' | 'same'
  title: string
  rows: CaseRow[]
}
const TITLES: Array<[CasePart['is'], string]> = [
  ['different', 'Different now'],
  ['risk', 'Can go wrong now'],
  ['same', 'The same as before']
]
/** A part without a case is not there. */
export function casesOf(cases: readonly BoardCase[]): CasePart[] {
  const rows = cases.map((its, at) => ({ its, at, now: nowOf(its) }))
  const isOf = ({ its, now }: CaseRow): CasePart['is'] => (its.isRisk ? 'risk' : now === undefined ? 'same' : 'different')
  return TITLES.flatMap(([is, title]) => {
    const own = rows.filter((r) => isOf(r) === is)
    return own.length === 0 ? [] : [{ is, title, rows: own }]
  })
}

/** In the middle of a sentence "The storage" is "the storage". */
export const subjectOf = (subject: string): string => plainText(subject).replace(/^(The|A|An)(?= )/, (s) => s.toLowerCase())
/** `subject`: who or what all of them begin with. Without one each is a sentence of its own. */
export const whenOf = (when: string, subject: string | undefined): string => (subject === undefined ? plainText(when) : `When ${subjectOf(subject)} ${plainText(when)}`)
