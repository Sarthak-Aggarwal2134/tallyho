// What a tool does, judged by its name: connectors have other names on other Macs, so the default list says too little. And which
// tools a check may use, by what the user has allowed it to read of Slack (`slackScope`): the one place that decides it.
import { OLD_TOOL_PREFIX } from './oldNames'
import { DEFAULT_WATCHER_TOOLS, type SlackScope } from './settings'

/** How much of Slack each answer lets a check read. */
const REACH: Record<SlackScope, number> = { off: 0, public: 1, all: 2 }
export const allowsLess = (a: SlackScope, than: SlackScope): boolean => REACH[a] < REACH[than]

/** The app's own tools, as Claude Code names them. */
export const APP_TOOL_PREFIX = 'mcp__plugin_tallyho_tallyho__'
/** Also by its old name, which saved logs and lists have. It says whose a tool is, and allows nothing. */
export const isAppTool = (tool: string): boolean => tool.startsWith(APP_TOOL_PREFIX) || tool.startsWith(OLD_TOOL_PREFIX)

const READ_WORDS = new Set(['search', 'get', 'read', 'list', 'fetch', 'find', 'query'])
/** A name with any of these is never treated as reading, whatever else it says. */
const WRITE_WORDS = new Set([
  'send', 'post', 'edit', 'delete', 'create', 'update', 'add', 'remove', 'write', 'set', 'put', 'patch', 'transition',
  'schedule', 'upload', 'react', 'share', 'move', 'archive', 'invite', 'reply', 'publish', 'draft', 'comment', 'assign',
  // It does whatever operation it is given: `executeRead` of the new Jira connector reads all that the user can see.
  'execute'
])

/**
 * A tool reads when its name says so (I6): search, get, read, list, fetch, find or query, and no write word. Judged by
 * the name's shape, not by the default list, so a read tool under another connector name is still a read tool.
 */
export function isReadToolName(name: string): boolean {
  const tool = name.split('__').pop() ?? name
  const words = tool.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
  return words.some((w) => READ_WORDS.has(w)) && !words.some((w) => WRITE_WORDS.has(w))
}

/** In the names of a connector's tools, and in the name of its server. */
export const CONNECTOR = { slack: /slack/i, jira: /atlassian|jira/i }
export type Connector = keyof typeof CONNECTOR
export const isToolOf = (c: Connector, tool: string): boolean => tool.startsWith('mcp__') && !isAppTool(tool) && CONNECTOR[c].test(tool)

/** What a tool is called by its server: a server may have any name, and Slack's own two searches are told apart by theirs. */
const nameOf = (tool: string): string => tool.slice(tool.lastIndexOf('__') + 2)
/** A search for messages: one for people, channels or emojis says nothing of what was written. */
export const isSlackSearch = (tool: string): boolean => isToolOf('slack', tool) && isReadToolName(tool) && /search/i.test(nameOf(tool)) && !/(user|channel|emoji)s?$/i.test(tool)
/** Whether a Slack search sees direct messages and private channels, for a check that is to read them: one that says it is public does not. */
export const seesDirectMessages = (tool: string): boolean => isSlackSearch(tool) && (/private/i.test(nameOf(tool)) || !/public/i.test(nameOf(tool)))
export const isThreadRead = (tool: string): boolean => isToolOf('slack', tool) && isReadToolName(tool) && /thread/i.test(tool)
/**
 * For a check that is to read public channels alone nothing is taken on trust: of Slack's own two tools it is known what they read,
 * and of whatever another connector calls "public" it is not.
 */
export const isPublicSearch = (tool: string): boolean => isToolOf('slack', tool) && nameOf(tool) === 'slack_search_public'
/** Says who somebody is, and without an input who the user is. */
export const isProfile = (tool: string): boolean => nameOf(tool) === 'slack_read_user_profile'
export const isKnownThreadRead = (tool: string): boolean => isToolOf('slack', tool) && nameOf(tool) === 'slack_read_thread'
export const JIRA_SEARCH = /__searchJiraIssuesUsingJql$/
export const isJiraSearch = (tool: string): boolean => JIRA_SEARCH.test(tool)
/** What a search in all of Jira asks of an issue (searchCall.ts): the rest of an issue somebody wrote. */
export const JIRA_HIT_FIELDS = ['summary', 'status', 'priority', 'created', 'updated'] as const
/** What a check asks of an issue, and all that the guard lets it ask: `parent` is its epic, or the task above a subtask. */
export const JIRA_FIELDS = [...JIRA_HIT_FIELDS, 'parent'] as const
/** The new Jira connector leaves the parent out of its short view, which is the one it takes by itself. `full` would bring more. */
export const JIRA_VIEW = 'evidence'
/**
 * It reads an issue whole, with its description and its comments, and the search has all that a check needs. So no check has it, also
 * when the user's own list does. A run that reads a Jira status has it, with that one field (moveGuard.ts).
 */
export const readsWholeIssue = (tool: string): boolean => nameOf(tool) === 'getJiraIssue'
/**
 * It reads anything in Jira, Confluence and more, by the name of an operation. No check has it either; a run that reads the moves of an
 * issue has it for that one operation (moveGuard.ts).
 */
const readsEverything = (tool: string): boolean => nameOf(tool) === 'executeRead'
/** Of Jira alone: Atlassian's connector also has a search over everything, and a connector may be one for Slack too. */
const isOnlyJira = (tool: string): boolean => isToolOf('jira', tool) && !CONNECTOR.slack.test(tool) && (/jira/i.test(tool) || nameOf(tool) === 'getAccessibleAtlassianResources')

