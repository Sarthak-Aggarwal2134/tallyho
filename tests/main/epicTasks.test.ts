// Everybody's tasks under an epic: what is read of Jira's answer, and the one question that a press asks (src/main/search/).
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { EpicResult } from '@shared/epicTasks'
import type { OutsideHit } from '@shared/outsideSearch'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { askJira, tasksIn } from '../../src/main/search/epicTasks'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { CLAUDE_INFO_TTL_MS, createClaudeInfo } from '../../src/main/claude/info'
import { createClaudeSearch, SearchError, STOPPED, type SearchRequest } from '../../src/main/search/claudeSearch'
import { createOutsideSearch } from '../../src/main/search/outsideSearch'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import type { JiraSyncInput } from '../../src/main/server/mcpTools'
import { createTicketStore } from '../../src/main/store/ticketStore'

const JIRA = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
const SITE = 'team.atlassian.net'
const EPIC = 'PAY-100'
const JQL = 'parent = "PAY-100" ORDER BY updated DESC'
interface Row {
  status?: string
  category?: string
  assignee?: unknown
  summary?: string
  minute?: number
}
const issue = (n: number, { status = 'In Progress', category = 'indeterminate', summary = `Title ${n}`, minute = n, ...over }: Row = {}) => ({
  id: String(n),
  key: `PAY-${n}`,
  fields: { summary, status: { name: status, statusCategory: { key: category } }, updated: new Date(minute * 60_000).toISOString(), created: '2026-12-01T10:00:00.000+0530', assignee: { accountId: 'a1', displayName: 'Tess Okoro' }, ...over }
})
const many = (n: number, from = 1) => Array.from({ length: n }, (_, i) => issue(from + i))
const text = (o: unknown): string[] => [JSON.stringify(o)]

