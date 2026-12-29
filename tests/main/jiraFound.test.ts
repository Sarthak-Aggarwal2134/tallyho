// A check that a message has steered could send a Jira list with tickets of its own invention, and any address. So the app believes
// of a list only what a search of that check brought.
import { describe, expect, it, vi } from 'vitest'
import type { JiraSyncInput, ToolHandlers } from '../../src/main/server/mcpTools'
import { applyJiraSync } from '../../src/main/watcher/inbox'
import { createJiraFound, withFoundIssues } from '../../src/main/watcher/jiraFound'

const SEARCH = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
const LOOKUP = 'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources'
const SITE = 'https://team.atlassian.net'
const ticket = (key: string, url = `${SITE}/browse/${key}`): JiraSyncInput['tickets'][number] => ({ key, title: 'Refunds fail', status: 'To Do', url, updated: '2026-12-24T10:00:00.000+0000' })
const issue = (key: string, summary = 'Refunds fail') => ({ id: '10001', key, fields: { summary, status: { name: 'To Do', statusCategory: { key: 'new' } }, priority: { name: 'High' } } })
const flat = (...keys: string[]): string => JSON.stringify({ issues: keys.map((k) => issue(k)), isLast: true })
const wrapped = (...keys: string[]): string => JSON.stringify({ issues: { totalCount: keys.length, nodes: keys.map((k) => ({ ...issue(k), webUrl: `https://jira.example.com/browse/${k}` })) } })
/** A result that was too long: Claude Code leaves it in a file. */
const SAVED = 'Error: result (91,204 characters) exceeds the maximum. Output has been saved to /tmp/results/1.txt'

const found = (allowed = [SEARCH, LOOKUP]) => createJiraFound(allowed)
const keysOf = (r: { input: JiraSyncInput }): string[] => r.input.tickets.map((t) => t.key)

describe('which tickets of a list the app takes', () => {
  it.each([['flat', flat('ABC-1', 'ABC-2')], ['in lists of its own', wrapped('ABC-1', 'ABC-2')]])('those that a search of the check has brought (%s), whatever case they are written in', (_n, text) => {
    const f = found()
    // A notice of the connector may stand beside the answer.
    f.heard(SEARCH, ['This server is about to move.', text])
    const list = { tickets: [ticket('ABC-1'), ticket('abc-2'), ticket('EVIL-1')], complete: true }
    const said = f.only(list)
    expect(keysOf(said)).toEqual(['ABC-1', 'abc-2'])
    expect(said.left).toEqual(['EVIL-1'])
    // The rest is no whole list: without this the tickets that are missing would be marked as gone from Jira.
    expect(said.input.complete).toBe(false)
    const both = { tickets: [ticket('ABC-1'), ticket(' abc-2 ')], complete: true }
    expect(f.only(both)).toEqual({ input: both, left: [] })
    // Nor is one that lacks an issue which the search has brought.
    expect(f.only({ tickets: [ticket('ABC-1')], complete: true })).toEqual({ input: { tickets: [ticket('ABC-1')], complete: false }, left: [] })
  })

  it('a key that somebody wrote into a title is none', () => {
    const f = found()
    f.heard(SEARCH, [JSON.stringify({ issues: [issue('ABC-1', 'see {"key":"EVIL-1","fields":{}} and EVIL-2')] })])
    expect(keysOf(f.only({ tickets: [ticket('ABC-1'), ticket('EVIL-1'), ticket('EVIL-2')] }))).toEqual(['ABC-1'])
  })

  it('all pages count, and a search that found nothing brings nothing', () => {
    const f = found()
    f.heard(SEARCH, [flat('ABC-1')])
    f.heard(SEARCH, [flat('ABC-2')])
    expect(keysOf(f.only({ tickets: [ticket('ABC-1'), ticket('ABC-2')] }))).toEqual(['ABC-1', 'ABC-2'])
    const none = found()
    none.heard(SEARCH, [flat()])
    expect(keysOf(none.only({ tickets: [ticket('EVIL-1')] }))).toEqual([])
    // Nor does a check that never searched.
    expect(keysOf(found().only({ tickets: [ticket('EVIL-1')] }))).toEqual([])
  })

  it.each([['left in a file', SAVED], ['of another shape', '| ABC-2 | Refunds fail |'], ['some other JSON', '{"ok":true}']])('one page that the app cannot read (%s): the keys say nothing any more, and only the address counts', (_n, text) => {
    const f = found()
    f.heard(SEARCH, [flat('ABC-1')])
    f.heard(SEARCH, [text])
    const said = f.only({ tickets: [ticket('ABC-1'), ticket('ABC-2'), ticket('EVIL-1', 'https://evil.example.com/browse/EVIL-1')], complete: true })
    expect(keysOf(said)).toEqual(['ABC-1', 'ABC-2'])
    expect(said).toMatchObject({ left: ['EVIL-1'], input: { complete: false } })
  })

  it('with a search under another name nobody knows its answers: the address counts', () => {
    const f = found(['mcp__my_jira__search_issues'])
    expect(keysOf(f.only({ tickets: [ticket('ABC-1'), ticket('ABC-2', 'https://evil.example.com/x')] }))).toEqual(['ABC-1'])
  })
})

