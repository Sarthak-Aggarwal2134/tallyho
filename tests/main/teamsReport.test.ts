// The report that somebody sends to a stranger after trying Teams. Whatever a check has seen, nothing of it that is anybody's may
// be in there: a marked word stands in every place of these conversations, also where no text belongs.
import { describe, expect, it, vi } from 'vitest'
import { NO_MENTION } from '../../src/main/server/mcpTools'
import { NOT_BROUGHT } from '../../src/main/watcher/teamsInbox'
import { createTeamsReport, type TeamsReport } from '../../src/main/watcher/teamsReport'
import type { TeamsRun } from '../../src/main/watcher/teamsRun'
import { TEAMS_REPORT } from '@shared/watcherTools'
import { CHANNEL, CHAT, GROUP, idOf, linkTo } from '../shared/teams'

const MARK = 'Zebrafink'
/** Names of people, teams and projects that are made of words such as fields have: only "?" may come of them. */
const LISTED = ['data_team', 'Page', 'joe_root', 'project_deleted', 'RootPage', 'team_message', 'Mark.Page', 'chat_id_team']
const SERVER = 'mcp__claude_ai_Microsoft_365__'
const ABOUT = { app: '1.2.0', claude: '2.1.355', system: 'macOS 26.1' }
const REQUEST = { since: null, timeoutMs: 1 }

type Line = Record<string, unknown>
const init = (over: Line = {}, server = SERVER): Line => ({
  type: 'system',
  subtype: 'init',
  tools: [...['chat_message_search', 'teams_list_chats', 'teams_list_channel_messages', 'read_resource', 'outlook_email_search', `get_${MARK}`].map((t) => server + t), `mcp__${MARK}_notes__search`, 'mcp__claude_ai_Slack__slack_search', TEAMS_REPORT],
  mcp_servers: [{ name: 'claude.ai Microsoft 365', status: 'connected' }, { name: `${MARK} notes`, status: MARK }],
  ...over
})
const use = (id: string, name: string, input: unknown): Line => ({ type: 'assistant', message: { content: [{ type: 'text', text: MARK }, { type: 'tool_use', id, name, input }] } })
const answer = (id: string, text: unknown, isError = false): Line => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: isError, content: [{ type: 'text', text: typeof text === 'string' ? text : JSON.stringify(text) }] }] } })
const result = (text = 'read: all'): Line => ({ type: 'result', subtype: 'success', is_error: false, result: `${MARK}\n${text}` })

/** A message with the mark in every field, in the names of fields too. */
const message = (chatId: string, n: number): Line => ({
  id: idOf(n),
  chatId,
  replyToId: idOf(1),
  from: { user: { displayName: MARK, email: `${MARK}@example.com`, id: '11111111-1111-4111-8111-111111111111' } },
  body: { content: `<p>${MARK}</p>`, contentType: MARK },
  subject: MARK,
  createdDateTime: '2026-12-25T10:20:30.000Z',
  webUrl: linkTo('channel', 2),
  bodyTruncated: true,
  importance: null,
  mentions: [{ id: 0, mentioned: { displayName: MARK } }],
  [MARK]: MARK,
  [MARK.toLowerCase()]: 1,
  [`${MARK} wrote to Tom Reed`]: 1,
  [`${MARK}@example.com`]: { [MARK]: MARK },
  [chatId]: { [idOf(3)]: MARK },
  '@odata.etag': MARK
})
const list = (of: unknown[], over: Line = {}): Line => ({ '@odata.count': 2, value: of, [CHAT]: 1, [idOf(4)]: 2, note: `${MARK} stopped early`, ...over })

let clock = 1_800_000_000_000
async function check(report: TeamsReport, lines: Array<Line | string>, run: Partial<TeamsRun> = {}, asked: Array<[id: string, tool: string, input: unknown, isPermitted: boolean]> = []): Promise<void> {
  const inner = vi.fn(async (): Promise<TeamsRun> => {
    for (const line of lines) {
      const isResult = JSON.stringify(line).includes('tool_result')
      clock += isResult ? 1200 : 10
      report.onLine(typeof line === 'string' ? line : JSON.stringify(line))
      const its = asked.find(([id]) => JSON.stringify(line).includes(`"id":"${id}"`))
      if (its) report.guarded(() => its[3])({ hook_event_name: 'PreToolUse', tool_name: its[1], tool_input: its[2], tool_use_id: its[0] })
    }
    return { id: 'r', startedAt: 1, outcome: 'part', message: `Teams answered: ${MARK} ${GROUP}`, reports: 1, ...run }
  })
  await report.watch({ run: inner }).run(REQUEST, new AbortController().signal)
}
const make = (): TeamsReport => createTeamsReport({ about: async () => ABOUT, now: () => clock })

