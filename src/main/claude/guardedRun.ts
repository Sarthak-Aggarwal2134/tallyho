// One run of Claude Code for one errand of the user: no built-in tools, none of the app's, and before each call Claude Code asks the
// app (the guard). Shared by the change of a Jira status, the search in all of Slack or Jira, and the answer in Slack. What such a run
// may do is its own guard's to say, and what came of it is read from its stream by whoever started it.
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import type { RunKind } from '@shared/appUsage'
import { serverOf } from '@shared/watcherTools'
import type { EventServer } from '../server/eventServer'
import { writingTools } from '../watcher/writingTools'
import { buildClaudeEnv, buildWatcherArgs, HOOKS_ON, NO_ADVISOR } from './args'
import { compareVersions, RUN_SETTINGS_SINCE, type Capabilities } from './capabilities'
import { startHeadless, WAIT_FOR_CONNECTORS, type HeadlessEnd } from './headless'
import { writeGuardPlugin } from './plugin'

export interface GuardedRunDeps {
  claudeBinary(): Promise<string | null>
  caps(): Promise<Capabilities>
  server: Pick<EventServer, 'port' | 'registerGuard' | 'revokeSession'>
  /** What its runs are for. */
  kind: RunKind
  /** A folder of its own for the plugin, which holds the guard only. */
  pluginDir: string
  /** The empty folder each run works in. */
  cwd: string
  now(): number
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
}

export interface GuardedRun {
  binary: string
  caps: Capabilities
  prompt: string
  /** Tools that only read. One that writes is never here: where hooks are off nobody would be asked before it runs. */
  allowedTools: string[]
  /**
   * Tools that write. No rule names them, neither as allowed nor as refused: only the guard's own "allow" lets a call of them run, so
   * without hooks this mode denies them, unless a rule of the user's own allows them.
   */
  byGuard: readonly string[]
  /** Named as refused, beside the writing tools that are known by name: a second lock, where an organisation has turned hooks off. */
  refused: readonly string[]
  /**
   * Never run either, but shown: the first line of the run says whether Claude Code has them. An `ask` rule goes before any allowance,
   * and this mode denies what it would ask about (Claude Code docs, permission modes).
   */
  shown?: readonly string[]
  /** Unset: the user's own default model. */
  model?: string
  timeoutMs: number
  /** What the guard says before each call. */
  permits(asked: unknown): boolean
  /** Each line of the stream. True when the rest of it can bring nothing more, or must not happen: the run is ended. */
  onLine(line: string): boolean
  /** From now on the guard allows nothing: the run is over, or being ended. */
  onEnd(): void
}

/** An older one may not take HOOKS_ON, and one that is much older does not know `onFailure`: no guard, no run. */
export const canBeGuarded = (caps: Capabilities): boolean =>
  compareVersions(caps.version, RUN_SETTINGS_SINCE) >= 0 && caps.httpHooks && caps.permissionModeDontAsk && caps.toolsFlag && caps.pluginDir

/** Undefined when it was stopped before it began. Rejects only when nothing was started. */
export async function runGuarded(d: Pick<GuardedRunDeps, 'server' | 'pluginDir' | 'cwd' | 'env' | 'kind'>, r: GuardedRun, signal: AbortSignal): Promise<HeadlessEnd | undefined> {
  const { allowedTools, byGuard, shown = [] } = r
  const own = [...allowedTools, ...byGuard, ...shown]
  const isNamed = (t: string): boolean => !own.includes(t)
  // `writingTools` leaves the pattern for any server out where it would take one of these as well. So the same tools of each other
  // connector that is known are named, and what is only shown is asked about on every server, which hides none.
  const shortOf = (t: string): string => t.slice(serverOf(t).length)
  const others = [...new Set(r.refused.filter((t) => t.startsWith('mcp__')).map(serverOf))].flatMap((server) => own.map((t) => `${server}${shortOf(t)}`))
  const ask = [...shown, ...shown.map((t) => `mcp__*__${shortOf(t)}`)]
  const args = buildWatcherArgs(
    {
      prompt: r.prompt,
      sessionId: randomUUID(),
      allowedTools,
      disallowedTools: [...new Set([...r.refused, ...writingTools(own), ...(shown.length > 0 ? others : [])])].filter(isNamed),
      pluginDir: d.pluginDir,
      settings: { ...HOOKS_ON, ...(shown.length > 0 && { permissions: { ask } }) },
      ...(r.model !== undefined && { model: r.model })
    },
    r.caps
  )
  await mkdir(d.cwd, { recursive: true })
  // Written each run: the server's port changes between launches.
  await writeGuardPlugin(d.pluginDir, { port: d.server.port })
  if (signal.aborted) return undefined

  const token = randomBytes(32).toString('hex')
  d.server.registerGuard(token, r.permits, byGuard)
  let stop = (): void => undefined
  try {
    const run = startHeadless({
      kind: d.kind,
      binary: r.binary,
      args,
      cwd: d.cwd,
      env: { ...buildClaudeEnv(d.env ?? process.env, { token }), ...WAIT_FOR_CONNECTORS, ...NO_ADVISOR },
      timeoutMs: r.timeoutMs,
      onLine: (line) => r.onLine(line) && stop()
    })
    stop = () => {
      r.onEnd()
      run.cancel()
    }
    signal.addEventListener('abort', stop, { once: true })
    return await run.done
  } finally {
    signal.removeEventListener('abort', stop)
    r.onEnd()
    d.server.revokeSession(token)
  }
}
