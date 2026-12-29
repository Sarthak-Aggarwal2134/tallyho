// Which issues the Jira searches of a check have brought. The list that the check then sends comes from a model that may have read
// what a stranger wrote, so the app takes only tickets that Jira itself has shown to this check, and only addresses of Jira. In a check
// that only makes the calls no model writes a list: the app reads it here from the answers.
import * as z from 'zod'
import { NO_COURIER } from '@shared/checkWays'
import { ISSUE_KEY_PATTERN } from '@shared/jiraMoves'
import type { JiraParent } from '@shared/ticket'
import { JIRA_FIELDS, JIRA_VIEW } from '@shared/watcherTools'
import { categoryNamed, categoryOf } from '../jira/jiraCloud'
import { parentIn } from '../jira/parentIn'
import type { Caller, JiraSyncInput, ToolHandlers } from '../server/mcpTools'
import { isJiraSearch } from './toolNames'

export interface JiraFound {
  /** The answer of a call that was made, from the stream, and what was asked. */
  heard(tool: string, texts: readonly string[], input?: unknown): void
  /**
   * What of a list the app takes, and the keys of what it leaves out. What is missing in a whole list is marked as gone from Jira, so
   * it is whole only when the app can see that it is, whatever the model says.
   */
  only(list: JiraSyncInput): { input: JiraSyncInput; left: string[] }
  /** Jira's own error to a search, and what was asked. */
  failed(tool: string, error: string, input?: unknown): void
  /** Of the search that was asked for by its JQL. `isMissing`: a page is not there. `problem`: an answer that cannot be read, in fixed words. */
  state(): { isMissing: boolean; problem?: string; error?: string }
  /** The tickets of its answers as Jira has them, whole only when each page is there. */
  list(): JiraSyncInput & { complete: boolean }
  /** Why that list is not whole, in fixed words; undefined for one that is. */
  lacks(): string | undefined
}

/** With more of them each check would make many searches: Claude copies then, as before. */
export const MAX_SITES = 3

const LOOKUP = /__getAccessibleAtlassianResources$/
/** How deep an answer is looked into: the connector wraps its issues in lists of its own. */
const DEPTH = 6
const keyed = z.object({ key: z.string().toUpperCase().regex(ISSUE_KEY_PATTERN) })
const withLink = z.object({ webUrl: z.string() })
/**
 * A site as the lookup names it, in the form of before and in that of December 2026 (`cloudId`, `products`). `scopes`, `products`: what the user has
 * there. One of the sites can have another product alone.
 */
const site = z.object({
  id: z.string().optional().catch(undefined),
  cloudId: z.string().optional().catch(undefined),
  url: z.string(),
  scopes: z.array(z.string()).optional().catch(undefined),
  products: z.array(z.object({ id: z.string() })).optional().catch(undefined)
})
const siteInput = z.object({ cloudId: z.string() })
const askedFor = z.object({ fields: z.array(z.unknown()), view: z.unknown().optional() })
const pageInput = z.object({ nextPageToken: z.string().optional().catch(undefined), maxResults: z.number().optional().catch(undefined) })
/** How many issues a page of the connector can hold (its description: "Max (50-100)"). */
const FULL_PAGES = [50, 100]

const named = z.object({ name: z.string() })
/** A row with all that a ticket is made of. Without its title or its status it would write over good ones. */
const rowSchema = z.object({
  key: keyed.shape.key,
  webUrl: z.string().optional().catch(undefined),
  fields: z.object({
    summary: z.string(),
    status: named.extend({ statusCategory: z.object({ key: z.string().optional(), name: z.string().optional() }).nullish() }),
    priority: named.nullish().catch(undefined),
    created: z.string().nullish(),
    updated: z.string().nullish()
  })
})
/** A category that Jira has for a status without one. */
const NO_CATEGORY = 'No Category'
type Listed = JiraSyncInput['tickets'][number]
/** The ticket of a row, or in fixed words why it cannot be read. */
function ticketOf(row: object): Listed | string {
  const { data } = rowSchema.safeParse(row)
  if (!data) return 'a ticket in another form'
  const { summary, status, priority, created, updated } = data.fields
  const { key, name } = status.statusCategory ?? {}
  const statusCategory = key === undefined ? categoryNamed(name) : categoryOf(key)
  // The connector gives its name alone, perhaps in the user's language: a finished ticket would stay open without a word.
  if (key === undefined && name !== undefined && name !== NO_CATEGORY && statusCategory === undefined) return 'a kind of status that the app does not know'
  return { key: data.key, title: summary, status: status.name, ...(statusCategory !== undefined && { statusCategory }), ...(priority && { priority: priority.name }), url: data.webUrl ?? '', updated: updated ?? '', ...(created && { created }) }
}