const HOLDS_NOTHING = (text: string): void => {
  expect(text.toLowerCase()).not.toContain(MARK.toLowerCase())
  expect(text.toLowerCase()).not.toContain('zebra')
  expect(text).not.toMatch(/19:|@|https?:|example|Tom|Reed|2026|10:20|11111111/)
  expect(text).not.toMatch(/\d{5,}/)
}

const search = `${SERVER}chat_message_search`
const read = `${SERVER}read_resource`

/** A whole check, with every kind of call and answer. */
const everything: Parameters<typeof check>[1] = [
  init(),
  use('c1', search, { query: `from ${MARK}`, [MARK]: MARK, [`${MARK}Id`]: idOf(2), chatId: GROUP }),
  answer('c1', list([message(GROUP, 2), message(CHANNEL, 3)])),
  use('c2', read, { uri: `teams:///chats/${GROUP}/messages` }),
  answer('c2', { value: [message(GROUP, 1)] }),
  use('c3', read, { uri: `teams:///chats/${encodeURIComponent(CHAT)}/messages/${idOf(2)}/replies/${MARK}?${MARK}=${MARK}` }),
  answer('c3', `The app refused ${MARK}`, true),
  use('c4', `mcp__${MARK}__${MARK}`, { [MARK]: MARK }),
  answer('c4', MARK, true),
  use('c5', search, MARK),
  answer('c5', `${MARK} 429 Too many requests for ${MARK}@example.com in ${GROUP}`, true),
  use('c6', `${SERVER}teams_list_chats`, {}),
  answer('c6', `Here is what ${MARK} wrote:\n${MARK}: hello\n{"${MARK}":"${MARK}"}`),
  use('c7', TEAMS_REPORT, { kind: MARK, place: MARK, chatId: GROUP, messageId: idOf(2), author: MARK, text: MARK, messages: [{ id: idOf(2), author: MARK, text: MARK }], [MARK]: 1 }),
  answer('c7', `Reported ${MARK}. Left out ${idOf(3)}: no call of this check has brought it.`),
  use('c8', TEAMS_REPORT, { kind: 'channel' }),
  answer('c8', `${NOT_BROUGHT} ${MARK}`, true),
  use('c9', MARK, null),
  { type: MARK, [MARK]: MARK },
  `no JSON, ${MARK}`,
  result()
]
const asked: Parameters<typeof check>[3] = [
  ['c1', search, {}, true],
  ['c2', read, { uri: `teams:///chats/${GROUP}/messages` }, false],
  ['c3', read, { uri: `teams:///chats/${encodeURIComponent(CHAT)}/messages/${idOf(2)}/replies/${MARK}?${MARK}=${MARK}` }, false],
  ['c4', `mcp__${MARK}__${MARK}`, { [MARK]: MARK }, false]
]

