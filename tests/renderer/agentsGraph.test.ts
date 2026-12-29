import { describe, expect, it } from 'vitest'
import { deriveAgentTree, type AgentNode } from '@shared/agents'
import {
  agentsToDiagram,
  formatDuration,
  hudFacts,
  isAbsolutePath,
  latestActivities,
  latestSettings,
  mainSublabel,
  mainTone,
  toolCallCount
} from '../../src/renderer/src/dashboard/agentsGraph'
import type { TdEvent } from '@shared/events'

// The spike fixture's shape, inline (the renderer's tsconfig has no Node types for reading the file).
const e = { sessionId: 's' }
const fixtureEvents: TdEvent[] = [
  { kind: 'tool-start', at: 1, ...e, toolUseId: 'u', tool: 'Agent', input: { description: 'List folder files', subagent_type: 'Explore' }, model: 'claude-haiku-5-5', effort: 'medium' },
  { kind: 'tool-end', at: 2, ...e, toolUseId: 'u', tool: 'Agent', launchedAgentId: 'ab1' },
  { kind: 'tool-start', at: 3, ...e, toolUseId: 'b', tool: 'Bash', input: { command: 'ls' }, agentId: 'ab1', agentType: 'Explore' },
  { kind: 'tool-start', at: 3, ...e, toolUseId: 'h', tool: 'SubagentHandback', input: { message: 'ok' }, agentId: 'ab1', agentType: 'Explore' },
  { kind: 'helper-stop', at: 4, ...e, agentId: 'ab1', agentType: 'Explore' },
  { kind: 'session-end', at: 5, ...e }
]

const main: AgentNode = { id: 'main', parentId: null, agentType: 'main', description: 'Main session', status: 'running', startedAt: 0, filesTouched: [] }
const helper = (id: string, over: Partial<AgentNode> = {}): AgentNode => ({
  id,
  parentId: 'main',
  agentType: 'Explore',
  description: `d-${id}`,
  status: 'done',
  startedAt: 1,
  filesTouched: [],
  ...over
})
const doneHelpers = (n: number): AgentNode[] => Array.from({ length: n }, (_, i) => helper(`h${i}`))

