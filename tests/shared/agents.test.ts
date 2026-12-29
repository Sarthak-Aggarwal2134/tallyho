import { describe, expect, it } from 'vitest'
import { parseHookEvent, type TdEvent } from '@shared/events'
import { deriveAgentTree, describeActivity, lastMainEventAt, MAX_TIMELINE_WIDTH_PX, axisTicks, timelineBars, timelineLanes, timelineScale, toolTicks } from '@shared/agents'
import { OLD_TOOL_PREFIX } from '@shared/oldNames'
import { deriveStatus } from '@shared/status'
import { clip } from '@shared/text'
import { fixtureEvents } from './fixture'
import { cpuMs } from './cpuTime'

describe('deriveAgentTree', () => {
  it('fixture: main plus the Explore helper, no internal helper node', () => {
    const tree = deriveAgentTree(fixtureEvents)
    expect(tree).toHaveLength(2)
    expect(tree[0]).toMatchObject({ id: 'main', parentId: null })
    expect(tree[1]).toMatchObject({
      id: 'ab015aee2fa209979',
      parentId: 'main',
      agentType: 'Explore',
      description: 'List folder files',
      status: 'done'
    })
    expect(tree.find((n) => n.id === 'a7199a1169b01bab6')).toBeUndefined()
    // SubagentHandback is internal, so the helper's last real activity (its Bash call) stays.
    expect(tree[1]?.lastActivity).toMatch(/^Bash find /)
  })

  it('nests helpers under the agent that launched them and tracks files', () => {
    const long = 'x'.repeat(200)
    const evs: TdEvent[] = [
      { kind: 'tool-start', at: 1, sessionId: 's', toolUseId: 'u1', tool: 'Agent', input: { description: 'd', subagent_type: 'A' } },
      { kind: 'tool-end', at: 2, sessionId: 's', toolUseId: 'u1', tool: 'Agent', launchedAgentId: 'a' },
      { kind: 'tool-start', at: 3, sessionId: 's', toolUseId: 'u2', tool: 'Agent', input: { description: 'inner', subagent_type: 'B' }, agentId: 'a' },
      { kind: 'tool-end', at: 4, sessionId: 's', toolUseId: 'u2', tool: 'Agent', agentId: 'a', launchedAgentId: 'b' },
      { kind: 'tool-start', at: 5, sessionId: 's', toolUseId: 'u3', tool: 'Read', input: { file_path: '/f', other: 1 }, agentId: 'b' },
      { kind: 'tool-start', at: 6, sessionId: 's', toolUseId: 'u4', tool: 'Grep', input: { pattern: long, path: '/f' }, agentId: 'b' },
      { kind: 'helper-stop', at: 7, sessionId: 's', agentId: 'b', agentType: 'B', lastMessage: 'done' }
    ]
    const tree = deriveAgentTree(evs)
    const b = tree.find((n) => n.id === 'b')
    expect(b).toMatchObject({ parentId: 'a', status: 'done', endedAt: 7, lastMessage: 'done', filesTouched: ['/f', long] })
    expect(b?.lastActivity).toHaveLength(80)
    expect(tree.find((n) => n.id === 'a')?.status).toBe('running')
  })
})

