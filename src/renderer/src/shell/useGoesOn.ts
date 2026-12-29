import { useLayoutEffect, useState, type RefObject } from 'react'

/** Something of it stands below what can be seen. The Mac shows no scrollbar until somebody scrolls, so whoever shows it has to say it. */
export function useGoesOn(ref: RefObject<HTMLElement | null>): boolean {
  const [goesOn, setGoesOn] = useState(false)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const look = (): void => setGoesOn(el.scrollHeight > el.clientHeight + 1)
    look()
    if (typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(look)
    watch.observe(el)
    return () => watch.disconnect()
  }, [ref])
  return goesOn
}
