import { flushSync } from 'react-dom'
import { selectIsSplit, useUi } from '../store'
import { ignoreHeldKey, paneAt } from './presses'

/** Where the keyboard rests: on the active column, or on the terminal's frame when only one ticket is left. In no terminal. */
const restingPlace = (): HTMLElement | null => document.querySelector<HTMLElement>('.column.is-active, .columns-back button')

/**
 * The button that was pressed goes. The keyboard rests on the active column, or on the terminal's frame when only one ticket is left,
 * and in no terminal: nobody chose one, and the next Enter would answer Claude.
 */
export function rest(): void {
  const el = document.activeElement
  if (el instanceof HTMLElement && el !== document.body && el.isConnected) return
  useUi.getState().rest()
  restingPlace()?.focus()
  if (document.activeElement === document.body) document.querySelector<HTMLElement>('.drawer')?.focus({ focusVisible: false })
}

/** The window comes to the front, or may do so, without a press for its terminal: nobody is in it until somebody chooses one. */
export function leaveTerminal(): void {
  const isInTerminal = paneAt(document.activeElement) !== null
  flushSync(() => useUi.getState().rest())
  if (paneAt(document.activeElement) !== null) (document.activeElement as HTMLElement).blur()
  if (isInTerminal) rest()
}

/**
 * "Open beside". A new column leaves the keyboard where it is. A ticket that has one already becomes the active one, and the keyboard
 * goes to its column but not into its terminal: that takes a press of its own.
 */
export function openBeside(ticketId: string, at?: number): void {
  const hadColumn = useUi.getState().places.includes(ticketId)
  flushSync(() => useUi.getState().openBeside(ticketId, at))
  if (hadColumn && selectIsSplit(useUi.getState())) restingPlace()?.focus()
}

/** Several at once. Whatever was pressed for it goes with its page, so the keyboard rests on the first column, and in no terminal. */
export function openTogether(ticketIds: readonly string[]): void {
  ignoreHeldKey()
  flushSync(() => useUi.getState().openTogether(ticketIds))
  if (selectIsSplit(useUi.getState())) restingPlace()?.focus()
}