/** An input of the search that was asked for: to the letter, and with nothing that is not known. The connector from before December 2026 has no views. */
const askedInput = (jql: string) =>
  z.strictObject({
    cloudId: z.string(),
    jql: z.string().trim().refine((said) => said === jql.trim()),
    fields: z.array(z.string()).refine((fields) => JIRA_FIELDS.every((f) => fields.includes(f))),
    view: z.literal(JIRA_VIEW).optional(),
    maxResults: z.number().optional(),
    nextPageToken: z.string().optional(),
    responseContentFormat: z.string().optional(),
    searchResultMode: z.enum(['issues', 'all']).optional(),
    actionSource: z.string().optional()
  })
/** One page of it. */
interface Page {
  tickets: Listed[]
  cursor?: string
  /** There is more, or a ticket that has no key, and no way to it. */
  isCut: boolean
  /** The answer has something beside its issues that nobody has seen yet: it may say that they are not all. */
  isOdd: boolean
  problem?: string
}
/** All that an answer has, as it was looked at on 29 December 2026 (tests/shared/jiraForms.ts). */
const wholeAnswer = z.strictObject({ issues: z.array(z.unknown()), isLast: z.boolean().optional(), nextPageToken: z.string().nullish(), appliedContentFormat: z.string().optional() })
const knownAnswer = z.union([z.strictObject({ data: wholeAnswer }), wholeAnswer])
function isKnownAnswer(texts: readonly string[]): boolean {
  try {
    return texts.length === 1 && knownAnswer.safeParse(JSON.parse(texts[0]!)).success
  } catch {
    return false
  }
}

const upper = (key: string): string => key.trim().toUpperCase()

const isObject = (o: unknown): o is object => typeof o === 'object' && o !== null
/**
 * A row of the answer, also one whose key cannot be read. Without a key it is one only in a list, where the rows stand: an answer can
 * have an object `fields` beside them too, and that would make each list one with a row that nobody can read.
 */
const isIssue = (o: object, isListed: boolean): boolean => keyed.safeParse(o).success || (isListed && 'fields' in o && isObject(o.fields) && !Array.isArray(o.fields))

/**
 * Each object in a JSON text, and which of them are rows; undefined for a text that is none. What stands inside of a string is no object. Nor does it look into
 * an issue: what one names there, such as its epic, has a key too, and is no issue of the answer.
 */
function objectsIn(text: string): { objects: object[]; issues: object[] } | undefined {
  let level: Array<{ value: unknown; isListed: boolean }>
  try {
    level = [{ value: JSON.parse(text), isListed: false }]
  } catch {
    return undefined
  }
  const [objects, issues]: [object[], object[]] = [[], []]
  for (let i = 0; i < DEPTH; i++) {
    const next: typeof level = []
    for (const { value: o, isListed } of level) {
      if (!isObject(o)) continue
      objects.push(o)
      if (isIssue(o, isListed)) issues.push(o)
      else next.push(...(Object.values(o) as unknown[]).map((value) => ({ value, isListed: Array.isArray(o) })))
    }
    level = next
  }
  return { objects, issues }
}

/** The host of an https address. What stands before an @ in it is none. */
function hostOf(url: string): string | undefined {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' ? u.host : undefined
  } catch {
    return undefined
  }
}

const isAtlassian = (host: string): boolean => host.endsWith('.atlassian.net')

/** The connector also takes a site by the word its address begins with, as in <word>.atlassian.net. An id has this shape instead. */
const SITE_WORD = /^[a-z0-9-]+$/i
const SITE_ID = /^[0-9a-f]{8}-([0-9a-f]{4}-){3}[0-9a-f]{12}$/i

/**
 * Whether there is more after an answer of the search, and the cursor for it, if it has one. Jira's own words for it are
 * `nextPageToken` and `isLast`, the connector's `pageInfo` with `hasNextPage` and `endCursor`. It was reported to cut an answer off
 * and call it the last page, with only `remainingCount` to tell (August 2026, in Atlassian's tracker), and in an older form to say
 * nothing of pages, with the size of the page as `totalCount` (issue 118 of atlassian-mcp-server). There a full page is not known to
 * be the last.
 */
