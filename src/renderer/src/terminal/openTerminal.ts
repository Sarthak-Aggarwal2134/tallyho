import { flushSync } from 'react-dom'
import { getApi } from '../api'
import { isOwnWindow } from '../popout/ownWindow'
import { isPhone } from '../shell/usePhone'
import { selectFlipFace, selectFolded, selectIsSplit, selectLayout, useUi } from '../store'
import { ignoreHeldKey } from './presses'

/**
 * Somebody has just folded, opened or turned to the terminal of this ticket by hand, so the keyboard goes along (TerminalDrawer). It
 * goes into the terminal of no other ticket: which one is at hand can change before the page is drawn. False when nobody has.
 */
export const byUser: { current: false | { ticketId: string | null } } = { current: false }

/** The header of the terminal in a narrow window, which opens it over the page. */
export const PHONE_TOGGLE = 'drawer-toggle'

/** In a window of one ticket: the way into its terminal, which has no fold, no face and no other beside it (popout/OwnTerminal.tsx). */
export const ownTerminal: { goIn?: (ticketId: string) => void } = {}

/** The ticket's terminal is in its own window: that one comes to the front, into the terminal. False when it is here. */
export function showOwnWindow(ticketId: string | null): boolean {
  if (ticketId === null || !useUi.getState().out.includes(ticketId)) return false
  getApi().popouts.show(ticketId)
  return true
}

/** The same for the terminal of one ticket: when another one is at hand by now, nothing happens. */
export function openTerminalOf(ticketId: string): void {
  if (useUi.getState().selectedId === ticketId) openTerminal()
}

/** The way into the terminal of the ticket at hand from elsewhere, with the keyboard: for a press on a button that leads there. */
export function openTerminal(): void {
  ignoreHeldKey()
  const ui = useUi.getState()
  const ticketId = ui.selectedId
  if (isOwnWindow()) {
    if (ticketId !== null) ownTerminal.goIn?.(ticketId)
    return
  }
  if (showOwnWindow(ticketId)) return
  if (isPhone()) {
    ui.showTerminal()
    document.querySelector<HTMLElement>(`.${PHONE_TOGGLE}`)?.focus()
    return
  }
  const isOpen = selectIsSplit(ui) || (selectLayout(ui) === 'flip' ? selectFlipFace(ui) === 'terminal' : !selectFolded(ui))
  // Nothing comes into sight then, so nothing would take the keyboard there, and `byUser` would be left for the next change.
  if (isOpen) {
    // It may have been at hand without anybody having chosen it.
    ui.select(ticketId)
    document.querySelector<HTMLElement>(`.term-pane[data-ticket="${ticketId}"] .xterm-helper-textarea`)?.focus()
    return
  }
  byUser.current = { ticketId }
  ui.showTerminal()
}

/** The page needs the height: the terminal below it folds, as by ⌘J, and stays so until the user opens it. The keyboard stays where it is. */
export function foldForPage(): void {
  const s = useUi.getState()
  if (isOwnWindow() || selectIsSplit(s)) return
  if (isPhone()) s.setPhoneTerminalOpen(false)
  else if (selectLayout(s) === 'dashboard-first' && !selectFolded(s)) s.setTerminalCollapsed(true)
}

/** From another page of the app into the terminal of this ticket, with the keyboard. */
export function goToTerminal(ticketId: string): void {
  flushSync(() => {
    useUi.getState().setView('dashboard')
    useUi.getState().select(ticketId)
  })
  openTerminal()
}

/** Takes the reason of a failed start away. Without a session the terminal folds with it, and the keyboard goes along. */
export function dismissProblem(ticketId: string): void {
  useUi.getState().setStartProblem(ticketId, null)
  const s = useUi.getState()
  // Only then: with nothing that folds, the next change would take the keyboard.
  if (!isPhone() && (selectLayout(s) === 'flip' ? selectFlipFace(s) === 'dashboard' : selectFolded(s))) byUser.current = { ticketId }
}
