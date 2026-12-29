// Everybody's tasks under an epic, as Jira has them: the pages that the app asks for with a token, and what is read of an answer, whichever way
// it came. Whether it may be asked at all, one at a time and beside no check, says outsideSearch.ts.
import { MAX_EPIC_TASKS } from '@shared/epicTasks'
import type { JiraCredentials } from '@shared/jira'
import { searchPage } from '../jira/jiraCloud'
import { afterThis } from '../watcher/jiraFound'
import { objectsIn } from './answers'
import { jiraHitsIn, type JiraHit } from './jiraHits'
import { epicJql } from './searchCall'

/** With a token: as many as Jira gives at one time for a list like that. */
export const TOKEN_PAGE = 100
/** Jira may give less than was asked for. So it ends by this too, and within two minutes, as a check that is due waits for it. */
const MAX_REQUESTS = 5

interface Page {
  issues?: unknown
  nextPageToken?: unknown
  isLast?: unknown
}

export interface Pages {
  /** Each is a list of texts, as a run gives it. */
  pages: string[][]
  /** What went wrong with the page after them. */
  failed?: unknown
}

/**
 * The pages of Jira's answer, until it says that there is no more, or the app has as many as it reads. After `signal` no other page is asked for.
 * Rejects when the first one fails; when a later one does, what was read before it stays.
 */
export async function askJira(c: JiraCredentials, key: string, signal: AbortSignal, fetchImpl?: typeof fetch): Promise<Pages> {
  const pages: string[][] = []
  let left = MAX_EPIC_TASKS
  let pageToken: string | undefined
  do {
    let answer: unknown
    try {
      answer = await searchPage(c, epicJql(key), Math.min(TOKEN_PAGE, left), fetchImpl, { field: 'assignee', ...(pageToken !== undefined && { pageToken }) })
    } catch (failed) {
      if (pages.length === 0) throw failed
      return { pages, failed }
    }
    pages.push([JSON.stringify(answer)])
    const { issues, nextPageToken, isLast } = (typeof answer === 'object' && answer !== null ? answer : {}) as Page
    const count = Array.isArray(issues) ? issues.length : 0
    left -= count
    pageToken = count > 0 && isLast !== true && typeof nextPageToken === 'string' && nextPageToken !== '' ? nextPageToken : undefined
  } while (pageToken !== undefined && left > 0 && pages.length < MAX_REQUESTS && !signal.aborted)
  return { pages }
}

/** A total that Jira or the connector names, of all that it has. */
const totalsIn = (o: object): number[] => Object.entries(o).flatMap(([name, value]) => (['total', 'totalCount'].includes(name) && typeof value === 'number' ? [value] : []))

/**
 * The tasks in an answer, what changed last first. `asked`: how many a page could hold. Undefined when it cannot be read, which is not the same as
 * none. `hasMore`, in doubt true: something in the last page speaks of more, or it is full and shows no end, or it cannot be read; or a total is
 * above what was read, whatever else is said.
 */
export function tasksIn(pages: ReadonlyArray<readonly string[]>, site: string, key: string, asked: number): { hits: JiraHit[]; unread: number; hasMore: boolean } | undefined {
  const last = pages.at(-1) ?? []
  const [all, end] = [jiraHitsIn(pages.flat(), site), jiraHitsIn(last, site)]
  if (!all) return undefined
  const read = all.hits.length + all.unread
  const hasMore = !end || afterThis(last.flatMap(objectsIn), end.hits.length + end.unread, asked).hasMore || pages.flat().flatMap(objectsIn).flatMap(totalsIn).some((total) => total > read)
  // A `null` says "nobody" only where the answer names who has another one: a connector can have it for a field that it leaves out.
  const isNamed = all.hits.some(({ hit }) => typeof hit.owner === 'string')
  const known = ({ owner, ...hit }: JiraHit['hit']): JiraHit['hit'] => (owner === undefined || (owner === null && !isNamed) ? hit : { ...hit, owner })
  // It was found under this issue, so that is what stands above it.
  return { hits: all.hits.map(({ hit, issue }) => ({ hit: known(hit), issue: { ...issue, parent: { key } } })), unread: all.unread, hasMore }
}
