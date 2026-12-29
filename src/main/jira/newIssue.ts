// A ticket for which the app has asked Jira for an issue, while nobody knows which issue that is: which ones it may be, and what becomes
// of the ticket once it is known. Pure.
import { plainText } from '@shared/sanitize'
import { isIssueOf, type JiraProject, type NewIssueMark } from '@shared/newTicket'
import { isSameText } from '@shared/slackReply'
import { toMs } from '@shared/sourceTime'
import type { Ticket } from '@shared/ticket'
import type { JiraSyncInput } from '../server/mcpTools'
import { nameOf } from './jiraCloud'
import { withChange } from './recentChange'

/** Jira's clock and the Mac's are not the same. */
const CLOCKS_MS = 2 * 60_000
export const MAX_MAYBE = 5
/** So long after the user said that it is not there, an issue with that title may be it all the same. */
const SAID_MS = 24 * 60 * 60_000

type Listed = Pick<JiraSyncInput['tickets'][number], 'key' | 'title' | 'url' | 'created'>

export const hostOf = (url = ''): string | undefined => (URL.canParse(url) ? new URL(url).host : undefined)
const keyOf = (key: string): string => plainText(key).toUpperCase()

/** Made at the click or later, as far as the list says when. */
const isFresh = (mark: NewIssueMark, { created }: Listed): boolean => {
  const at = toMs(created)
  return Number.isNaN(at) || at >= mark.at - CLOCKS_MS
}
const isOfMark = (mark: NewIssueMark, j: Listed): boolean =>
  isIssueOf(mark, keyOf(j.key)) && (hostOf(j.url) ?? mark.site) === mark.site && !(mark.others ?? []).includes(keyOf(j.key)) && isFresh(mark, j)

/** For what the app has read in Jira itself: the very same title. Jira takes spaces at the ends away, and may do so with double ones. */
const isIt = (mark: NewIssueMark, j: Listed): boolean => isOfMark(mark, j) && !Number.isNaN(toMs(j.created)) && plainText(j.title) === plainText(mark.title)

/** The issues of the project that the app knows already, from tickets of every kind. None of these is ever the new one. */
export function knownKeys(tickets: readonly Ticket[], project: JiraProject): string[] {
  const keys = tickets.flatMap(({ source, key, url, parent, jiraNew }) => [
    ...(source === 'jira' && (hostOf(url) ?? project.site) === project.site ? [key, ...(parent ? [parent.key] : [])] : []),
    ...(jiraNew?.site === project.site ? [...(jiraNew.maybe ?? []), ...(jiraNew.others ?? [])] : [])
  ])
  return [...new Set(keys.map(keyOf))].filter((key) => isIssueOf(project, key))
}

/**
 * Which of the issues that the app has read in Jira may be the new one. `sure`: there is one alone, and it was made at the click or later;
 * whatever was there before it, by whatever clock, the user is asked about.
 */
export function newOnes<T extends Listed>(mark: NewIssueMark, read: readonly T[]): { keys: string[]; sure?: T } {
  const its = read.filter((j) => isIt(mark, j))
  const [only] = its
  return { keys: its.map((j) => keyOf(j.key)), ...(only && its.length === 1 && toMs(only.created) >= mark.at && { sure: only }) }
}

/**
 * For a list that a model may have written: the same words are enough for it to be held back. Each such issue, with the ticket that it may
 * be of. A done ticket says nothing: whoever closed it is through with it, and would not see what is asked there.
 */
export function heldBack(tickets: readonly Ticket[], listed: readonly Listed[], now: number): Map<string, string> {
  const has = new Set(tickets.filter((t) => t.source === 'jira').map((t) => keyOf(t.key)))
  const open = tickets.filter((t) => t.jiraNew !== undefined && t.jiraNew.failed === undefined && !t.done && t.source === 'manual' && t.mergedInto === undefined)
  if (open.length === 0) return new Map()
  return new Map(
    listed.flatMap((j) => {
      const mayBe = ({ jiraNew: mark }: Ticket): boolean =>
        // What a ticket asks about has none of its own beside it, however long that takes.
        mark!.maybe?.includes(keyOf(j.key)) || (now - (mark!.saidAt ?? now) < SAID_MS && isOfMark(mark!, j) && isSameText(j.title, mark!.title))
      const its = has.has(keyOf(j.key)) ? undefined : open.find(mayBe)
      return its ? [[keyOf(j.key), its.id] as const] : []
    })
  )
}

/** With one more issue that it may be. The same object when it is known, or when the user has ruled it out. */
export function withMaybe(t: Ticket, keys: readonly string[]): Ticket {
  const { jiraNew } = t
  if (!jiraNew) return t
  const more = keys.filter((k) => !jiraNew.maybe?.includes(k) && !jiraNew.others?.includes(k))
  return more.length === 0 ? t : { ...t, jiraNew: { ...jiraNew, maybe: [...(jiraNew.maybe ?? []), ...more].slice(0, MAX_MAYBE) } }
}

/** The user is to say whether it is one of these, also of one that has a ticket by now: a list was quicker. */
export function asking(t: Ticket, keys: readonly string[]): Ticket {
  const { jiraNew } = t
  return jiraNew ? withMaybe({ ...t, jiraNew: { ...jiraNew, others: jiraNew.others?.filter((k) => !keys.includes(k)) } }, keys) : t
}

function withoutMark(t: Ticket): Ticket {
  const next = { ...t }
  delete next.jiraNew
  return next
}

/** The user has said that it is not in Jira, or that none of those is it. An issue that a list brings within a day is asked about again. */
export function notThere(t: Ticket, now: number): Ticket {
  if (!t.jiraNew) return t
  if (t.jiraNew.failed !== undefined) return withoutMark(t)
  const { maybe = [], others = [], ...rest } = t.jiraNew
  const next: NewIssueMark = { ...rest, saidAt: now, ...(maybe.length + others.length > 0 && { others: [...others, ...maybe] }) }
  delete next.isOpen
  return { ...t, jiraNew: next }
}

/**
 * The ticket as the issue that Jira made for it. All that was done with it stays. For some minutes a list that was read before does not
 * know the issue, so it is noted as just changed: such a list says nothing of it (recentChange.ts).
 */
export function asIssue(t: Ticket, { key, status, title }: { key: string; status?: string; title?: string }, now: number): Ticket {
  const { jiraNew, ...rest } = t
  if (!jiraNew) return t
  return {
    ...withChange(rest, { at: now, from: [] }),
    source: 'jira',
    key,
    firstKey: t.key,
    ...(jiraNew.for !== undefined && { madeFor: jiraNew.for }),
    title: title ?? jiraNew.title,
    url: `https://${jiraNew.site}/browse/${key}`,
    ...(status !== undefined && nameOf(status) !== '' && { sourceStatus: nameOf(status) }),
    sourceTime: { at: jiraNew.at, kind: 'created' },
    updatedAt: Math.max(t.updatedAt, now)
  }
}
