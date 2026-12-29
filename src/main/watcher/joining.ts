// One ticket goes into another, and a thread gets a ticket of its own (section 4a of the design). Pure: the callers save.
import { withFolderOf } from '@shared/folders'
import { isDirectMessage, isWholeChat, parseSlackLink } from '@shared/slackLink'
import { byId, holdsTexts, homeOf, isCut, isUnknownJoin, isUntouched, joinedIds, leadIdOf, samePlace, sameWork, slackRefs, visibleTickets, type SlackReport } from '@shared/sameWork'
import { isBlank, isWaiting, openAsks, threadOf, waitingAsks } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { joinTodo, keptTags, splitMarks, withMarks, withTag } from '@shared/todo'
import { allMine, applyMessages, firstMessage, heldBy, joined, latestOf, newTicket, openedBy, type Place, type Report, rootOf, type SlackTicket, type Stage, withoutFinished, withThread } from './slackTicket'

const never = (): boolean => false

/** What `splitOff` throws when it cannot be done, however often it is tried. The message is for the user. */
export class SplitRefusal extends Error {}

/**
 * The ticket that the user made of the thread `ref` ("Show as its own ticket"), other than `id`. Another ticket of that thread, such
 * as one whose file was damaged then, goes there or nowhere: anywhere else it would undo the split.
 */
export const splitOffAs = (tickets: Ticket[], id: string, ref: SlackRef): Ticket | undefined =>
  tickets.find((t) => t.id !== id && t.ownTicket && t.ownThread === undefined && t.slack && samePlace(t.slack, ref))

/**
 * The ticket that `t`, which is there already, turned out to be a part of: the one that the user made of its thread, the one that
 * its thread is attached to, or the one Jira ticket that it names by now. The same words in another channel count only for a new
 * thread. Undefined when it stays on its own, as one does that the user has joined to another ticket, or another one to it.
 */
export function belongsTo(tickets: Ticket[], t: Ticket, now: number, isRunning: (ticketId: string) => boolean = never): string | undefined {
  const joined = joinedIds(tickets)
  if (!mayLeave(t, now, isRunning) || joined.has(t.id)) return undefined
  const own = splitOffAs(tickets, t.id, t.slack)
  if (own) return own.done ? undefined : own.id
  // Another ticket of the same thread, which version 1.1 may have made, says nothing about where this one belongs.
  const others = visibleTickets(tickets).filter((x) => x.id !== t.id && !(x.slack && samePlace(x.slack, t.slack)))
  const found = sameWork(others, reportOf(t, now), now, joined)
  const into = others.find((x) => x.id === found?.ticketId)
  const isThere = into?.linked?.some((ref) => samePlace(ref, t.slack))
  return found?.why === 'jira-key' || (found?.why === 'thread' && isThere) ? into?.id : undefined
}

/** Whether a ticket may go into another one. Never one the user has begun, finished, split off or joined to another, nor one that holds texts without a link. */
const mayLeave = (t: Ticket, now: number, isRunning: (id: string) => boolean): t is SlackTicket =>
  t.source === 'slack' && t.slack !== undefined && !t.done && !t.ownTicket && leadIdOf(t) === undefined && isUntouched(t) && !isRunning(t.id) && !holdsTexts(t.slack, now)

/** What `sameWork` is asked about a ticket that is there already: all its messages, those of attached threads too, may name a key. */
export function reportOf(t: SlackTicket, now: number): SlackReport {
  const { channel, author, permalink, threadTs, messages = firstMessage(t, now) } = t.slack
  return { channel, author, permalink, threadTs, text: t.description ?? '', messages: [...messages, ...(t.linked ?? []).flatMap((ref) => ref.messages ?? [])] }
}

/** `ref`, whose messages are known, joins the thread or conversation that `t` holds. */
function joinThread(t: SlackTicket, ref: SlackRef, stage: Stage, now: number): SlackTicket {
  const messages = ref.messages ?? []
  const { channel, author, permalink, threadTs } = ref
  const r: Report = { item: { channel, author, permalink, threadTs, text: '' }, thread: threadOf(ref), ts: parseSlackLink(permalink)?.messageTs, messages, read: false }
  const channelId = r.thread?.channelId ?? ref.channelId ?? threadOf(t.slack)?.channelId ?? t.slack.channelId
  const place: Place = { direct: isDirectMessage(channelId ?? ''), ...(channelId !== undefined && { channelId }), known: [] }
  const leftOut = [...(t.slack.leftOut ?? []), ...(ref.leftOut ?? [])]
  const { ticket } = applyMessages({ ...t, slack: { ...t.slack, ...(leftOut.length > 0 && { leftOut }) } }, messages, r, place, stage, now)
  const readAt = Math.max(t.slack.readAt ?? 0, ref.readAt ?? 0)
  return { ...ticket, slack: { ...ticket.slack!, ...(readAt > 0 && { readAt }) } }
}

