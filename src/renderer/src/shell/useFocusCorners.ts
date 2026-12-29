import { useEffect } from 'react'

/**
 * Elements with room for target corners. Everything else keeps the 2 px accent outline from styles/focus.css (the
 * search field shows its own ring).
 */
const CORNER_TARGETS = '.ticket-main, .rail-item, .repo-tile, .btn:not(.btn-small)'
/** Marks the focused element; styles/focus.css then draws the corners on it, as its own ::after. */
const MARK = 'data-focus-corners'

/**
 * Keyboard focus as "target corners" (spec §5.0 "States"). Like :focus-visible, they follow the keyboard only: a key
 * press turns them on, a mouse or touch press turns them off. Nothing is drawn here; the element draws its corners
 * itself, so they stay on it when the list or the banner moves.
 */
export function useFocusCorners(): void {
  useEffect(() => {
    let keyboard = false
    let marked: HTMLElement | null = null

    const unmark = (): void => {
      marked?.removeAttribute(MARK)
      marked = null
    }
    const onKey = (e: KeyboardEvent): void => {
      if (!e.metaKey && !e.ctrlKey && !e.altKey) keyboard = true
    }
    const onPointer = (): void => {
      keyboard = false
    }
    const onFocus = (e: FocusEvent): void => {
      unmark()
      const el = e.target
      if (!keyboard || !(el instanceof HTMLElement) || !el.matches(CORNER_TARGETS)) return
      el.setAttribute(MARK, '')
      marked = el
    }
    const onBlur = (e: FocusEvent): void => {
      if (e.target === marked) unmark()
    }

    document.addEventListener('keydown', onKey, true)
    document.addEventListener('mousedown', onPointer, true)
    document.addEventListener('pointerdown', onPointer, true)
    document.addEventListener('focus', onFocus, true)
    document.addEventListener('blur', onBlur, true)
    return () => {
      unmark()
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('mousedown', onPointer, true)
      document.removeEventListener('pointerdown', onPointer, true)
      document.removeEventListener('focus', onFocus, true)
      document.removeEventListener('blur', onBlur, true)
    }
  }, [])
}
