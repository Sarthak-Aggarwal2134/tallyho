// Every sentence of "What people get" that depends on a number, and the words for what the app itself knows of a row.
import { isToTheEnd, LAYERS, type Layer, type PeopleReading, type PeopleRow } from '@shared/people'
import { plainText } from '@shared/sanitize'
import { clock } from '../../../util/time'

export const PEOPLE = 'What people get'
export const WHAT_FOR = 'Claude reads this change and tells, for about twelve situations, what the people at the receiving end get. Read from the code, nothing is run.'
export const NOT_RUN = 'read from the code, nothing was run'

const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve']
export const situations = (n: number): string => `${n} situation${n === 1 ? '' : 's'}`
/** Under every list: it is a sample. */
export const sampleWords = (n: number): string => `${WORDS[n] ?? n} situation${n === 1 ? ' says' : 's say'} nothing about the ones nobody followed.`

/** What a change since has touched. `rows`: of the whole list. */
export const touchedWords = (touched: number, rows: number): string => {
  const others = rows - touched
  return `${situations(touched)} ${touched === 1 ? 'was' : 'were'} read from files that changed, ${others} ${others === 1 ? 'was' : 'were'} not.`
}
export const lookedWords = ({ at, rows, missed }: NonNullable<PeopleReading['look']>): string => `Looked again at ${situations(rows)} at ${clock(at)}.${missed > 0 ? ` Claude left out ${missed}, which may be old.` : ''}`
/** Of those that nobody looked at again: a file that one hangs on can be missing among its own. */
export const beforeWords = (n: number): string => (n === 0 ? '' : `${situations(n)} ${n === 1 ? 'was' : 'were'} read before the last change and can be old.`)
export const againWords = (n: number): string => `Look again at ${n === 1 ? 'this 1' : `these ${n}`}`

const LIES = { 'another repo': 'it is in another repo', 'another service': 'it is in another service', 'a library': 'it is in a library', 'not found': 'Claude did not find it' }
export const notRead = (its: Extract<Layer, { is: 'not read' }>): string => (its.lies === undefined ? 'not read' : `not read: ${LIES[its.lies]}`)
export const says = (its: Layer): string => (its.is === 'read' ? plainText(its.says) : notRead(its))
export const isOther = (now: Layer, then: Layer | undefined): boolean => then !== undefined && says(now) !== says(then)

/** Facts of git and of the app, and Claude's own word as Claude's. */
export function facts(row: PeopleRow): string[] {
  const read = LAYERS.filter((l) => row[l].is === 'read').length
  return [
    ...(row.isOfChange ? ['made by this change'] : []),
    ...(row.since === undefined ? [] : [row.since === 'this change' ? 'Claude says: so since this change' : 'Claude says: so before this change too']),
    ...(isToTheEnd(row) ? ['followed to the end'] : [`${read} of 3 parts read`])
  ]
}
/** Whether the words that Claude quotes are in the code. */
export function quotedWords(row: PeopleRow): string[] {
  const lost = row.quoted.filter((q) => q.isThere === false)
  const found = row.quoted.filter((q) => q.isThere === true)
  return [
    ...(found.length > 0 && lost.length === 0 && found.length === row.quoted.length ? ['The words in quotes were found in the code.'] : []),
    ...lost.map((q) => `These words were not found in the code: “${plainText(q.words)}”`)
  ]
}

export function gaps({ noRoom, leftOut, unclear }: PeopleReading): string[] {
  const names = (paths: readonly string[]): string => paths.map(plainText).join(', ')
  return [
    ...(noRoom.length > 0 ? [`Not followed: ${noRoom.length} changed file${noRoom.length === 1 ? ' was' : 's were'} not given to Claude, as there was no room: ${names(noRoom)}.`] : []),
    ...(leftOut.length > 0 ? [`Documents and lock files are left out: ${names(leftOut)}.`] : []),
    ...(unclear > 0 ? [`${unclear} more ${unclear === 1 ? 'was' : 'were'} not clear enough to show.`] : [])
  ]
}
