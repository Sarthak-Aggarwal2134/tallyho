import { useEffect, useRef } from 'react'

/**
 * Gives what runs something once the press of a pointer that is going on is over, with the click that it makes; without one as soon
 * as what happens now is done. For what moves the page when the focus goes: a click whose button went down on one thing and comes up
 * on another is none.
 */
export function useAfterPress(): (run: () => void) => void {
  const isPressed = useRef(false)
  const waiting = useRef<Array<() => void>>([])
  useEffect(() => {
    const down = (): void => void (isPressed.current = true)
    const up = (): void => {
      isPressed.current = false
      const runs = waiting.current.splice(0)
      // The click comes before any timer.
      if (runs.length > 0) setTimeout(() => runs.forEach((run) => run()))
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', up, true)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', up, true)
    }
  }, [])
  return (run) => {
    if (isPressed.current) waiting.current.push(run)
    // A finger is up already when the page hears of its press.
    else setTimeout(run)
  }
}
