import { useCallback, useEffect, useRef, useState } from 'react'
import type { BoardState } from '@shared/board'
import { errorMessage, getApi } from '../../api'
import { useTurnsEnded } from '../turns'

export interface TicketBoard {
  /** Null until it was read. */
  state: BoardState | null
  /** Why it could not be read, or why a press came to nothing. */
  error: string | null
  /** A press on "Draw" is on its way. */
  isAsking: boolean
  retry(): void
  draw(): void
  stop(): void
}

/** The board of a ticket: read at first and after each turn of Claude, as the code may be another one then, and told by main meanwhile. */
export function useBoard(ticketId: string): TicketBoard {
  const [state, setState] = useState<BoardState | null>(null)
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
      return getApi().board.onChanged((id, next) => {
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
  }, [ticketId])

  /** `since`: what must not have moved meanwhile. After a press only what main told counts: a reading beside it knows no more than its answer. */
  const take = useCallback(async (ask: () => Promise<BoardState | void>, since: { current: number }, isOver: () => boolean = () => false): Promise<void> => {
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
    void take(async () => getApi().board.read(ticketId), shown, () => isOver)
    return () => {
      isOver = true
    }
  }, [ticketId, turnsEnded, tries, take])

  const draw = useCallback(() => {
    // It costs: a second press before the first one has its answer is none.
    if (asking.current) return
    asking.current = true
    setAsking(true)
    void take(async () => getApi().board.draw(ticketId), told).finally(() => {
      asking.current = false
      setAsking(false)
    })
  }, [ticketId, take])
  const stop = useCallback(() => void take(async () => getApi().board.stop(ticketId), told), [ticketId, take])
  const retry = useCallback(() => setTries((n) => n + 1), [])
  return { state, error, isAsking, retry, draw, stop }
}
