// From the answer of Claude to rows that can be shown. A text of a row is whole or the row is not there: a shortened one can say another thing. What the app
// can look up it looks up: the places, the quoted words, the lines that git says have changed.
import { LAYERS, LIES, SURFACE_KINDS, type Layer, type LayerName, type PeoplePlace, type PeopleRow, type Surface, type Whose } from '@shared/people'
import { plainText } from '@shared/sanitize'
import { isRaw, type Raw } from '../board/answer'
import type { PlaceLook } from '../board/places'
import type { ChangeLook } from '../board/steps'
import type { WordLook } from './peopleGit'

/** A file that a row was read from, with its print. Without one it changed while Claude read, or cannot be read. */
export interface ReadFile {
  path: string
  print?: string
}
export type FittedRow = Omit<PeopleRow, 'id' | 'readAt'> & { files: ReadFile[] }
export interface Fitted {
  surfaces: Surface[]
  rows: FittedRow[]
  unclear: number
}
export interface FitLooks {
  place: PlaceLook
  words: WordLook
  changed: Pick<ChangeLook, 'of'>
  print(file: string): Promise<string | undefined>
}

/** Far more than was asked for: of an answer beyond it nothing is looked at. */
const MOST = { rows: 30, surfaces: 20, entries: 40, chars: 2000 }

/** A text that is no text, or longer than anybody would read. */
class Unclear extends Error {}
function whole(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string' || v.length > MOST.chars) throw new Unclear()
  return plainText(v) || undefined
}
/** The same, where a row can do without it. */
const maybe = (v: unknown): string | undefined => {
  try {
    return whole(v)
  } catch {
    return undefined
  }
}
const list = (v: unknown, max = MOST.entries): unknown[] => (Array.isArray(v) ? v.slice(0, max) : [])
const raws = (v: unknown, max?: number): Raw[] => list(v, max).filter(isRaw)

// ---------- Words that hold only for what is kept ----------

/** What stands in quotes is what a page or a service says, and not what became of a thing. */
const QUOTED = /"[^"]*"|“[^”]*”|`[^`]*`|(?<![\p{L}\p{N}])'[^']*'(?![\p{L}\p{N}])/gu
const LOST = String.raw`(?:gone|lost|deleted|missing)`
/** "is gone", "has been deleted": of the thing that is spoken of. */
const SAID_OF = new RegExp(String.raw`\b(?:is|are|was|were|be|been|being|get|gets|got|gotten|goes|went|has|have|had|seems?|looks?|appears?|stays?|remains?)\s+(?:\p{L}+\s+){0,2}?${LOST}\b`, 'iu')
/** "a deleted order", "Lost cards are": which thing it is, and nothing is said to have become of it. */
const NAMES = new RegExp(String.raw`\b${LOST}\s+(?!(?:from|in|on|at|by|for|to|of|and|or|but|as|when|while|after|before|since|until|once|if|because|there|then|too|now|again|forever|without|with|its|it|their|his|her|the|a|an|any|all|one|two|this|that|is|are|was|were)\b)[\p{L}\p{N}]`, 'giu')
/** Whether it says of something shown or sent that it is gone. Only the code that removes a thing, or never stores it, can tell that: it belongs to `kept`. */
export function saysLost(text: string, quoted: readonly string[] = []): boolean {
  let bare = text
  for (const q of quoted) bare = bare.replaceAll(q, ' ')
  bare = bare.replace(QUOTED, ' ')
  return SAID_OF.test(bare) || new RegExp(String.raw`\b${LOST}\b`, 'iu').test(bare.replace(NAMES, ' '))
}

// ---------- The parts ----------

const WHOSE_OF: Record<string, Whose> = { product: 'product', 'tests or demo': 'tests' }

