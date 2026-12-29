// The watcher's one on/off switch (Ruling P28): the status bar, Settings → Watcher and the Watcher panel's Pause and
// Resume all call setEnabled, so `watcherEnabled` in settings.json is the one place it is remembered across restarts.
import type { WatcherSwitchResult } from '@shared/ipc'
import type { SettingsWriter } from '../store/settingsWriter'
import type { Watcher } from './watcher'

export interface WatcherSwitch {
  /**
   * Saves the switch, then starts or stops the watcher. A launch that holds the watcher off (launchGates) refuses with
   * its reason and saves nothing, whoever asks: the window disables its switches, and main keeps the rule too.
   * Off always stops the watcher; when the switch cannot be saved, the reason says so.
   */
  setEnabled(enabled: boolean): Promise<WatcherSwitchResult>
  /** At launch: starts the watcher only when the switch was left on, and it checks when the next check is due. Settings that cannot be read leave it off. */
  startAtLaunch(): Promise<void>
}

export function createWatcherSwitch(d: {
  /** The one settings writer, so the switch is saved in order with every other change (final review I2). */
  settings: SettingsWriter
  watcher: Pick<Watcher, 'start' | 'stop'>
  /** Why this launch holds the watcher off (launchGates' watcherOff); absent when it may run. */
  heldReason?: string
}): WatcherSwitch {
  return {
    async setEnabled(enabled) {
      if (d.heldReason !== undefined) return { ok: false, reason: d.heldReason }
      const save = d.settings.update((current) => ({ ...current, watcherEnabled: enabled }))
      if (enabled) {
        await save
        d.watcher.start()
        return { ok: true }
      }
      // A pause holds even when it cannot be remembered: the watcher must not go on reading.
      const failure = await save.then(() => undefined, (e: unknown) => (e instanceof Error ? e.message : String(e)))
      d.watcher.stop()
      return failure === undefined ? { ok: true } : { ok: false, reason: `The watcher is off now, but that was not saved: ${failure}` }
    },
    async startAtLaunch() {
      if (await d.settings.read().then((s) => s.watcherEnabled, () => false)) d.watcher.start({ atLaunch: true })
    }
  }
}
