// The sidebar is the rail and the list. The user can hide it, and look at it for a moment over the page. This says where it is now, and
// what becomes of the keyboard when it goes.
import { flushSync } from 'react-dom'
import { tourStore } from '../onboarding/useTour'
import { useUi } from '../store'
import { ignoreHeldKey } from '../terminal/presses'
import { usePhone } from './usePhone'

/** Beside the page, over it for a moment, or out of sight. */
export type SidebarPlace = 'beside' | 'over' | 'away'

export const sidebarElement = (): HTMLElement | null => document.querySelector<HTMLElement>('.side')
/** Nothing that is said in there now is seen or heard. */
export const isSidebarAway = (): boolean => sidebarElement()?.hasAttribute('inert') === true

/** A walk of the guide points at something in there now. */
const isPointedAt = (anchor: string | undefined): boolean => anchor !== undefined && document.querySelector(`.side [data-tour="${anchor}"]`) !== null

/** The walk shows it over the page: it changes nothing that the user has set, and no session hears of a new size. */
export const useIsPointedAt = (): boolean => tourStore((s) => s.open && isPointedAt(s.steps[s.step]?.anchor))

export function useSidebarPlace(): SidebarPlace {
  const phone = usePhone()
  const hidden = useUi((s) => s.sidebarHidden)
  const peek = useUi((s) => s.sidebarPeek)
  const isWalk = tourStore((s) => s.open)
  const isPointed = useIsPointedAt()
  if (phone || !hidden) return 'beside'
  // A walk that points at the page is not covered by a sidebar that somebody had left open.
  return isPointed || (peek && !isWalk) ? 'over' : 'away'
}

/** Nothing has the keyboard, or something that is out of sight: an element that is inert loses it a moment later. */
const isLost = (el: Element | null): boolean => el === null || el === document.body || el.closest('[inert]') !== null

/** The button in the title bar. A key that is still down, such as the Enter that led here, does not press it. */
export function focusSidebarButton(): void {
  ignoreHeldKey()
  document.querySelector<HTMLElement>('.sidebar-toggle')?.focus()
}

/** Changes the sidebar. When the keyboard was in what goes, the button gets it; in a terminal it stays. */
function changing(change: () => void): void {
  const hadIt = !isLost(document.activeElement)
  flushSync(change)
  // A menu of a row hangs on the page and not in the list. It closes when the keyboard leaves it. Others are of the page (ChipMenu.tsx).
  const isInMenu = document.activeElement?.closest('[data-of-sidebar]') != null
  if (isInMenu || (hadIt && isLost(document.activeElement))) focusSidebarButton()
}

export const setSidebarHidden = (hidden: boolean): void => changing(() => useUi.getState().setSidebarHidden(hidden))
export const closePeek = (): void => changing(() => useUi.getState().setSidebarPeek(false))

/** Esc in a sidebar that lies over the page. The keyboard goes back to where it was before (`from`); when that is gone, to the button. */
export function givePeekUp(from: Element | null): void {
  const hadIt = !isLost(document.activeElement)
  flushSync(() => useUi.getState().setSidebarPeek(false))
  if (!isLost(document.activeElement)) return
  // The rest of this Esc is not for whatever is there, such as a terminal.
  ignoreHeldKey()
  if (from instanceof HTMLElement && from.isConnected && !isLost(from)) from.focus()
  if (hadIt && isLost(document.activeElement)) focusSidebarButton()
}

/** What a dialog leaves behind when the place that the keyboard came from is gone by now: the row of the ticket at hand, or the button. */
export function keepKeyboard(): void {
  if (!isLost(document.activeElement)) return
  const row = document.querySelector<HTMLElement>(`[data-row-id="${useUi.getState().selectedId}"] .ticket-main`)
  if (!row || row.closest('[inert]')) return focusSidebarButton()
  ignoreHeldKey()
  row.focus()
}
