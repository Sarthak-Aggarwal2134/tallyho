// The story of a board, from what Claude answered: only what holds together. A box without its sentence, an end without its lane, a number without
// where it stands, and a place that is not in the ticket's folder go, and nothing takes their place.
import { STORY_CHARS, STORY_LIMITS, type BoardPlace, type BoardStory, type StoryBox, type StoryChip, type StoryColumn, type StoryEnd, type StoryMeasure, type StoryTest } from '@shared/board'
import { field, isRaw, listOf, rawList, textOf, words, type Raw } from './answer'
import { fitPath } from './fitPath'
import type { PlaceLook } from './places'
import type { StepLook } from './steps'

const C = STORY_CHARS
const NUMBER = /\d/
/** Of the chips in one box. */
const MOST_IN_BOX = 2

export const goodOrBad = (v: unknown): 'good' | 'bad' | undefined => (v === 'good' || v === 'bad' ? v : undefined)
/** Whether a test covers it: where it stands, or that Claude has looked and found none. A place that is not there says nothing. */
export async function testOf(v: unknown, look: PlaceLook): Promise<StoryTest | undefined> {
  if (!isRaw(v)) return undefined
  const place = await look(v['file'], v['line'])
  return place.file !== undefined ? place : v['none'] === true ? 'none' : undefined
}

/** Words of the sentence, letter for letter as it is shown. */
const keyOf = (text: string, v: unknown): string | undefined => {
  const key = textOf(v)
  return key !== undefined && key !== '' && text.includes(key) ? key : undefined
}

function chipsOf(v: unknown): StoryChip[] {
  const all = listOf(v, (raw): StoryChip | undefined => {
    const text = words(raw['text'], C.chip)
    return text === undefined ? undefined : { text, ...field('real', words(raw['real'], C.chip)) }
  })
  return all.filter((c, i) => all.findIndex((x) => x.text === c.text) === i).slice(0, STORY_LIMITS.chips)
}
/** Which of the start these are, as Claude names them by their text. */
function numbersOf(v: unknown, chips: readonly StoryChip[]): number[] {
  const named = rawList(v).flatMap((x) => (typeof x === 'string' ? (words(x, C.chip) ?? []) : []))
  return chips.flatMap((c, i) => (named.some((n) => n.toLowerCase() === c.text.toLowerCase()) ? [i] : []))
}

/** Undefined without its sentence. `second`: what Claude calls the words below it: how it comes to that, or what follows. They stay out when they say the same. */
function boxOf(v: unknown, most: number, chips: readonly StoryChip[], second: 'note' | 'how' | 'means'): StoryBox | undefined {
  if (!isRaw(v)) return undefined
  const text = words(v['text'], most)
  if (text === undefined) return undefined
  const note = words(v[second], second === 'means' ? C.means : C.note)
  const keeps = numbersOf(v['keeps'], chips).slice(0, MOST_IN_BOX)
  const drops = numbersOf(v['drops'], chips).filter((i) => !keeps.includes(i)).slice(0, MOST_IN_BOX - keeps.length)
  return { ...field('who', words(v['who'], C.who)), text, ...field('key', keyOf(text, v['key'])), ...field('real', words(v['real'], C.real)), ...field('note', note === text ? undefined : note), ...(keeps.length > 0 && { keeps }), ...(drops.length > 0 && { drops }) }
}
const placed = async (box: StoryBox | undefined, v: unknown, look: PlaceLook): Promise<StoryBox | undefined> => box && { ...box, ...(isRaw(v) ? await look(v['file'], v['line']) : {}) }

async function endOf(v: unknown, chips: readonly StoryChip[], look: PlaceLook): Promise<StoryEnd | undefined> {
  const box = await placed(boxOf(v, C.end, chips, 'means'), v, look)
  const is = isRaw(v) ? goodOrBad(v['is']) : undefined
  return box && { ...box, ...(is && { is }) }
}

function measureOf(v: unknown): StoryMeasure | 'none' {
  if (!isRaw(v)) return 'none'
  const { before, now } = v
  const [what, unit, how, by] = [words(v['what'], C.measure), words(v['unit'], C.unit), words(v['how'], C.note), words(v['by'], C.who)]
  const isAmount = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0
  return isAmount(before) && isAmount(now) && what && unit && how && by ? { what, unit, before, now, how, by } : 'none'
}

/** Never without where its number stands. */
function sizeOf(v: unknown): BoardStory['size'] {
  if (!isRaw(v)) return undefined
  const [text, more, from] = [words(v['text'], C.size), words(v['more'], C.size), words(v['from'], C.from)]
  if (text === undefined || from === undefined || !NUMBER.test(text)) return undefined
  return { text, ...field('key', keyOf(text, v['key'])), ...(more !== undefined && { more, ...field('moreKey', keyOf(more, v['moreKey'])) }), from }
}

