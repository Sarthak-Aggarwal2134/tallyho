// A ticket with a note to oneself in Slack, on the user's click and never otherwise. The ticket is there first, with a mark that says a
// note is on its way: whatever ends the app then, nobody loses what he wrote, and the next start does not send it again.
import { noteProblem, noteText, type NoteMark, type NoteRequest, type NoteResult } from '@shared/newTicket'
import type { ReplyWay } from '@shared/slackReply'
import type { Ticket } from '@shared/ticket'
import { OFFLINE } from '../jira/jiraMoves'
import type { MakeTicket } from '../store/newTicket'
import type { TicketStore } from '../store/ticketStore'
import type { NoteCalls } from './replyCall'

export interface NoteService {
  /** What the button says. Starts nothing. */
  way(): Promise<ReplyWay>
  /** Slack was picked in the dialog: the app asks the connector who the user is, if it does not know. It sends nothing. */
  prepare(): Promise<ReplyWay>
  /** Only the window's click calls this (tests/newTicketCallers.test.ts). */
  createWithNote(r: NoteRequest): Promise<NoteResult>
  /** The user has read what became of the note. */
  read(ticketId: string): Promise<Ticket>
  /** A ticket whose note is on its way: the window is not to hear of it before that is over. */
  isMaking(ticketId: string): boolean
  /** Whether a note is on its way now. */
  isSending(): boolean
  /** The app is being closed. */
  stop(): void
}

export interface NotesDeps {
  store: Pick<TicketStore, 'update' | 'remove'>
  makeTicket: MakeTicket
  calls: NoteCalls
  isOnline(): boolean
  now(): number
  onTicketChanged(ticket: Ticket): void
}

export const NOTE_BUSY = 'Another note is still on its way.'

export function createNotes(d: NotesDeps): NoteService {
  let isSending = false
  let isStopped = false
  const making = new Set<string>()

  async function createOnce({ title, key, description, todo, how }: NoteRequest): Promise<NoteResult> {
    const problem = noteProblem(title, description)
    if (problem !== undefined) return { ok: false, reason: problem }
    const way = await d.calls.way()
    if (!way.ok) return way
    if (way.how !== how) return { ok: false, reason: 'The button says something else now. Look at it, and press it again.', how: way.how }
    if (!d.isOnline()) return { ok: false, reason: OFFLINE }
    const text = noteText(title, description)
    const mark: NoteMark = { at: d.now(), how, text, isOpen: true }
    let ticket: Ticket
    try {
      ticket = await d.makeTicket({ title, ...(key !== undefined && { key }), ...(description !== undefined && { description }), ...(todo && { todo: true }) }, { note: mark }, (made) => making.add(made.id))
    } catch {
      return { ok: false, reason: 'The app could not save the ticket, so nothing went to Slack.' }
    }
    const tell = (t: Ticket): NoteResult => (making.delete(t.id), d.onTicketChanged(t), { ok: true, ticket: t })
    const end = await d.calls.note({ how, text })
    // An unclear end leaves the mark as it is: open.
    if (end.is === 'unsure') return tell(ticket)
    // Nothing went, by no word of Slack's, so the next press may do it: with this ticket left there would be two then. When the app is
    // closed the dialog is gone too, and what was typed is nowhere but in the ticket.
    if (end.is === 'not-sent' && !end.isRefused && !isStopped && (await d.store.remove(ticket.id, (t) => t.note?.isOpen === true && t.updatedAt === ticket.updatedAt).catch(() => false))) {
      making.delete(ticket.id)
      return { ok: false, reason: end.reason, ...(end.how && { how: end.how }) }
    }
    const next: NoteMark = { at: mark.at, how, text, ...(end.is === 'not-sent' ? { failed: isStopped && !end.isRefused ? 'The app was closed before anything went there.' : end.reason } : { channelId: end.channelId, ...(end.url !== undefined && { url: end.url }) }) }
    // When it cannot be written the mark stays open, and asks the user to look.
    const saved = await d.store.update(ticket.id, (cur) => ({ ...cur, note: next })).catch(() => undefined)
    return tell(saved ?? ticket)
  }

  return {
    way: () => d.calls.way(),

    async prepare() {
      const problem = d.isOnline() ? await d.calls.learnSelf() : { reason: OFFLINE }
      return problem ? { ok: false, reason: problem.reason } : d.calls.way()
    },

    async createWithNote(r) {
      if (isSending) return { ok: false, reason: NOTE_BUSY }
      isSending = true
      try {
        // A copy: what goes out is what was there at the click.
        return await createOnce({ ...r })
      } finally {
        isSending = false
      }
    },

    async read(ticketId) {
      const saved = await d.store.update(ticketId, (cur) => (cur.note ? { ...cur, note: { ...cur.note, isRead: true } } : cur))
      d.onTicketChanged(saved)
      return saved
    },

    isMaking: (ticketId) => making.has(ticketId),
    isSending: () => isSending,
    stop: () => void (isStopped = true)
  }
}
