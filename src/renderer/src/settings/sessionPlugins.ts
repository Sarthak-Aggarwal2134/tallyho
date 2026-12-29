// The plugins of the user's Claude Code as the window knows them, and the way to "What a ticket session loads".
import { useEffect, useState } from 'react'
import type { SessionPluginsView } from '@shared/sessionLoads'
import { getApi } from '../api'
import { useUi } from '../store'

export const SESSION_LOADS_ID = 'settings-session-loads'

/** Asked for anew each time its place opens, as the user can change their Claude Code meanwhile. Null until it is there, or while not `wanted`. */
export function useSessionPlugins(wanted = true): SessionPluginsView | null {
  const [view, setView] = useState<SessionPluginsView | null>(null)
  useEffect(() => {
    if (!wanted) return
    let live = true
    getApi()
      .settings.sessionPlugins()
      // Nobody can say which there are: as if the file could not be read.
      .then((v) => live && setView(v), () => live && setView({ plugins: [], unreadable: true }))
    return () => {
      live = false
    }
  }, [wanted])
  return wanted ? view : null
}

/** Opens Settings at that part, with the keyboard on its heading. */
export function openSessionLoads(): void {
  useUi.getState().setView('settings')
  setTimeout(() => {
    const at = document.getElementById(SESSION_LOADS_ID)
    at?.scrollIntoView?.({ block: 'start' })
    at?.focus({ preventScroll: true })
  }, 0)
}