describe('deriveAgentTree foreground and edge cases', () => {
  const agentStart = (at: number, id: string, type: string, description: string): TdEvent => ({
    kind: 'tool-start', at, sessionId: 's', toolUseId: id, tool: 'Agent', input: { description, subagent_type: type, prompt: 'p' }
  })
  const agentEnd = (at: number, id: string, launched?: string): TdEvent => {
    const e: TdEvent = { kind: 'tool-end', at, sessionId: 's', toolUseId: id, tool: 'Agent' }
    if (launched) e.launchedAgentId = launched
    return e
  }
  const hStart = (at: number, agentId: string, type: string): TdEvent => ({
    kind: 'tool-start', at, sessionId: 's', toolUseId: `h${at}`, tool: 'Read', input: { file_path: '/x' }, agentId, agentType: type, model: 'm'
  })

  it('foreground helper: events before the tool-end attach and helper-stop marks done (pre-pass)', () => {
    const evs: TdEvent[] = [
      agentStart(1, 'u1', 'Explore', 'look'),
      hStart(2, 'h1', 'Explore'),
      { kind: 'helper-stop', at: 3, sessionId: 's', agentId: 'h1', agentType: 'Explore' },
      agentEnd(4, 'u1', 'h1')
    ]
    const tree = deriveAgentTree(evs)
    expect(tree).toHaveLength(2)
    expect(tree[1]).toMatchObject({ id: 'h1', description: 'look', status: 'done', endedAt: 3, filesTouched: ['/x'], model: 'm' })
    expect(tree[1]?.lastActivity).toBe('Read /x')
  })

  it('provisionally matches an unlaunched helper to the oldest pending call by type (FIFO)', () => {
    const evs: TdEvent[] = [
      agentStart(1, 'u1', 'Explore', 'first'),
      agentStart(2, 'u2', 'Explore', 'second'),
      hStart(3, 'h1', 'Explore')
    ]
    const tree = deriveAgentTree(evs)
    expect(tree[1]).toMatchObject({ id: 'h1', description: 'first', status: 'running' })
  })

  it('tool-end corrects a wrong provisional match, and the helper it was wrong about stays, with its type as its title', () => {
    const evs: TdEvent[] = [
      agentStart(1, 'u1', 'Explore', 'first'),
      hStart(2, 'wrong', 'Explore'),
      agentEnd(3, 'u1', 'right')
    ]
    const tree = deriveAgentTree(evs)
    expect(tree.map((n) => [n.id, n.agentType, n.description])).toEqual([['main', 'main', 'Main session'], ['wrong', 'Explore', ''], ['right', 'Explore', 'first']])
  })

  const agentFail = (at: number, id: string): TdEvent => {
    const e = parseHookEvent('PostToolUseFailure', { session_id: 's', tool_name: 'Agent', tool_use_id: id, error: 'boom' }, at)
    if (!e) throw new Error('PostToolUseFailure was not parsed')
    return e
  }

  it('a failed Agent call is no longer pending, so the next helper is not matched to it', () => {
    const tree = deriveAgentTree([agentStart(1, 'u1', 'Explore', 'first'), agentFail(2, 'u1'), agentStart(3, 'u2', 'Explore', 'second'), hStart(4, 'h1', 'Explore')])
    expect(tree).toHaveLength(2)
    expect(tree[1]).toMatchObject({ id: 'h1', description: 'second', status: 'running' })
  })

  it('a helper that already showed stays on the map, done, when its Agent call fails', () => {
    const tree = deriveAgentTree([agentStart(1, 'u1', 'Explore', 'first'), hStart(2, 'h1', 'Explore'), agentFail(3, 'u1')])
    expect(tree[1]).toMatchObject({ id: 'h1', description: 'first', status: 'done', endedAt: 3, filesTouched: ['/x'] })
  })

  it('keeps the helper-stop time and message when the failure comes after it', () => {
    const tree = deriveAgentTree([
      agentStart(1, 'u1', 'Explore', 'first'),
      hStart(2, 'h1', 'Explore'),
      { kind: 'helper-stop', at: 3, sessionId: 's', agentId: 'h1', agentType: 'Explore', lastMessage: 'gave up' },
      agentFail(4, 'u1')
    ])
    expect(tree[1]).toMatchObject({ id: 'h1', status: 'done', endedAt: 3, lastMessage: 'gave up' })
  })

  it('an Agent call that failed before any helper showed leaves nothing behind', () => {
    expect(deriveAgentTree([agentStart(1, 'u1', 'Explore', 'x'), agentFail(2, 'u1')])).toHaveLength(1)
  })

  const hStop = (at: number, agentId: string): TdEvent => ({ kind: 'helper-stop', at, sessionId: 's', agentId, agentType: 'Explore' })
  const twoCalls = [agentStart(1, 'u1', 'Explore', 'first'), agentStart(2, 'u2', 'Explore', 'second')]
  const inOrder = [...twoCalls, hStart(3, 'h1', 'Explore'), hStart(4, 'h2', 'Explore')]
  const reversed = [...twoCalls, hStart(3, 'h2', 'Explore'), hStart(4, 'h1', 'Explore')]
  // u1 launched h1 and succeeds; u2 (h2's call) fails.
  it.each<[string, TdEvent[], number]>([
    ['the success after the failure', [...inOrder, agentFail(5, 'u2'), agentEnd(6, 'u1', 'h1')], 5],
    ['the success before the failure', [...inOrder, agentEnd(5, 'u1', 'h1'), agentFail(6, 'u2')], 6],
    ["the failed helper's own stop before the failure", [...inOrder, hStop(5, 'h2'), agentFail(6, 'u2'), agentEnd(7, 'u1', 'h1')], 5],
    ['the helpers showing in reverse order', [...reversed, agentFail(5, 'u2'), agentEnd(6, 'u1', 'h1')], 5]
  ])('a failed helper stays beside a parallel one of its type that succeeds: %s', (_name, events, endedAt) => {
    const tree = deriveAgentTree(events)
    expect(tree.map((n) => n.id).sort()).toEqual(['h1', 'h2', 'main'])
    expect(tree.find((n) => n.id === 'h1')).toMatchObject({ description: 'first', status: 'running' })
    expect(tree.find((n) => n.id === 'h2')).toMatchObject({ description: 'second', status: 'done', endedAt })
  })

  it('ignores helpers with an empty agentType and unmatched types', () => {
    const evs: TdEvent[] = [agentStart(1, 'u1', 'Explore', 'x'), hStart(2, 'internal', ''), hStart(3, 'other', 'Plan')]
    expect(deriveAgentTree(evs)).toHaveLength(1)
  })

  it('an Agent tool-end without a matching tool-start still makes a node', () => {
    const tree = deriveAgentTree([agentEnd(5, 'orphan', 'h')])
    expect(tree[1]).toMatchObject({ id: 'h', parentId: 'main', startedAt: 5 })
  })

  it('a duplicate launched id makes one node', () => {
    const tree = deriveAgentTree([agentStart(1, 'u1', 'A', 'd'), agentEnd(2, 'u1', 'h'), agentStart(3, 'u2', 'A', 'd'), agentEnd(4, 'u2', 'h')])
    expect(tree.filter((n) => n.id === 'h')).toHaveLength(1)
  })
})

