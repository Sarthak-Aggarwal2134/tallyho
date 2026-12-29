// The line under the header of a ticket that leads others: whether Claude knows of them (docs/architecture/joined.md). The app only types what was
// written there, and the user sends it.
import { useMemo, useState } from 'react'
import type { TdEvent } from '@shared/events'
import { knows, othersIn, toldOf } from '@shared/joined'
import type { Ticket } from '@shared/ticket'
import { selectRunning, useUi } from '../store'
import { openTerminalOf } from '../terminal/openTerminal'
import { noRepeat } from '../terminal/presses'
import { keysOf, tellClaude, whatIsTold } from '../tickets/joinTickets'
import { onPress } from '../tickets/TodoButton'
import type { HeadLine } from './HeadLines'
import { useProblemOf } from './useProblemOf'

const NO_EVENTS: readonly TdEvent[] = []

/** Those of which Claude has nothing yet in this conversation, and those whose words stand in its prompt since later than its first message, not sent. */
function standingOf(ticket: Ticket, events: readonly TdEvent[], isRunning: boolean): { unknown: Ticket[]; drafted: Ticket[] } {
  // Its first message has the texts of all. Nor is there anything to say in one that is done.
  if (ticket.sessionId === undefined || ticket.done) return { unknown: [], drafted: [] }
  const isPrompt = (e: TdEvent): boolean => e.kind === 'prompt' && !e.fromHelper && e.sessionId === ticket.sessionId
  const others = othersIn(ticket)
  const known = others.filter((t) => knows(ticket, t, events, isRunning))
  const drafted = known.filter((t) => {
    const { at } = toldOf(t)!
    return events.some((e) => isPrompt(e) && e.at < at) && !events.some((e) => isPrompt(e) && e.at >= at)
  })
  return { unknown: others.filter((t) => !known.includes(t)), drafted }
}

export function useJoinedLine(ticket: Ticket): HeadLine | undefined {
  const { id } = ticket
  const events = useUi((s) => s.events[id]) ?? NO_EVENTS
  // While nobody has said yet what runs, nothing is said to be missing.
  const isRunning = useUi((s) => selectRunning(s, id) !== false)
  const isOut = useUi((s) => s.out.includes(id))
  const { unknown, drafted } = useMemo(() => standingOf(ticket, events, isRunning), [ticket, events, isRunning])
  const keys = keysOf(unknown.length > 0 ? unknown : drafted)
  const about = unknown.length > 0 ? `tell ${keys}` : `drafted ${keys}`
  const [problem, setProblem] = useProblemOf(about)
  const [isGoing, setGoing] = useState(false)
  if (unknown.length === 0 && drafted.length === 0) return undefined
  if (unknown.length === 0) {
    return {
      id: 'joined',
      kind: 'joined',
      about,
      words: `${keys} ${drafted.length === 1 ? 'stands' : 'stand'} in Claude's prompt, not sent. Press Enter ${isOut ? 'in its own window' : 'there'} to send ${drafted.length === 1 ? 'it' : 'them'}.`,
      ways: (
        <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={onPress(() => openTerminalOf(id))}>
          {isOut ? 'Show its window' : 'Go to the terminal'}
        </button>
      )
    }
  }
  const tell = async (): Promise<void> => {
    if (isGoing) return
    setGoing(true)
    setProblem(null)
    const reason = await tellClaude(id)
    setGoing(false)
    if (reason !== undefined) setProblem(reason)
  }
  return {
    id: 'joined',
    kind: 'joined',
    about,
    tour: 'tell-claude',
    words: `Claude does not know yet that ${keys} ${unknown.length === 1 ? 'belongs' : 'belong'} to this ticket.${isRunning ? '' : ' Press Resume first.'}`,
    ways: (
      <button type="button" className="btn btn-small btn-primary" disabled={!isRunning} aria-disabled={isGoing || undefined} title={isRunning ? `Types ${whatIsTold(unknown)} into its prompt. You send it.` : 'Claude Code is not running'} onKeyDown={noRepeat} onClick={onPress(() => void tell())}>
        Tell Claude
      </button>
    ),
    problem
  }
}