describe('what is read of the answer', () => {
  it('key, title, status and who has it, what changed last first, and none that is done becomes a ticket', () => {
    const { hits, hasMore, unread } = tasksIn([text({ issues: [issue(1), issue(3), issue(2, { status: 'Closed', category: 'done' })], isLast: true })], SITE, EPIC, 50)!
    expect(hits.map((h) => h.hit)).toMatchObject([
      { source: 'jira', where: 'PAY-3', text: 'Title 3', status: 'In Progress', owner: 'Tess Okoro', url: `https://${SITE}/browse/PAY-3`, at: 180_000 },
      { where: 'PAY-2', status: 'Closed', noTicket: 'done' },
      { where: 'PAY-1' }
    ])
    expect([hasMore, unread]).toEqual([false, 0])
    // What it is asked under is what stands above it: a ticket of it comes into this folder.
    for (const h of hits) expect(h.issue.parent).toEqual({ key: EPIC })
  })

  it.each<[string, unknown, string | null | undefined]>([
    ['a name', { displayName: 'Tess Okoro' }, 'Tess Okoro'],
    ['the name as some connectors have it', { name: 'Tess Okoro' }, 'Tess Okoro'],
    ['the name alone', 'Tess Okoro', 'Tess Okoro'],
    ['no word of it: that is not the same as nobody', undefined, undefined],
    ['something else', { accountId: 'a1' }, undefined],
    ['marks that turn a line around', { displayName: '\u202eTess\nOkoro\u200b' }, 'Tess Okoro'],
    ['a long one', { displayName: 'x'.repeat(500) }, `${'x'.repeat(99)}\u2026`]
  ])('who has it: %s', (_name, assignee, owner) => {
    const [first] = tasksIn([text({ issues: [issue(1, { assignee })], isLast: true })], SITE, EPIC, 50)!.hits
    expect(first!.hit.owner).toBe(owner)
  })

  it('nobody has it only where the answer names who has another one: a null alone can stand for "not said"', () => {
    const ownersOf = (...assignees: unknown[]) => tasksIn([text({ issues: assignees.map((assignee, i) => issue(9 - i, { assignee })), isLast: true })], SITE, EPIC, 50)!.hits.map((h) => h.hit.owner)
    expect(ownersOf(null, { displayName: 'Tess Okoro' }, null)).toEqual([null, 'Tess Okoro', null])
    expect(ownersOf(null, null)).toEqual([undefined, undefined])
    // A field that is there and names nobody says nothing of its form either.
    expect(ownersOf(null, { accountId: 'a1' })).toEqual([undefined, undefined])
    // On another page is as good as on the same one.
    const pages = [text({ issues: [issue(2, { assignee: null })], nextPageToken: 'p2' }), text({ issues: [issue(1)], isLast: true })]
    expect(tasksIn(pages, SITE, EPIC, 100)!.hits.map((h) => h.hit.owner)).toEqual([null, 'Tess Okoro'])
  })

  it('a title is text of others: one line, without hidden marks', () => {
    const [first] = tasksIn([text({ issues: { nodes: [issue(1, { summary: '<b>x</b>\n\u202eevil' })] } })], SITE, EPIC, 50)!.hits
    expect(first!.hit.text).toBe('<b>x</b> evil')
  })

  it.each<[string, unknown, boolean]>([
    ['the end is said', { issues: many(50), isLast: true }, false],
    ['more is said', { issues: many(3), nextPageToken: 'p2', isLast: false }, true],
    ["more, in the connector's words", { issues: { nodes: many(3), pageInfo: { hasNextPage: true, endCursor: 'c' } } }, true],
    ['only what remains is said', { issues: { nodes: many(3), remainingCount: 7 } }, true],
    ['a full page, and nothing is said of an end', { issues: many(50) }, true],
    ['a total above what was read, whatever else says that this was the end', { startAt: 0, maxResults: 30, total: 120, issues: many(30), isLast: true }, true],
    ["the same in the connector's words", { issues: { totalCount: 120, nodes: many(30), pageInfo: { hasNextPage: false } } }, true],
    ['a total that is what was read', { issues: { totalCount: 30, nodes: many(30) } }, false],
    ['less than a page, and nothing speaks of more', { issues: many(3) }, false]
  ])('whether there can be more: %s', (_name, answer, hasMore) => {
    expect(tasksIn([text(answer)], SITE, EPIC, 50)!.hasMore).toBe(hasMore)
  })

  it('of several pages the last one says it', () => {
    const pages = [text({ issues: many(100), nextPageToken: 'p2', isLast: false }), text({ issues: many(20, 101), isLast: true })]
    expect(tasksIn(pages, SITE, EPIC, 100)).toMatchObject({ hasMore: false, unread: 0 })
    expect(tasksIn(pages, SITE, EPIC, 100)!.hits).toHaveLength(120)
    // A total is of all pages.
    expect(tasksIn([text({ issues: many(100), total: 120, nextPageToken: 'p2' }), text({ issues: many(20, 101), total: 120, isLast: true })], SITE, EPIC, 100)!.hasMore).toBe(false)
  })

  it('an answer that cannot be read is not "none"', () => {
    for (const answer of [{}, { issues: [], nextPageToken: 'p2' }, { issues: [{ key: 'x' }] }, { issues: [], errorMessages: ['No.'] }]) expect(tasksIn([text(answer)], SITE, EPIC, 50), JSON.stringify(answer)).toBeUndefined()
    expect(tasksIn([text({ issues: [], isLast: true })], SITE, EPIC, 50)).toEqual({ hits: [], unread: 0, hasMore: false })
  })
})

