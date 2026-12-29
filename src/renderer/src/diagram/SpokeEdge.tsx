// Rings' edges: a straight line between two cards, from border to border along the line between their centres.
// A ring's cards face the centre from every side, so the left/right handles the other views use would loop each
// curve around its cards. The ends come from the laid-out boxes (DiagramCanvas), not from the handles.
import { BaseEdge, type Edge, type EdgeProps } from '@xyflow/react'
import type { LayoutBox } from '@shared/diagram/types'

export type SpokeEdgeData = { x1: number; y1: number; x2: number; y2: number }
export type SpokeFlowEdge = Edge<SpokeEdgeData, 'spoke'>

interface Point {
  x: number
  y: number
}

const centreOf = (b: LayoutBox): Point => ({ x: b.x + b.width / 2, y: b.y + b.height / 2 })

/** Where the line from the box's centre towards `toward` leaves the box; the centre itself when they coincide. */
function exitPoint(b: LayoutBox, toward: Point): Point {
  const c = centreOf(b)
  const [dx, dy] = [toward.x - c.x, toward.y - c.y]
  if (dx === 0 && dy === 0) return c
  const t = Math.min(dx === 0 ? Infinity : b.width / 2 / Math.abs(dx), dy === 0 ? Infinity : b.height / 2 / Math.abs(dy))
  return { x: c.x + t * dx, y: c.y + t * dy }
}

/** The ends of a spoke from `source` to `target`, both boxes in the same coordinates. */
export function spokeEnds(source: LayoutBox, target: LayoutBox): SpokeEdgeData {
  const from = exitPoint(source, centreOf(target))
  const to = exitPoint(target, centreOf(source))
  return { x1: from.x, y1: from.y, x2: to.x, y2: to.y }
}

export function SpokeEdge({ data, markerEnd, label }: EdgeProps<SpokeFlowEdge>) {
  if (!data) return null
  const { x1, y1, x2, y2 } = data
  return <BaseEdge path={`M ${x1},${y1} L ${x2},${y2}`} markerEnd={markerEnd} label={label} labelX={(x1 + x2) / 2} labelY={(y1 + y2) / 2} />
}
