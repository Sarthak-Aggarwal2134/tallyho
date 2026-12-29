// What an opened ticket shows of Slack: its threads, each as a conversation, with all of its messages in the order they are read.
// What a message says, who it asks and which thread it is in is decided in slackThread.ts; here is only where each one stands.
// All of it is untrusted text.
import { ownAppName, type AppName } from './appName'
import { othersIn } from './joined'
import { asThread, isCut } from './sameWork'
import { stripHidden } from './sanitize'
import { MESSAGE_TS_PATTERN, messageLink, parseSlackLink, slackTsToMs } from './slackLink'
import { isDirect, isWaiting, latestAsk, MAX_DESCRIPTION_CHARS, MAX_MESSAGE_CHARS, nameOf, openAsks, savedText, slackAbout, slackBody, slackTexts, threadIn, threadOf as threadOfLink, waitingAsks, type SlackPart } from './slackThread'
import type { SlackMessage, SlackRef, Ticket } from './ticket'

export interface SlackEntry {
  /** One of its kind in the conversation. */
  id: string
  /** Who wrote it. Absent when it is the user's own, or when nobody knows. */
  author?: string
  mine: boolean
  /** In milliseconds. Absent when nothing says it. */
  at?: number
  /** When the app saved a text without a time. */
  savedAt?: number
  parts: SlackPart[]
  /** Only the beginning of the message was saved, or Teams gave no more of it. `url` opens the message, where that is known. */
  cut?: { url?: string }
  /**
   * The text as the app saved it, with Slack's own marks. Saving it is not letter for letter (`cleanMessage()` in main): see
   * docs/architecture/window.md for what it changes.
   */
  raw: string
  /** The latest ask that waits for the user. */
  asked: boolean
  /** The ids of the user's Slack groups that it tags, where it does not tag the user. */
  groups?: string[]
  /** Who and when are said above it: not again for what the same person writes within a few minutes. */
  head: boolean
  /** What begins with it: a day, or the older ones of the texts without a time. */
  begins?: 'day' | 'untimed'
  /** A reply in a thread of a direct message whose first message is not saved: it stands at its own time. */
  inThread?: true
  /** What was written in the thread that this message of a direct message began. */
  replies: SlackEntry[]
  /** The first message of its thread, at the one place where that thread of a direct message can be given a ticket of its own. */
  splits?: string
}

export interface SlackConversation {
  entries: SlackEntry[]
  /** How many messages there are, those in threads too. */
  count: number
  /** No check has read the whole thread yet, and one that may would: only of one in a channel, and only while the ticket is open. */
  partial: boolean
}

/** The newest of the texts that stand only in the description. */
const FIRST_TEXT = 'text-0'

const FEW_MINUTES_MS = 5 * 60_000

const isSameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString()

/** By who wrote them, never by the name that is shown: two that nobody signed may be of two people. */
const isSamePerson = (a: SlackMessage, b: SlackMessage): boolean =>
  (a.mine === true) === (b.mine === true) && (a.mine === true || (a.author.trim() !== '' && a.author === b.author))

interface Place {
  /** The thread's own link, from which that of each of its messages is made. */
  permalink: string | undefined
  ask: SlackMessage | undefined
  /** The thread that a message of a direct message is a reply in. */
  threadOf(m: SlackMessage): string | undefined
  /** The replies that stand under a message. */
  repliesTo(m: SlackMessage): SlackMessage[]
  /** The thread that begins with `m`, or that `m` is the first saved reply of, when it can leave the ticket. */
  splitsAt(m: SlackMessage): string | undefined
}

/** A message of the thread that `permalink` leads to, whose text was cut. */
function cutOf({ ts, text, threadTs, cut }: SlackMessage, permalink: string | undefined): { url?: string } | undefined {
  if (!cut && !isCut(text)) return undefined
  const isKnown = permalink !== undefined && parseSlackLink(permalink) !== undefined && MESSAGE_TS_PATTERN.test(ts)
  return { ...(isKnown && { url: messageLink(permalink, ts, threadTs === ts ? undefined : threadTs) }) }
}

