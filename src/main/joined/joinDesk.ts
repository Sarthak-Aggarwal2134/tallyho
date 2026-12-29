// The user joins tickets by hand, and takes that apart again (docs/architecture/joined.md). A join is one field in the file of each ticket that is
// joined, and nothing else is written: whatever goes wrong, all of them are still there. Nothing here runs without a press of the user.
import * as z from 'zod'
import { IPC, PASTE_REFUSED, type HalfJoined, type Joined, type JoinUndone, type PauseSaid, type Refusal, type TellResult } from '@shared/ipc'
import { isUnknownJoin, knows, leadIdOf, othersIn, partsOf, toldOf, whereRowsStand } from '@shared/joined'
import { MAX_ALIKE } from '@shared/matches'
import { TICKET_ID_PATTERN, WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { busyWords, covers, JOINED_ELSEHOW, leadWords, whoLeads, type Busy, type Worked } from '@shared/whoLeads'
import { joinedMessage, UNREAD } from '../claude/firstMessage'
import type { Handover } from '../claude/handover'
import type { IpcMainLike } from '../ipc'
import type { CommandOutcome, SessionManager } from '../sessions/sessionManager'
import { inTurn } from '../store/inTurn'
import { UnreadableFileError, type TicketStore } from '../store/ticketStore'
import { rowIn } from './rowBook'
import type { WorkDesk } from './workDesk'

export interface JoinDesk {
  /**
   * Joins what stands in the rows of the two. `leads`: the one that the window has named as the lead, right before the press. With another one by
   * now nothing is joined. `also`: more tickets of the same press, so that one "Undo" takes back all of it. `said`: with more than one session, those
   * that the user was told would be paused. Without it, or when it is another one by now, nothing is joined and no session ends.
   */
  join(ticketId: string, withId: string, leads: string, also?: readonly string[], said?: PauseSaid): Promise<Joined | HalfJoined | Refusal>
  /** What each of these has whose session could be paused. */
  look(ticketIds: readonly string[]): Promise<Worked[]>
  /** The ticket is by itself again, as it was. */
  separate(ticketId: string): Promise<Ticket | Refusal>
  /** Takes back the last join, whose number this is, with all that it has changed. */
  undo(n: number): Promise<JoinUndone | HalfJoined | Refusal>
  /** Types into the session of this ticket what Claude does not know yet of those that are joined to it: a draft, and the user sends it. */
  tell(ticketId: string): Promise<TellResult>
}

export interface JoinDeskDeps {
  store: Pick<TicketStore, 'get' | 'listAll' | 'readEvents' | 'update'>
  isRunning(ticketId: string): boolean
  onTicketChanged(t: Ticket): void
  now(): number
  /** `end`: as "Mark done" ends one. */
  sessions: Pick<SessionManager, 'inTheWay' | 'paste'> & { busy(ticketId: string): readonly Busy[]; end(ticketId: string): void }
  work: WorkDesk
  /** The folders of done ones of them stay, when their removal still waits. Absent in tests that do not need it. */
  keepFolders?(ticketIds: string[]): void
  /** Asks Jira for the description of a ticket that has none, where a token is there. Absent in tests that do not need it. */
  describe?(ticketId: string): Promise<void>
  /** The user has taken these tickets apart. Which of them still stand together says the list: the others are not the same work (src/main/matches/). */
  onApart?(ids: string[]): void
}

const THEN = 'then press “Tell Claude”.'
export const IN_THE_WAY = {
  question: `Claude Code waits for an answer in the terminal. Give it first, ${THEN}`,
  paste: `Something else of the app is still being typed there. Wait a moment, ${THEN}`,
  text: `There may be text in Claude Code's prompt that was not sent. Send it, or press Ctrl+S in the terminal to put it aside, ${THEN}`
}
export const NOT_TYPED: Record<Exclude<CommandOutcome, 'ok'>, string> = {
  'not-running': `Claude Code is not running. Press Resume, ${THEN}`,
  'trust-question': `${PASTE_REFUSED.trustQuestion}, ${THEN}`,
  'not-ready': `${PASTE_REFUSED.notReady}. Wait a moment, ${THEN}`,
  'text-in-prompt': IN_THE_WAY.text
}

export const NOT_READ = `What was written there could not be read. Wait a moment, ${THEN}`
/** So often what is new is read before something is typed. It gets new only by another join in that very moment. */
const MAX_READS = 3
const AGAIN = 'so nothing was joined. Look again, then press Join.'
export const NOT_THERE = 'One of these tickets is not there any more.'
const NOT_ALL = 'A file could not be written, so not all of these were joined.'
export const NOT_WRITTEN = 'A file could not be written.'
const LIST = new Intl.ListFormat('en-GB')
const NOTHING_BACK = 'There is nothing to take back any more. "Separate" does it.'

/** The ticket is joined to nobody. */
export const separated = (t: Ticket): Ticket => withFields(t, {})

/** What a file says of it: these fields, and no other, are ever written here. */
type Fields = Pick<Ticket, 'joinedTo' | 'toldIn'>
const fieldsOf = ({ joinedTo, toldIn }: Ticket): Fields => ({ ...(joinedTo !== undefined && { joinedTo }), ...(toldIn !== undefined && { toldIn }) })
/** Its time stays: nothing has happened in it. */
function withFields(t: Ticket, fields: Fields): Ticket {
  const next = { ...t }
  delete next.joinedTo
  delete next.toldIn
  return { ...next, ...fields }
}

/** Something has come between the list and the write. Its words are the answer. */
class ChangedNow extends Error {}

/** Of each ticket that a join has written: what stood there before, what stands there now, and whether it had been started then. */
type Before = Array<{ id: string; had: Fields; to: string | undefined; wasStarted: boolean }>
interface Last {
  n: number
  lead: Pick<Ticket, 'id' | 'key'>
  /** What is still to be written back. */
  before: Before
  /** The tickets of all the rows that it joined. */
  all: string[]
  /** Those of them that did not stand in the row of the lead before. */
  added: Array<Pick<Ticket, 'id' | 'key'>>
  /** Those whose session it has ended, and when. */
  ended?: Array<Pick<Ticket, 'id' | 'key'> & { at: number }>
  /** It failed, and this is what could not be put back: the user has taken nothing apart. */
  isRest?: true
  /** An "Undo" that failed in part has found that the text for Claude may still stand in the prompt. */
  draftStays?: true
}

export function createJoinDesk(d: JoinDeskDeps): JoinDesk {
  let last: Last | undefined
  let joins = 0

  const isStarted = (t: Ticket): boolean => t.sessionId !== undefined || d.isRunning(t.id)
  async function write(id: string, change: (cur: Ticket) => Ticket): Promise<void> {
    let isNew = false
    const saved = await d.store.update(id, (cur) => {
      const next = change(cur)
      isNew = next !== cur
      return next
    })
    if (isNew) d.onTicketChanged(saved)
  }
  /** Each as it was, unless something else has been done with it since. Gives those that could not be written: one of them keeps none of the others. */
  async function putBack(before: Before): Promise<Before> {
    const rest: Before = []
    for (const x of before)
      await write(x.id, (cur) => (leadIdOf(cur) === x.to && !isUnknownJoin(cur) ? withFields(cur, x.had) : cur)).catch((err: unknown) => {
        console.error(`${x.id} was not put back`, err)
        rest.push(x)
      })
    return rest
  }
  /** What to say of a way back that failed in part. */
  async function halfJoined(why: string, { n, lead, added }: Last): Promise<HalfJoined> {
    const { rowOf } = whereRowsStand(await d.store.listAll())
    const still = added.filter((t) => rowOf.get(t.id) === rowOf.get(lead.id))
    const what = still.length === 0 ? `${lead.key} is not joined to what it was joined to before.` : `${LIST.format(still.map((t) => t.key))} ${still.length === 1 ? 'is' : 'are'} still joined to ${lead.key}.`
    return { refused: `${why} ${what} “Undo” takes that back.`, still: { lead: lead.id, n, ids: still.map((t) => t.id) } }
  }

  /** Whether what was typed since this join may still stand in the prompt of its lead: the session runs, and nothing was sent there after it. */
  async function draftStays({ lead: { id }, before }: Last): Promise<boolean> {
    if (!d.isRunning(id)) return false
    const lead = await d.store.get(id)
    const events = lead ? await d.store.readEvents(id) : []
    for (const x of before) {
      const t = await d.store.get(x.id)
      // With nothing after it in the log it counts as known only while the session runs.
      if (lead && t && toldOf(t)?.at !== toldOf(x.had)?.at && knows(lead, t, events, true) && !knows(lead, t, events, false)) return true
    }
    return false
  }

  const needsHandover = (t: Ticket): boolean => t.sessionId !== undefined
  /**
   * Only in turn, so that two presses do not both find that it was not told. `read`: the handovers, none for one that has nothing to hand over. Whoever is
   * joined since that was read has none there: then nothing is typed yet, and the answer names them.
   */
  async function tellNow(ticketId: string, read: ReadonlyMap<string, Handover | undefined>): Promise<TellResult | { toRead: Ticket[] }> {
    const refused = (reason: string): TellResult => ({ ok: false, reason })
    const row = rowIn(await d.store.listAll(), ticketId)
    if (!row) return refused(NOT_THERE)
    const events = await d.store.readEvents(row.id)
    const unknown = othersIn(row).filter((t) => !knows(row, t, events, d.isRunning(row.id)))
    if (unknown.length === 0) return { ok: true }
    const toRead = unknown.filter((t) => needsHandover(t) && !read.has(t.id))
    if (toRead.length > 0) return { toRead }
    const handovers = new Map([...read].flatMap(([id, its]) => (its ? [[id, its]] : [])))
    if (!d.isRunning(row.id)) return refused(NOT_TYPED['not-running'])
    // Right before the paste, in one go: a question of Claude's can come up at any time.
    const way = d.sessions.inTheWay(row.id)
    if (way !== undefined) return refused(IN_THE_WAY[way])
    const outcome = d.sessions.paste(row.id, joinedMessage(unknown, handovers))
    if (outcome !== 'ok') return refused(NOT_TYPED[outcome])
    const { sessionId } = (await d.store.get(row.id).catch(() => undefined)) ?? row
    const isPart = (t: Ticket): boolean => handovers.get(t.id)?.isPart === true
    for (const t of unknown) {
      if (isPart(t)) continue
      const { id } = t
      // Unless it was separated, or joined to another one, since.
      await write(id, (cur) => (leadIdOf(cur) === leadIdOf(t) ? { ...cur, toldIn: { sessionId, at: d.now() } } : cur)).catch((err: unknown) => console.error(`That Claude was told of ${id} was not noted`, err))
    }
    const unread = unknown.filter(isPart).map((t) => t.key)
    return { ok: true, ...(unread.length > 0 && { unread: `The ${unread.length === 1 ? 'page' : 'pages'} of ${LIST.format(unread)} could not be read, and the text says so. Once you have sent it, press “Tell Claude” to try it again.` }) }
  }

  /** As its file is now: what it says of its branch is noted after each turn. */
  async function handoverOf({ id }: Ticket): Promise<Handover | undefined> {
    try {
      const t = await d.store.get(id)
      return t && (await d.work.handover(t))
    } catch (err) {
      console.error(`The handover of ${id}`, err)
      return UNREAD
    }
  }

  /** What a ticket from Jira says of itself, and what one with a session hands over, is read first, and in nobody's way: that can take seconds. */
  async function tell(ticketId: string): Promise<TellResult> {
    const row = rowIn(await d.store.listAll(), ticketId)
    await Promise.all((row ? othersIn(row) : []).map((t) => (t.source === 'jira' && !t.description ? d.describe?.(t.id).catch(() => undefined) : undefined)))
    const events = row ? await d.store.readEvents(row.id) : []
    let toRead = row ? othersIn(row).filter((t) => needsHandover(t) && !knows(row, t, events, d.isRunning(row.id))) : []
    const read = new Map<string, Handover | undefined>()
    for (let i = 0; i < MAX_READS; i++) {
      await Promise.all(toRead.map(async (t) => void read.set(t.id, await handoverOf(t))))
      const told = await inTurn(() => tellNow(ticketId, read))
      if (!('toRead' in told)) return told
      toRead = told.toRead
    }
    return { ok: false, reason: NOT_READ }
  }

  /** They are joined, and sessions may have ended: whatever fails now, the answer says that, or there would be no "Undo". */
  const tellAfter = (leadId: string): Promise<TellResult> =>
    tell(leadId).catch((err: unknown): TellResult => {
      console.error(`${leadId} was not told`, err)
      return { ok: false, reason: NOT_READ }
    })

  /** Why the session of one of these is not ended now, or undefined. One that is on its way has nothing yet that could be paused. */
  function whyNotEnded(pauses: readonly Ticket[], endsNow: NonNullable<PauseSaid['endsNow']>): string | undefined {
    const unsaid = pauses.flatMap(({ id, key }) => {
      const said = endsNow.flatMap((x) => (x.id === id ? x.busy : []))
      return d.sessions.busy(id).filter((b) => !covers(said, [b])).map((b) => busyWords(key, b))
    })
    return unsaid.length === 0 ? undefined : unsaid.join(' ')
  }

  async function joinNow(ids: readonly string[], leads: string, { pauses: named, endsNow = [] }: PauseSaid): Promise<Joined | HalfJoined | Refusal> {
    const tickets = await d.store.listAll()
    const rows = ids.map((id) => rowIn(tickets, id))
    if (!rows.every((row) => row !== undefined)) return { refused: NOT_THERE }
    if (new Set(rows.map((row) => row.id)).size < rows.length) return { refused: rows.length === 2 ? 'These two are joined already.' : 'Two of these are joined already.' }
    const all = rows.flatMap(partsOf)
    const inDoubt = all.find((t) => t.jiraNew?.isOpen)
    if (inDoubt) return { refused: `Jira may have made an issue for ${inDoubt.key}. Say on its page first whether it is there.` }
    const who = whoLeads(all, d.isRunning, leads)
    if ('refused' in who) return who
    if ('choose' in who) return { refused: `Claude has worked in ${LIST.format(who.choose.map((t) => t.key))}. Pick who goes on, then press Join.` }
    const { lead, pauses } = who
    if (lead.id !== leads) return { refused: `${leadWords(who)} That is new, ${AGAIN}` }

    const unsaid = pauses.filter((t) => !named.includes(t.id))
    if (unsaid.length > 0) return { refused: `${LIST.format(unsaid.map((t) => t.key))} ${unsaid.length === 1 ? 'has a session' : 'have sessions'} of ${unsaid.length === 1 ? 'its' : 'their'} own, ${AGAIN}` }
    const busy = whyNotEnded(pauses, endsNow)
    if (busy !== undefined) return { refused: `${busy} Nothing was joined.` }

    // The press before may have been "Mark done", and the row is open or somebody goes on with it.
    d.keepFolders?.(all.map((t) => t.id))
    const started = new Set(all.filter(isStarted).map((t) => t.id))
    const before: Before = []
    const own = rows.find((row) => partsOf(row).includes(lead))
    const added = rows.filter((row) => row !== own).flatMap(partsOf).map(({ id, key }) => ({ id, key }))
    const join: Omit<Last, 'n'> = { lead: { id: lead.id, key: lead.key }, before, added, all: all.map((t) => t.id) }
    try {
      for (const t of all) {
        const to = t.id === lead.id ? undefined : lead.id
        if (leadIdOf(t) === to) continue
        await write(t.id, (cur) => {
          if (isUnknownJoin(cur)) throw new ChangedNow(JOINED_ELSEHOW(cur.key))
          // Begun since the list was read: its session would be behind the row of another ticket.
          if (to !== undefined && isStarted(cur) && !started.has(cur.id)) throw new ChangedNow(`${cur.key} was started just now, ${AGAIN}`)
          // What its lead was told stays noted: that goes by the conversation, so with another lead it says nothing.
          return withFields(cur, to === undefined ? {} : { ...fieldsOf(cur), joinedTo: to })
        })
        before.push({ id: t.id, had: fieldsOf(t), to, wasStarted: started.has(t.id) })
      }
      // All files are written. From here to the end of the sessions nothing else runs: none ends in whose way something has come since.
      const late = whyNotEnded(pauses, endsNow)
      if (late !== undefined) throw new ChangedNow(`${late} Nothing was joined.`)
    } catch (err) {
      const rest = await putBack(before)
      if (rest.length > 0) {
        last = { ...join, n: ++joins, before: rest, isRest: true }
        return halfJoined(err instanceof ChangedNow ? err.message : NOT_ALL, last)
      }
      if (err instanceof ChangedNow) return { refused: err.message }
      throw err
    }
    const runs = pauses.filter((t) => d.isRunning(t.id))
    for (const t of runs) d.sessions.end(t.id)
    last = { ...join, n: ++joins, ...(runs.length > 0 && { ended: runs.map(({ id, key }) => ({ id, key, at: d.now() })) }) }
    return { lead: lead.id, n: last.n }
  }

  return {
    // In turn with the reports and merges, which go by all files, as this does.
    async join(ticketId, withId, leads, also = [], said = { pauses: [] }) {
      const joined = await inTurn(() => joinNow([ticketId, withId, ...also], leads, said))
      // Without a session there is nothing to tell: its Start gives the texts of all.
      return 'refused' in joined || !d.isRunning(joined.lead) ? joined : { ...joined, told: await tellAfter(joined.lead) }
    },

    look: (ticketIds) => d.work.look(ticketIds),

    separate: (ticketId) =>
      inTurn(async () => {
        const t = await d.store.get(ticketId).catch((err: unknown) => {
          if (!(err instanceof UnreadableFileError)) throw err
          return undefined
        })
        if (!t) return { refused: 'That ticket is not there any more.' }
        if (leadIdOf(t) === undefined) return { refused: `${t.key} is joined to no other ticket.` }
        const row = rowIn(await d.store.listAll(), ticketId)
        await write(ticketId, separated)
        d.onApart?.([...new Set([ticketId, ...(row ? partsOf(row) : []).map((x) => x.id)])])
        return (await d.store.get(ticketId)) ?? t
      }),

    undo: (n) =>
      inTurn(async () => {
        if (last?.n !== n) return { refused: NOTHING_BACK }
        // It was joined before that press, and leads since: a session that has begun in it would be behind the row of another ticket.
        for (const { id, had, to, wasStarted } of last.before) {
          const t = had.joinedTo === undefined ? undefined : await d.store.get(id)
          // Something else was done with it since, so it stays as it is.
          if (t && (leadIdOf(t) !== to || isUnknownJoin(t))) continue
          // One that had a session before that press can have been behind another row with it, but not while it runs.
          if (t && (wasStarted ? d.isRunning(id) : isStarted(t))) return { refused: `${t.key} was started since, so nothing was taken back. "Separate" brings back each of the others.` }
        }
        const isDraft = last.draftStays || (await draftStays(last).catch(() => false))
        const rest = await putBack(last.before)
        if (rest.length > 0) {
          last = { ...last, before: rest, ...(isDraft && { draftStays: true }) }
          return halfJoined(NOT_WRITTEN, last)
        }
        if (!last.isRest) d.onApart?.(last.all)
        // One that was resumed since goes on already. By its log, as a process is there for a moment after its end.
        const isResumed = async ({ id, at }: { id: string; at: number }): Promise<boolean> => (await d.store.readEvents(id).catch(() => [])).some((e) => e.kind === 'session-launched' && e.at >= at)
        const resumed = await Promise.all((last.ended ?? []).map(isResumed))
        const ended = (last.ended ?? []).filter((_, i) => !resumed[i]).map((t) => t.key)
        last = undefined
        return { ok: true as const, ...(isDraft && { draftStays: true as const }), ...(ended.length > 0 && { ended }) }
      }),

    tell
  }
}

export const ticketId = z.string().regex(TICKET_ID_PATTERN).refine((id) => id !== WATCHER_TICKET_ID, 'The watcher is managed by the app')
/** Each row can have some that were joined to it before. */
const MAX_LOOKED = 50
const busy = z.union([z.enum(['starting', 'works', 'asks', 'text', 'side']), z.object({ runs: z.array(z.string().max(100)).max(1000) })])
const pauseSaid = z.object({ pauses: z.array(ticketId).max(MAX_LOOKED), endsNow: z.array(z.object({ id: ticketId, busy: z.array(busy).max(10) })).max(MAX_LOOKED).default([]) })

export function registerJoined({ ipcMain, desk }: { ipcMain: IpcMainLike; desk: JoinDesk }): void {
  ipcMain.handle(IPC.joinedJoin, async (_e, ...args) => desk.join(...z.tuple([ticketId, ticketId, ticketId, z.array(ticketId).max(MAX_ALIKE).default([]), pauseSaid.optional()]).parse(args)))
  ipcMain.handle(IPC.joinedLook, async (_e, ...args) => desk.look(...z.tuple([z.array(ticketId).max(MAX_LOOKED)]).parse(args)))
  ipcMain.handle(IPC.joinedSeparate, async (_e, ...args) => desk.separate(...z.tuple([ticketId]).parse(args)))
  ipcMain.handle(IPC.joinedTell, async (_e, ...args) => desk.tell(...z.tuple([ticketId]).parse(args)))
  ipcMain.handle(IPC.joinedUndo, async (_e, ...args) => desk.undo(...z.tuple([z.number().int()]).parse(args)))
}
