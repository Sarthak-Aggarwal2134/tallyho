// What the messages of a Slack thread do to one ticket: a new one made of them, or one that is there already. Pure. Nothing here
// writes `repoPath`: the allow-list trusts it, so a ticket gets one only when the user picks it at Start.
import { plainParagraphs, stripHidden } from '@shared/sanitize'
import { appOf, isDirectMessage, MESSAGE_TS_PATTERN, messageLink, parseSlackLink, slackTsToMs } from '@shared/slackLink'
import { byRank, canBe, holdsTexts, isLinked, samePlace, slackRefs } from '@shared/sameWork'
import { isBlank, isDirect, isWaiting, latestAsk, latestOf, MAX_MESSAGE_CHARS, mergeMessages, openAsks, openedBy, slackPlain, threadOf } from '@shared/slackThread'
import { isToGroup } from '@shared/slackGroups'
import { sourceTimeFrom } from '@shared/sourceTime'
import { clip as cut } from '@shared/text'
import { TICKET_ID_PATTERN, type SlackMessage, type SlackRef, type Ticket } from '@shared/ticket'
import { keptTags, tickedOff } from '@shared/todo'
import type { InboxItemInput } from '../server/mcpTools'
import type { SlackApps } from './slackApps'

export { latestOf, openedBy }

const TITLE_CHARS = 100
export const DESCRIPTION_CHARS = 4000
const NAME_CHARS = 200

