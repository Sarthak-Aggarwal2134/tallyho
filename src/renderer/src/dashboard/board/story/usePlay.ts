// "Play": the parts of a view light up one after the other, in the order in which one reads them (`data-play`), and the others step back. Nothing moves and
// nothing is said that does not stand there, so without motion there is no such button.
import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react'
import { holdTime } from '../../change/storyPlayer'

/** Those that have room: a lane always has, and only its larger words may not. */
const partsOf = (el: HTMLElement): HTMLElement[] => [...el.querySelectorAll<HTMLElement>('[data-play]')].filter((p) => !p.closest('[data-fit]:not(.is-in, .fork-lane)'))
const orderOf = (el: HTMLElement): number => Number(el.dataset['play'])

/** `view`: another one ends it. */
export function usePlay(room: RefObject<HTMLElement | null>, view: string): { isPlaying: boolean; toggle(): void; stop(): void } {
  const [now, setNow] = useState<{ view: string; at: number } | null>(null)
  const at = now?.view === view ? now.at : null
  const stop = useCallback(() => setNow(null), [])
  useLayoutEffect(() => {
    const el = room.current
    if (!el || at === null) return
    const parts = partsOf(el)
    const lit = parts.filter((p) => orderOf(p) === at)
    for (const p of lit) {
      p.toggleAttribute('data-lit', true)
      p.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
    }
    return () => lit.forEach((p) => p.removeAttribute('data-lit'))
  }, [room, at])
  useEffect(() => {
    const el = room.current
    if (!el || at === null) return
    const parts = partsOf(el)
    const say = parts.filter((p) => orderOf(p) === at).map((p) => p.textContent ?? '').join(' ')
    const next = Math.min(...parts.map(orderOf).filter((n) => n > at))
    const timer = setTimeout(() => setNow(Number.isFinite(next) ? { view, at: next } : null), holdTime({ say }))
    return () => clearTimeout(timer)
  }, [room, at, view])
  const toggle = (): void => {
    const orders = room.current ? partsOf(room.current).map(orderOf) : []
    setNow(at !== null || orders.length === 0 ? null : { view, at: Math.min(...orders) })
  }
  return { isPlaying: at !== null, toggle, stop }
}
