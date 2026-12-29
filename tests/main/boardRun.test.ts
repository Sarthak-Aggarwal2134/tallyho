// The run that draws a board, with a stand-in for `claude`. Above all: what it gets arrives whole, and it always ends, with all that it has started.
import { spawn } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { BoardState } from '@shared/board'
import { startHeadless, type HeadlessRun } from '../../src/main/claude/headless'
import { changedLinesOf, listChange, tellChange } from '../../src/main/board/ticketDiff'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { git } from '../../src/main/git/git'
import { fingerprint } from '../../src/main/testing/fingerprint'
import { boardWorld } from './boardWorld'
import { isAlive } from './processes'

const FAKE = join(import.meta.dirname, '../fake-claude/fake-claude-board.mjs')

let dir: string
let bin: string
let started: HeadlessRun[]

const file = (name: string): Promise<string> => readFile(join(dir, name), 'utf8').catch(() => '')
interface Start {
  argv: string[]
  cwd: string
  env: string[]
  pid: number
  input: string
}
const starts = async (): Promise<Start[]> => (await file('starts.jsonl')).split('\n').filter(Boolean).map((l) => JSON.parse(l) as Start)

/** Counts only time in which the test could look: a Mac that sleeps in the middle of a run is no process that hangs. */
async function until(what: string, probe: () => boolean | Promise<boolean>, ms = 15_000): Promise<void> {
  let waited = 0
  for (let before = Date.now(); !(await probe()); ) {
    if (waited > ms) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 20))
    const now = Date.now()
    waited += Math.min(now - before, 1000)
    before = now
  }
}

