import { McpServer } from '@modelcontextprotocol/server'
import * as z from 'zod'
import { CODE_ASKS, type CodeAsk } from '@shared/codeTool'
import type { JiraStatusCategory } from '@shared/jiraMoves'
import { MESSAGE_TS_PATTERN, type TeamsKind } from '@shared/slackLink'
import { MAX_MESSAGE_CHARS, MAX_MESSAGES } from '@shared/slackThread'
import { NO_CHANGE_WORDS, summaryAndNotesInputSchema, summaryInputSchema, type SummaryInput } from '@shared/summary'
import { clip, shorten } from '@shared/text'
import type { JiraParent, SlackMessage } from '@shared/ticket'

export interface InboxItemInput {
  channel: string
  author: string
  permalink: string
  threadTs: string
  text: string
  /** The thread's messages, oldest first. Without them the report is about the one message its link points to. */
  messages?: SlackMessage[]
  /** Set by the app, never by the model (the schema has no such field): what `byApp` says of a message, of the linked one. */
  byApp?: string | false
}

/** A message as a check of Microsoft Teams reports it. */
export interface TeamsMessageInput {
  /** Teams' own: when it was sent, in milliseconds. */
  id: string
  author: string
  text: string
  mine?: boolean
  mentionsMe?: boolean
  /** Teams gave only the beginning of its text. */
  cut?: boolean
}

/** A chat, or a thread of a channel, as a check of Microsoft Teams reports it (watcher/teamsInbox.ts). */
export interface TeamsReportInput {
  kind: TeamsKind
  /** What the chat or the channel is called: a label. */
  place: string
  chatId: string
  /** The first message of a thread in a channel. */
  threadId?: string
  /** The message that `author` and `text` are of. */
  messageId: string
  link?: string
  author: string
  text: string
  messages: TeamsMessageInput[]
}

export type { JiraStatusCategory }

export interface JiraSyncInput {
  tickets: Array<{
    key: string
    title: string
    status: string
    /** Jira's status category. A ticket is marked done only when this is 'done'. */
    statusCategory?: JiraStatusCategory
    priority?: string
    url: string
    /** Set by the app, never by the model (the schema has no such field): the address may be wrong, so a saved one stays. */
    urlIsGuess?: true
    /** Set by the app too, from Jira's own answer: what is right above the issue, or null for nothing. Without it nobody knows. */
    parent?: JiraParent | null
    updated: string
    /** When the issue was created: an ISO date with its time zone. */
    created?: string
    /** When it was last assigned to the user. Only the direct connection knows this: sync_jira does not take it. */
    assigned?: string
  }>
  /** False when the list may be partial (a failed or truncated search): nothing is marked missing then. */
  complete?: boolean
}

/**
 * Who a request's token speaks for (I3): one ticket's Claude Code process, in whichever conversation it is now (`ticketId`
 * set, `sessionId` the current one), or one watcher run (`sessionId` only, R21).
 */
export interface Caller {
  sessionId: string
  ticketId?: string
  /** It has the tool `code`, for this folder. */
  code?: CodeOf
}

/** Whose code a process may ask about: said when its token is made, and never by a question. `repo`: what the folder is a worktree of. */
export interface CodeOf {
  folder: string
  repo: string
}

export interface ToolHandlers {
  /** The tool `code`. Never rejects. Absent: nobody has it. */
  askCode?(of: CodeOf, ask: CodeAsk): Promise<string>
  /** Only a ticket's own process may write that ticket's summary, and its test plan. */
  updateSummary(caller: Caller, input: SummaryInput): Promise<string>
  /** Whether the user lets Claude write a test plan and its findings. Absent: no. */
  wantsNotes?(): Promise<boolean>
  /** Only a watcher run may report. */
  addToInbox(input: InboxItemInput, caller: Caller): Promise<string>
  syncJira(input: JiraSyncInput, caller: Caller): Promise<string>
  /** Whether the caller is a check of Microsoft Teams: such a one is offered `add_teams_message` and nothing else, and nobody else is. */
  isTeamsCheck?(caller: Caller): boolean
  addTeamsMessage?(input: TeamsReportInput, caller: Caller): Promise<string>
}

