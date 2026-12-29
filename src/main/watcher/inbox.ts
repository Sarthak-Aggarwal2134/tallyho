// Pure helpers for turning watcher reports into tickets. Nothing here writes `repoPath`:
// a ticket's repoPath is trusted by the allow-list, so Slack and Jira tickets get one only when the user picks it at Start.
import { plainText } from '@shared/sanitize'
import { appOf, isDirectMessage, parseSlackLink } from '@shared/slackLink'
import { holdsTexts, joinedIds, sameWork, slackRefs, visibleTickets } from '@shared/sameWork'
import { isToGroup } from '@shared/slackGroups'
import { answers, isThanksAlone, isWaiting, meantForUser, openAsks, slackPlain, threadIn, threadOf, waitingLinked } from '@shared/slackThread'
import { sourceTimeFrom, ticketTime, type SourceTime } from '@shared/sourceTime'
import { TICKET_ID_PATTERN, WATCHER_TICKET_ID, type JiraParent, type SlackMessage, type SlackRef, type Ticket } from '@shared/ticket'
import { isTodo } from '@shared/todo'
import type { JiraSyncInput } from '../server/mcpTools'
import { aboutOf } from './checkPrompt'
import { reportOf, takeIn } from './joining'
import { isLinkedMine, type CheckedReport } from './mentions'
import { allMine, applyMessages, best, type Change, cleanMessage, clip, closedBySync, DESCRIPTION_CHARS, firstMessage, heldBy, idPart, joined, newTicket, oneLine, openedBy, type Place, type Report, type Result, rootOf, savedText, type SlackTicket, titleOf, webUrl, withThread, withWords } from './slackTicket'

export const NOT_IN_JIRA_LIST = 'Not in your open Jira list'
/** A Jira "done" for a ticket that the user has started, put in To do or opened again, or whose Slack thread waits: shown, not acted on (I5). */
export const DONE_IN_JIRA = 'Done in Jira'

function readReport(item: CheckedReport, now: number): Report {
  const link = parseSlackLink(item.permalink)
  // The thread of the linked message is what its link says, whatever the report says beside it.
  const own = (m: SlackMessage): SlackMessage => (link && m.ts === link.messageTs ? { ...m, threadTs: link.threadTs ?? m.ts } : m)
  const messages = (item.messages ?? [])
    .map((m) => cleanMessage(own(link && item.byApp === false && m.ts === link.messageTs ? { ...m, byApp: false } : m), now))
    .filter((m) => m !== undefined)
  const read = messages.length > 0
  // Among the messages a mark says whether one asks. Without any the text of the report does, and that is no reading of the thread.
  const isAlone = link !== undefined && !isDirectMessage(link.channelId) && !item.messages?.length
  const asks = isAlone && item.mentionsMe !== false
  const marks = { ...(!item.byApp && isLinkedMine(item) && { mine: true }), ...(asks && { mentionsMe: true }), ...(isAlone && item.groups && { groups: item.groups }), ...(item.byApp !== undefined && { byApp: item.byApp }) }
  const reported = link && cleanMessage(own({ ts: link.messageTs, author: item.author, text: item.text, ...marks }), now)
  if (reported && !messages.some((m) => m.ts === reported.ts)) messages.push(reported)
  return { item, thread: threadOf(item), ts: reported?.ts, messages, read }
}

/** Lower case, one space between words, no punctuation at the ends: a model does not word a text the same way twice. */
const wordsOf = (s: string): string => /[\p{L}\p{M}\p{N}](?:.*[\p{L}\p{M}\p{N}])?/su.exec(slackPlain(s).toLowerCase())?.[0] ?? ''

const SHORTEST_BEGINNING = 12
/**
 * Whether a ticket that holds texts, each saved as one paragraph, has this one: equal to one of them, or while it waits the
 * beginning of one up to the end of a word. A longer text says more than the one it begins with, and a short beginning says too
 * little to be sure. "Good morning" after an answered "Good morning, prod is down" is new again.
 */
function hasText(t: SlackTicket, text: string): boolean {
  const asked = wordsOf(text)
  const waits = isWaiting(t)
  const begins = (saved: string): boolean => waits && asked.length >= SHORTEST_BEGINNING && saved.startsWith(asked) && !/^[\p{L}\p{N}]/u.test(saved.slice(asked.length))
  return (t.description ?? '').split(/\n\s*\n/).map(wordsOf).some((saved) => saved === asked || begins(saved))
}

