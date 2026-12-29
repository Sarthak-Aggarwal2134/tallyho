// One watcher check (R21): one `claude -p` process with its own token, killed (with any children) after 10 minutes.
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import * as z from 'zod'
import { COPIES, isSmall } from '@shared/checkModel'
import { COURIER, NO_COURIER } from '@shared/checkWays'
import type { WatcherRun } from '@shared/ipc'
import type { Effort } from '@shared/modelChoice'
import type { SlackScope } from '@shared/settings'
import { buildClaudeEnv, buildWatcherArgs, HOOKS_ON, NO_ADVISOR, withEffort } from '../claude/args'
import { compareVersions, RUN_SETTINGS_SINCE, type Capabilities } from '../claude/capabilities'
import { assistantLine, failureOf, initLine, prefixOf, resultLine, startHeadless, textsOf, toolResult, toolUse, userLine, WAIT_FOR_CONNECTORS, type HeadlessRun } from '../claude/headless'
import { saysNoModel } from '../claude/oneCall'
import { writeGuardPlugin, writeWatcherPlugin } from '../claude/plugin'
import { APP_TOOL } from '../claude/prompts'
import type { EventServer } from '../server/eventServer'
import { APPS_ALONE, asReported, LEFT_OUT, NO_MENTION, NO_PERMALINK, NOT_WANTED, THANKS_ALONE, type InboxItemInput, type JiraSyncInput } from '../server/mcpTools'
import { writeText } from '../store/files'
import { courierSystemPrompt, fetchParts, isAllOver, type CourierPromptRequest, type Fetched, type JiraRequest, type Parts } from './courierPrompt'
import { createJiraFound, type JiraFound } from './jiraFound'
import type { MentionIds } from './mentions'
import { createSlackApps, type SlackApps } from './slackApps'
import { DAY_MS } from './checkPrompt'
import { createSlackCourier, profileToolFor, type SlackCourier } from './slackCourier'
import { channelsIn, createSlackGuard, type SlackGuard } from './slackGuard'
import type { GroupNews, GroupWork } from './slackGroupFinds'
import { createSlackSearches, type SlackSearches } from './slackSearches'
import { CONNECTOR, isAppTool, isJiraSearch, isPublicSearch, isReadToolName, isSlackSearch, isThreadRead, isToolOf, pickSlackSearch, seesDirectMessages, type Connector } from './toolNames'
import { isToolName, type WatcherState } from './watcherState'
import { writingTools } from './writingTools'

export const UPDATE_FOR_WATCHER = 'Update Claude Code to use the watcher'
export const TIMEOUT_MESSAGE = 'The check ran for 10 minutes and was stopped'
/** What a second run of a check has at least, whatever the first one took; and one in which Claude copies, which took a minute in a trial. */
const MIN_LEFT_MS = 60_000
const MIN_COPY_MS = 4 * 60_000
const CANCEL_MESSAGE = 'Stopped by the app'
/** So many checks in a row wait for a thread that Slack does not give for now. */
const HELD_FOR = 2
/** After so many checks in a row whose calls came to nothing for a connector Claude copies it at once: each such check costs two runs. */
const NOT_READ_FOR = 2
/** What Slack itself did not give, in words for the row and the panel. */
function notGivenNotes(threads: ReturnType<SlackCourier['notGiven']>): string[] {
  const note = (its: typeof threads, then: string): string[] =>
    its.length === 0 ? [] : [`Slack did not give ${its.length === 1 ? 'a thread' : `${its.length} threads`} (${cut(its[0]!.error, 100)})${then}`]
  return [...note(threads.filter((t) => !t.isGivenUp), ''), ...note(threads.filter((t) => t.isGivenUp), ', so only what the searches found of it is there')]
}
export const OTHER_USER = 'Slack is connected as somebody else now'
const UNKNOWN_FORM = 'a form that the app does not know'
const NO_COPIER = 'Claude Code does not have Sonnet, so the model of your settings copied'
const NO_ANSWERS = 'This check did not look for your answers since that day, so a ticket of it may wait although you have answered'

const TEN_MINUTES = 10 * 60_000
const RESULT_MAX = 2000
const ERROR_MAX = 1000
const MAX_TOOLS = 200

/** Claude Code cannot run the watcher (too old, or without dontAsk or --tools); retrying will not help. */
export class WatcherUnsupportedError extends Error {}

/** A check that may not read all of Slack must ask the app before each call, and that cannot be had from an older Claude Code. */
export const UPDATE_FOR_SCOPE = `Update Claude Code to ${RUN_SETTINGS_SINCE} or newer: with an older one the app cannot make sure that a check reads no more of Slack than you allow`
/** For any check: what it did cannot be undone, so the user has to look. */
export const ranOutside = (tool: string): string =>
  `Claude Code used ${tool}, which a check is not allowed to use. One of your own permission rules may allow it. Look whether it changed anything`
export const NOT_ASKED = 'Claude Code used a tool without the consent of the app, so the app cannot make sure that a check reads no more of Slack than you allow. Its settings may turn hooks off'

export interface CheckOptions {
  /** What the user lets a check read of Slack. There is no check without the user's answer. */
  scope: SlackScope
  prompt: string
  systemPrompt: string
  allowedTools: string[]
  /** What the user lets the checks read, where this one needs less: a run for Jira alone may use nothing of Slack, and is judged by this. */
  userScope?: SlackScope
  /** Tools to be named as not allowed, whether Claude Code has shown them or not (toolsFor). */
  refusedTools?: string[]
  /** The start of the window in Unix seconds, as the prompt says it: a search that starts later misses something. */
  after: number
  /** The same of the one look back at the user's own direct messages, when it is asked for. */
  lookBack?: number
  /**
   * For an older day, its end in Unix seconds: the days after it were read when nobody knew of its questions, and it is read once. It
   * counts only with a search for the user's first messages from then on, in each conversation of direct messages that it reports.
   */
  answersAfter?: number
  /** The last try of such a day: it counts without these searches too, and says so. */
  mayLackAnswers?: boolean
  /** The ids of the groups that count as the user: each needs a search of its own. */
  groups?: string[]
  /** Unset: the user's own default model. */
  model?: string
  effort?: Effort
  /**
   * What the check fetches by calls alone, while the app reads the answers itself: Slack only with its own tools, and the Jira list when
   * it is due. `prompt` and what goes with it are then for answers that the app cannot read.
   */
  courier?: Omit<CourierPromptRequest, 'user'>
  jira?: JiraRequest
  /** Why there is no `courier`, where that is no other connector. */
  noCourier?: string
  /** The user has asked for this check: also what the app could not read lately is tried again. */
  isAsked?: boolean
  /** Of a check that reads both, the way in which Claude copies one of them alone: the other one is read already. */
  alone?: Record<Connector, CheckOptions>
}

export interface CheckRun {
  readonly id: string
  readonly startedAt: number
  /** Settles once with the finished record; never rejects. */
  readonly done: Promise<WatcherRun>
  /** Kills the process group; the run settles as cancelled. */
  cancel(): void
}

