// A desk for boards on a folder of its own, with a stand-in for each run: the test says what it writes and when it goes.
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { BoardState } from '@shared/board'
import type { CodeLook } from '@shared/testing/look'
import type { Ticket } from '@shared/ticket'
import { createBoardDesk, type BoardDesk, type BoardDeskDeps } from '../../src/main/board/boardDesk'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import type { HeadlessEnd, HeadlessOptions } from '../../src/main/claude/headless'

export const INIT = { type: 'system', subtype: 'init', tools: ['Read', 'Grep', 'Glob', 'StructuredOutput'], mcp_servers: [] }
export const answerOf = (headline: string) => ({ headline, services: [{ name: 'Export', now: [{ text: 'It writes', file: 'a.ts', line: 1 }] }], cases: [] })

export interface FakeRun {
  o: HeadlessOptions
  isKilled: boolean
  isGone: boolean
  print(...lines: unknown[]): void
  /** It goes: by itself, or after it was told to. */
  go(end?: Partial<HeadlessEnd>): void
  /** A whole good run. */
  answer(headline: string): void
}

/** `isSlow`: a run that was told to end goes only when the test says so. */
export async function boardWorld(over: Partial<BoardDeskDeps> = {}, { ids = ['T1'], isSlow = false, root }: { ids?: string[]; isSlow?: boolean; root?: string } = {}) {
  const at = root ?? (await realpath(await mkdtemp(join(tmpdir(), 'td-boarddesk-'))))
  const tickets = new Map<string, Ticket>()
  for (const id of ids) {
    const worktreePath = join(at, 'work', id)
    await mkdir(worktreePath, { recursive: true })
    await writeFile(join(worktreePath, 'a.ts'), 'x\n')
    tickets.set(id, { id, source: 'manual', key: id, title: 'x', createdAt: 1, updatedAt: 1, done: false, worktreePath, repoPath: at, startMode: 'new-branch' })
  }
  const runs: FakeRun[] = []
  const states: Array<[string, BoardState]> = []
  const [notices, errors, logged] = [[] as string[], [] as unknown[], [] as string[]]
  /** The code in every folder, by the fingerprint. */
  const code: { tree: string | undefined; files: string[]; looks: number } = { tree: 'one', files: ['a.ts'], looks: 0 }
  const clock = { now: 1000 }
  let most = 0
  const start: NonNullable<BoardDeskDeps['start']> = (o) => {
    let settle: (e: HeadlessEnd) => void = () => undefined
    const done = new Promise<HeadlessEnd>((r) => (settle = r))
    const run: FakeRun = {
      o,
      isKilled: false,
      isGone: false,
      print: (...lines) => lines.forEach((l) => run.isGone || o.onLine(JSON.stringify(l))),
      go(end = {}) {
        if (run.isGone) return
        run.isGone = true
        settle({ code: 0, signal: null, stderr: '', isGone: true, ...end })
      },
      answer(headline) {
        run.print(INIT, { type: 'result', subtype: 'success', is_error: false, structured_output: answerOf(headline) })
        run.go()
      }
    }
    runs.push(run)
    most = Math.max(most, runs.filter((r) => !r.isGone).length)
    return {
      done,
      cancel() {
        run.isKilled = true
        if (!isSlow) queueMicrotask(() => run.go({ code: null, signal: 'SIGKILL', killed: 'cancelled' }))
      }
    }
  }
  const desk: BoardDesk = createBoardDesk({
    root: at,
    promptFile: join(at, 'board-prompt.md'),
    claude: async () => ({ binary: '/bin/claude', caps: detectCapabilities('2.1.358') }),
    ticket: async (id) => tickets.get(id),
    summary: async () => null,
    look: async (): Promise<CodeLook> => (code.looks++, { at: 1, ...(code.tree !== undefined && { tree: code.tree }) }),
    onChanged: (id, s) => void states.push([id, structuredClone(s)]),
    tell: (id, m) => void notices.push(`${id}: ${m}`),
    onError: (e) => void errors.push(e),
    log: (m) => void logged.push(m),
    now: () => clock.now,
    env: { PATH: '/usr/bin', HOME: '/h', TD_TOKEN: 'of-the-app' },
    start,
    change: { list: async () => ({ since: 'HEAD', files: code.files.map((path) => ({ path, state: 'changed' as const })) }), tell: async () => ({ diff: '=== `a.ts` (changed)\n+x', missing: [] }) },
    ...over
  })
  const set = (id: string, change: Partial<Ticket>): Ticket => {
    const next = { ...tickets.get(id)!, ...change }
    tickets.set(id, next)
    return next
  }
  /** Presses, and gives the run that began. */
  async function drawn(id = 'T1'): Promise<FakeRun> {
    const before = runs.length
    const state = await desk.draw(id)
    // Another ticket's may have begun first.
    const run = runs.slice(before).find((r) => r.o.cwd === tickets.get(id)?.worktreePath)
    if (!run) throw new Error(`nothing began: ${JSON.stringify(state)}`)
    return run
  }
  const last = (id = 'T1'): BoardState | undefined => states.findLast(([of]) => of === id)?.[1]
  return { root: at, desk, tickets, set, runs, states, last, notices, errors, logged, code, clock, drawn, alive: () => runs.filter((r) => !r.isGone), most: () => most }
}

/** Files are read and written meanwhile. It counts no time, so a test can hold the timers. */
export async function until(probe: () => boolean | Promise<boolean>, what = 'it'): Promise<void> {
  const t0 = performance.now()
  while (!(await probe())) {
    if (performance.now() - t0 > 5000) throw new Error(`waited in vain for ${what}`)
    await new Promise((r) => setImmediate(r))
  }
}
export async function settled(): Promise<void> {
  const t0 = performance.now()
  while (performance.now() - t0 < 25) await new Promise((r) => setImmediate(r))
}