/**
 * What the first report of a run without a usable link is answered with. The link says which thread a message is in; a search
 * result always has one. The runner knows by these words that a report was sent back and did not fail.
 */
export const NO_PERMALINK = 'This report has no usable permalink. Copy the Permalink of the search result and report it again.'

/** What the first report of a channel thread is answered with in which nothing mentions the user, and the second one, which is no error. */
export const NO_MENTION = 'No message of this thread mentions the user. Report only threads in which one does, with mentionsMe on it.'
export const LEFT_OUT = 'Left out: no message of this thread mentions the user.'
/** And these two at once: there is nothing to correct in them. */
export const APPS_ALONE = 'Left out: only an app wrote it.'
export const THANKS_ALONE = 'Left out: it says nothing but thanks.'
export const NOT_WANTED = 'Left out: the user does not want messages of this conversation.'

/** Over-long input is cut, not refused: one long message must not keep a whole thread from the inbox. */
const text = (max: number) => z.string().transform((s) => clip(s, max))
/** The words of a message say with a "…" that they were cut: an address or a Jira key at their end is not whole. */
const words = (max: number) => z.string().transform((s) => shorten(s, max))
const MAX_REPORTED_MESSAGES = 200
/** One that cannot be read is left out: the rest of its thread must not be refused for it. */
const reported = <S extends z.ZodType>(message: S) =>
  z.array(message.nullable().catch(null)).transform((all) => {
    const list = all.filter((m) => m !== null)
    return list.length > MAX_REPORTED_MESSAGES ? [...list.slice(0, 1), ...list.slice(1 - MAX_REPORTED_MESSAGES)] : list
  })

/** Without text, as for a file, or without an author, a message still says whether the thread was answered. */
const slackMessageSchema = z.object({
  ts: z.string().describe("Slack's timestamp of the message, such as 1700000000.000100"),
  author: text(200).catch('').describe('Who wrote it'),
  text: words(MAX_MESSAGE_CHARS).catch('').describe('Its text, as Slack gives it'),
  mine: z.boolean().optional().catch(undefined).describe("true for the user's own message"),
  mentionsMe: z.boolean().optional().catch(undefined).describe('true when it mentions the user or a team handle'),
  threadTs: z
    .string()
    .regex(MESSAGE_TS_PATTERN)
    .optional()
    .catch(undefined)
    .describe("For a reply inside a thread, also in a direct message: the ts of the thread's first message, as in the thread_ts of its link. Left out for a message outside a thread.")
})

const inboxItemSchema = z.object({
  channel: text(200).describe("The channel's name. For a direct message the other person's name as the search result shows it, for a group conversation the names. Never an id."),
  author: text(200).describe('Message author'),
  permalink: text(2000).describe('The Permalink of the search result, copied as it is'),
  // Only a report without a link needs it: one that leaves it out must not come back as an error.
  threadTs: text(100).default('').catch('').describe('The ts of the first message of the thread; empty outside a thread'),
  text: words(4000).describe('Message text'),
  messages: reported(slackMessageSchema)
    .optional()
    .describe(
      `The messages of the thread or conversation, oldest first, at most ${MAX_MESSAGES}: mine for the user's own, mentionsMe when it mentions the user or a team handle. Of a longer thread the first, the user's latest, the latest that mentions the user, and the latest of the rest.`
    )
})

/** A report that the app makes itself, held to the same measures. */
export const asReported = (item: InboxItemInput): InboxItemInput => inboxItemSchema.parse(item) as InboxItemInput

/** Thirteen digits look like a number, and a model writes them so now and then. */
export const idAsText = (v: unknown): unknown => (typeof v === 'number' ? String(v) : v)

