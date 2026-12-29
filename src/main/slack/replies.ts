// An answer in Slack, on the user's click and never otherwise. Before anything goes out the ticket gets a mark, so that whatever ends
// the app then, the next start knows that it may have gone through. Nothing is ever tried again by itself.
import { isDirectMessage, messageLink } from '@shared/slackLink'
import { partsOf } from '@shared/joined'
import { slackRefs } from '@shared/sameWork'
import { blocksAt, evenText, isPlaceIn, latestIn, markAt, textProblem, withMark, withoutMark, type ReplyMark, type ReplyOnWay, type ReplyOver, type ReplyPlace, type ReplyRequest, type ReplyResult, type ReplyWay } from '@shared/slackReply'
import type { SlackRef, Ticket } from '@shared/ticket'
import { OFFLINE } from '../jira/jiraMoves'
import { rowIn } from '../joined/rowBook'
import type { InboxItemInput } from '../server/mcpTools'
import type { TicketStore } from '../store/ticketStore'
import type { ReplyCalls } from './replyCall'

export interface ReplyService {
  /** What the button says. Starts nothing. */
  way(): Promise<ReplyWay>
  /** Only the window's click calls this (tests/replyCallers.test.ts). `ticketId`: the ticket that has the conversation, or one that is joined with it. */
  sendReply(ticketId: string, r: ReplyRequest): Promise<ReplyResult>
  /** The user has looked in Slack, or has read that a draft waits: the marks at that place go. Sends nothing. */
  forget(place: ReplyPlace): Promise<void>
  /** Whether an answer is on its way now. */
  isSending(): boolean
  /** Those that are, for a window that begins now, and the `n` of the last one that is over. */
  going(): { all: ReplyOnWay[]; n: number }
  stop(): void
}

export interface ReplyServiceDeps {
  store: Pick<TicketStore, 'get' | 'listAll' | 'update'>
  calls: ReplyCalls
  isOnline(): boolean
  now(): number
  onTicketChanged(ticket: Ticket): void
  /** For every window: the page of the ticket can go into another one while an answer is on its way. */
  onGoing?(all: ReplyOnWay[]): void
  onOver?(over: ReplyOver): void
  /** Puts a message of the user's into the tickets of its thread, the way of every report (`addFound` of the tool handlers). */
  addOwn(item: InboxItemInput): Promise<unknown>
}

export const BUSY = 'Another answer is still on its way.'
export const MOVED = 'This conversation has changed. Look where your answer goes now.'
export const UNSURE = 'It may have gone through. Look in Slack.'
const NOT_SAVED = 'The app could not save the ticket, so nothing went to Slack.'

