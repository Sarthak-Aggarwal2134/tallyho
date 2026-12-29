// The question about Slack opens by itself, over whatever somebody is doing, and what it saves is a promise. So a key or a click counts
// only when the hands were still before it: one that was on its way to something else follows another, or comes right after the
// question did.
import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type RefObject } from 'react'

/** So long nothing was pressed before a press that counts. */
const STILL_MS = 1000
/** What somebody presses who reads the question and answers it. Any other key is typing. */
const OWN_KEYS = new Set(['Tab', 'Enter', ' ', 'Escape', 'ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'])
/** Alone they do nothing. VoiceOver's are held down for whatever is done with it. */
const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Fn'])
const isTyped = (e: KeyboardEvent): boolean => !OWN_KEYS.has(e.key) || e.metaKey || e.ctrlKey || e.altKey

export interface MeantPress {
  /** Nothing in the question can be used: it has just come, or somebody types. Until nothing was pressed for a second. */
  isLocked: boolean
  isLockedNow(): boolean
  /** Whether the press that made this click counts. */
  isMeant(click: ReactMouseEvent): boolean
}

/**
 * `byItself`: nobody asked for it to open. When somebody did, any press counts at once, but for the one that opened it: that key held
 * down, or the second half of a double click.
 * `content`: something in the dialog, which has the focus again when somebody types: no answer has it then.
 */
export function useMeantPress(byItself: boolean, content: RefObject<HTMLElement | null>): MeantPress {
  const [isLocked, setLocked] = useState(byItself)
  const locked = useRef(byItself)
  const isStill = useRef(!byItself)
  /** The press that goes on, decided when it begins: its repeats, its end and its click come later. `key`: none is one of the mouse. */
  const press = useRef<{ key?: string; counts: boolean } | null>(null)

  useEffect(() => {
    const lock = (on: boolean): void => {
      locked.current = on
      setLocked(on)
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    // By a timer and not by the clock: what was pressed while the window was busy is handled before any timer.
    const startOver = (): void => {
      if (!byItself) return
      isStill.current = false
      clearTimeout(timer)
      timer = setTimeout(() => {
        isStill.current = true
        lock(false)
      }, STILL_MS)
    }
    const begin = (next: { key?: string; counts: boolean }): void => {
      press.current = next
      startOver()
    }
    const onKeyDown = (e: KeyboardEvent): void => {
      if (MODIFIERS.has(e.key)) return
      if (byItself && isTyped(e)) {
        lock(true)
        content.current?.closest<HTMLElement>('[role="dialog"]')?.focus()
      }
      // Tab too: with the focus on an answer, the first key after a pause would be one. And Enter clicks again with each repeat.
      if ((locked.current && !isTyped(e)) || (e.repeat && e.key === 'Enter')) {
        e.preventDefault()
        e.stopPropagation()
      }
      // Held down, a key is still the one press. One that began before the question came is none here.
      begin(e.repeat ? { key: e.key, counts: press.current?.key === e.key && press.current.counts } : { key: e.key, counts: isStill.current })
    }
    const onMouseDown = (e: MouseEvent): void => {
      // An answer that it hit does not get the focus: the next Enter would give it.
      if (locked.current) e.preventDefault()
      // 2 is the second half of a double click, and 0 the press of a screen reader.
      begin({ counts: isStill.current && e.detail <= 1 })
    }
    const onEnd = (e: KeyboardEvent | MouseEvent): void => {
      if ('key' in e && MODIFIERS.has(e.key)) return
      startOver()
      const ended = press.current
      // Its click comes before any timer.
      setTimeout(() => {
        if (press.current === ended) press.current = null
      })
    }
    startOver()
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('mousedown', onMouseDown, true)
    window.addEventListener('keyup', onEnd, true)
    window.addEventListener('mouseup', onEnd, true)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('mousedown', onMouseDown, true)
      window.removeEventListener('keyup', onEnd, true)
      window.removeEventListener('mouseup', onEnd, true)
    }
  }, [byItself, content])

  return {
    isLocked,
    isLockedNow: () => locked.current,
    // A screen reader clicks without a press; a mouse never does.
    isMeant: (click) => (press.current ? press.current.counts : click.detail === 0 && isStill.current)
  }
}
