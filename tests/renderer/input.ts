// Keys and clicks as Chromium makes them. jsdom sends the events alone: it moves no focus on Tab, and clicks nothing on Enter or Space,
// so a test with bare events cannot see that a key answered a question.
import { act, fireEvent } from '@testing-library/react'

const TABBABLE = 'a[href], button, input, select, textarea, [tabindex]'
const tabbables = (): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>(TABBABLE)].filter((e) => !e.matches(':disabled, [tabindex="-1"]') && !e.closest('[inert]'))

/** Where Tab goes from the element that has the focus, which need not be one that Tab reaches. */
function moveFocus(back: boolean): void {
  const all = tabbables()
  const from = document.activeElement ?? document.body
  const isAfter = (e: Element): boolean => (from.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0
  const next = back ? (all.filter((e) => e !== from && !isAfter(e) && !e.contains(from)).at(-1) ?? all.at(-1)) : (all.find(isAfter) ?? all[0])
  act(() => next?.focus())
}

const isButton = (e: Element | null): e is HTMLButtonElement => e instanceof HTMLButtonElement && !e.disabled
/** The button that a Space went down on: it is clicked when the key comes up. */
let pressed: Element | null = null

export function keyDown(key: string, o: { repeat?: boolean; shiftKey?: boolean; altKey?: boolean } = {}): void {
  const isLeft = fireEvent.keyDown(document.activeElement ?? document.body, { key, ...o })
  if (!isLeft) return
  if (key === 'Tab') moveFocus(o.shiftKey === true)
  else if (key === 'Enter' && isButton(document.activeElement)) fireEvent.click(document.activeElement, { altKey: o.altKey === true })
  else if (key === ' ' && isButton(document.activeElement)) pressed = document.activeElement
}
export function keyUp(key: string, o: { altKey?: boolean } = {}): void {
  const isLeft = fireEvent.keyUp(document.activeElement ?? document.body, { key })
  const was = pressed
  if (key === ' ') pressed = null
  if (isLeft && key === ' ' && was !== null && was === document.activeElement) fireEvent.click(was, { altKey: o.altKey === true })
}
export function press(key: string, o: { shiftKey?: boolean; altKey?: boolean } = {}): void {
  keyDown(key, o)
  keyUp(key, o)
}

/** `detail`: which click of a double click it is. Chromium says so in the mouse's events alone: a pointerdown always has 0. */
export function mouse(on: Element, detail = 1, o: { altKey?: boolean } = {}): void {
  fireEvent.pointerDown(on, o)
  if (fireEvent.mouseDown(on, { detail, ...o })) act(() => (on.closest<HTMLElement>('button, input, textarea, [tabindex]') ?? (document.activeElement as HTMLElement | null))?.focus())
  fireEvent.pointerUp(on, o)
  fireEvent.mouseUp(on, { detail, ...o })
  fireEvent.click(on, { detail, ...o })
}

/** 'git ch<Tab><Enter>' as keys. */
export const keysOf = (text: string): string[] => (text.match(/<\w+>|[^]/g) ?? []).map((k) => (k.length > 1 ? k.slice(1, -1) : k))