describe('the question to Jira itself, with a token', () => {
  const credentials = { site: `https://${SITE}`, email: 'a@b.test', token: 't' }
  const jiraOf = (total: number, size = 100) => {
    const asked: URLSearchParams[] = []
    const fetchImpl = (async (url: string) => {
      const q = new URL(url).searchParams
      asked.push(q)
      const from = Number(q.get('nextPageToken') ?? 0)
      const to = Math.min(total, from + Math.min(size, Number(q.get('maxResults'))))
      return Response.json({ issues: many(to - from, from + 1), ...(to < total ? { nextPageToken: String(to), isLast: false } : { isLast: true }) })
    }) as unknown as typeof fetch
    return { asked, fetchImpl }
  }

  const pagesOf = async (fetchImpl: typeof fetch): Promise<string[][]> => (await askJira(credentials, EPIC, new AbortController().signal, fetchImpl)).pages

  it.each([
    [0, 1, 0, false],
    [100, 1, 100, false],
    [130, 2, 130, false],
    [200, 2, 200, false],
    [201, 2, 200, true]
  ])('%i tasks: %i requests, %i of them read, and whether there are more: %s', async (total, requests, read, hasMore) => {
    const { asked, fetchImpl } = jiraOf(total)
    const found = tasksIn(await pagesOf(fetchImpl), SITE, EPIC, 100)!
    expect([asked.length, found.hits.length, found.hasMore]).toEqual([requests, read, hasMore])
    for (const q of asked) expect([q.get('jql'), q.get('fields')]).toEqual([JQL, 'summary,status,priority,updated,created,assignee'])
  })

  it('1,500 random Jiras: no task twice, five requests at most, and "all" only where that is so', async () => {
    let seed = 7
    const next = (n: number): number => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) >> 8) % n
    let whole = 0
    for (let i = 0; i < 1500; i++) {
      const [total, size, saysEnd, isOdd] = [next(260), 1 + next(120), next(3) > 0, next(4) === 0]
      const fetchImpl = (async (url: string) => {
        const q = new URL(url).searchParams
        const from = Number(q.get('nextPageToken') ?? 0)
        const to = Math.min(total, from + Math.min(size, Number(q.get('maxResults'))))
        // Some have issues that the app cannot read.
        const issues = many(to - from, from + 1).map((x, k) => (isOdd && k % 7 === 3 ? { key: 'nope' } : x))
        return Response.json({ issues, ...(to < total && { nextPageToken: String(to) }), ...(saysEnd && { isLast: to === total }) })
      }) as unknown as typeof fetch
      const pages = await pagesOf(fetchImpl)
      const { hits, unread, hasMore } = tasksIn(pages, SITE, EPIC, 100)!
      const world = `${total} tasks, ${size} a page`
      expect(pages.length, world).toBeLessThanOrEqual(5)
      expect(new Set(hits.map((h) => h.issue.key)).size, world).toBe(hits.length)
      if (!hasMore) expect(hits.length + unread, world).toBe(total)
      whole += Number(!hasMore)
    }
    expect(whole).toBeGreaterThan(300)
  })

  it('a page that fails leaves what was read before it, and says why; without any page there is nothing', async () => {
    const answers = [Response.json({ issues: many(100), nextPageToken: 'p2', isLast: false }), new Response('', { status: 503 })]
    const { pages, failed } = await askJira(credentials, EPIC, new AbortController().signal, (async () => answers.shift()!) as unknown as typeof fetch)
    expect([pages.length, (failed as Error).message]).toEqual([1, 'Jira answered with an error (HTTP 503)'])
    expect(tasksIn(pages, SITE, EPIC, 100)).toMatchObject({ hasMore: true })
    await expect(askJira(credentials, EPIC, new AbortController().signal, (async () => new Response('', { status: 503 })) as unknown as typeof fetch)).rejects.toThrow('HTTP 503')
  })

  it('pages that are smaller than asked for are followed too, but never without end', async () => {
    const { asked, fetchImpl } = jiraOf(150, 60)
    expect(tasksIn(await pagesOf(fetchImpl), SITE, EPIC, 100)!.hits).toHaveLength(150)
    expect(asked).toHaveLength(3)
    const drip = jiraOf(200, 1)
    expect(tasksIn(await pagesOf(drip.fetchImpl), SITE, EPIC, 100)).toMatchObject({ hasMore: true })
    // Each request has 20 seconds, and a check that is due waits for two minutes at most.
    expect(drip.asked.length).toBeLessThanOrEqual(5)
    // An empty page that says there is more leads nowhere.
    const empty = vi.fn(async () => Response.json({ issues: [], nextPageToken: 'again' }))
    await pagesOf(empty as unknown as typeof fetch)
    expect(empty).toHaveBeenCalledTimes(1)
  })
})

