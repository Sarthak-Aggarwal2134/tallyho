// One piece of work is one ticket (section 4a of docs/specs/2026-12-22-real-data-design.md): which ticket a Slack thread belongs
// to, and where a ticket went that was merged into another one. Texts from Slack and Jira are data here: a key counts only when
// it stands as one and a Jira ticket has it. When it is not sure, the app keeps two tickets.
import { plainText } from './sanitize'
import { isDirectMessage, isWholeChat, parseSlackLink, slackTsToMs } from './slackLink'
import { MAX_MESSAGE_CHARS, slackParts, slackPlain, threadOf } from './slackThread'
import { sourceTimeFrom, ticketTime, withSourceFields } from './sourceTime'
import { ROW, TICKET_ID_PATTERN, type SlackMessage, type SlackRef, type Ticket } from './ticket'

/** What a check says about a thread: `InboxItemInput` in main, which the window cannot import. */
export interface SlackReport {
  channel: string
  author: string
  permalink: string
  threadTs: string
  text: string
  messages?: SlackMessage[]
}

/** Every thread or conversation a ticket holds: its own first, then those attached to it. */
export const slackRefs = (t: Pick<Ticket, 'slack' | 'linked'>): SlackRef[] => [...(t.slack ? [t.slack] : []), ...(t.linked ?? [])]

/** Someone else's messages: my own can be in every ticket of a conversation, so they say nothing about where it belongs. */
const othersIn = (ref: SlackRef): string[] => [
  ...(ref.messages?.length ? [] : [parseSlackLink(ref.permalink)?.messageTs ?? '']),
  ...(ref.messages ?? []).filter((m) => !m.mine).map((m) => m.ts)
]

/** Which thread it is, for a notice about it. */
export interface ThreadId {
  channelId: string
  threadTs: string
}

/** Undefined while its channel is not known. */
export function threadIdOf(ref: SlackRef): ThreadId | undefined {
  const thread = threadOf(ref)
  const channelId = thread?.channelId ?? ref.channelId
  return channelId === undefined ? undefined : { channelId, threadTs: thread?.threadTs ?? ref.threadTs.trim() }
}

/** A thread of a channel, or a whole conversation of direct messages: the same words for the same one. */
export const placeOfId = ({ channelId, threadTs }: ThreadId): string => (isDirectMessage(channelId) ? channelId : `${channelId}/${threadTs}`)

/** Undefined while its channel is not known. */
function placeOf(ref: SlackRef): string | undefined {
  const id = threadIdOf(ref)
  return id && placeOfId(id)
}

/** The thread of the ticket that a notice is about. Undefined when the ticket has it no more. */
export const threadWith = (t: Pick<Ticket, 'slack' | 'linked'>, id: ThreadId): SlackRef | undefined => slackRefs(t).find((ref) => placeOf(ref) === placeOfId(id))

/** Whether two tickets are about the same thread or conversation. Without a channel, a message they share says so: a `ts` has six more digits than a second. */
export function samePlace(a: SlackRef, b: SlackRef): boolean {
  const [x, y] = [placeOf(a), placeOf(b)]
  if (x !== undefined && y !== undefined) return x === y
  const held = othersIn(a)
  return othersIn(b).some((ts) => ts !== '' && held.includes(ts))
}

/**
 * The user has done nothing with it yet, not even given it a folder. Only such a ticket may go into another one. A tag for To do is
 * nothing done: it goes along (`takeIn`), and on a hidden ticket it says nothing.
 */
export const isUntouched = (t: Ticket): boolean =>
  [t.sessionId, t.worktreePath, t.branch, t.startMode, t.repoPath, t.setupPendingFor].every((x) => x === undefined)

/**
 * Whether `t` has the thread or conversation of `slack`, and in a channel nothing older than that knows: a copy of a thread in the
 * file of another ticket is not always brought up to date.
 */
function hasThread(t: Ticket, slack: SlackRef): boolean {
  const latest = (ref: SlackRef): string => [...(ref.messages?.map((m) => m.ts) ?? [parseSlackLink(ref.permalink)?.messageTs ?? '']), ...(ref.leftOut ?? [])].sort().at(-1) ?? ''
  const isDirect = isDirectMessage(threadOf(slack)?.channelId ?? slack.channelId ?? '')
  return slackRefs(t).some((ref) => samePlace(ref, slack) && (isDirect || latest(ref) >= latest(slack)))
}

