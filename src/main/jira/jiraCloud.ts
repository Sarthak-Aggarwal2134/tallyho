// Direct Jira Cloud access with the user's own API token (optional; without one the watcher's Claude Code run reads Jira).
// The token lives only in the main process, encrypted with the OS keychain (Electron safeStorage), and is never sent to the window.
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import * as z from 'zod'
import { ISSUE_KEY_PATTERN, MAY_HAVE_GONE_THROUGH, MOVE_ID_PATTERN, type JiraMove } from '@shared/jiraMoves'
import { plainText, stripHidden } from '@shared/sanitize'
import { toMs } from '@shared/sourceTime'
import { jiraCredentialsSchema, type JiraCredentials } from '@shared/jira'
import { shorten } from '@shared/text'
import { parentIn } from './parentIn'
import type { JiraStatusCategory, JiraSyncInput } from '../server/mcpTools'

export type { JiraCredentials }

type FetchLike = typeof fetch
export type JiraTickets = JiraSyncInput['tickets']

/** What the app remembers an issue by. `updated` changes with every change to the issue, a new assignee too. */
export interface JiraIssueRef {
  id: string
  key: string
  updated: string
}

/** At most this many issues per sync; more than this is a partial list, so nothing is marked missing. */
export const MAX_ISSUES = 200
const PAGE_SIZE = 100
const TIMEOUT_MS = 20_000
export const DESCRIPTION_CHARS = 4000
export const REJECTED = 'Jira rejected the token'
export const NO_SECURE_STORAGE = "Secure storage isn't available on this system"

export class JiraError extends Error {
  constructor(
    message: string,
    /** Asking the same again would get the same answer: a refusal, not a passing failure. */
    readonly lasting = false
  ) {
    super(message)
    this.name = 'JiraError'
  }
}

/** A change that was sent, and no answer says that it was refused: Jira may have made it. */
export class UnsureChangeError extends JiraError {}

/** Jira refused a change, and nothing was changed. `needsDetails`: it wants a field filled in, which only its own page can do. */
export class RefusedChangeError extends JiraError {
  constructor(
    message: string,
    readonly needsDetails = false
  ) {
    super(message)
  }
}

/** Jira did not take the query of a search. `said`: its answer as it came. `words`: what it says there, in one line for the user. */
export class RefusedSearchError extends JiraError {
  constructor(
    message: string,
    readonly said: string,
    readonly words?: string
  ) {
    super(message)
  }
}

/** Jira answered with a 429. The list is asked for again by itself; whoever does not try again says something else. */
export class PauseError extends JiraError {}

const UNEXPECTED = "Jira's answer wasn't what we expected"

const authHeader = (c: JiraCredentials): string => `Basic ${Buffer.from(`${c.email}:${c.token}`).toString('base64')}`

const getJson = (c: JiraCredentials, path: string, params: URLSearchParams, fetchImpl: FetchLike): Promise<unknown> =>
  request(c, `${path}?${params.toString()}`, { method: 'GET' }, fetchImpl)

const postJson = (c: JiraCredentials, path: string, body: unknown, fetchImpl: FetchLike): Promise<unknown> =>
  request(c, path, { method: 'POST', body: JSON.stringify(body) }, fetchImpl)

interface Sent {
  method: 'GET' | 'POST'
  body?: string
}

/** One request, never repeated. Rejects only when no answer came. */
async function send(c: JiraCredentials, path: string, init: Sent, fetchImpl: FetchLike): Promise<Response> {
  try {
    return await fetchImpl(`${c.site}${path}`, {
      ...init,
      headers: { Authorization: authHeader(c), Accept: 'application/json', ...(init.body !== undefined && { 'Content-Type': 'application/json' }) },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS)
    })
  } catch {
    // The message of a network error can name the URL; the token is only in a header, but keep it short and plain anyway.
    throw new JiraError("Couldn't reach Jira. Check the address and your connection.")
  }
}

async function request(c: JiraCredentials, path: string, init: Sent, fetchImpl: FetchLike): Promise<unknown> {
  return answerOf(await send(c, path, init, fetchImpl))
}

const httpError = (res: Response): string => `Jira answered with an error (HTTP ${res.status})`

