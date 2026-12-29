// Two tickets in one file, read from real repositories with real worktrees: what is found, that nothing in the user's repo is another by it, that no
// program runs that it names, and how many gits it takes.
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFile, chmod, lstat, mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { describeChanges } from '../../src/main/graph/changes'
import { createPairReader, type PairLook } from '../../src/main/same/readPairs'
import { changedIn, quietly } from '../../src/main/same/changedIn'

/** Every git that the app starts, by its first word after the settings. */
const calls = vi.hoisted(() => [] as string[])
/** What was written to the standard input of each. */
const input = vi.hoisted(() => [] as Array<string | undefined>)
vi.mock('../../src/main/git/git', async (original) => {
  const real = await original<typeof import('../../src/main/git/git')>()
  return {
    ...real,
    git: (...args: Parameters<typeof real.git>) => {
      let i = 0
      while (args[1][i] === '-c') i += 2
      calls.push(args[1][i] ?? '')
      input.push(args[2]?.input)
      return real.git(...args)
    }
  }
})

const exec = promisify(execFile)
/** By hand, as the user and Claude do: none of these is counted. */
const git = async (cwd: string, ...args: string[]): Promise<string> =>
  (await exec('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd })).stdout.trim()

let root: string
let repo: string
let looks: string
const lines = (n: number, changed: Record<number, string> = {}): string => Array.from({ length: n }, (_, i) => `${changed[i + 1] ?? `line ${i + 1}`}\n`).join('')
const folderOf = (id: string): string => join(repo, '.claude', 'worktrees', id)
const put = async (id: string, path: string, text: string | Buffer): Promise<void> => {
  await mkdir(dirname(join(folderOf(id), path)), { recursive: true })
  await writeFile(join(folderOf(id), path), text)
}
const commit = async (folder: string, message = 'work'): Promise<void> => {
  await git(folder, 'add', '-A')
  await git(folder, 'commit', '-qm', message)
}
const ticket = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: id, createdAt: 0, updatedAt: 0, done: false, repoPath: repo, worktreePath: folderOf(id), branch: id.toLowerCase(), startMode: 'new-branch', ...more })
const start = async (id: string, from = 'main'): Promise<Ticket> => {
  await git(repo, 'worktree', 'add', '-q', '-b', id.toLowerCase(), folderOf(id), from)
  return ticket(id)
}
/** As a look at the first of them says it, by the other's id. */
const said = ({ found }: PairLook): Record<string, Record<string, string>> => Object.fromEntries(found.map((f) => [f.ticketId, Object.fromEntries(f.files.map((x) => [x.path, x.lines ?? 'unknown']))]))
const look = async (self: Ticket, others: Ticket[], limitMs = 20_000): Promise<PairLook> => {
  const r = await createPairReader({ limitMs, root: looks })(self, others, () => false)
  if (!r) throw new Error('nothing could be read')
  return r
}

/** Every file under a folder with its checksum, its rights, its number and the time of its last change. */
async function sums(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const name of ['', ...(await readdir(dir, { recursive: true }))]) {
    const path = join(dir, name)
    const s = await lstat(path)
    const body = s.isSymbolicLink() ? await readlink(path) : s.isDirectory() ? '' : createHash('sha256').update(await readFile(path)).digest('hex')
    out.push(`${name} ${s.mode} ${s.mtimeMs} ${s.ino} ${body}`)
  }
  return out.sort()
}
/** So old that whatever puts a new time on one is seen. */
async function age(dir: string): Promise<void> {
  const old = new Date('2020-01-01T00:00:00Z')
  for (const name of await readdir(dir, { recursive: true })) if (!(await lstat(join(dir, name))).isSymbolicLink()) await utimes(join(dir, name), old, old)
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'td-same-test-')))
  repo = join(root, 'repo')
  looks = join(root, 'looks')
  await mkdir(looks)
  await mkdir(join(repo, 'src'), { recursive: true })
  await git(repo, 'init', '-q', '-b', 'main')
  await writeFile(join(repo, '.gitignore'), '.claude/\n.env\n')
  await writeFile(join(repo, 'src', 'a.ts'), lines(40))
  await writeFile(join(repo, 'src', 'b.ts'), lines(40))
  await writeFile(join(repo, 'src', 'c.ts'), lines(40))
  await writeFile(join(repo, 'logo.png'), Buffer.from([137, 80, 78, 71, 0, 1, 2]))
  await commit(repo, 'first')
  calls.length = input.length = 0
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 3 }))

