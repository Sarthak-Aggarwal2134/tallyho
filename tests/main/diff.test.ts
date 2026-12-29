// The lines of the Changes tab, read from real repositories that are made here.
import { chmod, mkdir, mkdtemp, readFile, rename, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ON_TICKET, type DiffFile, type ReadBody } from '@shared/diff'
import { createDiffDesk, type DiffDesk } from '../../src/main/diff/diffDesk'
import { createReviewFiles } from '../../src/main/diff/reviewFile'
import { git } from '../../src/main/git/git'
import { createGraphService } from '../../src/main/graph/service'

/** Every git goes on as it is, and one that reads the lines of a file is counted while it runs. The list is that of the Graph tab, and has a few of its own. */
const running = vi.hoisted(() => ({ now: 0, most: 0 }))
vi.mock('../../src/main/git/git', async (original) => {
  const real = await original<typeof import('../../src/main/git/git')>()
  return {
    ...real,
    git: async (...args: Parameters<typeof real.git>) => {
      const isCounted = args[1].includes('--src-prefix=a/')
      if (isCounted) running.most = Math.max(running.most, ++running.now)
      try {
        return await real.git(...args)
      } finally {
        if (isCounted) running.now--
      }
    }
  }
})

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false']
let dir: string
let data: string
let desk: DiffDesk
/** As after a start of the app. */
const newDesk = (): DiffDesk => createDiffDesk({ graph: createGraphService({ provider: { load: async () => null }, now: () => 0 }), review: createReviewFiles(data) })
const at = (path: string): string => join(dir, path)
const commit = async (message: string): Promise<void> => {
  await git(dir, ['add', '-A'])
  await git(dir, [...ID, 'commit', '-q', '-m', message])
}
const lines = (n: number, from = 1): string => Array.from({ length: n }, (_, i) => `line ${i + from}\n`).join('')
const t = () => ({ id: 't1', worktree: dir, repo: dir })
const files = async (): Promise<DiffFile[]> => {
  const list = await desk.list(t())
  if (list.kind !== 'ok') throw new Error('no list')
  return list.files
}
const body = (path: string, whole = false): Promise<ReadBody> => desk.file(t(), ON_TICKET, path, whole)

const seal = expect.stringMatching(/^[0-9a-f]{40}$/) as string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-diff-'))
  await git(dir, ['init', '-q', '-b', 'main'])
  await mkdir(at('src'))
  await writeFile(at('src/a.ts'), lines(40))
  await writeFile(at('src/old.ts'), lines(30, 100))
  await writeFile(at('gone.ts'), 'bye\n')
  await writeFile(at('logo.png'), Buffer.from([137, 80, 78, 71, 0, 1, 2]))
  await commit('first')
  await git(dir, ['checkout', '-q', '-b', 'ticket'])
  data = await mkdtemp(join(tmpdir(), 'td-diff-data-'))
  desk = newDesk()
})
afterEach(async () => {
  await Promise.all([dir, data].map((d) => rm(d, { recursive: true, force: true, maxRetries: 5 })))
})