/** Whether `whole` begins with `text`, which ends in "…" when a report was cut. */
const begins = (whole: string, text: string): boolean => whole.startsWith(isCut(text) ? text.replace(/\s*…$/, '') : text)

/**
 * The asks of a ticket that two were merged into, for Claude. A message is kept up to 2,000 characters, and a ticket of one
 * message has the rest of it.
 */
function joinedTexts(slack: SlackRef, from: Ticket[]): string {
  const whole = from.filter((t) => (t.slack?.messages?.length ?? 1) === 1).map((t) => t.description ?? '')
  const longest = (text: string): string => (isCut(text) ? (whole.find((w) => begins(w, text)) ?? text) : text)
  return joined(openAsks(slack).map((m) => longest(m.text)))
}

/**
 * `t` with `ref`, which is its own thread or conversation, joined to it. Only one that the user has not begun is named after what it
 * has by now, and has all that waits for Claude. `from`: the tickets that may have more of a text than is kept.
 */
function withMore(t: SlackTicket, ref: SlackRef, started: boolean, from: Ticket[], now: number): SlackTicket {
  const next = joinThread(t, ref, started ? 'started' : 'open', now)
  const description = started ? '' : joinedTexts(next.slack, from)
  return { ...next, ...(description !== '' && { description }) }
}

/** `next`, which is `t` with more messages or tags: a done one is open again when these `open` it, for the threads that `ask`. */
function openIfNeeded(t: Ticket, next: Ticket, opens: boolean, ask: (ref: SlackRef) => boolean, updatedAt: number): Ticket {
  const taken: Ticket = { ...(t.done && opens ? openedBy(next, ask) : next), done: t.done && !opens, updatedAt }
  // It is shown, so the one it went into once is gone. Were that still noted, what it takes in would be looked for there.
  delete taken.mergedInto
  return taken
}

/**
 * `into` once the threads of `from` are in it: with its own, when they are the same thread or conversation, or else attached to
 * it. It waits exactly when one of the two did, and a done one that waits is open again. What the user has tagged in `from` is
 * tagged in it too, and opens a done one as well: it would be seen nowhere else. So does the folder that they chose for `from`, when
 * `into` has none that is there (`isFolderThere`). Undefined when the two must stay apart:
 * when `from` may not leave, when it would wait differently, or when `from` asks something that a ticket the user has started
 * would not show. `from` itself is not changed: the caller notes in it where it went.
 */
export function takeIn(into: Ticket, from: Ticket, now: number, isRunning: (ticketId: string) => boolean = never, isFolderThere?: (folder: string) => boolean): Ticket | undefined {
  if (into.id === from.id || !mayLeave(from, now, isRunning)) return undefined
  if (into.slack && holdsTexts(into.slack, now)) return undefined
  const started = !isUntouched(into) || isRunning(into.id)
  const waits = isWaiting(from)
  const opens = into.done && (waits || from.todo !== undefined)
  // From the start, as over 30 messages the tagged ones are kept.
  let next = withFolderOf(withTag(into, joinTodo(into.todo, from.todo)), from, isFolderThere)
  // With another thread in it the next press is about more than what the last one took out.
  delete next.takenOut
  for (const ref of [{ ...from.slack, messages: from.slack.messages ?? firstMessage(from, now) }, ...(from.linked ?? [])]) {
    const at = (next.linked ?? []).findIndex((x) => samePlace(x, ref))
    if (next.slack && samePlace(next.slack, ref)) {
      const held = heldBy(next as SlackTicket)
      if (next.ownThread !== undefined || (started && openAsks(ref).some((m) => !held.includes(m.ts)))) return undefined
      next = withMore(next as SlackTicket, ref, started, [next, from], now)
    } else if (at >= 0) {
      const { slack } = joinThread(withThread(next, next.linked![at]!, now), ref, 'attached', now)
      next = { ...next, linked: next.linked!.with(at, slack) }
    } else {
      const thread = threadOf(ref)
      if (!thread || isWholeChat(thread.channelId)) return undefined
      const its: SlackRef = { ...ref, ...thread }
      // It was open, so a done mark from before says nothing, unless it still counts.
      if (!its.finished) delete its.doneUpTo
      next = { ...next, linked: [...(next.linked ?? []), its] }
    }
  }
  const ask = slackRefs(from).filter((slack) => isWaiting({ slack, done: false }))
  const taken = openIfNeeded(into, next, opens, (ref) => ask.some((x) => samePlace(x, ref)), Math.max(into.updatedAt, from.updatedAt))
  return isWaiting(taken) === (isWaiting(into) || waits) ? taken : undefined
}

