import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { MINUTE, momentAfter } from '@shared/meetings'

/**
 * The time by which the strip is drawn: anew with each whole minute, and at each moment when a meeting stands out, begins or ends. One
 * timer to the next of them. None runs while the Mac sleeps, so whoever comes back to the window sees it worked out anew too.
 */
export function useStripClock(meetings: ReadonlyArray<{ start: number; end: number }>): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = (): void => {
      clearTimeout(timer)
      const at = Date.now()
      setNow(at)
      timer = setTimeout(tick, Math.min(MINUTE - (at % MINUTE), Math.max(1, momentAfter(meetings, at) - at)))
    }
    tick()
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [meetings])
  return now
}

/** The strip changes by itself: a press right after that was meant for what stood there before. */
export const SETTLES_MS = 500

/** Whether what `key` says has been there for a moment. */
export function useSettled(key: string): () => boolean {
  const since = useRef(0)
  useLayoutEffect(() => {
    since.current = performance.now()
  }, [key])
  return () => performance.now() - since.current >= SETTLES_MS
}

/**
 * How many of the entries fit into the first line of `row`. It wraps, and shows its first line alone: so no width is worked out here,
 * and none depends on the answer.
 */
export function useFitting(row: RefObject<HTMLElement | null>, key: string, count: number): number {
  const [fits, setFits] = useState(count)
  useLayoutEffect(() => {
    const el = row.current
    if (!el) return
    const measure = (): void => {
      const all = [...el.children] as HTMLElement[]
      const top = all[0]?.offsetTop ?? 0
      setFits(all.filter((child) => child.offsetTop <= top).length)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [row, key])
  return Math.min(fits, count)
}
