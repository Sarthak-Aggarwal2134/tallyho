// What main tells of a run that reads a change: the board's (board/useBoard.ts) and that of "What people get" (changes/people/usePeople.ts).
import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '../api'
import { useTurnsEnded } from './turns'

/** The calls of one of them. None may be another one with each drawing of the page. */
export interface RunCalls<S> {
  read(ticketId: string): Promise<S>
  stop(ticketId: string): Promise<void>
  onChanged(cb: (ticketId: string, state: S) => void): () => void
}
export interface RunState<S> {
  /** Null until it was read. */
  state: S | null
  /** Why it could not be read, or why a press came to nothing. */
  error: string | null
  /** A press that costs is on its way. */
  isAsking: boolean
  retry(): void
  /** A press that costs: a second one before the first has its answer is none. */
  press(ask: () => Promise<S>): void
  /** Any other press that gives the state. */
  change(ask: () => Promise<S>): void
  stop(): void
}

/** Read at first and after each turn of Claude, as the code may be another one then, and told by main meanwhile. */
export function useRunState<S>(ticketId: string, calls: () => RunCalls<S>): RunState<S> {
  const [state, setState] = useState<S | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isAsking, setAsking] = useState(false)
  const [tries, setTries] = useState(0)
  const turnsEnded = useTurnsEnded(ticketId)
  /** How often main has told of it, and how often anything was shown: an answer that was asked for before that is older than what is there. */
  const told = useRef(0)
  const shown = useRef(0)
  const asking = useRef(false)

  useEffect(() => {
    try {
      return calls().onChanged((id, next) => {
        if (id !== ticketId) return
        told.current++
        shown.current++
        setState(next)
        setError(null)
      })
    } catch (err) {
      setError(errorMessage(err))
      return undefined
    }
  }, [ticketId, calls])

  /** `since`: what must not have moved meanwhile. After a press only what main told counts: a reading beside it knows no more than its answer. */
  const take = useCallback(async (ask: () => Promise<S | void>, since: { current: number }, isOver: () => boolean = () => false): Promise<void> => {
    const before = since.current
    const isLate = (): boolean => isOver() || since.current !== before
    try {
      const next = await ask()
      if (isLate()) return
      if (next) {
        shown.current++
        setState(next)
      }
      setError(null)
    } catch (err) {
      if (!isLate()) setError(errorMessage(err))
    }
  }, [])

  useEffect(() => {
    let isOver = false
    void take(async () => calls().read(ticketId), shown, () => isOver)
    return () => {
      isOver = true
    }
  }, [ticketId, turnsEnded, tries, take, calls])

  const press = useCallback((ask: () => Promise<S>) => {
    if (asking.current) return
    asking.current = true
    setAsking(true)
    void take(ask, told).finally(() => {
      asking.current = false
      setAsking(false)
    })
  }, [take])
  const change = useCallback((ask: () => Promise<S>) => void take(ask, told), [take])
  const stop = useCallback(() => void take(async () => calls().stop(ticketId), told), [ticketId, take, calls])
  const retry = useCallback(() => setTries((n) => n + 1), [])
  return { state, error, isAsking, retry, press, change, stop }
}
