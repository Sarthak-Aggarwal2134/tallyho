import { describe, expect, it } from 'vitest'
import { parseHookEvent, type BackgroundTask, type TdEvent } from '@shared/events'
import { backgroundCommands, createFollower, deriveStatus, lastEventAt, lastUsedAt, openQuestions, processGone, turnStartedAt } from '@shared/status'
import { fixtureEvents, oneOfEachKind } from './fixture'
import { seeded } from './random'
import { deriveAgentTree } from '@shared/agents'
import { randomEvents } from './randomEvents'

const s = 'sess'
let at = 0
/** Helpers named "n…" are started by other helpers and have a type of their own. */
const typeOf = (helper: string): string => (helper.startsWith('n') ? 'Explore' : 'general-purpose')
const by = (agentId: string | undefined): { agentId?: string; agentType?: string } => (agentId === undefined ? {} : { agentId, agentType: typeOf(agentId) })
const ev = {
  launched: (): TdEvent => ({ kind: 'session-launched', at: ++at, sessionId: s, mode: 'new' }),
  prompt: (): TdEvent => ({ kind: 'prompt', at: ++at, sessionId: s, text: 'hi', fromHelper: false }),
  start: (agentId?: string, tool = 'Read', toolUseId = 't', input: Record<string, unknown> = {}): TdEvent => ({ kind: 'tool-start', at: ++at, sessionId: s, toolUseId, tool, input, ...by(agentId) }),
  end: (agentId?: string, tool = 'Read', toolUseId = 't'): TdEvent => ({ kind: 'tool-end', at: ++at, sessionId: s, toolUseId, tool, ...by(agentId) }),
  /** An `Agent` call that asks for the type of the helper it is to start. */
  launch: (helper: string, agentId?: string): TdEvent => ({ kind: 'tool-start', at: ++at, sessionId: s, toolUseId: `u-${helper}`, tool: 'Agent', input: { description: helper, subagent_type: typeOf(helper) }, ...by(agentId) }),
  launchEnd: (helper: string, agentId?: string): TdEvent => ({ kind: 'tool-end', at: ++at, sessionId: s, toolUseId: `u-${helper}`, tool: 'Agent', ok: true, launchedAgentId: helper, ...by(agentId) }),
  launchFail: (helper: string, agentId?: string): TdEvent => ({ kind: 'tool-end', at: ++at, sessionId: s, toolUseId: `u-${helper}`, tool: 'Agent', ok: false, ...by(agentId) }),
  perm: (agentId?: string, tool?: string, input?: Record<string, unknown>): TdEvent => ({ kind: 'permission-request', at: ++at, sessionId: s, ...(tool !== undefined && { tool }), ...(input !== undefined && { input }), ...(agentId !== undefined && { agentId }) }),
  notif: (type: string): TdEvent => ({ kind: 'notification', at: ++at, sessionId: s, notificationType: type }),
  stop: (tasks: BackgroundTask[] = []): TdEvent => ({ kind: 'turn-stop', at: ++at, sessionId: s, backgroundTasks: tasks }),
  helperStop: (id: string): TdEvent => ({ kind: 'helper-stop', at: ++at, sessionId: s, agentId: id, agentType: 'Explore' }),
  summary: (): TdEvent => ({ kind: 'summary-updated', at: ++at, sessionId: s }),
  sessionEnd: (reason?: string): TdEvent => ({ kind: 'session-end', at: ++at, sessionId: s, ...(reason !== undefined && { reason }) }),
  interrupt: (): TdEvent => ({ kind: 'interrupt', at: ++at, sessionId: s, source: 'user' }),
  /** "No" to a question of Main (measured with Claude Code 2.1.358). */
  refused: (): TdEvent => ({ kind: 'interrupt', at: ++at, sessionId: s, reason: 'permission_denied' }),
  failed: (): TdEvent => ({ kind: 'turn-failed', at: ++at, sessionId: s, error: 'rate_limit' }),
  elicitation: (): TdEvent => ({ kind: 'elicitation', at: ++at, sessionId: s, message: 'Pick one' }),
  cleared: (): TdEvent => ({ kind: 'session-launched', at: ++at, sessionId: 'new-sess', mode: 'clear' }),
  handBack: (): TdEvent => ({ kind: 'prompt', at: ++at, sessionId: s, text: '<agent-message from="b">', fromHelper: true }),
  resumed: (): TdEvent => ({ kind: 'session-launched', at: ++at, sessionId: s, mode: 'resume' })
}
const running = (id: string, type = 'subagent'): BackgroundTask => ({ id, type, status: 'running' })

describe('deriveStatus', () => {
  const cases: [string, TdEvent[], string][] = [
    ['no events', [], 'not-started'],
    ['session-launched', [ev.launched()], 'your-turn'],
    ['prompt', [ev.launched(), ev.prompt()], 'working'],
    ['tool-start', [ev.stop(), ev.start()], 'working'],
    ['tool-end', [ev.prompt(), ev.start(), ev.end()], 'working'],
    ['permission-request', [ev.prompt(), ev.perm()], 'needs-you'],
    ['permission_prompt notification', [ev.prompt(), ev.notif('permission_prompt')], 'needs-you'],
    ['other notification keeps status', [ev.prompt(), ev.notif('idle_prompt')], 'working'],
    ['needs-you cleared by tool-start', [ev.perm(), ev.start()], 'working'],
    ['needs-you cleared by tool-end', [ev.perm(), ev.end()], 'working'],
    ['needs-you kept by a prompt, which can be typed while the question waits', [ev.perm(), ev.prompt()], 'needs-you'],
    ['turn-stop with running task', [ev.prompt(), ev.stop([running('a')])], 'helpers-running'],
    ['turn-stop with finished task', [ev.prompt(), ev.stop([{ id: 'a', type: 'subagent', status: 'completed' }])], 'your-turn'],
    ['turn-stop with no tasks', [ev.prompt(), ev.stop()], 'your-turn'],
    ['helper-stop of last running helper', [ev.stop([running('a')]), ev.helperStop('a')], 'your-turn'],
    ['helper-stop leaving one running', [ev.stop([running('a'), running('b')]), ev.helperStop('a')], 'helpers-running'],
    ['helper-stop for unknown helper', [ev.stop([running('a')]), ev.helperStop('zzz')], 'helpers-running'],
    ['summary-updated keeps status', [ev.stop([running('a')]), ev.summary()], 'helpers-running'],
    ['session-end', [ev.prompt(), ev.sessionEnd()], 'ended'],
    // R18 events: Stop never fires after Esc or an API error, so these must end the turn themselves.
    ['interrupt ends the turn', [ev.prompt(), ev.start(), ev.interrupt()], 'your-turn'],
    ['interrupt clears running helpers', [ev.prompt(), ev.stop([running('a')]), ev.interrupt()], 'your-turn'],
    ['interrupt: a later helper-stop does not resurrect helpers', [ev.stop([running('a')]), ev.interrupt(), ev.helperStop('a')], 'your-turn'],
    ['turn-failed ends the turn', [ev.prompt(), ev.start(), ev.failed()], 'your-turn'],
    ['elicitation needs you', [ev.prompt(), ev.start(), ev.elicitation()], 'needs-you'],
    ['elicitation answered: work goes on', [ev.prompt(), ev.elicitation(), ev.start()], 'working'],
    // T2: a helper finishing must not hide a pending question.
    ['helper-stop of the last helper keeps needs-you', [ev.stop([running('a')]), ev.perm(), ev.helperStop('a')], 'needs-you'],
    ['helper-stop keeps your-turn after an interrupt', [ev.stop([running('a')]), ev.interrupt(), ev.helperStop('a')], 'your-turn'],
    // /clear and /resume end one conversation and go on in another, in the same process.
    ['session-end for /clear is not the end', [ev.prompt(), ev.stop(), ev.sessionEnd('clear')], 'your-turn'],
    ['session-end for /resume is not the end', [ev.prompt(), ev.stop(), ev.sessionEnd('resume')], 'your-turn'],
    ['session-end for an exit is the end', [ev.prompt(), ev.sessionEnd('prompt_input_exit')], 'ended'],
    ['session-launched after /clear', [ev.sessionEnd('clear'), ev.cleared()], 'your-turn']
  ]
  it.each(cases)('%s', (_n, events, expected) => {
    expect(deriveStatus(events)).toBe(expected)
  })

  it.each(Object.values(oneOfEachKind).map((e) => [e.kind, e] as const))('a lone %s event gives a status', (_kind, e) => {
    expect(['not-started', 'working', 'helpers-running', 'needs-you', 'your-turn', 'ended']).toContain(deriveStatus([e]))
  })

  it('helper activity keeps helpers-running; last helper-stop gives your-turn', () => {
    const seq = [ev.prompt(), ev.stop([running('a')]), ev.start('a'), ev.end('a')]
    expect(deriveStatus(seq)).toBe('helpers-running')
    expect(deriveStatus([...seq, ev.helperStop('a')])).toBe('your-turn')
  })

  it('helper permission request gives needs-you, then back to helpers-running', () => {
    const base = [ev.stop([running('a')]), ev.perm('a')]
    expect(deriveStatus(base)).toBe('needs-you')
    expect(deriveStatus([...base, ev.start('a')])).toBe('helpers-running')
  })

  it('a permission question that is answered and whose command then fails leaves needs-you', () => {
    const failed = parseHookEvent('PostToolUseFailure', { session_id: s, tool_name: 'Bash', tool_use_id: 't', error: 'Exit code 1' }, ++at)
    expect(failed).not.toBeNull()
    expect(deriveStatus([ev.prompt(), ev.start(), ev.perm(), failed!])).toBe('working')
  })

  it('fixture: helpers-running at the first Stop, ended overall', () => {
    const firstStop = fixtureEvents.findIndex((e) => e.kind === 'turn-stop')
    expect(deriveStatus(fixtureEvents.slice(0, firstStop + 1))).toBe('helpers-running')
    expect(deriveStatus(fixtureEvents)).toBe('ended')
  })
})

