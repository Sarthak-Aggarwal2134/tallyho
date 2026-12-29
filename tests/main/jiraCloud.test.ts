import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  adfToText,
  clearJiraToken,
  fetchAssignedTimes,
  fetchDescription,
  issueStatus,
  loadJiraToken,
  MAX_ISSUES,
  refusalIn,
  saveJiraToken,
  searchIssues,
  transitionIssue,
  transitionsOf,
  UnsureChangeError,
  whoAmI,
  whoAmIAccount,
  type SecretBox,
  type Vault
} from '../../src/main/jira/jiraCloud'

const creds = { site: 'https://team.atlassian.net', email: 'me@example.com', token: 'tok-SECRET' }
/** The tickets of one search (the app also reads `complete`, tested below). */
const searchMyIssues = async (...args: Parameters<typeof searchIssues>) => (await searchIssues(...args)).tickets
const jsonRes = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const issue = (key: string, over: Record<string, unknown> = {}) => ({
  key,
  fields: {
    summary: `Title ${key}`,
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    priority: { name: 'High' },
    updated: '2026-12-21T10:00:00.000+0000',
    ...over
  }
})

describe('searchMyIssues', () => {
  it('calls the enhanced search endpoint with the JQL, the fields and a Basic email:token header', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes({ issues: [issue('SHOP-1')], isLast: true }))
    await searchMyIssues(creds, 'assignee = currentUser() ORDER BY updated DESC', fetchImpl)
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    const u = new URL(url)
    expect(u.origin + u.pathname).toBe('https://team.atlassian.net/rest/api/3/search/jql')
    expect(u.searchParams.get('jql')).toBe('assignee = currentUser() ORDER BY updated DESC')
    expect(u.searchParams.get('fields')).toBe('summary,status,priority,updated,created,parent')
    expect(init.method).toBe('GET')
    const headers = init.headers as Record<string, string>
    expect(headers['Authorization']).toBe(`Basic ${Buffer.from('me@example.com:tok-SECRET').toString('base64')}`)
  })

  it('maps issues to sync tickets, with the status category and the browse url', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(
      jsonRes({
        issues: [
          issue('SHOP-1'),
          issue('SHOP-2', { status: { name: 'To Do', statusCategory: { key: 'new' } }, priority: null }),
          issue('SHOP-3', { status: { name: 'Closed', statusCategory: { key: 'done' } } }),
          issue('SHOP-4', { status: { name: 'Odd', statusCategory: { key: 'undefined' } } })
        ],
        isLast: true
      })
    )
    const out = await searchMyIssues(creds, 'x', fetchImpl)
    expect(out[0]).toEqual({
      key: 'SHOP-1',
      title: 'Title SHOP-1',
      status: 'In Progress',
      statusCategory: 'in-progress',
      priority: 'High',
      url: 'https://team.atlassian.net/browse/SHOP-1',
      parent: null,
      updated: '2026-12-21T10:00:00.000+0000'
    })
    expect(out[1]).toMatchObject({ statusCategory: 'todo', status: 'To Do' })
    expect(out[1]).not.toHaveProperty('priority')
    expect(out[2]).toMatchObject({ statusCategory: 'done' })
    expect(out[3]).not.toHaveProperty('statusCategory')
  })

  it('passes the created time on, and the ids beside the tickets; an odd one of either costs only itself', async () => {
    const created = '2026-12-01T09:30:00.000+0530'
    const issues = [{ id: '10001', ...issue('A-1', { created }) }, { id: 7, ...issue('A-2', { created: 5 }) }, issue('A-3', { created: null })]
    const r = await searchIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes({ issues, isLast: true })))
    expect(r.tickets.map((t) => t.created)).toEqual([created, undefined, undefined])
    expect(r.tickets[0]).not.toHaveProperty('id')
    expect(r.issues).toEqual([{ id: '10001', key: 'A-1', updated: '2026-12-21T10:00:00.000+0000' }])
  })

  it('follows nextPageToken until the last page', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonRes({ issues: [issue('A-1'), issue('A-2')], nextPageToken: 'p2', isLast: false }))
      .mockResolvedValueOnce(jsonRes({ issues: [issue('A-3')], isLast: true }))
    const r = await searchIssues(creds, 'x', fetchImpl)
    expect(r.tickets.map((t) => t.key)).toEqual(['A-1', 'A-2', 'A-3'])
    expect(r.complete).toBe(true)
    expect(new URL((fetchImpl.mock.calls[1] as [string])[0]).searchParams.get('nextPageToken')).toBe('p2')
  })

  it('an empty page is the end only when Jira says so: with a next token the list is partial', async () => {
    const pages = vi.fn().mockResolvedValueOnce(jsonRes({ issues: [issue('A-1')], nextPageToken: 'p2' })).mockResolvedValueOnce(jsonRes({ issues: [], nextPageToken: 'p3' }))
    const r = await searchIssues(creds, 'x', pages)
    expect(r.tickets.map((t) => t.key)).toEqual(['A-1'])
    expect(r.complete).toBe(false)
    expect(pages).toHaveBeenCalledTimes(2)
    for (const end of [{ isLast: true, nextPageToken: 'p2' }, { nextPageToken: null }, { nextPageToken: '' }, {}]) {
      expect((await searchIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes({ issues: [], ...end })))).complete).toBe(true)
    }
  })

  it('an odd priority or updated costs only itself', async () => {
    const issues = [issue('A-1', { priority: 'High' }), issue('A-2', { priority: { name: 3 } }), { id: '3', ...issue('A-3', { updated: 1700000000 }) }]
    const r = await searchIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes({ issues, isLast: true })))
    expect(r.tickets.map((t) => [t.key, t.priority, t.updated])).toEqual([
      ['A-1', undefined, '2026-12-21T10:00:00.000+0000'],
      ['A-2', undefined, '2026-12-21T10:00:00.000+0000'],
      ['A-3', 'High', '']
    ])
    expect(r).toMatchObject({ unread: 0, complete: true, issues: [{ key: 'A-3', updated: '' }] })
  })

  it('stops at 200 issues and says the list is partial', async () => {
    let n = 0
    const fetchImpl = vi.fn().mockImplementation(async (url: string) => {
      const max = Number(new URL(url).searchParams.get('maxResults'))
      return jsonRes({ issues: Array.from({ length: max }, () => issue(`A-${++n}`)), nextPageToken: `t${n}`, isLast: false })
    })
    const r = await searchIssues(creds, 'x', fetchImpl)
    expect(r.tickets).toHaveLength(MAX_ISSUES)
    expect(r.complete).toBe(false)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  describe('an issue that cannot be read', () => {
    const odd = [issue('A-9', { summary: 5 }), { key: 7, fields: {} }, { key: 'A-8' }, null]
    const page = (issues: unknown, over: Record<string, unknown> = { isLast: true }) => jsonRes({ issues, ...over })

    it.each(odd.map((o) => [o]))('is left out and counted, and the list is partial: %j', async (one) => {
      const r = await searchIssues(creds, 'x', vi.fn().mockResolvedValue(page([{ id: '1', ...issue('A-1') }, one, { id: '2', ...issue('A-2') }])))
      expect(r.tickets.map((t) => t.key)).toEqual(['A-1', 'A-2'])
      expect(r.issues.map((i) => i.key)).toEqual(['A-1', 'A-2'])
      expect(r).toMatchObject({ unread: 1, complete: false })
    })

    it('is none when all can be read, or when there are none', async () => {
      expect(await searchIssues(creds, 'x', vi.fn().mockResolvedValue(page([issue('A-1')])))).toMatchObject({ unread: 0, complete: true })
      expect(await searchIssues(creds, 'x', vi.fn().mockResolvedValue(page([])))).toMatchObject({ tickets: [], unread: 0, complete: true })
    })

    it('fails the search when it is every issue: then the format changed', async () => {
      await expect(searchIssues(creds, 'x', vi.fn().mockResolvedValue(page(odd)))).rejects.toThrow("Jira's answer wasn't what we expected")
      const pages = vi.fn().mockResolvedValueOnce(page(odd, { nextPageToken: 'p2' })).mockResolvedValueOnce(page(odd))
      await expect(searchIssues(creds, 'x', pages)).rejects.toThrow("Jira's answer wasn't what we expected")
    })

    it('a page with nothing else is not yet every issue', async () => {
      const pages = vi.fn().mockResolvedValueOnce(page(odd, { nextPageToken: 'p2' })).mockResolvedValueOnce(page([issue('A-1')]))
      const r = await searchIssues(creds, 'x', pages)
      expect(r.tickets.map((t) => t.key)).toEqual(['A-1'])
      expect(r).toMatchObject({ unread: 4, complete: false })
    })

    it('counts towards the 200, so the search ends', async () => {
      const pages = vi.fn().mockImplementation(async (url: string) => {
        const max = Number(new URL(url).searchParams.get('maxResults'))
        return page([issue('A-1'), ...Array.from({ length: max - 1 }, () => null)], { nextPageToken: 'more', isLast: false })
      })
      expect(await searchIssues(creds, 'x', pages)).toMatchObject({ unread: MAX_ISSUES - 2, complete: false })
      expect(pages).toHaveBeenCalledTimes(2)
    })

    it.each([
      ['no list of issues', { issues: 'none', isLast: true }],
      ['an odd nextPageToken', { issues: [issue('A-1')], nextPageToken: 5 }]
    ])('an odd page still fails the search: %s', async (_name, body) => {
      await expect(searchIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes(body)))).rejects.toThrow("Jira's answer wasn't what we expected")
    })
  })

  it('refuses redirects (the header must not follow one) and has a timeout signal; a 3xx is an error, not retried', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }))
    await expect(searchMyIssues(creds, 'x', fetchImpl)).rejects.toThrow('HTTP 302')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const init = (fetchImpl.mock.calls[0] as [string, RequestInit])[1]
    expect(init.redirect).toBe('error')
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it.each([401, 403])('turns a %i into "Jira rejected the token"', async (status) => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes({ message: 'no' }, status))
    await expect(searchMyIssues(creds, 'x', fetchImpl)).rejects.toThrow('Jira rejected the token')
  })

  it('gives a plain message for other failures and never includes the token', async () => {
    await expect(searchMyIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes({}, 500)))).rejects.toThrow('HTTP 500')
    const boom = vi.fn().mockRejectedValue(new Error('getaddrinfo ENOTFOUND tok-SECRET'))
    const err = await searchMyIssues(creds, 'x', boom).catch((e: Error) => e)
    expect((err as Error).message).toMatch(/Couldn't reach Jira/)
    expect((err as Error).message).not.toContain('tok-SECRET')
  })

  it('rejects an answer of the wrong shape', async () => {
    await expect(searchMyIssues(creds, 'x', vi.fn().mockResolvedValue(jsonRes({ nope: 1 })))).rejects.toThrow(/expected/)
  })
})