async function answerOf(res: Response): Promise<unknown> {
  if (res.status === 401 || res.status === 403) throw new JiraError(REJECTED, res.status === 403)
  if (res.status === 404) throw new JiraError('Jira could not find that. Check the site address.', true)
  if (res.status === 429) throw new PauseError('Jira is asking us to slow down. Trying again later.')
  if (!res.ok) throw new JiraError(httpError(res))
  try {
    return await res.json()
  } catch {
    throw new JiraError(UNEXPECTED)
  }
}

const issueSchema = z.object({
  // Without its id an issue is still a ticket; the app only cannot ask when it was assigned.
  id: z.string().optional().catch(undefined),
  key: z.string(),
  fields: z.looseObject({
    summary: z.string().nullish(),
    status: z
      .object({ name: z.string(), statusCategory: z.object({ key: z.string() }).nullish() })
      .nullish(),
    // None of these is worth a ticket: an odd one is as good as none.
    priority: z.object({ name: z.string() }).nullish().catch(undefined),
    updated: z.string().nullish().catch(undefined),
    created: z.string().optional().catch(undefined)
  })
})
const searchPageSchema = z.object({
  // Each is parsed on its own: one that Jira describes oddly must not keep the others from the app.
  issues: z.array(z.unknown()),
  nextPageToken: z.string().nullish(),
  isLast: z.boolean().nullish()
})

/** Jira's status category key to the app's. Unknown keys (e.g. "undefined") give no category, so nothing is closed by guesswork. */
export function categoryOf(key: string | undefined): JiraStatusCategory | undefined {
  switch (key) {
    case 'new':
      return 'todo'
    case 'indeterminate':
      return 'in-progress'
    case 'done':
      return 'done'
    default:
      return undefined
  }
}

/** The same by the English name of the category, which is all that the new Jira connector may give. Jira has these three. */
const CATEGORY_NAMES = new Map<string | undefined, JiraStatusCategory>([['To Do', 'todo'], ['In Progress', 'in-progress'], ['Done', 'done']])
export const categoryNamed = (name: string | undefined): JiraStatusCategory | undefined => CATEGORY_NAMES.get(name)

const SEARCH_PATH = '/rest/api/3/search/jql'
/** Of a search in all of Jira. */
const HIT_FIELDS = 'summary,status,priority,updated,created'
const SEARCH_FIELDS = `${HIT_FIELDS},parent`

/**
 * GET /rest/api/3/search/jql (the enhanced search; the old /search is being removed), following nextPageToken. `issues` has
 * each ticket's id at Jira, which its history goes by. An issue that cannot be read is left out and counted in `unread`, and
 * the list is then not complete: its ticket is not missing. When that is every issue, the format changed, and it fails.
 */
export async function searchIssues(
  c: JiraCredentials,
  jql: string,
  fetchImpl: FetchLike = fetch
): Promise<{ tickets: JiraTickets; issues: JiraIssueRef[]; unread: number; complete: boolean }> {
  const tickets: JiraTickets = []
  const issues: JiraIssueRef[] = []
  let unread = 0
  let token: string | undefined
  let complete = true
  for (;;) {
    const params = new URLSearchParams({
      jql,
      fields: SEARCH_FIELDS,
      maxResults: String(Math.min(PAGE_SIZE, MAX_ISSUES - tickets.length - unread))
    })
    if (token !== undefined) params.set('nextPageToken', token)
    const parsed = searchPageSchema.safeParse(await getJson(c, SEARCH_PATH, params, fetchImpl))
    if (!parsed.success) throw new JiraError(UNEXPECTED)
    for (const raw of parsed.data.issues) {
      const { data: issue } = issueSchema.safeParse(raw)
      if (!issue) {
        unread++
        continue
      }
      const category = categoryOf(issue.fields.status?.statusCategory?.key)
      const updated = issue.fields.updated ?? ''
      if (issue.id !== undefined) issues.push({ id: issue.id, key: issue.key, updated })
      tickets.push({
        key: issue.key,
        title: issue.fields.summary ?? issue.key,
        status: issue.fields.status?.name ?? 'Unknown',
        ...(category !== undefined && { statusCategory: category }),
        ...(issue.fields.priority && { priority: issue.fields.priority.name }),
        url: `${c.site}/browse/${issue.key}`,
        parent: parentIn(issue.fields) ?? null,
        updated,
        ...(issue.fields.created !== undefined && { created: issue.fields.created })
      })
    }
    const next = parsed.data.nextPageToken || undefined
    if (parsed.data.isLast === true || next === undefined) break
    // Jira has more than the app reads, or says so with an empty page: either way this is not the whole list.
    if (parsed.data.issues.length === 0 || tickets.length + unread >= MAX_ISSUES) {
      complete = false
      break
    }
    token = next
  }
  if (unread > 0 && tickets.length === 0) throw new JiraError(UNEXPECTED)
  return { tickets, issues, unread, complete: complete && unread === 0 }
}