export interface CheckRunner {
  /** Spawns one check. Rejects without spawning when Claude Code is missing, or too old (WatcherUnsupportedError). */
  start(o: CheckOptions): Promise<CheckRun>
  /** True while that run is alive; its token is what lets it call add_to_inbox and sync_jira. */
  isRunSession(sessionId: string): boolean
  /** Whom that run looks for, until its last report is in: what it searched for is what counts as a mention. */
  mentionIds(sessionId: string): MentionIds
  /** Which messages an app wrote, by the Slack searches of that run, until its last report is in. */
  apps(sessionId: string): SlackApps | undefined
  /** Which issues the Jira searches of that run have brought, while it is alive. */
  found(sessionId: string): JiraFound | undefined
}

export interface CheckRunnerDeps {
  claudeBinary(): Promise<string | null>
  caps(): Promise<Capabilities>
  /** Each run's token is registered for its session id at spawn, and revoked when it ends. */
  server: Pick<EventServer, 'port' | 'registerGuard' | 'revokeSession'> & { registerSession(token: string, sessionId: string): void }
  /** `<appData>/watcher-plugin`: the app's MCP server only. Beside it, with `-guarded`, the one with the guard. */
  pluginDir: string
  /** The watcher system prompt, for --append-system-prompt-file. */
  promptFile: string
  /** `<appData>/watcher`: the folder each check runs in. */
  cwd: string
  now(): number
  state: Pick<WatcherState, 'read' | 'saw' | 'isUser' | 'setNotRead'>
  /** Of the app. With another one, or another Claude Code, what it could not read is tried again. */
  appVersion?: string
  /** Takes what the app has made itself of what a check has fetched, on the same way as a report or a list of Claude's. Gives what is said to it. */
  putIn?: { report(item: InboxItemInput, run: string): Promise<string>; list(list: JiraSyncInput, run: string): Promise<string> }
  /** What a check has brought of the user's Slack groups beside its reports (slackGroupFinds.ts). */
  toGroups?(work: GroupWork, news: GroupNews): Promise<void>
  /** Forgets the reports of a run that ended. `take`: the one that was sent back and never came again is put in first. */
  finishReports(run: string, take: boolean): Promise<{ added: number; leftOut: number } & Pick<WatcherRun, 'fromApps' | 'byHand' | 'closed'>>
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
}

const denial = z.object({ tool_name: z.string(), tool_use_id: z.string().optional().catch(undefined) })
const syncInput = z.object({ tickets: z.array(z.unknown()) })
const linkInput = z.object({ permalink: z.string() })
/** Of a link, or of an entry of the list in the prompt. */
const CONVERSATION = /(?:\/archives\/|^\s*)(D[A-Z0-9]{5,})\//

/** One call of a report tool. `ts`: Slack's times in its input, which say what it is about. */
interface ReportCall {
  tool: string
  ts: string[]
}

/** What the runs of a check that only fetches have in common. */
interface Fetching {
  courier?: SlackCourier
  profileTool?: string
  found?: JiraFound
  guard: SlackGuard
  apps: SlackApps
  searches: SlackSearches
}

interface Tally {
  fetching?: Fetching
  tools: string[]
  slackItems: number
  jiraTickets: number
  result?: z.infer<typeof resultLine>
  connectors?: WatcherRun['connectors']
  /** The MCP tools in the init line. */
  mcpTools: string[]
  searches: SlackSearches
  apps: SlackApps
  issues: JiraFound
  scope: SlackScope
  /** What the user lets the checks read. */
  userScope: SlackScope
  /** Where Claude Code can ask it. */
  guard?: SlackGuard
  /** What its searches of public channels alone have found. */
  publicChannels: Set<string>
  /** The names of the calls, by id. */
  calls: Map<string, string>
  /** And what was in them. */
  inputs: Map<string, unknown>
  /** Why the run is not trusted any more: it made a call that it was not allowed to make, or that nobody was asked about. */
  distrust?: string
  /** Calls that Claude Code did not make because the app did not answer in time, but for those that were made later. */
  lost: Array<{ id: string; tool: string; input: string; ts: string[] }>
  /** The ids of all of them. */
  blocked: Set<string>
  /** The tools this check was given. */
  allowed: string[]
  /** The conversations of direct messages that it reported, by the links it gave. */
  conversations: Set<string>
  /** Calls of the report tools it was given, by id. */
  reportCalls: Map<string, ReportCall>
  /** Reports whose input the app could not read. One is good again once a later one with one of its times is taken. */
  badInputs: Array<{ ts: string[]; text: string }>
  /** What the app said to the first report that it could not take, whatever came later. */
  inboxError?: string
  /** What the last sync_jira was answered with: each one has the whole list. */
  sync?: { error?: string }
}

const cut = (s: string, max: number): string => (s.length > max ? `${s.slice(0, max)}…` : s)

const deniedWarning = (tools: string[]): string =>
  `Watcher tried ${tools.length === 1 ? 'a tool' : 'tools'} it isn't allowed to use (${tools.join(', ')}). This can happen when a message asks it to; nothing was run.`

/** What a check says about a tool that it was refused, or that is there and not allowed, by the shape of the name (I6). */
export const deniedNote = (tool: string, verb: 'tried' | 'has' = 'tried'): string =>
  isReadToolName(tool)
    ? `Claude Code ${verb} ${tool}, which isn't in the watcher's allowed tools. If it only reads, you can add it in Settings → Watcher tools.`
    : `Claude Code ${verb} ${tool}, which isn't allowed. Only add tools that read; never tools that send, post, edit or delete.`

const its = (n: number): { it: string; reads: string } => (n === 1 ? { it: 'it', reads: 'reads' } : { it: 'them', reads: 'read' })

/** Denied read tools are a setting to fix; anything else means the model reached for something it must not use. */
export function deniedMessage(tools: string[]): string {
  const read = tools.filter(isReadToolName)
  const other = tools.filter((t) => !isReadToolName(t))
  if (read.length === 0) return deniedWarning(other)
  const w = its(read.length)
  const advice = `Watcher couldn't use ${read.join(', ')}. If ${w.it === 'it' ? 'it only reads' : 'they only read'}, allow ${w.it} in Settings → Watcher tools`
  return other.length === 0 ? advice : `${advice}. It also tried ${other.join(', ')}, which it isn't allowed to use; nothing was run.`
}

/**
 * Whether the next check may look from where this one read up to: it finished, it read Slack, and no thread was refused.
 * Another refused Slack tool does not count: the reports need none, and a message that asks for one would hold the window for
 * good. The watcher and its log both ask this, so that a restart looks from the same moment. A run of version 1.1 does not say
 * whether it read Slack: it did, unless the connector was not there.
 */
export function movesWindow(run: WatcherRun): boolean {
  if (run.outcome !== 'success' && run.outcome !== 'ok-with-denials') return false
  if (run.slackRead === undefined) return run.connectors?.slack !== false
  return run.slackRead && !run.denied?.some(isThreadRead)
}

