// The two buttons of a run that reads a change and costs: the board's, and that of "What people get".
import { useLayoutEffect, useRef, type JSX } from 'react'
import { useSettled } from '../meetings/useStrip'
import { noRepeat } from '../terminal/presses'

export const COSTS = 'It uses some of your Claude limit.'

/** It costs. In its first moment, and after each change of what it says, a press was meant for what stood there before: a Stop, or a tab. */
export function CostButton({ label, isFirst, isAsking, onPress }: { label: string; isFirst: boolean; isAsking: boolean; onPress(): void }): JSX.Element {
  const words = isAsking ? 'Starting…' : label
  const settled = useSettled(words)
  return (
    <button type="button" className={`btn${isFirst ? ' btn-primary' : ''}`} aria-disabled={isAsking} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && settled() && onPress()}>
      {words}
    </button>
  )
}

/** `onGone`: the run is over, whoever ended it, and the keyboard was on this. */
export function StopButton({ onPress, onGone }: { onPress(): void; onGone(): void }): JSX.Element {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const el = button.current
    return () => {
      if (el === document.activeElement) onGone()
    }
  }, [onGone])
  return (
    // The second half of a double click was for the button that stood here before.
    <button ref={button} type="button" data-does="stop" className="btn" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && onPress()}>
      Stop
    </button>
  )
}