describe('what two tickets change alike', () => {
  it('is the same file, committed or not, on the same lines or on others, and each says it of the other', async () => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    await put('T-1', 'src/a.ts', lines(40, { 5: 'five' }))
    await commit(folderOf('T-1'))
    await put('T-1', 'src/b.ts', lines(40, { 5: 'five' }))
    await put('T-1', 'src/c.ts', lines(40, { 5: 'five' }))
    await put('T-2', 'src/a.ts', lines(40, { 5: 'FIVE' }))
    await put('T-2', 'src/b.ts', lines(40, { 30: 'thirty' }))
    await commit(folderOf('T-2'))
    expect(said(await look(one, [one, two]))).toEqual({ 'T-2': { 'src/a.ts': 'same', 'src/b.ts': 'other' } })
    expect(said(await look(two, [one, two]))).toEqual({ 'T-1': { 'src/a.ts': 'same', 'src/b.ts': 'other' } })
  })

  it('is a new file with one name in both, and none that only one of them has', async () => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    await put('T-1', 'src/new.ts', 'one\n')
    await put('T-1', 'src/mine.ts', 'one\n')
    await put('T-2', 'src/new.ts', 'two\n')
    await put('T-2', '.env', 'KEY=1\n')
    await put('T-1', '.env', 'KEY=2\n')
    // git may find where each of them came from, and then puts them together by that.
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/new.ts': 'unknown' } })
    await commit(folderOf('T-2'))
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/new.ts': 'unknown' } })
  })

  it('has no word about the lines of a picture, of a file that one of them deleted, and of one that both made the same', async () => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    await put('T-1', 'logo.png', Buffer.from([137, 80, 78, 71, 0, 9]))
    await put('T-2', 'logo.png', Buffer.from([137, 80, 78, 71, 0, 8]))
    await rm(join(folderOf('T-1'), 'src', 'a.ts'))
    await put('T-2', 'src/a.ts', lines(40, { 5: 'five' }))
    for (const id of ['T-1', 'T-2']) await put(id, 'src/b.ts', lines(40, { 5: 'five' }))
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'logo.png': 'unknown', 'src/a.ts': 'unknown', 'src/b.ts': 'unknown' } })
  })

  it('is not what others have merged into main, nor what one of them has from the branch of the other', async () => {
    const one = await start('T-1')
    await put('T-1', 'src/a.ts', lines(40, { 5: 'five' }))
    await commit(folderOf('T-1'))
    // It begins where the first one is.
    const two = await start('T-2', 't-1')
    await put('T-2', 'src/b.ts', lines(40, { 5: 'five' }))
    await writeFile(join(repo, 'src', 'c.ts'), lines(40, { 5: 'theirs' }))
    await commit(repo, 'theirs')
    await git(folderOf('T-1'), 'merge', '-q', '--no-edit', 'main')
    await put('T-2', 'src/c.ts', lines(40, { 5: 'mine' }))
    expect(said(await look(one, [two]))).toEqual({})
    // Once the first one goes on in that file, both change it.
    await put('T-1', 'src/a.ts', lines(40, { 5: 'five', 30: 'thirty' }))
    expect(said(await look(one, [two]))).toEqual({})
    await put('T-2', 'src/a.ts', lines(40, { 5: 'five', 30: 'THIRTY' }))
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/a.ts': 'same' } })
  })

  it('needs a worktree of its own for each: not the main folder, not another repo, not a folder that two tickets name, and not one that is gone', async () => {
    const one = await start('T-1')
    await put('T-1', 'src/a.ts', lines(40, { 5: 'five' }))
    await writeFile(join(repo, 'src', 'a.ts'), lines(40, { 5: 'FIVE' }))
    const other = join(root, 'other')
    await git(root, 'clone', '-q', repo, other)
    await writeFile(join(other, 'src', 'a.ts'), lines(40, { 5: 'FIVE' }))
    const all = [ticket('T-2', { worktreePath: repo }), ticket('T-3', { worktreePath: other }), ticket('T-4')]
    calls.length = 0
    expect(said(await look(one, all))).toEqual({})
    // There is nobody to compare with, so git is not asked at all.
    expect(calls).toEqual([])
    expect(said(await look(one, [ticket('T-5', { worktreePath: folderOf('T-1') })]))).toEqual({})
  })

  it("is there with a session that the user had begun in a worktree of his own, wherever that lies and without a branch too", async () => {
    const one = await start('T-1')
    const folder = join(root, 'spike')
    await git(repo, 'worktree', 'add', '-q', '--detach', folder, 'main')
    const own: Ticket = { id: 'own', source: 'manual', key: 'own', title: 'spike', createdAt: 0, updatedAt: 0, done: false, repoPath: repo, worktreePath: folder, startMode: 'taken-over', takenOver: { at: 1, folder, place: 'worktree' } }
    await put('T-1', 'src/a.ts', lines(40, { 5: 'five' }))
    await writeFile(join(folder, 'src', 'a.ts'), lines(40, { 5: 'FIVE' }))
    expect(said(await look(own, [one]))).toEqual({ 'T-1': { 'src/a.ts': 'same' } })
    expect(said(await look(one, [own]))).toEqual({ own: { 'src/a.ts': 'same' } })
  })

  it('finds a file with an odd name, and does not take a name for a pattern', async () => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const [id, text] of [['T-1', 'one\n'], ['T-2', 'two\n']] as const) {
      await put(id, 'src/[a]*.ts', text)
      await put(id, 'src/ü "x"\tb.ts', text)
    }
    await put('T-2', 'src/a1.ts', 'x\n')
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/[a]*.ts': 'unknown', 'src/ü "x"\tb.ts': 'unknown' } })
  })

  it('says nothing of the lines of a file that both have moved, where git merges by the name before', async () => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const [id, n] of [['T-1', 5], ['T-2', 30]] as const) {
      await rm(join(folderOf(id), 'src', 'a.ts'))
      await put(id, 'lib/a.ts', lines(40, { [n]: id }))
      await commit(folderOf(id))
    }
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'lib/a.ts': 'unknown', 'src/a.ts': 'unknown' } })
  })

  it.each<[string, () => Promise<unknown>]>([
    ['core.autocrlf=input', () => git(repo, 'config', 'core.autocrlf', 'input')],
    ['* text=auto', () => writeFile(join(repo, '.gitattributes'), '* text=auto\n').then(() => commit(repo, 'attributes'))]
  ])('says nothing of the lines when the folder has other line ends than git: %s', async (_name, set) => {
    await set()
    const [one, two] = [await start('T-1'), await start('T-2')]
    await put('T-1', 'src/a.ts', lines(40, { 5: 'x' }).replaceAll('\n', '\r\n'))
    await put('T-2', 'src/a.ts', lines(40, { 30: 'y' }))
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/a.ts': 'unknown' } })
    expect(said(await look(two, [one]))).toEqual({ 'T-1': { 'src/a.ts': 'unknown' } })
    // Once it is committed git has made them alike, and knows.
    await commit(folderOf('T-1'))
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/a.ts': 'other' } })
  })

  it('says nothing of the lines of a file that git merges in another way, by the attributes of either folder', async () => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    await put('T-2', '.gitattributes', '*.ts merge=union\n')
    for (const id of ['T-1', 'T-2']) await put(id, 'src/a.ts', lines(40, { 1: id }))
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/a.ts': 'unknown' } })
    expect(said(await look(two, [one]))).toEqual({ 'T-1': { 'src/a.ts': 'unknown' } })
  })

  it('is seen from both sides, also a new file that one has not committed and that main has got since', async () => {
    const two = await start('T-2')
    await put('T-2', 'doc.md', 'mine\n')
    await writeFile(join(repo, 'doc.md'), 'from main\n')
    await commit(repo, 'a doc')
    const one = await start('T-1')
    await put('T-1', 'doc.md', 'from main, edited\n')
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'doc.md': 'unknown' } })
    expect(said(await look(two, [one]))).toEqual({ 'T-1': { 'doc.md': 'unknown' } })
  })

  it('takes a repo in a folder of both for no file, and it costs the others no word', async () => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const id of ['T-1', 'T-2']) {
      await put(id, 'tool/f', 'x')
      await git(join(folderOf(id), 'tool'), 'init', '-q')
      await put(id, 'src/a.ts', lines(40, { 5: id }))
    }
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/a.ts': 'same' } })
  })

  it.each([['a colon and quotes', 'a:b "c" d', 'same'], ['a line break', 'new\nline', 'same']])('is found in a repo whose folder has %s in its name', async (_name, name, word) => {
    const own = repo
    repo = join(root, name)
    await git(root, 'clone', '-q', own, repo)
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const id of ['T-1', 'T-2']) {
      await put(id, 'src/a.ts', lines(40, { 5: id }))
      await commit(folderOf(id))
    }
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/a.ts': word } })
  })

  it('has a file that goes through a filter once both have committed it, and not while it only looks changed', async () => {
    await git(repo, 'config', 'filter.big.clean', 'sh -c "printf pointer-; shasum"')
    await writeFile(join(repo, '.gitattributes'), '*.png filter=big\n')
    await commit(repo, 'a filter')
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const id of ['T-1', 'T-2']) await put(id, 'logo.png', `picture of ${id}\n`)
    expect(said(await look(one, [two]))).toEqual({})
    await commit(folderOf('T-1'))
    expect(said(await look(one, [two]))).toEqual({})
    await commit(folderOf('T-2'))
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'logo.png': 'unknown' } })
    // Also when it was touched since, and git would have to run the filter to know that it is the same.
    await utimes(join(folderOf('T-2'), 'logo.png'), new Date(), new Date(Date.now() + 5000))
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'logo.png': 'unknown' } })
  })

  it('has the same files as the tab Changes', async () => {
    await start('T-1')
    const folder = folderOf('T-1')
    await put('T-1', 'src/a.ts', lines(40, { 5: 'five' }))
    await put('T-1', 'src/d.ts', 'new\n')
    await commit(folder)
    await put('T-1', 'src/e.ts', 'untracked\n')
    await rm(join(folder, 'src', 'b.ts'))
    await chmod(join(folder, 'logo.png'), 0o755)
    // Only touched.
    await utimes(join(folder, 'src', 'c.ts'), new Date(), new Date(Date.now() + 5000))
    await writeFile(join(repo, 'src', 'c.ts'), lines(40, { 7: 'theirs' }))
    await commit(repo, 'theirs')
    await git(folder, 'merge', '-q', '--no-edit', 'main').catch(() => undefined)
    const tab = await describeChanges(folder, { hasGraph: false })
    const mine = await changedIn(folder, [tab.since], await quietly(folder))
    expect([...mine.keys()].sort()).toEqual(tab.files.map((f) => f.path))
    expect([...mine].filter(([, { isNew }]) => isNew).map(([path]) => path).sort()).toEqual(tab.files.filter((f) => f.state === 'new').map((f) => f.path))
  })
})

