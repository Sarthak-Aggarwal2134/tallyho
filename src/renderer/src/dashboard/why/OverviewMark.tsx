// "Overview" carries a mark while "Change by change" is shown and the overview has ways or ideas that the user has not opened. Once, for
// all tickets alike, also for the page itself with its chat.
import { useEffect, type JSX } from 'react'
import type { TicketSummary } from '@shared/summary'
import { useUi } from '../../store'
import { createOpened, OpenedMark } from '../openedMark'
import { useSummary } from '../useSummary'

const opened = createOpened('td.overviewsOpened')
/** In the place of a ticket's id, which has no space. */
const CHAT = 'the chat'

/** Undefined where Claude wrote neither. */
const newIn = (summary: TicketSummary | null): unknown => (summary?.ways?.length || summary?.ideas?.length ? [summary.ways ?? [], summary.ideas ?? []] : undefined)

/** The overview is on screen with what `summary` has. */
export function useOverviewOpened(ticketId: string, summary: TicketSummary | null, isOpen: boolean): void {
  // Before the settings are there it is only the first guess, and the other view may take its place.
  const isChosen = useUi((s) => s.settings !== null)
  useEffect(() => {
    if (!isOpen || !isChosen) return
    opened.note(CHAT, true)
    const what = newIn(summary)
    if (what !== undefined) opened.note(ticketId, what)
  }, [ticketId, summary, isOpen, isChosen])
}

/** Keyed by ticket id by its parent, and there only while the other view is shown. */
export function OverviewMark({ ticketId }: { ticketId: string }): JSX.Element | null {
  const { summary, isLoaded } = useSummary(ticketId)
  if (!isLoaded) return null
  const what = newIn(summary)
  return (what === undefined || opened.has(ticketId, what)) && opened.has(CHAT, true) ? null : <OpenedMark />
}