/**
 * The search to name when there are several: never one that sees only public channels, if there is another; then one that Claude
 * Code has shown, the latest first, for a connector that was renamed is allowed still, and gone; then one that says it sees all.
 * `seen`: the tools it has shown, the latest at the end.
 */
export function pickSlackSearch(tools: readonly string[], seen: readonly string[] = []): string | undefined {
  const searches = tools.filter(isSlackSearch)
  const all = searches.filter(seesDirectMessages)
  const rank = (t: string): number => (seen.includes(t) ? 2 : 0) + (/private/i.test(t) ? 1 : 0)
  return [...all].sort((a, b) => rank(b) - rank(a) || seen.indexOf(b) - seen.indexOf(a))[0] ?? searches[0]
}

/** How all the tools of its server begin. */
export const serverOf = (tool: string): string => tool.slice(0, -nameOf(tool).length)
/** Slack's own two searches go together: whoever allowed the one that sees everything has a connector with the other. */
const BOTH = /__slack_search_public_and_private$/

export interface ScopedTools {
  allowed: string[]
  /**
   * To be named as not allowed: such a refusal goes before the user's own allow rules (Claude Code docs, permissions), and before
   * any call. The names that nobody knows yet are the guard's to refuse (slackGuard.ts).
   */
  refused: string[]
  /** The Slack search to name in the prompt. */
  search?: string
}

/**
 * Slack's connector says of its two searches: "`slack_search_public` does NOT generally require user consent for use, whereas you
 * should request and wait for user consent to use `slack_search_public_and_private`". So the second one is for `all` alone, which is
 * the user's own answer to the app's question; a check of public channels claims no consent and needs none.
 *
 * What a check may use, of the tools in the settings. `known`: the tools that Claude Code has shown so far, the latest at the end. */
export function toolsFor(scope: SlackScope, list: readonly string[], known: readonly string[] = []): ScopedTools {
  const tools = list.filter((t) => !readsWholeIssue(t) && !readsEverything(t))
  // Claude Code leaves out what is named as refused, and the app knows the new Jira connector by a check that was shown this tool.
  const isUnseen = (t: string): boolean => readsEverything(t) && !known.includes(t)
  if (scope === 'all') {
    const search = pickSlackSearch(tools, known)
    return { allowed: tools, refused: list.filter((t) => !tools.includes(t) && !isUnseen(t)), ...(search !== undefined && { search }) }
  }
  const servers = new Set(tools.filter((t) => isToolOf('slack', t)).map(serverOf))
  const searches =
    scope === 'off'
      ? []
      : [
          ...new Set([
            ...tools.filter(isPublicSearch),
            ...tools.filter((t) => BOTH.test(t)).map((t) => t.replace(BOTH, '__slack_search_public')),
            ...known.filter((t) => isPublicSearch(t) && servers.has(serverOf(t)))
          ])
        ].sort((a, b) => known.indexOf(b) - known.indexOf(a))
  // Of a thread the guard knows whether it is one of a public channel. What else the list has may read anything, also a chat
  // connector that does not say so in its name.
  const allowed = [...searches, ...tools.filter((t) => isOnlyJira(t) || (scope === 'public' && isKnownThreadRead(t)))]
  const slacks = [...DEFAULT_WATCHER_TOOLS, ...known].filter((t) => isToolOf('slack', t))
  const refused = [...new Set([...list, ...slacks])].filter((t) => !allowed.includes(t) && !isAppTool(t) && !isUnseen(t))
  return { allowed, refused, ...(searches[0] !== undefined && { search: searches[0] }) }
}

/** With "only public channels": the connector was seen, and no search of it is known to see only these. */
export const hasNoPublicSearch = (tools: readonly string[], known: readonly string[]): boolean =>
  known.some((t) => isSlackSearch(t) && tools.some((x) => isToolOf('slack', x) && serverOf(x) === serverOf(t))) &&
  !toolsFor('public', tools, known).allowed.some((t) => isPublicSearch(t) && known.includes(t))

/**
 * Microsoft Teams, for a check of its own (teamsCheck.ts): nothing above knows of it. These four are all that such a check uses, by
 * the names in Claude's documentation. The same connector also has mail, files, the calendar, and tools that write.
 */
export const teamsTools = (server: string) => ({
  search: `${server}chat_message_search`,
  chats: `${server}teams_list_chats`,
  channel: `${server}teams_list_channel_messages`,
  read: `${server}read_resource`
})
/** What a check reports with: the app's own tool. */
export const TEAMS_REPORT = `${APP_TOOL_PREFIX}add_teams_message`
/** Refused by name as well, as a second lock. That is not all that writes: only the guard refuses what nobody has heard of. */
export const TEAMS_WRITING = ['teams_send_chat_message', 'teams_send_channel_message', 'teams_reply_channel_message', 'teams_create_chat'] as const
/** Of its tools this one says whose server it is: another one may have a `read_resource` too. */
export const isTeamsSearch = (tool: string): boolean => tool.startsWith('mcp__') && nameOf(tool) === 'chat_message_search'
const MICROSOFT = 'mcp__claude_ai_Microsoft_365__'

/**
 * How the tools of the user's Microsoft connector begin. It may have any name, so it is found among the tools that Claude Code has
 * shown (`known`, the latest at the end): the server with the most of the four, and of those the latest.
 */
export function teamsServer(known: readonly string[]): string {
  const has = (server: string): number => Object.values(teamsTools(server)).filter((t) => known.includes(t)).length
  const servers = known.filter(isTeamsSearch).map(serverOf).reverse()
  return servers.sort((a, b) => has(b) - has(a))[0] ?? MICROSOFT
}
