// One `claude -p` process, no pty. Its input is closed, or has what the app writes at its start and ends there, so nothing is ever typed
// into Claude Code. It runs in its own process group, and is killed (with any children) when its time is over. Shared by the watcher's
// checks, the runs for a Jira status, and the board.
import { spawn } from 'node:child_process'
import type { Readable, Writable } from 'node:stream'
import * as z from 'zod'
import type { RunKind } from '@shared/appUsage'
import { hearLine } from '../usage/claude'
import { startMeter } from '../usage/meter'
import { guardFor, killGroup } from './crashGuard'

/** After a kill, stop waiting for the pipes to close (a stray child could hold them). */
const CLOSE_GRACE_MS = 5000
const STDERR_TAIL = 2000
const MAX_LINE = 16 * 1024 * 1024

/**
 * A run waits up to 30 seconds for the user's connectors before it begins (Claude Code docs, env-vars). Without this one that
 * was still loading had no tools in that run. Not for ticket sessions: a person waits for those.
 */
export const WAIT_FOR_CONNECTORS = { MCP_CONNECTION_NONBLOCKING: '0', MCP_CONNECT_TIMEOUT_MS: '30000' }

/** What Claude Code puts before the names of a server's tools: "claude.ai Slack" becomes "mcp__claude_ai_Slack__". */
export const prefixOf = (server: string): string => `mcp__${server.replace(/[^A-Za-z0-9_-]/g, '_')}__`

// stream-json lines (a process boundary): only the fields read here are checked.
export const initLine = z.object({
  type: z.literal('system'),
  subtype: z.literal('init'),
  tools: z.array(z.string()),
  mcp_servers: z.array(z.object({ name: z.string(), status: z.string() }).nullable().catch(null)).catch([]),
  /** The plugins that loaded; absent when the line does not say (headless docs). */
  plugins: z.array(z.object({ name: z.string() }).nullable().catch(null)).optional().catch(undefined)
})
export const toolUse = z.object({ type: z.literal('tool_use'), id: z.string().optional(), name: z.string(), input: z.unknown() })
export const assistantLine = z.object({ type: z.literal('assistant'), message: z.object({ content: z.array(z.unknown()) }) })
export const toolResult = z.object({ type: z.literal('tool_result'), tool_use_id: z.string(), is_error: z.boolean().optional(), content: z.unknown() })
export const userLine = z.object({ type: z.literal('user'), message: z.object({ content: z.array(z.unknown()) }) })
export const resultLine = z.object({
  type: z.literal('result'),
  subtype: z.string(),
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  errors: z.array(z.string()).optional(),
  // Tool calls the permission mode refused: { tool_name, tool_use_id, tool_input } in the SDK docs.
  permission_denials: z.array(z.unknown()).optional()
})
const textBlock = z.object({ text: z.string() })
/** The texts of a tool's result, one for each block. */
export const textsOf = (content: unknown): string[] =>
  typeof content === 'string' ? [content] : Array.isArray(content) ? content.map((c) => textBlock.safeParse(c).data?.text ?? '') : []

/** Each text of a result that is JSON. A notice of the connector can stand beside it. */
export const jsonIn = (content: unknown): unknown[] =>
  textsOf(content).flatMap((text) => {
    try {
      return [JSON.parse(text) as unknown]
    } catch {
      return []
    }
  })

/** What one line of a run's output says. Undefined for one that is no JSON. */
export interface StreamLine {
  /** The first line: what is there. */
  init?: z.infer<typeof initLine>
  calls: Array<z.infer<typeof toolUse> & { id: string }>
  results: Array<z.infer<typeof toolResult>>
  /** The last line. */
  result?: z.infer<typeof resultLine>
}
export function readStreamLine(line: string): StreamLine | undefined {
  let json: unknown
  try {
    json = JSON.parse(line)
  } catch {
    return undefined
  }
  const [init, result] = [initLine.safeParse(json).data, resultLine.safeParse(json).data]
  const calls = (assistantLine.safeParse(json).data?.message.content ?? []).flatMap((block) => {
    const { data: use } = toolUse.safeParse(block)
    return use?.id === undefined ? [] : [{ ...use, id: use.id }]
  })
  const results = (userLine.safeParse(json).data?.message.content ?? []).flatMap((block) => toolResult.safeParse(block).data ?? [])
  return { ...(init && { init }), calls, results, ...(result && { result }) }
}

/** Why a tool of this server is not in the first line. `server`: how its tools begin. `changed`: it is there, with other tools. */
export function whyAbsent({ mcp_servers }: z.infer<typeof initLine>, server: string): 'loading' | 'signed-out' | 'changed' | 'gone' {
  const status = mcp_servers.find((s) => s && prefixOf(s.name) === server)?.status
  return status === 'pending' ? 'loading' : status === 'needs-auth' ? 'signed-out' : status === 'connected' ? 'changed' : 'gone'
}

/** How a run ended. */
export interface HeadlessEnd {
  code: number | null
  signal: NodeJS.Signals | null
  /** The last of what it wrote to stderr. */
  stderr: string
  /** Why it was killed, if it was. */
  killed?: 'timeout' | 'cancelled'
  /** It could not be started, or its process failed. */
  processError?: string
  /** It is gone, and its pipes are closed. False only when they were not in time after a kill. */
  isGone: boolean
}