/** Whether what is noted in these files leads from a ticket back to itself. Only damaged ones say so. */
function isInLoop(tickets: ReadonlyMap<string, Ticket>, id: string): boolean {
  const seen = new Set<string>()
  for (let at = tickets.get(id)?.mergedInto; at !== undefined && !seen.has(at); at = tickets.get(at)?.mergedInto) {
    if (at === id) return true
    seen.add(at)
  }
  return false
}

/**
 * The ticket to show for `id`: itself, or the one it was merged into, over any number of steps. It always ends, and it never
 * leads away from a ticket that would be lost: one in a loop, one whose target is gone, one the user works with, or one whose
 * thread the target does not have, or not up to date, is a normal ticket. An older version of the app may have dropped it there.
 */
export function homeOf(tickets: ReadonlyMap<string, Ticket>, id: string): Ticket | undefined {
  const t = tickets.get(id)
  // Every ticket of a loop is shown, so the way ends there: were each looked at for itself, all could be hidden in one another.
  if (t?.mergedInto === undefined || !isUntouched(t) || isInLoop(tickets, id)) return t
  // Not simply the end of the way: a ticket on it that is shown is where it ends, wherever that one went once.
  const home = homeOf(tickets, t.mergedInto)
  return home && (!t.slack || hasThread(home, t.slack)) ? home : t
}

export const byId = (tickets: readonly Ticket[]): Map<string, Ticket> => new Map(tickets.map((t) => [t.id, t]))

/** The tickets without those that went into another one. */
export function visibleTickets<T extends Ticket>(tickets: readonly T[]): T[] {
  const all = byId(tickets)
  return tickets.filter((t) => t.mergedInto === undefined || homeOf(all, t.id) === t)
}

/** The ticket that this one is joined to, as its file says; whether that is there says `whereRowsStand()` in joined.ts. What another version has noted in a form of its own is none. */
export const leadIdOf = ({ id, joinedTo }: Pick<Ticket, 'id' | 'joinedTo'>): string | undefined => (typeof joinedTo === 'string' && joinedTo !== id && TICKET_ID_PATTERN.test(joinedTo) ? joinedTo : undefined)
/** It says that it is joined in a form of another version. Then it has its own row here, and nobody writes over that. */
export const isUnknownJoin = (t: Pick<Ticket, 'id' | 'joinedTo'>): boolean => t.joinedTo !== undefined && leadIdOf(t) === undefined
/**
 * Those that the user has joined, each lead with them. By the files alone, also when a lead cannot be read now: nothing that the app does by
 * itself is to change what one of them is about. It neither merges nor attaches them, and in direct messages they count as begun.
 */
export const joinedIds = (tickets: readonly Ticket[]): Set<string> => new Set(tickets.flatMap((t) => leadIdOf(t) ?? []).concat(tickets.flatMap((t) => (leadIdOf(t) === undefined ? [] : [t.id]))))

/** As people write a key: in capitals, and not as a part of a longer word or number. */
const KEY = /(?<![\p{L}\p{N}-]|[\p{L}\p{N}]_)[A-Z][A-Z0-9_]{1,30}-[1-9]\d{0,9}(?![\p{L}\p{N}]|[-_][\p{L}\p{N}])/gu
/** In a link to an issue the case does not matter. */
const BROWSE = /\/browse\/([A-Za-z][A-Za-z0-9_]{1,30}-[1-9]\d{0,9})(?![\p{L}\p{N}]|[-_][\p{L}\p{N}])/gu

const linkedKeysIn = (texts: readonly string[]): string[] => texts.flatMap((text) => [...text.matchAll(BROWSE)].map((m) => m[1]!.toUpperCase()))

/** What looks like a Jira key in these texts, each once. UTF-8 does too: `keysNamed` tells them apart. */
export function jiraKeysIn(texts: readonly string[]): string[] {
  const found = texts.flatMap((text) => [...text.matchAll(KEY)].map((m) => m[0]))
  return [...new Set([...found, ...linkedKeysIn(texts)])]
}

const projectOf = (key: string): string => key.slice(0, key.lastIndexOf('-'))