describe('when it cannot be told', () => {
  it('a branch that began on the other one shares nothing with it that it only has from there, also when no lines can be compared', async () => {
    const one = await start('T-1')
    await put('T-1', 'src/a.ts', lines(40, { 5: 'five' }))
    await commit(folderOf('T-1'))
    const two = await start('T-2', 't-1')
    await put('T-2', 'src/b.ts', lines(40, { 5: 'five' }))
    await put('T-1', 'src/b.ts', lines(40, { 5: 'FIVE' }))
    for (const limit of [1, 20_000]) {
      expect(Object.keys(said(await look(one, [two], limit))['T-2'] ?? {}), `${limit}`).toEqual(['src/b.ts'])
      expect(Object.keys(said(await look(two, [one], limit))['T-1'] ?? {}), `${limit}`).toEqual(['src/b.ts'])
    }
  })

  it('a picture and a file of many megabytes are not copied for it: both change them, and that is all', async () => {
    const big = (id: string): string => lines(400_000, { 5: id })
    await writeFile(join(repo, 'src', 'big.json'), big('main'))
    await commit(repo, 'big')
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const id of ['T-1', 'T-2']) {
      await put(id, 'logo.png', Buffer.from([137, 80, 78, 71, 0, id === 'T-1' ? 9 : 8]))
      await put(id, 'src/big.json', big(id))
      await put(id, 'src/a.ts', lines(40, { 5: id }))
      await commit(folderOf(id))
    }
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'logo.png': 'unknown', 'src/a.ts': 'same', 'src/big.json': 'unknown' } })
    expect(input.filter((text) => text !== undefined).join('\n')).not.toContain(await git(folderOf('T-1'), 'rev-parse', 'HEAD:src/big.json'))
    expect(input.join('\n')).toContain(await git(folderOf('T-1'), 'rev-parse', 'HEAD:src/a.ts'))
  })

  it('in time, only that both change the file is said', async () => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const id of ['T-1', 'T-2']) await put(id, 'src/a.ts', lines(40, { 5: id }))
    expect(said(await look(one, [two], 1))).toEqual({ 'T-2': { 'src/a.ts': 'unknown' } })
  })

  it('of one whose folder git cannot read, the others are read all the same, and it is named', async () => {
    const [one, two, three] = [await start('T-1'), await start('T-2'), await start('T-3')]
    for (const id of ['T-1', 'T-2', 'T-3']) await put(id, 'src/a.ts', lines(40, { 5: id }))
    await writeFile(join(repo, '.git', 'worktrees', 'T-2', 'index'), 'damaged')
    const r = await look(one, [two, three])
    expect(said(r)).toEqual({ 'T-3': { 'src/a.ts': 'same' } })
    expect(r.failed).toEqual(['T-2'])
  })

  it('a look at a ticket that is out by now stops, and says nothing', async () => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const id of ['T-1', 'T-2']) await put(id, 'src/a.ts', lines(40, { 5: id }))
    calls.length = 0
    expect(await createPairReader({ root: looks })(one, [two], () => calls.length >= 4)).toBeUndefined()
    expect(calls.length).toBeLessThanOrEqual(6)
    expect(await readdir(looks)).toEqual([])
  })
})

