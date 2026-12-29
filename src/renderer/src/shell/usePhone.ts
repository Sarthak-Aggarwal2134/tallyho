import { useSyncExternalStore } from 'react'
import { isOwnWindow } from '../popout/ownWindow'

/** Phones and narrow windows: the stacked layout, whatever the preset (the same breakpoint as the CSS). */
export const PHONE_QUERY = '(max-width: 899px)'

function subscribe(onChange: () => void): () => void {
  if (typeof window.matchMedia !== 'function') return () => undefined
  const mq = window.matchMedia(PHONE_QUERY)
  mq.addEventListener('change', onChange)
  return () => mq.removeEventListener('change', onChange)
}

/** The app's window is below 900 px now. A window of one ticket has a layout of its own at every width. */
export const isPhone = (): boolean => !isOwnWindow() && typeof window.matchMedia === 'function' && window.matchMedia(PHONE_QUERY).matches

/** True below 900 px, re-rendering when the window crosses it. */
export function usePhone(): boolean {
  return useSyncExternalStore(subscribe, isPhone)
}
