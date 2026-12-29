import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * Keeps the keyboard's place in a list whose rows change group. Such a row is a new element, and the browser drops the focus with
 * the old one: it goes to the new row, or, when `headingOf` says that its group is folded, to that group's heading. Rows carry
 * `data-row-id`, headings `data-group-id`. A button beside the row's own one is found again by its `data-control`.
 *
 * A button in a heading that has nothing to lead to any more (`data-keeps-focus`) is gone as well: then the focus goes to the row of
 * `chosenId`, where it has led, or, when that is not listed, to what `above` gives. The heading of a folder can go too, with the last
 * open ticket in it: then the focus goes to where Tab stops in the list now (`data-stop-id`, useRowStop.ts).
 */
export function useKeptFocus(ref: RefObject<HTMLElement | null>, headingOf: (rowId: string) => string | undefined, chosenId: string | null, above: () => HTMLElement | null): void {
  // Read while rendering, the last moment before React changes the page.
  const focused = ref.current?.contains(document.activeElement) ? document.activeElement : null
  const wasInHeading = focused?.closest('[data-keeps-focus]') != null
  const wasStop = focused?.closest('[data-stop-id]') != null
  const rowId = wasInHeading ? chosenId : focused?.closest('[data-row-id]')?.getAttribute('data-row-id')
  const control = focused?.getAttribute('data-control')
  /** The row whose heading has just got the focus, and that heading: the group may open for it at once, as it does for the chosen ticket. */
  const waiting = useRef<{ rowId: string; heading: HTMLElement } | null>(null)
  useLayoutEffect(() => {
    const list = ref.current
    if (!list) return
    const row = (id: string): HTMLElement | null => list.querySelector<HTMLElement>(`[data-row-id="${id}"] button`)
    const { current } = waiting
    if (current && document.activeElement === current.heading) row(current.rowId)?.focus({ preventScroll: true })
    // Not when the person went on somewhere else.
    if ((!rowId && !wasInHeading && !wasStop) || (document.activeElement && document.activeElement !== document.body)) return
    if (wasStop) return (list.querySelector<HTMLElement>(':is([data-stop-id], .ticket-main)[tabindex="0"]') ?? above())?.focus({ preventScroll: true })
    const kept = rowId ? ((control && list.querySelector<HTMLElement>(`[data-row-id="${rowId}"] [data-control="${control}"]`)) || row(rowId)) : null
    if (kept) return kept.focus({ preventScroll: true })
    const heading = rowId ? list.querySelector<HTMLElement>(`[data-group-id="${headingOf(rowId)}"] button`) : null
    if (!heading || !rowId) return wasInHeading ? above()?.focus() : undefined
    heading.focus({ preventScroll: true })
    // Only for what React draws in this same moment: a group that the person opens later does not pull the focus out of its heading.
    waiting.current = { rowId, heading }
    queueMicrotask(() => (waiting.current = null))
  })
}
