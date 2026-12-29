import { describe, expect, it } from 'vitest'
import { MAX_WHY_CHARS } from '@shared/questions'
import { ALLOWED, questionWorld, settled, ticket } from './questionWorld'

describe('a question that Claude Code holds open', () => {
  it('can be answered once the log has it, whichever of the two hooks comes first', async () => {
    const w = questionWorld()
    const c = w.call('Bash', { command: 'ls' })
    const first = w.posts(c)
    await settled()
    expect(w.held()).toEqual([])
    w.logs(c)
    expect(w.held()).toEqual([{ id: expect.any(String) as string, question: expect.stringMatching(/^c1@\d+$/) as string, json: '{"command":"ls"}' }])
    expect(first.waits()).toBe(true)

    const later = w.ask('Edit', { file_path: '/a' }, { id: 'T2' })
    expect(w.held('T2')).toEqual([])
    await settled()
    expect([w.held('T2').length, later.waits()]).toEqual([1, true])
    expect(w.told.map(([id, held]) => [id, held.length])).toEqual([['T1', 1], ['T2', 1]])
  })

  it('has an id of its own, also beside one that is the same word for word', async () => {
    const w = questionWorld()
    const [a, b] = [w.call('Bash', { command: 'ls' }), w.call('Bash', { command: 'ls' })]
    for (const c of [a, b]) w.logs(c)
    const asked = [w.posts(a), w.posts(b)]
    await settled()
    const ids = w.held().map((h) => h.id)
    expect(new Set(ids).size).toBe(2)
    expect(new Set(w.held().map((h) => h.question)).size).toBe(2)
    expect(w.desk.allowOnce('T1', ids[0]!)).toEqual({ ok: true })
    expect(asked.filter((x) => x.answers.length > 0)).toHaveLength(1)
    expect(w.held().map((h) => h.id)).toEqual([ids[1]])
  })

  it("stays open and can be answered when Claude's memory is made shorter meanwhile", async () => {
    const w = questionWorld()
    const asked = w.ask('Bash', { command: 'ls' })
    await settled()
    const before = w.held()
    for (const kind of ['memory-shortening', 'memory-shortened'] as const) w.event({ kind, by: 'auto' })
    expect([w.held(), asked.waits()]).toEqual([before, true])
    expect(w.desk.allowOnce('T1', before[0]!.id)).toEqual({ ok: true })
    expect(asked.answers).toEqual([ALLOWED])
  })

  it('is told apart from the others beside it by its tool and its whole input, whatever comes first', async () => {
    const w = questionWorld()
    const long = 'x'.repeat(3000)
    const calls = [w.call('Bash', { command: `${long}a` }), w.call('Bash', { command: `${long}b` }), w.call('Edit', { command: `${long}a` })]
    for (const c of calls.toReversed()) w.posts(c)
    for (const c of calls) w.logs(c)
    await settled()
    expect(w.held().map((h) => [h.question.split('@')[0], h.json]).toSorted()).toEqual(calls.map((c) => [c.callId, JSON.stringify(c.input)]))
  })

  it('is given to the window whole, and without what Claude Code suggests to save', async () => {
    const w = questionWorld()
    const text = `echo "${'x'.repeat(5000)}"\u202E \n end`
    w.ask('Bash', { command: text, dangerouslyDisableSandbox: true })
    await settled()
    expect(JSON.parse(w.held()[0]!.json!)).toEqual({ command: text, dangerouslyDisableSandbox: true })
    expect(JSON.stringify(w.told)).not.toContain('addRules')
  })

  const SUMMARY = 'mcp__plugin_tallyho_tallyho__update_summary'
  it.each([
    ['of the main Claude', {}],
    ['of a helper', { agent_id: 'a1' }]
  ])('`update_summary` of the app %s is allowed at once, and nothing waits', async (_name, over) => {
    const w = questionWorld()
    const c = w.call(SUMMARY, { what: 'x' })
    const asked = w.posts(c, over)
    expect(asked.answers).toEqual([ALLOWED])
    w.logs(c)
    await settled()
    expect([w.held(), w.told, w.logged, asked.answers]).toEqual([[], [], [], [ALLOWED]])
  })

  it.each([
    `${SUMMARY}_all`,
    `x${SUMMARY}`,
    'update_summary',
    'mcp__tallyho__update_summary',
    'mcp__plugin_other_tallyho__update_summary',
    'mcp__plugin_tallyho_tallyho__code',
    'mcp__plugin_tallyho_tallyho__add_to_inbox'
  ])('%s waits for the user as any other', async (tool) => {
    const w = questionWorld()
    const asked = w.ask(tool, {})
    await settled()
    expect(asked.waits()).toBe(true)
  })

  it.each<[string, Record<string, unknown> | string | null]>([
    ['of a plan', { tool_name: 'ExitPlanMode', tool_input: { plan: 'x' } }],
    ['of Claude itself', { tool_name: 'AskUserQuestion' }],
    ['of a helper', { agent_id: 'a1' }],
    ['of a helper with an odd id', { agent_id: 7 }],
    ['without a tool', { tool_name: '' }],
    ['without an input', { tool_input: 'ls' }],
    ['with a list as its input', { tool_input: ['ls'] }],
    ['without a session', { session_id: 5 }],
    ['that is no object', 'x'],
    ['that is nothing', null]
  ])('a request %s is let go at once', async (_name, body) => {
    const w = questionWorld()
    const c = w.call()
    w.logs(c)
    const asked = w.posts(c, body)
    expect(asked.answers).toEqual(['{}'])
    await settled()
    expect(w.held()).toEqual([])
  })

  it.each([['done', ticket({ done: true })], ['merged into another', ticket({ mergedInto: 'T2' })], ['gone', undefined]])('one of a ticket that is %s is let go', async (_name, its) => {
    const w = questionWorld({ ticket: async () => its })
    const asked = w.ask()
    await settled()
    expect([asked.answers, w.held(), w.told]).toEqual([['{}'], [], []])
  })

  it('one whose ticket cannot be read is let go, and it is told', async () => {
    const w = questionWorld({ ticket: () => Promise.reject(new Error('broken')) })
    const asked = w.ask()
    await settled()
    expect([asked.answers, w.errors.length]).toEqual([['{}'], 1])
  })

  it('one that never comes into the log is let go after a while, and matches no later one', async () => {
    const w = questionWorld({ matchMs: 20 })
    const lost = w.posts(w.call('Bash', { command: 'ls' }))
    await settled(40)
    expect(lost.answers).toEqual(['{}'])
    w.ask('Bash', { command: 'ls' })
    await settled()
    expect(w.held()).toHaveLength(1)
  })
})

