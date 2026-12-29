// The thread (spec §5.0): an edge to running work, drawn in the accent with a soft SVG glow and one small dot
// travelling along it. The dot is HTML that diagram.css moves by transform, so that it redraws nothing (an SVG motion path
// repaints on every frame). It is left out under Reduce motion; the glow stays.
// Colours come from diagram.css (theme variables); this file only draws shapes.
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps } from '@xyflow/react'
import { useId, useMemo, type CSSProperties } from 'react'
import { REDUCED_MOTION_QUERY, useMediaQuery } from '../util/useMediaQuery'
import { threadPoints } from './threadPoints'

/** Room around the edge for the blur. */
const GLOW_MARGIN = 24
/** Room around the dot's way, which also gives a level edge's box a height. */
const DOT_MARGIN = 4

/** A box over the whole path, with the dot's points in it as the variables that diagram.css's keyframes read. */
function dotBox(path: string): CSSProperties | null {
  const points = threadPoints(path)
  if (!points) return null
  const [xs, ys] = [points.map((p) => p.x), points.map((p) => p.y)]
  // On whole pixels, to which the browser would round the dot anyway, and make it an oval.
  const [left, top] = [Math.floor(Math.min(...xs)) - DOT_MARGIN, Math.floor(Math.min(...ys)) - DOT_MARGIN]
  return {
    left,
    top,
    width: Math.max(...xs) + DOT_MARGIN - left,
    height: Math.max(...ys) + DOT_MARGIN - top,
    ...Object.fromEntries(points.map((p, i) => [`--thread-${i}`, `${(p.x - left).toFixed(2)}px, ${(p.y - top).toFixed(2)}px`]))
  }
}

export function ThreadEdge({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label }: EdgeProps) {
  const reduceMotion = useMediaQuery(REDUCED_MOTION_QUERY)
  // useId's characters are not all valid in url(#…); keep the safe ones.
  const glowId = `thread-glow-${useId().replace(/[^\w-]/g, '')}`
  // The same curve as React Flow's default edge, so a helper finishing only changes the colour.
  const [path, labelX, labelY] = getBezierPath({ sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition })
  // The filter region in user space: a level edge has a zero-height box, which would collapse a box-relative region
  // and hide the edge. Control points share the endpoints' rows or columns, so the endpoints bound the curve.
  const x = Math.min(sourceX, targetX) - GLOW_MARGIN
  const y = Math.min(sourceY, targetY) - GLOW_MARGIN
  const width = Math.abs(targetX - sourceX) + 2 * GLOW_MARGIN
  const height = Math.abs(targetY - sourceY) + 2 * GLOW_MARGIN
  const glow = `url(#${glowId})`
  // The Agents tab renders every second while a helper runs; the way only changes with the layout.
  const dot = useMemo(() => (reduceMotion ? null : dotBox(path)), [path, reduceMotion])
  return (
    <>
      <defs>
        <filter id={glowId} filterUnits="userSpaceOnUse" x={x} y={y} width={width} height={height}>
          <feGaussianBlur stdDeviation="2.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>
      {/* A merged edge keeps its "×N" label, as on the default edge. */}
      <BaseEdge path={path} className="thread-edge-path" filter={glow} label={label} labelX={labelX} labelY={labelY} />
      {dot && (
        <EdgeLabelRenderer>
          <div className="thread-dot" style={dot} aria-hidden="true" />
        </EdgeLabelRenderer>
      )}
    </>
  )
}