describe('the lines of a ticket', () => {
  it('come from the branch point to the folder as it is, committed or not, with the whole file beside them', async () => {
    await writeFile(at('src/a.ts'), lines(40).replace('line 5\n', 'LINE 5\n'))
    await commit('work')
    await writeFile(at('src/a.ts'), lines(40).replace('line 5\n', 'LINE 5\n').replace('line 30\n', ''))
    expect(await files()).toEqual([{ path: 'src/a.ts', state: 'changed', added: 1, removed: 2, uncommitted: true }])
    const b = await body('src/a.ts')
    if (b.is !== 'lines') throw new Error(b.is)
    expect(b.hunks.map((h) => h.lines.filter((l) => l[0] !== ' '))).toEqual([['-line 5', '+LINE 5'], ['-line 30']])
    expect(b.after).toHaveLength(39)
  })

  it('what others have merged into main meanwhile is not among them', async () => {
    await writeFile(at('src/a.ts'), lines(40).replace('line 5\n', 'mine\n'))
    await commit('work')
    await git(dir, ['checkout', '-q', 'main'])
    await writeFile(at('src/a.ts'), lines(40).replace('line 35\n', 'theirs\n'))
    await writeFile(at('theirs.ts'), 'x\n')
    await commit('theirs')
    await git(dir, ['checkout', '-q', 'ticket'])
    await git(dir, [...ID, 'merge', '-q', '--no-edit', 'main'])
    expect((await files()).map((f) => [f.path, f.added, f.removed])).toEqual([['src/a.ts', 1, 1]])
    const b = await body('src/a.ts')
    expect(b.is === 'lines' && b.hunks.flatMap((h) => h.lines.filter((l) => l[0] !== ' '))).toEqual(['-line 5', '+mine'])
  })

  it('a new file that git was not told of, one without a line break at its end, an empty one, and a link, which is never followed', async () => {
    await writeFile(at('new [1].ts'), 'a\nb')
    await writeFile(at('empty.ts'), '')
    await symlink('/etc/hosts', at('link'))
    await files()
    expect(await body('new [1].ts')).toEqual({ seal, is: 'lines', hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, head: '', lines: ['+a', '+b'] }], after: ['a', 'b'], noEnd: 'new' })
    expect(await body('empty.ts')).toEqual({ seal, is: 'nothing', why: 'empty' })
    expect(await body('link')).toMatchObject({ is: 'lines', hunks: [{ lines: ['+/etc/hosts'] }] })
  })

  it('a file that became a link, and a link that became a file, has both: what it was and what it is', async () => {
    await rm(at('src/a.ts'))
    await symlink('old.ts', at('src/a.ts'))
    expect(await files()).toMatchObject([{ path: 'src/a.ts', state: 'changed', added: 1, removed: 40 }])
    const b = await body('src/a.ts')
    if (b.is !== 'lines') throw new Error(b.is)
    expect(b.hunks).toHaveLength(1)
    expect(b.hunks[0]).toMatchObject({ oldStart: 1, oldLines: 40, newStart: 1, newLines: 1 })
    expect(b.hunks[0]!.lines.slice(-2)).toEqual(['-line 40', '+old.ts'])
    expect(b).not.toHaveProperty('after')
    await commit('a link')
    await git(dir, ['checkout', '-q', '-b', 'next'])
    await git(dir, ['branch', '-qf', 'main', 'next'])
    await rm(at('src/a.ts'))
    await writeFile(at('src/a.ts'), 'x\ny\n')
    desk = newDesk()
    await files()
    expect(await body('src/a.ts')).toMatchObject({ is: 'lines', hunks: [{ lines: ['-old.ts', '+x', '+y'] }], after: ['x', 'y'] })
  })

  it('nothing behind a folder that became a link meanwhile is read', async () => {
    await mkdir(at('n'))
    await writeFile(at('n/id'), 'mine\n')
    expect((await files()).map((f) => f.path)).toEqual(['n/id'])
    await writeFile(join(data, 'id'), 'somebody else\n')
    await rm(at('n'), { recursive: true })
    await symlink(data, at('n'))
    expect(await body('n/id')).toMatchObject({ is: 'nothing', why: 'gone' })
  })

  it('a deleted file, a picture, and one with other rights alone', async () => {
    await rm(at('gone.ts'))
    await writeFile(at('logo.png'), Buffer.from([137, 80, 78, 71, 0, 1, 2, 3, 4]))
    await writeFile(at('shot.png'), Buffer.from([137, 80, 0]))
    await chmod(at('src/old.ts'), 0o755)
    await files()
    expect(await body('gone.ts')).toEqual({ seal, is: 'lines', hunks: [{ oldStart: 1, oldLines: 1, newStart: 0, newLines: 0, head: '', lines: ['-bye'] }] })
    expect(await body('logo.png')).toEqual({ seal, is: 'binary', picture: 'PNG', bytes: 9, bytesBefore: 7 })
    expect(await body('shot.png')).toEqual({ seal, is: 'binary', picture: 'PNG', bytes: 3 })
    expect(await body('src/old.ts')).toEqual({ seal, is: 'nothing', why: 'rights' })
  })

  it('a file with another name is there twice, as in the Graph tab, and its lines are those that are different', async () => {
    await rename(at('src/old.ts'), at('src/new.ts'))
    await writeFile(at('src/new.ts'), lines(30, 100).replace('line 110\n', 'other\n'))
    await commit('move')
    expect(await files()).toEqual([
      { path: 'src/new.ts', state: 'new', added: 30, removed: 0, was: 'src/old.ts' },
      { path: 'src/old.ts', state: 'deleted', added: 0, removed: 30, isNow: 'src/new.ts' }
    ])
    const b = await body('src/new.ts')
    expect(b.is === 'lines' && b.hunks.flatMap((h) => h.lines.filter((l) => l[0] !== ' '))).toEqual(['-line 110', '+other'])
  })

  it('one that git was told to forget and that is still there is no deleted one', async () => {
    await git(dir, ['rm', '-q', '--cached', 'src/a.ts'])
    await writeFile(at('src/a.ts'), lines(40).replace('line 5\n', 'mine\n'))
    expect(await files()).toEqual([{ path: 'src/a.ts', state: 'changed', untracked: true, uncommitted: true }])
    const b = await body('src/a.ts')
    expect(b.is === 'lines' && b.hunks.flatMap((h) => h.lines.filter((l) => l[0] !== ' '))).toEqual(['-line 5', '+mine'])
  })

  it('a large one is held, and comes when it is asked for', async () => {
    await writeFile(at('src/a.ts'), lines(3200, 1000))
    await writeFile(at('min.js'), `${'x'.repeat(5000)}\n`)
    await files()
    expect(await body('src/a.ts')).toEqual({ is: 'held', why: 'lines', count: 3240 })
    expect((await body('src/a.ts', true)).is).toBe('lines')
    expect(await body('min.js')).toEqual({ is: 'held', why: 'line', count: 5000 })
  })

  it('nothing but a file of the list is read, whatever the window asks for', async () => {
    await writeFile(at('src/a.ts'), 'changed\n')
    await writeFile(at('.gitignore'), 'secret.env\n')
    await writeFile(at('secret.env'), 'TOKEN=1\n')
    await files()
    for (const path of ['secret.env', '../outside', '/etc/hosts', 'gone.ts', ':(glob)**', '--output=/tmp/x', 'src']) expect(await body(path), path).toEqual({ is: 'nothing', why: 'gone' })
    expect(await desk.file(t(), 'https://github.com/a/b/pull/1', 'src/a.ts', false)).toEqual({ is: 'nothing', why: 'gone' })
  })

  it("the user's own settings of git change neither the reading nor what is read, and the index stays as it was", async () => {
    for (const [key, value] of [['diff.noprefix', 'true'], ['diff.external', 'false'], ['diff.suppressBlankEmpty', 'true'], ['color.ui', 'always'], ['diff.context', '0'], ['diff.interHunkContext', '50']]) await git(dir, ['config', key!, value!])
    await writeFile(at('src/a.ts'), lines(40).replace('line 4\n', '\n').replace('line 5\n', 'mine\n'))
    await files()
    const index = await readFile(at('.git/index'))
    const b = await body('src/a.ts')
    expect(b.is === 'lines' && b.hunks[0]).toMatchObject({ oldStart: 1, oldLines: 8, newStart: 1, newLines: 8 })
    expect(await readFile(at('.git/index'))).toEqual(index)
  })
})

