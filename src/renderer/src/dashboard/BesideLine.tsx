// One line for each ticket that the user keeps side by side with this one (docs/architecture/two-sessions.md): how its session stands, and what is new
// in it for the Claude of this one. The app only types that, and the user sends it.
import { useEffect, useMemo, useState } from 'react'
import { areBeside, newsWords, type Beside } from '@shared/beside'
import { partsOf } from '@shared/joined'
import { slackRefs } from '@shared/sameWork'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { selectRunning, selectStatus, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { notBeside, tellClaudeOf } from '../tickets/joinTickets'
import { onPress } from '../tickets/TodoButton'
import type { HeadLine } from './HeadLines'
import { stateWords } from './TicketHeader'

export function useBesideLines(ticket: Ticket): HeadLine[] {
  const { id } = ticket
  const tickets = useUi((s) => s.tickets)
  const merged = useUi((s) => s.merged)
  const isRunning = useUi((s) => selectRunning(s, id) !== false)
  const others = useMemo(() => {
    const own = new Set(partsOf(ticket).map((t) => t.id))
    // One that is joined to another ticket by now is a part of that row, and a press leads there.
    return [...new Map([...Object.values(tickets).flatMap(partsOf), ...Object.values(merged)].map((t) => [t.id, t])).values()].filter((t) => !own.has(t.id) && areBeside(ticket, t))
  }, [ticket, tickets, merged])
  const states = useUi((s) => others.map((t) => selectStatus(s, t.id)).join(' ')).split(' ')
  /** All that main's answer goes by. Reading it costs a few files, so it is asked for only when one of these has changed. */
  const about = useUi((s) =>
    others.length === 0
      ? ''
      : JSON.stringify([ticket.sessionId, ticket.toldBesides, isRunning, (s.events[id] ?? []).filter((e) => e.kind === 'prompt' || e.kind === 'session-end' || e.kind === 'session-launched').length, others.map((t) => [t.id, t.lastSeen?.commit, slackRefs(t).map((ref) => ref.messages?.at(-1)?.ts), (s.events[t.id] ?? []).filter((e) => e.kind === 'summary-updated').length])])
  )
  const [seen, setSeen] = useState<{ id: string; besides: readonly Beside[] }>()
  const [problem, setProblem] = useState<{ of: string; words: string }>()
  const [isGoing, setGoing] = useState(false)
  useEffect(() => {
    if (about === '') return
    let isOver = false
    getApi()
      .joined.besides(id)
      .then((besides) => !isOver && setSeen({ id, besides }), (err: unknown) => console.error('What is new beside it', err))
    return () => void (isOver = true)
  }, [id, about])

  const run = async (of: string, work: () => Promise<string | undefined>): Promise<void> => {
    if (isGoing) return
    setGoing(true)
    setProblem(undefined)
    const words = await work().catch(errorMessage)
    setGoing(false)
    if (words !== undefined) setProblem({ of, words })
  }
  if (ticket.done) return []
  return others.map((t, i): HeadLine => {
    const news = seen?.id === id ? newsWords(seen.besides.find((b) => b.ticketId === t.id)?.news ?? []) : undefined
    return {
      id: `beside-${t.id}`,
      kind: news === undefined ? 'beside' : 'beside-news',
      about: `${t.id} ${news ?? ''}`,
      words: `${t.key} goes on beside this ticket: ${stateWords(t, states[i] as Parameters<typeof stateWords>[1])}.${news === undefined ? '' : ` ${news}`}`,
      ways: (
        <>
          {news !== undefined && (
            <button type="button" className="btn btn-small btn-primary" aria-label={`Tell Claude of ${t.key}`} disabled={!isRunning} aria-disabled={isGoing || undefined} title={isRunning ? 'Types what is new there into its prompt. You send it.' : 'Claude Code is not running'} onKeyDown={noRepeat} onClick={onPress(() => void run(t.id, () => tellClaudeOf(id, t.id)))}>
              Tell Claude
            </button>
          )}
          <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={onPress(() => useUi.getState().select(t.id))}>
            Show {t.key}
          </button>
          <button type="button" className="btn btn-small btn-ghost" aria-label={`No longer together with ${t.key}`} aria-disabled={isGoing || undefined} onKeyDown={noRepeat} onClick={onPress(() => void run(t.id, () => notBeside(id, t.id)))}>
            No longer together
          </button>
        </>
      ),
      problem: problem?.of === t.id ? problem.words : null
    }
  })
}
