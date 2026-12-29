import { useLayoutEffect, useState, type RefObject } from 'react'

/**
 * The width of the dashboard column (the panel's `main`) that `ref` sits in, kept current with a ResizeObserver: it
 * changes with the window, the layout preset and the Side by side divider. 0 outside a column.
 */
export function useColumnWidth(ref: RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    const column = ref.current?.closest<HTMLElement>('.main')
    if (!column) return
    const measure = (): void => setWidth(column.getBoundingClientRect().width)
    measure()
    if (typeof ResizeObserver !== 'function') return
    const ro = new ResizeObserver(measure)
    ro.observe(column)
    return () => ro.disconnect()
  }, [ref])
  return width
}
