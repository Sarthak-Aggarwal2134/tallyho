// What waits for the user in all sessions: what is open says the log, and which of it can be answered here says main.
import { useMemo } from 'react'
import { create } from 'zustand'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import { partsOf } from '@shared/joined'
import type { OpenQuestion } from '@shared/openQuestions'
import type { HeldQuestion } from '@shared/questions'
import { openQuestions } from '@shared/status'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { selectNeedsYou, selectRunning, ticketWith, useUi, type UiState } from '../store'

export interface Waiting {
  ticket: Ticket
  q: OpenQuestion
  /** Claude Code holds it open for an answer from here. */
  held?: HeldQuestion | undefined
}

/** By ticket, those that can be answered here. */
const useHeld = create<{ held: Record<string, HeldQuestion[]> }>(() => ({ held: {} }))
/** For tests: as after a start of the app. */
export const resetQuestions = (): void => useHeld.setState({ held: {} }, true)

/** Each list of events is a new one when something was added, so one is gone through once. */
const known = new WeakMap<readonly TdEvent[], OpenQuestion[]>()
function openIn(events: readonly TdEvent[] | undefined): OpenQuestion[] {
  if (!events) return []
  const list = known.get(events) ?? openQuestions(events)
  known.set(events, list)
  return list
}

type State = Pick<UiState, 'tickets' | 'running' | 'status' | 'events'>
/** How many questions need an answer. Only the tickets that need the user are looked through: this is asked with each change. */
export const selectQuestionCount = (s: State): number =>
  Object.keys(s.tickets)
    .filter((id) => selectNeedsYou(s, id))
    .flatMap((id) => partsOf(s.tickets[id]!).filter((t) => (!t.done || t.id === id) && selectRunning(s, t.id) === true))
    .reduce((n, t) => n + openIn(s.events[t.id]).filter((q) => !q.answered).length, 0)

/** All that is open, the oldest first, and what was answered here and is not over yet. A ticket that is joined to another one has cards of its own. */
export function waitingIn(s: Pick<State, 'tickets' | 'running' | 'events'> & Partial<Pick<UiState, 'merged'>>, held: Record<string, HeldQuestion[]>): Waiting[] {
  return (s.running ?? [])
    .flatMap((id) => {
      const ticket = ticketWith({ tickets: s.tickets, merged: s.merged ?? {} }, id)
      if (!ticket || ticket.done || id === WATCHER_TICKET_ID) return []
      return openIn(s.events[id]).map((q): Waiting => ({ ticket, q, held: q.answered ? undefined : held[id]?.find((h) => h.question === q.id) }))
    })
    .sort((a, b) => a.q.since - b.q.since || a.ticket.id.localeCompare(b.ticket.id))
}
export function useWaiting(): Waiting[] {
  const [tickets, merged, running, events] = [useUi((s) => s.tickets), useUi((s) => s.merged), useUi((s) => s.running), useUi((s) => s.events)]
  const held = useHeld((s) => s.held)
  return useMemo(() => waitingIn({ tickets, merged, running, events }, held), [tickets, merged, running, events, held])
}

export function listenForQuestions(api: Pick<TdApi, 'questions'>): () => void {
  /** What was told while the list was on its way is newer than the list. */
  const told = new Set<string>()
  const off = api.questions.onChanged((ticketId, held) => {
    told.add(ticketId)
    useHeld.setState((s) => ({ held: { ...s.held, [ticketId]: held } }))
  })
  api.questions
    .list()
    .then((list) => useHeld.setState((s) => ({ held: { ...Object.fromEntries(Object.entries(list).filter(([id]) => !told.has(id))), ...s.held } })))
    // Then they are answered in the terminal.
    .catch(() => undefined)
  return off
}
