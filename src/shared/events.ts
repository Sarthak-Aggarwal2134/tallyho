import * as z from 'zod'
import { DOUBT, isCheck, mayBeTests, type DoubtName } from './testing/command'
import { NEVER_BEGAN, readCounts, readNeverBegan, readTrouble, type NeverBegan, type TestCounts, type Trouble } from './testing/counts'
import { clip } from './text'

export interface BackgroundTask {
  id: string
  type: string
  status: string
  description?: string
  agentType?: string
}

export type TdEvent =
  /** `clear`: the same process went on in a new conversation (/clear, /resume), seen as a new session id. `inPlanMode`: the process was started so. */
  | { kind: 'session-launched'; at: number; sessionId: string; mode: 'new' | 'resume' | 'clear'; inPlanMode?: true | undefined }
  | { kind: 'prompt'; at: number; sessionId: string; text: string; fromHelper: boolean }
  | {
      kind: 'tool-start'
      at: number
      sessionId: string
      toolUseId: string
      tool: string
      input: Record<string, unknown>
      agentId?: string
      agentType?: string
      model?: string
      /** The hook's `effort.level`, e.g. "medium". */
      effort?: string
      /** Of a command that the log has cut for the files that it writes on the way: the line around them (`lineToKeep()` in testing/command.ts). */
      line?: string
      /** Of a command: the folder it begins in. Never stored: main makes `dir` of a `code-seen` from it. */
      cwd?: string
    }
  | {
      kind: 'tool-end'
      at: number
      sessionId: string
      toolUseId: string
      tool: string
      agentId?: string
      agentType?: string
      launchedAgentId?: string
      durationMs?: number
      /** False for a call that failed or was interrupted. Absent in events stored before v1.2. */
      ok?: boolean
      /** A failed call's first line, clipped; the rest of its output is never stored, as it can hold private text. */
      error?: string
      /**
       * Of a command: how it ended. Only `whole` says that its own end was seen. `unsaid`: Claude Code did not tell in a way that the app knows. Absent
       * in events of an app that kept no results, and until 29 December 2026 also in the place of `unsaid`.
       */
      end?: 'whole' | 'cut-off' | 'background' | 'unsaid'
      /** Of a check (testing/command.ts): the numbers it printed. */
      counts?: TestCounts
      /** Of a check: what its output says against an end that went well. */
      says?: Trouble
      /** Of a check that ended with an error: it never began to test, and why. */
      neverBegan?: NeverBegan
      /** Of a command: what really ran. Never stored: main compares it with what the call began with (`isOther`). */
      command?: string
      /** Another command ran than the call began with, as a hook of the user can change it. */
      isOther?: true
    }
  /**
   * What the app saw when a check began and when it was over (main/testing/codeWatch.ts). `tree`: the fingerprint of the code in
   * the ticket's folder; without one the app could not look. `dir`: where in that folder the check ran, by real paths; absent
   * when it ran anywhere else, or where the app does not see the code. At the start also what main read about the command
   * (main/testing/place.ts): `doubt`, why its end proves nothing; `script`, what came of the script of package.json that it runs,
   * where the doubt is about that script when it is `doubted`; `isTest`, that the script runs tests; `runs`, the one plain command that it comes
   * down to.
   */
  | { kind: 'code-seen'; at: number; sessionId: string; toolUseId: string; when: 'start' | 'end'; tree?: string; dir?: string; place?: string; doubt?: DoubtName; script?: 'followed' | 'doubted'; isTest?: true; runs?: string }
  | { kind: 'helper-stop'; at: number; sessionId: string; agentId: string; agentType: string; lastMessage?: string }
  | { kind: 'turn-stop'; at: number; sessionId: string; lastMessage?: string; backgroundTasks: BackgroundTask[]; model?: string; effort?: string }
  /**
   * `input`: the hook's `tool_input`, equal to that of the call it is about; the hook names no call. `agentId`: the helper that
   * asks, absent when Main asks. Both are absent in events stored before v1.2.
   */
  | { kind: 'permission-request'; at: number; sessionId: string; tool?: string; input?: Record<string, unknown>; agentId?: string }
  /**
   * The user has answered a question in the app (main/questions/questionDesk.ts), `question` being its id in openQuestions.ts. Not from Claude Code,
   * which tells of nothing until the call is over. An app that does not know this event leaves it out, and the ticket "needs you" until then.
   */
  | { kind: 'question-answered'; at: number; sessionId: string; question: string; said: 'yes' | 'no' }
  | { kind: 'notification'; at: number; sessionId: string; notificationType?: string; message?: string }
  | { kind: 'session-end'; at: number; sessionId: string; reason?: string }
  /** Claude Code is asking for input on behalf of an MCP server (Elicitation hook). */
  | { kind: 'elicitation'; at: number; sessionId: string; message?: string }
  /** The turn ended on an API error instead of Stop (StopFailure hook). */
  | {
      kind: 'turn-failed'
      at: number
      sessionId: string
      error?: string
      /** With `model_not_found`: Claude Code's own words about the model, one line. */
      message?: string
    }
  /** The session goes on with another model: of the user, or of Claude Code itself (PostModelSwitch hook). */
  | { kind: 'model-switched'; at: number; sessionId: string; model: string }
  /** The turn was interrupted (Interrupt hook). */
  | { kind: 'interrupt'; at: number; sessionId: string; source?: string; reason?: string }
  | { kind: 'summary-updated'; at: number; sessionId: string }
  /**
   * Claude Code is about to make the conversation shorter, or has (PreCompact and PostCompact hooks): no turn, and nothing that follows a
   * session changes by it. The summary that it goes on with is not here, but in the ticket's checkpoint (main/memory/).
   */
  | { kind: 'memory-shortening'; at: number; sessionId: string; by?: 'manual' | 'auto' | undefined }
  | { kind: 'memory-shortened'; at: number; sessionId: string; by?: 'manual' | 'auto' | undefined }

