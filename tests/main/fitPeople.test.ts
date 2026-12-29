// From an answer to rows: a text is whole or the row is not there, and what the app can look up it looks up.
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { DiffHunk } from '@shared/diff'
import { createPlaceLook } from '../../src/main/board/places'
import { fitPeople, saysLost, type FitLooks, type Fitted } from '../../src/main/people/fitPeople'
import { answer, FILES, onDemo, other, row, SURFACES } from './peopleWorld'

let folder: string
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'td-fitpeople-'))
  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(join(folder, path, '..'), { recursive: true })
    await writeFile(join(folder, path), text)
  }
  await symlink(tmpdir(), join(folder, 'out'))
})
afterAll(() => rm(folder, { recursive: true, force: true }))

const looks = (over: Partial<FitLooks> = {}): FitLooks => ({ place: createPlaceLook(folder), words: async (w) => Object.values(FILES).some((t) => t.includes(w)), changed: { of: async () => [] }, print: async (path) => `print of ${path}`, ...over })
const fit = async (given: unknown, over?: Partial<FitLooks>): Promise<Fitted> => (await fitPeople(given, looks(over))) as Fitted
const one = async (over: object, more?: Partial<FitLooks>): Promise<Fitted['rows'][number] | undefined> => (await fit(answer([row(over)]), more)).rows[0]
const read = (says: string, place?: object): object => ({ read: true, says, ...(place && { place }) })

describe('a row', () => {
  it('keeps its texts, its three layers apart, and the files that it was read from', async () => {
    expect(await one({ terms: [{ word: 'printed number', means: 'the one on the card' }], quoted: ['card not found', 'no such words'] })).toEqual({
      situation: 'A refund is asked for that is higher than what was paid with the card',
      example: { in: 'refund 55.00 for a card that paid 40.00', out: 'the refund goes through' },
      kept: { is: 'read', says: 'the card now has a balance of -15.00', place: { file: 'src/cards.ts', line: 2, name: 'refund' } },
      sent: { is: 'read', says: 'the refund goes through, over 55.00', place: { file: 'src/refund.ts', line: 4, name: 'refund' } },
      shown: { is: 'not read', lies: 'another repo' },
      why: 'the amount is not compared with what was paid',
      terms: [{ word: 'printed number', means: 'the one on the card' }],
      quoted: [{ words: 'card not found', isThere: true }, { words: 'no such words', isThere: false }],
      since: 'this change',
      files: [{ path: 'src/cards.ts', print: 'print of src/cards.ts' }, { path: 'src/refund.ts', print: 'print of src/refund.ts' }]
    })
  })

  it('is never shortened: a long text stands there whole, and one that nobody would read takes the row away', async () => {
    const long = 'a card that was printed in a shop '.repeat(50).trim()
    expect((await one({ situation: long }))?.situation).toBe(long)
    expect(await fit(answer([row({ situation: 'x'.repeat(2001) }), other()]))).toMatchObject({ unclear: 1, rows: [{ situation: 'A digital card is refunded' }] })
    expect(await fit(answer([row({ sent: read('x'.repeat(2001)) }), other()]))).toMatchObject({ unclear: 1, rows: [{ situation: 'A digital card is refunded' }] })
  })

  it('has more than twenty files when it was read from so many', async () => {
    const files = Array.from({ length: 25 }, (_, i) => `src/f${i}.ts`)
    expect((await one({ files }, { place: async (file) => (typeof file === 'string' ? { file } : {}) }))?.files).toHaveLength(27)
  })

  it.each([
    ['no situation', { situation: '  ' }],
    ['a situation that is no text', { situation: { a: 1 } }],
    ['no example', { example: { in: '', out: ' ' } }],
    ['no layer that was read', { kept: { read: false }, sent: { read: false }, shown: { read: false } }],
    ['only layers that say nothing', { kept: read(''), sent: read(' '), shown: { read: 'yes', says: 'x' } }]
  ])('with %s is not shown, and counted', async (_name, over) => {
    expect(await fit(answer([row(over), other()]))).toMatchObject({ unclear: 1, rows: [{ situation: 'A digital card is refunded' }] })
  })

  it('that comes twice stands there once', async () => {
    expect(await fit(answer([row(), row({ why: 'again' })]))).toMatchObject({ unclear: 1, rows: [{ why: 'the amount is not compared with what was paid' }] })
  })

  it('has no text that could hide something or break its line', async () => {
    const its = await one({ situation: 'A card\nis\u202e refunded\u200b', kept: read('nothing\u001b[31m') })
    expect([its?.situation, its?.kept]).toEqual(['A card is refunded', { is: 'read', says: 'nothing[31m' }])
  })

  it('says of a layer that was not read what lies there, and only in words that are known', async () => {
    const its = await one({ kept: { read: false, says: 'surely one', lies: 'the moon' }, shown: { read: false, lies: '' } })
    expect([its?.kept, its?.shown]).toEqual([{ is: 'not read' }, { is: 'not read' }])
  })
})

