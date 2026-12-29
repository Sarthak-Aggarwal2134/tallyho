// From what Claude answered to a board (src/shared/board.ts): within its limits, in plain text, with no place that is not there and no change
// that is none. What it left out is left out, and never guessed.
import { BOARD_CHARS, BOARD_KINDS, BOARD_LIMITS, hasChanged, STORY_CHARS, type BoardCase, type BoardKind, type BoardNeighbour, type BoardService, type BoardStep, type BoardValue, type Drawn } from '@shared/board'
import { cut, field, fitting, isRaw, listOf, plain, rawList, signAt, textOf, words, type Raw } from './answer'
import { fitStory, goodOrBad, testOf } from './fitStory'
import type { PlaceLook } from './places'
import type { StepLook } from './steps'

/** What stays before the place where two long values begin to differ. */
const BEFORE_CHANGE = 10

const kindOf = (v: unknown): BoardKind => BOARD_KINDS.find((k) => k === String(v).toLowerCase()) ?? 'service'
const SAMPLES: Record<string, NonNullable<BoardNeighbour['sample']>> = { test: 'test', code: 'code', 'made up': 'made-up', 'made-up': 'made-up' }

/** Two texts, before and now. Those that differ only behind the cut are shown from there on. */
function cutBoth(was: string | undefined, is: string | undefined, max: number): [before: string | undefined, now: string | undefined] {
  const cutOne = (s: string | undefined): string | undefined => s && cut(s, max)
  const [before, now] = [cutOne(was), cutOne(is)]
  if (was === undefined || is === undefined || was === is || before !== now) return [before, now]
  let at = 0
  while (was[at] === is[at]) at++
  const from = signAt(was, Math.max(0, at - BEFORE_CHANGE))
  return [cutOne(`…${was.slice(from)}`), cutOne(`…${is.slice(from)}`)]
}

/** What a value was and what it is. An empty `same` beside one of the other two is only a field that was filled in. */
function sidesOf({ same, before, now }: Raw): [was: string | undefined, is: string | undefined] {
  const [both, was, is] = [textOf(same), textOf(before), textOf(now)]
  return both || (was === undefined && is === undefined) ? [both, both] : [was, is]
}
function valueOf(raw: Raw): BoardValue | undefined {
  const name = words(raw['name'], BOARD_CHARS.name)
  if (name === undefined) return undefined
  const [was, is] = sidesOf(raw)
  // As with one space more: nobody would see it, and "the same" would be wrong.
  if (!textOf(raw['same']) && was !== undefined && was === is && String(raw['before']) !== String(raw['now'])) return undefined
  const [before, now] = cutBoth(was, is, BOARD_CHARS.value)
  return { name, ...field('type', words(raw['type'], BOARD_CHARS.type)), ...field('before', before), ...field('now', now), ...(raw['fails'] === true && before !== undefined && before !== now && { fails: true as const }) }
}
/** What changed goes last. Where there was an old value one stays, or the line would look new. */
function valuesOf(all: BoardValue[], max: number): BoardValue[] {
  const isOld = (x: BoardValue): boolean => x.before !== undefined
  const shown = fitting(all, max, (x) => Number(hasChanged(x)))
  if (shown.some(isOld)) return shown
  const old = all.find((x) => isOld(x) && hasChanged(x)) ?? all.find(isOld)
  return old ? fitting(all, max, (x) => (x === old ? 2 : Number(hasChanged(x)))) : shown
}
/** Whether the whole line is new or gone, as Claude says it: not when a call or one of its values, shown or not, was there before, or is there now. */
function markOf(raw: Raw, howBefore: string | undefined): BoardNeighbour['mark'] {
  const mark = String(raw['mark']).toLowerCase()
  if ((mark !== 'new' && mark !== 'gone') || (mark === 'new' && howBefore !== undefined)) return undefined
  const other = mark === 'new' ? 0 : 1
  return [...rawList(raw['in']), ...rawList(raw['out'])].some((v) => isRaw(v) && sidesOf(v)[other] !== undefined) ? undefined : mark
}

/** How often is a number, or it is left out. */
const NUMBER = /\d/
async function casesOf(v: unknown, look: PlaceLook): Promise<BoardCase[]> {
  const all = listOf(v, (raw) => {
    const when = words(raw['when'], BOARD_CHARS.line)
    const [before, now] = cutBoth(plain(raw['before']), plain(raw['now']), BOARD_CHARS.line)
    if (when === undefined || (before === undefined && now === undefined)) return undefined
    const [was, is, often] = [goodOrBad(raw['was']), goodOrBad(raw['is']), words(raw['often'], STORY_CHARS.often)]
    const note = words(raw['means'], STORY_CHARS.note)
    const its: BoardCase = { when, ...field('before', before), ...(now !== before && field('now', now)), ...(note !== before && note !== now && field('note', note)), ...(was && { was }), ...(is && { is }), ...(raw['isRisk'] === true && { isRisk: true as const }), ...(often !== undefined && NUMBER.test(often) && { often }) }
    return { raw, its }
  })
  const kept = fitting(all, BOARD_LIMITS.cases, ({ its }) => (its.isRisk ? 2 : Number(its.now !== undefined)))
  return Promise.all(kept.map(async ({ raw, its }) => {
    const test = await testOf(raw['test'], look)
    return { ...its, ...(test !== undefined && { test }) }
  }))
}