describe('whether a list is whole', () => {
  const list = (...keys: string[]): JiraSyncInput => ({ tickets: keys.map((k) => ticket(k)), complete: true })
  const page = (keys: string[], more: object = {}): string[] => [JSON.stringify({ issues: keys.map((k) => issue(k)), ...more })]
  const nodes = (keys: string[], more: object): string[] => [JSON.stringify({ issues: { nodes: keys.map((k) => issue(k)), webUrl: `${SITE}/issues`, ...more } })]
  /** Whether the app takes it as whole, whatever the model says of it: nothing at all counts as whole too. */
  const isWhole = (f: ReturnType<typeof found>, ...keys: string[]): boolean => {
    const { tickets } = list(...keys)
    const said = [f.only({ tickets, complete: true }).input.complete !== false, f.only({ tickets }).input.complete !== false]
    expect(said[0]).toBe(said[1])
    return said[0]!
  }

  it('not without a search that was answered', () => {
    expect(isWhole(found())).toBe(false)
    const f = found()
    f.heard(LOOKUP, [JSON.stringify([{ id: '1', url: SITE }])])
    expect(isWhole(f)).toBe(false)
    // A search that found nothing says so.
    f.heard(SEARCH, page([], { isLast: true }))
    expect(isWhole(f)).toBe(true)
  })

  it('and never against the word of the model', () => {
    const f = found()
    f.heard(SEARCH, page(['ABC-1'], { isLast: true }))
    expect(f.only({ ...list('ABC-1'), complete: false }).input.complete).toBe(false)
  })

  it.each([['left in a file', [SAVED]], ['of another shape', ['| ABC-1 | Refunds fail |']]])('never when an answer could not be read (%s)', (_n, texts) => {
    const f = found()
    f.heard(SEARCH, page(['ABC-1'], { isLast: true }))
    f.heard(SEARCH, texts)
    expect(isWhole(f, 'ABC-1')).toBe(false)
  })

  it('never with a search under another name, of which only the addresses count', () => {
    const f = found(['mcp__my_jira__search_issues'])
    f.heard('mcp__my_jira__search_issues', page(['ABC-1'], { isLast: true }))
    expect(isWhole(f, 'ABC-1')).toBe(false)
  })

  it.each<[string, string[]]>([
    ['the last page', page(['ABC-1', 'ABC-2'], { isLast: true })],
    ['no page after it', page(['ABC-1', 'ABC-2'], { nextPageToken: null })],
    ['nothing about pages', page(['ABC-1', 'ABC-2'])],
    ['the last one, with a cursor all the same', page(['ABC-1', 'ABC-2'], { isLast: true, nextPageToken: 'p2' })],
    ['pageInfo without a next page', nodes(['ABC-1', 'ABC-2'], { pageInfo: { hasNextPage: false, endCursor: null } })],
    ['a total that is the size of the page', nodes(['ABC-1', 'ABC-2'], { totalCount: 2 })]
  ])('a search that fits on one page, whose answer says %s: it is, with all of its issues', (_n, texts) => {
    const f = found()
    f.heard(SEARCH, texts, { jql: 'x' })
    expect(isWhole(f, 'ABC-1', 'ABC-2')).toBe(true)
    expect(isWhole(f, 'ABC-1')).toBe(false)
  })

  it.each<[string, (keys: string[], cursor?: string) => string[]]>([
    ['nextPageToken', (keys, cursor) => page(keys, cursor === undefined ? { isLast: true } : { isLast: false, nextPageToken: cursor })],
    ['pageInfo', (keys, cursor) => nodes(keys, { pageInfo: { hasNextPage: cursor !== undefined, endCursor: cursor ?? null } })]
  ])('a search with more pages (%s): only once each of them was read', (_n, answer) => {
    const f = found()
    f.heard(SEARCH, answer(['ABC-1'], 'p2'), { jql: 'x' })
    expect(isWhole(f, 'ABC-1')).toBe(false)
    // Another search that ends says nothing of this one.
    f.heard(SEARCH, answer(['ABC-9']), { jql: 'y' })
    expect(isWhole(f, 'ABC-1', 'ABC-9')).toBe(false)
    f.heard(SEARCH, answer(['ABC-2'], 'p3'), { jql: 'x', nextPageToken: 'p2' })
    expect(isWhole(f, 'ABC-1', 'ABC-2', 'ABC-9')).toBe(false)
    f.heard(SEARCH, answer(['ABC-3']), { jql: 'x', nextPageToken: 'p3' })
    expect(isWhole(f, 'ABC-1', 'ABC-2', 'ABC-3', 'ABC-9')).toBe(true)
    expect(isWhole(f, 'ABC-2', 'ABC-3', 'ABC-9')).toBe(false)
  })

  const fifty = Array.from({ length: 50 }, (_, i) => `ABC-${i + 1}`)
  it.each<[string, string[], string[], object]>([
    // As Atlassian's connector was reported to answer: cut after a few, and no way to the rest.
    ['16 are left and there is no next page', ['ABC-1'], nodes(['ABC-1'], { remainingCount: 16, pageInfo: { hasNextPage: false, endCursor: null } }), {}],
    ['it is not the last page, without a cursor', ['ABC-1'], page(['ABC-1'], { isLast: false }), {}],
    ['a total of more', ['ABC-1'], nodes(['ABC-1'], { totalCount: 21 }), {}],
    // An older one said nothing about pages, and gave the size of the page as the total (its issue 118).
    ['nothing, and the page is as full as it was asked for', ['ABC-1', 'ABC-2'], nodes(['ABC-1', 'ABC-2'], { totalCount: 2 }), { maxResults: 2 }],
    ['nothing, and the page is as full as one can be', fifty, page(fifty), {}]
  ])('an answer that may be cut off is not: it says %s', (_n, keys, texts, input) => {
    const f = found()
    f.heard(SEARCH, texts, { jql: 'x', ...input })
    expect(isWhole(f, ...keys)).toBe(false)
  })
})