describe('helpers', () => {
  const s = { sessionId: 's' }
  const agentStart = (at: number, use: string, description: string, type: string | null = 'general-purpose', agentId?: string): TdEvent => ({
    kind: 'tool-start', at, ...s, toolUseId: use, tool: 'Agent', input: { description, prompt: `do ${description}`, ...(type === null ? {} : { subagent_type: type }) }, ...(agentId ? { agentId, agentType: 'general-purpose' } : {})
  })
  const agentEnd = (at: number, use: string, launchedAgentId?: string): TdEvent => ({ kind: 'tool-end', at, ...s, toolUseId: use, tool: 'Agent', ok: true, ...(launchedAgentId ? { launchedAgentId } : {}) })
  const agentFail = (at: number, use: string): TdEvent => ({ kind: 'tool-end', at, ...s, toolUseId: use, tool: 'Agent', ok: false })
  const call = (at: number, agentId: string, input: Record<string, unknown> = { command: 'npm test' }): TdEvent => ({
    kind: 'tool-start', at, ...s, toolUseId: `c${at}`, tool: 'Bash', input, agentId, agentType: 'general-purpose'
  })
  const helperStop = (at: number, agentId: string): TdEvent => ({ kind: 'helper-stop', at, ...s, agentId, agentType: 'general-purpose' })
  const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, ...s, text: 'go', fromHelper: false })
  const turnStop = (at: number, ...ids: string[]): TdEvent => ({ kind: 'turn-stop', at, ...s, backgroundTasks: ids.map((id) => ({ id, type: 'subagent', status: 'running' })) })
  const helper = (events: TdEvent[], id: string) => deriveAgentTree(events).find((n) => n.id === id)
  const launched: TdEvent[] = [{ kind: 'session-launched', at: 0, ...s, mode: 'new' }, prompt(1), agentStart(2, 'u1', 'Survey'), agentEnd(3, 'u1', 'h1'), call(4, 'h1')]

  describe('closing and opening', () => {
    it('a helper of a process that is gone is not running', () => {
      const exited: TdEvent[] = [...launched, { kind: 'session-end', at: 10, ...s, reason: 'process-exit' }]
      const quitThenResumed: TdEvent[] = [...launched, { kind: 'session-launched', at: 50_000_000, ...s, mode: 'resume' }]
      expect.soft(helper(exited, 'h1')?.status).toBe('done')
      expect.soft(helper(quitThenResumed, 'h1')?.status).toBe('done')
    })

    it('ended when the process exited, or at its last sign of life when only a later launch or Stop tells', () => {
      expect(helper([...launched, { kind: 'session-end', at: 10, ...s, reason: 'process-exit' }], 'h1')?.endedAt).toBe(10)
      expect(helper([...launched, { kind: 'session-launched', at: 50_000_000, ...s, mode: 'resume' }], 'h1')?.endedAt).toBe(4)
      expect(helper([...launched, turnStop(50_000_000)], 'h1')?.endedAt).toBe(4)
    })

    it('/clear closes no helper', () => {
      const cleared: TdEvent[] = [...launched, { kind: 'session-end', at: 10, ...s, reason: 'clear' }, { kind: 'session-launched', at: 11, sessionId: 's2', mode: 'clear' }]
      expect(helper(cleared, 'h1')?.status).toBe('running')
    })

    it('a helper that a later Stop no longer lists is not running', () => {
      const events: TdEvent[] = [prompt(1), agentStart(2, 'u1', 'Survey'), agentEnd(3, 'u1', 'h1'), call(4, 'h1'), { kind: 'turn-stop', at: 100, ...s, backgroundTasks: [] }]
      expect(deriveStatus(events)).toBe('your-turn')
      expect(helper(events, 'h1')?.status).toBe('done')
    })

    it('a helper that the Stop still lists goes on', () => {
      expect(helper([...launched, turnStop(100, 'h1')], 'h1')?.status).toBe('running')
    })

    it('a helper started by a listed helper goes on, at any level, until its own stop or the first Stop that lists neither', () => {
      const nested = [...launched, agentStart(5, 'n1', 'Nested', 'general-purpose', 'h1'), call(6, 'n'), agentStart(7, 'p1', 'Deeper', 'general-purpose', 'n'), call(8, 'p')]
      const status = (events: TdEvent[]) => ['h1', 'n', 'p'].map((id) => helper(events, id)?.status)
      expect(status([...nested, turnStop(10, 'h1')])).toEqual(['running', 'running', 'running'])
      const twice = [...nested, turnStop(10, 'h1'), prompt(11), turnStop(12, 'h1')]
      expect(status(twice)).toEqual(['running', 'running', 'running'])
      expect(helper(twice, 'p')).toMatchObject({ description: 'Deeper', parentId: 'n' })
      expect(status([...twice, helperStop(13, 'p')])).toEqual(['running', 'running', 'done'])
      expect(status([...twice, prompt(13), turnStop(14)])).toEqual(['done', 'done', 'done'])
    })

    it('a loop of callers in damaged events ends', () => {
      const own = [prompt(1), agentStart(2, 'u1', 'Survey', 'general-purpose', 'h1'), { ...agentEnd(3, 'u1', 'h1'), agentId: 'h1' } as TdEvent]
      expect(helper([...own, turnStop(4)], 'h1')?.status).toBe('done')
      expect(deriveStatus([...own, turnStop(4)])).toBe('your-turn')
    })

    it('a helper that opens again counts its time from that call; its bar in the Timeline keeps the first start', () => {
      const night = 40_000_000
      const events = [...launched, helperStop(1_000, 'h1'), prompt(night), call(night + 5, 'h1'), call(night + 9, 'h1')]
      expect(helper(events, 'h1')).toMatchObject({ status: 'running', startedAt: 2, resumedAt: night + 5 })
      expect(helper(launched, 'h1')).not.toHaveProperty('resumedAt')
      const bar = timelineBars(deriveAgentTree(events), toolTicks(events), night + 100)[0]
      expect(bar).toMatchObject({ id: 'h1', start: 2, end: night + 100 })
    })

    it('a helper that works again after it stopped is running', () => {
      const events: TdEvent[] = [prompt(1), agentStart(2, 'u1', 'Survey'), agentEnd(3, 'u1', 'h1'), call(4, 'h1'), helperStop(1_000, 'h1'), call(60_000, 'h1'), call(120_000, 'h1')]
      expect(helper(events, 'h1')?.status).toBe('running')
      expect(helper(events, 'h1')).not.toHaveProperty('endedAt')
    })

    it('a call of its own opens a helper that a Stop closed; the late end of an old call does not', () => {
      const closed = [...launched, turnStop(100)]
      expect(helper([...closed, { kind: 'tool-end', at: 101, ...s, toolUseId: 'c4', tool: 'Bash', agentId: 'h1', agentType: 'general-purpose' }], 'h1')?.status).toBe('done')
      expect(helper([...closed, call(102, 'h1')], 'h1')?.status).toBe('running')
    })
  })

  describe('which call a helper runs for', () => {
    it('a running helper stays when its sibling finishes', () => {
      const events: TdEvent[] = [prompt(1), agentStart(2, 'u1', 'First job'), agentStart(3, 'u2', 'Second job'), call(4, 'h1'), call(5, 'h2'), helperStop(9, 'h1'), agentEnd(10, 'u1', 'h1')]
      expect(deriveAgentTree(events).map((n) => n.id)).toEqual(['main', 'h1', 'h2'])
      expect(helper(events, 'h2')?.description).toBe('Second job')
    })

    it('a new helper is not given the name and start time of an earlier call that never finished', () => {
      const day = 86_400_000
      const events: TdEvent[] = [prompt(1), agentStart(2, 'u1', 'Old job'), { kind: 'interrupt', at: 10, ...s }, prompt(day), agentStart(day + 1, 'u2', 'New job'), call(day + 2, 'h2')]
      expect(helper(events, 'h2')).toMatchObject({ description: 'New job', startedAt: day + 1 })
    })

    it.each<[string, TdEvent]>([
      ['a Stop', turnStop(10)],
      ['a turn that failed', { kind: 'turn-failed', at: 10, ...s }],
      ['the end of the session', { kind: 'session-end', at: 10, ...s }],
      ['a Resume', { kind: 'session-launched', at: 10, ...s, mode: 'resume' }]
    ])('a call left open is over after %s', (_name, over) => {
      expect(helper([prompt(1), agentStart(2, 'u1', 'Old job'), over, prompt(20), agentStart(21, 'u2', 'New job'), call(22, 'h2')], 'h2')?.description).toBe('New job')
    })

    it("a helper's own open call is over when that helper stops, not at Main's Stop while it is still listed", () => {
      const nested = [...launched, agentStart(5, 'n1', 'Nested', 'general-purpose', 'h1')]
      expect(helper([...nested, turnStop(6, 'h1'), call(7, 'h2')], 'h2')).toMatchObject({ description: 'Nested', parentId: 'h1' })
      for (const over of [helperStop(6, 'h1'), turnStop(6)]) {
        expect(helper([...nested, over, prompt(7), agentStart(8, 'u2', 'New job'), call(9, 'h2')], 'h2')).toMatchObject({ description: 'New job', parentId: 'main' })
      }
    })

    it('nor is the call of a helper whose caller is listed, at any level', () => {
      const deep = [...launched, agentStart(5, 'n1', 'Nested', 'general-purpose', 'h1'), call(6, 'n'), agentStart(7, 'p1', 'Deeper', 'general-purpose', 'n')]
      expect(helper([...deep, turnStop(8, 'h1'), call(9, 'p')], 'p')).toMatchObject({ description: 'Deeper', parentId: 'n' })
    })

    it('a foreground helper launched without a type shows while it runs', () => {
      expect(helper([prompt(1), agentStart(2, 'u1', 'Survey', null), call(3, 'h1')], 'h1')?.description).toBe('Survey')
    })

    it('a helper is never matched to a call it makes itself', () => {
      const events = [prompt(1), agentStart(2, 'u1', 'Outer'), agentEnd(3, 'u1', 'known'), agentStart(4, 'n1', 'Inner', 'general-purpose', 'h1')]
      expect(helper(events, 'h1')).toMatchObject({ description: '', agentType: 'general-purpose', parentId: 'main' })
    })

    const two = [prompt(1), agentStart(2, 'u1', 'First job'), agentStart(3, 'u2', 'Second job'), call(4, 'h1')]
    it('a failed call closes the helper it was matched to only as a guess: a later call of that helper opens it, for the next call', () => {
      const failed = [...two, agentFail(5, 'u1')]
      expect(helper(failed, 'h1')).toMatchObject({ description: 'First job', status: 'done', endedAt: 5 })
      const goesOn = helper([...failed, call(6, 'h1')], 'h1')
      expect(goesOn).toMatchObject({ description: 'Second job', prompt: 'do Second job', startedAt: 3, status: 'running' })
      expect(goesOn).not.toHaveProperty('endedAt')
    })

    it('the call it takes over leaves the failed one to the sibling that has been silent since', () => {
      const events = [...two, call(5, 'h2'), agentFail(6, 'u1'), call(7, 'h1')]
      expect(helper(events, 'h1')).toMatchObject({ description: 'Second job', status: 'running' })
      expect(helper(events, 'h2')).toMatchObject({ description: 'First job', status: 'done', endedAt: 6 })
      // The sibling works on too: neither runs for the failed call, and only one call is left for the two.
      const both = [...events, call(8, 'h2')]
      expect(helper(both, 'h1')).toMatchObject({ description: 'Second job', status: 'running' })
      expect(helper(both, 'h2')).toMatchObject({ description: '', agentType: 'general-purpose', status: 'running' })
    })

    it('without a free call its type is its title, until the end of a call names it', () => {
      const events = [prompt(1), agentStart(2, 'u1', 'First job'), call(3, 'h1'), call(4, 'h2')]
      expect(helper(events, 'h2')).toMatchObject({ description: '', agentType: 'general-purpose', status: 'running', startedAt: 4 })
      const named = [...events, agentEnd(5, 'u1', 'h2')]
      expect(helper(named, 'h2')?.description).toBe('First job')
      expect(helper(named, 'h1')).toMatchObject({ description: '', status: 'running' })
    })

    it('a call that ends without naming its helper takes no helper off the map', () => {
      expect(helper([prompt(1), agentStart(2, 'u1', 'Survey'), call(3, 'h1'), agentEnd(4, 'u1')], 'h1')?.description).toBe('Survey')
      expect(helper([prompt(1), agentStart(2, 'u1', 'Survey'), agentEnd(3, 'u1'), call(4, 'h1')], 'h1')?.status).toBe('running')
    })

    it('the tool calls of a helper without a title have their ticks', () => {
      expect(toolTicks([prompt(1), agentStart(2, 'u1', 'First job'), call(3, 'h1'), call(4, 'h2')]).get('h2')).toEqual([{ at: 4, tool: 'Bash' }])
    })
  })

  it("the helper's report from SubagentHandback is its last message", () => {
    const explore = deriveAgentTree(fixtureEvents)[1]
    expect(explore?.agentType).toBe('Explore')
    expect(explore?.lastMessage ?? '(none)').toContain('README.md')
  })

  describe('in every order of events', () => {
    type Step = (at: number) => TdEvent
    /** What can happen to call `n` and its helper, in the order it happens. */
    const lives = {
      succeeds: (n: number): Step[] => [(at) => agentStart(at, `u${n}`, `Job ${n}`), (at) => call(at, `h${n}`), (at) => agentEnd(at, `u${n}`, `h${n}`)],
      fails: (n: number): Step[] => [(at) => agentStart(at, `u${n}`, `Job ${n}`), (at) => call(at, `h${n}`), (at) => agentFail(at, `u${n}`)],
      'works on, then succeeds': (n: number): Step[] => [...lives.succeeds(n).slice(0, 2), (at) => call(at, `h${n}`), (at) => helperStop(at, `h${n}`), (at) => agentEnd(at, `u${n}`, `h${n}`)],
      'works on, then fails': (n: number): Step[] => [...lives.fails(n).slice(0, 2), (at) => call(at, `h${n}`), (at) => agentFail(at, `u${n}`)],
      'runs in the background': (n: number): Step[] => [(at) => agentStart(at, `u${n}`, `Job ${n}`), (at) => agentEnd(at, `u${n}`, `h${n}`), (at) => call(at, `h${n}`), (at) => helperStop(at, `h${n}`)],
      'fails before its helper shows': (n: number): Step[] => [(at) => agentStart(at, `u${n}`, `Job ${n}`), (at) => agentFail(at, `u${n}`)]
    }

    /** Checks the map after every event of every interleaving of the lives; gives the number of maps checked. */
    function check(steps: Step[][], events: TdEvent[] = []): number {
      let maps = 0
      if (events.length > 0) {
        maps = 1
        const helpers = deriveAgentTree(events).slice(1)
        const last = events[events.length - 1]!
        const order = events.map((e) => (e.kind === 'tool-end' && e.ok === false ? `${e.toolUseId} fails` : 'agentId' in e ? `${e.agentId} ${e.kind}` : 'toolUseId' in e ? `${e.toolUseId} ${e.kind}` : e.kind)).join(', ')
        const shown = new Set(helpers.map((n) => n.id))
        for (const e of events) if ('agentId' in e && e.agentId && !shown.has(e.agentId)) throw new Error(`${e.agentId} is missing: ${order}`)
        // One call, one helper: no title is on the map twice.
        const titles = helpers.map((n) => n.description).filter(Boolean)
        if (new Set(titles).size < titles.length) throw new Error(`a title is shown twice: ${order}`)
        if (last.kind === 'tool-start' && last.agentId && helpers.find((n) => n.id === last.agentId)?.status !== 'running') throw new Error(`${last.agentId} works but is not running: ${order}`)
        for (const e of events) {
          if (e.kind !== 'tool-end' || !e.launchedAgentId) continue
          const title = helpers.find((n) => n.id === e.launchedAgentId)?.description
          if (title !== `Job ${e.toolUseId.slice(1)}`) throw new Error(`${e.launchedAgentId} is called "${title}": ${order}`)
        }
      }
      steps.forEach(([next, ...rest], i) => {
        if (next) maps += check(steps.map((life, k) => (k === i ? rest : life)), [...events, next(events.length + 1)])
      })
      return maps
    }

    const names = Object.keys(lives) as Array<keyof typeof lives>
    it('two calls of one type: no helper is missing, and a call that ended gives its helper its title', () => {
      let maps = 0
      for (const a of names) for (const b of names) maps += check([lives[a](1), lives[b](2)])
      expect(maps).toBeGreaterThan(5_000)
    })

    it('three calls of one type: the same', () => {
      let maps = 0
      const ends = ['succeeds', 'fails'] as const
      for (const a of ends) for (const b of ends) for (const c of ends) maps += check([lives[a](1), lives[b](2), lives[c](3)])
      expect(maps).toBeGreaterThan(20_000)
    })
  })
})