/**
 * One page of the same search as Jira gave it, for a search of the user: whether it says "nothing found" is read with care (jiraHits.ts).
 * `more`: another field than those of a hit, and the token of the page.
 */
export async function searchPage(c: JiraCredentials, jql: string, maxResults: number, fetchImpl: FetchLike = fetch, more: { field?: string; pageToken?: string } = {}): Promise<unknown> {
  const params = new URLSearchParams({ jql, fields: [HIT_FIELDS, more.field ?? []].flat().join(','), maxResults: String(maxResults), ...(more.pageToken !== undefined && { nextPageToken: more.pageToken }) })
  const res = await send(c, `${SEARCH_PATH}?${params.toString()}`, { method: 'GET' }, fetchImpl)
  if (res.status === 400) {
    const said = await res.text().catch(() => '')
    throw new RefusedSearchError(httpError(res), said, refusalOfJira(objectIn(said))?.said)
  }
  return answerOf(res)
}

/** The entries that have what is read here; an odd one is skipped. */
const goodOnes = <T>(entry: z.ZodType<T>) =>
  z.array(z.unknown()).transform((list) =>
    list.flatMap((e) => {
      const parsed = entry.safeParse(e)
      return parsed.success ? [parsed.data] : []
    })
  )
const changelogPageSchema = z.object({
  issueChangeLogs: goodOnes(
    z.object({
      issueId: z.string(),
      changeHistories: goodOnes(
        z.object({
          // Documented as a date; a number of milliseconds is read too.
          created: z.union([z.string(), z.number()]),
          items: goodOnes(z.object({ fieldId: z.string(), to: z.string() }))
        })
      )
    })
  ),
  nextPageToken: z.string().nullish()
})
const MAX_CHANGELOG_PAGES = 10

/**
 * When each issue was last assigned to the account, by key, as an ISO time. An issue that never was, such as one assigned
 * when it was created, is not in it. POST /rest/api/3/changelog/bulkfetch: all issues in one request, the oldest changes
 * first, so a read that has to stop early rejects instead of giving an earlier time as the last.
 */
export async function fetchAssignedTimes(
  c: JiraCredentials,
  issues: Array<{ id: string; key: string }>,
  accountId: string,
  fetchImpl: FetchLike = fetch
): Promise<Map<string, string>> {
  if (issues.length === 0) return new Map()
  const keyOf = new Map(issues.map((i) => [i.id, i.key]))
  const body = { fieldIds: ['assignee'], issueIdsOrKeys: [...new Set(issues.map((i) => i.key))], maxResults: 1000 }
  const latest = new Map<string, number>()
  let token: string | undefined
  for (let page = 0; page < MAX_CHANGELOG_PAGES; page++) {
    const answer = await postJson(c, '/rest/api/3/changelog/bulkfetch', { ...body, ...(token !== undefined && { nextPageToken: token }) }, fetchImpl)
    const parsed = changelogPageSchema.safeParse(answer)
    if (!parsed.success) throw new JiraError(UNEXPECTED)
    for (const { issueId, changeHistories } of parsed.data.issueChangeLogs) {
      const key = keyOf.get(issueId)
      if (key === undefined) continue
      for (const h of changeHistories) {
        const at = toMs(h.created)
        if (at > (latest.get(key) ?? 0) && h.items.some((i) => i.fieldId === 'assignee' && i.to === accountId)) latest.set(key, at)
      }
    }
    token = parsed.data.nextPageToken || undefined
    if (token === undefined) return new Map([...latest].map(([key, at]) => [key, new Date(at).toISOString()]))
  }
  throw new JiraError('Jira has more history for these tickets than the app reads', true)
}

