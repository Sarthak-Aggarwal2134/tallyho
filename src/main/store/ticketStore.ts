import { appendFile, copyFile, open, readFile, readdir, rm, rmdir, unlink } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { ZodType } from 'zod'
import { findingsSchema, type Findings } from '@shared/exploration'
import { tdEventSchema, type TdEvent } from '@shared/events'
import { TICKET_NOT_SHOWN } from '@shared/ipc'
import { putAwaySchema, type PutAway } from '@shared/sameFile'
import { visibleTickets } from '@shared/sameWork'
import type { Settings } from '@shared/settings'
import { withSourceFields } from '@shared/sourceTime'
import { ticketSummarySchema, type TicketSummary } from '@shared/summary'
import { testPlanSchema, ticksSchema, type TestPlan, type Tick } from '@shared/testing/plan'
import { TICKET_ID_PATTERN, ticketSchema, type Ticket } from '@shared/ticket'
import { ticketDir } from '../paths'
import { backUpTickets } from './backup'
import { closeToOthers, codeOf, PRIVATE_FILE, privateDir, UnreadableFileError, unlessMissing, writeAtomic } from './files'
import { createSettingsFile, type SettingsFileOptions } from './settingsFile'

export { UnreadableFileError }

export interface TicketStore {
  /** The tickets to show: `listAll` without those that were merged into another one. */
  list(): Promise<Ticket[]>
  /** Every ticket that can be read, merged ones too. One whose file cannot be is left out, with a notice (`settingsNotices`). */
  listAll(): Promise<Ticket[]>
  /** The same in one look with the files that could not be read, by their names, as `tickets/x/ticket.json`: for what must not go by the others alone. */
  listWithUnread(): Promise<{ tickets: Ticket[]; unread: string[] }>
  /** Undefined only when there is no such ticket; an UnreadableFileError when its file is there but cannot be used. */
  get(id: string): Promise<Ticket | undefined>
  /** Rejects with an UnreadableFileError, and writes nothing, over a file that cannot be used or holds another ticket. */
  upsert(t: Ticket): Promise<void>
  /** Saves a new ticket and gives it back: under the next free id when the file of its own id cannot be used or is another's. */
  add(t: Ticket): Promise<Ticket>
  /** Read-modify-write one ticket, serialised per ticket (and with its event appends). Rejects for an unknown id. */
  update(id: string, fn: (t: Ticket) => Ticket): Promise<Ticket>
  /**
   * Takes a ticket away for good: only for one that the app has just made for something that then did not happen. `isAsMade` is asked of
   * the ticket as it is now. False, and nothing is taken away, when it says no or when the ticket has any other file.
   */
  remove(id: string, isAsMade: (t: Ticket) => boolean): Promise<boolean>
  appendEvent(ticketId: string, e: TdEvent): Promise<void>
  readEvents(ticketId: string): Promise<TdEvent[]>
  /** Settles when all that was asked for the ticket until now is on disk, or has failed: then `readEvents` has every event before it. */
  settled(ticketId: string): Promise<void>
  /**
   * Read-modify-write, in order with everything else of the ticket. `fn` gives the fields to write over those in the file, or null for
   * nothing; whatever else the file has stays. One that cannot be used is null to `fn`, with `isDamaged`, and is replaced only
   * once it was copied beside its place: then the copy's name is given back.
   */
  updateSummary(ticketId: string, fn: (current: TicketSummary | null, isDamaged: boolean) => Partial<TicketSummary> | null): Promise<string | undefined>
  readSummary(ticketId: string): Promise<TicketSummary | null>
  /** One of a ticket's further files; null when there is none, or none that can be read. */
  readNote<T>(ticketId: string, note: Note<T>): Promise<T | null>
  /** Read-modify-write, in order with everything else of the ticket. Rejects with an UnreadableFileError over a file that cannot be used. */
  updateNote<T>(ticketId: string, note: Note<T>, fn: (current: T | null) => T): Promise<T>
  /**
   * While settings.json cannot be read: the settings last read or saved in this run, else an UnreadableFileError. With
   * `fresh` always the error: a save must build on what the file says now.
   */
  readSettings(o?: { fresh?: boolean }): Promise<Settings>
  /**
   * What the user should know about the files, in plain words (empty when nothing): what was repaired in settings.json
   * in this run, a settings.json that was set aside or could not be read, tickets left out of `list`, new ones refused
   * because the folder is another ticket's, and what was noted in this run.
   */
  settingsNotices(): string[]
  /** Adds a notice until the app is closed. */
  note(notice: string): void
  /** Copies the tickets folder, unless the newest copy has these tickets as they are, and gives the copy's name. Rejects without a complete one. */
  backUp(now: number, ids: readonly string[]): Promise<string>
  /** Rejects with an UnreadableFileError while the file cannot be read. A file that needed a repair is copied first. */
  writeSettings(s: Settings): Promise<void>
}

