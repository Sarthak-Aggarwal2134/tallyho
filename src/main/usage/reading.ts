// The one answer that each provider's reader gives. Another provider is one more file with a `UsageReader`.
import type { Provider } from '@shared/usage'

export interface UsageReading {
  provider: Provider
  /** `isUsedUp`: the provider has refused something for it. `lasts`: from its beginning to its end. */
  windows: Array<{ name: string; left: number; isUsedUp?: true; resetsAt?: number; lasts?: number }>
  at: number
  /** Limits without a name that the app knows. */
  unnamed?: number
  /** The provider says that nothing more may be used now, whatever is left of the limits. `hasCredits`: but what is paid for apart may. */
  stopped?: { hasCredits?: true }
  /** It could not tell whether something may be used. That is no yes, so what it said before still counts. */
  isStopUnknown?: true
  /** It tells of some of the limits only: what is known of the others stays. */
  isPart?: true
}
/** `problem`: why there are no numbers, for the user. `missing`: it is not on this Mac. */
export type UsageAnswer = UsageReading | { provider: Provider; problem: string } | { provider: Provider; missing: true }

/** A provider that is asked. Claude is none: what it says comes by itself (claude.ts). */
export interface UsageReader {
  readonly provider: Provider
  /** Never rejects. */
  read(): Promise<UsageAnswer>
}

/** The years 2001 to 2100, in milliseconds. A time outside of them is a mistake, and one far outside cannot even be shown as a date. */
export const FIRST_TIME = 1e12
export const LAST_TIME = 4_102_444_800_000
/** From seconds or milliseconds since 1970: the documents of Codex name both. Nothing for what cannot be a time. */
export function endOf(time: number | null | undefined): { resetsAt?: number } {
  if (time == null) return {}
  // In seconds this border is the year 5138, in milliseconds 1973.
  const ms = time > 1e11 ? time : time * 1000
  return ms >= FIRST_TIME && ms <= LAST_TIME ? { resetsAt: ms } : {}
}
