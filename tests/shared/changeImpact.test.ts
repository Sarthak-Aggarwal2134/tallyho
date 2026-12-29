import { describe, expect, it } from 'vitest'
import { changeImpact, isTestFile, type ChangeImpact } from '@shared/changeImpact'
import type { ChangedRange, CodeGraph } from '@shared/codeGraph'

const WHOLE = Number.MAX_SAFE_INTEGER
/** `file:line name`; a node without a name stands for the file. */
const graphOf = (nodes: string[], edges: Array<[string, string, string?]>): CodeGraph => ({
  nodes: nodes.map((n) => {
    const [, file = '', line, name] = /^(.+?):(\d+)(?: (.+))?$/.exec(n) ?? []
    return { id: name ?? file, label: name ?? (file.split('/').pop() as string), file, line: Number(line) }
  }),
  edges: edges.map(([source, target, relation = 'calls']) => ({ source, target, relation })),
  source: { dir: '/r', path: '', stamp: '' }
})
const impactOf = (g: CodeGraph, changed: ChangedRange[], o: { paths?: string[] } = {}): ChangeImpact =>
  changeImpact(g, changed, o.paths ?? [...new Set(changed.map((r) => r.file))])
const names = (list: ChangeImpact['direct']): Array<[string, string[], string[]]> => list.map((d) => [d.path, d.functions.map((f) => f.name), d.from])

describe('what relies on a change', () => {
  it('names the files that call it, with the functions and the changed file each comes from, and marks tests', () => {
    const g = graphOf(
      ['lib/retry.ts:1 retry()', 'lib/time.ts:1 sleep()', 'jobs/export.ts:9 runExport()', 'jobs/export.ts:30 again()', 'tests/retry.test.ts:3 checks()'],
      [['runExport()', 'retry()'], ['again()', 'retry()'], ['again()', 'sleep()'], ['checks()', 'retry()']]
    )
    const r = impactOf(g, [{ file: 'lib/retry.ts', start: 2, end: 2 }, { file: 'lib/time.ts', start: 1, end: 1 }])
    expect(r.direct).toEqual([
      { path: 'jobs/export.ts', functions: [{ name: 'runExport()', line: 9 }, { name: 'again()', line: 30 }], from: ['lib/retry.ts', 'lib/time.ts'] },
      { path: 'tests/retry.test.ts', functions: [{ name: 'checks()', line: 3 }], from: ['lib/retry.ts'], isTest: true }
    ])
    expect(r.further).toEqual([])
  })

  it('names the files one step further, with the changed files that they are found from', () => {
    const g = graphOf(['a.ts:1 a()', 'b.ts:1 b()', 'c.ts:1 c()', 'd.ts:1 d()'], [['b()', 'a()'], ['c()', 'b()'], ['d()', 'c()']])
    const changed = [{ file: 'a.ts', start: 1, end: 1 }]
    expect(impactOf(g, changed).further).toEqual([{ path: 'c.ts', functions: [{ name: 'c()', line: 1 }], from: ['a.ts'] }])
  })

  it('says which changed files the graph does not know', () => {
    expect(impactOf(graphOf(['a.ts:1 a()'], []), [{ file: 'a.ts', start: 1, end: 1 }], { paths: ['README.md', 'a.ts'] }).unknown).toEqual(['README.md'])
  })

  it('puts a changed file that relies on another changed one apart, and says nothing of calls inside one file', () => {
    const g = graphOf(['a.ts:1 a()', 'a.ts:9 a2()', 'b.ts:1 b()'], [['b()', 'a()'], ['a2()', 'a()']])
    const r = impactOf(g, [{ file: 'a.ts', start: 1, end: 1 }, { file: 'b.ts', start: 1, end: 1 }])
    expect(r.direct).toEqual([])
    expect(names(r.among)).toEqual([['b.ts', ['b()'], ['a.ts']]])
  })
})