const teamsMessageSchema = z.object({
  id: z.preprocess(idAsText, text(200)).describe("Teams' id of the message, 13 digits"),
  author: text(200).catch('').describe('Who wrote it'),
  text: words(MAX_MESSAGE_CHARS).catch('').describe('Its text, as Teams gives it, without HTML tags'),
  mine: z.boolean().optional().catch(undefined).describe("true for the user's own message"),
  mentionsMe: z.boolean().optional().catch(undefined).describe('true when it mentions the user'),
  cut: z.boolean().optional().catch(undefined).describe('true when Teams gave only the beginning of its text')
})

const teamsReportSchema = z.object({
  kind: z.enum(['chat', 'group', 'channel']).describe('chat: with one person. group: a chat of several people. channel: a thread in a channel of a team.'),
  place: text(200).describe("The channel's or the group chat's name; for a chat with one person, that person's name. Never an id."),
  chatId: text(200).describe('The id of the chat or the channel, such as 19:...@thread.v2, as the Teams tools give it'),
  threadId: text(200).optional().describe("In a channel the id of the thread's first message, also when the report is about that one. Left out in a chat."),
  messageId: text(200).describe('The id of the message that this report is about: the latest that mentions the user, or in a chat with one person the latest that is not theirs'),
  link: text(2000).optional().catch(undefined).describe('The link of that message, if the Teams tools gave one, copied as it is'),
  author: text(200).describe('Who wrote that message'),
  text: words(4000).describe('Its text'),
  messages: reported(teamsMessageSchema)
    .default([])
    .describe(`The messages of the chat or the thread, oldest first, at most ${MAX_MESSAGES}, with the user's own. Of a longer one the first, the user's latest, the latest that mentions the user, and the latest of the rest.`)
})

const jiraSyncSchema = z.object({
  tickets: z.array(
    z.object({
      key: z.string(),
      title: z.string(),
      status: z.string(),
      statusCategory: z.enum(['todo', 'in-progress', 'done']).optional().describe("Jira's status category of the status"),
      priority: z.string().optional(),
      // The new Jira connector gives none, and one ticket without it must not cost the whole list (jiraFound.ts finds it).
      url: z.string().catch(''),
      updated: z.string(),
      created: z.string().optional().catch(undefined).describe("When the issue was created: Jira's own value, with its time zone")
    })
  ),
  complete: z.boolean().optional().describe('False if the search may have returned only part of the list')
})

function textResult(text: string) {
  return { content: [{ type: 'text' as const, text }] }
}

function errorResult(err: unknown) {
  return { isError: true, content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }] }
}

const SUMMARY_TOOL =
  `Update this ticket's dashboard summary: why it was needed, what changed, side effects, architecture, impact. Call after each meaningful step and before finishing. If you changed code, list in affected the places it affects, and how you know, and tell in story what happens now that did not before. Give in ways the one taken and the other real ways, with why not, and in ideas what helps the user to understand the change. ${NO_CHANGE_WORDS}`
/** Here and not in the prompt, so that a conversation that is resumed reads it too. */
const NOTES_TOOL = `${SUMMARY_TOOL} The first call needs all five; after that, leave out each field that has not changed. With findings you say what you found out when you looked into something: only what you have seen for yourself is confirmed. With testPlan you say how the ticket gets tested. The dashboard shows a step as passed only when it sees that very command run: alone or joined with && to checks that run no tests, without a pipe, a redirect or "|| true", in the foreground, in this ticket's folder, and on the code as it is now. A script of package.json counts only when it is such a line itself. So run each test command by itself, exactly as it stands in the plan. With the last update before your turn ends, send claims.`

/**
 * These words are in every step of every session that has the tool: `tests/main/codeTool/tool.test.ts` counts them. They stand here and not only in
 * the prompt, as a conversation that is resumed keeps its old prompt and reads these all the same.
 */
