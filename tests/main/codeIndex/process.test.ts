// The process itself, built as the app builds it.
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'vite'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createIndexClient, type IndexClient } from '../../../src/main/codeIndex/client'
import { GRAMMARS } from './world'

const ROOT = resolve(import.meta.dirname, '../../..')
// Inside of the project, as it needs its packages.
const OUT = join(ROOT, `out/test-index-${process.pid}`)
const processFile = join(OUT, 'process.mjs')
let dir: string
let client: IndexClient
const all: IndexClient[] = []
const started = (o: Partial<Parameters<typeof createIndexClient>[0]> = {}): IndexClient => {
  const one = createIndexClient({ processFile, grammars: GRAMMARS, ...o })
  all.push(one)
  return one
}

beforeAll(async () => {
  await build({
    configFile: false,
    logLevel: 'error',
    resolve: { alias: { '@shared': join(ROOT, 'src/shared') } },
    build: { outDir: OUT, ssr: true, rollupOptions: { input: join(ROOT, 'src/main/codeIndex/process.ts'), external: [/^node:/, 'web-tree-sitter'], output: { entryFileNames: 'process.mjs', format: 'es' } } }
  })
})
afterAll(() => rm(OUT, { recursive: true, force: true, maxRetries: 5 }))
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-process-'))
  await writeFile(join(dir, 'a.ts'), "import { b } from './b'\nexport function a() { b() }\n")
  await writeFile(join(dir, 'b.ts'), 'export function b() {}\n')
  client = started()
})
afterEach(async () => {
  await Promise.all(all.splice(0).map((c) => c.close()))
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})
/** The processes of this test file that run now, by their number. */
const running = (): string[] => {
  const all = execFileSync('ps', ['-axo', 'pid=,command='], { encoding: 'utf8', maxBuffer: 1e8 }).split('\n')
  return all.filter((l) => l.includes(processFile) && !l.includes('--input-type')).map((l) => l.trim().split(' ')[0]!)
}
const until = async (is: () => boolean): Promise<void> => {
  for (let i = 0; i < 100 && !is(); i++) await new Promise((r) => setTimeout(r, 50))
  expect(is()).toBe(true)
}

