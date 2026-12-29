// With several windows one can come to the front by itself, when the one before it closes, and a small one can show something else from one
// moment to the next. What is pressed then was on its way to what stood there before: so for a second nothing is approved, allowed or sent. And
// where the window came by itself, nothing is changed outside the app and nothing ends either.
import { create } from 'zustand'

export const FIRST_MS = 1000

/** A timer sleeps with a page that nobody sees. By then he has come to the window himself. */
const LONGEST_MS = 5000

const front = create<{ n: number; isNew: boolean; isByItself: boolean; at: number }>(() => ({ n: 0, isNew: false, isByItself: false, at: 0 }))
let timer: ReturnType<typeof setTimeout> | undefined

/**
 * This window is about to come to the front without a press in it, has just opened, or shows something else from now on. `isByItself`: another one
 * closed or went away, and no press of his was for this one.
 */
export function noteArrival(isByItself = false): void {
  clearTimeout(timer)
  // By a timer and not by the clock: what was pressed while the window was busy is handled before any timer.
  timer = setTimeout(() => front.setState({ isNew: false }), FIRST_MS)
  front.setState((s) => ({ n: s.n + 1, isNew: true, isByItself: isByItself || (s.isNew && s.isByItself), at: Date.now() }))
}
/** Whether that is less than a second ago. */
export const hasJustCome = (): boolean => front.getState().isNew && Date.now() - front.getState().at < LONGEST_MS
/** The same, and it came by itself: for what changes something outside, or ends something. A press that he made to come here is no reason to wait. */
export const cameByItself = (): boolean => hasJustCome() && front.getState().isByItself
/** Hears of each time that it comes by itself: an open menu was for before. */
export const onCameByItself = (cb: () => void): (() => void) => front.subscribe((s, before) => void (s.n !== before.n && s.isByItself && cb()))
/** How often that has happened: a card whose buttons wait begins anew with each. */
export const useArrivals = (): number => front((s) => s.n)
