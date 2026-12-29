// What the app writes down of a tool call has no long texts in full (shortInput in main). Nothing that the screens, the status or the
// notices make of a log may change by that: a long session is played with its log as it came and as it is kept, step by step. The
// hook bodies are built like the recorded ones of tests/fixtures/hooks; the session itself is invented.
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deriveAgentTree, timelineBars, timelineLanes, toolTicks, type AgentNode } from '@shared/agents'
import { parseHookEvent, type TdEvent } from '@shared/events'
import { backgroundCommands, deriveStatus, turnStartedAt } from '@shared/status'
import { clip } from '@shared/text'
import { withShortInput } from '../../src/main/store/shortInput'
import { HelperDetail } from '../../src/renderer/src/dashboard/agents/HelperDetail'
import { agentsToDiagram, hudFacts, latestActivities, latestSettings, mainSublabel } from '../../src/renderer/src/dashboard/agentsGraph'
import { latestActivityLine } from '../../src/renderer/src/terminal/latestActivity'
import { seeded } from '../shared/random'

afterEach(cleanup)

const S = { session_id: '11111111-1111-4111-8111-111111111111', transcript_path: '/x', cwd: '/r' }
const LINE = 'const retry = async (n: number): Promise<void> => { await wait(n * 250) } // 5 tries 😀\n'

/** Hook bodies of a session of `steps` steps: Main and its helpers write files, run commands, ask and hand over. */
function longSession(seed: number, steps: number): TdEvent[] {
  const random = seeded(seed)
  const pick = <T,>(all: readonly T[]): T => all[Math.floor(random() * all.length)]!
  const text = (): string => LINE.repeat(pick([1, 20, 60, 400])) + pick(['', 'end', `${Math.floor(random() * 3)}`])
  const events: TdEvent[] = []
  let at = 1_700_000_000_000
  const hook = (name: string, body: object): void => {
    const e = parseHookEvent(name, { ...S, ...body }, (at += 1000))
    if (e) events.push(e)
  }
  const helpers: string[] = []
  const open: Array<{ who: object; tool: string; id: string }> = []
  const input = (tool: string): object => {
    const file_path = `/r/src/${pick(['a', 'b', 'c'])}.ts`
    if (tool === 'Write') return { file_path, content: text() }
    if (tool === 'Edit') return { replace_all: false, file_path, old_string: text(), new_string: text() }
    if (tool === 'MultiEdit') return { file_path, edits: [{ old_string: text(), new_string: 'x' }, { old_string: 'y', new_string: text() }] }
    if (tool === 'Bash') return { command: `cat > /tmp/x <<'E'\n${text()}E`, description: 'Write a file' }
    if (tool === 'Grep') return { pattern: pick(['retry', `(${'retry|'.repeat(500)}wait)`]), path: '/r/src' }
    if (tool === 'SubagentHandback') return { message: `Found it.\n${text()}` }
    return { q: text() }
  }
  hook('SessionStart', { source: 'startup' })
  for (let n = 0; n < steps; n++) {
    const agent = helpers.length > 0 && random() < 0.6 ? pick(helpers) : undefined
    const who = agent === undefined ? {} : { agent_id: agent, agent_type: 'Explore' }
    const chance = random()
    if (chance < 0.05) hook('UserPromptSubmit', { prompt: text() })
    else if (chance < 0.12) {
      const [id, call] = [`helper-${n}`, `call-${n}`]
      hook('PreToolUse', { tool_name: 'Agent', tool_use_id: call, tool_input: { description: `Look at part ${n}`, prompt: text(), subagent_type: 'Explore' } })
      if (random() < 0.8) hook('PostToolUse', { tool_name: 'Agent', tool_use_id: call, tool_response: { agentId: id } })
      helpers.push(id)
    } else if (chance < 0.7) {
      const tool = pick(['Write', 'Edit', 'MultiEdit', 'Bash', 'Grep', 'mcp__notes__save', ...(agent ? ['SubagentHandback'] : [])])
      const tool_input = input(tool)
      hook('PreToolUse', { ...who, tool_name: tool, tool_use_id: `call-${n}`, tool_input, model: pick([undefined, 'claude-opus-5-6']), effort: { level: 'high' } })
      open.push({ who, tool, id: `call-${n}` })
      if (random() < 0.5) {
        // Another call beside it that differs only in the last line, the question about one of the two, and the end of one of them.
        const json = JSON.stringify(tool_input)
        const last = json.lastIndexOf('5 tries')
        const twin = JSON.parse(last < 0 ? json : `${json.slice(0, last)}6${json.slice(last + 1)}`) as object
        hook('PreToolUse', { ...who, tool_name: tool, tool_use_id: `twin-${n}`, tool_input: twin })
        hook('PermissionRequest', { ...who, tool_name: tool, tool_input: random() < 0.5 ? twin : tool_input })
        if (random() < 0.5) hook('PostToolUse', { ...who, tool_name: tool, tool_use_id: `${pick(['twin', 'call'])}-${n}` })
        else open.push({ who, tool, id: `twin-${n}` })
      } else if (random() < 0.3) hook('PermissionRequest', { ...who, tool_name: tool, tool_input })
    } else if (chance < 0.9 && open.length > 0) {
      const [call] = open.splice(Math.floor(random() * open.length), 1)
      hook(random() < 0.9 ? 'PostToolUse' : 'PostToolUseFailure', { ...call!.who, tool_name: call!.tool, tool_use_id: call!.id, error: 'Exit code 1' })
    } else if (chance < 0.95 && agent) hook('SubagentStop', { agent_id: agent, agent_type: 'Explore', last_assistant_message: pick([undefined, text()]) })
    else hook('Stop', { last_assistant_message: text(), background_tasks: helpers.slice(-2).map((id) => ({ id, type: 'subagent', status: 'running' })) })
  }
  return events
}

