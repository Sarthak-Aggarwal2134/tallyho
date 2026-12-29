import { useEffect, useState } from 'react'

/** The current time, refreshed on every whole minute: for ages, and for ends that pass while nothing else changes. */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const next = (): void => void (timer = setTimeout(tick, 60_000 - (Date.now() % 60_000)))
    const tick = (): void => {
      setNow(Date.now())
      next()
    }
    next()
    return () => clearTimeout(timer)
  }, [])
  return now
}