describe('speed: the time grows with the list, not with its square', () => {
  const s = { sessionId: 's' }
  const start = (i: number, over: Partial<Extract<TdEvent, { kind: 'tool-start' }>> = {}): TdEvent => ({ kind: 'tool-start', at: i, ...s, toolUseId: `u${i}`, tool: 'Bash', input: {}, ...over })
  const end = (i: number, over: Partial<Extract<TdEvent, { kind: 'tool-end' }>> = {}): TdEvent => ({ kind: 'tool-end', at: i, ...s, toolUseId: `u${i}`, tool: 'Bash', ...over })
  const ask = (i: number, over: Partial<Extract<TdEvent, { kind: 'permission-request' }>>): TdEvent => ({ kind: 'permission-request', at: i, ...s, tool: 'Bash', ...over })
  const each = (n: number, event: (i: number) => TdEvent[]): TdEvent[] => Array.from({ length: n }, (_, i) => event(i)).flat()
  const stopListing = (i: number, ...ids: string[]): TdEvent => ({ kind: 'turn-stop', at: i, ...s, backgroundTasks: ids.map((id) => ({ id, type: 'subagent', status: 'running' })) })
  const twenty = Array.from({ length: 20 }, (_, k) => `h${k}`)
  const read = { tool: 'Read', input: { file_path: '/a.ts' } }
  const LIMIT = 10

  /**
   * The status and the map run on every batch of events, over lists of tens of thousands. This guards against a search through
   * the list, or through all open calls, for each event: four times the events then take sixteen times as long, where steady
   * work takes four times. It is the processor time that counts, and the best of several runs: beside other programs the clock can
   * say that the longer list never had a run without a pause. Work that is really slow never gets below the limit.
   */
  function growth(make: (n: number) => TdEvent[], derive: (events: TdEvent[]) => unknown): number {
    const lists = [make(2_500), make(10_000)]
    const best = [Infinity, Infinity]
    for (let run = 1; run <= 40; run++) {
      lists.forEach((events, k) => {
        best[k] = Math.min(best[k]!, cpuMs(() => derive(events)))
      })
      if (run >= 5 && best[1]! / best[0]! < LIMIT) break
    }
    return best[1]! / best[0]!
  }
  // Calls that succeed, fail and never end, with one helper each; the first helper stays listed.
  const manyHelpers = (n: number): TdEvent[] => each(n, (i) => {
    const h = { agentId: `h${i}`, agentType: 'Explore' }
    const agent = { tool: 'Agent', input: { description: `d${i}`, subagent_type: 'Explore' } }
    return [
      start(i, agent),
      start(i, { ...read, ...h, toolUseId: `a${i}` }),
      end(i, { tool: 'Read', ...h, toolUseId: `a${i}` }),
      ...(i % 3 === 0 ? [end(i, { tool: 'Agent', ok: true, launchedAgentId: h.agentId })] : i % 3 === 1 ? [end(i, { tool: 'Agent', ok: false })] : []),
      ...(i % 500 === 499 ? [stopListing(i, 'h0')] : [])
    ]
  })
  const shapes: Array<[string, (n: number) => TdEvent[]]> = [
    ['plain calls', (n) => each(n, (i) => [start(i, read), end(i, { tool: 'Read' })])],
    ['thousands of helpers', manyHelpers]
  ]
  const statusShapes: Array<[string, (n: number) => TdEvent[]]> = [
    ['calls that never end, each with a question about another tool', (n) => each(n, (i) => [start(i), ask(i, { tool: 'Edit' })])],
    ['calls that end in the order they started', (n) => [...each(n, (i) => [start(i)]), ...each(n, (i) => [end(i)])]],
    ['calls of one tool open at once, each asked about by its input', (n) => [...each(n, (i) => [start(i, { input: { command: `c${i}` } })]), ...each(n, (i) => [ask(i, { input: { command: `c${i}` } })]), ...each(n, (i) => [end(i)])]],
    ['helpers that start helpers, turn after turn', (n) => each(n, (i) => [
      start(i, { tool: 'Agent', input: { subagent_type: 'Explore' }, agentId: `h${i % 20}`, agentType: 'Plan' }),
      start(i, { toolUseId: `r${i}`, agentId: `n${i}`, agentType: 'Explore' }),
      ask(i, { agentId: `n${i}` }),
      { kind: 'helper-stop', at: i, ...s, agentId: `n${i}`, agentType: 'Explore' },
      ...(i % 10 === 9 ? [stopListing(i, ...twenty)] : [])
    ])],
    ['helpers that show after all the calls for them', (n) => [
      ...each(n, (i) => [start(i, { tool: 'Agent', input: { subagent_type: 'Explore' }, agentId: `h${i % 20}`, agentType: 'Plan' })]),
      ...each(2 * n, (i) => [start(i, { toolUseId: `r${i}`, agentId: `n${i}`, agentType: 'Explore' })])
    ]]
  ]
  it.each(shapes)('the map: %s', (_name, make) => {
    expect(growth(make, deriveAgentTree)).toBeLessThan(LIMIT)
  })
  it.each([...shapes, ...statusShapes])('the status: %s', (_name, make) => {
    expect(growth(make, deriveStatus)).toBeLessThan(LIMIT)
  })
  it('the many helpers are all on the map', () => {
    expect(deriveAgentTree(manyHelpers(5_000))).toHaveLength(5_001)
  })
})

