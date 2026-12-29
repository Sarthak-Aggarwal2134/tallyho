// The path of a story's case, from what Claude answered. A step that main does not find in the files goes, and so does the whole path when the step
// that changed is not among them. The order and how far the case came are Claude's word, as far as they can be true.
import { STORY_CHARS, STORY_LIMITS, type StepMark, type StoryPath, type StoryStep } from '@shared/board'
import { field, fitting, isRaw, rawList, words, type Raw } from './answer'
import { wordOf, type StepLook } from './steps'

/** As the prompt has them. */
const MARKS: Record<string, StepMark> = { ran: 'ran', stopped: 'stopped', 'not reached': 'skipped', 'not there': 'absent' }
const markOf = (v: unknown): StepMark | undefined => (typeof v === 'string' && Object.hasOwn(MARKS, v) ? MARKS[v] : undefined)
const MOST_PASSED = 99
/** Marked lines of one step. */
const MOST_MARKED = 12

function keyOf(v: unknown, { line, to = line }: Pick<StoryStep, 'line' | 'to'>): StoryStep['key'] {
  const [from, until = from] = Array.isArray(v) ? (v as unknown[]) : [v]
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(until)) return undefined
  const [first, last] = [from as number, until as number]
  return first >= line && last >= first && last <= to ? { line: first, to: Math.min(last, first + MOST_MARKED - 1) } : undefined
}

async function stepOf(raw: Raw, look: StepLook): Promise<StoryStep | undefined> {
  const [before, now] = [markOf(raw['before']), markOf(raw['now'])]
  if (!before || !now) return undefined
  const found = await look({ name: raw['name'], file: raw['file'], line: raw['line'], library: raw['library'] })
  if (!found) return undefined
  const { passed } = raw
  const { wasThere, ...its } = found
  const key = keyOf(raw['mark'], found)
  return {
    ...its,
    // It is there now, and whether it was there before says git, by its first line. Claude's word counts where that cannot tell.
    before: wasThere === false ? 'absent' : before === 'absent' && (wasThere || (!its.isChanged && !its.isUnsure)) ? 'skipped' : before,
    now: now === 'absent' ? 'skipped' : now,
    ...field('as', words(raw['as'], STORY_CHARS.stepAs)),
    ...field('says', words(raw['says'], STORY_CHARS.stepSays)),
    ...field('was', words(raw['was'], STORY_CHARS.stepSays)),
    ...field('is', words(raw['is'], STORY_CHARS.stepSays)),
    ...(key && { key }),
    ...(Number.isSafeInteger(passed) && (passed as number) > 0 && (passed as number) <= MOST_PASSED && { passed: passed as number })
  }
}

/** The steps without which the case cannot be understood stay: what changed, where it stopped, where it begins, what is reached for the first time, where it goes into a library. */
function weightOf(steps: readonly StoryStep[], s: StoryStep, at: number): number {
  if (s.isChanged) return 5
  if (s.before === 'stopped' || s.now === 'stopped') return 4
  if (at === 0) return 3
  if (s.before !== s.now) return 2
  return s.library && steps[at - 1]?.library?.name !== s.library.name ? 1 : 0
}
function folded(steps: StoryStep[]): StoryStep[] {
  const kept = new Set(fitting(steps, STORY_LIMITS.steps, (s, at) => weightOf(steps, s, at)))
  let passed = 0
  return steps.flatMap((s) => {
    passed += s.passed ?? 0
    if (!kept.has(s)) {
      passed++
      return []
    }
    const its = { ...s, ...(passed > 0 && { passed: Math.min(passed, MOST_PASSED) }) }
    passed = 0
    return [its]
  })
}

export async function fitPath(v: unknown, look: StepLook): Promise<StoryPath | undefined> {
  if (!isRaw(v)) return undefined
  const all = (await Promise.all(rawList(v['steps']).map((raw) => (isRaw(raw) ? stepOf(raw, look) : undefined)))).filter((s) => s !== undefined)
  const steps = folded(all.filter((s, i) => all.findIndex((x) => x.file === s.file && x.line === s.line) === i))
  if (steps.length < 2 || !steps.some((s) => s.isChanged)) return undefined
  const placeOf = (name: unknown): number | undefined => {
    if (typeof name !== 'string') return undefined
    const at = steps.findIndex((s) => s.name === name.replace(/\(.*$/s, ''))
    // The step can have lost what stood before its name.
    const same = at < 0 ? steps.flatMap((s, i) => (wordOf(s.name) === wordOf(name) ? [i] : [])) : [at]
    return same.length === 1 ? same[0] : undefined
  }
  const [caught, stopped] = [placeOf(v['caught']), steps.findIndex((s) => s.before === 'stopped' || s.now === 'stopped')]
  const tested = isRaw(v['tested']) ? v['tested'] : {}
  const [from, to, says] = [placeOf(tested['from']), placeOf(tested['to']), words(tested['says'], STORY_CHARS.tested)]
  const range = from !== undefined && to !== undefined && from <= to ? { from, to } : undefined
  return { steps, ...(caught !== undefined && caught <= stopped && { caught }), ...((range || says !== undefined) && { tested: { ...range, ...field('says', says) } }) }
}
