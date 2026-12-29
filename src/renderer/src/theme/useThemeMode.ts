import { useSyncExternalStore } from 'react'

const DARK_QUERY = '(prefers-color-scheme: dark)'

const hasMatchMedia = (): boolean => typeof window.matchMedia === 'function'

/** The OS is in dark mode right now (false where matchMedia is missing). */
export const prefersDark = (): boolean => hasMatchMedia() && window.matchMedia(DARK_QUERY).matches

function subscribe(onChange: () => void): () => void {
  if (!hasMatchMedia()) return () => undefined
  const mq = window.matchMedia(DARK_QUERY)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

/** `osDark`: true while the OS is in dark mode, re-rendering when it switches. */
export function useThemeMode(): boolean {
  return useSyncExternalStore(subscribe, prefersDark)
}