describe('describeActivity', () => {
  it('joins the tool and its first string argument', () => {
    expect(describeActivity('Read', { limit: 3, file_path: '/a' })).toBe('Read /a')
    expect(describeActivity('Glob', {})).toBe('Glob')
  })
  it('is null for internal tools', () => {
    expect(describeActivity('SubagentHandback', { message: 'x' })).toBeNull()
    expect(describeActivity('ToolSearch', { query: 'q' })).toBeNull()
    expect(describeActivity('mcp__plugin_tallyho_tallyho__update_summary', { a: 'b' })).toBeNull()
    // A log from before the app had its name.
    expect(describeActivity(`${OLD_TOOL_PREFIX}update_summary`, { a: 'b' })).toBeNull()
  })
  it('humanises other MCP tools to the bare tool name', () => {
    expect(describeActivity('mcp__github__create_issue', { title: 'T' })).toBe('create_issue T')
    expect(describeActivity('mcp__plugin_foo_bar__do_it', {})).toBe('do_it')
  })
  it('keeps the previous activity when the latest call is internal', () => {
    const base = { sessionId: 's', agentId: 'a', agentType: 'X' }
    const evs: TdEvent[] = [
      { kind: 'tool-start', at: 1, ...base, toolUseId: 'u1', tool: 'Agent', input: { subagent_type: 'X' }, agentId: undefined } as TdEvent,
      { kind: 'tool-end', at: 2, sessionId: 's', toolUseId: 'u1', tool: 'Agent', launchedAgentId: 'a' },
      { kind: 'tool-start', at: 3, ...base, toolUseId: 'u2', tool: 'Grep', input: { pattern: 'p' } },
      { kind: 'tool-start', at: 4, ...base, toolUseId: 'u3', tool: 'SubagentHandback', input: { message: 'm' } }
    ]
    expect(deriveAgentTree(evs).find((n) => n.id === 'a')?.lastActivity).toBe('Grep p')
  })
  it('lists pattern values separately from paths', () => {
    const evs: TdEvent[] = [
      { kind: 'tool-start', at: 1, sessionId: 's', toolUseId: 'u1', tool: 'Agent', input: { subagent_type: 'X' } },
      { kind: 'tool-end', at: 2, sessionId: 's', toolUseId: 'u1', tool: 'Agent', launchedAgentId: 'a' },
      { kind: 'tool-start', at: 3, sessionId: 's', toolUseId: 'u2', tool: 'Grep', input: { pattern: '*.ts', path: '/src' }, agentId: 'a', agentType: 'X' }
    ]
    expect(deriveAgentTree(evs).find((n) => n.id === 'a')).toMatchObject({ filesTouched: ['/src', '*.ts'], patterns: ['*.ts'] })
  })
})