const ticket = (key: string, over: Partial<Ticket> = {}, site = SITE): Ticket => ({ id: key, source: 'jira', key, title: key, url: `https://${site}/browse/${key}`, parent: { key: EPIC, title: 'Refunds' }, createdAt: 1, updatedAt: 1, done: false, ...over })
interface World {
  token?: string
  tickets?: Ticket[]
  tools?: string[]
  online?: boolean
  problem?: string
  fetchImpl?: typeof fetch
  /** In the place of the made-up tickets. */
  list?: () => Promise<Ticket[]>
  applyJira?: (input: JiraSyncInput) => Promise<unknown>
}
function world(over: World = {}) {
  let tickets = over.tickets ?? [ticket('PAY-1')]
  let at = 1000
  let token = over.token
  /** What happens while the settings are being read. */
  const during: Array<() => void> = []
  /** How it was asked what keeps Claude Code from starting. */
  const looked: string[] = []
  const pending: Array<{ request: SearchRequest; answer(texts: string[]): void; fail(e: Error): void }> = []
  const lists: JiraSyncInput[] = []
  const search = createOutsideSearch({
    settings: async () => {
      during.shift()?.()
      return { ...defaultSettings, watcherTools: over.tools ?? [JIRA], slackScope: 'all' }
    },
    state: async () => ({ tools: [JIRA] }),
    credentials: async () => (token === undefined ? null : { site: token, email: 'a@b.test', token: 't' }),
    tickets: over.list ?? (async () => tickets),
    isOnline: () => over.online ?? true,
    now: () => at,
    claude: {
      problem: async (from) => (looked.push(from ?? 'anew'), over.problem),
      find: (request, signal) =>
        new Promise((resolve, reject) => {
          pending.push({ request, answer: resolve, fail: reject })
          signal.addEventListener('abort', () => reject(new SearchError(STOPPED)))
        })
    },
    addFound: async () => undefined,
    applyJira: over.applyJira ?? (async (input) => {
      lists.push(input)
      tickets = [...tickets, ...input.tickets.map((j) => ticket(j.key, { title: j.title, parent: j.parent ?? undefined }))]
    }),
    ...(over.fetchImpl && { fetchImpl: over.fetchImpl })
  })
  const until = async (n: number) => {
    await vi.waitFor(() => expect(pending).toHaveLength(n))
    return pending[n - 1]!
  }
  return { search, pending, until, lists, during, looked, setNow: (n: number) => void (at = n), setToken: (site?: string) => void (token = site) }
}
const tasksOf = (r: EpicResult): OutsideHit[] => (r.ok ? r.look.tasks : [])
const TOKEN = `https://${SITE}`

describe('whether and how an epic can be asked about', () => {
  it.each<[string, World, object]>([
    ['with a token', { token: TOKEN, problem: 'Claude Code is not installed.' }, { ok: true, via: 'api', site: SITE }],
    ['without one, through Claude Code', {}, { ok: true, via: 'claude', site: SITE }],
    ['with a token of another site, through Claude Code too', { token: 'https://other.atlassian.net' }, { ok: true, via: 'claude', site: SITE }],
    ['on the site of the epic, not on that of the most tickets', { tickets: [ticket('X-1', { parent: undefined }, 'old.atlassian.net'), ticket('X-2', { parent: undefined }, 'old.atlassian.net'), ticket('PAY-1')] }, { ok: true, via: 'claude', site: SITE }],
    ['no ticket says where it is', { tickets: [ticket('PAY-1', { url: undefined })] }, { ok: false, reason: 'No ticket in PAY-100 says on which Jira site it is, so the app cannot ask there.' }],
    ['it is on no site of Atlassian', { tickets: [ticket('PAY-1', {}, 'jira.example.com')] }, { ok: false, reason: 'PAY-100 is on jira.example.com, and the app can ask only sites at atlassian.net.' }],
    ['no search in the list', { tools: [] }, { ok: false, reason: "No Jira search is among the watcher's tools. You can add a Jira token in Settings." }],
    ['offline', { online: false }, { ok: false, reason: 'This Mac is offline. Try again when it is connected.' }],
    ['no Claude Code', { problem: 'Claude Code is not installed.' }, { ok: false, reason: 'Claude Code is not installed.' }]
  ])('%s', async (_name, over, way) => {
    const fetchImpl = vi.fn()
    const w = world({ ...over, fetchImpl })
    expect(await w.search.epicLook(EPIC)).toEqual({ way, look: null })
    // A press finds the same, and says that nothing was asked.
    if (!('via' in way)) expect(await w.search.askEpic(EPIC, 'claude')).toEqual({ ...way, way })
    // To say it nobody is asked, and nothing is started.
    expect([w.pending.length, fetchImpl.mock.calls.length]).toEqual([0, 0])
  })

  it('what is no key of an issue is asked about nowhere', async () => {
    const w = world({ tickets: [ticket('PAY-1', { parent: { key: 'own-1' } })] })
    for (const key of ['own-1', 'PAY-100" OR project = "HR', '']) {
      expect(await w.search.askEpic(key, 'claude'), key).toMatchObject({ ok: false })
      expect((await w.search.epicLook(key)).way.ok, key).toBe(false)
    }
    expect(w.pending).toHaveLength(0)
  })
})

