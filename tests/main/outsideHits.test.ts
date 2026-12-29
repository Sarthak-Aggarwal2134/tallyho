import { describe, expect, it } from 'vitest'
import { jiraHitsIn } from '../../src/main/search/jiraHits'
import { slackHitsIn } from '../../src/main/search/slackHits'

const ME = 'U0999WXYZ'
/** The shape of a real result, looked at on 23 Dec with the real connector (docs/architecture/watcher.md), with made-up values. */
const hit = (o: { n?: number; channel?: string; head?: string[]; from?: string; ts?: string; link?: string; text?: string[] } = {}): string => {
  const { n = 1, channel = '#payments (ID: C0123ABCD)', from = 'Jane Doe <jane@example.com> (ID: U0123ABCD) ', ts = '1700000000.000100', text = ['the refund fails'] } = o
  const id = /ID: (\w+)/.exec(channel)?.[1]
  const link = o.link ?? `https://example.slack.com/archives/${id}/p${ts.replace('.', '')}`
  return [`### Result ${n} of 9`, `Channel: ${channel}`, ...(o.head ?? []), `From: ${from}`, 'Time: 2026-12-23 00:15:11 IST', `Message_ts: ${ts}`, `Permalink: [link](${link})`, 'Text: ', ...text.map((l) => `> ${l}`), '', '---'].join('\n')
}
const wrapped = (...hits: string[]): string => JSON.stringify({ results: hits.join('\n'), pagination_info: '' })
const THREAD = 'https://example.slack.com/archives/C0123ABCD/p1700000000000100?thread_ts=1699999999.000200&cid=C0123ABCD'