/** A message as Slack gives it: these three signs are written out there. */
const asSlack = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function createReplies(d: ReplyServiceDeps): ReplyService {
  /** Tickets and conversations with an answer on its way. */
  const busy = new Set<string>()
  const onWay = new Set<ReplyOnWay>()
  /** How many are over. */
  let n = 0
  /** Conversations whose marks are being taken away. An answer that began meanwhile would lose its own. */
  const forgetting = new Map<string, Promise<void>>()
  const heldBy = ({ channelId, threadTs }: ReplyPlace): string => (isDirectMessage(channelId) ? channelId : `${channelId}/${threadTs}`)
  const refAt = (t: Ticket, place: ReplyPlace): SlackRef | undefined => slackRefs(t).find((ref) => isPlaceIn(ref, place, ref === t.slack ? t.ownThread : undefined))

  async function write(id: string, change: (t: Ticket) => Ticket): Promise<Ticket> {
    const saved = await d.store.update(id, change)
    d.onTicketChanged(saved)
    return saved
  }

  /** The message is in Slack. That it is not in the ticket yet is no failure of it: the next check brings it. */
  async function addMessage(ref: SlackRef, place: ReplyPlace, text: string, ts: string): Promise<void> {
    const { threadTs } = place
    const message = { ts, author: '', text: asSlack(text), mine: true, ...(threadTs !== undefined && { threadTs }) }
    await d.addOwn({ channel: ref.channel, author: '', permalink: messageLink(ref.permalink, ts, threadTs), threadTs: threadTs ?? ts, text: message.text, messages: [message] })
  }

  async function sendOnce(namedId: string, { place, text, how }: ReplyRequest): Promise<ReplyResult> {
    const problem = textProblem(text)
    if (problem !== undefined) return { ok: false, reason: problem }
    const tickets = await d.store.listAll()
    const named = tickets.find((t) => t.id === namedId)
    const row = named && rowIn(tickets, namedId)
    // Of tickets that are joined the one that has the conversation.
    const ticket = named && named.mergedInto === undefined ? [named, ...(row ? partsOf(row) : [])].find((t) => refAt(t, place)) : undefined
    if (!ticket) return { ok: false, reason: MOVED }
    const ticketId = ticket.id
    // Of any ticket: two can have the same direct messages.
    if (blocksAt(tickets, place)) return { ok: false, reason: UNSURE, isUnsure: true }
    const way = await d.calls.way()
    if (!way.ok) return way
    if (way.how !== how) return { ok: false, reason: 'The button says something else now. Look at it, and press it again.', how: way.how }
    if (!d.isOnline()) return { ok: false, reason: OFFLINE }

    let ref: SlackRef | undefined
    let mark: ReplyMark | undefined
    let before: ReplyMark | undefined
    try {
      await write(ticketId, (cur) => {
        // Of the ticket as it is by now.
        ref = cur.mergedInto === undefined ? refAt(cur, place) : undefined
        if (!ref) throw new Error(MOVED)
        before = markAt([cur], place)
        mark = { ...place, at: d.now(), after: latestIn(ref), how, text, isOpen: true }
        return withMark(cur, mark)
      })
    } catch (e) {
      return { ok: false, reason: e instanceof Error && e.message === MOVED ? MOVED : NOT_SAVED }
    }
    const at = ref!
    const { after } = mark!
    /** Of the mark alone nothing is said when it cannot be written: then it stays, and asks the user to look. */
    const settle = (next?: ReplyMark): Promise<Ticket | undefined> => write(ticketId, (cur) => (next ? withMark(cur, next) : withoutMark(cur, place))).catch(() => undefined)

    const end = await d.calls.call({ how, place, text, after })
    switch (end.is) {
      case 'not-sent': {
        const saved = await settle(before)
        return { ok: false, reason: end.reason, ...(end.how && { how: end.how }), ...(saved && { ticket: saved }) }
      }
      case 'unsure': {
        const saved = await d.store.get(ticketId).catch(() => undefined)
        return { ok: false, reason: `${UNSURE} ${end.reason}`, isUnsure: true, ...(saved && { ticket: saved }) }
      }
      case 'drafted': {
        const drafted = { ...mark! }
        delete drafted.isOpen
        return { ok: true, how, ticket: (await settle(drafted)) ?? ticket }
      }
      case 'sent': {
        // First the message, then the mark: when the app ends in between, the message says what came of the mark.
        await addMessage(at, place, text, end.ts).catch((e: unknown) => console.error('The answer is in Slack, and was not put into its ticket', e))
        return { ok: true, how, ticket: (await settle()) ?? ticket }
      }
    }
  }

  async function takeAway(place: ReplyPlace): Promise<void> {
    for (const t of await d.store.listAll()) if (markAt([{ ...t, slack: undefined, linked: undefined }], place)) await write(t.id, (cur) => withoutMark(cur, place))
  }

  return {
    way: () => d.calls.way(),

    async sendReply(ticketId, r) {
      // A copy: what is on its way is what was there at the click. From here on, in the mark, the call and the ticket, the text is this one.
      const request: ReplyRequest = { place: { ...r.place }, text: evenText(r.text), how: r.how }
      const held = [ticketId, heldBy(request.place)]
      if (held.some((x) => busy.has(x) || forgetting.has(x))) return { ok: false, reason: BUSY }
      held.forEach((x) => busy.add(x))
      const { place, how, text } = request
      const its: ReplyOnWay = { place, how }
      onWay.add(its)
      d.onGoing?.([...onWay])
      let result: ReplyResult
      try {
        result = await sendOnce(ticketId, request)
      } catch {
        // Before the mark nothing was sent. After it, it stands, and says so.
        const isMarked = await d.store.listAll().then((all) => blocksAt(all, place) !== undefined, () => true)
        result = isMarked ? { ok: false, reason: UNSURE, isUnsure: true } : { ok: false, reason: 'Nothing was sent. Try again.' }
      } finally {
        held.forEach((x) => busy.delete(x))
        onWay.delete(its)
      }
      // What came of it first: a field that may be written in again is without the text that has arrived.
      d.onOver?.({ n: ++n, place, text, isSent: result.ok, ...(!result.ok && !result.isUnsure && { reason: result.reason }) })
      d.onGoing?.([...onWay])
      return result
    },

    async forget(place) {
      const held = heldBy(place)
      if (busy.has(held)) throw new Error(BUSY)
      // Two at once, that of a check and that of a click, are one.
      const its = forgetting.get(held) ?? takeAway(place).finally(() => forgetting.delete(held))
      forgetting.set(held, its)
      await its
    },

    isSending: () => busy.size > 0,
    going: () => ({ all: [...onWay], n }),
    stop: () => d.calls.stop()
  }
}
