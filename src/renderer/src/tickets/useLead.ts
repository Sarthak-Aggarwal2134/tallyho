import { useCallback, useLayoutEffect, useState, type RefObject } from 'react'

/**
 * Brings something of the list in sight and gives it the keyboard, once the list is drawn as it is then: a row that was moved, or a heading
 * that is back. Where it stands is another element by now, so the dialog that did it cannot give the keyboard back to it.
 *
 * To be called before `useListMotion()`: a row is scrolled to where it stands, and not to where its glide begins.
 */
export function useLead(ref: RefObject<HTMLElement | null>): (selector: string) => void {
  const [to, setTo] = useState<{ selector: string } | null>(null)
  useLayoutEffect(() => {
    const el = to && ref.current?.querySelector<HTMLElement>(to.selector)
    if (!el) return
    ;(el.closest('[data-row-id]') ?? el).scrollIntoView?.({ block: 'nearest' })
    el.focus({ preventScroll: true })
  }, [ref, to])
  return useCallback((selector) => setTo({ selector }), [])
}
