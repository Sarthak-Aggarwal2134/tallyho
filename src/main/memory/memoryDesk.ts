// How full Claude's memory is, for each ticket, and the checkpoints. All that decides stands here: when the record is read, what is known by
// it, and what is kept of each shortening. Nothing that a hook calls here waits or throws, so nobody can hold up Claude Code.
import { randomUUID } from 'node:crypto'
import type { TdEvent } from '@shared/events'
import { KEPT_CHECKPOINTS, type Checkpoint, type CheckpointHead, type MemoryReading, type TicketMemory } from '@shared/memory'
import { isSessionId } from '@shared/sessionId'
import { processGone } from '@shared/status'
import { sessionFolder, type Ticket } from '@shared/ticket'
import { readUse } from '../claude/transcript'
import { UnreadableFileError } from '../store/files'
import type { TicketStore } from '../store/ticketStore'
import { commandsOf, summaryIn, thoughtsOf } from './checkpoint'
import { CHECKPOINTS_NOTE, headOf, READING_NOTE, shownCheckpoint, type KeptCheckpoint, type KeptReading } from './files'
import { hundredOf, limitIn, readClaudeSettings, sameModel, type OwnLimit } from './limit'
import { othersMaySet, type Organisation } from './otherSettings'

/** While somebody looks at a ticket at work, its record is read again after this and not before. */
export const AGAIN_MS = 30_000
/** The window asks as often, and never to the millisecond: a call that comes a little early counts, or the next one would be 30 seconds later. */
const EARLY_MS = 1000
/** Longer than any settings take. After that they are not known, and nothing waits for them. */
const SETTINGS_MS = 1000
/** Claude Code writes its record a little behind what it says (hooks docs, `transcript_path`). */
export const BEHIND_MS = 1000

export interface MemoryDeps {
  /** Claude Code's own folders, which are only read (claude/transcript.ts). */
  projects: string
  claudeDir: string
  env: NodeJS.ProcessEnv
  organisation: Organisation
  ticket(id: string): Promise<Ticket | undefined>
  store: Pick<TicketStore, 'settled' | 'readEvents' | 'readSummary' | 'readNote' | 'updateNote'>
  onChanged(memory: TicketMemory): void
  /** Says something about a ticket, in words for the user. */
  tell(ticketId: string, message: string): void
  onError(err: unknown): void
  now(): number
  use?: typeof readUse
  readSettings?: typeof readClaudeSettings
  behindMs?: number
}

export interface MemoryDesk {
  /** Each event of a ticket's own process as it comes, with the body of the hook that brought it. */
  onEvent(ticketId: string, e: TdEvent, body: unknown): void
  /** The tickets whose process is alive have changed. */
  onRunning(ticketIds: readonly string[]): void
  /** What is known. It reads no record. */
  read(ticketId: string): Promise<TicketMemory>
  /** The ticket is on screen. Its record is read again when Claude works and it is time, otherwise only the settings are. */
  look(ticketId: string): void
  checkpoint(ticketId: string, id: string): Promise<Checkpoint | null>
  /** The user has read it, or closed its line. */
  seen(ticketId: string, id: string): Promise<void>
  stop(): void
}

/** What a hook said last of the main Claude's model. */
interface Told {
  sessionId: string
  size: number
  model: string
}
interface Its {
  file: KeptReading | undefined
  limit: OwnLimit
  heads: CheckpointHead[]
  /** What the window was told last. */
  told?: string
}

const NOT_SAVED = 'What Claude knew before its memory was shortened could not be saved.'

/** A helper's body has the size of the helper's model. */
function sizeIn(body: unknown): Omit<Told, 'sessionId'> | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const { context_window: window, model, agent_id: helper } = body as Record<string, unknown>
  if ((helper !== undefined && helper !== '') || typeof model !== 'string' || typeof window !== 'object' || window === null) return undefined
  const size = (window as Record<string, unknown>)['context_window_size']
  return typeof size === 'number' && Number.isInteger(size) && size > 0 ? { size, model } : undefined
}

/** Only what is certain: the size is that of the model which gave the answer, and the answer fits into it. */
function readingOf({ file, limit }: Pick<Its, 'file' | 'limit'>): MemoryReading {
  if (file?.isShort) return { is: 'shortened' }
  const { use, size, model } = file ?? {}
  if (!use || size === undefined || use.tokens > size || !sameModel(model, use.model)) return { is: 'unknown' }
  return { is: 'known', tokens: use.tokens, ...hundredOf(limit, size, use.tokens, [model, use.model]), ...(use.at !== undefined && { at: use.at }) }
}