describe('no trace', () => {
  /** With objects of a merge that somebody made before: git would put a new time on those that it makes again. */
  const world = async (): Promise<[Ticket, Ticket]> => {
    const [one, two] = [await start('T-1'), await start('T-2')]
    await put('T-1', 'src/a.ts', lines(40, { 5: 'five' }))
    await put('T-2', 'src/a.ts', lines(40, { 30: 'thirty' }))
    for (const id of ['T-1', 'T-2']) await commit(folderOf(id))
    await git(repo, 'branch', 'both', 't-1')
    const merge = join(root, 'merge')
    await git(repo, 'worktree', 'add', '-q', merge, 'both')
    await git(merge, 'merge', '-q', '--no-edit', 't-2')
    await git(repo, 'worktree', 'remove', '--force', merge)
    return [one, two]
  }
  it.each([
    ['loose objects, clean', false, false],
    ['packed objects, clean', true, false],
    ['loose objects, a clash that is not committed', false, true],
    ['packed objects, a clash that is not committed', true, true]
  ])('in the repo and in both folders: %s', async (_name, isPacked, isClash) => {
    const [one, two] = await world()
    if (isPacked) await git(repo, 'gc', '-q')
    if (isClash) for (const id of ['T-1', 'T-2']) await put(id, 'src/b.ts', lines(40, { 5: id }))
    await age(join(repo, '.git'))
    const before = await sums(repo)
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/a.ts': 'other', ...(isClash && { 'src/b.ts': 'same' }) } })
    expect(said(await look(two, [one]))).toEqual({ 'T-1': { 'src/a.ts': 'other', ...(isClash && { 'src/b.ts': 'same' }) } })
    expect(await sums(repo)).toEqual(before)
    expect(await readdir(looks)).toEqual([])
  })

  it('while somebody commits in both folders, and none of these commits fails', async () => {
    const [one, two] = await world()
    let isOver = false
    const work = (async () => {
      for (let i = 0; i < 12; i++) {
        for (const id of ['T-1', 'T-2']) {
          await put(id, 'src/c.ts', `${id} ${i}\n`)
          await commit(folderOf(id))
        }
      }
      isOver = true
    })()
    while (!isOver) await look(one, [two])
    await work
    expect(said(await look(one, [two]))).toMatchObject({ 'T-2': { 'src/c.ts': 'same' } })
  })
})

