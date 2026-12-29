// The commands that the app runs for the user, with real processes: how they end, and that nothing of them stays behind.
import { spawn, type ChildProcess } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ts from 'typescript'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { endCommands, runCommand, type Command } from '../../src/main/command'
import { isAlive } from './processes'

let dir: string
let app: ChildProcess | undefined
const groups: number[] = []

beforeEach(async () => void (dir = await mkdtemp(join(tmpdir(), 'td-command-'))))
afterEach(async () => {
  app?.kill('SIGKILL')
  app = undefined
  await endCommands()
  // A failing test leaves nothing behind either.
  for (const g of groups.splice(0)) kill(-g)
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

function kill(pid: number): void {
  try {
    process.kill(pid, 'SIGKILL')
  } catch {
    // It is gone already.
  }
}
/** What a program has written: its process ids, one to a line. */
const pidsIn = async (file: string, n: number): Promise<number[]> => {
  let pids: number[] = []
  await vi.waitFor(
    async () => {
      pids = (await readFile(join(dir, file), 'utf8')).trim().split('\n').map(Number)
      expect(pids).toHaveLength(n)
    },
    { timeout: 20_000, interval: 10 }
  )
  return pids
}
const run = (script: string, over: Partial<Parameters<typeof runCommand>[0]> = {}): Command & { output(): string } => {
  let output = ''
  const command = runCommand({ file: '/bin/sh', args: ['-c', script], cwd: dir, env: process.env, timeoutMs: 60_000, onOutput: (text) => (output += text), ...over })
  return { ...command, output: () => output }
}
/** A command with a grandchild, neither of which cares for a polite signal. They say who they are, and end by themselves after 40 s. */
const STUBBORN = `trap '' TERM; echo $$ >> pids; /bin/sh -c 'trap "" TERM; echo $$ >> pids; for i in $(seq 400); do sleep 0.1; done' & for i in $(seq 400); do sleep 0.1; done`

describe('a command of the user', () => {
  it('gives its code and what it says; its arguments reach it as they are', async () => {
    const c = run('echo out; echo err >&2; pwd; exit 3')
    expect(await c.done).toEqual({ code: 3 })
    expect(c.output()).toContain('out\n')
    expect(c.output()).toContain('err\n')
    expect(c.output()).toContain(dir.split('/').at(-1))
    const echo = run('', { file: '/bin/echo', args: ['a b', "it's", '$HOME', '-n'] })
    expect(await echo.done).toEqual({ code: 0 })
    expect(echo.output()).toBe("a b it's $HOME -n\n")
  })

  it('one that cannot run fails and says why', async () => {
    const c = run('', { file: join(dir, 'none'), args: [] })
    expect((await c.done).code).not.toBe(0)
    expect(c.output()).toContain('No such file or directory')
    expect(await run('true', { cwd: join(dir, 'none') }).done).toMatchObject({ code: null, error: expect.stringContaining('ENOENT') as string })
  })

  it('what it leaves running on purpose goes on after its end, also when the app quits', async () => {
    const c = run(`/bin/sh -c 'echo $$ >> pids; for i in $(seq 400); do sleep 0.1; done' > /dev/null 2>&1 & while [ ! -s pids ]; do sleep 0.01; done`)
    expect(await c.done).toEqual({ code: 0 })
    const [server] = await pidsIn('pids', 1)
    expect(endCommands()).toBeUndefined()
    await new Promise((r) => setTimeout(r, 300))
    expect(isAlive(server!)).toBe(true)
    kill(server!)
  })

  it('cancelled, it ends with all that it has started, also with what does not care for a polite signal', async () => {
    const c = run(STUBBORN)
    const pids = await pidsIn('pids', 2)
    const began = Date.now()
    c.cancel()
    c.cancel()
    expect(await c.done).toEqual({ code: null, ended: 'cancelled' })
    expect(pids.map(isAlive)).toEqual([false, false])
    expect(Date.now() - began).toBeLessThan(10_000)
    // Over is over.
    c.cancel()
    expect(endCommands()).toBeUndefined()
  })

  it('it has a moment to tidy up', async () => {
    const c = run(`trap 'echo tidy > tidied; exit 1' TERM; echo $$ >> pids; for i in $(seq 400); do sleep 0.1; done`)
    await pidsIn('pids', 1)
    c.cancel()
    expect(await c.done).toEqual({ code: null, ended: 'cancelled' })
    expect(await readFile(join(dir, 'tidied'), 'utf8')).toBe('tidy\n')
  })

  it('one that takes too long is ended in the same way', async () => {
    const c = run(STUBBORN, { timeoutMs: 700 })
    const pids = await pidsIn('pids', 2)
    expect(await c.done).toEqual({ code: null, ended: 'timeout' })
    expect(pids.map(isAlive)).toEqual([false, false])
  })

  it('at a quit all of them end, and that can be waited for', async () => {
    const both = [run(STUBBORN), run(STUBBORN)]
    const pids = await pidsIn('pids', 4)
    await endCommands()
    expect(pids.map(isAlive)).toEqual([false, false, false, false])
    expect(await Promise.all(both.map((c) => c.done))).toEqual([{ code: null, ended: 'cancelled' }, { code: null, ended: 'cancelled' }])
  })

  it('ends with the app when that is killed, and nobody can end it any more', async () => {
    const source = await readFile(join(__dirname, '../../src/main/command.ts'), 'utf8')
    await writeFile(join(dir, 'command.mjs'), ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText)
    await writeFile(
      join(dir, 'app.mjs'),
      `import { runCommand } from './command.mjs'\nrunCommand({ file: '/bin/sh', args: ['-c', ${JSON.stringify(STUBBORN)}], cwd: ${JSON.stringify(dir)}, env: process.env, timeoutMs: 60000, onOutput() {} })\n`
    )
    app = spawn(process.execPath, [join(dir, 'app.mjs')], { stdio: 'ignore' })
    const pids = await pidsIn('pids', 2)
    groups.push(Math.min(...pids))
    app.kill('SIGKILL')
    await vi.waitFor(() => expect(pids.map(isAlive)).toEqual([false, false]), { timeout: 10_000, interval: 20 })
  })
})
