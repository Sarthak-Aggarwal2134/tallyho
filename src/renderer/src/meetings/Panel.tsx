import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { shortcutLetter } from '../util/shortcutLetter'

/** Below its button, inside the window. */
function place(panel: HTMLElement, button: HTMLElement): void {
  const at = button.getBoundingClientRect()
  panel.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - panel.offsetWidth - 8))}px`
  panel.style.top = `${at.bottom + 6}px`
  panel.style.maxHeight = `${Math.max(120, window.innerHeight - at.bottom - 14)}px`
}

/**
 * What a button of the strip opens. The keyboard goes into it, as somebody asked for it, and back to where it was before: that can be a
 * terminal, as a press on the strip takes it from nowhere.
 */
export function Panel({ button, title, onClose, children }: { button: HTMLElement; title: string; onClose(): void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  close.current = onClose
  const titleId = useId()

  useLayoutEffect(() => {
    const panel = ref.current
    if (!panel) return
    const before = document.activeElement
    place(panel, button)
    panel.focus({ preventScroll: true })
    return () => {
      // Unless somebody has gone on to something else.
      const isLost = document.activeElement === null || document.activeElement === document.body || panel.contains(document.activeElement)
      if (isLost && before instanceof HTMLElement && before !== document.body) before.focus({ preventScroll: true })
    }
  }, [button])

  useEffect(() => {
    const onOther = (e: Event): void => {
      const isOwn = e.target instanceof Node && (ref.current?.contains(e.target) === true || button.contains(e.target))
      if (!isOwn) close.current()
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
    if (e.key.length === 1 && (e.metaKey || e.ctrlKey) && !e.altKey) {
      if (shortcutLetter(e.nativeEvent) !== 'c') onClose()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      onClose()
    } else if (e.key === 'Tab') {
      // It stands at the end of the page: behind its last button nothing comes.
      const stops = [...e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input')]
      const isAtEnd = document.activeElement === (e.shiftKey ? stops[0] : stops.at(-1)) || (e.shiftKey && document.activeElement === e.currentTarget)
      if (isAtEnd || stops.length === 0) {
        e.preventDefault()
        onClose()
      }
    }
  }

  return createPortal(
    <div ref={ref} className="meetings-panel" role="dialog" tabIndex={-1} aria-labelledby={titleId} onKeyDown={onKey}>
      <h2 id={titleId}>{title}</h2>
      {children}
    </div>,
    document.body
  )
}