/**
 * There, when a tool that this check may use is in its init line, and of Slack a search that sees direct messages: Claude Code
 * may have them before it is connected. Otherwise still loading, signed out, or not there. `known`: the tools that earlier
 * checks saw.
 */
function connectorsIn(line: z.infer<typeof initLine>, allowed: string[], known: string[], scope: SlackScope): NonNullable<WatcherRun['connectors']> {
  const mayUse = line.tools.filter((t) => allowed.includes(t))
  const isThere = (c: Connector): boolean => mayUse.some((t) => (c === 'jira' ? isToolOf(c, t) : scope === 'all' ? seesDirectMessages(t) : isPublicSearch(t)))
  // Of Slack nothing is missing for a user who does not want it read.
  const missing = (scope === 'off' ? (['jira'] as const) : (['slack', 'jira'] as const)).filter((c) => !isThere(c))
  const inState = (status: string): Connector[] => missing.filter((c) => line.mcp_servers.some((s) => s?.status === status && CONNECTOR[c].test(s.name)))
  const loading = inState('pending')
  const signedOut = inState('needs-auth').filter((c) => !loading.includes(c))
  // A connector under another name than the tool list has: it is there, and only its search is not allowed. The next check does
  // not load that search any more, but its server still says that it is connected; one that was renamed does not.
  const connected = line.mcp_servers.filter((s) => s?.status === 'connected').map((s) => prefixOf(s!.name))
  const candidates = [...line.tools, ...known.filter((t) => connected.some((prefix) => t.startsWith(prefix)))]
  if (scope !== 'all') {
    // There is nothing to allow then: the user has said what may be read.
    const isWaiting = [...loading, ...signedOut].includes('slack')
    const noPublicSearch = scope === 'public' && !isThere('slack') && !isWaiting ? candidates.find((t) => isToolName(t) && isSlackSearch(t)) : undefined
    return { slack: isThere('slack'), jira: isThere('jira'), ...(loading.length > 0 && { loading }), ...(signedOut.length > 0 && { signedOut }), ...(noPublicSearch !== undefined && { noPublicSearch }) }
  }
  const notAllowed = pickSlackSearch(candidates.filter((t) => isToolName(t) && seesDirectMessages(t) && !allowed.includes(t)))
  // The user has to allow both of the same connector: the search, and what reads its threads.
  const prefix = notAllowed?.slice(0, notAllowed.lastIndexOf('__') + 2)
  const notAllowedThread = prefix && candidates.find((t) => t.startsWith(prefix) && isToolName(t) && isThreadRead(t) && !allowed.includes(t))
  const publicOnly = mayUse.find(isSlackSearch)
  return {
    slack: isThere('slack'),
    jira: isThere('jira'),
    ...(loading.length > 0 && { loading }),
    ...(signedOut.length > 0 && { signedOut }),
    ...(!isThere('slack') && notAllowed !== undefined && { notAllowed, ...(notAllowedThread && { notAllowedThread }) }),
    ...(!isThere('slack') && notAllowed === undefined && publicOnly !== undefined && { publicOnly })
  }
}

const textOf = (content: unknown): string => textsOf(content).join(' ')

/** Slack's times anywhere in an input, a badly formed one too: as they are, and as a link has them, without the dot. */
const timesIn = (input: unknown): string[] =>
  [...(JSON.stringify(input) ?? '').matchAll(/\b(\d{10})\.(\d{6})\b|\/p(\d{10})(\d{6})\b/g)].map((m) => `${m[1] ?? m[3]}.${m[2] ?? m[4]}`)

/** An input that its schema does not take, in the words of the app's MCP server or of Claude Code. */
const BAD_INPUT = /input ?validation ?error|invalid arguments for tool/i

/** What Claude Code says of a call that it blocked because the hook did not answer (hooks docs, `onFailure`). */
const UNANSWERED = /blocking because onFailure is "block"/
/** An error of Claude Code's own: Slack was not asked. Of a missing permission it speaks with the full name of the tool, which Slack does not know. */
export const wasNotMade = (tool: string, error: string): boolean => UNANSWERED.test(error) || BAD_INPUT.test(error) || (error.includes(tool) && /permission|denied|not allowed/i.test(error))
const NOT_IN_TIME = 'the app did not answer Claude Code in time'

/** Of a call that was made: whether it should not have been, in words for the user. */
function whyDistrust(id: string, t: Tally): string | undefined {
  const tool = t.calls.get(id)
  const said = t.guard?.said(id)
  if (tool !== undefined && !t.allowed.includes(tool)) return ranOutside(cut(tool, 200))
  if (t.guard === undefined || said === 'permitted') return undefined
  // Hooks may be turned off by an organisation. A check that may read everything has done nothing wrong then with a tool of its list;
  // of any other nobody knows what it has read.
  return t.userScope === 'all' && said === undefined ? undefined : NOT_ASKED
}

/** Slack's answer goes to the courier. A call that the app refused, or that Claude Code did not make, has none. */
function fetched(res: z.infer<typeof toolResult>, t: Tally): void {
  const tool = t.calls.get(res.tool_use_id)
  const said = t.guard?.said(res.tool_use_id)
  const { courier, found, profileTool } = t.fetching ?? {}
  // Hooks may be turned off: see whyDistrust.
  if (!t.fetching || tool === undefined || said === 'refused' || (said === undefined && t.userScope !== 'all')) return
  const texts = textsOf(res.content)
  if (res.is_error === true && wasNotMade(tool, texts.join(' '))) {
    // The user's own rules may refuse it. The app did not answer in time: that is no word on it.
    if (tool === profileTool && !UNANSWERED.test(texts.join(' '))) courier?.cannotSayWho()
    return
  }
  const error = res.is_error === true ? texts.join(' ') || 'it gave no reason' : undefined
  courier?.answered(tool, t.inputs.get(res.tool_use_id), texts, error)
  if (error !== undefined) found?.failed(tool, error, t.inputs.get(res.tool_use_id))
}