async function surfaceOf(raw: Raw, looks: FitLooks): Promise<Surface | undefined> {
  const name = maybe(raw['name'])
  if (name === undefined) return undefined
  const [place, saysSo] = [maybe(raw['place']) ?? '', maybe(raw['says_so'])]
  // Claude names several files in one text, or none. Only one that is there counts.
  const found = await Promise.all(place.split(/[,;\s]+/).slice(0, 10).map((p) => looks.place(p.replace(/^[`"'(]+|[`"').:]+$/g, '').replace(/:\d+(?:-\d+)?$/, ''), undefined)))
  return {
    name,
    kind: SURFACE_KINDS.find((k) => k === raw['kind']) ?? 'page',
    whose: WHOSE_OF[raw['whose'] as string] ?? 'unknown',
    files: [...new Set(found.flatMap((p) => p.file ?? []))],
    ...(saysSo !== undefined && { saysSo })
  }
}

async function layerOf(v: unknown, name: LayerName, look: PlaceLook): Promise<Layer> {
  const raw = isRaw(v) ? v : {}
  const says = raw['read'] === true ? whole(raw['says']) : undefined
  if (says === undefined) {
    const lies = LIES.find((l) => l === raw['lies'])
    return { is: 'not read', ...(lies !== undefined && { lies }) }
  }
  const given = isRaw(raw['place']) ? raw['place'] : {}
  const { file, line } = await look(given['file'], given['line'] === 0 ? undefined : given['line'])
  const [its, surface] = [maybe(given['name']), name === 'shown' ? whole(raw['surface']) : undefined]
  const place: PeoplePlace | undefined = file === undefined ? undefined : { file, ...(line !== undefined && { line }), ...(its !== undefined && { name: its }) }
  return { is: 'read', says, ...(place && { place }), ...(surface !== undefined && { surface }) }
}

/** In lines that came, or right where lines went. */
async function isInChange({ file, line }: PeoplePlace, changed: FitLooks['changed']): Promise<boolean> {
  if (line === undefined) return false
  const hunks = await changed.of(file)
  if (typeof hunks === 'string') return hunks === 'new'
  return hunks.some((h) => {
    // Of a part without a line of now git names the line before it.
    let now = h.newLines === 0 ? h.newStart + 1 : h.newStart
    return h.lines.some((l) => {
      if (l[0] === '-') return now === line
      const isIt = l[0] === '+' && now === line
      if (l[0] === '+' || l[0] === ' ') now++
      return isIt
    })
  })
}

async function rowOf(raw: Raw, looks: FitLooks): Promise<FittedRow> {
  const situation = whole(raw['situation'])
  const said = isRaw(raw['example']) ? raw['example'] : {}
  const [into, out, why] = [whole(said['in']), whole(said['out']), whole(raw['why'])]
  if (situation === undefined || (into === undefined && out === undefined)) throw new Unclear()
  const [kept, sent, shown] = await Promise.all(LAYERS.map((l) => layerOf(raw[l], l, looks.place))) as [Layer, Layer, Layer]
  const layers = [kept, sent, shown]
  if (layers.every((l) => l.is !== 'read')) throw new Unclear()
  const quotes = [...new Set(list(raw['quoted']).flatMap((q) => maybe(q) ?? []))]
  if ([sent, shown].some((l) => l.is === 'read' && saysLost(l.says, quotes))) throw new Unclear()

  const places = layers.flatMap((l) => (l.is === 'read' && l.place ? [l.place] : []))
  const named = await Promise.all(list(raw['files']).map((f) => looks.place(f, undefined)))
  const paths = [...new Set([...places, ...named].flatMap((p) => p.file ?? []))]
  const files = await Promise.all(paths.map(async (path): Promise<ReadFile> => {
    const print = await looks.print(path)
    return { path, ...(print !== undefined && { print }) }
  }))
  const quoted: PeopleRow['quoted'] = []
  for (const words of quotes) {
    const isThere = await looks.words(words)
    quoted.push({ words, ...(isThere !== undefined && { isThere }) })
  }
  const isOfChange = (await Promise.all(places.map((p) => isInChange(p, looks.changed)))).includes(true)
  const terms = raws(raw['terms']).flatMap((t) => {
    const [word, means] = [maybe(t['word']), maybe(t['means'])]
    return word === undefined || means === undefined ? [] : [{ word, means }]
  })
  const since = (['this change', 'before it'] as const).find((s) => s === raw['since'])
  return {
    situation,
    example: { ...(into !== undefined && { in: into }), ...(out !== undefined && { out }) },
    kept,
    sent,
    shown,
    ...(why !== undefined && { why }),
    terms,
    quoted,
    ...(since && { since }),
    ...(isOfChange && { isOfChange }),
    files
  }
}

/** By this a row of a look again is known. Only its case and its spaces may differ. */
export const sameWords = (s: string): string => s.toLowerCase().replace(/[\s.]+/g, ' ').trim()

/** A sentence when Claude says that nobody would notice the change, and undefined when it can be used for nothing: also when no row was clear enough. */
export async function fitPeople(answer: unknown, looks: FitLooks): Promise<Fitted | { nothing: string } | undefined> {
  if (!isRaw(answer) || !Array.isArray(answer['rows'])) return undefined
  const given = answer['rows']
  if (given.length === 0) {
    const nothing = maybe(answer['nothing'])
    return nothing === undefined ? undefined : { nothing }
  }
  const surfaces: Surface[] = []
  for (const raw of raws(answer['surfaces'], MOST.surfaces)) {
    const its = await surfaceOf(raw, looks)
    if (its && !surfaces.some((s) => s.name === its.name)) surfaces.push(its)
  }
  const rows: FittedRow[] = []
  let unclear = Math.max(0, given.length - MOST.rows)
  for (const raw of given.slice(0, MOST.rows)) {
    try {
      const row = await rowOf(isRaw(raw) ? raw : {}, looks)
      if (rows.some((r) => sameWords(r.situation) === sameWords(row.situation))) throw new Unclear()
      rows.push(row)
    } catch (err) {
      if (!(err instanceof Unclear)) throw err
      unclear++
    }
  }
  return { surfaces, rows, unclear }
}
