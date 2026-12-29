import { describe, expect, it } from 'vitest'
import { createSlackSearches } from '../../src/main/watcher/slackSearches'
import { isSlackSearch, pickSlackSearch, seesDirectMessages } from '../../src/main/watcher/toolNames'

const AFTER = 1_700_000_000
/** The shape of a real call, with the values of an invented one. */
const search = (over: Record<string, unknown>): Record<string, unknown> => ({
  after: String(AFTER),
  keywords: [],
  natural_language_query: '',
  sort: 'timestamp',
  limit: 20,
  include_context: false,
  ...over
})
const MENTION = search({ keywords: ['<@U0123ABCD>'] })
/** Seen in a real run: the tool ignores a mention among the filters and finds anything. */
const WRONG_MENTION = search({ filters: '<@U0123ABCD>' })
const TO_ME = search({ filters: 'to:me', channel_types: 'im' })
const FROM_ME = search({ filters: 'from:me' })
/** The one-time look back at the user's own direct messages. */
const HISTORY = search({ filters: 'from:me', channel_types: 'im', after: '1699000000' })

const PRIVATE = 'mcp__claude_ai_Slack__slack_search_public_and_private'
const PUBLIC = 'mcp__claude_ai_Slack__slack_search_public'

type Step = [input: unknown, error?: string, tool?: string]
/** Calls answered one after the other, of a check that looks for these groups too. */
function runWith(groups: string[], steps: Step[], users: string[] = []) {
  const s = createSlackSearches({ after: AFTER, groups, users, lookBack: 1_699_000_000 })
  steps.forEach(([input, error, tool = PRIVATE], i) => {
    s.called(String(i), tool, input)
    s.answered(String(i), error)
  })
  return { read: s.isComplete(), reason: s.failure(), lookedBack: s.hasLookedBack(), users: s.userIds() }
}
const run = (...steps: Step[]) => runWith([], steps)

describe('a check has read Slack when all three searches came back', () => {
  it.each<[string, Step[], boolean]>([
    ['the four real calls, the wrong one first', [[WRONG_MENTION], [TO_ME], [FROM_ME], [MENTION]], true],
    ['no search', [], false],
    ['one of three', [[MENTION]], false],
    ['no search for mentions', [[TO_ME], [FROM_ME]], false],
    ['the mention only as a filter, which finds anything', [[WRONG_MENTION], [TO_ME], [FROM_ME]], false],
    ['no search for the own messages', [[MENTION], [TO_ME]], false],
    ['no search for direct messages', [[MENTION], [FROM_ME]], false],
    ['the second page of the own messages is no search for mentions', [[TO_ME], [FROM_ME], [{ ...FROM_ME, cursor: 'p2' }]], false],
    ['a look back at old direct messages is not the search for the own ones', [[MENTION], [TO_ME], [HISTORY]], false],
    ['with the look back beside it', [[MENTION], [TO_ME], [FROM_ME], [HISTORY]], true],
    ['a mention search of a later window', [[{ ...MENTION, after: '1700009000' }], [TO_ME], [FROM_ME]], false],
    ['another tool, with everything in one query', [[{ query: `<@U0123ABCD> after:${AFTER}` }], [{ query: `to:me after:${AFTER}` }], [{ query: `is:dm from:me after:${AFTER}` }]], true],
    ['the user by id or by id and name, a number as the time, and one keyword as text', [[{ after: AFTER, keywords: '<@U0123ABCD|jane.doe>' }], [{ after: AFTER, filters: 'to:<@U0123ABCD>' }], [{ after: AFTER, filters: 'from: <@U0123ABCD>' }]], true],
    ['an earlier start, which finds more', [[{ ...MENTION, after: String(AFTER - 500) }], [{ ...TO_ME, after: String(AFTER - 500) }], [{ ...FROM_ME, after: String(AFTER - 500) }]], true],
    ['a later start of the direct messages', [[MENTION], [{ ...TO_ME, after: String(AFTER + 1) }], [FROM_ME]], false],
    ['a later start of the own messages', [[MENTION], [TO_ME], [{ ...FROM_ME, after: String(AFTER + 1) }]], false],
    ['no start at all', [[MENTION], [TO_ME], [{ ...FROM_ME, after: undefined }]], false],
    // Every word more finds less.
    ['the mention together with another word', [[{ ...MENTION, keywords: ['<@U0123ABCD>', 'deploy'] }], [TO_ME], [FROM_ME]], false],
    ['the own messages with a word in them', [[MENTION], [TO_ME], [{ ...FROM_ME, keywords: ['deploy'] }]], false],
    ['a search for a group is not one for mentions', [[search({ keywords: ['S0123ABCD'] })], [TO_ME], [FROM_ME]], false],
    ['nor beside a mention among the filters', [[WRONG_MENTION], [search({ keywords: ['@oncall'] })], [TO_ME], [FROM_ME]], false],
    ['words that only look alike', [[MENTION], [search({ filters: 'to:meeting-notes' })], [search({ filters: 'from:melanie' })]], false],
    ['inputs that are no objects', [['x'], [null], [5]], false]
  ])('%s', (_n, steps, read) => {
    expect(run(...steps).read).toBe(read)
  })

  it('a search that has no answer yet is not read', () => {
    const s = createSlackSearches({ after: AFTER, groups: [], users: [] })
    for (const [i, input] of [MENTION, TO_ME, FROM_ME].entries()) s.called(String(i), PRIVATE, input)
    s.answered('0', undefined)
    s.answered('2', undefined)
    expect(s.isComplete()).toBe(false)
    s.answered('1', undefined)
    expect(s.isComplete()).toBe(true)
  })
})