describe('what is not certain', () => {
  const g = graphOf(
    ['api/orders.ts:1', 'api/orders.ts:5 Orders', 'api/orders.ts:10 .create()', 'api/orders.ts:20 .cancel()', 'web/new.ts:3 onNew()', 'web/list.ts:3 onList()', 'web/index.ts:1', 'web/late.ts:1 late()'],
    [
      ['api/orders.ts', 'Orders', 'contains'],
      ['Orders', '.create()', 'method'],
      ['Orders', '.cancel()', 'method'],
      ['onNew()', '.create()'],
      ['onNew()', 'Orders'],
      ['onList()', 'Orders'],
      ['web/index.ts', 'api/orders.ts', 'imports_from'],
      ['late()', 'onList()']
    ]
  )

  it('one method of a class changed: who calls it is affected, who only uses the class may be', () => {
    const r = impactOf(g, [{ file: 'api/orders.ts', start: 12, end: 12 }])
    expect(names(r.direct)).toEqual([['web/new.ts', ['onNew()'], ['api/orders.ts']]])
    expect(names(r.partly)).toEqual([['web/list.ts', ['onList()'], ['api/orders.ts']]])
    // Nor is what lies behind an uncertain one counted as a step further.
    expect(r.further).toEqual([])
  })

  it('the class itself changed: all that use it are affected', () => {
    const r = impactOf(g, [{ file: 'api/orders.ts', start: 6, end: 6 }])
    expect(names(r.direct).map(([path]) => path)).toEqual(['web/list.ts', 'web/new.ts'])
    expect(r.partly).toEqual([])
  })

  it('a line above the first function does not make everybody who imports the file affected for certain', () => {
    const r = impactOf(g, [{ file: 'api/orders.ts', start: 2, end: 2 }])
    expect(r.direct).toEqual([])
    expect(names(r.partly)).toEqual([['web/index.ts', [], ['api/orders.ts']]])
  })

  it('a file that is gone affects all that import it', () => {
    const r = impactOf(g, [{ file: 'api/orders.ts', start: 1, end: WHOLE }])
    expect(names(r.direct).map(([path]) => path)).toEqual(['web/index.ts', 'web/list.ts', 'web/new.ts'])
    expect(r.partly).toEqual([])
  })

  it('a file of which the graph knows no part, such as settings, is as close as it gets: who imports it is affected', () => {
    const settings = graphOf(['config.ts:1', 'app.ts:1 start()'], [['start()', 'config.ts', 'imports_from']])
    expect(names(impactOf(settings, [{ file: 'config.ts', start: 9, end: 9 }]).direct)).toEqual([['app.ts', ['start()'], ['config.ts']]])
  })

  it('what changed inside a function is a change of the function around it', () => {
    const nested = graphOf(['a.ts:1 outer()', 'a.ts:3 inner()', 'b.ts:1 b()'], [['outer()', 'inner()', 'contains'], ['b()', 'outer()']])
    expect(names(impactOf(nested, [{ file: 'a.ts', start: 4, end: 4 }]).direct)).toEqual([['b.ts', ['b()'], ['a.ts']]])
  })

  it('goes on through a file as a whole only where no function of it is known to rely on the change', () => {
    const edges: Array<[string, string, string?]> = [['b.ts', 'a()', 'imports'], ['c.ts', 'b.ts', 'imports_from']]
    const nodes = ['a.ts:1 a()', 'b.ts:1', 'b.ts:5 b()', 'c.ts:1']
    const changed = [{ file: 'a.ts', start: 1, end: 1 }]
    expect(impactOf(graphOf(nodes, edges), changed).further).toHaveLength(1)
    expect(impactOf(graphOf(nodes, [...edges, ['b()', 'a()']]), changed).further).toEqual([])
  })
})

