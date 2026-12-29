// An answer in Slack that the user writes in the app: where it goes, what stands beside it, and what a check has seen of it. Fixed
// rules over the saved messages, the same for the window, which shows them, and for main, which asks them again before anything is sent.
import { appOf, CHANNEL_ID_PATTERN, isDirectMessage, MESSAGE_TS_PATTERN, parseSlackLink, slackTsToMs } from './slackLink'
import { slackRefs } from './sameWork'
import { latestAsk, slackPlain, threadIn, waitingAsks } from './slackThread'
import { shorten } from './text'
import type { SlackMessage, SlackRef, Ticket } from './ticket'

/** Sent at once, or put into Slack as a draft, which the user sends there. */
export type ReplyHow = 'send' | 'draft'

/** A conversation, and the first message of the thread in it. Without one the message stands in the conversation itself. */
export interface ReplyPlace {
  channelId: string
  threadTs?: string
}

/** What a ticket remembers of an answer, written before anything is sent. A confirmed one leaves none: its message is in the thread. */
export interface ReplyMark extends ReplyPlace {
  /** When the user clicked. */
  at: number
  /** The latest message that the thread had then: what a check brings of the answer is later. */
  after: string
  how: ReplyHow
  text: string
  /** Nobody saw its end: it may have gone through. Without this it is a draft that Slack has confirmed. */
  isOpen?: true
}

export interface ReplyRequest {
  place: ReplyPlace
  text: string
  /** What the button said when it was pressed. */
  how: ReplyHow
}
export type ReplyWay = { ok: true; how: ReplyHow } | { ok: false; reason: string }
/**
 * `ticket` is as it was saved. `how` of a failure: nothing was sent, and from now on the button says this. `isUnsure`: it may have gone
 * through.
 */
export type ReplyResult = { ok: true; how: ReplyHow; ticket: Ticket } | { ok: false; reason: string; how?: ReplyHow; isUnsure?: true; ticket?: Ticket }

/** One that is on its way, for every window that has its field. */
export interface ReplyOnWay {
  place: ReplyPlace
  how: ReplyHow
}
/** What came of one. `text`: as it was sent (`evenText()`). Without `isSent` the text stays where it is; `reason` is not there when the ticket says what to do. */
export interface ReplyOver {
  /** Counts up. */
  n: number
  place: ReplyPlace
  text: string
  isSent: boolean
  reason?: string
}

export const MAX_REPLY_CHARS = 4000

/** A channel, a group or direct messages. Never a person's id, for which Slack would choose the conversation. */
const CONVERSATION = /^[CDG]/
export const isConversationId = (id: string): boolean => CHANNEL_ID_PATTERN.test(id) && CONVERSATION.test(id)

/** `ownThread`: of a ticket that is about one thread of direct messages alone. */
export function replyPlaceOf(s: SlackRef, ownThread?: string): ReplyPlace | undefined {
  const link = parseSlackLink(s.permalink)
  if (!link || appOf(s) !== 'slack' || !isConversationId(link.channelId) || (s.channelId !== undefined && s.channelId !== link.channelId)) return undefined
  const { channelId } = link
  const messages = s.messages ?? []
  if (isDirectMessage(channelId)) {
    if (ownThread !== undefined) return { channelId, threadTs: ownThread }
    const ask = waitingAsks(s).toSorted((a, b) => (a.ts < b.ts ? -1 : 1)).at(-1) ?? messages.find((m) => m.ts === latestAsk(s))
    const threadTs = ask ? threadIn(ask) : link.threadTs === link.messageTs ? undefined : link.threadTs
    // No reply is older than the message that its thread began with.
    if (threadTs !== undefined && threadTs > (ask?.ts ?? link.messageTs)) return undefined
    return { channelId, ...(threadTs !== undefined && { threadTs }) }
  }
  const threadTs = link.threadTs ?? link.messageTs
  const isOther = messages.some((m) => m.ts < threadTs || (threadIn(m) !== undefined && threadIn(m) !== threadTs))
  // A link without a thread may be that of a reply all the same: a model wrote it. Once the thread was read, its first message is there.
  const isSure = link.threadTs !== undefined || (s.readAt !== undefined && messages.some((m) => m.ts === threadTs))
  return isSure && !isOther ? { channelId, threadTs } : undefined
}

export const isSamePlace = (a: ReplyPlace, b: ReplyPlace): boolean => a.channelId === b.channelId && a.threadTs === b.threadTs

/**
 * All places that an answer for this thread can go to. In direct messages the user chooses: the conversation itself comes first, then its
 * threads, that with the latest message before the others. Everywhere else there is one.
 */
