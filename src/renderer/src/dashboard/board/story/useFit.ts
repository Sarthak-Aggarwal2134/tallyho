// What of a view has room. It is found by drawing and measuring, part by part and all of it before anything is painted: first what always stands there, then
// each other part in the order in which it matters. A part that has no room is left out, and a later one that has room still comes.
import { useEffect, useLayoutEffect, useState, type RefObject } from 'react'

export interface Size {
  width: number
  height: number
}
/** The inside of an element, now and whenever it is another one, or another element has its place. 0 until it was measured. */
export function useSize(ref: RefObject<HTMLElement | null>): Size {
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (ref.current !== el) setEl(ref.current)
  })
  useLayoutEffect(() => {
    if (!el) return
    const look = (): void => setSize((was) => (was.width === el.clientWidth && was.height === el.clientHeight ? was : { width: el.clientWidth, height: el.clientHeight }))
    look()
    if (typeof ResizeObserver !== 'function') return
    const observer = new ResizeObserver(look)
    observer.observe(el)
    return () => observer.disconnect()
  }, [el])
  return size
}

/** Another font has come: every line may break elsewhere. */
function useFontsLoaded(): number {
  const [times, setTimes] = useState(0)
  useEffect(() => {
    const fonts = document.fonts
    if (typeof fonts?.addEventListener !== 'function') return
    const more = (): void => setTimes((n) => n + 1)
    fonts.addEventListener('loadingdone', more)
    return () => fonts.removeEventListener('loadingdone', more)
  }, [])
  return times
}

/** How tight it is: everything a notch smaller, much smaller, and at last each sentence ends behind its second line. */
const [SNUG, SMALL, CUT] = ['is-snug', 'is-small', 'is-small is-cut']
const CLASSES = [SNUG!, ...CUT!.split(' ')]
/** Nothing of that is enough. */
const OVER = 'is-over'
/** Larger words for the ends of a lane. */
const LARGE = 'large'
/** These, and the last line of the page. */
const NO_REASON = [LARGE, 'last']
export interface Fit {
  tight: string
  /** The parts that have room, by their `data-fit`. */
  shown: ReadonlySet<string>
}

/** `data-fit="note now-0"`: of its kind, and which one. The ends come before the other boxes. */
const kindOf = (el: Element): string => el.getAttribute('data-fit')!.split(' ')[0]!
const isAtEnd = (el: Element): boolean => el.closest('.is-end') !== null

/**
 * Tries on the element itself, and leaves it as it was. `order`: of the kinds, from the one that matters most. Before a part is left out everything gets a
 * notch smaller, when that brings one back: `NO_REASON` says for which that is not done.
 */
export function fitIn(view: HTMLElement, height: number, order: readonly string[]): Fit {
  const parts = [...view.querySelectorAll('[data-fit]')]
  const was = parts.map((el) => el.classList.contains('is-in'))
  const tightWas = view.className
  const fits = (): boolean => view.scrollHeight <= height
  const show = (some: readonly Element[], isIn: boolean): void => some.forEach((el) => el.classList.toggle('is-in', isIn))
  const setTight = (its: string): void => CLASSES.forEach((c) => view.classList.toggle(c, its.split(' ').includes(c)))

  /** Undefined when not even what always stands there has room. */
  const attempt = (tight: string): Element[] | undefined => {
    show(parts, false)
    setTight(tight)
    if (!fits()) return undefined
    const shown: Element[] = []
    /** Each by itself. */
    const addEach = (some: readonly Element[]): void => {
      for (const el of some) {
        show([el], true)
        if (fits()) shown.push(el)
        else show([el], false)
      }
    }
    for (const kind of order) {
      const its = parts.filter((el) => kindOf(el) === kind)
      for (const some of [its.filter(isAtEnd), its.filter((el) => !isAtEnd(el))]) {
        show(some, true)
        if (fits()) shown.push(...some)
        else {
          show(some, false)
          addEach(some)
        }
      }
    }
    // One that had no room can have it now: beside a part that is whole there is no heading of that part below it any more.
    if (shown.length < parts.length) addEach(order.flatMap((kind) => parts.filter((el) => kindOf(el) === kind && !shown.includes(el))))
    return shown
  }
  const worth = (shown: readonly Element[]): number => shown.filter((el) => !NO_REASON.includes(kindOf(el))).length

  let tight = ''
  let shown = attempt('')
  if (shown === undefined || worth(shown) < worth(parts)) {
    const snug = attempt(SNUG!)
    if (snug && (shown === undefined || worth(snug) > worth(shown))) [tight, shown] = [SNUG!, snug]
  }
  if (shown === undefined) {
    shown = attempt(SMALL!)
    tight = SMALL!
  }
  if (shown === undefined) {
    shown = attempt(CUT!)
    tight = CUT!
  }
  if (shown === undefined) {
    // All of it, and the page scrolls: in a narrow window, where the boxes stand one below the other, there is no other way.
    shown = parts.filter((el) => kindOf(el) !== LARGE)
    tight = OVER
  }
  // React puts it there again, and by it alone.
  parts.forEach((el, i) => el.classList.toggle('is-in', was[i]))
  view.className = tightWas
  return { tight, shown: new Set(shown.map((el) => el.getAttribute('data-fit')!)) }
}

/**
 * `room` is as high as the view may be, and `view` in it as high as it is. `content`: what is drawn, by a key, as each other one is measured anew.
 * Undefined while nothing was measured, as in a window that nobody sees: then all of it stands there.
 */
export function useFit(room: RefObject<HTMLElement | null>, view: RefObject<HTMLElement | null>, order: readonly string[], content: string): Fit | undefined {
  const { width, height } = useSize(room)
  const fonts = useFontsLoaded()
  const key = `${content}|${width}x${height}|${fonts}`
  const [found, setFound] = useState<{ key: string; fit: Fit } | undefined>()
  useLayoutEffect(() => {
    if (!view.current || height === 0 || found?.key === key) return
    setFound({ key, fit: fitIn(view.current, height, order) })
  }, [view, height, order, key, found])
  return found?.fit
}
