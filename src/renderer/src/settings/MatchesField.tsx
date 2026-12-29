// Settings → Watcher: whether the app looks for tickets about the same work, what that sends, and "Look now".
import { useId, useState } from 'react'
import { errorMessage, getApi } from '../api'
import { useMatches } from '../matches/matchStore'
import { useUi } from '../store'
import { atTime } from '../util/time'
import { useMinuteClock } from '../util/useMinuteClock'
import { saveSettings } from './saveSettings'

export const WHAT_IS_SENT =
  'Fixed rules compare keys and links on this Mac. When something new has come, Claude also looks, by itself at most once an hour: your Claude Code sends the first 700 characters of each open ticket, with its messages, to Haiku, a small model. Of Slack and Teams only what you let a check read now goes along. That uses a little of your Claude limit. The app only asks you, and joins nothing by itself.'

export function MatchesField() {
  const isOn = useUi((s) => s.settings?.findMatches === true)
  const { isLooking, at, problem } = useMatches((s) => s.view.look)
  const now = useMinuteClock()
  const [error, setError] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const factsId = useId()
  const toggle = (): void => {
    setError(null)
    saveSettings({ findMatches: !isOn }, { optimistic: false }).catch((err: unknown) => setError(`This could not be saved: ${errorMessage(err)}`))
  }
  const look = (): void => {
    setSaid(null)
    getApi()
      .matches.lookNow()
      .then((r) => 'refused' in r && setSaid(r.refused), (err: unknown) => setSaid(errorMessage(err)))
  }
  const last = at === undefined ? 'Claude has not looked yet.' : `Claude last looked ${atTime(at, now)}.`
  return (
    <div className="teams-field" data-tour="matches">
      <h3>Tickets about the same work</h3>
      <p id={factsId} className="muted small">
        {WHAT_IS_SENT}
      </p>
      <button type="button" role="switch" className="switch" aria-checked={isOn} aria-describedby={factsId} onKeyDown={(e) => e.repeat && e.preventDefault()} onClick={toggle}>
        <span className="switch-track" aria-hidden="true">
          <span className="switch-thumb" />
        </span>
        <span>Look for tickets about the same work</span>
      </button>
      <div className="match-look">
        <button type="button" className="btn btn-small" disabled={!isOn} aria-disabled={isLooking || undefined} onClick={() => !isLooking && look()}>
          Look now
        </button>
        <span className="muted small" role="status">
          {isLooking ? 'Claude looks …' : [said ?? problem, last].filter(Boolean).join(' ')}
        </span>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
