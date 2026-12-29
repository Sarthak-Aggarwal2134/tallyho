import { timingSafeEqual } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node'
import { parseHookEvent, type TdEvent } from '@shared/events'
import { ASKS_APP, asksNobody, GUARD_PATH, PLAN_PATH, QUESTION_PATH } from '../claude/plugin'
import type { HeldRequest } from '../plans/planDesk'
import { HELPER_LINES } from '../claude/prompts'
import { createCodeServer, createMcpServer, type Caller, type CodeOf, type ToolHandlers } from './mcpTools'

export type { Caller, ToolHandlers, InboxItemInput, JiraSyncInput } from './mcpTools'

export interface EventServer {
  port: number
  /**
   * Each Claude process gets its own token. A ticket's token is bound to its ticket (I3): its hooks are that ticket's
   * whatever session id they carry (/clear and /resume start a new one), and it never speaks for another ticket. Calling
   * this again for the same token records the process's current session. A watcher run's token has no ticket (R21).
   * Env and args are readable by same-user processes, so this raises the bar rather than drawing a hard boundary.
   * `code`: it has the tool `code`, for this folder. It stays when the same token is registered again.
   */
  registerSession(token: string, sessionId: string, ticketId?: string, code?: CodeOf): void
  /** A run beside the sessions: its token opens the tool `code` for this one folder, and nothing else. Its hooks and every other tool are unknown here. */
  registerReader(token: string, code: CodeOf): void
  /**
   * A run that is asked about before each of its tool calls (writeGuardPlugin). `permits` gets what Claude Code posted, and only
   * `true` lets the call go on, to Claude Code's own permission check. `byGuard`: tools that no rule allows (guardedRun.ts), so that a
   * call of them which it lets through is allowed there too. The token opens the guard's route alone: neither the hooks nor the app's tools know it.
   */
  registerGuard(token: string, permits: (asked: unknown) => boolean, byGuard?: readonly string[]): void
  /** Of any kind. */
  revokeSession(token: string): void
  close(): Promise<void>
}

export interface EventServerOptions {
  /** A hook event from a ticket's process, with the ticket its token is bound to, and the body that it was made of. */
  onEvent(e: TdEvent, ticketId: string, body: unknown): void | Promise<void>
  /** What Claude is to read along with the prompt that this event is about. Asked at once, since Claude Code waits for the answer. */
  contextFor?(e: TdEvent, ticketId: string): string | undefined
  tools: ToolHandlers
  /** A plan that a ticket's process presents. Its request stays open until this answers it, or the process's token ends. */
  onPlan?(request: HeldRequest): void
  /** The same for each question of a ticket's process whether a tool may be used, plans among them. */
  onQuestion?(request: HeldRequest): void
  port?: number
}

const MAX_BODY_BYTES = 1_048_576

/**
 * Longer than a check ever waits for its look (WAIT_LIMIT_MS in codeWatch.ts), so that nobody writes down as seen before a check what was
 * seen after it began, and shorter than Claude Code waits for a hook (plugin.ts).
 */
export const HOOK_WAIT_MS = 2500

/** Never rejects. */
async function atMost(ms: number, work: void | Promise<void>): Promise<void> {
  if (work === undefined) return
  let timer: ReturnType<typeof setTimeout> | undefined
  await Promise.race([work.catch(() => undefined), new Promise((r) => (timer = setTimeout(r, ms)))])
  clearTimeout(timer)
}

class BodyTooLargeError extends Error {}

/** Refuses a call, whatever the user's permission rules say (hooks docs: a deny goes before every other decision). */
const DENY = JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Tallyho allows only the calls it asked for, each exactly as written.' }
})

/** The tool of a call that Claude Code asks about. */
const toolOf = (asked: unknown): unknown => (typeof asked === 'object' && asked !== null && 'tool_name' in asked ? asked.tool_name : undefined)

/** Allows a call that no rule allows. Rules that deny or ask still go before it (Claude Code docs, permissions, "Extend permissions with hooks"). */
const ALLOW = JSON.stringify({
  hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'The user clicked for this one call in the Tallyho app.' }
})

