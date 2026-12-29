// "Copy test report": what somebody with a Teams account sends to those who build the app and have none. It says how each call of a
// check went, and nothing of what was read. It goes to a stranger, so it is made of the app's own words alone (teamsWords.ts): what a
// check sees is put into these at once, and nothing else is kept, not even in memory. It is only listening. No fault in here may
// reach a check.
import * as z from 'zod'
import { isAppTool, TEAMS_REPORT, teamsServer, teamsTools } from '@shared/watcherTools'
import { assistantLine, initLine, prefixOf, resultLine, textsOf, toolResult, toolUse, userLine } from '../claude/headless'
import { LEFT_OUT, NO_MENTION } from '../server/mcpTools'
import { isCutShort } from './teamsFound'
import { NO_IDS_OF_TEAMS, NO_THREAD, NOT_BROUGHT, ONLY_THE_FIRST } from './teamsInbox'
import { isAllRead } from './teamsPrompt'
import type { TeamsRun, TeamsRunner } from './teamsRun'
import { isTeamsWhy, type TeamsWhy } from './teamsWhy'
import { errorForm, fieldsOf, formOf, sizeOf, toolOfConnector, UNKNOWN } from './teamsWords'

export interface TeamsReport {
  /** The runner, heard. */
  watch(runner: Pick<TeamsRunner, 'run'>): Pick<TeamsRunner, 'run'>
  /** Each line that Claude Code writes. */
  onLine(line: string): void
  /** The guard, heard: it answers as before. */
  guarded(permits: (asked: unknown) => boolean): (asked: unknown) => boolean
  text(): Promise<string>
}

/** The versions that are at work. */
export interface About {
  app: string
  claude: string
  system: string
}

const MAX_CHECKS = 5
const MAX_CALLS = 60

interface Call {
  tool: string
  /** Of the app's report tool, of the one that reads one chat, or of any other. */
  kind: 'report' | 'read' | 'other'
  sent: string
  beganAt: number
  refused?: string
  isAsked: boolean
  tookMs?: number
  end?: string
  came?: string
}

interface Check {
  outcome?: TeamsRun['outcome']
  why?: TeamsWhy
  reports: number
  beganAt: number
  tookMs?: number
  /** How often Claude Code was started for it: twice when the connector has a new name. */
  starts: number
  server: string
  connector?: string
  calls: Call[]
  more: number
  end?: string
}

const ENDED: Record<TeamsRun['outcome'], string> = {
  read: 'all of it was read',
  part: 'something was missing. The same time is read twice at most',
  'too-much': 'it was too much for one check',
  failed: 'it failed',
  'not-there': 'there was no Teams to read',
  unguarded: 'a call went past the app, so the checks have stopped',
  cancelled: 'it was stopped by the app, to make way or since Teams was turned off'
}

/** Why the app did not take a report. Its own answers have ids in them, so they are not repeated. */
const NOT_TAKEN: Array<[string, string]> = [
  [NOT_BROUGHT, 'it had ids that no call had brought'],
  [NO_IDS_OF_TEAMS, 'it had ids of a form that the app does not take'],
  [NO_THREAD, 'it did not say which thread it is'],
  [ONLY_THE_FIRST, 'a reply had the text of the first message of its thread'],
  [NO_MENTION, 'nobody mentions the user in it'],
  [LEFT_OUT, 'nobody mentions the user in it']
]
/** Claude Code's own tools, of which a check has none. */
const BUILT_IN = new Set(['Agent', 'Bash', 'Edit', 'Glob', 'Grep', 'ListMcpResourcesTool', 'Read', 'ReadMcpResourceTool', 'Skill', 'Task', 'ToolSearch', 'WebFetch', 'WebSearch', 'Write'])
const STATES = new Set(['connected', 'needs-auth', 'pending', 'failed', 'disabled'])

const askedSchema = z.object({ tool_name: z.string(), tool_input: z.unknown(), tool_use_id: z.string() })
const VERSION = /^[A-Za-z]{0,10} ?\d{1,4}(?:\.\d{1,4}){0,3}$/
const versionOf = (s: string | undefined): string => (s !== undefined && VERSION.test(s) ? s : 'of a version that is not known')

const seconds = (ms: number): string => `${(Math.max(0, ms) / 1000).toFixed(1)} s`
const countOf = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