describe('a class', () => {
  /** As a graph has `class Client`, its subclass and those who use them, in TypeScript and Python. */
  const g = (init = '.constructor()'): CodeGraph =>
    graphOf(
      ['c.ts:1', 'c.ts:3 Client', `c.ts:6 ${init}`, 'c.ts:11 .send()', 'make.ts:5 make()', 'sub.ts:2 Sub', 'sub.ts:3 .extra()', 'useSub.ts:1 useSub()', 'go.ts:1 go()', 'other.ts:1 other()'],
      [
        ['Client', init, 'method'],
        ['Client', '.send()', 'method'],
        ['Sub', '.extra()', 'method'],
        ['Sub', 'Client', 'inherits'],
        ['make()', 'Client'],
        ['useSub()', 'Sub'],
        ['go()', '.send()'],
        ['other()', 'make()']
      ]
    )
  const files = (r: ChangeImpact): [string[], string[]] => [r.direct.map((d) => d.path), r.partly.map((d) => d.path)]
  const ALL = ['go.ts', 'make.ts', 'sub.ts', 'useSub.ts']

  it.each([['.constructor()'], ['.__init__()'], ['.init()'], ['.initialize()'], ['.__construct()'], ['.Client()']])('with another %s changes for all who make one, for its subclasses and for those who make these', (init) => {
    const r = impactOf(g(init), [{ file: 'c.ts', start: 7, end: 7 }])
    expect(files(r)).toEqual([ALL, []])
    expect(new Set(r.direct.map((d) => d.from.join()))).toEqual(new Set(['c.ts']))
    expect(r.further).toHaveLength(1)
  })

  it.each([
    ['a field above its methods', { start: 4, end: 4, level: 1 as const }],
    ['its head', { start: 3, end: 3 }],
    ['a field below a method', { start: 14, end: 14, level: 1 as const }],
    ['all of it, as when it is new or gone', { start: 1, end: WHOLE }]
  ])('changes for all of them with %s', (_, range) => {
    expect(files(impactOf(g(), [{ file: 'c.ts', ...range }]))).toEqual([ALL, []])
  })

  it('with a changed field that the graph has as a node of its own changes too', () => {
    const cpp = graphOf(['c.cpp:1 Client', 'c.cpp:4 x', 'm.cpp:1 make()'], [['Client', 'x', 'defines'], ['make()', 'Client']])
    expect(files(impactOf(cpp, [{ file: 'c.cpp', start: 4, end: 4 }]))).toEqual([['m.cpp'], []])
  })

  it.each(['references', 're_exports', 'dynamic_import'])('reaches those who are tied to it by %s alone, as `new Client()` in Java is tied', (relation) => {
    const java = graphOf(['Client.java:2 Client', 'Client.java:4 .Client()', 'Client.java:7 .send()', 'Maker.java:2 .make()'], [['Client', '.Client()', 'method'], ['Client', '.send()', 'method'], ['.make()', 'Client', relation]])
    expect(files(impactOf(java, [{ file: 'Client.java', start: 5, end: 5 }]))).toEqual([['Maker.java'], []])
    expect(files(impactOf(java, [{ file: 'Client.java', start: 8, end: 8 }]))).toEqual([[], ['Maker.java']])
  })

  it('has a line below a class inside of it, also when the graph has the inner one last', () => {
    const outer = graphOf(
      ['O.java:1 Outer', 'O.java:3 Inner', 'O.java:4 .go()', 'outer.java:1 a()', 'inner.java:1 b()', 'go.java:1 c()'],
      [['Outer', 'Inner', 'contains'], ['Inner', '.go()', 'method'], ['a()', 'Outer'], ['b()', 'Inner'], ['c()', '.go()']]
    )
    expect(files(impactOf(outer, [{ file: 'O.java', start: 8, end: 8, level: 1 }]))[0]).toEqual(['outer.java'])
    expect(files(impactOf(outer, [{ file: 'O.java', start: 8, end: 8, level: 1, holds: 'method', isInsert: true }]))).toEqual([[], ['go.java', 'inner.java', 'outer.java']])
  })

  it('an enum changes with one of its cases, and a class with a field as a node may with a new method below it', () => {
    const color = graphOf(['c.ts:1 Color', 'c.ts:2 Red', 'c.ts:3 Green', 'm.ts:1 make()'], [['Color', 'Red', 'case_of'], ['Color', 'Green', 'case_of'], ['make()', 'Color']])
    for (const line of [2, 3]) expect(files(impactOf(color, [{ file: 'c.ts', start: line, end: line, level: 1 }]))).toEqual([['m.ts'], []])
    const cpp = graphOf(['c.cpp:1 Client', 'c.cpp:4 x', 'm.cpp:1 make()'], [['Client', 'x', 'defines'], ['make()', 'Client']])
    expect(files(impactOf(cpp, [{ file: 'c.cpp', start: 5, end: 5, level: 1, holds: 'method', isInsert: true }]))).toEqual([[], ['m.cpp']])
  })

  it('of which another method changed may change for the rest', () => {
    expect(files(impactOf(g(), [{ file: 'c.ts', start: 12, end: 12 }]))).toEqual([['go.ts'], ['make.ts', 'sub.ts']])
  })
})

