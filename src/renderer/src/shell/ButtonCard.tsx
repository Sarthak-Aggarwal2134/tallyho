import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { shortcutLetter } from '../util/shortcutLetter'

/** Beside a button at the foot of the window, below one at its head. */
function place(card: HTMLElement, button: HTMLElement): void {
  const at = button.getBoundingClientRect()
  const isAtFoot = at.top > window.innerHeight / 2
  const left = isAtFoot ? at.right + 10 : at.left
  card.style.left = `${Math.max(8, Math.min(left, window.innerWidth - card.offsetWidth - 8))}px`
  card.style.top = isAtFoot ? '' : `${at.bottom + 6}px`
  card.style.bottom = isAtFoot ? `${Math.max(8, window.innerHeight - at.bottom)}px` : ''
  card.style.maxHeight = `${Math.max(120, isAtFoot ? at.bottom - 8 : window.innerHeight - at.bottom - 14)}px`
}

/**
 * The card of a button: it says something, and closes with a press elsewhere, with Esc, and when the keyboard leaves it. It is no menu and no
 * modal dialog. Its look is `.usage-card` (styles/usage.css).
 */
export function ButtonCard({ button, title, onClose, children }: { button: HTMLElement; title: string; onClose(toButton: boolean): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const titleId = useId()

  useLayoutEffect(() => {
    const card = ref.current
    if (!card) return
    place(card, button)
    card.focus({ preventScroll: true })
  }, [button])

  useEffect(() => {
    const onOther = (e: Event): void => {
      const isOwn = e.target instanceof Node && (ref.current?.contains(e.target) === true || button.contains(e.target))
      if (!isOwn) close.current(false)
    }
    const onResize = (): void => void (ref.current && place(ref.current, button))
    document.addEventListener('mousedown', onOther)
    document.addEventListener('focusin', onOther)
    window.addEventListener('resize', onResize)
    return () => {
      document.removeEventListener('mousedown', onOther)
      document.removeEventListener('focusin', onOther)
      window.removeEventListener('resize', onResize)
    }
  }, [button])

  function onKey(e: KeyboardEvent<HTMLDivElement>): void {
    // A shortcut takes the person elsewhere, as in ChipMenu.tsx: with ⌘S the sidebar's button gets the keyboard by itself.
    if (e.key.length === 1 && (e.metaKey || e.ctrlKey) && !e.altKey) {
      if (shortcutLetter(e.nativeEvent) !== 'c') onClose(false)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose(true)
    } else if (e.key === 'Tab') {
      // To the next button in it, and from the last one on to what comes after the button of the card.
      const inside = [...(ref.current?.querySelectorAll<HTMLElement>('button, summary') ?? [])]
      const last = e.shiftKey ? inside[0] : inside.at(-1)
      if (last === undefined || document.activeElement === last || (e.shiftKey && document.activeElement === ref.current)) onClose(true)
    }
  }

  return createPortal(
    <div ref={ref} className="usage-card" role="dialog" tabIndex={-1} aria-labelledby={titleId} data-of-sidebar={button.closest('.side') ? '' : undefined} onKeyDown={onKey}>
      <h2 id={titleId}>{title}</h2>
      {children}
    </div>,
    document.body
  )
}
