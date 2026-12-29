import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseHookEvent, type TdEvent } from '@shared/events'

export interface FixtureLine { t: number; event: string; body: unknown }

export const fixtureLines: FixtureLine[] = readFileSync(
  join(__dirname, '../fixtures/hooks/spike-2026-12-21.jsonl'),
  'utf8'
)
  .split('\n')
  .filter(Boolean)
  .map((l) => JSON.parse(l) as FixtureLine)

export const fixtureEvents: TdEvent[] = fixtureLines.flatMap((l) => {
  const e = parseHookEvent(l.event, l.body, l.t)
  return e ? [e] : []
})

/** One event of every kind; the Record type makes a new kind a compile error here until it has a sample. */
export const oneOfEachKind: { [K in TdEvent['kind']]: Extract<TdEvent, { kind: K }> } = {
  'session-launched': { kind: 'session-launched', at: 1, sessionId: 's', mode: 'clear' },
  prompt: { kind: 'prompt', at: 1, sessionId: 's', text: 'hi', fromHelper: false },
  'tool-start': { kind: 'tool-start', at: 1, sessionId: 's', toolUseId: 'u', tool: 'Read', input: { file_path: '/a' }, agentId: 'h', agentType: 'Explore', model: 'm', effort: 'high' },
  'tool-end': { kind: 'tool-end', at: 1, sessionId: 's', toolUseId: 'u', tool: 'Agent', launchedAgentId: 'h', durationMs: 5, ok: false, error: 'Exit code 1' },
  'code-seen': { kind: 'code-seen', at: 1, sessionId: 's', toolUseId: 'u', when: 'start', tree: 'abc', dir: '' },
  'helper-stop': { kind: 'helper-stop', at: 1, sessionId: 's', agentId: 'h', agentType: 'Explore', lastMessage: 'done' },
  'turn-stop': { kind: 'turn-stop', at: 1, sessionId: 's', lastMessage: 'ok', backgroundTasks: [{ id: 'b', type: 'subagent', status: 'running' }] },
  'permission-request': { kind: 'permission-request', at: 1, sessionId: 's', tool: 'Bash', input: { command: 'ls' }, agentId: 'h' },
  'question-answered': { kind: 'question-answered', at: 1, sessionId: 's', question: 'u@1', said: 'yes' },
  notification: { kind: 'notification', at: 1, sessionId: 's', notificationType: 'permission_prompt', message: 'm' },
  'session-end': { kind: 'session-end', at: 1, sessionId: 's', reason: 'clear' },
  elicitation: { kind: 'elicitation', at: 1, sessionId: 's', message: 'Pick one' },
  'turn-failed': { kind: 'turn-failed', at: 1, sessionId: 's', error: 'rate_limit' },
  interrupt: { kind: 'interrupt', at: 1, sessionId: 's', source: 'user', reason: 'stop' },
  'summary-updated': { kind: 'summary-updated', at: 1, sessionId: 's' },
  'model-switched': { kind: 'model-switched', at: 1, sessionId: 's', model: 'claude-opus-5-6' },
  'memory-shortening': { kind: 'memory-shortening', at: 1, sessionId: 's', by: 'auto' },
  'memory-shortened': { kind: 'memory-shortened', at: 1, sessionId: 's', by: 'manual' }
}