function toolName(name: string, server: string): string {
  if (name === TEAMS_REPORT) return 'add_teams_message'
  if (isAppTool(name)) return 'another tool of the app'
  if (name.startsWith(server)) return toolOfConnector(name.slice(server.length)).replace(/^\?$/, 'another tool of the connector')
  if (name.startsWith('mcp__')) return 'a tool of another server'
  return BUILT_IN.has(name) ? name : 'another tool'
}

/** As `createTeamsGuard` decides it. */
function whyRefused(tool: string, input: unknown, server: string): string {
  if (tool !== teamsTools(server).read) return 'a check of Teams may not use this tool'
  const values = typeof input === 'object' && input !== null ? Object.values(input) : []
  if (values.length !== 1) return 'it may have one field only'
  return /^teams:\/\/\/chats\/\{(?:chat|group chat)(?:, encoded)?\}\/messages(?:\/\{message\})?$/.test(formOf(values[0]))
    ? 'it is of a chat that no list or search had shown before'
    : 'it is an address that a check may not read'
}

function connectorWords({ tools, mcp_servers }: z.infer<typeof initLine>, server: string): string {
  const status = mcp_servers.find((s) => s && prefixOf(s.name) === server)?.status
  const names = tools.filter((t) => t.startsWith(server)).map((t) => toolOfConnector(t.slice(server.length)))
  const known = names.filter((name) => name !== UNKNOWN)
  const state = status === undefined ? 'not there' : STATES.has(status) ? status : 'in a state that the app does not know'
  const others = names.length - known.length
  return [
    `Microsoft 365 connector: ${state}, with ${server === teamsServer([]) ? 'the usual name' : 'another name than usual'}`,
    `Its tools: ${known.length > 0 ? known.join(', ') : 'none'}${others > 0 ? `, and ${countOf(others, 'name', 'names')} the app does not know` : ''}`
  ].join('\n')
}

/** What came back. A text that is no JSON is not looked into. */
function answerWords(texts: string[], isList: boolean): string {
  const size = sizeOf(texts.join('').length)
  const parts = texts.map((text) => {
    try {
      return fieldsOf(JSON.parse(text))
    } catch {
      return text.trim() === '' ? 'nothing' : `text that is no JSON${/[{[]\s*"/.test(text) ? ', with some in it' : ''}`
    }
  })
  return `${size}: ${[...new Set(parts)].join('; ') || 'nothing'}${isCutShort(texts, isList) ? '. The app takes it for cut off' : ''}`
}

function callWords(call: Call, i: number, before: Call[]): string {
  const ran = call.end !== undefined && call.end !== '' ? call.end : undefined
  const how = call.refused ? `refused by the app, as ${call.refused}${ran === 'worked' ? ', but it ran all the same' : ''}` : (ran ?? 'no answer')
  const unasked = ran === 'worked' && !call.isAsked ? ', and the app was not asked before' : ''
  const same = call.came === undefined ? -1 : before.findIndex((x) => x.came === call.came)
  return [
    `${i + 1}. ${call.tool}: ${how}${unasked}${call.tookMs === undefined ? '' : `, ${seconds(call.tookMs)}`}`,
    `   sent: ${call.sent}`,
    ...(call.came === undefined ? [] : [`   came back: ${same < 0 ? call.came : `the same as in ${same + 1}`}`])
  ].join('\n')
}

function checkWords(c: Check, i: number): string {
  return [
    `Check ${i + 1}${i === 0 ? ', the latest' : ''}`,
    `How it ended: ${c.outcome ? ENDED[c.outcome] : 'it still runs'}`,
    ...(c.why === undefined ? [] : [`Why, by the code of the app: ${c.why}`]),
    ...(c.tookMs === undefined ? [] : [`It took ${seconds(c.tookMs)}. The app took ${countOf(c.reports, 'report', 'reports')}`]),
    c.starts === 0 ? 'Claude Code was not started, or said nothing' : `Claude Code was started ${countOf(c.starts, 'time', 'times')}`,
    ...(c.connector === undefined ? [] : [c.connector]),
    ...(c.calls.length === 0 ? ['No tool was used'] : c.calls.map((call, n) => callWords(call, n, c.calls.slice(0, n)))),
    ...(c.more > 0 ? [`and ${countOf(c.more, 'more call', 'more calls')}`] : []),
    ...(c.end === undefined ? [] : [c.end])
  ].join('\n')
}

