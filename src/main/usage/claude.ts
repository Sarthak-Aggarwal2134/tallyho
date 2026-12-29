// What is left of the user's Claude limits. Claude Code says it by itself in the output of every `claude -p` that the app runs anyway, so
// nothing is started for it and nobody waits for it.
import * as z from 'zod'
import { endOf, type UsageReading } from './reading'

const HOUR = 60 * 60_000
/** The limits that the app has a name for. */
const KNOWN: Record<string, Pick<Window, 'name' | 'lasts'>> = { five_hour: { name: '5 hours', lasts: 5 * HOUR }, seven_day: { name: 'This week', lasts: 7 * 24 * HOUR } }

const time = z.number().nullish().catch(undefined)
// 0 to 1, and a little more when extra usage is on. A number of another kind, such as percent, is not guessed at.
const used = z.number().min(0).max(2)
const word = z.string().nullish().catch(undefined)
const limit = z.object({ status: word, utilization: used.nullish().catch(undefined), resetsAt: time })
const rateLimitLine = z.object({
  type: z.literal('rate_limit_event'),
  rate_limit_info: limit.extend({ rateLimitType: word, unifiedWindows: z.record(z.string(), z.unknown()).nullish().catch(undefined) })
})
type Limit = z.infer<typeof limit>
type Window = UsageReading['windows'][number]

/** `rejected` "means the limit was hit" (Agent SDK reference), and then the share that stands beside it, if there is one, is behind. */
const isRejected = (l: Limit): boolean => l.status === 'rejected'
const knownOf = (key: string): Pick<Window, 'name' | 'lasts'> | undefined => (Object.hasOwn(KNOWN, key) ? KNOWN[key] : undefined)
/** Nothing for a limit that does not say how much of it is used. */
function windowOf(known: Pick<Window, 'name' | 'lasts'>, l: Limit): Window | undefined {
  if (isRejected(l)) return { ...known, left: 0, isUsedUp: true, ...endOf(l.resetsAt) }
  return l.utilization == null ? undefined : { ...known, left: Math.max(0, 1 - l.utilization), ...endOf(l.resetsAt) }
}

/** What one line of a run's output says of the limits; undefined for every other line, and for one that names no number. */
export function readRateLimitLine(line: string, at: number): UsageReading | undefined {
  // Most lines are something else, and one can hold a whole Slack search.
  if (line.length > 20_000 || !line.includes('"rate_limit_event"')) return undefined
  let json: unknown
  try {
    json = JSON.parse(line)
  } catch {
    return undefined
  }
  const info = rateLimitLine.safeParse(json).data?.rate_limit_info
  if (!info) return undefined
  const { rateLimitType: key, unifiedWindows } = info
  const all = new Map<string, Limit>()
  for (const [k, w] of Object.entries(unifiedWindows ?? {})) if (w !== null) all.set(k, limit.safeParse(w).data ?? {})
  // The limit that the line itself names. An older Claude Code names no other, and only sometimes how much of it is used. Beside the list
  // it counts only when it refuses.
  if (key != null && (isRejected(info) || (!unifiedWindows && info.utilization != null))) all.set(key, { ...info, resetsAt: info.resetsAt ?? all.get(key)?.resetsAt })
  const windows = [...all].flatMap(([k, l]) => {
    const known = knownOf(k)
    return (known && windowOf(known, l)) ?? []
  })
  const unnamed = [...all.keys()].filter((k) => knownOf(k) === undefined).length
  if (windows.length + unnamed === 0) return undefined
  return { provider: 'claude', at, windows, ...(unnamed > 0 && { unnamed }), ...(!unifiedWindows && { isPart: true }) }
}

let listener: ((reading: UsageReading) => void) | undefined
/** Who is told. One at a time: the desk. */
export const onClaudeUsage = (cb: ((reading: UsageReading) => void) | undefined): void => void (listener = cb)

/**
 * Takes one line of the output of any run of Claude Code. `startHeadless()` calls it for every run that goes through there; whoever reads
 * such a stream in another way calls it too. It never throws, and nobody has to wait for anything.
 */
export function hearLine(line: string): void {
  if (!listener) return
  try {
    const reading = readRateLimitLine(line, Date.now())
    if (reading) listener(reading)
  } catch (err) {
    console.error('Usage', err)
  }
}
