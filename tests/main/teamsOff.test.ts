// With Microsoft Teams off nothing changes for a check of Slack and Jira: what it is told, what it may use, what the guard answers and
// what the app takes from it are held here as they were before Teams was known at all. Written before any other change for Teams,
// and never changed for it. A hash that is another one means that a word is: those with Jira have changed once since, as its line asks for the
// parent of an issue.
import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { DEFAULT_WATCHER_TOOLS, defaultSettings, type SlackScope } from '@shared/settings'
import type { SlackRef, Ticket } from '@shared/ticket'
import { toolsFor } from '@shared/watcherTools'
import { createToolHandlers } from '../../src/main/ipc'
import { APP_TOOL, watcherSystemPrompt } from '../../src/main/claude/prompts'
import { createMcpServer, NO_PERMALINK, type Caller, type InboxItemInput, type ToolHandlers } from '../../src/main/server/mcpTools'
import type { TicketStore } from '../../src/main/store/ticketStore'
import { checkPrompt, jiraPrompt, lookBackFrom, readOnce, trackedThreads, withSiteLookup } from '../../src/main/watcher/checkPrompt'
import { createSlackGuard } from '../../src/main/watcher/slackGuard'

const NOW = Date.UTC(2026, 11, 25, 10, 20, 0)
const DAY = 24 * 60 * 60_000
const hash = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16)

const ALL = 'mcp__claude_ai_Slack__slack_search_public_and_private'
const PUBLIC = 'mcp__claude_ai_Slack__slack_search_public'
const THREAD = 'mcp__claude_ai_Slack__slack_read_thread'
const CHANNEL_READ = 'mcp__claude_ai_Slack__slack_read_channel'
const JIRA = 'mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'
const LOOKUP = 'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources'
const TEAMS = ['chat_message_search', 'teams_list_chats', 'teams_list_channel_messages', 'read_resource'].map((name) => `mcp__claude_ai_Microsoft_365__${name}`)

const ticketOf = (id: string, slack: SlackRef, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'slack', key: id, title: 'x', slack, createdAt: NOW - DAY, updatedAt: NOW - DAY, done: false, ...over })
const ts = (daysAgo: number): string => `${(NOW - daysAgo * DAY) / 1000}.000100`
const slackRef = (channelId: string, daysAgo: number, over: Partial<SlackRef> = {}): SlackRef => ({
  channel: '#x',
  channelId,
  author: 'Jane Doe',
  permalink: `https://x.slack.com/archives/${channelId}/p${ts(daysAgo).replace('.', '')}`,
  threadTs: ts(daysAgo),
  ...over
})

/** Tickets of Slack: read and not read, in a channel, in direct messages, and attached to one from Jira. */
const SLACK_TICKETS: Ticket[] = [
  ticketOf('slack-1', slackRef('C0123ABCD', 1, { messages: [{ ts: ts(1), author: 'Jane Doe', text: 'hello', mentionsMe: true }], readAt: NOW - DAY })),
  ticketOf('slack-2', slackRef('C0456EFGH', 2)),
  ticketOf('slack-3', slackRef('D0123ABCD', 1, { messages: [{ ts: ts(1), author: 'Jane Doe', text: 'hello' }], readAt: NOW - DAY })),
  { ...ticketOf('ABC-1', slackRef('C0789JKLM', 3)), source: 'jira', slack: undefined, linked: [slackRef('C0789JKLM', 3)] }
]

const ONE_TO_ONE = '19:11111111-1111-4111-8111-111111111111_22222222-2222-4222-8222-222222222222@unq.gbl.spaces'
const GROUP = '19:0123456789abcdef0123456789abcdef@thread.v2'
const CHANNEL = '19:fedcba9876543210fedcba9876543210@thread.tacv2'
const teamsUrl = (chat: string, message: number, query: string): string => `https://teams.microsoft.com/l/message/${encodeURIComponent(chat)}/${message}?${query}`
const inChat = 'context=%7B%22contextType%22%3A%22chat%22%7D'
const teamsRef = (channelId: string, daysAgo: number, query = inChat, over: object = {}): SlackRef => ({
  channel: 'Jane Doe',
  channelId,
  author: 'Jane Doe',
  permalink: teamsUrl(channelId, NOW - daysAgo * DAY, query),
  threadTs: `${(NOW - daysAgo * DAY) / 1000}.000000`,
  ...over
})
const teamsRefs = (over: object): SlackRef[] => [
  teamsRef(ONE_TO_ONE, 9, inChat, over),
  teamsRef(GROUP, 8, inChat, over),
  teamsRef(CHANNEL, 7, `createdTime=${NOW - 7 * DAY}&parentMessageId=${NOW - 7 * DAY}`, over)
]
/** Tickets of Teams that no check has read, from a time when it was on: older than those of Slack, so they would be looked back for. */
const TEAMS_TICKETS: Array<[string, Ticket[]]> = [
  ['that say so', teamsRefs({ app: 'teams' }).map((ref, i) => ticketOf(`teams-${i}`, ref))],
  ['that only their link shows', teamsRefs({ channelId: undefined }).map((ref, i) => ticketOf(`teams-${i}`, ref))],
  ['attached to one from Jira', [{ ...ticketOf('ABC-2', teamsRef(CHANNEL, 7)), source: 'jira', slack: undefined, linked: teamsRefs({ app: 'teams' }) }]]
]