function readResult(res: z.infer<typeof toolResult>, t: Tally): void {
  fetched(res, t)
  const id = res.tool_use_id
  const text = textOf(res.content).trim()
  const error = res.is_error === true ? text || 'it gave no reason' : undefined
  const tool = t.calls.get(id) ?? ''
  const call = t.reportCalls.get(id)
  const input = JSON.stringify(t.inputs.get(id)) ?? ''
  const ts = call?.ts ?? timesIn(t.inputs.get(id))
  if (error === undefined) {
    t.distrust ??= whyDistrust(id, t)
    if (isPublicSearch(tool)) {
      t.guard?.found(textsOf(res.content))
      for (const channel of channelsIn(textsOf(res.content))) t.publicChannels.add(channel)
    }
    if (isSlackSearch(tool)) t.apps.heard(textsOf(res.content))
    t.issues.heard(tool, textsOf(res.content), t.inputs.get(id))
    // Made now, or a report or a read of the same thread.
    t.lost = t.lost.filter((l) => l.tool !== tool || (l.input !== input && !l.ts.some((x) => ts.includes(x))))
  }
  if (t.guard && error !== undefined && UNANSWERED.test(error)) {
    // Of a search that was lost the searches know by themselves.
    t.searches.answered(id, NOT_IN_TIME)
    t.blocked.add(id)
    if (!isSlackSearch(tool)) t.lost.push({ id, tool, input, ts })
    if (call?.tool === APP_TOOL('add_to_inbox')) t.slackItems--
    return
  }
  t.searches.answered(id, error)
  if (call === undefined) return
  if (call.tool === APP_TOOL('sync_jira')) {
    t.sync = error === undefined ? {} : { error }
    return
  }
  // Not taken, and no failure: without a link it comes again, or the app puts it in when the run has ended; and a thread that
  // does not mention the user is no loss. That one was read, so an input of it that could not be read before is made good.
  const isForNobody = [NO_MENTION, LEFT_OUT, APPS_ALONE, THANKS_ALONE, NOT_WANTED].some((said) => text.includes(said))
  const isSentBack = text.includes(NO_PERMALINK)
  if (isForNobody || isSentBack) t.slackItems--
  if (isForNobody || error === undefined) t.badInputs = t.badInputs.filter((bad) => !bad.ts.some((ts) => call.ts.includes(ts)))
  else if (BAD_INPUT.test(error)) t.badInputs.push({ ts: call.ts, text: error })
  else if (!isSentBack) t.inboxError ??= error
}

/** Why the inbox or the Jira list may miss something that the check found. */
function reportProblem(t: Tally): string | undefined {
  const error = t.inboxError ?? t.badInputs[0]?.text ?? t.sync?.error
  return error === undefined ? undefined : notTaken(error)
}

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))
const notTaken = (error: string): string => `The app could not take a report: ${error}`

/** Each denied tool once, in order. */
function deniedTools(t: Tally): string[] {
  const refused = (id: string): boolean => t.guard?.said(id) === 'refused'
  // Claude Code asks about a tool of the list before it looks at its own rules: without a question there was no answer in time.
  const isUnanswered = (id: string, tool: string): boolean => t.guard !== undefined && (t.blocked.has(id) || (t.allowed.includes(tool) && t.guard.said(id) === undefined && t.calls.has(id)))
  const names = (t.result?.permission_denials ?? []).flatMap((d) => {
    const parsed = denial.safeParse(d).data
    if (!parsed) return ['an unnamed tool']
    // What the app itself refused is no setting to fix, and no thread that the next check would get.
    return parsed.tool_use_id !== undefined && (refused(parsed.tool_use_id) || isUnanswered(parsed.tool_use_id, parsed.tool_name)) ? [] : [cut(parsed.tool_name, 200)]
  })
  // But with everything allowed a tool that is not in the list may be one to add. The last line need not name what a hook refused.
  const outside = t.scope === 'all' ? [...t.calls].filter(([id, tool]) => refused(id) && !t.allowed.includes(tool)).map(([, tool]) => cut(tool, 200)) : []
  return [...new Set([...outside, ...names])].slice(0, 20)
}

/** The next check would be told the same, so this is said, and the watcher does not go on paying for what is for nothing. */
const noSearchPassed = (kind: 'public' | 'Slack' | 'Jira', unset: string | undefined): string | undefined =>
  unset === undefined ? undefined : `The app let no ${kind} search through, because Claude Code did not set ${unset}`

/** What a check tried beyond what the user allows. A search that was made again as it should be is nothing to tell. */
function refusedNote(t: Tally): string | undefined {
  if (t.scope === 'all') return undefined
  const tried = [...t.calls].filter(([id, tool]) => t.guard?.said(id) === 'refused' && !isPublicSearch(tool) && !isJiraSearch(tool)).length
  return tried === 0 ? undefined : `The app refused ${tried === 1 ? 'one call, as it could not see that you allow it' : `${tried} calls, as it could not see that you allow them`}`
}

/** Calls that were not made, and not made later either. Of a search the status says it. */
function lostNote(t: Tally): string | undefined {
  const n = t.lost.length
  return n === 0 ? undefined : `The app did not answer Claude Code in time, so ${n === 1 ? 'one call was' : `${n} calls were`} not made`
}
/** Without them the check has not read Slack: a thread as it is, or what it found. */
const isNeeded = (tool: string): boolean => isThreadRead(tool) || tool === APP_TOOL('add_to_inbox')

function readLine(line: string, t: Tally, known: string[]): void {
  let json: unknown
  try {
    json = JSON.parse(line)
  } catch {
    return
  }
  const init = initLine.safeParse(json)
  if (init.success) {
    t.connectors = connectorsIn(init.data, t.allowed, known, t.scope)
    // One that only fetches messages has no tool of Jira, and must not say that Jira is gone.
    if (t.fetching && !t.fetching.found) t.connectors.jira ||= init.data.mcp_servers.some((s) => s?.status === 'connected' && CONNECTOR.jira.test(s.name))
    t.mcpTools = init.data.tools.filter(isToolName)
    // The connector is there and has no such tool. One that still loads shows none of its tools yet.
    const { courier, profileTool } = t.fetching ?? {}
    if (profileTool !== undefined && t.mcpTools.some(isSlackSearch) && !t.mcpTools.includes(profileTool)) courier?.cannotSayWho()
    return
  }
  const a = assistantLine.safeParse(json)
  if (a.success) {
    for (const block of a.data.message.content) {
      const use = toolUse.safeParse(block)
      if (!use.success) continue
      const name = use.data.name
      if (t.tools.length < MAX_TOOLS) t.tools.push(cut(name, 200))
      if (use.data.id !== undefined) {
        t.calls.set(use.data.id, name)
        t.inputs.set(use.data.id, use.data.input)
        if (isSlackSearch(name)) t.searches.called(use.data.id, name, use.data.input)
        const isReport = name === APP_TOOL('add_to_inbox') || name === APP_TOOL('sync_jira')
        if (isReport && t.allowed.includes(name)) t.reportCalls.set(use.data.id, { tool: name, ts: timesIn(use.data.input) })
      }
      if (name === APP_TOOL('add_to_inbox')) {
        t.slackItems++
        const conversation = CONVERSATION.exec(linkInput.safeParse(use.data.input).data?.permalink ?? '')?.[1]
        if (conversation !== undefined) t.conversations.add(conversation)
      }
      if (name === APP_TOOL('sync_jira')) {
        const input = syncInput.safeParse(use.data.input)
        if (input.success) t.jiraTickets += input.data.tickets.length
      }
    }
    return
  }
  const u = userLine.safeParse(json)
  if (u.success) {
    for (const block of u.data.message.content) {
      const res = toolResult.safeParse(block)
      if (res.success) readResult(res.data, t)
    }
    return
  }
  const r = resultLine.safeParse(json)
  // The last result line counts: a task notification can follow a result and start another turn.
  if (r.success) t.result = r.data
}