export function createTeamsReport(d: { about(): Promise<Partial<About>>; now(): number }): TeamsReport {
  /** The latest first. */
  const checks: Check[] = []
  /** The calls of the check that runs, by Claude Code's own ids. */
  let calls = new Map<string, Call>()

  function safely(run: () => void): void {
    try {
      run()
    } catch {
      // The report has less in it. The check goes on.
    }
  }

  function readInit(c: Check, line: z.infer<typeof initLine>): void {
    c.starts++
    c.server = teamsServer(line.tools)
    c.connector = connectorWords(line, c.server)
  }

  function readUse(c: Check, { id, name, input }: z.infer<typeof toolUse>): void {
    if (c.calls.length >= MAX_CALLS) return void c.more++
    const kind = name === TEAMS_REPORT ? 'report' : name === teamsTools(c.server).read ? 'read' : 'other'
    const call: Call = { tool: toolName(name, c.server), kind, sent: fieldsOf(input), beganAt: d.now(), isAsked: false }
    c.calls.push(call)
    if (id !== undefined) calls.set(id, call)
  }

  function readAnswer({ tool_use_id, is_error, content }: z.infer<typeof toolResult>): void {
    const call = calls.get(tool_use_id)
    if (!call) return
    call.tookMs = d.now() - call.beganAt
    const texts = textsOf(content)
    const said = texts.join(' ')
    const isError = is_error === true
    if (call.kind === 'report') {
      const why = NOT_TAKEN.find(([its]) => said.includes(its))?.[1] ?? errorForm(said)
      call.end = isError ? `not taken: ${why}` : `taken${/Left out/.test(said) ? ', without some of its messages' : ''}`
      return
    }
    call.end = isError ? `failed: ${errorForm(said)}` : 'worked'
    if (!isError) call.came = answerWords(texts, call.kind !== 'read')
  }

  function readEnd(c: Check, { is_error, result, errors }: z.infer<typeof resultLine>): void {
    const isFailed = is_error === true || (errors ?? []).length > 0
    c.end = isFailed ? `Claude Code ended with an error: ${errorForm([result, ...(errors ?? [])].join(' '))}` : `The last line said that all was read: ${isAllRead(result) ? 'yes' : 'no'}`
  }

  function read(line: string): void {
    const [c] = checks
    if (!c) return
    const json: unknown = JSON.parse(line)
    const init = initLine.safeParse(json).data
    if (init) return readInit(c, init)
    for (const block of assistantLine.safeParse(json).data?.message.content ?? []) {
      const use = toolUse.safeParse(block).data
      if (use) readUse(c, use)
    }
    for (const block of userLine.safeParse(json).data?.message.content ?? []) {
      const answer = toolResult.safeParse(block).data
      if (answer) readAnswer(answer)
    }
    const end = resultLine.safeParse(json).data
    if (end) readEnd(c, end)
  }

  function heard(body: unknown, isPermitted: boolean): void {
    const asked = askedSchema.safeParse(body).data
    const call = asked && calls.get(asked.tool_use_id)
    const [c] = checks
    if (!asked || !call || !c) return
    call.isAsked = true
    if (!isPermitted) call.refused = whyRefused(asked.tool_name, asked.tool_input, c.server)
  }

  return {
    watch: (runner) => ({
      async run(o, signal) {
        const check: Check = { reports: 0, beganAt: 0, starts: 0, server: teamsServer([]), calls: [], more: 0 }
        safely(() => {
          checks.unshift(check)
          checks.splice(MAX_CHECKS)
          calls = new Map()
          check.beganAt = d.now()
        })
        const run = await runner.run(o, signal)
        safely(() => {
          check.outcome = run.outcome
          // Only the code: the words beside it can quote the connector.
          if (isTeamsWhy(run.why)) check.why = run.why
          check.reports = run.reports
          check.tookMs = d.now() - check.beganAt
          calls.clear()
        })
        return run
      }
    }),
    onLine: (line) => safely(() => read(line)),
    guarded: (permits) => (asked) => {
      const isPermitted = permits(asked)
      safely(() => heard(asked, isPermitted))
      return isPermitted
    },
    async text() {
      const about: Partial<About> = await d.about().catch(() => ({}))
      return [
        [
          'Test report of Tallyho for Microsoft Teams',
          'It holds no text, name, address, id or time of a message from Teams. "?" stands for a name the app does not know.',
          `Tallyho ${versionOf(about.app)}, Claude Code ${versionOf(about.claude)}, ${versionOf(about.system)}`
        ].join('\n'),
        ...(checks.length === 0 ? ['No check of Teams has run since the app was started.'] : checks.map(checkWords))
      ].join('\n\n')
    }
  }
}
