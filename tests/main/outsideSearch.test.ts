import { describe, expect, it, vi } from 'vitest'
import type { OutsideHit, OutsideResult } from '@shared/outsideSearch'
import { defaultSettings, type Settings, type SlackScope } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import type { InboxItemInput, JiraSyncInput } from '../../src/main/server/mcpTools'
import { createOutsideSearch, type OutsideSearch } from '../../src/main/search/outsideSearch'
import { SearchError, STOPPED, type SearchRequest } from '../../src/main/search/claudeSearch'

const ALL = 'mcp__claude_ai_Slack__slack_search_public_and_private'
const PUBLIC = 'mcp__claude_ai_Slack__slack_search_public'
const JIRA = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
const ME = 'U0999WXYZ'
const TS = '1700000000.000100'
const slackAnswer = (...hits: Array<{ id?: string; ts?: string; from?: string; text?: string }>): string[] => [
  JSON.stringify({
    results: hits
      .map(({ id = 'C0123ABCD', ts = TS, from = 'Jane Doe (ID: U0123ABCD)', text = 'the refund fails' }, i) =>
        [`### Result ${i + 1} of ${hits.length}`, `Channel: ${id.startsWith('D') ? 'DM' : '#payments'} (ID: ${id})`, `From: ${from}`, `Message_ts: ${ts}`, `Permalink: [link](https://example.slack.com/archives/${id}/p${ts.replace('.', '')})`, 'Text: ', `> ${text}`, '', '---'].join('\n')
      )
      .join('\n')
  })
]
const issue = (key: string, status = 'In Progress', category = 'indeterminate') => ({ id: '1', key, fields: { summary: `Title of ${key}`, status: { name: status, statusCategory: { key: category } }, priority: { name: 'High' }, updated: '2026-12-09T20:15:00.000+0530', created: '2026-12-01T10:00:00.000+0530' } })
const jiraTicket = (key: string, site = 'team.atlassian.net', over: Partial<Ticket> = {}): Ticket => ({ id: key, source: 'jira', key, title: key, url: `https://${site}/browse/${key}`, createdAt: 1, updatedAt: 1, done: false, ...over })

/** A search in Claude Code that ends when the test says so. */
interface Pending { request: SearchRequest; answer(texts: string[]): void; fail(e: Error): void }
function world(over: { scope?: SlackScope; token?: boolean; tickets?: Ticket[]; tools?: string[]; known?: string[]; user?: string | null; online?: boolean; problem?: string; fetchImpl?: typeof fetch } = {}) {
  let settings: Settings = { ...defaultSettings, watcherTools: over.tools ?? [ALL, 'mcp__claude_ai_Slack__slack_read_thread', JIRA], teamHandles: ['S0123ABCD', '@team'], ...(over.scope && { slackScope: over.scope }) }
  let tickets = over.tickets ?? [jiraTicket('PAY-1')]
  let user = over.user === undefined ? ME : over.user
  const pending: Pending[] = []
  const found: Array<{ item: InboxItemInput; ids: unknown }> = []
  const lists: JiraSyncInput[] = []
  /** What happens while the settings are being read. */
  const during: Array<() => void> = []
  const search: OutsideSearch = createOutsideSearch({
    settings: async () => {
      const read = settings
      during.shift()?.()
      return read
    },
    state: async () => ({ tools: over.known ?? [ALL, PUBLIC, JIRA], ...(user !== null && { user }) }),
    credentials: async () => (over.token ? { site: 'https://team.atlassian.net', email: 'a@b.test', token: 't' } : null),
    tickets: async () => tickets,
    isOnline: () => over.online ?? true,
    now: () => 1,
    claude: {
      problem: async () => over.problem,
      find: (request, signal) =>
        new Promise((resolve, reject) => {
          pending.push({ request, answer: resolve, fail: reject })
          signal.addEventListener('abort', () => reject(new SearchError(STOPPED)))
        })
    },
    addFound: async (item, ids) => {
      found.push({ item, ids })
      const t: Ticket = { ...jiraTicket('SLACK-1'), source: 'slack', slack: { channel: item.channel, author: item.author, permalink: item.permalink, threadTs: item.threadTs, messages: [{ ts: TS, author: item.author, text: item.text }] } }
      tickets = [...tickets, t]
      return t
    },
    applyJira: async (input) => {
      lists.push(input)
      for (const j of input.tickets) if (j.statusCategory !== 'done') tickets = [...tickets, { ...jiraTicket(j.key), title: j.title, url: j.url }]
    },
    ...(over.fetchImpl && { fetchImpl: over.fetchImpl })
  })
  const until = async (n: number): Promise<Pending> => {
    await vi.waitFor(() => expect(pending).toHaveLength(n))
    return pending[n - 1]!
  }
  return { search, isKnownAs: (id: string) => void (user = id), during, pending, until, found, lists, save: (next: Partial<Settings>) => search.settingsSaved((settings = { ...settings, ...next })) }
}
const hitsOf = (r: OutsideResult): OutsideHit[] => (r.ok ? r.hits : [])

