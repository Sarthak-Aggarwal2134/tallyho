import { useCallback, useEffect, useRef, type RefObject } from 'react'
import { reducesMotion } from '../../util/useMediaQuery'
import { pageOf } from '../change/inView'

/** The end of `el` is on screen, as far as its page shows it. */
const endsIn = (el: HTMLElement, page: HTMLElement): boolean => el.getBoundingClientRect().bottom <= Math.min(page.getBoundingClientRect().bottom, window.innerHeight) + 1

/**
 * For the chat below the page: what is written above it can grow at any time, and would push the field out of sight under his hands. The
 * browser holds the page still only while nothing else changes its size. So as long as the keyboard is in the chat it stays in sight,
 * unless he has scrolled away. Gives what brings it into sight for a press.
 */
export function useStaysInSight(panel: RefObject<HTMLElement | null>, isOn: boolean): () => void {
  const isInSight = useRef(false)
  useEffect(() => {
    const el = panel.current
    if (!isOn || !el || typeof ResizeObserver !== 'function') return
    const page = pageOf(el)
    const look = (): void => {
      isInSight.current = endsIn(el, page)
    }
    const size = new ResizeObserver(() => {
      if (isInSight.current && el.contains(document.activeElement) && !endsIn(el, page)) el.scrollIntoView({ block: 'nearest' })
      else look()
    })
    for (const of of [page, el.parentElement ?? el]) size.observe(of)
    // Once it stands: on the way there it is not in sight yet.
    page.addEventListener('scrollend', look)
    return () => {
      size.disconnect()
      page.removeEventListener('scrollend', look)
    }
  }, [panel, isOn])
  return useCallback(() => {
    isInSight.current = true
    panel.current?.scrollIntoView?.({ behavior: reducesMotion() ? 'auto' : 'smooth', block: 'nearest' })
  }, [panel])
}
