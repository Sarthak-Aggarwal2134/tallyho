import { useCallback, useEffect, useState } from 'react'
import type { TdEvent } from '@shared/events'
import type { TicketSummary } from '@shared/summary'
import { getApi } from '../api'
import { useUi } from '../store'

export interface ReadSummary {
  summary: TicketSummary | null
  /** It was read, or that failed. */
  isLoaded: boolean
  /** The last try failed. What was read before stays. */
  hasFailed: boolean
  /** How often it was read. */
  reads: number
  retry(): void
}

/** Counted once for each state of a log: the page of a folder asks for many tickets at every change of the store. */
const counted = new WeakMap<readonly TdEvent[], number>()
function updatesIn(events: readonly TdEvent[] | undefined): number {
  if (!events) return 0
  const known = counted.get(events) ?? events.filter((e) => e.kind === 'summary-updated').length
  counted.set(events, known)
  return known
}
/** How often Claude has written the summary of a ticket, as far as the window knows. */
export const useSummaryUpdates = (ticketId: string): number => useUi((s) => updatesIn(s.events[ticketId]))

/** What Claude says of the ticket: read at first and again whenever it writes (no polling). */
export function useSummary(ticketId: string): ReadSummary {
  const updates = useSummaryUpdates(ticketId)
  const [state, setState] = useState<Omit<ReadSummary, 'retry'>>({ summary: null, isLoaded: false, hasFailed: false, reads: 0 })
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let isOver = false
    getApi()
      .summary.read(ticketId)
      .then(
        (summary) => !isOver && setState((was) => ({ summary, isLoaded: true, hasFailed: false, reads: was.reads + 1 })),
        () => !isOver && setState((was) => ({ ...was, isLoaded: true, hasFailed: true }))
      )
    return () => {
      isOver = true
    }
  }, [ticketId, updates, tries])
  const retry = useCallback(() => setTries((n) => n + 1), [])
  return { ...state, retry }
}
