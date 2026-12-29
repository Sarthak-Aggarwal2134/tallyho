// Tickets that look like one piece of work (docs/architecture/matches.md): what finds them, whom the user is asked about, and what a page says. Pure.
// A match is a proposal and nothing more: only a press on "Join" joins. Rows are what is compared, so tickets that are joined already count as one.
import { besidesOf } from './beside'
import { isUnknownJoin, partsOf, rowsFrom, whereRowsStand } from './joined'
import { linksIn } from './meetings'
import { parsePull, shortName } from './pulls'
import { keysNamed, placeOfId, slackRefs, threadIdOf, uncut, visibleTickets, wholeWords } from './sameWork'
import { isDirectMessage, parseSlackLink, type SlackLink } from './slackLink'
import type { SlackRef, Ticket } from './ticket'

/** What stands in more tickets than these says nothing, and no group is larger. */
export const MAX_ALIKE = 5
/** So many groups the question shows. The others are lines. */
export const MAX_ASKED = 3

/** `ids`: of tickets, each once. `why`: "both name SHOP-214", or what Claude said, cleaned. */
export interface Match {
  ids: string[]
  why: string
  by: 'rule' | 'claude'
  /** A fixed rule, or Claude is sure. The others are never asked about over the window. */
  isSure: boolean
  /** The user has made the one for the other. That is asked about also when none of them is from Slack or Teams. */
  isMadeFor?: true
}
/** `ids`: those that are shown. `among`: all that were found with them; whoever has seen the question was asked about each pair of these. */
export interface AskedGroup extends Pick<Match, 'ids' | 'why' | 'by'> {
  among: string[]
}
/** On the page of a ticket: the others. */
export type MatchLine = Pick<Match, 'ids' | 'why' | 'by'>
/** What the window is told. */
export interface MatchView {
  /** All that nobody was asked about yet. */
  question: AskedGroup[]
  /** The question may open from then on. Null: not in this launch, as nobody can note that it was asked. */
  mayAskAt: number | null
  /** By the id of the ticket whose row it is. */
  lines: Record<string, MatchLine>
  look: { isLooking?: true; at?: number; problem?: string }
}
export const NO_MATCHES: MatchView = { question: [], mayAskAt: null, lines: {}, look: {} }

/** What the user has said, by pair. */
export interface MatchMemory {
  apart: ReadonlySet<string>
  asked: ReadonlySet<string>
}
/** No id has a line break (TICKET_ID_PATTERN). */
export const pairOf = (a: string, b: string): string => (a < b ? `${a}\n${b}` : `${b}\n${a}`)
export const pairsOf = (ids: readonly string[]): string[] => ids.flatMap((a, i) => ids.slice(i + 1).map((b) => pairOf(a, b)))

/** Its title and description. Those of a talk whose messages are there are the first of these once more, also when a bot wrote it: then they say nothing. */
export const ownWords = (t: Ticket): string[] => (t.source === 'slack' && t.slack?.messages?.length ? [] : [t.title, t.description ?? ''])

/** The words of a ticket that people wrote, without what a cut text ends in: that may be the half of a key. */
function textsOf(t: Ticket): string[] {
  const messages = slackRefs(t).flatMap((ref) => ref.messages ?? []).filter((m) => typeof m.byApp !== 'string')
  const cut = messages.some((m) => m.cut) ? wholeWords : uncut
  const [title = '', description = ''] = ownWords(t)
  return [cut(title.endsWith('…') ? title.replace(/\S*…$/, '') : title), cut(description), ...messages.map((m) => cut(m.text))]
}

const PUBLIC_ID = /(?<![\p{L}\p{N}_-])(?:CVE-\d{4}-\d{4,19}|GHSA(?:-[23456789cfghjmpqrvwx]{4}){3})(?![\p{L}\p{N}_-])/giu

interface Sign {
  id: string
  /** For two, and for more. */
  why: [two: string, more: string]
}
const KEY = 'key '
const keySign = (key: string): string => `${KEY}${key}`
const named = (what: string, how = 'name'): Sign['why'] => [`both ${how} ${what}`, `all ${how} ${what}`]

/** Whether it is the thread with the message that the link leads to. */
function hasMessage(ref: SlackRef, { channelId, threadTs, messageTs }: SlackLink): boolean {
  const its = threadIdOf(ref)
  const hasIt = ref.messages?.some((m) => m.ts === messageTs) ?? false
  // A direct message is about many things: there it has to be that very message.
  return its?.channelId === channelId && (hasIt || (!isDirectMessage(channelId) && placeOfId(its) === placeOfId({ channelId, threadTs: threadTs ?? messageTs })))
}

/** What the user has made a ticket of its own says nothing of any other work, also once they have joined it to one. */
export const speaks = (t: Ticket): boolean => !t.ownTicket

