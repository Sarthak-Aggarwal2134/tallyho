import { getBezierPath, Position } from '@xyflow/react'
import { describe, expect, it } from 'vitest'
import { THREAD_STEPS, threadPoints } from '../../src/renderer/src/diagram/threadPoints'

type Point = { x: number; y: number }
const far = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y)

/** An edge as React Flow draws it, from left to right unless told otherwise. */
const edge = (w: number, h: number, sourcePosition = Position.Right, targetPosition = Position.Left): string =>
  getBezierPath({ sourceX: 100, sourceY: 50, sourcePosition, targetX: 100 + w, targetY: 50 + h, targetPosition })[0]

/** The curve in 4000 small pieces, worked out here on its own, with the length up to each. */
function curve(path: string): { points: Point[]; lengths: number[] } {
  const [ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0, dx = 0, dy = 0] = (path.match(/-?[\d.]+/g) ?? []).map(Number)
  const at = (t: number, a: number, b: number, c: number, d: number): number => (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d
  const points = Array.from({ length: 4001 }, (_, i) => ({ x: at(i / 4000, ax, bx, cx, dx), y: at(i / 4000, ay, by, cy, dy) }))
  let sum = 0
  return { points, lengths: points.map((p, i) => (sum += i === 0 ? 0 : far(p, points[i - 1] ?? p))) }
}

const EDGES = {
  level: edge(47, 0),
  short: edge(60, 60),
  tall: edge(60, 400),
  'very tall': edge(40, 600),
  wide: edge(300, 300),
  downwards: edge(120, 80, Position.Bottom, Position.Top),
  upwards: edge(80, -250),
  far: edge(600, 200),
  backwards: edge(-200, 120)
}

describe('threadPoints', () => {
  it('starts at the source and ends at the target of every edge React Flow draws', () => {
    for (const [name, path] of Object.entries(EDGES)) {
      const points = threadPoints(path)
      expect(points, name).toHaveLength(THREAD_STEPS.length)
      const { points: all } = curve(path)
      expect(far(points?.[0] as Point, all[0] as Point), name).toBeLessThan(0.01)
      expect(far(points?.at(-1) as Point, all.at(-1) as Point), name).toBeLessThan(0.01)
    }
  })

  it('goes at one speed and stays on the line: within a pixel of where the curve is at every moment', () => {
    for (const [name, path] of Object.entries(EDGES)) {
      const points = threadPoints(path) ?? []
      const { points: all, lengths } = curve(path)
      const total = lengths.at(-1) ?? 0
      let step = 0
      let worst = 0
      for (let i = 0; i < all.length; i += 5) {
        const share = ((lengths[i] ?? 0) / total) * 100
        while (step < THREAD_STEPS.length - 2 && share > (THREAD_STEPS[step + 1] ?? 100)) step++
        const [from = 0, to = 100] = [THREAD_STEPS[step], THREAD_STEPS[step + 1]]
        const [a, b] = [points[step] as Point, points[step + 1] as Point]
        const f = (share - from) / (to - from)
        // Where the browser draws the dot at this moment, between two steps.
        worst = Math.max(worst, far({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f }, all[i] as Point))
      }
      expect(worst, name).toBeLessThan(1)
    }
  })

  it('reads numbers as JavaScript writes them, and gives nothing for a path of another shape', () => {
    expect(threadPoints('M1e-7,0 C10,0 10,0 20,-1.5e1')?.at(-1)).toEqual({ x: 20, y: -15 })
    for (const path of ['', 'M0,0 L10,10', 'M0,0 C1,1 2,2', 'MNaN,0 C1,1 2,2 3,3', 'M0,0 C1,1 2,2 3,3 C4,4 5,5 6,6']) expect(threadPoints(path), path).toBeNull()
  })
})