describe('whoAmIAccount', () => {
  it('gives the name and the account id; whoAmI still gives the name', async () => {
    const me = async () => jsonRes({ displayName: 'Sam Doe', accountId: 'acc-1' })
    expect(await whoAmIAccount(creds, vi.fn(me))).toEqual({ name: 'Sam Doe', accountId: 'acc-1' })
    expect(await whoAmI(creds, vi.fn(me))).toBe('Sam Doe')
  })

  it.each([undefined, null, '', 5])('has no account id when Jira gives %j', async (accountId) => {
    const who = await whoAmIAccount(creds, vi.fn().mockResolvedValue(jsonRes({ accountId })))
    expect(who).toEqual({ name: 'me@example.com' })
    expect(who).not.toHaveProperty('accountId')
  })
})

describe('fetchAssignedTimes', () => {
  const ME = 'acc-me'
  const issues = [
    { id: '10001', key: 'A-1' },
    { id: '10002', key: 'A-2' }
  ]
  const to = (who: string | null) => ({ fieldId: 'assignee', from: null, to: who })
  const history = (created: unknown, ...items: unknown[]) => ({ id: 'h', created, items })
  const log = (issueId: unknown, ...changeHistories: unknown[]) => ({ issueId, changeHistories })
  const answer = (issueChangeLogs: unknown, nextPageToken?: string | null) => jsonRes({ issueChangeLogs, nextPageToken })
  const read = async (...logs: unknown[]) => Object.fromEntries(await fetchAssignedTimes(creds, issues, ME, vi.fn().mockResolvedValue(answer(logs))))

  it('asks for the assignee changes of all the keys at once, with the same care as the other requests', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(answer([]))
    expect(await fetchAssignedTimes(creds, issues, ME, fetchImpl)).toEqual(new Map())
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://team.atlassian.net/rest/api/3/changelog/bulkfetch')
    expect(init.method).toBe('POST')
    expect(JSON.parse(init.body as string)).toEqual({ fieldIds: ['assignee'], issueIdsOrKeys: ['A-1', 'A-2'], maxResults: 1000 })
    expect(init.headers).toMatchObject({ Authorization: `Basic ${Buffer.from('me@example.com:tok-SECRET').toString('base64')}`, 'Content-Type': 'application/json' })
    expect(init.redirect).toBe('error')
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it('sends a key once, also when the search had its issue on two pages', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(answer([]))
    await fetchAssignedTimes(creds, [...issues, issues[0]!], ME, fetchImpl)
    const [, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toMatchObject({ issueIdsOrKeys: ['A-1', 'A-2'] })
  })

  it('asks nothing about no issues', async () => {
    const fetchImpl = vi.fn()
    expect(await fetchAssignedTimes(creds, [], ME, fetchImpl)).toEqual(new Map())
    expect(fetchImpl).not.toHaveBeenCalled()
  })

  it('gives the latest time each was assigned to me, by key, whatever the order', async () => {
    expect(
      await read(
        log(
          '10001',
          history('2026-12-03T00:00:00.000+0000', to(ME)),
          history('2026-12-01T09:30:00.000+0530', to(ME)),
          history('2026-12-05T00:00:00.000+0000', to('acc-other')),
          history('2026-12-06T00:00:00.000+0000', to(null)),
          history('2026-12-07T00:00:00.000+0000', { fieldId: 'reporter', to: ME })
        ),
        log('10002', history('2026-12-08T00:00:00.000+0000', to('acc-other'))),
        log('10003', history('2026-12-08T00:00:00.000+0000', to(ME)))
      )
    ).toEqual({ 'A-1': '2026-12-03T00:00:00.000Z' })
  })

  it('reads a time in milliseconds too', async () => {
    const at = Date.UTC(2026, 11, 4)
    expect(await read(log('10001', history('2026-12-03T00:00:00.000+0000', to(ME)), history(at, to(ME))))).toEqual({ 'A-1': '2026-12-04T00:00:00.000Z' })
  })

  it('skips an odd issue, history, item or time, and keeps the rest', async () => {
    const good = history('2026-12-03T00:00:00.000+0000', 'odd', { fieldId: 'assignee' }, to(ME))
    const odd = [null, 5, {}, history(null, to(ME)), history('soon', to(ME)), history(1e300, to(ME)), { created: '2026-12-09T00:00:00Z', items: 'none' }]
    expect(await read(null, 'odd', log(5, good), log('10002'), { issueId: '10002' }, log('10001', ...odd, good))).toEqual({ 'A-1': '2026-12-03T00:00:00.000Z' })
  })

  it('follows nextPageToken, and takes the latest over all pages', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(answer([log('10001', history('2026-12-01T00:00:00Z', to(ME)))], 'p2'))
      .mockResolvedValueOnce(answer([log('10001', history('2026-12-02T00:00:00Z', to(ME))), log('10002', history('2026-12-03T00:00:00Z', to(ME)))], null))
    expect(Object.fromEntries(await fetchAssignedTimes(creds, issues, ME, fetchImpl))).toEqual({ 'A-1': '2026-12-02T00:00:00.000Z', 'A-2': '2026-12-03T00:00:00.000Z' })
    const bodies = fetchImpl.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string) as Record<string, unknown>)
    expect(bodies[0]).not.toHaveProperty('nextPageToken')
    expect(bodies[1]).toMatchObject({ nextPageToken: 'p2', issueIdsOrKeys: ['A-1', 'A-2'], fieldIds: ['assignee'] })
  })

  it('gives up after 10 pages: the oldest come first, so the latest would be missing', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => answer([log('10001', history('2026-12-01T00:00:00Z', to(ME)))], 'more'))
    await expect(fetchAssignedTimes(creds, issues, ME, fetchImpl)).rejects.toThrow(/more/)
    expect(fetchImpl).toHaveBeenCalledTimes(10)
  })

  it.each([
    ['403', () => jsonRes({}, 403)],
    ['404', () => jsonRes({}, 404)],
    ['500', () => jsonRes({}, 500)],
    ['odd JSON', () => jsonRes({ nope: 1 })],
    ['no JSON', () => new Response('<html>')]
  ])('rejects on %s, without the token in the message', async (_name, res) => {
    const err = await fetchAssignedTimes(creds, issues, ME, vi.fn().mockImplementation(async () => res())).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).not.toContain('tok-SECRET')
  })
})

