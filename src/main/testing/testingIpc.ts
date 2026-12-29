// What the window may ask about the tests of a ticket. Nothing here runs a test, and only a click of the user ticks a step.
import * as z from 'zod'
import { IPC, REFRESH_REFUSED, type CopiedCommand, type Refusal, type TestingNotes } from '@shared/ipc'
import { TEXT_IN_PROMPT } from '@shared/planRequest'
import { openQuestions } from '@shared/status'
import { commandText } from '@shared/testing/command'
import type { CodeLook } from '@shared/testing/look'
import { stepKey, type Tick } from '@shared/testing/plan'
import { TICKET_ID_PATTERN, WATCHER_TICKET_ID } from '@shared/ticket'
import type { SessionManager } from '../sessions/sessionManager'
import { FINDINGS_NOTE, PLAN_NOTE, TICKS_NOTE, type TicketStore } from '../store/ticketStore'
import type { CodeWatch } from './codeWatch'
import type { SawDesk } from './saw'

/** The app's own words alone: a step or a command of the plan can come from a text by others. */
export const ASK_RUNS_PROMPT = 'Please run the steps of the test plan that have not passed on the code as it is now. Run each command by itself, exactly as it stands in the plan, and without a pipe.'
/** The same of a ticket without one. The tool's own text says more; what the app can never follow stands here, as that is what Claude gets wrong. */
export const ASK_TEST_PLAN_PROMPT =
  'Please write a test plan for this ticket with update_summary, in its field testPlan: a step for each check that this work needs, and a step without a command for what only a person can check. Give each test as a command of its own, without a pipe and with nothing else in the line, so that the app can see how it ends.'

const ticketId = z.string().regex(TICKET_ID_PATTERN).refine((id) => id !== WATCHER_TICKET_ID, 'The watcher is managed by the app')
const MAX_TICKS = 100

export function registerTesting(deps: {
  handle<S extends z.ZodType, R>(channel: string, schema: S, fn: (args: z.output<S>) => Promise<R> | R): void
  store: TicketStore
  sessions: Pick<SessionManager, 'isRunning' | 'prefill'>
  codeWatch: Pick<CodeWatch, 'look'> | undefined
  saw: Pick<SawDesk, 'saw'> | undefined
  /** Puts a text on the clipboard. */
  copy: ((text: string) => void) | undefined
  /** Whether Claude is offered to write a test plan: a switch of the settings. */
  wantsNotes(): Promise<boolean>
  now(): number
}): void {
  const { handle, store, sessions } = deps
  const look = async (id: string): Promise<CodeLook> => (await deps.codeWatch?.look(id)) ?? { at: deps.now(), problem: 'failed' }
  const read = async (id: string): Promise<TestingNotes> => {
    const [plan, ticks, findings] = await Promise.all([store.readNote(id, PLAN_NOTE), store.readNote(id, TICKS_NOTE), store.readNote(id, FINDINGS_NOTE)])
    return { plan, ticks: ticks?.ticks ?? [], findings }
  }

  handle(IPC.testingLook, z.tuple([ticketId]), ([id]) => look(id))
  handle(IPC.testingSaw, z.tuple([ticketId]), ([id]) => deps.saw?.saw(id) ?? { at: deps.now(), hasChange: false })
  handle(IPC.testingRead, z.tuple([ticketId]), ([id]) => read(id))
  handle(IPC.testingTick, z.tuple([ticketId, z.string().max(2000), z.boolean()]), async ([id, key, on]): Promise<TestingNotes | Refusal> => {
    const [plan, ticket] = await Promise.all([store.readNote(id, PLAN_NOTE), store.get(id)])
    const step = plan?.steps.find((s) => stepKey(s, ticket?.worktreePath) === key)
    // What a command says, the app sees for itself.
    if (step?.command !== undefined) return { refused: 'Only a step by hand can be ticked.' }
    if (on && !step) return { refused: 'Claude has changed this step. Read it again first.' }
    const seen = on ? await look(id) : undefined
    if (seen && seen.tree === undefined) return { refused: 'The app cannot look at the code now, so it cannot say what you have checked. Try again in a moment.' }
    const tick: Tick[] = seen?.tree === undefined ? [] : [{ key, at: deps.now(), tree: seen.tree }]
    await store.updateNote(id, TICKS_NOTE, (cur) => ({ ...cur, ticks: [...(cur?.ticks ?? []).filter((t) => t.key !== key), ...tick].slice(-MAX_TICKS) }))
    return read(id)
  })
  handle(IPC.testingCopyCommand, z.tuple([ticketId, z.string().max(200)]), async ([id, runId]): Promise<CopiedCommand | Refusal> => {
    const events = await store.readEvents(id)
    const call = events.findLast((e) => e.kind === 'tool-start' && e.tool === 'Bash' && e.toolUseId === runId)
    const command = call?.kind === 'tool-start' ? call.input['command'] : undefined
    if (typeof command !== 'string') return { refused: 'This command is not in the log any more.' }
    const { text, isCut } = commandText(command)
    if (isCut) return { refused: 'The app kept only the beginning of this command.' }
    if (!deps.copy) return { refused: 'Copying is not available here.' }
    deps.copy(text)
    // What stands on the page is what is copied. Where that is not what ran, it says so.
    const hasSigns = text !== command.replace(/\r\n?/g, '\n')
    const isOther = events.some((e) => e.kind === 'tool-end' && e.toolUseId === runId && e.isOther)
    return { copied: true, ...(hasSigns && { hasSigns }), ...(isOther && { isOther }) }
  })
  const ask = async (id: string, words: string, kind: 'tests' | 'test-plan'): Promise<void> => {
    if (!sessions.isRunning(id)) throw new Error('Session not running')
    if (openQuestions(await store.readEvents(id)).length > 0) throw new Error(REFRESH_REFUSED.question)
    const outcome = sessions.prefill(id, words, kind)
    if (outcome !== 'ok') throw new Error(outcome === 'text-in-prompt' ? TEXT_IN_PROMPT : REFRESH_REFUSED.notReady)
  }
  handle(IPC.testingAskRuns, z.tuple([ticketId]), ([id]) => ask(id, ASK_RUNS_PROMPT, 'tests'))
  handle(IPC.testingAskPlan, z.tuple([ticketId]), async ([id]) => {
    // Claude would have no field to write it into.
    if (!(await deps.wantsNotes())) throw new Error('Claude writes a test plan only with "Let Claude write the test plan and findings" on in Settings.')
    await ask(id, ASK_TEST_PLAN_PROMPT, 'test-plan')
  })
}