describe('when a session was used last', () => {
  it('is the last prompt of the user or the last work of Claude, and never what the app or an end has written', () => {
    const used: TdEvent[] = [ev.prompt(), { kind: 'turn-stop', at: 100, sessionId: s, backgroundTasks: [] }]
    const written: TdEvent[] = [
      { kind: 'session-end', at: 200, sessionId: s, reason: 'process-exit' },
      { kind: 'session-launched', at: 300, sessionId: s, mode: 'resume' },
      { kind: 'summary-updated', at: 400, sessionId: s } as TdEvent,
      { kind: 'prompt', at: 500, sessionId: s, text: 'x', fromHelper: true }
    ]
    expect([lastEventAt([...used, ...written]), lastUsedAt([...used, ...written])]).toEqual([500, 100])
    expect(lastUsedAt([...written, { kind: 'prompt', at: 600, sessionId: s, text: 'x', fromHelper: false }])).toBe(600)
    expect(lastUsedAt(written)).toBeUndefined()
  })
})

describe('background work after the turn', () => {
  it('a background shell command does not keep the ticket working after the turn', () => {
    const events: TdEvent[] = [ev.prompt(), { kind: 'turn-stop', at: 100, sessionId: s, backgroundTasks: [{ id: 'b1', type: 'shell', status: 'running', description: 'npm run dev' }] }]
    expect(deriveStatus(events)).toBe('your-turn')
  })

  it.each(['subagent', 'workflow', 'teammate', 'cloud session', 'MCP task'])('a running %s keeps the ticket at helpers running', (type) => {
    expect(deriveStatus([ev.prompt(), ev.stop([running('a', type)])])).toBe('helpers-running')
    expect(deriveStatus([ev.prompt(), ev.stop([running('a', type), running('b', 'shell')])])).toBe('helpers-running')
  })

  it.each(['shell', 'monitor', 'a type from a later version'])('a running %s does not', (type) => {
    expect(deriveStatus([ev.prompt(), ev.stop([running('a', type)])])).toBe('your-turn')
  })

  it('and it is known by its name, on one line and not too long', () => {
    const follower = createFollower()
    follower.take({ kind: 'turn-stop', at: 100, sessionId: s, backgroundTasks: [{ id: 'b1', type: 'shell', status: 'running', description: `npm run\u202e\n dev ${'x'.repeat(99)}` }, { id: 'b2', type: 'monitor', status: 'running' }] })
    expect(follower.now().runs).toEqual([`npm run dev ${'x'.repeat(47)}…`, ''])
    follower.take(ev.prompt())
    expect(follower.now().runs).toEqual([])
  })

  it('backgroundCommands counts the shell and monitor tasks still running at the last turn-stop', () => {
    const tasks = [running('a', 'shell'), running('b', 'monitor'), running('c'), running('d', 'a type from a later version'), { ...running('e', 'shell'), status: 'completed' }]
    const stopped = [ev.prompt(), ev.stop(tasks)]
    expect(backgroundCommands(stopped)).toBe(2)
    expect(backgroundCommands([...stopped, ev.start('c'), ev.perm('c')])).toBe(2)
    expect(backgroundCommands([...stopped, ev.prompt(), ev.stop()])).toBe(0)
    expect(backgroundCommands([])).toBe(0)
  })

  it('backgroundCommands: unknown once a new turn began, which can end without a Stop that tells', () => {
    const stopped = [ev.prompt(), ev.stop([running('a', 'shell')])]
    for (const over of [ev.interrupt(), ev.failed()]) expect(backgroundCommands([...stopped, ev.prompt(), ev.start(), over])).toBe(0)
  })

  it('backgroundCommands: they end with their process, and live on through /clear', () => {
    const stopped = [ev.prompt(), ev.stop([running('a', 'shell')])]
    expect(backgroundCommands([...stopped, ev.sessionEnd('process-exit')])).toBe(0)
    expect(backgroundCommands([...stopped, ev.resumed(), ev.prompt()])).toBe(0)
    expect(backgroundCommands([...stopped, ev.sessionEnd('clear'), ev.cleared()])).toBe(1)
  })
})

