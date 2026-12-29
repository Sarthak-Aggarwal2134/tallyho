import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react'
import { hasJustCome } from '../../popout/front'

/** So long a card stands there before it takes a press: it comes by itself, under a pointer or a key that was on its way elsewhere. */
const STOOD_MS = 500

/** Whether a click was meant for what has just come: its press began when that had stood there long enough, and it is no second click. */
export function useMeant(isOn = true): { hasStood: boolean; isMeant(click: ReactMouseEvent): boolean } {
  const [hasStood, setStood] = useState(false)
  const stood = useRef(false)
  /** The press that goes on, decided when it begins: its click comes at its end. */
  const press = useRef<boolean | undefined>(undefined)
  useEffect(() => {
    if (!isOn) return
    // By a timer and not by the clock: what was pressed while the window was busy is handled before any timer.
    const timer = setTimeout(() => {
      stood.current = true
      setStood(true)
    }, STOOD_MS)
    const begin = (e: KeyboardEvent | MouseEvent): void => {
      // A key that was down before the card came is none of its own.
      if ('repeat' in e && e.repeat) press.current ??= false
      else press.current = stood.current
    }
    const end = (): void => {
      const ended = press.current
      setTimeout(() => {
        if (press.current === ended) press.current = undefined
      })
    }
    const kinds = [['keydown', begin], ['mousedown', begin], ['keyup', end], ['mouseup', end]] as const
    for (const [kind, on] of kinds) window.addEventListener(kind, on as EventListener, true)
    return () => {
      clearTimeout(timer)
      for (const [kind, on] of kinds) window.removeEventListener(kind, on as EventListener, true)
    }
  }, [isOn])
  // A screen reader clicks without a press.
  return { hasStood, isMeant: (click) => click.detail <= 1 && !hasJustCome() && stood.current && (press.current ?? true) }
}
