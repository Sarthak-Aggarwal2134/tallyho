import { describe, expect, it } from 'vitest'
import { parseHookEvent, tdEventSchema, type TdEvent } from '@shared/events'
import { deriveStatus } from '@shared/status'
import { fixtureEvents, fixtureLines, oneOfEachKind } from './fixture'

describe('tdEventSchema', () => {
  it.each(Object.values(oneOfEachKind).map((e) => [e.kind, e] as const))('reads back a %s event unchanged', (_kind, e) => {
    expect(tdEventSchema.parse(JSON.parse(JSON.stringify(e)))).toEqual(e)
  })
  it('rejects an unknown kind and an unknown launch mode', () => {
    expect(tdEventSchema.safeParse({ kind: 'nope', at: 1, sessionId: 's' }).success).toBe(false)
    expect(tdEventSchema.safeParse({ kind: 'session-launched', at: 1, sessionId: 's', mode: 'fork' }).success).toBe(false)
  })
})

describe('the input of a permission request', () => {
  const ask = { kind: 'permission-request', at: 1, sessionId: 's', tool: 'Bash' }
  it('a bad one is dropped, from the hook and from disk, and the question stays', () => {
    for (const bad of ['ls', 7, ['ls'], null]) {
      expect(parseHookEvent('PermissionRequest', { session_id: 's', tool_name: 'Bash', tool_input: bad }, 1)).toEqual(ask)
      expect(tdEventSchema.parse({ ...ask, input: bad })).toEqual(ask)
    }
  })
  it('an event stored before it had one still loads', () => {
    expect(tdEventSchema.parse(ask)).toEqual(ask)
  })
})

