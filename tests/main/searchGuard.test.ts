import { describe, expect, it } from 'vitest'
import { parseSearch } from '@shared/searchWords'
import { epicCall, issueKeyIn, jiraCall, outsideWords, slackCall, type SearchCall } from '../../src/main/search/searchCall'
import { createSearchGuard, mayRun } from '../../src/main/search/searchGuard'

const ALL = 'mcp__claude_ai_Slack__slack_search_public_and_private'
const PUBLIC = 'mcp__claude_ai_Slack__slack_search_public'
const JIRA = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
const words = (typed: string): string[] => outsideWords(parseSearch(typed).words)

describe('the words that go out', () => {
  it.each<[string, string[]]>([
    ['refund fails', ['refund', 'fails']],
    ['"checkout page" PAY-412', ['"checkout page"', '"pay-412"']],
    ['why does it fail?', ['why', 'does', 'it', 'fail']],
    ["#payments o'neil api/v2 1.1", ['payments', '"o\'neil"', '"api/v2"', '"1.1"']],
    ['größe 日本語', ['größe', '日本語']],
    // A filter of Slack's needs its colon, and an exclusion its dash: neither ever leaves.
    ['from:me in:#secret', ['"from me"', '"in secret"']],
    ['from:<@U0123ABCD> -late after:2020-01-01', ['"from u0123abcd"', 'late', '"after 2020-01-01"']],
    ['has::eyes: is:dm', ['"has eyes"', '"is dm"']],
    // A pasted link: how it begins stands in no text beside it.
    ['https://example.com/a?b=c', ['"example.com/a b c"']],
    ['HTTP://example.com', ['"example.com"']],
    ['https://', []],
    ['see http', ['see', 'http']],
    ['o\u2019neil', ['"o\'neil"']],
    // A place in a file is two words, as Slack and Jira take it; a filter is still none.
    ['file.ts:42', ['"file.ts"', '42']],
    ['src/file.ts:42:7', ['"src/file.ts"', '42', '7']],
    ['https://example.com/file.ts:42', ['"example.com/file.ts"', '42']],
    ['"it fails: 42"', ['"it fails 42"']],
    ['from:42a :42', ['"from 42a"', '42']],
    // Nor a word that Jira's search reads as an operator, a wildcard, or the end of the text.
    ['refund OR NOT late AND', ['refund', 'or', 'not', 'late', 'and']],
    ['re*und lat? (x) ~ ^2', ['"re und"', 'lat', 'x', '2']],
    ['late\\" OR project = X', ['late', '"or project x"']],
    ['" \\" " ?! 👋', []]
  ])('%j', (typed, out) => {
    expect(words(typed)).toEqual(out)
  })

  it('no mark that means something to either search is ever in one, whatever was typed', () => {
    let seed = 11
    const next = (n: number): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n
    const alphabet = [...'ab1 :"\\-*?~^()[]{}<>@#!&|+=/,.;\'%$_\n\t', 'from:', 'OR', '\u201C', '\u2019', 'https://', ':42', '\u2028', '\u200B', 'é']
    for (let i = 0; i < 3000; i++) {
      const typed = Array.from({ length: 1 + next(12) }, () => alphabet[next(alphabet.length)]).join('')
      for (const word of words(typed)) {
        expect(word, JSON.stringify(typed)).toMatch(/^(?:[\p{Ll}\p{Lo}\p{M}\p{N}]+|"[\p{Ll}\p{Lo}\p{M}\p{N}]+(?:[-_.'/ ][\p{Ll}\p{Lo}\p{M}\p{N}]+)*")$/u)
      }
      expect(jiraCall(JIRA, 'team.atlassian.net', words(typed)).input['jql']).toMatch(/^text ~ "(?:[^"\\]|\\")*" ORDER BY updated DESC$/)
    }
  })
})

