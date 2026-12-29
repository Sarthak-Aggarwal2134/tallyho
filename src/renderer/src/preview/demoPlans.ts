// The preview's plan (`?plan=1`; `?plan=over` for one that is closed, with a comment that was not sent): a ticket whose Claude has presented one, and what main would make of the comments on it.
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import { draftMessage, forTerminal, type TicketPlan } from '@shared/plans'
import { planParts } from '@shared/planSteps'
import type { Ticket } from '@shared/ticket'

export const DEMO_PLAN = 'TD-3'
const SESSION = 'preview-session-td-3'

const PLAN = `A small script that searches the notes by a word, with a test. It reads the notes and changes none.

## Steps

1. **Write the search script**
   New file \`scripts/find-note.sh\`. It takes a word and prints each note that has it.
   - ignores case
   - whole words only
   \`\`\`
   ./scripts/find-note.sh invoice
   \`\`\`
2. **Write the test script**
   New file \`scripts/find-note.test.sh\` with three small notes. Check: it prints "3 passed".
3. **Add a section to the README**
   How to call it, with one example. Check: the example runs as it stands there.

## Open questions

- Should it look in the archive folder too?
`

export const demoPlanTicket = (now: number, repo: string): Ticket => ({
  id: DEMO_PLAN, source: 'manual', key: DEMO_PLAN, title: 'Search the notes by a word', createdAt: now - 3_600_000, updatedAt: now - 120_000, done: false,
  repoPath: repo, worktreePath: `${repo}/.claude/worktrees/${DEMO_PLAN}`, branch: 'td-3-search-the-notes', startMode: 'new-branch', sessionId: SESSION
})

export const demoPlanEvents = (now: number, isOver: boolean): TdEvent[] => [
  { kind: 'session-launched', at: now - 300_000, sessionId: SESSION, mode: 'new' },
  { kind: 'prompt', at: now - 290_000, sessionId: SESSION, text: 'Search the notes by a word', fromHelper: false },
  { kind: 'tool-start', at: now - 120_000, sessionId: SESSION, toolUseId: 'p-plan-1', tool: 'ExitPlanMode', input: {} },
  { kind: 'permission-request', at: now - 120_000, sessionId: SESSION, tool: 'ExitPlanMode', input: {} },
  ...(isOver ? [{ kind: 'interrupt' as const, at: now - 60_000, sessionId: SESSION }] : [])
]

export function createDemoPlans(o: { plan: 'open' | 'over' | undefined; now(): number; emit(plan: TicketPlan): void; happen(e: TdEvent): void; type(text: string): void }): Omit<TdApi['plans'], 'onChanged'> {
  const unsent = { id: 'demo-comment', planId: 'demo-plan-1', version: 1, step: 2, title: 'Write the test script', text: 'Add a note that is empty.', at: o.now() }
  let plan: TicketPlan | undefined = o.plan && { ticketId: DEMO_PLAN, id: 'demo-plan-1', version: 1, at: o.now(), text: PLAN, ...(o.plan === 'open' ? { state: 'open', comments: [] } : { state: 'closed', comments: [unsent] }) }
  const before: TicketPlan[] = []
  const change = (next: Partial<TicketPlan>): void => {
    if (!plan) return
    if (next.id !== undefined) before.push(plan)
    plan = { ...plan, ...next }
    o.emit(plan)
  }
  return {
    list: async () => (plan ? [plan] : []),
    ask: async () => undefined,
    whyNotAsk: async () => null,
    earlier: async (ticketId) => (ticketId === DEMO_PLAN ? [...before] : []),
    comment: async (_ticketId, { id, planId, step, text }) => {
      if (!plan) return { ok: false, reason: 'There is no plan here.' }
      const known = plan.comments.find((c) => c.id === id)
      const title = planParts(plan.text).steps.find((s) => s.n === step)?.title ?? ''
      const others = plan.comments.filter((c) => c !== known)
      change({ comments: text.trim() === '' ? others : [...others, { ...(known ?? { id, planId, version: plan.version, step, title, at: o.now() }), text: text.trim() }] })
      return { ok: true }
    },
    unsend: async (_ticketId, id) => {
      if (!plan) return { ok: false, reason: 'There is no plan here.' }
      change({ comments: plan.comments.map(({ sentWith, ...c }) => (c.id === id || sentWith === undefined ? c : { ...c, sentWith })) })
      return { ok: true }
    },
    approve: async () => {
      if (plan?.state !== 'open') return { ok: false, reason: 'This plan is no longer open.' }
      change({ state: 'approving' })
      setTimeout(() => {
        change({ state: 'approved' })
        o.happen({ kind: 'tool-end', at: o.now(), sessionId: SESSION, toolUseId: `p-plan-${plan!.version}`, tool: 'ExitPlanMode', ok: true })
      }, 300)
      return { ok: true }
    },
    // The demo's Claude makes no change, but the comments stand beside the next version as they do in the app.
    sendBack: async () => {
      if (plan?.state !== 'open') return { ok: false, reason: 'This plan is no longer open.' }
      const { id } = plan
      change({ state: 'sent', comments: plan.comments.map((c) => ({ sentWith: id, ...c })) })
      setTimeout(() => {
        const version = plan!.version + 1
        const call = { sessionId: SESSION, tool: 'ExitPlanMode', input: {} }
        o.happen({ ...call, kind: 'tool-start', at: o.now(), toolUseId: `p-plan-${version}` })
        o.happen({ ...call, kind: 'permission-request', at: o.now() })
        change({ id: `demo-plan-${version}`, version, at: o.now(), state: 'open' })
      }, 4000)
      return { ok: true }
    },
    toTerminal: async () => {
      const comments = plan ? forTerminal(plan) : []
      if (!plan || comments.length === 0) return { ok: false, reason: 'There is no comment here that can go into the terminal now.' }
      o.type(draftMessage(plan, comments))
      change({ isTyped: true, comments: plan.comments.map((c) => ({ sentWith: plan!.id, ...c })) })
      return { ok: true }
    }
  }
}
