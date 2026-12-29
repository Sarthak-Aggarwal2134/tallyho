import { useEffect } from 'react'
import { isTextEntry } from '../shell/nextNeedsYouKey'
import { useUi } from '../store'

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)

/**
 * ⌃⌘← and ⌃⌘→ (Ctrl+Alt elsewhere): from one column to the next, and its terminal gets the keyboard (TerminalDrawer). Not while a
 * dialog is open or in a text field. Caught before the terminal, which would hand the arrow on to Claude.
 */
export function useColumnKeys(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || !e.ctrlKey || e.shiftKey || (isMac ? !e.metaKey || e.altKey : !e.altKey || e.metaKey)) return
      const ui = useUi.getState()
      if (ui.view !== 'dashboard' || ui.beside.length === 0 || document.querySelector('[aria-modal="true"]') || isTextEntry(e.target)) return
      e.preventDefault()
      e.stopPropagation()
      if (!e.repeat) ui.nextColumn(e.key === 'ArrowRight' ? 1 : -1)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
