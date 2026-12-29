// The preview's page "Waiting for you": the question of the demo's own session can be answered there, and `?questions=1` adds one of each
// kind (`?questions=long` a call that is too long for its card, and one that is long).
import type { TdEvent } from '@shared/events'
import { MAIN } from '@shared/helpersAtWork'
import type { TdApi } from '@shared/ipc'
import type { OpenQuestion } from '@shared/openQuestions'
import { isTooMuch, type HeldQuestion, type QuestionResult } from '@shared/questions'
import { openQuestions } from '@shared/status'
import type { Ticket } from '@shared/ticket'

export type DemoQuestions = 'kinds' | 'long'

interface Asking {
  key: string
  title: string
  /** In minutes. */
  ago: number
  tool: string
  input: Record<string, unknown>
  /** The kind of the helper that asks. */
  helper?: string
}

const LINES = Array.from({ length: 140 }, (_, i) => `  { country: 'C${String(i + 1).padStart(3, '0')}', rate: ${(i * 7) % 25}, from: '2026-07-01' }${i < 139 ? ',' : ''}`)
const KINDS: Asking[] = [
  { key: 'TD-4', title: 'Round the totals the same way everywhere', ago: 22, tool: 'Edit', input: { file_path: 'src/cart/total.ts', old_string: "import { sum } from './sum'\n\nexport function total(prices: number[]): number {\n  return Math.round(sum(prices))\n}", new_string: "import { sum } from './sum'\n\n/** In cents, so that nothing is lost on the way. */\nexport function total(prices: number[]): number {\n  return Math.round(sum(prices) * 100) / 100\n}", replace_all: false } },
  { key: 'TD-5', title: 'Keep the release notes in one place', ago: 14, tool: 'mcp__notes__add_page', input: { space: 'Releases', title: 'Release 14: what is new', body: 'Orders show their delivery date.\nThe export goes on after an error of the storage.', labels: ['release', 'shop'], notify: false } },
  { key: 'TD-6', title: 'Find out why the build is slow', ago: 9, tool: 'Bash', input: { command: 'npm run build -- --profile', description: 'Build with a profile' }, helper: 'Explore' },
  { key: 'TD-7', title: 'Move the old invoices to the archive', ago: 4, tool: 'AskUserQuestion', input: { questions: [{ question: 'Which invoices are old enough for the archive?', header: 'Age', multiSelect: false, options: [{ label: 'Older than two years', description: 'About 12,000 of them. Customers rarely open these.' }, { label: 'Older than one year', description: 'About 31,000, some of them still open.' }] }] } }
]
const LONG: Asking[] = [
  { key: 'TD-8', title: 'Put the tax rates into a table', ago: 6, tool: 'Write', input: { file_path: 'src/tax/rates.ts', content: `export const RATES = [\n${LINES.join('\n')}\n]\n` } },
  { key: 'TD-9', title: 'Load the test orders again', ago: 2, tool: 'Bash', input: { command: `cat > orders.csv <<'END'\n${Array.from({ length: 2600 }, (_, i) => `${i + 1},paid`).join('\n')}\nEND` } }
]
const askingIn = (scene: DemoQuestions): Asking[] => (scene === 'long' ? LONG : KINDS)
const sessionOf = (key: string): string => `preview-session-${key.toLowerCase()}`

export const demoQuestionTickets = (scene: DemoQuestions, now: number, repo: string): Ticket[] =>
  askingIn(scene).map(({ key, title, ago }) => ({
    id: key, source: 'manual', key, title, createdAt: now - 3_600_000, updatedAt: now - ago * 60_000, done: false,
    repoPath: repo, worktreePath: `${repo}/.claude/worktrees/${key}`, branch: `${key.toLowerCase()}-demo`, startMode: 'new-branch', sessionId: sessionOf(key)
  }))

export function demoQuestionEvents(scene: DemoQuestions, now: number): Record<string, TdEvent[]> {
  const cut = (v: unknown): unknown => (typeof v === 'string' && v.length > 2000 ? `${v.slice(0, 600)}… [${v.length} characters, SHA-256 ${'0'.repeat(64)}]` : v)
  return Object.fromEntries(
    askingIn(scene).map(({ key, title, ago, tool, input, helper }) => {
      const s = { sessionId: sessionOf(key) }
      const at = now - ago * 60_000
      const by = helper === undefined ? {} : { agentId: `agent-${key}`, agentType: helper }
      // The log has long texts cut, as main writes them.
      const kept = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, cut(v)]))
      return [key, [
        { kind: 'session-launched', at: at - 60_000, ...s, mode: 'new' },
        { kind: 'prompt', at: at - 50_000, ...s, text: title, fromHelper: false },
        { kind: 'tool-start', at, ...s, toolUseId: `q-${key}`, tool, input: kept, ...by },
        { kind: 'permission-request', at, ...s, tool, input: kept, ...(helper !== undefined && { agentId: `agent-${key}` }) }
      ] satisfies TdEvent[]]
    })
  )
}
/** As it came, before the log has cut it. */
const wholeOf = (ticketId: string, q: OpenQuestion): unknown => [...KINDS, ...LONG].find((a) => a.key === ticketId)?.input ?? q.input

/** `running`: the tickets with a session, and what has happened in each. */
export function createDemoQuestions(o: { running(): Array<[string, TdEvent[]]>; now(): number; happen(ticketId: string, e: TdEvent): void; later(run: () => void, ms: number): void }): Omit<TdApi['questions'], 'onChanged'> & { heldOf(ticketId: string): HeldQuestion[] } {
  const waiting = (events: TdEvent[]): OpenQuestion[] => openQuestions(events).filter((q) => q.asker === MAIN && !q.answered && q.tool !== undefined && q.tool !== 'ExitPlanMode' && q.tool !== 'AskUserQuestion')
  const heldOf = (ticketId: string): HeldQuestion[] => {
    const events = o.running().find(([id]) => id === ticketId)?.[1] ?? []
    return waiting(events).map((q) => {
      const json = JSON.stringify(wholeOf(ticketId, q))
      return { id: `held-${q.id}`, question: q.id, ...(!isTooMuch(json) && { json }) }
    })
  }
  const answer = (ticketId: string, id: string, said: 'yes' | 'no'): QuestionResult => {
    const q = waiting(o.running().find(([t]) => t === ticketId)?.[1] ?? []).find((x) => `held-${x.id}` === id)
    if (!q) return { ok: false, reason: 'This question is no longer open here. Look in the terminal.' }
    const s = { sessionId: sessionOf(ticketId) }
    o.happen(ticketId, { kind: 'question-answered', at: o.now(), ...s, question: q.id, said })
    // Then the call runs for a while.
    o.later(() => o.happen(ticketId, { kind: 'tool-end', at: o.now(), ...s, toolUseId: q.id.split('@')[0]!, tool: q.tool!, ok: said === 'yes' }), said === 'yes' ? 6000 : 1500)
    return { ok: true }
  }
  return {
    heldOf,
    list: async () => Object.fromEntries(o.running().map(([id]) => [id, heldOf(id)] as const).filter(([, held]) => held.length > 0)),
    allowOnce: async (ticketId, id) => answer(ticketId, id, 'yes'),
    sayNo: async (ticketId, id) => answer(ticketId, id, 'no')
  }
}
