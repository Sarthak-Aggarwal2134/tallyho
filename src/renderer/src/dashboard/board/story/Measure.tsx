// What became faster or smaller, as two bars on one scale. Only of something that somebody has measured.
import type { JSX } from 'react'
import type { BoardStory } from '@shared/board'
import { plainText } from '@shared/sanitize'

const number = (n: number): string => n.toLocaleString('en-US', { maximumFractionDigits: 2 })

export function BarOf({ measure, side }: { measure: BoardStory['measure']; side: 'before' | 'now' }): JSX.Element | null {
  if (measure === undefined) return null
  if (measure === 'none') return <span className="tale-note">not measured</span>
  const most = Math.max(measure.before, measure.now)
  return (
    <span className="tale-measure">
      <span className="tale-bar" style={{ inlineSize: `${most > 0 ? Math.max(2, (measure[side] / most) * 100) : 0}%` }} />
      <span>
        {number(measure[side])} {plainText(measure.unit)}
      </span>
    </span>
  )
}

/** With what, how often, and by whom. */
export const MeasuredBy = ({ measure }: { measure: BoardStory['measure'] }): JSX.Element | null =>
  measure === undefined || measure === 'none' ? null : (
    <p className="tale-measured" dir="auto">
      {plainText(measure.what)}, measured by {plainText(measure.by)}: {plainText(measure.how)}
    </p>
  )