export function placesIn(s: SlackRef, ownThread?: string): ReplyPlace[] {
  const now = replyPlaceOf(s, ownThread)
  if (!now) return []
  const { channelId } = now
  if (!isDirectMessage(channelId) || ownThread !== undefined) return [now]
  const threads = new Map<string, string[]>(now.threadTs === undefined ? [] : [[now.threadTs, []]])
  for (const m of s.messages ?? []) {
    const thread = threadIn(m)
    if (thread !== undefined) threads.set(thread, [...(threads.get(thread) ?? []), m.ts])
  }
  // No reply is older than the message that its thread began with: such a thread is none.
  const real = [...threads].filter(([thread, replies]) => MESSAGE_TS_PATTERN.test(thread) && replies.every((ts) => ts > thread))
  const latest = ([thread, replies]: [string, string[]]): string => [thread, ...replies].sort().at(-1)!
  return [{ channelId }, ...real.sort((a, b) => (latest(a) < latest(b) ? 1 : -1)).map(([threadTs]) => ({ channelId, threadTs }))]
}

/**
 * Whether an answer can go to `place` for this thread. In direct messages the user may have begun to write when another message was the
 * latest, or chosen another thread: he goes on where the line above says, as long as that is a place there.
 */
export const isPlaceIn = (s: SlackRef, place: ReplyPlace, ownThread?: string): boolean => placesIn(s, ownThread).some((p) => isSamePlace(p, place))

/** Where the latest question stands that came after `since` and that an answer to `place` does not go to. */
export function askedElsewhere(s: SlackRef, place: ReplyPlace, since: string, ownThread?: string): ReplyPlace | undefined {
  // The message that his thread began with stands outside it, and is what he answers.
  const asks = waitingAsks(s).filter((m) => m.ts > since && m.ts !== place.threadTs).toSorted((a, b) => (a.ts < b.ts ? 1 : -1))
  const places = placesIn(s, ownThread)
  return asks.map((m) => places.find((p) => p.threadTs === threadIn(m))).find((p) => p !== undefined && !isSamePlace(p, place))
}