describe('the model of a search', () => {
  it.each([['haiku', 'sonnet'], ['opus', 'opus'], [undefined, undefined]])('is that of the checks, and Sonnet in the place of the small one (%s)', async (watcherModel, model) => {
    const w = world({ scope: 'all' })
    if (watcherModel !== undefined) w.save({ watcherModel })
    for (const source of ['slack', 'jira'] as const) {
      const asked = w.search.run(source, 'refund')
      await w.until(1)
      const { request, answer } = w.pending.pop()!
      expect(request.model).toBe(model)
      answer([])
      await asked
    }
  })
})

describe('whether Slack can be searched', () => {
  it.each<[string, Parameters<typeof world>[0], object]>([
    ['everything allowed', { scope: 'all' }, { ok: true, via: 'claude' }],
    ['public channels only', { scope: 'public' }, { ok: true, via: 'claude', publicOnly: true }],
    ['not at all', { scope: 'off' }, { ok: false, reason: 'You do not want Slack read. Settings → Watcher has your answer.' }],
    ['no answer yet', {}, { ok: false, reason: 'First say what the app may read of your Slack, in Settings → Watcher.' }],
    ['public channels only, and no search that sees only these', { scope: 'public', known: [ALL], tools: [ALL] }, { ok: false, reason: 'Your Slack connector has no search that is known to see only public channels.' }],
    ["another connector's search", { scope: 'all', tools: ['mcp__my_slack__search_messages'] }, { ok: false, reason: "The app knows only the search of Slack's own connector, and that is not among the watcher's tools in Settings." }],
    ['offline', { scope: 'all', online: false }, { ok: false, reason: 'This Mac is offline. Try again when it is connected.' }],
    ['no Claude Code', { scope: 'all', problem: 'Claude Code is not installed.' }, { ok: false, reason: 'Claude Code is not installed.' }]
  ])('%s', async (_name, over, way) => {
    const w = world(over)
    expect((await w.search.ways()).slack).toEqual(way)
    // The click finds the same.
    if (!('via' in way)) {
      expect(await w.search.run('slack', 'refund')).toEqual(way)
      expect(w.pending).toHaveLength(0)
    }
  })

  it('a list with the public search alone finds public channels alone, and says so', async () => {
    expect((await world({ scope: 'all', tools: [PUBLIC] }).search.ways()).slack).toEqual({ ok: true, via: 'claude', publicOnly: true })
  })
})