const request = {
  now: NOW,
  since: NOW - 5 * DAY,
  until: NOW - 4 * DAY,
  teamHandles: ['S0123ABCD', 'support'],
  includeJira: true,
  jql: 'assignee = currentUser()',
  lookBack: 1_797_000_000,
  answersAfter: 1_797_654_400
}
const first = { now: NOW, since: null, teamHandles: [], includeJira: false, jql: 'x', tracked: [] }

describe('what a check of Slack and Jira is told', () => {
  const tracked = trackedThreads(SLACK_TICKETS)

  it.each<[string, () => string, string]>([
    ['"all", with everything there is to say', () => checkPrompt({ scope: 'all', ...request, tracked, searchTool: ALL }), '822c535cfbb706a3'],
    ['"all", the first one', () => checkPrompt({ scope: 'all', ...first }), '61b3682bc4f6b94a'],
    ['"public", with everything there is to say', () => checkPrompt({ scope: 'public', ...request, tracked, searchTool: PUBLIC }), '3052420bc8c967bb'],
    ['"public", the first one', () => checkPrompt({ scope: 'public', ...first }), '9b10fbcf3d5bd2e8'],
    ['"off", where only Jira is read', () => jiraPrompt({ now: NOW, jql: 'project = X' }), '2276dd1f45b7095b'],
    ['beside it, of Slack and Jira', () => watcherSystemPrompt(defaultSettings), '7d3d99710ddbfa27'],
    ['beside it, of Jira alone', () => watcherSystemPrompt(defaultSettings, { jira: true, slack: false }), '376e3400afaced4b']
  ])('%s: to the letter', (_name, said, is) => expect(hash(said())).toBe(is))

  it.each(TEAMS_TICKETS)('nothing of tickets from Teams %s, nor does it read more for them', (_name, teams) => {
    const withTeams = trackedThreads([...teams, ...SLACK_TICKETS])
    expect(tracked).toHaveLength(4)
    expect(withTeams).toEqual(tracked)
    const since = NOW - DAY
    expect(lookBackFrom(withTeams, NOW, since)).toBe(lookBackFrom(tracked, NOW, since))
    expect(readOnce(withTeams, false)).toEqual(readOnce(tracked, false))
  })
})

describe('which tools a check of Slack and Jira gets', () => {
  const ISSUE = 'mcp__claude_ai_Atlassian__getJiraIssue'
  const custom = ['mcp__chat__search_messages', 'mcp__team_connector__read_thread', 'mcp__claude_ai_Atlassian__search', LOOKUP, 'mcp__my_jira__search_issues']
  const lists: Array<[string, string[], string[]]> = [
    ['the default list', DEFAULT_WATCHER_TOOLS, []],
    ['the default list, with the tools of Teams shown', DEFAULT_WATCHER_TOOLS, [ALL, PUBLIC, THREAD, JIRA, ...TEAMS]],
    ['a longer list', [...DEFAULT_WATCHER_TOOLS, CHANNEL_READ, ISSUE, ...custom], [PUBLIC, LOOKUP, 'mcp__other__thing', ...TEAMS]]
  ]
  const usual = { all: { allowed: [ALL, THREAD, JIRA], refused: [], search: ALL }, public: { allowed: [PUBLIC, THREAD, JIRA], refused: [ALL], search: PUBLIC } }
  const EXPECTED: Record<SlackScope, unknown[]> = {
    all: [usual.all, usual.all, { allowed: [ALL, THREAD, JIRA, CHANNEL_READ, ...custom], refused: [ISSUE], search: ALL }],
    public: [usual.public, usual.public, { allowed: [PUBLIC, THREAD, JIRA, LOOKUP, 'mcp__my_jira__search_issues'], refused: [ALL, CHANNEL_READ, ISSUE, ...custom.slice(0, 3)], search: PUBLIC }],
    off: [
      { allowed: [JIRA], refused: [ALL, THREAD] },
      { allowed: [JIRA], refused: [ALL, THREAD, PUBLIC] },
      { allowed: [JIRA, LOOKUP, 'mcp__my_jira__search_issues'], refused: [ALL, THREAD, CHANNEL_READ, ISSUE, ...custom.slice(0, 3), PUBLIC] }
    ]
  }

  it.each(['all', 'public', 'off'] as const)('%s', (scope) => {
    expect(lists.map(([, list, known]) => toolsFor(scope, list, known))).toEqual(EXPECTED[scope])
  })
})