describe('clip', () => {
  it('cuts by code points, never splitting a surrogate pair', () => {
    expect(clip('😀😀😀', 2)).toBe('😀😀')
    expect(clip('abc', 5)).toBe('abc')
  })
})

describe('toolTicks and timelineBars', () => {
  const sid = { sessionId: 's' }
  const call = (at: number, tool: string, agentId?: string): TdEvent => ({
    kind: 'tool-start',
    at,
    ...sid,
    toolUseId: `u${at}`,
    tool,
    input: {},
    ...(agentId ? { agentId, agentType: 'Explore' } : {})
  })
  const launch = (at: number, toolUseId: string, agentId: string): TdEvent[] => [
    { kind: 'tool-start', at, ...sid, toolUseId, tool: 'Agent', input: { description: `d-${agentId}`, subagent_type: 'Explore' } },
    { kind: 'tool-end', at: at + 1, ...sid, toolUseId, tool: 'Agent', launchedAgentId: agentId }
  ]

  it('toolTicks attributes by agentId, main for none, ignores unknown', () => {
    const ghost = { ...call(40, 'Bash', 'ghost'), agentType: 'a type no call launched' } as TdEvent
    const events: TdEvent[] = [...launch(10, 'l1', 'a1'), call(20, 'Read', 'a1'), call(30, 'Edit'), ghost, call(50, 'Grep', 'a1')]
    const ticks = toolTicks(events)
    expect(ticks.get('a1')).toEqual([{ at: 20, tool: 'Read' }, { at: 50, tool: 'Grep' }])
    // The Agent launch call itself is Main's tool call.
    expect(ticks.get('main')).toEqual([{ at: 10, tool: 'Agent' }, { at: 30, tool: 'Edit' }])
    expect(ticks.has('ghost')).toBe(false)
  })

  it('timelineBars: missing startedAt uses first tick; running ends at now', () => {
    const base = { parentId: 'main', agentType: 'Explore', description: 'Find', filesTouched: [] as string[] }
    const tree = [
      { id: 'main', parentId: null, agentType: 'main', description: 'Main session', status: 'running' as const, startedAt: 0, filesTouched: [] as string[] },
      { ...base, id: 'late', status: 'done' as const, startedAt: 500, endedAt: 900 },
      { ...base, id: 'nostart', status: 'running' as const },
      { ...base, id: 'early', description: '', status: 'done' as const, startedAt: 100 }
    ]
    const ticks = new Map([
      ['nostart', [{ at: 300, tool: 'Read' }, { at: 400, tool: 'Edit' }]],
      ['early', [{ at: 150, tool: 'Read' }, { at: 250, tool: 'Bash' }]]
    ])
    expect(timelineBars(tree, ticks, 1_000)).toEqual([
      { id: 'early', label: 'Explore', start: 100, end: 250, running: false },
      { id: 'nostart', label: 'Find', start: 300, end: 1_000, running: true },
      { id: 'late', label: 'Find', start: 500, end: 900, running: false }
    ])
  })
})

