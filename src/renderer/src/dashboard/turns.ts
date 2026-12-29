// When a turn of Claude is over: whoever shows what is read from the ticket's folder asks again then.
import { useMemo } from 'react'
import type { TdEvent } from '@shared/events'
import { useUi } from '../store'

const NO_TURNS = 0

/** A turn is over: Claude stopped, the user pressed Esc, or it failed. */
export const endsTurn = (e: TdEvent): boolean => e.kind === 'turn-stop' || e.kind === 'interrupt' || e.kind === 'turn-failed'

/** How many of Claude's turns are over, however each ended: the code may have moved with each. */
export function useTurnsEnded(ticketId: string): number {
  const events = useUi((s) => s.events[ticketId])
  return useMemo(() => events?.filter(endsTurn).length ?? NO_TURNS, [events])
}