describe('one issue key', () => {
  it.each<[string, string | undefined]>([
    ['PAY-482', 'PAY-482'],
    ['jira: "PAY-482" ', 'PAY-482'],
    ['MY_TEAM2-1', 'MY_TEAM2-1'],
    // More than the key, or no key by the app's own pattern: then the words are only words. In small letters most are none, such as utf-8.
    ['PAY-482 refund', undefined],
    ['PAY-482 PAY-483', undefined],
    ['pay-482', undefined],
    ['utf-8', undefined],
    ['PAY-482" OR project = "HR', undefined],
    ['"PAY-482 OR 1"', undefined],
    ['PAY-482\\', undefined],
    ['(PAY-482)', undefined],
    ['PAY-', undefined],
    ['P-1', undefined],
    // By the pattern a key, but its marks do not go out as they stand.
    ['PAY_-1', undefined],
    ['\u0130PAY-1', undefined],
    ['', undefined]
  ])('%j', (typed, key) => {
    expect(issueKeyIn(parseSearch(typed).words)).toBe(key)
  })
})

describe('the one call', () => {
  it('Slack: messages alone, without what stands around them, newest first', () => {
    expect(slackCall(ALL, ['refund', '"checkout page"'])).toEqual({
      source: 'slack',
      tool: ALL,
      input: { keywords: ['refund', '"checkout page"'], content_types: 'messages', include_context: false, response_format: 'detailed', sort: 'timestamp', sort_dir: 'desc', limit: 20 }
    })
  })

  it('Jira: the words as a text, and no field that somebody wrote but the title', () => {
    expect(jiraCall(JIRA, 'team.atlassian.net', ['refund', '"checkout page"'])).toEqual({
      source: 'jira',
      tool: JIRA,
      input: { cloudId: 'team.atlassian.net', jql: 'text ~ "refund \\"checkout page\\"" ORDER BY updated DESC', fields: ['summary', 'status', 'priority', 'created', 'updated'], maxResults: 20 }
    })
  })

  it('Jira: an issue key finds its issue too, which the search in the texts does not', () => {
    expect(jiraCall(JIRA, 'team.atlassian.net', ['"pay-482"'], 'PAY-482').input).toEqual({
      cloudId: 'team.atlassian.net',
      jql: 'key = "PAY-482" OR text ~ "\\"pay-482\\"" ORDER BY updated DESC',
      fields: ['summary', 'status', 'priority', 'created', 'updated'],
      maxResults: 20
    })
  })
})

describe("everybody's tasks under an epic", () => {
  const call = epicCall(JIRA, 'team.atlassian.net', 'PAY-100')

  it('one page of what is right under that key, with who has it, and no field that somebody wrote but the title', () => {
    expect(call).toEqual({
      source: 'jira',
      epic: 'PAY-100',
      tool: JIRA,
      input: { cloudId: 'team.atlassian.net', jql: 'parent = "PAY-100" ORDER BY updated DESC', fields: ['summary', 'status', 'priority', 'created', 'updated', 'assignee'], maxResults: 50 }
    })
  })

  it('a run for it has the query of its key and no other', () => {
    const asks = (jql: string, epic: string | undefined = 'PAY-100'): boolean => mayRun({ ...call, epic, input: { ...call.input, jql } }, undefined)
    const JQL = 'parent = "PAY-100" ORDER BY updated DESC'
    expect(asks(JQL)).toBe(true)
    for (const jql of ['parent = "PAY-101" ORDER BY updated DESC', 'parent = PAY-100', 'parent = "PAY-100" OR project = HR ORDER BY updated DESC', `${JQL}\n`, 'text ~ "x" ORDER BY updated DESC', '']) expect(asks(jql), jql).toBe(false)
    for (const key of ['pay-100', 'PAY-100" OR project = "HR', 'own-1', '']) expect(mayRun(epicCall(JIRA, 'team.atlassian.net', key), 'all'), key).toBe(false)
    // A search for words never has it.
    expect(mayRun({ source: 'jira', tool: JIRA, input: call.input }, 'all')).toBe(false)
    expect(mayRun(epicCall('mcp__claude_ai_Atlassian__executeRead', 'team.atlassian.net', 'PAY-100'), 'all')).toBe(false)
    expect(mayRun(epicCall(JIRA, 'jira.example.com', 'PAY-100'), 'all')).toBe(false)
    expect(mayRun({ ...call, source: 'slack' }, 'all')).toBe(false)
  })
})