describe('"Needs you" while a question is on screen', () => {
  const hook = (name: string, extra: Record<string, unknown>): TdEvent => {
    const e = parseHookEvent(name, { session_id: s, ...extra }, ++at)
    if (!e) throw new Error(`no event for ${name}`)
    return e
  }
  const helper = (id: string) => ({ agent_id: id, agent_type: 'general-purpose' })

  it("stays while another helper's tool calls arrive", () => {
    const events = [
      hook('UserPromptSubmit', { prompt: 'go' }),
      hook('PreToolUse', { tool_name: 'Bash', tool_use_id: 'a1', ...helper('a') }),
      hook('PreToolUse', { tool_name: 'Read', tool_use_id: 'b1', ...helper('b') }),
      hook('PermissionRequest', { tool_name: 'Bash', ...helper('a') }),
      hook('PostToolUse', { tool_name: 'Read', tool_use_id: 'b1', ...helper('b') })
    ]
    expect(deriveStatus(events)).toBe('needs-you')
  })

  // Two helpers in the background; a asks to run its Bash call, beside a Read of its own.
  const asked = [ev.prompt(), ev.launch('a'), ev.launchEnd('a'), ev.launch('b'), ev.launchEnd('b'), ev.start('b'), ev.start('a', 'Bash', 'a1'), ev.start('a', 'Read', 'a2'), ev.perm('a', 'Bash')]
  it.each<[string, TdEvent[], string]>([
    ['the end of the call it is about clears it', [ev.end('a', 'Bash', 'a1')], 'working'],
    ["the end of the asker's other call does not", [ev.end('a', 'Read', 'a2')], 'needs-you'],
    ["the asker's next tool-start clears it", [ev.start('a', 'Read', 'a3')], 'working'],
    ["the asker's helper-stop clears it", [ev.helperStop('a')], 'working'],
    ["another helper's stop does not", [ev.helperStop('b')], 'needs-you'],
    ["Main's own calls do not", [ev.start(), ev.end()], 'needs-you'],
    ['a prompt does not', [ev.prompt()], 'needs-you'],
    ["another helper's hand-back does not", [ev.helperStop('b'), ev.handBack()], 'needs-you'],
    ['a turn that failed does not', [ev.failed()], 'needs-you'],
    ['a Stop that lists the asker does not', [ev.stop([running('a')])], 'needs-you'],
    ['a Stop that does not list it clears it', [ev.stop([running('b')])], 'helpers-running'],
    ['an interrupt does not: it ends the turn of Main only', [ev.interrupt()], 'needs-you'],
    ['nor does it when Main asks too', [ev.start(undefined, 'Bash', 'm1'), ev.perm(undefined, 'Bash'), ev.interrupt()], 'needs-you'],
    ['a session end clears it', [ev.sessionEnd()], 'ended'],
    ['/clear does not: the helper goes on', [ev.sessionEnd('clear'), ev.cleared()], 'needs-you'],
    ['a Resume after a quit clears it', [ev.resumed()], 'your-turn'],
    ['two askers: one answer is not enough', [ev.perm('b', 'Read'), ev.end('a', 'Bash', 'a1')], 'needs-you'],
    ['two askers: both answered', [ev.perm('b', 'Read'), ev.end('a', 'Bash', 'a1'), ev.end('b')], 'working'],
    ["a helper's and Main's: both count", [ev.start(undefined, 'Bash'), ev.perm(undefined, 'Bash'), ev.end('a', 'Bash', 'a1')], 'needs-you'],
    ["a permission_prompt notice about the open question changes nothing: another's call does not clear it", [ev.notif('permission_prompt'), ev.end('b')], 'needs-you'],
    ['a permission_prompt notice about the open question changes nothing: the answer clears both', [ev.notif('permission_prompt'), ev.end('a', 'Bash', 'a1')], 'working']
  ])("a helper's question: %s", (_name, more, expected) => {
    expect(deriveStatus([...asked, ...more])).toBe(expected)
  })

  it.each<[string, TdEvent[], string]>([
    ['the end of a Read started beside it does not clear it', [ev.end(undefined, 'Read', 'm2')], 'needs-you'],
    ['its own end does', [ev.end(undefined, 'Read', 'm2'), ev.end(undefined, 'WebFetch', 'm1')], 'working'],
    ['a message sent meanwhile does not', [ev.prompt()], 'needs-you'],
    ["nor does a helper's hand-back", [ev.handBack()], 'needs-you'],
    ['a turn that failed clears it', [ev.failed()], 'your-turn'],
    ['an interrupt clears it', [ev.interrupt()], 'your-turn'],
    ['a Stop clears it', [ev.stop()], 'your-turn'],
    ['/clear clears it', [ev.sessionEnd('clear'), ev.cleared()], 'your-turn']
  ])("Main's question about WebFetch: %s", (_name, more, expected) => {
    expect(deriveStatus([ev.prompt(), ev.start(undefined, 'WebFetch', 'm1'), ev.start(undefined, 'Read', 'm2'), ev.perm(undefined, 'WebFetch'), ...more])).toBe(expected)
  })

  describe('a message that is sent while the question waits answers nothing', () => {
    const plan = [ev.prompt(), ev.start(undefined, 'ExitPlanMode', 'p1'), ev.perm(undefined, 'ExitPlanMode'), ev.prompt()]
    it.each<[string, TdEvent[], string]>([
      ['nothing else happens', [], 'needs-you'],
      ['another message, and a reminder', [ev.prompt(), ev.notif('permission_prompt')], 'needs-you'],
      ['a helper works on', [ev.start('b'), ev.end('b')], 'needs-you'],
      ['it is answered', [ev.end(undefined, 'ExitPlanMode', 'p1')], 'working'],
      ['it is refused with words: nothing tells before the next call', [ev.start(undefined, 'Read', 'r')], 'working'],
      ['it is refused, and Claude only says something', [ev.stop()], 'your-turn'],
      ['Esc closes it', [ev.interrupt()], 'your-turn'],
      ['Esc closes it, and the message has its turn', [ev.interrupt(), ev.prompt()], 'working'],
      ['the turn fails', [ev.failed()], 'your-turn'],
      ['it is answered, and a second one comes', [ev.end(undefined, 'ExitPlanMode', 'p1'), ev.start(undefined, 'Bash', 'b1'), ev.perm(undefined, 'Bash')], 'needs-you'],
      ['the second one is answered too', [ev.end(undefined, 'ExitPlanMode', 'p1'), ev.start(undefined, 'Bash', 'b1'), ev.perm(undefined, 'Bash'), ev.prompt(), ev.end(undefined, 'Bash', 'b1')], 'working'],
      ['/clear', [ev.sessionEnd('clear'), ev.cleared(), ev.prompt()], 'working'],
      ['the process ends, and a Resume', [ev.sessionEnd('process-exit'), ev.resumed(), ev.prompt()], 'working']
    ])('%s', (_name, more, expected) => {
      expect(deriveStatus([...plan, ...more])).toBe(expected)
    })

    // Measured: UserPromptSubmit as it is typed, Interrupt at the No, then the Stop of the message's turn, and no other prompt.
    describe('"No", and the message has its turn at once', () => {
      it('Claude works on it until it stops, and the turn counts from the message', () => {
        expect(deriveStatus([...plan, ev.refused()])).toBe('working')
        expect(turnStartedAt([...plan, ev.refused()])).toBe(plan[3]!.at)
        expect(deriveStatus([...plan, ev.refused(), ev.start(undefined, 'Read', 'r')])).toBe('working')
      })

      it.each<[string, TdEvent[]]>([
        ['Claude stops', [ev.stop()]],
        ['Esc', [ev.interrupt()]],
        ['the turn fails', [ev.failed()]],
        ['another question is refused, with no message behind it', [ev.start(undefined, 'Bash', 'b1'), ev.perm(undefined, 'Bash'), ev.refused()]],
        ['/clear', [ev.sessionEnd('clear'), ev.cleared()]]
      ])('it is over when %s', (_name, more) => {
        expect(deriveStatus([...plan, ev.refused(), ...more])).toBe('your-turn')
      })

      it('also one that was typed while another call still ran, or a moment before the question: nothing is read before the calls are over', () => {
        const [first, call, ask, message] = [ev.prompt(), ev.start(undefined, 'Bash', 'b1'), ev.perm(undefined, 'Bash'), ev.prompt()]
        expect(deriveStatus([first, call, ev.start(undefined, 'WebFetch', 'w1'), ask, message, ev.end(undefined, 'WebFetch', 'w1'), ev.refused()])).toBe('working')
        expect(deriveStatus([first, message, call, ask, ev.refused()])).toBe('working')
        expect(deriveStatus([first, call, message, ask, ev.refused()])).toBe('working')
      })

      it('one that a hook of the user has stopped has no turn: once Claude Code says that it waits, it is yours', () => {
        const refused = [...plan, ev.refused()]
        expect(deriveStatus([...refused, ev.notif('idle_prompt')])).toBe('your-turn')
        expect(turnStartedAt([...refused, ev.notif('idle_prompt')])).toBeUndefined()
        // Only as long as nothing has shown that Claude works.
        expect(deriveStatus([...refused, ev.start(undefined, 'Read', 'r'), ev.notif('idle_prompt')])).toBe('working')
        expect(deriveStatus([...refused, ev.prompt(), ev.notif('idle_prompt')])).toBe('working')
      })

      it('without a message behind the question it is your turn', () => {
        const [prompt, call, ask] = plan as [TdEvent, TdEvent, TdEvent]
        expect(deriveStatus([prompt, call, ask, ev.refused()])).toBe('your-turn')
        expect(deriveStatus([prompt, call, ask, ev.handBack(), ev.refused()])).toBe('your-turn')
      })

      it('nor does one count that Claude has read by then: after a Yes, or in a turn before', () => {
        const second = [ev.start(undefined, 'Bash', 'b1'), ev.perm(undefined, 'Bash'), ev.refused()]
        expect(deriveStatus([...plan, ev.end(undefined, 'ExitPlanMode', 'p1'), ...second])).toBe('your-turn')
        expect(deriveStatus([...plan, ev.stop(), ev.prompt(), ...second])).toBe('your-turn')
        expect(deriveStatus([...plan, ev.sessionEnd('process-exit'), ev.resumed(), ev.prompt(), ...second])).toBe('your-turn')
      })
    })

    it('two questions at once: each needs its own answer', () => {
      const two = [ev.prompt(), ev.start(undefined, 'Bash', 'b1'), ev.start(undefined, 'Edit', 'e1'), ev.perm(undefined, 'Bash'), ev.perm(undefined, 'Edit'), ev.prompt()]
      expect(deriveStatus([...two, ev.end(undefined, 'Bash', 'b1')])).toBe('needs-you')
      expect(deriveStatus([...two, ev.end(undefined, 'Bash', 'b1'), ev.end(undefined, 'Edit', 'e1')])).toBe('working')
    })

    it('a question of an MCP server, or one that only a notice tells of, waits on too', () => {
      for (const ask of [ev.elicitation(), ev.notif('permission_prompt')]) {
        const asked = [ev.prompt(), ev.start(undefined, 'mcp__x__y', 'm1'), ask, ev.prompt()]
        expect(deriveStatus(asked), ask.kind).toBe('needs-you')
        expect(deriveStatus([...asked, ev.end(undefined, 'mcp__x__y', 'm1')]), ask.kind).toBe('working')
        expect(deriveStatus([...asked, ev.stop()]), ask.kind).toBe('your-turn')
      }
    })

    it('that of a helper Main waits for, until it is answered or the helper is gone', () => {
      const asked = [ev.prompt(), ev.launch('a'), ev.start('a', 'Bash', 'a1'), ev.perm('a', 'Bash'), ev.prompt()]
      expect(deriveStatus(asked)).toBe('needs-you')
      expect(deriveStatus([...asked, ev.end('a', 'Bash', 'a1')])).toBe('working')
      expect(deriveStatus([...asked, ev.start('a', 'Read', 'a2')])).toBe('working')
      expect(deriveStatus([...asked, ev.helperStop('a')])).toBe('working')
      expect(deriveStatus([...asked, ev.launchFail('a')])).toBe('working')
      for (const over of [ev.interrupt(), ev.failed(), ev.stop()]) expect(deriveStatus([...asked, over]), over.kind).toBe('your-turn')
    })
  })

  it('two questions of one asker are two questions: the first answer clears one', () => {
    const two = [ev.prompt(), ev.start('a', 'Bash', 'b1'), ev.start('a', 'Bash', 'b2'), ev.perm('a', 'Bash'), ev.perm('a', 'Bash')]
    expect(deriveStatus([...two, ev.end('a', 'Bash', 'b2')])).toBe('needs-you')
    expect(deriveStatus([...two, ev.end('a', 'Bash', 'b1')])).toBe('needs-you')
    expect(deriveStatus([...two, ev.end('a', 'Bash', 'b1'), ev.end('a', 'Bash', 'b2')])).toBe('working')
    expect(deriveStatus([...two, ev.start('a')])).toBe('working')
  })

  describe('parallel calls of one tool', () => {
    const rm = { command: 'rm -r build', description: 'Clean' }
    const ls = { command: 'ls' }

    it('the question stays with the call that asked, as the hooks tell it', () => {
      const bash = (name: string, id: string | undefined, input: Record<string, unknown>): TdEvent => hook(name, { tool_name: 'Bash', ...(id !== undefined && { tool_use_id: id }), tool_input: input })
      const events = [hook('UserPromptSubmit', { prompt: 'go' }), bash('PreToolUse', 'b1', rm), bash('PreToolUse', 'b2', ls), bash('PermissionRequest', undefined, rm)]
      expect(deriveStatus([...events, bash('PostToolUse', 'b2', ls)])).toBe('needs-you')
      expect(deriveStatus([...events, bash('PostToolUse', 'b1', rm)])).toBe('working')
      expect(deriveStatus([...events, bash('PostToolUse', 'b2', ls), bash('PostToolUse', 'b1', rm)])).toBe('working')
    })

    // b1 and b2 are the same command, b3 is another.
    const three = [ev.prompt(), ev.start('a', 'Bash', 'b1', rm), ev.start('a', 'Bash', 'b2', { ...rm }), ev.start('a', 'Bash', 'b3', ls)]
    const end = (id: string): TdEvent => ev.end('a', 'Bash', id)
    it.each<[string, TdEvent[], string]>([
      ['of equal calls the latest has the question', [ev.perm('a', 'Bash', rm), end('b3'), end('b1')], 'needs-you'],
      ['and its end clears it', [ev.perm('a', 'Bash', rm), end('b2')], 'working'],
      ['a second equal question is about the other one', [ev.perm('a', 'Bash', rm), ev.perm('a', 'Bash', rm), end('b2'), end('b3')], 'needs-you'],
      ['and both ends clear both', [ev.perm('a', 'Bash', rm), ev.perm('a', 'Bash', rm), end('b2'), end('b1')], 'working'],
      ['an equal call that has ended is not meant', [end('b2'), ev.perm('a', 'Bash', rm), end('b3')], 'needs-you'],
      ['no open call has the input: the latest open call of the tool', [ev.perm('a', 'Bash', { command: 'pwd' }), end('b2'), end('b1')], 'needs-you'],
      ['no open call has the input: its end clears it', [ev.perm('a', 'Bash', { command: 'pwd' }), end('b3')], 'working'],
      ['no input: the latest without a question', [ev.perm('a', 'Bash', ls), ev.perm('a', 'Bash'), end('b3'), end('b1')], 'needs-you'],
      ['no input: its end clears it', [ev.perm('a', 'Bash', ls), ev.perm('a', 'Bash'), end('b3'), end('b2')], 'working'],
      ['a second question about the same call stays with it', [ev.perm('a', 'Bash', ls), ev.perm('a', 'Bash', ls), end('b2'), end('b1')], 'needs-you'],
      ['and ends with it', [ev.perm('a', 'Bash', ls), ev.perm('a', 'Bash', ls), end('b3')], 'working']
    ])('%s', (_name, more, expected) => {
      expect(deriveStatus([...three, ...more])).toBe(expected)
    })
  })

  describe('a helper that is gone has no question', () => {
    // a runs in the foreground: its call has not ended, and no event says when the turn is aborted (Claude Code before 2.1.352).
    const foreground = [ev.prompt(), ev.launch('a'), ev.start('a', 'Bash', 'a1'), ev.perm('a', 'Bash')]
    const inside = [ev.prompt(), ev.launch('a'), ev.start('a'), ev.launch('n', 'a'), ev.start('n', 'Bash', 'n1'), ev.perm('n', 'Bash')]
    it.each<[string, TdEvent[], string]>([
      ['a turn that failed', [ev.failed()], 'your-turn'],
      ['an interrupt', [ev.interrupt()], 'your-turn'],
      // The prompt alone does not tell the abort from a message that is sent while the helper asks.
      ['after an abort without an event, the end of the next turn', [ev.prompt(), ev.stop()], 'your-turn']
    ])('%s clears the question of a helper that cannot outlive the turn', (_name, more, expected) => {
      expect(deriveStatus(foreground)).toBe('needs-you')
      expect(deriveStatus([...foreground, ...more])).toBe(expected)
      expect(deriveStatus([...inside, ...more])).toBe(expected)
    })

    // a runs in the background and waits for n.
    const nested = [ev.prompt(), ev.launch('a'), ev.launchEnd('a'), ev.launch('n', 'a'), ev.start('n', 'Bash', 'n1'), ev.perm('n', 'Bash')]
    it('but not that of a helper whose caller does', () => {
      for (const more of [ev.prompt(), ev.failed()]) expect(deriveStatus([...nested, more])).toBe('needs-you')
    })

    it('an interrupt ends it at once also when a skill ran earlier in the session', () => {
      expect(deriveStatus([ev.prompt(), ev.start(undefined, 'Skill', 's1'), ev.end(undefined, 'Skill', 's1'), ...foreground.slice(1), ev.interrupt()])).toBe('your-turn')
    })

    it("known limit: Main's helper started one of its own type, so a call for that type is still open after Esc", () => {
      const events = [ev.prompt(), ev.launch('a'), ev.start('a'), ev.launch('b', 'a'), ev.start('b', 'Bash', 'b1'), ev.perm('b', 'Bash'), ev.interrupt()]
      expect(deriveStatus(events)).toBe('needs-you')
      expect(deriveStatus([...events, ev.prompt(), ev.stop()])).toBe('your-turn')
    })

    it('its call failed, or its caller stopped, at any level', () => {
      expect(deriveStatus([...nested, ev.launchFail('n', 'a')])).toBe('working')
      expect(deriveStatus([...nested, ev.helperStop('a')])).toBe('working')
      const deeper = [...nested.slice(0, 4), ev.start('n'), { ...ev.launch('p', 'n'), input: { subagent_type: 'Plan' } } as TdEvent, { ...ev.start('p', 'Bash', 'p1'), agentType: 'Plan' } as TdEvent, ev.perm('p', 'Bash')]
      expect(deriveStatus(deeper)).toBe('needs-you')
      expect(deriveStatus([...deeper, ev.launchFail('n', 'a')])).toBe('working')
      expect(deriveStatus([...deeper, ev.helperStop('a')])).toBe('working')
    })

    it('a helper that Main continues later runs on its own, so its question outlives the turn', () => {
      const continued = [ev.prompt(), ev.launch('a'), ev.launchEnd('a'), ev.helperStop('a'), ev.stop(), ev.prompt(), ev.start('a', 'Bash', 'a2'), ev.perm('a', 'Bash')]
      for (const more of [ev.prompt(), ev.failed()]) expect(deriveStatus([...continued, more])).toBe('needs-you')
      expect(deriveStatus([...continued, ev.stop()])).toBe('your-turn')
    })

    it('a helper wrongly taken for gone keeps its open calls, so its next question is still about the right one', () => {
      // The call of a that failed was not n's: n goes on, and asks about n1.
      const wrong = [ev.prompt(), ev.launch('a'), ev.launchEnd('a'), ev.launch('n', 'a'), ev.start('n', 'Bash', 'n1', { command: 'rm' }), ev.start('n', 'Bash', 'n2', { command: 'ls' }), ev.launchFail('n', 'a'), ev.perm('n', 'Bash', { command: 'rm' })]
      expect(deriveStatus([...wrong, ev.end('n', 'Bash', 'n2')])).toBe('needs-you')
      expect(deriveStatus([...wrong, ev.end('n', 'Bash', 'n1')])).toBe('working')
    })

    describe('but which call a helper runs for is only a guess, and a guess never ends a question', () => {
      const bash = (h: string): TdEvent[] => [ev.start(h, 'Bash', `b-${h}`), ev.perm(h, 'Bash')]
      const background = (...helpers: string[]): TdEvent[] => helpers.flatMap((h) => [ev.launch(h), ev.launchEnd(h)])
      // Helpers named "n…" are all of one type; n is of the same type, but Main starts it.
      const one = [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.launch('n2', 'a')]
      const two = [ev.prompt(), ...background('a', 'c'), ev.launch('n1', 'a'), ev.launch('n2', 'c')]
      it.each<[string, TdEvent[]]>([
        ['the call of its sibling failed: the first asks', [...one, ev.start('n1'), ev.start('n2'), ...bash('n1'), ev.launchFail('n2', 'a')]],
        ['the call of its sibling failed: the second asks', [...one, ev.start('n1'), ev.start('n2'), ...bash('n2'), ev.launchFail('n1', 'a')]],
        ['the call of a sibling that never showed failed', [...one, ...bash('n1'), ev.launchFail('n2', 'a')]],
        ["the call of another caller's helper failed: the first asks", [...two, ev.start('n1'), ev.start('n2'), ...bash('n1'), ev.launchFail('n2', 'c')]],
        ["the call of another caller's helper failed: the second asks", [...two, ev.start('n1'), ev.start('n2'), ...bash('n2'), ev.launchFail('n1', 'a')]],
        ['another caller stopped', [...two, ev.start('n1'), ev.start('n2'), ...bash('n1'), ev.helperStop('c')]],
        ['another caller stopped, before its helper showed', [...two, ...bash('n1'), ev.helperStop('c')]],
        ["Main's turn ended, before the helper of its own call showed", [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.launch('n'), ...bash('n1'), ev.failed()]],
        ["Main started it, and the call of a helper's helper failed", [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.launch('n'), ...bash('n'), ev.launchFail('n1', 'a')]],
        ["a helper started it, and Main's call for one of its type failed", [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.launch('n'), ...bash('n1'), ev.launchFail('n')]],
        ['a Stop lists only another caller', [...two, ev.start('n1'), ev.start('n2'), ...bash('n1'), ev.stop([running('a')])]],
        ['a prompt, while Main has two calls of the type open', [ev.prompt(), ev.launch('n1'), ev.launch('n2'), ev.start('n2'), ...bash('n1'), ev.prompt()]],
        ['a Stop lists neither it nor its caller, but who called the caller is a guess', [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.start('n1'), ev.launch('b', 'n1'), ev.launchEnd('b', 'n1'), ...bash('b'), ev.stop([running('a')])]],
        ['the same when the call of that caller has failed since', [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.start('n1'), ev.launch('b', 'n1'), ev.launchEnd('b', 'n1'), ev.launchFail('n1', 'a'), ...bash('b'), ev.stop([running('a')])]],
        ['the same when an earlier Stop listed that caller, which does not tell who called it', [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.start('n1'), ev.launch('b', 'n1'), ev.launchEnd('b', 'n1'), ev.stop([running('a'), running('n1')]), ev.launchFail('n1', 'a'), ...bash('b'), ev.stop([running('a')])]],
        ['a prompt, while a helper in the background waits for one of its type', [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.launch('n'), ...bash('n1'), ev.prompt()]]
      ])('%s', (_name, events) => {
        expect(deriveStatus(events)).toBe('needs-you')
      })

      // Main's call for n is over with the turn, but n1's is not: a waits for it, and which of the two asks nobody knows.
      const beside = [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.launch('n'), ev.start('n')]
      it.each<[string, TdEvent]>([
        ['a turn that failed', ev.failed()],
        ['Esc', ev.interrupt()],
        ['a Stop that lists the caller', ev.stop([running('a')])]
      ])("the end of Main's turn by %s, while a helper in the background waits for one of its type", (_name, over) => {
        expect(deriveStatus([...beside, ...bash('n1'), over])).toBe('needs-you')
        // It ends with the other call, or with whoever waits for that one.
        expect(deriveStatus([...beside, ...bash('n1'), over, ev.launchFail('n1', 'a')])).not.toBe('needs-you')
        expect(deriveStatus([...beside, ...bash('n1'), over, ev.helperStop('a')])).toBe('your-turn')
      })

      it('two helpers and one call: one of them was started unseen, and nobody knows which', () => {
        const events = [ev.prompt(), ...background('a'), ev.launch('n1', 'a'), ev.start('n1'), ...bash('n2')]
        expect(deriveStatus([...events, ev.launchFail('n1', 'a')])).toBe('needs-you')
      })

      it('a helper from before a Resume was started by no call since', () => {
        const continued = [ev.prompt(), ...background('n'), ev.helperStop('n'), ev.stop(), ev.resumed(), ev.prompt()]
        for (const more of [ev.prompt(), ev.failed()]) expect(deriveStatus([...continued, ...bash('n'), more])).toBe('needs-you')
        // Also while a call for its type is open, which another helper runs for.
        expect(deriveStatus([...continued, ev.launch('n1'), ...bash('n'), ev.launchFail('n1')])).toBe('needs-you')
        expect(deriveStatus([...continued, ...bash('n'), ev.stop([running('n')])])).toBe('needs-you')
        expect(deriveStatus([...continued, ...bash('n'), ev.stop()])).toBe('your-turn')
      })

      it("another helper's hand-back clears no helper's question", () => {
        for (const events of [foreground, inside, nested]) expect(deriveStatus([...events, ev.handBack()])).toBe('needs-you')
      })

      it('it ends once every call it can run for is over', () => {
        const failed = [...one, ev.start('n1'), ev.start('n2'), ...bash('n1'), ev.launchFail('n1', 'a')]
        expect(deriveStatus(failed)).toBe('needs-you')
        expect(deriveStatus([...failed, ev.helperStop('n2'), ev.launchEnd('n2', 'a')])).toBe('working')
        expect(deriveStatus([...failed, ev.launchFail('n2', 'a')])).toBe('working')
        expect(deriveStatus([...failed, ev.helperStop('a')])).toBe('working')
        expect(deriveStatus([...failed, ev.stop()])).toBe('your-turn')
        // n1 asks after the call of n2 failed: the call that is left is its own, and its end names somebody else.
        const later = [...one, ev.start('n2'), ev.launchFail('n2', 'a'), ...bash('n')]
        expect(deriveStatus([...later, ev.launchEnd('n1', 'a')])).toBe('needs-you')
      })
    })

    it("its call failed, also when Main made it", () => {
      expect(deriveStatus([...foreground, ev.launchFail('a')])).toBe('working')
    })

    it('a helper in the background that asks before the end of its call has named it keeps its question', () => {
      expect(deriveStatus([...foreground, ev.launchEnd('a')])).toBe('needs-you')
      expect(deriveStatus([...foreground, ev.launchEnd('a'), ev.prompt()])).toBe('needs-you')
    })
  })

  it("the tool events of a hidden helper clear that helper's own question, and change nothing else", () => {
    const hidden = (name: string): TdEvent => hook(name, { tool_name: 'Read', tool_use_id: 'x', agent_id: 'internal', agent_type: '' })
    const ask = [ev.prompt(), ev.stop(), hidden('PreToolUse'), hidden('PermissionRequest')]
    expect(deriveStatus(ask)).toBe('needs-you')
    expect(deriveStatus([...ask, hidden('PostToolUse')])).toBe('your-turn')
    expect(deriveStatus([...ask, hidden('PreToolUse')])).toBe('your-turn')
    const beside = [ev.prompt(), ev.start('a', 'Bash', 'a1'), ev.perm('a', 'Bash'), hidden('PreToolUse'), hidden('PermissionRequest'), hidden('PostToolUse')]
    expect(deriveStatus(beside)).toBe('needs-you')
    expect(deriveStatus([...beside, ev.end('a', 'Bash', 'a1')])).toBe('working')
  })

  it('a question about no open call is cleared by any later tool event of its asker', () => {
    const lost = [ev.prompt(), ev.start('a', 'Read', 'a1'), ev.perm('a', 'Bash')]
    expect(deriveStatus([...lost, ev.end('b')])).toBe('needs-you')
    expect(deriveStatus([...lost, ev.end('a', 'Read', 'a1')])).toBe('working')
    expect(deriveStatus([...lost, ev.start('a')])).toBe('working')
  })

  it('a question of a helper that another helper started stays while a Stop lists its caller', () => {
    const nested = [ev.prompt(), ev.launch('a'), ev.launchEnd('a'), ev.launch('n', 'a'), ev.start('n', 'Bash', 'n1'), ev.perm('n', 'Bash')]
    expect(deriveStatus([...nested, ev.stop([running('a')])])).toBe('needs-you')
    expect(deriveStatus([...nested, ev.stop([running('a')]), ev.prompt(), ev.stop([running('b')])])).toBe('helpers-running')
    const background = [...nested, ev.launchEnd('n', 'a')]
    expect(deriveStatus([...background, ev.stop([running('a')])])).toBe('needs-you')
    expect(deriveStatus([...background, ev.stop()])).toBe('your-turn')
  })

  it("Main's question, also a stored one that names no asker, is not cleared by a helper", () => {
    expect(deriveStatus([ev.prompt(), ev.start(), ev.perm(), ev.start('b'), ev.end('b')])).toBe('needs-you')
    expect(deriveStatus([ev.prompt(), ev.start(), ev.perm(), ev.end('b'), ev.end()])).toBe('working')
  })

  it('a permission_prompt notice alone is cleared by any tool event', () => {
    expect(deriveStatus([ev.prompt(), ev.notif('permission_prompt'), ev.end('b')])).toBe('working')
    expect(deriveStatus([ev.prompt(), ev.notif('permission_prompt'), ev.start()])).toBe('working')
  })
})

