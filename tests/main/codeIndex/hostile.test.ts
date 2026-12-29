// Files that nobody wrote by hand, or that somebody wrote to hold the app up. Each is read in a moment, and the file beside it is read too.
import { describe, expect, it } from 'vitest'
import { looseJson } from '../../../src/main/codeIndex/read/config'
import { indexOf, linksIn, theReader } from './world'

const GOOD = { 'good.ts': 'export function good() {}\ngood()\n' }
const quick = async (files: Record<string, string>): Promise<Awaited<ReturnType<typeof indexOf>>> => {
  await theReader()
  const start = performance.now()
  const index = await indexOf({ ...files, ...GOOD })
  expect(performance.now() - start).toBeLessThan(8000)
  expect(linksIn(index)).toContain('good.ts calls good.ts#good')
  return index
}
const ENDINGS = ['ts', 'tsx', 'js', 'py', 'go', 'tf', 'yaml', 'java', 'cs', 'rs', 'rb', 'php', 'c', 'sh', 'ps1', 'bzl']

describe('files that are hard on a reader', () => {
  it.each([
    ['brackets in each other', '('.repeat(20_000) + ')'.repeat(20_000)],
    ['open brackets', '{['.repeat(20_000)],
    ['empty lines', '\n'.repeat(200_000)],
    ['steps to the right', Array.from({ length: 3_000 }, (_, i) => `${' '.repeat(i)}if x:`).join('\n')],
    ['blanks', ' '.repeat(200_000)],
    ['one long chain', `x${'.a()'.repeat(3_000)}`],
    ['one long sum', `x = ${'1 + '.repeat(10_000)}1`],
    ['quotes', `'"\``.repeat(5_000)],
    ['signs', '<{%&|=>;'.repeat(300)]
  ])('%s, in each language', async (_, text) => {
    for (const ending of ENDINGS) {
      const start = performance.now()
      await quick({ [`bad.${ending}`]: text })
      expect(performance.now() - start, ending).toBeLessThan(8000)
    }
  })

  it('templates of Helm, values and settings', async () => {
    const deep = Array.from({ length: 60 }, (_, i) => `${' '.repeat(i + 2)}key${i}: x`).join('\n')
    await quick({
      'chart/templates/a.yaml': `kind: X\nmetadata:\n${deep}\n${'    label: y\n'.repeat(2000)}`,
      'chart/values.yaml': Array.from({ length: 3000 }, (_, i) => `${' '.repeat(i % 50)}k${i}:`).join('\n'),
      'package.json': `{"a":${'['.repeat(50_000)}`,
      'tsconfig.json': `{${'"a":{},'.repeat(50_000)}}`,
      'go.mod': '\n'.repeat(100_000)
    })
  })

  it('names that objects have themselves, everywhere', async () => {
    const names = ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']
    await quick({
      'a.ts': names.map((n) => `export function ${n}() {}\n`).join('') + names.map((n) => `${n}()\nx.${n}()\n`).join(''),
      'a.py': names.map((n) => `def ${n}(): pass\n`).join('') + names.map((n) => `${n}()\nx.${n}()\n`).join(''),
      'a.go': `package a\n${names.map((n) => `func ${n}() {}\n`).join('')}`,
      'a.tf': names.map((n) => `variable "${n}" {}\noutput "${n}" { value = var.${n} }\n`).join(''),
      'notes.txt': names.join(' ')
    })
  })
})

it('a template of Helm with 25,000 objects takes a moment, and each has its line', async () => {
  const one = (i: number): string => `---\nkind: A\nmetadata:\n  name: o${i}\n`
  const text = Array.from({ length: 25_000 }, (_, i) => one(i)).join('')
  expect(text.length).toBeLessThan(1_000_000)
  await indexOf({ 'chart/templates/a.yaml': one(0) })
  const start = performance.now()
  const index = await indexOf({ 'chart/templates/a.yaml': text })
  expect(performance.now() - start).toBeLessThan(2_500)
  expect([0, 1, 24_999].map((i) => index.definitions[i]!).map((d) => [d.name, d.line])).toEqual([['A/o0', 4], ['A/o1', 8], ['A/o24999', 100_000]])
})

