// The process of a side conversation, with a stand-in for `claude`. Above all: it always ends, with all that it has started.
import { spawn } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'vite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createTicketStore } from '../../src/main/store/ticketStore'
import { startEventServer } from '../../src/main/server/eventServer'
import { createCodeLender, type LendCode } from '../../src/main/codeTool/codeLoan'
import { createToolHandlers } from '../../src/main/ipc'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { startSide, type SideEnd, type SideProcess } from '../../src/main/side/sideProcess'
import { isAlive } from './processes'
import { sideWorld } from './sideWorld'

const FAKE = join(import.meta.dirname, '../fake-claude/fake-claude-side.mjs')

const ID = '99999999-9999-4999-8999-999999999999'

let dir: string
let bin: string
let started: SideProcess[]

const file = (name: string): Promise<string> => readFile(join(dir, name), 'utf8').catch(() => '')
const linesOf = async <T,>(name: string): Promise<T[]> => (await file(name)).split('\n').filter(Boolean).map((l) => JSON.parse(l) as T)
interface Start {
  argv: string[]
  cwd: string
  env: string[]
  pid: number
}
const starts = (): Promise<Start[]> => linesOf<Start>('starts.jsonl')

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
  dir = await realpath(await mkdtemp(join(tmpdir(), 'td-side-')))
  bin = join(dir, 'claude')
  await writeFile(bin, `#!/bin/sh\nexec "${process.execPath}" "${FAKE}" "$@"\n`)
  await chmod(bin, 0o755)
  await mkdir(join(dir, 'work'))
  started = []
})
afterEach(async () => {
  await Promise.all(started.map((p) => p.end()))
  // Nothing of any test is left.
  for (const { pid } of await starts()) expect(isAlive(pid)).toBe(false)
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

function run(over: { binary?: string } = {}) {
  const lines: string[] = []
  const ends: SideEnd[] = []
  const p = startSide({ binary: bin, args: ['-p', 'a b', '$(touch x)', '; ls'], cwd: join(dir, 'work'), env: { ...process.env, FAKE_SIDE_DIR: dir }, onLine: (l) => void lines.push(l), onEnd: (e) => void ends.push(e), ...over })
  started.push(p)
  return { p, lines, ends, pid: async (): Promise<number> => (await starts())[0]!.pid }
}

describe('the process', () => {
  it('is started without a shell, in the folder it is given, and answers one message after the other', async () => {
    const { p, lines } = run()
    p.ask('One', ID)
    await until('the first answer', () => lines.some((l) => l.includes('"result"')))
    p.ask('Two\nlines "and" more', ID)
    await until('the second', () => lines.filter((l) => l.includes('"type":"result"')).length === 2)
    expect(await starts()).toMatchObject([{ argv: ['-p', 'a b', '$(touch x)', '; ls'], cwd: join(dir, 'work') }])
    expect(await linesOf('messages.jsonl')).toEqual(['One', 'Two\nlines "and" more'])
  })

  it('gives whole lines, also when each byte comes alone', async () => {
    const { p, lines } = run()
    p.ask('bytes', ID)
    await until('the end of the answer', () => lines.some((l) => l.includes('"type":"result"')))
    expect((JSON.parse(lines.at(-1)!) as { result: string }).result).toContain('Größe: drei 👍')
  })

  it('that dies says how, once, and what it had written of a line is no line', async () => {
    const { p, lines, ends } = run()
    p.ask('die', ID)
    await until('its end', () => ends.length > 0)
    expect(ends).toEqual([{ code: 3, signal: null, said: 'out of memory' }])
    expect(lines.every((l) => l.endsWith('}'))).toBe(true)
    // Nobody is there any more.
    p.ask('One', ID)
    await p.end()
    expect(ends).toHaveLength(1)
  })

  it('that cannot be started says so', async () => {
    const { p, ends } = run({ binary: join(dir, 'not-there') })
    p.ask('One', ID)
    await until('its end', () => ends.length > 0)
    expect(ends[0]!.error).toContain('ENOENT')
    await p.end()
  })
})

describe('its end', () => {
  it('takes everything with it that it has started', async () => {
    const { p, ends, pid } = run()
    p.ask('child', ID)
    await until('the child', async () => (await file('child')) !== '')
    const child = Number(await file('child'))
    expect(isAlive(child)).toBe(true)
    await p.end()
    expect(ends).toHaveLength(1)
    expect(isAlive(await pid())).toBe(false)
    await until('the end of the child', () => !isAlive(child))
  })

  it('is at once for one that has exited by itself, also when something else still holds its pipes', async () => {
    const { p, ends, pid } = run()
    p.ask('leaves one', ID)
    await until('the child', async () => (await file('child')) !== '')
    const child = Number(await file('child'))
    try {
      const its = await pid()
      while (isAlive(its)) await new Promise((r) => setTimeout(r, 5))
      // Seen by the app, and before it stops waiting for the pipes by itself.
      await new Promise((r) => setTimeout(r, 200))
      expect(ends).toEqual([])
      const t0 = Date.now()
      await p.end()
      expect(Date.now() - t0).toBeLessThan(500)
      expect(ends).toMatchObject([{ code: 0 }])
    } finally {
      process.kill(child, 'SIGKILL')
    }
  })

  it('comes for one that does not listen, and nothing of it is heard after that', async () => {
    const { p, lines, pid } = run()
    p.ask('endless', ID)
    await until('words', () => lines.length > 5)
    const ending = p.end()
    const heard = lines.length
    await ending
    expect(lines).toHaveLength(heard)
    expect(isAlive(await pid())).toBe(false)
  })

  it.each(['silent', 'deaf'])('comes also when the app is killed: %s', async (how) => {
    // An app of its own, which can only be killed: nothing of it runs afterwards.
    await writeFile(
      join(dir, 'app.ts'),
      `import { startSide } from ${JSON.stringify(join(import.meta.dirname, '../../src/main/side/sideProcess.ts'))}
const p = startSide({ binary: ${JSON.stringify(bin)}, args: [], cwd: ${JSON.stringify(dir)}, env: { ...process.env, FAKE_SIDE_DIR: ${JSON.stringify(dir)} }, onLine() {}, onEnd() {} })
p.ask(${JSON.stringify(how)}, '${ID}')
setInterval(() => {}, 1000)\n`
    )
    await build({
      configFile: false,
      logLevel: 'silent',
      root: dir,
      resolve: { alias: { '@shared': join(import.meta.dirname, '../../src/shared') } },
      build: { ssr: join(dir, 'app.ts'), outDir: join(dir, 'out'), rollupOptions: { output: { entryFileNames: 'app.mjs' } } }
    })
    const child = spawn(process.execPath, [join(dir, 'out/app.mjs')], { stdio: 'ignore' })
    try {
      await until('the message', async () => (await file('messages.jsonl')) !== '')
      const [{ pid }] = (await starts()) as [Start]
      expect(isAlive(pid)).toBe(true)
      child.kill('SIGKILL')
      await until('its end', () => !isAlive(pid))
    } finally {
      child.kill('SIGKILL')
    }
  })
})

describe('a question to a real process', () => {
  const world = (env: Record<string, string> = {}, limits = {}, lendCode?: LendCode) =>
    sideWorld({ claude: async () => ({ binary: bin, caps: detectCapabilities('2.1.358') }), start: startSide, env: { ...process.env, FAKE_SIDE_DIR: dir, ...env }, limits, ...(lendCode && { lendCode }) })
  type World = Awaited<ReturnType<typeof world>>
  let w: World
  const state = async (): Promise<string> => (await w.last()).state
  const answered = (): Promise<void> => until('an answer', async () => !['waiting', 'answering'].includes(await state()))
  afterEach(async () => {
    await w.desk.stopAll()
    for (const { pid } of await starts()) await until('the end of every process', () => !isAlive(pid))
    await rm(w.root, { recursive: true, force: true, maxRetries: 5 })
  })

  it('is answered, and the next one by the same process', async () => {
    w = await world()
    await w.ask('One')
    await answered()
    await w.ask('Two')
    await answered()
    expect((await w.desk.read('T1')).turns.map((t) => t.answer)).toEqual(['Answer 1 to: One', 'Answer 2 to: Two'])
    const [start, ...more] = await starts()
    expect(more).toEqual([])
    expect(start).toMatchObject({ cwd: join(w.root, 'work', 'T1') })
    expect(start!.argv).toContain('--strict-mcp-config')
    expect(start!.argv).not.toContain('--plugin-dir')
    expect(w.logged).toEqual(['Side conversation: 0.0100 USD at list price, 10 tokens', 'Side conversation: 0.0100 USD at list price, 10 tokens'])
  })

  it('has its words whole when each byte comes alone, and its panel line is never among them', async () => {
    w = await world()
    await w.ask('bytes')
    await answered()
    expect(await w.last()).toMatchObject({ state: 'done', answer: 'Größe: drei 👍', next: ['Why three?'], forMain: 'Set it to three.' })
    const shown = [...w.words.map((x) => x.answer), ...w.chats.flatMap((c) => c.turns.map((t) => t.answer))]
    for (const words of shown) expect('Größe: drei 👍'.startsWith(words), words).toBe(true)
  })

  it('can move nothing of the ticket: neither its status nor its summary', async () => {
    const store = createTicketStore(join(dir, 'data'))
    const heard: unknown[] = []
    const server = await startEventServer({ onEvent: (e) => void heard.push(e), tools: createToolHandlers({ store, isWatcherSession: () => false, now: () => 1 }) })
    // As if the app itself had been started from a session that is alive.
    server.registerSession('a-live-token', '11111111-1111-4111-8111-111111111111', 'T1')
    try {
      w = await world({ FAKE_SIDE_PORT: String(server.port), TD_TOKEN: 'a-live-token' })
      await w.ask('call home')
      await answered()
      expect((await w.last()).answer).toBe('hook 401, tool 401')
      expect(heard).toEqual([])
      expect(await store.readSummary('T1')).toBeNull()
      expect((await starts())[0]!.env).not.toContain('TD_TOKEN')
    } finally {
      await server.close()
    }
  })

  it('with the code index it can ask that and nothing else: its token opens no hook and no other tool, and ends with the process', async () => {
    const store = createTicketStore(join(dir, 'data'))
    const heard: unknown[] = []
    const askCode = vi.fn(async () => 'a.ts:1 load()')
    const server = await startEventServer({ onEvent: (e) => void heard.push(e), tools: { ...createToolHandlers({ store, isWatcherSession: () => false, now: () => 1 }), askCode } })
    const errors: unknown[] = []
    try {
      w = await world({ FAKE_SIDE_PORT: String(server.port) }, {}, createCodeLender({ dir: join(dir, 'code-tool'), server, isOffered: async () => true, onError: (e) => errors.push(e) }))
      w.set('T1', { repoPath: '/work/repo' })
      await w.ask('call home')
      await answered()
      expect((await w.last()).answer).toBe('hook 401, tool 200: no such tool, code 200: a.ts:1 load()')
      expect(askCode).toHaveBeenCalledWith({ folder: join(w.root, 'work', 'T1'), repo: '/work/repo' }, { ask: 'find', name: 'load' })
      expect(heard).toEqual([])
      expect(await store.readSummary('T1')).toBeNull()
      const [{ argv }] = (await starts()) as [Start]
      const { mcpServers } = JSON.parse(await readFile(argv[argv.indexOf('--mcp-config') + 1]!, 'utf8')) as { mcpServers: Record<string, { headers: { Authorization: string } }> }
      const { Authorization } = Object.values(mcpServers)[0]!.headers
      expect(argv.join(' ')).not.toContain(Authorization.slice('Bearer '.length))
      await w.desk.stopAll()
      await until('the end of the token', async () => (await fetch(`http://127.0.0.1:${server.port}/mcp`, { method: 'POST', headers: { Authorization }, body: '{}' })).status === 401)
      expect(errors).toEqual([])
    } finally {
      await server.close()
    }
  })

  it('ends with an MCP server, before a word', async () => {
    w = await world()
    await w.ask('server')
    await answered()
    expect(await w.last()).toMatchObject({ state: 'failed', answer: '', why: expect.stringContaining('notes') })
    await until('its end', async () => !isAlive((await starts())[0]!.pid))
  })

  it('that is answered by a process which goes on by itself: that ends, and the next answer is its own', async () => {
    w = await world()
    await w.ask('goes on')
    await answered()
    expect(await w.last()).toMatchObject({ state: 'done', answer: 'Answer 1 to: goes on' })
    const [{ pid }] = (await starts()) as [Start]
    await until('its end', () => !isAlive(pid))
    await w.ask('Two')
    await answered()
    expect(await w.last()).toMatchObject({ state: 'done', answer: 'Answer 1 to: Two' })
    expect(await starts()).toHaveLength(2)
  })

  it('that comes after a turn of the process itself does not get its words', async () => {
    w = await world()
    await w.ask('something else first')
    await answered()
    expect(await w.last()).toMatchObject({ state: 'failed', answer: '', why: expect.stringContaining('Ask again') })
    for (const { pid } of await starts()) await until('its end', () => !isAlive(pid))
  })

  it('that dies in the middle leaves what came, and the next one is answered', async () => {
    w = await world()
    await w.ask('die')
    await answered()
    expect(await w.last()).toMatchObject({ state: 'failed', answer: 'Half of', why: expect.stringContaining('out of memory') })
    await w.ask('gone')
    await answered()
    expect(await w.last()).toMatchObject({ state: 'failed', why: expect.stringContaining('no record') })
    await w.ask('One')
    await answered()
    expect(await state()).toBe('done')
    expect(await linesOf<string>('messages.jsonl')).toEqual([expect.any(String), expect.stringContaining('> You answered:\n> > Half of'), expect.any(String)])
  })

  it('that is never answered ends', async () => {
    w = await world({}, { silentMs: 1500 })
    await w.ask('silent')
    await answered()
    expect(await state()).toBe('failed')
    for (const { pid } of await starts()) await until('its end', () => !isAlive(pid))
  })

  it('with which nobody goes on ends', async () => {
    // A slow Mac can take seconds until the first word: the other limits are as they are in the app.
    w = await world({}, { idleMs: 300 })
    await w.ask('One')
    await answered()
    expect(await state()).toBe('done')
    for (const { pid } of await starts()) await until('its end', () => !isAlive(pid))
  })

  it('that comes beside another one is refused, and starts nothing', async () => {
    w = await world()
    const both = await Promise.all([w.ask('One'), w.ask('Two')])
    expect(both.filter((r) => r.ok)).toHaveLength(1)
    await answered()
    expect(await starts()).toHaveLength(1)
  })

  it('ends with a quit in the middle, with what it has started, and keeps its words', async () => {
    w = await world()
    await w.ask('endless')
    await until('words', async () => (await w.last()).answer.length > 5)
    const { pid } = (await starts())[0]!
    await w.desk.stopAll()
    expect(isAlive(pid)).toBe(false)
    const again = await sideWorld({}, { root: w.root })
    expect((await again.last()).state).toBe('stopped')
    expect((await again.last()).answer).toMatch(/^0 1 /)
  })
})
