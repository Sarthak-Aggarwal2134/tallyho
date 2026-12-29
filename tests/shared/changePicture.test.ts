import { describe, expect, it } from 'vitest'
import type { ChangedFile, ChangeImpact, Dependant } from '@shared/changeImpact'
import { affectedBy, changePicture, fileNameOf, repoPath } from '@shared/changePicture'
import type { AffectedPlace, FileChange } from '@shared/summary'

const ROOTS = ['/repos/shop/.claude/worktrees/t1', '/repos/shop']
const file = (path: string): ChangedFile => ({ path, state: 'changed', added: 1, removed: 0 })
const uses = (path: string, from: string[], over: Partial<Dependant> = {}): Dependant => ({ path, functions: [{ name: 'run()', line: 3 }], from, ...over })
const impactOf = (over: Partial<ChangeImpact> = {}): ChangeImpact => ({ unknown: [], unsure: [], direct: [], partly: [], among: [], further: [], ...over })
const said = (place: string, over: Partial<AffectedPlace> = {}): AffectedPlace => ({ place, effect: 'changes', what: 'w', ...over })
const wrote = (path: string, what = 'w'): FileChange => ({ file: path, what })

describe('a path of Claude', () => {
  it.each([
    ['src/a.ts', 'src/a.ts'],
    ['./src/a.ts', 'src/a.ts'],
    [' src//./a.ts', 'src/a.ts'],
    ['src/b/../a.ts', 'src/a.ts'],
    ['/repos/shop/src/a.ts', 'src/a.ts'],
    ['/repos/shop/.claude/worktrees/t1/src/a.ts', 'src/a.ts'],
    ['/repos/shop-old/src/a.ts', null],
    ['/elsewhere/src/a.ts', null],
    ['../src/a.ts', null],
    ['/repos/shop/', null],
    ['', null]
  ])('%s is %s in the repository', (path, expected) => {
    expect(repoPath(path, ROOTS)).toBe(expected)
  })

  it('of a folder with a slash at its end is found too', () => {
    expect(repoPath('/r/src/a.ts', ['/r/'])).toBe('src/a.ts')
  })
})

describe('what changed', () => {
  it('has every file of git, those with words first and in the order of Claude', () => {
    const p = changePicture({ files: ['a.ts', 'b.ts', 'c.ts', 'd.ts'].map(file) }, { changes: [wrote('./d.ts', 'last'), wrote('/repos/shop/b.ts', 'one'), wrote('b.ts', 'two')] }, ROOTS)
    expect(p.changed.map((c) => [c.path, c.words.map((w) => w.what)])).toEqual([['d.ts', ['last']], ['b.ts', ['one', 'two']], ['a.ts', []], ['c.ts', []]])
    expect(p.notChanged).toEqual([])
  })

  it('keeps the words on a file that git does not list, and never gives them to one of the same name in another folder', () => {
    const p = changePicture({ files: [file('src/api/index.ts')] }, { changes: [wrote('src/lib/index.ts'), wrote('index.ts'), wrote('/other/src/api/index.ts')] }, ROOTS)
    expect(p.changed.map((c) => c.words)).toEqual([[]])
    expect(p.notChanged.map((c) => c.file)).toEqual(['src/lib/index.ts', 'index.ts', '/other/src/api/index.ts'])
  })

  it('says what the graph does not know and which changed file relies on another, and neither without a graph', () => {
    const files = ['a.ts', 'b.md'].map(file)
    const p = changePicture({ files, impact: impactOf({ unknown: ['b.md'], unsure: ['a.ts'], among: [uses('a.ts', ['b.md'])] }) }, null, ROOTS)
    expect(p.changed.map((c) => [c.isInGraph, c.isUnsure, c.reliesOn])).toEqual([[true, true, ['b.md']], [false, undefined, []]])
    expect(changePicture({ files }, null, ROOTS).changed.map((c) => c.isInGraph)).toEqual([undefined, undefined])
  })
})