export interface HeadlessRun {
  /** Settles once, after the last line; never rejects. */
  readonly done: Promise<HeadlessEnd>
  /** Kills the process group. */
  cancel(): void
}

export interface HeadlessOptions {
  /** What it is for: what it takes is counted under that (docs/architecture/usage.md). */
  kind: RunKind
  binary: string
  args: string[]
  cwd: string
  env: NodeJS.ProcessEnv
  timeoutMs: number
  /** Each line of its output. */
  onLine(line: string): void
  /** The prompt, for one that is too long for a command line. Claude Code takes 10 MB of it (headless docs). */
  input?: string
  /** It ends with the app also when that crashes, and nothing that it has started stays behind it. */
  isGuarded?: true
}

/** Starts one run; throws when it cannot be spawned at all. */
export function startHeadless(o: HeadlessOptions): HeadlessRun {
  // detached: its own process group, so a kill reaches anything it started.
  const child = spawn(o.binary, o.args, { cwd: o.cwd, env: o.env, stdio: [o.input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], detached: true })
  const [stdin, stdout, stderrPipe] = child.stdio as unknown as [Writable | null, Readable, Readable]
  const callOff = o.isGuarded ? guardFor(child.pid) : undefined
  let pending = ''
  let stderr = ''
  let killed: HeadlessEnd['killed']
  let processError: string | undefined
  let isSettled = false
  let grace: ReturnType<typeof setTimeout> | undefined
  let settle: (e: HeadlessEnd) => void = () => undefined
  const done = new Promise<HeadlessEnd>((resolve) => (settle = resolve))
  /** Every run of the app comes by here, so here is where what it says of the limits, and what it takes itself, is taken along (docs/architecture/usage.md). */
  const meter = startMeter(o.kind)
  const take = (line: string): void => {
    hearLine(line)
    meter.take(line)
    o.onLine(line)
  }

  const finish = (code: number | null, signal: NodeJS.Signals | null, isGone: boolean): void => {
    if (isSettled) return
    isSettled = true
    clearTimeout(timer)
    if (grace) clearTimeout(grace)
    callOff?.()
    if (pending.trim()) take(pending)
    meter.end(killed === 'cancelled' ? 'ended' : code === 0 ? 'done' : 'failed')
    settle({ code, signal, stderr, isGone, ...(killed && { killed }), ...(processError !== undefined && { processError }) })
  }

  const kill = (why: NonNullable<HeadlessEnd['killed']>): void => {
    if (isSettled || killed) return
    killed = why
    try {
      if (child.pid === undefined) throw new Error('no pid')
      process.kill(-child.pid, 'SIGKILL')
    } catch {
      child.kill('SIGKILL')
    }
    grace ??= setTimeout(() => finish(null, 'SIGKILL', false), CLOSE_GRACE_MS)
  }
  const timer = setTimeout(() => kill('timeout'), o.timeoutMs)

  // One that is gone, or that reads nothing, is no error of the app.
  stdin?.on('error', () => undefined)
  stdin?.end(o.input)
  stdout.setEncoding('utf8')
  stdout.on('data', (chunk: string) => {
    pending += chunk
    let i: number
    while ((i = pending.indexOf('\n')) !== -1) {
      const line = pending.slice(0, i)
      pending = pending.slice(i + 1)
      take(line)
    }
    // One runaway line is dropped rather than held in memory.
    if (pending.length > MAX_LINE) pending = ''
  })
  stderrPipe.setEncoding('utf8')
  stderrPipe.on('data', (chunk: string) => {
    stderr = (stderr + chunk).slice(-STDERR_TAIL)
  })
  child.on('error', (e) => {
    processError = e.message
    // Without a process id it never ran. Otherwise the kill failed, and it may run still.
    finish(null, null, child.pid === undefined)
  })
  // Before its pipes are closed: what it has left behind may hold them.
  if (o.isGuarded) child.on('exit', () => void killGroup(child))
  child.on('close', (code, signal) => finish(code, signal, true))

  return { done, cancel: () => kill('cancelled') }
}

/** Finished only on exit 0 with a success result that is not an error (an API error arrives as success + is_error). */
export function failureOf({ code, signal, stderr }: HeadlessEnd, r: z.infer<typeof resultLine> | undefined): string | undefined {
  if (code === 0 && r?.subtype === 'success' && r.is_error !== true) return undefined
  const tail = stderr.trim().split('\n').slice(-3).join(' ').trim()
  if (r && r.subtype !== 'success') return `${r.subtype}${r.errors?.length ? `: ${r.errors.join('; ')}` : ''}`
  if (r?.is_error) return r.result?.trim() || tail || 'Claude Code reported an API error'
  if (code === null) return `Claude Code was stopped (${signal ?? 'unknown signal'})${tail ? `: ${tail}` : ''}`
  if (code !== 0) return `Claude Code exited with code ${code}${tail ? `: ${tail}` : ''}`
  return `Claude Code gave no result${tail ? `: ${tail}` : ''}`
}