describe('each group id of the settings needs a search of its own', () => {
  const GROUPS = ['S0123ABCD', 'S0456EFGH']
  const all: Step[] = [[MENTION], [TO_ME], [FROM_ME]]
  const group = (word: string, over: Record<string, unknown> = {}): Step => [search({ keywords: [word], ...over })]
  it.each<[string, Step[], boolean]>([
    ['both, as the bare id', [...all, group('S0123ABCD'), group('"S0456EFGH"')], true],
    ['one of two', [...all, group('S0123ABCD')], false],
    // Measured: this finds nothing.
    ['as a message has it', [...all, group('<!subteam^S0123ABCD>'), group('S0456EFGH')], false],
    // And this finds what only looks similar.
    ['by its name', [...all, group('@oncall'), group('S0456EFGH')], false],
    ['both in one search, which finds only what has both', [...all, [search({ keywords: GROUPS })]], false],
    ['among the filters', [...all, [search({ filters: 'S0123ABCD' })], group('S0456EFGH')], false],
    ['with a later start', [...all, group('S0123ABCD', { after: String(AFTER + 9) }), group('S0456EFGH')], false],
    ['one that failed', [...all, [search({ keywords: ['S0123ABCD'] }), 'x'], group('S0456EFGH')], false],
    ['one that failed, then worked', [...all, [search({ keywords: ['S0123ABCD'] }), 'x'], group('S0123ABCD'), group('S0456EFGH')], true]
  ])('%s', (_n, steps, read) => {
    expect(runWith(GROUPS, steps).read).toBe(read)
  })
})

