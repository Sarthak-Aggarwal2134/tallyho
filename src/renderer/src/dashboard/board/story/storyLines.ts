// The arrows of a story: from the start to both lanes, and in each lane on to its ends. Pure: boxes in, paths out.
import type { Box } from '../../change/sceneLines'

export interface StoryArrow {
  id: 'before' | 'now' | 'before-on' | 'now-on'
  d: string
  tip: string
}
const middle = (b: Box): number => b.top + b.height / 2
const n = (...all: number[]): string => all.map((x) => Math.round(x * 10) / 10).join(' ')
/** Open, as somebody draws one by hand. */
const tip = (x: number, y: number): string => `M${n(x - 9, y - 6)}L${n(x, y)}L${n(x - 9, y + 6)}`
const right = (b: Box): number => b.left + b.width
/** Room between an arrow and the boxes. */
const GAP = 4

function arrow(id: StoryArrow['id'], from: Box, to: Box, startAt: number): StoryArrow {
  const [x1, x2] = [right(from) + GAP, to.left - GAP]
  const y2 = middle(to)
  const half = (x1 + x2) / 2
  return { id, d: Math.abs(startAt - y2) < 1 ? `M${n(x1, y2)}L${n(x2, y2)}` : `M${n(x1, startAt)}C${n(half, startAt)} ${n(half, y2)} ${n(x2, y2)}`, tip: tip(x2, y2) }
}

/** `ends`: the first box behind each lane. Nothing before it was measured. */
export function arrowsOf({ start, before, now, beforeEnd, nowEnd }: { start: Box; before?: Box | undefined; now: Box; beforeEnd?: Box | undefined; nowEnd?: Box | undefined }): StoryArrow[] {
  if (now.width === 0) return []
  // They leave the start apart from each other, as the two ways that it can go on.
  const at = (share: number): number => start.top + start.height * share
  return [
    ...(before ? [arrow('before', start, before, at(0.38)), ...(beforeEnd ? [arrow('before-on', before, beforeEnd, middle(before))] : [])] : []),
    arrow('now', start, now, at(before ? 0.62 : 0.5)),
    ...(nowEnd ? [arrow('now-on', now, nowEnd, middle(now))] : [])
  ]
}