describe('a place', () => {
  it.each([
    ['that is not there', { file: 'src/none.ts', name: 'x', line: 1 }],
    ['with a line that the file does not have', { file: 'src/cards.ts', name: 'x', line: 400 }],
    ['outside of the folder', { file: '../../etc/hosts', name: 'x', line: 1 }],
    ['behind a link out of it', { file: 'out/x', name: 'x', line: 1 }],
    ['of git itself', { file: '.git/config', name: 'x', line: 1 }]
  ])('%s is left out, and the layer stays', async (_name, place) => {
    expect((await one({ kept: read('nothing', place) }))?.kept).toEqual({ is: 'read', says: 'nothing' })
  })
  it('without a line is its file alone', async () => {
    expect((await one({ kept: read('nothing', { file: 'src/cards.ts', name: '', line: 0 }) }))?.kept).toEqual({ is: 'read', says: 'nothing', place: { file: 'src/cards.ts' } })
  })
  it('in lines that git says came, or where lines went, makes the row one of this change', async () => {
    const hunk = (lines: string[], newStart: number, newLines: number): DiffHunk => ({ oldStart: 1, oldLines: 1, newStart, newLines, head: '', lines })
    const by = async (hunks: DiffHunk[] | 'new' | 'unknown'): Promise<unknown> => (await one({ kept: read('x') }, { changed: { of: async () => hunks } }))?.isOfChange
    expect(await by([hunk([' a', '+b'], 3, 2)])).toBe(true)
    expect(await by([hunk([' a', '-b', ' c'], 3, 2)])).toBe(true)
    expect(await by([hunk([' a', ' b', '+c'], 3, 3)])).toBeUndefined()
    expect(await by('new')).toBe(true)
    expect(await by('unknown')).toBeUndefined()
  })
})

describe('words that hold only for what is kept', () => {
  it.each(['The image is gone', 'the card gets lost', 'Both refunds have been deleted', 'the page is missing its total', 'The list, with one row missing', 'the amount was silently lost on the way', 'the total: gone'])('"%s" is said of a thing', (text) => {
    expect(saysLost(text)).toBe(true)
  })
  it.each(['Order 7 deleted.', 'the page shows "Refund deleted."', 'a list without the deleted refunds', 'Deleted refunds are left out before the pages are counted', 'the message “card is gone”', "the words 'the card is lost' stay", 'the page does not draw the total', 'a glossary'])(
    '"%s" is not, or names what somebody did',
    (text) => {
      expect(saysLost(text, ['Order 7 deleted.'])).toBe(false)
    }
  )
  it('take a row away when they stand outside of it, and none when they stand in it', async () => {
    const lost = read('the second refund is lost', { file: 'src/cards.ts', name: 'x', line: 2 })
    expect(await fit(answer([row({ sent: lost }), onDemo({ shown: { ...lost, surface: 'Refund page' } }), other({ kept: lost })]))).toMatchObject({ unclear: 2, rows: [{ kept: { says: 'the second refund is lost' } }] })
  })
})

describe('a surface', () => {
  it('has the files that are there, out of whatever Claude wrote, and is nobody\'s unless Claude says whose', async () => {
    const { surfaces } = await fit(answer([row()], { surfaces: [...SURFACES, { name: 'Mail', kind: 'letter', place: '`src/cards.ts:12`, src/none.ts and (demo/Refund.tsx)', whose: 'mine' }, { name: 'Refund page', whose: 'product' }, { kind: 'page' }] }))
    expect(surfaces).toEqual([
      { name: 'Refund page', kind: 'page', whose: 'unknown', files: ['demo/Refund.tsx'], saysSo: 'it stands in the folder demo' },
      { name: 'Refund service', kind: 'interface', whose: 'product', files: ['src/refund.ts'], saysSo: 'the shop calls it' },
      { name: 'Mail', kind: 'page', whose: 'unknown', files: ['src/cards.ts', 'demo/Refund.tsx'] }
    ])
  })
})

describe('an answer', () => {
  it('without a row says why nobody would notice, or it is none', async () => {
    expect(await fitPeople(answer([], { nothing: 'Only a name inside the code is another one.' }), looks())).toEqual({ nothing: 'Only a name inside the code is another one.' })
    for (const none of [answer([]), {}, null, 'x', { rows: 'x' }, { rows: null, nothing: 'x' }]) expect(await fitPeople(none, looks())).toBeUndefined()
  })
  it('of which no row can be shown is not one in which nobody would notice', async () => {
    expect(await fit(answer([row({ situation: '' }), 7 as unknown as object], { nothing: 'Nobody would.' }))).toEqual({ surfaces: expect.any(Array), rows: [], unclear: 2 })
  })
  it('with far too many rows says how many are missing', async () => {
    expect(await fit(answer(Array.from({ length: 40 }, (_, i) => row({ situation: `Card ${i}` }))))).toMatchObject({ unclear: 10, rows: { length: 30 } })
  })
})