describe('whom a check searched for: that says who the user is', () => {
  const OTHER = search({ keywords: ['<@U0999WXYZ|joe>'] })
  it.each<[string, Step[], string[]]>([
    ['one', [[MENTION], [TO_ME], [FROM_ME]], ['U0123ABCD']],
    ['one, on two pages', [[MENTION], [{ ...MENTION, cursor: 'p2' }]], ['U0123ABCD']],
    ['two', [[OTHER], [MENTION]], ['U0999WXYZ', 'U0123ABCD']],
    ['one that failed, or that is no search for a mention', [[MENTION, 'x'], [WRONG_MENTION], [search({ filters: 'from:<@U0777AAAA>' })]], []]
  ])('%s', (_n, steps, users) => {
    expect(run(...steps).users).toEqual(users)
  })

  it.each<[string, string[], Step[], boolean]>([
    ['the user', ['U0123ABCD'], [[MENTION]], true],
    ['somebody else only', ['U0123ABCD'], [[OTHER]], false],
    ['both', ['U0123ABCD'], [[OTHER], [MENTION]], true],
    // The second check in a row that looks for this id alone: see watcherState.ts.
    ['one that may be the user', ['U0123ABCD', 'U0999WXYZ'], [[OTHER]], true],
    ['anybody, as long as nobody is known', [], [[OTHER]], true],
    ['the user without an answer, and then somebody else', [], [[MENTION, 'x'], [OTHER]], true],
    ['the user without an answer, which a search for somebody else does not make good', ['U0123ABCD'], [[MENTION, 'x'], [OTHER]], false],
    ['a second page of the user, which one of somebody else does not make good', ['U0123ABCD'], [[MENTION], [{ ...MENTION, cursor: 'p2' }, 'x'], [{ ...OTHER, cursor: 'p2' }]], false],
    ['somebody else without an answer, beside the user', ['U0123ABCD'], [[OTHER, 'x'], [MENTION]], true]
  ])('the search for mentions counts only when it looked for the user: %s', (_n, users, steps, read) => {
    expect(runWith([], [...steps, [TO_ME], [FROM_ME]], users).read).toBe(read)
  })

  it('one that nobody is known from never counts as having read Slack', () => {
    for (const steps of [[[TO_ME], [FROM_ME]], [[WRONG_MENTION], [TO_ME], [FROM_ME]], [[MENTION, 'x'], [TO_ME], [FROM_ME]]] as Step[][]) {
      const { users, read } = run(...steps)
      expect({ users, read }).toEqual({ users: [], read: false })
    }
  })
})

describe('a search that sees only public channels', () => {
  it.each<[string, Step[], boolean]>([
    ['never counts for direct messages', [[MENTION], [TO_ME, undefined, PUBLIC], [FROM_ME]], false],
    ['nor for the own messages, which are among them', [[MENTION], [TO_ME], [FROM_ME, undefined, PUBLIC]], false],
    ['nor for mentions, which can be in a private channel', [[MENTION, undefined, PUBLIC], [TO_ME], [FROM_ME]], false],
    ['a refused one is made good by one that sees all', [[MENTION, 'not allowed', PUBLIC], [MENTION], [TO_ME], [FROM_ME]], true],
    ['one more of it beside the others does no harm', [[MENTION], [MENTION, 'x', PUBLIC], [TO_ME], [FROM_ME]], true]
  ])('%s', (_n, steps, read) => {
    expect(run(...steps).read).toBe(read)
  })

  it('is told by its name, and the one to name is one that sees all', () => {
    const others = ['mcp__plugin_slack_slack__search_messages', 'mcp__claude_ai_Slack__slack_read_thread']
    expect([PRIVATE, PUBLIC, ...others].map(seesDirectMessages)).toEqual([true, false, true, false])
    // Its own name, and not that of its server.
    expect(['mcp__public_slack__search_messages', 'mcp__private_slack__slack_search_public'].map(seesDirectMessages)).toEqual([true, false])
    expect(pickSlackSearch([others[1]!, PUBLIC, others[0]!, PRIVATE])).toBe(PRIVATE)
    expect(pickSlackSearch([PUBLIC, others[0]!])).toBe(others[0])
    expect(pickSlackSearch([PUBLIC])).toBe(PUBLIC)
    expect(pickSlackSearch(others.slice(1))).toBeUndefined()
  })

  it('of several that are allowed, one that Claude Code has shown comes first, the latest of them before the others', () => {
    const PLUGIN = 'mcp__plugin_slack_slack__slack_search_public_and_private'
    expect(pickSlackSearch([PRIVATE, PLUGIN])).toBe(PRIVATE)
    expect(pickSlackSearch([PRIVATE, PLUGIN], [PLUGIN])).toBe(PLUGIN)
    expect(pickSlackSearch([PLUGIN, PRIVATE], [PLUGIN, 'mcp__x__y', PRIVATE])).toBe(PRIVATE)
    // One that is there comes before one that says it sees all, and is not.
    expect(pickSlackSearch([PRIVATE, 'mcp__plugin_slack_slack__search_messages'], ['mcp__plugin_slack_slack__search_messages'])).toBe('mcp__plugin_slack_slack__search_messages')
    // Being there does not make it see more.
    expect(pickSlackSearch([PUBLIC, PRIVATE], [PUBLIC])).toBe(PRIVATE)
  })
})

