import { useEffect, useState } from 'react'

/** The current time, refreshed every 30 s so "4 min ago" stays right. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])
  return now
}
