// What a Claude Code run that reads or changes a Jira status may do. Claude Code asks before every tool call (the hook of
// writeGuardPlugin), and only what is written down here goes on: the rest is refused, whatever a model, a text from Jira or the
// user's own permission rules say.
import * as z from 'zod'
import { ISSUE_KEY_PATTERN, MOVE_ID_PATTERN } from '@shared/jiraMoves'

/**
 * Atlassian's connector before December 2026, and the one that took its place under the same name. The new one has no tool of its own
 * for the moves of an issue: they are one operation of `executeRead`, which reads anything in Jira, Confluence and more.
 */
export type JiraConnector = 'old' | 'new'
const MOVES_TOOL: Record<JiraConnector, string> = { old: 'getTransitionsForJiraIssue', new: 'executeRead' }
export const JIRA_CONNECTORS = Object.keys(MOVES_TOOL) as JiraConnector[]
/** The one operation that `executeRead` is let through with. */
export const MOVES_OPERATION = 'listJiraIssueTransitions'

/** The Jira connector's tools, by their full names. `server`: how they all begin, such as `mcp__claude_ai_Atlassian__`. */
export const jiraTools = (server: string, connector: JiraConnector) => ({
  sites: `${server}getAccessibleAtlassianResources`,
  moves: `${server}${MOVES_TOOL[connector]}`,
  issue: `${server}getJiraIssue`,
  move: `${server}transitionJiraIssue`
})

export type JiraTool = keyof ReturnType<typeof jiraTools>

/**
 * What each kind of run may use: one that reads the moves and the status, one that makes the change, one that reads the status alone.
 * Claude Code is given the same tools, so a run that reads does not even have the one that changes. That one is in no list of allowed
 * tools either: the guard alone allows it (guardedRun.ts, `byGuard`).
 */
export const MAY_USE = { list: ['moves', 'issue', 'sites'], change: ['move', 'issue'], status: ['issue'] } as const satisfies Record<string, readonly JiraTool[]>
export type RunKind = keyof typeof MAY_USE

/** The one list of `fields` that a read of the issue must have: what else is in an issue, somebody wrote. */
export const STATUS_ONLY = ['status']

/** What the person chose. */
export interface Chosen {
  server: string
  connector: JiraConnector
  wants: RunKind
  /** The issue's site as a call may name it: its address, and its id once the lookup gave one. */
  cloudIds: readonly string[]
  key: string
  /** The change. Without one, none is allowed. */
  id?: string
}

const SERVER = /^mcp__[A-Za-z0-9_.-]+__$/
const SITE_ADDRESS = /^[a-z0-9][a-z0-9-]*\.atlassian\.net$/
const SITE_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

const isText = (v: unknown, pattern: RegExp): v is string => typeof v === 'string' && pattern.test(v)
/** Whether all of it is what it should be: otherwise nothing is allowed, and no run is started. */
export const isWhole = (c: Chosen): boolean =>
  isText(c.server, SERVER) &&
  Object.hasOwn(MOVES_TOOL, c.connector) &&
  Object.hasOwn(MAY_USE, c.wants) &&
  isText(c.key, ISSUE_KEY_PATTERN) &&
  (c.id === undefined || isText(c.id, MOVE_ID_PATTERN)) &&
  Array.isArray(c.cloudIds) &&
  c.cloudIds.length > 0 &&
  c.cloudIds.every((id) => isText(id, SITE_ADDRESS) || isText(id, SITE_ID))

type Fields = Record<string, unknown>
const hasOwn = (v: object, keys: string[]): boolean => {
  const own = Reflect.ownKeys(v)
  return own.length === keys.length && keys.every((k) => own.includes(k))
}
/** A plain object with exactly these fields of its own. */
const has = (v: unknown, fields: string[]): v is Fields =>
  typeof v === 'object' && v !== null && Object.getPrototypeOf(v) === Object.prototype && hasOwn(v, fields)
/** A plain list of the status alone. */
const isStatusOnly = (v: unknown): boolean =>
  Array.isArray(v) && Object.getPrototypeOf(v) === Array.prototype && hasOwn(v, ['0', 'length']) && v.length === 1 && v[0] === STATUS_ONLY[0]