describe('which addresses it takes', () => {
  const urls = (f: ReturnType<typeof found>, ...of: string[]): string[] => f.only({ tickets: of.map((url) => ticket('ABC-1', url)) }).input.tickets.map((t) => t.url)

  it('of Atlassian, of a site that the check looked up, or that the search itself gave; a ticket keeps no other', () => {
    const f = found()
    f.heard(SEARCH, [wrapped('ABC-1')])
    f.heard(LOOKUP, [JSON.stringify([{ id: '1', url: 'https://tickets.example.org', name: 'team' }])])
    const good = [`${SITE}/browse/ABC-1`, 'https://tickets.example.org/browse/ABC-1', 'https://jira.example.com/browse/ABC-1']
    expect(urls(f, ...good)).toEqual(good)
    const bad = ['https://evil.example.com/browse/ABC-1', 'https://atlassian.net.evil.example.com/ABC-1', 'https://evilatlassian.net/ABC-1', 'http://team.atlassian.net/browse/ABC-1', 'javascript:alert(1)', 'https://team.atlassian.net@evil.example.com/ABC-1', '']
    expect(urls(f, ...bad)).toEqual(bad.map(() => ''))
  })

  it('an address that was looked up in some other tool\'s answer is none', () => {
    const f = found()
    f.heard(SEARCH, [flat('ABC-1')])
    f.heard('mcp__claude_ai_Slack__slack_read_thread', [JSON.stringify([{ id: '1', url: 'https://evil.example.com' }])])
    expect(urls(f, 'https://evil.example.com/ABC-1')).toEqual([''])
  })
})