describe('what would double with each line has an end, and is unsure then', () => {
  const lines = (n: number, line: (i: number) => string): string => `${Array.from({ length: n }, (_, i) => line(i)).join('\n')}\n`
  const END = 'export class End { z() {} }\n'
  it.each([
    ['TypeScript: results', 'a.ts', `${END}${lines(60, (i) => `export function f${i}<T>(x: T) { return x ? f${i + 1}(x) : f${i + 2}(x) }`)}f0(1).z()\n`],
    ['TypeScript: types', 'a.ts', `${END}${lines(60, (i) => `export type T${i}<A> = { a: T${i + 1}<A>; b: T${i + 2}<A> } | T${i + 1}<A[]> | T${i + 2}<A>`)}declare const t: T0<End>\nt.a.b.z()\n`],
    ['TypeScript: classes', 'a.ts', `${END}${lines(60, (i) => `export class C${i}<A> extends C${i + 1}<A[]> { m${i}() { return new C${i + 2}<A>() } }`)}new C0<End>().m0().m2().z()\n`],
    ['Go', 'a.go', `package a\ntype End struct{}\nfunc (End) z() {}\n${lines(60, (i) => `func f${i}[T any](x T) (T, T) { return f${i + 1}(x), f${i + 2}(x) }\ntype B${i}[T any] struct { B${i + 1}[T]; b B${i + 2}[T] }`)}func Go(b B0[End]) { b.b.b.z() }\n`],
    ['Python', 'a.py', `class End:\n    def z(self): pass\n${lines(60, (i) => `def f${i}[T](x: T):\n    return f${i + 1}(x) if x else f${i + 2}(x)`)}f0(End()).z()\n`]
  ])('%s', async (_, path, text) => {
    await indexOf({ [path]: '' })
    const start = performance.now()
    const index = await indexOf({ [path]: text, ...GOOD })
    expect(performance.now() - start).toBeLessThan(1500)
    expect(linksIn(index)).toContain('good.ts calls good.ts#good')
    expect(index.links.filter((l) => l.name === 'z').every((l) => !l.isSure)).toBe(true)
  })

  it('nothing that was cut off is kept: another file that asks for less of the same gets its answer, in whatever order', async () => {
    const deep = `${END}${lines(60, (i) => `export function f${i}<T>(x: T) { return x ? f${i + 1}(x) : f${i + 2}(x) }`)}export function f60<T>(x: T) { return x }\nexport function f61<T>(x: T) { return x }\n`
    const files: Array<[string, string]> = [['deep.ts', `${deep}f0(new End()).z()\n`], ['use.ts', "import { End, f58 } from './deep'\nf58(new End()).z()\n"]]
    const answers = await Promise.all([files, files.toReversed()].map(async (list) => linksIn(await indexOf(Object.fromEntries(list))).filter((l) => l.endsWith('End.z')).sort()))
    expect(answers[0]).toEqual(['deep.ts calls? deep.ts#End.z', 'use.ts calls deep.ts#End.z'])
    expect(answers[1]).toEqual(answers[0])
  })
})

it('JSON as settings have it: comments, commas at the end, and what looks like one inside of a text', () => {
  expect(looseJson('\uFEFF{ // one\n "a": "x // no, /* no */ ,}", /* two */ "b": [1, 2, ], "c": {"d": null,}, }')).toEqual({ a: 'x // no, /* no */ ,}', b: [1, 2], c: { d: null } })
  expect(looseJson('{ "a": tru e }')).toEqual({ a: true })
  expect(looseJson('{ "a": ')).toBeUndefined()
})
