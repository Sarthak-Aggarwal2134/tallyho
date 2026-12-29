import { useState, type FocusEvent, type KeyboardEvent } from 'react'

const ROW = '[data-page-row]'
const STOP = `${ROW} :is(.fpage-main, .fpage-check)`
const rowOf = (el: EventTarget): HTMLElement | null => (el instanceof Element ? el.closest<HTMLElement>(ROW) : null)

/**
 * The rows of a list on the page of a folder are one stop for Tab, and the arrows, Home and End go from one to the next, over the headings between
 * them. A second button of a row belongs to it: the arrows go on from there too. `ids`: as they stand.
 */
export function useOneStop(ids: readonly string[]): { stopId: string | undefined; keys: { onFocus(e: FocusEvent): void; onKeyDown(e: KeyboardEvent<HTMLElement>): void } } {
  const [last, setLast] = useState<string | null>(null)
  return {
    stopId: last !== null && ids.includes(last) ? last : ids[0],
    keys: {
      onFocus: (e) => {
        const id = rowOf(e.target)?.dataset['pageRow']
        if (id !== undefined) setLast(id)
      },
      onKeyDown: (e) => {
        const from = rowOf(e.target)?.querySelector<HTMLElement>(STOP)
        if (!from || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
        const all = [...e.currentTarget.querySelectorAll<HTMLElement>(STOP)].filter((el) => !el.matches(':disabled'))
        const i = all.indexOf(from)
        const to = { ArrowDown: Math.min(i + 1, all.length - 1), ArrowUp: Math.max(i - 1, 0), Home: 0, End: all.length - 1 }[e.key]
        if (to === undefined) return
        e.preventDefault()
        all[to]?.focus()
      }
    }
  }
}
