import { WATCHER_TICKET_ID } from '@shared/ticket'
import { selectNeedYou, useUi } from '../store'
import { openQuestion } from '../watcher/slackQuestion'
import { useWatcherSwitch } from '../watcher/useWatcherSwitch'
import { switchLabel, switchTitle } from '../watcher/watcherText'
import { Icon } from './Icon'

/**
 * The watcher's on/off switch (Ruling P28): "Watcher · on", or what needs a look (paused, failed); the tooltip has the
 * next check time. Held off by an env var or a test run, it stays off and the tooltip says why. While main waits for the answer
 * to the question about Slack it is no switch but the way to it: turning it off is in Settings and the Watcher panel.
 */
function WatcherSwitch() {
  const watcher = useUi((s) => s.watcher)
  const hasTeams = useUi((s) => s.settings?.teamsEnabled === true)
  const sw = useWatcherSwitch()
  const inside = (
    <>
      <span className={`sb-dot watcher-${watcher.state}`} aria-hidden="true">
        <span className="watcher-dot" />
      </span>
      <span>{`Watcher · ${switchLabel(watcher)}`}</span>
    </>
  )
  if (watcher.asks) {
    return (
      <button type="button" aria-haspopup="dialog" className="sb-item sb-switch" title={switchTitle(watcher, hasTeams)} onClick={openQuestion}>
        {inside}
      </button>
    )
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={sw.on}
      aria-disabled={sw.held !== null}
      className="sb-item sb-switch"
      title={sw.error ?? switchTitle(watcher, hasTeams)}
      onClick={sw.toggle}
    >
      {inside}
    </button>
  )
}

const KEEPING_AWAKE = 'Keeping the Mac awake while Claude works'

/** A cup while main keeps the Mac awake (Settings → General). */
function AwakeCup() {
  const active = useUi((s) => s.keepingAwake)
  if (!active) return null
  return (
    <span className="sb-item" role="img" aria-label={KEEPING_AWAKE} title={KEEPING_AWAKE}>
      <Icon name="coffee" size={12} />
    </span>
  )
}

/** Under the panel, on the backdrop: the watcher, running sessions, tickets that need you, the cup, the branch, Claude Code. */
export function StatusBar({ claudeVersion }: { claudeVersion: string | null }) {
  const sessions = useUi((s) => (s.running ?? []).filter((id) => id !== WATCHER_TICKET_ID).length)
  const needYou = useUi(selectNeedYou)
  const branch = useUi((s) => (s.selectedId ? s.tickets[s.selectedId]?.branch : undefined))

  return (
    <footer className="statusbar" data-tour="status-bar">
      <WatcherSwitch />
      <span className="sb-item">{sessions === 1 ? '1 session' : `${sessions} sessions`}</span>
      {needYou > 0 && (
        <span className="sb-item">
          <span className="sb-dot is-needs" aria-hidden="true" />
          <span>{needYou === 1 ? '1 needs you' : `${needYou} need you`}</span>
        </span>
      )}
      <AwakeCup />
      <span className="sb-spacer" />
      {branch && (
        <span className="sb-item sb-branch" title={branch}>
          <Icon name="git-branch" size={11} />
          <span className="sb-text">{branch}</span>
        </span>
      )}
      {claudeVersion && <span className="sb-item">{`Claude Code ${claudeVersion}`}</span>}
    </footer>
  )
}