describe('adfToText and fetchDescription', () => {
  const doc = {
    type: 'doc',
    version: 1,
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Goal' }] },
      { type: 'paragraph', content: [{ type: 'text', text: 'Make it ' }, { type: 'text', text: 'fast', marks: [{ type: 'strong' }] }, { type: 'hardBreak' }, { type: 'mention', attrs: { text: '@sam' } }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'one' }] }] }, { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'two' }] }] }] }
    ]
  }

  it('extracts the text nodes, one block per line, with headings marked "#" by level', () => {
    expect(adfToText(doc)).toBe('## Goal\nMake it fast\n@sam\none\ntwo')
  })

  it('marks every heading level, clamped to 1–6, so the sections of a description stay apart', () => {
    const h = (level: unknown, t: string) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text: t }] })
    const doc2 = { type: 'doc', content: [h(1, 'One'), h(3, 'Three'), h(6, 'Six'), h(9, 'Nine'), h(0, 'Zero'), h('2', 'Text level'), { type: 'heading', content: [{ type: 'text', text: 'No attrs' }] }] }
    expect(adfToText(doc2)).toBe('# One\n### Three\n###### Six\n###### Nine\n# Zero\n# Text level\n# No attrs')
  })

  it('ends the line of each checklist item and decision', () => {
    const item = (type: string, t: string) => ({ type, attrs: { state: 'TODO' }, content: [{ type: 'text', text: t }] })
    const doc3 = {
      type: 'doc',
      content: [
        { type: 'taskList', content: [item('taskItem', 'Write the test'), item('taskItem', 'Fix the bug')] },
        { type: 'decisionList', content: [item('decisionItem', 'Use the queue'), item('decisionItem', 'Keep the retry')] },
        { type: 'paragraph', content: [{ type: 'text', text: 'End' }] }
      ]
    }
    expect(adfToText(doc3)).toBe('Write the test\nFix the bug\nUse the queue\nKeep the retry\nEnd')
  })

  it('keeps a plain string, and gives empty text for nothing', () => {
    expect(adfToText('plain')).toBe('plain')
    expect(adfToText(null)).toBe('')
    expect(adfToText({ type: 'doc', content: [] })).toBe('')
  })

  it('drops terminal control characters, so a description cannot end a bracketed paste', () => {
    expect(adfToText('a\x1b[201~b\x00c')).toBe('a[201~bc')
  })

  it('drops bidi controls and Unicode tag characters from descriptions', () => {
    expect(adfToText('a\u202Eb\u2066c\u2069d\u{E0041}\u{E007F}e')).toBe('abcde')
  })

  it('fetches the issue description for a key and rejects a bad key without a request', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes({ fields: { description: doc } }))
    expect(await fetchDescription(creds, 'SHOP-1', fetchImpl)).toContain('Make it fast')
    const u = new URL((fetchImpl.mock.calls[0] as [string])[0])
    expect(u.pathname).toBe('/rest/api/3/issue/SHOP-1')
    expect(u.searchParams.get('fields')).toBe('description')
    await expect(fetchDescription(creds, '../x', fetchImpl)).rejects.toThrow()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('gives empty text when the ticket has no description', async () => {
    expect(await fetchDescription(creds, 'SHOP-1', vi.fn().mockResolvedValue(jsonRes({ fields: { description: null } })))).toBe('')
  })
})

