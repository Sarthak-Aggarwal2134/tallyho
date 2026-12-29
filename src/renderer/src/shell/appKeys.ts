import { useEffect, useRef } from 'react'
import { saveSettingsPage } from '../settings/SettingsBar'
import { useUi } from '../store'
import { ignoreHeldKey, paneAt } from '../terminal/presses'
import { shortcutLetter } from '../util/shortcutLetter'
import { setSidebarHidden } from './sidebarPlace'
import { isPhone } from './usePhone'

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)

/**
 * ⌘S hides the sidebar or brings it back, and saves instead while Settings is open. ⌘T opens "New ticket" (Ctrl elsewhere). Nothing
 * happens on a repeat, or with a dialog, the tour or the guide open. With ⌘ neither ever goes on to a terminal. With Ctrl both belong
 * to whoever is in a terminal, for the shell and Claude Code, and nothing is done there. Returns true when the key was one of the two.
 */
export function handleAppKey(e: KeyboardEvent, isMac: boolean, newTicket: () => void): boolean {
  // The printed letter on a Latin layout, the key's place on any other (Cyrillic, Greek…).
  const letter = shortcutLetter(e)
  if ((letter !== 's' && letter !== 't') || e.altKey || e.shiftKey) return false
  const isInTerminal = paneAt(e.target) !== null
  if (isMac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey || isInTerminal) return false
  e.preventDefault()
  // Anywhere else others may hear it: a menu closes by it.
  if (isInTerminal) e.stopPropagation()
  if (e.repeat) return true
  ignoreHeldKey()
  if (document.querySelector('[aria-modal="true"]')) return true
  if (letter === 't') newTicket()
  else if (useUi.getState().view === 'settings') saveSettingsPage()
  else if (!isPhone()) setSidebarHidden(!useUi.getState().sidebarHidden)
  return true
}

/** Caught on the way in, before a terminal hears of it. */
export function useAppKeys(newTicket: () => void): void {
  const latest = useRef(newTicket)
  latest.current = newTicket
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => void handleAppKey(e, isMac, () => latest.current())
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