describe('agentsToDiagram', () => {
  it('fixture tree: Main and Explore, one edge', () => {
    const g = agentsToDiagram(deriveAgentTree(fixtureEvents), { foldDoneAbove: 4 })
    expect(g.nodes).toHaveLength(2)
    expect(g.edges).toHaveLength(1)
    expect(g.nodes[0]).toMatchObject({ label: 'Main session', tone: 'done' })
    expect(g.nodes[1]).toMatchObject({ label: 'Explore', tone: 'done' })
    expect(g.nodes[1]?.sublabel).toBe('List folder files · Bash ls')
    expect(g.edges[0]).toMatchObject({ source: 'main', target: g.nodes[1]?.id })
  })

  it('a helper that opened again shows its time since then', () => {
    const aside = (over: Partial<AgentNode>): unknown => agentsToDiagram([main, helper('h', { startedAt: 0, ...over })], { now: 90_000_000 }).nodes[1]?.aside
    expect(aside({ status: 'running', resumedAt: 90_000_000 - 65_000 })).toBe('1m 5s')
    expect(aside({ endedAt: 80_005_000, resumedAt: 80_000_000 })).toBe('5s')
  })

  it('folds more than foldDoneAbove done helpers of one type', () => {
    const g = agentsToDiagram([main, ...doneHelpers(6)], { foldDoneAbove: 4 })
    expect(g.nodes.map((n) => n.label)).toEqual(['Main session', 'Explore ×6 done'])
    expect(g.nodes[1]?.id).toBe('fold:main:Explore')
    expect(g.edges).toEqual([{ id: 'main->fold:main:Explore', source: 'main', target: 'fold:main:Explore', count: 6 }])
  })

  it('does not fold at the limit, nor running helpers', () => {
    expect(agentsToDiagram([main, ...doneHelpers(4)], { foldDoneAbove: 4 }).nodes).toHaveLength(5)
    const g = agentsToDiagram([main, ...doneHelpers(6), helper('r', { status: 'running' })], { foldDoneAbove: 4 })
    expect(g.nodes.map((n) => n.label)).toEqual(['Main session', 'Explore ×6 done', 'Explore'])
    expect(g.nodes[2]).toMatchObject({ id: 'r', tone: 'running' })
  })

  it('expands a fold, and merges edges of nested helpers', () => {
    const tree = [main, ...doneHelpers(5), helper('c1', { parentId: 'h0', agentType: 'X' }), helper('c2', { parentId: 'h1', agentType: 'X' })]
    const folded = agentsToDiagram(tree, { foldDoneAbove: 4 })
    expect(folded.edges.find((e) => e.id === 'fold:main:Explore->c1')).toBeDefined()
    const x = agentsToDiagram(tree, { foldDoneAbove: 4, expanded: new Set(['fold:main:Explore']) })
    expect(x.nodes).toHaveLength(8)
  })

  it('nested folds: the edge into a fold of a folded parent sums its members', () => {
    const inner = Array.from({ length: 5 }, (_, i) => helper(`c${i}`, { parentId: 'h0', agentType: 'B' }))
    const g = agentsToDiagram([main, ...doneHelpers(6), ...inner], { foldDoneAbove: 4 })
    expect(g.edges.find((x) => x.id === 'main->fold:main:Explore')?.count).toBe(6)
    expect(g.edges.find((x) => x.id === 'fold:main:Explore->fold:h0:B')?.count).toBe(5)
  })

  it('main node takes the given sublabel and tone', () => {
    const g = agentsToDiagram([main], { main: { sublabel: 'Read /a', tone: 'queued' } })
    expect(g.nodes[0]).toMatchObject({ sublabel: 'Read /a', tone: 'queued' })
  })

  it('edges to running helpers are live, done edges are not', () => {
    const running = (id: string, over: Partial<AgentNode> = {}): AgentNode => helper(id, { status: 'running', ...over })
    const g = agentsToDiagram([main, helper('d1'), running('r1'), running('r2', { parentId: 'd1', agentType: 'Plan' })])
    const into = (id: string) => g.edges.find((x) => x.target === id)
    expect(into('r1')).toMatchObject({ source: 'main', live: true })
    expect(into('r2')).toMatchObject({ source: 'd1', live: true })
    expect(into('d1')?.live).toBeUndefined()

    // A running helper under a folded parent: the edge is re-pointed to the fold and stays live; the fold's own edge is done.
    const folded = agentsToDiagram([main, ...doneHelpers(6), running('rc', { parentId: 'h0', agentType: 'X' })], { foldDoneAbove: 4 })
    expect(folded.edges.find((x) => x.target === 'rc')).toMatchObject({ source: 'fold:main:Explore', live: true })
    expect(folded.edges.find((x) => x.target === 'fold:main:Explore')?.live).toBeUndefined()
  })

  it('40 tickets / 20 helpers: fold and cap still produce a "+N" bubble and live edges re-pointed to it', () => {
    const running = (id: string, over: Partial<AgentNode> = {}): AgentNode => helper(id, { status: 'running', ...over })
    // 20 helpers: 6 done Explore (folded; one has a running child), 10 done of other types, a done Plan with a running
    // child, and 1 running under Main.
    const tree: AgentNode[] = [
      main,
      ...doneHelpers(6),
      running('rc1', { parentId: 'h0', agentType: 'general-purpose' }),
      ...Array.from({ length: 10 }, (_, i) => helper(`d${i}`, { agentType: `T${i}` })),
      helper('p', { agentType: 'Plan' }),
      running('rc2', { parentId: 'p', agentType: 'general-purpose' }),
      running('r', { agentType: 'general-purpose' })
    ]
    expect(tree.filter((n) => n.parentId !== null)).toHaveLength(20)

    // At the default cap all 20 fit: the fold, no bubble.
    const full = agentsToDiagram(tree)
    expect(full.nodes.some((n) => n.id === 'fold:main:Explore')).toBe(true)
    expect(full.nodes.some((n) => n.kind === 'more')).toBe(false)

    // Cap 5: Main and the 3 running helpers always stay; the fold leads to running work, so it comes next; the rest folds into "+N".
    const g = agentsToDiagram(tree, { cap: 5 })
    const ids = g.nodes.map((n) => n.id)
    expect(ids).toEqual(expect.arrayContaining(['main', 'fold:main:Explore', 'rc1', 'rc2', 'r']))
    expect(ids).not.toContain('p')
    const bubbles = g.nodes.filter((n) => n.kind === 'more')
    expect(bubbles).toHaveLength(1)
    const bubble = bubbles[0]
    expect(bubble).toMatchObject({ label: '+11', hidden: 11 })
    // Live edges re-pointed by the fold and by the cap keep the thread; the edge into the bubble is done.
    expect(g.edges.find((x) => x.target === 'rc1')).toMatchObject({ source: 'fold:main:Explore', live: true })
    expect(g.edges.find((x) => x.target === 'rc2')).toMatchObject({ source: bubble?.id, live: true })
    expect(g.edges.find((x) => x.target === 'r')).toMatchObject({ source: 'main', live: true })
    expect(g.edges.find((x) => x.target === bubble?.id)?.live).toBeUndefined()
    // Edge ids still name their endpoints.
    for (const x of g.edges) expect(x.id).toBe(`${x.source}->${x.target}`)
  })
})