describe('the process', () => {
  it('answers Claude in words, with the lines of the code', async () => {
    expect(await client.ask('tell', { dir, ask: 'find', name: 'b' })).toEqual({ text: 'b.ts:1 function b()\n1|export function b() {}' })
    expect((await client.ask('tell', { dir, ask: 'users', name: 'b.ts:1' })).text).toContain('a.ts: a() 2')
  })

  it('answers each question, also when they come at once, and there is one of it', async () => {
    const [cover, users, uses, path, found, outline] = await Promise.all([
      client.ask('coverage', { dir }),
      client.ask('users', { dir, id: 'b.ts#b' }),
      client.ask('uses', { dir, id: 'a.ts#a' }),
      client.ask('path', { dir, from: 'a.ts', to: 'b.ts#b' }),
      client.ask('find', { dir, name: 'b' }),
      client.ask('outline', { dir, file: 'a.ts' })
    ])
    expect(cover).toEqual({ files: 2, definitions: 2, unread: {} })
    expect(users.sure.map((u) => u.by?.id)).toEqual([undefined, 'a.ts#a'])
    expect(uses.sure.map((u) => u.to.id)).toEqual(['b.ts#b'])
    expect(path?.steps.map((s) => s.to)).toEqual(['b.ts#b'])
    expect(found.found.map((d) => d.id)).toEqual(['b.ts#b'])
    expect(outline.definitions.map((d) => d.name)).toEqual(['a'])
    expect((await client.ask('graph', { dir })).nodes.map((n) => n.label)).toEqual(['a.ts', 'b.ts', 'a()', 'b()'])
    await expect(client.ask('coverage', { dir: join(dir, 'gone') })).rejects.toThrow(/ENOENT/)
    expect(running()).toHaveLength(1)
    await client.close()
    expect(running()).toEqual([])
  })

  it('is started in a way that keeps it small', async () => {
    await client.ask('coverage', { dir })
    const [pid] = running()
    expect(execFileSync('ps', ['-o', 'command=', '-p', pid!], { encoding: 'utf8' })).toMatch(/--liftoff-only .*--max-old-space-size=2048/)
  })

  it('gets nothing of the environment but what it needs, so no token and no key', async () => {
    vi.stubEnv('MADE_UP_TOKEN', 'made-up-secret')
    vi.stubEnv('NODE_OPTIONS', '--no-warnings')
    vi.stubEnv('LC_ALL', 'C')
    const own = started()
    await own.ask('coverage', { dir })
    vi.unstubAllEnvs()
    const said = execFileSync('ps', ['-E', '-ww', '-o', 'command=', '-p', running()[0]!], { encoding: 'utf8', maxBuffer: 1e8 })
    const names = [...said.matchAll(/ ([A-Z][A-Z_]+)=/g)].map(([, name]) => name)
    expect(names).toEqual(expect.arrayContaining(['ELECTRON_RUN_AS_NODE', 'HOME', 'LC_ALL', 'PATH']))
    // Those that the system and `fork()` put there.
    expect(names.filter((name) => !/^(?:ELECTRON_RUN_AS_NODE|HOME|PATH|LANG|LC_\w+|TMPDIR|NODE_CHANNEL\w*|__CF\w*)$/.test(name!))).toEqual([])
  })

  const manyFiles = async (): Promise<void> => {
    for (let i = 0; i < 400; i++) await writeFile(join(dir, `f${i}.ts`), Array.from({ length: 200 }, (_, n) => `export function f${n}(a: string) { return f${n}(a.trim()) }`).join('\n'))
  }
  it('ended once from outside, it starts again and answers; the second time it says so, and the folder is left alone', async () => {
    await manyFiles()
    const endIt = async (signal: NodeJS.Signals, not: string[] = []): Promise<string> => {
      await until(() => running().some((pid) => !not.includes(pid)))
      const pid = running().find((x) => !not.includes(x))!
      process.kill(Number(pid), signal)
      return pid
    }
    const first = client.ask('coverage', { dir })
    await endIt('SIGKILL')
    expect(await first).toMatchObject({ files: 402 })
    // While nobody asks it is nothing at all, also when the next question comes before the app has heard of it.
    process.kill(Number(running()[0]), 'SIGTERM')
    await until(() => running().length === 0)
    expect(await client.ask('coverage', { dir })).toMatchObject({ files: 402 })
    await writeFile(join(dir, 'f0.ts'), '')
    const again = client.ask('graph', { dir })
    const refused = expect(again).rejects.toThrow('The code index stopped.')
    const one = await endIt('SIGTERM')
    await endIt('SIGTERM', [one])
    await refused
    await expect(client.ask('coverage', { dir })).rejects.toThrow('The code index stopped.')
    expect(running()).toEqual([])
  })

  it('says why it cannot answer, and one that failed is no end of it', async () => {
    const broken = started({ grammars: [dir] })
    await expect(broken.ask('coverage', { dir })).rejects.toThrow('The grammar for typescript is not there.')
    await expect(broken.ask('coverage', { dir })).rejects.toThrow('The grammar for typescript is not there.')
  })

  it('a file that breaks a grammar is left out, and all that was asked is answered by another process', async () => {
    // Lists in lists on one line: more of them than the grammar of YAML has room for, and it writes past its end.
    await writeFile(join(dir, 'bad.yaml'), `${'- '.repeat(600)}x`)
    const [cover, find] = await Promise.all([client.ask('coverage', { dir }), client.ask('find', { dir, name: 'b' })])
    expect(cover).toEqual({ files: 2, definitions: 2, unread: { unreadable: 1 } })
    expect(find.total).toBe(1)
  })

  it('what broke a grammar in one folder counts for that one: 12 of them here and 12 there are both read', async () => {
    const other = await mkdtemp(join(tmpdir(), 'td-process-other-'))
    try {
      await Promise.all([dir, other].flatMap((home, h) => Array.from({ length: 12 }, (_, i) => writeFile(join(home, `bad${i}.yaml`), `${'- '.repeat(600)}x${h}${i}`))))
      expect(await client.ask('coverage', { dir })).toEqual({ files: 2, definitions: 2, unread: { unreadable: 12 } })
      expect(await client.ask('coverage', { dir: other })).toEqual({ files: 0, definitions: 0, unread: { unreadable: 12 } })
      // More than twenty in one folder are too many, and that is said.
      await Promise.all(Array.from({ length: 9 }, (_, i) => writeFile(join(other, `more${i}.yaml`), `${'- '.repeat(600)}y${i}`)))
      await expect(client.ask('coverage', { dir: other })).rejects.toThrow('Too many files of this folder cannot be read.')
      expect(await client.ask('coverage', { dir })).toMatchObject({ files: 2 })
    } finally {
      await rm(other, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  // With 64 it sees in time that there is little left; with 24 a single step is too much for V8, which ends the process.
  it.each([64, 24])('without memory (%i MB) it ends and says so; the folder is left alone for a while, and others are answered', async (memoryMb) => {
    const large = await mkdtemp(join(tmpdir(), 'td-process-large-'))
    try {
      for (let i = 0; i < 900; i++) await writeFile(join(large, `f${i}.ts`), Array.from({ length: 200 }, (_, n) => `export function f${n}(a: string) { return f${n}(a.trim()) }`).join('\n'))
      const small = started({ memoryMb, restMs: 3_000 })
      const [one, two] = [small.ask('coverage', { dir: large }), small.ask('coverage', { dir })]
      await expect(one).rejects.toThrow('This folder has more code than the index has memory for.')
      expect(await two).toMatchObject({ files: 2 })
      const start = performance.now()
      await expect(small.ask('coverage', { dir: large })).rejects.toThrow('This folder has more code than the index has memory for.')
      expect(performance.now() - start).toBeLessThan(50)
      for (let i = 0; i < 899; i++) await rm(join(large, `f${i}.ts`))
      await new Promise((r) => setTimeout(r, 3_000))
      expect(await small.ask('coverage', { dir: large })).toMatchObject({ files: 1 })
    } finally {
      await rm(large, { recursive: true, force: true, maxRetries: 5 })
    }
  })

  it('what takes too long is stopped and said, the process ends, and what was asked after it is answered', async () => {
    const other = await mkdtemp(join(tmpdir(), 'td-process-other-'))
    await manyFiles()
    const hasty = started({ timeoutMs: 600 })
    const [slow, next] = [hasty.ask('coverage', { dir }), hasty.ask('coverage', { dir: other })]
    await expect(slow).rejects.toThrow('Reading the code took too long and was stopped.')
    expect(await next).toMatchObject({ files: 0 })
    expect(running()).toHaveLength(1)
    // Each try would take as long: it is refused at once.
    const start = performance.now()
    await expect(hasty.ask('coverage', { dir })).rejects.toThrow('Reading the code took too long and was stopped.')
    expect(performance.now() - start).toBeLessThan(50)
    await rm(other, { recursive: true, force: true, maxRetries: 5 })
  })

  it('ends when nobody asks, starts again with the next question, and refuses once the app closes', async () => {
    const idle = started({ idleMs: 1 })
    expect(await idle.ask('coverage', { dir })).toMatchObject({ files: 2 })
    await until(() => running().length === 0)
    expect(await idle.ask('coverage', { dir })).toMatchObject({ files: 2 })
    const last = idle.ask('coverage', { dir })
    await Promise.all([expect(last).rejects.toThrow('The app is closing.'), idle.close()])
    await expect(idle.ask('coverage', { dir })).rejects.toThrow('The app is closing.')
    expect(running()).toEqual([])
  })

  const starter = (): string => `import { fork } from 'node:child_process'
    const c = fork(${JSON.stringify(processFile)}, [${JSON.stringify(JSON.stringify({ grammars: GRAMMARS, avoid: [] }))}], { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] }); c.unref(); c.channel.unref()
    c.send({ id: 1, question: 'coverage', ask: { dir: ${JSON.stringify(dir)} } })`
  it('does not keep the app from ending, and ends with it', async () => {
    const { status, signal } = spawnSync(process.execPath, ['--input-type=module', '-e', starter()], { timeout: 20_000 })
    expect([status, signal]).toEqual([0, null])
    await until(() => running().length === 0)
  })

  it('also when the app is killed while it is in the middle of its work', async () => {
    for (let i = 0; i < 400; i++) await writeFile(join(dir, `f${i}.ts`), Array.from({ length: 300 }, (_, n) => `export function f${n}(a: string) { return f${n}(a.trim()) }`).join('\n'))
    const app = spawn(process.execPath, ['--input-type=module', '-e', `${starter()}; setInterval(() => undefined, 1000)`], { stdio: 'ignore' })
    try {
      await until(() => running().length === 1)
      await new Promise((r) => setTimeout(r, 400))
    } finally {
      app.kill('SIGKILL')
    }
    await until(() => running().length === 0)
  })
})