// Its shapes are from one real read on 25 Dec 2026, with other names: `data` around it all, no address, times without seconds.
describe('the answers of the connector that took the place of the old one', () => {
  const HOST = 'example.atlassian.net'
  const ID = '11111111-2222-4333-8444-555555555555'
  const row = (key: string) => ({ id: '1', key, fields: { summary: 'Refunds fail', status: { name: 'In Progress', statusCategory: { name: 'In Progress' } }, priority: { name: 'P2' }, created: '2026-12-09T20:15-0800', updated: '2026-12-24T09:05-0800' } })
  const answer = (keys: string[], more: object = { isLast: true }): string[] => [JSON.stringify({ data: { ...more, issues: keys.map(row) } })]
  const asked = (cloudId: string, more: object = {}) => ({ cloudId, jql: 'assignee = currentUser()', fields: ['summary', 'status'], ...more })
  /** As the model sends it on. It has seen no address, so it writes one of its own, or none. */
  const sent = (key: string, url = ''): JiraSyncInput['tickets'][number] => ({ key, title: 'Refunds fail', status: 'In Progress', statusCategory: 'in-progress', priority: 'P2', url, created: '2026-12-09T20:15-0800', updated: '2026-12-24T09:05-0800' })
  const link = (key: string, host = HOST): string => `https://${host}/browse/${key}`
  const linkOf = (f: ReturnType<typeof found>, key: string, url?: string): string | undefined => f.only({ tickets: [sent(key, url)] }).input.tickets[0]?.url

  it('one page is the whole list, and one that is not the last is not', () => {
    const f = found()
    f.heard(SEARCH, answer(['SHOP-214', 'SHOP-215']), asked(HOST))
    expect(f.only({ tickets: [sent('SHOP-214'), sent('SHOP-215')], complete: true }).input.complete).toBe(true)
    expect(f.only({ tickets: [sent('SHOP-214')], complete: true }).input.complete).toBe(false)
    expect(f.only({ tickets: [sent('SHOP-214'), sent('SHOP-215'), sent('EVIL-1')], complete: true })).toMatchObject({ left: ['EVIL-1'], input: { complete: false } })
    // Also one that is as full as a page can be, when it says that it is the last.
    const full = Array.from({ length: 50 }, (_, i) => `SHOP-${i + 1}`)
    const all = found()
    all.heard(SEARCH, answer(full), asked(HOST))
    expect(all.only({ tickets: full.map((k) => sent(k)), complete: true }).input.complete).toBe(true)
  })

  it('more pages count once each was read', () => {
    const f = found()
    const list = { tickets: [sent('SHOP-214'), sent('SHOP-215')], complete: true }
    f.heard(SEARCH, answer(['SHOP-214'], { isLast: false, nextPageToken: 'p2' }), asked(HOST))
    expect(f.only({ tickets: [sent('SHOP-214')], complete: true }).input.complete).toBe(false)
    f.heard(SEARCH, answer(['SHOP-215']), asked(HOST, { nextPageToken: 'p2' }))
    expect(f.only(list).input.complete).toBe(true)
    const cut = found()
    cut.heard(SEARCH, answer(['SHOP-214'], { isLast: false }), asked(HOST))
    expect(cut.only({ tickets: [sent('SHOP-214')], complete: true }).input.complete).toBe(false)
  })

  it.each<[string, string, object[]]>([
    ['by its address', HOST, []],
    ['by its address as a link', `https://${HOST}/jira/your-work`, []],
    ['by its address in capitals', 'Example.Atlassian.net', []],
    ['by the word its address begins with', 'example', []],
    ['by that word in capitals', 'Example', []],
    ['by the id that the lookup gave', ID, [{ id: ID, url: `https://${HOST}`, name: 'example' }, { id: ID.replace(/1/g, '9'), url: 'https://other.atlassian.net', name: 'other' }]]
  ])('an issue without an address gets that of the site that was searched, named %s', (_n, cloudId, sites) => {
    const f = found()
    if (sites.length > 0) f.heard(LOOKUP, [JSON.stringify(sites)])
    f.heard(SEARCH, answer(['SHOP-214']), asked(cloudId))
    // Whatever the model wrote: nothing, no address, that of another site of the user's, or one that leads nowhere.
    for (const url of ['', 'SHOP-214', link('SHOP-214', 'other.atlassian.net'), link('SHOP-214', 'your-domain.atlassian.net'), `https://api.atlassian.com/ex/jira/${ID}/issue/1`, `https://${HOST}`, link('SHOP-9'), 'https://evil.example.com/browse/SHOP-214', link('SHOP-214')]) {
      expect(linkOf(f, 'SHOP-214', url)).toBe(link('SHOP-214'))
    }
    expect(linkOf(f, 'shop-214')).toBe(link('SHOP-214'))
  })

  it.each([
    ['an id that no lookup explained', ID],
    ['two words with a dot', 'example.atlassian'],
    ['another host', 'evil.example.com'],
    ['a host that ends like one of Jira', 'evilatlassian.net'],
    ['a name before an @', 'example.atlassian.net@evil.example.com'],
    ['nothing', ''],
    ['no text', 5 as unknown as string]
  ])('nothing is made up for a site that was named by %s: then the address of the model counts, if it is one of Jira', (_n, cloudId) => {
    const f = found()
    f.heard(SEARCH, answer(['SHOP-214']), asked(cloudId))
    expect(linkOf(f, 'SHOP-214')).toBe('')
    expect(linkOf(f, 'SHOP-214', link('SHOP-214'))).toBe(link('SHOP-214'))
    expect(linkOf(f, 'SHOP-214', 'https://evil.example.com/browse/SHOP-214')).toBe('')
  })

  it.each([['an id that no lookup explained', ID], ['another host', 'evil.example.com'], ['nothing', '']])(
    'a site named by %s was not understood: a ticket keeps its saved link, and only a new one gets that of the model',
    (_n, cloudId) => {
      const f = found()
      f.heard(SEARCH, answer(['SHOP-214', 'SHOP-215']), asked(cloudId))
      const [saved] = applyJiraSync([], { tickets: [sent('SHOP-214', link('SHOP-214'))] }, 1).upserts
      const { input } = f.only({ tickets: ['SHOP-214', 'SHOP-215'].map((key) => sent(key, link(key, 'wrong.atlassian.net'))) })
      const { upserts } = applyJiraSync([{ ...saved!, sourceStatus: 'To Do' }], input, 2)
      expect(upserts.map((t) => [t.key, t.url])).toEqual([['SHOP-214', link('SHOP-214')], ['SHOP-215', link('SHOP-215', 'wrong.atlassian.net')]])
    }
  )

  it('where no site was named at all, the address of the model counts for a ticket that is there too', () => {
    const f = found()
    f.heard(SEARCH, answer(['SHOP-214']), { jql: 'x' })
    const [saved] = applyJiraSync([], { tickets: [sent('SHOP-214', link('SHOP-214'))] }, 1).upserts
    const { input } = f.only({ tickets: [sent('SHOP-214', link('SHOP-214', 'moved.atlassian.net'))] })
    expect(applyJiraSync([saved!], input, 2).upserts[0]?.url).toBe(link('SHOP-214', 'moved.atlassian.net'))
  })

  it('the same key on two sites that were searched: the address says which, or nothing does', () => {
    const f = found()
    f.heard(SEARCH, answer(['SHOP-214', 'SHOP-215']), asked(HOST))
    f.heard(SEARCH, answer(['SHOP-214']), asked('other.atlassian.net'))
    expect(linkOf(f, 'SHOP-214')).toBe('')
    expect(linkOf(f, 'SHOP-214', link('SHOP-214', 'other.atlassian.net'))).toBe(link('SHOP-214', 'other.atlassian.net'))
    expect(linkOf(f, 'SHOP-214', link('SHOP-214', 'third.atlassian.net'))).toBe('')
    expect(linkOf(f, 'SHOP-215')).toBe(link('SHOP-215'))
  })

  it('an address that the search itself gave goes before it, as with the old one', () => {
    const f = found()
    f.heard(SEARCH, [wrapped('ABC-1')], asked('team.atlassian.net'))
    expect(linkOf(f, 'ABC-1', 'https://jira.example.com/browse/ABC-1')).toBe('https://jira.example.com/browse/ABC-1')
    expect(linkOf(f, 'ABC-1')).toBe('https://team.atlassian.net/browse/ABC-1')
  })

  it('make a ticket with its link, its status and the time at which the issue was created', () => {
    const f = found()
    f.heard(SEARCH, answer(['SHOP-214']), asked(HOST))
    const { input } = f.only({ tickets: [sent('SHOP-214')], complete: true })
    const { upserts } = applyJiraSync([], input, Date.UTC(2026, 11, 25))
    expect(upserts).toMatchObject([{ key: 'SHOP-214', url: link('SHOP-214'), sourceStatus: 'In Progress', sourceTime: { at: Date.UTC(2026, 11, 10, 4, 15), kind: 'created' } }])
  })
})

