import { stopwatch } from '../util/time'
import { useSecondClock } from '../util/useSecondClock'
import { useWindowVisible } from '../util/useWindowVisible'

function Ticking({ since, on }: { since: number; on: boolean }) {
  const now = useSecondClock(on)
  return <span className="t-chip-time">{stopwatch(now - since)}</span>
}

/**
 * How long the turn has run, "4:12", counting up while the window can be seen. A component of its own, so that a second
 * going by renders this text and nothing else.
 */
export function TurnClock({ since }: { since: number }) {
  const visible = useWindowVisible()
  // A new one when the window comes back: it starts with the time as it is then, not with the one it stood still at.
  return <Ticking key={String(visible)} since={since} on={visible} />
}
