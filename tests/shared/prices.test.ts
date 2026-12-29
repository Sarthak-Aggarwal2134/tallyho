import { describe, expect, it } from 'vitest'
import { listPrice, NO_TOKENS, priceOf } from '@shared/prices'

const M = 1_000_000

describe('the list price of what one request took', () => {
  it.each([
    ['claude-haiku-5-5-20261001', 0.1 / 50, 0.5 / 50, 0.01 / 50, 0.2 / 50],
    ['claude-sonnet-5-6', 2 / 50, 10 / 50, 0.1 / 50, 4 / 50],
    ['claude-sonnet-5-5[1m]', 2 / 50, 10 / 50, 0.1 / 50, 4 / 50],
    ['us.anthropic.claude-opus-5-6-v1:0', 4 / 50, 20 / 50, 0.2 / 50, 8 / 50],
    ['claude-fable-5-2', 8 / 50, 40 / 50, 0.2 / 50, 16 / 50]
  ])('%s: what goes in, comes out, is read from the cache and is written to it for an hour', (model, input, output, read, written) => {
    const one = (o: object): number => priceOf(model, { ...NO_TOKENS, ...o })!
    expect(one({ input: M / 50 })).toBeCloseTo(input, 9)
    expect(one({ output: M / 50 })).toBeCloseTo(output, 9)
    expect(one({ read: M / 50 })).toBeCloseTo(read, 9)
    expect(one({ written: M / 50 })).toBeCloseTo(written, 9)
  })

  it('what is written for five minutes costs less than for an hour', () => {
    expect(priceOf('claude-sonnet-5-6', { ...NO_TOKENS, written: M, writtenShort: M })).toBeCloseTo(2.5, 9)
  })

  it('a request to Haiku with more than 100,000 tokens in it costs five times as much, whatever they are', () => {
    const at = (read: number): number => priceOf('claude-haiku-5-5', { ...NO_TOKENS, input: 1000, read, output: 1000 })!
    expect(at(99_000)).toBeCloseTo((1000 * 0.1 + 99_000 * 0.01 + 1000 * 0.5) / M, 9)
    expect(at(99_001)).toBeCloseTo((5 * (1000 * 0.1 + 99_001 * 0.01 + 1000 * 0.5)) / M, 9)
    expect(priceOf('claude-sonnet-5-6', { ...NO_TOKENS, input: 200_000 })).toBeCloseTo(0.4, 9)
  })

  it.each([['claude-haiku-4-5'], ['claude-opus-5'], ['claude-sonnet-5-20260801'], ['claude-sonnet-6-1'], ['my-gateway-model'], ['']])('%s is not in the list, so it has no price: another version costs something else', (model) => {
    expect(priceOf(model, { ...NO_TOKENS, input: 1000 })).toBeUndefined()
  })
})

it('Haiku costs a tenth of Sonnet or less, as the panel, Settings and the manual say', () => {
  const [haiku, sonnet] = [listPrice('claude-haiku-5-5')!, listPrice('claude-sonnet-5-6')!]
  for (const kind of ['input', 'output', 'read', 'written', 'writtenShort'] as const) expect(haiku[kind] / sonnet[kind]).toBeLessThanOrEqual(0.1 + 1e-9)
})