describe('whether a run may be at all', () => {
  const slack = (tool: string): SearchCall => slackCall(tool, ['refund'])

  it("Slack: only as much as the user's own answer allows, and only with Slack's own two searches", () => {
    expect(mayRun(slack(ALL), 'all')).toBe(true)
    expect(mayRun(slack(PUBLIC), 'all')).toBe(true)
    expect(mayRun(slack(PUBLIC), 'public')).toBe(true)
    expect(mayRun(slack(ALL), 'public')).toBe(false)
    for (const scope of ['off', undefined] as const) for (const tool of [ALL, PUBLIC]) expect(mayRun(slack(tool), scope)).toBe(false)
    for (const tool of ['mcp__claude_ai_Slack__slack_read_channel', 'mcp__claude_ai_Slack__slack_send_message', 'mcp__my_slack__search_messages', 'slack_search_public', `${PUBLIC}s`, `x ${PUBLIC}`]) expect(mayRun(slack(tool), 'all'), tool).toBe(false)
  })

  it('Jira: with its search, on a site of Atlassian', () => {
    expect(mayRun(jiraCall(JIRA, 'team.atlassian.net', ['x']), undefined)).toBe(true)
    expect(mayRun(jiraCall('mcp__claude_ai_Atlassian__executeRead', 'team.atlassian.net', ['x']), 'all')).toBe(false)
    for (const site of ['', 'example.com', 'team.atlassian.net.example.com', 'https://team.atlassian.net']) expect(mayRun(jiraCall(JIRA, site, ['x']), 'all'), site).toBe(false)
  })

  it('Jira: only with a query as the app builds it, and a key only beside the very same word', () => {
    const asks = (jql: string): boolean => mayRun({ source: 'jira', tool: JIRA, input: { ...jiraCall(JIRA, 'team.atlassian.net', ['x']).input, jql } }, 'all')
    const TEXT = 'text ~ "\\"pay-482\\"" ORDER BY updated DESC'
    expect(asks(TEXT)).toBe(true)
    expect(asks(`key = "PAY-482" OR ${TEXT}`)).toBe(true)
    for (const jql of [
      `key = "PAY-483" OR ${TEXT}`,
      `key = "pay-482" OR ${TEXT}`,
      `key = "PAY-482" OR key = "HR-1" OR ${TEXT}`,
      `key != "PAY-482" OR ${TEXT}`,
      `key = "PAY-482" OR project = HR OR ${TEXT}`,
      'key = "PAY-482" OR text ~ "" ORDER BY updated DESC',
      'key = "PAY-482" OR text ~ "x" ORDER BY updated DESC',
      'key = "PAY-482"',
      'project = HR',
      'text ~ "x" OR project = HR ORDER BY updated DESC',
      `${TEXT}\n`,
      ''
    ]) expect(asks(jql), jql).toBe(false)
  })

  it('and never without a word', () => {
    expect(mayRun(slackCall(ALL, []), 'all')).toBe(false)
    expect(mayRun(jiraCall(JIRA, 'team.atlassian.net', []), 'all')).toBe(false)
  })
})

