// What the settings of a repo name as a program (`core.fsmonitor` in its .git/config) is not started because the app looks at the folder. Real git.
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { git, sha256Of } from '../../src/main/git/git'

let dir: string
let mark: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'td-git-programs-'))
  mark = join(dir, '.git', 'it-ran')
  const run = (...args: string[]): void => void execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
  run('init', '-q')
  writeFileSync(join(dir, 'a.txt'), 'one\n')
  run('add', '.')
  run('-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'first')
  writeFileSync(join(dir, 'a.txt'), 'two\n')
  const program = join(dir, '.git', 'watch.sh')
  writeFileSync(program, `#!/bin/sh\ntouch '${mark}'\n`)
  chmodSync(program, 0o755)
  run('config', 'core.fsmonitor', program)
})
afterEach(() => rmSync(dir, { recursive: true, force: true, maxRetries: 5 }))

it('the test itself: git alone starts it', () => {
  execFileSync('git', ['status', '--porcelain'], { cwd: dir, stdio: 'ignore' })
  expect(existsSync(mark)).toBe(true)
})

it.each<[string, () => Promise<string>, string]>([
  ['status', () => git(dir, ['status', '--porcelain']), ' M a.txt\n'],
  ['diff', () => git(dir, ['diff', '--name-only', 'HEAD']), 'a.txt\n'],
  ['ls-files', () => git(dir, ['ls-files', '--modified']), 'a.txt\n'],
  ['one with switches of its own', () => git(dir, ['-c', 'core.quotePath=false', 'status', '--porcelain']), ' M a.txt\n'],
  ['one that writes', () => git(dir, ['stash', 'create']).then((s) => String(s.trim().length)), '40'],
  ['one that is only hashed', () => sha256Of(dir, ['diff', 'HEAD'], { timeoutMs: 5000 }).then((s) => String(s.length)), '64']
])('%s starts no program of the repo, and says what it said', async (_name, ask, answer) => {
  expect([await ask(), existsSync(mark)]).toEqual([answer, false])
})

it('an error names the call as it was asked', async () => {
  await expect(git(dir, ['show', 'nothing'])).rejects.toThrow(/^git show nothing failed/)
})
