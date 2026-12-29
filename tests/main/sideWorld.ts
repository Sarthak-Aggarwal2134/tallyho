// A desk for side conversations on a folder of its own, with a stand-in for each process: the test says what it writes and when it goes.
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TdEvent } from '@shared/events'
import type { SideChat, SideResult, SideTurn, SideWords } from '@shared/sideChat'
import type { Ticket } from '@shared/ticket'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { createSideDesk, type SideDesk, type SideDeskDeps } from '../../src/main/side/sideDesk'
import type { SideEnd, SideProcessOptions } from '../../src/main/side/sideProcess'

export const MAIN = '11111111-1111-4111-8111-111111111111'
export const OTHER = '22222222-2222-4222-8222-222222222222'

export interface FakeRun {
  o: SideProcessOptions
  asked: string[]
  /** Of the last question: Claude Code names it in the first line of its answer and in the last. */
  question: string
  /** It was told to end. */
  isKilled: boolean
  isGone: boolean
  print(...lines: unknown[]): void
  /** Words of the answer that runs. */
  say(text: string): void
  finish(over?: Record<string, unknown>): void
  /** It goes: by itself, or after it was told to. */
  go(end?: Partial<SideEnd>): void
}
export const INIT = { type: 'system', subtype: 'init', tools: ['Read', 'Grep', 'Glob'], mcp_servers: [] }

/** `isSlow`: a process that was told to end goes only when the test says so. */
export async function sideWorld(over: Partial<SideDeskDeps> = {}, { root, ids = ['T1'], isSlow = false }: { root?: string; ids?: string[]; isSlow?: boolean } = {}) {
  const at = root ?? (await realpath(await mkdtemp(join(tmpdir(), 'td-sidedesk-'))))
  const tickets = new Map<string, Ticket>()
  for (const id of ids) {
    const worktreePath = join(at, 'work', id)
    await mkdir(worktreePath, { recursive: true })
    tickets.set(id, { id, source: 'manual', key: id, title: 'x', createdAt: 1, updatedAt: 1, done: false, sessionId: MAIN, worktreePath, startMode: 'new-branch' })
  }
  await mkdir(join(at, 'projects'), { recursive: true })
  const runs: FakeRun[] = []
  const chats: SideChat[] = []
  const words: SideWords[] = []
  const notices: string[] = []
  const errors: unknown[] = []
  const pasted: string[] = []
  const logged: string[] = []
  const events: TdEvent[] = []
  const clock = { now: 1_000_000 }
  let most = 0
  const start: NonNullable<SideDeskDeps['start']> = (o) => {
    let gone = (): void => undefined
    const isOver = new Promise<void>((r) => (gone = r))
    const run: FakeRun = {
      o,
      asked: [],
      question: '',
      isKilled: false,
      isGone: false,
      print: (...lines) => lines.forEach((l) => !run.isGone && !run.isKilled && o.onLine(JSON.stringify(l))),
      say: (text) => run.print({ type: 'stream_event', user_message_uuid: run.question, event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } }),
      finish: (more = {}) => run.print({ type: 'result', subtype: 'success', is_error: false, result: '', user_message_uuid: run.question, ...more }),
      go(end = {}) {
        if (run.isGone) return
        run.isGone = true
        o.onEnd({ code: null, signal: null, said: '', ...end })
        gone()
      }
    }
    runs.push(run)
    most = Math.max(most, runs.filter((r) => !r.isGone).length)
    return {
      ask(m, id) {
        run.asked.push(m)
        run.question = id
      },
      end() {
        run.isKilled = true
        if (!isSlow) queueMicrotask(() => run.go({ signal: 'SIGKILL' }))
        return isOver
      }
    }
  }
  const desk: SideDesk = createSideDesk({
    root: at,
    promptFile: join(at, 'side-prompt.md'),
    projects: join(at, 'projects'),
    claude: async () => ({ binary: '/bin/claude', caps: detectCapabilities('2.1.358') }),
    ticket: async (id) => tickets.get(id),
    events: async () => events,
    inTheWay: () => undefined,
    paste: (_id, text) => (pasted.push(text), 'ok'),
    onChanged: (c) => void chats.push(structuredClone(c)),
    onWords: (w) => void words.push(w),
    tell: (id, m) => void notices.push(`${id}: ${m}`),
    onError: (e) => void errors.push(e),
    log: (m) => void logged.push(m),
    now: () => clock.now,
    env: { PATH: '/usr/bin', HOME: '/h', TD_TOKEN: 'of-the-app' },
    start,
    ...over
  })
  const ask = (text: string, { id = 'T1', turn = randomUUID(), about }: { id?: string; turn?: string; about?: string } = {}): Promise<SideResult> => desk.ask(id, { id: turn, text, ...(about !== undefined && { about }) })
  /** Asks, and waits for the process that has the question. */
  async function asked(text: string, o: { id?: string; turn?: string } = {}): Promise<FakeRun> {
    const has = (): FakeRun | undefined => runs.find((r) => r.asked.at(-1)?.endsWith(`\n${text}`))
    const result = await ask(text, o)
    if (!result.ok) throw new Error(result.reason)
    await until(() => has() !== undefined)
    return has()!
  }
  /** Asks and answers. */
  async function talk(text: string, answer: string, o: { id?: string } = {}): Promise<FakeRun> {
    const run = await asked(text, o)
    run.print(INIT)
    run.say(answer)
    run.finish()
    return run
  }
  const last = async (id = 'T1'): Promise<SideTurn> => (await desk.read(id)).turns.at(-1)!
  const set = (id: string, change: Partial<Ticket>): Ticket => {
    const next = { ...tickets.get(id)!, ...change }
    tickets.set(id, next)
    return next
  }
  return { root: at, desk, tickets, set, runs, chats, words, notices, errors, pasted, logged, events, clock, ask, asked, talk, last, alive: () => runs.filter((r) => !r.isGone), most: () => most }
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
