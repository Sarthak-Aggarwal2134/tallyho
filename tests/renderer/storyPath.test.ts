// The path of a case on the page: how its steps are numbered, what stands in the band of a library, which step a box opens, and what is not on the path.
import { describe, expect, it } from 'vitest'
import type { BoardStory, StoryPath, StoryStep } from '@shared/board'
import { bandsOf, cutName, explainsOf, firstStepOf, numbersOf, offPath, smallOf, testedText } from '../../src/renderer/src/dashboard/board/story/pathParts'

let line = 0
const step = (name: string, over: Partial<StoryStep> = {}): StoryStep => ({ name, file: 'src/a.ts', line: (line += 100), to: line + 20, before: 'ran', now: 'ran', ...over })
const KIT = { library: { name: 'kit', version: '1.0' }, file: 'kit/a.js' }
const STEPS = [step('begin'), step('call'), step('enter', KIT), step('drop', { before: 'absent', isChanged: true }), step('find', { ...KIT, before: 'stopped', now: 'skipped' }), step('save', { before: 'skipped' })]
const path = (over: Partial<StoryPath> = {}): StoryPath => ({ steps: STEPS, ...over })

describe('the numbers', () => {
  it('count the steps that were there before, and one that is new has a plus', () => {
    expect(numbersOf(STEPS)).toEqual(['1', '2', '3', '+', '4', '5'])
  })
})

describe('the band of a library', () => {
  it('goes from its first step to its last, with what of the own code runs inside of it', () => {
    expect(bandsOf(STEPS).map((b) => [b.library?.name, b.steps.map((s) => s.name)])).toEqual([[undefined, ['begin', 'call']], ['kit', ['enter', 'drop', 'find']], [undefined, ['save']]])
  })

  it('is one for each library, and one of another version is another', () => {
    const two = [step('a', KIT), step('b', { library: { name: 'kit', version: '2.0' } }), step('c'), step('d', KIT)]
    expect(bandsOf(two).map((b) => [b.library?.version, b.steps.map((s) => s.name)])).toEqual([['1.0', ['a', 'b', 'c', 'd']]])
    expect(bandsOf([step('a', KIT), step('b', { library: { name: 'other' } })]).map((b) => b.library?.name)).toEqual(['kit', 'other'])
    expect(bandsOf([step('a')]).map((b) => b.library)).toEqual([undefined])
  })
})

describe('the small path', () => {
  const told = (steps: StoryStep[], most?: number): string[] => smallOf(steps, most).map(({ step: s, at, passed }) => `${at} ${s.name}${passed > 0 ? ` +${passed}` : ''}`)

  it('is all of it when it is short', () => {
    expect(told(STEPS)).toEqual(['0 begin', '1 call', '2 enter', '3 drop', '4 find', '5 save'])
    expect(told([step('a'), step('b', { passed: 3, isChanged: true })])).toEqual(['0 a', '1 b +3'])
  })

  const LONG = [step('begin'), step('a'), step('b', { passed: 2 }), step('enter', KIT), step('drop', { before: 'absent', isChanged: true }), step('c', KIT), step('find', { ...KIT, before: 'stopped', now: 'skipped' }), step('save', { before: 'skipped' })]
  it('has six steps of a longer one: those without which nobody understands it, and the others are counted', () => {
    expect(told(LONG)).toEqual(['0 begin', '1 a', '3 enter +3', '4 drop', '6 find +1', '7 save'])
  })

  it('has in its short form four: where the case begins, what is new, where it stopped before, and the end', () => {
    const short = (steps: StoryStep[]): string[] => told(steps, 4)
    expect(short(LONG)).toEqual(['0 begin', '4 drop +5', '6 find +1', '7 save'])
    // The end says how it went on, also when nothing is different there.
    expect(short([step('begin'), step('a'), step('drop', { isChanged: true }), step('b'), step('c'), step('end')])).toEqual(['0 begin', '1 a', '2 drop', '5 end +2'])
    // Of many that changed the new one goes first, and where it stopped is never left out.
    const all = [step('begin'), step('a', { isChanged: true }), step('b', { isChanged: true, before: 'absent' }), step('c', { isChanged: true }), step('find', { before: 'stopped' }), step('end')]
    expect(short(all)).toEqual(['0 begin', '2 b +1', '4 find +1', '5 end'])
    expect(short(all.toSpliced(4, 1))).toEqual(['0 begin', '1 a', '2 b', '4 end +1'])
  })
})