describe('after the turn', () => {
  it.each<[string, TdEvent[], string]>([
    ['an interrupt', [ev.prompt(), ev.start(), ev.interrupt()], 'your-turn'],
    ['a turn-stop', [ev.prompt(), ev.start(), ev.stop()], 'your-turn'],
    ['a turn that failed', [ev.prompt(), ev.start(), ev.failed()], 'your-turn'],
    ['a turn-stop with a helper running', [ev.prompt(), ev.start(), ev.stop([running('a')])], 'helpers-running']
  ])('a late tool-end after %s does not start the work again', (_name, events, expected) => {
    expect(deriveStatus([...events, ev.end()])).toBe(expected)
    expect(deriveStatus([...events, ev.end('a')])).toBe(expected)
    expect(deriveStatus([...events, ev.end(), ev.start()])).toBe('working')
    expect(deriveStatus([...events, ev.end(), ev.prompt()])).toBe('working')
  })

  it('a helper that works on is a running helper, and its stop gives your turn back', () => {
    const events = [ev.prompt(), ev.stop([running('a')]), ev.interrupt(), ev.start('a')]
    expect(deriveStatus(events)).toBe('helpers-running')
    expect(deriveStatus([...events, ev.end('a'), ev.helperStop('a')])).toBe('your-turn')
  })

  describe.each([
    ['Esc', ev.interrupt],
    ['an API error', ev.failed]
  ])('after %s', (_name, over) => {
    /** The status after each event of `more`. */
    const statuses = (before: TdEvent[], more: TdEvent[]): string[] => more.map((_e, i) => deriveStatus([...before, ...more.slice(0, i + 1)]))
    const background = (...helpers: string[]): TdEvent[] => helpers.flatMap((h) => [ev.launch(h), ev.launchEnd(h)])

    it('every helper that works on counts, not only the first', () => {
      const two = [ev.prompt(), ...background('a', 'b'), over(), ev.start('a'), ev.start('b')]
      expect(statuses(two, [ev.helperStop('a'), ev.helperStop('b')])).toEqual(['helpers-running', 'your-turn'])
      const three = [ev.prompt(), ...background('a', 'b', 'c'), over(), ev.start('a'), ev.start('b'), ev.start('c')]
      expect(statuses(three, [ev.helperStop('b'), ev.end('a'), ev.helperStop('a'), ev.helperStop('c')])).toEqual(['helpers-running', 'helpers-running', 'helpers-running', 'your-turn'])
    })

    it('a helper started by another counts its caller, which waits for it', () => {
      const events = [ev.prompt(), ...background('a'), ev.launch('n', 'a'), ev.start('n'), over(), ev.start('n')]
      expect(statuses(events, [ev.helperStop('n'), ev.launchEnd('n', 'a'), ev.helperStop('a')])).toEqual(['helpers-running', 'helpers-running', 'your-turn'])
    })

    it('at any level', () => {
      const nested = (id: string): TdEvent => ({ ...ev.start(id), agentType: 'Plan' }) as TdEvent
      const planned = { ...ev.launch('p', 'n'), input: { subagent_type: 'Plan' } } as TdEvent
      const events = [ev.prompt(), ...background('a'), ev.launch('n', 'a'), ev.start('n'), planned, nested('p'), over(), nested('p')]
      expect(statuses(events, [ev.helperStop('p'), ev.helperStop('n'), ev.helperStop('a')])).toEqual(['helpers-running', 'helpers-running', 'your-turn'])
    })

    it('one started in the background does not count its caller, which does not wait', () => {
      const events = [ev.prompt(), ...background('a'), ev.launch('n', 'a'), ev.launchEnd('n', 'a'), over(), ev.start('n')]
      expect(statuses(events, [ev.helperStop('n')])).toEqual(['your-turn'])
    })

    it('no helper keeps the ticket working for good without a stop of its own: its call failed, or its caller stopped', () => {
      const events = [ev.prompt(), ...background('a'), ev.launch('n', 'a'), ev.start('n'), over(), ev.start('n')]
      expect(statuses(events, [ev.launchFail('n', 'a'), ev.helperStop('a')])).toEqual(['helpers-running', 'your-turn'])
      expect(statuses(events, [ev.helperStop('a')])).toEqual(['your-turn'])
    })
  })

  it('a helper cancelled by Esc is never counted as a caller, though it sends no stop', () => {
    // a runs in the foreground and has started a helper of the same type as n, which c started.
    const events = [ev.prompt(), ev.launch('c'), ev.launchEnd('c'), ev.launch('a'), ev.start('a'), ev.launch('n', 'c'), ev.launch('n2', 'a'), ev.start('n'), ev.interrupt(), ev.start('n')]
    // The same when n shows only after the Esc.
    const late = [...events.slice(0, 7), ev.interrupt(), ev.start('n')]
    for (const seen of [events, late]) {
      expect(deriveStatus(seen)).toBe('helpers-running')
      expect(deriveStatus([...seen, ev.helperStop('n')])).toBe('helpers-running')
      expect(deriveStatus([...seen, ev.helperStop('n'), ev.helperStop('c')])).toBe('your-turn')
    }
  })

  describe('two helpers that each wait for a helper of the same type', () => {
    // Both calls are open before either helper shows, so nothing says which is whose.
    const events = [ev.prompt(), ev.launch('a'), ev.launchEnd('a'), ev.launch('c'), ev.launchEnd('c'), ev.launch('n1', 'a'), ev.launch('n2', 'c'), ev.start('n1'), ev.start('n2'), ev.interrupt()]
    const cIsDone = [ev.helperStop('n2'), ev.launchEnd('n2', 'c'), ev.helperStop('c')]

    it('are both counted as callers, so the ticket is yours only when both have stopped', () => {
      const cStopped = [...events, ev.start('n1'), ev.start('n2'), ev.helperStop('c')]
      expect(deriveStatus(cStopped)).toBe('helpers-running')
      expect(deriveStatus([...cStopped, ev.helperStop('n1'), ev.helperStop('n2')])).toBe('helpers-running')
      expect(deriveStatus([...cStopped, ev.helperStop('n1'), ev.helperStop('n2'), ev.helperStop('a')])).toBe('your-turn')
    })

    it('also when the calls end one after the other', () => {
      const both = [...events, ev.start('n1'), ev.start('n2'), ...cIsDone]
      expect(deriveStatus(both)).toBe('helpers-running')
      expect(deriveStatus([...both, ev.helperStop('n1'), ev.launchEnd('n1', 'a')])).toBe('helpers-running')
      expect(deriveStatus([...both, ev.helperStop('n1'), ev.launchEnd('n1', 'a'), ev.helperStop('a')])).toBe('your-turn')
    })

    it('and when the end of a call names the other helper, the first is taken to run for the call that is left', () => {
      const one = [...events, ev.start('n1'), ...cIsDone, ev.helperStop('n1')]
      expect(deriveStatus(one)).toBe('helpers-running')
      expect(deriveStatus([...one, ev.launchEnd('n1', 'a'), ev.helperStop('a')])).toBe('your-turn')
    })
  })

  it('/clear forgets no helper: the ticket is yours again only after the last one the Stop listed', () => {
    const events = [ev.prompt(), ev.stop([running('a'), running('b')]), ev.sessionEnd('clear'), ev.cleared(), ev.start('a'), ev.helperStop('a')]
    expect(deriveStatus(events)).toBe('helpers-running')
    expect(deriveStatus([...events, ev.helperStop('b')])).toBe('your-turn')
  })

  it("a tool call by one of Claude Code's own hidden helpers changes neither the turn nor a question", () => {
    const hidden = (name: string): TdEvent => parseHookEvent(name, { session_id: s, tool_name: 'Read', tool_use_id: 'x', agent_id: 'internal', agent_type: '' }, ++at)!
    const calls = [hidden('PreToolUse'), hidden('PostToolUse')]
    expect(deriveStatus([ev.prompt(), ev.stop(), ...calls])).toBe('your-turn')
    expect(deriveStatus([ev.prompt(), ev.stop([running('a')]), ...calls, ev.helperStop('a')])).toBe('your-turn')
    expect(deriveStatus([ev.prompt(), ev.notif('permission_prompt'), ...calls])).toBe('needs-you')
    expect(deriveStatus([ev.prompt(), ev.elicitation(), ...calls])).toBe('needs-you')
  })
})