describe('no program of the repo runs', () => {
  it('not a hook, not a filter, not a merge driver, not the file monitor', async () => {
    const ran = join(root, 'ran')
    const program = join(root, 'program.sh')
    await writeFile(program, `#!/bin/sh\necho "$0 $@" >> '${ran}'\ncat\n`)
    await chmod(program, 0o755)
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const id of ['T-1', 'T-2']) {
      await put(id, '.gitattributes', '*.ts filter=mine merge=mine diff=mine\n')
      await put(id, 'src/a.ts', lines(40, { 5: id }))
    }
    await mkdir(join(repo, '.git', 'info'), { recursive: true })
    await writeFile(join(repo, '.git', 'info', 'attributes'), '*.ts merge=mine\n')
    for (const name of ['post-index-change', 'post-checkout', 'pre-commit', 'reference-transaction']) {
      await writeFile(join(repo, '.git', 'hooks', name), `#!/bin/sh\necho ${name} >> '${ran}'\n`)
      await chmod(join(repo, '.git', 'hooks', name), 0o755)
    }
    const settings = { 'filter.mine.clean': program, 'filter.mine.smudge': program, 'filter.mine.required': 'true', 'merge.mine.driver': `${program} %O %A %B`, 'merge.default': 'mine', 'diff.mine.textconv': program, 'diff.mine.command': program, 'diff.external': program, 'core.fsmonitor': program, 'hook.x.command': program, 'hook.x.event': 'post-index-change', 'merge.renormalize': 'true' }
    for (const [name, value] of Object.entries(settings)) await git(repo, 'config', name, value)
    await appendFile(join(folderOf('T-1'), 'src', 'b.ts'), 'x\n')
    await appendFile(join(folderOf('T-2'), 'src', 'b.ts'), 'y\n')
    await rm(ran, { force: true })
    // What goes through a filter is not what lies in the folder, so nobody can say whether it was changed.
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { '.gitattributes': 'unknown' } })
    await expect(readFile(ran, 'utf8')).rejects.toThrow('ENOENT')
    for (const id of ['T-1', 'T-2']) await put(id, '.gitattributes', `*.ts merge=mine diff=mine\n# ${id}\n`)
    await rm(ran, { force: true })
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { '.gitattributes': 'unknown', 'src/a.ts': 'unknown', 'src/b.ts': 'unknown' } })
    // Without the driver as git's way for these files the lines are compared, with all else as it is.
    await rm(join(repo, '.git', 'info', 'attributes'))
    await git(repo, 'config', '--unset', 'merge.default')
    for (const id of ['T-1', 'T-2']) await put(id, '.gitattributes', `*.ts diff=mine\n# ${id}\n`)
    await rm(ran, { force: true })
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { '.gitattributes': 'unknown', 'src/a.ts': 'same', 'src/b.ts': 'same' } })
    await expect(readFile(ran, 'utf8')).rejects.toThrow('ENOENT')
  })
})

