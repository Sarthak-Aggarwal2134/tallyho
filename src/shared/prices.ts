// What Claude's models cost at list price, for a run that names no price itself: one that the app ends has no last line. A subscription
// pays none of it. From https://platform.claude.com/docs/en/about-claude/pricing.

/** The day on which they were looked up. */
export const PRICES_FROM = '29 December 2026'

/** What one request took. `written` to the cache is all of it, and `writtenShort` the part that stays there for five minutes and not an hour. */
export interface Tokens {
  input: number
  output: number
  read: number
  written: number
  writtenShort: number
}
export const NO_TOKENS: Tokens = { input: 0, output: 0, read: 0, written: 0, writtenShort: 0 }

/** Dollars for a million tokens. */
type Price = Tokens
const HAIKU: Price = { input: 0.1, output: 0.5, read: 0.01, written: 0.2, writtenShort: 0.125 }
const SONNET: Price = { input: 2, output: 10, read: 0.1, written: 4, writtenShort: 2.5 }
const OPUS: Price = { input: 4, output: 20, read: 0.2, written: 8, writtenShort: 5 }
const FABLE: Price = { input: 8, output: 40, read: 0.2, written: 16, writtenShort: 10 }
/** Exact versions: an older one of the same name can cost ten times as much. One that is not here has no price. */
const PRICES: Record<string, Price> = { 'haiku-5-5': HAIKU, 'sonnet-5-5': SONNET, 'sonnet-5-6': SONNET, 'opus-5-5': OPUS, 'opus-5-6': OPUS, 'fable-5-2': FABLE }
/** Above so many tokens in one request, all of that request costs so many times as much. */
const LONG: Record<string, { above: number; times: number }> = { 'haiku-5-5': { above: 100_000, times: 5 } }

/** `claude-haiku-5-5-20261001`, `us.anthropic.claude-opus-5-6-v1:0`; not the date of `claude-sonnet-5-20260801`. */
const VERSION = /\bclaude-((?:haiku|sonnet|opus|fable)-\d{1,2}-\d{1,2})(?!\d)/
const versionOf = (model: string): string | undefined => VERSION.exec(model)?.[1]

export function listPrice(model: string): Price | undefined {
  const version = versionOf(model)
  return version !== undefined && Object.hasOwn(PRICES, version) ? PRICES[version] : undefined
}

/** In dollars, of one request; undefined for a model whose price nobody has looked up. */
export function priceOf(model: string, t: Tokens): number | undefined {
  const price = listPrice(model)
  if (!price) return undefined
  const long = LONG[versionOf(model)!]
  const times = long && t.input + t.read + t.written > long.above ? long.times : 1
  const dollars = t.input * price.input + t.output * price.output + t.read * price.read + (t.written - t.writtenShort) * price.written + t.writtenShort * price.writtenShort
  return (dollars * times) / 1_000_000
}