/** Whether a call may run. An allowlist: a tool, a field or a value that is not named here is refused. */
export function allowsMove({ tool, input }: { tool: string; input: Record<string, unknown> }, chosen: Chosen): boolean {
  if (!isWhole(chosen)) return false
  const tools = jiraTools(chosen.server, chosen.connector)
  const isOnSite = (i: Fields): boolean => chosen.cloudIds.some((id) => id === i['cloudId'])
  const isOnIssue = (i: Fields): boolean => isOnSite(i) && i['issueIdOrKey'] === chosen.key
  const issue = ['cloudId', 'issueIdOrKey']
  const kinds: readonly JiraTool[] = MAY_USE[chosen.wants]
  switch (kinds.find((kind) => tools[kind] === tool)) {
    case 'sites':
      return has(input, [])
    case 'issue':
      return has(input, [...issue, 'fields']) && isOnIssue(input) && isStatusOnly(input['fields'])
    case 'moves': {
      if (chosen.connector === 'old') return has(input, issue) && isOnIssue(input)
      // Without a site of its own the connector takes one from the inputs, so there the key stands alone.
      if (!has(input, ['name', 'cloudId', 'inputs']) || input['name'] !== MOVES_OPERATION || !isOnSite(input)) return false
      const { inputs } = input
      return has(inputs, ['issueIdOrKey']) && inputs['issueIdOrKey'] === chosen.key
    }
    case 'move': {
      if (chosen.id === undefined || !has(input, [...issue, 'transition']) || !isOnIssue(input)) return false
      const { transition } = input
      return has(transition, ['id']) && transition['id'] === chosen.id
    }
    default:
      return false
  }
}

/** What Claude Code posts before a call; `tool_input` stays as it came, so that no field of it is lost on the way. */
const askedSchema = z.object({ hook_event_name: z.literal('PreToolUse'), tool_name: z.string(), tool_input: z.unknown(), tool_use_id: z.string().min(1) })

export interface MoveGuard {
  /** Whether the call that Claude Code asks about may run. `asked`: the body of the hook. Answers at once, so two calls at the same moment are one after the other. */
  permits(asked: unknown): boolean
  /** Which tool a call was let through for, or that it was refused; undefined for one the guard was never asked about. */
  said(callId: string): JiraTool | 'refused' | undefined
  /** Whether it was asked about any call. */
  wasAsked(): boolean
  /** The change was let through. From then on it may have been made, whatever comes back. */
  moveSent(): boolean
  /** The id that the lookup gave for the issue's own site. */
  learnSite(id: string): void
  /** From now on nothing is allowed: the run is over, or being stopped. */
  end(): void
}

/** The guard of one run: one change at most, and only until `until`, by the clock on the wall. */
export function createMoveGuard(chosen: Chosen, o: { until: number; now(): number }): MoveGuard {
  let left: Chosen = chosen
  let isOver = false
  let isSent = false
  const names = Object.entries(jiraTools(chosen.server, chosen.connector)) as Array<[JiraTool, string]>
  const answers = new Map<string, JiraTool | 'refused'>()

  function decide(tool: string, input: unknown): JiraTool | 'refused' {
    isOver ||= o.now() >= o.until
    const kind = names.find(([, name]) => name === tool)?.[0]
    if (isOver || !kind || !allowsMove({ tool, input: input as Fields }, left)) return 'refused'
    if (kind === 'move') {
      isSent = true
      left = { ...left, id: undefined }
    }
    return kind
  }

  return {
    permits(asked) {
      const call = askedSchema.safeParse(asked).data
      if (!call) return false
      const answer = decide(call.tool_name, call.tool_input)
      // A call that was let through once may have run, whatever is said when it is asked about again.
      if ((answers.get(call.tool_use_id) ?? 'refused') === 'refused') answers.set(call.tool_use_id, answer)
      return answer !== 'refused'
    },
    said: (callId) => answers.get(callId),
    wasAsked: () => answers.size > 0,
    moveSent: () => isSent,
    learnSite(id) {
      if (SITE_ID.test(id)) left = { ...left, cloudIds: [...left.cloudIds, id] }
    },
    end: () => void (isOver = true)
  }
}
