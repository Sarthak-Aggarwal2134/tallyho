// The Jira list that the app reads itself from the answers of a check (docs/architecture/watcher.md, "The courier"): each ticket as Jira
// has it, and whole only when each page of exactly that search is there.
import { describe, expect, it } from 'vitest'
import { NO_COURIER } from '@shared/checkWays'
import { JIRA_FIELDS } from '@shared/watcherTools'
import { createJiraFound, type JiraFound } from '../../src/main/watcher/jiraFound'
import { jiraPage, jiraRow, SITE_ID, siteId, siteNow, siteRow, sites, sitesNow } from '../shared/jiraForms'

const SEARCH = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
const LOOKUP = 'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources'
const JQL = 'assignee = currentUser() AND statusCategory != Done'
const asked = { cloudId: SITE_ID, jql: JQL, fields: [...JIRA_FIELDS], view: 'evidence' }
const refunds = { key: 'SHOP-236', title: 'Refunds fail for "printed" gift cards \u2013 again' }
const cards = { key: 'SHOP-240', title: 'Cards', status: 'To Do', category: 'To Do', parent: { key: 'SHOP-200', title: 'Gift cards' } }
const found = (): JiraFound => {
  const f = createJiraFound([SEARCH, LOOKUP], JQL)
  f.heard(LOOKUP, [sites], {})
  return f
}
const keys = (f: JiraFound): string[] => f.list().tickets.map((t) => t.key)

