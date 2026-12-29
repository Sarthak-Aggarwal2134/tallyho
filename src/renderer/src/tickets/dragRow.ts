// A row of the list that is dragged: into the page, where it opens beside (DropBeside.tsx), or onto the heading of a folder.
import type { DragEvent } from 'react'
import { create } from 'zustand'

/** It says which ticket it is, in words that no text field and no terminal takes for text. */
const KIND = 'application/x-ticket-row'
/** While a drag goes on the page may not read what it carries. This window began it, so it knows. */
let carried: string | null = null

/** The folder whose heading a row is over, and which is lit for it. */
const lit = create<{ folder: string | null }>(() => ({ folder: null }))
export const useIsLit = (folder: string): boolean => lit((s) => s.folder === folder)
/**
 * What says that no row is over it any more: a drop, wherever; the end of the drag, as after Escape; another window in front. While something
 * is dragged the pointer tells of no move, so the next one says it too, should nobody have heard of the end.
 */
const ENDS = ['drop', 'dragend', 'blur', 'pointermove'] as const
/** For a heading: a row that it would take is over it. */
export function light(folder: string): void {
  if (lit.getState().folder === null) for (const kind of ENDS) window.addEventListener(kind, putOut, true)
  lit.setState({ folder })
}
/** The one place that puts a heading out, however the drag ends; for the heading itself, when the row leaves it. */
export function putOut(): void {
  for (const kind of ENDS) window.removeEventListener(kind, putOut, true)
  lit.setState({ folder: null })
}

/** For the row: what a drag of it carries. */
export function carryTicket(e: DragEvent, ticketId: string): void {
  // The browser tells the end to this very element, also when the list has another one for the ticket by then, and the window does not hear it.
  e.currentTarget.addEventListener('dragend', putOut, { once: true })
  e.dataTransfer.setData(KIND, ticketId)
  e.dataTransfer.effectAllowed = 'copyMove'
  carried = ticketId
}

/** The ticket that is dragged over something; null for anything else that is, such as a file, or a row of another window. */
export const carriedTicket = (e: DragEvent): string | null => (e.dataTransfer.types.includes(KIND) ? carried : null)
/** The ticket that is dropped. */
export function droppedTicket(e: DragEvent): string | null {
  const id = e.dataTransfer.getData(KIND)
  return id !== '' && id === carried ? id : null
}
