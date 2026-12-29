// Pure helpers behind the sidebar and the title-bar search: find, group and filter tickets.
import { ownAppName } from '@shared/appName'
import { plainText } from '@shared/sanitize'
import { fileOf, partsOf, whereRowsStand } from '@shared/joined'
import { byId } from '@shared/sameWork'
import { parseSearch } from '@shared/searchWords'
import { slackConversation, slackThreads } from '@shared/slackConversation'
import { isToGroup } from '@shared/slackGroups'
import { isWaiting, slackAbout, slackMessage, slackPlain, slackPreview, ticketLabel } from '@shared/slackThread'
import type { TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { isTodo } from '@shared/todo'
import { sameRepo } from '../util/repoPath'
import { rowTime } from '../util/time'
import { isFrom, type SourceFilter } from './sourceFilter'

/** One message, as the search knows it. */
interface Said {
  /** The thread it is in, and which of its entries it is (slackConversation.ts). */
  thread: string
  entry: string
  who: string
  mine: boolean
  where: string
  at?: number
  text: string
  /** What of it is searched, in small letters. */
  lower: { who: string; where: string; text: string }
}
interface Searched {
  key: string
  source: string
  /** All that the ticket is found by, in small letters: each text on a line of its own, its key first. A word never goes over a line. */
  all: string
  said: Said[]
}

/** Kept for as long as the ticket is as it is: to take 30,000 messages apart takes longer than anybody waits for a key. */
const searched = new WeakMap<Ticket, Searched>()

/** Each message of a ticket: those of its own thread, and of those attached to it. */
const saidIn = (t: Ticket): Said[] =>
  slackThreads(t).flatMap(({ key, ticket }) => {
    const where = slackAbout(ticket)?.where ?? ''
    const entries = slackConversation(ticket).entries.flatMap((e) => [e, ...e.replies])
    return entries.map((e) => {
      const [who, text] = [e.author ?? '', plainText(e.parts.map((p) => p.text).join(''))]
      return { thread: key, entry: e.id, who, mine: e.mine, where, ...(e.at !== undefined && { at: e.at }), text, lower: { who: who.toLowerCase(), where: where.toLowerCase(), text: text.toLowerCase() } }
    })
  })

/**
 * What a ticket is found by beside its key: its title; and one from Slack also by what it is about, the whole message, what its
 * row shows, and the author saved with it; and by all of its texts without a time, which stand in its description.
 */
function textsOf(t: Ticket): string[] {
  const about = slackAbout(t)
  const row = slackPreview(t)
  if (!about || !row) return [t.title]
  return [ticketLabel(t), about.text, about.where, plainText(slackMessage(t)), row.author ?? '', row.text, t.slack?.author ?? '', t.slack?.textAt === undefined ? '' : slackPlain(t.description ?? ''), t.title]
}

function searchedOf(t: Ticket): Searched {
  const known = searched.get(t)
  if (known) return known
  const said = saidIn(t)
  const [key, texts] = [t.key.toLowerCase(), textsOf(t).map((text) => text.toLowerCase())]
  const all = ['', key, ...texts, ...said.flatMap(({ lower }) => [lower.where, lower.who, lower.text])].join('\n')
  const made: Searched = { key, source: t.source === 'slack' ? ownAppName(t).toLowerCase() : t.source, all, said }
  searched.set(t, made)
  return made
}

/** Takes the tickets apart that the search does not know yet, for `ms` at most. False when some are left. */
export function readyToSearch(tickets: Iterable<Ticket>, ms = Infinity): boolean {
  const end = performance.now() + ms
  for (const t of tickets) {
    if (searched.has(t)) continue
    if (performance.now() >= end) return false
    searchedOf(t)
  }
  return true
}

export interface TicketHit {
  ticket: Ticket
  /** The one that was found, when that went into `ticket` or is joined to it. */
  went?: Ticket
}
export interface TicketsFound {
  hits: TicketHit[]
  /** How many there are of each filter, whichever is on. */
  counts: Record<SourceFilter, number>
}

/**
 * The tickets that hold each word, in any order and place: in the key, the title or the source, or in the author, channel or text of a
 * message. Key prefixes come first, then prefixes of the others, then those that hold the words side by side as they were typed, then
 * the rest; within a rank the given order stands. An empty search finds nothing, and a filter alone all that it lets through.
 * `merged`: the tickets that have no row of their own, which lead to the one that stands for them when that is not found by itself.
 */
export function searchTickets(tickets: readonly Ticket[], typed: string, merged: readonly Ticket[] = []): TicketsFound {
  const { source, words: asTyped } = parseSearch(typed)
  const words = asTyped.map((w) => w.toLowerCase())
  const counts = { all: 0, slack: 0, teams: 0, jira: 0, manual: 0 }
  if (words.length === 0 && source === undefined) return { hits: [], counts }
  const together = words.join(' ')
  const rank = (t: Ticket): number => {
    const { key, source: from, all } = searchedOf(t)
    if (!words.every((w) => all.includes(w) || from.includes(w))) return -1
    if (key.startsWith(together)) return 0
    if (all.includes(`\n${together}`)) return 1
    return all.includes(together) || from.includes(together) ? 2 : 3
  }
  const ranked = (list: readonly Ticket[]): Array<TicketHit & { r: number }> => list.map((ticket) => ({ ticket, r: rank(ticket) })).filter(({ r }) => r >= 0)
  const found = ranked(tickets)
  const foundIds = new Set(found.map(({ ticket }) => ticket.id))
  const gone = merged.length > 0 ? ranked(merged) : []
  const [rows, { rowOf }] = gone.length > 0 ? [byId(tickets), whereRowsStand([...tickets.map(fileOf), ...merged])] : [byId([]), { rowOf: new Map<string, string>() }]
  for (const { ticket: went, r } of gone) {
    const home = rows.get(rowOf.get(went.id) ?? '')
    if (!home || foundIds.has(home.id)) continue
    foundIds.add(home.id)
    found.push({ ticket: home, went, r })
  }
  counts.all = found.length
  for (const of of ['slack', 'teams', 'jira', 'manual'] as const) counts[of] = found.filter(({ ticket }) => isFrom(ticket, of)).length
  const hits = found
    .filter(({ ticket }) => source === undefined || isFrom(ticket, source))
    .sort((a, b) => a.r - b.r)
    .map(({ ticket, went }) => ({ ticket, ...(went && { went }) }))
  return { hits, counts }
}

/** A piece of a text, and whether the words were found there. */
export interface Piece {
  text: string
  isHit: boolean
}
/** Why a ticket was found, where its line does not say it: a message, by the ids of its thread and its entry, or the key of the one that went into it, or is joined to it. */
export type Found = { kind: 'message'; thread: string; entry: string; who: Piece[]; where: Piece[]; at?: number; text: Piece[] } | { kind: 'went'; key: string } | { kind: 'joined'; key: string }

/** The text in pieces, those that are one of the words marked. */
export function marked(text: string, words: readonly string[]): Piece[] {
  if (words.length === 0) return text === '' ? [] : [{ text, isHit: false }]
  const longestFirst = words.toSorted((a, b) => b.length - a.length).map((w) => w.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&'))
  return text
    .split(new RegExp(`(${longestFirst.join('|')})`, 'giu'))
    .map((piece, i) => ({ text: piece, isHit: i % 2 === 1 }))
    .filter((p) => p.text !== '')
}

/** How much of a message stands before the word that was found, so that the word is seen on one line, and how much of it there is in all. */
const LEAD_CHARS = 40
const SENTENCE_CHARS = 200
/** Not in the middle of a character that takes two places. */
const whole = (text: string, at: number): number => (/[\uDC00-\uDFFF]/.test(text[at] ?? '') ? at + 1 : at)

/** The sentence with the first of the words in it, cut at spaces where it is long. */
function sentenceWith(text: string, words: readonly string[]): string {
  const at = marked(text, words).findIndex((p) => p.isHit)
  const hit = at < 0 ? 0 : marked(text, words).slice(0, at).reduce((n, p) => n + p.text.length, 0)
  let from = 0
  let to = text.length
  for (const { index, 0: end } of text.matchAll(/[.!?\u2026]+["')\]]*\s+/g)) {
    if (index + end.length <= hit) from = index + end.length
    else if (index >= hit) {
      to = index + end.trimEnd().length
      break
    }
  }
  const isLate = hit - from > LEAD_CHARS
  if (isLate) {
    const space = text.indexOf(' ', hit - LEAD_CHARS)
    from = space >= 0 && space < hit ? space + 1 : whole(text, hit - LEAD_CHARS)
  }
  const isLong = to - from > SENTENCE_CHARS
  if (isLong) {
    const space = text.lastIndexOf(' ', from + SENTENCE_CHARS)
    to = space > hit ? space : whole(text, from + SENTENCE_CHARS)
  }
  return `${isLate ? '\u2026' : ''}${text.slice(from, to)}${isLong ? '\u2026' : ''}`
}

/** How much of a line can be seen: the name of a ticket from Slack is its message, which may be long. */
const SEEN_CHARS = 80

/** What the line below a hit says; undefined when its own line has all of the words, or no message has one of the others. */
export function whyFound({ ticket, went }: TicketHit, typed: string): Found | undefined {
  if (went) return { kind: partsOf(ticket).includes(went) ? 'joined' : 'went', key: went.key }
  const { words: asTyped } = parseSearch(typed)
  const words = asTyped.map((w) => w.toLowerCase())
  const line = `${ticket.key}\n${ticket.source === 'slack' ? ticketLabel(ticket).slice(0, SEEN_CHARS) : ticket.title}`.toLowerCase()
  const missing = words.filter((w) => !line.includes(w))
  if (missing.length === 0) return undefined
  const holds = (s: Said, w: string): boolean => [s.lower.text, s.lower.who, s.lower.where].some((x) => x.includes(w))
  const of = searchedOf(ticket)
    .said.filter((s) => missing.some((w) => holds(s, w)))
    .map((s) => ({ s, held: words.filter((w) => holds(s, w)).length, inText: words.filter((w) => s.lower.text.includes(w)).length }))
    .sort((a, b) => b.held - a.held || b.inText - a.inText || (b.s.at ?? 0) - (a.s.at ?? 0))
  const [best] = of
  if (!best) return undefined
  const { thread, entry, who, mine, where, at, text } = best.s
  return {
    kind: 'message',
    thread,
    entry,
    who: mine ? [{ text: 'You', isHit: false }] : marked(who, words),
    where: marked(where, words),
    ...(at !== undefined && { at }),
    text: marked(sentenceWith(text, words), words)
  }
}

/** Newest first, by the time that a ticket's row shows, there or in To do: no sync or Start moves a ticket. Equal times have one order of their own. */
export function newestFirst(tickets: readonly Ticket[], inTodo = false): Ticket[] {
  return tickets
    .map((t) => ({ t, at: rowTime(t, inTodo).at }))
    .sort((a, b) => b.at - a.at || b.t.createdAt - a.t.createdAt || a.t.id.localeCompare(b.t.id, undefined, { numeric: true }))
    .map(({ t }) => t)
}

export interface TicketGroups {
  needsYou: Ticket[]
  working: Ticket[]
  yourTurn: Ticket[]
  /** Not started, and somebody in Slack waits for the user. */
  waiting: Ticket[]
  /** Not started, and a Slack group of the user's was tagged, not the user (slackGroups.ts). */
  toGroups: Ticket[]
  /** Not started, and the user wants to look at it later, also when somebody waits. The newest tag first. */
  todo: Ticket[]
  /** Not started and not from Slack, or a session that ended. */
  other: Ticket[]
  /** From Slack, not started, and nobody waits. */
  mentions: Ticket[]
  done: Ticket[]
}

/**
 * The group a ticket stands in. Done whatever its status; one with a session is where that session puts it, also while its thread
 * waits or it is tagged; and one without is where the user put it, or else there for its thread, if it has one. A tag of a group counts
 * for three days, so it goes by the time as well.
 */
export function groupOf(t: Ticket, status: TicketStatus = 'not-started', now = Date.now()): keyof TicketGroups {
  if (t.done) return 'done'
  switch (status) {
    case 'needs-you':
      return 'needsYou'
    case 'working':
    case 'helpers-running':
      return 'working'
    case 'your-turn':
      return 'yourTurn'
    case 'not-started':
    case 'ended':
      if (t.sessionId !== undefined) return 'other'
      if (isTodo(t)) return 'todo'
      return isWaiting(t) ? 'waiting' : isToGroup(t, now) ? 'toGroups' : t.source === 'slack' ? 'mentions' : 'other'
  }
}

/**
 * Whether a thread of the ticket waits, its own or an attached one, though its session keeps it out of the group that says so. Not
 * one in To do: the user has said "later" of it.
 */
export const waitsElsewhere = (t: Ticket, status?: TicketStatus): boolean => isWaiting(t) && !['waiting', 'todo'].includes(groupOf(t, status))

/** Sidebar groups in display order. The order within a group is kept, but for To do, which goes by its tags. */
export function groupTickets(tickets: Ticket[], status: Record<string, TicketStatus>, now = Date.now()): TicketGroups {
  const groups: TicketGroups = { needsYou: [], working: [], yourTurn: [], waiting: [], toGroups: [], todo: [], other: [], mentions: [], done: [] }
  for (const t of tickets) groups[groupOf(t, status[t.id], now)].push(t)
  return { ...groups, todo: newestFirst(groups.todo, true) }
}

/** The sidebar filters. A repo filter also keeps tickets with no repo yet, which could still go to any of them. */
/** The filter for a repo, while that is in Settings: its tile is gone with it, so it could not be cleared. */
export const repoFilterOf = (repoFilter: string | null, repos: ReadonlyArray<{ path: string }> | undefined): string | undefined =>
  repoFilter !== null && repos?.some((r) => sameRepo(r.path, repoFilter)) ? repoFilter : undefined

export function filterTickets(list: Ticket[], f: { repo?: string; source?: SourceFilter }): Ticket[] {
  const isIn = (t: Ticket, repo: string): boolean => {
    const its = partsOf(t).flatMap((x) => x.repoPath ?? [])
    return its.length === 0 || its.some((path) => sameRepo(path, repo))
  }
  return list.filter((t) => (f.repo === undefined || isIn(t, f.repo)) && isFrom(t, f.source ?? 'all'))
}
