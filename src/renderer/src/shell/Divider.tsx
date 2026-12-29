import { useEffect, useRef, type KeyboardEvent, type PointerEvent } from 'react'

/** One press of an arrow key. */
const STEP = 16

/**
 * While the line is dragged a row of the list can come to lie where the press was, and the browser then takes that row for what is
 * dragged. The line would hear of no more moves.
 */
const noRowDrag = (e: DragEvent): void => {
  e.preventDefault()
  e.stopPropagation()
}

/**
 * The line between two areas, to drag. The arrows along it move it too, and a double click or Home give the size it had at first. Its
 * look is its `className`'s. `isRow`: it lies under what it sizes from below, so up makes that larger; else to the right does.
 */
export function Divider({ className, label, isRow = false, at: left, size, min, max, onSize, onReset }: { className: string; label: string; isRow?: boolean; /** Where it stands, in px from the left, when its styles do not say it. */ at?: number; size: number; min: number; max?: number; onSize(px: number): void; onReset(): void }) {
  /**
   * Where the pointer took it, and how large the area was then: it does not jump to a pointer that is a little beside the line. Null
   * while it is not taken: a button may be down because of a drag that began elsewhere.
   */
  const taken = useRef<{ at: number; size: number } | null>(null)
  const letGo = (): void => {
    taken.current = null
    window.removeEventListener('dragstart', noRowDrag, true)
  }
  useEffect(() => letGo, [])
  const at = (e: PointerEvent): number => (isRow ? -e.clientY : e.clientX)

  function onKey(e: KeyboardEvent): void {
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
    if (e.key === (isRow ? 'ArrowUp' : 'ArrowRight')) onSize(size + STEP)
    else if (e.key === (isRow ? 'ArrowDown' : 'ArrowLeft')) onSize(size - STEP)
    else if (e.key === 'Home') onReset()
    else return
    e.preventDefault()
  }

  return (
    <div
      className={`divider ${className}`}
      role="separator"
      data-tour="divider"
      aria-orientation={isRow ? 'horizontal' : 'vertical'}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={size}
      aria-valuetext={`${size} px`}
      tabIndex={0}
      style={left === undefined ? undefined : { left }}
      onPointerDown={(e) => {
        taken.current = { at: at(e), size }
        window.addEventListener('dragstart', noRowDrag, true)
        e.currentTarget.setPointerCapture?.(e.pointerId)
      }}
      onPointerMove={(e) => {
        if (!taken.current || e.buttons !== 1) return
        const next = taken.current.size + at(e) - taken.current.at
        if (next !== size) onSize(next)
      }}
      onPointerUp={letGo}
      onPointerCancel={letGo}
      onLostPointerCapture={letGo}
      onDoubleClick={onReset}
      onKeyDown={onKey}
    />
  )
}