async function riskOf(v: unknown, look: PlaceLook): Promise<BoardStory['risk']> {
  if (!isRaw(v)) return undefined
  const text = words(v['text'], C.risk)
  if (text === undefined) return v['none'] === true ? 'none' : undefined
  const [place, test] = await Promise.all([look(v['file'], v['line']), testOf(v['test'], look)])
  return { text, ...field('example', words(v['example'], C.example)), ...place, ...(test !== undefined && { test }) }
}

/** The words that the page puts before it. */
const WHEN = /^(if|when)\s+/i
function otherOf(v: unknown): BoardStory['other'] {
  if (!isRaw(v)) return undefined
  const [when, text] = [words(textOf(v['when'])?.replace(WHEN, ''), C.when), words(v['text'], C.foot)]
  return when === undefined || text === undefined ? undefined : { when, text }
}

/** Entries that stand somewhere: `of` makes one of its words and its place, or none. */
async function thereOf<T>(v: unknown, most: number, look: PlaceLook, of: (raw: Raw, place: BoardPlace) => T | undefined): Promise<T[]> {
  const all = await Promise.all(listOf(v, (raw) => look(raw['file'], raw['line']).then((place) => of(raw, place))))
  return all.filter((x) => x !== undefined).slice(0, most) as T[]
}

/** Undefined when there is no start, or nothing that happens now: then there is nothing to tell, and the rest of the board stays. Without `steps` it has no path. */
export async function fitStory(v: unknown, look: PlaceLook, steps?: StepLook): Promise<BoardStory | undefined> {
  if (!isRaw(v) || !isRaw(v['start'])) return undefined
  const chips = chipsOf(v['start']['chips'])
  const start = boxOf(v['start'], C.start, chips, 'note')
  const [now, before] = await Promise.all([placed(boxOf(v['now'], C.does, chips, 'how'), v['now'], look), placed(boxOf(v['before'], C.does, chips, 'how'), v['before'], look)])
  if (!start || !now) return undefined
  const kind = v['kind'] === 'new' || v['kind'] === 'faster' ? v['kind'] : undefined
  const measure = kind === 'faster' ? measureOf(v['measure']) : undefined
  /** Nobody may call it good that something is faster before somebody has measured it. */
  const isUnproven = kind === 'faster' && (measure === undefined || measure === 'none' || measure.now >= measure.before)
  const columns = await Promise.all(
    listOf(v['ends'], (raw) => {
      const who = words(raw['who'], C.who)
      return who === undefined ? undefined : { raw, who }
    }).map(async ({ raw, who }): Promise<StoryColumn> => {
      const [was, is] = await Promise.all([before && kind !== 'new' ? endOf(raw['before'], chips, look) : undefined, endOf(raw['now'], chips, look)])
      if (is && isUnproven && is.is === 'good') delete is.is
      return { who, ...field('verb', words(raw['verb'], C.verb)), ...(was && { before: was }), ...(is && { now: is }) }
    })
  )
  const [path, risk, explains, tests] = await Promise.all([
    steps && fitPath(v['path'], steps),
    riskOf(v['risk'], look),
    thereOf(v['explains'], STORY_LIMITS.explains, look, (raw, { file, line }) => {
      const text = words(raw['text'], C.explain)
      return text === undefined || file === undefined || line === undefined ? undefined : { file, line, text }
    }),
    thereOf(v['tests'], STORY_LIMITS.tests, look, (raw, place) => {
      const says = words(raw['says'], C.test)
      return says === undefined || place.file === undefined ? undefined : { says, ...place }
    })
  ])
  const printed = await Promise.all(explains.map(async (e) => ({ ...e, ...field('print', await look.printAt?.(e)) })))
  const [size, other, know] = [sizeOf(v['size']), otherOf(v['other']), isRaw(v['know']) ? v['know'] : {}]
  const trap = words(know['text'], C.know)
  return {
    ...(kind && { kind }),
    start: { ...start, chips },
    ...(before && { before }),
    now,
    columns: columns.filter((c) => c.before || c.now).slice(0, STORY_LIMITS.columns),
    ...(size && { size }),
    ...(measure !== undefined && { measure }),
    ...(risk !== undefined && { risk }),
    ...(other && { other }),
    ...field('stays', words(v['stays'], C.foot)),
    ...field('whyHere', words(v['whyHere'], C.whyHere)),
    explains: printed,
    ...(trap !== undefined && { know: { text: trap, ...((know['by'] === 'author' || know['by'] === 'code') && { by: know['by'] }) } }),
    tests,
    ...(path ? { path } : steps && isRaw(v['path']) && listOf(v['path']['steps'], (raw) => raw).length > 0 && { isPathLost: true as const })
  }
}
