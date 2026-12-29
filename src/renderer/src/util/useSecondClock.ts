import { useEffect, useState } from 'react'

/**
 * The current time, refreshed on every whole second while `on` (a running duration counting up); still otherwise.
 * Ticking on the wall clock's seconds keeps every running duration on screen in step.
 */
export function useSecondClock(on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!on) return
    let timer: ReturnType<typeof setTimeout>
    const tick = (): void => {
      setNow(Date.now())
      timer = setTimeout(tick, 1000 - (Date.now() % 1000))
    }
    timer = setTimeout(tick, 1000 - (Date.now() % 1000))
    return () => clearTimeout(timer)
  }, [on])
  return now
}