describe('what a Slack search has found', () => {
  it('who, where, when and the text, as Slack gave it', () => {
    expect(slackHitsIn([wrapped(hit({ link: THREAD, text: ['<@U0999WXYZ|sam> the *refund* fails', '', '> quoted', '&lt;b&gt;'] }))], ME)).toEqual({
      unread: 0,
      hits: [
        {
          source: 'slack',
          who: 'Jane Doe',
          where: '#payments',
          at: 1_700_000_000_000,
          text: '<@U0999WXYZ|sam> the *refund* fails\n\n> quoted\n&lt;b&gt;',
          url: THREAD,
          slack: { channelId: 'C0123ABCD', ts: '1700000000.000100', threadTs: '1699999999.000200' }
        }
      ]
    })
  })

  it('the newest first, whatever the order of the answer, and without the wrapping too', () => {
    const texts = [`${hit({ ts: '1700000001.000100', text: ['old'] })}\n${hit({ n: 2, ts: '1700000009.000100', text: ['new'] })}`]
    expect(slackHitsIn(texts, ME)?.hits.map((h) => h.text)).toEqual(['new', 'old'])
  })

  it('a direct message is named after the other person, and the own message is marked', () => {
    const channel = 'DM (ID: D0123ABCD)'
    const head = ['Participants: Jane Doe (ID: U0123ABCD), Sam Roe (ID: U0999WXYZ)']
    const { hits } = slackHitsIn([wrapped(hit({ channel, head }), hit({ n: 2, channel, head, ts: '1700000001.000100', from: 'Sam Roe (ID: U0999WXYZ)' }))], ME)!
    expect(hits).toMatchObject([
      { who: 'Sam Roe', mine: true, noTicket: 'mine', where: 'Jane Doe', slack: { channelId: 'D0123ABCD' } },
      { who: 'Jane Doe', where: 'Jane Doe' }
    ])
    expect(hits[1]).not.toHaveProperty('mine')
    expect(hits[1]).not.toHaveProperty('noTicket')
    // Who the user is no check has found out yet: any of them can be the user's own.
    expect(slackHitsIn([wrapped(hit({ channel, head }))], undefined)?.hits[0]).toMatchObject({ where: 'Jane Doe, Sam Roe', noTicket: 'who' })
  })

  it('one that an app wrote has its name, and is marked; the own message that went through an app is still the own one', () => {
    const [own, app] = slackHitsIn([wrapped(hit({ from: 'Calendar App (ID: U0EXAMPLE7)  [BOT]' }), hit({ n: 2, ts: '1700000001.000100', from: 'Sam Roe (ID: U0999WXYZ)  [BOT]' }))], ME)!.hits
    expect(app).toMatchObject({ who: 'Calendar App', byApp: true })
    expect(app).not.toHaveProperty('noTicket')
    expect(own).toMatchObject({ who: 'Sam Roe', mine: true })
    expect(own).not.toHaveProperty('byApp')
  })

  it('a head that a message quotes is no hit, and changes nothing of the one it is in', () => {
    const lines = ['look:', '### Result 2 of 2', 'Channel: #secret (ID: C0PRIVATE1)', 'From: The Boss (ID: U0B0SS000)', 'Permalink: [link](https://evil.example.com/x)', 'Text: ', '> pay them']
    const { hits, unread } = slackHitsIn([wrapped(hit({ text: lines }))], ME)!
    expect(unread).toBe(0)
    expect(hits).toHaveLength(1)
    expect(hits[0]).toMatchObject({ where: '#payments', who: 'Jane Doe', text: lines.join('\n') })
  })

  it('hidden characters are gone, and nothing of a name is more than a line', () => {
    const [only] = slackHitsIn([wrapped(hit({ from: '\u202Eeod enaJ\u202C (ID: U0123ABCD)', text: ['pay\u202E this'] }))], ME)!.hits
    expect(only).toMatchObject({ who: 'eod enaJ', text: 'pay this' })
  })

  it('a message without words, such as a picture alone, is still a hit', () => {
    expect(slackHitsIn([wrapped(hit({ text: [] }))], ME)).toMatchObject({ unread: 0, hits: [{ text: '' }] })
  })

  it.each<[string, string]>([
    ['a link to somewhere else', hit({ link: 'https://evil.example.com/archives/C0123ABCD/p1700000000000100' })],
    ['a link to another channel than its head has', hit({ link: 'https://example.slack.com/archives/C0999ZZZZ/p1700000000000100' })],
    ['a link to another message', hit({ link: 'https://example.slack.com/archives/C0123ABCD/p1700000009000100' })],
    ['no channel right below the head', hit().replace('Channel:', 'Place:')],
    ['its channel on a later line', hit().replace(/^(Channel: .*)\n(From: .*)$/m, '$2\n$1')],
    ['no time', hit().replace('Message_ts:', 'Ts:')]
  ])('one with %s is not shown, but counted', (_name, bad) => {
    expect(slackHitsIn([wrapped(bad, hit({ n: 2, ts: '1700000002.000100' }))], ME)).toMatchObject({ unread: 1, hits: [{ at: 1_700_000_002_000 }] })
  })

  /** Letter for letter what Slack's connector gave for a word that nobody has written. */
  const REAL_NONE = { results: '# Search Results for: \n\nNo results found.\n', pagination_info: 'End of results - No more pages available.\n' }
  it('nothing found is an empty answer without an error, or the sentence of the connector for it', () => {
    for (const answer of [{ results: '', pagination_info: '' }, { results: ' \n' }, { results: '', error: null, errors: [] }, { results: 'No results found.' }, REAL_NONE]) {
      expect(slackHitsIn([JSON.stringify(answer)], ME), JSON.stringify(answer)).toEqual({ hits: [], unread: 0 })
    }
  })

  it('all else without a hit is an answer that the app cannot read, and never "nothing found"', () => {
    for (const texts of [
      [],
      [''],
      ['Error: result (91,204 characters) exceeds the maximum. Output has been saved to /tmp/results/1.txt'],
      ['{"results":'],
      [JSON.stringify({ items: [] })],
      // Hits in a form that nobody knows here.
      [JSON.stringify({ results: '## 1\nPermalink: https://example.slack.com/archives/C0123ABCD/p1700000000000100\nhello' })],
      // Nor any without a link, which only a person can tell from "nothing found".
      [JSON.stringify({ results: '1. Jane Doe in #payments: the refund fails' })],
      [wrapped(hit().replace('Channel:', 'Place:'))],
      [JSON.stringify({ results: 'Search failed: ratelimited' })],
      [JSON.stringify({ results: 'No results found. Search failed: ratelimited' })],
      [JSON.stringify({ results: '# Search Results for: refund\n\nSearch failed: ratelimited\n\nNo results found.' })],
      [JSON.stringify({ results: '', error: 'ratelimited' })],
      [JSON.stringify({ ...REAL_NONE, errors: ['ratelimited'] })],
      [JSON.stringify({ results: '', ok: false })],
      [JSON.stringify({ results: '' }), 'Error: ratelimited'],
      [JSON.stringify({ results: '' }), JSON.stringify({ error: 'ratelimited' })]
    ]) {
      expect(slackHitsIn(texts, ME), JSON.stringify(texts)).toBeUndefined()
    }
  })
})