/**
 * A ticket made of a thread that another ticket has. `text`: that of the message its link points to, when more is known than is
 * kept. `tagged`: messages that are kept, as they are in the other one.
 */
function ticketFor(tickets: Ticket[], ref: SlackRef, now: number, tagged: string[], text = ''): SlackTicket {
  const { channel, author, permalink, threadTs, messages = [] } = ref
  const thread = threadOf(ref)
  const channelId = thread?.channelId ?? ref.channelId
  const r: Report = { item: { channel, author, permalink, threadTs, text }, thread, ts: parseSlackLink(permalink)?.messageTs, messages, read: false }
  const made = newTicket(tickets, r, { direct: isDirectMessage(channelId ?? ''), ...(channelId !== undefined && { channelId }), ...thread, known: [] }, now, tagged)
  return { ...made, slack: { ...ref, ...made.slack! } }
}

/** The ticket of a thread that another one has: the one it had before, if any, with what is known of the thread now. */
function ticketOf(tickets: Ticket[], ref: SlackRef, before: Ticket | undefined, now: number, tagged: string[], text?: string): SlackTicket {
  const { title, description = '', url, slack, sourceTime, ...made } = ticketFor(tickets, ref, now, tagged, text)
  // It may have more of its text than is kept of a message.
  const whole = before?.description && begins(before.description, description) ? before.description : description
  return { ...(before ?? made), title, description: whole, slack, ...(url !== undefined && { url }), ...(sourceTime && { sourceTime }), updatedAt: now }
}

/**
 * `own`, the ticket that the user has made of a thread before, with all that another one has of it too. `its`: that, as the ticket it
 * would be without this one. An ask that waits there waits here, unless the user has finished it here; one that was finished there
 * does not begin to. A started one takes them in as it does a report: its row and its conversation say what waits. What is tagged
 * there is tagged here too, and opens a done one as well, though not for what was finished. `own` itself when there is nothing new,
 * neither a message nor a tag: so it is for what this returns too, or the other one would never give the thread up. Throws a
 * `SplitRefusal` when one ticket cannot keep all of it.
 */
function withThatOf(own: SlackTicket, its: SlackTicket, started: boolean, now: number): Ticket {
  const { messages: had = [], leftOut = [] } = own.slack
  const isIn = (list: SlackMessage[], { ts }: SlackMessage): boolean => list.some((m) => m.ts === ts)
  const asks = (t: SlackTicket): SlackMessage[] => (t.done ? [] : waitingAsks(t.slack))
  // Up to where the user has finished this thread. A done ticket is finished with all it ever had, what it has left out too.
  const upTo = own.done ? [own.slack.doneUpTo ?? latestOf(own.slack) ?? '', ...leftOut].sort().at(-1)! : (own.slack.doneUpTo ?? '')
  // An ask that is open here and does not wait is finished, and so is one that was left out, up to there.
  const isFinished = (m: SlackMessage): boolean => isIn(openAsks(own.slack), m) || (leftOut.includes(m.ts) && m.ts <= upTo)
  const waiting = [...asks(own), ...asks(its).filter((m) => !isFinished(m))]
  const due = openAsks({ ...own.slack, messages: [...had, ...(its.slack.messages ?? [])] }).filter((m) => isIn(waiting, m))
  // What this one has left out is not new to it, but for an ask that waits and what is tagged.
  const more = (its.slack.messages ?? []).filter((m) => !leftOut.includes(m.ts) || isIn(due, m) || its.todo?.messages?.includes(m.ts))
  const opens = own.done && (due.length > 0 || its.todo !== undefined)
  const marked = withMarksOf(own, its)
  // Once it is open, nothing else says that what it has left out was finished.
  const noted = opens && upTo !== '' ? { ...marked, slack: { ...marked.slack, doneUpTo: upTo } } : marked
  // Words or a name that it has a message without are new to it too: they would go with the other one.
  const isSaid = (m: SlackMessage): boolean => (['text', 'author'] as const).every((field) => isBlank(m[field]) || had.some((x) => x.ts === m.ts && !isBlank(x[field])))
  const hasAll = more.every((m) => isIn(isIn(due, m) ? asks(own) : had, m) && isSaid(m))
  if (hasAll) return opens ? openIfNeeded(own, noted, true, never, now) : noted

  // As an open one, so that it is said here alone what opens it.
  const next = withMore({ ...noted, done: false }, { ...its.slack, messages: more }, started, [own, its], now)
  const slack = { ...next.slack }
  if (![...had, ...more].every((m) => isIn(slack.messages ?? [], m))) throw new SplitRefusal(`This thread has more messages than one ticket keeps. A part of it is in ${own.key}.`)
  const open = openAsks(slack).at(-1)
  if (due.length > 0) delete slack.finished
  else if (open) {
    slack.doneUpTo = [open.ts, slack.doneUpTo ?? ''].sort().at(-1)!
    if (!own.done) slack.finished = true
  }
  return openIfNeeded(own, { ...next, slack }, opens, (ref) => due.length > 0 && ref === slack, now)
}

