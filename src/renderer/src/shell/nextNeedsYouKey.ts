import { nextNeedsYou, useUi } from '../store'
import { showOwnWindow } from '../terminal/openTerminal'
import { shortcutLetter } from '../util/shortcutLetter'

const inTerminal = (target: EventTarget | null): boolean => target instanceof Element && target.closest('.xterm') !== null

/** Something the person types in or picks from, other than the terminal. */
export const isTextEntry = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement && !inTerminal(target) && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))

/**
 * ⌘⇧N (Ctrl+Shift+N elsewhere): on to the next ticket that needs you, with its terminal. Not while a dialog is open, in a text
 * field (the terminal's own input excepted), or outside the tickets and the page of a folder: it never takes the person away from Settings.
 * Returns true when it handled the key.
 */
export function handleNextNeedsYouKey(e: KeyboardEvent, isMac: boolean): boolean {
  // The printed letter on a Latin layout, the key's place on any other (Cyrillic, Greek…).
  if (shortcutLetter(e) !== 'n' || !e.shiftKey || e.altKey || e.repeat) return false
  if (!(isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey)) return false
  if (document.querySelector('[aria-modal="true"]') || isTextEntry(e.target)) return false
  const ui = useUi.getState()
  if (ui.view !== 'dashboard' && ui.view !== 'folder') return false
  const next = nextNeedsYou(ui, ui.selectedId)
  if (next === null) return false
  e.preventDefault()
  // One in its own window is gone to there. Its page opens here too, or the next press would find the same one again.
  ui.showTerminal(next)
  showOwnWindow(next)
  return true
}