describe('HUD facts and latest activities', () => {
  const s = { sessionId: 's' }
  const tool = (at: number, tool: string, input: Record<string, unknown>, agentId?: string): TdEvent => ({
    kind: 'tool-start',
    at,
    ...s,
    toolUseId: `u${at}`,
    tool,
    input,
    ...(agentId ? { agentId, agentType: 'general-purpose' } : {})
  })

  it('hudFacts counts tool-start events and minutes; null without events', () => {
    const min = 60_000
    const events: TdEvent[] = [
      { kind: 'prompt', at: 1_000, ...s, text: 'go', fromHelper: false },
      tool(2 * min, 'Read', { file_path: '/a' }),
      { kind: 'tool-end', at: 2 * min + 10, ...s, toolUseId: 'u1', tool: 'Read' },
      tool(5 * min, 'Bash', { command: 'ls' }, 'a1'),
      tool(12 * min + 30_000, 'Edit', { file_path: '/b' }),
      { kind: 'turn-stop', at: 12 * min + 31_000, ...s, backgroundTasks: [] }
    ]
    // First to last event (12.5 min, whole minutes), main and helper tool calls alike; never the clock.
    expect(hudFacts(events, 'your-turn')).toBe('12 MIN · 3 TOOL CALLS')
    expect(hudFacts(events.slice(0, 2), 'working')).toBe('1 MIN · 1 TOOL CALL')
    expect(hudFacts(events.slice(0, 1), 'working')).toBe('<1 MIN · 0 TOOL CALLS')
    expect(hudFacts([], 'not-started')).toBeNull()
  })

  it('HUD minutes and tool calls both count the current session', () => {
    const min = 60_000
    const day = 24 * 60 * min
    const events: TdEvent[] = [
      { kind: 'session-launched', at: 1_000, ...s, mode: 'new' },
      tool(2 * min, 'Read', { file_path: '/a' }),
      { kind: 'turn-stop', at: 3 * min, ...s, backgroundTasks: [] },
      { kind: 'session-launched', at: day, ...s, mode: 'resume' },
      tool(day + 4 * min, 'Edit', { file_path: '/b' }),
      tool(day + 9 * min, 'Bash', { command: 'ls' })
    ]
    expect(hudFacts(events, 'working')).toBe('9 MIN · 2 TOOL CALLS')
    // Main's (and any agent's) Tools count in the detail panel uses the same scope.
    expect(toolCallCount(events, 'main')).toBe(2)
  })

  it("latestActivities returns the selected helper's last 3, newest first", () => {
    const events: TdEvent[] = [
      tool(500, 'Grep', { pattern: 'sdk' }, 'a1'),
      tool(1_000, 'Read', { file_path: 'sdk/v5/events.ts' }, 'a1'),
      tool(1_500, 'Bash', { command: 'ls' }, 'a2'),
      tool(2_000, 'Edit', { file_path: 'src/payments/webhook.ts' }, 'a1'),
      tool(2_500, 'SubagentHandback', { message: 'plumbing' }, 'a1'),
      tool(3_000, 'Bash', { command: 'npm test webhook' }, 'a1'),
      tool(3_500, 'Read', { file_path: '/main.ts' })
    ]
    expect(latestActivities(events, 'a1')).toEqual([
      { icon: 'terminal', text: 'Bash npm test webhook', at: 3_000 },
      { icon: 'pencil', text: 'Edit src/payments/webhook.ts', at: 2_000 },
      { icon: 'file', text: 'Read sdk/v5/events.ts', at: 1_000 }
    ])
    expect(latestActivities(events, 'a1', 5).map((a) => a.icon)).toEqual(['terminal', 'pencil', 'file', 'search'])
    // Main's own calls are the ones with no agent id.
    expect(latestActivities(events, 'main')).toEqual([{ icon: 'file', text: 'Read /main.ts', at: 3_500 }])
    expect(latestActivities(events, 'nobody')).toEqual([])
  })
})

