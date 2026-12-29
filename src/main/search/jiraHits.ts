// What a Jira search has found, read from the tool's own answer: Atlassian's connector before December 2026, and the one that took its
// place, which wraps its answers in `data`.
import * as z from 'zod'
import { ISSUE_KEY_PATTERN } from '@shared/jiraMoves'
import { plainText } from '@shared/sanitize'
import { toMs } from '@shared/sourceTime'
import { categoryNamed, categoryOf, nameOf, type JiraTickets } from '../jira/jiraCloud'
import { objectsIn, saysNoSuchKey, speaksOfError } from './answers'
import type { FoundHit } from './slackHits'

export type FoundIssue = JiraTickets[number]
export interface JiraHit {
  hit: FoundHit
  /** What a ticket is made of. */
  issue: FoundIssue
}

const named = z.object({ name: z.string() })
/** Who has an issue: null for nobody. What nobody was asked for, or what is no name, says nothing. */
const ownerSchema = z
  .union([z.null(), z.string(), z.object({ displayName: z.string() }).transform((o) => o.displayName), named.transform((o) => o.name)])
  .transform((name) => (name === null ? null : nameOf(name) || undefined))
  .optional()
  .catch(undefined)
const issueSchema = z.object({
  key: z.string().regex(ISSUE_KEY_PATTERN),
  fields: z.object({
    summary: z.string().nullish().catch(undefined),
    status: named.extend({ statusCategory: z.object({ key: z.string().optional(), name: z.string().optional() }).nullish().catch(undefined) }).nullish().catch(undefined),
    priority: named.nullish().catch(undefined),
    updated: z.string().nullish().catch(undefined),
    created: z.string().nullish().catch(undefined),
    assignee: ownerSchema
  })
})

/** The entries of an answer's own list of issues: the list itself, or its `nodes`. Undefined for a list in another form. */
function entriesOf(answer: object): unknown[] | undefined {
  const list = (answer as { issues?: unknown }).issues
  const inner = typeof list === 'object' && list !== null && 'nodes' in list ? list.nodes : list
  return Array.isArray(inner) ? inner : undefined
}

/** Whether an answer says that there are issues, or may be, though its list is empty. */
const saysMore = (o: object): boolean =>
  Object.entries(o).some(
    ([name, value]) =>
      (['total', 'totalCount', 'remainingCount'].includes(name) && Number(value) > 0) || (name === 'isLast' && value === false) || (name === 'hasNextPage' && value === true) || (name === 'nextPageToken' && Boolean(value))
  )

/** One issue as a hit. Its address is the one that was searched, never one from the answer. */
export function jiraHit(issue: FoundIssue, owner?: string | null): JiraHit {
  const at = toMs(issue.updated)
  const title = plainText(issue.title)
  return {
    hit: { source: 'jira', url: issue.url, text: title, where: issue.key, status: plainText(issue.status), ...(owner !== undefined && { owner }), ...(at > 0 && { at }), ...(issue.statusCategory === 'done' && { noTicket: 'done' as const }) },
    issue
  }
}

/** The newest first, and each issue once. */
const newestFirst = (hits: readonly JiraHit[]): JiraHit[] =>
  [...new Map(hits.map((h) => [h.issue.key, h] as const)).values()].sort((a, b) => (b.hit.at ?? 0) - (a.hit.at ?? 0))

/** The hits of an answer. `site`: the one that was searched. `key`: the one that was asked for. Undefined when it cannot be read: that is not the same as nothing found. */
export function jiraHitsIn(texts: readonly string[], site: string, key?: string): { hits: JiraHit[]; unread: number; noSuchKey?: true } | undefined {
  const objects = texts.flatMap(objectsIn)
  const lists = objects.filter((o) => 'issues' in o).map(entriesOf)
  const refusals = objects.filter((o) => 'errorMessages' in o)
  const isNoSuchKey = key !== undefined && refusals.length > 0 && refusals.every((o) => saysNoSuchKey(JSON.stringify(o), key))
  if (isNoSuchKey && lists.every((l) => l?.length === 0) && !objects.some(saysMore)) return { hits: [], unread: 0, noSuchKey: true }
  // The connector can have Jira's answer in a text of its own error.
  if (key !== undefined && lists.length === 0 && speaksOfError(texts) && saysNoSuchKey(texts.join('\n'), key)) return { hits: [], unread: 0, noSuchKey: true }
  // Without a list, or with one in another form, nobody knows how many there are.
  if (lists.length === 0 || lists.includes(undefined)) return undefined
  const entries = lists.flatMap((l) => l ?? [])
  if (entries.length === 0 && (speaksOfError(texts) || objects.some(saysMore))) return undefined
  const hits = entries.flatMap((o): JiraHit[] => {
    const { data } = issueSchema.safeParse(o)
    if (!data) return []
    const { key, fields } = data
    const { key: category, name } = fields.status?.statusCategory ?? {}
    const statusCategory = category === undefined ? categoryNamed(name) : categoryOf(category)
    const issue: FoundIssue = {
      key,
      title: fields.summary ?? key,
      status: fields.status?.name ?? 'Unknown',
      ...(statusCategory !== undefined && { statusCategory }),
      ...(fields.priority && { priority: fields.priority.name }),
      url: `https://${site}/browse/${key}`,
      updated: fields.updated ?? '',
      ...(fields.created && { created: fields.created })
    }
    return [jiraHit(issue, fields.assignee)]
  })
  if (hits.length === 0 && entries.length > 0) return undefined
  return { hits: newestFirst(hits), unread: entries.length - hits.length }
}