describe("the user's own settings of git", () => {
  const before = process.env['GIT_CONFIG_GLOBAL']
  afterEach(() => {
    if (before === undefined) delete process.env['GIT_CONFIG_GLOBAL']
    else process.env['GIT_CONFIG_GLOBAL'] = before
  })
  it.each([
    ['for every file', { 'merge.default': 'mine' }, 'unknown'],
    ['by attributes for all repos', { 'core.attributesFile': 'attributes' }, 'unknown'],
    ['that no file has', {}, 'same']
  ])('name a merge driver %s: it does not run, and no word is said of what it would do', async (_name, settings, word) => {
    const ran = join(root, 'ran')
    const program = join(root, 'program.sh')
    await writeFile(program, `#!/bin/sh\necho x >> '${ran}'\nexit 0\n`)
    await chmod(program, 0o755)
    await writeFile(join(root, 'attributes'), '* merge=mine\n')
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const id of ['T-1', 'T-2']) await put(id, 'src/a.ts', lines(40, { 5: id }))
    const global = join(root, 'gitconfig')
    for (const [name, value] of Object.entries({ 'merge.mine.driver': `${program} %O %A %B`, ...settings })) await git(repo, 'config', '--file', global, name, name === 'core.attributesFile' ? join(root, value) : value)
    process.env['GIT_CONFIG_GLOBAL'] = global
    expect(said(await look(one, [two]))).toEqual({ 'T-2': { 'src/a.ts': word } })
    await expect(readFile(ran, 'utf8')).rejects.toThrow('ENOENT')
  })
})