describe('agent header helpers', () => {
  it('main sublabel is the last own tool call, cut to 60, else the status', () => {
    const base = { at: 1, sessionId: 's', kind: 'tool-start' as const, toolUseId: 't' }
    const long = 'y'.repeat(100)
    expect(mainSublabel([{ ...base, tool: 'Read', input: { file_path: long } }, { ...base, tool: 'Grep', input: {}, agentId: 'a' }], 'working', 'working')).toBe(`Read ${long}`.slice(0, 60))
    expect(mainSublabel([], 'working', 'working')).toBe('working')
    // Internal tools are skipped; the earlier real call shows.
    expect(mainSublabel([{ ...base, tool: 'Read', input: { file_path: '/a' } }, { ...base, tool: 'ToolSearch', input: { query: 'q' } }], 'working', 'working')).toBe('Read /a')
    // Once it is the user's turn or the session ended, the status beats a stale tool call.
    expect(mainSublabel([{ ...base, tool: 'Read', input: { file_path: '/a' } }], 'your-turn', 'your turn')).toBe('your turn')
    expect(mainSublabel([{ ...base, tool: 'Read', input: { file_path: '/a' } }], 'ended', 'ended')).toBe('ended')
  })

  it('tone and settings', () => {
    expect(mainTone('needs-you', true)).toBe('running')
    expect(mainTone('your-turn', true)).toBe('done')
    expect(mainTone('not-started', false)).toBe('queued')
    expect(latestSettings(fixtureEvents)).toEqual({ model: 'claude-haiku-5-5', effort: 'medium' })
    // Helper events never set the main session's model or effort.
    const helperOnly: TdEvent[] = [{ kind: 'tool-start', at: 1, ...e, toolUseId: 'x', tool: 'Read', input: {}, agentId: 'h', model: 'haiku', effort: 'low' }]
    expect(latestSettings(helperOnly)).toEqual({ model: null, effort: null })
    expect(latestSettings([])).toEqual({ model: null, effort: null })
  })

  describe('the model and effort that Claude Code reports', () => {
    const none = { model: null, effort: null }
    const launched = (mode: 'new' | 'resume' | 'clear'): TdEvent => ({ kind: 'session-launched', at: 1, ...e, mode })
    const call: TdEvent = { kind: 'tool-start', at: 1, ...e, toolUseId: 'u', tool: 'Bash', input: {}, model: 'claude-opus-5-6', effort: 'high' }
    const stop = (said: { model?: string; effort?: string }): TdEvent => ({ kind: 'turn-stop', at: 1, ...e, backgroundTasks: [], ...said })
    const prompt: TdEvent = { kind: 'prompt', at: 1, ...e, text: 'go', fromHelper: false }
    const refused: TdEvent = { kind: 'turn-failed', at: 1, ...e, error: 'model_not_found', message: "There's an issue with the selected model (nosuch)." }
    const switched: TdEvent = { kind: 'model-switched', at: 1, ...e, model: 'claude-sonnet-5-6' }

    it('are those of this process: what the one before had is no news of this one', () => {
      expect(latestSettings([launched('new'), call, launched('resume')])).toEqual(none)
      expect(latestSettings([launched('new'), call, { kind: 'session-end', at: 2, ...e }])).toEqual({ model: 'claude-opus-5-6', effort: 'high' })
      // The same process, in another conversation.
      expect(latestSettings([launched('new'), call, launched('clear')])).toEqual({ model: 'claude-opus-5-6', effort: 'high' })
    })
    it('come with the end of a turn too, and with a change of the model at once', () => {
      expect(latestSettings([launched('new'), stop({ model: 'claude-haiku-5-5', effort: 'low' })])).toEqual({ model: 'claude-haiku-5-5', effort: 'low' })
      expect(latestSettings([launched('new'), call, switched])).toEqual({ model: 'claude-sonnet-5-6', effort: 'high' })
      expect(latestSettings([launched('new'), call, stop({})])).toEqual({ model: 'claude-opus-5-6', effort: 'high' })
    })
    it("a model that it refused is said in its own words, until something else is asked or chosen", () => {
      const refusal = "There's an issue with the selected model (nosuch)."
      expect(latestSettings([launched('new'), prompt, refused])).toEqual({ ...none, refusal })
      for (const later of [prompt, switched, launched('resume'), stop({})]) expect(latestSettings([launched('new'), prompt, refused, later]).refusal).toBeUndefined()
      expect(latestSettings([launched('new'), prompt, { kind: 'turn-failed', at: 1, ...e, error: 'rate_limit' }]).refusal).toBeUndefined()
    })
  })

  it('formats durations', () => {
    expect(formatDuration(70_000)).toBe('1m 10s')
    expect(formatDuration(40_000)).toBe('40s')
  })
})

describe('text helpers', () => {
  it('only absolute paths are paths', () => {
    expect(isAbsolutePath('/a/b')).toBe(true)
    expect(isAbsolutePath('C:\\a')).toBe(true)
    expect(isAbsolutePath('src/a.ts')).toBe(false)
    expect(isAbsolutePath('**/*.ts')).toBe(false)
  })
})
