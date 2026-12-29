import { describe, expect, it } from 'vitest'
import { cuesOf, lastWords, scenePicture, sourceOf, type PlayedPlace, type ScenePicture } from '@shared/storyScene'
import { MAX_SIDE_STEPS, type StoryStep } from '@shared/summary'

const step = (side: StoryStep['side'], text: string, over: Partial<StoryStep> = {}): StoryStep => ({ side, kind: 'other', text, ...over })
const pictureOf = (steps: StoryStep[]): ScenePicture => {
  const p = scenePicture({ when: 'It fails', steps }, new Set(['src/a.ts', 'src/b.ts']), ['/r/wt', '/r'])
  if (!p) throw new Error('no picture')
  return p
}
const at = (p: ScenePicture): string[] => p.steps.map((s) => `${s.id} ${s.text} @${s.column}`)
const links = (p: ScenePicture): string[] => p.links.map((l) => `${l.from}>${l.to}`)

describe('a scene in lanes', () => {
  it('has the shared steps, then before and after beside each other', () => {
    const p = pictureOf([step('both', 'A'), step('both', 'B'), step('before', 'C'), step('after', 'D'), step('after', 'E')])
    expect(at(p)).toEqual(['both-0 A @0', 'both-1 B @1', 'before-0 C @2', 'after-0 D @2', 'after-1 E @3'])
    expect(links(p)).toEqual(['both-0>both-1', 'both-1>before-0', 'both-1>after-0', 'after-0>after-1'])
    expect(p).toMatchObject({ when: 'It fails', columns: 4, hasFork: true })
  })

  it('puts a shared step that comes after the fork into both lanes, at its place', () => {
    const p = pictureOf([step('both', 'A'), step('before', 'B'), step('after', 'C'), step('both', 'Z')])
    expect(at(p)).toEqual(['both-0 A @0', 'before-0 B @1', 'before-1 Z @2', 'after-0 C @1', 'after-1 Z @2'])
  })

  it('begins with two lanes when nothing is shared', () => {
    const p = pictureOf([step('after', 'B'), step('before', 'A'), step('after', 'C')])
    expect(at(p)).toEqual(['before-0 A @0', 'after-0 B @0', 'after-1 C @1'])
    expect(links(p)).toEqual(['after-0>after-1'])
    expect(p.hasFork).toBe(true)
  })

  it.each([
    ['no before', [step('both', 'A'), step('after', 'B')], ['both-0>after-0']],
    ['no after', [step('both', 'A'), step('before', 'B')], ['both-0>before-0']],
    ['only shared ones', [step('both', 'A'), step('both', 'B')], ['both-0>both-1']],
    ['one step', [step('after', 'A')], []]
  ])('is one row with %s', (_, steps, expected) => {
    const p = pictureOf(steps)
    expect([p.hasFork, p.columns, links(p)]).toEqual([false, steps.length, expected])
  })

  it('names no file at a shared step after the fork: it happened before the change too', () => {
    const p = pictureOf([step('after', 'A', { file: 'src/a.ts' }), step('both', 'Z', { file: 'src/b.ts' })])
    expect(p.steps.map((s) => [s.id, s.file])).toEqual([['before-0', undefined], ['after-0', 'src/a.ts'], ['after-1', undefined]])
  })

  it('takes the longest scene there can be: four shared steps, four of before and six of now', () => {
    const { both, before, after } = MAX_SIDE_STEPS
    const p = pictureOf([...Array<string>(both).fill('both'), ...Array<string>(before).fill('before'), ...Array<string>(after).fill('after')].map((side, i) => step(side as StoryStep['side'], `S${i}`)))
    expect([p.steps.length, p.columns, p.links.length]).toEqual([14, 10, 13])
  })

  it('names the file of a step only when git lists it as changed, and takes words as text on one line', () => {
    const p = pictureOf([step('after', 'A\n\u202Eb', { file: '/r/wt/src/a.ts', say: ' ' }), step('after', 'B', { file: 'lib/a.ts' }), step('after', ' ')])
    expect(p.steps).toEqual([
      { id: 'after-0', lane: 'after', column: 0, kind: 'other', text: 'A b', file: 'src/a.ts' },
      { id: 'after-1', lane: 'after', column: 1, kind: 'other', text: 'B' }
    ])
    expect(scenePicture({ when: 'x', steps: [step('both', '\u200B')] }, new Set(), [])).toBeNull()
    expect(scenePicture({ when: 'x', steps: [] }, new Set(), [])).toBeNull()
  })

  it('leads to a place from the first step of now with its file, else from the first of now, else from the last of all', () => {
    const p = pictureOf([step('both', 'A', { file: 'src/b.ts' }), step('after', 'B'), step('after', 'C', { file: 'src/b.ts' })])
    expect([sourceOf(p, ['src/b.ts']), sourceOf(p, ['src/a.ts']), sourceOf(p, [])]).toEqual(['after-1', 'after-0', 'after-0'])
    expect(sourceOf(pictureOf([step('both', 'A'), step('before', 'B')]), [])).toBe('before-0')
  })
})

describe('the film of a scene', () => {
  const film = (steps: StoryStep[], places: PlayedPlace[] = []): string[] => cuesOf(pictureOf(steps), places).map((c) => `${c.part}${c.step ? ` ${c.step}` : ''}${c.place !== undefined ? ` #${c.place}` : ''}${c.isRest ? ' rest' : ''}: ${c.say}`)
  const place = (name: string, effect: PlayedPlace['effect'] = 'changes'): PlayedPlace => ({ name, effect })

  it('goes through what was, then what is now, then what else feels it', () => {
    expect(film([step('both', 'It fails'), step('before', 'It stops', { say: 'It gave up.' }), step('after', 'It tries again!')], [place('Checkout', 'safe')])).toEqual([
      'before both-0: It fails.',
      'before before-0: It gave up.',
      'now: The same again, with this change.',
      'now after-0: It tries again!',
      'places: This is what else feels it.',
      'places #0: Checkout: safe, it stays the same.'
    ])
  })

  it.each([
    ['no before', [step('both', 'A'), step('after', 'B')], ['before both-0: A.', 'before: Before, it ended there.', 'now: The same again, with this change.', 'now after-0: B.']],
    ['no after', [step('both', 'A'), step('before', 'B')], ['before both-0: A.', 'before before-0: B.', 'now: Now it ends earlier.']],
    ['only a before', [step('before', 'B')], ['before before-0: B.', 'now: Now none of this happens.']],
    ['only an after', [step('after', 'B')], ['now after-0: B.']],
    ['nothing that differs', [step('both', 'A')], ['now both-0: A.']]
  ])('says a true thing with %s', (_, steps, expected) => {
    expect(film(steps)).toEqual(expected)
  })

  it('plays six places one by one and the others together', () => {
    const cues = cuesOf(pictureOf([step('after', 'A')]), Array.from({ length: 9 }, (_, i) => place(`P${i}`)))
    expect(cues.filter((c) => c.place !== undefined)).toHaveLength(6)
    expect(cues.at(-1)).toEqual({ part: 'places', isRest: true, say: 'And 3 more places.' })
  })

  it('ends with what needs the user, else with how it ends now', () => {
    const cues = cuesOf(pictureOf([step('after', 'All is well')]), [])
    expect(lastWords(cues, [place('A'), place('B', 'unclear')])).toBe('One place needs a look: B.')
    expect(lastWords(cues, [place('A', 'unclear'), place('B', 'unclear')])).toBe('2 places need a look.')
    expect(lastWords(cues, [place('A')])).toBe('All is well.')
  })
})
