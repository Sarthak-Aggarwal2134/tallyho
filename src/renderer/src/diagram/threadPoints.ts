export interface Point {
  x: number
  y: number
}

/**
 * The moments, in % of a round, at which the thread's dot gets a point of its own; between two it goes straight. Close
 * together at both ends, where a tall edge bends. diagram.css's `thread-dot` keyframes have the same steps
 * (tests/motion.test.ts).
 */
export const THREAD_STEPS: readonly number[] = [
  0, 1, 2, 3, 5, 7.5, 10, 13, 16.5, 20, 25, 31, 39, 50, 61, 69, 75, 80, 83.5, 87, 90, 92.5, 95, 97, 98, 99, 100
]

/** The curve is measured in this many pieces. */
const PIECES = 400

/**
 * Where a dot that runs along `path` at one speed is at each of THREAD_STEPS. `path` is one cubic curve, as React Flow's
 * getBezierPath writes it ("M x,y C x,y x,y x,y"); null for anything else, and the edge then has no dot.
 */
export function threadPoints(path: string): Point[] | null {
  const n = (path.match(/-?[\d.]+(?:e[-+]?\d+)?/gi) ?? []).map(Number)
  if (!/^M[^A-Z]*C[^A-Z]*$/.test(path) || n.length !== 8) return null
  const [ax, ay, bx, by, cx, cy, dx, dy] = n as [number, number, number, number, number, number, number, number]
  const on = (t: number, a: number, b: number, c: number, d: number): number =>
    (1 - t) ** 3 * a + 3 * (1 - t) ** 2 * t * b + 3 * (1 - t) * t ** 2 * c + t ** 3 * d

  let last: Point & { run: number } = { x: ax, y: ay, run: 0 }
  const pieces = Array.from({ length: PIECES }, (_, i) => {
    const t = (i + 1) / PIECES
    const [x, y] = [on(t, ax, bx, cx, dx), on(t, ay, by, cy, dy)]
    const from = last
    last = { x, y, run: from.run + Math.hypot(x - from.x, y - from.y) }
    return { from, to: last }
  })
  const length = last.run
  return THREAD_STEPS.map((percent) => {
    if (percent === 100) return { x: dx, y: dy }
    const run = (length * percent) / 100
    const piece = pieces.find((p) => p.to.run >= run) ?? pieces[0]
    if (!piece || piece.to.run === piece.from.run) return { x: ax, y: ay }
    const share = (run - piece.from.run) / (piece.to.run - piece.from.run)
    return { x: piece.from.x + (piece.to.x - piece.from.x) * share, y: piece.from.y + (piece.to.y - piece.from.y) * share }
  })
}