describe('parseHookEvent', () => {
  it('parses 20 of the 21 fixture lines (mcp:update_summary is not a hook)', () => {
    expect(fixtureLines).toHaveLength(21)
    expect(fixtureEvents).toHaveLength(20)
  })

  it('takes launchedAgentId from the Agent tool-end', () => {
    const end = fixtureEvents.find((e) => e.kind === 'tool-end' && e.tool === 'Agent')
    expect(end).toMatchObject({ kind: 'tool-end', launchedAgentId: 'ab015aee2fa209979' })
  })

  it('marks the second prompt as fromHelper', () => {
    const prompts = fixtureEvents.filter((e) => e.kind === 'prompt')
    expect(prompts.map((p) => p.kind === 'prompt' && p.fromHelper)).toEqual([false, true])
  })

  it('maps tool-start fields and background tasks', () => {
    const start = fixtureEvents.find((e) => e.kind === 'tool-start' && e.agentId)
    expect(start).toMatchObject({ tool: 'Bash', agentId: 'ab015aee2fa209979', agentType: 'Explore' })
    expect(fixtureEvents.find((e) => e.kind === 'tool-start')).toMatchObject({ model: 'claude-haiku-5-5', effort: 'medium' })
    const stop = fixtureEvents.find((e) => e.kind === 'turn-stop')
    expect(stop).toMatchObject({ backgroundTasks: [{ id: 'ab015aee2fa209979', status: 'running', agentType: 'Explore' }] })
  })

  it('returns null for unknown events and bad bodies, never throwing', () => {
    expect(parseHookEvent('Nope', {}, 1)).toBeNull()
    expect(parseHookEvent('Stop', null, 1)).toBeNull()
    expect(parseHookEvent('PreToolUse', { session_id: 's' }, 1)).toBeNull()
    expect(parseHookEvent('UserPromptSubmit', 'x', 1)).toBeNull()
  })

  it('maps SessionStart source and permission/notification events', () => {
    expect(parseHookEvent('SessionStart', { session_id: 's', source: 'resume' }, 1)).toMatchObject({ mode: 'resume' })
    expect(parseHookEvent('SessionStart', { session_id: 's', source: 'startup' }, 1)).toMatchObject({ mode: 'new' })
    expect(parseHookEvent('PermissionRequest', { session_id: 's', tool_name: 'Bash' }, 1)).toEqual({ kind: 'permission-request', at: 1, sessionId: 's', tool: 'Bash' })
    expect(parseHookEvent('PermissionRequest', { session_id: 's', tool_name: 'Bash', agent_id: 'h1', agent_type: 'Explore' }, 1)).toEqual({ kind: 'permission-request', at: 1, sessionId: 's', tool: 'Bash', agentId: 'h1' })
    expect(parseHookEvent('PermissionRequest', { session_id: 's', tool_name: 'Bash', tool_input: { command: 'ls' } }, 1)).toEqual({ kind: 'permission-request', at: 1, sessionId: 's', tool: 'Bash', input: { command: 'ls' } })
    expect(parseHookEvent('Notification', { session_id: 's', notification_type: 'permission_prompt' }, 1)).toMatchObject({ notificationType: 'permission_prompt' })
  })

  it('a Stop says which model and effort the turn had, also one without a single call', () => {
    const stop = parseHookEvent('Stop', { session_id: 's', model: 'claude-opus-5-6', effort: { level: 'high' } }, 1)
    expect(stop).toEqual({ kind: 'turn-stop', at: 1, sessionId: 's', backgroundTasks: [], model: 'claude-opus-5-6', effort: 'high' })
    expect(tdEventSchema.parse(JSON.parse(JSON.stringify(stop)))).toEqual(stop)
    // Before 2.1.345, or on a model without an effort. An odd one costs only itself: the turn is over all the same.
    for (const said of [{}, { model: '', effort: {} }, { model: 7, effort: 'high' }, { effort: { level: 3 } }])
      expect(parseHookEvent('Stop', { session_id: 's', ...said }, 1)).toEqual({ kind: 'turn-stop', at: 1, sessionId: 's', backgroundTasks: [] })
  })

  it('a change of the model is an event of its own, whoever made it', () => {
    const body = { session_id: 's', hook_event_name: 'PostModelSwitch', from_model: 'claude-opus-5-6', to_model: 'claude-sonnet-5-6', requested_model: 'sonnet', source: 'command' }
    const e = parseHookEvent('PostModelSwitch', body, 1)
    expect(e).toEqual({ kind: 'model-switched', at: 1, sessionId: 's', model: 'claude-sonnet-5-6' })
    expect(tdEventSchema.parse(e)).toEqual(e)
    expect(parseHookEvent('PostModelSwitch', { session_id: 's' }, 1)).toBeNull()
    // That of a helper is not the session's.
    expect(parseHookEvent('PostModelSwitch', { ...body, agent_id: 'a1' }, 1)).toBeNull()
    // Nothing of it starts or ends work.
    const turn: TdEvent[] = [{ kind: 'prompt', at: 0, sessionId: 's', text: 'go', fromHelper: false }]
    expect(deriveStatus([...turn, e!])).toBe('working')
    expect(deriveStatus([...turn, { kind: 'turn-stop', at: 0, sessionId: 's', backgroundTasks: [] }, e!])).toBe('your-turn')
  })

  it("a turn that ended for its model has Claude Code's own words, one line of them; any other error only its kind", () => {
    const said = "There's an issue with the selected model (claude-opus-9). It may not exist or you may not have access to it. Run /model to pick a different model."
    const e = parseHookEvent('StopFailure', { session_id: 's', error: 'model_not_found', last_assistant_message: `${said}\nmore` }, 1)
    expect(e).toEqual({ kind: 'turn-failed', at: 1, sessionId: 's', error: 'model_not_found', message: said })
    expect(tdEventSchema.parse(e)).toEqual(e)
    expect(parseHookEvent('StopFailure', { session_id: 's', error: 'model_not_found', last_assistant_message: 7 }, 1)).toEqual({ kind: 'turn-failed', at: 1, sessionId: 's', error: 'model_not_found' })
    expect(parseHookEvent('StopFailure', { session_id: 's', error: 'rate_limit', last_assistant_message: 'API Error' }, 1)).toEqual({ kind: 'turn-failed', at: 1, sessionId: 's', error: 'rate_limit' })
  })

  it('parses the extended hook events (R18): Elicitation, StopFailure, Interrupt', () => {
    expect(parseHookEvent('Elicitation', { session_id: 's', mcp_server_name: 'm', message: 'name?', mode: 'form' }, 1)).toEqual({
      kind: 'elicitation',
      at: 1,
      sessionId: 's',
      message: 'name?'
    })
    expect(parseHookEvent('StopFailure', { session_id: 's', error: 'rate_limit' }, 1)).toEqual({ kind: 'turn-failed', at: 1, sessionId: 's', error: 'rate_limit' })
    expect(parseHookEvent('Interrupt', { session_id: 's', source: 'user', reason: 'stop' }, 1)).toEqual({
      kind: 'interrupt',
      at: 1,
      sessionId: 's',
      source: 'user',
      reason: 'stop'
    })
    expect(parseHookEvent('Interrupt', {}, 1)).toBeNull()
  })

  describe('launchedAgentId', () => {
    const post = (tool: string, tool_response: unknown) =>
      parseHookEvent('PostToolUse', { session_id: 's', tool_name: tool, tool_use_id: 'u', tool_response }, 1)
    it('reads an agentId trailer from a string response', () => {
      expect(post('Agent', 'Done.\nagentId: abc-123 (use SendMessage)')).toMatchObject({ launchedAgentId: 'abc-123' })
    })
    it('reads an agentId trailer from text content blocks', () => {
      expect(post('Agent', [{ type: 'text', text: 'ok' }, { type: 'text', text: 'agentId: a1b2' }])).toMatchObject({ launchedAgentId: 'a1b2' })
    })
    it('reads only a trailer at the start of a line, and takes the last one (T2)', () => {
      expect(post('Agent', 'The helper said agentId: fake-1 in passing.\nagentId: real-2')).toMatchObject({ launchedAgentId: 'real-2' })
      expect(post('Agent', 'agentId: first\nmore text\nagentId: last')).toMatchObject({ launchedAgentId: 'last' })
      expect(post('Agent', 'mentions agentId: nope mid-line')).not.toHaveProperty('launchedAgentId')
    })
    it('ignores agentId in a non-Agent tool response', () => {
      expect(post('Bash', { agentId: 'x' })).not.toHaveProperty('launchedAgentId')
      expect(post('Read', 'agentId: x')).not.toHaveProperty('launchedAgentId')
    })
  })

  describe('PostToolUseFailure', () => {
    const fail = (extra: Record<string, unknown>) => parseHookEvent('PostToolUseFailure', { session_id: 's', tool_name: 'Bash', tool_use_id: 'u', ...extra }, 1)
    const ended = { kind: 'tool-end', at: 1, sessionId: 's', toolUseId: 'u', tool: 'Bash', ok: false }

    it('ends the call as failed, keeping only the first line of the error', () => {
      expect(fail({ tool_input: { command: 'x' }, error: 'Exit code 1\nboom', duration_ms: 4187 })).toEqual({ ...ended, error: 'Exit code 1', durationMs: 4187, end: 'whole', command: 'x' })
      expect(fail({ error: 'Exit code 2\r\nsecret' })).toEqual({ ...ended, error: 'Exit code 2' })
      expect(fail({ error: 'Exit code 3\rprivate' })).toEqual({ ...ended, error: 'Exit code 3' })
    })

    it('PostToolUse ends it as succeeded', () => {
      expect(parseHookEvent('PostToolUse', { session_id: 's', tool_name: 'Bash', tool_use_id: 'u' }, 1)).toEqual({ ...ended, ok: true })
    })

    it('says of a check that it never began to test, in a word of its own and nothing of the output, and not of one that printed numbers', () => {
      const never = (command: string, error: string) => (fail({ tool_input: { command }, error }) as { neverBegan?: string }).neverBegan
      expect(never('pytest', 'Exit code 127\n(eval):1: command not found: pytest')).toBe('command')
      expect(never('npm run test:gone', 'Exit code 1\nnpm error Missing script: "test:gone"')).toBe('script')
      expect(never('./scripts/test.sh', 'Exit code 126\npermission denied')).toBe('command')
      expect(never('npm test', 'Exit code 127\n      Tests  1 failed (1)\nsh: foo: command not found')).toBeUndefined()
      expect(never('git status', 'Exit code 127')).toBeUndefined()
      expect(fail({ tool_input: { command: 'timeout 5 npm test' }, error: 'Exit code 124' })).toMatchObject({ end: 'cut-off' })
      // A word of a newer version speaks against the run all the same.
      // Not told is written down too: a log without it is one of an older version, and nobody waits for more of it.
      for (const tool_response of ['text', { stdout: 'x', interrupted: false, returnCodeInterpretation: 'No matches found' }]) expect(parseHookEvent('PostToolUse', { session_id: 's', tool_name: 'Bash', tool_use_id: 'u', tool_input: { command: 'ls' }, tool_response }, 1)).toMatchObject({ end: 'unsaid' })
      expect(tdEventSchema.parse({ ...ended, end: 'new-word' })).toEqual(ended)
      expect(tdEventSchema.parse({ ...ended, neverBegan: 'new-word' })).toEqual({ ...ended, neverBegan: 'start' })
    })

    it('an interrupted call still ends', () => {
      expect(fail({ error: 'Interrupted', is_interrupt: true })).toEqual({ ...ended, error: 'Interrupted' })
    })

    it('gives no error field for an empty first line', () => {
      expect(fail({ error: '' })).toStrictEqual(ended)
      expect(fail({ error: '\nprivate output' })).toStrictEqual(ended)
    })

    it('cuts the line to 300 characters by code point', () => {
      expect(fail({ error: '😀'.repeat(301) })).toMatchObject({ error: '😀'.repeat(300) })
    })

    it('ends the call even when error or duration_ms is missing or not what the docs say', () => {
      expect(fail({})).toStrictEqual(ended)
      expect(fail({ error: { message: 'x' }, duration_ms: 'slow' })).toStrictEqual(ended)
    })

    it('carries the helper it came from', () => {
      expect(fail({ agent_id: 'a', agent_type: 'Explore' })).toEqual({ ...ended, agentId: 'a', agentType: 'Explore' })
    })

    it('reads back from disk, and a v1.1 tool-end without ok still loads', () => {
      const failed = { ...ended, error: 'Exit code 1' }
      expect(tdEventSchema.parse(failed)).toEqual(failed)
      const old = { kind: 'tool-end', at: 1, sessionId: 's', toolUseId: 'u', tool: 'Bash' }
      expect(tdEventSchema.parse(old)).toStrictEqual(old)
    })
  })
})