describe('the Jira list of a check, read from the answers', () => {
  it('has each ticket as Jira has it, with its address and what is above it', () => {
    const f = found()
    expect(f.state()).toEqual({ isMissing: true })
    f.heard(SEARCH, [jiraPage([jiraRow(refunds), jiraRow(cards)])], asked)
    expect(f.state()).toEqual({ isMissing: false })
    const times = { created: '2026-12-09T20:15-0800', updated: '2026-12-28T02:28-0800' }
    expect(f.list()).toEqual({
      complete: true,
      tickets: [
        { key: 'SHOP-236', title: refunds.title, status: 'In Review', statusCategory: 'in-progress', priority: 'P2', url: 'https://example.atlassian.net/browse/SHOP-236', parent: null, ...times },
        { key: 'SHOP-240', title: 'Cards', status: 'To Do', statusCategory: 'todo', priority: 'P2', url: 'https://example.atlassian.net/browse/SHOP-240', parent: { key: 'SHOP-200', title: 'Gift cards' }, ...times }
      ]
    })
  })

  it.each([['the word of its address', 'example'], ['its host', 'example.atlassian.net']])('knows the site by %s too', (_, cloudId) => {
    const f = createJiraFound([SEARCH], JQL)
    f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], { ...asked, cloudId })
    expect(f.list().tickets[0]?.url).toBe('https://example.atlassian.net/browse/SHOP-236')
  })

  it('is whole with its last page, also when the first was asked for again', () => {
    const f = found()
    f.heard(SEARCH, [jiraPage([jiraRow(refunds)], 'Cl1')], asked)
    expect([f.state(), f.list().complete, keys(f)]).toEqual([{ isMissing: true }, false, ['SHOP-236']])
    f.heard(SEARCH, [jiraPage([jiraRow(refunds)], 'Cl2')], asked)
    f.heard(SEARCH, [jiraPage([jiraRow(cards)])], { ...asked, nextPageToken: 'Cl2' })
    expect([f.state(), f.list().complete, keys(f)]).toEqual([{ isMissing: false }, true, ['SHOP-236', 'SHOP-240']])
  })

  it('is a list of nothing when Jira has found nothing', () => {
    const f = found()
    f.heard(SEARCH, [jiraPage([])], asked)
    expect([f.state(), f.list()]).toEqual([{ isMissing: false }, { tickets: [], complete: true }])
  })

  it.each<[string, Record<string, unknown>]>([
    ['another JQL', { jql: `${JQL} AND project = SHOP` }],
    ['fewer fields, without which a title or a status is missing', { fields: ['summary'] }],
    ['the short view, which leaves out what is above a ticket', { view: 'compact' }],
    ['a field that nobody knows', { filter: 'x' }],
    ['the count alone', { searchResultMode: 'count' }]
  ])('does not count a search with %s', (_, other) => {
    const f = found()
    f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], { ...asked, ...other })
    expect([f.state(), keys(f)]).toEqual([{ isMissing: true }, []])
  })

  it('counts one that says what the search does by itself, and one of a connector without views', () => {
    const older = { cloudId: SITE_ID, jql: JQL, fields: asked.fields }
    for (const input of [{ ...asked, maxResults: 100, responseContentFormat: 'markdown', searchResultMode: 'issues' }, { ...older, jql: ` ${JQL}\n` }]) {
      const f = found()
      f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], input)
      expect(f.state()).toEqual({ isMissing: false })
    }
  })

  const without = (field: string): object => {
    const row = jiraRow(refunds) as { fields: Record<string, unknown> }
    return { ...row, fields: Object.fromEntries(Object.entries(row.fields).filter(([name]) => name !== field)) }
  }
  it.each([
    ['left in a file', 'Error: result (91,204 characters) exceeds the maximum. Output has been saved to /tmp/results/1.txt'],
    ['cut off', jiraPage([jiraRow(refunds)]).slice(0, 90)],
    ['of another form', '{"ok":true}'],
    ['with a ticket that has no title', jiraPage([jiraRow(cards), without('summary')])],
    ['with a ticket that has no status', jiraPage([without('status')])],
    ['with a category in words that the app does not know', jiraPage([jiraRow({ ...refunds, category: 'Erledigt' })])]
  ])('is not readable from an answer %s, and says why in words of its own', (_, text) => {
    const f = found()
    f.heard(SEARCH, [text], asked)
    const { problem } = f.state()
    expect(problem).toMatch(/^the Jira list: [a-z ]+$/)
  })

  const [row] = [jiraRow(refunds)]
  const beside = (more: object): string => JSON.stringify({ data: { ...(JSON.parse(jiraPage([row])) as { data: object }).data, ...more } })
  it.each<[string, string[]]>([
    ['a second text beside it', [jiraPage([row]), 'Results were truncated: showing 1 of 40 issues']],
    ['a number of all of them', [beside({ total: 40 })]],
    ['a word that it was cut', [beside({ truncated: true })]],
    ['a warning', [beside({ warningMessages: ['The value OPS does not exist'] })]],
    ['a field beside the data', [JSON.stringify({ ...(JSON.parse(jiraPage([row])) as object), errors: ['x'] })]],
    ['its issues in another form', [beside({ issues: { nodes: [row] } })]]
  ])('takes the tickets of an answer with %s, and never calls it whole', (_, texts) => {
    const f = found()
    f.heard(SEARCH, texts, asked)
    expect([f.state(), f.list().complete, keys(f), f.lacks()]).toEqual([{ isMissing: false }, false, ['SHOP-236'], 'its answer says something that the app does not know'])
  })
  it('never calls one whole that says nothing of issues', () => {
    const f = found()
    f.heard(SEARCH, [beside({ issues: null })], asked)
    expect(f.list()).toEqual({ tickets: [], complete: false })
  })

  it('knows an error of Jira’s own, until the search is answered', () => {
    const f = found()
    f.failed(SEARCH, 'The value SHOP does not exist')
    expect(f.state()).toEqual({ isMissing: true, error: 'The value SHOP does not exist' })
    f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], asked)
    expect(f.state()).toEqual({ isMissing: false })
  })

  describe('with several sites', () => {
    const other = { ...asked, cloudId: siteId(1) }
    const ops = { key: 'OPS-7', title: 'Two' }
    const lookup = (...rows: object[]): JiraFound => {
      const f = createJiraFound([SEARCH, LOOKUP], JQL)
      f.heard(LOOKUP, [JSON.stringify(rows)], {})
      return f
    }

    it('reads both forms in which the connector names them', () => {
      const heard = (said: string): JiraFound => {
        const f = createJiraFound([SEARCH, LOOKUP], JQL)
        f.heard(LOOKUP, [said], {})
        f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], asked)
        return f
      }
      for (const [one, two] of [
        [JSON.stringify([siteRow(0), siteRow(1, ['read:confluence-content.all'])]), JSON.stringify([siteRow(0), siteRow(1)])],
        [sitesNow(siteNow(0), siteNow(1, ['confluence'])), sitesNow(siteNow(0), siteNow(1))],
        // Jira Service Management has issues as well.
        [sitesNow(siteNow(0)), sitesNow(siteNow(0), siteNow(1, ['confluence', 'jsm']))]
      ] as const) {
        expect([one, heard(one).state(), heard(one).list().complete]).toEqual([one, { isMissing: false }, true])
        expect([two, heard(two).state(), heard(two).lacks()]).toEqual([two, { isMissing: true }, 'not every one of your sites was asked'])
      }
    })

    it('is whole only when each one that the lookup names has its last page', () => {
      const f = lookup(siteRow(0), siteRow(1))
      f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], asked)
      expect([f.state(), f.list().complete, f.lacks()]).toEqual([{ isMissing: true }, false, 'not every one of your sites was asked'])
      f.heard(SEARCH, [jiraPage([jiraRow(ops)], 'Cl1')], other)
      expect([f.state(), f.list().complete, f.lacks()]).toEqual([{ isMissing: true }, false, 'a page of it is missing'])
      f.heard(SEARCH, [jiraPage([])], { ...other, nextPageToken: 'Cl1' })
      expect([f.state(), f.list().complete, f.lacks(), keys(f)]).toEqual([{ isMissing: false }, true, undefined, ['SHOP-236', 'OPS-7']])
      expect(f.list().tickets[1]?.url).toBe('https://example1.atlassian.net/browse/OPS-7')
    })

    it('knows one by its id and by its address as the same', () => {
      const f = lookup(siteRow(0), siteRow(1))
      f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], asked)
      f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], { ...asked, cloudId: 'example' })
      expect(f.state()).toEqual({ isMissing: true })
      f.heard(SEARCH, [jiraPage([jiraRow(ops)])], { ...asked, cloudId: 'example1.atlassian.net' })
      expect([f.state(), f.list().complete]).toEqual([{ isMissing: false }, true])
    })

    it('waits for the lookup, also for one that comes after the search', () => {
      const f = createJiraFound([SEARCH, LOOKUP], JQL)
      f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], { ...asked, cloudId: 'example' })
      expect([f.state(), f.list().complete, f.lacks()]).toEqual([{ isMissing: true }, false, 'Claude Code did not ask which sites you have'])
      f.heard(LOOKUP, [JSON.stringify([siteRow(0), siteRow(1)])], {})
      expect([f.state(), f.list().complete]).toEqual([{ isMissing: true }, false])
      f.heard(SEARCH, [jiraPage([])], other)
      expect([f.state(), f.list().complete]).toEqual([{ isMissing: false }, true])
    })

    it('asks nothing of a site that has no Jira, and counts one that is named twice once', () => {
      const f = lookup(siteRow(0, ['read:confluence-content.all']), siteRow(0), siteRow(1, ['read:confluence-content.all']))
      f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], asked)
      expect([f.state(), f.list().complete]).toEqual([{ isMissing: false }, true])
    })

    it('keeps the error of one, whatever another one answers', () => {
      const f = lookup(siteRow(0), siteRow(1))
      f.failed(SEARCH, 'Service unavailable', other)
      f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], asked)
      expect([f.state(), f.list().complete]).toEqual([{ isMissing: true, error: 'Service unavailable' }, false])
      f.heard(SEARCH, [jiraPage([jiraRow(ops)])], other)
      expect([f.state(), f.list().complete]).toEqual([{ isMissing: false }, true])
    })

    it('leaves more than three to Claude, and says why', () => {
      expect(lookup(siteRow(0), siteRow(1), siteRow(2)).state()).toEqual({ isMissing: true })
      expect(lookup(siteRow(0), siteRow(1), siteRow(2), siteRow(3)).state()).toEqual({ isMissing: true, problem: NO_COURIER.manySites })
    })

    it('is never whole in the list of a model either while one was not searched', () => {
      const f = createJiraFound([SEARCH, LOOKUP])
      f.heard(LOOKUP, [JSON.stringify([siteRow(0), siteRow(1)])], {})
      f.heard(SEARCH, [jiraPage([jiraRow(refunds)])], asked)
      const list = { tickets: [{ key: 'SHOP-236', title: 'x', status: 'y', url: '', updated: '' }], complete: true }
      expect(f.only(list).input.complete).toBe(false)
      f.heard(SEARCH, [jiraPage([])], other)
      expect(f.only(list).input.complete).toBe(true)
    })
  })
})