interface Named {
  /** Keys, pull requests and public ids, each once. */
  signs: Sign[]
  /** Links to a message in another thread. */
  threads: SlackLink[]
  /** Whether it says by these which work it is about. */
  isClear: boolean
}
/**
 * What a ticket names. An issue is about what it names, but for keys: in its words these are other issues, such as its epic or one that blocks it. A talk
 * that names one thing is about that. With more it is a list, or names one in passing, and no rule knows which: Haiku reads it.
 */
function namedBy(t: Ticket, jira: readonly Ticket[]): Named {
  const texts = textsOf(t)
  const isIssue = t.source === 'jira'
  const links = [...(t.url === undefined ? [] : [t.url]), ...texts].flatMap(linksIn)
  const signs = [
    ...(isIssue ? [t.key.toUpperCase()] : keysNamed(texts, jira)).map((key) => ({ id: keySign(key), why: named(key) })),
    ...links.flatMap((l) => parsePull(l) ?? []).map((p) => ({ id: `pull ${p.url.toLowerCase()}`, why: named(shortName(p), 'link to') })),
    ...texts.flatMap((text) => text.match(PUBLIC_ID) ?? []).map((id) => ({ id: `id ${id.toUpperCase()}`, why: named(id.toUpperCase()) }))
  ]
  const threads = texts.flatMap(linksIn).flatMap((l) => parseSlackLink(l) ?? []).filter((l) => !slackRefs(t).some((ref) => hasMessage(ref, l)))
  const once = [...new Map(signs.map((s) => [s.id, s])).values()]
  const places = new Set(threads.map((l) => placeOfId({ channelId: l.channelId, threadTs: l.threadTs ?? l.messageTs })))
  return { signs: once, threads, isClear: isIssue || once.length + places.size === 1 }
}

/**
 * Open, not one that the user made of a thread to have it by itself, and nothing in it that is refused by hand too: what another version of the app has
 * joined in a way of its own, and one of which nobody knows yet whether Jira has made an issue for it.
 */
const canJoin = (row: Ticket): boolean => !row.done && !row.ownTicket && !partsOf(row).some((t) => isUnknownJoin(t) || t.jiraNew?.isOpen === true)
const openRows = (tickets: readonly Ticket[]): Ticket[] => rowsFrom(tickets).filter(canJoin)

/** An issue that the user has had made for a ticket, and that was found too late to be joined by that press. */
function madeForOthers(tickets: readonly Ticket[]): Match[] {
  const { rowOf } = whereRowsStand(tickets)
  const keyOf = new Map(tickets.map((t) => [t.id, t.key]))
  return visibleTickets(tickets).flatMap(({ id, key, source, madeFor }): Match[] => {
    const [its, other] = [rowOf.get(id), madeFor === undefined ? undefined : rowOf.get(madeFor)]
    return source !== 'jira' || its === undefined || other === undefined || its === other ? [] : [{ ids: [its, other], why: `you made ${key} for ${keyOf.get(madeFor!)}`, by: 'rule', isSure: true, isMadeFor: true }]
  })
}

/** By fixed rules, and without a call. `tickets`: all there are. */
export function matchesByRule(tickets: readonly Ticket[]): Match[] {
  const jira = visibleTickets(tickets).filter((t) => t.source === 'jira')
  const parts = rowsFrom(tickets).flatMap((row) => partsOf(row).filter(speaks).map((t) => ({ row, t, by: namedBy(t, jira) })))
  // Of a key nothing follows when its ticket is over, or not one of the user's.
  const open = new Set(parts.filter(({ row, t }) => t.source === 'jira' && !t.done && canJoin(row)).map(({ t }) => keySign(t.key.toUpperCase())))
  const bySign = new Map<string, { sign: Sign; rows: Ticket[]; tickets: number }>()
  for (const { row, by } of parts) {
    for (const sign of by.signs) {
      const known = bySign.get(sign.id) ?? { sign, rows: [], tickets: 0 }
      if (by.isClear && canJoin(row) && !known.rows.includes(row)) known.rows.push(row)
      // Done ones, and those with a list, count too for what stands everywhere.
      known.tickets++
      bySign.set(sign.id, known)
    }
  }
  // What the user has done himself first: of two that say the same it is the one that counts.
  const found = madeForOthers(tickets)
  found.push(
    ...[...bySign.values()].flatMap(({ sign, rows, tickets: n }): Match[] =>
      rows.length < 2 || n > MAX_ALIKE || (sign.id.startsWith(KEY) && !open.has(sign.id)) ? [] : [{ ids: rows.map((t) => t.id), why: sign.why[rows.length === 2 ? 0 : 1], by: 'rule', isSure: true }]
    )
  )
  const links = parts.filter(({ row, by }) => by.isClear && by.threads.length > 0 && canJoin(row))
  for (const to of openRows(tickets)) {
    const refs = partsOf(to).filter(speaks).flatMap(slackRefs)
    const from = [...new Set(links.filter(({ row, by }) => row.id !== to.id && by.threads.some((l) => refs.some((ref) => hasMessage(ref, l)))).map(({ row }) => row))]
    if (from.length === 0 || from.length >= MAX_ALIKE) continue
    const why = from.length === 1 ? `${from[0]!.key} links to the thread of ${to.key}` : `the others link to the thread of ${to.key}`
    found.push({ ids: [to, ...from].map((t) => t.id), why, by: 'rule', isSure: true })
  }
  return found
}

