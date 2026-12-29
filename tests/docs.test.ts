// The pages in docs/architecture/ stay true: what they name is there, and they stay short.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = resolve(import.meta.dirname, '..')
const DIR = join(ROOT, 'docs/architecture')
const INDEX = 'README.md'
const MAX_LINES = 120
/** Pages that the index links to and that are still being written. Take a page off the list once it is there. */
const PENDING: string[] = []

const pages = readdirSync(DIR)
  .filter((name) => name.endsWith('.md'))
  .map((name) => ({ name, text: readFileSync(join(DIR, name), 'utf8') }))

/** What stands in backticks on one line. */
const spans = (text: string): string[] => [...text.matchAll(/`([^`\n]+)`/g)].map((m) => m[1]!)

/** The names that `src/` and `tests/` declare: functions, variables, and methods and members of objects and types. */
function declaredNames(): Set<string> {
  const names = new Set<string>()
  const visit = (node: ts.Node): void => {
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isVariableDeclaration(node) ||
        ts.isMethodDeclaration(node) ||
        ts.isMethodSignature(node) ||
        ts.isPropertySignature(node) ||
        (ts.isPropertyAssignment(node) && ts.isFunctionLike(node.initializer))) &&
      node.name &&
      ts.isIdentifier(node.name)
    )
      names.add(node.name.text)
    ts.forEachChild(node, visit)
  }
  for (const folder of ['src', 'tests'])
    for (const file of readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' }))
      if (/\.(ts|tsx|mjs)$/.test(file)) visit(ts.createSourceFile(file, readFileSync(join(ROOT, folder, file), 'utf8'), ts.ScriptTarget.Latest))
  return names
}

describe('the architecture pages', () => {
  it('name only paths that exist', () => {
    const missing = pages.flatMap(({ name, text }) =>
      spans(text)
        .flatMap((span) => span.split(/\s+/))
        .filter((word) => /^(src|tests|docs|scripts)\//.test(word) && !existsSync(join(ROOT, word)))
        .map((path) => `${name}: ${path}`)
    )
    expect(missing, 'a page names a path that is not there').toEqual([])
  })

  it('name only functions that are declared', () => {
    const declared = declaredNames()
    const gone = pages.flatMap(({ name, text }) =>
      spans(text)
        .filter((span) => span.endsWith('()') && !declared.has(span.slice(0, -2).split('.').at(-1)!))
        .map((span) => `${name}: ${span}`)
    )
    expect(gone, 'a page names a function that is not declared in src/ or tests/').toEqual([])
  })

  it(`have at most ${MAX_LINES} lines`, () => {
    const long = pages.flatMap(({ name, text }) => {
      const lines = text.replace(/\n$/, '').split('\n').length
      return lines > MAX_LINES ? [`${name}: ${lines} lines`] : []
    })
    expect(long, 'a page is too long').toEqual([])
  })

  it('link only to files that exist', () => {
    const broken = pages.flatMap(({ name, text }) =>
      [...text.matchAll(/\]\(([^)\s]+)\)/g)]
        .map((m) => m[1]!.split('#')[0]!)
        .filter((to) => to !== '' && !/^[a-z]+:/i.test(to))
        .filter((to) => !(name === INDEX && PENDING.includes(to)) && !existsSync(resolve(DIR, dirname(name), to)))
        .map((to) => `${name}: ${to}`)
    )
    expect(broken, 'a page links to a file that is not there').toEqual([])
  })

  it('that are still being written are not there yet', () => {
    const written = PENDING.filter((name) => existsSync(join(DIR, name)))
    expect(written, 'these pages are there now: take them off PENDING in tests/docs.test.ts').toEqual([])
  })
})
