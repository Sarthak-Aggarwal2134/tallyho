// The watcher's on/off switch in the window (Ruling P28): the status bar, Settings → Watcher and the Watcher panel read the
// watcher's live status from the store and call watcher.setEnabled, so they always show the same thing.
import { useState } from 'react'
import { errorMessage, getApi } from '../api'
import { useUi } from '../store'

export interface WatcherSwitchState {
  /**
   * On while the watcher checks or waits to (idle, checking, paused, a failed check that will be tried again). Off when
   * it is off or has stopped (it checks nothing until started again), as the Watcher panel's Resume button has it.
   */
  on: boolean
  /** Why this launch holds the watcher off (an env var or a test run); the switch cannot change it. */
  held: string | null
  /** Why the last change failed, in plain words. */
  error: string | null
  toggle(): void
}

export function useWatcherSwitch(): WatcherSwitchState {
  const status = useUi((s) => s.watcher)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const on = status.state !== 'off' && status.state !== 'stopped'
  const held = status.held ? (status.message ?? 'Held off for this launch') : null

  function toggle(): void {
    if (busy || held !== null) return
    const next = !on
    setBusy(true)
    setError(null)
    getApi()
      .watcher.setEnabled(next)
      .then((r) => {
        // Main saved nothing: this launch holds the watcher off, or it is off now but settings.json could not be written.
        if (!r.ok) return setError(r.reason)
        // Main saved it; keep the window's copy in step, so nothing saved from here later carries the old value.
        const current = useUi.getState().settings
        if (current && current.watcherEnabled !== next) useUi.getState().setSettings({ ...current, watcherEnabled: next })
      })
      .catch((err: unknown) => setError(`The watcher could not be switched ${next ? 'on' : 'off'}: ${errorMessage(err)}`))
      .finally(() => setBusy(false))
  }

  return { on, held, error, toggle }
}