const CONTROL = /[\x00-\x1f\x7f\u0080-\u009f]+/g
export const oneLine = (s: string): string => stripHidden(s).replace(CONTROL, ' ').replace(/\s+/g, ' ').trim()
export const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n)}...` : s)

/** Only https links become a ticket url; anything else from a connector is dropped. */
export function webUrl(raw: string): string | undefined {
  try {
    const u = new URL(raw)
    return u.protocol === 'https:' ? u.href : undefined
  } catch {
    return undefined
  }
}

export const idPart = (s: string): string => s.replace(/[^A-Za-z0-9._-]/g, '_')

/** What a report says once the model's words are set aside: which thread its link names, and its messages, cleaned. */
export interface Report {
  item: InboxItemInput
  thread: ReturnType<typeof threadOf>
  /** The message the link points to, which is always among `messages`; missing without a link, or with a time that cannot be. */
  ts: string | undefined
  /** Empty when nothing says when the text was written. */
  messages: SlackMessage[]
  /** The report brought messages of its own, and not only the one its link points to: the thread was read. */
  read: boolean
}

/** Claude writes of a message that it is not the user's, and the app leaves that out: for the question whether a ticket is another one now they are the same. */
const asCompared = (t: Ticket): string => JSON.stringify(t, (name, value: unknown) => (value === false && (name === 'mine' || name === 'mentionsMe') ? undefined : value))

/**
 * A message as it is kept: its markup, without hidden characters, cut to size. Undefined without a time that can be, as it
 * could not be put in order.
 */
export function cleanMessage(m: SlackMessage, now: number): SlackMessage | undefined {
  if (!canBe(m.ts, now)) return undefined
  const inThread = m.threadTs !== undefined && m.threadTs !== m.ts && MESSAGE_TS_PATTERN.test(m.threadTs)
  return {
    ts: m.ts,
    author: cut(oneLine(m.author), NAME_CHARS),
    text: cut(plainParagraphs(m.text), MAX_MESSAGE_CHARS),
    ...(m.mine !== undefined && { mine: m.mine }),
    ...(m.mentionsMe !== undefined && { mentionsMe: m.mentionsMe }),
    ...(m.groups !== undefined && { groups: m.groups }),
    ...(m.byApp !== undefined && { byApp: m.byApp }),
    ...(inThread && { threadTs: m.threadTs }),
    ...(m.cut && { cut: true as const })
  }
}

/**
 * These messages of a report, with their words and their authors where it left them out (D1): as they are `known`, and for the one it
 * is about, `ts`, as the report says them `beside` its messages. But words that another message has as well are that one's, and its
 * author too. Whether a text is cut goes with it.
 */
export function withWords(messages: SlackMessage[], ts: string | undefined, beside: Pick<SlackMessage, 'author' | 'text'>, known: SlackMessage[]): SlackMessage[] {
  const isOther = messages.some((m) => m.ts !== ts && !isBlank(beside.text) && m.text.trim() === beside.text.trim())
  return messages.map((m) => {
    const said: Array<Pick<SlackMessage, 'author' | 'text' | 'cut'>> = [m, ...known.filter((x) => x.ts === m.ts), ...(m.ts === ts && !isOther ? [beside] : [])]
    const first = (field: 'author' | 'text') => said.find((x) => !isBlank(x[field]))
    const text = first('text')
    const whole: SlackMessage = { ...m, author: first('author')?.author ?? '', text: text?.text ?? '' }
    delete whole.cut
    return text?.cut ? { ...whole, cut: true as const } : whole
  })
}

export type SlackTicket = Ticket & { slack: SlackRef }

const latestTs = (messages: SlackMessage[]): string | undefined => messages.map((m) => m.ts).sort().at(-1)
export const allMine = (messages: SlackMessage[]): boolean => messages.length > 0 && messages.every((m) => m.mine)
/** The messages a ticket has: the saved ones, and the one it was made from. */
export const heldBy = (t: SlackTicket): string[] => [parseSlackLink(t.slack.permalink)?.messageTs ?? '', ...(t.slack.messages ?? []).map((m) => m.ts)]

export const best = (tickets: SlackTicket[]): SlackTicket | undefined => [...tickets].sort(byRank)[0]

/** Where a report belongs: its thread in a channel, or its whole conversation of direct messages, and the tickets of that. */
export interface Place {
  direct: boolean
  channelId?: string
  threadTs?: string
  known: SlackTicket[]
}

/** A ticket as the rules for one thread see it: with an attached one in the place of its own, and the time of that one's ask. */
export function withThread(t: Ticket, slack: SlackRef, now: number): SlackTicket {
  const view: SlackTicket = { ...t, slack }
  const time = sourceTimeFrom(slackTsToMs(latestAsk(slack) ?? ''), 'sent', now)
  if (time) view.sourceTime = time
  else delete view.sourceTime
  return view
}

type App = ReturnType<typeof appOf>
export const titleOf = (author: string, text: string, app: App = 'slack'): string =>
  clip([oneLine(author), slackPlain(text)].filter((s) => s !== '').join(': '), TITLE_CHARS) || (app === 'teams' ? 'Teams message' : 'Slack message')

/** Texts as one, each a paragraph of its own; over the limit without the oldest. */
export function joined(texts: string[]): string {
  const kept = texts.filter((t) => t !== '')
  while (kept.length > 1 && kept.join('\n\n').length > DESCRIPTION_CHARS) kept.shift()
  return cut(kept.join('\n\n'), DESCRIPTION_CHARS)
}

/** The text of a report, which may be longer than what is kept of a message. */
const fullText = (r: Report): string => cut(plainParagraphs(r.item.text), DESCRIPTION_CHARS)

/** A text as a ticket for texts saves it, and knows it again: one paragraph, as empty lines stand between two texts. */
export const savedText = (r: Report): string => fullText(r).replace(/\n\s*\n/g, '\n')

/** The texts of the asks that wait, or else of the latest one: what Claude gets when the ticket is started. */
function askTexts(slack: SlackRef, r: Report): string[] {
  const open = openAsks(slack)
  const asks = open.length > 0 ? open : (slack.messages ?? []).filter((m) => m.ts === latestAsk(slack))
  return asks.map((m) => (m.ts === r.ts && fullText(r).length > m.text.length ? fullText(r) : m.text))
}

/**
 * The link a ticket has after a report, whose messages `s` holds already. It follows the latest ask. A report about a whole
 * conversation of direct messages links to one of them, maybe not that one, so the link of the ask is made: at the ticket's own
 * place, if it has a link. In a thread of a channel the report's own is taken when it is the ask's, or the first one.
 */
function askLink(s: SlackRef, r: Report, direct: boolean, linked: boolean): string {
  const ask = latestAsk({ ...s, ...(!linked && { permalink: '' }) })
  if (ask === undefined) return s.permalink
  const has = linked ? parseSlackLink(s.permalink)?.messageTs : undefined
  if (direct) {
    const message = (s.messages ?? []).find((m) => m.ts === ask)
    const place = linked ? s.permalink : r.item.permalink
    return !message || has === ask || !parseSlackLink(place) ? s.permalink : messageLink(place, ask, message.threadTs)
  }
  // Another way to write the link of the same message is no change.
  const follow = r.ts !== undefined && has !== r.ts && (has === undefined || ask === r.ts)
  return follow ? r.item.permalink : s.permalink
}

const KEY = { slack: /^SLACK-(\d{1,9})$/i, teams: /^TEAMS-(\d{1,9})$/i }
function nextKey(tickets: Ticket[], app: App): string {
  const used = tickets.map((t) => Number(KEY[app].exec(t.key)?.[1] ?? 0))
  return `${app.toUpperCase()}-${1 + Math.max(0, ...used)}`
}

/** From the thread, so that the same one always meets its own file. Folders ignore case on macOS, so ids are compared so too. */
function newId(tickets: Ticket[], slack: SlackRef, now: number): string {
  const taken = new Set(tickets.map((t) => t.id.toLowerCase()))
  const free = (id: string): boolean => TICKET_ID_PATTERN.test(id) && !taken.has(id.toLowerCase())
  const app = appOf(slack)
  let id = `${app}-${idPart(slack.channelId ?? slack.channel)}-${idPart(slack.threadTs)}`.slice(0, 128)
  for (let n = tickets.length; !free(id); n++) id = `${app}-${now}-${n}`
  return id
}

/** `tagged`: of a ticket that is made of another one's messages, those that the user has tagged. */
export function newTicket(tickets: Ticket[], r: Report, place: Place, now: number, tagged?: string[]): Ticket {
  const { item } = r
  const of = { permalink: item.permalink, ...(place.channelId !== undefined && { channelId: place.channelId }) }
  const messages = mergeMessages(undefined, r.messages, of, tagged)
  const app = appOf(of)
  const base: SlackRef = {
    ...(app === 'teams' && { app }),
    channel: cut(oneLine(item.channel), NAME_CHARS),
    author: cut(oneLine(item.author), NAME_CHARS),
    permalink: item.permalink,
    threadTs: place.threadTs ?? item.threadTs,
    ...(place.channelId !== undefined && { channelId: place.channelId }),
    ...(messages.length > 0 && { messages }),
    ...(r.read && { readAt: now }),
    ...(messages.length === 0 && { textAt: now })
  }
  const linked: SlackRef = { ...base, permalink: askLink(base, r, place.direct, false) }
  const slack: SlackRef = { ...linked, ...threadOf(linked), ...leftOutOf(r.messages, linked) }
  const ask = messages.length > 0 ? latestAsk(slack) : undefined
  const others = messages.filter((m) => !m.mine && !m.byApp)
  const shown = messages.find((m) => m.ts === ask) ?? others.find((m) => m.ts === r.ts) ?? others.at(-1) ?? { author: base.author, text: savedText(r) }
  const url = webUrl(slack.permalink)
  const time = sourceTimeFrom(slackTsToMs(ask ?? r.ts ?? ''), 'sent', now)
  return {
    id: newId(tickets, slack, now),
    source: 'slack',
    key: nextKey(tickets, app),
    title: titleOf(shown.author, shown.text, app),
    ...(url !== undefined && { url }),
    description: joined(askTexts(slack, r)) || shown.text,
    permissionMode: 'plan',
    slack: { ...slack, author: shown.author },
    ...(time && { sourceTime: time }),
    createdAt: now,
    updatedAt: now,
    done: false
  }
}

/** The one message a ticket was made from, for a thread that was not read yet: the link has its time, the ticket its text. */
export function firstMessage(t: SlackTicket, now: number): SlackMessage[] {
  const link = parseSlackLink(t.slack.permalink)
  if (!link) return []
  const m = cleanMessage({ ts: link.messageTs, author: t.slack.author, text: t.description ?? '', ...(link.threadTs !== undefined && { threadTs: link.threadTs }) }, now)
  return m ? [isDirectMessage(link.channelId) ? m : { ...m, mentionsMe: true }] : []
}

const MAX_LEFT_OUT = 200
/** The messages that a ticket does not keep, if there were too many. Over the limit the oldest are forgotten: they would be new. */
function leftOutOf(all: SlackMessage[], slack: SlackRef): Pick<SlackRef, 'leftOut'> {
  const kept = new Set((slack.messages ?? []).map((m) => m.ts))
  const leftOut = [...new Set([...(slack.leftOut ?? []), ...all.map((m) => m.ts)])].filter((ts) => !kept.has(ts)).sort()
  return leftOut.length === 0 ? {} : { leftOut: leftOut.slice(-MAX_LEFT_OUT) }
}

/** A ticket as it is marked done. Each of its Slack threads notes the latest message it has: in a channel, that covers the older ones. */
export function markDone(t: Ticket, now: number): Ticket {
  const noted = (ref: SlackRef): SlackRef => {
    const slack = { ...ref }
    const latest = latestOf(slack)
    if (latest === undefined) delete slack.doneUpTo
    else slack.doneUpTo = latest
    delete slack.finished
    return slack
  }
  return { ...tickedOff(t), done: true, updatedAt: now, ...(t.slack && { slack: noted(t.slack) }), ...(t.linked && { linked: t.linked.map(noted) }) }
}

/**
 * A ticket that is open again as the press that had marked it was taken back: a thread that was `finished` in it right `before` that press is so
 * again. Everything else in it waits as after any "Reopen".
 */
export function finishedAs(t: Ticket, before: Ticket): Ticket {
  const its = slackRefs(before).filter((ref) => ref.finished)
  const as = (ref: SlackRef): SlackRef => {
    const doneUpTo = its.find((x) => samePlace(x, ref))?.doneUpTo
    return doneUpTo === undefined ? ref : { ...ref, doneUpTo, finished: true }
  }
  return { ...t, ...(t.slack && { slack: as(t.slack) }), ...(t.linked && { linked: t.linked.map(as) }) }
}

/** A ticket none of whose threads says that it is `finished`. The user's own done marks stay. */
export function withoutFinished(t: Ticket): Ticket {
  const plain = (ref: SlackRef): SlackRef => {
    const slack = { ...ref }
    delete slack.finished
    return slack
  }
  return { ...t, ...(t.slack && { slack: plain(t.slack) }), ...(t.linked && { linked: t.linked.map(plain) }) }
}

/**
 * A ticket as a Jira sync closes it. Opened by hand, it waits for all its unanswered asks again, so what a report left finished goes.
 * One in To do is never closed so, and what the user ticked off there another time says nothing about now.
 */
export const closedBySync = (t: Ticket): Ticket => ({ ...tickedOff(withoutFinished(t)), done: true })

/**
 * Up to where the user has finished a thread that has these `messages`, if the ticket is done. A sync may have closed the ticket of an
 * attached one, and that finishes nothing. One from version 1.1 has it noted at its first change.
 */
const finishedUpTo = (ref: SlackRef, messages: SlackMessage[], isAttached: boolean): string => ref.doneUpTo ?? (isAttached ? undefined : latestTs(messages)) ?? ''

/**
 * Whether the thread that `t` is seen by asks as it is `now`, and did not as it `was`: that is told, and opens a done ticket. Marking
 * done covers all that a ticket of direct messages has, and in a thread of a channel what is older than its latest message then. In
 * an open thread, only an ask counts that is later than those that wait already: the thread was told.
 */
function asksAnew(t: SlackTicket, was: SlackRef, now: SlackRef, direct: boolean, doneUpTo: string): boolean {
  // What is new in a whole conversation that is done has another ticket.
  if (t.done && direct && t.ownThread === undefined) return false
  const before = openAsks(was).map((m) => m.ts)
  // A thread of a direct message with a ticket of its own comes back like one of a channel, but for each ask it did not have.
  const from = direct ? '' : t.done || t.slack.finished ? doneUpTo : (before.at(-1) ?? '')
  return openAsks(now).some((m) => !before.includes(m.ts) && m.ts >= from)
}

/**
 * A ticket that was done, as it `was`, and that a start has opened which came to nothing: done again. Not when an ask came meanwhile
 * that a report would have opened it for: then it is open as after that report, and what the user had finished in its other threads
 * stays finished. Nor when the user has put it in To do.
 */
export function doneAgain(t: Ticket, was: Ticket, now: number): Ticket {
  const asks = (ref: SlackRef): boolean => {
    const isOwn = ref === t.slack
    const its = isOwn ? was.slack : was.linked?.find((x) => samePlace(x, ref))
    // Attached only meanwhile.
    if (!its) return isWaiting({ slack: ref, done: false })
    const messages = its.messages ?? (isOwn ? firstMessage(was as SlackTicket, now) : [])
    return asksAnew(withThread(was, its, now), { ...its, messages }, ref, isDirect(ref), finishedUpTo(its, messages, !isOwn))
  }
  if (slackRefs(t).some(asks)) return openedBy(t, asks)
  return t.todo ? t : { ...t, done: true }
}

export type Change = 'new' | 'asked' | 'updated' | 'none'
export type Result = { ticket: Ticket; change: Change }

/** A ticket that the user has not begun, one that is started, or one seen by a thread that is attached to it (`withThread`). */
export type Stage = 'open' | 'started' | 'attached'

/** What `messages` of a report do to one ticket. Only an open one gets a new title and text. */
export function applyMessages(t: SlackTicket, messages: SlackMessage[], r: Report, place: Place, stage: Stage, now: number): Result {
  if (messages.length === 0) return { ticket: t, change: 'none' }
  const started = stage !== 'open'
  const linked = isLinked(t.slack, now)
  const old = t.slack.messages ?? (holdsTexts(t.slack, now) ? [] : firstMessage(t, now))
  const held = heldBy(t)
  const fresh = messages.filter((m) => !held.includes(m.ts))

  const channel = place.channelId !== undefined && { channelId: place.channelId }
  const merged = (permalink: string): SlackMessage[] => mergeMessages(old, messages, { permalink, ...channel }, keptTags(t))
  const permalink = askLink({ ...t.slack, ...channel, messages: merged(t.slack.permalink) }, r, place.direct, linked)
  // Trimmed for the link that the ticket has from now on, so that the same report again keeps the same messages.
  const slack: SlackRef = { ...t.slack, ...channel, permalink, messages: merged(permalink) }
  Object.assign(slack, threadOf(slack), leftOutOf([...old, ...messages], slack))

  // Version 1.1 did not note when it saved a text: it was when it made the ticket.
  const textAt = t.slack.textAt ?? (holdsTexts(t.slack, now) ? t.createdAt : undefined)
  if (textAt !== undefined) slack.textAt = textAt

  const was: SlackRef = { ...t.slack, ...channel, messages: old, ...(!linked && { permalink: '' }) }
  const [before, ask] = [latestAsk(was), latestAsk(slack)]
  const message = slack.messages?.find((m) => m.ts === ask)
  const later = message !== undefined && (before === undefined || message.ts > before)
  const doneUpTo = finishedUpTo(t.slack, old, stage === 'attached')
  const asked = asksAnew(t, was, slack, place.direct, doneUpTo)
  // The words of an ask that came without them, or only with the beginning of them.
  const isFilled = openAsks(slack).some((m) => !isBlank(m.text) && old.some((x) => x.ts === m.ts && (isBlank(x.text) || (x.cut === true && x.text !== m.text))))

  const time = sourceTimeFrom(slackTsToMs(ask ?? ''), 'sent', now)
  const url = permalink === t.slack.permalink ? undefined : webUrl(permalink)
  const next: Ticket = {
    ...t,
    ...(!started && message && { title: titleOf(message.author, message.text, appOf(slack)) }),
    ...(!started && (later || asked || isFilled) && { description: joined(askTexts(slack, r)) }),
    ...(url !== undefined && { url }),
    slack: { ...slack, ...(message && { author: message.author }) },
    // Set here and not left to the read: that fills in only a time that is missing, so the old ask's would stay.
    ...(time && time.at !== t.sourceTime?.at && { sourceTime: time }),
    done: t.done && !asked
  }
  const same = asCompared(next) === asCompared(t)
  // Read again without anything new is no change either. Only a message of someone else says that a ticket was read.
  const readNow = r.read && !allMine(messages) && (!same || t.slack.readAt === undefined)
  if (same && !readNow) return { ticket: t, change: 'none' }
  const saved: SlackRef = { ...next.slack!, ...(readNow && { readAt: now }), ...(t.done && doneUpTo !== '' && { doneUpTo }) }
  // A name spelled in another way is saved, but does not make the ticket newer. Nor does what an app writes.
  const news = later || asked || fresh.some((m) => !m.byApp && m.ts > (held.toSorted().at(-1) ?? ''))
  // A done one that was there only for a group of the user's comes back to its place for a new tag of it, and nothing tells of that.
  const isBackForGroup = t.done && !asked && stage === 'open' && fresh.some((m) => m.groups && m.ts > doneUpTo) && isToGroup({ ...next, done: false, slack: { ...saved, finished: true } }, now)
  if (asked || isBackForGroup) delete saved.finished
  const changed: Ticket = { ...next, slack: saved, ...(news && { updatedAt: now }) }
  const ticket = t.done && (asked || isBackForGroup) ? openedBy(changed, (ref) => ref === saved) : changed
  // It is shown, so the ticket it went into is gone. When that one can be read again it does not know of this news.
  delete ticket.mergedInto
  return { ticket, change: asked ? 'asked' : 'updated' }
}

/** No message is as old as that: a ticket that is done up to here comes back for whatever a person asks in it. */
const DONE_UP_TO_NOTHING = '0000000000.000000'

/**
 * A ticket with a mark on each message that an app wrote, by what Slack says of it now (slackApps.ts): it was read by an older version,
 * or before the search that says so. And without that of anybody who has turned out to be a person, or the user himself. Undefined
 * when there is nothing to change.
 *
 * What only apps have written, and nobody has begun, goes to Done. That is the app's doing and not the user's, so it finishes no message:
 * what a person asked there opens it again, also when it is older and found late, or was a person's all along.
 */
export function withAppMarks(t: Ticket, apps: Pick<SlackApps, 'appOf' | 'isPerson' | 'isUser'>, isStarted: boolean, now: number): Ticket | undefined {
  let isNew = false
  /** Those that a person wrote after all. */
  const back = new Set<SlackMessage>()
  const looked = (m: SlackMessage, channelId: string | undefined): SlackMessage => {
    if (typeof m.byApp === 'string') {
      const isOwn = apps.isUser(m.byApp)
      if (!isOwn && !apps.isPerson(m.byApp)) return m
      const its: SlackMessage = { ...m, ...(isOwn && { mine: true }) }
      delete its.byApp
      if (!isOwn) back.add(its)
      return its
    }
    const app = m.byApp === undefined && channelId !== undefined ? apps.appOf(channelId, m.ts, m.mine) : undefined
    if (app === undefined) return m
    const its: SlackMessage = { ...m, byApp: app }
    delete its.mine
    return its
  }
  const marked = (ref: SlackRef): SlackRef => {
    const messages = ref.messages ?? (ref === t.slack && !holdsTexts(ref, now) ? firstMessage(t as SlackTicket, now) : [])
    const its = messages.map((m) => looked(m, threadOf(ref)?.channelId ?? ref.channelId))
    if (its.every((m, i) => m === messages[i])) return ref
    isNew = true
    return { ...ref, messages: its }
  }
  const all: Ticket = { ...t, ...(t.slack && { slack: marked(t.slack) }), ...(t.linked && { linked: t.linked.map(marked) }) }
  if (!isNew) return undefined
  // As with a report: one that was asked after the user had finished the thread opens it. What was closed for its apps alone is finished
  // up to nothing, so there each one does.
  const asksBack = (ref: SlackRef): boolean =>
    openAsks(ref).some((m) => back.has(m) && (!all.done || m.ts > finishedUpTo(ref, ref.messages ?? [], ref !== all.slack)))
  const isBack = slackRefs(all).some(asksBack)
  const next: Ticket = { ...(isBack && all.done ? openedBy(all, asksBack) : all), ...(isBack && { updatedAt: now }) }
  const { slack } = next
  if (t.source !== 'slack' || !slack || isStarted) return next
  const others = (slack.messages ?? []).filter((m) => !m.mine)
  const hasMore = next.linked !== undefined || slack.leftOut !== undefined || slack.textAt !== undefined || next.replies !== undefined || next.todo !== undefined
  if (!next.done && !t.mergedInto && !hasMore && others.length > 0 && others.every((m) => m.byApp)) {
    const done = markDone(next, now)
    return { ...done, slack: { ...done.slack!, doneUpTo: DONE_UP_TO_NOTHING } }
  }
  // It may have been called after what the app wrote.
  const ask = slack.messages?.find((m) => m.ts === latestAsk(slack))
  const texts = openAsks(slack).map((m) => m.text)
  if (!ask) return next
  return { ...next, title: titleOf(ask.author, ask.text), ...(texts.length > 0 && { description: joined(texts) }), slack: { ...slack, author: ask.author } }
}

/** The first message of the thread that a message is in, which for one outside any thread is itself. */
export const rootOf = (m: SlackMessage): string => m.threadTs ?? m.ts