describe('the guard of a search', () => {
  let n = 0
  const asks = (tool_name: string, tool_input: unknown, tool_use_id = `c${++n}`): unknown => ({ hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id })
  const guardOf = (call: SearchCall, now = () => 1) => createSearchGuard(call, { until: 100, now })
  const slack = slackCall(PUBLIC, ['refund', '"checkout page"'])
  const jira = jiraCall(JIRA, 'team.atlassian.net', ['refund'])
  const byKey = jiraCall(JIRA, 'team.atlassian.net', ['"pay-482"'], 'PAY-482')
  const epic = epicCall(JIRA, 'team.atlassian.net', 'PAY-100')

  it('lets the question for an epic through as it is built, once', () => {
    const guard = guardOf(epic)
    expect(guard.permits(asks(JIRA, { ...epic.input }))).toBe(true)
    expect(guard.permits(asks(JIRA, { ...epic.input }))).toBe(false)
  })

  it('lets the search for a key through as it is built, once', () => {
    const guard = guardOf(byKey)
    expect(guard.permits(asks(JIRA, { ...byKey.input }))).toBe(true)
    expect(guard.permits(asks(JIRA, { ...byKey.input }))).toBe(false)
  })

  it('of the question for an epic nothing but the very call passes: each field once left out, emptied, wrapped or longer', () => {
    const base = epic.input
    const changed = Object.keys(base).flatMap((k) => [Object.fromEntries(Object.entries(base).filter(([name]) => name !== k)), { ...base, [k]: null }, { ...base, [k]: [base[k]] }, { ...base, [k]: `${String(base[k])}x` }])
    const fields = base['fields'] as string[]
    for (const input of [...changed, { ...base, fields: ['*all'] }, { ...base, fields: [...fields, 'description'] }, { ...base, fields: fields.toReversed() }, null, []]) {
      const guard = guardOf(epic)
      expect(guard.permits(asks(JIRA, input)), JSON.stringify(input)).toBe(false)
      // And it has cost the right one nothing.
      expect(guard.permits(asks(JIRA, structuredClone(base)))).toBe(true)
    }
  })

  it('lets the one search through, whatever the order of its fields, and once', () => {
    const guard = guardOf(slack)
    expect(guard.permits(asks(slack.tool, Object.fromEntries(Object.entries(slack.input).reverse()), 'a'))).toBe(true)
    expect(guard.said('a')).toBe('permitted')
    // A second one, the very same, and the same call asked about again.
    expect(guard.permits(asks(slack.tool, slack.input, 'b'))).toBe(false)
    expect(guard.permits(asks(slack.tool, slack.input, 'a'))).toBe(false)
    expect(guard.said('a')).toBe('permitted')
    expect(guard.said('b')).toBe('refused')
  })

  it('a refused one uses nothing up', () => {
    const guard = guardOf(slack)
    expect(guard.wasAsked()).toBe(false)
    expect(guard.permits(asks(slack.tool, { ...slack.input, limit: 21 }))).toBe(false)
    expect(guard.wasAsked()).toBe(true)
    expect(guard.permits(asks(slack.tool, slack.input))).toBe(true)
  })

  it.each<[string, SearchCall, unknown]>([
    ['another word', slack, { ...slack.input, keywords: ['salary'] }],
    ['one word more', slack, { ...slack.input, keywords: [...(slack.input['keywords'] as string[]), 'salary'] }],
    ['one word less', slack, { ...slack.input, keywords: ['refund'] }],
    ['the words in another order', slack, { ...slack.input, keywords: ['"checkout page"', 'refund'] }],
    ['the words as one text', slack, { ...slack.input, keywords: 'refund "checkout page"' }],
    ['a list that only looks like one', slack, { ...slack.input, keywords: { 0: 'refund', 1: '"checkout page"', length: 2 } }],
    ['a filter', slack, { ...slack.input, filters: 'from:me' }],
    ['a filter that is empty', slack, { ...slack.input, filters: '' }],
    ['a field that is not set', slack, { ...slack.input, cursor: undefined }],
    ['another page', slack, { ...slack.input, cursor: 'abc' }],
    ['what stands around a hit', slack, { ...slack.input, include_context: true }],
    ['files', slack, { ...slack.input, content_types: 'messages,files' }],
    ['a question in words', slack, { ...slack.input, natural_language_query: 'refund' }],
    ['more of them', slack, { ...slack.input, limit: 100 }],
    ['a number as a text', slack, { ...slack.input, limit: '20' }],
    ['a field too few', slack, { keywords: slack.input['keywords'] }],
    ['a field of the prototype', slack, JSON.parse(JSON.stringify(slack.input).replace('{', '{"__proto__":{"filters":"from:me"},'))],
    ['nothing', slack, {}],
    ['no object', slack, 'refund'],
    ['another JQL', jira, { ...jira.input, jql: 'project = HR' }],
    ['a key, where none was typed', jira, { ...jira.input, jql: `key = "PAY-482" OR ${String(jira.input['jql'])}` }],
    ['another key', byKey, { ...byKey.input, jql: String(byKey.input['jql']).replace('PAY-482', 'PAY-483') }],
    ['the key in small letters', byKey, { ...byKey.input, jql: String(byKey.input['jql']).replace('PAY-482', 'pay-482') }],
    ['the key alone', byKey, { ...byKey.input, jql: 'key = "PAY-482" ORDER BY updated DESC' }],
    ['the text alone', byKey, { ...byKey.input, jql: 'text ~ "\\"pay-482\\"" ORDER BY updated DESC' }],
    ['another site', jira, { ...jira.input, cloudId: 'other.atlassian.net' }],
    ['more fields', jira, { ...jira.input, fields: ['summary', 'status', 'priority', 'created', 'updated', 'description'] }],
    ['no fields, which brings the description', jira, { cloudId: jira.input['cloudId'], jql: jira.input['jql'], maxResults: 20 }],
    ['the next page', jira, { ...jira.input, nextPageToken: 'abc' }],
    ['another epic', epic, { ...epic.input, jql: String(epic.input['jql']).replace('100', '101') }],
    ['more of an epic at once', epic, { ...epic.input, maxResults: 100 }],
    ['the next page of an epic', epic, { ...epic.input, nextPageToken: 'abc' }],
    ['the whole issues of an epic', epic, { ...epic.input, view: 'full' }]
  ])('refuses %s', (_name, call, input) => {
    expect(guardOf(call).permits(asks(call.tool, input))).toBe(false)
  })

  it('refuses each other tool, with the very same words too: the private search when only public channels are allowed', () => {
    const guard = guardOf(slack)
    for (const tool of [ALL, JIRA, 'mcp__claude_ai_Slack__slack_read_thread', 'mcp__claude_ai_Slack__slack_send_message', 'mcp__other_slack__slack_search_public', 'Bash', `${PUBLIC} `, PUBLIC.toUpperCase()]) {
      expect(guard.permits(asks(tool, slack.input)), tool).toBe(false)
    }
    const forJira = guardOf(jira)
    for (const tool of ['mcp__claude_ai_Atlassian__getAccessibleAtlassianResources', 'mcp__claude_ai_Atlassian__executeRead', 'mcp__claude_ai_Atlassian__getJiraIssue', 'mcp__claude_ai_Atlassian__transitionJiraIssue']) {
      expect(forJira.permits(asks(tool, jira.input)), tool).toBe(false)
    }
  })

  it('refuses what is no question of Claude Code, and what comes too late or after the end', () => {
    for (const bad of [undefined, null, {}, 'x', { ...(asks(slack.tool, slack.input) as object), hook_event_name: 'PostToolUse' }, { ...(asks(slack.tool, slack.input) as object), tool_use_id: '' }]) expect(guardOf(slack).permits(bad)).toBe(false)
    expect(guardOf(slack, () => 100).permits(asks(slack.tool, slack.input))).toBe(false)
    const ended = guardOf(slack)
    ended.end()
    expect(ended.permits(asks(slack.tool, slack.input))).toBe(false)
  })

  it('goes by the call as it was when the run began', () => {
    const call = slackCall(PUBLIC, ['refund'])
    const guard = guardOf(call)
    ;(call.input['keywords'] as string[]).push('salary')
    expect(guard.permits(asks(PUBLIC, call.input))).toBe(false)
    expect(guard.permits(asks(PUBLIC, slackCall(PUBLIC, ['refund']).input))).toBe(true)
  })
})
