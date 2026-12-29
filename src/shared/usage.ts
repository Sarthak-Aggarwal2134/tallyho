// What is left of a provider's limits, as main tells the window. The reading of each provider is in src/main/usage/.

export const PROVIDERS = ['claude', 'codex', 'google'] as const
export type Provider = (typeof PROVIDERS)[number]

/** One limit of a provider, such as that of five hours. */
export interface UsageWindow {
  name: string
  /** From 0 to 1. */
  left: number
  /** When this was read. */
  at: number
  /** The provider has refused something for it: `left` is 0, and that is no rounded number. */
  isUsedUp?: true
  /** When the limit starts again, if the provider says so. */
  resetsAt?: number
  /** From its beginning to its end, if that is known. */
  lasts?: number
  /** At the pace of the last readings it is used up then, before it starts again. Absent when that cannot be told. */
  usedUpAt?: number
}

export interface ProviderUsage {
  provider: Provider
  /** It is on this Mac. One that is not has nothing else to say. */
  isThere: boolean
  windows: UsageWindow[]
  /** The provider said then that nothing more may be used, whatever is left of the limits. `hasCredits`: but what is paid for apart may. */
  stopped?: { at: number; hasCredits?: true }
  /** Limits that the provider told of and the app has no name for. */
  unnamed?: number
  /** Why the last try gave no numbers, in one sentence. Older ones can stand beside it. */
  problem?: string
}

/** In Settings, About, among what the app connects to, as soon as Codex is found on this Mac. */
export const CODEX_CONNECTION = { host: 'Codex', why: 'Codex asks its own service for your limits, every ten minutes while the app is in front, and when you open the card.' }

/** Older numbers are drawn pale, and say so. */
export const OLD_MS = 60 * 60_000
/** The clock was set back after that, so nobody knows how old it is. The window's own clock is up to a minute behind. */
export const isAhead = (at: number, now: number): boolean => at - now > 2 * 60_000
export const isOld = (w: Pick<UsageWindow, 'at'>, now: number): boolean => now - w.at > OLD_MS || isAhead(w.at, now)
/** Without an end that is known: it has started again since by all means, whenever it began. Its number says nothing any more. */
export const isGone = (w: UsageWindow, now: number): boolean => w.resetsAt === undefined && Math.abs(now - w.at) > (w.lasts ?? OLD_MS)
/** Its end has passed, so the number is of a time that is over. */
export const hasRestarted = (w: UsageWindow, now: number): boolean => w.resetsAt !== undefined && w.resetsAt <= now

/** In whole percent, as it is shown. A rest that would round to none is 1. */
export const percentLeft = (left: number): number => (left > 0 ? Math.max(1, Math.round(left * 100)) : 0)

export type Level = 'plenty' | 'low' | 'nearly-out'
/** By the number that is shown, so that the two never disagree. */
export const levelOf = (left: number): Level => {
  const percent = percentLeft(left)
  return percent <= 5 ? 'nearly-out' : percent <= 20 ? 'low' : 'plenty'
}

/** The limit that is nearest to its end: the one with the least left, of those that have not started again. Of two with as much, the one that lasts longer. */
export const nearestWindow = (u: ProviderUsage, now: number): UsageWindow | undefined =>
  u.windows
    .filter((w) => !hasRestarted(w, now))
    .reduce<UsageWindow | undefined>((least, w) => (least === undefined || w.left < least.left || (w.left === least.left && (w.resetsAt ?? 0) > (least.resetsAt ?? 0)) ? w : least), undefined)