describe('what ends the wait', () => {
  const world = async () => {
    const w = questionWorld()
    w.desk.onRunning(['T1'])
    const asked = w.ask()
    await settled()
    expect(asked.waits()).toBe(true)
    return { ...w, asked, id: w.idOf(asked)! }
  }
  type World = Awaited<ReturnType<typeof world>>

  it.each<[string, (w: World) => void]>([
    ['the end of its call', (w) => w.event({ kind: 'tool-end', tool: 'Bash', toolUseId: w.asked.callId, ok: true })],
    ['the next call of the main Claude', (w) => void w.call('Read')],
    ['the end of the turn', (w) => w.event({ kind: 'turn-stop', backgroundTasks: [] })],
    ['Esc', (w) => w.event({ kind: 'interrupt' })],
    ['an API error', (w) => w.event({ kind: 'turn-failed' })],
    ['/clear', (w) => w.event({ kind: 'session-end', reason: 'clear' })],
    ['the end of the process', (w) => w.desk.onRunning([])],
    ['a key of the user in that terminal', (w) => w.desk.onTyped('T1')]
  ])('is %s: nothing is decided, and a click after it does nothing', async (_name, end) => {
    const w = await world()
    end(w)
    expect(w.asked.answers).toEqual(['{}'])
    expect(w.told.at(-1)).toEqual(['T1', []])
    expect(w.desk.allowOnce('T1', w.id).ok).toBe(false)
    expect(w.desk.sayNo('T1', w.id, '').ok).toBe(false)
    expect([w.asked.answers, w.logged]).toEqual([['{}'], []])
  })

  it('is Claude Code that closes the request', async () => {
    const w = await world()
    w.asked.close()
    expect([w.held(), w.desk.allowOnce('T1', w.id).ok, w.asked.answers, w.logged]).toEqual([[], false, [], []])
  })

  it.each<[string, (w: World) => void]>([
    ['a message of the user', (w) => w.event({ kind: 'prompt', text: 'and this', fromHelper: false })],
    ['what a helper does', (w) => void w.call('Read', {}, { helper: 'h1' })],
    ['a reminder', (w) => w.event({ kind: 'notification', notificationType: 'permission_prompt' })],
    ['a key in another terminal', (w) => w.desk.onTyped('T2')],
    ['the end of another process', (w) => (w.desk.onRunning(['T1', 'T2']), w.desk.onRunning(['T1']))]
  ])('is not %s', async (_name, happens) => {
    const w = await world()
    happens(w)
    expect([w.asked.waits(), w.held().length]).toEqual([true, 1])
  })

  it('after a key none of them can be answered here any more, also one that the log told of only then', async () => {
    const w = questionWorld()
    const [a, b] = [w.call('Bash', { command: 'a' }), w.call('Bash', { command: 'b' })]
    w.logs(a)
    const asked = [w.posts(a), w.posts(b)]
    await settled()
    w.desk.onTyped('T1')
    w.logs(b)
    await settled()
    expect(asked.map((x) => x.answers)).toEqual([['{}'], ['{}']])
    expect(w.held()).toEqual([])
  })
})