/** A file of a ticket beside ticket.json, by its name and what is in it. */
export interface Note<T> {
  file: string
  schema: ZodType<T>
}
export const FINDINGS_NOTE: Note<Findings> = { file: 'findings.json', schema: findingsSchema }
export const PLAN_NOTE: Note<TestPlan> = { file: 'testing.json', schema: testPlanSchema }
export const AWAY_NOTE: Note<{ away: PutAway[] }> = { file: 'same-file.json', schema: putAwaySchema }
export const TICKS_NOTE: Note<{ ticks: Tick[] }> = { file: 'ticks.json', schema: ticksSchema }

/** True when the file is non-empty and its last byte is not a newline (a torn write). */
async function endsMidLine(path: string): Promise<boolean> {
  let handle
  try {
    handle = await open(path, 'r')
  } catch {
    return false
  }
  try {
    const { size } = await handle.stat()
    if (size === 0) return false
    const buf = Buffer.alloc(1)
    await handle.read(buf, 0, 1, size - 1)
    return buf[0] !== 0x0a
  } finally {
    await handle.close()
  }
}

/** The text as JSON the schema accepts, else undefined. */
function parseJson<T>(text: string, schema: ZodType<T>): T | undefined {
  try {
    return schema.safeParse(JSON.parse(text)).data
  } catch {
    return undefined
  }
}

/** How many ids a new ticket tries, and what is left of its own in them: an id has at most 128 characters. */
const MAX_ID_TRIES = 100
const MAX_ID_CHARS = 120