describe('turnStartedAt', () => {
  const at0 = (events: TdEvent[], i: number): number => events[i]!.at

  it('is the time of the prompt that began the turn, whatever Claude does in it, and none once the turn is over', () => {
    const turn = [ev.launched(), ev.prompt(), ev.start(), ev.end(), ev.start(undefined, 'Bash', 'b')]
    expect(turnStartedAt(turn)).toBe(at0(turn, 1))
    for (const over of [ev.stop(), ev.stop([running('dev', 'shell')]), ev.interrupt(), ev.failed(), ev.sessionEnd('clear'), ev.sessionEnd('process-exit'), ev.resumed(), ev.cleared()]) {
      expect(turnStartedAt([...turn, over]), over.kind).toBeUndefined()
    }
    expect(turnStartedAt([])).toBeUndefined()
    expect(turnStartedAt([ev.launched()])).toBeUndefined()
  })

  it('is the last prompt the person typed: also one that comes while the turn before seems to go on, as nothing told of its end', () => {
    const events = [ev.prompt(), ev.stop(), ev.prompt(), ev.start(), ev.prompt(), ev.start()]
    expect(turnStartedAt(events.slice(0, 4))).toBe(at0(events, 2))
    expect(turnStartedAt(events)).toBe(at0(events, 4))
  })

  it('goes on while only helpers run after the turn, until the last of them stops', () => {
    const events = [ev.prompt(), ev.launch('a'), ev.launchEnd('a'), ev.stop([running('a'), running('b')]), ev.start('a'), ev.helperStop('a'), ev.helperStop('b')]
    for (const n of [4, 5, 6]) expect(turnStartedAt(events.slice(0, n)), `${n} events`).toBe(at0(events, 0))
    expect(turnStartedAt(events)).toBeUndefined()
  })

  it.each<[string, () => TdEvent, () => TdEvent]>([
    ['a helper that works on after Esc', ev.interrupt, () => ev.start('a')],
    ['a helper that works on after an API error', ev.failed, () => ev.start('a')],
    ['a helper that the Stop did not list', ev.stop, () => ev.start('a')],
    ['a helper that asks', ev.interrupt, () => ev.perm('a', 'Bash')],
    ['a helper that only a later Stop lists', ev.interrupt, () => ev.stop([running('a')])],
    ['Main, without a prompt', ev.stop, () => ev.start()]
  ])('counts from its own first event for work that starts when nothing ran: %s', (_name, over, first) => {
    const events = [ev.prompt(), ev.launch('a'), ev.launchEnd('a'), over(), ev.summary(), first(), ev.start('a'), ev.end('a')]
    expect(turnStartedAt(events.slice(0, 5))).toBeUndefined()
    for (const n of [6, 7, 8]) expect(turnStartedAt(events.slice(0, n)), `${n} events`).toBe(at0(events, 5))
  })

  it("a helper's hand-back begins a turn only when nothing was running", () => {
    const events = [ev.prompt(), ev.stop([running('a'), running('b')]), ev.helperStop('a'), ev.handBack(), ev.start(), ev.stop([running('b')]), ev.helperStop('b'), ev.handBack(), ev.start(), ev.handBack()]
    for (const n of [4, 5, 6]) expect(turnStartedAt(events.slice(0, n)), `${n} events`).toBe(at0(events, 0))
    for (const n of [8, 9, 10]) expect(turnStartedAt(events.slice(0, n)), `${n} events`).toBe(at0(events, 7))
  })

  it('goes on while the turn waits for an answer; a question that belongs to no turn has no time', () => {
    const events = [ev.prompt(), ev.start(undefined, 'Bash', 'b'), ev.perm(undefined, 'Bash')]
    expect(deriveStatus(events)).toBe('needs-you')
    expect(turnStartedAt(events)).toBe(at0(events, 0))
    expect(turnStartedAt([ev.prompt(), ev.stop(), ev.notif('permission_prompt')])).toBeUndefined()
  })

  it('is that of the first event for work whose prompt is not in the log, and never one of a process that is gone', () => {
    const cut = [ev.start(), ev.end(), ev.start()]
    expect(turnStartedAt(cut)).toBe(at0(cut, 0))
    const events = [ev.prompt(), ev.start(), ev.resumed(), ev.start(), ev.end()]
    expect(turnStartedAt(events.slice(0, 3))).toBeUndefined()
    expect(turnStartedAt(events)).toBe(at0(events, 3))
  })

  it("one of Claude Code's own hidden helpers starts no turn", () => {
    const hidden = parseHookEvent('PreToolUse', { session_id: s, tool_name: 'Read', tool_use_id: 'x', agent_id: 'internal', agent_type: '' }, ++at)!
    expect(turnStartedAt([ev.prompt(), ev.stop(), hidden])).toBeUndefined()
  })
})

