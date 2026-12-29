// The Agents tab's Timeline view (spec §5.3): Main on top, then one lane per helper in start order, on a fixed time
// scale (at least 4 px per second, so a long run scrolls instead of squeezing) with a labelled time axis. A bar runs
// from start to end (bars of work still going reach "now"; only running work pulses); a small tick marks each tool
// call. While anything runs the view follows "now" at the right edge, until the user scrolls left; scrolling back to
// the end resumes it. Scrolling is always instant (no smooth-scroll animation). The lane name opens the same HelperDetail.
import { memo, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react'
import { axisTicks, lastMainEventAt, MARK_STEP_MS, timelineLanes, timelineScale, toolTicks, type AgentNode, type ToolTick } from '@shared/agents'
import type { TdEvent } from '@shared/events'
import type { TicketStatus } from '@shared/status'

export interface TimelineViewProps {
  tree: readonly AgentNode[]
  events: readonly TdEvent[]
  now: number
  /** The ticket's status: Main's lane stays open to "now" only while the session is busy, and pulses only while it works. */
  status: TicketStatus
  selectedId: string | null
  onOpen(id: string): void
}

const NO_TICKS: readonly ToolTick[] = []

/**
 * One lane's tool-call ticks (Task 12 M8). A long session has thousands; once the scale is fixed (4 px/s, or that of whole
 * days) their positions do not change as "now" moves, so the per-second clock does not draw them again.
 */
const LaneTicks = memo(function LaneTicks({ ticks, from, pxPerSec }: { ticks: readonly ToolTick[]; from: number; pxPerSec: number }) {
  return (
    <>
      {ticks.map((t, i) => (
        <span key={i} className="tl-tick" title={t.tool} style={{ left: ((t.at - from) / 1000) * pxPerSec }} />
      ))}
    </>
  )
})

/** The time axis's marks. There can be a thousand; like the ticks, the per-second clock does not draw them again. */
const AxisMarks = memo(function AxisMarks({ marks, pxPerSec }: { marks: ReturnType<typeof axisTicks>; pxPerSec: number }) {
  return (
    <>
      {marks.map((m) => (
        <span key={m.at} className="tl-mark" style={{ left: (m.at / 1000) * pxPerSec }}>
          {m.label}
        </span>
      ))}
    </>
  )
})

/** Fallback for the lane-name column plus the gap (160 + 12), used until the stylesheet's --tl-name-w and --tl-gap are read. */
const DEFAULT_NAME_COLUMN_PX = 172
const AT_END_SLACK_PX = 4

export function TimelineView({ tree, events, now, status, selectedId, onOpen }: TimelineViewProps): JSX.Element {
  const ticks = useMemo(() => toolTicks(events), [events])
  const lastAt = useMemo(() => lastMainEventAt(events), [events])
  const lanes = useMemo(() => timelineLanes(tree, ticks, now, { status, ...(lastAt !== undefined && { lastAt }) }), [tree, ticks, now, status, lastAt])
  const scrollRef = useRef<HTMLDivElement>(null)
  const follow = useRef(true)
  const [viewport, setViewport] = useState(0)
  // The lane-name column plus the gap before the track; the scroll area's width minus this is the visible track.
  const [nameColumn, setNameColumn] = useState(DEFAULT_NAME_COLUMN_PX)

  const from = lanes.reduce((m, b) => Math.min(m, b.start), Infinity)
  const to = lanes.reduce((m, b) => Math.max(m, b.end), -Infinity)
  const span = lanes.length === 0 ? 0 : Math.max(0, to - from)
  const { pxPerSec, widthPx } = timelineScale(span, Math.max(0, viewport - nameColumn))
  const px = (ms: number): number => ((ms - from) / 1000) * pxPerSec
  const marksSpan = span - (span % MARK_STEP_MS)
  const marks = useMemo(() => axisTicks(marksSpan, pxPerSec), [marksSpan, pxPerSec])
  const running = lanes.some((l) => l.running)

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const measure = (): void => {
      setViewport(el.clientWidth)
      // One source: the CSS custom properties that also size .tl-name and the lane gap.
      const css = getComputedStyle(el)
      const name = parseFloat(css.getPropertyValue('--tl-name-w'))
      const gap = parseFloat(css.getPropertyValue('--tl-gap'))
      if (Number.isFinite(name) && Number.isFinite(gap)) setNameColumn(name + gap)
    }
    measure()
    if (typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  // Follow "now" while running, unless the user has scrolled away from the end.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && running && follow.current) el.scrollLeft = el.scrollWidth
  }, [running, widthPx, now])

  const onScroll = (): void => {
    const el = scrollRef.current
    if (el) follow.current = el.scrollLeft + el.clientWidth >= el.scrollWidth - AT_END_SLACK_PX
  }

  return (
    <div ref={scrollRef} className="timeline-view" onScroll={onScroll}>
      <div className="tl-canvas" style={{ width: nameColumn + widthPx }}>
        <div className="tl-axis" role="group" aria-label="Time axis" style={{ marginLeft: nameColumn, width: widthPx }}>
          <AxisMarks marks={marks} pxPerSec={pxPerSec} />
        </div>
        <ul className="tl-lanes" aria-label="Helper timeline">
          {lanes.map((b) => (
            <li key={b.id} className={`tl-lane${b.id === selectedId ? ' is-selected' : ''}`} data-agent={b.id}>
              <button type="button" className="tl-name" title={b.label} aria-pressed={b.id === selectedId} onClick={() => onOpen(b.id)}>
                {b.label}
              </button>
              <div className="tl-track" style={{ width: widthPx }}>
                <div className={`tl-bar${b.running ? ' is-running' : ''}`} style={{ left: px(b.start), width: Math.max(3, px(b.end) - px(b.start)) }} />
                <LaneTicks ticks={ticks.get(b.id) ?? NO_TICKS} from={from} pxPerSec={pxPerSec} />
              </div>
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