export function createTicketStore(root: string, o: SettingsFileOptions = {}): TicketStore {
  const settings = createSettingsFile(root, o)
  const ticketsDir = join(root, 'tickets')
  const file = (id: string, name: string): string => join(ticketDir(root, id), name)
  /** Replaces one of a ticket's files. The folder of them all is closed to others too: its names say what the user works on. */
  async function write(id: string, name: string, data: unknown): Promise<void> {
    const path = file(id, name)
    await privateDir(ticketsDir)
    await writeAtomic(path, data)
  }
  /** Hook events arrive concurrently; reads and writes for one ticket run one after another, in call order. */
  const chains = new Map<string, Promise<unknown>>()
  async function enqueue<T>(ticketId: string, run: () => Promise<T>): Promise<T> {
    // macOS folders ignore case, so two ids that differ only in case may be one file.
    const key = ticketId.toLowerCase()
    const previous = chains.get(key) ?? Promise.resolve()
    const next = previous.then(run)
    const tail = next.catch(() => undefined)
    chains.set(key, tail)
    try {
      return await next
    } finally {
      if (chains.get(key) === tail) chains.delete(key)
    }
  }

  /** Why each ticket was left out the last time its file was read, by folder name. */
  const leftOut = new Map<string, string>()
  /** Why each new ticket was refused, by its id, until it can be added. */
  const refused = new Map<string, string>()
  const noted = new Set<string>()

  /** The ticket in the folder `id`, with what its Slack link says filled in; undefined when that holds no ticket.json. */
  async function readTicket(id: string): Promise<Ticket | undefined> {
    const path = file(id, 'ticket.json')
    const name = `tickets/${id}/ticket.json`
    let ticket: Ticket | undefined
    try {
      const text = await unlessMissing(name, () => readFile(path, 'utf8'))
      ticket = text === undefined ? undefined : parseJson(text, ticketSchema)
      if (text !== undefined && !ticket) throw new UnreadableFileError(`${name} is damaged or from a newer version of the app`)
      leftOut.delete(id)
    } catch (e) {
      leftOut.set(id, `${(e as Error).message} ${TICKET_NOT_SHOWN}`)
      throw e
    }
    return ticket && withSourceFields(ticket)
  }

  async function get(id: string): Promise<Ticket | undefined> {
    const t = await readTicket(id)
    // On a disk that ignores case this may be the folder of another ticket.
    return t && t.id !== id && t.id.toLowerCase() === id.toLowerCase() ? undefined : t
  }

  async function upsert(t: Ticket): Promise<void> {
    const next = ticketSchema.parse(t)
    await enqueue(next.id, async () => {
      const current = await readTicket(next.id)
      if (current && current.id !== next.id) {
        const e = new UnreadableFileError(`tickets/${next.id}/ticket.json belongs to another ticket (${current.id})`)
        refused.set(next.id, `${e.message} The ticket ${next.id} was not added.`)
        throw e
      }
      await write(next.id, 'ticket.json', next)
      refused.delete(next.id)
    })
  }

  async function listWithUnread(): Promise<{ tickets: Ticket[]; unread: string[] }> {
    const ids = (await unlessMissing('The tickets folder', () => readdir(ticketsDir))) ?? []
    for (const id of leftOut.keys()) if (!ids.includes(id)) leftOut.delete(id)
    // One bad file must not hide the others; readTicket has noted it.
    const unread: string[] = []
    const found = await Promise.all(ids.map((id) => (TICKET_ID_PATTERN.test(id) ? readTicket(id).catch(() => void unread.push(`tickets/${id}/ticket.json`)) : undefined)))
    return { tickets: found.filter((t): t is Ticket => t !== undefined).sort((a, b) => b.updatedAt - a.updatedAt), unread: unread.sort() }
  }
  const listAll = async (): Promise<Ticket[]> => (await listWithUnread()).tickets

  return {
    list: async () => visibleTickets(await listAll()),
    listAll,
    listWithUnread,

    get,

    upsert,

    async add(t) {
      for (let n = 1; ; n++) {
        const next = n === 1 ? t : { ...t, id: `${t.id.slice(0, MAX_ID_CHARS)}-${n}` }
        try {
          if (n > 1 && (await get(next.id))) continue
          await upsert(next)
          refused.delete(t.id)
          return next
        } catch (e) {
          if (!(e instanceof UnreadableFileError) || n >= MAX_ID_TRIES) throw e
        }
      }
    },

    update(id, fn) {
      return enqueue(id, async () => {
        const current = await get(id)
        if (!current) throw new Error(`Unknown ticket: ${id}`)
        const next = ticketSchema.parse(fn(current))
        await write(id, 'ticket.json', next)
        return next
      })
    },

    remove: (id, isAsMade) =>
      enqueue(id, async () => {
        const current = await get(id)
        const files = await readdir(ticketDir(root, id)).catch(() => [])
        if (!current || !isAsMade(current) || files.join() !== 'ticket.json') return false
        await unlink(file(id, 'ticket.json'))
        await rmdir(ticketDir(root, id)).catch(() => undefined)
        return true
      }),

    async appendEvent(ticketId, e) {
      const path = file(ticketId, 'events.jsonl')
      const line = JSON.stringify(tdEventSchema.parse(e)) + '\n'
      const run = async (): Promise<void> => {
        await privateDir(ticketsDir)
        await privateDir(dirname(path))
        await closeToOthers(path)
        const prefix = (await endsMidLine(path)) ? '\n' : ''
        await appendFile(path, prefix + line, { mode: PRIVATE_FILE })
      }
      await enqueue(ticketId, run)
    },

    settled: (ticketId) => enqueue(ticketId, async () => undefined),

    async readEvents(ticketId) {
      const path = file(ticketId, 'events.jsonl')
      let text: string
      try {
        text = await readFile(path, 'utf8')
      } catch {
        return []
      }
      const events: TdEvent[] = []
      for (const line of text.split('\n')) {
        if (!line.trim()) continue
        try {
          const r = tdEventSchema.safeParse(JSON.parse(line))
          if (r.success) events.push(r.data)
        } catch {
          // corrupt line (e.g. a torn write): skip it
        }
      }
      return events
    },

    updateSummary: (ticketId, fn) =>
      enqueue(ticketId, async () => {
        const name = `tickets/${ticketId}/summary.json`
        const path = file(ticketId, 'summary.json')
        const text = await unlessMissing(name, () => readFile(path, 'utf8'))
        const current = text === undefined ? null : parseJson(text, ticketSummarySchema)
        const given = fn(current ?? null, current === undefined)
        if (given === null) return undefined
        // Over the file's own text and not over what was read of it, which is without what this version does not know.
        const next = { ...(current && (JSON.parse(text ?? '') as object)), ...given }
        ticketSummarySchema.parse(next)
        if (current !== undefined) {
          await write(ticketId, 'summary.json', next)
          return undefined
        }
        const copy = `${path}.bak-${Date.now()}`
        try {
          await copyFile(path, copy)
          await closeToOthers(copy)
          await write(ticketId, 'summary.json', next)
        } catch (e) {
          await rm(copy, { force: true }).catch(() => undefined)
          throw new UnreadableFileError(`${name} is damaged, and its copy or the new file could not be written (${codeOf(e)})`)
        }
        noted.add(`${name} could not be read, so it was replaced by a new summary. The one from before is kept as ${basename(copy)}.`)
        return basename(copy)
      }),

    async readSummary(ticketId) {
      const text = await readFile(file(ticketId, 'summary.json'), 'utf8').catch(() => '')
      return parseJson(text, ticketSummarySchema) ?? null
    },

    async readNote(ticketId, note) {
      const text = await readFile(file(ticketId, note.file), 'utf8').catch(() => '')
      return parseJson(text, note.schema) ?? null
    },

    updateNote: (ticketId, note, fn) =>
      enqueue(ticketId, async () => {
        const name = `tickets/${ticketId}/${note.file}`
        const text = await unlessMissing(name, () => readFile(file(ticketId, note.file), 'utf8'))
        const current = text === undefined ? null : parseJson(text, note.schema)
        if (current === undefined) throw new UnreadableFileError(`${name} is damaged or from a newer version of the app`)
        const next = note.schema.parse(fn(current))
        await write(ticketId, note.file, next)
        return next
      }),

    readSettings: settings.read,
    writeSettings: settings.write,
    settingsNotices: () => [...new Set([...noted, ...settings.notices(), ...leftOut.values(), ...refused.values()])],
    note: (notice) => void noted.add(notice),
    async backUp(now, ids) {
      // A copy has the rights of what is copied.
      await closeToOthers(ticketsDir)
      return backUpTickets(root, now, ids)
    }
  }
}
