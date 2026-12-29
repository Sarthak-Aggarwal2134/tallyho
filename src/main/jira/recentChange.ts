// What a ticket remembers of a change of its Jira status from the app (`jiraChange`). Before the change is sent it gets a mark,
// so that whatever ends the app then, the next start knows to ask Jira. Afterwards it knows for ten minutes which statuses were
// replaced: a list that was read around then can still have one, as Jira's search lags behind the issue. Pure.
import { isStatusKnown } from '@shared/jira'
import type { Ticket } from '@shared/ticket'

type Change = NonNullable<Ticket['jiraChange']>

export const LISTS_LAG_MS = 10 * 60_000
/** How often the app reads the issue by itself for one change, over all its starts: one that cannot be read must not cost a run at each. */
export const MAX_TRIES = 3

const isRecent = (c: Change | undefined, now: number): c is Change => c !== undefined && Math.abs(now - c.at) < LISTS_LAG_MS

export function withChange(t: Ticket, jiraChange: Change | undefined): Ticket {
  const next = { ...t, jiraChange }
  if (!jiraChange) delete next.jiraChange
  return next
}

/** Marked, before a change is sent. `replaced`: the status it is to replace, in Jira's own words. */
export function sending(t: Ticket, replaced: string | undefined, now: number): Ticket {
  const before = isRecent(t.jiraChange, now) ? t.jiraChange.from : []
  return withChange(t, { at: now, from: [...new Set([...before, ...(replaced === undefined ? [] : [replaced])])], isOpen: true })
}

/** One more try to find out, counted before it begins: the app may not live to see its end. */
export const trying = (t: Ticket): Ticket => (t.jiraChange?.isOpen ? withChange(t, { ...t.jiraChange, tries: (t.jiraChange.tries ?? 0) + 1 }) : t)

/** The app tries no more. That the status is not known stays: at the start of the app nobody was there to be told. */
export const givenUp = (t: Ticket): Ticket => (t.jiraChange?.isOpen ? withChange(t, { at: t.jiraChange.at, from: t.jiraChange.from, isLost: true }) : t)

/** With the status that a read of the issue itself gave. It closes the mark, and is counted from then when the status is new. */
export function withStatus(t: Ticket, status: string, now: number): Ticket {
  const isNew = status !== t.sourceStatus
  const change = t.jiraChange
  const wasUnknown = !isStatusKnown(t)
  const from = change && (wasUnknown || isRecent(change, now)) ? change.from.filter((s) => s !== status) : []
  const next = withChange(t, change && from.length > 0 ? { at: isNew && wasUnknown ? now : change.at, from } : undefined)
  return isNew ? { ...next, sourceStatus: status, updatedAt: Math.max(t.updatedAt, now) } : next
}

/** Whether a list says something old of the ticket. `listed`: the status it has there; undefined when the list does not have it. */
export const isOutdated = (t: Ticket, listed: string | undefined, now: number): boolean =>
  isRecent(t.jiraChange, now) && (listed === undefined || t.jiraChange.from.includes(listed))

/** Whether a list that has a status for the ticket answers what nobody saw: it does once it cannot be older than the change. */
export const isAnsweredByList = (t: Ticket, listed: string | undefined, now: number): boolean => listed !== undefined && !isStatusKnown(t) && !isRecent(t.jiraChange, now)