/**
 * Whether a text of the description was cut. It may be far longer than a message, so `isCut()` alone would not do: only one that says
 * so with its "…", or that is as long as what a message or a description is cut at.
 */
const isTextCut = (text: string): boolean => isCut(text) && (text.endsWith('…') || text.length === MAX_MESSAGE_CHARS || text.length >= MAX_DESCRIPTION_CHARS)

/** The entries of `messages`, which stand one below the other. `under` is the message they are replies to. */
function entriesOf(messages: SlackMessage[], place: Place, under?: SlackMessage): SlackEntry[] {
  const entries: SlackEntry[] = []
  messages.forEach((m, i) => {
    const before = messages[i - 1]
    const last = entries.at(-1)
    const at = slackTsToMs(m.ts)
    const dayAbove = before ? last?.at : under && slackTsToMs(under.ts)
    const newDay = at !== undefined && (dayAbove === undefined || !isSameDay(dayAbove, at))
    const goesOn =
      before !== undefined &&
      last !== undefined &&
      isSamePerson(before, m) &&
      (at ?? Infinity) - (last.at ?? 0) <= FEW_MINUTES_MS &&
      !newDay &&
      m !== place.ask &&
      !last.asked &&
      last.replies.length === 0 &&
      place.threadOf(before) === place.threadOf(m)
    const author = m.mine ? '' : nameOf(m.author)
    const splits = under ? undefined : place.splitsAt(m)
    const cut = cutOf(m, place.permalink)
    entries.push({
      id: m.ts,
      ...(author !== '' && { author }),
      mine: m.mine === true,
      ...(m.groups && !m.mine && !m.mentionsMe && { groups: m.groups }),
      ...(at !== undefined && { at }),
      parts: slackBody(savedText(m)),
      ...(cut && { cut }),
      raw: stripHidden(m.text),
      asked: m === place.ask,
      head: !goesOn,
      ...(newDay && { begins: 'day' as const }),
      ...(!under && place.threadOf(m) !== undefined && { inThread: true as const }),
      replies: under ? [] : entriesOf(place.repliesTo(m), place, m),
      ...(splits !== undefined && { splits })
    })
  })
  return entries
}

/**
 * What stands only in the ticket's description, the newest first: the one message of a thread that was not read yet, whose time
 * its link says, or the texts without a time.
 */
function textEntries(t: Ticket, asked: boolean): SlackEntry[] {
  const savedAt = t.slack?.textAt
  const at = savedAt === undefined ? t.sourceTime?.at : undefined
  // A thread that was not read yet has its one text from the message that its link leads to. Texts saved since have no such link.
  const link = savedAt === undefined ? t.slack?.permalink : undefined
  const url = link !== undefined && parseSlackLink(link) ? link : undefined
  return slackTexts(t).map(({ raw, author: saved }, i) => {
    const author = nameOf(saved)
    return {
      id: i === 0 ? FIRST_TEXT : `text-${i}`,
      ...(author !== '' && { author }),
      mine: false,
      ...(at !== undefined && { at, begins: 'day' as const }),
      ...(savedAt !== undefined && { savedAt }),
      parts: slackBody(raw),
      ...(isTextCut(raw) && { cut: { ...(i === 0 && url !== undefined && { url }) } }),
      raw: stripHidden(raw),
      asked: asked && i === 0,
      head: i === 0,
      ...(i === 1 && { begins: 'untimed' as const }),
      replies: []
    }
  })
}

