// The path of a case, from what Claude answered: only steps that main has found, with marks that can be true, and never without the step that changed.
import { describe, expect, it } from 'vitest'
import { STORY_CHARS, STORY_LIMITS, type StoryPath, type StoryStep } from '@shared/board'
import { fitPath } from '../../src/main/board/fitPath'
import type { FoundStep } from '../../src/main/board/steps'

type Raw = Record<string, unknown>
/** Every one of them is found, but for "ghost". One with "new" in its name has changed, with "unsure" it may have, and "lib" is of a library. By git "come" was not there before, and "old" was. */
const look = async ({ name, file, line }: Raw): Promise<FoundStep | undefined> => {
  const its = String(name)
  if (its.startsWith('ghost')) return undefined
  return { name: its, file: String(file), line: line as number, to: (line as number) + 9, print: 'p', ...(its.startsWith('lib') ? { library: { name: 'kit', version: '1.0' } } : its.includes('new') && { isChanged: true as const }), ...(its.includes('unsure') && { isUnsure: true as const }), ...(its.includes('come') && { wasThere: false }), ...(its.includes('old') && { wasThere: true }) }
}
let line = 0
const step = (name: string, before = 'ran', now = 'ran', more: Raw = {}): Raw => ({ name, file: 'src/a.ts', line: (line += 100), before, now, ...more })
const fit = (steps: unknown, more: Raw = {}): Promise<StoryPath | undefined> => fitPath({ steps, ...more }, look)
const told = (p: StoryPath | undefined): string[] | undefined => p?.steps.map((s) => `${s.name} ${s.before} ${s.now}${s.passed ? ` +${s.passed}` : ''}`)

const GOOD = [step('begin'), step('new_drop', 'not there', 'ran'), step('lib_find', 'stopped', 'not reached'), step('save', 'not reached', 'ran')]

describe('a path', () => {
  it('has its steps in their order, with how far the case came before and now', async () => {
    expect(told(await fit(GOOD))).toEqual(['begin ran ran', 'new_drop absent ran', 'lib_find stopped skipped', 'save skipped ran'])
    const [begin, , find] = (await fit(GOOD))!.steps
    expect(begin).toEqual({ name: 'begin', file: 'src/a.ts', line: GOOD[0]!['line'], to: (GOOD[0]!['line'] as number) + 9, print: 'p', before: 'ran', now: 'ran' })
    expect(find!.library).toEqual({ name: 'kit', version: '1.0' })
  })

  it('loses a step that main cannot find, and all of it is gone without the one that changed', async () => {
    expect(told(await fit([...GOOD, step('ghost')]))).toHaveLength(4)
    expect(await fit([step('begin'), step('ghost_new', 'not there', 'ran'), step('save')])).toBeUndefined()
    expect(await fit([step('new_alone')])).toBeUndefined()
    for (const none of [undefined, null, 'x', [], [7, null, {}]]) expect(await fit(none)).toBeUndefined()
    expect(await fitPath(undefined, look)).toBeUndefined()
  })

  it('says of code that is there, and that nobody changed, neither that it was not there nor that it is not', async () => {
    expect(told(await fit([step('begin', 'not there'), step('new_a', 'ran', 'not there'), step('lib_b', 'not there')]))).toEqual(['begin skipped ran', 'new_a ran skipped', 'lib_b skipped ran'])
  })

  it('has from git whether a step was there before, and from Claude only where that cannot tell', async () => {
    expect(told(await fit([step('new_come', 'ran'), step('new_old', 'not there'), step('new_a', 'not there'), step('unsure_b', 'not there')]))).toEqual(['new_come absent ran', 'new_old skipped ran', 'new_a absent ran', 'unsure_b absent ran'])
    expect((await fit([step('new_come'), step('unsure_b')]))!.steps.map((s) => [s.isUnsure, 'wasThere' in s])).toEqual([[undefined, false], [true, false]])
  })

  it('is none when no step is known to have changed, also when one may have', async () => {
    expect(await fit([step('begin'), step('unsure_a'), step('save')])).toBeUndefined()
  })

  it('has no step of which Claude does not say how far it came', async () => {
    expect(told(await fit([...GOOD, step('a', 'maybe'), { name: 'b', file: 'src/a.ts', line: 1 }]))).toHaveLength(4)
  })

  it('has each step once', async () => {
    expect(told(await fit([...GOOD, GOOD[0]]))).toHaveLength(4)
  })
})

