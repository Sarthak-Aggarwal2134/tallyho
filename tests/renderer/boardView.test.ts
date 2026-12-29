// What both the picture and the cards of a board ask of its parts.
import { describe, expect, it } from 'vitest'
import type { BoardNeighbour } from '@shared/board'
import { lineOf, nowOf, shownCase } from '../../src/renderer/src/dashboard/board/boardView'

it('a line is new or gone only when the board says so, whatever its values leave out', () => {
  const neighbour = (over: Partial<BoardNeighbour>): BoardNeighbour => ({ name: 'Storage', kind: 'outside', in: [{ name: 'a', now: '1' }], out: [], wrong: [], ...over })
  expect([neighbour({}), neighbour({ mark: 'new' }), neighbour({ mark: 'gone' })].map(lineOf)).toEqual(['there', 'new', 'gone'])
})

describe('the situation that the examples show', () => {
  const cases = [{ when: 'The storage works.', before: 'x' }, { when: 'The clean-up command fails', before: 'x', now: 'y' }]
  it('is found among the situations by its words', () => {
    expect(shownCase(cases, 'the clean-up command fails')).toBe(1)
    expect(shownCase(cases, 'Storage works')).toBe(0)
  })
  it('is none of them when it says something else, or could be two', () => {
    expect(shownCase(cases, 'It is slow')).toBeNull()
    expect(shownCase(cases, undefined)).toBeNull()
    expect(shownCase(cases, '…')).toBeNull()
    expect(shownCase([...cases, { when: 'The storage works again', before: 'x' }], 'the storage works')).toBe(0)
    expect(shownCase([{ when: 'It fails once', before: '' }, { when: 'It fails twice', before: '' }], 'it fails')).toBeNull()
  })
})

it('a situation that says the same twice has not changed', () => {
  expect([nowOf({ when: 'a', before: 'saved', now: 'saved ' }), nowOf({ when: 'a', before: 'saved' }), nowOf({ when: 'a', before: 'lost', now: 'saved' })]).toEqual([undefined, undefined, 'saved'])
})
