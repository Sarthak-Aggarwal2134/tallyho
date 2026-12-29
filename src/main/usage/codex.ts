// What is left of the user's Codex limits. Codex says it to a program that asks its own server over stdio: `codex app-server`, one JSON
// object to a line, `initialize`, then `initialized`, then `account/rateLimits/read`. Nothing else is ever asked of it: no thread, no
// model, no sign-in. It reads its sign-in itself, and the app never sees it.
import { mkdir } from 'node:fs/promises'
import * as z from 'zod'
import { runCommand } from '../command'
import { endOf, type UsageAnswer, type UsageReader, type UsageReading } from './reading'

/** It has to start and to ask its own service. */
const TIME_LIMIT_MS = 20_000
const MAX_OUTPUT = 4 * 1024 * 1024

const number = z.number().nullish().catch(undefined)
const limit = z.object({ usedPercent: z.number().min(0), windowDurationMins: number, resetsAt: number })
const word = z.string().nullish().catch(undefined)
const yesOrNo = z.boolean().nullish().catch(undefined)
const snapshot = z.object({
  limitId: word,
  primary: limit.nullish().catch(undefined),
  secondary: limit.nullish().catch(undefined),
  credits: z.object({ hasCredits: yesOrNo, unlimited: yesOrNo }).nullish().catch(undefined),
  spendControlReached: yesOrNo,
  rateLimitReachedType: word
})
const limitsAnswer = z.object({ ordinaryUsageAllowed: yesOrNo, rateLimits: snapshot, rateLimitsByLimitId: z.record(z.string(), snapshot.nullable().catch(null)).nullish().catch(undefined) })
const message = z.object({
  id: z.unknown().optional(),
  method: z.string().optional(),
  result: z.unknown().optional(),
  error: z.object({ message: z.string().catch(''), data: z.object({ reason: z.string() }).optional().catch(undefined) }).optional()
})
type Failure = NonNullable<z.infer<typeof message>['error']>

/** By its length, which is all that Codex says of a limit. Some answers are a minute short of the full hour. */
function knownOf(minutes: number): { name: string; lasts: number } | undefined {
  const m = Math.round(minutes / 5) * 5
  return m > 0 ? { name: nameOf(m), lasts: m * 60_000 } : undefined
}
function nameOf(m: number): string {
  const many = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'}`
  return m === 7 * 1440 ? 'This week' : m % 1440 === 0 ? many(m / 1440, 'day') : m % 60 === 0 ? many(m / 60, 'hour') : many(m, 'minute')
}

/**
 * Whether more may be used. Codex's own word for it is `ordinaryUsageAllowed`, of which its protocol says: "Null means unavailable; clients
 * must not infer recovery from percentages or reset times". Without that word, as from an older Codex, a limit that is reached says it.
 */
function stopOf({ ordinaryUsageAllowed: isAllowed, rateLimits: r }: z.infer<typeof limitsAnswer>): Pick<UsageReading, 'stopped' | 'isStopUnknown'> {
  if (isAllowed === true) return {}
  if (isAllowed !== false && r.spendControlReached !== true && r.rateLimitReachedType == null) return isAllowed === null ? { isStopUnknown: true } : {}
  const hasCredits = r.spendControlReached !== true && (r.credits?.hasCredits === true || r.credits?.unlimited === true)
  return { stopped: hasCredits ? { hasCredits } : {} }
}

/** What the server has answered to `account/rateLimits/read`. */
export function readRateLimits(result: unknown, at: number): UsageAnswer {
  const { data } = limitsAnswer.safeParse(result)
  if (!data) return { provider: 'codex', problem: NOT_UNDERSTOOD }
  const windowsOf = (s: z.infer<typeof snapshot>): Array<z.infer<typeof limit>> => [s.primary, s.secondary].filter((w) => w != null)
  const own = windowsOf(data.rateLimits)
  const windows = own.flatMap((w) => {
    const known = w.windowDurationMins == null ? undefined : knownOf(w.windowDurationMins)
    return known === undefined ? [] : [{ ...known, left: Math.max(0, 1 - w.usedPercent / 100), ...endOf(w.resetsAt) }]
  })
  // Limits of single models stand beside the one that counts for everything, under names that are not meant for people.
  const others = Object.entries(data.rateLimitsByLimitId ?? {}).filter(([id]) => id !== (data.rateLimits.limitId ?? 'codex'))
  const unnamed = own.length - windows.length + others.reduce((n, [, s]) => n + (s ? windowsOf(s).length : 0), 0)
  const stop = stopOf(data)
  if (windows.length + unnamed === 0 && !stop.stopped) return { provider: 'codex', problem: NO_LIMITS }
  return { provider: 'codex', at, windows, ...(unnamed > 0 && { unnamed }), ...stop }
}

