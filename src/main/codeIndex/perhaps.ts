// A name that stands nowhere as it is can still be there: put together from parts (`'on_' + what`), or written in another way (`<my-button>`).
import type { Search } from '@shared/codeIndex'

type How = NonNullable<Search['perhaps']>[number]['how']
export interface OtherWays {
  /** Words of which one is in each file that is worth a look. */
  words: string[]
  /** All places in a text, as places in it. */
  placesIn(text: string): Array<{ at: number; how: How }>
}

/** No letter, digit or `_` before it, but for the letter of a sign such as `\n`. */
export const STARTS = String.raw`(?:(?<![\p{L}\p{N}_])|(?<=(?<!\\)\\[abfnrtv0]))`
export const ENDS = String.raw`(?![\p{L}\p{N}_])`
export const plainly = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const WORDS = /\p{Lu}+(?!\p{Ll})|\p{Lu}?[\p{Ll}\p{Lo}\p{N}]+|\p{Lu}+/gu
/** What follows a first part that ends with `_`: a quote, or what a text puts a value in with. */
const OPEN = String.raw`(?=['"\x60{%$#])`
/** Of `on` in `onOpen` that is not enough, as `'on'` is a word. */
const OPEN_WORD = String.raw`(?=[$#]\{|%[sv]|['"\x60](?:\s*[+%&~]|\s+\.\s|\.\$))`
const IN_TEXT = String.raw`(?<=['"\x60][^'"\x60\n]*)`

export function otherWays(name: string): OtherWays {
  const parts = [...name.matchAll(WORDS)]
  const lower = parts.map(([part]) => part.toLowerCase())
  /** `on_user_open`: `on_`, `on_user_`. */
  const firsts = parts.slice(1).map((next) => name.slice(0, next.index)).filter((first) => first.replaceAll('_', '').length > 1)
  const built = firsts.map((first) => {
    const own = STARTS + plainly(first)
    return first.endsWith('_') ? own + OPEN : `(?:${own}${OPEN_WORD}|${IN_TEXT}${own}(?=\\{))`
  })
  const looks: Array<[How, RegExp]> = [
    ...(built.length > 0 ? [['parts', new RegExp(built.join('|'), 'gu')] as [How, RegExp]] : []),
    ['writing', new RegExp(`${STARTS}(?:${plainly(name)}${lower.length > 1 ? `|${name.startsWith('_') ? '_*' : ''}${lower.map(plainly).join('[-_]?')}` : ''})${ENDS}`, 'giu')]
  ]
  return {
    words: [...new Set([name, lower.join('-'), lower.join('_'), lower.join(''), ...firsts])],
    placesIn: (text) => looks.flatMap(([how, look]) => [...text.matchAll(look)].map(({ index }) => ({ at: index, how })))
  }
}
