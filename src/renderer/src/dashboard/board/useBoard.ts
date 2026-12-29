import { useCallback } from 'react'
import type { BoardApi, BoardState } from '@shared/board'
import { getApi } from '../../api'
import { useRunState, type RunState } from '../useRunState'

export interface TicketBoard extends Omit<RunState<BoardState>, 'press' | 'change'> {
  draw(): void
}

const calls = (): BoardApi => getApi().board

/** The board of a ticket. */
export function useBoard(ticketId: string): TicketBoard {
  const { state, error, isAsking, retry, press, stop } = useRunState<BoardState>(ticketId, calls)
  const draw = useCallback(() => press(async () => getApi().board.draw(ticketId)), [ticketId, press])
  return { state, error, isAsking, retry, draw, stop }
}