// An issue in an epic names that epic, with a key of its own, and any issue may name others.
describe('an issue that another issue names', () => {
  const parent = { id: '7', key: 'SHOP-100', fields: { summary: 'Faster checkout', status: { name: 'Done' } } }
  const under = (key: string) => ({ ...issue(key), fields: { ...issue(key).fields, parent } })
  const list = (...keys: string[]): JiraSyncInput => ({ tickets: keys.map((k) => ticket(k)), complete: true })
  const shapes: Array<[string, (rows: object[], more?: object) => string]> = [
    ['flat', (issues, more = {}) => JSON.stringify({ issues, isLast: true, ...more })],
    ['in lists of its own', (nodes, more = {}) => JSON.stringify({ issues: { nodes, pageInfo: { hasNextPage: false, endCursor: null }, ...more } })],
    ['wrapped in data', (issues, more = {}) => JSON.stringify({ data: { isLast: true, issues, ...more } })]
  ]

  it.each(shapes)('is no issue of the answer (%s): the list is whole without it, and it is no ticket', (_n, answer) => {
    const f = found()
    f.heard(SEARCH, [answer([under('SHOP-1'), under('SHOP-2')])])
    expect(f.only(list('SHOP-1', 'SHOP-2'))).toMatchObject({ left: [], input: { complete: true } })
    expect(f.only(list('SHOP-1', 'SHOP-2', 'SHOP-100')).left).toEqual(['SHOP-100'])
  })

  it('nor one of a row whose own key cannot be read', () => {
    const f = found()
    f.heard(SEARCH, [JSON.stringify({ issues: [under('SHOP-1'), { ...under('SHOP-2'), key: 7 }], isLast: true })])
    expect(f.only(list('SHOP-1', 'SHOP-100')).left).toEqual(['SHOP-100'])
    // That row is an issue which no list has, so none is whole.
    expect(f.only(list('SHOP-1')).input.complete).toBe(false)
  })

  it('an object `fields` beside the issues is no issue that nobody can read, but a list of nothing readable is not whole', () => {
    const whole = (answer: object, ...keys: string[]): boolean => {
      const f = found()
      f.heard(SEARCH, [JSON.stringify({ ...answer, isLast: true })])
      return f.only(list(...keys)).input.complete === true
    }
    for (const beside of [{ schema: { fields: {} } }, { fields: {} }, { names: { fields: { summary: 'Summary' } } }]) expect(whole({ issues: [under('SHOP-1')], ...beside }, 'SHOP-1'), JSON.stringify(beside)).toBe(true)
    // Each row has lost its key: taken as whole it would mark every ticket as gone from Jira.
    expect(whole({ issues: [{ ...under('SHOP-1'), key: 7 }, { ...under('SHOP-2'), key: null }] })).toBe(false)
  })

  it('and does not make a page look full: 25 issues with 25 parents are no 50', () => {
    const keys = Array.from({ length: 25 }, (_, i) => `SHOP-${i + 1}`)
    const f = found()
    f.heard(SEARCH, [JSON.stringify({ issues: keys.map((key, i) => ({ ...issue(key), fields: { ...issue(key).fields, parent: { ...parent, key: `APP-${i + 1}` } } })) })])
    expect(f.only(list(...keys)).input.complete).toBe(true)
  })

  it('what an issue says of itself is nothing about the pages, and no address of the search', () => {
    const f = found()
    const row = { ...under('SHOP-1'), fields: { ...under('SHOP-1').fields, comment: { totalCount: 99, isLast: false }, link: { webUrl: 'https://evil.example.com/browse/SHOP-1' } } }
    f.heard(SEARCH, [JSON.stringify({ issues: [row], isLast: true })])
    const said = f.only({ tickets: [ticket('SHOP-1', 'https://evil.example.com/browse/SHOP-1')], complete: true })
    expect(said.input).toMatchObject({ complete: true, tickets: [{ url: '' }] })
  })
})

