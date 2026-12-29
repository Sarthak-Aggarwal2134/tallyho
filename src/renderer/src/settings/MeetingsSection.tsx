import { useEffect, useState } from 'react'
import { errorMessage } from '../api'
import { WayList } from '../meetings/DayList'
import { chooseWay, lookAtWays, useMeetings } from '../meetings/meetingsStore'
import { FROM_WAY } from '../meetings/meetingWords'
import { useUi } from '../store'
import { saveSettings } from './saveSettings'

/** Where the meetings above the page come from. Each choice is a press on a button of its own, and counts at once: no arrow key makes macOS ask, or starts a paid run. */
export function MeetingsSection() {
  const view = useMeetings()
  const remind = useUi((s) => s.settings?.meetingsRemind === true)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => void lookAtWays(), [])
  const from = view?.from
  const isOn = from !== undefined && from !== 'off'
  return (
    <section className="settings-section" aria-labelledby="settings-meetings">
      <h2 id="settings-meetings">Meetings</h2>
      <p className="muted small">
        A line above the page with the meetings of today, each a press away from its call. The app only reads your calendar, and keeps no guests and no notes. {!isOn && 'Now it reads none.'}
        {isOn && `Now they are read ${FROM_WAY[from]}.`}
      </p>
      {view && <WayList view={view} onChoose={(way) => void chooseWay(way)} />}
      <div className="form settings-form">
        <div className="settings-actions">
          <button type="button" className="btn" disabled={from === 'off'} onClick={() => void chooseWay('off')}>
            {from === 'off' ? 'No meetings are shown' : 'Show no meetings'}
          </button>
        </div>
        <div className="field-group">
          <label className="radio">
            <input
              type="checkbox"
              checked={remind}
              aria-describedby="meetings-remind"
              onChange={(e) => {
                setError(null)
                saveSettings({ meetingsRemind: e.target.checked }).catch((err: unknown) => setError(errorMessage(err)))
              }}
            />
            <span>Remind me a minute before a meeting</span>
          </label>
          <span id="meetings-remind" className="muted small">
            A notification of the Mac. Google Calendar sends one of its own, so this is off at first.
          </span>
        </div>
      </div>
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