const isIn = (a: readonly string[], b: readonly string[]): boolean => a.every((id) => b.includes(id))
/** Without those that a larger one has whole, unless that one is less sure. The surest first, then the largest. */
function without(found: readonly Match[]): Match[] {
  const order = found.toSorted((a, b) => Number(b.isSure) - Number(a.isSure) || b.ids.length - a.ids.length)
  return order.filter((m, i) => !order.slice(0, i).some((x) => isIn(m.ids, x.ids)))
}

/** Parts in which no two are `apart`. The first that has room takes the next one. */
function split(rows: readonly Ticket[], isApart: (a: Ticket, b: Ticket) => boolean): Ticket[][] {
  const parts: Ticket[][] = []
  for (const row of rows) {
    const its = parts.find((p) => !p.some((x) => isApart(x, row)))
    if (its) its.push(row)
    else parts.push([row])
  }
  return parts
}

const isFromChat = (row: Ticket): boolean => partsOf(row).some((t) => t.source === 'slack')

/** By the id of each row all that stand in it, those too that went into one of its tickets. */
function membersOf(rowOf: ReadonlyMap<string, string>): Map<string, string[]> {
  const members = new Map<string, string[]>()
  for (const [id, row] of rowOf) {
    const its = members.get(row)
    if (its) its.push(id)
    else members.set(row, [id])
  }
  return members
}

/** Whom the user is asked about, and what each page says. `tickets`: all there are, as they are now. */
export function standingOf(found: readonly Match[], tickets: readonly Ticket[], { apart, asked }: MatchMemory): Pick<MatchView, 'question' | 'lines'> {
  const rows = new Map(openRows(tickets).map((t) => [t.id, t]))
  const { rowOf } = whereRowsStand(tickets)
  const members = membersOf(rowOf)
  const silent = new Set(tickets.filter((t) => !speaks(t)).map((t) => t.id))
  const has = (set: ReadonlySet<string>) => (a: Ticket, b: Ticket): boolean => members.get(a.id)!.some((x) => members.get(b.id)!.some((y) => set.has(pairOf(x, y))))
  // Those that the user keeps side by side are known to be the same work: there is nothing to ask.
  const beside = tickets.flatMap((t) => besidesOf(t).map((id) => pairOf(t.id, id)))
  const [isApart, wasAsked] = [has(new Set([...apart, ...beside])), has(asked)]
  const now = found.map((m) => ({ ...m, ids: [...new Set(m.ids.filter((id) => !silent.has(id)).map((id) => rowOf.get(id) ?? id))].filter((id) => rows.has(id)) })).filter((m) => m.ids.length > 1)
  const matches = without(now).map((m) => ({ ...m, rows: m.ids.map((id) => rows.get(id)!) }))

  const question: AskedGroup[] = []
  const taken = new Set<string>()
  for (const { rows: its, why, by, isSure, isMadeFor } of matches) {
    if (!isSure) continue
    const free = its.filter((t) => !taken.has(t.id))
    for (const part of split(free, (a, b) => isApart(a, b) || wasAsked(a, b))) {
      if (part.length < 2 || !(isMadeFor || part.some(isFromChat))) continue
      part.forEach((t) => taken.add(t.id))
      question.push({ ids: part.map((t) => t.id), why, by, among: its.map((t) => t.id) })
    }
  }

  const lines: MatchView['lines'] = {}
  for (const row of rows.values()) {
    for (const { rows: its, why, by } of matches) {
      const others = its.includes(row) ? its.filter((t) => t !== row && !isApart(t, row)) : []
      if (others.length === 0) continue
      const [first = []] = split([row, ...others], isApart)
      lines[row.id] = { ids: first.slice(1).map((t) => t.id), why, by }
      break
    }
  }
  return { question, lines }
}

/**
 * Of the rows in which these tickets stand now, each ticket of one with each of another: whoever keeps two rows apart, or was asked about them, has
 * all of these. So it holds when one of them has another lead later, or goes into another ticket.
 */
export function pairsBetween(ids: readonly string[], tickets: readonly Ticket[]): string[] {
  const { rowOf } = whereRowsStand(tickets)
  const members = membersOf(rowOf)
  const rows = [...new Set(ids.map((id) => rowOf.get(id) ?? id))].map((row) => members.get(row) ?? [row])
  return rows.flatMap((a, i) => rows.slice(i + 1).flatMap((b) => a.flatMap((x) => b.map((y) => pairOf(x, y)))))
}
