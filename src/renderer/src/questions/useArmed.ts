// When a press on a button of a card counts. The cards change places by themselves, and a press may be on its way to what stood there.
import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** How long the buttons have to stand where they are. */
export const ARM_MS = 1000
/** How often somebody looks where that is. Nothing tells of each way in which an element moves, and a press looks for itself. */
const LOOK_MS = 150

export interface Armed {
  isArmed: boolean
  /** For `onPointerDown` and `onKeyDown` of the button. */
  begins(isRepeat?: boolean): void
  /** The press that made this click began when it counted, and it is no later click of a double click. */
  isMeant(click: { detail: number }): boolean
}

/** Where the first button is on the screen, whatever has put it there: another card, something over the list, a scroll. */
function placeOf(card: HTMLElement | null): string {
  const at = card?.querySelector('.question-foot .btn')?.getBoundingClientRect()
  return at ? `${Math.round(at.left)} ${Math.round(at.top)}` : ''
}

/** `arrangement`: what the page shows. With each other one everything begins anew, also when it stands where it was. */
export function useArmed(card: RefObject<HTMLElement | null>, arrangement: string): Armed {
  const [isArmed, setArmed] = useState(false)
  const armed = useRef(false)
  /** Whether the press that goes on counts. */
  const press = useRef<boolean | undefined>(undefined)
  const look = useRef<() => void>(() => undefined)
  useLayoutEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let place = placeOf(card.current)
    const set = (on: boolean): void => {
      armed.current = on
      setArmed(on)
    }
    const startOver = (): void => {
      set(false)
      clearTimeout(timer)
      timer = setTimeout(() => set(true), ARM_MS)
    }
    look.current = () => {
      const now = placeOf(card.current)
      if (now === place) return
      place = now
      startOver()
    }
    startOver()
    const looking = setInterval(() => look.current(), LOOK_MS)
    return () => {
      clearTimeout(timer)
      clearInterval(looking)
    }
  }, [card, arrangement])
  return {
    isArmed,
    begins: (isRepeat = false) => {
      if (isRepeat) return
      look.current()
      press.current = armed.current
    },
    isMeant: ({ detail }) => {
      look.current()
      const began = press.current ?? true
      press.current = undefined
      return armed.current && began && detail <= 1
    }
  }
}