const CODE_TOOL_WORDS =
  "Index of this repository's code as it is now. Ask it before you search or open files to learn where something is defined or who uses it: one answer replaces many searches. find: a definition with its code. users: who uses it. uses: what it uses. Both show the lines. path: how name reaches to. outline: what a file or folder defines. Not for words in texts, file names or what is not code: search for those. Code that changes other code while it runs is not seen."

const codeSchema = z.object({
  ask: z.enum(CODE_ASKS),
  name: z.string().describe('load, Store.load, a path, or a place: src/a.ts:120'),
  to: z.string().optional().describe('Other end of a path'),
  in: z.string().optional().describe('Only in this folder')
})

/** Claude Code shows it from the start and not behind its tool search by the mark in `_meta` (its MCP page, "Mark a tool to load upfront"). */
function registerCode(server: McpServer, askCode: NonNullable<ToolHandlers['askCode']>, of: CodeOf): void {
  server.registerTool('code', { description: CODE_TOOL_WORDS, inputSchema: codeSchema, annotations: { readOnlyHint: true }, _meta: { 'anthropic/alwaysLoad': true } }, async (input) => textResult(await askCode(of, input)))
}

/** For a run beside the sessions, which only reads: this one tool and no other. */
export function createCodeServer(askCode: NonNullable<ToolHandlers['askCode']>, of: CodeOf): McpServer {
  const server = new McpServer({ name: 'tallyho', version: '0.1.0' })
  registerCode(server, askCode, of)
  return server
}

/** Builds a fresh MCP server for one request, acting as the request's token. `hasNotes`: the user lets Claude write a test plan and its findings. */
export function createMcpServer(tools: ToolHandlers, caller: Caller, hasNotes = false): McpServer {
  const server = new McpServer({ name: 'tallyho', version: '0.1.0' })
  const { addTeamsMessage } = tools
  // It reads what strangers wrote in Teams, and has no business with what comes from Slack or Jira.
  if (addTeamsMessage && tools.isTeamsCheck?.(caller)) {
    server.registerTool(
      'add_teams_message',
      {
        description:
          'Report a chat or a channel thread of Microsoft Teams to the dashboard inbox, with its messages. Call once for each chat and each thread, also for one reported before that has new messages.',
        inputSchema: teamsReportSchema
      },
      async (input) => {
        try {
          return textResult(await addTeamsMessage(input, caller))
        } catch (err) {
          return errorResult(err)
        }
      }
    )
    return server
  }

  if (tools.askCode && caller.code) registerCode(server, tools.askCode, caller.code)

  server.registerTool(
    'update_summary',
    {
      description: hasNotes ? NOTES_TOOL : SUMMARY_TOOL,
      // The first is the wider one: what the second gives fits it.
      inputSchema: (hasNotes ? summaryAndNotesInputSchema : summaryInputSchema) as typeof summaryAndNotesInputSchema
    },
    async (input) => {
      try {
        return textResult(await tools.updateSummary(caller, input))
      } catch (err) {
        return errorResult(err)
      }
    }
  )

  server.registerTool(
    'add_to_inbox',
    {
      description:
        'Report a Slack thread to the dashboard inbox, with its messages. Call once per thread, or once per conversation of direct messages, also for one reported before that has new messages.',
      inputSchema: inboxItemSchema
    },
    async (input) => {
      try {
        return textResult(await tools.addToInbox(input, caller))
      } catch (err) {
        return errorResult(err)
      }
    }
  )

  server.registerTool(
    'sync_jira',
    {
      description: 'Send the current Jira tickets to the dashboard. Pass every ticket found, not only changed ones. Set complete to false if the list may be partial.',
      inputSchema: jiraSyncSchema
    },
    async (input) => {
      try {
        return textResult(await tools.syncJira(input, caller))
      } catch (err) {
        return errorResult(err)
      }
    }
  )

  return server
}
