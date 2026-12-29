// Settings → About (spec §5.10): the local-first promise, in the app. Where the app itself connects to (by default
// GitHub alone, for a pull request that is looked at), Claude Code's own traffic beside that list, the commit and PR attribution choice, and Claude Code updates.
// Like Appearance, its one choice saves at once. Each part is its own block; the tour's replay (spec §5.12) goes last.
import { useEffect, useState } from 'react'
import type { ClaudeInfo, NetworkEntry } from '@shared/ipc'
import type { Settings } from '@shared/settings'
import { errorMessage, getApi } from '../api'
import { SetupCheck } from '../onboarding/SetupCheck'
import { SETUP_ID } from '../onboarding/setupStore'
import { openGuide } from '../onboarding/useGuide'
import { useTour } from '../onboarding/useTour'
import { Wordmark } from '../shell/Wordmark'
import { useUi } from '../store'
import { useUsage } from '../usage/usageStore'
import { aboutSentence, useWhatIsRead } from '../watcher/whatIsRead'
import { saveSettings } from './saveSettings'

type Attribution = Settings['attribution']

/**
 * The manual route, for Claude Code that cannot take the setting per session: the settings docs' form for a file that
 * older versions also read, with all three parts off. `"attribution": false` makes Claude Code before 2.1.281 skip the
 * whole settings file.
 */
export const MANUAL_ATTRIBUTION = '"attribution": { "commit": "", "pr": "", "sessionUrl": false }'

const OPTIONS: ReadonlyArray<{ id: Attribution; label: string }> = [
  { id: 'follow', label: 'Follow my Claude Code setting' },
  { id: 'off', label: 'Off for ticket sessions' }
]

/** Main works the list out from the saved settings; it is read again when a Jira token or the command of a repo changes, and when Codex turns up. */
function useNetworkList(): { list: NetworkEntry[] | null; error: string | null } {
  const jira = useUi((s) => `${s.jira.configured} ${s.jira.site ?? ''}`)
  const setup = useUi((s) => (s.settings?.repos ?? []).map((r) => `${r.path} ${r.setupCommand ?? ''} ${r.cleanupCommand ?? ''}`).join('\n'))
  const hasCodex = useUsage().some((u) => u.provider === 'codex' && u.isThere)
  const [list, setList] = useState<NetworkEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    getApi()
      .system.networkList()
      .then((l) => {
        if (!live) return
        setList(l)
        setError(null)
      })
      .catch((err: unknown) => live && setError(errorMessage(err)))
    return () => {
      live = false
    }
  }, [jira, setup, hasCodex])
  return { list, error }
}

/** The saved choice; a change saves at once (saveSettings: shown first, then saved by main), as Appearance does. */
function useAttribution(): { value: Attribution; set(next: Attribution): void; error: string | null } {
  const value = useUi((s) => s.settings?.attribution) ?? 'follow'
  const [error, setError] = useState<string | null>(null)
  const set = (next: Attribution): void => {
    const current = useUi.getState().settings
    if (!current || current.attribution === next) return
    setError(null)
    saveSettings({ attribution: next }).catch((err: unknown) => setError(`The choice could not be saved: ${errorMessage(err)}`))
  }
  return { value, set, error }
}