/**
 * The Jira keys in these texts, also those of tickets that the user does not have: one in a link, or one of a project that any of
 * the user's Jira tickets is of. "ABC-10, ABC-11 and ABC-12" is a list, and not about ABC-12 because that one is known.
 */
export function keysNamed(texts: readonly string[], jira: readonly Ticket[]): string[] {
  const projects = new Set(jira.map((t) => projectOf(t.key.toUpperCase())))
  const linked = linkedKeysIn(texts)
  return jiraKeysIn(texts).filter((key) => linked.includes(key) || projects.has(projectOf(key)))
}

const MAX_THREAD_KEYS = 3
/**
 * The keys that the messages of these tickets name, of the projects of the user's Jira tickets alone: the newest first, three at most. For
 * the Start window, which offers them: a thread often names another ticket, so none is taken by itself.
 */
export function threadKeys(parts: readonly Pick<Ticket, 'slack' | 'linked'>[], jira: readonly Ticket[]): string[] {
  const projects = new Set(jira.map((t) => projectOf(t.key.toUpperCase())))
  const messages = parts.flatMap(slackRefs).flatMap((ref) => ref.messages ?? []).sort((a, b) => Number(b.ts) - Number(a.ts))
  const keys = messages.flatMap((m) => jiraKeysIn([m.text])).filter((key) => projects.has(projectOf(key)))
  return [...new Set(keys)].slice(0, MAX_THREAD_KEYS)
}

/** Whether a text was cut. One that was cut and then cleaned is a little shorter, and says so; in a short one the … is its author's. */
export const isCut = (text: string): boolean => text.length >= MAX_MESSAGE_CHARS || (text.endsWith('…') && text.length > MAX_MESSAGE_CHARS / 2)
/** A text that was cut may end in the middle of a key. */
export const uncut = (text: string): string => (isCut(text) ? text.replace(/\S+$/, '') : text)
/** In what a conversation says of which Teams cut a text, however short, each "…" may stand in the middle of a word. */
export const wholeWords = (text: string): string => uncut(text.replace(/\S*…/g, ''))

const CROSS_POST_CHARS = 20
/** Without a link nothing says what it is about: "can you take a look at this please?" in two channels may be two asks. */
const CROSS_POST_CHARS_WITHOUT_LINK = 60
const CROSS_POST_MS = 24 * 60 * 60 * 1000

interface Post {
  author: string
  words: string
  at: number
}

/**
 * The message that began a thread, if it can be known again in another channel: someone else's, whole, and long enough to be no
 * "ping". It is one of the thread's messages, or the one the thread was made from.
 */
