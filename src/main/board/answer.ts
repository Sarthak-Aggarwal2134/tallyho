// What of an answer of Claude can be read at all: words, plain and within a length, and lists of a bounded size. What is none is left out.
import { plainText } from '@shared/sanitize'
import { clip } from '@shared/text'

export type Raw = Record<string, unknown>
export const isRaw = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Of a longer text no more is even looked at, and the same of a list: an answer can have megabytes. */
const LOOKED_AT = { chars: 2000, entries: 20 }
const SIGNS = new Intl.Segmenter()
/** No real one is longer. A letter can have hundreds of accents. */
const LONGEST_SIGN = 32
/** Where the sign begins that `at` is in. One can be of several characters, as a flag is, and half of it is another one, or none. */
export function signAt(text: string, at: number): number {
  const start = SIGNS.segment(text).containing(at)?.index ?? at
  return at - start > LONGEST_SIGN ? at : start
}

/** At most `max` characters, cut behind a word when there is one. */
export function cut(text: string, max: number): string {
  if (clip(text, max) === text) return text
  const most = clip(text, max - 1)
  const short = most.slice(0, signAt(text, most.length)) || most
  const space = text[short.length] === ' ' ? short.length : short.lastIndexOf(' ')
  return `${(space > max / 2 ? short.slice(0, space) : short).replace(/[\s,;:([-]+$/, '')}…`
}
const isWord = (v: unknown): v is string | number | boolean => ['string', 'number', 'boolean'].includes(typeof v)
/** An empty text is one, as in a value. */
export const textOf = (v: unknown): string | undefined => (isWord(v) ? plainText(String(v).slice(0, LOOKED_AT.chars)) : undefined)
/** Undefined for one that says nothing. */
export const plain = (v: unknown): string | undefined => textOf(v) || undefined
export const words = (v: unknown, max: number): string | undefined => {
  const text = plain(v)
  return text && cut(text, max)
}
/** The field alone when it says something. */
export const field = <K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> => (value === undefined ? {} : ({ [key]: value } as Record<K, string>))

export const rawList = (v: unknown): unknown[] => (Array.isArray(v) ? v.slice(0, LOOKED_AT.entries) : [])
export const listOf = <T>(v: unknown, read: (raw: Raw) => T | undefined): T[] => rawList(v).flatMap((raw) => (isRaw(raw) ? (read(raw) ?? []) : []))
/** `max` of them, those that weigh most, in their order. */
export function fitting<T>(all: T[], max: number, weight: (it: T, at: number) => number = () => 0): T[] {
  if (all.length <= max) return all
  const kept = new Set([...all.keys()].toSorted((a, b) => weight(all[b]!, b) - weight(all[a]!, a) || a - b).slice(0, max))
  return all.filter((_, at) => kept.has(at))
}