describe('the one question of a press', () => {
  it('through Claude Code: one run with that one call, and what came is kept with its time', async () => {
    const w = world()
    const run = w.search.askEpic(EPIC, 'claude')
    const { request, answer } = await w.until(1)
    expect(request).toMatchObject({ scope: undefined, known: [JIRA], call: { source: 'jira', epic: EPIC, tool: JIRA, input: { cloudId: SITE, jql: JQL, maxResults: 50 } } })
    w.setNow(5000)
    answer(text({ data: { issues: [issue(1), issue(7, { assignee: null })] } }))
    const result = await run
    expect(result).toMatchObject({ ok: true, look: { at: 5000, site: SITE, hasMore: false, unread: 0, tasks: [{ where: 'PAY-7', owner: null }, { where: 'PAY-1', owner: 'Tess Okoro' }] } })
    expect((await w.search.epicLook(EPIC)).look).toEqual(result.ok && result.look)
    expect((await w.search.epicLook('PAY-200')).look).toBeNull()
    expect(w.pending).toHaveLength(1)
  })

  it('with a token the app asks Jira itself, and no run is started', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ issues: [issue(7)], isLast: true }))
    const w = world({ token: TOKEN, fetchImpl: fetchImpl as unknown as typeof fetch })
    expect(tasksOf(await w.search.askEpic(EPIC, 'api'))).toHaveLength(1)
    expect([fetchImpl.mock.calls.length, w.pending.length]).toEqual([1, 0])
  })

  it('a search and another epic leave what was found, and a new look takes its place', async () => {
    const w = world()
    const ask = async (key: string, ...issues: unknown[]): Promise<EpicResult> => {
      const run = w.search.askEpic(key, 'claude')
      ;(await w.until(w.pending.length + 1)).answer(text({ issues, isLast: true }))
      return run
    }
    const [first] = tasksOf(await ask(EPIC, issue(7)))
    const search = w.search.run('jira', 'refund')
    ;(await w.until(2)).answer(text({ issues: [issue(9)] }))
    expect(await search).toMatchObject({ ok: true, hits: [{ where: 'PAY-9' }] })
    expect(await w.search.makeTicket(first!.id)).toEqual({ ok: true, ticketId: 'PAY-7' })
    const [again] = tasksOf(await ask(EPIC, issue(8)))
    expect((await w.search.epicLook(EPIC)).look?.tasks.map((t) => t.where)).toEqual(['PAY-8'])
    expect(await w.search.makeTicket(first!.id)).toMatchObject({ ok: false })
    expect(await w.search.makeTicket(again!.id)).toEqual({ ok: true, ticketId: 'PAY-8' })
  })

  it('a ticket that is made of one stands in this folder at once, and marks no other as missing', async () => {
    const w = world()
    const run = w.search.askEpic(EPIC, 'claude')
    ;(await w.until(1)).answer(text({ issues: [issue(7), issue(8, { category: 'done' })], isLast: true }))
    const [open, done] = tasksOf(await run).toSorted((a, b) => a.where.localeCompare(b.where))
    expect(await w.search.makeTicket(open!.id)).toEqual({ ok: true, ticketId: 'PAY-7' })
    expect(w.lists).toMatchObject([{ complete: false, tickets: [{ key: 'PAY-7', parent: { key: EPIC } }] }])
    expect(await w.search.makeTicket(done!.id)).toEqual({ ok: false, reason: 'No ticket is made of an issue that is done.' })
  })
})