describe('whether Jira can be searched', () => {
  it.each<[string, Parameters<typeof world>[0], object]>([
    ['with a token', { token: true, tickets: [], problem: 'Claude Code is not installed.' }, { ok: true, via: 'api', site: 'team.atlassian.net' }],
    ['without one, through Claude Code, whatever may be read of Slack', { scope: 'off' }, { ok: true, via: 'claude', site: 'team.atlassian.net' }],
    ['of several sites the one of the most tickets', { tickets: [jiraTicket('X-1', 'old.atlassian.net'), jiraTicket('PAY-1'), jiraTicket('PAY-2')] }, { ok: true, via: 'claude', site: 'team.atlassian.net' }],
    ['no Jira ticket says which site it is', { tickets: [jiraTicket('PAY-1', 'jira.example.com')] }, { ok: false, reason: 'The app learns the address of your Jira with your first Jira ticket. Or add a Jira token in Settings.' }],
    ['no search in the list', { tools: [ALL] }, { ok: false, reason: "No Jira search is among the watcher's tools. You can add a Jira token in Settings." }]
  ])('%s', async (_name, over, way) => {
    expect((await world(over).search.ways()).jira).toEqual(way)
  })
})

describe('a search in Slack', () => {
  it('asks for the words that were typed, as far as the user allows, and gives what Slack answered', async () => {
    const w = world({ scope: 'all' })
    const run = w.search.run('slack', 'slack: refund "checkout page"')
    const { request, answer } = await w.until(1)
    expect(request).toMatchObject({ scope: 'all', call: { source: 'slack', tool: ALL, input: { keywords: ['refund', '"checkout page"'] } }, known: [ALL, PUBLIC, JIRA] })
    answer(slackAnswer({}, { ts: '1700000009.000100', from: `Sam Roe (ID: ${ME})` }))
    const result = await run
    expect(result).toMatchObject({ ok: true, unread: 0, hits: [{ who: 'Sam Roe', mine: true }, { who: 'Jane Doe', where: '#payments', text: 'the refund fails' }] })
    expect(new Set(hitsOf(result).map((h) => h.id)).size).toBe(2)
  })

  it('"public channels only": the public search, and what sees more is named as refused', async () => {
    const w = world({ scope: 'public' })
    void w.search.run('slack', 'refund')
    const { request } = await w.until(1)
    expect(request.call.tool).toBe(PUBLIC)
    expect(request.scope).toBe('public')
    expect(request.refused).toContain(ALL)
  })

  it('the answer is asked anew at each click, and one that allows less ends a search at once and forgets what was found', async () => {
    const w = world({ scope: 'all' })
    const first = w.search.run('slack', 'refund')
    ;(await w.until(1)).answer(slackAnswer({}))
    const [hit] = hitsOf(await first)
    const second = w.search.run('slack', 'refund')
    await w.until(2)
    w.save({ slackScope: 'public' })
    expect(await second).toEqual({ ok: false, reason: 'You allow less of Slack now, so the search was stopped.' })
    expect(await w.search.makeTicket(hit!.id)).toEqual({ ok: false, reason: 'The app does not have this any more. Search again.' })
    void w.search.run('slack', 'refund')
    expect((await w.until(3)).request.call.tool).toBe(PUBLIC)
    // More than before, or another setting, ends nothing.
    w.save({ slackScope: 'all', watcherIntervalMin: 30 })
    expect((await w.search.ways()).slack).toMatchObject({ ok: false, reason: 'Another search is running.' })
  })

  it('and an answer that is saved while the old one is being read counts too', async () => {
    const w = world({ scope: 'all' })
    w.during.push(() => w.save({ slackScope: 'public' }))
    void w.search.run('slack', 'refund')
    expect((await w.until(1)).request).toMatchObject({ scope: 'public', call: { tool: PUBLIC } })
  })

  it('an answer that the app cannot read is not "nothing found"', async () => {
    const w = world({ scope: 'all' })
    const run = w.search.run('slack', 'refund')
    ;(await w.until(1)).answer(['something else'])
    expect(await run).toEqual({ ok: false, reason: 'The answer could not be read. Try again, or search in Slack itself.' })
    const none = w.search.run('slack', 'refund')
    ;(await w.until(2)).answer([JSON.stringify({ results: '' })])
    expect(await none).toEqual({ ok: true, hits: [], unread: 0 })
  })

  it('without a word, or with too many, there is none', async () => {
    const w = world({ scope: 'all' })
    expect(await w.search.run('slack', ' slack: "?!" ')).toEqual({ ok: false, reason: 'There is no word to search for.' })
    expect(await w.search.run('slack', 'x'.repeat(201))).toEqual({ ok: false, reason: 'That is too long for a search. Take fewer words.' })
    expect(w.pending).toHaveLength(0)
  })
})