/**
 * `own` with what is tagged in `its`. One that is done, and stays so, only notes what was ticked off there. `own` itself when it has
 * all that. When a tag is only in one of the two, nobody knows whether the user took it off in the other: it stays.
 */
function withMarksOf(own: SlackTicket, its: Ticket): SlackTicket {
  const isNew = (has: Ticket['todo'], tags: Ticket['todo']): boolean => tags?.messages?.some((ts) => !has?.messages?.includes(ts)) === true
  if (its.todo) return own.done || isNew(own.todo, its.todo) ? withMarks(own, { todo: joinTodo(own.todo, its.todo) }) : own
  return own.done && isNew(own.ticked, its.ticked) ? withMarks(own, { ticked: joinTodo(own.ticked, its.ticked) }) : own
}

/**
 * A ticket as it is hidden, once `into` has its thread. It does not say what was finished: only the other one's file knows whether
 * the user has opened that again, and if this one has to be shown after all, it asks rather once too often. What was tagged in it
 * stays noted for that day too.
 */
export function hiddenAs(t: Ticket, into: string, now: number): Ticket {
  return { ...withoutFinished(t), mergedInto: into, updatedAt: Math.max(now, t.updatedAt) }
}

/**
 * The hidden ticket of a thread that is attached to `host`, new or brought up to date. It has in a file of its own what the host
 * has of the thread, so the thread is there as a ticket when the host's file is damaged, or when an older version drops what it
 * does not know. Undefined when it says the same already. A ticket of that thread that is shown does not stand in for it: it may
 * be done, or know less. Only the one that the user gave the thread does: the host still has it when a split was cut off. It points straight to `host`: a hidden ticket on the way there may have an older copy of the thread, and
 * would stand before it. `item`: the report that brought the thread, which may have more of a text than is kept.
 */
export function hiddenFor(tickets: Ticket[], host: Ticket, ref: SlackRef, now: number, item?: SlackReport): Ticket | undefined {
  if (tickets.some((t) => t.ownTicket && t.slack && samePlace(t.slack, ref))) return undefined
  const all = byId(tickets)
  const isHidden = (t: Ticket): boolean => t.id !== host.id && homeOf(all, t.id) !== t
  const [before] = tickets.filter((t) => t.slack && samePlace(t.slack, ref) && isHidden(t)).sort((a, b) => a.createdAt - b.createdAt)
  if (before && JSON.stringify(before.slack?.messages) === JSON.stringify(ref.messages)) return undefined
  const isItsLink = item && parseSlackLink(item.permalink)?.messageTs === parseSlackLink(ref.permalink)?.messageTs
  return hiddenAs(ticketOf(tickets, ref, before, now, keptTags(host), isItsLink ? item.text : undefined), host.id, now)
}

/**
 * "Show as its own ticket": `own` for the thread, marked so that it is never attached or merged again, `rest` for the ticket it
 * leaves, and `also` for hidden tickets that now belong to another one. The tags of its messages go along with the thread, and what
 * the ticket it leaves says of them counts, not what a hidden one still has. An attached thread gets back the ticket it had, if it had
 * one. A thread of a direct message leaves its conversation with its first message, and everything else stays; it stands in the folder
 * that the user chose for all of it. Without a `rest` it was all that the ticket had. When the thread has a ticket of its own already, since only the second write failed before or since
 * it stood in two tickets, that one takes in what is here (`withThatOf`). Undefined when the ticket does not have that thread, and
 * throws a `SplitRefusal` when it cannot be done.
 */
