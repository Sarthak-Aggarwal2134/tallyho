import { useSecondClock } from '../util/useSecondClock'

/**
 * Shown over the terminal from Start until Claude Code first writes (spec §5.0 "Session start"): the words, an
 * indeterminate 150 px accent line and the seconds since `since`. Elapsed time, never a made-up percentage.
 */
export function StartingView({ since }: { since: number }) {
  const now = useSecondClock(true)
  const seconds = Math.max(0, Math.floor((now - since) / 1000))
  return (
    <div className="term-starting">
      <p className="term-starting-label" role="status">
        Starting Claude Code
      </p>
      <span className="term-starting-line" aria-hidden="true" />
      {/* A timer is not announced on every tick, unlike a status. */}
      <span className="term-starting-count" role="timer" aria-label={`${seconds} seconds`}>
        {seconds}s
      </span>
    </div>
  )
}