it('knows a file by its folder and name too, as the graph calls two files of one name', () => {
  const g = graphOf(['a/shared/index.ts:4 Shape', 'use.ts:1 use()', 'all.ts:1'], [['use()', 'Shape'], ['shared', 'Shape', 'contains'], ['all.ts', 'shared', 'imports_from']])
  g.nodes.push({ id: 'shared', label: 'shared/index.ts', file: 'a/shared/index.ts', line: 1 })
  const field = impactOf(g, [{ file: 'a/shared/index.ts', start: 5, end: 5, level: 1 }])
  expect([names(field.direct), names(field.partly)]).toEqual([[['use.ts', ['use()'], ['a/shared/index.ts']]], []])
  const above = impactOf(g, [{ file: 'a/shared/index.ts', start: 2, end: 2, level: 0 }])
  expect([above.direct, names(above.partly), above.unsure]).toEqual([[], [['all.ts', [], ['a/shared/index.ts']]], ['a/shared/index.ts']])
})

describe('what the graph cannot say', () => {
  const g = graphOf(['a.py:1', 'a.py:2 first()', 'a.py:7 Client', 'a.py:9 .send()', 'uses.py:1 uses()', 'imports.py:1'], [['uses()', 'first()'], ['imports.py', 'a.py', 'imports_from'], ['Client', '.send()', 'method']])

  it('a line at the left edge below a function is not of that function: who calls it, and who imports the file, may be affected', () => {
    const r = impactOf(g, [{ file: 'a.py', start: 5, end: 5, level: 0 }])
    expect([names(r.direct), names(r.partly).map(([path]) => path), r.unsure]).toEqual([[], ['imports.py', 'uses.py'], ['a.py']])
    // Nor is one that was put in after a function of one line.
    expect(impactOf(g, [{ file: 'a.py', start: 2, end: 2, level: 0, isInsert: true }]).unsure).toEqual(['a.py'])
  })

  it('a function that changed from its first line on is known, and so is one that changed further in', () => {
    for (const range of [{ start: 2, end: 3, level: 0 as const }, { start: 3, end: 3 }, { start: 3, end: 3, level: 1 as const }]) {
      const r = impactOf(g, [{ file: 'a.py', ...range }])
      expect([names(r.direct).map(([path]) => path), r.unsure]).toEqual([['uses.py'], []])
    }
  })

  it('names a file that it knows, and of which no changed line lies in anything it knows', () => {
    expect(impactOf(g, [{ file: 'a.py', start: 1, end: 1 }]).unsure).toEqual(['a.py'])
    // Of a file that differs in no line, such as one with another mode, nobody knows what to ask.
    expect(impactOf(g, [], { paths: ['a.py'] }).unsure).toEqual(['a.py'])
    expect(impactOf(g, [{ file: 'a.py', start: 3, end: 3 }], { paths: ['a.py', 'new.py'] })).toMatchObject({ unsure: [], unknown: ['new.py'] })
    // As a whole it is known.
    expect(impactOf(g, [{ file: 'a.py', start: 1, end: WHOLE }]).unsure).toEqual([])
  })
})

it('knows a test by its name or its folder', () => {
  for (const path of ['tests/a.ts', 'src/__tests__/a.js', 'src/a.test.tsx', 'pkg/a_test.go', 'test_a.py', 'app/OrderTest.java', 'e2e/login.ts', 'spec/a_spec.rb']) expect(isTestFile(path), path).toBe(true)
  for (const path of ['src/latest.ts', 'src/contest/a.ts', 'src/testing.ts', 'attestation.py']) expect(isTestFile(path), path).toBe(false)
})