describe('a task that is the own ticket already', () => {
  it('also without an address: that one is opened, and no other is made', async () => {
    const w = world({ tickets: [ticket('PAY-1'), ticket('PAY-8', { url: undefined })] })
    const run = w.search.askEpic(EPIC, 'claude')
    ;(await w.until(1)).answer(text({ issues: [issue(8)], isLast: true }))
    expect(await w.search.makeTicket(tasksOf(await run)[0]!.id)).toEqual({ ok: true, ticketId: 'PAY-8' })
    expect(w.lists).toEqual([])
  })
})

describe('three presses on "Make a ticket" at once', () => {
  it('make one ticket, and each press leads to it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'td-epic-'))
    try {
      const store = createTicketStore(dir)
      await store.upsert(ticket('PAY-1'))
      const deps = { now: () => 5, isRunning: () => false, isFolderThere: async () => true, onTicketChanged: () => undefined }
      const w = world({ list: () => store.listAll(), applyJira: (input) => applyJiraToStore(store, input, deps) })
      const run = w.search.askEpic(EPIC, 'claude')
      ;(await w.until(1)).answer(text({ issues: [issue(7)], isLast: true }))
      const [task] = tasksOf(await run)
      const made = await Promise.all([1, 2, 3].map(() => w.search.makeTicket(task!.id)))
      expect(made).toEqual([1, 2, 3].map(() => ({ ok: true, ticketId: 'PAY-7' })))
      expect((await store.listAll()).map((t) => t.key).toSorted()).toEqual(['PAY-1', 'PAY-7'])
    } finally {
      await rm(dir, { recursive: true, force: true, maxRetries: 5 })
    }
  })
})

describe('one at a time, and never beside a check', () => {
  it('"Stop" ends it, what was found before stays, and nothing else runs meanwhile', async () => {
    const w = world()
    const first = w.search.askEpic(EPIC, 'claude')
    ;(await w.until(1)).answer(text({ issues: [issue(7)], isLast: true }))
    await first
    const second = w.search.askEpic(EPIC, 'claude')
    await w.until(2)
    const RUNNING = { ok: false, reason: 'Another search is running.' }
    expect(await w.search.run('jira', 'refund')).toEqual(RUNNING)
    // Another epic hears of it, and the press there has asked nothing.
    expect((await w.search.epicLook('PAY-200')).way).toEqual(RUNNING)
    expect(await w.search.askEpic('PAY-200', 'claude')).toEqual({ ...RUNNING, way: RUNNING })
    // The page of this one is told how it stands once its own question is over, and never that another one runs.
    const own = w.search.epicLook(EPIC)
    w.search.stop()
    expect(await second).toEqual({ ok: false, reason: STOPPED, isStopped: true })
    expect((await own).way).toEqual({ ok: true, via: 'claude', site: SITE })
    expect((await w.search.epicLook(EPIC)).look?.tasks.map((t) => t.where)).toEqual(['PAY-7'])
  })

  it('with a token "Stop" ends it too: no further page is asked for, and nothing is kept', async () => {
    let answerFirst = (): void => undefined
    const fetchImpl = vi.fn(() => new Promise<Response>((resolve) => (answerFirst = () => resolve(Response.json({ issues: many(100), nextPageToken: 'p2', isLast: false })))))
    const w = world({ token: TOKEN, fetchImpl: fetchImpl as unknown as typeof fetch })
    const run = w.search.askEpic(EPIC, 'api')
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1))
    w.search.stop()
    expect(await run).toEqual({ ok: false, reason: STOPPED, isStopped: true })
    answerFirst()
    await new Promise((r) => setTimeout(r, 5))
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect((await w.search.epicLook(EPIC)).look).toBeNull()
  })

  it('a check that is due waits for it, and while one runs only a token can ask', async () => {
    const w = world()
    let end = (): void => undefined
    const start = vi.fn(async () => ({ id: 'r', startedAt: 1, cancel: () => undefined, done: new Promise<never>((r) => (end = r as () => void)) }))
    const run = w.search.askEpic(EPIC, 'claude')
    const { answer } = await w.until(1)
    const due = w.search.beside({ start }).start({} as never)
    await new Promise((r) => setTimeout(r, 5))
    expect(start).not.toHaveBeenCalled()
    answer(text({ issues: [], isLast: true }))
    expect(tasksOf(await run)).toEqual([])
    await due
    const CHECKING = { ok: false, reason: 'A check is running now. Ask when it is over.' }
    expect(await w.search.askEpic(EPIC, 'claude')).toEqual({ ...CHECKING, way: CHECKING })
    expect((await w.search.epicLook(EPIC)).way).toEqual(CHECKING)
    end()
    const token = world({ token: TOKEN, fetchImpl: (async () => Response.json({ issues: [], isLast: true })) as unknown as typeof fetch })
    await token.search.beside({ start }).start({} as never)
    expect(await token.search.askEpic(EPIC, 'api')).toMatchObject({ ok: true })
  })
})