const base = { session_id: z.string() }
const optStr = z.string().optional()
/** The input of a permission request: a bad one is left out, as the question matters more. */
const requestInput = z.record(z.string(), z.unknown()).optional().catch(undefined)

const backgroundTask = z.looseObject({
  id: z.string(),
  type: z.string(),
  status: z.string(),
  description: optStr,
  agent_type: optStr
})

/** Who made the memory shorter: the user with /compact, or Claude Code by itself. */
const shortenedBy = z.enum(['manual', 'auto']).optional().catch(undefined)

const schemas = {
  SessionStart: z.looseObject({ ...base, source: optStr }),
  UserPromptSubmit: z.looseObject({ ...base, prompt: z.string() }),
  PreToolUse: z.looseObject({
    ...base,
    tool_name: z.string(),
    tool_use_id: z.string(),
    tool_input: z.record(z.string(), z.unknown()).optional(),
    cwd: optStr.catch(undefined),
    agent_id: optStr,
    agent_type: optStr,
    model: optStr,
    effort: z.looseObject({ level: optStr }).optional()
  }),
  PostToolUse: z.looseObject({
    ...base,
    tool_name: z.string(),
    tool_use_id: z.string(),
    tool_input: z.unknown().optional(),
    tool_response: z.unknown().optional(),
    agent_id: optStr,
    agent_type: optStr,
    duration_ms: z.number().optional()
  }),
  // Only the ids can reject it: a call with an odd `error` or `duration_ms` still has to end.
  PostToolUseFailure: z.looseObject({
    ...base,
    tool_name: z.string(),
    tool_use_id: z.string(),
    tool_input: z.unknown().optional(),
    error: z.unknown().optional(),
    is_interrupt: z.unknown().optional(),
    agent_id: optStr,
    agent_type: optStr,
    duration_ms: z.unknown().optional()
  }),
  SubagentStop: z.looseObject({
    ...base,
    agent_id: z.string(),
    agent_type: z.string(),
    last_assistant_message: optStr
  }),
  Stop: z.looseObject({
    ...base,
    last_assistant_message: optStr,
    background_tasks: z.array(backgroundTask).optional(),
    // An odd one costs only itself: that the turn is over matters more.
    model: optStr.catch(undefined),
    effort: z.looseObject({ level: optStr }).optional().catch(undefined)
  }),
  PermissionRequest: z.looseObject({ ...base, tool_name: optStr, tool_input: requestInput, agent_id: optStr }),
  Notification: z.looseObject({ ...base, notification_type: optStr, message: optStr }),
  SessionEnd: z.looseObject({ ...base, reason: optStr }),
  Elicitation: z.looseObject({ ...base, message: optStr }),
  StopFailure: z.looseObject({ ...base, error: optStr, last_assistant_message: z.unknown().optional() }),
  PostModelSwitch: z.looseObject({ ...base, to_model: z.string().min(1), agent_id: optStr }),
  Interrupt: z.looseObject({ ...base, source: optStr, reason: optStr }),
  Compact: z.looseObject({ ...base, trigger: shortenedBy, agent_id: optStr })
}

