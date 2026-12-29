// What is left of the limits in the preview: `?usage=three` and the other names here. Without one it is Claude alone, with plenty.
import { appUsage, type AppRun, type AppUsage } from '@shared/appUsage'
import type { ProviderUsage, UsageWindow } from '@shared/usage'

export const DEMO_USAGE = ['claude', 'three', 'low', 'old', 'again', 'none', 'stopped'] as const
export type DemoUsage = (typeof DEMO_USAGE)[number]
export const isDemoUsage = (name: string | null): name is DemoUsage => (DEMO_USAGE as readonly string[]).includes(name ?? '')

const MIN = 60_000
const HOUR = 60 * MIN
const WEEK = 'This week'

export function demoUsage(scene: DemoUsage, now: number): ProviderUsage[] {
  /** Read `age` ago; it starts again `ends` from now. */
  const limit = (name: string, left: number, ends: number, age = 4 * MIN, over: Partial<UsageWindow> = {}): UsageWindow => ({ name, left, at: now - age, resetsAt: now + ends, ...over })
  const claude = (...windows: UsageWindow[]): ProviderUsage => ({ provider: 'claude', isThere: true, windows })
  const away: ProviderUsage[] = [{ provider: 'codex', isThere: false, windows: [] }, { provider: 'google', isThere: false, windows: [] }]
  switch (scene) {
    case 'claude':
      return [claude(limit('5 hours', 0.89, 2.8 * HOUR), limit(WEEK, 0.67, 76 * HOUR)), ...away]
    case 'three':
      return [
        claude(limit('5 hours', 0.89, 2.8 * HOUR), limit(WEEK, 0.67, 76 * HOUR)),
        { provider: 'codex', isThere: true, windows: [limit('5 hours', 0.42, 1.4 * HOUR, 0), limit(WEEK, 0.81, 130 * HOUR, 0)] },
        { provider: 'google', isThere: true, windows: [], problem: 'Antigravity shows its limits only in its own /usage, so there are no numbers here.' }
      ]
    case 'low':
      return [
        claude(limit('5 hours', 0.17, 2.8 * HOUR, 4 * MIN, { usedUpAt: now + 1.3 * HOUR }), limit(WEEK, 0.38, 76 * HOUR)),
        { provider: 'codex', isThere: true, windows: [limit('5 hours', 0.3, 1.4 * HOUR, 0), limit(WEEK, 0.04, 130 * HOUR, 0)], unnamed: 1 },
        away[1]!
      ]
    case 'old':
      return [claude(limit('5 hours', 0.17, 1.2 * HOUR, 3.2 * HOUR), limit(WEEK, 0.38, 76 * HOUR, 3.2 * HOUR)), ...away]
    case 'again':
      return [claude(limit('5 hours', 0.12, -0.5 * HOUR, 50 * MIN), limit(WEEK, 0.38, 76 * HOUR, 50 * MIN)), { provider: 'codex', isThere: true, windows: [limit('5 hours', 0.3, -2 * HOUR, 3 * HOUR)], problem: 'Codex is not signed in. Run "codex login" in a terminal.' }, away[1]!]
    case 'stopped':
      // Claude has refused a run, and Codex takes no more work, whatever its numbers say.
      return [
        claude(limit('5 hours', 0, 1.6 * HOUR, 4 * MIN, { isUsedUp: true }), limit(WEEK, 0.38, 76 * HOUR)),
        { provider: 'codex', isThere: true, windows: [limit('5 hours', 0.9, 3.4 * HOUR, 0), limit(WEEK, 0.81, 130 * HOUR, 0)], stopped: { at: now } },
        away[1]!
      ]
    case 'none':
      return [claude(), ...away]
  }
}

/** What the app itself used in a week of checks, a few looks and questions; since two days ago in `again`, and nothing yet in `none`. */
export function demoAppUsage(scene: DemoUsage, now: number): AppUsage {
  const runs = (kind: AppRun['kind'], count: number, every: number, read: number, usd?: number): AppRun[] =>
    Array.from({ length: count }, (_, i) => ({ at: now - MIN - i * every, ms: 12_000, kind, model: 'claude-haiku-5-5', input: 40, output: 420, read, written: 9_000, ...(usd !== undefined && { usd }), end: 'ended' as const }))
  if (scene === 'none') return appUsage([], now)
  const all = [...runs('check', 160, HOUR, 41_000, 0.0024), ...runs('matches', 40, 4 * HOUR, 0, 0.006), ...runs('side', 9, 18 * HOUR, 180_000, 0.09), ...runs('board', 5, 30 * HOUR, 90_000, 0.31), ...runs('search', 6, 22 * HOUR, 30_000), ...runs('reply', 1, HOUR, 8_000, 0.0012)]
  return appUsage(scene === 'again' ? all.filter((r) => r.at > now - 48 * HOUR) : [...all, ...runs('check', 1, 0, 1).map((r) => ({ ...r, at: now - 9 * 24 * HOUR }))], now)
}