/** Who the token belongs to: the cheapest call that proves the site, email and token work together. */
export async function whoAmIAccount(c: JiraCredentials, fetchImpl: FetchLike = fetch): Promise<{ name: string; accountId?: string }> {
  const body = z
    .object({ displayName: z.string().optional(), accountId: z.string().min(1).optional().catch(undefined) })
    .safeParse(await getJson(c, '/rest/api/3/myself', new URLSearchParams(), fetchImpl))
  if (!body.success) throw new JiraError(UNEXPECTED)
  const { displayName, accountId } = body.data
  return { name: displayName ?? c.email, ...(accountId !== undefined && { accountId }) }
}

export const whoAmI = async (c: JiraCredentials, fetchImpl: FetchLike = fetch): Promise<string> => (await whoAmIAccount(c, fetchImpl)).name

// Only leaf blocks end a line: containers (lists, quotes, panels) hold paragraphs that already do.
const BLOCKS = new Set(['paragraph', 'heading', 'codeBlock', 'tableRow', 'taskItem', 'decisionItem'])
type AdfNode = { type?: unknown; text?: unknown; attrs?: unknown; content?: unknown }

const headingLevel = (level: unknown): number => (typeof level === 'number' && Number.isInteger(level) ? Math.min(6, Math.max(1, level)) : 1)

function adfInto(node: unknown, out: string[]): void {
  if (typeof node !== 'object' || node === null) return
  const n = node as AdfNode
  const attrs = typeof n.attrs === 'object' && n.attrs !== null ? (n.attrs as Record<string, unknown>) : {}
  if (typeof n.text === 'string') out.push(n.text)
  else if (n.type === 'hardBreak') out.push('\n')
  else if (n.type === 'mention' || n.type === 'emoji') out.push(typeof attrs['text'] === 'string' ? attrs['text'] : '')
  else if (n.type === 'inlineCard' && typeof attrs['url'] === 'string') out.push(attrs['url'])
  if (Array.isArray(n.content)) {
    const block = typeof n.type === 'string' && BLOCKS.has(n.type)
    if (n.type === 'tableCell' || n.type === 'tableHeader') out.push('\t')
    // Markdown-style markers, so the sections of a description stay apart in plain text (the prompt finds the
    // acceptance criteria by them). Level 1 to 6; anything else is 1.
    if (n.type === 'heading') out.push(`${'#'.repeat(headingLevel(attrs['level']))} `)
    for (const child of n.content) adfInto(child, out)
    if (block) out.push('\n')
  } else if (n.type === 'rule') out.push('\n')
}

/**
 * Plain text of an Atlassian Document Format value (or a plain string from an older API). Text nodes only, no formatting,
 * except that each heading starts with `#` repeated by its level and a space.
 */
export function adfToText(doc: unknown): string {
  if (typeof doc === 'string') return sanitize(doc)
  const out: string[] = []
  adfInto(doc, out)
  return sanitize(out.join(''))
}

/**
 * Keeps newlines and tabs, drops every other control character: this text is pasted into a terminal, and an escape
 * sequence in it (such as the end of a bracketed paste) must not reach Claude Code as keystrokes.
 */
function sanitize(s: string): string {
  const clean = stripHidden(s).replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f\u0080-\u009f]/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return clean.length > DESCRIPTION_CHARS ? `${clean.slice(0, DESCRIPTION_CHARS)}...` : clean
}

const KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/

/** The ticket's description as plain text; '' when it has none. */
export async function fetchDescription(c: JiraCredentials, key: string, fetchImpl: FetchLike = fetch): Promise<string> {
  if (!KEY.test(key)) throw new JiraError('Not a Jira ticket key')
  const body = z
    .object({ fields: z.object({ description: z.unknown().optional() }) })
    .safeParse(await getJson(c, `/rest/api/3/issue/${encodeURIComponent(key)}`, new URLSearchParams({ fields: 'description' }), fetchImpl))
  if (!body.success) throw new JiraError(UNEXPECTED)
  return adfToText(body.data.fields.description ?? '')
}

