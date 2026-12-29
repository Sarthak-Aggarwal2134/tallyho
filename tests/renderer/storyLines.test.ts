// The arrows of a story, from measured boxes.
import { describe, expect, it } from 'vitest'
import { arrowsOf } from '../../src/renderer/src/dashboard/board/story/storyLines'

const START = { left: 0, top: 100, width: 100, height: 100 }
const BEFORE = { left: 200, top: 0, width: 100, height: 60 }
const NOW = { left: 200, top: 200, width: 100, height: 60 }
const END = { left: 400, top: 0, width: 100, height: 60 }

describe('the arrows', () => {
  it('leave the start apart, and end in the middle of each lane', () => {
    const [before, now] = arrowsOf({ start: START, before: BEFORE, now: NOW })
    expect([before!.id, before!.d]).toEqual(['before', 'M104 138C150 138 150 30 196 30'])
    expect([now!.id, now!.d]).toEqual(['now', 'M104 162C150 162 150 230 196 230'])
    expect(before!.tip).toBe('M187 24L196 30L187 36')
  })

  it('go on straight to the ends that are there, and to no other', () => {
    expect(arrowsOf({ start: START, before: BEFORE, now: NOW, beforeEnd: END }).map((a) => [a.id, a.d])).toEqual([
      ['before', expect.any(String)],
      ['before-on', 'M304 30L396 30'],
      ['now', expect.any(String)]
    ])
  })

  it('are none before anything was measured, and one from the middle where nothing was there before', () => {
    expect(arrowsOf({ start: START, now: { ...NOW, width: 0 } })).toEqual([])
    expect(arrowsOf({ start: START, now: { ...NOW, top: 120 } }).map((a) => a.d)).toEqual(['M104 150L196 150'])
  })
})
