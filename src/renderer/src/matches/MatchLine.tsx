// The quiet line under the header of a ticket: another one may be about the same work. "Join …" opens the question, which says who would lead.
import type { Ticket } from '@shared/ticket'
import type { HeadLine } from '../dashboard/HeadLines'
import { useProblemOf } from '../dashboard/useProblemOf'
import { say } from '../notices/noticeStore'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { keysOf } from '../tickets/joinTickets'
import { onPress } from '../tickets/TodoButton'
import { KEPT_APART, keepApart } from './MatchQuestion'
import { openMatch, useMatches } from './matchStore'

export function useMatchLine(ticket: Ticket): HeadLine | undefined {
  const line = useMatches((s) => s.view.lines[ticket.id])
  const tickets = useUi((s) => s.tickets)
  const others = (line?.ids ?? []).flatMap((id) => tickets[id] ?? []).filter((t) => t.id !== ticket.id && !t.done)
  const about = others.map((t) => t.id).join(' ')
  const [problem, setProblem] = useProblemOf(about)
  if (!line || others.length === 0 || ticket.done) return undefined
  const { why, by } = line
  const keys = keysOf(others)
  const apart = async (): Promise<void> => {
    const reason = await keepApart(others.map((t) => [ticket.id, t.id]))
    if (reason === undefined) say([KEPT_APART])
    else setProblem(reason)
  }
  return {
    id: 'match',
    kind: 'match',
    about,
    words: `Maybe the same work as ${keys}${by === 'claude' ? '. Claude' : ''}: ${why}.`,
    ways: (
      <>
        <button type="button" className="btn btn-small" aria-label={`Join … ${keys}`} onKeyDown={noRepeat} onClick={onPress(() => openMatch({ ids: [ticket.id, ...others.map((t) => t.id)], why, by }))}>
          Join …
        </button>
        <button type="button" className="btn btn-small" aria-label={`Keep apart from ${keys}`} onKeyDown={noRepeat} onClick={onPress(() => void apart())}>
          Keep apart
        </button>
      </>
    ),
    problem
  }
}
