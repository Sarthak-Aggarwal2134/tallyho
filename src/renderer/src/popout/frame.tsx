// What the windows of one ticket have in common at their upper edge.
import { useState } from 'react'
import { getApi } from '../api'
import { Icon } from '../shell/Icon'

/** macOS draws its three buttons over the page. */
export const hasTrafficLights = typeof navigator !== 'undefined' && /Macintosh/.test(navigator.userAgent) && /\bElectron\//.test(navigator.userAgent)

export function PinButton({ wasOnTop }: { wasOnTop: boolean }) {
  const [isOnTop, setOnTop] = useState(wasOnTop)
  const toggle = (): void => {
    setOnTop(!isOnTop)
    getApi().popouts.setOnTop(!isOnTop)
  }
  return (
    <button type="button" className={`column-button own-pin${isOnTop ? ' is-on' : ''}`} aria-label="Keep on top of other windows" aria-pressed={isOnTop} title={isOnTop ? 'On top of other windows' : 'Keep on top of other windows'} onClick={toggle}>
      <Icon name="pin" size={13} />
    </button>
  )
}
