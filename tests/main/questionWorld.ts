// A desk for questions, and a stand-in for Claude Code: it calls tools, asks whether it may, and sees what it is answered.
import type { TdEvent } from '@shared/events'
import type { HeldQuestion } from '@shared/questions'
import type { Ticket } from '@shared/ticket'
import { createQuestionDesk, type QuestionDesk, type QuestionDeskDeps } from '../../src/main/questions/questionDesk'

export const SESSION = '11111111-1111-4111-8111-111111111111'

export interface Asked {
  ticketId: string
  callId: string
  tool: string
  input: Record<string, unknown>
  /** What it was answered, as text: `{}` leaves the question to the terminal. */
  answers: string[]
  /** Claude Code closes the request, as at Esc or at its time limit. */
  close(): void
  isClosed(): boolean
  /** Nobody has answered it and it is open: Claude Code waits for the app. */
  waits(): boolean
}

export const ticket = (over: Partial<Ticket> = {}): Ticket => ({ id: 'T1', source: 'manual', key: 'T1', title: 'x', createdAt: 1, updatedAt: 1, done: false, sessionId: SESSION, startMode: 'new-branch', ...over })

export function questionWorld(over: Partial<QuestionDeskDeps> = {}) {
  const told: Array<[string, HeldQuestion[]]> = []
  const logged: Array<[string, TdEvent]> = []
  const errors: unknown[] = []
  /** What the user is told of calls that ran against a No. */
  const ran: Array<[string, string]> = []
  let at = 100
  const desk: QuestionDesk = createQuestionDesk({
    ticket: async (id) => ticket({ id }),
    onChanged: (id, held) => void told.push([id, held]),
    onAnswered: (id, e) => void logged.push([id, e]),
    onRanAnyway: (id, words) => void ran.push([id, words]),
    now: () => ++at,
    onError: (e) => void errors.push(e),
    ...over
  })
  let calls = 0
  const event = (e: { kind: TdEvent['kind'] } & Record<string, unknown>, id = 'T1'): void => desk.onEvent(id, { at: ++at, sessionId: SESSION, ...e } as unknown as TdEvent)

  function call(tool = 'Bash', input: Record<string, unknown> = { command: 'npm test' }, o: { id?: string; helper?: string } = {}): { callId: string; tool: string; input: Record<string, unknown>; id: string; helper?: string } {
    const callId = `c${++calls}`
    event({ kind: 'tool-start', toolUseId: callId, tool, input, ...(o.helper !== undefined && { agentId: o.helper, agentType: 'Explore' }) }, o.id)
    return { callId, tool, input, id: o.id ?? 'T1', ...(o.helper !== undefined && { helper: o.helper }) }
  }
  /** The hook that gives the log its event. */
  const logs = (c: ReturnType<typeof call>): void => event({ kind: 'permission-request', tool: c.tool, input: c.input, ...(c.helper !== undefined && { agentId: c.helper }) }, c.id)
  /** The hook that is held. `body`: over what Claude Code posts. */
  function posts(c: ReturnType<typeof call>, body: Record<string, unknown> | string | null = {}): Asked {
    const answers: string[] = []
    let gone = (): void => undefined
    let isClosed = false
    desk.hold({
      ticketId: c.id,
      // Through JSON, as over the network.
      body: typeof body === 'object' && body !== null ? (JSON.parse(JSON.stringify({ session_id: SESSION, hook_event_name: 'PermissionRequest', tool_name: c.tool, tool_input: c.input, ...(c.helper !== undefined && { agent_id: c.helper }), permission_suggestions: [{ type: 'addRules', behavior: 'allow' }], ...body })) as unknown) : body,
      answer: (json) => {
        if (isClosed || answers.length > 0) return false
        answers.push(json)
        return true
      },
      onGone: (cb) => void (gone = cb)
    })
    return { ticketId: c.id, callId: c.callId, tool: c.tool, input: c.input, answers, close: () => ((isClosed = true), gone()), isClosed: () => isClosed, waits: () => !isClosed && answers.length === 0 }
  }
  /** A call, and the question about it with both its hooks. */
  function ask(tool?: string, input?: Record<string, unknown>, o: { id?: string; helper?: string } = {}): Asked {
    const c = call(tool, input, o)
    logs(c)
    return posts(c)
  }
  const held = (id = 'T1'): HeldQuestion[] => desk.list()[id] ?? []
  /** The held request of this call. */
  const idOf = (a: Asked): string | undefined => held(a.ticketId).find((h) => h.question.startsWith(`${a.callId}@`))?.id
  return { desk, told, logged, errors, ran, event, call, logs, posts, ask, held, idOf }
}

/** The ticket is looked up meanwhile. */
export const settled = (ms = 0): Promise<void> => new Promise((r) => setTimeout(r, ms))
export const ALLOWED = '{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}'
