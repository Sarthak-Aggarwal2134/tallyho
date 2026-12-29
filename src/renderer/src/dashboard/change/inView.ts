// What of the story somebody can see: the page that scrolls it, how much of an element is in there, and the way to bring one in.
import { useEffect, useState } from 'react'
import { reducesMotion } from '../../util/useMediaQuery'

/** The element that scrolls `el`: the tab's panel, or below 900 px the main area. */
export function pageOf(el: Element): HTMLElement {
  for (let at = el.parentElement; at; at = at.parentElement) if (/auto|scroll/.test(getComputedStyle(at).overflowY)) return at
  return document.documentElement
}

/** Of a page that is lower than this the scene takes its low form. The usual one needs some 580 px until its last step. */
const LOW_BELOW = 600
/** The page that `el` stands in is low, as it is while the terminal is open below it. */
export function useIsLow(el: Element | null, below = LOW_BELOW): boolean {
  const [isLow, setLow] = useState(false)
  useEffect(() => {
    if (!el) return
    const page = pageOf(el)
    const look = (): void => setLow(page.clientHeight > 0 && page.clientHeight < below)
    look()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(look)
    observer.observe(page)
    return () => observer.disconnect()
  }, [el, below])
  return isLow
}

/** The pointer of a walk hangs so far out of what it points at. */
const POINTER = 20
/** Where a bar stays that lies over the page: at its top, or at its bottom. */
type BarAt = 'above' | 'below'
/** What a page has room for, from edge to edge, but for the bar that stays there (`bar`). In px of the window. */
interface Room {
  top: number
  bottom: number
  /** With the bar at the page's top, where it is once the page is scrolled. */
  height: number
}
function roomOf(page: HTMLElement, bar: Element | null, at: BarAt): Room {
  const box = page.getBoundingClientRect()
  const [top, bottom] = [Math.max(0, box.top), Math.min(window.innerHeight, box.bottom)]
  const above = bar?.getBoundingClientRect()
  if (at === 'below') {
    const end = Math.min(bottom, (above?.top ?? bottom) - POINTER)
    return { top, bottom: end, height: end - top }
  }
  return { top: Math.max(top, above?.bottom ?? 0), bottom, height: bottom - top - (above?.height ?? 0) }
}

/** So much of the page stands free above a bar at its bottom. */
export const roomAbove = (page: HTMLElement, bar: Element | null): number => Math.max(0, roomOf(page, bar, 'below').height)

/** How much of an element is in view, from 0 to 1: of what the page can show of it, as one that is higher than the page never is as a whole. */
export function shareInView(el: Element, page: HTMLElement, bar: Element | null): number {
  const box = el.getBoundingClientRect()
  const room = roomOf(page, bar, 'above')
  const could = Math.min(box.height, room.height)
  if (could <= 0) return box.height <= 0 ? 1 : 0
  return Math.max(0, Math.min(1, (Math.min(room.bottom, box.bottom) - Math.max(room.top, box.top)) / could))
}

/** Some room between what is brought in and the edge. */
const EDGE = 12
/** Scrolls the page no more than it takes. */
export function bringIn(el: Element, page: HTMLElement, bar: Element | null, at: BarAt = 'above'): void {
  const box = el.getBoundingClientRect()
  const { top, bottom, height } = roomOf(page, bar, at)
  if (box.top >= top && box.bottom <= bottom) return
  // To its beginning, and from above no further than until its end is there.
  const toTop = box.top - (bottom - height) - EDGE
  const by = box.bottom > bottom ? Math.min(toTop, box.bottom - bottom + EDGE) : toTop
  page.scrollBy?.({ top: by, behavior: reducesMotion() ? 'instant' : 'smooth' })
}

const SCROLL_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '])
/**
 * Tells when the user moves the page: by wheel, finger, key or scrollbar, or by turning to something in it that is not among the
 * film's own buttons (`buttons`). A film that scrolls the page is none of these, and to `scroll` it would look the same.
 */
export function onUserMove(page: HTMLElement, buttons: Element | null, tell: () => void): () => void {
  const wheel = (e: WheelEvent): void => void (e.deltaY !== 0 && tell())
  // Space presses a button, and scrolls from anywhere else.
  const key = (e: KeyboardEvent): void => void (SCROLL_KEYS.has(e.key) && !(e.key === ' ' && e.target instanceof HTMLButtonElement) && tell())
  // Only the scrollbar is the page's own; anything else that is pressed is something in it.
  const press = (e: PointerEvent): void => void (e.target === page && e.offsetX >= page.clientWidth && tell())
  const turn = (e: FocusEvent): void => void (!buttons?.contains(e.target as Node) && tell())
  page.addEventListener('focusin', turn)
  page.addEventListener('wheel', wheel, { passive: true })
  page.addEventListener('touchmove', tell, { passive: true })
  page.addEventListener('keydown', key)
  page.addEventListener('pointerdown', press)
  return () => {
    page.removeEventListener('focusin', turn)
    page.removeEventListener('wheel', wheel)
    page.removeEventListener('touchmove', tell)
    page.removeEventListener('keydown', key)
    page.removeEventListener('pointerdown', press)
  }
}