describe('the one look back at the user\'s own direct messages', () => {
  it.each<[string, Step[], boolean]>([
    ['made as asked', [[HISTORY]], true],
    ['made in all channels, but from its own time', [[{ ...HISTORY, channel_types: undefined }]], true],
    ['failed', [[HISTORY, 'x']], false],
    ['failed on its second page', [[HISTORY], [{ ...HISTORY, cursor: 'p2' }, 'x']], false],
    ['not made', [[MENTION], [TO_ME], [FROM_ME]], false]
  ])('%s', (_n, steps, looked) => {
    expect(run(...steps).lookedBack).toBe(looked)
  })
  it('from its own time it is no search for the own messages of the window', () => {
    expect(run([MENTION], [TO_ME], [{ ...HISTORY, channel_types: undefined }]).read).toBe(false)
  })
})

describe('an older day: the first messages of the user after it, in each conversation that the check reports', () => {
  const DAY_END = AFTER + 86_400
  const [ONE, TWO] = ['D0123ABCD', 'D0999WXYZ']
  const answers = (id: string, over: Record<string, unknown> = {}) => search({ filters: `from:me in:<#${id}>`, channel_types: 'im', after: String(DAY_END), sort_dir: 'asc', ...over })
  const BASE: Step[] = [[MENTION], [TO_ME], [FROM_ME]]
  function day(steps: Step[], conversations: string[]) {
    const s = createSlackSearches({ after: AFTER, groups: [], users: [], answersAfter: DAY_END })
    steps.forEach(([input, error, tool = PRIVATE], i) => {
      s.called(String(i), tool, input)
      s.answered(String(i), error)
    })
    return { read: s.isComplete(conversations), reason: s.failure(), lookedBack: s.hasLookedBack() }
  }

  it.each<[string, Step[], string[], boolean]>([
    ['one for each', [...BASE, [answers(ONE)], [answers(TWO)]], [ONE, TWO], true],
    ['the name beside the id', [...BASE, [answers(ONE, { filters: `in:<#${ONE}|jane> from:<@U0123ABCD>` })]], [ONE], true],
    ['from the start of the day: its one page may hold only what is of the day itself', [...BASE, [answers(ONE, { after: String(AFTER) })]], [ONE], false],
    ['nobody to look for', BASE, [], true],
    ['none was made', BASE, [ONE], false],
    ['one of two', [...BASE, [answers(ONE)]], [ONE, TWO], false],
    ['one that failed', [...BASE, [answers(ONE), 'ratelimited'], [answers(TWO)]], [ONE, TWO], false],
    ['one that failed and was made again', [...BASE, [answers(ONE), 'ratelimited'], [answers(TWO)], [answers(ONE)]], [ONE, TWO], true],
    ['a later start misses the first ones', [...BASE, [answers(ONE, { after: String(DAY_END + 60) })]], [ONE], false],
    ['newest first is the wrong end of the page', [...BASE, [answers(ONE, { sort_dir: 'desc' })]], [ONE], false],
    ['without the order', [...BASE, [answers(ONE, { sort_dir: undefined })]], [ONE], false],
    ['by relevance', [...BASE, [answers(ONE, { sort: 'score' })]], [ONE], false],
    ['with a word in it', [...BASE, [answers(ONE, { keywords: ['yes'] })]], [ONE], false],
    ['one for all is not enough for two', [...BASE, [search({ filters: 'from:me', channel_types: 'im', after: String(DAY_END) })]], [ONE, TWO], false]
  ])('%s', (_n, steps, conversations, read) => {
    expect(day(steps, conversations).read).toBe(read)
  })

  it('with more than 15 one search for all of them is enough', () => {
    const many = Array.from({ length: 16 }, (_, i) => `D01234${String(i).padStart(3, '0')}`)
    const forAll: Step = [search({ filters: 'from:me', channel_types: 'im', after: String(DAY_END) })]
    expect(day([...BASE, forAll], many).read).toBe(true)
    expect(day([...BASE, forAll], many.slice(1)).read).toBe(false)
    expect(day(BASE, many).read).toBe(false)
    expect(day([...BASE, ...many.map((id): Step => [answers(id)])], many).read).toBe(true)
  })

  it('a search of one conversation is none of the others: neither for all that the user wrote, nor for direct messages, nor the look back', () => {
    const only = (filters: string) => search({ filters, after: String(AFTER) })
    expect(day([[MENTION], [TO_ME], [only(`from:me in:<#${ONE}>`)]], []).read).toBe(false)
    expect(day([[MENTION], [only(`to:me in:<#${ONE}>`)], [FROM_ME]], []).read).toBe(false)
    expect(day([[search({ keywords: ['<@U0123ABCD>'], filters: 'in:<#C0123ABCD>' })], [TO_ME], [FROM_ME]], []).read).toBe(false)
    expect(day([...BASE, [answers(ONE)]], [ONE]).lookedBack).toBe(false)
  })

  it('says why one of them failed', () => {
    expect(day([...BASE, [answers(ONE), 'channel_not_found']], [ONE]).reason).toBe('channel_not_found')
  })
})

