// The ways to the page of a folder and back from it, and who has the keyboard then. Opening it is no press for a terminal, so the keyboard goes
// to the page; what stood there before is as it was after it (store.ts, `openFolderPage`).
import { flushSync } from 'react-dom'
import { keepKeyboard } from '../shell/sidebarPlace'
import { selectFolderPage, useUi } from '../store'
import { ignoreHeldKey } from '../terminal/presses'
import { openBeside } from '../terminal/rest'
import { folderId } from './folders'

export function openFolderPage(folder: string): void {
  ignoreHeldKey()
  flushSync(() => useUi.getState().openFolderPage(folder))
  document.querySelector<HTMLElement>('.folder-page')?.focus({ preventScroll: true })
}

/** Back to the ticket, the columns or whatever stood there. The keyboard goes to the heading of the folder, where that can be seen. */
export function leaveFolderPage(): void {
  const folder = selectFolderPage(useUi.getState())
  if (folder === null) return
  ignoreHeldKey()
  flushSync(() => useUi.getState().closeFolderPage())
  const heading = document.querySelector<HTMLElement>(`[data-group-id="${folderId(folder)}"] .group-toggle`)
  if (heading && !heading.closest('[inert]')) heading.focus()
  else keepKeyboard()
}

/** A ticket is opened from the page, as from its row in the list: its terminal takes the keyboard, or else that row has it, as the one here is gone. */
export function openFromPage(ticketId: string): void {
  flushSync(() => {
    useUi.getState().setView('dashboard')
    useUi.getState().select(ticketId)
  })
  keepKeyboard()
}

/**
 * "Open beside" from the page. The row that was pressed goes with the page, so the keyboard is on the row of that ticket in the list, as it is after
 * the same press there, or on its column when that row cannot be seen. In no terminal.
 */
export function besideFromPage(ticketId: string): void {
  ignoreHeldKey()
  openBeside(ticketId)
  const el = document.activeElement
  if (el !== null && el !== document.body && !el.closest('[inert]')) return
  const row = document.querySelector<HTMLElement>(`[data-row-id="${ticketId}"] .ticket-main`)
  const place = row && !row.closest('[inert]') ? row : document.querySelector<HTMLElement>(`.column[data-ticket="${ticketId}"]`)
  if (place) place.focus()
  else keepKeyboard()
}