describe('what the button named is what is done', () => {
  it('the token went away since: no run is started, and it says what it would take now; the other way round too', async () => {
    const w = world({ token: TOKEN, fetchImpl: vi.fn() })
    expect((await w.search.epicLook(EPIC)).way).toMatchObject({ via: 'api' })
    w.setToken()
    const reason = 'Nothing was asked: it takes another way now. The button says what that takes.'
    expect(await w.search.askEpic(EPIC, 'api')).toEqual({ ok: false, reason, way: { ok: true, via: 'claude', site: SITE } })
    expect(w.pending).toHaveLength(0)
    w.setToken(TOKEN)
    expect(await w.search.askEpic(EPIC, 'claude')).toEqual({ ok: false, reason, way: { ok: true, via: 'api', site: SITE } })
    expect(w.pending).toHaveLength(0)
  })

  it('a check that comes at the last moment before the run goes first', async () => {
    const w = world()
    const start = vi.fn(async () => ({ id: 'r', startedAt: 1, cancel: () => undefined, done: new Promise<never>(() => undefined) }))
    // The settings are read once for the way, and once more right before the run.
    w.during.push(() => undefined, () => void w.search.beside({ start }).start({} as never))
    const CHECKING = { ok: false, reason: 'A check is running now. Ask when it is over.' }
    expect(await w.search.askEpic(EPIC, 'claude')).toEqual({ ...CHECKING, way: CHECKING })
    expect(w.pending).toHaveLength(0)
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  })
})

describe('to look starts no program', () => {
  it('it goes by what is known of Claude Code, and only a press looks anew', async () => {
    const w = world()
    await w.search.epicLook(EPIC)
    expect(w.looked).toEqual(['known'])
    await w.search.epicLook(EPIC, true)
    void w.search.askEpic(EPIC, 'claude')
    await w.until(1)
    expect(w.looked).toEqual(['known', 'anew', 'anew'])
  })

  it('wired as the app does it: no version is asked for, however old what is known is', async () => {
    let at = 1_000_000
    let version = '2.1.200'
    const getVersion = vi.fn(async () => version)
    const info = createClaudeInfo({ findBinary: async () => '/bin/claude', getVersion, detect: detectCapabilities, now: () => at })
    const claude = createClaudeSearch({ claudeBinary: async () => (await info.info()).binary, caps: async () => (await info.info()).caps!, known: info.known, server: {} as never, pluginDir: '/x', cwd: '/x', now: () => at })
    // Nobody has looked yet: it may work, and the press will say.
    expect(await claude.problem('known')).toBeUndefined()
    expect(getVersion).not.toHaveBeenCalled()
    expect(await claude.problem()).toMatch(/^Update Claude Code to /)
    at += 10 * CLAUDE_INFO_TTL_MS
    version = '2.1.360'
    expect(await claude.problem('known')).toMatch(/^Update Claude Code to /)
    expect(getVersion).toHaveBeenCalledTimes(1)
    expect(await claude.problem()).toBeUndefined()
    expect(await claude.problem('known')).toBeUndefined()
    expect(getVersion).toHaveBeenCalledTimes(2)
  })
})