describe('timeline scale and axis', () => {
  it('timelineScale fills the viewport for short spans and scrolls past 4 px/s', () => {
    // 60 s in 600 px is 10 px/s: fits, so it fills the viewport.
    expect(timelineScale(60_000, 600)).toEqual({ pxPerSec: 10, widthPx: 600 })
    // 600 s in 600 px would be 1 px/s: below the 4 px/s minimum, so it scrolls.
    expect(timelineScale(600_000, 600)).toEqual({ pxPerSec: 4, widthPx: 2_400 })
    // Exactly at the minimum still fills; an empty span never divides by zero.
    expect(timelineScale(150_000, 600)).toEqual({ pxPerSec: 4, widthPx: 600 })
    expect(timelineScale(0, 600)).toEqual({ pxPerSec: 4, widthPx: 600 })
  })

  it('timelineScale caps width for very long spans', () => {
    const thirtyDays = 30 * 24 * 3_600_000
    const scale = timelineScale(thirtyDays, 600)
    expect(scale.widthPx).toBe(200_000)
    expect(MAX_TIMELINE_WIDTH_PX).toBe(200_000)
    expect(scale.pxPerSec).toBeCloseTo(200_000 / (thirtyDays / 1000), 10)
    expect(scale.pxPerSec).toBeLessThan(4)
    // Bad times fall back to the viewport.
    expect(timelineScale(Number.NaN, 600)).toEqual({ pxPerSec: 4, widthPx: 600 })
    expect(timelineScale(-5_000, 600)).toEqual({ pxPerSec: 4, widthPx: 600 })
    expect(timelineScale(Infinity, 600)).toEqual({ pxPerSec: 4, widthPx: 600 })
  })

  it('past the cap the scale holds still while a session runs, and the track still ends at its end', () => {
    const hour = 3_600_000
    const twentyHours = timelineScale(20 * hour, 600)
    const aSecondLater = timelineScale(20 * hour + 1_000, 600)
    expect(aSecondLater.pxPerSec).toBe(twentyHours.pxPerSec)
    expect(aSecondLater.widthPx).toBeCloseTo((20 * 3_600 + 1) * twentyHours.pxPerSec, 6)
    for (let h = 13; h < 200; h++) expect(timelineScale(h * hour + 1, 600).widthPx).toBeLessThanOrEqual(MAX_TIMELINE_WIDTH_PX)
  })

  it('a long session keeps a time mark in every screenful', () => {
    const span = 8 * 3_600_000
    const viewport = 700
    const { pxPerSec } = timelineScale(span, viewport)
    const [first, second] = axisTicks(span, pxPerSec)
    expect(((second!.at - first!.at) / 1000) * pxPerSec).toBeLessThanOrEqual(viewport)
  })

  it('marks are at most 400 px apart however long the session, so a narrow column shows one too', () => {
    for (const hours of [2, 6.7, 8, 13.8, 13.9, 24, 47, 24 * 30, 24 * 400]) {
      const span = hours * 3_600_000
      const { pxPerSec } = timelineScale(span, 300)
      const marks = axisTicks(span, pxPerSec)
      expect((marks[1]!.at / 1000) * pxPerSec, `${hours} h`).toBeLessThanOrEqual(400)
      expect(marks.length, `${hours} h`).toBeLessThanOrEqual(1_001)
    }
  })

  it('axisTicks picks a nice interval', () => {
    const labels = (span: number, px: number): string[] => axisTicks(span, px).map((t) => t.label)
    // 4 px/s: 10 s is 40 px (too tight), 30 s is 120 px.
    expect(labels(120_000, 4)).toEqual(['0s', '30s', '1m', '1m 30s', '2m'])
    expect(axisTicks(120_000, 4).map((t) => t.at)).toEqual([0, 30_000, 60_000, 90_000, 120_000])
    // 20 px/s: 10 s is 200 px, the smallest nice interval.
    expect(labels(30_000, 20)).toEqual(['0s', '10s', '20s', '30s'])
    // The smallest interval that leaves at least 60 px between marks wins, however long the span.
    expect(axisTicks(3_600_000, 4)[1]?.at).toBe(30_000)
  })

  it('Main lane is first', () => {
    const sid = { sessionId: 's' }
    const events: TdEvent[] = [
      { kind: 'prompt', at: 100, ...sid, text: 'go', fromHelper: false },
      { kind: 'tool-start', at: 150, ...sid, toolUseId: 'm1', tool: 'Read', input: {} },
      { kind: 'tool-start', at: 200, ...sid, toolUseId: 'u', tool: 'Agent', input: { description: 'Find', subagent_type: 'Explore' } },
      { kind: 'tool-end', at: 201, ...sid, toolUseId: 'u', tool: 'Agent', launchedAgentId: 'a' },
      { kind: 'helper-stop', at: 400, ...sid, agentId: 'a', agentType: 'Explore' }
    ]
    const lanes = timelineLanes(deriveAgentTree(events), toolTicks(events), 1_000, { status: 'working', lastAt: lastMainEventAt(events) })
    expect(lanes.map((l) => l.id)).toEqual(['main', 'a'])
    // Main spans the session: from its first event to now while it is working.
    expect(lanes[0]).toEqual({ id: 'main', label: 'Main session', start: 100, end: 1_000, running: true })
  })

  const sid = { sessionId: 's' }
  const mainOnly: TdEvent[] = [
    { kind: 'prompt', at: 100, ...sid, text: 'go', fromHelper: false },
    { kind: 'tool-start', at: 150, ...sid, toolUseId: 'm1', tool: 'Read', input: {} },
    { kind: 'turn-stop', at: 300, ...sid, backgroundTasks: [] }
  ]

  it("an idle session's Main bar stops at its last event and doesn't pulse", () => {
    const lanes = timelineLanes(deriveAgentTree(mainOnly), toolTicks(mainOnly), 1_000, { status: 'your-turn', lastAt: 300 })
    expect(lanes[0]).toEqual({ id: 'main', label: 'Main session', start: 100, end: 300, running: false })
    // Main's last event: its own prompt, tool call or turn end.
    expect(lastMainEventAt(mainOnly)).toBe(300)
    // The user chose another model an hour later: nothing that Main did.
    expect(lastMainEventAt([...mainOnly, { kind: 'model-switched', at: 900, ...sid, model: 'claude-opus-5-6' }])).toBe(300)
    // Waiting on a question is idle too: the turn stopped at the permission prompt.
    const asking: TdEvent[] = [...mainOnly.slice(0, 2), { kind: 'permission-request', at: 200, ...sid, tool: 'Bash' }]
    expect(timelineLanes(deriveAgentTree(asking), toolTicks(asking), 1_000, { status: 'needs-you', lastAt: lastMainEventAt(asking) })[0]).toMatchObject({ end: 200, running: false })
    // A helper's own events are not Main's.
    expect(lastMainEventAt([...mainOnly, { kind: 'helper-stop', at: 900, ...sid, agentId: 'a', agentType: 'Explore' }])).toBe(300)
    // Nor is Claude Code's reminder that it is waiting, a minute after the turn; a permission prompt is (Main asks).
    expect(lastMainEventAt([...mainOnly, { kind: 'notification', at: 900, ...sid, notificationType: 'idle_prompt' }])).toBe(300)
    expect(lastMainEventAt([...mainOnly, { kind: 'notification', at: 900, ...sid, notificationType: 'permission_prompt' }])).toBe(900)
    // A question is Main's only when no helper asks it.
    expect(lastMainEventAt([...mainOnly, { kind: 'permission-request', at: 900, ...sid, tool: 'Bash' }])).toBe(900)
    expect(lastMainEventAt([...mainOnly, { kind: 'permission-request', at: 900, ...sid, tool: 'Bash', agentId: 'a' }])).toBe(300)
  })

  it('Main extends while working after /clear or Resume: an earlier session end does not close its lane', () => {
    const cleared: TdEvent[] = [
      { kind: 'prompt', at: 100, ...sid, text: 'go', fromHelper: false },
      { kind: 'session-end', at: 200, ...sid, reason: 'clear' },
      { kind: 'prompt', at: 300, ...sid, text: 'again', fromHelper: false }
    ]
    const resumed: TdEvent[] = [
      { kind: 'prompt', at: 100, ...sid, text: 'go', fromHelper: false },
      { kind: 'session-end', at: 200, ...sid, reason: 'process-exit' },
      { kind: 'session-launched', at: 250, ...sid, mode: 'resume' },
      { kind: 'prompt', at: 300, ...sid, text: 'again', fromHelper: false }
    ]
    for (const evs of [cleared, resumed]) {
      expect(timelineLanes(deriveAgentTree(evs), toolTicks(evs), 1_000, { status: 'working', lastAt: lastMainEventAt(evs) })[0]).toMatchObject({ end: 1_000, running: true })
    }
  })

  it('Main extends while working', () => {
    const working = mainOnly.slice(0, 2)
    expect(timelineLanes(deriveAgentTree(working), toolTicks(working), 1_000, { status: 'working', lastAt: 150 })[0]).toMatchObject({ end: 1_000, running: true })
    // A "now" older than Main's last event (the clock has not ticked yet) never cuts the bar short.
    expect(timelineLanes(deriveAgentTree(working), toolTicks(working), 120, { status: 'working', lastAt: 150 })[0]).toMatchObject({ end: 150, running: true })
    // While only helpers run, Main's lane stays open to now, but Main itself is not working, so it does not pulse.
    expect(timelineLanes(deriveAgentTree(mainOnly), toolTicks(mainOnly), 1_000, { status: 'helpers-running', lastAt: 300 })[0]).toMatchObject({ end: 1_000, running: false })
  })
})
