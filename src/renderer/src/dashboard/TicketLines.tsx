// Everything that a ticket can have to say under its header (HeadLines.tsx).
import type { JSX } from 'react'
import type { Ticket } from '@shared/ticket'
import { useMatchLine } from '../matches/MatchLine'
import { useMemoryLine } from '../memory/MemoryLine'
import { useSameLine } from '../same/SameFileLine'
import { useDoneLines } from '../worktrees/DoneLine'
import { useBesideLines } from './BesideLine'
import { HeadLines } from './HeadLines'
import { useJoinedLine } from './JoinedLine'
import { useMadeLines, useOtherNoteLine } from './MadeNote'
import { usePlanLine } from './PlanLine'
import { usePortLine } from './PortChip'
import { useElsewhereLine } from './TakenOver'

/** Its parent keys it by the ticket. `isPlanRead`: the tab Plan is open at the latest one. */
export function TicketLines({ ticket, isPlanRead = false }: { ticket: Ticket; isPlanRead?: boolean }): JSX.Element {
  const done = useDoneLines(ticket)
  const plan = usePlanLine(ticket.id, isPlanRead)
  const same = useSameLine(ticket.id)
  const elsewhere = useElsewhereLine(ticket)
  const port = usePortLine(ticket)
  const joined = useJoinedLine(ticket)
  const besides = useBesideLines(ticket)
  const match = useMatchLine(ticket)
  const made = useMadeLines(ticket)
  const otherNote = useOtherNoteLine(ticket)
  const { line: memory, dialog } = useMemoryLine(ticket.id)
  return (
    <>
      <HeadLines lines={[...done, plan, same, elsewhere, joined, ...besides, port, memory, match, ...made, otherNote]} />
      {dialog}
    </>
  )
}
