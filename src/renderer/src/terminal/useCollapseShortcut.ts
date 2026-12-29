import { useEffect } from 'react'
import { selectLayout, useUi } from '../store'
import { shortcutLetter } from '../util/shortcutLetter'

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)

/** How the shortcut reads on this platform, for the frame's hide and open buttons. */
export const COLLAPSE_SHORTCUT = isMac ? '⌘J' : 'Ctrl J'
export const COLLAPSE_KEYS = isMac ? 'Meta+J' : 'Control+J'

const inTerminal = (target: EventTarget | null): boolean => target instanceof Element && target.closest('.xterm') !== null

/**
 * ⌘/Ctrl+J (ruling P3), while `enabled` (the desktop drawer): folds the terminal to its bar and back through `collapse`,
 * except in the Flip layout, where it switches between Claude Code and the dashboard through `flip` (Task 11).
 * - ⌘J works everywhere. Ctrl+J works outside the terminal only: inside it is a newline for Claude Code.
 * - Not while a dialog is open.
 * - In Flip, only in the tickets view: in Settings or Worktrees it does nothing, so it never takes the person away from
 *   what they are editing.
 */
export function useCollapseShortcut(enabled: boolean, collapse: () => void, flip: () => void): void {
  useEffect(() => {
    if (!enabled) return
    const onKey = (e: KeyboardEvent): void => {
      // The printed letter on a Latin layout, the key's place on any other (Cyrillic, Greek…).
      if (shortcutLetter(e) !== 'j' || e.altKey || e.shiftKey || e.repeat) return
      if (!e.metaKey && !(e.ctrlKey && !inTerminal(e.target))) return
      if (document.querySelector('[aria-modal="true"]')) return
      const ui = useUi.getState()
      const flipLayout = selectLayout(ui) === 'flip'
      if (flipLayout && ui.view !== 'dashboard') return
      e.preventDefault()
      if (flipLayout) flip()
      else collapse()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [enabled, collapse, flip])
}
