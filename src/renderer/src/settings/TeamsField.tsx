// Settings → Watcher: Microsoft Teams. Off until the user turns it on, and all that they have to know for that stands beside it.
import { useId, useState } from 'react'
import { errorMessage } from '../api'
import { BetaTag } from '../shell/BetaTag'
import { useUi } from '../store'
import { TEAMS_WATCHER_OFF } from '../watcher/teamsText'
import { teamsFacts } from '../watcher/whatIsRead'
import { saveSettings } from './saveSettings'

export function TeamsField() {
  const isOn = useUi((s) => s.settings?.teamsEnabled === true)
  const intervalMin = useUi((s) => s.settings?.teamsIntervalMin ?? 60)
  const isWatcherOff = useUi((s) => s.watcher.state === 'off')
  const [error, setError] = useState<string | null>(null)
  const factsId = useId()
  const toggle = (): void => {
    setError(null)
    // Shown once it is saved: a switch must not look as if it were in force when it is not.
    saveSettings({ teamsEnabled: !isOn }, { optimistic: false }).catch((err: unknown) => setError(`This could not be saved: ${errorMessage(err)}`))
  }
  return (
    <div className="teams-field" data-tour="teams">
      <div className="beta-head">
        <h3>Microsoft Teams</h3>
        <BetaTag />
      </div>
      <ul id={factsId} className="teams-facts muted small">
        {teamsFacts(intervalMin).map((fact) => (
          <li key={fact}>{fact}</li>
        ))}
      </ul>
      <button
        type="button"
        role="switch"
        className="switch"
        aria-checked={isOn}
        aria-describedby={factsId}
        onKeyDown={(e) => {
          // Held down, Enter would click again and again.
          if (e.repeat) e.preventDefault()
        }}
        onClick={toggle}
      >
        <span className="switch-track" aria-hidden="true">
          <span className="switch-thumb" />
        </span>
        <span>Read Microsoft Teams</span>
      </button>
      <p className="muted small" role="status">
        Saved at once. {isOn && (isWatcherOff ? TEAMS_WATCHER_OFF : 'The Watcher page says what came of each check.')}
      </p>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