describe('more than there is room for', () => {
  it('goes where the case only passes through, and is counted at the next one that stays', async () => {
    const steps = [step('begin'), step('a'), step('b', 'ran', 'ran', { passed: 3 }), step('c'), step('new_one', 'not there', 'ran'), step('d'), step('lib_in'), step('lib_deep'), step('lib_find', 'stopped', 'not reached'), step('save', 'not reached', 'ran'), step('new_two')]
    const path = await fit(steps)
    expect(path!.steps).toHaveLength(STORY_LIMITS.steps)
    expect(told(path)).toEqual(['begin ran ran', 'a ran ran', 'b ran ran +3', 'new_one absent ran +1', 'lib_in ran ran +1', 'lib_find stopped skipped +1', 'save skipped ran', 'new_two ran ran'])
  })

  it('counts only what is a number of steps', async () => {
    for (const passed of [0, -1, 1.5, 'many', 1000]) expect((await fit([step('begin'), step('new_a', 'ran', 'ran', { passed })]))!.steps[1]).not.toHaveProperty('passed')
  })
})

describe('what is said of it', () => {
  it('names the steps by their place: where the error was caught, and what the tests run', async () => {
    const path = await fit(GOOD, { caught: 'begin()', tested: { from: 'new_drop', to: 'save', says: 'Only the storage is a stand-in.' } })
    expect([path!.caught, path!.tested]).toEqual([0, { from: 1, to: 3, says: 'Only the storage is a stand-in.' }])
  })

  it('leaves out what it cannot tell', async () => {
    expect(await fit(GOOD, { caught: 'ghost' })).not.toHaveProperty('caught')
    // Nothing stopped, so nothing was caught.
    expect(await fit([step('begin'), step('new_a')], { caught: 'begin' })).not.toHaveProperty('caught')
    // Behind the step that stopped nobody can have caught it.
    expect(await fit(GOOD, { caught: 'save' })).not.toHaveProperty('caught')
    for (const tested of [{ from: 'save', to: 'begin' }, { from: 'ghost', to: 'save' }, 7, {}]) expect(await fit(GOOD, { tested })).not.toHaveProperty('tested')
    expect((await fit(GOOD, { tested: { from: 'ghost', to: 'save', says: 'All of it.' } }))!.tested).toEqual({ says: 'All of it.' })
  })

  it('stays within its lengths, and marks only lines of the step', async () => {
    const long = 'word '.repeat(100)
    const at = GOOD[2]!['line'] as number
    const one = async (more: Raw): Promise<StoryStep> => (await fit([GOOD[0], GOOD[1], { ...GOOD[2], ...more }]))!.steps[2]!
    const s = await one({ says: long, was: long, is: long, as: long, mark: [at + 2, at + 4] })
    for (const text of [s.says, s.was, s.is]) expect(text!.length).toBeLessThanOrEqual(STORY_CHARS.stepSays)
    expect(s.as!.length).toBeLessThanOrEqual(STORY_CHARS.stepAs)
    expect(s.key).toEqual({ line: at + 2, to: at + 4 })
    expect((await one({ mark: [at + 3] })).key).toEqual({ line: at + 3, to: at + 3 })
    expect((await one({ mark: at + 3 })).key).toEqual({ line: at + 3, to: at + 3 })
    for (const mark of [[at - 1, at + 2], [at + 30], ['x'], [], [at + 4, at + 2], null]) expect(await one({ mark })).not.toHaveProperty('key')
  })
})