export function splitOff(
  tickets: Ticket[],
  ticketId: string,
  at: { channelId: string; threadTs: string },
  now: number,
  isRunning: (ticketId: string) => boolean = never
): { own: Ticket; rest?: Ticket; also: Ticket[] } | undefined {
  const all = byId(tickets)
  const isStarted = (t: Ticket): boolean => !isUntouched(t) || isRunning(t.id)
  const host = homeOf(all, ticketId)
  if (!host) return undefined
  const ref = host.linked?.find((x) => x.threadTs === at.threadTs && x.channelId === at.channelId)
  if (ref) {
    const hidden = tickets.filter((t) => t.id !== host.id && homeOf(all, t.id) === host).sort((a, b) => a.createdAt - b.createdAt)
    const isIts = (t: Ticket): boolean => t.slack !== undefined && samePlace(t.slack, ref)
    const has = tickets.find((t): t is SlackTicket => t.id !== host.id && t.ownTicket === true && isIts(t))
    const before = hidden.find(isIts)
    const { gone, stays } = splitMarks(host, (ts) => ref.messages?.some((m) => m.ts === ts) === true || ref.leftOut?.includes(ts) === true, now)
    // Done only when the user has finished with it, and tagged nothing there since: a sync closes a ticket too.
    const made: SlackTicket = { ...withMarks(ticketOf(tickets, ref, before, now, keptTags(gone)), gone), ownTicket: true, done: !gone.todo && (ref.finished === true || (host.done && ref.doneUpTo !== undefined)) }
    // An open one keeps the note, so that it does not wait for what the user has finished.
    if (made.done) delete made.slack.finished
    delete made.mergedInto
    // It is to stand by itself, whatever it was joined to before it went into the other one. What another version wrote there leads nobody here.
    if (!isUnknownJoin(made)) {
      delete made.joinedTo
      delete made.toldIn
    }
    // Threads that were attached to it before went along to the ticket it leaves.
    delete made.linked
    const own = has ? withThatOf(has, made, isStarted(has), now) : made
    const rest: Ticket = { ...withMarks(host, stays), linked: host.linked?.filter((x) => x !== ref), updatedAt: now }
    if (rest.linked?.length === 0) delete rest.linked
    delete rest.mergedInto
    const also = hidden.filter((t) => has || t !== before).flatMap((t) => {
      const mergedInto = isIts(t) ? own.id : host.id
      return t.mergedInto === mergedInto ? [] : [{ ...t, mergedInto, updatedAt: now }]
    })
    return { own, rest, also }
  }

  const conversation = host.slack
  if (!conversation || host.ownThread !== undefined || !isDirectMessage(at.channelId) || holdsTexts(conversation, now)) return undefined
  if ((threadOf(conversation)?.channelId ?? conversation.channelId) !== at.channelId) return undefined
  const messages = conversation.messages ?? firstMessage(host as SlackTicket, now)
  const inThread = messages.filter((m) => rootOf(m) === at.threadTs)
  // The user's own first message is outside the thread as well, where it may answer something.
  const left = messages.filter((m) => !inThread.includes(m) || (m.mine && m.ts === at.threadTs))
  if (allMine(inThread) || inThread.length === 0) return undefined
  const marks = { ownTicket: true, ownThread: at.threadTs, updatedAt: now } as const
  // As in `takeIn`: the host is shown, so what it went into once says nothing any more.
  const shown: Ticket = { ...host }
  delete shown.mergedInto
  const has = tickets.find((t): t is SlackTicket => t.id !== host.id && t.ownThread === at.threadTs && t.slack !== undefined && samePlace(t.slack, conversation))
  if (allMine(left) || left.length === 0) {
    // A second one of its own would get every reply as well.
    if (has) throw new SplitRefusal(`${host.key} has nothing but this thread, and ${has.key} is its own ticket already.`)
    return { own: { ...shown, ...marks }, also: [] }
  }
  // Each ticket of a conversation has what the user wrote: outside the thread it may answer its first message.
  const answers = left.filter((m) => m.mine && m.ts > inThread[0]!.ts)
  const thread: SlackRef = { ...conversation, messages: [...inThread, ...answers].sort((a, b) => (a.ts < b.ts ? -1 : 1)) }
  delete thread.leftOut
  const { gone, stays } = splitMarks(host, (ts) => inThread.some((m) => m.ts === ts), now)
  const made: SlackTicket = withFolderOf({ ...withMarks(ticketFor(tickets, thread, now, keptTags(gone)), gone), ...marks, done: host.done }, host)
  const own = has ? withThatOf(has, made, isStarted(has), now) : made
  const { title, description, url, slack, sourceTime } = ticketFor(tickets, { ...conversation, messages: left }, now, keptTags(stays))
  const rest: Ticket = {
    ...withMarks(shown, stays),
    ...(!isStarted(host) && { title, description }),
    ...(url !== undefined && { url }),
    ...(sourceTime && { sourceTime }),
    slack,
    updatedAt: now
  }
  return { own, rest, also: [] }
}
