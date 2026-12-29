// "What the app saw": once a turn of Claude is over, how the work stands by the app's own eyes, with Claude's word beside a fact only where the two
// differ (docs/architecture/testing-and-exploration.md). It changes no status, no alert and not "Mark done".
import { useEffect, useRef, useState, type JSX } from 'react'
import { sawParts, type Saw, type SawPart } from '@shared/saw'
import type { TdEvent } from '@shared/events'
import { lastChangeAt, type Testing } from '@shared/testing/judge'
import { getApi } from '../api'
import { useTurnsEnded } from '../dashboard/turns'
import { useSummaryUpdates } from '../dashboard/useSummary'
import { Icon } from '../shell/Icon'
import { selectStatus, useUi } from '../store'
import { relativeTime } from '../util/time'
import { useNow } from '../watcher/useNow'
import { TestNode } from './TestNode'
import { useTestingStore } from './testingStore'

const NO_EVENTS: TdEvent[] = []

/** Who steps through the list looks at none of these. */
export const ON_SCREEN_MS = 300
/** Several reasons to ask come at one moment, as the focus and the page's own return do. */
const TOGETHER_MS = 50

/**
 * Asked once the ticket has been on screen for a moment, and again after each turn, when Claude has written something, when the code is seen to be
 * another, and when the window comes back; never by a clock. While main looks nothing more is asked, and then once more. `isOn`: false while Claude
 * works.
 */
function useSaw(ticketId: string, isOn: boolean): Saw | null {
  const turns = useTurnsEnded(ticketId)
  const updates = useSummaryUpdates(ticketId)
  const tree = useTestingStore((s) => s.looks[ticketId]?.tree)
  const folder = useUi((s) => s.tickets[ticketId]?.worktreePath)
  const [saw, setSaw] = useState<Saw | null>(null)
  const ask = useRef<() => void>(() => undefined)
  useEffect(() => {
    if (!isOn) return
    let [isOver, isRunning, isAsked] = [false, false, false]
    let timer: ReturnType<typeof setTimeout> | undefined
    const run = (): void => {
      if (isOver || document.visibilityState !== 'visible') return
      if (isRunning) return void (isAsked = true)
      isRunning = true
      isAsked = false
      getApi()
        .testing.saw(ticketId)
        // What cannot be read now says nothing.
        .catch(() => null)
        .then((next) => {
          isRunning = false
          if (isOver) return
          setSaw(next)
          if (isAsked) run()
        })
    }
    const after = (ms: number): void => {
      clearTimeout(timer)
      timer = setTimeout(run, ms)
    }
    const again = (): void => after(TOGETHER_MS)
    ask.current = again
    after(ON_SCREEN_MS)
    window.addEventListener('focus', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      isOver = true
      ask.current = () => undefined
      clearTimeout(timer)
      window.removeEventListener('focus', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [ticketId, isOn, folder])
  // What was there when the ticket came on screen is no news, nor is the first look at the code.
  const seen = useRef({ turns, updates, tree })
  useEffect(() => {
    const was = seen.current
    seen.current = { turns, updates, tree: tree ?? was.tree }
    if (was.turns !== turns || was.updates !== updates || (was.tree !== undefined && tree !== undefined && was.tree !== tree)) ask.current()
  }, [turns, updates, tree])
  return isOn ? saw : null
}

function Sign({ sign }: { sign: SawPart['sign'] }): JSX.Element {
  // Not green: that stands for a check that the app saw run.
  return sign === 'done' ? <Icon name="check" size={13} className="saw-done" /> : <TestNode state={sign === 'open' ? 'waiting' : sign} isSmall />
}

/** Its parent keys it by the ticket. */
export function SawLine({ ticketId, testing }: { ticketId: string; testing: Testing }): JSX.Element | null {
  const events = useUi((s) => s.events[ticketId]) ?? NO_EVENTS
  const status = useUi((s) => selectStatus(s, ticketId))
  const hasTurn = useTurnsEnded(ticketId) > 0
  const saw = useSaw(ticketId, hasTurn && (status === 'your-turn' || status === 'ended'))
  const look = useTestingStore((s) => s.looks[ticketId])
  const now = useNow()
  if (!saw?.hasChange) return null
  const { claims, ...facts } = saw
  // Its word is of the code that main has looked at. When another one was seen since, it is of before.
  const isSameCode = saw.at >= lastChangeAt(events) && (look?.tree === undefined || look.tree === saw.tree)
  const parts = sawParts(testing, { ...facts, ...(claims && isSameCode && { claims }) })
  return (
    <section className="saw-line" aria-label="What the app saw">
      <h3>What the app saw</h3>
      <ul>
        {[...parts.filter((p) => p.differs === undefined), ...parts.filter((p) => p.differs !== undefined)].map((p) => (
          <li key={p.is} className={p.differs === undefined ? undefined : 'is-differing'} title={p.why}>
            <Sign sign={p.sign} />
            <span>
              {p.differs ?? p.words}
              {p.readAt !== undefined && `, read ${relativeTime(Math.min(p.readAt, now), now)}`}
            </span>
          </li>
        ))}
      </ul>
      <span className="saw-when">{relativeTime(Math.min(saw.at, now), now)}</span>
    </section>
  )
}
