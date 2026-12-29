// A desk for Claude's memory over a real store in a folder of its own, with a record that a test writes by hand. Everything in it is made up.
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TdEvent } from '@shared/events'
import type { TicketMemory } from '@shared/memory'
import type { Ticket } from '@shared/ticket'
import type { LastUse, Shortened } from '../../src/main/claude/transcript'
import { createMemoryDesk, type MemoryDeps, type MemoryDesk } from '../../src/main/memory/memoryDesk'
import { createTicketStore, UnreadableFileError, type TicketStore } from '../../src/main/store/ticketStore'

export const MODEL = 'claude-opus-5-6'
export const session = (n = 1): string => `${String(n).repeat(8)}-1111-4111-8111-111111111111`.slice(-36)

/** What is under way of all that the desk asks of others and the log: a busy Mac takes its time. */
let busy = 0
const counted = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => async (...args: A): Promise<R> => {
  busy++
  try {
    return await fn(...args)
  } finally {
    busy--
  }
}
const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** At least so long, and until nothing was under way for three looks in a row. One that never ends is given up after 5 seconds. */
export async function settled(ms = 30): Promise<void> {
  await pause(ms)
  const until = performance.now() + 5000
  for (let quiet = 0; quiet < 3 && performance.now() < until; await pause(10)) quiet = busy === 0 ? quiet + 1 : 0
}

export interface World {
  root: string
  store: TicketStore
  desk: MemoryDesk
  /** What the record of each conversation says. */
  record: Map<string, LastUse | Shortened>
  /** The conversations whose record was read, in order. */
  reads: string[]
  shown: TicketMemory[]
  told: string[]
  errors: unknown[]
  clock: { now: number }
  /** What a process of the ticket sends: into the log and to the desk, as main does it. */
  send(ticketId: string, e: Partial<TdEvent> & Pick<TdEvent, 'kind'>, body?: Record<string, unknown>): void
  /** The same, with what the body says of the model's size. */
  stop(ticketId: string, size?: number, model?: string): void
  settings(all: unknown): Promise<void>
  /** Settings that go before the user's say something of the shortening. */
  othersSet(whose: 'work' | 'repo' | 'organisation'): Promise<void>
  file(ticketId: string, name: string): Promise<Record<string, unknown>>
  /** As after a quit and a new start of the app. */
  again(over?: Partial<MemoryDeps>): void
}

export async function memoryWorld(tickets: Record<string, string> = { T1: session() }, over: Partial<MemoryDeps> = {}): Promise<World> {
  const root = await mkdtemp(join(tmpdir(), 'td-memory-'))
  const claudeDir = join(root, 'claude')
  await mkdir(claudeDir)
  const store = createTicketStore(root)
  for (const [id, sessionId] of Object.entries(tickets)) {
    const ticket: Ticket = { id, source: 'manual', key: id, title: 'Fix it', createdAt: 1, updatedAt: 1, done: false, sessionId, worktreePath: join(root, 'work', id), repoPath: join(root, 'repo') }
    await store.upsert(ticket)
  }
  const w: World = {
    root,
    store,
    desk: undefined as unknown as MemoryDesk,
    record: new Map(),
    reads: [],
    shown: [],
    told: [],
    errors: [],
    clock: { now: 1_000_000 },
    send(ticketId, e, body) {
      const event = { at: w.clock.now, sessionId: tickets[ticketId], ...e } as TdEvent
      void counted(store.appendEvent)(ticketId, event)
      w.desk.onEvent(ticketId, event, body)
    },
    stop: (ticketId, size = 1_000_000, model = MODEL) => w.send(ticketId, { kind: 'turn-stop', backgroundTasks: [] }, { model, context_window: { context_window_size: size } }),
    settings: (all) => writeFile(join(claudeDir, 'settings.json'), typeof all === 'string' ? all : JSON.stringify(all)),
    async othersSet(whose) {
      const [dir, name] = { work: [join(root, 'work', 'T1', '.claude'), 'settings.json'], repo: [join(root, 'repo', '.claude'), 'settings.local.json'], organisation: [join(root, 'organisation'), 'managed-settings.json'] }[whose] as [string, string]
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, name), '{ "autoCompactWindow": 200000 }')
    },
    file: async (ticketId, name) => JSON.parse(await readFile(join(root, 'tickets', ticketId, name), 'utf8')) as Record<string, unknown>,
    again(more = {}) {
      w.desk?.stop()
      w.desk = createMemoryDesk({
        projects: join(root, 'projects'),
        claudeDir,
        env: {},
        organisation: { folder: join(root, 'organisation'), profiles: [] },
        ticket: counted((id: string) => store.get(id)),
        store: {
          settled: counted(store.settled),
          readEvents: counted(store.readEvents),
          readSummary: counted(store.readSummary),
          readNote: ((id, note) => counted(() => store.readNote(id, note))()) as TicketStore['readNote'],
          updateNote: ((id, note, fn) => counted(() => store.updateNote(id, note, fn))()) as TicketStore['updateNote']
        },
        onChanged: (m) => void w.shown.push(m),
        tell: (id, message) => void w.told.push(`${id}: ${message}`),
        onError: (err) => void w.errors.push(err instanceof UnreadableFileError ? err.message : err),
        now: () => w.clock.now,
        use: async (_projects, _cwd, sessionId) => {
          w.reads.push(sessionId)
          return w.record.get(sessionId)
        },
        behindMs: 0,
        ...over,
        ...more
      })
    }
  }
  w.again()
  return w
}