/** One of Slack's ids where a name may stand. A name in capitals, such as DEV, would pass for one by CHANNEL_ID_PATTERN. */
const SAID_ID = /^[CDG](?=[A-Z0-9]*\d)[A-Z0-9]{8,19}$/

const nameOf = (channel: string): string => oneLine(channel).replace(/^#/, '').toLowerCase()

/**
 * The link decides. Without a usable one, on the report or on a ticket, the model's words do: the channel by its id or its name,
 * and in a channel also the thread. A name says who a direct message is with only when all tickets of that name agree. A thread
 * that is attached to a ticket stands for itself here, as that ticket with it (`withThread`). One that went into another ticket
 * is found there, and has only its channel's name left to say. All of it within one app: a report without a link is from Slack, and
 * a person has the same name in Teams.
 */
function placeOf(tickets: Ticket[], r: Report, now: number): Place {
  const shown = visibleTickets(tickets)
  const isOfApp = (s: SlackRef): boolean => appOf(s) === appOf(r.item)
  const slack = shown.filter((t): t is SlackTicket => t.source === 'slack' && t.slack !== undefined && isOfApp(t.slack))
  const attached = shown.flatMap((t) => (t.linked ?? []).filter(isOfApp).map((ref) => withThread(t, ref, now)))
  const idOf = (s: SlackRef): string | undefined => threadOf(s)?.channelId ?? s.channelId
  const channelOf = (t: SlackTicket): string | undefined => idOf(t.slack)
  const isSameName = (s: SlackRef): boolean => nameOf(s.channel) === nameOf(r.item.channel)
  const sameName = (t: SlackTicket): boolean => isSameName(t.slack)
  const said = oneLine(r.item.channel)
  const [named, ...others] = new Set(tickets.flatMap(slackRefs).filter((ref) => isOfApp(ref) && isSameName(ref)).flatMap((ref) => idOf(ref) ?? []))
  const byName = named !== undefined && others.length === 0 && isDirectMessage(named) ? named : undefined
  const channelId = r.thread?.channelId ?? (SAID_ID.test(said) ? said : byName)

  if (channelId !== undefined && isDirectMessage(channelId)) {
    // A ticket of that name without an id may be about someone else: a text can join it, but a message never answers it.
    const mayJoin = (t: SlackTicket): boolean => r.messages.length === 0 && channelOf(t) === undefined && sameName(t)
    // One whose messages came without a link is known by them: no two have the same time.
    const shares = (t: SlackTicket): boolean => channelOf(t) === undefined && r.messages.some((m) => !m.mine && t.slack.messages?.some((x) => x.ts === m.ts && !x.mine))
    return { direct: true, channelId, known: slack.filter((t) => channelOf(t) === channelId || mayJoin(t) || shares(t)) }
  }

  const inChannel = (t: SlackTicket): boolean => (channelId !== undefined && channelOf(t) !== undefined ? channelOf(t) === channelId : sameName(t))
  const its = r.thread?.threadTs ?? r.item.threadTs.trim()
  const known = [...slack, ...attached].filter((t) => inChannel(t) && (threadOf(t.slack)?.threadTs ?? t.slack.threadTs.trim()) === its)
  const thread = r.thread ?? known.map((t) => threadOf(t.slack)).find((th) => th !== undefined)
  return { direct: false, ...(thread ?? (channelId !== undefined && { channelId })), known }
}

/** The report with the words and the author of each message, wherever it or a ticket of that place has them. */
function withKnownWords(r: Report, place: Place, now: number): Report {
  const ts = r.ts ?? aboutOf(r.messages.toSorted((a, b) => (a.ts < b.ts ? -1 : 1)), place.direct)?.ts
  const beside = ts === undefined ? undefined : cleanMessage({ ts, author: r.item.author, text: r.item.text }, now)
  return beside ? { ...r, messages: withWords(r.messages, ts, beside, place.known.flatMap((t) => t.slack.messages ?? firstMessage(t, now))) } : r
}

/** A new text joins the open ticket that holds the texts of its thread or conversation, and asks again. */
function addText(t: SlackTicket, r: Report, now: number): Result {
  const text = savedText(r)
  const next = { title: titleOf(r.item.author, text), description: joined([t.description ?? '', text]), slack: { ...t.slack, textAt: now }, updatedAt: now }
  return { ticket: { ...t, ...next }, change: 'asked' }
}

/**
 * What a report does to the tickets of a conversation of direct messages. A message of someone else is in one ticket: it stays
 * where it is, and one that no ticket has goes to the ticket that the user gave its thread, or else to the newest that is open and
 * not started, or to a new one. Thanks alone go to one that is started too, and never to a new one (`isThanks`). The user's own are in every open ticket, as they may answer what any of them has. A done one gets
 * only the answers to what it asked, so that it does not wait for that once it is open again (D4). Without a `target` a new one is
 * made of `fresh`, if a person wrote any of it.
 *
 * `joined`: those that the user has joined with other tickets. Such a one is about that work, as one is that was started: it takes in what
 * is written in a thread that it has, and nothing else.
 */
function shareOut(place: Place, r: Report, isStarted: (t: Ticket) => boolean, joined: ReadonlySet<string>, now: number): { results: Result[]; target?: SlackTicket; fresh: SlackMessage[]; isThanks: boolean } {
  const timed = place.known.filter((t) => !holdsTexts(t.slack, now))
  const had = new Set(timed.flatMap((t) => [...heldBy(t), ...(t.slack.leftOut ?? [])]))
  const unheld = r.messages.filter((m) => !m.mine && !had.has(m.ts))
  /** The one joined ticket that has the thread: rather one with a message of somebody else in it, as the user's own can be in several. */
  const having = (m: SlackMessage): Ticket | undefined => {
    if (m.mine || threadIn(m) === undefined) return undefined
    const its = timed.filter((t) => joined.has(t.id) && !t.done && t.ownThread === undefined && t.slack.messages?.some((x) => rootOf(x) === rootOf(m)))
    return best(its.filter((t) => t.slack.messages!.some((x) => !x.mine && rootOf(x) === rootOf(m)))) ?? best(its)
  }
  const isOf = (t: Ticket, m: SlackMessage): boolean => (t.ownThread !== undefined && t.ownThread === rootOf(m)) || having(m) === t
  const rest = unheld.filter((m) => !timed.some((t) => isOf(t, m)))
  // What the user wrote after a message that is found late may be in another ticket of the conversation by now, of any kind.
  const withAnswers = (found: SlackMessage[]): SlackMessage[] => {
    const first = found.map((m) => m.ts).sort()[0]
    if (first === undefined) return []
    const since = place.known.flatMap((t) => (t.slack.messages ?? []).filter((m) => m.mine && m.ts > first))
    return [...since, ...r.messages.filter((m) => m.mine || found.includes(m))]
  }
  const fresh = withAnswers(rest)
  const isThanks = isThanksAlone({ permalink: r.item.permalink, ...(place.channelId !== undefined && { channelId: place.channelId }), messages: fresh }, place.known.flatMap((t) => (t.slack.messages ?? []).filter((m) => m.mine)))
  const open = timed.filter((t) => !t.done && t.ownThread === undefined)
  const target = rest.length > 0 ? (best(open.filter((t) => !isStarted(t) && !joined.has(t.id))) ?? (isThanks ? best(open) : undefined)) : undefined
  const results = place.known.map((t) => {
    const held = holdsTexts(t.slack, now) ? [] : heldBy(t)
    const asked = t.done ? openAsks({ ...t.slack, messages: t.slack.messages ?? firstMessage(t, now) }) : []
    const its = r.messages.filter((m) => held.includes(m.ts) || (m.mine && (!t.done || isOf(t, m) || asked.some((ask) => answers(m, ask, true)))))
    const more = t === target ? fresh : withAnswers(unheld.filter((m) => isOf(t, m)))
    return applyMessages(t, [...its, ...more], r, place, isStarted(t) ? 'started' : 'open', now)
  })
  return { results, ...(target && { target }), fresh, isThanks }
}

/**
 * What a report of a Slack thread does to the tickets. Its link decides where it belongs, the messages whether it asks: `new`;
 * `asked` when it brings an ask that waits, which also brings a done ticket back; `updated` for other news, an ask that is
 * answered already among them; `none` when nothing changes. The user's own messages never make a ticket, bring one back or
 * ask, and those of an app neither. With `none` the ticket is a stored one, or for a report that belongs nowhere one that must not be saved.
 *
 * `also`: the other tickets of the thread or the conversation that change. `isRunning`: a ticket whose start is still running
 * counts as started. `isThanks`: it has nothing but thanks for the user, and no open ticket to put them in, so nothing was made of it.
 * `isAskedFor`: the user wants a ticket of it, whatever it says.
 */
export function applyInboxItem(
  tickets: Ticket[],
  item: CheckedReport,
  now: number,
  isRunning: (ticketId: string) => boolean = () => false,
  isAskedFor = false
): { ticket: Ticket; change: Change; also?: Ticket[]; isThanks?: true } {
  const read = readReport(item, now)
  const place = placeOf(tickets, read, now)
  const r = withKnownWords(read, place, now)
  const texts = place.known.filter((t) => holdsTexts(t.slack, now))
  const isStarted = (t: Ticket): boolean => wasStarted(t, isRunning)
  const make = (report: Report, change: 'new' | 'none'): Result => ({ ticket: newTicket(tickets, report, place, now), change })

  if (r.messages.length === 0) {
    const same = texts.find((t) => hasText(t, savedText(r)))
    if (same) return { ticket: same, change: 'none' }
    // One without room for it gets no more: a text that was dropped would be neither shown nor known.
    const hasRoom = (x: SlackTicket): boolean => [x.description ?? '', savedText(r)].join('\n\n').length <= DESCRIPTION_CHARS
    const t = best(texts.filter((x) => !x.done && !isStarted(x) && hasRoom(x)))
    // An empty one, of a message that is only a file, has nothing to be known again by: a ticket that waits says enough.
    if (t && wordsOf(item.text) === '' && isWaiting(t)) return { ticket: t, change: 'none' }
    if (t) return addText(t, r, now)
    const isThanks = !isAskedFor && isThanksAlone({ permalink: '', messages: [{ ts: '', author: item.author, text: item.text }] }, place.known.flatMap((x) => (x.slack.messages ?? []).filter((m) => m.mine)))
    return isThanks ? { ...make(r, 'none'), isThanks } : make(r, 'new')
  }

  if (place.direct) {
    const { results, target, fresh, isThanks } = shareOut(place, r, isStarted, joinedIds(tickets), now)
    const changed = results.filter((x) => x.change !== 'none')
    const isLeft = isThanks && !target && !isAskedFor
    const isNew = fresh.some((m) => !m.mine && !m.byApp) && !target && !isLeft
    const main = isNew
      ? make({ ...r, messages: fresh, ts: fresh.some((m) => m.ts === r.ts) ? r.ts : undefined }, 'new')
      : (changed.find((x) => x.change === 'asked') ??
        changed.find((x) => x.ticket.id === target?.id) ??
        changed.find((x) => x.ticket.id === best(changed.map((c) => c.ticket as SlackTicket))?.id))
    const also = changed.filter((x) => x !== main).map((x) => x.ticket)
    const none = best(place.known.filter((t) => heldBy(t).includes(r.ts ?? ''))) ?? best(place.known)
    return { ...(main ?? (none ? { ticket: none, change: 'none' } : make(r, 'none'))), ...(also.length > 0 && { also }), ...(isLeft && { isThanks: true as const }) }
  }

  const timed = place.known.filter((t) => !texts.includes(t))
  // The ticket that this one is a view of, for a thread that is attached to it.
  const hostOf = (t: SlackTicket): Ticket | undefined => tickets.find((x) => x.id === t.id && x.linked?.includes(t.slack))
  const apply = (t: SlackTicket, messages: SlackMessage[]): Result => {
    const host = hostOf(t)
    const result = applyMessages(t, messages, r, place, host ? 'attached' : isStarted(t) ? 'started' : 'open', now)
    return host ? onHost(host, t.slack, result) : result
  }
  // A thread has two tickets only when version 1.1 made them, or after a crash or a start between two writes. The newest goes on
  // then, and of two that know the same its own one, so that `belongsTo` can end it.
  const newest = best(timed)
  const its = timed.find((t) => newest && !hostOf(t) && t.done === newest.done && ticketTime(t) === ticketTime(newest)) ?? newest
  // An answer in the thread is one in each ticket it has, and also to its texts, once it was written after the app saved them.
  const mine = r.messages.filter((m) => m.mine)
  const answered = place.known.filter((t) => t !== its && !t.done && place.threadTs !== undefined).map((t) => apply(t, mine))
  const also = answered.flatMap((x) => (x.change === 'none' ? [] : [x.ticket]))
  const linkedIsMine = r.messages.some((m) => m.ts === r.ts && m.mine)
  // Thanks are for the user as well: they go along where the thread belongs to another ticket.
  const isForUser = (): boolean => meantForUser({ permalink: item.permalink, messages: r.messages }).length > 0 || r.messages.some((m) => m.groups && !m.mine && !m.byApp)
  // Nor does an app make one: only what a person asks beside it.
  const isOfApp = r.messages.some((m) => m.byApp)
  const result = its ? apply(its, r.messages) : attached(tickets, make(r, allMine(r.messages) || ((linkedIsMine || isOfApp) && !isForUser()) ? 'none' : 'new'), now)
  // But by themselves they make none.
  const isLeft = result.change === 'new' && !isAskedFor && isThanksAlone({ permalink: item.permalink, messages: r.messages })
  return { ...result, ...(isLeft && { change: 'none' as const, isThanks: true as const }), ...(also.length > 0 && { also }) }
}

/** What happened to an attached thread, as it is saved: of the ticket it is attached to, only that thread changes, and whether it is open. */
function onHost(host: Ticket, was: SlackRef, { ticket: view, change }: Result): Result {
  if (change === 'none') return { ticket: host, change }
  const changed: Ticket = { ...host, linked: host.linked?.map((ref) => (ref === was ? view.slack! : ref)), updatedAt: view.updatedAt }
  const ticket = host.done && !view.done ? openedBy(changed, (ref) => ref === view.slack) : changed
  delete ticket.mergedInto
  return { ticket, change }
}

/** A new ticket for a thread that is about another one is not made: the thread is attached to that one. */
function attached(tickets: Ticket[], made: Result, now: number): Result {
  if (made.change !== 'new') return made
  const found = sameWork(tickets, reportOf(made.ticket as SlackTicket, now), now)
  const host = found && (found.why === 'jira-key' || found.why === 'cross-post') && tickets.find((t) => t.id === found.ticketId)
  // Under Done nobody would see a tag of a group, and it opens nothing: then the thread has a row of its own.
  const ticket = host && !(host.done && isToGroup(made.ticket, now)) && takeIn(host, made.ticket, now)
  return ticket ? { ticket: { ...ticket, updatedAt: now }, change: isWaiting(made.ticket) ? 'asked' : 'updated' } : made
}

/** A ticket that was ever started (it has a session id, or one is starting or running) is never marked done by a sync. */
const wasStarted = (t: Ticket, isRunning: (id: string) => boolean): boolean => t.sessionId !== undefined || isRunning(t.id)

/** Its worktree was removed on purpose, and no session runs: it keeps its conversation, but the user has ended the work in it. */
const isPutAway = (t: Ticket, isRunning: (id: string) => boolean): boolean => t.folderRemoved === true && !isRunning(t.id)

/**
 * A sync marks neither a started ticket done, nor one whose attached thread waits: under Done nobody would see what it asks. Nor one
 * in To do, which only the user ticks, nor one that the user opened again though Jira said the same then.
 */
const staysOpen = (t: Ticket, isRunning: (id: string) => boolean): boolean => (wasStarted(t, isRunning) && !isPutAway(t, isRunning)) || waitingLinked(t) || isTodo(t) || t.reopened === true

const isOwnWords = (status: string | undefined): boolean => status === NOT_IN_JIRA_LIST || status === DONE_IN_JIRA

/** Whose issue it is: the same key on another site is another one. Undefined without an address. */
const siteOf = (url: string | undefined): string | undefined => (url !== undefined && URL.canParse(url) ? new URL(url).host : undefined)

/**
 * What a list says of the issue of a ticket that is there already: it does not have it, or has it as done (`closed`); it is whole and
 * has it as open; only a part of it came, and that has it as open; or it is whole, and has as open what was closed before (`back`).
 */
export type JiraSays = 'closed' | 'open' | 'open in part' | 'back'

/**
 * Whether the issue of a done ticket is open again, now that a list has it as open: it was closed when a list last said something
 * of it. The status of a ticket that was open then says it too. `synced`: the ticket with the address from the list.
 */
const isBack = (t: Ticket, synced: Ticket): boolean => t.done && (t.jiraClosed === true || isOwnWords(t.sourceStatus)) && siteOf(t.url) !== undefined && siteOf(t.url) === siteOf(synced.url)

/**
 * `next`, which is `t` with what a list says of it, with its notes about Jira. One whose issue is `back` is open again, whoever had
 * marked it done (D2), as after a report that opens it: what the user had finished in its threads stays so. A part of a list opens
 * nothing, and leaves that to the next whole one. Once Jira has the issue open, a later "done" also closes what the user had opened.
 */
function heardFromJira(t: Ticket, next: Ticket, says: JiraSays): Ticket {
  const opens = says === 'back' && isBack(t, next)
  const heard: Ticket = opens ? openedBy(next, () => false) : { ...next }
  if (says === 'closed' ? next.done : says === 'open in part' && isBack(t, next)) heard.jiraClosed = true
  else delete heard.jiraClosed
  if (says !== 'closed') delete heard.reopened
  return heard
}

/**
 * A ticket's time after a sync. No time says nothing, and `created` never replaces `assigned`: only one of the two ways to
 * read Jira knows when a ticket was assigned. The stored one itself when the sync says the same.
 */
function timeAfter(stored: SourceTime | undefined, synced: SourceTime | undefined): SourceTime | undefined {
  if (!synced || (stored?.kind === 'assigned' && synced.kind !== 'assigned')) return stored
  return stored?.at === synced.at && stored.kind === synced.kind ? stored : synced
}

/** When the ticket was assigned, or else created. None is assigned before it exists: such a time was read wrongly. */
function syncedTime(j: JiraSyncInput['tickets'][number], now: number): SourceTime | undefined {
  const created = sourceTimeFrom(j.created, 'created', now)
  const assigned = sourceTimeFrom(j.assigned, 'assigned', now)
  return assigned && !(created && assigned.at < created.at) ? assigned : created
}

/**
 * What is above a ticket after a sync. A list that does not say changes nothing. The title is written by others; one that is known
 * stays when only the key comes. The stored one itself when the sync says the same.
 */
function parentAfter(stored: JiraParent | undefined, said: JiraParent | null | undefined): JiraParent | undefined {
  if (said === undefined) return stored
  if (said === null) return undefined
  const known = stored?.key === said.key ? stored : undefined
  const title = clip(plainText(said.title ?? ''), 300) || known?.title
  return known && known.title === title ? known : { key: said.key, ...(title !== undefined && { title }) }
}

/** Whether Jira says something new about the ticket, which moves updatedAt. The app's own words, a time and another parent do not. */
function isNews(before: Ticket, after: Ticket): boolean {
  return after.title !== before.title || after.url !== before.url || after.done !== before.done || (after.sourceStatus !== before.sourceStatus && !isOwnWords(after.sourceStatus))
}

/**
 * The fields a Jira sync owns. Everything else on the ticket (repo, worktree, branch, session) is left alone.
 * `current` is the fresh stored copy: a ticket started since the sync read the list is not marked done either, and its
 * updatedAt never goes back to what the list said. `says`: what the list says of its issue; without it both notes about that stay.
 */
export function mergeSynced(current: Ticket, synced: Ticket, isRunning: (ticketId: string) => boolean = () => false, says?: JiraSays): Ticket {
  const closeIt = synced.done && !current.done && !staysOpen(current, isRunning)
  const keptOpen = synced.done && !current.done && !closeIt
  const sourceTime = timeAfter(current.sourceTime, synced.sourceTime)
  const next: Ticket = {
    ...(closeIt ? closedBySync(current) : current),
    title: synced.title,
    ...(synced.url !== undefined && { url: synced.url }),
    ...(synced.sourceStatus !== undefined && { sourceStatus: keptOpen ? DONE_IN_JIRA : synced.sourceStatus }),
    ...(sourceTime && { sourceTime }),
    done: current.done || closeIt
  }
  // Only a sync writes it, and one is over before the next begins: what this one worked out is the latest, also that there is none.
  if (synced.parent) next.parent = synced.parent
  else delete next.parent
  const heard = says ? heardFromJira(current, next, says) : next
  return isNews(current, heard) ? { ...heard, updatedAt: Math.max(current.updatedAt, synced.updatedAt) } : heard
}

/**
 * R15: a ticket missing from a sync is never marked done (a partial or failed connector result would wrongly close work).
 * It gets sourceStatus "Not in your open Jira list". A ticket is done only when the sync lists it with a Done-category status,
 * and only if it was never started, or its worktree was removed since (I5): a started one gets sourceStatus "Done in Jira" and stays open, with its session. So does
 * one with an attached Slack thread that waits, until that is answered, one in To do, until the user takes it out, and one that the
 * user opened again, until Jira has had it open.
 *
 * `says`: of each ticket in `upserts` that was there, what the list says of its issue. `site`: whose list it is, when the caller knows.
 */
export function applyJiraSync(
  tickets: Ticket[],
  input: JiraSyncInput,
  now: number,
  isRunning: (ticketId: string) => boolean = () => false,
  site?: string
): { upserts: Ticket[]; missing: string[]; says: Map<string, JiraSays> } {
  const lower = (k: string): string => k.toLowerCase()
  const byKey = new Map(tickets.filter((t) => t.source === 'jira').map((t) => [lower(t.key), t]))
  // A manual ticket the user already made for this key is theirs: not duplicated, not changed, not flagged missing.
  const manualKeys = new Set(tickets.filter((t) => t.source === 'manual').map((t) => lower(t.key)))
  const taken = new Set(tickets.map((t) => t.id))
  const seen = new Set<string>()
  const upserts: Ticket[] = []
  const says = new Map<string, JiraSays>()

  for (const j of input.tickets) {
    const key = oneLine(j.key)
    if (!key || seen.has(lower(key))) continue
    seen.add(lower(key))
    if (manualKeys.has(lower(key))) continue
    const isDone = j.statusCategory === 'done'
    const title = clip(oneLine(j.title), 300)
    const url = webUrl(j.url)
    const status = oneLine(j.status)
    const time = syncedTime(j, now)
    const existing = byKey.get(lower(key))
    const parent = parentAfter(existing?.parent, j.parent)
    if (existing) {
      const keepOpen = isDone && !existing.done && staysOpen(existing, isRunning)
      const sourceTime = timeAfter(existing.sourceTime, time)
      const synced: Ticket = {
        ...(isDone && !existing.done && !keepOpen ? closedBySync(existing) : existing),
        title,
        ...(url !== undefined && !j.urlIsGuess && { url }),
        sourceStatus: keepOpen ? DONE_IN_JIRA : status,
        ...(sourceTime && { sourceTime }),
        done: existing.done || (isDone && !keepOpen)
      }
      if (parent) synced.parent = parent
      else delete synced.parent
      const said = isDone ? 'closed' : input.complete === false ? 'open in part' : isBack(existing, synced) ? 'back' : 'open'
      says.set(existing.id, said)
      const next = heardFromJira(existing, synced, said)
      const isNoted = next.jiraClosed !== existing.jiraClosed || next.reopened !== existing.reopened
      if (isNews(existing, next)) upserts.push({ ...next, updatedAt: now })
      else if (next.sourceStatus !== existing.sourceStatus || next.sourceTime !== existing.sourceTime || next.parent !== existing.parent || isNoted) upserts.push(next)
    } else if (!isDone) {
      // 'watcher' is the pinned Watcher item's id in the window: a ticket with it could never be selected (M3).
      const free = (id: string): boolean => TICKET_ID_PATTERN.test(id) && !taken.has(id) && id.toLowerCase() !== WATCHER_TICKET_ID
      let id = key
      if (!free(id)) id = `jira-${idPart(key)}`.slice(0, 128)
      if (!free(id)) id = `jira-${now}-${taken.size}`
      taken.add(id)
      upserts.push({
        id,
        source: 'jira',
        key,
        title,
        ...(url !== undefined && { url }),
        sourceStatus: status,
        ...(time && { sourceTime: time }),
        ...(parent && { parent }),
        createdAt: now,
        updatedAt: now,
        done: false
      })
    }
  }

  const missing: string[] = []
  if (input.complete !== false) {
    // An empty list says that an issue is gone only when it is known to be of its site: a done ticket would come back for nothing.
    const sites = new Set([site, ...input.tickets.map((j) => j.url)].map(siteOf).filter((host) => host !== undefined))
    for (const [lowerKey, t] of byKey) {
      if (seen.has(lowerKey)) continue
      const isOfList = sites.has(siteOf(t.url) ?? '')
      if (isOfList) says.set(t.id, 'closed')
      if (t.done) {
        // Its status stays as it was: under Done nobody asks for more.
        if (isOfList && !t.jiraClosed) upserts.push({ ...t, jiraClosed: true })
        continue
      }
      missing.push(t.key)
      if (t.sourceStatus !== NOT_IN_JIRA_LIST) upserts.push({ ...t, sourceStatus: NOT_IN_JIRA_LIST })
    }
  }
  return { upserts, missing, says }
}
