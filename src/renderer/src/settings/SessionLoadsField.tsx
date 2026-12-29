// Settings → Claude Code: what the session of a ticket loads at its start. All is on until the user turns it off.
import { useId, useState } from 'react'
import { pluginLabel } from '@shared/sessionLoads'
import { errorMessage } from '../api'
import { useUi } from '../store'
import { saveSettings } from './saveSettings'
import { SESSION_LOADS_ID, useSessionPlugins } from './sessionPlugins'

function Switch({ name, isOn, factsId, onToggle }: { name: string; isOn: boolean; factsId: string; onToggle(): void }) {
  return (
    <button type="button" role="switch" className="switch" aria-checked={isOn} aria-describedby={factsId} onKeyDown={(e) => e.repeat && e.preventDefault()} onClick={onToggle}>
      <span className="switch-track" aria-hidden="true">
        <span className="switch-thumb" />
      </span>
      <span>{name}</span>
    </button>
  )
}

export function SessionLoadsField() {
  const view = useSessionPlugins()
  const connectorsOff = useUi((s) => s.settings?.sessionConnectorsOff === true)
  const off = useUi((s) => s.settings?.sessionPluginsOff)
  const [error, setError] = useState<string | null>(null)
  const id = useId()
  const save = (patch: Parameters<typeof saveSettings>[0]): void => {
    setError(null)
    saveSettings(patch).catch((err: unknown) => setError(`This could not be saved: ${errorMessage(err)}`))
  }
  // From what is saved now: a second press must not undo the first. Those that are gone stay in the list.
  const toggle = (plugin: string): void => {
    const now = useUi.getState().settings?.sessionPluginsOff ?? []
    save({ sessionPluginsOff: now.includes(plugin) ? now.filter((p) => p !== plugin) : [...now, plugin] })
  }
  const all = view?.plugins.map((p) => p.id) ?? []
  return (
    <div className="teams-field session-loads" data-tour="session-loads">
      <h3 id={SESSION_LOADS_ID} tabIndex={-1}>
        What a ticket session loads
      </h3>
      {view === null ? (
        <p className="muted small">Looking at your Claude Code…</p>
      ) : view.tooOld ? (
        <p className="muted small">Your Claude Code is too old to choose this: ticket sessions load everything.</p>
      ) : (
        <>
          <p className="muted small">Each one that is off means fewer tokens at each start. A change counts for new starts and the next Resume, not for a session that runs.</p>
          <Switch name="Connectors of claude.ai" isOn={!connectorsOff} factsId={`${id}c`} onToggle={() => save({ sessionConnectorsOff: !connectorsOff })} />
          <p id={`${id}c`} className="muted small">
            Off: Claude cannot read or write in Slack, Jira, Drive and others in a ticket’s session, unless a plugin has its own way there. The checks of the watcher and what the app does itself keep them.
          </p>
          {view.unreadable ? (
            <p className="inline-error">Your Claude Code settings file cannot be read, so your plugins cannot be listed. What you turned off stays off.</p>
          ) : (
            <>
              <p id={`${id}p`} className="muted small">
                Plugins. Off: its skills, commands, agents, hooks and servers are not there in a ticket’s session.
              </p>
              {view.plugins.length === 0 && <p className="muted small">No plugin is turned on in your Claude Code settings.</p>}
              <ul className="session-loads-plugins">
                {view.plugins.map((p) => (
                  <li key={p.id}>
                    {p.ofOrganisation ? (
                      <>
                        <span>{pluginLabel(p.id, all)}</span> <span className="muted small">Turned on by your organisation.</span>
                      </>
                    ) : (
                      <Switch name={pluginLabel(p.id, all)} isOn={!off?.includes(p.id)} factsId={`${id}p`} onToggle={() => toggle(p.id)} />
                    )}
                  </li>
                ))}
              </ul>
              <p className="muted small">
                Listed are the plugins that your own Claude Code settings turn on, and your organisation’s. The app can turn off yours, also where a repository turns one on too. One that only a repository or your claude.ai account brings, with no line in your settings, is not listed and stays on. One that your organisation turns on stays on.
              </p>
            </>
          )}
        </>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}
