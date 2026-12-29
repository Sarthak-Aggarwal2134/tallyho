// A request that the app has typed into a ticket's terminal and that the user sends: what became of it. For each kind, such as one for a new
// summary (summaryAsk.ts) or for a plan (planAsk.ts), there is one at a time, whoever asked for it.
import { useMemo } from 'react'
import { create, type StoreApi } from 'zustand'
import type { TdEvent } from '@shared/events'
import { processGone } from '@shared/status'
import { errorMessage, getApi } from '../api'
import { selectRunning, useUi } from '../store'
import { usePrefillPending } from '../terminal/usePrefillPending'
import { resumeTicket } from '../tickets/startTicket'
import { endsTurn } from './turns'

/**
 * `at`: when the request was handed over, or that failed. `wasRunning`: whether a session ran then. `refused`: why it was not typed once
 * more, and when. Then the one before may still stand there.
 */
type Refused = { why: string; at: number }
type Ask = { is: 'resuming' } | { is: 'asking' } | { is: 'queued'; at: number; refused?: Refused } | { is: 'failed'; at: number; why: string; wasRunning: boolean }
/** `sent`: the user has sent it. Not `isWorking`: the turn that was running then is over, and nobody can tell whether Claude took it in there. */
type AskNow = Ask | { is: 'sent'; isWorking: boolean; refused?: Refused }

const NO_EVENTS: never[] = []

/** What is different from one kind of request to the next. */
export interface AskKind {
  /** Has main type it. */
  send(ticketId: string): Promise<void>
  /** Whether it is in a prompt that was sent. */
  holds(prompt: string): boolean
  /** Whether its words went in a prompt in which they ask for nothing. */
  spoils?(prompt: string): boolean
  /** What main says of it and of nothing else. */
  notice: { notTyped: string; maybeLost: string; noConversation: string; textInPrompt?: string }
}
export interface Asker {
  /**
   * By ticket, for as long as this window lives: a setup command can take minutes, and the user looks elsewhere. A window that is loaded
   * again knows nothing of a request, and says nothing of one. Tests empty it.
   */
  asks: StoreApi<Record<string, Ask>>
  /**
   * `isAgain`: the user says that the request before it is lost, else nothing is typed while that one stands. `resumes`: first the session,
   * if none runs. Nothing is kept for later: when the Resume fails, whatever makes the session run after that brings no request.
   */
  ask(ticketId: string, o?: { isAgain?: boolean; resumes?: boolean }): Promise<void>
  /** `pending`: something that the app is to type still waits, so nothing can be asked now. */
  useAsk(ticketId: string): { ask: AskNow | undefined; isRunning: boolean; pending: boolean }
}

export function createAsker(kind: AskKind): Asker {
  const { send, notice } = kind
  const asks = create<Record<string, Ask>>()(() => ({}))
  /** For each ticket that was asked: the end of listening for the app's word about the request. */
  const listening = new Map<string, () => void>()

  function setAsk(ticketId: string, ask: Ask | undefined): void {
    const next = { ...asks.getState() }
    if (ask) next[ticketId] = ask
    else delete next[ticketId]
    asks.setState(next, true)
  }

  /**
   * What the app says about the request takes it away. Words here are for what he did not see, a new conversation that began by itself, and
   * for what he can do something about, text that had come before the request was typed.
   */
  function hear(ticketId: string, said: string): void {
    if (said === notice.noConversation || said === notice.textInPrompt) setAsk(ticketId, { is: 'failed', at: Date.now(), why: said, wasRunning: true })
    else if (said === notice.notTyped || said === notice.maybeLost || said === notice.textInPrompt) setAsk(ticketId, undefined)
  }

  async function ask(ticketId: string, { isAgain = false, resumes = false } = {}): Promise<void> {
    const ui = useUi.getState()
    const isRunning = selectRunning(ui, ticketId) === true
    const before = asks.getState()[ticketId]
    const now = askNow(before, ui.events[ticketId] ?? NO_EVENTS, isRunning, kind)?.is
    if (now === 'resuming' || now === 'asking' || (!isAgain && (now === 'queued' || now === 'sent'))) return
    const isResume = resumes && !isRunning
    setAsk(ticketId, { is: isResume ? 'resuming' : 'asking' })
    // Why it failed stands in the terminal's place.
    if (isResume && !(await resumeTicket(ticketId, { keepsPage: true }))) return setAsk(ticketId, undefined)
    listening.get(ticketId)?.()
    listening.set(ticketId, getApi().system.onNotice((id, said) => id === ticketId && hear(ticketId, said)))
    try {
      await send(ticketId)
      setAsk(ticketId, { is: 'queued', at: Date.now() })
    } catch (err) {
      if (now !== undefined && before?.is === 'queued' && !isResume) return setAsk(ticketId, { ...before, refused: { why: errorMessage(err), at: Date.now() } })
      setAsk(ticketId, { is: 'failed', at: Date.now(), why: errorMessage(err), wasRunning: isResume || isRunning })
    }
  }

  function useAsk(ticketId: string): ReturnType<Asker['useAsk']> {
    const isRunning = useUi((s) => selectRunning(s, ticketId)) === true
    const events = useUi((s) => s.events[ticketId]) ?? NO_EVENTS
    const asked = asks((s) => s[ticketId])
    const now = useMemo(() => askNow(asked, events, isRunning, kind), [asked, events, isRunning])
    const { pending } = usePrefillPending(ticketId, isRunning, asked?.is === 'queued' ? asked.at : 0)
    return { ask: now, isRunning, pending }
  }
  return { asks, ask, useAsk }
}

/**
 * What is to be said of it now, by the log. A request goes with its session, and it is sent once a prompt of the user holds it: any other
 * prompt says nothing of it. Once that turn is over Claude can be asked again.
 */
function askNow(ask: Ask | undefined, events: readonly TdEvent[], isRunning: boolean, { holds, spoils }: AskKind): AskNow | undefined {
  if (!ask || ask.is === 'resuming' || ask.is === 'asking') return ask
  // Why it failed is as old as the session, too.
  if (isRunning !== (ask.is === 'queued' || ask.wasRunning)) return undefined
  let isSent = false
  // Of the user or of Claude: a turn runs, and one that ran before the request was sent.
  let isWorking = false
  let isOldTurn = false
  // Said until his next prompt.
  let refused = ask.is === 'queued' ? ask.refused : undefined
  for (const e of events) {
    const isNew = e.at > ask.at
    const isPrompt = e.kind === 'prompt' && !e.fromHelper
    if (processGone(e)) {
      // A new process alone takes no reason away: Claude Code can begin a new conversation by itself.
      if (isNew && !(ask.is === 'failed' && e.kind === 'session-launched')) return undefined
      isWorking = false
    } else if (ask.is === 'failed') {
      if (isNew && (isPrompt || endsTurn(e) || e.kind === 'summary-updated')) return undefined
    } else if (isPrompt) {
      if (refused && e.at > refused.at) refused = undefined
      if (isNew && !isSent && spoils?.(e.text)) return undefined
      if (isNew && !isSent && holds(e.text)) {
        isSent = true
        isOldTurn = isWorking
      }
      isWorking = true
    } else if (endsTurn(e)) {
      if (isSent && !isOldTurn) return undefined
      isWorking = isOldTurn = false
    } else if (isSent && e.kind === 'tool-start' && e.agentId === undefined) isWorking = true
  }
  if (isSent) return { is: 'sent', isWorking, ...(refused && { refused }) }
  return ask.is === 'queued' && ask.refused !== refused ? { is: 'queued', at: ask.at } : ask
}