describe('the test report', () => {
  it('holds no text, name, address, id or time from Teams, whatever a check has seen', async () => {
    const report = make()
    await check(report, everything, {}, asked)
    HOLDS_NOTHING(await report.text())
  })

  it('nor when the connector has the name of a company, or an error stands where a result belongs', async () => {
    const report = make()
    const own = `mcp__${MARK}_GmbH__`
    await check(report, [init({ mcp_servers: [{ name: `${MARK} GmbH`, status: MARK }] }, own), use('c1', `${own}chat_message_search`, {}), answer('c1', MARK), { type: 'result', subtype: MARK, is_error: true, result: `${MARK} usage limit reached`, errors: [MARK] }], { outcome: 'failed' })
    const text = await report.text()
    HOLDS_NOTHING(text)
    expect(text).toContain('another name than usual')
  })

  it('has the marks in no field that it takes apart, one at a time', async () => {
    // Each string of a message on its own, so that no mark is hidden behind the first thing that is left out.
    for (const field of ['id', 'chatId', 'kind', 'status', 'type', 'uri', 'webUrl', 'message', 'error', 'name', 'code']) {
      for (const value of [MARK, `teams:///chats/${MARK}/messages`, `teams:///${MARK}/${GROUP}`, `https://teams.microsoft.com/l/${MARK}/${GROUP}/1?${MARK}=1`, `https://${MARK}.example.com/a`, `19:${MARK}@thread.v2`, `19:abc@${MARK}`, `2026-12-25 ${MARK}`, '491701234567']) {
        const report = make()
        await check(report, [init(), use('c1', search, { [field]: value }), answer('c1', { [field]: value, value: [{ [field]: value }] }), use('c2', read, { [field]: value }), answer('c2', JSON.stringify({ [field]: value }), true)], {}, [['c2', read, { [field]: value }, false]])
        HOLDS_NOTHING(await report.text())
      }
    }
  })

  it.each(LISTED)('nor a name that is made of words of the app: %s', async (name) => {
    const report = make()
    const own = `mcp__${name}__`
    await check(
      report,
      [
        init({ tools: [`${SERVER}chat_message_search`, SERVER + name, `${own}search`], mcp_servers: [{ name, status: name }] }),
        use('c1', search, { [name]: name, uri: `teams:///chats/${name}/messages?${name}=${name}&id=1` }),
        answer('c1', { [name]: { [name]: name }, value: [{ [name]: 1, webUrl: `https://teams.microsoft.com/l/${name}/1?${name}=1&chatId=2`, body: `see teams:///${name}?${name}=1` }] }),
        use('c2', SERVER + name, { [name]: 1 }),
        answer('c2', `${name} failed`, true),
        use('c3', `${own}${name}`, {}),
        use('c4', name, {}),
        use('c5', TEAMS_REPORT, { [name]: name, kind: name }),
        answer('c5', name, true),
        result(name)
      ],
      { why: name as never, message: name },
      [['c2', SERVER + name, { [name]: 1 }, false]]
    )
    const text = await report.text()
    for (const word of [name, ...name.split(/[._]/).filter((w) => ['data', 'Page', 'joe', 'root', 'project', 'deleted', 'Mark'].includes(w))]) expect(text).not.toMatch(new RegExp(`\\b${word}\\b`))
    expect(text).not.toMatch(/\?[A-Za-z]|[A-Za-z]\?/)
    HOLDS_NOTHING(text)
  })

  it('says of an address that it asks for something, and never for what', async () => {
    const report = make()
    await check(report, [init(), use('c1', search, { uri: `teams:///chats/${GROUP}/messages?chatId=1&top=5` })])
    const text = await report.text()
    expect(text).toContain('teams:///chats/{group chat}/messages with a query')
    expect(text).not.toMatch(/top|chatId/)
  })

  it('says what helps: versions, tools, and for each call how it went, how long it took and which fields came back', async () => {
    const report = make()
    await check(report, everything, {}, asked)
    const text = await report.text()
    for (const words of [
      'Tallyho 1.2.0',
      'Claude Code 2.1.355',
      'macOS 26.1',
      'chat_message_search, teams_list_chats, teams_list_channel_messages, read_resource, outlook_email_search',
      'the usual name',
      '1. chat_message_search: worked, 1.2 s',
      'bodyTruncated',
      'value[].replyToId (13 digits)',
      'value[].chatId (id of a group chat, id of a channel)',
      'value[].from.user.displayName (text)',
      'value[].createdDateTime (a time)',
      'odata.count (number)',
      '2. read_resource: refused by the app',
      'a chat that no list or search had shown before',
      'teams:///chats/{group chat}/messages',
      'teams:///chats/{chat, encoded}/messages/{message}/replies/{?}',
      'too many requests',
      'text that is no JSON',
      'ids that no call had brought',
      'The last line said that all was read: yes'
    ])
      expect(text).toContain(words)
    // What the app does not know is counted, not named.
    expect(text).toMatch(/names? the app does not know/)
    expect(text).toMatch(/It holds no text, name, address, id or time/)
  })

  it('says why a report was not taken in words of its own', async () => {
    const report = make()
    await check(report, [init(), use('c1', TEAMS_REPORT, { kind: 'group' }), answer('c1', NO_MENTION, true), use('c2', TEAMS_REPORT, {}), answer('c2', `Input validation error: ${MARK}`, true)])
    const text = await report.text()
    expect(text).toContain('nobody mentions the user')
    expect(text).toContain('the input was not taken')
    HOLDS_NOTHING(text)
  })

  it.each<[TeamsRun['outcome'], RegExp]>([
    ['read', /all of it was read/],
    ['part', /something was missing/],
    ['too-much', /too much for one check/],
    ['failed', /it failed/],
    ['not-there', /no Teams to read/],
    ['unguarded', /past the app/],
    ['cancelled', /stopped by the app/]
  ])('names the end "%s"', async (outcome, words) => {
    const report = make()
    await check(report, [], { outcome })
    expect(await report.text()).toMatch(words)
  })

  it('says why a check was not read in full by a fixed code of the app, and never by what the connector gave as a reason', async () => {
    const report = make()
    await check(report, [], { why: 'id-of-another-kind', message: `Teams answered: ${MARK}` })
    await check(report, [], { why: 'connector-error', message: `Teams answered: ${MARK} data_team` })
    await check(report, [], { why: MARK as never })
    const text = await report.text()
    expect(text).toContain('Why, by the code of the app: id-of-another-kind')
    expect(text).toContain('Why, by the code of the app: connector-error')
    expect(text.match(/Why, by/g)).toHaveLength(2)
    expect(text).not.toContain('data_team')
    HOLDS_NOTHING(text)
  })

  it('shows a call that never came back, a connector that is signed out, and one that was replaced', async () => {
    const report = make()
    await check(report, [init({ tools: [`${SERVER}authenticate`], mcp_servers: [{ name: 'claude.ai Microsoft 365', status: 'needs-auth' }] }), init(), use('c1', search, {})])
    const text = await report.text()
    expect(text).toContain('1. chat_message_search: no answer')
    expect(text).toContain('Claude Code was started 2 times')
    const signedOut = make()
    await check(signedOut, [init({ tools: [`${SERVER}authenticate`], mcp_servers: [{ name: 'claude.ai Microsoft 365', status: 'needs-auth' }] })], { outcome: 'not-there' })
    expect(await signedOut.text()).toContain('needs-auth')
  })

  it('keeps the last five checks, the latest first, and stays short whatever a check does', async () => {
    const report = make()
    expect(await report.text()).toContain('No check of Teams has run since the app was started')
    for (let i = 0; i < 7; i++) await check(report, [init(), ...Array.from({ length: i }, (_, n) => use(`c${n}`, search, {}))])
    const text = await report.text()
    expect(text.match(/^Check /gm)).toHaveLength(5)
    expect(text.indexOf('6. chat_message_search')).toBeLessThan(text.lastIndexOf('Check '))
    const many = make()
    await check(many, [init(), ...Array.from({ length: 500 }, (_, n) => [use(`c${n}`, search, {}), answer(`c${n}`, { value: [Object.fromEntries(['id', 'uri', 'url', 'link', 'body', 'text'].flatMap((a) => ['type', 'date', 'name', 'count'].map((b) => [`${a}_${b}`, 1])))] })]).flat()])
    expect((await many.text()).length).toBeLessThan(60_000)
    expect(await many.text()).toMatch(/and 440 more calls/)
  })

  it('never disturbs a check: neither its lines nor its questions can make it fail', async () => {
    const report = createTeamsReport({ about: async () => Promise.reject(new Error(MARK)), now: () => { throw new Error('x') } })
    expect(() => report.onLine(JSON.stringify(init()))).not.toThrow()
    const permits = vi.fn((body: unknown) => body === 'yes')
    const guarded = report.guarded(permits)
    expect([guarded('yes'), guarded('no'), guarded(undefined)]).toEqual([true, false, false])
    expect(permits).toHaveBeenCalledTimes(3)
    const run: TeamsRun = { id: 'r', startedAt: 1, outcome: 'read', reports: 0 }
    expect(await report.watch({ run: async () => run }).run(REQUEST, new AbortController().signal)).toBe(run)
    HOLDS_NOTHING(await report.text())
  })
})