/** The conversation of a ticket from Slack. None of its messages is ever left out. */
export function slackConversation(t: Ticket): SlackConversation {
  const { slack } = t
  const saved = (slack?.messages ?? []).toSorted((a, b) => (a.ts < b.ts ? -1 : 1))
  // Its own thread: the ticket also waits for a thread that is attached to it.
  const waits = slack !== undefined && isWaiting({ slack, done: t.done })
  const ask = slack && waits ? openAsks({ ...slack, messages: saved }).at(-1) : undefined
  const direct = slack !== undefined && isDirect(slack)

  // In a channel all of a ticket is one thread. In a direct message a reply stands under the message that began its thread,
  // and only under one that is no reply itself: a report could say so of two of each other.
  const threadOf = (m: SlackMessage): string | undefined => (direct ? threadIn(m) : undefined)
  const starts = new Set(saved.filter((m) => threadOf(m) === undefined).map((m) => m.ts))
  const isUnder = (m: SlackMessage): boolean => starts.has(threadOf(m) ?? '')
  const replies = saved.filter(isUnder)
  const repliesTo = (m: SlackMessage): SlackMessage[] => replies.filter((r) => threadOf(r) === m.ts)
  // As main's `splitOff` has it: a second ticket comes of it only when someone else wrote in the thread, and outside it too.
  const canLeave = (thread: string): boolean =>
    direct && t.ownThread === undefined && slack.textAt === undefined && [true, false].every((inside) => saved.some((m) => !m.mine && ((m.threadTs ?? m.ts) === thread) === inside))
  const splitsAt = (m: SlackMessage): string | undefined => {
    const thread = threadOf(m) ?? m.ts
    const begins = threadOf(m) === undefined ? repliesTo(m).length > 0 : saved.find((x) => threadOf(x) === thread) === m
    return begins && canLeave(thread) ? thread : undefined
  }
  const place: Place = { permalink: slack?.permalink, ask, threadOf, repliesTo, splitsAt }
  const stand = (messages: SlackMessage[]): SlackEntry[] => entriesOf(messages.filter((m) => !isUnder(m)), place)

  // Without a saved message of someone else, what the ticket is about is in its description too.
  const textAt = slack?.textAt ?? t.sourceTime?.at
  const hasTexts = slack?.textAt !== undefined || saved.every((m) => m.mine)
  const isLater = (m: SlackMessage): boolean => (slackTsToMs(m.ts) ?? 0) > (textAt ?? Infinity)
  // With messages of the user's alone, and neither a description nor an ask that waits, there is no other to show.
  const isOther = saved.length === 0 || (t.description ?? '').trim() !== '' || (waits && !ask)
  const texts = hasTexts && isOther ? textEntries(t, waits && !ask) : []
  // The texts were written before the app saved them, so what the user wrote after that stands below them.
  const entries = hasTexts ? [...stand(saved.filter((m) => !isLater(m))), ...texts, ...stand(saved.filter(isLater))] : stand(saved)

  const wasRead = saved.length > 0 && slack?.readAt !== undefined
  // As `heldThreads` in main has it: no check reads what is finished.
  const isOver = t.done || (slack?.finished === true && !waits)
  return { entries, count: saved.length + texts.length, partial: slack !== undefined && threadOfLink(slack) !== undefined && !direct && !isOver && !wasRead }
}

export interface ShownThread {
  /** One of its kind on the page. */
  key: string
  /** The ticket that has it, when that is joined to the one of the page: whatever is done with the thread is done with that one. */
  of?: Ticket
  /** The ticket as `slackConversation` and `slackAbout` read this thread of it. */
  ticket: Ticket
  /** The attached thread as it is saved. Absent for the own one of the ticket that has it. */
  ref?: SlackRef
  waits: boolean
  /** The ts of its latest open ask. */
  lastAsk?: string
}

/**
 * The threads of a ticket to read: its own, when it is from Slack, those attached to it (section 4a of the design), and all that the tickets have
 * which are joined to it, each as that ticket has it. One that
 * waits for the user comes first, as long as nobody reads them (`keepPlaces`). The view, the search, and what main opens all go by
 * this list.
 */
