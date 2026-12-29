// What is kept of each limit, and when it is used up at the pace of its last readings. Only when that can be told: two readings of the same
// stretch, far enough apart, with a use that is much more than the rounding of the numbers.
import type { UsageReading } from './reading'

export interface KeptWindow {
  name: string
  left: number
  at: number
  isUsedUp?: true | undefined
  resetsAt?: number | undefined
  lasts?: number | undefined
  /** Earlier readings of the same stretch, the oldest first. */
  earlier: Array<{ at: number; left: number }>
}

const MIN = 60_000
/** Two readings of one stretch name the same end, give or take what a server rounds. */
const SAME_END_MS = 5 * MIN
/** The numbers come in whole percent, so of 2 points only 1 may have been used, and a pace from them is off by half. Of 5 it is a fifth. */
const LEAST_USE = 0.05
const EPSILON = 1e-9

/** How far apart two readings have to be: half an hour of five hours, 17 hours of a week. By the name, as nobody says when a stretch began. */
const APART_MS: Record<string, number> = { '5 hours': 30 * MIN, 'This week': 17 * 60 * MIN }
const apartOf = (name: string): number | undefined => (Object.hasOwn(APART_MS, name) ? APART_MS[name] : undefined)

export interface Known {
  windows: KeptWindow[]
  unnamed?: number | undefined
  /** When the provider said that nothing more may be used. */
  stopped?: { at: number; hasCredits?: true | undefined } | undefined
}

/** The new reading, and of the earlier ones those that a pace can still be told from. */
export function withReading(known: Known | undefined, r: UsageReading): Known {
  const windows = r.windows.map((w): KeptWindow => {
    const before = known?.windows.find((k) => k.name === w.name)
    const next = { ...w, at: r.at, earlier: [] }
    const isSame = before?.resetsAt !== undefined && w.resetsAt !== undefined && Math.abs(before.resetsAt - w.resetsAt) <= SAME_END_MS
    // More is left than before, or the clock was set back: a beginning.
    if (!isSame || w.left > before.left + EPSILON || r.at < before.at) return next
    const apart = apartOf(w.name) ?? 0
    // So close to the last kept one that it says nothing more: some 20 stand for a whole stretch, however many checks there are.
    const last = before.earlier.at(-1)
    const isNews = last === undefined || before.at - last.at >= apart / 2
    const earlier = isNews ? [...before.earlier, { at: before.at, left: before.left }] : before.earlier
    return { ...next, earlier: earlier.slice(-40) }
  })
  const stopped = r.stopped ? { at: r.at, ...r.stopped } : r.isPart || r.isStopUnknown ? known?.stopped : undefined
  // An answer that names no limit takes none away: what is known grows old and says so.
  if (!r.isPart && windows.length > 0) return { windows, ...(r.unnamed !== undefined && { unnamed: r.unnamed }), ...(stopped && { stopped }) }
  const others = (known?.windows ?? []).filter((k) => !windows.some((w) => w.name === k.name))
  const unnamed = r.isPart ? Math.max(r.unnamed ?? 0, known?.unnamed ?? 0) || undefined : r.unnamed
  // In the order in which they were first told of.
  const order = (known?.windows ?? []).map((k) => k.name)
  const place = (w: KeptWindow): number => (order.includes(w.name) ? order.indexOf(w.name) : order.length)
  return { windows: [...others, ...windows].sort((a, b) => place(a) - place(b)), ...(unnamed !== undefined && { unnamed }), ...(stopped && { stopped }) }
}

/** By the latest reading that is far enough back, so that it follows what is done now and not what was done in the morning. */
export function usedUpAt({ name, left, at, resetsAt, earlier }: KeptWindow): number | undefined {
  const apart = apartOf(name)
  if (apart === undefined || resetsAt === undefined || left <= 0) return undefined
  const from = earlier.findLast((e) => at - e.at >= apart)
  if (from === undefined || from.left - left < LEAST_USE - EPSILON) return undefined
  const end = at + (left / (from.left - left)) * (at - from.at)
  return end < resetsAt ? Math.round(end) : undefined
}