function firstPost(r: Pick<SlackReport, 'author' | 'permalink' | 'text' | 'messages'>, threadTs: string): Post | undefined {
  const m = r.messages?.find((x) => x.ts === threadTs) ?? (parseSlackLink(r.permalink)?.messageTs === threadTs ? r : undefined)
  if (!m || ('mine' in m && m.mine) || ('cut' in m && m.cut) || isCut(m.text)) return undefined
  if (slackPlain(m.text).length < (/https?:\/\//i.test(m.text) ? CROSS_POST_CHARS : CROSS_POST_CHARS_WITHOUT_LINK)) return undefined
  // With the addresses: "please review this PR" is another ask when it links to another one.
  const words = slackParts(m.text).map((p) => (p.kind === 'link' ? `${p.text} (${p.url})` : p.text))
  return { author: plainText(m.author), words: plainText(words.join('')), at: slackTsToMs(threadTs) ?? 0 }
}

/** Whether a message can have been sent then. One from the future would be the latest ask for good. */
export const canBe = (ts: string | undefined, now: number): boolean => ts !== undefined && sourceTimeFrom(slackTsToMs(ts), 'sent', now) !== undefined

/** A link that names a message with a time. */
export const isLinked = (ref: SlackRef, now: number): boolean => canBe(parseSlackLink(ref.permalink)?.messageTs, now)

/**
 * It holds texts without a time, and none of someone else's messages: a message with a time never enters it, and its texts are
 * never compared with one. The same ask may so have two tickets, but none hides another. It is never attached or merged either.
 */
export const holdsTexts = (ref: SlackRef, now: number): boolean => ref.textAt !== undefined || (!isLinked(ref, now) && !ref.messages?.length)

/** An open ticket before a done one, then the one with the latest message. */
export const byRank = (a: Ticket, b: Ticket): number => Number(a.done) - Number(b.done) || ticketTime(b) - ticketTime(a) || b.createdAt - a.createdAt

/**
 * The ticket that a report of a Slack thread is about, and what says so: its thread; its conversation, for a direct message; the
 * one Jira key it names, when it names no other; or the same message, which its author also posted in another channel within a day. Undefined when it is
 * work of its own. A conversation of direct messages is about many things, so neither a key nor equal words move one; nor a group
 * chat of Teams, which is one thread for good. `joined`: those that the user has joined, when `tickets` are not all there are.
 */
export function sameWork(tickets: readonly Ticket[], item: SlackReport, now = Date.now(), joined: ReadonlySet<string> = joinedIds(tickets)): { ticketId: string; why: 'thread' | 'conversation' | 'jira-key' | 'cross-post' } | undefined {
  const link = parseSlackLink(item.permalink)
  const thread = threadOf(item)
  if (!link || !thread) return undefined
  const { channelId, threadTs } = thread
  const shown = visibleTickets(tickets).sort(byRank)
  const known = shown.flatMap((ticket) => slackRefs(ticket).filter((ref) => !holdsTexts(ref, now)).map((ref) => ({ ticket, ref, its: threadOf(ref) })))
  const direct = isDirectMessage(channelId)
  const here = known.filter(({ ref, its }) => (its?.channelId ?? ref.channelId ?? channelId) === channelId)

  const itsThread = here.find(({ ticket, ref, its }) =>
    direct
      ? ticket.ownThread === threadTs || othersIn(ref).includes(link.messageTs) || ref.leftOut?.includes(link.messageTs)
      : its
        ? its.threadTs === threadTs
        : samePlace(ref, { ...item, channelId })
  )
  if (itsThread) return { ticketId: itsThread.ticket.id, why: 'thread' }
  if (direct) {
    const its = here.find(({ ticket: t, ref }) => ref.channelId !== undefined && !t.done && t.sessionId === undefined && t.ownThread === undefined && !joined.has(t.id))
    return its && { ticketId: its.ticket.id, why: 'conversation' }
  }
  if (isWholeChat(channelId)) return undefined

  const jira = shown.filter((t) => t.source === 'jira')
  const { messages = [] } = item
  const [key, ...others] = keysNamed([item.text, ...messages.map((m) => m.text)].map(messages.some((m) => m.cut) ? wholeWords : uncut), jira)
  const named = others.length === 0 ? jira.find((t) => t.key.toUpperCase() === key) : undefined
  if (named) return { ticketId: named.id, why: 'jira-key' }

  const post = firstPost(item, threadTs)
  const same = known.flatMap(({ ticket, ref, its }) => {
    if (!post || !its || its.channelId === channelId || isDirectMessage(its.channelId)) return []
    // With several keys it is about more than one Jira ticket, wherever its first message was posted too.
    if (others.length > 0 && ticket.source === 'jira') return []
    // A ticket that was not read yet has the text of its message as the description.
    const other = firstPost({ ...ref, text: ref === ticket.slack ? (ticket.description ?? '') : '' }, its.threadTs)
    const isSame = other && other.author === post.author && other.words === post.words && Math.abs(other.at - post.at) < CROSS_POST_MS
    return isSame ? [{ ticket, at: other.at }] : []
  })
  const first = same.sort((a, b) => a.at - b.at)[0]
  return first && { ticketId: first.ticket.id, why: 'cross-post' }
}

/** The thread attached to the ticket that a report is about; undefined for its own. */
export const attachedFor = (t: Ticket, item: SlackReport): SlackRef | undefined => t.linked?.find((ref) => samePlace(ref, item))

/**
 * The ticket with one of its threads in the place of its own, for `slackAbout`, which says who wrote and what: so a thread that is
 * attached to a Jira ticket has its words. Only to be shown, never saved.
 */
export function asThread(t: Ticket, slack: SlackRef): Ticket {
  // The title, the description and the time are of the ticket itself, such as Jira's. The time of the thread is in its link.
  const shown: Ticket = { ...t, source: 'slack', title: '', slack }
  delete shown[ROW]
  delete shown.description
  delete shown.sourceTime
  return withSourceFields(shown)
}
