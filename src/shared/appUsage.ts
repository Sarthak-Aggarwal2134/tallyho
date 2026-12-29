// What Tallyho itself uses: the runs of Claude Code that it starts, by itself or for a click, each with what it took. What a session of the
// user's own uses is not in it (docs/architecture/usage.md).

/** What a run was for. */
export const RUN_KINDS = ['check', 'teams', 'matches', 'board', 'people', 'side', 'search', 'reply', 'issue', 'status', 'calendar'] as const
export type RunKind = (typeof RUN_KINDS)[number]

/** One run, or one answer in a conversation beside a ticket. Numbers and words of the app's own, and nothing of what was read or said. */
export interface AppRun {
  /** When it began. */
  at: number
  ms: number
  kind: RunKind
  model?: string
  input: number
  output: number
  read: number
  written: number
  /** At list price, in dollars; absent where nobody knows it. */
  usd?: number
  /** `ended`: by the app, as it had what it needed, or by the user. */
  end: 'done' | 'ended' | 'failed'
}

export interface AppSum {
  runs: number
  tokens: number
  usd: number
  /** Runs whose price is not known: `usd` lacks them. */
  unpriced: number
}
export interface AppUsage {
  today: AppSum
  /** Today and the six days before it. */
  week: AppSum
  /** Those with a run in the week, the one that took the most first. */
  kinds: Array<{ kind: RunKind; today: AppSum; week: AppSum }>
  /** When the first run was counted, if that was within the week. */
  since?: number
}

const tokensOf = (r: AppRun): number => r.input + r.output + r.read + r.written
function sumOf(runs: AppRun[]): AppSum {
  const priced = runs.filter((r) => r.usd !== undefined)
  return { runs: runs.length, tokens: runs.reduce((n, r) => n + tokensOf(r), 0), usd: priced.reduce((n, r) => n + r.usd!, 0), unpriced: runs.length - priced.length }
}
/** Midnight here, so many days before: a day can have 23 or 25 hours. */
function dayStart(now: number, daysBefore: number): number {
  const d = new Date(now)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysBefore).getTime()
}

/** `runs`: all that are kept, in any order. One from ahead of the clock counts nowhere. */
export function appUsage(runs: AppRun[], now: number): AppUsage {
  const [today, week] = [0, 6].map((days) => runs.filter((r) => r.at >= dayStart(now, days) && r.at <= now)) as [AppRun[], AppRun[]]
  const first = Math.min(...runs.map((r) => r.at))
  const kinds = RUN_KINDS.flatMap((kind) => {
    const its = week.filter((r) => r.kind === kind)
    return its.length === 0 ? [] : [{ kind, today: sumOf(today.filter((r) => r.kind === kind)), week: sumOf(its) }]
  }).sort((a, b) => b.week.tokens - a.week.tokens)
  return { today: sumOf(today), week: sumOf(week), kinds, ...(week.length > 0 && first >= dayStart(now, 6) && { since: first }) }
}