const NO_LIMITS = 'Codex names no limit for your sign-in.'
const NOT_UNDERSTOOD = 'Codex answered in a way that this app does not understand.'
const NOT_STARTED = 'Codex could not be asked. Try it in a terminal.'

/** In the app's own words: what a server says is no text for the user. */
function whyNot({ message: said, data }: Failure): string {
  if (/chatgpt authentication required/i.test(said)) return 'Codex is signed in with an API key, and those have no such limits.'
  if (/authentication required/i.test(said)) return 'Codex is not signed in. Run "codex login" in a terminal.'
  if (data?.reason === 'usageUnavailable') return NO_LIMITS
  if (/unknown variant|method not found/i.test(said)) return 'This Codex is too old to say what is left. Update it.'
  return 'Codex could not say what is left. The app asks again later.'
}

export interface CodexDeps {
  /** Its path, or null when it is not installed. */
  find(): Promise<string | null>
  /** An empty folder of its own, so that no project's settings count. */
  cwd: string
  env: NodeJS.ProcessEnv
  /** The app's, for Codex to know who asks. */
  version: string
  now(): number
  timeoutMs?: number
}

/** One short-lived server for each reading, ended with all that it has started, whatever came of it. */
async function ask(binary: string, d: CodexDeps): Promise<UsageAnswer> {
  await mkdir(d.cwd, { recursive: true })
  let answer: UsageAnswer | undefined
  let pending = ''
  let length = 0
  const answered = (a: UsageAnswer): void => {
    answer ??= a
    server.cancel()
  }
  const say = (o: object): void => server.write(`${JSON.stringify(o)}\n`)
  const read = (line: string): void => {
    let json: unknown
    try {
      json = JSON.parse(line)
    } catch {
      return
    }
    const { data } = message.safeParse(json)
    // It also tells of things, and may ask some of its own: neither gets an answer.
    if (!data || data.method !== undefined || (data.id !== 1 && data.id !== 2)) return
    if (data.error) return answered({ provider: 'codex', problem: whyNot(data.error) })
    if (data.id === 2) return answered(readRateLimits(data.result, d.now()))
    say({ method: 'initialized', params: {} })
    say({ method: 'account/rateLimits/read', id: 2 })
  }
  const server = runCommand({
    file: binary,
    args: ['app-server'],
    cwd: d.cwd,
    env: d.env,
    timeoutMs: d.timeoutMs ?? TIME_LIMIT_MS,
    isAsked: true,
    onOutput(text, from) {
      if (from === 'stderr' || answer) return
      length += text.length
      if (length > MAX_OUTPUT) return answered({ provider: 'codex', problem: NOT_UNDERSTOOD })
      const lines = (pending + text).split('\n')
      pending = lines.pop() ?? ''
      lines.forEach(read)
    }
  })
  say({ method: 'initialize', id: 1, params: { clientInfo: { name: 'tallyho', title: 'Tallyho', version: d.version } } })
  const end = await server.done
  return answer ?? { provider: 'codex', problem: end.ended === 'timeout' ? 'Codex did not answer in time.' : NOT_STARTED }
}

export const createCodexReader = (d: CodexDeps): UsageReader => ({
  provider: 'codex',
  async read() {
    try {
      const binary = await d.find()
      return binary === null ? { provider: 'codex', missing: true } : await ask(binary, d)
    } catch {
      return { provider: 'codex', problem: NOT_STARTED }
    }
  }
})