it('the name of a file gives way before its end, so that its middle is cut and never its line', () => {
  expect(['order_exporter.py', 'upload.controller.ts', 'a.ts', 'Dockerfile', 'Containerfile', '.env', 'deployment.configuration'].map(cutName)).toEqual([['order_expor', 'ter.py'], ['upload.control', 'ler.ts'], ['', 'a.ts'], ['', 'Dockerfile'], ['Containerf', 'ile'], ['', '.env'], ['deployment.configurat', 'ion']])
})

describe('the step that a box opens', () => {
  const story: BoardStory = { start: { text: 's', chips: [] }, now: { text: 'n', file: 'src/a.ts', line: 1 }, columns: [{ who: 'w', now: { text: 'e', file: STEPS[5]!.file, line: STEPS[5]!.line } }], explains: [], tests: [], path: path() }
  const opens = (id: Parameters<typeof firstStepOf>[2], over: Partial<BoardStory> = {}): string => STEPS[firstStepOf(story.path!, { ...story, ...over }, id)]!.name

  it('is the one that changed, where it stopped for before, and where it begins for the start', () => {
    expect([opens('now'), opens('before'), opens('start'), opens('before-0')]).toEqual(['drop', 'find', 'begin', 'find'])
  })

  it('is the one at the place of the box, where there is one', () => {
    expect(opens('now-0')).toBe('save')
    expect(opens('now', { now: { text: 'n', file: 'src/a.ts', line: STEPS[3]!.line + 4 } })).toBe('drop')
  })
})

describe('the words at a step', () => {
  it('are those of its own lines, and of the lines of its file that are in no other step', () => {
    const [one, two] = [step('one', { isChanged: true }), step('two', { isChanged: true })]
    const all = [{ file: 'src/a.ts', line: 1, text: 'elsewhere' }, { file: 'src/a.ts', line: two.line + 2, text: 'in two' }, { file: 'src/a.ts', line: one.line + 2, text: 'in one' }, { file: 'src/b.ts', line: one.line, text: 'another file' }]
    expect(explainsOf([one, two], one, all).map((e) => e.text)).toEqual(['in one', 'elsewhere'])
    expect(explainsOf([one, two], two, all).map((e) => e.text)).toEqual(['in two', 'elsewhere'])
  })
})

describe('what else is changed', () => {
  const file = (path: string, added = 3, removed = 1): { path: string; state: 'changed'; added: number; removed: number } => ({ path, state: 'changed', added, removed })

  it('is counted by git: the tests together, and the others by their name', () => {
    const files = [file('src/a.ts'), file('tests/a.test.ts', 40, 0), file('tests/b.test.ts', 53, 0), file('src/config.ts', 2, 0)]
    expect(offPath(files, STEPS)).toEqual(['tests +93', 'config.ts +2'])
    expect(offPath([file('src/a.ts')], STEPS)).toEqual([])
    expect(offPath(undefined, STEPS)).toEqual([])
  })

  it('of many files names two, and of one without lines says only its name', () => {
    expect(offPath([...['one', 'two', 'three', 'four'].map((n) => file(`src/${n}.ts`)), { path: 'a.png', state: 'changed' }], STEPS)).toEqual(['one.ts +3 −1', 'two.ts +3 −1', '3 more files'])
    expect(offPath([{ path: 'a.png', state: 'new' }], STEPS)).toEqual(['a.png'])
  })
})

it('what the tests run is said by the numbers, and by the names where one has none', () => {
  expect(testedText(path({ tested: { from: 1, to: 4 } }))).toBe('Steps 2 to 4.')
  expect(testedText(path({ tested: { from: 1, to: 1 } }))).toBe('Step 2.')
  expect(testedText(path({ tested: { from: 3, to: 5, says: 'Only the model is a stand-in.' } }))).toBe('From drop to save. Only the model is a stand-in.')
  expect(testedText(path({ tested: { says: 'All of it.' } }))).toBe('All of it.')
  expect(testedText(path())).toBeUndefined()
})