it('lastEventAt is the time of the newest event', () => {
  expect(lastEventAt([])).toBeUndefined()
  expect(lastEventAt([{ kind: 'prompt', at: 5, sessionId: s, text: 'go', fromHelper: false }, { kind: 'tool-start', at: 9, sessionId: s, toolUseId: 't', tool: 'Read', input: {}, agentId: 'a' }])).toBe(9)
})

describe('createFollower', () => {
  it('knows after each event what the whole log tells: the status, the start of the turn and the commands', () => {
    /** The last Stop tells of the commands, unless a turn or a process began or ended after it. */
    const commandsOf = (events: readonly TdEvent[]): number => {
      const last = events.findLast((e) => e.kind === 'turn-stop' || e.kind === 'prompt' || processGone(e))
      return last?.kind === 'turn-stop' ? last.backgroundTasks.filter((t) => t.status === 'running' && ['shell', 'monitor'].includes(t.type)).length : 0
    }
    const seen = { mainAsks: 0, helperAsks: 0, helpers: 0, commands: 0, started: 0 }
    for (let seed = 1; seed <= 200; seed++) {
      const next = randomEvents(seeded(seed))
      const follower = createFollower()
      const events: TdEvent[] = []
      for (let at = 1; at <= 120; at++) {
        const e = next(at)
        events.push(e)
        follower.take(e)
        const { runs, ...its } = follower.now()
        const now = { ...its, commands: runs.length }
        expect(now, `seed ${seed}, ${at} events`).toEqual({ status: deriveStatus(events), startedAt: turnStartedAt(events), commands: commandsOf(events) })
        expect(backgroundCommands(events)).toBe(now.commands)
        if (e.kind === 'permission-request' && now.status === 'needs-you') seen[e.agentId === undefined ? 'mainAsks' : 'helperAsks']++
        if (now.status === 'helpers-running') seen.helpers++
        if (now.commands > 0) seen.commands++
        if (now.startedAt !== undefined) seen.started++
      }
    }
    for (const [what, times] of Object.entries(seen)) expect(times, what).toBeGreaterThan(100)
  })
})

describe("Claude's memory made shorter", () => {
  it('is no turn: wherever it comes, the status, the clock, the commands, the open questions and the helpers stay as they are', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const random = seeded(seed)
      const next = randomEvents(random)
      const [plain, among]: [TdEvent[], TdEvent[]] = [[], []]
      const follower = createFollower()
      for (let at = 1; at <= 80; at++) {
        const e = next(at)
        plain.push(e)
        among.push(e)
        follower.take(e)
        if (random() < 0.2) {
          const more: TdEvent = { kind: random() < 0.5 ? 'memory-shortening' : 'memory-shortened', at: at + 0.5, sessionId: 's', by: 'auto' }
          among.push(more)
          follower.take(more)
        }
        const { runs, ...its } = follower.now()
        expect({ ...its, commands: runs.length }, `seed ${seed}, ${at}`).toEqual({ status: deriveStatus(plain), startedAt: turnStartedAt(plain), commands: backgroundCommands(plain) })
        expect(follower.questions()).toEqual(openQuestions(plain))
      }
      // The first event says when the main session began.
      expect(deriveAgentTree(among)).toEqual(deriveAgentTree(plain))
    }
  })
})