describe('when it does not work it says why, and what was found before stays', () => {
  const GONE = `${SITE} has no ${EPIC} that you can see: it may be gone, or you may not see it. "Open in Jira" shows it.`
  const withToken = (answer: () => Response): Promise<EpicResult> => world({ token: TOKEN, fetchImpl: (async () => answer()) as unknown as typeof fetch }).search.askEpic(EPIC, 'api')
  const refusal = (...errorMessages: string[]) => () => Response.json({ errorMessages, warningMessages: [] }, { status: 400 })

  it('Jira does not know the epic: only where its sentence is about this issue', async () => {
    for (const field of ['parent', 'key']) expect(await withToken(refusal(`An issue with key '${EPIC}' does not exist for field '${field}'.`)), field).toEqual({ ok: false, reason: GONE })
    const w = world()
    const run = w.search.askEpic(EPIC, 'claude')
    ;(await w.until(1)).fail(new SearchError('The Jira connector answered: no.', JSON.stringify({ error: true, message: 'JQL validation failed: Issue does not exist or you do not have permission to see it.', statusCode: 400 })))
    expect(await run).toEqual({ ok: false, reason: GONE })
  })

  it.each<[string, () => Response, string]>([
    ['the field', refusal("Field 'parent' does not exist or you do not have permission to view it."), "Jira did not take the question: Field 'parent' does not exist or you do not have permission to view it."],
    ['another issue', refusal("An issue with key 'PAY-101' does not exist for field 'parent'."), "Jira did not take the question: An issue with key 'PAY-101' does not exist for field 'parent'."],
    ['more than the issue', refusal(`An issue with key '${EPIC}' does not exist for field 'parent'.`, 'The search is not available.'), `Jira did not take the question: An issue with key '${EPIC}' does not exist for field 'parent'. The search is not available.`],
    ['text of others: cleaned, and cut', refusal(`\u202eno\u200b\n${'x'.repeat(500)}`), `Jira did not take the question: no ${'x'.repeat(196)}\u2026`],
    ['no words at all', () => new Response('<html>', { status: 400 }), 'Jira answered with an error (HTTP 400)']
  ])("any other refusal is told in Jira's own words: %s", async (_name, answer, reason) => {
    expect(await withToken(answer)).toEqual({ ok: false, reason })
  })

  it('Jira asks for a pause: nothing says that the app tries again by itself, in a search neither', async () => {
    const PAUSE = { ok: false, reason: 'Jira asks for a pause. Try again in a minute.' }
    expect(await withToken(() => new Response('', { status: 429 }))).toEqual(PAUSE)
    const w = world({ token: TOKEN, fetchImpl: (async () => new Response('', { status: 429 })) as unknown as typeof fetch })
    expect(await w.search.run('jira', 'refund')).toEqual(PAUSE)
  })

  it('what was read before a page failed is shown, with the reason, and that there can be more', async () => {
    const answers = [() => Response.json({ issues: many(100), nextPageToken: 'p2', isLast: false }), () => new Response('', { status: 429 })]
    const w = world({ token: TOKEN, fetchImpl: (async () => answers.shift()!()) as unknown as typeof fetch })
    const result = await w.search.askEpic(EPIC, 'api')
    expect(result).toMatchObject({ ok: true, look: { hasMore: true, cutBy: 'Jira asks for a pause. Try again in a minute.' } })
    expect(tasksOf(result)).toHaveLength(100)
  })

  it('all else in the words that are there for it', async () => {
    expect(await withToken(() => new Response('', { status: 401 }))).toEqual({ ok: false, reason: 'Jira rejected the token' })
    const w = world()
    const failed = w.search.askEpic(EPIC, 'claude')
    ;(await w.until(1)).fail(new SearchError('The Jira connector is signed out in Claude Code. Sign in again with /mcp there.'))
    expect(await failed).toEqual({ ok: false, reason: 'The Jira connector is signed out in Claude Code. Sign in again with /mcp there.' })
    const odd = w.search.askEpic(EPIC, 'claude')
    ;(await w.until(2)).answer(['something else'])
    expect(await odd).toEqual({ ok: false, reason: 'The answer could not be read. Try again, or open the epic in Jira.' })
  })
})