// --- Changing the status --------------------------------------------------------------------------------------

const NAME_CHARS = 100
const REASON_CHARS = 200
/** A name from Jira as it is kept and shown: one line, without hidden characters, cut to size. */
export const nameOf = (s: string): string => shorten(plainText(s), NAME_CHARS)

/** Whether a field has to be filled in for a move. One that cannot be read counts: the issue then opens in Jira. */
const fieldSchema = z.object({ required: z.boolean(), hasDefaultValue: z.boolean().optional() }).transform((f) => f.required && f.hasDefaultValue !== true).catch(true)
const moveSchema = z.object({
  id: z.string().regex(MOVE_ID_PATTERN),
  name: z.string(),
  to: z.object({ name: z.string(), statusCategory: z.object({ key: z.string().optional(), name: z.string().optional().catch(undefined) }).nullish().catch(undefined) }),
  isAvailable: z.boolean().optional().catch(undefined),
  hasScreen: z.boolean().optional().catch(undefined),
  // Only there when they were asked for. Without them Jira itself refuses a move that needs more.
  fields: z.record(z.string(), fieldSchema).optional().catch(undefined)
})
const movesSchema = z.object({ transitions: z.array(z.unknown()) })

/**
 * The moves in Jira's own list, as its API and the Jira connector both give it. Undefined when this is no such list, and when
 * none of its entries can be read: that says nothing of what Jira allows.
 */
export function movesIn(json: unknown): JiraMove[] | undefined {
  const all = movesSchema.safeParse(json).data?.transitions
  const good = goodOnes(moveSchema).parse(all ?? [])
  if (!all || (good.length === 0 && all.length > 0)) return undefined
  return good
    .filter((t) => t.isAvailable !== false)
    .map((t) => {
      const { key, name } = t.to.statusCategory ?? {}
      const category = key === undefined ? categoryNamed(name) : categoryOf(key)
      return {
        id: t.id,
        name: nameOf(t.name),
        to: nameOf(t.to.name),
        ...(category !== undefined && { category }),
        needsFields: Object.values(t.fields ?? {}).includes(true),
        ...(t.hasScreen === true && t.fields === undefined && { mayNeedFields: true as const })
      }
    })
}

const statusSchema = z.object({ key: z.string(), fields: z.object({ status: z.object({ name: z.string() }) }) })

/** The status of the issue `key`, if this is that issue. */
export function statusIn(json: unknown, key: string): string | undefined {
  const { data } = statusSchema.safeParse(json)
  return data?.key === key ? nameOf(data.fields.status.name) || undefined : undefined
}

const issuePath = (key: string): string => {
  if (!ISSUE_KEY_PATTERN.test(key)) throw new JiraError('Not a Jira ticket key')
  return `/rest/api/3/issue/${key}`
}

/** What Jira allows on the issue now, for the user of the token. */
export async function transitionsOf(c: JiraCredentials, key: string, fetchImpl: FetchLike = fetch): Promise<JiraMove[]> {
  const moves = movesIn(await getJson(c, `${issuePath(key)}/transitions`, new URLSearchParams({ expand: 'transitions.fields' }), fetchImpl))
  if (!moves) throw new JiraError(UNEXPECTED)
  return moves
}

/** The status the issue has now. */
export async function issueStatus(c: JiraCredentials, key: string, fetchImpl: FetchLike = fetch): Promise<string> {
  const status = statusIn(await getJson(c, issuePath(key), new URLSearchParams({ fields: 'status' }), fetchImpl), key)
  if (status === undefined) throw new JiraError(UNEXPECTED)
  return status
}

/** A refusal in Jira's own words, in one line. */
export interface Refusal {
  said: string
  needsDetails: boolean
}
const refusalSchema = z.object({ errorMessages: z.array(z.string()).optional(), errors: z.record(z.string(), z.string()).optional() })

/** Jira's own error object: its messages, and one for each field that is missing or wrong. Undefined when it says nothing. */
function refusalOfJira(json: unknown): Refusal | undefined {
  const { errorMessages = [], errors = {} } = refusalSchema.safeParse(json).data ?? {}
  const said = shorten([...errorMessages, ...Object.values(errors)].map(plainText).filter(Boolean).join('. ').replaceAll('.. ', '. '), REASON_CHARS)
  return said === '' ? undefined : { said, needsDetails: Object.keys(errors).length > 0 }
}

