// What is said of two tickets that change the same file, and when a line that was put away comes back.
import { describe, expect, it } from 'vitest'
import { inOrder, isPutAway, isTold, linesWords, putAwaySchema, type PutAway } from '@shared/sameFile'

describe('a line that was put away', () => {
  const away: PutAway[] = [{ ticketId: 'A-2', path: 'src/a.ts', lines: 'other' }]
  it.each([
    ['the same as then', { ticketId: 'A-2', path: 'src/a.ts', lines: 'other' }, true],
    ['one of which nobody can tell the lines any more', { ticketId: 'A-2', path: 'src/a.ts' }, true],
    ['by now on the same lines', { ticketId: 'A-2', path: 'src/a.ts', lines: 'same' }, false],
    ['another file', { ticketId: 'A-2', path: 'src/b.ts', lines: 'other' }, false],
    ['another ticket', { ticketId: 'A-3', path: 'src/a.ts', lines: 'other' }, false]
  ] as const)('%s', (_name, now, isAway) => {
    expect(isPutAway(away, now)).toBe(isAway)
  })

  it('on the same lines stays away, whatever they are later', () => {
    const same: PutAway[] = [{ ticketId: 'A-2', path: 'src/a.ts', lines: 'same' }]
    for (const lines of ['same', 'other', undefined] as const) expect(isPutAway(same, { ticketId: 'A-2', path: 'src/a.ts', lines })).toBe(true)
  })

  it('is read with a word that only a newer version knows, and what else such a one wrote is kept', () => {
    expect(putAwaySchema.parse({ away: [{ ticketId: 'A-2', path: 'x', lines: 'near', by: 1 }], v: 2 })).toEqual({ away: [{ ticketId: 'A-2', path: 'x', lines: undefined, by: 1 }], v: 2 })
  })
})

describe('the order', () => {
  it('has what was not put away first, then the same lines, then those that nobody could tell', () => {
    const others = inOrder([
      { ticketId: 'c', key: 'C-1', files: [{ path: 'z', lines: 'other' }, { path: 'b' }, { path: 'a', lines: 'other' }] },
      { ticketId: 'b', key: 'B-1', files: [{ path: 'a', lines: 'same', isAway: true }] },
      { ticketId: 'a', key: 'A-1', files: [{ path: 'y', lines: 'other' }, { path: 'x', lines: 'same' }] },
      { ticketId: 'd', key: 'D-1', files: [] }
    ])
    expect(others.map((o) => [o.key, ...o.files.map((f) => f.path)])).toEqual([['A-1', 'x', 'y'], ['C-1', 'b', 'a', 'z'], ['B-1', 'a']])
  })

  it('is told while something of it was not put away', () => {
    expect(isTold({ ticketId: 't', others: [] })).toBe(false)
    expect(isTold({ ticketId: 't', others: [{ ticketId: 'a', key: 'A-1', files: [{ path: 'x', isAway: true }] }] })).toBe(false)
    expect(isTold({ ticketId: 't', others: [{ ticketId: 'a', key: 'A-1', files: [{ path: 'x', isAway: true }, { path: 'y' }] }] })).toBe(true)
  })
})

it('says of the lines only what git could tell', () => {
  expect([linesWords('same'), linesWords('other'), linesWords(undefined)]).toEqual([', on the same lines', ', on other lines', ''])
})
