import { useCallback, useLayoutEffect, useState, type RefObject } from 'react'

/**
 * What `measure` finds in the element: after each drawing, and whenever a part of the board has another size, a font has come, or the window can
 * be seen again. `measure` has to stay the same function while it measures the same. `onScroll`: where it stands in the window counts too.
 */
export function useMeasured<T>(ref: RefObject<HTMLElement | null>, measure: (el: HTMLElement) => T, none: T, onScroll = false): T {
  const [found, setFound] = useState(none)
  const look = useCallback((): void => {
    if (!ref.current) return
    const next = measure(ref.current)
    setFound((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
  }, [ref, measure])
  // Each drawing can have moved it.
  useLayoutEffect(look)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    window.addEventListener('resize', look)
    document.addEventListener('visibilitychange', look)
    if (onScroll) document.addEventListener('scroll', look, { capture: true, passive: true })
    void document.fonts?.ready.then(look)
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(look) : undefined
    observer?.observe(el)
    for (const part of el.querySelectorAll('[data-part]')) observer?.observe(part)
    return () => {
      window.removeEventListener('resize', look)
      document.removeEventListener('visibilitychange', look)
      document.removeEventListener('scroll', look, { capture: true })
      observer?.disconnect()
    }
  })
  return found
}
