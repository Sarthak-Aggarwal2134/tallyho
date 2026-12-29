import { createHash } from 'node:crypto'
import { realpathSync, rmSync } from 'node:fs'
import { chmod, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type CodeIndex, isNoUseFound, type Users, usersOf } from '@shared/codeIndex'
import { answer } from '../../../src/main/codeIndex/answers'
import { Indexer } from '../../../src/main/codeIndex/indexer'
import type { Reader } from '../../../src/main/codeIndex/read/reader'
import * as files from '../../../src/main/codeIndex/files'
import { git } from '../../../src/main/git/git'
import { seeded } from '../../shared/random'
import { linksIn, theReader } from './world'

vi.mock('../../../src/main/codeIndex/files', async (load) => {
  const real = await load<typeof files>()
  return { ...real, readBytes: vi.fn(real.readBytes), readWhole: vi.fn(real.readWhole) }
})

const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com']
let dir: string
let indexer: Indexer
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-index-'))
  indexer = new Indexer(await theReader())
})
afterEach(async () => {
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

const put = async (path: string, text: string | Uint8Array, home = dir): Promise<void> => {
  await mkdir(dirname(join(home, path)), { recursive: true })
  await writeFile(join(home, path), text)
}
const commit = async (home = dir): Promise<string> => {
  await git(home, ['add', '-A'])
  await git(home, [...ID, 'commit', '-q', '-m', 'x'])
  return (await git(home, ['rev-parse', 'HEAD'])).trim()
}
const start = (): Promise<string> => git(dir, ['init', '-q', '-b', 'main'])
const why = (index: CodeIndex): Record<string, string> => Object.fromEntries(index.unread.map((u) => [u.file, u.why]))

describe('what is read of a folder', () => {
  it('in a repo without a commit: what git tracks and what is new, without what is ignored; names with spaces and other letters', async () => {
    await start()
    await put('.gitignore', 'out/\n')
    await put('out/built.ts', 'export function built() {}\n')
    await put('my folder/größe 名.ts', 'export function a() {}\n')
    await put('use.ts', "import { a } from './my folder/größe 名'\na()\n")
    await git(dir, ['add', 'use.ts'])
    const index = await indexer.now(dir)
    expect(index.files.map((f) => f.path).sort()).toEqual(['.gitignore', 'my folder/größe 名.ts', 'use.ts'])
    expect(linksIn(index)).toEqual(['use.ts calls my folder/größe 名.ts#a'])
  })

  it('without git too, and what is left out then is named', async () => {
    await put('a.py', 'def a(): pass\na()\n')
    await put('node_modules/x/b.js', 'function b() {}\n')
    await put('.github/x.yml', 'a: 1\n')
    await put('sub/venv/c.py', 'a()\n')
    await put('.env', 'a=1\n')
    const index = await indexer.now(dir)
    expect(linksIn(index)).toEqual(['a.py calls a.py#a'])
    expect(why(index)).toEqual({ '.env': 'left', '.github/': 'left', 'node_modules/': 'left', 'sub/venv/': 'left' })
    expect(index.files.map((f) => f.path)).toEqual(['a.py'])
  })

  it('a graphify-out folder, which a tool left that is gone from the app, is no code: not in the folder, not in a commit, with and without git', async () => {
    await put('a.py', 'def a(): pass\n')
    await put('graphify-out/graph.json', '{"a": 1}\n')
    await put('sub/graphify-out/x.py', 'def a(): pass\n')
    const paths = async (of: Promise<CodeIndex>): Promise<string[]> => (await of).files.map((f) => f.path)
    expect(await paths(indexer.now(dir))).toEqual(['a.py'])
    await start()
    expect(await paths(indexer.now(dir))).toEqual(['a.py'])
    const head = await commit()
    await put('a.py', 'def a(): return 1\n')
    expect(await paths(indexer.at(dir, head))).toEqual(['a.py'])
    // It stays where it is.
    expect((await readdir(join(dir, 'graphify-out')))).toEqual(['graph.json'])
  })

  it('runs no program that the settings of the repo name', async () => {
    await start()
    await put('a.ts', 'export function lonely() {}\n')
    await put('.gitignore', 'out/\n')
    await commit()
    await put('.git/evil.sh', `#!/bin/sh\ntouch '${dir}/.git/ran'\n`)
    await chmod(join(dir, '.git/evil.sh'), 0o755)
    await git(dir, ['config', 'core.fsmonitor', join(dir, '.git/evil.sh')])
    await put('b.ts', '')
    await answer(indexer, 'users', { dir, id: 'a.ts#lonely' })
    await indexer.at(dir, 'HEAD')
    expect(await readdir(join(dir, '.git'))).not.toContain('ran')
  })

  it('a list of git that leads out of the folder is not followed', async () => {
    await start()
    await put('repo/x/secret.ts', 'export const x = 1\n')
    const repo = join(dir, 'repo')
    await git(repo, ['init', '-q'])
    await git(repo, ['add', 'x/secret.ts'])
    await put('secret.ts', 'export const secret = 1\n')
    // As if somebody had written `../secret.ts` in it.
    const list = await readFile(join(repo, '.git/index'))
    const body = Buffer.from(list.subarray(0, -20).toString('latin1').replace('x/secret.ts\0\0', '../secret.ts\0'), 'latin1')
    await writeFile(join(repo, '.git/index'), Buffer.concat([body, createHash('sha1').update(body).digest()]))
    expect((await git(repo, ['ls-files'])).trim()).toBe('../secret.ts')
    expect((await indexer.now(repo)).definitions.map((d) => d.name)).not.toContain('secret')
  })

  it('a folder that goes while it is read is no answer', async () => {
    for (let i = 0; i < 5; i++) await put(`${i}.ts`, `export const n${i} = 1\n`)
    const read = vi.mocked(files.readBytes)
    const real = read.getMockImplementation()!
    read.mockImplementationOnce((path) => {
      const bytes = real(path)
      rmSync(dir, { recursive: true })
      return bytes
    })
    await expect(indexer.now(dir)).rejects.toThrow('The folder went away while its code was read.')
  })

  it('says what it did not look at: links, repos inside of it, large, binary and minified files', async () => {
    await start()
    await put('real.ts', 'export function real() {}\n')
    await symlink(join(dir, 'real.ts'), join(dir, 'link.ts'))
    await symlink('/etc/hosts', join(dir, 'away.ts'))
    await mkdir(join(dir, 'inner'))
    await git(join(dir, 'inner'), ['init', '-q'])
    await put('inner/x.ts', 'export function inner() {}\n')
    await put('big.ts', `// ${'x'.repeat(1_000_000)}\n`)
    await put('pic.ts', new Uint8Array([1, 0, 2]))
    await put('min.js', `function a(){${'b();'.repeat(8000)}}`)
    await put('notes.kt', 'real()\n')
    await put('secret.ts', 'export function secret() {}\n')
    await chmod(join(dir, 'secret.ts'), 0)
    const index = await indexer.now(dir)
    expect(why(index)).toEqual({ 'link.ts': 'link', 'away.ts': 'link', 'inner/': 'submodule', 'big.ts': 'large', 'pic.ts': 'binary', 'min.js': 'minified', 'notes.kt': 'language', 'secret.ts': 'unreadable' })
    expect(index.definitions.map((d) => d.id)).toEqual(['real.ts#real'])
    expect(index.words).toEqual({ real: ['notes.kt'] })
  })

  it('names the files that there is no room for, and keeps the shortest words, so that nobody takes silence for an answer', async () => {
    await start()
    await put('a.ts', 'export function f() {}\n')
    await put('b.kt', 'f()\n')
    await put('c.ts', 'export function late() {}\n')
    const small = new Indexer(await theReader(), { maxFiles: 2 })
    for (const index of [await small.now(dir), await small.now(dir), await small.at(dir, await commit())]) {
      expect(why(index)).toEqual({ 'b.kt': 'language', 'c.ts': 'unreadable' })
      expect(usersOf(index, 'a.ts#f').unchecked).toEqual(['b.kt'])
    }
  })

  it('a file that vanishes while it is read is as if it had never been listed', async () => {
    await start()
    await put('a.ts', 'export function a() {}\n')
    await put('b.ts', 'export function b() {}\n')
    const real = vi.mocked(files.readBytes).getMockImplementation()!
    vi.mocked(files.readBytes).mockImplementation((path) => {
      if (!path.endsWith('a.ts')) return real(path)
      rmSync(path)
      return real(path)
    })
    try {
      const index = await indexer.now(dir)
      expect(index.files.map((f) => f.path)).toEqual(['b.ts'])
    } finally {
      vi.mocked(files.readBytes).mockImplementation(real)
    }
  })
})

describe('what no link leads to is looked for in the files as they are at that moment', () => {
  const ask = (id: string, from = indexer): Promise<Users> => answer(from, 'users', { dir, id })
  const LIB = 'export function lonely() {}\n'
  const CALL = "import { lonely } from './lib'\nlonely()\n"
  beforeEach(async () => {
    await start()
    await put('lib.ts', LIB)
  })

  it('also in those that the index does not read: large, minified, binary, and those that there is no room for', async () => {
    await put('big.ts', CALL + '// xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\n'.repeat(26_000))
    await put('min.js', `import{lonely}from'./lib';lonely();${'var a=1;'.repeat(4000)}`)
    await put('data.bin', new Uint8Array([0, 1, 10, ...Buffer.from('lonely'), 0]))
    await put('z.ts', CALL)
    const small = new Indexer(await theReader(), { maxFiles: 4 })
    const users = await ask('lib.ts#lonely', small)
    expect(why(await small.now(dir))).toEqual({ 'big.ts': 'large', 'data.bin': 'binary', 'min.js': 'minified', 'z.ts': 'unreadable' })
    expect(users.search).toMatchObject({ files: 5, total: 6, open: 6, unread: [] })
    expect(users.search!.places.map((p) => `${p.file}:${p.line}`)).toEqual(['big.ts:1', 'big.ts:2', 'data.bin:2', 'min.js:1', 'z.ts:1', 'z.ts:2'])
  })

  it('what cannot be looked through is said: a repo inside of it, a link that leads out, what may not be read', async () => {
    await mkdir(join(dir, 'inner'))
    await git(join(dir, 'inner'), ['init', '-q'])
    await put('inner/x.ts', CALL)
    await symlink('/etc/hosts', join(dir, 'away.ts'))
    await symlink('lib.ts', join(dir, 'near.ts'))
    await put('secret.ts', CALL)
    await chmod(join(dir, 'secret.ts'), 0)
    const users = await ask('lib.ts#lonely')
    expect(users.search).toMatchObject({ files: 1, total: 0, unread: [{ file: 'away.ts', why: 'link' }, { file: 'inner/', why: 'submodule' }, { file: 'secret.ts', why: 'unreadable' }] })
    expect(isNoUseFound(users)).toBe(false)
  })

  it('a file that a sparse checkout leaves out is said to be missing; one that was deleted is just gone', async () => {
    await put('app/a.ts', CALL.replace('./lib', '../lib'))
    await put('gone.ts', CALL)
    await commit()
    await git(dir, ['sparse-checkout', 'set', '--no-cone', '/*.ts'])
    await rm(join(dir, 'gone.ts'))
    expect(why(await indexer.now(dir))).toEqual({ 'app/a.ts': 'absent' })
    expect((await ask('lib.ts#lonely')).search).toMatchObject({ files: 1, total: 0, unread: [{ file: 'app/a.ts', why: 'absent' }] })
  })

  it('what git ignores is not looked at, and named when nothing was found', async () => {
    await put('.gitignore', 'local.ts\nout/\n')
    await put('local.ts', CALL)
    await put('out/x.js', 'lonely()\n')
    const users = await ask('lib.ts#lonely')
    expect(users.search!.unread).toEqual([{ file: 'local.ts', why: 'ignored' }, { file: 'out/', why: 'ignored' }])
    expect(isNoUseFound(users)).toBe(false)
  })

  it('opens a file once for many questions, and again when it changed', async () => {
    await put('notes.md', 'lonely\n')
    await ask('lib.ts#lonely')
    const read = vi.mocked(files.readWhole)
    read.mockClear()
    expect((await ask('lib.ts#lonely')).search).toMatchObject({ total: 1 })
    expect(read).not.toHaveBeenCalled()
    await put('notes.md', 'lonely\nlonely again\n')
    expect((await ask('lib.ts#lonely')).search).toMatchObject({ total: 2 })
    expect(read.mock.calls.map(([, path]) => path)).toEqual(['notes.md'])
  })

  it('looks for a name that is built from parts, or written in another way, too', async () => {
    await put('a.py', "class C:\n    def on_open(self): ...\n    def go(self, what): getattr(self, 'on_' + what)()\n")
    await put('b.vue', '<Lonely />\n')
    const own = async (id: string): Promise<Users['search']> => (await ask(id)).search
    expect((await own('a.py#C.on_open'))!.perhaps).toEqual([{ file: 'a.py', line: 3, how: 'parts' }])
    expect((await own('lib.ts#lonely'))!.perhaps).toEqual([{ file: 'b.vue', line: 1, how: 'writing' }])
  })

  it('sees what was written since, and still counts the place that no link explains once one leads there', async () => {
    expect(isNoUseFound(await ask('lib.ts#lonely'))).toBe(true)
    await put('notes.md', 'lonely\n')
    expect((await ask('lib.ts#lonely')).search).toMatchObject({ files: 2, total: 1 })
    await put('use.ts', CALL)
    const now = await ask('lib.ts#lonely')
    expect(now.sure).toHaveLength(1)
    expect(now.search).toMatchObject({ files: 3, open: 1, places: [{ file: 'notes.md', line: 1 }] })
  })
})

describe('after an edit', () => {
  it('reads only what changed, and links only that when no other file can see a difference', async () => {
    await start()
    await put('a.ts', "import { b } from './b'\nexport function a() { b() }\n")
    await put('b.ts', 'export function b() { return 1 }\n')
    await indexer.now(dir)
    expect(indexer.took).toMatchObject({ read: 2, linked: 2 })
    const first = await indexer.now(dir)
    expect(indexer.took).toMatchObject({ read: 0, linked: 0 })
    expect(await indexer.now(dir)).toBe(first)

    // Only the inside of a function, with a line more.
    await put('b.ts', '\nexport function b() { const c = 2; return c }\n')
    const second = await indexer.now(dir)
    expect(indexer.took).toMatchObject({ read: 1, linked: 1 })
    expect(second.definitions.find((d) => d.name === 'b')).toMatchObject({ line: 2 })
    expect(linksIn(second)).toEqual(['a.ts#a calls b.ts#b'])

    await put('b.ts', 'export function c() {}\n')
    expect(linksIn(await indexer.now(dir))).toEqual([])
    expect(indexer.took).toMatchObject({ read: 1, linked: 2 })
    // Back to what it was: known by its content.
    await put('b.ts', 'export function b() { return 1 }\n')
    expect(linksIn(await indexer.now(dir))).toEqual(['a.ts#a calls b.ts#b'])
    expect(indexer.took).toMatchObject({ read: 0 })
    await utimes(join(dir, 'b.ts'), new Date(), new Date(Date.now() + 5000))
    await indexer.now(dir)
    expect(indexer.took).toMatchObject({ read: 0, linked: 0 })
  })

  it('another worktree of the repo, and any commit of it, share what is known', async () => {
    await start()
    await put('a.ts', 'export function a() {}\n')
    await put('b.ts', "import { a } from './a'\na()\n")
    const first = await commit()
    const wt = `${dir}-wt`
    await git(dir, ['worktree', 'add', '-q', wt, '-b', 'ticket'])
    try {
      await indexer.now(dir)
      await put('a.ts', 'export function other() {}\n', wt)
      await put('new.ts', 'export function fresh() {}\n', wt)
      const index = await indexer.now(wt)
      expect(indexer.took.read).toBe(2)
      expect(linksIn(index)).toEqual([])
      expect(linksIn(await indexer.at(wt, first))).toEqual(['b.ts calls a.ts#a'])
      expect(indexer.took.read).toBe(0)
      // One that knows nothing yet takes the contents from git.
      const other = new Indexer(await theReader())
      expect(linksIn(await other.at(wt, first))).toEqual(['b.ts calls a.ts#a'])
      expect(other.took.read).toBe(2)
    } finally {
      await rm(wt, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('links a commit only when the folder differs from it', async () => {
    await start()
    await put('a.ts', 'export function a() {}\n')
    await put('b.ts', "import { a } from './a'\na()\n")
    await symlink('a.ts', join(dir, 'link.ts'))
    const first = await commit()
    const now = await indexer.now(dir)
    expect(await indexer.at(dir, first)).toBe(now)
    await put('new.ts', 'export function fresh() {}\n')
    const later = await indexer.now(dir)
    const then = await indexer.at(dir, first)
    expect([later.files.length, then.files.length, linksIn(then)]).toEqual([3, 2, ['b.ts calls a.ts#a']])
  })

  it('lets go of the oldest facts when it has too many, and answers all the same', async () => {
    await start()
    for (let i = 0; i < 9; i++) await put(`f${i}.ts`, `export function f${i}() {}\n`)
    const small = new Indexer(await theReader(), { maxKept: 90 })
    expect((await small.now(dir)).definitions).toHaveLength(9)
    await put('f0.ts', 'export function changed() {}\n')
    expect((await small.now(dir)).definitions.map((d) => d.name)).toContain('changed')
  })

  // Whatever was edited, the answer is that of somebody who sees the folder for the first time.
  it('says the same as reading it for the first time, over many edits', async () => {
    await start()
    const random = seeded(7)
    const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
    const names = ['one', 'two', 'three', 'four']
    const text = (i: number): string =>
      [
        ...names.slice(0, 2).map((n) => `import { ${n}, Box as Box${n} } from './m${Math.floor(random() * 5)}'`),
        ...Array.from({ length: Math.floor(random() * 3) }, () => ''),
        `export class Box { held = ${pick(['new Boxone()', '1', 'one()'])}; go() { ${pick(['this.held.go()', 'const a = one(); a.go()', 'two()', ''])} } }`,
        ...names.filter(() => random() > 0.3).map((n) => `export ${pick(['', 'async '])}function ${n}(a${pick(['', ': Boxtwo', ': string'])}) { ${pick(['const x = 1;', 'let y = two;', ''])} ${pick(['a.go()', 'one()', 'return new Box()', 'return new Boxone().held', 'const { go } = a; go()'])} }`),
        `// ${i}`
      ].join('\n')
    for (let i = 0; i < 5; i++) await put(`m${i}.ts`, text(i))
    let small = 0
    for (let step = 0; step < 60; step++) {
      const path = `m${Math.floor(random() * 5)}.ts`
      const action = random()
      if (action < 0.35) await put(path, text(step))
      else if (action < 0.85) await put(path, (await readFile(join(dir, path), 'utf8').catch(() => text(step))).replace(/const x = 1;|let y = two;|\/\/ \d+/, () => pick(['const x = 1;', 'let y = two;', `// ${step}`, 'const z = one(), w = z;'])))
      else if (action < 0.92) await rm(join(dir, path), { force: true })
      else await rename(join(dir, path), join(dir, `m${Math.floor(random() * 5)}.ts`)).catch(() => undefined)
      const index = await indexer.now(dir)
      if (indexer.took.linked === 1) small++
      const fresh = await new Indexer(await theReader()).now(dir)
      expect(index, `after ${step} edits`).toEqual(fresh)
    }
    expect(small).toBeGreaterThan(5)
  })
})

describe('git is only asked for what lies here', () => {
  it('nothing is fetched into a clone without its contents: what is missing is said to be so, and the rest is read', async () => {
    await start()
    await git(dir, ['config', 'uploadpack.allowFilter', 'true'])
    await git(dir, ['config', 'uploadpack.allowAnySHA1InWant', 'true'])
    await put('a.ts', 'export function one() {}\n')
    await put('b.ts', "import { one } from './a'\nexport function b() { one() }\n")
    await commit()
    await put('a.ts', 'export function two() {}\n')
    await commit()
    const clone = `${dir}-clone`
    try {
      await git(tmpdir(), ['clone', '-q', '--filter=blob:none', `file://${dir}`, clone])
      const packs = (): Promise<string[]> => readdir(join(clone, '.git/objects/pack'))
      const before = await packs()
      const then = await indexer.at(clone, 'HEAD~1')
      expect(why(then)).toEqual({ 'a.ts': 'absent' })
      expect(then.definitions.map((d) => d.id)).toEqual(['b.ts#b'])
      expect((await indexer.now(clone)).definitions).toHaveLength(2)
      expect(await packs()).toEqual(before)
    } finally {
      await rm(clone, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('each call has a limit of time, and one that is stopped is an error: the folder is not read as if it had no git', async () => {
    await start()
    await put('.gitignore', 'big/\n')
    await put('big/ignored.ts', 'export function ignored() {}\n')
    await commit()
    const slow = await mkdtemp(join(tmpdir(), 'td-slow-'))
    await writeFile(join(slow, 'git'), '#!/bin/sh\nexec sleep 20\n')
    await chmod(join(slow, 'git'), 0o755)
    const { PATH } = process.env
    process.env['PATH'] = `${slow}:${PATH}`
    files.LIMITS.listMs = 150
    files.LIMITS.readMs = 150
    try {
      const begin = performance.now()
      await expect(files.listFiles(dir)).rejects.toThrow('git took too long')
      await expect(files.listCommit(dir, 'HEAD')).rejects.toThrow('git took too long')
      await expect(files.readBlobs(dir, ['0'.repeat(40)])).rejects.toThrow('git took too long')
      expect(performance.now() - begin).toBeLessThan(5_000)
    } finally {
      process.env['PATH'] = PATH
      files.LIMITS.listMs = files.LIMITS.readMs = 60_000
      await rm(slow, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})

describe('nothing outside of the folder is read', () => {
  it('when a folder in it became a link, what lies there is not taken for what git has under that name', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'td-outside-'))
    try {
      await put('b.ts', 'export function secret() {}\n', outside)
      await put('deep/c.ts', 'export function secret2() {}\n', outside)
      await start()
      await put('a/b.ts', 'export function own() {}\n')
      await put('a/deep/c.ts', 'export function own2() {}\n')
      await put('use.ts', 'export function use() {}\n')
      await git(dir, ['add', '-A'])
      await indexer.now(dir)
      await rm(join(dir, 'a'), { recursive: true })
      await symlink(outside, join(dir, 'a'))
      for (const one of [indexer, new Indexer(await theReader())]) {
        const index = await one.now(dir)
        expect(index.definitions.map((d) => d.id)).toEqual(['use.ts#use'])
        expect(why(index)).toEqual({ a: 'link', 'a/b.ts': 'link', 'a/deep/c.ts': 'link' })
        const users = await answer(one, 'users', { dir, id: 'use.ts#use' })
        expect(users.search).toMatchObject({ files: 1, total: 0 })
        expect(users.search!.unread.map((u) => u.file).sort()).toEqual(['a', 'a/b.ts', 'a/deep/c.ts'])
      }
    } finally {
      await rm(outside, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('also when the link is put there between the look and the reading', async () => {
    const outside = await mkdtemp(join(tmpdir(), 'td-outside-'))
    try {
      await put('b.ts', 'export function secret() {}\n', outside)
      await put('a/b.ts', 'export function own() {}\n')
      const real = realpathSync(dir)
      expect(files.lookAt(join(real, 'a/b.ts'))).toHaveProperty('stamp')
      await rm(join(dir, 'a'), { recursive: true })
      await symlink(outside, join(dir, 'a'))
      expect(files.readBytes(join(real, 'a/b.ts'))).toBeUndefined()
      expect(files.readBytes(join(realpathSync(outside), 'b.ts'))).toBeDefined()
    } finally {
      await rm(outside, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('a folder that is reached through a link itself is read as any other', async () => {
    const link = `${dir}-link`
    await put('a/b.ts', 'export function own() {}\n')
    await symlink(dir, link)
    try {
      expect((await indexer.now(link)).definitions.map((d) => d.id)).toEqual(['a/b.ts#own'])
    } finally {
      await rm(link)
    }
  })
})

it('reads one file after another, so that a broken grammar is an error and no wrong answer', async () => {
  await start()
  await put('a.ts', 'export function a() {}\n')
  const broken: Reader = { read: () => Promise.reject(new Error('The grammar for typescript is not there.')) }
  await expect(new Indexer(broken).now(dir)).rejects.toThrow(/grammar/)
})

describe('what the tool `code` is told', () => {
  const tell = async (ask: Omit<Parameters<typeof answer<'tell'>>[2], 'dir'>): Promise<string> => (await answer(indexer, 'tell', { dir, ...ask })).text
  it('is of the folder as it is now, with what is not committed, and with its lines', async () => {
    await start()
    await put('a.ts', 'export function a() {}\n')
    await commit()
    expect(await tell({ ask: 'find', name: 'a' })).toBe('a.ts:1 function a()\n1|export function a() {}')
    await put('a.ts', '// new\nexport function a() {\n  b()\n}\nfunction b() {}\n')
    await put('c.ts', "import { a } from './a'\nexport const c = () => a()\n")
    expect(await tell({ ask: 'find', name: 'a' })).toBe('a.ts:2-4 function a()\n2|export function a() {\n3|  b()\n4|}')
    expect(await tell({ ask: 'users', name: 'a' })).toContain('c.ts: c() 2')
  })

  it('shows the line of a use from the text that it has read, and none of a file that is another one by now', async () => {
    await start()
    await put('a.ts', 'export function a() {}\n')
    await put('c.ts', "import { a } from './a'\nexport const c = () => a()\n")
    await put('other.ts', 'export const other = 1\n')
    await commit()
    expect(await tell({ ask: 'users', name: 'a' })).toContain('c.ts: c() 2 export const c = () => a()')
    expect(indexer.asRead(dir, 'c.ts')?.[1]).toBe('export const c = () => a()')
    // Only touched: the same text.
    await utimes(join(dir, 'c.ts'), new Date(), new Date(Date.now() + 5000))
    expect(indexer.asRead(dir, 'c.ts')).toHaveLength(3)
    await put('c.ts', "import { a } from './a'\nexport const c = () => 'something else'\n")
    await put('other.ts', 'export const other = 2\n')
    // What a search has opened is kept, and is still the text of the index. What would have to be opened now is another one.
    expect(indexer.asRead(dir, 'c.ts')?.[1]).toBe('export const c = () => a()')
    expect(indexer.asRead(dir, 'other.ts')).toBeUndefined()
    expect(indexer.asRead(dir, '../c.ts')).toBeUndefined()
  })

  it('never has a line from outside: not by a path, and not by a link that was put in the place of a file', async () => {
    const other = await mkdtemp(join(tmpdir(), 'td-other-'))
    try {
      await start()
      await put('lib/a.ts', 'export function a() {}\n')
      await put('secret.ts', 'export const secret = 1\n', other)
      await commit()
      for (const name of [join(other, 'secret.ts'), '../secret.ts', `${dir}/../secret.ts`]) for (const ask of ['find', 'users', 'uses', 'outline'] as const) expect(await tell({ ask, name })).not.toMatch(/secret = 1|const secret/)
      const index = await indexer.now(dir)
      expect(index.files.map((f) => f.path)).toEqual(['lib/a.ts'])
      await rm(join(dir, 'lib'), { recursive: true })
      await symlink(other, join(dir, 'lib'))
      await put('a.ts', 'export const secret = 2\n', other)
      expect(indexer.lines(dir, 'lib/a.ts', 1, 5)).toBeUndefined()
      expect(indexer.lines(dir, '../secret.ts', 1, 5)).toBeUndefined()
    } finally {
      await rm(other, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})