/** Adds text to what Claude reads with a prompt, or a helper at its start, and decides nothing (hooks docs, "UserPromptSubmit", "SubagentStart"). */
const withContext = (hookEventName: 'UserPromptSubmit' | 'SubagentStart', additionalContext: string): string => JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext } })

/** Claude Code starts helpers of its own too, such as the one that sums up a conversation: they have no type, and look for nothing. */
const hasType = (body: unknown): boolean => typeof body === 'object' && body !== null && 'agent_type' in body && typeof body.agent_type === 'string' && body.agent_type !== ''

/** What a request's bearer token was issued for; tokens are random 256-bit values, compared in constant time. */
function holderOf<T>(header: string | undefined, tokens: Map<string, T>): T | undefined {
  const given = Buffer.from(header ?? '')
  let found: T | undefined
  for (const [token, holder] of tokens) {
    const want = Buffer.from(`Bearer ${token}`)
    if (want.length === given.length && timingSafeEqual(want, given)) found = holder
  }
  return found
}

async function readBody(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buf = chunk as Buffer
    size += buf.length
    if (size > MAX_BODY_BYTES) throw new BodyTooLargeError()
    chunks.push(buf)
  }
  return Buffer.concat(chunks).toString('utf8')
}

function send(res: http.ServerResponse, status: number, body?: string): void {
  if (res.headersSent) return
  res.writeHead(status, body === undefined ? {} : { 'content-type': 'application/json' }).end(body)
}

/** Answer 413 right away, then discard the rest of the upload so the client sees the response, not a reset. */
function rejectTooLarge(req: http.IncomingMessage, res: http.ServerResponse): void {
  send(res, 413)
  req.resume()
}