describe('a call that runs although the user said No here', () => {
  const RAN = 'You said No to this call, but it ran all the same, as it was answered somewhere else first: Bash npm run migrate'
  const input = { command: 'npm run migrate' }
  const refused = async (o: { twice?: true } = {}) => {
    const w = questionWorld()
    const first = o.twice && w.call('Bash', input)
    const asked = w.ask('Bash', input)
    if (first) w.logs(first)
    await settled()
    expect(w.desk.sayNo('T1', w.idOf(asked)!, '').ok).toBe(true)
    return { ...w, ends: (over: Record<string, unknown> = {}) => w.event({ kind: 'tool-end', tool: 'Bash', toolUseId: asked.callId, ok: true, ...over }) }
  }

  it('is told once, when the log shows its end', async () => {
    const w = await refused()
    expect(w.ran).toEqual([])
    w.ends()
    w.ends()
    expect(w.ran).toEqual([['T1', RAN]])
  })

  it('also when the command itself ended with an error: then it ran too', async () => {
    const w = await refused()
    w.ends({ ok: false, end: 'whole', error: 'Exit code 1' })
    expect(w.ran).toHaveLength(1)
  })

  it.each<[string, (w: Awaited<ReturnType<typeof refused>>) => void]>([
    ['its end is that it was refused', (w) => w.ends({ ok: false, error: 'The user said No' })],
    ['another call runs, also the same command once more', (w) => { w.event({ kind: 'tool-start', tool: 'Bash', toolUseId: 'later', input }); w.event({ kind: 'tool-end', tool: 'Bash', toolUseId: 'later', ok: true }) }],
    ['a helper has a call of that id', (w) => w.ends({ agentId: 'h', agentType: 'Explore' })],
    ['the process is gone meanwhile', (w) => { w.desk.onRunning(['T1']); w.desk.onRunning([]); w.ends() }]
  ])('is not when %s', async (_name, happens) => {
    const w = await refused()
    happens(w)
    expect(w.ran).toEqual([])
  })

  it('is not when there were two that are the same word for word: nobody knows which one was refused', async () => {
    const w = await refused({ twice: true })
    w.ends()
    expect(w.ran).toEqual([])
  })

  it('names the call on one line, short, with a sign for what nobody would see', async () => {
    const w = questionWorld()
    const asked = w.ask('Bash', { command: `echo \u202Ea\nb ${'x'.repeat(300)}` })
    await settled()
    w.desk.sayNo('T1', w.idOf(asked)!, '')
    w.event({ kind: 'tool-end', tool: 'Bash', toolUseId: asked.callId, ok: true })
    expect(w.ran[0]![1]).toMatch(/first: Bash echo \u27E8U\+202E\u27E9a b x+\u2026$/)
    expect(w.ran[0]![1].length).toBeLessThan(200)
  })

  it('is not told of one that was allowed', async () => {
    const w = questionWorld()
    const asked = w.ask()
    await settled()
    w.desk.allowOnce('T1', w.idOf(asked)!)
    w.event({ kind: 'tool-end', tool: 'Bash', toolUseId: asked.callId, ok: true })
    expect(w.ran).toEqual([])
  })
})

