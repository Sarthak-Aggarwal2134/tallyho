import { useRef, useState } from 'react'
import { errorMessage } from '../api'
import { useUi } from '../store'
import { saveSettings } from './saveSettings'

/** The direct messages that the user leaves out by hand. Each is taken back at once. */
export function LeftOutChats() {
  const chats = useUi((s) => s.settings?.leftOutChats) ?? []
  const [error, setError] = useState<string | null>(null)
  const field = useRef<HTMLFieldSetElement>(null)
  const takeBack = (channelId: string): void => {
    setError(null)
    saveSettings({ leftOutChats: chats.filter((c) => c.channelId !== channelId) }, { optimistic: false })
      // The button that was pressed is gone.
      .then(() => field.current?.focus())
      .catch((err: unknown) => setError(errorMessage(err)))
  }
  return (
    <fieldset ref={field} className="field" tabIndex={-1} aria-describedby="left-out-note">
      <legend>Slack messages that are left out</legend>
      <p id="left-out-note" className="muted small">
        {chats.length === 0
          ? 'What an app wrote is left out by itself, where Slack says so. For any other direct message: right click its ticket in the list, then "Leave out messages from…".'
          : 'Direct messages of these make no tickets and no alerts. Once taken back, what comes from then on is there again. What came before is not read once more.'}
      </p>
      {chats.length > 0 && (
        <ul className="left-out-chats">
          {chats.map(({ channelId, name }) => (
            <li key={channelId} className="settings-tool-row">
              <bdi>{name}</bdi>
              <button type="button" className="btn" aria-label={`Take back ${name}`} onClick={() => takeBack(channelId)}>
                Take back
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </fieldset>
  )
}