function NetworkBlock() {
  const { scope, jira, hasTeams } = useWhatIsRead()
  const isFinding = useUi((s) => s.settings?.findMatches === true)
  const { list, error } = useNetworkList()
  return (
    <div className="about-block">
      <h3 id="settings-network" className="theme-files-title">
        What the app connects to
      </h3>
      {error ? (
        <p className="inline-error" role="alert">
          {error}
        </p>
      ) : list === null ? (
        <p className="muted small">Checking…</p>
      ) : list.length === 0 ? (
        <p className="small">Nothing. With your settings now, the app itself makes no network connections.</p>
      ) : (
        <ul className="about-network" aria-labelledby="settings-network">
          {list.map((e) => (
            <li key={`${e.host}\n${e.why}`}>
              <code>{e.host}</code>
              <span className="muted small">{e.why}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="small">Claude Code talks to Anthropic, as in the terminal. {aboutSentence(scope, jira, hasTeams)}{isFinding && ' At most once an hour it also gets the beginning of each open ticket, to find those about the same work.'}</p>
      <p className="small">
        The app changes one thing outside this computer: the status of a Jira issue, when you pick a new one in its ticket. With an API token it asks Jira itself, otherwise your
        Claude Code does it through its Jira connector.
      </p>
      <p className="muted small">{hasTeams ? 'Links you click, to Jira, Slack and Teams and inside messages,' : 'Links you click, to Jira and Slack and inside Slack messages,'} open in your browser.</p>
    </div>
  )
}

function AttributionBlock({ info }: { info: ClaudeInfo | null }) {
  const { value, set, error } = useAttribution()
  const caps = info?.caps ?? null
  const perSession = caps?.attributionSetting === true
  const who = info?.version ? `Claude Code ${info.version}` : 'Your Claude Code'
  return (
    <div className="about-block">
      <h3 id="settings-attribution" className="theme-files-title">
        Commit and PR attribution
      </h3>
      <p className="muted small">
        Whether Claude Code adds its attribution to commits and pull requests made in ticket sessions: a Co-Authored-By line, a &quot;Generated with Claude
        Code&quot; line and, where it adds one, a session link.
      </p>
      <fieldset className="about-choice" aria-labelledby="settings-attribution">
        {OPTIONS.map((o) => (
          <label key={o.id} className="radio">
            <input type="radio" name="attribution" value={o.id} checked={value === o.id} disabled={!perSession} onChange={() => perSession && set(o.id)} />
            <span>{o.label}</span>
          </label>
        ))}
      </fieldset>
      {info === null ? (
        <p className="muted small">Checking Claude Code…</p>
      ) : perSession ? (
        <p className="muted small">
          Saved at once. Applies to ticket sessions started or resumed after a change. Your organisation&apos;s managed settings, and your own CLAUDE.md or memory
          rules about attribution, still come first.
        </p>
      ) : (
        <p className="note">
          {who} can&apos;t take this setting for each session. To turn attribution off in Claude Code itself, for every session, add this line to{' '}
          <code>~/.claude/settings.json</code>: <code>{MANUAL_ATTRIBUTION}</code>
        </p>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

/** The same three lines as on the welcome, for later. What says that Claude Code cannot be used leads here. */
function SetupBlock() {
  return (
    <div className="about-block" data-tour="setup">
      <h3 id={SETUP_ID} className="theme-files-title" tabIndex={-1}>
        What the app needs
      </h3>
      <SetupCheck />
    </div>
  )
}

function UpdatesBlock({ info }: { info: ClaudeInfo | null }) {
  return (
    <div className="about-block">
      <h3 className="theme-files-title">Updates</h3>
      {info?.versionChange && (
        <p className="small" role="status">
          {`${info.versionChange}.`}
        </p>
      )}
      <p className="muted small">The app never updates Claude Code for you, and never restarts while a ticket session is running.</p>
    </div>
  )
}

/** The guide and the short tour (spec §5.12), over whatever is on screen; Settings stays open behind them. In a narrow window, which has no "?", this is the way there. */
function GuideBlock() {
  const { start } = useTour()
  return (
    <div className="about-block">
      <h3 className="theme-files-title">Guide</h3>
      <p className="muted small">The guide lists what the app can do and shows where it is. The tour is a short walk round the window.</p>
      <div className="settings-actions">
        <button type="button" className="btn btn-small" aria-haspopup="dialog" onClick={openGuide}>
          Open the guide
        </button>
        <button type="button" className="btn btn-small" onClick={start}>
          Take the tour
        </button>
      </div>
    </div>
  )
}

export function AboutSection({ info }: { info: ClaudeInfo | null }) {
  return (
    <section className="settings-section" aria-labelledby="settings-about">
      <h2 id="settings-about">About</h2>
      <div data-tour="name">
        <Wordmark />
      </div>
      <p className="muted small">It runs on your computer, with no telemetry and no login of its own.</p>
      <SetupBlock />
      <NetworkBlock />
      <AttributionBlock info={info} />
      <UpdatesBlock info={info} />
      <GuideBlock />
    </section>
  )
}
