// The steps of a path against a real git: what counts as changed, and what was there before.
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fitPath } from '../../src/main/board/fitPath'
import { createStepLook, type StepWhere } from '../../src/main/board/steps'
import { changedLinesOf, listChange } from '../../src/main/board/ticketDiff'

let top: string
let where: StepWhere
const git = (...a: string[]): string => execFileSync('git', ['-C', top, '-c', 'user.name=x', '-c', 'user.email=x@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...a], { encoding: 'utf8' })
const put = async (path: string, text: string): Promise<void> => {
  await mkdir(dirname(join(top, path)), { recursive: true })
  await writeFile(join(top, path), text)
}
const RAN = { before: 'ran', now: 'ran' } as const
const TS = 'export function alpha(x: number): number {\n  const y = x + 1\n  return y\n}\n\nexport function beta(x: number): number {\n  return alpha(x)\n}\n'
const PY = 'def load(db):\n    sql = """\nSELECT 1\n"""\n    return db.go(sql)\n\ndef main(db):\n    return load(db)\n'
const GO = 'package a\n\nfunc Retry() error {\n\tn := 0\nagain:\n\tif err := try(n); err != nil {\n\t\tn++\n\t\tgoto again\n\t}\n\treturn nil\n}\n'
const CS = 'class A\n{\n    public void Load(\n        int a)\n    {\n        One();\n    }\n}\n'
const OFF = 'def one(x):\n    a()\n    b()\n\ndef two():\n    pass\n'
const RB = 'def load(db)\n  a\n  b\n  c\n  d\n  e\n  f\nend\n'
const look = async (): Promise<ReturnType<typeof createStepLook>> => createStepLook(where, changedLinesOf(top, await listChange(top)))
beforeEach(async () => {
  top = await realpath(await mkdtemp(join(tmpdir(), 'td-stepsgit-')))
  where = { folder: top, repo: top, files: ['src/a.ts'], env: {}, home: top }
  git('init', '-q', '-b', 'main')
  for (const [path, text] of Object.entries({ 'src/a.ts': TS, 'src/q.py': PY, 'src/r.go': GO, 'src/A.cs': CS, 'src/off.py': OFF, 'src/l.rb': RB })) await put(path, text)
  git('add', '.')
  git('commit', '-qm', 'one')
  git('checkout', '-qb', 'work')
})
afterEach(() => rm(top, { recursive: true, force: true, maxRetries: 5 }))

it('a file that only has another name has no changed function, and one with another name and a changed line has that one', async () => {
  git('mv', 'src/a.ts', 'src/b.ts')
  git('commit', '-qm', 'mv')
  const alpha = await (await look())({ name: 'alpha', file: 'src/b.ts', line: 1 })
  expect(alpha).toMatchObject({ wasThere: true })
  expect(alpha).not.toHaveProperty('isChanged')
  await put('src/b.ts', TS.replace('x + 1', 'x + 2'))
  const its = await look()
  expect(await its({ name: 'alpha', file: 'src/b.ts', line: 1 })).toHaveProperty('isChanged', true)
  expect(await its({ name: 'beta', file: 'src/b.ts', line: 6 })).not.toHaveProperty('isChanged')
})

describe('a function with a changed line counts as changed, whatever stands at the left edge in it', () => {
  it.each([
    ['src/q.py', 'load', 1, PY.replace('go(sql)', 'go(sql, 2)')],
    ['src/r.go', 'Retry', 3, GO.replace('n++', 'n += 2')],
    ['src/A.cs', 'Load', 3, CS.replace('One', 'Two')],
    ['src/off.py', 'one', 1, OFF.replace('    b()\n', '')],
    ['src/l.rb', 'load', 1, RB.replace('  f\n', '')]
  ])('%s', async (file, name, line, now) => {
    await put(file, now)
    expect(await (await look())({ name, file, line })).toHaveProperty('isChanged', true)
  })
})

it('whether a function was there before says its first line', async () => {
  await put('src/a.ts', TS.replace('x + 1', 'x + 2'))
  await put('src/n.ts', TS.replaceAll('alpha', 'gamma').replaceAll('beta', 'delta'))
  const path = await fitPath({ steps: [{ name: 'alpha', file: 'src/a.ts', line: 1, before: 'not there', now: 'ran' }, { name: 'delta', file: 'src/n.ts', line: 6, ...RAN }] }, await look())
  expect(path!.steps.map((s) => s.before)).toEqual(['skipped', 'absent'])
})
