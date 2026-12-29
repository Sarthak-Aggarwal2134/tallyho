import { useEffect, useId, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { onCameByItself } from '../popout/front'
import { shortcutLetter } from '../util/shortcutLetter'

/** Beside its chip, over the page: the header scrolls, and one face of Flip is turned. True when that is another place than before. */
function place(menu: HTMLElement, chip: HTMLElement): boolean {
  const { left, top, bottom } = menu.style
  const at = chip.getBoundingClientRect()
  const below = window.innerHeight - at.bottom - 12
  const above = at.top - 12
  const isBelow = below >= Math.min(menu.scrollHeight, 260) || below >= above
  menu.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - menu.offsetWidth - 8))}px`
  menu.style.top = isBelow ? `${at.bottom + 4}px` : ''
  menu.style.bottom = isBelow ? '' : `${window.innerHeight - at.top + 4}px`
  menu.style.maxHeight = `${Math.max(80, isBelow ? below : above)}px`
  return left !== menu.style.left || top !== menu.style.top || bottom !== menu.style.bottom
}

/**
 * The menu of a chip in a ticket's header: the Jira status, the model, the effort. Its entries are buttons with a role of a menu's
 * and `tabIndex` -1. They are given how long ago the menu opened, or moved: a click soon after may be meant for what was there
 * before. `note` is said with the name of the menu, and stands above the entries.
 */
export function ChipMenu({ chip, label, note, onClose, children }: { chip: HTMLElement; label: string; note?: string; onClose(toChip: boolean): void; children(sinceOpen: () => number): ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const openedAt = useRef(0)
  const close = useRef(onClose)
  close.current = onClose
  const noteId = useId()

  useLayoutEffect(() => {
    const menu = ref.current
    if (!menu) return
    place(menu, chip)
    openedAt.current = performance.now()
    // The menu itself and not its first entry: an Enter that was meant for something else picks nothing.
    menu.focus({ preventScroll: true })
    // What stands around the chip can change, such as the ticket's own status, and the chip then moves without a change of its
    // own size. (Not there in the tests' page.)
    if (typeof ResizeObserver === 'undefined') return
    const around = new ResizeObserver(() => {
      if (place(menu, chip)) openedAt.current = performance.now()
    })
    for (const el of [chip.closest('.t-head'), chip.closest('.main'), ...(chip.parentElement?.children ?? [])]) if (el) around.observe(el)
    return () => around.disconnect()
  }, [chip])

  useEffect(() => {
    const isOwn = (t: EventTarget | null): boolean => t instanceof Node && (ref.current?.contains(t) === true || chip.contains(t))
    const onOther = (e: Event): void => {
      if (!isOwn(e.target)) close.current(false)
    }
    // Only what takes the chip along: a terminal that prints scrolls all the time.
    const onScroll = (e: Event): void => {
      if (e.target instanceof Node && e.target.contains(chip)) close.current(false)
    }
    const onResize = (): void => close.current(false)
    const offArrival = onCameByItself(onResize)
    document.addEventListener('mousedown', onOther)
    document.addEventListener('focusin', onOther)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', onResize)
    return () => {
      offArrival()
      document.removeEventListener('mousedown', onOther)
      document.removeEventListener('focusin', onOther)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', onResize)
    }
  }, [chip])

  function onKey(e: KeyboardEvent<HTMLDivElement>): void {
    // A shortcut takes the person elsewhere: ⌘J turns the page below the menu. But a modifier alone is none, and Control with
    // Option is how VoiceOver moves. ⌘S leads nowhere: whoever still has the keyboard in here goes on at the chip.
    if (e.key.length === 1 && (e.metaKey || e.ctrlKey) && !e.altKey) return onClose(shortcutLetter(e.nativeEvent) === 's' && !e.shiftKey && e.currentTarget.contains(document.activeElement))
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const to = { ArrowDown: i + 1, ArrowUp: i < 0 ? items.length - 1 : i - 1, Home: 0, End: items.length - 1 }[e.key]
    if (to !== undefined) {
      e.preventDefault()
      items[(to + items.length) % items.length]?.focus()
    } else if (e.key === 'Escape') {
      e.preventDefault()
      onClose(true)
    } else if (e.key === 'Tab') {
      // From the chip on to what comes after it.
      onClose(true)
    } else if (e.key === ' ' && i < 0) e.preventDefault()
  }

  return createPortal(
    <div ref={ref} className="jira-menu" role="menu" tabIndex={-1} aria-label={label} data-of-sidebar={chip.closest('.side') ? '' : undefined} {...(note !== undefined && { 'aria-describedby': noteId })} onKeyDown={onKey}>
      {note !== undefined && (
        <p id={noteId} role="none" className="menu-note">
          {note}
        </p>
      )}
      {children(() => performance.now() - openedAt.current)}
    </div>,
    document.body
  )
}