const nonEmpty = (s: string | undefined): string | undefined => (s ? s : undefined)

/** The trailer Claude Code appends to an Agent result: at the start of a line; the last one wins over any quoted earlier. */
const AGENT_ID_TRAILER = /^agentId:\s*([\w-]+)/gm

function textOf(response: unknown): string | undefined {
  if (typeof response === 'string') return response
  if (!Array.isArray(response)) return undefined
  const parts: string[] = []
  for (const block of response) {
    if (typeof block !== 'object' || block === null) continue
    const b = block as Record<string, unknown>
    if (b['type'] === 'text' && typeof b['text'] === 'string') parts.push(b['text'])
  }
  return parts.join('\n')
}

function launchedAgentId(response: unknown): string | undefined {
  if (typeof response === 'object' && response !== null && !Array.isArray(response)) {
    const id = (response as Record<string, unknown>)['agentId']
    return typeof id === 'string' && id ? id : undefined
  }
  const text = textOf(response)
  if (!text) return undefined
  let last: string | undefined
  for (const m of text.matchAll(AGENT_ID_TRAILER)) last = m[1]
  return last
}

const MAX_ERROR = 300

function firstLine(error: unknown): string | undefined {
  if (typeof error !== 'string') return undefined
  return nonEmpty(clip(error.split(/\r\n|\r|\n/, 1)[0] ?? '', MAX_ERROR))
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** What a Bash call ran, and how that ended. A shape that is not known says nothing. */
function endOfCommand(input: unknown, o: { response: unknown } | { error: unknown; isInterrupt: unknown }): Partial<Extract<TdEvent, { kind: 'tool-end' }>> {
  const command = isRecord(input) && typeof input['command'] === 'string' ? input['command'] : undefined
  if (command === undefined) return {}
  // A long output is kept in a file, and only its beginning comes along.
  const isPiece = 'response' in o && isRecord(o.response) && Object.entries(o.response).some(([key, v]) => /persisted/i.test(key) && Boolean(v))
  const about = (end: 'whole' | 'cut-off' | 'background' | undefined, output: string, code?: number) => {
    const how = { command, end: end ?? ('unsaid' as const) }
    if (!isCheck(command) && !mayBeTests(command)) return how
    const counts = readCounts(output)
    const says = readTrouble(output) ?? (isPiece ? 'cut' : undefined)
    const neverBegan = end === 'whole' && code !== undefined && !counts ? readNeverBegan(output, code) : undefined
    return { ...how, ...(counts && { counts }), ...(says && { says }), ...(neverBegan && { neverBegan }) }
  }
  if ('error' in o) {
    const error = typeof o.error === 'string' ? o.error : ''
    const code = /^Exit code (\d+)/.exec(error)?.[1]
    // From 128 on a signal ended it, and with 124 the time that it was given.
    const isCut = o.isInterrupt === true || Number(code) >= 128 || (code === '124' && /\btimeout\b/.test(command)) || /^[^\n]*timed out/i.test(error)
    return about(isCut ? 'cut-off' : code === undefined ? undefined : 'whole', error, code === undefined ? undefined : Number(code))
  }
  const r = isRecord(o.response) ? o.response : {}
  const says = (what: RegExp): boolean => Object.entries(r).some(([key, v]) => what.test(key) && v !== undefined && v !== null && v !== false && v !== '')
  const output = [r['stdout'], r['stderr']].filter((t) => typeof t === 'string').join('\n')
  if ((isRecord(input) && input['run_in_background'] === true) || says(/background/i)) return about('background', output)
  if (r['interrupted'] === true || says(/timed?_?out/i)) return about('cut-off', output)
  // With a "return code interpretation" it did not end with 0.
  return about(typeof r['stdout'] === 'string' && r['interrupted'] === false && !says(/returnCode/i) ? 'whole' : undefined, output)
}

/** Converts a Claude Code hook payload into a typed event. Never throws; null for unknown events or bad bodies. */
export function parseHookEvent(hookEventName: string, body: unknown, at: number): TdEvent | null {
  try {
    switch (hookEventName) {
      case 'SessionStart': {
        const r = schemas.SessionStart.safeParse(body)
        if (!r.success) return null
        return { kind: 'session-launched', at, sessionId: r.data.session_id, mode: r.data.source === 'resume' ? 'resume' : 'new' }
      }
      case 'UserPromptSubmit': {
        const r = schemas.UserPromptSubmit.safeParse(body)
        if (!r.success) return null
        return {
          kind: 'prompt',
          at,
          sessionId: r.data.session_id,
          text: r.data.prompt,
          fromHelper: r.data.prompt.startsWith('<agent-message')
        }
      }
      case 'PreToolUse': {
        const r = schemas.PreToolUse.safeParse(body)
        if (!r.success) return null
        const d = r.data
        const e: TdEvent = {
          kind: 'tool-start',
          at,
          sessionId: d.session_id,
          toolUseId: d.tool_use_id,
          tool: d.tool_name,
          input: d.tool_input ?? {}
        }
        if (nonEmpty(d.agent_id)) e.agentId = d.agent_id
        if (nonEmpty(d.agent_type)) e.agentType = d.agent_type
        if (nonEmpty(d.model)) e.model = d.model
        if (nonEmpty(d.effort?.level)) e.effort = d.effort?.level
        if (d.tool_name === 'Bash' && nonEmpty(d.cwd)) e.cwd = d.cwd
        return e
      }
      case 'PostToolUse': {
        const r = schemas.PostToolUse.safeParse(body)
        if (!r.success) return null
        const d = r.data
        const e: TdEvent = { kind: 'tool-end', at, sessionId: d.session_id, toolUseId: d.tool_use_id, tool: d.tool_name, ok: true }
        if (nonEmpty(d.agent_id)) e.agentId = d.agent_id
        if (nonEmpty(d.agent_type)) e.agentType = d.agent_type
        if (d.tool_name === 'Agent') {
          const launched = launchedAgentId(d.tool_response)
          if (launched) e.launchedAgentId = launched
        }
        if (d.duration_ms !== undefined) e.durationMs = d.duration_ms
        if (d.tool_name === 'Bash') Object.assign(e, endOfCommand(d.tool_input, { response: d.tool_response }))
        return e
      }
      case 'PostToolUseFailure': {
        const r = schemas.PostToolUseFailure.safeParse(body)
        if (!r.success) return null
        const d = r.data
        const e: TdEvent = { kind: 'tool-end', at, sessionId: d.session_id, toolUseId: d.tool_use_id, tool: d.tool_name, ok: false }
        if (nonEmpty(d.agent_id)) e.agentId = d.agent_id
        if (nonEmpty(d.agent_type)) e.agentType = d.agent_type
        const error = firstLine(d.error)
        if (error !== undefined) e.error = error
        if (typeof d.duration_ms === 'number') e.durationMs = d.duration_ms
        if (d.tool_name === 'Bash') Object.assign(e, endOfCommand(d.tool_input, { error: d.error, isInterrupt: d.is_interrupt }))
        return e
      }
      case 'SubagentStop': {
        const r = schemas.SubagentStop.safeParse(body)
        if (!r.success) return null
        const e: TdEvent = {
          kind: 'helper-stop',
          at,
          sessionId: r.data.session_id,
          agentId: r.data.agent_id,
          agentType: r.data.agent_type
        }
        // One without a type is Claude Code's own and shown nowhere. The one that makes the memory shorter hands over all of the summary.
        if (r.data.last_assistant_message !== undefined && r.data.agent_type !== '') e.lastMessage = r.data.last_assistant_message
        return e
      }
      case 'Stop': {
        const r = schemas.Stop.safeParse(body)
        if (!r.success) return null
        const e: TdEvent = {
          kind: 'turn-stop',
          at,
          sessionId: r.data.session_id,
          backgroundTasks: (r.data.background_tasks ?? []).map((t) => {
            const task: BackgroundTask = { id: t.id, type: t.type, status: t.status }
            if (t.description !== undefined) task.description = t.description
            if (t.agent_type !== undefined) task.agentType = t.agent_type
            return task
          })
        }
        if (r.data.last_assistant_message !== undefined) e.lastMessage = r.data.last_assistant_message
        if (nonEmpty(r.data.model)) e.model = r.data.model
        if (nonEmpty(r.data.effort?.level)) e.effort = r.data.effort?.level
        return e
      }
      case 'PermissionRequest': {
        const r = schemas.PermissionRequest.safeParse(body)
        if (!r.success) return null
        const e: TdEvent = { kind: 'permission-request', at, sessionId: r.data.session_id }
        if (r.data.tool_name !== undefined) e.tool = r.data.tool_name
        if (r.data.tool_input !== undefined) e.input = r.data.tool_input
        if (nonEmpty(r.data.agent_id)) e.agentId = r.data.agent_id
        return e
      }
      case 'Notification': {
        const r = schemas.Notification.safeParse(body)
        if (!r.success) return null
        const e: TdEvent = { kind: 'notification', at, sessionId: r.data.session_id }
        if (r.data.notification_type !== undefined) e.notificationType = r.data.notification_type
        if (r.data.message !== undefined) e.message = r.data.message
        return e
      }
      case 'SessionEnd': {
        const r = schemas.SessionEnd.safeParse(body)
        if (!r.success) return null
        const e: TdEvent = { kind: 'session-end', at, sessionId: r.data.session_id }
        if (r.data.reason !== undefined) e.reason = r.data.reason
        return e
      }
      case 'Elicitation': {
        const r = schemas.Elicitation.safeParse(body)
        if (!r.success) return null
        const e: TdEvent = { kind: 'elicitation', at, sessionId: r.data.session_id }
        if (r.data.message !== undefined) e.message = r.data.message
        return e
      }
      case 'StopFailure': {
        const r = schemas.StopFailure.safeParse(body)
        if (!r.success) return null
        const e: TdEvent = { kind: 'turn-failed', at, sessionId: r.data.session_id }
        if (r.data.error !== undefined) e.error = r.data.error
        const said = r.data.error === 'model_not_found' ? firstLine(r.data.last_assistant_message) : undefined
        if (said !== undefined) e.message = said
        return e
      }
      case 'PostModelSwitch': {
        const r = schemas.PostModelSwitch.safeParse(body)
        if (!r.success || nonEmpty(r.data.agent_id)) return null
        return { kind: 'model-switched', at, sessionId: r.data.session_id, model: r.data.to_model }
      }
      case 'Interrupt': {
        const r = schemas.Interrupt.safeParse(body)
        if (!r.success) return null
        const e: TdEvent = { kind: 'interrupt', at, sessionId: r.data.session_id }
        if (r.data.source !== undefined) e.source = r.data.source
        if (r.data.reason !== undefined) e.reason = r.data.reason
        return e
      }
      case 'PreCompact':
      case 'PostCompact': {
        const r = schemas.Compact.safeParse(body)
        // A helper has a memory of its own, which is not the ticket's.
        if (!r.success || nonEmpty(r.data.agent_id)) return null
        return { kind: hookEventName === 'PreCompact' ? 'memory-shortening' : 'memory-shortened', at, sessionId: r.data.session_id, ...(r.data.trigger && { by: r.data.trigger }) }
      }
      default:
        return null
    }
  } catch {
    return null
  }
}

const sid = { at: z.number(), sessionId: z.string() }

/** Validates an event read back from disk. Mirrors `TdEvent`. */
export const tdEventSchema: z.ZodType<TdEvent> = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('session-launched'), ...sid, mode: z.enum(['new', 'resume', 'clear']), inPlanMode: z.literal(true).optional().catch(undefined) }),
  z.object({ kind: z.literal('prompt'), ...sid, text: z.string(), fromHelper: z.boolean() }),
  z.object({
    kind: z.literal('tool-start'),
    ...sid,
    toolUseId: z.string(),
    tool: z.string(),
    input: z.record(z.string(), z.unknown()),
    line: optStr.catch(undefined),
    agentId: optStr,
    agentType: optStr,
    model: optStr,
    effort: optStr
  }),
  z.object({
    kind: z.literal('tool-end'),
    ...sid,
    toolUseId: z.string(),
    tool: z.string(),
    agentId: optStr,
    agentType: optStr,
    launchedAgentId: optStr,
    durationMs: z.number().optional(),
    ok: z.boolean().optional(),
    error: optStr,
    // An odd one costs only itself, and then nothing has passed.
    end: z.enum(['whole', 'cut-off', 'background', 'unsaid']).optional().catch(undefined),
    counts: z
      .object({ passed: z.number(), failed: z.number(), skipped: z.number().optional(), runs: z.number(), of: z.literal('packages').optional() })
      .optional()
      .catch(undefined),
    // A word of a newer version speaks against the run too.
    says: z.enum(['errors', 'nothing', 'cut']).optional().catch('cut'),
    neverBegan: z.enum(NEVER_BEGAN).optional().catch('start'),
    isOther: z.literal(true).optional()
  }),
  z.object({
    kind: z.literal('code-seen'),
    ...sid,
    toolUseId: z.string(),
    when: z.enum(['start', 'end']),
    tree: optStr,
    dir: optStr,
    place: optStr.catch(undefined),
    doubt: z
      .enum(Object.keys(DOUBT) as [DoubtName, ...DoubtName[]])
      .optional()
      .catch('shell'),
    script: z.enum(['followed', 'doubted']).optional().catch('doubted'),
    isTest: z.literal(true).optional().catch(true),
    runs: optStr.catch(undefined)
  }),
  z.object({
    kind: z.literal('helper-stop'),
    ...sid,
    agentId: z.string(),
    agentType: z.string(),
    lastMessage: optStr
  }),
  z.object({
    kind: z.literal('turn-stop'),
    ...sid,
    model: optStr,
    effort: optStr,
    lastMessage: optStr,
    backgroundTasks: z.array(
      z.object({
        id: z.string(),
        type: z.string(),
        status: z.string(),
        description: optStr,
        agentType: optStr
      })
    )
  }),
  z.object({ kind: z.literal('permission-request'), ...sid, tool: optStr, input: requestInput, agentId: optStr }),
  z.object({ kind: z.literal('question-answered'), ...sid, question: z.string(), said: z.enum(['yes', 'no']) }),
  z.object({ kind: z.literal('notification'), ...sid, notificationType: optStr, message: optStr }),
  z.object({ kind: z.literal('session-end'), ...sid, reason: optStr }),
  z.object({ kind: z.literal('elicitation'), ...sid, message: optStr }),
  z.object({ kind: z.literal('turn-failed'), ...sid, error: optStr, message: optStr }),
  z.object({ kind: z.literal('model-switched'), ...sid, model: z.string() }),
  z.object({ kind: z.literal('interrupt'), ...sid, source: optStr, reason: optStr }),
  z.object({ kind: z.literal('summary-updated'), ...sid }),
  z.object({ kind: z.literal('memory-shortening'), ...sid, by: shortenedBy }),
  z.object({ kind: z.literal('memory-shortened'), ...sid, by: shortenedBy })
])