const NAME_CHARS = 40
const RIGHT_TO_LEFT = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/
/** The first words of a message, in quotes that it cannot close, and that do not turn what stands after them. Empty when there are none. */
function firstWords(m: SlackMessage | undefined): string {
  const words = shorten(slackPlain(m?.text ?? '').replace(/["“”„]/g, "'"), NAME_CHARS)
  return !VISIBLE.test(words) ? '' : RIGHT_TO_LEFT.test(words) ? `"\u2068${words}\u2069"` : `"${words}"`
}
const atTime = (ts: string): string => new Date(slackTsToMs(ts) ?? 0).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit' })

/**
 * What each of these places is called, by its first message, so that the user knows which thread he answers: no two have the same name.
 * The words are other people's, and only ever text. In a channel the thread needs no name, unless the field does not stand under it (`isApart`).
 */
export function placeNames(s: SlackRef, places: readonly ReplyPlace[], isApart = false): string[] {
  const messages = (s.messages ?? []).toSorted((a, b) => (a.ts < b.ts ? -1 : 1))
  const names = places.map(({ channelId, threadTs }) => {
    if (!isDirectMessage(channelId) && !isApart) return 'the thread'
    if (threadTs === undefined) return places.length > 1 ? 'the conversation itself' : 'your direct messages'
    const first = firstWords(messages.find((m) => m.ts === threadTs))
    if (first !== '') return `the thread ${first}`
    const reply = messages.filter((m) => threadIn(m) === threadTs).map(firstWords).find((words) => words !== '')
    return reply === undefined ? 'a thread' : `the thread with ${reply}`
  })
  return names.map((name, i) => (names.filter((n) => n === name).length > 1 || name === 'a thread' ? `${name} of ${atTime(places[i]!.threadTs!)}` : name))
}

/** The line above the field: before the name of the place, the name, and after it. `where`: "#support", or whose the direct messages are (`slackAbout`). */
export function whereWords({ channelId, threadTs }: ReplyPlace, where: string, name: string): [string, string, string] {
  if (!isDirectMessage(channelId)) return ['Answer in ', name, ` in ${where}, as you`]
  if (where !== 'Direct message') return ['Answer in ', name, ` with ${where}, as you`]
  return threadTs === undefined ? ['Answer in ', name.replace('your', 'these'), ', as you'] : ['Answer in ', name, ' in these direct messages, as you']
}

/** What the user has typed is kept under this: a thread can go from one ticket to another. */
export const textKey = ({ channelId, threadTs }: ReplyPlace): string => (threadTs === undefined ? channelId : `${channelId}/${threadTs}`)

/** Spaces of an odd width, all but the plain one. */
const ODD_SPACE = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g
/**
 * The text as it goes out, and as the ticket keeps it. A model copies a text sign by sign, and these it does not (measured, see
 * docs/architecture/slack-replies.md): an accent that stands on its own is put onto its letter, an odd space becomes a plain one.
 */
export const evenText = (typed: string): string => typed.normalize('NFC').replace(ODD_SPACE, ' ').replace(/\r\n/g, '\n')

/** Something that leaves a mark on the screen. */
const VISIBLE = /[^\s\p{Default_Ignorable_Code_Point}\u2800]/u
/** Why this text does not go, for the user. `text`: as it would go out (`evenText`). */
export function textProblem(text: string): string | undefined {
  if (!VISIBLE.test(text)) return 'Write something first.'
  return text.length > MAX_REPLY_CHARS ? `${text.length.toLocaleString('en-US')} characters. Slack takes ${MAX_REPLY_CHARS.toLocaleString('en-US')} at most.` : undefined
}

/** The words in a text that tell everybody in a channel, each once. */
export const callsOut = (text: string): string[] => [...new Set([...text.matchAll(/(?<![\p{L}\p{N}_.@])(?:@|<!)(channel|here|everyone)(?![\p{L}\p{N}_])/giu)].map((m) => `@${m[1]!.toLowerCase()}`))]

/** The latest message that a thread has. */
export const latestIn = (s: SlackRef): string => (s.messages ?? []).map((m) => m.ts).sort().at(-1) ?? parseSlackLink(s.permalink)?.messageTs ?? ''
/** How many messages of others came after `ts`. */
export const newSince = (s: SlackRef, ts: string): number => (s.messages ?? []).filter((m) => !m.mine && m.ts > ts).length

/** The letters and digits alone: Slack writes the marks of a text in its own way. A text without any is compared as it is. */
function wordsOf(raw: string): string {
  const text = slackPlain(raw).normalize('NFC')
  return text.replace(/[^\p{L}\p{M}\p{N}]/gu, '').toLowerCase() || text.replace(/\s/g, '')
}
/** Whether a message that Slack gives back has these words. */
export const isSameText = (a: string, b: string): boolean => wordsOf(a) === wordsOf(b)
/** The Mac's clock and Slack's are not the same. */
export const CLOCKS_MS = 30_000

/** Whether a check has seen what came of an answer in this thread or conversation. A draft may have been changed before it was sent. */
export function isSeen(mark: ReplyMark, s: SlackRef): boolean {
  const link = parseSlackLink(s.permalink)
  const channelId = link?.channelId ?? s.channelId
  if (channelId !== mark.channelId) return false
  const direct = isDirectMessage(channelId)
  if (!direct && (link?.threadTs ?? link?.messageTs) !== mark.threadTs) return false
  const later = (s.messages ?? []).filter((m) => m.mine && m.ts > mark.after && (slackTsToMs(m.ts) ?? 0) >= mark.at - CLOCKS_MS && (!direct || threadIn(m) === mark.threadTs))
  return mark.isOpen ? later.some((m) => isSameText(m.text, mark.text)) : later.length > 0
}

/** Whether a mark is about this place: of direct messages it is about all of the conversation. */
export const isMarkOf = (mark: ReplyMark, place: ReplyPlace): boolean => mark.channelId === place.channelId && (isDirectMessage(mark.channelId) || mark.threadTs === place.threadTs)
/** The latest mark at a place, of whatever ticket, a hidden one too, that no check has seen the end of. */
export function markAt(tickets: readonly Ticket[], place: ReplyPlace): ReplyMark | undefined {
  const marks = tickets.flatMap((t) => t.replies ?? []).filter((m) => isMarkOf(m, place))
  const open = marks.filter((m) => !tickets.some((t) => slackRefs(t).some((ref) => isSeen(m, ref))))
  return open.toSorted((a, b) => Number(b.isOpen ?? false) - Number(a.isOpen ?? false) || b.at - a.at)[0]
}
/** One that may have gone through. Until the user has said what is in Slack, or a check has seen it, nothing else goes there. */
export function blocksAt(tickets: readonly Ticket[], place: ReplyPlace): ReplyMark | undefined {
  const mark = markAt(tickets, place)
  return mark?.isOpen ? mark : undefined
}

/** A ticket without its marks at a place. */
export function withoutMark(t: Ticket, place: ReplyPlace): Ticket {
  const replies = (t.replies ?? []).filter((m) => !isMarkOf(m, place))
  const next = { ...t, replies }
  if (replies.length === 0) delete (next as Ticket).replies
  return next
}
export const withMark = (t: Ticket, mark: ReplyMark): Ticket => ({ ...t, replies: [...(withoutMark(t, mark).replies ?? []), mark] })

export const isPlace = (p: ReplyPlace): boolean => isConversationId(p.channelId) && (p.threadTs === undefined ? isDirectMessage(p.channelId) : MESSAGE_TS_PATTERN.test(p.threadTs))
