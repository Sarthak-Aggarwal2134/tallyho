// Prints the two springs of src/renderer/src/styles/motion.css as CSS linear() easings.
// Usage: node scripts/spring.mjs, then paste the lines over the ones in motion.css (tests/motion.test.ts compares them).
import { fileURLToPath } from 'node:url'

/** Our own numbers. `response` is the spring's period in seconds; `damping` below 1 passes the target a little. */
const SPRINGS = [
  { name: '--spring-snappy', response: 0.3, damping: 0.8, ms: 350 },
  { name: '--spring-soft', response: 0.45, damping: 0.88, ms: 500 }
]

/**
 * Where a spring pulled from 0 to 1 and let go at rest is, at `count` evenly spaced moments over `durationMs`. The last
 * point is 1: the fraction of a percent that is left by then is not worth a longer animation.
 */
export function springPoints(response, damping, durationMs, count = 32) {
  const omega = (2 * Math.PI) / response
  const decay = damping * omega
  const swing = omega * Math.sqrt(1 - damping * damping)
  return Array.from({ length: count }, (_, i) => {
    if (i === 0) return 0
    if (i === count - 1) return 1
    const t = ((i / (count - 1)) * durationMs) / 1000
    return 1 - Math.exp(-decay * t) * (Math.cos(swing * t) + (decay / swing) * Math.sin(swing * t))
  })
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const s of SPRINGS) {
    const points = springPoints(s.response, s.damping, s.ms).map((p) => Number(p.toFixed(3)))
    console.log(`${s.name}: linear(${points.join(', ')});\n${s.name}-ms: ${s.ms}ms;`)
  }
}