describe('a search in Jira', () => {
  it('through Claude Code: on the site of the most of the tickets', async () => {
    const w = world({ tickets: [jiraTicket('X-1', 'old.atlassian.net'), jiraTicket('PAY-1'), jiraTicket('PAY-2')] })
    const run = w.search.run('jira', 'refund')
    const { request, answer } = await w.until(1)
    expect(request.call).toMatchObject({ source: 'jira', tool: JIRA, input: { cloudId: 'team.atlassian.net', jql: 'text ~ "refund" ORDER BY updated DESC' } })
    answer([JSON.stringify({ data: { issues: [issue('PAY-7')] } })])
    expect(await run).toMatchObject({ ok: true, site: 'team.atlassian.net', hits: [{ where: 'PAY-7', text: 'Title of PAY-7', status: 'In Progress', url: 'https://team.atlassian.net/browse/PAY-7' }] })
  })

  it('with a token the app asks Jira itself, once, for 20 at most, and no run is started', async () => {
    const asked: string[] = []
    const fetchImpl = (async (url: string) => (asked.push(url), Response.json({ issues: Array.from({ length: 20 }, (_, i) => issue(`PAY-${i + 1}`)), nextPageToken: 'more' }))) as unknown as typeof fetch
    const w = world({ token: true, fetchImpl })
    expect(hitsOf(await w.search.run('jira', 'refund OR "x"'))).toHaveLength(20)
    expect(asked).toHaveLength(1)
    const params = new URL(asked[0]!).searchParams
    expect(params.get('jql')).toBe('text ~ "refund or x" ORDER BY updated DESC')
    expect(params.get('maxResults')).toBe('20')
    expect(params.get('fields')).toBe('summary,status,priority,updated,created')
    expect(w.pending).toHaveLength(0)
  })

  const NO_SUCH = "An issue with key 'PAY-482' does not exist for field 'key'."
  const NONE = { ok: false, reason: 'team.atlassian.net has no issue PAY-482 that you can see. To search for it as a word, type it in small letters.' }
  /** Letter for letter what the connector gave. */
  const REAL = JSON.stringify({ error: true, message: 'JQL validation failed: Issue does not exist or you do not have permission to see it.', repairHint: 'Each clause is field operator value, joined with AND/OR.', statusCode: 400 })
  const JQL = 'key = "PAY-482" OR text ~ "\\"pay-482\\"" ORDER BY updated DESC'

  it('an issue key finds its issue, through Claude Code and with a token', async () => {
    const w = world()
    void w.search.run('jira', 'PAY-482')
    expect((await w.until(1)).request.call.input['jql']).toBe(JQL)
    const asked: string[] = []
    const token = world({ token: true, fetchImpl: (async (url: string) => (asked.push(url), Response.json({ issues: [issue('PAY-482')] }))) as unknown as typeof fetch })
    expect(await token.search.run('jira', 'PAY-482')).toMatchObject({ ok: true, hits: [{ where: 'PAY-482' }] })
    expect(new URL(asked[0]!).searchParams.get('jql')).toBe(JQL)
  })

  it('a key that does not exist is said, with the way to search for it as a word, when Jira says that plainly', async () => {
    const token = world({ token: true, fetchImpl: (async () => Response.json({ errorMessages: [NO_SUCH], warningMessages: [] }, { status: 400 })) as unknown as typeof fetch })
    expect(await token.search.run('jira', 'PAY-482')).toEqual(NONE)
    const w = world()
    const answered = w.search.run('jira', 'PAY-482')
    ;(await w.until(1)).answer([JSON.stringify({ issues: [], errorMessages: [NO_SUCH] })])
    expect(await answered).toEqual(NONE)
    // As an error of the connector, with Jira's own answer in it as a text.
    for (const said of [REAL, NO_SUCH, `Error: 400 Bad Request ${JSON.stringify({ error: true, message: JSON.stringify({ errorMessages: [NO_SUCH], errors: {} }) })}`]) {
      const failed = w.search.run('jira', 'PAY-482')
      ;(await w.until(w.pending.length + 1)).fail(new SearchError('The Jira connector answered: …', said))
      expect(await failed, said).toEqual(NONE)
    }
  })

  it.each<[string, string, string]>([
    ['another key', 'PAY-482', NO_SUCH.replace('482', '483')],
    ['more than that', 'PAY-482', JSON.stringify({ errorMessages: [NO_SUCH, 'The search is not available.'] })],
    ['a field too', 'PAY-482', JSON.stringify({ errorMessages: [NO_SUCH], errors: { text: 'cannot be searched' } })],
    ['something else', 'PAY-482', 'You do not have access to this site.'],
    ['a key that nobody typed', 'refund', NO_SUCH]
  ])('and no other error is: %s', async (_name, typed, said) => {
    const w = world()
    const failed = w.search.run('jira', typed)
    ;(await w.until(1)).fail(new SearchError('The Jira connector answered: no.', said))
    expect(await failed).toEqual({ ok: false, reason: 'The Jira connector answered: no.' })
    const token = world({ token: true, fetchImpl: (async () => new Response(said, { status: 400 })) as unknown as typeof fetch })
    expect(await token.search.run('jira', typed)).toEqual({ ok: false, reason: 'Jira answered with an error (HTTP 400)' })
  })

  it.each([{ issues: [], isLast: false }, { issues: [], nextPageToken: 'p2' }, { issues: [], errorMessages: ['The search is not available.'] }, { issues: [{ key: 'PAY-8' }] }, {}])('with a token too, %j is not "nothing found"', async (answer) => {
    const w = world({ token: true, fetchImpl: (async () => Response.json(answer)) as unknown as typeof fetch })
    expect(await w.search.run('jira', 'refund')).toEqual({ ok: false, reason: 'The answer could not be read. Try again, or search in Jira itself.' })
  })

  it("Jira's refusal in words; and Stop does not wait for it", async () => {
    const refused = world({ token: true, fetchImpl: (async () => new Response('', { status: 401 })) as unknown as typeof fetch })
    expect(await refused.search.run('jira', 'refund')).toEqual({ ok: false, reason: 'Jira rejected the token' })
    const slow = world({ token: true, fetchImpl: (() => new Promise(() => undefined)) as unknown as typeof fetch })
    const run = slow.search.run('jira', 'refund')
    await new Promise((r) => setTimeout(r, 5))
    slow.search.stop()
    expect(await run).toEqual({ ok: false, reason: STOPPED, isStopped: true })
  })
})