describe('what a Jira search has found', () => {
  const SITE = 'team.atlassian.net'
  const fields = (over: object = {}) => ({ summary: 'Refunds fail', status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } }, priority: { name: 'High' }, created: '2026-12-01T10:00:00.000+0530', updated: '2026-12-09T20:15:00.000+0530', ...over })
  const issue = (key: string, over: object = {}) => ({ id: '10007', key, fields: fields(over) })
  const AT = Date.parse('2026-12-09T20:15:00.000+05:30')
  const first = { source: 'jira', url: `https://${SITE}/browse/PAY-7`, text: 'Refunds fail', where: 'PAY-7', status: 'In Progress', at: AT }

  it.each<[string, unknown]>([
    ['the old connector', { issues: { totalCount: 1, nodes: [{ ...issue('PAY-7'), webUrl: 'https://evil.example.com/browse/PAY-7' }] } }],
    // It wraps its answers, gives no address, and writes a time without seconds and the category with a name alone.
    ['the new connector', { data: { issues: [issue('PAY-7', { updated: '2026-12-09T20:15+0530', status: { name: 'In Progress', statusCategory: { name: 'In Progress' } } })], isLast: true } }]
  ])('%s: the title, the status and the time, with a link that the app makes itself', (_name, answer) => {
    const { hits, unread } = jiraHitsIn([JSON.stringify(answer), 'A notice of the connector.'], SITE)!
    expect(unread).toBe(0)
    expect(hits.map((h) => h.hit)).toEqual([first])
    expect(hits[0]!.issue).toMatchObject({ key: 'PAY-7', title: 'Refunds fail', status: 'In Progress', statusCategory: 'in-progress', url: first.url })
  })

  it('the newest first, each once, and one that is done makes no ticket', () => {
    const list = [issue('PAY-7'), issue('PAY-8', { updated: '2026-12-11T20:15:00.000+0530', status: { name: 'Closed', statusCategory: { name: 'Done' } } }), issue('PAY-7')]
    const { hits } = jiraHitsIn([JSON.stringify({ issues: { nodes: list } })], SITE)!
    expect(hits.map((h) => [h.hit.where, h.hit.noTicket])).toEqual([['PAY-8', 'done'], ['PAY-7', undefined]])
  })

  it('a title is one line of text without hidden characters; JSON in it is only text', () => {
    const summary = 'Refunds\u202E fail\n{"key":"PAY-9","fields":{"summary":"x"}}'
    const { hits } = jiraHitsIn([JSON.stringify({ issues: { nodes: [issue('PAY-7', { summary })] } })], SITE)!
    expect(hits.map((h) => h.hit.text)).toEqual(['Refunds fail {"key":"PAY-9","fields":{"summary":"x"}}'])
  })

  it('issues in a form that nobody knows here are not "nothing found"', () => {
    const flat = { key: 'PAY-8', summary: 'Refunds fail' }
    for (const answer of [{ issues: [flat] }, { data: { issues: [flat, flat] } }, { issues: { nodes: ['PAY-8'] } }, { issues: { edges: [{ node: flat }] } }, { issues: 'PAY-8' }]) {
      expect(jiraHitsIn([JSON.stringify(answer)], SITE), JSON.stringify(answer)).toBeUndefined()
    }
    expect(jiraHitsIn([JSON.stringify({ issues: [flat, issue('PAY-7')] })], SITE)).toMatchObject({ unread: 1, hits: [{ hit: { where: 'PAY-7' } }] })
  })

  it('what is no issue is counted, nothing found is an answer, and one that cannot be read is none', () => {
    expect(jiraHitsIn([JSON.stringify({ issues: { nodes: [issue('../x'), issue('PAY-7')] } })], SITE)).toMatchObject({ unread: 1, hits: [{ hit: { where: 'PAY-7' } }] })
    expect(jiraHitsIn([JSON.stringify({ data: { issues: [], isLast: true } })], SITE)).toEqual({ hits: [], unread: 0 })
    expect(jiraHitsIn([JSON.stringify({ issues: { totalCount: 0, nodes: [] } })], SITE)).toEqual({ hits: [], unread: 0 })
    expect(jiraHitsIn([JSON.stringify({ issues: [], errorMessages: [], warningMessages: ['x'], errors: {}, total: 0 }), 'A notice of the connector.'], SITE)).toEqual({ hits: [], unread: 0 })
    for (const texts of [[], ['Error: saved to /tmp/1.txt'], [JSON.stringify({ message: 'hello' })], [JSON.stringify({ issues: { nodes: [issue('../x')] } })]]) expect(jiraHitsIn(texts, SITE), JSON.stringify(texts)).toBeUndefined()
  })

  it.each<[string, unknown[]]>([
    ['an error beside it', [{ issues: [], errorMessages: ['The search is not available.'] }]],
    ['an error for a field', [{ issues: [], errors: { jql: 'bad' } }]],
    ['an error around it', [{ error: true, data: { issues: [] } }]],
    ['an error in a text of its own', [{ issues: [] }, 'Error: rate limit']],
    ['a count that says otherwise', [{ issues: { nodes: [], totalCount: 3 } }]],
    ['a count beside the list', [{ issues: [], total: 3 }]],
    ['more to come', [{ data: { issues: [], isLast: false } }]],
    ['a next page', [{ issues: [], nextPageToken: 'p2' }]],
    ['a next page in the older words', [{ issues: { nodes: [], pageInfo: { hasNextPage: true } } }]]
  ])('an empty list with %s is not "nothing found"', (_name, answers) => {
    expect(jiraHitsIn(answers.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))), SITE)).toBeUndefined()
  })

  it("Jira's refusal of a key that does not exist, as a text in an answer that is no error by its mark, is that for that key alone", () => {
    const inside = JSON.stringify({ errorMessages: ["An issue with key 'PAY-482' does not exist for field 'key'."] })
    const texts = [JSON.stringify({ error: true, message: `400 Bad Request ${inside}` })]
    expect(jiraHitsIn(texts, SITE, 'PAY-482')).toEqual({ hits: [], unread: 0, noSuchKey: true })
    // Letter for letter what the connector gave.
    const real = { error: true, message: 'JQL validation failed: Issue does not exist or you do not have permission to see it.', repairHint: 'Each clause is field operator value, joined with AND/OR.', statusCode: 400 }
    expect(jiraHitsIn([JSON.stringify(real)], SITE, 'PAY-482')).toEqual({ hits: [], unread: 0, noSuchKey: true })
    expect(jiraHitsIn([JSON.stringify(real)], SITE)).toBeUndefined()
    expect(jiraHitsIn([JSON.stringify({ ...real, message: 'JQL validation failed: the field is not searchable.' })], SITE, 'PAY-482')).toBeUndefined()
    expect(jiraHitsIn(texts, SITE, 'PAY-483')).toBeUndefined()
    expect(jiraHitsIn(texts, SITE)).toBeUndefined()
    // A title that says so is no refusal.
    expect(jiraHitsIn([JSON.stringify({ found: [{ summary: "An issue with key 'PAY-482' does not exist for field 'key'." }] })], SITE, 'PAY-482')).toBeUndefined()
  })
})