describe("Claude's memory made shorter (PreCompact, PostCompact)", () => {
  // As Claude Code 2.1.358 sends them; the words are made up.
  const body = { session_id: 's', transcript_path: '/x/s.jsonl', cwd: '/x', prompt_id: 'p', hook_event_name: 'PreCompact', trigger: 'manual', custom_instructions: null }

  it('is told before and after, and by whom', () => {
    expect(parseHookEvent('PreCompact', body, 1)).toEqual({ kind: 'memory-shortening', at: 1, sessionId: 's', by: 'manual' })
    expect(parseHookEvent('PostCompact', { ...body, trigger: 'auto' }, 2)).toEqual({ kind: 'memory-shortened', at: 2, sessionId: 's', by: 'auto' })
  })

  it('a word that is not known costs only itself', () => {
    expect(parseHookEvent('PreCompact', { ...body, trigger: 7 }, 1)).toEqual({ kind: 'memory-shortening', at: 1, sessionId: 's' })
    expect(tdEventSchema.parse({ kind: 'memory-shortened', at: 1, sessionId: 's', by: 'idle' })).toEqual({ kind: 'memory-shortened', at: 1, sessionId: 's' })
  })

  it("has nothing of the summary: that is Claude's whole conversation in short", () => {
    expect(JSON.stringify(parseHookEvent('PostCompact', { ...body, compact_summary: 'the secret plan' }, 1))).not.toContain('secret')
    // Claude Code's own helper that writes it, which has no type, hands the same words over just before.
    const helper = parseHookEvent('SubagentStop', { session_id: 's', agent_id: 'a1', agent_type: '', last_assistant_message: '<summary>the secret plan</summary>' }, 1)
    expect(helper).toEqual({ kind: 'helper-stop', at: 1, sessionId: 's', agentId: 'a1', agentType: '' })
    expect(parseHookEvent('SubagentStop', { session_id: 's', agent_id: 'a1', agent_type: 'Explore', last_assistant_message: 'Found it' }, 1)).toMatchObject({ lastMessage: 'Found it' })
  })

  it("of a helper's memory nothing is told", () => {
    for (const name of ['PreCompact', 'PostCompact']) expect(parseHookEvent(name, { ...body, agent_id: 'a1', agent_type: 'Explore' }, 1)).toBeNull()
  })
})