describe('one at a time, and never beside a check', () => {
  const check = () => {
    let end = (): void => undefined
    const start = vi.fn(async () => ({ id: 'r', startedAt: 1, cancel: () => undefined, done: new Promise<never>((r) => (end = r as () => void)) }))
    return { runner: { start }, start, end: () => end() }
  }

  it('a second search is refused, and "Stop" ends the first', async () => {
    const w = world({ scope: 'all' })
    const first = w.search.run('slack', 'refund')
    expect(await w.search.run('jira', 'refund')).toEqual({ ok: false, reason: 'Another search is running.' })
    await w.until(1)
    w.search.stop()
    expect(await first).toEqual({ ok: false, reason: STOPPED, isStopped: true })
    void w.search.run('jira', 'refund')
    await w.until(2)
  })

  it('a check that is due waits until the search is over, and no other search comes in between', async () => {
    const w = world({ scope: 'all' })
    const { runner, start, end } = check()
    const search = w.search.run('slack', 'refund')
    await w.until(1)
    const due = w.search.beside(runner).start({} as never)
    await new Promise((r) => setTimeout(r, 5))
    expect(start).not.toHaveBeenCalled()
    w.pending[0]!.answer(slackAnswer({}))
    await search
    const refusal = { ok: false, reason: 'A check is running now. Search when it is over.' }
    expect(await w.search.run('slack', 'refund')).toEqual(refusal)
    await due
    expect(start).toHaveBeenCalledTimes(1)
    expect((await w.search.ways()).slack).toEqual(refusal)
    end()
    await vi.waitFor(async () => expect((await w.search.ways()).slack).toMatchObject({ ok: true }))
  })

  it('one that comes while the search has not begun yet goes first', async () => {
    const w = world({ scope: 'all' })
    const { runner, start } = check()
    const search = w.search.run('slack', 'refund')
    void w.search.beside(runner).start({} as never)
    expect(await search).toMatchObject({ ok: false, reason: 'A check is running now. Search when it is over.' })
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
    expect(w.pending).toHaveLength(0)
    // Also at the last moment before the run.
    for (const source of ['slack', 'jira'] as const) {
      const late = world({ scope: 'all' })
      late.during.push(() => undefined, () => void late.search.beside(check().runner).start({} as never))
      expect(await late.search.run(source, 'refund'), source).toMatchObject({ ok: false, reason: 'A check is running now. Search when it is over.' })
      expect(late.pending).toHaveLength(0)
    }
  })

  it('with a token Jira is asked beside a check too: that is no run', async () => {
    const w = world({ token: true, fetchImpl: (async () => Response.json({ issues: [] })) as unknown as typeof fetch })
    await w.search.beside(check().runner).start({} as never)
    expect(await w.search.run('jira', 'refund')).toEqual({ ok: true, hits: [], unread: 0, site: 'team.atlassian.net' })
  })

  it('a check that could not be started holds nothing up; and after the end of the app none begins', async () => {
    const w = world({ scope: 'all' })
    await expect(w.search.beside({ start: async () => Promise.reject(new Error('no')) }).start({} as never)).rejects.toThrow('no')
    expect((await w.search.ways()).slack).toMatchObject({ ok: true })
    const search = w.search.run('slack', 'refund')
    await w.until(1)
    const { runner, start } = check()
    const due = expect(w.search.beside(runner).start({} as never)).rejects.toThrow()
    w.search.close()
    await due
    expect(await search).toMatchObject({ ok: false })
    expect(start).not.toHaveBeenCalled()
    expect(await w.search.run('slack', 'refund')).toMatchObject({ ok: false })
  })
})

