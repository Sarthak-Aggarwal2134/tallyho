// When something may open by itself over whatever somebody is doing: with the window in front, nothing else open, no tour, and three seconds without a
// key. For the question about Slack and the one about tickets that look like the same work.
import { useEffect, useRef } from 'react'
import { tourStore } from '../onboarding/useTour'

/** Another dialog may close without App hearing of it, so while something waits the window looks again this often. */
const LOOK_AGAIN_MS = 1000
/** Somebody types: the last key is no longer ago than this. */
const TYPING_MS = 3000

/** `isOver`: it is not to open any more. `isHeld`: not now, for a reason of its own. */
export function useStillMoment(isWanted: boolean, { isOver, isHeld, open }: { isOver(): boolean; isHeld?(): boolean; open(): void }): void {
  const lastKeyAt = useRef(-Infinity)
  const its = useRef({ isOver, isHeld, open })
  its.current = { isOver, isHeld, open }
  useEffect(() => {
    // First of all: the terminal keeps its keys to itself.
    const onKey = (): void => void (lastKeyAt.current = performance.now())
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  useEffect(() => {
    if (!isWanted) return
    const tryIt = (): boolean => {
      if (its.current.isOver()) return true
      if (!document.hasFocus() || tourStore.getState().open || document.querySelector('[aria-modal="true"]')) return false
      if (performance.now() - lastKeyAt.current < TYPING_MS || its.current.isHeld?.()) return false
      its.current.open()
      return true
    }
    if (tryIt()) return
    const timer = setInterval(() => tryIt() && clearInterval(timer), LOOK_AGAIN_MS)
    return () => clearInterval(timer)
  }, [isWanted])
}
