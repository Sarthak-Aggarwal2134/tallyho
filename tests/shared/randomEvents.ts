import type { BackgroundTask, TdEvent } from '@shared/events'

/**
 * Random events of one session, of every kind and in no sensible order: few ids and few inputs, so that they meet. A hook can come
 * late or not at all, so there is no order that cannot happen. `random` gives numbers from 0 to 1 (`seeded`).
 */
export function randomEvents(random: () => number): (at: number) => TdEvent {
  const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
  const helpers = ['h1', 'h2', 'h3', 'h4']
  const typeOf = (id: string): string => (id === 'h4' ? 'Explore' : 'general-purpose')
  const by = (): { agentId?: string; agentType?: string } => {
    if (random() < 0.5) return {}
    // Now and then one of Claude Code's own, which has no type.
    const id = random() < 0.08 ? 'hidden' : pick(helpers)
    return id === 'hidden' ? { agentId: id } : { agentId: id, agentType: typeOf(id) }
  }
  const calls = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']
  const input = (): Record<string, unknown> => ({ command: pick(['a', 'b']) })
  const tasks = (): BackgroundTask[] => [
    ...helpers.filter(() => random() < 0.2).map((id) => ({ id, type: 'subagent', status: pick(['running', 'running', 'completed']) })),
    ...['s1', 's2'].filter(() => random() < 0.3).map((id) => ({ id, type: pick(['shell', 'monitor']), status: pick(['running', 'running', 'completed']) }))
  ]
  const kinds: Array<[number, (s: { at: number; sessionId: string }) => TdEvent]> = [
    [20, (s) => ({ kind: 'tool-start', ...s, ...by(), toolUseId: pick(calls), tool: pick(['Bash', 'Edit']), input: input() })],
    [10, (s) => ({ kind: 'tool-start', ...s, ...by(), toolUseId: pick(calls), tool: 'Agent', input: { subagent_type: pick(['general-purpose', 'Explore']) } })],
    [14, (s) => ({ kind: 'tool-end', ...s, ...by(), toolUseId: pick(calls), tool: 'Bash', ok: random() < 0.8 })],
    [10, (s) => ({ kind: 'tool-end', ...s, ...by(), toolUseId: pick(calls), tool: 'Agent', ok: random() < 0.8, ...(random() < 0.6 && { launchedAgentId: pick(helpers) }) })],
    [10, (s) => ({ kind: 'permission-request', ...s, ...(random() < 0.5 && { agentId: pick([...helpers, 'hidden']) }), tool: pick(['Bash', 'Edit']), ...(random() < 0.8 && { input: input() }) })],
    // The answer to a question of a moment ago, or to none.
    [4, (s) => ({ kind: 'question-answered', ...s, question: `${pick(['', ...calls])}@${s.at - pick([1, 2, 3])}`, said: pick(['yes', 'no']) })],
    [8, (s) => ({ kind: 'helper-stop', ...s, agentId: pick(helpers), agentType: 'general-purpose' })],
    [8, (s) => ({ kind: 'prompt', ...s, text: 'go', fromHelper: random() < 0.3 })],
    [10, (s) => ({ kind: 'turn-stop', ...s, backgroundTasks: tasks() })],
    [2, (s) => ({ kind: 'interrupt', ...s })],
    [2, (s) => ({ kind: 'turn-failed', ...s, error: 'overloaded' })],
    [2, (s) => ({ kind: 'elicitation', ...s })],
    [3, (s) => ({ kind: 'notification', ...s, notificationType: pick(['permission_prompt', 'idle_prompt']) })],
    [2, (s) => ({ kind: 'session-end', ...s, reason: pick(['clear', 'process-exit', 'resume', 'other']) })],
    [3, (s) => ({ kind: 'session-launched', ...s, mode: pick(['clear', 'clear', 'resume', 'new']) })],
    [1, (s) => ({ kind: 'summary-updated', ...s })],
    [1, (s) => ({ kind: 'model-switched', ...s, model: 'opus' })],
    [2, (s) => ({ kind: pick(['memory-shortening', 'memory-shortened']), ...s, by: 'auto' })]
  ]
  const all = kinds.reduce((n, [weight]) => n + weight, 0)
  return (at) => {
    let left = random() * all
    for (const [weight, make] of kinds) if ((left -= weight) < 0) return make({ at, sessionId: 's' })
    return { kind: 'summary-updated', at, sessionId: 's' }
  }
}
