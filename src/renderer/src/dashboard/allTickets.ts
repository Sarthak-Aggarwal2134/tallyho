// Every ticket there is, for what is looked for in all of them, such as a mark of an answer that may have gone through: it can stand on another
// ticket with the same conversation. In the window of one ticket the store has that one alone, and the others are here.
import { useMemo } from 'react'
import { create } from 'zustand'
import type { Ticket } from '@shared/ticket'
import { useUi } from '../store'

const others = create<Record<string, Ticket>>(() => ({}))
/** In a window of one ticket, as main tells of them. */
export const noteOthers = (tickets: readonly Ticket[]): void => others.setState(Object.fromEntries(tickets.map((t) => [t.id, t])))
/** For tests. */
export const resetOthers = (): void => others.setState({}, true)

export function useAllTickets(): Ticket[] {
  const [tickets, merged, rest] = [useUi((s) => s.tickets), useUi((s) => s.merged), others()]
  return useMemo(() => Object.values({ ...rest, ...merged, ...tickets }), [rest, merged, tickets])
}
