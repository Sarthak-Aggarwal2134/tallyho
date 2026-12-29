import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { noRepeat } from '../terminal/presses'
import { onPress } from '../tickets/TodoButton'

/** Where the keyboard came from when it last went into a note. */
let wayOut: HTMLElement | null = null
/**
 * What has the focus, for a dialog that opens to give it back to. The notes go while one is open, so from within a note it is the last
 * that had the focus outside. A ticket's card goes too: from there it is the ticket's row.
 */
export function openerNow(): HTMLElement | null {
  const el = document.activeElement
  if (!(el instanceof HTMLElement)) return null
  const card = el.closest<HTMLElement>('[data-card-of]')
  return el.closest('.toast') ? wayOut : card ? document.querySelector<HTMLElement>(`[data-row-id="${card.dataset['cardOf']}"] .ticket-main`) : el
}

/**
 * One notice over the window's corner. Urgent, it interrupts a screen reader; `onOpenSettings` is for one that Settings says more
 * about, `onOpenWatcher` for one that the Watcher panel does, `actions` for what can be done about it, and `more` unfolds below the text. Esc closes it while the keyboard is in it, and nowhere else: in a terminal that key is for
 * Claude. The focus then goes back to where it came from.
 */
export function Toast({ text, urgent, onDismiss, onOpenSettings, onOpenWatcher, actions = [], more }: { text: string; urgent: boolean; onDismiss(): void; onOpenSettings?(): void; onOpenWatcher?(): void; actions?: ReadonlyArray<{ label: string; press(): void }>; more?: { label: string; body: ReactNode } }) {
  const [isOpen, setOpen] = useState(false)
  const moreId = useId()
  const from = useRef<HTMLElement | null>(null)
  /** The last that had the focus out there. Tab from one end of the page to the other comes from nowhere, and the note is at the end. */
  const outside = useRef<HTMLElement | null>(null)
  useEffect(() => {
    const onFocus = ({ target }: FocusEvent): void => {
      if (target instanceof HTMLElement && !target.closest('.toast')) outside.current = target
    }
    document.addEventListener('focusin', onFocus)
    return () => document.removeEventListener('focusin', onFocus)
  }, [])
  const dismiss = (): void => {
    const back = from.current
    onDismiss()
    if (back?.isConnected) back.focus()
  }
  return (
    <div
      className="toast"
      onFocus={(e) => {
        if (e.currentTarget.contains(e.relatedTarget)) return
        // After a click on the empty page nothing had it, and a click on the × gives it to nothing again.
        wayOut = e.relatedTarget instanceof HTMLElement ? e.relatedTarget : outside.current
        from.current = e.relatedTarget instanceof HTMLElement ? e.relatedTarget : e.target.matches(':focus-visible') ? outside.current : null
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        // For the note alone: a helper card that is open would close with it.
        e.preventDefault()
        dismiss()
      }}
    >
      <div className="toast-line">
        {/* The words alone are announced, and not again when something unfolds. */}
        <span role={urgent ? 'alert' : 'status'}>{text}</span>
        {/* The second half of a double click would close the next note, which stands there by then. */}
        <button type="button" className="btn btn-ghost btn-small" aria-label="Dismiss" onClick={onPress(dismiss)}>
          ×
        </button>
      </div>
      {more && isOpen && (
        <div id={moreId} className="toast-more">
          {more.body}
        </div>
      )}
      {(more || onOpenSettings || onOpenWatcher || actions.length > 0) && (
        <div className="toast-actions">
          {more && (
            <button type="button" className={`group-toggle small${isOpen ? ' is-open' : ''}`} aria-expanded={isOpen} aria-controls={isOpen ? moreId : undefined} onClick={() => setOpen(!isOpen)}>
              {more.label}
            </button>
          )}
          {actions.map(({ label, press }) => (
            <button key={label} type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={onPress(press)}>
              {label}
            </button>
          ))}
          {onOpenSettings && (
            <button type="button" className="btn btn-small" onClick={onOpenSettings}>
              Open Settings
            </button>
          )}
          {onOpenWatcher && (
            <button type="button" className="btn btn-small" onClick={onOpenWatcher}>
              Open Watcher
            </button>
          )}
        </div>
      )}
    </div>
  )
}
