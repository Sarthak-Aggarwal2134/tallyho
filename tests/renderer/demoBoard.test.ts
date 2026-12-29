// The boards of the preview, by which the picture is judged: each is one that main lets through, and "full" is as much as there can be.
import { describe, expect, it } from 'vitest'
import { BOARD_CHARS, BOARD_LIMITS, STORY_CHARS, STORY_LIMITS, type Board, type BoardNeighbour, type BoardStory, type BoardValue, type StoryBox } from '@shared/board'
import { createDemoBoards, DEMO_BOARDS } from '../../src/renderer/src/preview/demoBoard'

async function boardOf(name: string): Promise<Board | null> {
  const { kept } = await createDemoBoards({ board: name, now: () => 1_797_900_000_000, speed: 1, isStory: () => true }).read('t')
  return kept?.drawn.kind === 'board' ? kept.drawn.board : null
}
const over = (what: string, words: string | undefined, most: number): string[] => ((words?.length ?? 0) > most ? [`${what}: ${words!.length} of ${most}`] : [])
const more = (what: string, all: readonly unknown[], most: number): string[] => (all.length > most ? [`${what}: ${all.length} of ${most}`] : [])
const ofValue = (v: BoardValue): string[] => [...over('name', v.name, BOARD_CHARS.name), ...over('type', v.type, BOARD_CHARS.type), ...over('before', v.before, BOARD_CHARS.value), ...over('now', v.now, BOARD_CHARS.value)]
const ofNeighbour = (n: BoardNeighbour): string[] => [
  ...over('name', n.name, BOARD_CHARS.name),
  ...over('does', n.does, BOARD_CHARS.does),
  ...over('how', n.how, BOARD_CHARS.how),
  ...over('howBefore', n.howBefore, BOARD_CHARS.how),
  ...more('in', n.in, BOARD_LIMITS.values),
  ...more('out', n.out, BOARD_LIMITS.values),
  ...more('wrong', n.wrong, BOARD_LIMITS.wrong),
  ...n.wrong.flatMap((w) => over('wrong', w, BOARD_CHARS.line)),
  ...[...n.in, ...n.out].flatMap(ofValue)
]
/** What `fitStory()` would cut, or take away. */
const ofStory = (s: BoardStory): string[] => {
  const C = STORY_CHARS
  const box = (what: string, b: StoryBox | undefined, most: number, note: number = C.note): string[] => (b ? [...over(what, b.text, most), ...over(`${what} who`, b.who, C.who), ...over(`${what} real`, b.real, C.real), ...over(`${what} note`, b.note, note), ...(b.key !== undefined && !b.text.includes(b.key) ? [`${what}: no key`] : [])] : [])
  const risk = typeof s.risk === 'object' ? s.risk : undefined
  return [
    ...box('start', s.start, C.start),
    ...more('chips', s.start.chips, STORY_LIMITS.chips),
    ...s.start.chips.flatMap((c) => [...over('chip', c.text, C.chip), ...over('chip', c.real, C.chip)]),
    ...box('before', s.before, C.does),
    ...box('now', s.now, C.does),
    ...more('columns', s.columns, STORY_LIMITS.columns),
    ...s.columns.flatMap((c) => [...over('who', c.who, C.who), ...over('verb', c.verb, C.verb), ...box('end', c.before, C.end, C.means), ...box('end', c.now, C.end, C.means)]),
    ...[s.size?.text, s.size?.more].flatMap((w) => over('size', w, C.size)),
    ...over('from', s.size?.from, C.from),
    ...over('risk', risk?.text, C.risk),
    ...over('example', risk?.example, C.example),
    ...over('when', s.other?.when, C.when),
    ...[s.other?.text, s.stays].flatMap((w) => over('foot', w, C.foot)),
    ...over('whyHere', s.whyHere, C.whyHere),
    ...over('know', s.know?.text, C.know),
    ...more('explains', s.explains, STORY_LIMITS.explains),
    ...s.explains.flatMap((e) => over('explain', e.text, C.explain)),
    ...more('tests', s.tests, STORY_LIMITS.tests),
    ...s.tests.flatMap((t) => over('test', t.says, C.test)),
    ...more('steps', s.path?.steps ?? [], STORY_LIMITS.steps),
    ...(s.path?.steps ?? []).flatMap((x) => [...over('as', x.as, C.stepAs), ...[x.says, x.was, x.is].flatMap((w) => over('step', w, C.stepSays))]),
    ...over('tested', s.path?.tested?.says, C.tested),
    ...(s.path && !s.path.steps.some((x) => x.isChanged) ? ['path: nothing changed on it'] : [])
  ]
}
const tooMuch = (b: Board): string[] => [
  ...over('headline', b.headline, BOARD_CHARS.headline),
  ...over('watch', b.watch, BOARD_CHARS.line),
  ...more('services', b.services, BOARD_LIMITS.services),
  ...more('cases', b.cases, BOARD_LIMITS.cases),
  ...b.cases.flatMap((c) => [c.when, c.before, c.now].flatMap((w) => over('case', w, BOARD_CHARS.line))),
  ...b.services.flatMap((s) => [
    ...(s.story ? ofStory(s.story) : []),
    ...over('name', s.name, BOARD_CHARS.name),
    ...over('does', s.does, BOARD_CHARS.does),
    ...over('situation', s.situation, BOARD_CHARS.situation),
    ...s.before.filter((x) => x.mark !== 'fails').map((x) => `a step of before that went well: ${x.text}`),
    ...[s.before, s.now].flatMap((steps) => [...more('steps', steps, BOARD_LIMITS.steps), ...steps.flatMap((x) => over('step', x.text, BOARD_CHARS.text))]),
    ...more('facts', s.facts, BOARD_LIMITS.facts),
    ...s.facts.flatMap(ofValue),
    ...more('calledBy', s.calledBy, BOARD_LIMITS.neighbours),
    ...more('calls', s.calls, BOARD_LIMITS.neighbours),
    ...[...s.calledBy, ...s.calls].flatMap(ofNeighbour)
  ])
]

