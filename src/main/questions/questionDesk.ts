// The questions of the main Claude that Claude Code holds open for the app, each until it is answered. The terminal asks the same question
// all the while, so letting go of one (an answer without a decision) is always safe. A call is allowed for the click on that very question,
// in `allowOnce()`. The one exception is the app's own `update_summary`, which asks nobody (`asksNobody()`).
import { randomUUID } from 'node:crypto'
import { describeActivity } from '@shared/agents'
import type { TdEvent } from '@shared/events'
import { MAIN } from '@shared/helpersAtWork'
import type { OpenQuestion } from '@shared/openQuestions'
import { isTooMuch, TOO_MUCH, type HeldQuestion, type QuestionResult } from '@shared/questions'
import { plainParagraphs, showUnseenLine } from '@shared/sanitize'
import { createFollower } from '@shared/status'
import { shorten } from '@shared/text'
import type { Ticket } from '@shared/ticket'
import { asksNobody } from '../claude/plugin'
import { PLAN_TOOL, type HeldRequest } from '../plans/planDesk'

/** No decision: the question is left to the terminal. */
const NO_DECISION = '{}'
const decision = (d: { behavior: string; message?: string }): string => JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: d } })

/** The hook that gives the log its event comes at the same moment, and Claude Code gives it 5 seconds. */
const MATCH_MS = 5000
/** With each of them everything is over that the main Claude asked. */
const TURN_ENDS: ReadonlySet<TdEvent['kind']> = new Set(['turn-stop', 'turn-failed', 'interrupt', 'session-end'])
const NOT_OPEN = 'This question is no longer open here. Look in the terminal.'

/** What Claude reads with a No. Without a reason it is told what the terminal's own No does: to stop and hear the user. */
export function refusalMessage(why: string): string {
  const words = plainParagraphs(why)
  return words === '' ? 'The user said No to this call in the Tallyho app, without a reason. Do not try the same in another way. Ask what to do instead.' : `The user said No to this call in the Tallyho app, and tells you:\n${words}`
}

/** What the user is told when the log shows that a call ran to which they had said No here. */
const ranAnyway = (tool: string, input: Record<string, unknown>): string =>
  `You said No to this call, but it ran all the same, as it was answered somewhere else first: ${shorten(showUnseenLine(describeActivity(tool, input) ?? tool), 80)}`

interface Hold {
  id: string
  request: HeldRequest
  sessionId: string
  tool: string
  json: string
  isTooMuch: boolean
  /** The question of the log that it is, once that has come. */
  question?: string
  /** Its ticket is there and not done. */
  isChecked?: true
  timer?: ReturnType<typeof setTimeout>
}
/** Of one process. */
interface Followed {
  follower: ReturnType<typeof createFollower>
  holds: Hold[]
  /** The questions that have or had a request: none gets a second one. */
  matched: Set<string>
  /** The calls of the main Claude that have not ended, by their id. */
  calls: Map<string, { tool: string; input: Record<string, unknown> }>
  /** Of these, those that were refused here. */
  refused: Set<string>
  /** What the window was told last. */
  told: string
}

export interface QuestionDesk {
  /** Claude Code asks whether a tool may be used. */
  hold(request: HeldRequest): void
  /** Each event of a ticket's own process, as it comes. */
  onEvent(ticketId: string, e: TdEvent): void
  /** The user has typed into the ticket's terminal: they may have answered there. */
  onTyped(ticketId: string): void
  /** The tickets whose process is alive have changed. */
  onRunning(ticketIds: string[]): void
  /** Those that can be answered now, by their ticket. */
  list(): Record<string, HeldQuestion[]>
  /** Only for the user's click on the question with this id, and only while that very request waits. Nothing is saved, and no mode is changed. */
  allowOnce(ticketId: string, id: string): QuestionResult
  sayNo(ticketId: string, id: string, why: string): QuestionResult
}