describe('what the guard of a check of Slack and Jira answers', () => {
  const found = JSON.stringify({ results: ['### Result 1 of 1', 'Channel: #some-channel (ID: C0123ABCD)', 'Text: ', '> hello'].join('\n') })
  const messages = { content_types: 'messages', include_context: false }
  const CALLS: Array<[string, string, unknown]> = [
    ['the search of all', ALL, { keywords: ['x'] }],
    ['the public search', PUBLIC, messages],
    ['the public search for files too', PUBLIC, {}],
    ['a thread that was found', THREAD, { channel_id: 'C0123ABCD', message_ts: '1700000000.000100' }],
    ['another thread', THREAD, { channel_id: 'C0PRIVATE1', message_ts: '1700000000.000100' }],
    ['a whole channel', CHANNEL_READ, { channel_id: 'C0123ABCD' }],
    ['Jira', JIRA, { jql: 'x', fields: ['summary'] }],
    ['Jira with all fields', JIRA, { jql: 'x' }],
    ['its sites', LOOKUP, {}],
    ['a report', APP_TOOL('add_to_inbox'), {}],
    ['the Jira list', APP_TOOL('sync_jira'), {}],
    ['a report of Teams', 'mcp__plugin_tallyho_tallyho__add_teams_message', {}],
    ['the search in Teams', TEAMS[0]!, { query: 'x' }],
    ['its chats', TEAMS[1]!, {}],
    ['the messages of a channel', TEAMS[2]!, { channelId: CHANNEL }],
    ['a chat', TEAMS[3]!, { uri: `teams:///chats/${ONE_TO_ONE}` }],
    ['a mail', TEAMS[3]!, { uri: 'mail:///messages/1' }],
    ['a shell', 'Bash', { command: 'ls' }]
  ]
  it.each<[SlackScope, string[]]>([
    ['all', ['the search of all', 'a thread that was found', 'another thread', 'Jira', 'its sites', 'a report', 'the Jira list']],
    ['public', ['the public search', 'a thread that was found', 'Jira', 'its sites', 'a report', 'the Jira list']],
    ['off', ['Jira', 'its sites', 'a report', 'the Jira list']]
  ])('%s', (scope, permitted) => {
    const { allowed } = toolsFor(scope, DEFAULT_WATCHER_TOOLS, [ALL, PUBLIC, THREAD, JIRA, ...TEAMS])
    const guard = createSlackGuard([...withSiteLookup(allowed), APP_TOOL('add_to_inbox'), APP_TOOL('sync_jira')], scope)
    guard.found([found])
    const says = CALLS.filter(([, tool_name, tool_input], i) => guard.permits({ hook_event_name: 'PreToolUse', tool_name, tool_input, tool_use_id: String(i) }))
    expect(says.map(([name]) => name)).toEqual(permitted)
    for (const [i, [, tool]] of CALLS.entries()) if (TEAMS.includes(tool)) expect(guard.said(String(i))).toBe('refused')
  })
})

/** The app's own tools as a caller is shown them. */
interface Offered {
  name: string
  description: string
  inputSchema: { properties: Record<string, unknown> }
}
/** What the tool's own text says of `affected`, `story`, `ways` and `ideas`: a conversation that is resumed reads only that. */
const OF_THE_CHANGE = ' If you changed code, list in affected the places it affects, and how you know, and tell in story what happens now that did not before. Give in ways the one taken and the other real ways, with why not, and in ideas what helps the user to understand the change. Never changed code: leave "affected", "story", "ways" and "ideas" out. Changed and undone: send "story" without scenes and the other three empty.'

