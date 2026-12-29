// Where a window stands once it shows more or less than before.
import { describe, expect, it } from 'vitest'
import { boundsFor } from '../../src/main/windows/bounds'

const screen = { x: 0, y: 25, width: 1920, height: 1055 }
const min = { width: 760, height: 480 }

describe('the place of a window that changes its size', () => {
  it('keeps its corner where there is room', () => {
    expect(boundsFor({ x: 100, y: 100, width: 560, height: 640 }, { width: 1100, height: 800 }, min, screen)).toEqual({ x: 100, y: 100, width: 1100, height: 800 })
  })

  it('moves as little as it takes to be on its screen as a whole', () => {
    expect(boundsFor({ x: 1300, y: 500, width: 560, height: 480 }, { width: 1100, height: 800 }, min, screen)).toEqual({ x: 820, y: 280, width: 1100, height: 800 })
    // A second screen at the left of the first one.
    expect(boundsFor({ x: -300, y: 0, width: 280, height: 640 }, { width: 1100, height: 800 }, min, { x: -1440, y: 0, width: 1440, height: 900 })).toEqual({ x: -1100, y: 0, width: 1100, height: 800 })
  })

  it('is never larger than its screen, nor smaller than its page can be', () => {
    expect(boundsFor({ x: 50, y: 50, width: 560, height: 640 }, { width: 2400, height: 1600 }, min, screen)).toEqual({ x: 0, y: 25, width: 1920, height: 1055 })
    expect(boundsFor({ x: 50, y: 50, width: 560, height: 640 }, { width: 300, height: 200 }, min, screen)).toEqual({ x: 50, y: 50, width: 760, height: 480 })
  })
})