const searchesFor = (o: CheckOptions, users: string[]): SlackSearches =>
  createSlackSearches({ after: o.after, groups: o.groups ?? [], users, ...(o.lookBack !== undefined && { lookBack: o.lookBack }), ...(o.answersAfter !== undefined && { answersAfter: o.answersAfter }), ...(o.scope === 'public' && { isPublic: true }) })

export function createCheckRunner(deps: CheckRunnerDeps): CheckRunner {
  const live = new Set<string>()
  /** Kept a little longer than the run lives: a report that the app puts in when it is over is marked too. */
  const mentions = new Map<string, () => MentionIds>()
  const apps = new Map<string, SlackApps>()
  const issues = new Map<string, JiraFound>()
  const timeoutMs = deps.timeoutMs ?? TEN_MINUTES
  /** Claude Code has refused the small model since the app was started. */
  let hasNoSmall = false
  /** And the one that copies: the model of the settings does it then. */
  let hasNoCopier = false
  /** When Slack was last asked who the user is: after a start of the app at once, then once a day. He may sign in to the connector as somebody else at any time. */
  let lastAskedWho: number | undefined
  /** By thread: how many checks in a row it has held, as Slack answered with an error that may be over soon. After two they go on without it. */
  let held = new Map<string, number>()

  return {
    isRunSession: (sessionId) => live.has(sessionId),

    mentionIds: (sessionId) => mentions.get(sessionId)?.() ?? { users: [], groups: [] },

    apps: (sessionId) => apps.get(sessionId),

    found: (sessionId) => issues.get(sessionId),

    start: async (o) => {
      const caps = await deps.caps()
      const { user, notRead, people = [], marked = [] } = await deps.state.read()
      const versions = `${deps.appVersion ?? ''}/${caps.version}`
      /** Why Claude copies it from the start. The calls are tried again once a day, with another version, and when the user asks. */
      const copiedFor = (c: Connector): string | undefined => {
        const last = notRead?.[c]
        const since = deps.now() - (last?.at ?? 0)
        return last && last.checks >= NOT_READ_FOR && last.versions === versions && !o.isAsked && since >= 0 && since < DAY_MS ? last.why : undefined
      }
      // Without the hook nobody can hold a run to its calls: such a check goes the way it always did.
      const canAsk = caps.httpHooks && compareVersions(caps.version, RUN_SETTINGS_SINCE) >= 0
      const without = !canAsk ? NO_COURIER.oldClaude : deps.putIn === undefined ? NO_COURIER.notSetUp : undefined
      const way: NonNullable<WatcherRun['way']> = {
        ...(o.scope !== 'off' && { slack: without ?? (o.courier === undefined ? (o.noCourier ?? NO_COURIER.otherSlack) : (copiedFor('slack') ?? COURIER)) }),
        ...(o.jira && { jira: without ?? copiedFor('jira') ?? COURIER })
      }
      const profileTool = o.courier && profileToolFor(o.courier.searchTool)
      const sinceAsked = deps.now() - (lastAskedWho ?? -Infinity)
      const asksWho = !(sinceAsked >= 0 && sinceAsked < DAY_MS)
      const slack = o.courier !== undefined && way.slack === COURIER ? { ...o.courier, profileTool: profileTool!, asksWho, ...(user !== undefined && { user }) } : undefined
      const jira = way.jira === COURIER ? o.jira : undefined
      if (!slack && !jira) {
        return check(o, o, {}, undefined, way)
      }
      const courier = slack && createSlackCourier({ ...slack, mayLack: new Set([...held].filter(([, checks]) => checks >= HELD_FOR).map(([entry]) => entry)) })
      const allowedTools = [...(slack ? [slack.searchTool, slack.threadTool, slack.profileTool] : []), ...(jira?.tools ?? [])]
      const scope = slack ? o.scope : 'off'
      const fetching: Fetching = {
        ...(courier && { courier, profileTool: slack.profileTool }),
        ...(jira && { found: createJiraFound(jira.tools, jira.jql) }),
        guard: createSlackGuard(allowedTools, scope),
        apps: createSlackApps({ user: () => courier?.me(), people, marked }),
        searches: searchesFor(o, [user].filter((id) => id !== undefined))
      }
      return check(o, { ...o, scope, userScope: o.scope, allowedTools, systemPrompt: courierSystemPrompt }, { ...(slack && { slack }), ...(jira && { jira }) }, fetching, way)
    }
  }

  /** The runs of one check that fetches, as one. `alone`: how each of them is started. `way`: what is known of it before. */
  async function check(o: CheckOptions, alone: CheckOptions, asks: { slack?: CourierPromptRequest; jira?: JiraRequest }, fetching: Fetching | undefined, way: NonNullable<WatcherRun['way']>): Promise<CheckRun> {
    const { courier, found } = fetching ?? {}
    const runs: WatcherRun[] = []
    let isCancelled = false
    let current: CheckRun | undefined
    let id = ''
    let startedAt = 0
    /** By a clock that nobody sets. */
    let began = 0
    let hasBegun: () => void = () => undefined
    let cannotBegin: (why: unknown) => void = () => undefined
    const begun = new Promise<void>((resolve, reject) => ([hasBegun, cannotBegin] = [resolve, reject]))
    const next = async (options: CheckOptions, its?: Fetching): Promise<WatcherRun> => {
      const left = timeoutMs - (current ? performance.now() - began : 0)
      const started = await single(options, its, Math.min(timeoutMs, Math.max(its ? MIN_LEFT_MS : MIN_COPY_MS, left)))
      if (!current) [id, startedAt, began] = [started.id, started.startedAt, performance.now()]
      current = started
      // One that starts when the user has just stopped the check is stopped too.
      if (isCancelled) current.cancel()
      hasBegun()
      const run = await current.done
      runs.push(run)
      return run
    }
    /** All of them as one row of the log: the one that says how the check went, with what the others did. */
    const asOne = (last: WatcherRun): WatcherRun => {
      const denied = [...new Set(runs.flatMap((r) => r.denied ?? []))]
      const connectors = last.connectors ?? runs[0]?.connectors
      return {
        ...last, id, startedAt, way,
        ...(fetching && isSmall(alone.model) && hasNoSmall && { refusedModel: alone.model }),
        durationMs: Math.max(0, deps.now() - startedAt),
        tools: runs.flatMap((r) => r.tools).slice(0, MAX_TOOLS),
        ...(connectors && { connectors: { ...connectors, jira: runs.some((r) => r.connectors?.jira) } }),
        ...(denied.length > 0 && { denied })
      }
    }
    const isGood = (run: WatcherRun): boolean => run.outcome === 'success' || run.outcome === 'ok-with-denials'
    const warn = (run: WatcherRun, note: string): void => void (run.warning = cut([run.warning?.replace(/\.$/, ''), note].filter((n) => n !== undefined).join('. '), ERROR_MAX))
    const isUnread = (c: Connector): boolean => way[c] !== undefined && way[c] !== COURIER

    /** Claude Code does not have its model. It has called nothing, so this costs nothing, and is no failure of the check. */
    const hasNoModel = (run: WatcherRun): boolean => !isCancelled && run.outcome === 'failed' && !run.unguarded && run.tools.length === 0 && saysNoModel(run.error)
    /** Claude copies: with Sonnet, or where that is not there with the model of the settings. */
    async function copied(old: CheckOptions): Promise<WatcherRun> {
      const options = { ...old, userScope: o.scope }
      if (hasNoCopier) return next(options)
      const run = await next({ ...options, ...COPIES })
      if (old.model === COPIES.model || !hasNoModel(run)) return run
      const other = await next(options)
      if (!isGood(other)) return other
      runs.splice(runs.indexOf(run), 1)
      hasNoCopier = true
      warn(other, NO_COPIER)
      return other
    }

    async function whole(): Promise<WatcherRun> {
      if (!fetching) return asOne(await copied(o))
      const parts: Parts = {
        now: deps.now(),
        ...(asks.slack && courier && { slack: { asked: asks.slack, courier } }),
        ...(asks.jira && found && { jira: { asked: asks.jira, found } }),
        isThere: (c) => runs.at(-1)?.connectors?.[c] !== false
      }
      const fetchWith = async (prompt: string): Promise<WatcherRun> => {
        if (isSmall(alone.model) && hasNoSmall) return next({ ...alone, ...COPIES, prompt }, fetching)
        const run = await next({ ...alone, prompt }, fetching)
        if (!isSmall(alone.model) || !hasNoModel(run)) return run
        runs.pop()
        const other = await next({ ...alone, ...COPIES, prompt }, fetching)
        // What Sonnet has too is no lack of the small one, and one that was stopped has shown nothing.
        hasNoSmall = isGood(other)
        return other
      }
      const how = await fetchParts(parts, async (prompt) => isGood(await fetchWith(prompt)))
      const last = runs.at(-1)!
      const distrusted = runs.find((r) => r.unguarded)
      if (distrusted) return asOne(distrusted)
      const isOther = await learnt()
      await remember(how)
      const run = await rest(how, last)
      if (isOther) warn(run, OTHER_USER)
      return run
    }

    /** Who the user is by Slack's own word, before anybody copies: he looks for that one then. True for another one than before. */
    async function learnt(): Promise<boolean> {
      const user = courier?.sure()
      if (courier?.hasAskedWho()) lastAskedWho = deps.now()
      if (user === undefined) return false
      const before = await deps.state.read()
      const isKept = await deps.state.isUser(user, startedAt).then(() => true, () => false)
      return isKept && before.user !== undefined && before.user !== user
    }

    /** Whether the calls were for nothing again. What Slack or Jira answer with an error, and a run that failed, say nothing of that. */
    async function remember(how: Awaited<ReturnType<typeof fetchParts>>): Promise<void> {
      const { version } = await deps.caps()
      const { notRead } = await deps.state.read()
      const isError = { slack: courier?.lacksOnlyErrors() === true, jira: found?.state().error !== undefined }
      for (const c of ['slack', 'jira'] as const) {
        const its = how[c]
        if (its === undefined || its === 'failed' || (its === 'missing' && isError[c])) continue
        const why = its === 'missing' ? NO_COURIER.leftOut : ((c === 'slack' ? courier : found)?.state().problem ?? UNKNOWN_FORM)
        const next = { checks: (notRead?.[c]?.checks ?? 0) + 1, at: startedAt, versions: `${deps.appVersion ?? ''}/${version}`, why: cut(why, 190) }
        await deps.state.setNotRead(c, its === 'read' ? undefined : next).catch(() => undefined)
      }
    }

    /** What the fetched is made into, once the last of the runs that fetch is over. */
    async function rest(how: Awaited<ReturnType<typeof fetchParts>>, last: WatcherRun): Promise<WatcherRun> {
      // The user allows less now, or has paused: nothing of it is put in.
      if (isCancelled) return { ...asOne(last), outcome: 'cancelled', slackRead: false }
      if (how.slack === 'unreadable') way.slack = courier?.state().problem ?? UNKNOWN_FORM
      if (how.jira === 'unreadable') way.jira = found?.state().problem ?? UNKNOWN_FORM

      // What the app cannot read Claude copies, and that alone: the other connector is read.
      const isAll = (['slack', 'jira'] as const).every((c) => way[c] === undefined || isUnread(c))
      const old = !isUnread('slack') && !isUnread('jira') ? undefined : isAll ? o : o.alone?.[isUnread('slack') ? 'slack' : 'jira']
      const copy = old && (await copied(old))
      if (asks.slack && courier && runs.some((r) => r.tools.length > 0)) await deps.toGroups?.(asks.slack, { finds: courier.tags(), isRead: how.slack === 'read', spared: courier.spared() }).catch(() => undefined)
      if (copy?.unguarded) return asOne(copy)
      if (isCancelled) return { ...asOne(copy ?? last), outcome: 'cancelled', slackRead: false }
      if (copy && isAll) return asOne(copy)
      return way.slack === undefined ? listed(asOne(last), how.jira, undefined) : listed(await reported(isUnread('slack') && copy ? asOne(copy) : asOne(last), how.slack), how.jira, isUnread('jira') ? copy : undefined)
    }

    /** With the reports that the app makes of Slack's answers. Of one in which Claude copied them they are in already. */
    async function reported(run: WatcherRun, how: Fetched | undefined): Promise<WatcherRun> {
      if (isUnread('slack') || !courier || how === 'failed') return run
      const notGiven = courier.notGiven()
      held = new Map(notGiven.filter((t) => !t.isGivenUp).map((t) => [t.entry, (held.get(t.entry) ?? 0) + 1]))
      for (const note of notGivenNotes(notGiven)) warn(run, note)
      const { lacksAnswers } = courier.state()
      const isRead = how === 'read'
      if (isRead && !isGood(run)) {
        // Only Jira was still to come when that run failed.
        Object.assign(run, { outcome: 'success' })
        delete run.error
      }
      run.slackRead = isRead && (!lacksAnswers || o.mayLackAnswers === true)
      if (lacksAnswers) run.lacksAnswers = true
      if (run.slackRead) {
        delete run.slackError
        if (lacksAnswers) warn(run, NO_ANSWERS)
      }
      if (o.lookBack !== undefined && courier.hasLookedBack()) run.lookedBack = true
      if (!isRead) return run
      try {
        for (const item of courier.reports()) {
          const said = await deps.putIn!.report(asReported(item), id).catch((e: unknown) => {
            // The search for a group, or a thread of the list, may bring one that asks nobody. That is no failure.
            if (e instanceof Error && e.message === NO_MENTION) return NO_MENTION
            throw e
          })
          if (![NO_MENTION, LEFT_OUT, APPS_ALONE, THANKS_ALONE, NOT_WANTED].includes(said)) run.slackItems++
        }
      } catch (e) {
        Object.assign(run, { outcome: 'failed', reportFailed: true, slackRead: false, error: cut(notTaken(messageOf(e)), ERROR_MAX) })
      }
      return run
    }

    /** With the Jira list. To a check of Slack one that is missing is a note: the next check asks for it again. `copy`: Claude has written it. */
    async function listed(run: WatcherRun, how: Fetched | undefined, copy: WatcherRun | undefined): Promise<WatcherRun> {
      const isAlone = way.slack === undefined
      const lacks = (why: string): WatcherRun => (warn(run, `The Jira list could not be brought: ${why}`), run)
      if (copy) {
        if (copy.jiraSynced) return Object.assign(run, { jiraSynced: true, jiraTickets: copy.jiraTickets })
        return lacks(copy.error ?? copy.warning ?? 'Claude Code sent none')
      }
      if (!found || how === undefined) return run
      if (how === 'failed') return isAlone || !isGood(run) ? run : lacks(runs.at(-1)?.error ?? 'the run for it failed')
      const list = found.list()
      const { error } = found.state()
      if (list.tickets.length === 0 && how !== 'read') {
        if (error !== undefined) return lacks(cut(error, RESULT_MAX / 10))
        return isAlone || run.connectors?.jira === false ? run : lacks('Claude Code did not ask for it')
      }
      if (isAlone && !isGood(run)) return run
      try {
        await deps.putIn!.list(list, id)
        run.jiraTickets = list.tickets.length
        // Nothing is marked as gone by a part of a list, and it does not count as brought: the next check asks for it again.
        if (list.complete) run.jiraSynced = true
        else warn(run, `Not all of the Jira list was brought: ${error === undefined ? found.lacks() : cut(error, RESULT_MAX / 10)}. The next check asks for it again`)
      } catch (e) {
        if (!isAlone) return lacks(messageOf(e))
        Object.assign(run, { outcome: 'failed', reportFailed: true, error: cut(notTaken(messageOf(e)), ERROR_MAX) })
      }
      return run
    }

    const failed = (e: unknown): WatcherRun => {
      cannotBegin(e)
      return { ...asOne(runs.at(-1) ?? { id, startedAt, outcome: 'failed', tools: [], slackItems: 0, jiraTickets: 0 }), outcome: 'failed', slackRead: false, error: cut(messageOf(e), ERROR_MAX) }
    }
    const done = whole().catch(failed)
    await begun
    if (courier && fetching) {
      mentions.set(id, () => ({ users: [courier.me()].filter((user) => user !== undefined), groups: o.groups ?? [] }))
      apps.set(id, fetching.apps)
    }
    return {
      id,
      startedAt,
      // A run in which Claude copied has settled its own reports already.
      done: fetching ? done.then((run) => concluded(id, run)) : done,
      cancel() {
        isCancelled = true
        current?.cancel()
      }
    }
  }

  /** What is left to do when a check is over, before anybody hears of it. */
  async function concluded(id: string, run: WatcherRun): Promise<WatcherRun> {
    try {
      // Only when the window moves past it: otherwise the next check finds the message again, with its link.
      const { added, leftOut, ...others } = await deps.finishReports(id, movesWindow(run))
      run.slackItems += added
      if (leftOut > 0) run.leftOut = leftOut
      if (run.way?.slack === undefined || run.way.slack === COURIER) Object.assign(run, others)
    } catch (e) {
      delete run.warning
      Object.assign(run, { outcome: 'failed', reportFailed: true, error: cut(notTaken(e instanceof Error ? e.message : String(e)), ERROR_MAX) })
    }
    mentions.delete(id)
    apps.delete(id)
    return run
  }

  /** One process. `fetching`: it only makes calls, and is over as soon as the last answer that is needed is in. */
  async function single(o: CheckOptions, fetching?: Fetching, limitMs = timeoutMs): Promise<CheckRun> {
    const binary = await deps.claudeBinary()
    if (!binary) throw new Error('Claude Code is not installed')
    const caps = await deps.caps()
    if (!caps.supported || !caps.permissionModeDontAsk || !caps.toolsFlag || !caps.pluginDir) {
      throw new WatcherUnsupportedError(UPDATE_FOR_WATCHER)
    }
    const canAsk = caps.httpHooks && compareVersions(caps.version, RUN_SETTINGS_SINCE) >= 0
    if (!canAsk && o.scope !== 'all') throw new WatcherUnsupportedError(UPDATE_FOR_SCOPE)
    const guard = fetching?.guard ?? (canAsk ? createSlackGuard(o.allowedTools, o.scope) : undefined)
    const pluginDir = fetching ? `${deps.pluginDir}-courier` : guard ? `${deps.pluginDir}-guarded` : deps.pluginDir
    await mkdir(deps.cwd, { recursive: true })
    await writeText(deps.promptFile, o.systemPrompt)
    // Written each run: the server's port changes between launches.
    if (fetching) await writeGuardPlugin(pluginDir, { port: deps.server.port })
    else await writeWatcherPlugin(pluginDir, { port: deps.server.port, isGuarded: guard !== undefined })
    // Worked out now: a refusal wins over an allowance, so a tool that the user has just allowed must not be in it.
    const { tools: known, user, maybe, people = [], marked = [] } = await deps.state.read()
    // Also with a guard, as an organisation can turn hooks off, and then nobody asks it. But Claude Code leaves out what is named,
    // and the way to a Jira status is known only by a tool that a check was shown (waysOf in claudeMoves.ts): that one is named
    // from then on. On any server, so by the end of its name.
    const writing = writingTools(o.allowedTools).filter((t) => guard === undefined || !t.endsWith('__transitionJiraIssue'))
    const disallowedTools = [...new Set([...(o.refusedTools ?? []), ...known, ...writing])].filter((t) => !o.allowedTools.includes(t) && !isAppTool(t))

    const id = randomUUID()
    const token = randomBytes(32).toString('hex')
    const args = buildWatcherArgs(
      {
        prompt: o.prompt,
        sessionId: id,
        allowedTools: o.allowedTools,
        disallowedTools,
        pluginDir,
        ...(guard && { settings: HOOKS_ON }),
        systemPromptFile: deps.promptFile,
        systemPrompt: o.systemPrompt,
        ...(o.model !== undefined && { model: o.model }),
        // An older one gets no settings of its own: there the environment alone says it.
        ...(o.effort !== undefined && canAsk && { effort: o.effort })
      },
      caps
    )
    const base = { ...buildClaudeEnv(deps.env ?? process.env, { token }), ...WAIT_FOR_CONNECTORS, ...NO_ADVISOR }
    const env = o.effort === undefined ? base : withEffort(base, o.effort)
    live.add(id)
    deps.server.registerSession(token, id)
    if (guard) deps.server.registerGuard(token, guard.permits)
    const startedAt = deps.now()
    const revoke = (): void => {
      live.delete(id)
      issues.delete(id)
      deps.server.revokeSession(token)
    }

    /** The one that this check looked for, while no earlier one has said who the user is. */
    const self = (): string | undefined => user ?? (tally.searches.userIds().length === 1 ? tally.searches.userIds()[0] : undefined)
    const tally: Tally = {
      tools: [],
      slackItems: 0,
      jiraTickets: 0,
      mcpTools: [],
      ...(fetching && { fetching }),
      searches: fetching?.searches ?? searchesFor(o, [user, maybe].filter((id) => id !== undefined)),
      apps: fetching?.apps ?? createSlackApps({ user: self, people, marked }),
      issues: fetching?.found ?? createJiraFound(o.allowedTools),
      scope: o.scope,
      userScope: o.userScope ?? o.scope,
      ...(guard && { guard }),
      publicChannels: new Set(),
      calls: new Map(),
      inputs: new Map(),
      lost: [],
      blocked: new Set(),
      allowed: o.allowedTools,
      conversations: new Set(),
      reportCalls: new Map(),
      badInputs: []
    }
    // Of a check that only fetches they are kept for all its runs.
    if (!fetching) {
      mentions.set(id, () => ({ users: [...new Set([...(user === undefined ? [] : [user]), ...tally.searches.userIds()])], groups: o.groups ?? [] }))
      apps.set(id, tally.apps)
    }
    issues.set(id, tally.issues)
    let headless: HeadlessRun | undefined
    let isFetched = false
    const isGone = (c: Connector): boolean => tally.connectors?.[c] === false && !tally.connectors.loading?.includes(c)
    const onLine = (line: string): void => {
      readLine(line, tally, known)
      if (tally.distrust !== undefined) headless?.cancel()
      // The model has nothing more to do, and each further word of it costs.
      else if (fetching && !isFetched && tally.calls.size > 0 && isAllOver(fetching, isGone)) {
        isFetched = true
        headless?.cancel()
      }
    }
    try {
      headless = startHeadless({ kind: 'check', binary, args, cwd: deps.cwd, env, timeoutMs: limitMs, onLine })
    } catch (e) {
      revoke()
      mentions.delete(id)
      apps.delete(id)
      throw e
    }

    const finished = headless.done.then(async (end) => {
      revoke()
      const { processError } = end
      const killed = isFetched && end.killed === 'cancelled' ? undefined : end.killed
      const run: WatcherRun = {
        id,
        startedAt,
        durationMs: Math.max(0, deps.now() - startedAt),
        outcome: 'success',
        tools: tally.tools,
        slackItems: tally.slackItems,
        jiraTickets: tally.jiraTickets
      }
      if (tally.connectors) run.connectors = tally.connectors
      const denied = deniedTools(tally)
      if (denied.length > 0) run.denied = denied
      const lacksAnswers = tally.searches.isComplete() && !tally.searches.hasAnswers([...tally.conversations])
      run.slackRead = tally.searches.isComplete() && (!lacksAnswers || o.mayLackAnswers === true) && !tally.lost.some((l) => isNeeded(l.tool))
      if (lacksAnswers) run.lacksAnswers = true
      const noSlack = run.slackRead ? undefined : noSearchPassed(o.scope === 'public' ? 'public' : 'Slack', tally.guard?.unset('slack'))
      const noJira = noSearchPassed('Jira', tally.guard?.unset('jira'))
      const slackError = tally.searches.failure()
      // Of a refused one the warning says more than Claude Code's own words.
      if (!run.slackRead && noSlack === undefined && slackError !== undefined && !denied.some(isSlackSearch)) run.slackError = slackError
      if (o.lookBack !== undefined && tally.searches.hasLookedBack()) run.lookedBack = true
      if (tally.sync && tally.sync.error === undefined) run.jiraSynced = true
      const base =
        tally.distrust !== undefined ? tally.distrust
        : isFetched ? undefined
        : killed === 'timeout' ? TIMEOUT_MESSAGE
        : killed === 'cancelled' ? CANCEL_MESSAGE
        : processError !== undefined ? `Claude Code failed: ${processError}`
        : failureOf(end, tally.result)
      if (tally.distrust !== undefined) run.unguarded = true
      // A report that did not reach the app: what it found would be lost if this counted as a finished check (audit B1).
      const problem = base === undefined ? reportProblem(tally) : undefined
      // Of a check for Jira alone nothing is left without its search; to any other it is a note.
      const noSearch = base === undefined && problem === undefined ? (o.scope === 'off' ? noJira : noSlack) : undefined
      if (noSearch !== undefined) run.noSearchPassed = true
      const failed = base ?? problem ?? noSearch
      const isHarmless = denied.length > 0 && denied.every((d) => !o.allowedTools.includes(d))
      // The check did its job (exit 0, a success result, every report taken) and only tools outside the allow-list were
      // refused, whatever their names: a finished check with a warning, so the same message is not read again and again (I6).
      const harmless = isHarmless && failed === undefined
      // Otherwise a denial is a setting to fix, and takes precedence over a plain failure: the check did not do what it was
      // asked. But one that does no harm must not hide why a report failed, and none may hide why nothing was searched: that
      // stops the watcher.
      const reportFailed = isHarmless && problem !== undefined
      const first = noSearch ?? (reportFailed ? problem : undefined)
      const error =
        killed || processError !== undefined || tally.distrust !== undefined ? base
        : first !== undefined && denied.length > 0 ? `${first.replace(/\.+$/, '')}. ${deniedMessage(denied)}`
        : denied.length > 0 && !harmless ? deniedMessage(denied)
        : failed
      if (reportFailed || (denied.length === 0 && problem !== undefined)) run.reportFailed = true
      if (killed && tally.distrust === undefined) run.outcome = killed
      else if (error !== undefined) run.outcome = 'failed'
      else if (harmless) {
        run.outcome = 'ok-with-denials'
        run.warning = cut(denied.map((d) => deniedNote(d)).join(' '), ERROR_MAX)
      }
      const notes = [run.warning, refusedNote(tally), o.scope === 'off' ? undefined : noJira, lostNote(tally), lacksAnswers && o.mayLackAnswers && error === undefined ? NO_ANSWERS : undefined].filter((n) => n !== undefined)
      if (notes.length > 0) run.warning = notes.map((n, i) => (i < notes.length - 1 ? n.replace(/\.$/, '') : n)).join('. ')
      if (error !== undefined) run.error = cut(error, ERROR_MAX)
      const text = tally.result?.result?.trim()
      if (text && text !== error) run.result = cut(text, RESULT_MAX)
      // Without this the next check only costs more, and learns the id from its own search.
      // Whom a check that only fetches has looked for is the app's own question, and proves nothing: see learnt().
      await deps.state.saw({ tools: tally.mcpTools, users: fetching ? [] : tally.searches.userIds(), at: startedAt, publicChannels: [...tally.publicChannels], ...tally.apps.toKeep() }).catch(() => undefined)
      const isNow = fetching || user === undefined ? user : await deps.state.read().then((s) => s.user, () => user)
      if (isNow !== user) run.warning = cut([run.warning?.replace(/\.$/, ''), OTHER_USER].filter((n) => n !== undefined).join('. '), ERROR_MAX)
      return fetching ? run : concluded(id, run)
    })

    return {
      id,
      startedAt,
      done: finished,
      cancel: headless.cancel
    }
  }
}