describe('a filter that only one of the folders has', () => {
  it.each(['of its own settings', 'of its branch', 'by a pattern for its folder'])('does not run either: one %s', async (whose) => {
    const ran = join(root, 'ran')
    const [one, two] = [await start('T-1'), await start('T-2')]
    for (const id of ['T-1', 'T-2']) await put(id, 'src/a.ts', lines(40, { 5: id }))
    await writeFile(join(repo, '.git', 'info', 'attributes'), '*.ts filter=mine\n')
    const program = `sh -c 'echo x >> "${ran}"; cat'`
    if (whose === 'of its branch') {
      await git(repo, 'config', '--file', join(root, 'more'), 'filter.mine.clean', program)
      await git(repo, 'config', 'includeIf.onbranch:t-2.path', join(root, 'more'))
    } else if (whose === 'by a pattern for its folder') {
      await git(repo, 'config', '--file', join(root, 'more'), 'filter.mine.clean', program)
      await git(repo, 'config', 'includeIf.gitdir/i:**/t-2.path', join(root, 'more'))
    } else {
      await git(repo, 'config', 'extensions.worktreeConfig', 'true')
      await git(folderOf('T-2'), 'config', '--worktree', 'filter.mine.clean', program)
    }
    await rm(ran, { force: true })
    await look(one, [two])
    await expect(readFile(ran, 'utf8')).rejects.toThrow('ENOENT')
  })
})

describe('twenty tickets of one repo at work', () => {
  it('cost one git for each of the others, and more only for one that shares a file', async () => {
    const all: Ticket[] = []
    for (let i = 1; i <= 20; i++) {
      all.push(await start(`T-${i}`))
      await put(`T-${i}`, `src/own${i}.ts`, 'x\n')
      await commit(folderOf(`T-${i}`))
    }
    await put('T-1', 'src/a.ts', lines(40, { 5: 'five' }))
    const read = createPairReader({ limitMs: 20_000, root: looks })
    const count = async (id: string): Promise<number> => {
      calls.length = 0
      await read(all.find((t) => t.id === id)!, all, () => false)
      return calls.length
    }
    // Of the repo and of this ticket: its worktrees, its settings, the default branch (two, without a server), its tip, and what the ticket changes (two).
    const own = 7
    // The first look asks for each where its branch began.
    expect(await count('T-1')).toBe(own + 1 + 2 * 19)
    expect(await count('T-1')).toBe(own + 19)
    // One that has changed nothing yet asks for no other.
    all.push(await start('T-21'))
    expect(await count('T-21')).toBeLessThanOrEqual(own + 1)
    await put('T-7', 'src/a.ts', lines(40, { 5: 'FIVE' }))
    // The first time: the attributes on each side, where the two part, what stood there, the files as they are and their line ends, and the merge.
    const pair = 2 + 1 + 1 + 2 * (7 + 1) + 3
    expect(await count('T-1')).toBeLessThanOrEqual(own + 1 + 20 + pair)
    // After that nothing is compared again, also by the other one of the pair, but the attributes.
    expect(await count('T-1')).toBe(own + 20 + 1)
    expect(await count('T-7')).toBeLessThanOrEqual(own + 20 + 1)
  })

  it('that all change one file cost no more than that either, once they were compared', async () => {
    const all: Ticket[] = []
    for (let i = 1; i <= 6; i++) {
      all.push(await start(`T-${i}`))
      await put(`T-${i}`, 'src/a.ts', lines(40, { [i * 6]: `T-${i}` }))
      if (i % 2 === 0) await commit(folderOf(`T-${i}`))
    }
    const read = createPairReader({ limitMs: 20_000, root: looks })
    const [one, two] = [all[0]!, all[1]!]
    const first = said((await read(one, all, () => false))!)
    calls.length = 0
    expect(said((await read(one, all, () => false))!)).toEqual(first)
    expect(calls).toHaveLength(7 + 5 + 1)
    expect(calls).not.toContain('merge-tree')
    // One of them goes on: that pair alone is compared.
    await put('T-1', 'src/b.ts', lines(40, { 1: 'x' }))
    await put('T-2', 'src/a.ts', lines(40, { 6: 'T-2' }))
    calls.length = 0
    expect(said((await read(one, all, () => false))!)).toMatchObject({ [two.id]: { 'src/a.ts': 'same' }, 'T-3': { 'src/a.ts': 'other' } })
    expect(calls.filter((c) => c === 'merge-tree')).toHaveLength(1)
  })
})
