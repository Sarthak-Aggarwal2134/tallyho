import { useState, type FocusEvent, type KeyboardEvent } from 'react'

const ROW = '[data-row-id]'
/** A heading that is a stop among the rows (`headingStop`). */
const HEADING = '[data-stop-id]'
/** The button beside a heading belongs to it, as those of a row do to the row. */
const itemOf = (el: EventTarget): HTMLElement | null => (el instanceof Element ? (el.closest<HTMLElement>(`${ROW}, ${HEADING}`) ?? el.closest('.group-label')?.querySelector<HTMLElement>(HEADING) ?? null) : null)
const idOf = (item: HTMLElement): string | undefined => item.dataset['rowId'] ?? item.dataset['stopId']
const focus = (item: HTMLElement | null | undefined): void => (item?.matches(ROW) ? item.querySelector<HTMLElement>('.ticket-main') : item)?.focus()

/** The id of a heading among `ids`; no ticket's id begins like that. */
export const stopOf = (heading: string): string => `#${heading}`
/** What the button of a heading needs to be one of the stops. */
export const headingStop = (heading: string, stopId: string | undefined): { 'data-stop-id': string; tabIndex: number } => ({ 'data-stop-id': stopOf(heading), tabIndex: stopOf(heading) === stopId ? 0 : -1 })

/** The heading above a row, or above another heading: the one of the section around it. */
const above = (item: HTMLElement): HTMLElement | null | undefined => {
  const own = item.closest('.ticket-section')
  const section = item.matches(ROW) ? own : own?.parentElement?.closest('.ticket-section')
  return section?.querySelector<HTMLElement>(HEADING)
}

/**
 * The rows of the list are one stop for Tab, however many there are; Tab goes on to the buttons of that row, and then out of the rows.
 * The arrows, Home and End go from row to row (`ids`, as they stand), over the headings, and choose nothing. `sideways`: they stand
 * side by side.
 *
 * In folders the headings that fold are stops too. There → opens one and ← closes it, and from a row ← goes to its heading, as it does
 * from the done tickets of a folder to that folder. → on a row belongs to its card (TicketCard.tsx).
 *
 * The stop is the row that had the focus last, until another ticket is chosen: then it is that one. It is kept by the ticket's id, as
 * a row that changes group is a new element. When neither is listed it is the first, so there always is one.
 */
export function useRowStop(ids: string[], chosenId: string | null, sideways: boolean): { stopId: string | undefined; onFocus(e: FocusEvent): void; onKeyDown(e: KeyboardEvent<HTMLElement>): void } {
  const [last, setLast] = useState<{ id: string; chosenId: string | null } | null>(null)
  const stopId = [last?.chosenId === chosenId ? last.id : null, chosenId].find((id) => id !== null && ids.includes(id)) ?? ids[0]
  return {
    stopId,
    onFocus: (e) => {
      const item = itemOf(e.target)
      const id = item && idOf(item)
      if (id) setLast({ id, chosenId })
    },
    onKeyDown: (e) => {
      const item = itemOf(e.target)
      if (!item || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const items = [...e.currentTarget.querySelectorAll<HTMLElement>(`${ROW}, ${HEADING}`)]
      const i = items.indexOf(item)
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: items.length - 1, ...(sideways && { ArrowRight: i + 1, ArrowLeft: i - 1 }) }[e.key]
      if (to !== undefined) {
        e.preventDefault()
        return focus(items[to])
      }
      const open = item.getAttribute('aria-expanded')
      if (e.key === (open === 'true' ? 'ArrowLeft' : 'ArrowRight') && open !== null) item.click()
      else if (e.key === 'ArrowLeft' && above(item)) focus(above(item))
      else return
      e.preventDefault()
    }
  }
}
