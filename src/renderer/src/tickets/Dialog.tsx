import { useEffect, useRef, type ReactNode } from 'react'
import { coversPage } from '../notices/noticeStore'
import { openerNow } from '../shell/Toast'

const FOCUSABLE = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

/**
 * `focusOn: 'text'`: the dialog itself has the focus first and none of its controls, for one that opens by itself: a key that was meant
 * for something else does nothing then. Otherwise the first control has it, or the one with `data-first`. `describedBy`: what a screen reader reads out with the title.
 */
export function Dialog({ title, onClose, children, focusOn = 'first', describedBy }: { title: string; onClose(): void; children: ReactNode; focusOn?: 'first' | 'text'; describedBy?: string }) {
  const ref = useRef<HTMLDivElement>(null)
  // Kept in a ref so the Esc listener is attached once, not on every render.
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const opener = openerNow()
    const focusables = (): HTMLElement[] => Array.from(ref.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    // It is no control, and over the dimmed page nobody has to look for it: no ring, unless somebody goes on by the keyboard.
    if (focusOn === 'text') ref.current?.focus({ focusVisible: false })
    else (ref.current?.querySelector<HTMLElement>('[data-first]') ?? focusables()[0])?.focus()

    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') {
        closeRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = focusables()
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) return
      const active = document.activeElement
      if (e.shiftKey && (active === first || active === ref.current || !ref.current?.contains(active))) {
        last.focus()
        e.preventDefault()
      } else if (!e.shiftKey && (active === last || !ref.current?.contains(active))) {
        first.focus()
        e.preventDefault()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      opener?.focus()
    }
    // Where the focus goes is decided once, when it opens.
  }, [])

  // What is told of the open ticket meanwhile is shown once the dialog is gone.
  useEffect(coversPage, [])

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} className="dialog" role="dialog" aria-modal="true" aria-label={title} {...(describedBy && { 'aria-describedby': describedBy })} {...(focusOn === 'text' && { tabIndex: -1 })}>
        <h2 className="dialog-title">{title}</h2>
        {children}
      </div>
    </div>
  )
}
