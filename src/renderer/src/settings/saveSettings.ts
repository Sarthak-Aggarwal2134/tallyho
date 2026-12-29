// The window's one way to change settings (final review I2). A writer names only the fields it owns. The change shows at
// once; main saves it in order with every other change and answers with what it saved, which becomes the window's copy,
// with the saves still on their way laid over it so nothing flickers back. A save that fails puts back only the fields
// it set, and only where nothing newer has replaced them.
import type { Settings } from '@shared/settings'
import { applySettingsPatch, revertSettingsPatch, type SettingsPatch } from '@shared/settingsPatch'
import { getApi } from '../api'
import { useUi } from '../store'

/** Saves shown before main answered, not answered yet, oldest first. */
const pending = new Set<{ patch: SettingsPatch }>()
/** What main holds, as far as the window knows: what it answered last, without the saves on their way. */
let held: Settings | null = null

const withPending = (saved: Settings): Settings => [...pending].reduce((s, e) => applySettingsPatch(s, e.patch), saved)

/** Reads main's settings into the window's copy: settings.json may have been edited by hand. */
export async function readSettings(): Promise<void> {
  const saved = await getApi().settings.read()
  held = saved
  useUi.getState().setSettings(withPending(saved))
}

/** Main has saved something, for this window or for another part of the app. What is on its way from here stays on top. */
export function settingsTold(saved: Settings): void {
  held = saved
  useUi.getState().setSettings(withPending(saved))
}

/**
 * Resolves with main's saved settings; rejects with main's reason, after putting this save's fields back.
 * `optimistic: false` shows the change only once main has saved it: for a form's Save, and a new repo, whose path main
 * makes real.
 */
export async function saveSettings(patch: SettingsPatch, { optimistic = true }: { optimistic?: boolean } = {}): Promise<Settings> {
  const entry = { patch }
  const before = useUi.getState().settings
  if (pending.size === 0) held = before
  if (optimistic) {
    pending.add(entry)
    if (before) useUi.getState().setSettings(applySettingsPatch(before, patch))
  }
  try {
    // Sent before the first await, so saves leave in the order they were made.
    const saved = await getApi().settings.patch(patch)
    pending.delete(entry)
    held = saved
    useUi.getState().setSettings(withPending(saved))
    return saved
  } catch (err) {
    if (optimistic) {
      pending.delete(entry)
      const current = useUi.getState().settings
      // Not what the window showed before: that may come from a save that failed as well.
      if (held && current) useUi.getState().setSettings(revertSettingsPatch(current, withPending(held), patch))
    }
    throw err
  }
}

let last: Promise<void> | null = null

/**
 * One save after the other, for all that is worked out from what is saved: the list of repos goes out whole, so a second one that was
 * made before the first was answered would undo it. Begins at once when nothing is on its way.
 */
export function inTurn<T>(job: () => Promise<T>): Promise<T> {
  const run = last ? last.then(job) : job()
  const done = run.then(
    () => undefined,
    () => undefined
  )
  last = done
  void done.then(() => {
    if (last === done) last = null
  })
  return run
}