/** The JSON object in a text that also has words around it. */
function objectIn(text: string): unknown {
  const [start, end] = [text.indexOf('{'), text.lastIndexOf('}')]
  if (start === -1 || end < start) return undefined
  try {
    return JSON.parse(text.slice(start, end + 1))
  } catch {
    return undefined
  }
}

/** The status of an HTTP answer that refuses, named as one: a key such as PAY-404 is none. 408 says nothing of what was done. */
const REFUSING_STATUS = /\b(?:HTTP|status|status ?code)\W{1,4}4(?!08)\d\d\b|\b4(?!08)\d\d (?:Bad Request|Unauthorized|Forbidden|Not Found|Conflict|Unprocessable)\b/i

/**
 * Whether the error of a connector holds a refusal by Jira itself: its error object, alone or inside another one, that names a
 * field, or that stands beside the HTTP status of a refusal. Jira answers with the same object when something broke, and then
 * nobody knows what was done. Undefined for all else, such as a timeout.
 */
export function refusalIn(text: string): Refusal | undefined {
  let level: unknown[] = [objectIn(text)]
  for (let depth = 0; depth < 4; depth++) {
    const found = level.map(refusalOfJira).find((r) => r !== undefined)
    if (found) return found.needsDetails || REFUSING_STATUS.test(text) ? found : undefined
    const inside = level.flatMap((o) => (typeof o === 'object' && o !== null ? (Object.values(o) as unknown[]) : []))
    level = inside.map((v) => (typeof v === 'string' ? objectIn(v) : v))
  }
  return undefined
}

/** A refusal in words for the user. */
export const refusalText = ({ said, needsDetails }: Refusal): string => (needsDetails ? `Jira needs more details for this change: ${said}` : `Jira refused the change: ${said}`)

function refusalOf(res: Response): string {
  switch (res.status) {
    case 401:
      return REJECTED
    case 403:
      return 'Your Jira token may not change this issue'
    case 404:
      return 'Jira could not find this issue, or you may not change it'
    case 409:
      return 'Jira is still busy with another change of this issue. Try again in a moment.'
    case 429:
      return 'Jira is asking us to slow down. Try again later.'
    default:
      return `Jira refused the change (HTTP ${res.status})`
  }
}

/**
 * Makes one move, with one request: POST /rest/api/3/issue/{key}/transitions, answered by a 204 without a body. Rejects with
 * the reason when Jira refused it, and with an UnsureChangeError when nothing says so: no answer, or one that is no refusal.
 */
export async function transitionIssue(c: JiraCredentials, key: string, id: string, fetchImpl: FetchLike = fetch): Promise<void> {
  const path = `${issuePath(key)}/transitions`
  if (!MOVE_ID_PATTERN.test(id)) throw new JiraError('Not a status change of Jira')
  const res = await send(c, path, { method: 'POST', body: JSON.stringify({ transition: { id } }) }, fetchImpl).catch(() => undefined)
  if (res?.ok) return
  if (!res || res.status < 400 || res.status >= 500 || res.status === 408) throw new UnsureChangeError(MAY_HAVE_GONE_THROUGH)
  if (res.status !== 400) throw new RefusedChangeError(refusalOf(res))
  const refusal = refusalOfJira(await res.json().catch(() => undefined))
  if (!refusal) throw new RefusedChangeError('Jira refused the change. It may need more details: open the issue in Jira.', true)
  throw new RefusedChangeError(refusalText(refusal), refusal.needsDetails)
}

// --- A new issue ----------------------------------------------------------------------------------------------

/**
 * One page of the types of a project, or with `typeId` of the fields of a type: GET /rest/api/3/issue/createmeta/{project}/issuetypes and
 * below it /{typeId}. As Jira gave it (issueForm.ts reads it).
 */
export async function createMeta(c: JiraCredentials, project: string, typeId: string | undefined, startAt: number, fetchImpl: FetchLike = fetch): Promise<unknown> {
  const path = `/rest/api/3/issue/createmeta/${encodeURIComponent(project)}/issuetypes${typeId === undefined ? '' : `/${encodeURIComponent(typeId)}`}`
  return getJson(c, path, new URLSearchParams({ startAt: String(startAt), maxResults: '50' }), fetchImpl)
}