export function afterThis(objects: readonly object[], count: number, asked: number | undefined): { hasMore: boolean; cursor?: string } {
  const said = (name: string): unknown[] => objects.flatMap((o) => (Object.hasOwn(o, name) ? [(o as Record<string, unknown>)[name]] : []))
  const isOver = (name: string, limit: number): boolean => said(name).some((n) => typeof n === 'number' && n > limit)
  const cursors = [...said('nextPageToken'), ...said('endCursor')]
  const cursor = cursors.find((c) => typeof c === 'string' && c !== '') as string | undefined
  const isEnd = said('isLast').includes(true) || said('hasNextPage').includes(false) || (cursors.length > 0 && cursor === undefined)
  const isMore = said('isLast').includes(false) || said('hasNextPage').includes(true) || isOver('remainingCount', 0)
  const mayBeCut = cursor !== undefined || isOver('totalCount', count) || [asked, ...FULL_PAGES].includes(count)
  return { hasMore: isMore || (!isEnd && mayBeCut), ...(cursor !== undefined && { cursor }) }
}

/** `allowed`: the tools of the check. `jql`: of a check in which no model writes the list: only a search for exactly that one counts. */
export function createJiraFound(allowed: readonly string[], jql?: string): JiraFound {
  const asked = jql === undefined ? undefined : askedInput(jql)
  /** By the site, and by the token that a page was asked for with. */
  const pages = new Map<string, Map<string, Page>>()
  /** By the site, or '' where none was named: what Jira said instead of an answer. */
  const errors = new Map<string, string>()
  /** By each lookup that has answered: the hosts of the sites with Jira. */
  const lookedUp = new Map<string, Set<string>>()
  /** The sites that a search has answered for, as the check named them. */
  const answeredFor = new Set<string>()
  const keys = new Set<string>()
  const hosts = new Set<string>()
  /** Those of them that the search itself gave with an issue. */
  const linked = new Set<string>()
  /** By the id of a site: its host, from the lookup. */
  const hostById = new Map<string, string>()
  /** By key: the sites that were searched when an answer brought it, as the check named them. The new connector gives no address. */
  const searched = new Map<string, Set<string>>()
  /** By key: what is right above it, or null for nothing, where an answer says so. */
  const parents = new Map<string, JiraParent | null>()
  /**
   * Whether the keys say which issues there are. Not when one answer could not be read, as a very long one is left in a file: the
   * tickets of that page would be left out. Nor with a search under another name, whose answers nobody knows here. Then only the
   * addresses count, and no list is whole.
   */
  let isReadable = allowed.some(isJiraSearch)
  let isAnswered = false
  /** Cursors of pages that nobody has read yet, and whether an answer had more without a way to it. */
  const unread = new Set<string>()
  let isCut = false
  const learn = (url: string): void => {
    const host = hostOf(url)
    if (host !== undefined) hosts.add(host)
  }
  const isOfJira = (url: string): boolean => {
    const host = hostOf(url)
    return host !== undefined && (isAtlassian(host) || hosts.has(host))
  }
  /** The host of a site that a call named by its id, its address, the word that begins it or a link to it. */
  const hostOfSite = (named: string): string | undefined => {
    const isWord = SITE_WORD.test(named) && !SITE_ID.test(named)
    const address = isWord ? `${named}.atlassian.net` : named
    const host = hostById.get(named) ?? hostOf(address.includes('://') ? address : `https://${address}`)
    return host !== undefined && (isAtlassian(host) || hosts.has(host)) ? host : undefined
  }
  /**
   * The address of a ticket. Which site was searched the app knows better than the model, which has seen no address at the new
   * connector: a status is changed on the site that stands there. Where that is not known the model's counts, if it is one of Jira.
   * Where a site was named and not understood, that is a guess, which replaces no saved link (`urlIsGuess`).
   */
  function linkOf({ key, url }: JiraSyncInput['tickets'][number]): { url: string; urlIsGuess?: true } {
    const named = [...(searched.get(upper(key)) ?? [])]
    const at = new Set(named.flatMap((site) => hostOfSite(site) ?? []))
    const host = hostOf(url)
    const own = isOfJira(url) ? url : ''
    if (host !== undefined && linked.has(host)) return { url: own }
    const [only, ...others] = at
    if (only === undefined) return { url: own, ...(named.length > 0 && { urlIsGuess: true }) }
    if (others.length === 0) return { url: `https://${only}/browse/${upper(key)}` }
    return { url: host !== undefined && at.has(host) ? url : '' }
  }

  /**
   * An issue that names no parent has none only when it was asked for, in a view that has it. An older connector has no views: there
   * another issue of the answer shows that a parent is not left out.
   */
  function learnParents(issues: readonly object[], input: unknown): void {
    const { fields = [], view } = askedFor.safeParse(input).data ?? {}
    const named = issues.flatMap((o) => {
      const key = keyed.safeParse(o).data?.key
      return key === undefined || !('fields' in o) || !isObject(o.fields) ? [] : [{ key, parent: parentIn(o.fields) }]
    })
    const isAsked = fields.includes('parent') && (view === JIRA_VIEW || named.some(({ parent }) => parent))
    for (const { key, parent } of named) if (parent || isAsked) parents.set(key, parent ?? null)
  }

  /** A ticket of the list, with what the app knows better than the model: its address, and what is above it. */
  function asFound(t: JiraSyncInput['tickets'][number]): JiraSyncInput['tickets'][number] {
    const known = { ...t, ...linkOf(t) }
    const parent = parents.get(upper(t.key))
    if (parent === undefined) delete known.parent
    else known.parent = parent
    return known
  }

  /** The same for one site, whether it was named by its id, its address or the word of it. */
  const siteOf = (named: string): string => hostOfSite(named) ?? named
  const sitesNow = (): Set<string> => new Set([...lookedUp.values()].flatMap((hosts) => [...hosts]))
  const lacksSite = (asked: Iterable<string>): boolean => {
    const there = new Set([...asked].map(siteOf))
    return [...sitesNow()].some((host) => !there.has(host))
  }

  /** The pages of each site, one after the other: those of a search that was begun anew count no more. Which sites there are the lookup says, whenever it comes. */
  function walk(): { pages: Page[]; isMissing: boolean } {
    const read: Page[] = []
    const bySite = new Map<string, Map<string, Page>>()
    for (const [named, its] of pages) bySite.set(siteOf(named), new Map([...(bySite.get(siteOf(named)) ?? []), ...its]))
    let isMissing = bySite.size === 0 || lookedUp.size === 0 || lacksSite(pages.keys())
    for (const its of bySite.values()) {
      const seen = new Set<string>()
      for (let token: string | undefined = ''; token !== undefined; ) {
        const page = its.get(token)
        isMissing ||= page === undefined || seen.has(token)
        if (!page || seen.has(token)) break
        seen.add(token)
        read.push(page)
        token = page.cursor
      }
    }
    return { pages: read, isMissing }
  }

  return {
    heard(tool, texts, input) {
      const call = isJiraSearch(tool) ? asked?.safeParse(input) : undefined
      if (call?.success === false) return
      const read = texts.flatMap((text) => objectsIn(text) ?? [])
      const [objects, issues] = [read.flatMap((r) => r.objects), read.flatMap((r) => r.issues)]
      if (LOOKUP.test(tool)) {
        const [all, withJira]: [Set<string>, Set<string>] = [new Set(), new Set()]
        for (const o of objects) {
          const { cloudId, id = cloudId, url = '', scopes, products } = site.safeParse(o).data ?? {}
          const has = scopes ?? products?.map((p) => p.id)
          learn(url)
          const host = hostOf(url)
          if (id === undefined || host === undefined) continue
          hostById.set(id, host)
          all.add(host)
          if (has === undefined || has.some((s) => /jira|jsm/i.test(s))) withJira.add(host)
        }
        // What no scope tells apart is asked for: rather one search for nothing than a site that nobody looks at.
        if (all.size > 0) lookedUp.set(tool, withJira.size > 0 ? withJira : all)
      }
      if (!isJiraSearch(tool)) return
      const found = objects.flatMap((o) => keyed.safeParse(o).data?.key ?? [])
      if (found.length === 0 && !objects.some((o) => 'issues' in o)) isReadable = false
      // An issue is there that no list can have.
      if (issues.length > found.length) isCut = true
      learnParents(issues, input)
      const { cloudId } = siteInput.safeParse(input).data ?? {}
      for (const key of found) {
        keys.add(key)
        if (cloudId !== undefined) searched.set(key, (searched.get(key) ?? new Set()).add(cloudId))
      }
      for (const o of objects) {
        const { webUrl = '' } = withLink.safeParse(o).data ?? {}
        learn(webUrl)
        const host = hostOf(webUrl)
        if (host !== undefined) linked.add(host)
      }
      isAnswered = true
      const page = pageInput.safeParse(input).data
      const { hasMore, cursor } = afterThis(objects, found.length, page?.maxResults)
      if (page?.nextPageToken !== undefined) unread.delete(page.nextPageToken)
      if (hasMore && cursor !== undefined) unread.add(cursor)
      else if (hasMore) isCut = true
      if (cloudId !== undefined) answeredFor.add(cloudId)
      if (!call) return
      for (const named of errors.keys()) if (named === '' || siteOf(named) === siteOf(call.data.cloudId)) errors.delete(named)
      const rows = issues.filter((o) => keyed.safeParse(o).success).map(ticketOf)
      const isForm = objects.some((o) => 'issues' in o)
      const problem = isForm ? rows.find((r) => typeof r === 'string') : 'another form'
      const { cloudId: at, nextPageToken = '' } = call.data
      if (!pages.has(at)) pages.set(at, new Map())
      pages.get(at)!.set(nextPageToken, {
        tickets: rows.filter((r) => typeof r !== 'string'),
        ...(hasMore && cursor !== undefined && { cursor }),
        isCut: (hasMore && cursor === undefined) || rows.length < issues.length,
        isOdd: !isKnownAnswer(texts),
        ...(problem !== undefined && { problem: `the Jira list: ${problem}` })
      })
    },

    failed(tool, said, input) {
      if (isJiraSearch(tool)) errors.set(siteInput.safeParse(input).data?.cloudId ?? '', said)
    },

    state() {
      const { pages: read, isMissing } = walk()
      const problem = sitesNow().size > MAX_SITES ? NO_COURIER.manySites : read.find((p) => p.problem !== undefined)?.problem
      const [error] = errors.values()
      return { isMissing, ...(problem !== undefined && { problem }), ...(error !== undefined && { error }) }
    },

    list() {
      const { pages: read, isMissing } = walk()
      const tickets = [...new Map(read.flatMap((p) => p.tickets).map((t) => [t.key, t])).values()]
      return { tickets: tickets.map(asFound), complete: !isMissing && !read.some((p) => p.isCut || p.isOdd || p.problem !== undefined) }
    },

    lacks() {
      const { pages: read, isMissing } = walk()
      if (lookedUp.size === 0) return 'Claude Code did not ask which sites you have'
      if (lacksSite(pages.keys())) return 'not every one of your sites was asked'
      if (isMissing) return 'a page of it is missing'
      if (read.some((p) => p.isCut)) return 'Jira has more tickets than it gave'
      return read.some((p) => p.isOdd) ? 'its answer says something that the app does not know' : undefined
    },

    only(list) {
      const isTaken = (t: JiraSyncInput['tickets'][number]): boolean => (isReadable ? keys.has(upper(t.key)) : hostOf(t.url) === undefined || isOfJira(t.url))
      const left = list.tickets.filter((t) => !isTaken(t)).map((t) => t.key)
      const listed = new Set(list.tickets.map((t) => upper(t.key)))
      // With one site alone a search that names none was for that one.
      const isWhole = isReadable && isAnswered && !isCut && !(sitesNow().size > 1 && lacksSite(answeredFor)) && unread.size === 0 && left.length === 0 && [...keys].every((key) => listed.has(key))
      return {
        input: {
          ...list,
          tickets: list.tickets.filter(isTaken).map(asFound),
          ...(!isWhole && { complete: false })
        },
        left
      }
    }
  }
}

const MAX_NAMED = 10

/** The app's tools, where a check's Jira list is first held against what that check has found. */
export function withFoundIssues(tools: ToolHandlers, foundBy: (sessionId: string) => JiraFound | undefined): ToolHandlers {
  return {
    ...tools,
    async syncJira(list: JiraSyncInput, caller: Caller) {
      const { input, left } = foundBy(caller.sessionId)?.only(list) ?? { input: list, left: [] }
      const said = await tools.syncJira(input, caller)
      if (left.length === 0) return said
      const names = left.slice(0, MAX_NAMED).map((key) => key.slice(0, 40)).join(', ')
      return `${said} Left out ${names}${left.length > MAX_NAMED ? ` and ${left.length - MAX_NAMED} more` : ''}: no Jira search of this check has found ${left.length === 1 ? 'it' : 'them'}.`
    }
  }
}