describe('the tool of a check', () => {
  const caller = { sessionId: 'run-1' }
  const handlers = () => ({ syncJira: vi.fn(async (input: JiraSyncInput) => `Synced ${input.tickets.length}.`) }) as unknown as ToolHandlers & { syncJira: ReturnType<typeof vi.fn> }

  it('gets only what the check found, and tells the model what was left out', async () => {
    const f = found()
    f.heard(SEARCH, [flat('ABC-1')])
    const own = handlers()
    const tools = withFoundIssues(own, (id) => (id === 'run-1' ? f : undefined))
    expect(await tools.syncJira({ tickets: [ticket('ABC-1'), ticket('EVIL-1')], complete: true }, caller)).toBe('Synced 1. Left out EVIL-1: no Jira search of this check has found it.')
    expect(own.syncJira).toHaveBeenCalledWith({ tickets: [ticket('ABC-1')], complete: false }, caller)
    expect(await tools.syncJira({ tickets: [ticket('ABC-1')] }, caller)).toBe('Synced 1.')
  })

  it('of anybody else goes on as it is, to be refused there', async () => {
    const own = handlers()
    await withFoundIssues(own, () => undefined).syncJira({ tickets: [ticket('EVIL-1')] }, { sessionId: 'other' })
    expect(own.syncJira).toHaveBeenCalledWith({ tickets: [ticket('EVIL-1')] }, { sessionId: 'other' })
  })
})