describe('the moves of an issue', () => {
  /** As Jira gives one with `expand=transitions.fields`. */
  const transition = (id: string, name: string, to: string, over: Record<string, unknown> = {}) => ({
    id,
    name,
    to: { id: '3', name: to, statusCategory: { key: 'indeterminate', name: 'In Progress' } },
    hasScreen: false,
    isGlobal: false,
    isInitial: false,
    isAvailable: true,
    isConditional: false,
    fields: {},
    ...over
  })
  const answers = (transitions: unknown) => vi.fn().mockImplementation(async () => jsonRes({ expand: 'transitions', transitions }))

  it('are asked for with their fields, for that issue alone', async () => {
    const fetchImpl = answers([transition('31', 'Send back', 'In Progress')])
    expect(await transitionsOf(creds, 'PAY-7', fetchImpl)).toEqual([{ id: '31', name: 'Send back', to: 'In Progress', category: 'in-progress', needsFields: false }])
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://team.atlassian.net/rest/api/3/issue/PAY-7/transitions?expand=transitions.fields')
    expect(init).toMatchObject({ method: 'GET', redirect: 'error' })
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('keep the name of the move and that of the status apart, also when two lead to the same one', async () => {
    const moves = await transitionsOf(creds, 'PAY-7', answers([transition('31', 'Send back', 'In Progress'), transition('41', 'Start work', 'In Progress'), transition('51', 'Close', 'Done', { to: { name: 'Done', statusCategory: { key: 'done' } } })]))
    expect(moves.map((m) => [m.id, m.name, m.to, m.category])).toEqual([
      ['31', 'Send back', 'In Progress', 'in-progress'],
      ['41', 'Start work', 'In Progress', 'in-progress'],
      ['51', 'Close', 'Done', 'done']
    ])
  })

  it.each([
    ['one that must be filled in', { resolution: { required: true, name: 'Resolution' } }, true],
    ['one that must be, with a default', { resolution: { required: true, hasDefaultValue: true } }, false],
    ['one that may be left out', { comment: { required: false } }, false],
    ['one of several that must be', { comment: { required: false }, resolution: { required: true, hasDefaultValue: false } }, true],
    ['none, though it has a screen', {}, false],
    ['one that cannot be read', { odd: 'yes' }, true]
  ])('need more details for a field: %s', async (_name, fields, needsFields) => {
    expect((await transitionsOf(creds, 'PAY-7', answers([transition('31', 'Close', 'Done', { hasScreen: true, fields })])))[0]?.needsFields).toBe(needsFields)
  })

  it('without the fields say nothing of them: Jira refuses one that needs more', async () => {
    expect((await transitionsOf(creds, 'PAY-7', answers([transition('31', 'Close', 'Done', { fields: undefined })])))[0]?.needsFields).toBe(false)
  })

  it('say of a screen that it may want more, only where nobody was told of its fields', async () => {
    const said = async (over: Record<string, unknown>): Promise<unknown> => (await transitionsOf(creds, 'PAY-7', answers([transition('31', 'Close', 'Done', over)])))[0]
    expect(await said({ hasScreen: true, fields: undefined })).toMatchObject({ needsFields: false, mayNeedFields: true })
    // With its fields it is known, one way or the other.
    expect(await said({ hasScreen: true, fields: {} })).not.toHaveProperty('mayNeedFields')
    expect(await said({ hasScreen: true, fields: { resolution: { required: true } } })).not.toHaveProperty('mayNeedFields')
    for (const hasScreen of [false, undefined, null, 'true']) expect(await said({ hasScreen, fields: undefined })).not.toHaveProperty('mayNeedFields')
  })

  it.each<[string, unknown, string | undefined]>([
    ['by its key', { key: 'done', name: 'Fertig' }, 'done'],
    ['by its name, where it has no key', { name: 'Done' }, 'done'],
    ['by the name of the one between', { name: 'In Progress' }, 'in-progress'],
    ['by the name of the first', { name: 'To Do' }, 'todo'],
    ['by its key before its name', { key: 'new', name: 'Done' }, 'todo'],
    ['never by the name beside a key that says nothing', { key: 'undefined', name: 'Done' }, undefined],
    ['never by a name that is another', { name: 'Done-ish' }, undefined],
    ['never without both', {}, undefined]
  ])('have the category of their status %s', async (_name, statusCategory, category) => {
    const [move] = await transitionsOf(creds, 'PAY-7', answers([transition('31', 'Go', 'Somewhere', { to: { name: 'Somewhere', statusCategory } })]))
    expect(move).toMatchObject({ id: '31', to: 'Somewhere' })
    expect(move?.category).toBe(category)
  })

  it('leave out what is not available, what has no usable id, and what cannot be read', async () => {
    const good = transition('31', 'Go', 'Done')
    const odd = [transition('41', 'Hidden', 'Done', { isAvailable: false }), transition('5x', 'Odd id', 'Done'), transition('', 'No id', 'Done'), { ...good, id: 31 }, { ...good, to: null }, null, 'move']
    expect((await transitionsOf(creds, 'PAY-7', answers([...odd, good]))).map((m) => m.id)).toEqual(['31'])
  })

  it('have names in one line, without hidden characters, and not endless', async () => {
    const [move] = await transitionsOf(creds, 'PAY-7', answers([transition('31', 'Go\u202E\n\u001b[31mnow', `In\u200B Review ${'x'.repeat(500)}`)]))
    expect(move?.name).toBe('Go [31mnow')
    expect(move?.to).toMatch(/^In Review x+…$/)
    expect(move?.to.length).toBeLessThanOrEqual(100)
  })

  it('can be none, also when there are only some that are not available', async () => {
    expect(await transitionsOf(creds, 'PAY-7', answers([]))).toEqual([])
    expect(await transitionsOf(creds, 'PAY-7', answers([transition('41', 'Hidden', 'Done', { isAvailable: false })]))).toEqual([])
  })

  it('fail in plain words when the answer is not a list', async () => {
    // Entries that cannot be read are not the same as none: that would say Jira allows nothing.
    for (const body of [{}, { transitions: 'none' }, [], { transitions: [{ id: 31 }, null] }]) {
      await expect(transitionsOf(creds, 'PAY-7', vi.fn().mockResolvedValue(jsonRes(body)))).rejects.toThrow("Jira's answer wasn't what we expected")
    }
  })

  it.each(['pay-7', 'PAY', 'PAY-7/transitions', '../PAY-7', 'PAY-7 ', 'PAY-7\n', 'P-7', 'ＰＡＹ-7', 'PAY-٧'])('ask nothing for the key %j', async (key) => {
    const fetchImpl = vi.fn()
    await expect(transitionsOf(creds, key, fetchImpl)).rejects.toThrow('Not a Jira ticket key')
    await expect(transitionIssue(creds, key, '31', fetchImpl)).rejects.toThrow('Not a Jira ticket key')
    await expect(issueStatus(creds, key, fetchImpl)).rejects.toThrow('Not a Jira ticket key')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('transitionIssue', () => {
  const answer = (status: number, body?: unknown) => vi.fn().mockImplementation(async () => (body === undefined ? new Response(null, { status }) : jsonRes(body, status)))
  const failed = (fetchImpl: ReturnType<typeof vi.fn>): Promise<Error> => transitionIssue(creds, 'PAY-7', '31', fetchImpl as unknown as typeof fetch).then(() => { throw new Error('it passed') }, (e: Error) => e)

  it('sends the id of the move and nothing else; a 204 without a body is success', async () => {
    const fetchImpl = answer(204)
    await expect(transitionIssue(creds, 'PAY-7', '31', fetchImpl)).resolves.toBeUndefined()
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://team.atlassian.net/rest/api/3/issue/PAY-7/transitions')
    expect(init).toMatchObject({ method: 'POST', redirect: 'error' })
    expect(init.body).toBe('{"transition":{"id":"31"}}')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it.each([
    [400, { errorMessages: [], errors: { resolution: 'Resolution is\u202E required.' } }, 'Jira needs more details for this change: Resolution is required.'],
    [400, { errorMessages: ['It cannot be done', 'from here'] }, 'Jira refused the change: It cannot be done. from here'],
    [400, undefined, 'Jira refused the change. It may need more details: open the issue in Jira.'],
    [401, {}, 'Jira rejected the token'],
    [403, {}, 'Your Jira token may not change this issue'],
    [404, {}, 'Jira could not find this issue, or you may not change it'],
    [409, {}, 'Jira is still busy with another change of this issue. Try again in a moment.'],
    [429, {}, 'Jira is asking us to slow down. Try again later.'],
    [422, {}, 'Jira refused the change (HTTP 422)']
  ])('a %i is a refusal with a plain reason, and is not tried again', async (status, body, reason) => {
    const fetchImpl = answer(status, body)
    const e = await failed(fetchImpl)
    expect(e.message).toBe(reason)
    expect(e).not.toBeInstanceOf(UnsureChangeError)
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('knows a refusal for want of a field from another one', async () => {
    const details = async (body: unknown): Promise<unknown> => ((await failed(answer(400, body))) as Error & { needsDetails?: boolean }).needsDetails
    expect(await details({ errors: { resolution: 'Resolution is required.' } })).toBe(true)
    expect(await details(undefined)).toBe(true)
    expect(await details({ errorMessages: ['It cannot be done'], errors: {} })).toBe(false)
  })

  it('a long reason of Jira is cut', async () => {
    expect((await failed(answer(400, { errorMessages: ['no '.repeat(500)] }))).message.length).toBeLessThan(260)
  })

  it.each([
    ['no answer', vi.fn().mockRejectedValue(new TypeError('fetch failed for tok-SECRET'))],
    ['a timeout', vi.fn().mockRejectedValue(new DOMException('timed out', 'TimeoutError'))],
    ['a 500', answer(500, {})],
    ['a 502', answer(502)],
    ['a 408', answer(408)],
    ['a redirect', answer(302)]
  ])('%s says that the change may have gone through, and it is not sent again', async (_name, fetchImpl) => {
    const e = await failed(fetchImpl)
    expect(e).toBeInstanceOf(UnsureChangeError)
    expect(e.message).toBe('The change may have gone through')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it.each(['', '31x', ' 31', '31\n', '-1', '3.1', '٣١', '31","fields":{}'])('sends nothing for the move %j', async (id) => {
    const fetchImpl = vi.fn()
    await expect(transitionIssue(creds, 'PAY-7', id, fetchImpl)).rejects.toThrow('Not a status change of Jira')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})

describe('refusalIn: whether an answer of the connector holds a refusal by Jira itself', () => {
  const details = { errorMessages: [], errors: { resolution: 'Resolution is required.' } }
  it.each<[string, string, unknown]>([
    ['its error object alone', JSON.stringify(details), { said: 'Resolution is required.', needsDetails: true }],
    ['one after words', `Failed: 400 Bad Request ${JSON.stringify(details)}`, { said: 'Resolution is required.', needsDetails: true }],
    ['one inside another object', JSON.stringify({ error: true, body: details }), { said: 'Resolution is required.', needsDetails: true }],
    ['one as a text inside another object', JSON.stringify({ error: true, message: `HTTP 400: ${JSON.stringify(details)}` }), { said: 'Resolution is required.', needsDetails: true }],
    ['a message with the status of a refusal', 'HTTP 403 {"errorMessages":["You may not"],"errors":{}}', { said: 'You may not', needsDetails: false }],
    ['a message without one', '{"errorMessages":["Internal server error"],"errors":{}}', undefined],
    ['one with its status beside it as a field', '{"status":409,"body":{"errorMessages":["Busy"]}}', { said: 'Busy', needsDetails: false }],
    ['a message with a number that is no status', 'Failed for PAY-404 {"errorMessages":["Could not store 412 rows of PAY-404"]}', undefined],
    ['a message with the status of a failure', 'HTTP 502 {"errorMessages":["Bad gateway"]}', undefined],
    ['an empty error object', '400 {"errorMessages":[],"errors":{}}', undefined],
    ['words', 'Resolution is required.', undefined],
    ['half an object', '400 {"errors":{"resolution":"Resol', undefined],
    ['nothing', '', undefined]
  ])('%s', (_name, text, refusal) => {
    expect(refusalIn(text)).toEqual(refusal)
  })
})

describe('issueStatus', () => {
  it('asks for the status alone', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes({ key: 'PAY-7', fields: { status: { name: 'In\u202E Review' } } }))
    expect(await issueStatus(creds, 'PAY-7', fetchImpl)).toBe('In Review')
    expect((fetchImpl.mock.calls[0] as [string])[0]).toBe('https://team.atlassian.net/rest/api/3/issue/PAY-7?fields=status')
  })

  it.each([
    ['another issue', { key: 'PAY-8', fields: { status: { name: 'Done' } } }],
    ['no status', { key: 'PAY-7', fields: {} }],
    ['an empty one', { key: 'PAY-7', fields: { status: { name: ' ' } } }]
  ])('fails on %s', async (_name, body) => {
    await expect(issueStatus(creds, 'PAY-7', vi.fn().mockResolvedValue(jsonRes(body)))).rejects.toThrow("Jira's answer wasn't what we expected")
  })
})

describe('token storage (safeStorage)', () => {
  let dir: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'td-jira-'))
  })
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

  // A reversible stand-in for the OS keychain: never leaves plain text in what it returns.
  const box = (available = true, backend?: string): SecretBox => ({
    isAvailable: async () => available,
    encrypt: async (s) => Buffer.from(`ENC:${Buffer.from(s).toString('base64')}`),
    decrypt: async (b) => Buffer.from(b.toString().replace(/^ENC:/, ''), 'base64').toString(),
    ...(backend !== undefined && { backend: () => backend })
  })
  const vault = (b: SecretBox): Vault => ({ box: b, file: join(dir, 'jira.bin') })

  it('round-trips the credentials and never writes the token in plain text', async () => {
    const v = vault(box())
    await saveJiraToken(creds, v)
    const raw = await readFile(v.file)
    expect(raw.toString()).not.toContain('tok-SECRET')
    expect(raw.toString('latin1')).not.toContain('me@example.com')
    expect(await loadJiraToken(v)).toEqual(creds)
    expect((await readdir(dir)).sort()).toEqual(['jira.bin'])
    expect((await stat(v.file)).mode & 0o077).toBe(0)
  })

  it('refuses to save when secure storage is unavailable, and writes nothing', async () => {
    const v = vault(box(false))
    await expect(saveJiraToken(creds, v)).rejects.toThrow("Secure storage isn't available on this system")
    expect(await readdir(dir)).toEqual([])
  })

  it('refuses the Linux basic_text backend, which is not protection', async () => {
    await expect(saveJiraToken(creds, vault(box(true, 'basic_text')))).rejects.toThrow("Secure storage isn't available")
    await expect(saveJiraToken(creds, vault(box(true, 'gnome_libsecret')))).resolves.toBeUndefined()
  })

  it('loads null for no file, a corrupt file, or when secure storage went away', async () => {
    const v = vault(box())
    expect(await loadJiraToken(v)).toBeNull()
    await writeFile(v.file, 'garbage')
    expect(await loadJiraToken(v)).toBeNull()
    await saveJiraToken(creds, v)
    expect(await loadJiraToken(vault(box(false)))).toBeNull()
  })

  it('clears the file, and clearing twice is fine', async () => {
    const v = vault(box())
    await saveJiraToken(creds, v)
    await clearJiraToken(v)
    await clearJiraToken(v)
    expect(await loadJiraToken(v)).toBeNull()
  })
})
