import { describe, expect, it } from 'vitest'
import { levelOfMemory, percentOf, untold, type CheckpointHead } from '@shared/memory'

describe('the percent', () => {
  it.each([[340_000, 1_000_000, 34], [749_999, 1_000_000, 74], [899_999, 1_000_000, 89], [500, 1_000_000, 1], [450_000, 400_000, 100]])('of %i in %i is %i: never rounded up into the next level, and never above 100', (tokens, of, percent) => {
    expect(percentOf({ is: 'known', tokens, of, limit: 'unknown' })).toBe(percent)
  })
  it('is amber from 70 and red from 85: Claude Code shortens at 92 of the usual size already', () => {
    expect([1, 69, 70, 84, 85, 92, 100].map(levelOfMemory)).toEqual(['plenty', 'plenty', 'high', 'high', 'full', 'full', 'full'])
  })
})

describe('the line after a shortening', () => {
  const c = (id: string, over: Partial<CheckpointHead> = {}): CheckpointHead => ({ id, at: 1, endedAt: 2, ...over })
  it('is of the latest one that is over, and an older one that nobody read does not come back', () => {
    expect(untold({ checkpoints: [] })).toBeUndefined()
    expect(untold({ checkpoints: [c('b'), c('a')] })?.id).toBe('b')
    expect(untold({ checkpoints: [c('b', { isRead: true }), c('a')] })).toBeUndefined()
  })
  it('is not of one whose end was never heard: nobody knows whether the memory was shortened', () => {
    expect(untold({ checkpoints: [{ id: 'b', at: 3 }] })).toBeUndefined()
    expect(untold({ checkpoints: [{ id: 'b', at: 3 }, c('a')] })?.id).toBe('a')
  })
})