export interface QuestionDeskDeps {
  ticket(id: string): Promise<Ticket | undefined>
  /** Those of the ticket that can be answered are others now. */
  onChanged(ticketId: string, held: HeldQuestion[]): void
  /** For the log: Claude Code itself tells of nothing until the call is over. */
  onAnswered(ticketId: string, e: TdEvent): void
  /** The user said No to a call here, and the log shows that it ran: a Yes was given where the app does not see it, as from another device. Once for each call. */
  onRanAnyway(ticketId: string, words: string): void
  now(): number
  onError(err: unknown): void
  matchMs?: number
}

/**
 * What was asked: only the main Claude's call of a tool. A plan has a hook of its own, and an answer to a question of Claude's is no
 * yes or no. That of a helper stands nowhere in the terminal while its request is held (measured with 2.1.358).
 */
function callIn(body: unknown): Pick<Hold, 'sessionId' | 'tool' | 'json' | 'isTooMuch'> | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const { tool_name: tool, tool_input: input, session_id: sessionId, agent_id: helper } = body as Record<string, unknown>
  if (typeof tool !== 'string' || tool === '' || tool === PLAN_TOOL || tool === 'AskUserQuestion') return undefined
  if (typeof sessionId !== 'string' || (helper !== undefined && helper !== '')) return undefined
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return undefined
  try {
    const json = JSON.stringify(input)
    return { sessionId, tool, json, isTooMuch: isTooMuch(json) }
  } catch {
    // Lists in lists, deeper than can be read.
    return undefined
  }
}