describe('the tick "Viewed"', () => {
  const viewed = async (): Promise<Record<string, DiffFile['viewed']>> => Object.fromEntries((await files()).map((f) => [f.path, f.viewed]))
  const sealed = async (path: string): Promise<string | undefined> => (await body(path)).seal

  it('is kept with the ticket, and stays when the lines are committed or move down', async () => {
    await writeFile(at('src/a.ts'), lines(40).replace('line 20\n', 'mine\n'))
    await files()
    expect(await desk.view(t(), ON_TICKET, 'src/a.ts', true, await sealed('src/a.ts'))).toEqual({ ok: true })
    expect(await viewed()).toEqual({ 'src/a.ts': 'yes' })
    await commit('work')
    await git(dir, ['checkout', '-q', 'main'])
    await writeFile(at('src/a.ts'), `top\n${lines(40)}`)
    await commit('theirs')
    await git(dir, ['checkout', '-q', 'ticket'])
    await git(dir, [...ID, 'merge', '-q', '--no-edit', 'main'])
    desk = newDesk()
    expect(await viewed()).toEqual({ 'src/a.ts': 'yes' })
    await desk.view(t(), ON_TICKET, 'src/a.ts', false)
    expect(await viewed()).toEqual({ 'src/a.ts': undefined })
  })

  it('holds for the lines that were seen, and not for those that came a moment before the click', async () => {
    await writeFile(at('new.ts'), 'one\n')
    await files()
    const seen = await sealed('new.ts')
    await writeFile(at('new.ts'), 'one\ntwo\n')
    await desk.view(t(), ON_TICKET, 'new.ts', true, seen)
    expect(await viewed()).toEqual({ 'new.ts': 'older' })
    await writeFile(at('new.ts'), 'one\n')
    expect(await viewed()).toEqual({ 'new.ts': 'yes' })
  })

  it('of many files is worked out with a few git processes at a time, once for each', async () => {
    for (let i = 0; i < 30; i++) await writeFile(at(`src/f${i}.ts`), lines(3, i))
    await commit('many')
    for (const f of await files()) await desk.view(t(), ON_TICKET, f.path, true, await sealed(f.path))
    desk = newDesk()
    running.most = 0
    const [first, second] = await Promise.all([files(), files(), body('src/f29.ts')])
    expect(first.filter((f) => f.viewed === 'yes')).toHaveLength(30)
    expect(second).toEqual(first)
    expect(running.most).toBe(4)
  })

  it('a file of ticks that cannot be read hides no lines, and is not written over', async () => {
    await mkdir(join(data, 'tickets/t1'), { recursive: true })
    await writeFile(join(data, 'tickets/t1/review.json'), '{ broken')
    await writeFile(at('new.ts'), 'one\n')
    expect(await viewed()).toEqual({ 'new.ts': undefined })
    await expect(desk.view(t(), ON_TICKET, 'new.ts', true)).rejects.toThrow('nothing was changed in it')
    expect(await readFile(join(data, 'tickets/t1/review.json'), 'utf8')).toBe('{ broken')
  })
})