beforeEach(async () => {
  dir = await realpath(await mkdtemp(join(tmpdir(), 'td-board-')))
  bin = join(dir, 'claude')
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`)
  await chmod(bin, 0o755)
  await mkdir(join(dir, 'work'))
  started = []
})
afterEach(async () => {
  for (const r of started) r.cancel()
  await Promise.all(started.map((r) => r.done))
  for (const { pid } of await starts()) expect(isAlive(pid)).toBe(false)
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

function run(does = '', input = 'Draw this.', over: { timeoutMs?: number } = {}) {
  const lines: string[] = []
  const r = startHeadless({ kind: 'board', binary: bin, args: ['-p'], cwd: join(dir, 'work'), env: { ...process.env, FAKE_BOARD_DIR: dir, FAKE_BOARD_DOES: does }, timeoutMs: 60_000, onLine: (l) => void lines.push(l), input, isGuarded: true, ...over })
  started.push(r)
  return { r, lines }
}
const child = async (): Promise<number> => {
  await until('the child', async () => (await file('child')) !== '')
  return Number(await file('child'))
}

describe('what it is given', () => {
  it('comes through its input, whole, however long it is: a command line takes no more than 1 MB', async () => {
    const input = `/clear\n$(touch x)\n${'Größe 👍 "x"\n'.repeat(200_000)}`
    const { r } = run('', input)
    expect(await r.done).toMatchObject({ code: 0, isGone: true })
    const [start] = await starts()
    expect(start!.input === input).toBe(true)
    expect(start!.argv).toEqual(['-p'])
  })

  it('that it never reads breaks nothing', async () => {
    const { r, lines } = run('deaf', 'x'.repeat(5_000_000))
    expect(await r.done).toMatchObject({ code: 0 })
    expect(lines.at(-1)).toContain('"type":"result"')
  })
})

describe('its end', () => {
  it('takes everything with it that it has started: stopped, or by itself while something still holds its pipes', async () => {
    const stopped = run('child')
    const first = await child()
    stopped.r.cancel()
    expect(await stopped.r.done).toMatchObject({ killed: 'cancelled', isGone: true })
    await until('the end of the child', () => !isAlive(first))
    await rm(join(dir, 'child'))

    const byItself = run('leaves one')
    const second = await child()
    expect(await byItself.r.done).toMatchObject({ code: 0 })
    await until('the end of the other', () => !isAlive(second))
  })

  it('comes when its time is over', async () => {
    const { r } = run('silent', 'x', { timeoutMs: 1000 })
    expect(await r.done).toMatchObject({ killed: 'timeout' })
  })

  it('comes also when the app is killed, with what it has started', async () => {
    // An app of its own, which can only be killed: nothing of it runs afterwards.
    await writeFile(
      join(dir, 'app.ts'),
      `import { startHeadless } from ${JSON.stringify(join(import.meta.dirname, '../../src/main/claude/headless.ts'))}
startHeadless({ kind: 'board', binary: ${JSON.stringify(bin)}, args: ['-p'], cwd: ${JSON.stringify(dir)}, env: { ...process.env, FAKE_BOARD_DIR: ${JSON.stringify(dir)}, FAKE_BOARD_DOES: 'child' }, timeoutMs: 600000, onLine() {}, input: 'x', isGuarded: true })
setInterval(() => {}, 1000)\n`
    )
    await build({
      configFile: false,
      logLevel: 'silent',
      root: dir,
      resolve: { alias: { '@shared': join(import.meta.dirname, '../../src/shared') } },
      build: { ssr: join(dir, 'app.ts'), outDir: join(dir, 'out'), rollupOptions: { output: { entryFileNames: 'app.mjs' } } }
    })
    const app = spawn(process.execPath, [join(dir, 'out/app.mjs')], { stdio: 'ignore' })
    try {
      const its = await child()
      const [{ pid }] = (await starts()) as [Start]
      expect(isAlive(pid)).toBe(true)
      app.kill('SIGKILL')
      await until('its end', () => !isAlive(pid) && !isAlive(its))
    } finally {
      app.kill('SIGKILL')
    }
  })
})

describe('a drawing by a real process, of a real repository', () => {
  const ID = ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false']
  let w: Awaited<ReturnType<typeof boardWorld>>
  let work: string
  const commit = async (message: string): Promise<void> => {
    await git(work, ['add', '-A'])
    await git(work, [...ID, 'commit', '-q', '-m', message])
  }
  async function world(does: string, answer?: object, limits = {}): Promise<void> {
    w = await boardWorld({
      claude: async () => ({ binary: bin, caps: detectCapabilities('2.1.358') }),
      start: startHeadless,
      change: { list: listChange, tell: tellChange },
      look: async () => ({ at: 1, ...(await fingerprint(work, 20_000)) }),
      env: { ...process.env, TD_TOKEN: 'of-another-ticket', FAKE_BOARD_DIR: dir, FAKE_BOARD_DOES: does, ...(answer && { FAKE_BOARD_ANSWER: JSON.stringify(answer) }) },
      limits
    })
    work = join(w.root, 'work', 'T1')
    await git(work, ['init', '-q', '-b', 'main'])
    await writeFile(join(work, 'export.ts'), 'one\ntwo\n')
    await writeFile(join(work, 'old.ts'), Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join(''))
    await commit('first')
    await git(work, ['checkout', '-q', '-b', 'ticket'])
    await git(work, ['mv', 'old.ts', 'renamed.ts'])
    await writeFile(join(work, 'export.ts'), 'one\nTWO\n')
    await commit('second')
    await writeFile(join(work, 'export.ts'), 'one\nTWO\nthree\n')
    await writeFile(join(work, 'new.ts'), '  @Entity\n')
  }
  afterEach(async () => {
    await w.desk.stopAll()
    for (const { pid } of await starts()) await until('the end of every process', () => !isAlive(pid))
    await rm(w.root, { recursive: true, force: true, maxRetries: 5 })
  })
  const end = async (): Promise<BoardState> => {
    await w.desk.draw('T1')
    await until('the end of the drawing', () => w.last()?.run === undefined)
    return w.last()!
  }

  it('gets what is committed, what is not, and what is new, and gives a board', async () => {
    const step = (line: number): object => ({ text: 'It writes', file: 'export.ts', line })
    await world('', { headline: 'It writes three', services: [{ name: 'Export', now: [step(3), step(4)] }] })
    expect(await end()).toEqual({
      kept: { drawnAt: 1000, drawn: { kind: 'board', board: { headline: 'It writes three', services: [{ name: 'Export', kind: 'service', before: [], now: [step(3), { text: 'It writes' }], facts: [], calledBy: [], calls: [] }], cases: [] } } },
      isOld: false
    })
    const [start, ...more] = await starts()
    expect(more).toEqual([])
    expect(start!.input).toContain('=== `export.ts` (changed)\n@@ -1,2 +1,3 @@\n one\n-two\n+TWO\n+three\n=== `new.ts` (new)\n@@ -0,0 +1,1 @@\n+  \\@Entity\n=== `renamed.ts` (renamed, was `old.ts`, the same lines)\n')
    expect(start!.cwd).toBe(work)
    expect(start!.env).not.toContain('TD_TOKEN')
    expect(start!.argv).toContain('--json-schema')
    expect(w.logged).toEqual([expect.stringMatching(/^Board: asked for sonnet and medium effort, \d+ s, success, .*0\.0500 USD at list price$/)])
    expect(w.states.some(([, s]) => s.run?.doing === 'Reads export.ts')).toBe(true)
    // It has left nothing in the folder.
    expect((await git(work, ['status', '--porcelain'])).split('\n').filter(Boolean)).toEqual([' M export.ts', '?? new.ts'])
  })

  it.each<[string, RegExp]>([
    ['signed out', /not signed in/],
    ['no form', /right form/],
    ['dies', /out of memory/],
    ['server', /notes/]
  ])('that ends without one says why: %s', async (does, words) => {
    await world(does)
    expect(await end()).toEqual({ kept: null, failure: expect.stringMatching(words) })
  })

  it('that is never over is ended by the clock', async () => {
    await world('silent', undefined, { runMs: 1500 })
    expect((await end()).failure).toMatch(/8 minutes/)
  })

  it('is within the limits, however much it answers', async () => {
    await world('huge')
    const { kept } = await end()
    expect(kept?.drawn.kind).toBe('board')
    expect(JSON.stringify(kept).length).toBeLessThan(2000)
  })

  it('is old at once when the code changed meanwhile', async () => {
    await world('edits')
    await end()
    await until('the word', () => w.last()?.isOld === true)
  })

  it('ends with a quit, with all that it has started', async () => {
    await world('child')
    await w.desk.draw('T1')
    const its = await child()
    await w.desk.stopAll()
    const [{ pid }] = (await starts()) as [Start]
    await until('the end of both', () => !isAlive(pid) && !isAlive(its))
  })
})

it('which lines of a file the change has touched comes from git: committed or not, of a new file all, and of another file none', async () => {
  const work = join(dir, 'work')
  const put = (name: string, text: string): Promise<void> => writeFile(join(work, name), text)
  await git(work, ['init', '-q', '-b', 'main'])
  await git(work, ['config', 'user.email', 'a@example.com'])
  await git(work, ['config', 'user.name', 'A'])
  await put('a.ts', 'one\ntwo\nthree\nfour\n')
  await put('same.ts', 'x\n')
  await git(work, ['add', '.'])
  await git(work, ['commit', '-qm', 'first'])
  await git(work, ['switch', '-qc', 'mine'])
  await put('a.ts', 'one\nTWO\nthree\nfour\n')
  await git(work, ['commit', '-qam', 'second'])
  await put('a.ts', 'one\nTWO\nthree\nfour\nfive\n')
  await put('new.ts', 'y\n')
  const touched = changedLinesOf(work, await listChange(work))
  expect(await touched.of('a.ts')).toEqual([expect.objectContaining({ newStart: 1, lines: [' one', '-two', '+TWO', ' three', ' four', '+five'] })])
  expect([await touched.of('new.ts'), await touched.of('same.ts'), await touched.of('../none.ts')]).toEqual(['new', [], []])
  expect([...(await touched.gone())]).toEqual(['two'])
})
