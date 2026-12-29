// Whose last message a SubagentStop has: a real helper's, or that of one of Claude Code's own, which can be the summary of the whole conversation.
import { describe, expect, it } from 'vitest'
import { parseHookEvent, type TdEvent } from '@shared/events'
import { createOwnHelpers } from '../../src/main/claude/ownHelpers'

const SUMMARY = `<summary>\n1. The hidden plan.\n${'x'.repeat(5000)}\n</summary>`

/** A session that runs as the agent `reviewer`, unless a test says otherwise. Gives what is left of each helper's last message. */
function session(agent: string | null = 'reviewer') {
  const own = createOwnHelpers()
  let at = 0
  const send = (name: string, more: Record<string, unknown> = {}): TdEvent => {
    const body = { session_id: 's', ...(agent !== null && { agent_type: agent }), ...more }
    return own.clean('T1', parseHookEvent(name, body, ++at)!, body)
  }
  const stop = (id: string, type: string, text: string): string | undefined => {
    const e = send('SubagentStop', { agent_id: id, agent_type: type, last_assistant_message: text })
    return e.kind === 'helper-stop' ? e.lastMessage : 'no stop'
  }
  const call = (id: string, tool: string, input: Record<string, unknown> = {}, more = {}): TdEvent => send('PreToolUse', { tool_name: tool, tool_use_id: id, tool_input: input, ...more })
  const ended = (id: string, tool: string, more = {}): TdEvent => send('PostToolUse', { tool_name: tool, tool_use_id: id, tool_input: {}, ...more })
  send('UserPromptSubmit', { prompt: 'go' })
  return { send, stop, call, ended }
}

describe("Claude Code's own helper", () => {
  it('in a session that runs as an agent has its name, and its message goes: before, in and after a shortening', () => {
    const { send, stop } = session()
    expect(stop('early', 'reviewer', SUMMARY)).toBeUndefined()
    send('PreCompact', { trigger: 'auto' })
    expect(stop('in', 'reviewer', SUMMARY)).toBeUndefined()
    send('PostCompact', { trigger: 'auto', compact_summary: SUMMARY })
    send('Stop')
    expect(stop('late', 'reviewer', 'Run the tests next')).toBeUndefined()
  })

  it('is known also when a real helper of that name works or has worked', () => {
    const { stop, call, ended } = session()
    call('a', 'Agent', { subagent_type: 'reviewer' })
    call('r1', 'Read', {}, { agent_id: 'h1', agent_type: 'reviewer' })
    expect(stop('h1', 'reviewer', 'Two faults')).toBe('Two faults')
    ended('a', 'Agent')
    expect(stop('own', 'reviewer', SUMMARY)).toBeUndefined()
  })

  it('where it cannot be told from a real one that made no call, its text is not kept when it reads as the summary, and otherwise it is cut and says why', () => {
    const { stop, call } = session()
    call('a', 'Agent', { subagent_type: 'reviewer' })
    const said = stop('x', 'reviewer', SUMMARY)
    expect(said).not.toContain('hidden')
    expect(said).toMatch(/^\[Not kept: /)
    expect(stop('y', 'reviewer', 'Nothing to say.')).toBe('Nothing to say.')
    const long = stop('z', 'reviewer', `Found ${'y'.repeat(5000)}`)!
    expect(long.length).toBeLessThan(2200)
    expect(long).toMatch(/^Found y+… \[Cut: 5,006 characters\. /)
  })
})

describe('a real helper keeps its last message', () => {
  const LONG = `Report ${'z'.repeat(5000)}`

  it('of every other name, whatever it says', () => {
    for (const s of [session(), session(null)]) {
      expect(s.stop('h', 'Explore', LONG)).toBe(LONG)
      s.call('a', 'Agent', { subagent_type: 'Explore' })
      expect(s.stop('i', 'Explore', SUMMARY)).toBe(SUMMARY)
    }
  })

  it('but for a text that reads as the summary, of one that nothing has started: then the hooks have not said as whom the session runs', () => {
    expect(session(null).stop('h', 'reviewer', SUMMARY)).toMatch(/^\[Not kept: /)
  })

  it.each<[string, (s: ReturnType<typeof session>) => void]>([
    ['it made a call', ({ call }) => void call('r', 'Read', {}, { agent_id: 'h', agent_type: 'reviewer' })],
    ['it handed its report over', ({ call }) => void call('r', 'SubagentHandback', { message: 'x' }, { agent_id: 'h', agent_type: 'reviewer' })],
    ['it asked for something', ({ send }) => void send('PermissionRequest', { tool_name: 'Bash', agent_id: 'h', agent_type: 'reviewer' })],
    ['its call has named it, as in the background', ({ call, ended }) => void (call('a', 'Agent', { subagent_type: 'reviewer' }), ended('a', 'Agent', { tool_response: { agentId: 'h' } }))],
    ['it was asked to go on', ({ call, ended }) => void (call('m', 'SendMessage', { to: 'h', message: 'go on' }), ended('m', 'SendMessage'))]
  ])('of the same name as the session: %s', (_why, before) => {
    const s = session()
    before(s)
    s.send('PreCompact', { trigger: 'auto' })
    expect(s.stop('h', 'reviewer', LONG)).toBe(LONG)
  })

  it('also one that only spoke, started by a helper that goes on in the background after the turn of the main Claude', () => {
    const { send, stop, call } = session()
    call('b', 'Agent', { subagent_type: 'reviewer' }, { agent_id: 'h1', agent_type: 'Explore' })
    send('Stop')
    expect(stop('h2', 'reviewer', 'Nothing to say.')).toBe('Nothing to say.')
    // With that helper its calls are over.
    stop('h1', 'Explore', 'Done')
    expect(stop('own', 'reviewer', SUMMARY)).toBeUndefined()
  })

  it('and nothing but the last message of a helper is ever changed', () => {
    const own = createOwnHelpers()
    const stop: TdEvent = { kind: 'turn-stop', at: 1, sessionId: 's', lastMessage: SUMMARY, backgroundTasks: [] }
    expect(own.clean('T1', stop, { agent_type: 'reviewer' })).toBe(stop)
  })
})

it('each ticket has its own session, and a new process begins anew', () => {
  const own = createOwnHelpers()
  const stop: TdEvent = { kind: 'helper-stop', at: 1, sessionId: 's', agentId: 'h', agentType: 'reviewer', lastMessage: 'x' }
  const prompt: TdEvent = { kind: 'prompt', at: 1, sessionId: 's', text: 'go', fromHelper: false }
  own.clean('T1', prompt, { agent_type: 'reviewer' })
  expect(own.clean('T2', stop, {})).toMatchObject({ lastMessage: 'x' })
  expect(own.clean('T1', stop, {})).not.toHaveProperty('lastMessage')
  own.clean('T1', { kind: 'session-end', at: 2, sessionId: 's', reason: 'prompt_input_exit' }, {})
  own.clean('T1', prompt, {})
  expect(own.clean('T1', stop, {})).toMatchObject({ lastMessage: 'x' })
})