/**
 * Creates one issue, with one request that is never repeated: POST /rest/api/3/issue, answered by a 201 with its key. Never rejects.
 * `refused`: Jira says that it did not. `unsure`: no answer, or one that is no refusal.
 */
export async function createIssue(c: JiraCredentials, fields: Record<string, unknown>, fetchImpl: FetchLike = fetch): Promise<{ is: 'answered'; json: unknown } | { is: 'refused'; said: string } | { is: 'unsure'; reason: string }> {
  const res = await send(c, '/rest/api/3/issue', { method: 'POST', body: JSON.stringify({ fields }) }, fetchImpl).catch(() => undefined)
  if (!res) return { is: 'unsure', reason: 'No answer came from Jira.' }
  if (res.ok) return { is: 'answered', json: await res.json().catch(() => undefined) }
  if (res.status < 400 || res.status >= 500 || res.status === 408) return { is: 'unsure', reason: httpError(res) }
  const refusal = refusalOfJira(await res.json().catch(() => undefined))
  if (refusal) return { is: 'refused', said: refusal.said }
  return { is: 'refused', said: res.status === 401 ? REJECTED : res.status === 403 ? 'your Jira token may not create issues in this project' : httpError(res) }
}

// --- Token storage -------------------------------------------------------------------------------------------

/** The slice of Electron's safeStorage used here (its async methods: the sync ones are deprecated), so tests can pass a fake. */
export interface SecretBox {
  isAvailable(): Promise<boolean>
  encrypt(plain: string): Promise<Buffer>
  decrypt(data: Buffer): Promise<string>
  /** Linux: the name of the secret store; 'basic_text' means the "encryption" is a hardcoded password, which is not protection. */
  backend?(): string
}

export interface Vault {
  box: SecretBox
  /** `<appData>/jira.bin` */
  file: string
}

export async function defaultVault(): Promise<Vault> {
  const { app, safeStorage } = await import('electron')
  return {
    file: join(app.getPath('userData'), 'jira.bin'),
    box: {
      isAvailable: () => safeStorage.isAsyncEncryptionAvailable(),
      encrypt: (plain) => safeStorage.encryptStringAsync(plain),
      decrypt: async (data) => (await safeStorage.decryptStringAsync(data)).result,
      backend: () => (process.platform === 'linux' ? safeStorage.getSelectedStorageBackend() : '')
    }
  }
}

async function usable(box: SecretBox): Promise<boolean> {
  return (await box.isAvailable()) && box.backend?.() !== 'basic_text'
}

/** Encrypts and writes the credentials atomically. Refuses, and writes nothing, when the system has no secure storage. */
export async function saveJiraToken(c: JiraCredentials, vault?: Vault): Promise<void> {
  const v = vault ?? (await defaultVault())
  if (!(await usable(v.box))) throw new JiraError(NO_SECURE_STORAGE)
  const data = await v.box.encrypt(JSON.stringify({ site: c.site, email: c.email, token: c.token }))
  await mkdir(dirname(v.file), { recursive: true })
  const tmp = `${v.file}.${process.pid}.tmp`
  try {
    await writeFile(tmp, data, { mode: 0o600 })
    await rename(tmp, v.file)
  } catch (e) {
    await unlink(tmp).catch(() => undefined)
    throw e
  }
}

/** The saved credentials, or null when none are saved or they can no longer be read (a copied profile, a reset keychain). */
export async function loadJiraToken(vault?: Vault): Promise<JiraCredentials | null> {
  const v = vault ?? (await defaultVault())
  let data: Buffer
  try {
    data = await readFile(v.file)
  } catch {
    return null
  }
  try {
    if (!(await usable(v.box))) return null
    return jiraCredentialsSchema.parse(JSON.parse(await v.box.decrypt(data)))
  } catch {
    return null
  }
}

export async function clearJiraToken(vault?: Vault): Promise<void> {
  const v = vault ?? (await defaultVault())
  await unlink(v.file).catch((e: NodeJS.ErrnoException) => {
    if (e.code !== 'ENOENT') throw e
  })
}