export function slackThreads(t: Ticket): ShownThread[] {
  const joined = othersIn(t).flatMap((of) => threadsIn(of).map((x) => ({ ...x, key: `${of.id} ${x.key}`, of })))
  return [...threadsIn(t), ...joined].sort((a, b) => Number(b.waits) - Number(a.waits))
}
function threadsIn(t: Ticket): ShownThread[] {
  return [
    ...(t.source === 'slack' ? [{ key: 'own', ticket: t }] : []),
    ...(t.linked ?? []).map((ref) => ({ key: `${ref.channelId}/${ref.threadTs}`, ticket: asThread(t, ref), ref }))
  ].map((x) => {
    const waits = isWaiting({ slack: x.ticket.slack, done: t.done })
    return { ...x, waits, lastAsk: waits ? openAsks(x.ticket.slack!).at(-1)?.ts : undefined }
  })
}

/**
 * The keys of the threads in the order they stand in while someone has them open: each stays where it was, also one that has left,
 * so that nobody presses the button of another. `stood` is that order so far. A new one comes at the end, or in front when it waits
 * and nobody has begun to read.
 */
export function keepPlaces(stood: readonly string[], threads: readonly ShownThread[], isRead: boolean): string[] {
  const added = threads.filter((x) => !stood.includes(x.key))
  const inFront = added.filter((x) => x.waits && !isRead)
  const atTheEnd = added.filter((x) => !inFront.includes(x))
  return [...inFront.map((x) => x.key), ...stood, ...atTheEnd.map((x) => x.key)]
}

export interface CardThread {
  key: string
  app: AppName
  /** "#payments", or whose a direct message is. */
  where: string
  direct: boolean
  messages: SlackEntry[]
}

/**
 * What the card on a ticket's row shows of Slack, each message whole: those that wait on the user and those in To do, thread by
 * thread. A ticket from Slack that has neither shows the one it is about (`slackAbout`). They are entries of the conversation, so
 * main opens their links too.
 */
export function cardMessages(t: Ticket): CardThread[] {
  const tagged = t.todo?.messages ?? []
  const threads = slackThreads(t).map(({ key, ticket, waits }) => {
    const { slack } = ticket
    const all = slackConversation(ticket).entries.flatMap((e) => [e, ...e.replies]).sort((a, b) => (a.at ?? 0) - (b.at ?? 0))
    const ids = new Set([...(slack && waits ? waitingAsks(slack).map((m) => m.ts) : []), ...tagged])
    const wanted = all.filter((e) => ids.has(e.id))
    // One that waits without a saved message that asks has it in its description.
    return { key, ticket, all, messages: wanted.length > 0 || !waits ? wanted : all.filter((e) => e.asked) }
  })
  const [own] = threads.filter((x) => x.key === 'own')
  if (own && threads.every((x) => x.messages.length === 0)) {
    const ask = own.ticket.slack && latestAsk(own.ticket.slack)
    const others = own.all.filter((e) => !e.mine)
    own.messages = [own.all.find((e) => e.id === ask) ?? own.all.find((e) => e.id === FIRST_TEXT) ?? others.at(-1) ?? own.all.at(-1)].filter((e) => e !== undefined)
  }
  return threads.flatMap(({ key, ticket, messages }) => {
    const about = slackAbout(ticket)
    return about && messages.length > 0 ? [{ key, app: ownAppName(ticket), where: about.where, direct: about.direct, messages }] : []
  })
}

/** Every address that is a link in what the app shows of the ticket. Main opens these, so it asks the same rule as the view. */
export function slackLinks(t: Ticket): string[] {
  const all = slackThreads(t).flatMap((x) => slackConversation(x.ticket).entries).flatMap((e) => [e, ...e.replies])
  return all.flatMap((e) => e.parts).flatMap((p) => (p.kind === 'link' ? [p.url] : []))
}
