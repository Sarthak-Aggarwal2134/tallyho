// The fresh copy has exactly the tracked files of a commit, without .superpowers, one first commit and no way to push; a hit leaves no commit.
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { freshCopy } from '../scripts/fresh-copy.mjs'

const top = mkdtempSync(join(tmpdir(), 'td-fresh-'))
afterAll(() => rmSync(top, { recursive: true, force: true }))

const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', timeout: 30_000, stdio: 'pipe' }).trim()
const author = 'A Person <person@example.com>'

function repo(name: string, files: Record<string, string>): string {
  const root = join(top, name)
  mkdirSync(root)
  git(root, 'init', '-q', '--template=')
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  git(root, 'add', '-f', '-A')
  git(root, '-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'old history')
  return root
}

describe('the fresh copy', () => {
  it('has the tracked files of the commit and one commit of the author that was named', () => {
    const root = repo('a', { 'README.md': 'hi', '.gitignore': 'kept.log\n', 'kept.log': 'tracked all the same', '.superpowers/notes.md': 'private', 'docs/superpowers/plan.md': 'public' })
    writeFileSync(join(root, 'README.md'), 'not committed')
    writeFileSync(join(root, 'loose.txt'), 'not tracked')
    const to = join(top, 'a-copy')
    expect(freshCopy({ root, to, author }).hits).toEqual([])
    expect(git(to, 'ls-files').split('\n').sort()).toEqual(['.gitignore', 'README.md', 'docs/superpowers/plan.md', 'kept.log'])
    expect(git(to, 'show', 'HEAD:README.md')).toBe('hi')
    expect(git(to, 'log', '--format=%an <%ae> %cn <%ce>')).toBe(`${author} ${author}`)
    expect(git(to, 'remote')).toBe('')
  })

  it('makes no commit where the look finds something', () => {
    const root = repo('b', { 'a.md': 'about Zanzibar' })
    const to = join(top, 'b-copy')
    expect(freshCopy({ root, to, author, words: ['zanzibar'] }).hits.map((h) => h.rule)).toEqual(['word'])
    expect(() => git(to, 'rev-parse', '--verify', 'HEAD')).toThrow()
  })

  it('looks at the author too', () => {
    const root = repo('c', { 'a.md': 'x' })
    expect(() => freshCopy({ root, to: join(top, 'c-copy'), author, words: ['person'] })).toThrow(/author/)
    expect(existsSync(join(top, 'c-copy'))).toBe(false)
  })

  it('takes no folder that has something in it, and no folder inside the repo', () => {
    const root = repo('d', { 'a.md': 'x' })
    expect(() => freshCopy({ root, to: root, author })).toThrow(/inside/)
    expect(() => freshCopy({ root, to: join(root, 'copy'), author })).toThrow(/inside/)
    expect(() => freshCopy({ root, to: join(top, 'a'), author })).toThrow(/not empty/)
  })
})
