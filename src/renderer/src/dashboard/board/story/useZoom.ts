// The board made larger, for a far screen or tired eyes: with Command and + or -, or by a pinch, up to twice its size. Only then it can be moved: with two
// fingers, or by a drag that begins on the empty ground. At its usual size all of it fits, and nothing moves.
import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react'

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)
export const MOST_ZOOM = 2
const STEP = 1.25
/** How much of a pinch is how much of a zoom. */
const PINCH = 0.01
const within = (z: number): number => (z < 1.02 ? 1 : Math.min(MOST_ZOOM, z))
/** What is no ground: words can be marked, and boxes pressed. */
const NO_GROUND = 'button, a, [role=button], [role=option], .tale-box, .wire, tr, p, h2, h3, li, code, .tale-lines, .tale-state'

export interface Zoom {
  zoom: number
  by(steps: 1 | -1): void
  reset(): void
  /** Whether the key was one of these. */
  onKey(e: KeyboardEvent): boolean
  onPointerDown(e: PointerEvent<HTMLElement>): void
}
export function useZoom(room: RefObject<HTMLElement | null>): Zoom {
  const [zoom, setZoom] = useState(1)
  const now = useRef(1)
  /** `at`: the point that stays where it is, from the corner of the page. Without one it is the middle. */
  const to = useCallback(
    (next: number, at?: { x: number; y: number }): void => {
      const el = room.current
      const [was, is] = [now.current, within(next)]
      if (!el || was === is) return
      const { x, y } = at ?? { x: el.clientWidth / 2, y: el.clientHeight / 2 }
      const [left, top] = [((el.scrollLeft + x) * is) / was - x, ((el.scrollTop + y) * is) / was - y]
      now.current = is
      setZoom(is)
      // Once it is as large as that.
      requestAnimationFrame(() => Object.assign(el, { scrollLeft: left, scrollTop: top }))
    },
    [room]
  )
  useEffect(() => {
    const el = room.current
    if (!el) return
    // A pinch comes as a wheel with Control. React listens without the right to stop it.
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const { left, top } = el.getBoundingClientRect()
      to(now.current * Math.exp(-e.deltaY * PINCH), { x: e.clientX - left, y: e.clientY - top })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [room, to])
  const by = useCallback((steps: 1 | -1) => to(now.current * STEP ** steps), [to])
  const reset = useCallback(() => to(1), [to])
  const onKey = (e: KeyboardEvent): boolean => {
    if (!(isMac ? e.metaKey : e.ctrlKey) || e.altKey) return false
    const does = { '+': () => by(1), '=': () => by(1), '-': () => by(-1), '0': reset }[e.key]
    if (!does) return false
    e.preventDefault()
    does()
    return true
  }
  const onPointerDown = (e: PointerEvent<HTMLElement>): void => {
    const el = room.current
    if (!el || now.current === 1 || e.button !== 0 || (e.target instanceof Element && e.target.closest(NO_GROUND))) return
    const from = { x: e.clientX + el.scrollLeft, y: e.clientY + el.scrollTop }
    const move = (m: globalThis.PointerEvent): void => void Object.assign(el, { scrollLeft: from.x - m.clientX, scrollTop: from.y - m.clientY })
    const end = (): void => {
      window.removeEventListener('pointermove', move)
      for (const over of ['pointerup', 'pointercancel']) window.removeEventListener(over, end)
    }
    window.addEventListener('pointermove', move)
    for (const over of ['pointerup', 'pointercancel']) window.addEventListener(over, end)
  }
  return { zoom, by, reset, onKey, onPointerDown }
}