describe('a ticket from a hit', () => {
  const find = async (w: ReturnType<typeof world>, source: 'slack' | 'jira', texts: string[]): Promise<OutsideHit[]> => {
    const run = w.search.run(source, 'refund')
    ;(await w.until(w.pending.length + 1)).answer(texts)
    return hitsOf(await run)
  }

  it('one that an app wrote counts like one of a person from then on, as the user asked for it', async () => {
    const w = world({ scope: 'all' })
    const run = w.search.run('slack', 'refund')
    ;(await w.until(1)).answer(slackAnswer({ from: 'Calendar App (ID: U0EXAMPLE7)  [BOT]' }, { ts: '1700000001.000100' }))
    const hits = hitsOf(await run)
    for (const hit of hits) await w.search.makeTicket(hit.id)
    expect(w.found.map((f) => f.item.byApp)).toEqual([undefined, false])
  })

  it('Slack: the message as Slack gave it, with nothing said of the rest of its thread; a second click finds the same', async () => {
    const w = world({ scope: 'all' })
    const [hit] = await find(w, 'slack', slackAnswer({ text: '<@U0999WXYZ|sam> look' }))
    expect(await w.search.makeTicket(hit!.id)).toEqual({ ok: true, ticketId: 'SLACK-1' })
    expect(w.found).toEqual([{ item: { channel: '#payments', author: 'Jane Doe', permalink: hit!.url, threadTs: TS, text: '<@U0999WXYZ|sam> look' }, ids: { users: [ME], groups: ['S0123ABCD'] } }])
    expect(await w.search.makeTicket(hit!.id)).toEqual({ ok: true, ticketId: 'SLACK-1' })
    expect(w.found).toHaveLength(1)
  })

  it('Jira: as a part of a list, so that nothing else is marked as missing', async () => {
    const w = world()
    const [hit] = await find(w, 'jira', [JSON.stringify({ issues: { nodes: [issue('PAY-7')] } })])
    expect(await w.search.makeTicket(hit!.id)).toEqual({ ok: true, ticketId: 'PAY-7' })
    expect(w.lists).toMatchObject([{ complete: false, tickets: [{ key: 'PAY-7', title: 'Title of PAY-7', url: 'https://team.atlassian.net/browse/PAY-7' }] }])
  })

  it('one that is a ticket already leads there, and nothing is written', async () => {
    const w = world({ tickets: [jiraTicket('PAY-7')] })
    const [hit] = await find(w, 'jira', [JSON.stringify({ issues: { nodes: [issue('PAY-7')] } })])
    expect(await w.search.makeTicket(hit!.id)).toEqual({ ok: true, ticketId: 'PAY-7' })
    expect(w.lists).toEqual([])
  })

  it('never over a ticket of another site with the same key', async () => {
    const w = world({ tickets: [jiraTicket('PAY-1'), jiraTicket('PAY-2'), jiraTicket('PAY-7', 'old.atlassian.net')] })
    const [hit] = await find(w, 'jira', [JSON.stringify({ issues: { nodes: [issue('PAY-7')] } })])
    expect(await w.search.makeTicket(hit!.id)).toEqual({ ok: false, reason: 'You have a ticket PAY-7 of another Jira site, and the app keeps one of each key.' })
    expect(w.lists).toEqual([])
  })

  it('none of a Slack message before the app knows who the user is, also when it learns that after the search', async () => {
    const w = world({ scope: 'all', user: null, tickets: [jiraTicket('PAY-1')] })
    const [hit] = await find(w, 'slack', slackAnswer({}))
    const refusal = { ok: false, reason: 'The app does not know yet which messages are yours. Once a check has read Slack, search again to make a ticket.' }
    expect(await w.search.makeTicket(hit!.id)).toEqual(refusal)
    w.isKnownAs(ME)
    expect(await w.search.makeTicket(hit!.id)).toEqual(refusal)
    expect(w.found).toEqual([])
    const [again] = await find(w, 'slack', slackAnswer({}))
    expect(await w.search.makeTicket(again!.id)).toMatchObject({ ok: true })
  })

  it("none of the user's own message, of an issue that is done, or of anything that the window makes up", async () => {
    const w = world({ scope: 'all' })
    const [own] = await find(w, 'slack', slackAnswer({ from: `Sam Roe (ID: ${ME})` }))
    expect(await w.search.makeTicket(own!.id)).toEqual({ ok: false, reason: 'No ticket is made of your own message.' })
    const [done] = await find(w, 'jira', [JSON.stringify({ issues: { nodes: [issue('PAY-7', 'Closed', 'done')] } })])
    expect(await w.search.makeTicket(done!.id)).toEqual({ ok: false, reason: 'No ticket is made of an issue that is done.' })
    for (const id of ['', 'PAY-7', own!.id]) expect(await w.search.makeTicket(id)).toEqual({ ok: false, reason: 'The app does not have this any more. Search again.' })
    expect([w.found, w.lists]).toEqual([[], []])
  })
})
