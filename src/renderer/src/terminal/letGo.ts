// Which terminals are let go: one that is full takes some 10 MB, and the window would keep them all until it closes. Opened again, a
// terminal is made anew from what main has kept of its output, as after a reload.
import { useEffect, useRef, type RefObject } from 'react'
import { selectRunning, useUi, type UiState } from '../store'

/** After its session has ended a terminal stays for as long: somebody may be about to read the end of it, or to press Resume. */
const STAYS_MS = 60_000

export interface Kept {
  term: { hasSelection(): boolean; buffer: { active: { type: 'normal' | 'alternate' } } }
  /** Ends the terminal and takes it out of the page. Nothing that still comes for it is drawn. */
  dispose(): void
}

/**
 * Its session has ended, and the ticket is neither at hand nor in a column, also not in one that waits behind a page or for a wider
 * window. A session that runs, may run or is on its way keeps its terminal, also with a ticket that is done.
 */
const isOver = (s: UiState, id: string): boolean => selectRunning(s, id) === false && !(id in s.startingSince) && id !== s.selectedId && !s.places.includes(id)

/**
 * A session that ended in the second screen left no lines there but the ones on it, and what main has kept can be the marks of a spinner
 * alone: made anew it could be nearly empty, and nobody draws it again. Such a terminal takes about 1 MB, so it stays.
 */
const isAllThereIs = ({ term }: Kept): boolean => term.buffer.active.type === 'alternate'

/** `live`: the tickets whose terminals the page draws now. */
export function useLetGo(entries: RefObject<Map<string, Kept>>, live: RefObject<readonly string[]>): void {
  const selectedId = useUi((s) => s.selectedId)
  const places = useUi((s) => s.places)
  const running = useUi((s) => s.running)
  const startingSince = useUi((s) => s.startingSince)
  /** The sessions that have ended within the last minute, each with what ends it. */
  const justEnded = useRef(new Map<string, ReturnType<typeof setTimeout>>())

  // As it is at this moment, whatever led here. The page may be a step behind the store: what it draws is not taken from under it, as it
  // would not make it again.
  const letGo = useRef((): void => {
    const s = useUi.getState()
    for (const [id, entry] of entries.current) {
      if (!isOver(s, id) || live.current.includes(id) || justEnded.current.has(id) || entry.term.hasSelection() || isAllThereIs(entry)) continue
      entries.current.delete(id)
      entry.dispose()
    }
  }).current

  useEffect(() => {
    const timers = justEnded.current
    const off = useUi.subscribe((s, prev) => {
      if (s.running === prev.running) return
      for (const id of s.running ?? []) {
        clearTimeout(timers.get(id))
        timers.delete(id)
      }
      for (const id of prev.running ?? []) {
        if (selectRunning(s, id) !== false) continue
        const minute = setTimeout(() => {
          timers.delete(id)
          letGo()
        }, STAYS_MS)
        timers.set(id, minute)
      }
    })
    return () => {
      off()
      for (const minute of timers.values()) clearTimeout(minute)
      timers.clear()
    }
  }, [])

  useEffect(letGo, [selectedId, places, running, startingSince])
}
