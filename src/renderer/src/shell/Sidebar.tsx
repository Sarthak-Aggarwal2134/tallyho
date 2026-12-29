import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react'
import { clampListWidth, maxListWidth, MIN_LIST, selectBesideList, useUi } from '../store'
import { Divider } from './Divider'
import { paneAt } from '../terminal/presses'
import { isTextEntry } from './nextNeedsYouKey'
import { closePeek, givePeekUp, keepKeyboard, useIsPointedAt, useSidebarPlace } from './sidebarPlace'
import { usePhone } from './usePhone'

/** How long the pointer stays at the window's edge before a hidden sidebar comes, and how long it may be away before that goes again. */
export const EDGE_MS = 150
export const LEAVE_MS = 300

/** Whoever is in there with the keyboard. A button that was clicked has it too, but nobody goes on from there without the pointer. */
const hasKeyboard = (side: HTMLElement): boolean => {
  const el = document.activeElement
  return el !== null && side.contains(el) && (isTextEntry(el) || el.matches(':focus-visible'))
}

/** Lets the sidebar go once the pointer has left it and nothing in it is in use, or by Esc. All that it listens to is there only while it lies over the page. */
function useLeave(side: RefObject<HTMLElement | null>, isOpen: boolean): void {
  useEffect(() => {
    if (!isOpen) return
    let timer: ReturnType<typeof setTimeout> | undefined
    /** A press that began in there, such as on the line to drag, and a row that is dragged, for which there are no moves of the pointer. */
    let isHeld = false
    let isDragged = false
    const from = document.activeElement
    /** The field with text in it that has had one Esc already. */
    let escaped: EventTarget | null = null
    const isIn = (target: EventTarget | null): boolean => target instanceof Node && side.current?.contains(target) === true
    const isInUse = (): boolean =>
      isHeld || isDragged || document.querySelector('[role="menu"], [aria-modal="true"], [data-of-sidebar]') !== null || (side.current !== null && hasKeyboard(side.current))
    const stay = (): void => {
      clearTimeout(timer)
      timer = undefined
    }
    const leave = (): void => {
      timer ??= setTimeout(() => {
        timer = undefined
        if (isInUse()) leave()
        else closePeek()
      }, LEAVE_MS)
    }
    const isOverPlace = (e: MouseEvent): boolean =>
      side.current !== null && e.clientX >= 0 && e.clientX < side.current.offsetWidth && e.clientY >= side.current.getBoundingClientRect().top && e.clientY < window.innerHeight
    const onMove = (e: PointerEvent): void => {
      isDragged = false
      // While it slides in it is not yet under a pointer that rests at the edge, so its place counts too.
      if (isOverPlace(e) || isIn(e.target)) stay()
      else leave()
    }
    const onDown = (e: PointerEvent): void => void (isHeld = isIn(e.target))
    const onUp = (): void => void (isHeld = false)
    const onDrag = (e: DragEvent): void => void (isDragged = isIn(e.target))
    const onDrop = (e: DragEvent): void => {
      isDragged = false
      // One that was given up in there: the pointer rests, and tells of no move. What was dragged says nothing of where that is.
      // It also seems to have left the window since the drag began.
      if (isOverPlace(e)) stay()
      else leave()
    }
    const onKey = (e: KeyboardEvent): void => {
      // One that ends a word, as in Japanese, is the field's, and a repeat belongs to what the first one closed.
      if (e.isComposing || e.repeat) return
      if (e.key !== 'Escape') return void (escaped = null)
      // A menu, a dialog or the card of a row goes first. In a terminal the key is for Claude, and a field on the page has its own use of it.
      if (paneAt(e.target) !== null || document.querySelector('[role="menu"], [aria-modal="true"], .ticket-card') !== null) return
      if (e.target instanceof Element && e.target.closest('[role="dialog"]')) return
      if (isTextEntry(e.target)) {
        if (!isIn(e.target)) return
        if (escaped !== e.target && (e.target as HTMLInputElement).value !== '') return void (escaped = e.target)
      }
      // Nothing behind it closes by the same key.
      e.preventDefault()
      e.stopPropagation()
      givePeekUp(from)
    }
    const offs = (
      [
        ['pointermove', onMove],
        ['pointerdown', onDown],
        ['pointerup', onUp],
        ['pointercancel', onUp],
        ['dragstart', onDrag],
        ['dragend', onDrop],
        ['keydown', onKey]
      ] as Array<[string, EventListener]>
    ).map(([kind, heard]) => {
      window.addEventListener(kind, heard, true)
      return () => window.removeEventListener(kind, heard, true)
    })
    // Out of the window there are no more moves.
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      stay()
      offs.forEach((off) => off())
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [side, isOpen])
}

/** The free edge of the window beside the page, as wide as its margin, so it lies over nothing. The pointer brings the sidebar from there. */
function Edge() {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const clear = (): void => {
    clearTimeout(timer.current)
    timer.current = undefined
  }
  useEffect(() => clear, [])
  const onMove = (e: ReactPointerEvent): void => {
    // Nor for a finger, or for somebody who drags something past.
    if (e.pointerType === 'touch' || e.buttons !== 0) return clear()
    timer.current ??= setTimeout(() => useUi.getState().setSidebarPeek(true), EDGE_MS)
  }
  return <div className="side-edge" aria-hidden="true" onPointerMove={onMove} onPointerLeave={clear} onPointerDown={clear} />
}

/**
 * The sidebar: the rail and the list. Hidden, both stay in the page as they are, out of sight, and come over the page for the pointer.
 * There what opens something on the page also closes it.
 */
export function Side({ children }: { children: ReactNode }) {
  const place = useSidebarPlace()
  const isPointedAt = useIsPointedAt()
  const ref = useRef<HTMLDivElement>(null)
  const peek = useUi((s) => s.sidebarPeek)
  useLeave(ref, peek)
  const phone = usePhone()
  const wasPhone = useRef(phone)
  // Nobody has pressed anything when a wider window puts it away. Asked for before the page changes: right after, the keyboard is gone.
  const hadKeyboard = useRef(false)
  if (wasPhone.current && !phone) hadKeyboard.current = ref.current?.contains(document.activeElement) === true
  useLayoutEffect(() => {
    const isGone = wasPhone.current && place === 'away' && hadKeyboard.current
    wasPhone.current = phone
    if (!isGone) return
    // The title bar is drawn anew by itself, and its button may not be there yet.
    const frame = requestAnimationFrame(keepKeyboard)
    return () => cancelAnimationFrame(frame)
  }, [phone, place])
  /** What was open when the click came in. */
  const was = useRef('')
  const shows = (): string => {
    const { choices, view, folderPage } = useUi.getState()
    return `${choices} ${view} ${folderPage}`
  }
  return (
    <>
      {place === 'away' && <Edge />}
      <div
        ref={ref}
        className={`side${place === 'beside' ? '' : ` is-${place}`}${isPointedAt ? ' is-pointed-at' : ''}`}
        inert={place === 'away'}
        onClickCapture={() => void (was.current = shows())}
        onClick={() => {
          if (useUi.getState().sidebarPeek && shows() !== was.current) closePeek()
        }}
      >
        {children}
      </div>
    </>
  )
}

/** The place of the list, as wide as the user has made it, and the edge to drag. What is in it is not drawn again for that. */
export function Sidebar({ children }: { children: ReactNode }) {
  const phone = usePhone()
  const listWidth = useUi((s) => s.listWidth)
  const besideList = useUi(selectBesideList)
  const [windowWidth, setWindowWidth] = useState(window.innerWidth)
  useEffect(() => {
    const onResize = (): void => setWindowWidth(window.innerWidth)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  // Shown within today's window; what the user chose is kept for a wider one.
  const width = clampListWidth(listWidth, windowWidth, besideList)
  return (
    <>
      <aside className="sidebar" aria-label="Tickets" data-tour="tickets" style={phone ? undefined : { width }}>
        {children}
      </aside>
      {!phone && (
        <Divider
          className="list-divider"
          label="Resize list"
          size={width}
          min={MIN_LIST}
          max={maxListWidth(windowWidth, besideList)}
          onSize={(px) => useUi.getState().setListWidth(px, windowWidth)}
          onReset={() => useUi.getState().resetSize('listWidth')}
        />
      )}
    </>
  )
}
