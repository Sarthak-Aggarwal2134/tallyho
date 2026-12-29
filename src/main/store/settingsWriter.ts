// The one writer of settings.json (final review I2). Every change in main goes through `update`: the window's patches,
// the watcher switch and the prompt pack turn-off. Each is a read → change → write that waits for the one before it, in
// the order they were asked for, so no change is lost to another and none lands out of order. Ticket files have the
// same rule in the ticket store's `update`.
import { settingsSchema, type Settings } from '@shared/settings'
import type { TicketStore } from './ticketStore'

export interface SettingsWriter {
  /** The settings saved now. */
  read(): Promise<Settings>
  /**
   * Runs `change` on the settings saved now, after every earlier update has finished, and saves what it returns.
   * Resolves with what was saved. Returning `current` itself saves nothing. A change that throws saves nothing and
   * holds up no later update. While settings.json cannot be read every update is refused, with the store's plain
   * message: a change on top of settings read earlier could undo what the file holds now.
   */
  update(change: (current: Settings) => Settings | Promise<Settings>): Promise<Settings>
  /** Settles when all that was asked for until now is written or has failed. Undefined when nothing is on its way: a quit waits for it. */
  saving(): Promise<unknown> | undefined
}

export function createSettingsWriter(d: {
  store: Pick<TicketStore, 'readSettings' | 'writeSettings'>
  /** After each save, with what was saved (main's alerts follow the notification settings). */
  onSaved?(saved: Settings): void
}): SettingsWriter {
  let queue: Promise<unknown> = Promise.resolve()
  let waiting = 0
  return {
    saving: () => (waiting > 0 ? queue : undefined),
    read: () => d.store.readSettings(),
    update(change) {
      // Queued at once, before any await, so the order of calls is the order of saves.
      const run = queue.then(async () => {
        const current = await d.store.readSettings({ fresh: true })
        const changed = await change(current)
        if (changed === current) return current
        const next = settingsSchema.parse(changed)
        await d.store.writeSettings(next)
        d.onSaved?.(next)
        return next
      })
      waiting++
      queue = run.then(
        () => void waiting--,
        () => void waiting--
      )
      return run
    }
  }
}
