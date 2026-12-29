import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * For what can go by itself while the keyboard is in it: hands that on before it is gone, as the browser gives it to nobody then, and
 * tells of a blur also when only another app is in front.
 */
export function useHandsOn<T extends HTMLElement>(to: () => void): RefObject<T | null> {
  const ref = useRef<T>(null)
  const next = useRef(to)
  useLayoutEffect(() => {
    next.current = to
  })
  useLayoutEffect(() => {
    const el = ref.current
    return () => {
      if (el?.contains(document.activeElement)) next.current()
    }
  }, [])
  return ref
}
