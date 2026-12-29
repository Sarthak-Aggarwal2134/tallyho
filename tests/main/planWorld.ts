// A desk for plans on a folder of its own, and a stand-in for Claude Code: it presents a plan, and sees what it is answered.
import { randomUUID } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { TdEvent } from '@shared/events'
import type { PlanCommentInput, TicketPlan } from '@shared/plans'
import type { Ticket } from '@shared/ticket'
import { createPlanDesk, type PlanDesk, type PlanDeskDeps } from '../../src/main/plans/planDesk'

export const PLAN = 'Goal.\n\n## Steps\n1. **Write the script**\n   details\n2. **Write the "test"**\n3. **Add the README**\n'
export const SESSION = '11111111-1111-4111-8111-111111111111'

export interface Asked {
  /** What it was answered, parsed: `{}` leaves the question to the terminal. */
  answers: unknown[]
  /** Claude Code closes the request, as at its time limit. */
  close(): void
  callId: string
  /** The question's `tool_input`, as Claude Code posted it. */
  input: unknown
  isOver(): boolean
}

export const ticket = (over: Partial<Ticket> = {}): Ticket => ({ id: 'T1', source: 'manual', key: 'T1', title: 'x', createdAt: 1, updatedAt: 1, done: false, sessionId: SESSION, startMode: 'new-branch', ...over })

export async function planWorld(over: Partial<PlanDeskDeps> = {}, root?: string) {
  const at = root ?? (await mkdtemp(join(tmpdir(), 'td-plans-')))
  await mkdir(join(at, 'tickets', 'T1'), { recursive: true })
  const claudePlans = join(at, 'claude-plans')
  /** Claude Code's own file of the plan. The user can change it with Ctrl+G while the question is on screen. */
  const planFile = join(claudePlans, 'a.md')
  mkdirSync(claudePlans, { recursive: true })
  const told: TicketPlan[] = []
  const errors: unknown[] = []
  const pasted: string[] = []
  const desk: PlanDesk = createPlanDesk({ root: at, claudePlans, paste: (_id, text) => (pasted.push(text), 'ok'), hasQuestion: async () => false, ticket: async () => ticket(), onChanged: (p) => void told.push(structuredClone(p)), now: () => 1000, onError: (e) => void errors.push(e), ...over })
  let calls = 0
  const event = (e: { kind: TdEvent['kind'] } & Record<string, unknown>, id = 'T1'): void => desk.onEvent(id, { at: 1, sessionId: SESSION, ...e } as unknown as TdEvent)
  /** The two hooks of a presented plan, as they come: the call, and the question about it. */
  function ask(plan: unknown = PLAN, o: { body?: Record<string, unknown>; id?: string; isSilent?: true } = {}): Asked {
    const callId = `call-${++calls}`
    const id = o.id ?? 'T1'
    if (!o.isSilent) event({ kind: 'tool-start', toolUseId: callId, tool: 'ExitPlanMode', input: {} }, id)
    const answers: unknown[] = []
    // As Claude Code does: the file first, then the question with the same text.
    if (typeof plan === 'string') writeFileSync(planFile, plan)
    const body: Record<string, unknown> = { session_id: SESSION, hook_event_name: 'PermissionRequest', tool_name: 'ExitPlanMode', tool_input: { plan, planFilePath: planFile }, ...o.body }
    let gone = (): void => undefined
    let isClosed = false
    desk.present({
      ticketId: id,
      body,
      answer: (json) => {
        if (isClosed || answers.length > 0) return false
        answers.push(JSON.parse(json))
        return true
      },
      onGone: (cb) => void (gone = cb)
    })
    return { answers, callId, input: body['tool_input'], close: () => ((isClosed = true), gone()), isOver: () => isClosed }
  }
  /** The latest plan, once what was begun has been written. */
  async function shown(): Promise<TicketPlan | undefined> {
    await settled()
    return (await desk.list(['T1']))[0]
  }
  const say = (plan: TicketPlan, step: number | null, text: string, id = randomUUID()): PlanCommentInput => ({ id, planId: plan.id, step, text })
  return { root: at, claudePlans, planFile, desk, pasted, told, errors, event, ask, shown, say }
}

/** Files are written meanwhile. */
export const settled = (ms = 25): Promise<void> => new Promise((r) => setTimeout(r, ms))