describe('the boards of the preview', () => {
  // "strict" is more than there can be, to measure the picture by.
  it.each(DEMO_BOARDS.filter((name) => name !== 'error' && name !== 'strict'))('%s has nothing that main would have cut', async (name) => {
    const board = await boardOf(name)
    expect(board === null ? [] : tooMuch(board)).toEqual([])
  })

  it('usual has the size of a real one: one that calls it, six steps, three that it calls', async () => {
    const [s] = (await boardOf('usual'))!.services
    expect([s!.calledBy.length, s!.now.length, s!.now.filter((x) => x.mark === 'new').length, s!.calls.map((n) => [n.in.length, n.out.length]), s!.facts.length]).toEqual([1, 6, 2, [[1, 2], [4, 0], [1, 0]], 4])
  })

  it('full is at every limit but that of the services, on both sides', async () => {
    const board = (await boardOf('full'))!
    const [s] = board.services
    expect([s!.before.length, s!.now.length, s!.facts.length, s!.calledBy.length, s!.calls.length, board.cases.length]).toEqual([1, BOARD_LIMITS.steps, BOARD_LIMITS.facts, BOARD_LIMITS.neighbours, BOARD_LIMITS.neighbours, BOARD_LIMITS.cases])
    for (const n of [...s!.calledBy, ...s!.calls]) expect([n.name, n.in.length, n.out.length]).toEqual([n.name, BOARD_LIMITS.values, BOARD_LIMITS.values])
  })

  it('most has every text of its story as long as main lets it through, or a word shorter', async () => {
    const C = STORY_CHARS
    const { start, now, columns, know, risk } = (await boardOf('most'))!.services[0]!.story!
    for (const [text, most] of [[start.text, C.start], [start.note!, C.note], [now.text, C.does], [now.note!, C.note], [columns[1]!.before!.note!, C.means], [columns[0]!.now!.note!, C.means], [know!.text, C.know], [(risk as { text: string }).text, C.risk]] as const) {
      expect(text.length).toBeGreaterThan(most - 3)
    }
  })

  it('strict has six steps of 90 characters, three neighbours on each side with five values each way, and names of 40 without a space', async () => {
    const [s] = (await boardOf('strict'))!.services
    expect(s!.now.map((x) => x.text.length)).toEqual(Array(6).fill(90))
    const all = [...s!.calledBy, ...s!.calls]
    expect(all.map((n) => [n.in.length, n.out.length])).toEqual(Array(6).fill([5, 5]))
    for (const n of [s!, ...all, ...all.flatMap((x) => [...x.in, ...x.out])]) expect(n.name).toMatch(/^\S{40}$/)
  })
})
