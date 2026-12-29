// When a ticket's message was sent, or its issue created or assigned, as the source says. A ticket's createdAt and
// updatedAt are the app's own clocks and say something else: when the app saved it.
import * as z from 'zod'
import { parseSlackLink, slackTsToMs } from './slackLink'
import type { SlackRef, Ticket } from './ticket'

export type SourceTimeKind = 'sent' | 'created' | 'assigned'

export interface SourceTime {
  /** In milliseconds. */
  at: number
  kind: SourceTimeKind
}

/** How far the source's clock may be ahead of this Mac's. */
const CLOCK_SKEW_MS = 5 * 60_000

/** A real date and time with its time zone: without one it would mean another moment on another Mac. */
const zonedTime = z.iso.datetime({ offset: true })

/** In milliseconds, from an ISO date with a time zone or a number of them. NaN for anything else. */
export function toMs(raw: string | number | undefined): number {
  // Through a Date: a number it cannot hold is no moment.
  if (typeof raw === 'number') return new Date(raw).getTime()
  // The type says so, but this also reads what an API answered: one odd value costs one time, not the sync.
  if (typeof raw !== 'string') return NaN
  // Jira writes +0530, without the colon that ISO dates have, and its connector leaves the seconds out: 2026-12-09T20:15-0800.
  const iso = zonedTime.safeParse(raw.replace(/([+-]\d{2})(\d{2})$/, '$1:$2').replace(/(T\d{2}:\d{2})(?=Z$|[+-]\d{2}:\d{2}$)/, '$1:00'))
  return iso.success ? Date.parse(iso.data) : NaN
}

/** From an ISO date with a time zone, or milliseconds. Undefined when it is missing, no date, or later than now. */
export function sourceTimeFrom(raw: string | number | undefined, kind: SourceTimeKind, now: number): SourceTime | undefined {
  const at = toMs(raw)
  return at > 0 && at <= now + CLOCK_SKEW_MS ? { at, kind } : undefined
}

/** The time of a ticket. Where its row shows a message, that one's own time goes first (`rowTime` in the window). */
export function ticketTime(t: Pick<Ticket, 'sourceTime' | 'createdAt'>): number {
  return t.sourceTime?.at ?? t.createdAt
}

const placed = (ref: SlackRef): SlackRef => {
  const link = ref.channelId === undefined ? parseSlackLink(ref.permalink) : undefined
  return link ? { ...ref, channelId: link.channelId } : ref
}

/**
 * A Slack ticket with the channelId and sourceTime that its saved link gives, for those it does not have yet, and any ticket with
 * the channelIds of the threads attached to it: an older version drops those of Teams. A link from the future gives only the
 * channelId. The same object when nothing changes. Never throws: it runs on every ticket that is read. Not for
 * `list.map(withSourceFields)`: the index would become `now`.
 */
export function withSourceFields(ticket: Ticket, now = Date.now()): Ticket {
  const t = ticket.linked?.some((ref) => ref.channelId === undefined && parseSlackLink(ref.permalink)) ? { ...ticket, linked: ticket.linked.map(placed) } : ticket
  if (t.source !== 'slack' || !t.slack) return t
  const isPlaced = t.slack.channelId !== undefined
  if (isPlaced && t.sourceTime) return t
  const link = parseSlackLink(t.slack.permalink)
  if (!link) return t
  // The message's own time: threadTs is when its thread began.
  const sourceTime = t.sourceTime ?? sourceTimeFrom(slackTsToMs(link.messageTs), 'sent', now)
  if (isPlaced && !sourceTime) return t
  return {
    ...t,
    ...(!isPlaced && { slack: placed(t.slack) }),
    ...(sourceTime && { sourceTime })
  }
}