describe('a failed or refused search that was repeated with success counts', () => {
  const rest: Step[] = [[TO_ME], [FROM_ME]]
  it.each<[string, Step[], boolean]>([
    ['repeated as it was', [[MENTION, 'timeout'], [MENTION], ...rest], true],
    ['with corrected parameters', [[{ ...MENTION, limit: 50 }, 'limit is at most 20'], [MENTION], ...rest], true],
    ['with the words moved to where they belong', [[WRONG_MENTION, 'bad filter'], [MENTION], ...rest], true],
    ['in another spelling', [[search({ filters: 'from:<@U0123ABCD>' }), 'x'], [MENTION], ...rest], true],
    ['the same page of a list', [[MENTION], ...rest, [{ ...FROM_ME, cursor: 'p2' }, 'x'], [{ ...FROM_ME, cursor: 'p2' }]], true],
    ['not repeated', [[MENTION], ...rest, [MENTION, 'timeout']], false],
    ['the success came before it', [[MENTION], [MENTION, 'timeout'], ...rest], false],
    ['another page', [[MENTION], ...rest, [{ ...FROM_ME, cursor: 'p2' }, 'x'], [FROM_ME]], false],
    ['a later page of a search that is needed', [[MENTION], [{ ...MENTION, cursor: 'p2' }, 'x'], ...rest], false],
    // Nothing of the window is lost with these.
    ['not needed: the look back', [[MENTION], [TO_ME], [HISTORY, 'x'], [FROM_ME]], true],
    ['not needed: one odd search more', [[MENTION], ...rest, [search({ keywords: ['deploy'] }), 'x']], true]
  ])('%s', (_n, steps, read) => {
    expect(run(...steps).read).toBe(read)
  })
})

describe('why a search failed', () => {
  it('is the reason of the last one that was not made good, as one short line', () => {
    expect(run([MENTION, 'first'], [MENTION], [TO_ME], [FROM_ME, 'rate\u200B limited,\n\ntry   later']).reason).toBe('rate limited, try later')
    expect(run([MENTION, 'x'.repeat(5000)]).reason!.length).toBeLessThanOrEqual(201)
  })
  it('is nothing when all is well, or when no reason was given', () => {
    expect(run([MENTION, 'first'], [MENTION], [TO_ME], [FROM_ME]).reason).toBeUndefined()
    expect(run([MENTION, ' ']).reason).toBeUndefined()
  })
})

describe('isSlackSearch', () => {
  it.each([
    ['mcp__claude_ai_Slack__slack_search_public_and_private', true],
    ['mcp__plugin_slack_slack__slack_search_public', true],
    ['mcp__claude_ai_Slack__slack_search_users', false],
    ['mcp__claude_ai_Slack__slack_search_channels', false],
    ['mcp__claude_ai_Slack__slack_search_emojis', false],
    ['mcp__claude_ai_Slack__slack_read_thread', false],
    ['mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql', false],
    ['mcp__plugin_tallyho_tallyho__add_to_inbox', false]
  ])('%s: %s', (tool, is) => {
    expect(isSlackSearch(tool)).toBe(is)
  })
})