async function offered(caller: Caller, hasNotes = false): Promise<Offered[]> {
  const never = async (): Promise<string> => ''
  const tools: ToolHandlers = { updateSummary: never, addToInbox: never, syncJira: never }
  const answers = new Map<unknown, (answer: { result?: { tools: Offered[] } }) => void>()
  const line = {
    start: async () => undefined,
    close: async () => undefined,
    send: async (message: object) => answers.get((message as { id?: unknown }).id)?.(message),
    onmessage: undefined as ((message: unknown) => void) | undefined
  }
  await createMcpServer(tools, caller, hasNotes).connect(line as Parameters<ReturnType<typeof createMcpServer>['connect']>[0])
  const ask = (id: number, method: string, params: object): Promise<{ result?: { tools: Offered[] } }> =>
    new Promise((resolve) => {
      answers.set(id, resolve)
      line.onmessage?.({ jsonrpc: '2.0', id, method, params })
    })
  await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })
  return (await ask(2, 'tools/list', {})).result!.tools
}

describe('the app itself', () => {
  it.each<[string, Caller]>([['a check', { sessionId: 'run' }], ['the session of a ticket', { sessionId: 's', ticketId: 'ABC-1' }]])('offers %s the same tools, in the same words', async (_name, caller) => {
    const tools = await offered(caller)
    expect(tools.map((t) => t.name)).toEqual(['update_summary', 'add_to_inbox', 'sync_jira'])
    // Without what update_summary says of `affected`, `story`, `ways` and `ideas` these are the words of the app before Teams, taken at 3ae536b.
    const { affected, story, ways, ideas, ...before } = tools[0]!.inputSchema.properties
    expect([affected, story, ways, ideas]).not.toContain(undefined)
    const summary = { ...tools[0]!, description: tools[0]!.description.replace(OF_THE_CHANGE, ''), inputSchema: { ...tools[0]!.inputSchema, properties: before } }
    expect(hash(JSON.stringify([summary, ...tools.slice(1)]))).toBe('6e37311da92411fd')
  })

  it.each([false, true])('says in update_summary itself what these four are for, with notes: %s', async (hasNotes) => {
    const [summary] = await offered({ sessionId: 's', ticketId: 'ABC-1' }, hasNotes)
    expect(summary?.description).toContain(OF_THE_CHANGE)
  })

  it('asks only the session of a ticket how its work stands, in the words of the tool itself: a conversation that is taken up again reads those too', async () => {
    const [withNotes] = await offered({ sessionId: 's', ticketId: 'ABC-1' }, true)
    expect(withNotes?.description).toContain('With the last update before your turn ends, send claims.')
    expect(withNotes?.inputSchema.properties['claims']).toMatchObject({ type: 'object', properties: { tests: { enum: ['passed', 'failed', 'not run'] }, committed: { enum: ['yes', 'no'] }, pushed: { enum: ['yes', 'no'] } } })
    const [without] = await offered({ sessionId: 'run' })
    expect(JSON.stringify(without)).not.toContain('claims')
  })

  it.each([
    ['a text alone', undefined],
    ['its messages', [{ ts: ts(0.5), author: 'Jane Doe', text: 'can you look?', mentionsMe: true }]]
  ])('takes no link to Teams from a check of Slack, for a report with %s', async (_name, messages) => {
    let tickets = [...TEAMS_TICKETS[0]![1], ...TEAMS_TICKETS[1]![1].map((t) => ({ ...t, id: `${t.id}-b`, key: `${t.key}-b` }))]
    const before = structuredClone(tickets)
    const store = {
      listAll: async () => tickets,
      get: async (id: string) => tickets.find((t) => t.id === id),
      add: async (t: Ticket) => ((tickets = [...tickets, t]), t),
      update: async (id: string, fn: (t: Ticket) => Ticket) => {
        tickets = tickets.map((t) => (t.id === id ? fn(t) : t))
        return tickets.find((t) => t.id === id)!
      }
    } as Partial<TicketStore> as TicketStore
    const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW })
    const item: InboxItemInput = { channel: '#some-channel', author: 'Jane Doe', permalink: teamsUrl(GROUP, NOW - DAY / 2, inChat), threadTs: '', text: 'can you look?', ...(messages && { messages }) }
    await expect(tools.addToInbox(item, { sessionId: 'run' })).rejects.toThrow(NO_PERMALINK)
    expect(tickets).toEqual(before)
    // Sent once more it is a report without a link, as any other: of a channel by that name.
    expect(await tools.addToInbox(item, { sessionId: 'run' })).toBe('Added to the inbox.')
    expect(tickets.slice(0, -1)).toEqual(before)
    expect(tickets.at(-1)!.slack).not.toHaveProperty('channelId')
    expect(tickets.at(-1)!.key).toBe('SLACK-1')
  })
})
