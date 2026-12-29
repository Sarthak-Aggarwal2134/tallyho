import { useSyncExternalStore } from 'react'

function subscribe(changed: () => void): () => void {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}

/** False while nobody can see the window: it is minimised, or other windows cover it. */
export const useWindowVisible = (): boolean => useSyncExternalStore(subscribe, () => document.visibilityState === 'visible')