export function createQuestionDesk(deps: QuestionDeskDeps): QuestionDesk {
  const tickets = new Map<string, Followed>()
  let running: string[] = []

  function of(ticketId: string): Followed {
    const its = tickets.get(ticketId) ?? { follower: createFollower(), holds: [], matched: new Set(), calls: new Map(), refused: new Set(), told: '[]' }
    tickets.set(ticketId, its)
    return its
  }

  const offered = ({ holds }: Followed): HeldQuestion[] =>
    holds.flatMap((h) => (h.question !== undefined && h.isChecked ? [{ id: h.id, question: h.question, ...(!h.isTooMuch && { json: h.json }) }] : []))

  function tell(ticketId: string): void {
    const its = of(ticketId)
    const now = offered(its)
    const told = JSON.stringify(now.map((h) => h.id))
    if (told === its.told) return
    its.told = told
    deps.onChanged(ticketId, now)
  }

  /** Before it is answered, so nothing can answer it twice. False when it was answered or let go of already. */
  function takeOut(hold: Hold): boolean {
    const its = of(hold.request.ticketId)
    if (!its.holds.includes(hold)) return false
    its.holds = its.holds.filter((h) => h !== hold)
    clearTimeout(hold.timer)
    return true
  }
  /** Every way out but the user's own answer. */
  function letGo(holds: readonly Hold[]): void {
    for (const hold of holds) if (takeOut(hold)) hold.request.answer(NO_DECISION)
    for (const ticketId of new Set(holds.map((h) => h.request.ticketId))) tell(ticketId)
  }

  /** Which question of the log each request is, and whether that is still open. */
  function settle(ticketId: string): void {
    const its = of(ticketId)
    if (its.holds.length === 0) return
    const open = its.follower.questions().filter((q) => q.asker === MAIN && !q.answered)
    letGo(its.holds.filter((h) => h.question !== undefined && !open.some((q) => q.id === h.question)))
    const isIt = (h: Hold, q: OpenQuestion): boolean => q.tool === h.tool && !its.matched.has(q.id) && JSON.stringify(q.input) === h.json
    for (const hold of its.holds.filter((h) => h.question === undefined)) {
      const question = open.find((q) => isIt(hold, q))?.id
      if (question === undefined) continue
      its.matched.add(question)
      hold.question = question
      clearTimeout(hold.timer)
    }
    tell(ticketId)
  }

  /** Which call it was is certain only when no other one beside it is the same word for word. */
  function refuse({ request, tool, json }: Hold): void {
    const { calls, refused } = of(request.ticketId)
    const same = [...calls].filter(([, c]) => c.tool === tool && JSON.stringify(c.input) === json)
    if (same.length === 1) refused.add(same[0]![0])
  }
  /** Follows the main Claude's calls, for what becomes of a No. */
  function followCalls(ticketId: string, e: TdEvent): void {
    const { calls, refused } = of(ticketId)
    if (TURN_ENDS.has(e.kind)) {
      calls.clear()
      refused.clear()
    }
    if ((e.kind !== 'tool-start' && e.kind !== 'tool-end') || e.agentId !== undefined) return
    if (e.kind === 'tool-start') return void calls.set(e.toolUseId, { tool: e.tool, input: e.input })
    const call = calls.get(e.toolUseId)
    calls.delete(e.toolUseId)
    // A command that ended with an error of its own has run too.
    if (refused.delete(e.toolUseId) && call && (e.ok !== false || e.end === 'whole')) deps.onRanAnyway(ticketId, ranAnyway(call.tool, call.input))
  }

  /** The one that was clicked, while it waits. */
  const find = (ticketId: string, id: string): Hold | undefined => tickets.get(ticketId)?.holds.find((h) => h.id === id && h.question !== undefined && h.isChecked)

  function answer(hold: Hold, json: string, said: 'yes' | 'no'): QuestionResult {
    const { ticketId } = hold.request
    if (!takeOut(hold)) return { ok: false, reason: NOT_OPEN }
    const isTaken = hold.request.answer(json)
    if (isTaken) {
      const e: TdEvent = { kind: 'question-answered', at: deps.now(), sessionId: hold.sessionId, question: hold.question!, said }
      of(ticketId).follower.take(e)
      if (said === 'no') refuse(hold)
      deps.onAnswered(ticketId, e)
    }
    tell(ticketId)
    return isTaken ? { ok: true } : { ok: false, reason: NOT_OPEN }
  }

  return {
    hold(request) {
      // Also a helper's: it is answered at once, so the terminal never waits without its question.
      if (asksNobody(request.body)) return void request.answer(decision({ behavior: 'allow' }))
      const call = callIn(request.body)
      if (!call) return void request.answer(NO_DECISION)
      const { ticketId } = request
      const hold: Hold = { id: randomUUID(), request, ...call }
      of(ticketId).holds.push(hold)
      request.onGone(() => letGo([hold]))
      // Without its question in the log there is no card that it could be answered on.
      hold.timer = setTimeout(() => letGo([hold]), deps.matchMs ?? MATCH_MS)
      hold.timer.unref()
      deps.ticket(ticketId).then(
        (ticket) => {
          if (!ticket || ticket.done || ticket.mergedInto !== undefined) return letGo([hold])
          hold.isChecked = true
          settle(ticketId)
        },
        (err: unknown) => {
          deps.onError(err)
          letGo([hold])
        }
      )
      settle(ticketId)
    },

    onEvent(ticketId, e) {
      try {
        of(ticketId).follower.take(e)
        followCalls(ticketId, e)
        // Also one whose question the log has not told of.
        if (TURN_ENDS.has(e.kind)) letGo(of(ticketId).holds)
        settle(ticketId)
      } catch (err) {
        // Without the log nobody knows what is open.
        deps.onError(err)
        letGo(of(ticketId).holds)
      }
    },

    onTyped: (ticketId) => letGo(tickets.get(ticketId)?.holds ?? []),

    onRunning(ids) {
      for (const id of running.filter((r) => !ids.includes(r))) {
        letGo(tickets.get(id)?.holds ?? [])
        tickets.delete(id)
      }
      running = ids
    },

    list: () => Object.fromEntries([...tickets].map(([id, its]) => [id, offered(its)] as const).filter(([, held]) => held.length > 0)),

    allowOnce(ticketId, id) {
      const hold = find(ticketId, id)
      if (!hold) return { ok: false, reason: NOT_OPEN }
      if (hold.isTooMuch) return { ok: false, reason: TOO_MUCH }
      return answer(hold, decision({ behavior: 'allow' }), 'yes')
    },

    sayNo(ticketId, id, why) {
      const hold = find(ticketId, id)
      return hold ? answer(hold, decision({ behavior: 'deny', message: refusalMessage(why) }), 'no') : { ok: false, reason: NOT_OPEN }
    }
  }
}
