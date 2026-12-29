// A search in all of Slack or Jira, which a click starts and main makes (src/main/search/). Nothing of what it finds is saved but the
// tickets that the user makes of it.
import { byId, homeOf, threadWith, visibleTickets } from './sameWork'
import { isDirectMessage } from './slackLink'
import type { Ticket } from './ticket'

export type OutsideSource = 'slack' | 'jira'
export const OUTSIDE_SOURCES = ['slack', 'jira'] as const satisfies readonly OutsideSource[]
/** As many as Slack's search gives at one time. */
export const MAX_HITS = 20
export const MAX_SEARCH_CHARS = 200

/** Whether it can be searched now, and how: with the user's Jira token, or by a background run of Claude Code, which takes a part of the usage limit. `site`: the address of the Jira that is searched. */
export type OutsideWay = { ok: true; via: 'api' | 'claude'; publicOnly?: true; site?: string } | { ok: false; reason: string }
export type OutsideWays = Record<OutsideSource, OutsideWay>

/** One message or issue, as Slack or Jira gave it: words of other people. */
export interface OutsideHit {
  /** By this the window names it to main, which has it still. */
  id: string
  source: OutsideSource
  /** "Open in Slack" or "Open in Jira". */
  url: string
  /** A message with Slack's own marks, or the title of an issue. */
  text: string
  /** Who wrote it. Slack only. */
  who?: string
  /** The user wrote it. */
  mine?: true
  /** An app wrote it, as Slack says. */
  byApp?: true
  /** "#payments", whose a direct message is, or the key of an issue. */
  where: string
  at?: number
  status?: string
  /** Who has the issue, null for nobody. Absent where Jira did not say it, and in a search, which does not ask. */
  owner?: string | null
  /** Which message it is. Slack only. */
  slack?: { channelId: string; ts: string; threadTs?: string }
  noTicket?: NoTicket
}

/** Why no ticket is made of a hit: the user wrote it, the issue is done, or nobody knows yet who the user is, and so whether it is their own. */
export type NoTicket = 'mine' | 'done' | 'who'
export const NO_TICKET: Record<NoTicket, string> = {
  mine: 'No ticket is made of your own message.',
  done: 'No ticket is made of an issue that is done.',
  who: 'The app does not know yet which messages are yours. Once a check has read Slack, search again to make a ticket.'
}

/** `unread`: hits that the app could not read, and so does not show. `site`: of Jira, the one that was searched. */
export type OutsideResult = { ok: true; hits: OutsideHit[]; unread: number; site?: string } | { ok: false; reason: string; isStopped?: true }
export type OutsideTicket = { ok: true; ticketId: string } | { ok: false; reason: string }

const siteOf = (url: string | undefined): string | undefined => (url !== undefined && URL.canParse(url) ? new URL(url).host : undefined)

/**
 * The ticket that a hit is already. In a direct message each message is for itself; a thread of a channel is one. An issue is the ticket with its key
 * on that site, or else one without an address, as the app keeps one of each key, or one that the user made by hand. `tickets`: with those that went
 * into another one, which leads there.
 */
export function ticketOf(hit: OutsideHit, tickets: readonly Ticket[]): Ticket | undefined {
  const { slack } = hit
  if (!slack) {
    const its = tickets.filter((t) => t.key.toUpperCase() === hit.where)
    const from = (site: string | undefined) => its.find((t) => t.source === 'jira' && siteOf(t.url) === site)
    const own = from(siteOf(hit.url)) ?? from(undefined) ?? its.find((t) => t.source === 'manual')
    return own && homeOf(byId(tickets), own.id)
  }
  const shown = visibleTickets(tickets)
  const id = { channelId: slack.channelId, threadTs: slack.threadTs ?? slack.ts }
  return shown.find((t) => {
    const ref = threadWith(t, id)
    if (!ref || !isDirectMessage(slack.channelId)) return ref !== undefined
    return ref.messages?.some((m) => m.ts === slack.ts) === true || ref.leftOut?.includes(slack.ts) === true
  })
}