describe('what it affects', () => {
  const files = ['a.ts', 'b.ts'].map(file)

  it('puts what is not clear first, then what changes, then what is safe, each in the order of Claude', () => {
    const affected = [said('1', { effect: 'safe' }), said('2'), said('3', { effect: 'unclear' }), said('4'), said('5', { effect: 'unclear' })]
    expect(changePicture({ files }, { affected }, ROOTS).checked?.map((c) => c.place)).toEqual(['3', '5', '2', '4', '1'])
  })

  it('tells "nobody looked" from "looked, and found nothing"', () => {
    expect(changePicture({ files }, null, ROOTS).checked).toBeNull()
    expect(changePicture({ files }, {}, ROOTS).checked).toBeNull()
    expect(changePicture({ files }, { affected: [] }, ROOTS).checked).toEqual([])
  })

  it('lists a file that Claude named once, with the functions that the graph found there', () => {
    const impact = impactOf({
      direct: [uses('web/x.ts', ['a.ts']), uses('web/y.ts', ['a.ts']), uses('tests/x.test.ts', ['a.ts'], { isTest: true })],
      partly: [uses('web/z.ts', ['b.ts'])],
      further: [uses('far/1.ts', ['a.ts']), uses('far/2.ts', ['a.ts'])]
    })
    const affected = [said('X', { file: '/repos/shop/web/x.ts', from: './a.ts' }), said('Z', { file: 'web/z.ts' }), said('Test', { file: './tests/x.test.ts' }), said('Far', { file: 'far/1.ts' })]
    const p = changePicture({ files, impact }, { affected }, ROOTS)
    expect(p.checked?.[0]).toMatchObject({ place: 'X', cards: ['a.ts'], functions: [{ name: 'run()', line: 3 }] })
    expect(p.found).toEqual([{ folder: 'web', files: [uses('web/y.ts', ['a.ts'])] }])
    expect(p.tests).toEqual([])
    expect(p.partly).toEqual([])
    expect(p.further).toEqual([uses('far/2.ts', ['a.ts'])])
  })

  it('hides a find only for the changed file that Claude named: nobody has checked the others against it', () => {
    const impact = impactOf({
      direct: [uses('web/x.ts', ['b.ts']), uses('web/y.ts', ['a.ts', 'b.ts']), uses('web/z.ts', ['a.ts', 'b.ts']), uses('web/w.ts', ['a.ts'])],
      partly: [uses('web/p.ts', ['b.ts'])],
      further: [uses('far/1.ts', ['b.ts'])]
    })
    const affected = [
      ...['web/x.ts', 'web/y.ts', 'web/p.ts', 'far/1.ts'].map((path) => said(path, { effect: 'safe', from: './a.ts', file: path })),
      // Of the change as a whole; and from both, one after the other.
      said('Z', { file: 'web/z.ts' }),
      // From a file that is none of the change: nobody knows what was checked.
      said('W', { file: 'web/w.ts', from: 'old.ts' }),
      said('W', { file: 'web/w.ts', from: '/elsewhere/a.ts' })
    ]
    const p = changePicture({ files, impact }, { affected }, ROOTS)
    expect(p.found.flatMap((f) => f.files)).toEqual([uses('web/x.ts', ['b.ts']), uses('web/y.ts', ['b.ts']), uses('web/w.ts', ['a.ts'])])
    expect([p.partly.map((d) => d.path), p.further.map((d) => d.path)]).toEqual([['web/p.ts'], ['far/1.ts']])
    const both = changePicture({ files, impact }, { affected: [...affected, said('Y', { from: 'b.ts', file: 'web/y.ts' })] }, ROOTS)
    expect(both.found.flatMap((f) => f.files.map((d) => d.path))).toEqual(['web/x.ts', 'web/w.ts'])
  })

  it('names the file of a place from the root, so that it opens the one of the ticket', () => {
    const p = changePicture({ files }, { affected: [said('main', { file: '/repos/shop/web/x.ts' }), said('elsewhere', { file: '/other/x.ts' }), said('none')] }, ROOTS)
    expect(p.checked?.map((c) => c.file)).toEqual(['web/x.ts', '/other/x.ts', undefined])
  })

  it('without the files of git, which have not come yet, takes Claude at its word', () => {
    const p = changePicture({ files: null }, { changes: [wrote('a.ts')], affected: [said('A', { from: './a.ts' }), said('B', { from: '/other/b.ts' })] }, ROOTS)
    expect([p.changed, p.notChanged]).toEqual([[], []])
    expect(p.checked?.map((c) => [c.cards, c.isFromUnchanged])).toEqual([[['a.ts'], undefined], [[], undefined]])
  })

  it('a file of the same name in another folder stays among what was found', () => {
    const p = changePicture({ files, impact: impactOf({ direct: [uses('web/index.ts', ['a.ts'])] }) }, { affected: [said('X', { file: 'api/index.ts' })] }, ROOTS)
    expect(p.found.map((f) => f.folder)).toEqual(['web'])
  })

  it('takes "from" as Claude says it; from no changed file, it is marked and the graph says where it comes from', () => {
    const impact = impactOf({ direct: [uses('web/x.ts', ['b.ts'])] })
    const affected = [said('whole', { file: 'web/x.ts' }), said('wrong', { file: 'web/x.ts', from: 'old.ts' }), said('lost', { from: 'old.ts' }), said('right', { file: 'web/x.ts', from: 'a.ts' })]
    expect(changePicture({ files, impact }, { affected }, ROOTS).checked?.map((c) => [c.place, c.cards, c.isFromUnchanged])).toEqual([
      ['whole', [], undefined],
      ['wrong', ['b.ts'], true],
      ['lost', [], true],
      ['right', ['a.ts'], undefined]
    ])
  })

  it('groups the rest by folder, the fullest first, with tests apart', () => {
    const direct = [uses('top.ts', ['a.ts']), uses('web/1.ts', ['a.ts']), uses('api/1.ts', ['a.ts']), uses('api/2.ts', ['b.ts']), uses('api/2.test.ts', ['b.ts'], { isTest: true })]
    const p = changePicture({ files, impact: impactOf({ direct }) }, null, ROOTS)
    expect(p.found.map((f) => [f.folder, f.files.length])).toEqual([['api', 2], ['', 1], ['web', 1]])
    expect(p.tests.map((t) => t.path)).toEqual(['api/2.test.ts'])
  })

  it('says of one changed file what comes from it', () => {
    const impact = impactOf({ direct: [uses('web/1.ts', ['a.ts', 'b.ts']), uses('web/2.ts', ['b.ts']), uses('tests/1.ts', ['a.ts'], { isTest: true })], partly: [uses('web/3.ts', ['a.ts']), uses('web/4.ts', ['b.ts'])] })
    const p = changePicture({ files, impact }, { affected: [said('A', { from: 'a.ts' }), said('B', { from: 'b.ts' }), said('whole')] }, ROOTS)
    const { places, files: found, maybe } = affectedBy(p, 'a.ts')
    expect([places.map((c) => c.place), found.map((f) => f.path), maybe.map((f) => f.path)]).toEqual([['A'], ['web/1.ts', 'tests/1.ts'], ['web/3.ts']])
  })
})

it('names a file, and a folder that is a repository of its own', () => {
  expect(['src/a.ts', 'a.ts', 'vendor/lib/'].map(fileNameOf)).toEqual(['a.ts', 'a.ts', 'lib/'])
})