describe('an answer', () => {
  it('of yes is the hook’s own form and nothing more: no input, no rule, no mode', async () => {
    const w = questionWorld()
    const asked = w.ask()
    await settled()
    const id = w.idOf(asked)!
    const { question } = w.held()[0]!
    expect(w.desk.allowOnce('T1', id)).toEqual({ ok: true })
    expect(asked.answers).toEqual([ALLOWED])
    expect(w.logged).toEqual([['T1', { kind: 'question-answered', at: expect.any(Number) as number, sessionId: expect.any(String) as string, question, said: 'yes' }]])
    expect(w.held()).toEqual([])
    // A second click, and all that comes later.
    expect(w.desk.allowOnce('T1', id).ok).toBe(false)
    w.desk.onTyped('T1')
    expect([asked.answers.length, w.logged.length]).toEqual([1, 1])
  })

  it('of no goes with the user’s words, cleaned, or says that there were none', async () => {
    const w = questionWorld()
    const says = async (why: string): Promise<{ behavior: string; message: string }> => {
      const asked = w.ask('Edit', { file_path: why })
      await settled()
      expect(w.desk.sayNo('T1', w.idOf(asked)!, why)).toEqual({ ok: true })
      return (JSON.parse(asked.answers[0]!) as { hookSpecificOutput: { decision: { behavior: string; message: string } } }).hookSpecificOutput.decision
    }
    expect(await says('Use the \u202Eother\x07 file.\r\nPlease.')).toEqual({ behavior: 'deny', message: 'The user said No to this call in the Tallyho app, and tells you:\nUse the other file.\nPlease.' })
    expect((await says(' \n ')).message).toMatch(/without a reason.*Ask what to do instead\.$/)
    expect((await says('w'.repeat(MAX_WHY_CHARS))).message.length).toBeGreaterThan(MAX_WHY_CHARS)
    expect(w.logged.every(([, e]) => e.kind === 'question-answered' && e.said === 'no')).toBe(true)
  })

  it('answers the one that was clicked, of several, in its own ticket alone', async () => {
    const w = questionWorld()
    const [a, b] = [w.call('Bash', { command: 'a' }), w.call('Bash', { command: 'b' })]
    for (const c of [a, b]) w.logs(c)
    const [first, second] = [w.posts(a), w.posts(b)]
    const other = w.ask('Bash', { command: 'a' }, { id: 'T2' })
    await settled()
    const id = w.idOf(second)!
    expect(w.desk.allowOnce('T2', id).ok).toBe(false)
    expect(w.desk.allowOnce('T1', 'nothing').ok).toBe(false)
    expect(w.desk.allowOnce('T1', id).ok).toBe(true)
    expect([first.waits(), second.answers, other.waits()]).toEqual([true, [ALLOWED], true])
  })

  it('that Claude Code did not wait for any more is refused, and the log hears of none', async () => {
    const w = questionWorld()
    const c = w.call()
    w.logs(c)
    // The connection is gone, and nobody was told of it yet.
    w.desk.hold({ ticketId: 'T1', body: { session_id: 's', tool_name: c.tool, tool_input: c.input }, answer: () => false, onGone: () => undefined })
    await settled()
    expect(w.desk.allowOnce('T1', w.held()[0]!.id)).toEqual({ ok: false, reason: 'This question is no longer open here. Look in the terminal.' })
    expect([w.logged, w.held()]).toEqual([[], []])
  })

  it.each<[string, Record<string, unknown>]>([
    ['too many characters', { command: 'x'.repeat(40_000) }],
    ['too many lines', { command: '\n'.repeat(2001) }],
    ['lists too deep in each other', { command: JSON.parse(`${'['.repeat(60)}${']'.repeat(60)}`) as unknown }]
  ])('of yes is refused for a call with %s, which the window does not get either; No is not', async (_name, input) => {
    const w = questionWorld()
    const asked = w.ask('Bash', input)
    await settled()
    const id = w.idOf(asked)!
    expect(w.held()[0]).not.toHaveProperty('json')
    expect(w.desk.allowOnce('T1', id)).toEqual({ ok: false, reason: 'This call is too long to show all of it here, so it can be allowed in the terminal only.' })
    expect(asked.waits()).toBe(true)
    expect(w.desk.sayNo('T1', id, '').ok).toBe(true)
  })
})