/** A helper as its card shows it: of the two long texts only their beginnings (HelperDetail). */
const shown = (n: AgentNode): AgentNode => ({ ...n, ...(n.prompt !== undefined && { prompt: clip(n.prompt, 400) }), ...(n.lastMessage !== undefined && { lastMessage: clip(n.lastMessage, 600) }) })

/** All that is made of a log. */
function screens(events: TdEvent[]): unknown {
  const status = deriveStatus(events)
  const tree = deriveAgentTree(events)
  const ticks = toolTicks(events)
  const now = (events.at(-1)?.at ?? 0) + 500
  return {
    status,
    began: turnStartedAt(events),
    commands: backgroundCommands(events),
    tree: tree.map(shown),
    map: agentsToDiagram(tree.map(shown)),
    ticks: [...ticks],
    bars: timelineBars(tree, ticks, now),
    lanes: timelineLanes(tree, ticks, now, { status, lastAt: events.at(-1)?.at }),
    line: latestActivityLine(events),
    main: mainSublabel(events, status, 'waits'),
    latest: tree.map((n) => latestActivities(events, n.id)),
    settings: latestSettings(events),
    hud: hudFacts(events, status)
  }
}

describe('the log that is kept', () => {
  it.each([1, 2, 3, 4])('shows and says the same as the whole one, at each step of a long session (%i)', (seed) => {
    const whole = longSession(seed, 250)
    const kept = whole.map(withShortInput)
    const [before, after] = [whole, kept].map((x) => JSON.stringify(x.filter((e) => e.kind === 'tool-start' || e.kind === 'permission-request')).length)
    // It is worth it, and the session has what it is about.
    expect(after!).toBeLessThan(before! / 4)
    expect(whole.filter((e) => e.kind === 'permission-request').length).toBeGreaterThan(20)
    const statuses = new Set<string>()
    for (let n = 1; n <= whole.length; n++) {
      expect(deriveStatus(kept.slice(0, n))).toBe(deriveStatus(whole.slice(0, n)))
      statuses.add(deriveStatus(kept.slice(0, n)))
      if (n % 25 === 0 || n === whole.length) expect(screens(kept.slice(0, n))).toEqual(screens(whole.slice(0, n)))
    }
    expect([...statuses].sort()).toEqual(['helpers-running', 'needs-you', 'working', 'your-turn'].filter((s) => statuses.has(s)))
    expect(statuses.size).toBeGreaterThan(2)
  })

  it("a helper's card is the same, to the letter", () => {
    // The card of a running helper counts the seconds: they must not go on between the two.
    vi.spyOn(Date, 'now').mockReturnValue(Date.now())
    const whole = longSession(5, 200)
    const kept = whole.map(withShortInput)
    const card = (events: TdEvent[], node: AgentNode): string => {
      const html = render(<HelperDetail node={node} events={events} onClose={() => undefined} placement="overlay" />).container.innerHTML
      cleanup()
      return html.replace(/_r_\w+_/g, 'id')
    }
    const [a, b] = [deriveAgentTree(whole, true), deriveAgentTree(kept, true)]
    expect(a.filter((n) => (n.prompt?.length ?? 0) > 2000).length).toBeGreaterThan(0)
    expect(a.filter((n) => (n.lastMessage?.length ?? 0) > 2000).length).toBeGreaterThan(0)
    for (const [i, node] of a.entries()) expect(card(kept, b[i]!)).toBe(card(whole, node))
  })
})