export async function startEventServer(opts: EventServerOptions): Promise<EventServer> {
  const tokens = new Map<string, Caller>()
  const readers = new Map<string, CodeOf>()
  const guards = new Map<string, { permits(asked: unknown): boolean; byGuard: readonly string[] }>()
  /** What lets go of the plans and questions that wait, each with the token of its process. */
  const waiting = new Map<() => void, string>()

  /** Fails closed: always a 200 with an answer Claude Code understands, and every way out but one is a refusal. */
  async function guard(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    let answer = DENY
    try {
      const isReadable = req.method === 'POST' && !(Number(req.headers['content-length']) > MAX_BODY_BYTES)
      const asked: unknown = isReadable ? JSON.parse(await readBody(req)) : undefined
      // Looked up only now: a run that ended while its question was on the way is not answered any more.
      const its = isReadable ? holderOf(req.headers.authorization, guards) : undefined
      // {} is no decision: Claude Code's own permission check comes next. "allow" is only for a call that the user clicked for.
      if (its?.permits(asked) === true) answer = its.byGuard.some((t) => t === toolOf(asked)) ? ALLOW : '{}'
    } catch {
      answer = DENY
    }
    send(res, 200, answer)
    req.resume()
  }

  /**
   * A request that stays open until `onHeld` answers it. Whatever cannot be used gets {}, which is no decision: the question stays in the
   * terminal. Never an error, and nothing here can allow anything: the answer is `onHeld`'s.
   */
  async function hold(req: http.IncomingMessage, res: http.ServerResponse, onHeld: ((request: HeldRequest) => void) | undefined): Promise<void> {
    if (holderOf(req.headers.authorization, tokens) === undefined) return send(res, 401)
    let body: unknown
    try {
      body = Number(req.headers['content-length']) > MAX_BODY_BYTES ? undefined : JSON.parse(await readBody(req))
    } catch {
      body = undefined
    }
    req.resume()
    // Looked up again: the process may have ended while its question was on the way.
    const ticketId = holderOf(req.headers.authorization, tokens)?.ticketId
    if (body === undefined || ticketId === undefined || !onHeld) return send(res, 200, '{}')
    let isOver = false
    let gone = (): void => undefined
    const end = (): boolean => {
      if (isOver) return false
      isOver = true
      waiting.delete(letGo)
      return true
    }
    const letGo = (): void => {
      if (!end()) return
      if (!res.destroyed) send(res, 200, '{}')
      gone()
    }
    waiting.set(letGo, (req.headers.authorization ?? '').slice('Bearer '.length))
    // Claude Code has closed it, by its own time limit or as it ended.
    res.on('close', letGo)
    onHeld({
      ticketId,
      body,
      answer(json) {
        if (res.destroyed || !end()) return false
        send(res, 200, json)
        return true
      },
      onGone: (cb) => void (gone = cb)
    })
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0] ?? ''
    if (path === GUARD_PATH) return guard(req, res)
    if (path === PLAN_PATH) return hold(req, res, opts.onPlan)
    if (path === QUESTION_PATH) return hold(req, res, opts.onQuestion)
    const hookMatch = /^\/hook\/([^/]+)$/.exec(path)
    const isMcp = path === '/mcp'
    if (!hookMatch && !isMcp) return send(res, 404)
    const caller = holderOf(req.headers.authorization, tokens)
    const reader = isMcp && caller === undefined ? holderOf(req.headers.authorization, readers) : undefined
    if (caller === undefined && reader === undefined) return send(res, 401)

    // Fast reject on declared size; the reader enforces the limit on the actual stream.
    const declared = Number(req.headers['content-length'])
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return rejectTooLarge(req, res)

    let raw: string
    try {
      raw = await readBody(req)
    } catch (err) {
      if (err instanceof BodyTooLargeError) return rejectTooLarge(req, res)
      throw err
    }

    let parsed: unknown
    try {
      parsed = raw === '' ? undefined : JSON.parse(raw)
    } catch {
      // A bad hook body must never block Claude; a bad MCP body is a client error.
      return hookMatch ? send(res, 200, '{}') : send(res, 400)
    }

    if (hookMatch && caller) {
      // A helper does not get the prompt of its session. The start of one is no event of the log: its first call is.
      if (hookMatch[1] === 'SubagentStart') return send(res, 200, caller.code && opts.tools.askCode && hasType(parsed) ? withContext('SubagentStart', HELPER_LINES) : '{}')
      // The desk behind `QUESTION_PATH` allows it at the same moment: no question, so nothing for the log, the list or an alert.
      if (hookMatch[1] === 'PermissionRequest' && req.url === `${path}?${ASKS_APP}` && asksNobody(parsed)) return send(res, 200, '{}')
      const event = parseHookEvent(decodeURIComponent(hookMatch[1] ?? ''), parsed, Date.now())
      // A ticket's token speaks for its ticket only, in any conversation; a watcher run has no hooks, so its are dropped.
      // Claude is never blocked either way.
      if (!event || caller.ticketId === undefined) return send(res, 200, '{}')
      // For a check it waits until the app has seen the code, and goes on after HOOK_WAIT_MS whatever comes of that.
      await atMost(HOOK_WAIT_MS, opts.onEvent(event, caller.ticketId, parsed))
      const context = event.kind === 'prompt' ? opts.contextFor?.(event, caller.ticketId) : undefined
      return send(res, 200, context === undefined ? '{}' : withContext('UserPromptSubmit', context))
    }

    // Identity is the token's, never anything the request says.
    const hasNotes = caller?.ticketId !== undefined && (await Promise.resolve(opts.tools.wantsNotes?.()).catch(() => false)) === true
    const mcp = caller ? createMcpServer(opts.tools, caller, hasNotes) : reader && opts.tools.askCode && createCodeServer(opts.tools.askCode, reader)
    if (!mcp) return send(res, 404)
    const transport = new NodeStreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.on('close', () => {
      void transport.close()
      void mcp.close()
    })
    await mcp.connect(transport)
    await transport.handleRequest(req, res, parsed)
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch(() => send(res, 500))
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolve())
  })

  return {
    port: (server.address() as AddressInfo).port,
    registerSession(token, sessionId, ticketId, code = tokens.get(token)?.code) {
      tokens.set(token, { sessionId, ...(ticketId !== undefined && { ticketId }), ...(code && { code }) })
    },
    registerReader: (token, code) => void readers.set(token, code),
    registerGuard: (token, permits, byGuard = []) => void guards.set(token, { permits, byGuard }),
    revokeSession(token) {
      tokens.delete(token)
      guards.delete(token)
      readers.delete(token)
      for (const [letGo, of] of [...waiting]) if (of === token) letGo()
    },
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()))
        server.closeAllConnections()
      })
  }
}