/** What this version writes there. */
const OWN = ['size', 'model', 'use', 'shortenedAt', 'isShort'] as const
function without(file: KeptReading, names: ReadonlyArray<(typeof OWN)[number]>): KeptReading {
  const rest = { ...file }
  for (const name of names) delete rest[name]
  return rest
}

/**
 * The five that are kept. The oldest whose end was never heard goes first, also when it has only begun: a hook of the user can stop each try to
 * shorten, and Claude Code tries again with every answer. None of them ever takes the place of one that was done.
 */
function latest(all: KeptCheckpoint[]): KeptCheckpoint[] {
  const left = [...all]
  while (left.length > KEPT_CHECKPOINTS) left.splice(Math.max(0, left.findIndex((c) => c.endedAt === undefined)), 1)
  return left
}

/** What `work` gives, or undefined when it takes longer. */
async function atMost<T>(ms: number, work: Promise<T>): Promise<T | undefined> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<undefined>((resolve) => (timer = setTimeout(() => resolve(undefined), ms)))
  return Promise.race([work, late]).finally(() => clearTimeout(timer))
}

export function createMemoryDesk(deps: MemoryDeps): MemoryDesk {
  const use = deps.use ?? readUse
  const known = new Map<string, Promise<Its>>()
  const told = new Map<string, Told>()
  /** The main Claude works. */
  const working = new Set<string>()
  const readAt = new Map<string, number>()
  const due = new Map<string, ReturnType<typeof setTimeout>>()
  /** The shortening that has begun. */
  const open = new Map<string, { id: string; e: Extract<TdEvent, { kind: 'memory-shortening' }> }>()
  /** The conversations that the user has left with /clear or /resume. Until the next message the ticket still names one of them. */
  const left = new Map<string, Set<string>>()
  /** The user knows of these that nothing is kept. */
  const unsaved = new Set<string>()
  const chains = new Map<string, Promise<void>>()
  let running: readonly string[] = []

  /** One after another for each ticket. A checkpoint that hangs holds up no reading. */
  function inOrder(ticketId: string, what: 'reading' | 'checkpoint', work: () => Promise<void>, failed = deps.onError): Promise<void> {
    const key = `${what} ${ticketId}`
    const next = (chains.get(key) ?? Promise.resolve()).then(work).catch(failed)
    chains.set(key, next)
    return next
  }

  /** Undefined when the user's own settings are not what counts, or nobody knows. */
  async function settings(ticket: Ticket | undefined): ReturnType<typeof readClaudeSettings> {
    const cwd = ticket && sessionFolder(ticket)
    if (cwd === undefined) return undefined
    const [mayDiffer, own] = (await atMost(SETTINGS_MS, Promise.all([othersMaySet({ cwd, repo: ticket?.repoPath }, deps.organisation), (deps.readSettings ?? readClaudeSettings)(deps.claudeDir)]))) ?? [true, undefined]
    return mayDiffer ? undefined : own
  }

  function itsOf(ticketId: string): Promise<Its> {
    const loaded = known.get(ticketId)
    if (loaded) return loaded
    const its = (async (): Promise<Its> => {
      const ticket = await deps.ticket(ticketId)
      const [kept, checkpoints, all] = await Promise.all([deps.store.readNote(ticketId, READING_NOTE), deps.store.readNote(ticketId, CHECKPOINTS_NOTE), settings(ticket)])
      const file = kept && kept.sessionId === ticket?.sessionId ? kept : undefined
      return { file, limit: limitIn(file?.use?.model, deps.env, all), heads: (checkpoints?.checkpoints ?? []).map(headOf).reverse() }
    })()
    known.set(ticketId, its)
    its.catch(() => known.delete(ticketId))
    return its
  }

  const viewOf = (ticketId: string, its: Its): TicketMemory => ({ ticketId, reading: readingOf(its), checkpoints: its.heads })
  function show(ticketId: string, its: Its): void {
    const view = viewOf(ticketId, its)
    const said = JSON.stringify(view)
    if (its.told === said) return
    its.told = said
    deps.onChanged(view)
  }

  async function become(ticketId: string, its: Its, next: KeptReading): Promise<void> {
    const isSame = JSON.stringify(its.file) === JSON.stringify(next)
    its.file = next
    show(ticketId, its)
    if (!isSame) await deps.store.updateNote(ticketId, READING_NOTE, (cur) => ({ ...(cur && without(cur, OWN)), ...next }))
  }

  /** The only place that reads Claude Code's record. */
  async function readRecord(ticketId: string): Promise<void> {
    const ticket = await deps.ticket(ticketId)
    const { sessionId } = ticket ?? {}
    const cwd = ticket && sessionFolder(ticket)
    if (!ticket || ticket.mergedInto !== undefined || sessionId === undefined || cwd === undefined || left.get(ticketId)?.has(sessionId)) return
    const [its, found, all] = await Promise.all([itsOf(ticketId), use(deps.projects, cwd, sessionId), settings(ticket)])
    const was = its.file?.sessionId === sessionId ? without(its.file, ['use', 'isShort']) : { sessionId }
    const size = told.get(ticketId)
    const next: KeptReading = { ...was, ...(size?.sessionId === sessionId && { size: size.size, model: size.model }) }
    if (found === 'shortened') next.isShort = true
    else if (found) {
      // The record can lag: an answer from before the shortening says nothing any more.
      if (next.shortenedAt === undefined || (found.at !== undefined && found.at > next.shortenedAt)) {
        next.use = { ...found }
        delete next.shortenedAt
      } else if (found.at !== undefined) next.isShort = true
    }
    its.limit = limitIn(next.use?.model, deps.env, all)
    await become(ticketId, its, next)
  }

  function refresh(ticketId: string): void {
    readAt.set(ticketId, deps.now())
    void inOrder(ticketId, 'reading', () => readRecord(ticketId))
  }
  /** The settings alone, for one that changed since: Claude Code goes by a new one at once. */
  function relimit(ticketId: string): void {
    void inOrder(ticketId, 'reading', async () => {
      const its = await itsOf(ticketId)
      if (!its.file?.use) return
      its.limit = limitIn(its.file.use.model, deps.env, await settings(await deps.ticket(ticketId)))
      show(ticketId, its)
    })
  }
  function soon(ticketId: string): void {
    clearTimeout(due.get(ticketId))
    const timer = setTimeout(() => {
      due.delete(ticketId)
      refresh(ticketId)
    }, deps.behindMs ?? BEHIND_MS)
    timer.unref()
    due.set(ticketId, timer)
  }

  /** Changes what is known of this conversation, without a look at the record. `isOther`: until now it was about another one. */
  function change(ticketId: string, sessionId: string, how: (file: KeptReading, isOther: boolean) => KeptReading | undefined): void {
    void inOrder(ticketId, 'reading', async () => {
      const its = await itsOf(ticketId)
      const isOther = its.file !== undefined && its.file.sessionId !== sessionId
      const next = how(its.file === undefined || isOther ? { sessionId } : its.file, isOther)
      if (next) await become(ticketId, its, next)
    })
  }

  // The checkpoints

  async function keep(ticketId: string, how: (all: KeptCheckpoint[]) => KeptCheckpoint[]): Promise<void> {
    const its = await itsOf(ticketId)
    const saved = await deps.store.updateNote(ticketId, CHECKPOINTS_NOTE, (cur) => ({ ...cur, checkpoints: latest(how(cur?.checkpoints ?? [])) }))
    unsaved.delete(ticketId)
    its.heads = saved.checkpoints.map(headOf).reverse()
    show(ticketId, its)
  }
  /** A checkpoint that is not saved is a note in the app, and nothing else. */
  function notSaved(ticketId: string): (err: unknown) => void {
    return (err) => {
      deps.onError(err)
      if (!unsaved.has(ticketId)) deps.tell(ticketId, err instanceof UnreadableFileError ? `${NOT_SAVED} ${err.message}` : NOT_SAVED)
      unsaved.add(ticketId)
    }
  }
  /** What the log and the summary have by now. The events before this one are on their way to the file. */
  async function take(ticketId: string, id: string, e: Extract<TdEvent, { kind: 'memory-shortening' | 'memory-shortened' }>): Promise<KeptCheckpoint> {
    await deps.store.settled(ticketId)
    const [events, summary] = await Promise.all([deps.store.readEvents(ticketId), deps.store.readSummary(ticketId)])
    return { id, sessionId: e.sessionId, at: e.at, ...(e.by && { by: e.by }), ...commandsOf(events.filter((x) => x.at <= e.at), e.sessionId), ...thoughtsOf(summary, events, e.sessionId) }
  }

  function begins(ticketId: string, e: Extract<TdEvent, { kind: 'memory-shortening' }>): void {
    const id = randomUUID()
    open.set(ticketId, { id, e })
    void inOrder(
      ticketId,
      'checkpoint',
      async () => {
        const taken = await take(ticketId, id, e)
        await keep(ticketId, (all) => [...all, taken])
      },
      notSaved(ticketId)
    )
  }

  function isOver(ticketId: string, e: Extract<TdEvent, { kind: 'memory-shortened' }>, body: unknown): void {
    const begun = open.get(ticketId)
    open.delete(ticketId)
    const { id, e: first } = begun?.e.sessionId === e.sessionId ? begun : { id: randomUUID(), e }
    const end = { endedAt: e.at, ...(e.by && { by: e.by }), ...summaryIn(body) }
    void inOrder(
      ticketId,
      'checkpoint',
      async () => {
        const isThere = (await itsOf(ticketId)).heads.some((c) => c.id === id)
        // It is not when only the end came, or when there was no place for it before. The log still has what was known then.
        const late = isThere ? undefined : { ...(await take(ticketId, id, first)), ...end }
        await keep(ticketId, (all) => (late ? [...all, late] : all.map((c) => (c.id === id ? { ...c, ...end } : c))))
      },
      notSaved(ticketId)
    )
  }

  return {
    onEvent(ticketId, e, body) {
      // What a helper holds is its own.
      if ('agentId' in e && e.agentId !== undefined) return
      const size = sizeIn(body)
      if (size) told.set(ticketId, { sessionId: e.sessionId, ...size })
      switch (e.kind) {
        case 'prompt':
          working.add(ticketId)
          if (e.fromHelper || !isSessionId(e.sessionId)) break
          left.delete(ticketId)
          // Another conversation in the same process (/clear, /resume): the number is that of the one before.
          change(ticketId, e.sessionId, (file, isOther) => (isOther ? file : undefined))
          break
        case 'tool-start':
          working.add(ticketId)
          break
        case 'model-switched':
          // Another model can hold another amount, and that is only said with the next answer.
          if (told.get(ticketId)?.model !== e.model) told.delete(ticketId)
          change(ticketId, e.sessionId, (file) => (file.model === undefined || file.model === e.model ? undefined : without(file, ['size', 'model'])))
          break
        case 'memory-shortening':
          begins(ticketId, e)
          break
        case 'memory-shortened':
          change(ticketId, e.sessionId, (file) => ({ ...without(file, ['use']), shortenedAt: e.at, isShort: true }))
          isOver(ticketId, e, body)
          break
        case 'interrupt':
        case 'turn-stop':
        case 'turn-failed':
          working.delete(ticketId)
          // Esc ends a shortening too.
          if (e.kind === 'interrupt') open.delete(ticketId)
          soon(ticketId)
          break
        case 'session-end':
          working.delete(ticketId)
          open.delete(ticketId)
          // The same process goes on in another conversation, of which nobody knows anything yet. After any other end it is this one again.
          if (processGone(e)) break
          left.set(ticketId, new Set(left.get(ticketId)).add(e.sessionId))
          change(ticketId, e.sessionId, (file, isOther) => (isOther ? undefined : without(file, ['use', 'isShort'])))
          break
        default:
      }
    },

    onRunning(ids) {
      for (const id of running) {
        if (ids.includes(id)) continue
        working.delete(id)
        open.delete(id)
      }
      for (const id of ids) {
        if (running.includes(id)) continue
        // A Resume goes on with the conversation that the ticket names.
        left.delete(id)
        soon(id)
      }
      running = [...ids]
    },

    read: async (ticketId) => viewOf(ticketId, await itsOf(ticketId)),

    look(ticketId) {
      const last = readAt.get(ticketId)
      // Also when the clock was set back meanwhile.
      if (working.has(ticketId) && (last === undefined || Math.abs(deps.now() - last) >= AGAIN_MS - EARLY_MS)) refresh(ticketId)
      else relimit(ticketId)
    },

    async checkpoint(ticketId, id) {
      const found = (await deps.store.readNote(ticketId, CHECKPOINTS_NOTE))?.checkpoints.find((c) => c.id === id)
      return found ? shownCheckpoint(found) : null
    },

    async seen(ticketId, id) {
      const its = await itsOf(ticketId)
      if (!its.heads.some((c) => c.id === id && !c.isRead)) return
      // At once, whatever becomes of the file.
      its.heads = its.heads.map((c) => (c.id === id ? { ...c, isRead: true } : c))
      show(ticketId, its)
      await inOrder(ticketId, 'checkpoint', () => keep(ticketId, (all) => all.map((c) => (c.id === id ? { ...c, isRead: true } : c))))
    },

    stop() {
      for (const timer of due.values()) clearTimeout(timer)
      due.clear()
    }
  }
}
