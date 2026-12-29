// What moves because something is new: a row or card that comes in, or that says something else now.
import { useEffect, useRef, type RefObject } from 'react'
import { isWindowHidden } from '../../util/endlessMotion'
import { reducesMotion } from '../../util/useMediaQuery'

const RISE_PX = 14

/** With the soft spring of motion.css, for things that somebody should notice. */
function comeIn(el: HTMLElement): void {
  if (isWindowHidden() || reducesMotion() || typeof el.animate !== 'function') return
  const root = getComputedStyle(document.documentElement)
  // The browser refuses an empty easing with an error.
  const easing = root.getPropertyValue('--spring-soft').trim() || 'ease-out'
  el.animate([{ transform: `translateY(${RISE_PX}px)` }, { transform: 'none' }], { duration: parseFloat(root.getPropertyValue('--spring-soft-ms')) || 500, easing })
  el.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' })
}

/** Moves the element once when it comes in new, and each time that `says` changes. */
export function useArrival(ref: RefObject<HTMLElement | null>, says: string, isNew: boolean): void {
  const said = useRef(isNew ? null : says)
  useEffect(() => {
    if (said.current === says) return
    said.current = says
    if (ref.current) comeIn(ref.current)
  }, [ref, says])
}

/** Tells which of these came after the first time. One that is only unfolded later was there before. */
export function useNewcomers(keys: readonly string[]): (key: string) => boolean {
  const known = useRef<ReadonlySet<string> | null>(null)
  const before = known.current
  useEffect(() => {
    known.current = new Set([...(known.current ?? []), ...keys])
  }, [keys])
  return (key) => before !== null && !before.has(key)
}