/** The new one and the one that failed stay, then the last, which says how it ended. */
async function stepsOf(v: unknown, mark: NonNullable<BoardStep['mark']>, look?: PlaceLook): Promise<BoardStep[]> {
  const steps = listOf(v, (raw) => {
    const text = words(raw['text'], BOARD_CHARS.text)
    return text === undefined ? undefined : { raw, step: { text, ...(raw['mark'] === mark && { mark }) } }
  })
  const kept = fitting(steps, BOARD_LIMITS.steps, ({ step }, at) => (step.mark ? 2 : at === steps.length - 1 ? 1 : 0))
  return Promise.all(kept.map(async ({ raw, step }) => ({ ...step, ...(await look?.(raw['file'], raw['line'])) })))
}

async function neighboursOf(v: unknown, look: PlaceLook): Promise<BoardNeighbour[]> {
  const all = listOf(v, (raw) => {
    const name = words(raw['name'], BOARD_CHARS.name)
    if (name === undefined) return undefined
    const sample = SAMPLES[String(raw['sample']).toLowerCase()]
    const [was, how] = cutBoth(plain(raw['howBefore']), plain(raw['how']), BOARD_CHARS.how)
    const howBefore = was === how ? undefined : was
    const mark = markOf(raw, howBefore)
    const neighbour: BoardNeighbour = {
      name,
      ...field('does', words(raw['does'], BOARD_CHARS.does)),
      kind: kindOf(raw['kind']),
      ...(mark && { mark }),
      ...field('how', how),
      ...field('howBefore', howBefore),
      in: valuesOf(listOf(raw['in'], valueOf), BOARD_LIMITS.values),
      out: valuesOf(listOf(raw['out'], valueOf), BOARD_LIMITS.values),
      ...(sample && { sample }),
      wrong: rawList(raw['wrong']).flatMap((w) => words(w, BOARD_CHARS.line) ?? []).slice(0, BOARD_LIMITS.wrong)
    }
    return { raw, neighbour }
  })
  const kept = fitting(all, BOARD_LIMITS.neighbours, ({ neighbour: n }) => Number(n.mark !== undefined || n.howBefore !== undefined || [...n.in, ...n.out].some(hasChanged)))
  return Promise.all(kept.map(async ({ raw, neighbour }) => ({ ...neighbour, ...(await look(raw['file'], raw['line'])) })))
}

async function serviceOf(raw: Raw, name: string, look: PlaceLook, findStep?: StepLook): Promise<BoardService> {
  const [was, now, calledBy, calls, place, story] = await Promise.all([
    // Its code is gone, so it has no place.
    stepsOf(raw['before'], 'fails'),
    stepsOf(raw['now'], 'new', look),
    neighboursOf(raw['calledBy'], look),
    neighboursOf(raw['calls'], look),
    look(raw['file'], raw['line']),
    fitStory(raw['story'], look, findStep)
  ])
  // What went well before is told by what happens now.
  const before = was.filter((x) => x.mark === 'fails')
  // The name of one says nothing alone.
  const facts = listOf(raw['facts'], valueOf).filter((f) => f.before !== undefined || f.now !== undefined)
  return { name, ...field('does', words(raw['does'], BOARD_CHARS.does)), ...field('situation', words(raw['situation'], BOARD_CHARS.situation)), kind: kindOf(raw['kind']), ...place, before, now, facts: valuesOf(facts, BOARD_LIMITS.facts), calledBy, calls, ...(story && { story }) }
}

/** Undefined for an answer of which nothing can be used: that is no word on whether somebody would notice the change. */
export async function fitBoard(answer: unknown, look: PlaceLook, findStep?: StepLook): Promise<Drawn | undefined> {
  if (!isRaw(answer) || !Array.isArray(answer['services'])) return undefined
  if (answer['services'].length === 0) return { kind: 'nothing', why: words(answer['why'], BOARD_CHARS.line) ?? 'Claude found nothing that works differently now.' }
  const named = listOf(answer['services'], (raw) => {
    const name = words(raw['name'], BOARD_CHARS.name)
    return name === undefined ? undefined : { raw, name }
  }).slice(0, BOARD_LIMITS.services)
  if (named.length === 0) return undefined
  const [services, cases] = await Promise.all([Promise.all(named.map(({ raw, name }) => serviceOf(raw, name, look, findStep))), casesOf(answer['cases'], look)])
  return {
    kind: 'board',
    board: {
      headline: words(answer['headline'], BOARD_CHARS.headline) ?? named[0]!.name,
      services,
      cases,
      ...field('casesOf', words(answer['casesOf'], STORY_CHARS.subject)),
      ...field('oftenIn', words(answer['oftenIn'], STORY_CHARS.often)),
      ...field('watch', words(answer['watch'], BOARD_CHARS.line))
    }
  }
}
