// Agent tree → diagram graph, plus the small facts the Agents tab shows. Pure: no React, no layout.
import { describeActivity, lastMainEventAt, runStart, type AgentNode } from '@shared/agents'
import { clip } from '@shared/text'
import type { DiagramEdge, DiagramGraph, DiagramNode, Tone } from '@shared/diagram/types'
import { capNodes, repointEdges } from '@shared/diagram/visible'
import type { TdEvent } from '@shared/events'
import type { ReportedModel } from '@shared/modelChoice'
import type { TicketStatus } from '@shared/status'
import type { IconName } from '../shell/Icon'

export interface AgentsDiagramOptions {
  /** More than this many done helpers of one type under one parent fold into a single node. Default 4. */
  foldDoneAbove?: number
  /** Fold ids the user has expanded; those helpers are drawn individually. */
  expanded?: ReadonlySet<string>
  /** Text, tone and HUD label of the Main node, which the tree alone cannot know. */
  main?: { sublabel?: string; tone: Tone; hud?: string }
  /**
   * At most this many cards; the rest fold into one "+N" bubble. Main and running helpers always stay, then the
   * done helpers on the way to running work, so the thread stays joined up. Default 60, the Graph tab's cap.
   */
  cap?: number
  /** The time running helpers' durations count to; without it they show none. */
  now?: number
}

export const DEFAULT_FOLD_ABOVE = 4
export const DEFAULT_CAP = 60
const MAX_MAIN_ACTIVITY = 60
const MAX_ACTIVITY = 80
const MAIN_ID = 'main'
const RUNNING_STATUSES: readonly TicketStatus[] = ['working', 'helpers-running', 'needs-you']

export const foldId = (parentId: string, agentType: string): string => `fold:${parentId}:${agentType}`
export const isFoldId = (id: string): boolean => id.startsWith('fold:')

function helperSublabel(n: AgentNode): string | undefined {
  const parts = [n.description, n.lastActivity].filter((p): p is string => !!p)
  return parts.length > 0 ? parts.join(' · ') : undefined
}

/** How long a helper ran, or has been running until `now`; undefined for a running helper without `now`. */
function helperDuration(n: AgentNode, now: number | undefined): string | undefined {
  if (n.endedAt !== undefined) return formatDuration(n.endedAt - runStart(n))
  return now !== undefined ? formatDuration(now - runStart(n)) : undefined
}

export function agentsToDiagram(tree: readonly AgentNode[], opts: AgentsDiagramOptions = {}): DiagramGraph {
  const limit = opts.foldDoneAbove ?? DEFAULT_FOLD_ABOVE
  const expanded = opts.expanded ?? new Set<string>()

  // Which done helpers fold, per (parent, type).
  const groups = new Map<string, AgentNode[]>()
  for (const n of tree) {
    if (n.parentId === null || n.status !== 'done') continue
    const k = foldId(n.parentId, n.agentType)
    groups.set(k, [...(groups.get(k) ?? []), n])
  }
  const folded = new Map<string, string>() // helper id -> fold id
  const foldCounts = new Map<string, number>()
  for (const [k, members] of groups) {
    if (members.length <= limit || expanded.has(k)) continue
    foldCounts.set(k, members.length)
    for (const m of members) folded.set(m.id, k)
  }
  const resolve = (id: string): string => folded.get(id) ?? id

  const nodes: DiagramNode[] = []
  const placed = new Set<string>()
  for (const n of tree) {
    const f = folded.get(n.id)
    if (f !== undefined) {
      if (placed.has(f)) continue
      placed.add(f)
      nodes.push({
        id: f,
        kind: 'item',
        tone: 'done',
        label: `${n.agentType} ×${foldCounts.get(f) ?? 0} done`,
        sublabel: 'click to expand',
        meta: { fold: f }
      })
      continue
    }
    if (n.parentId === null) {
      nodes.push({
        id: n.id,
        kind: 'item',
        label: 'Main session',
        tone: opts.main?.tone ?? (n.status === 'running' ? 'running' : 'done'),
        primary: true,
        ...(opts.main?.sublabel ? { sublabel: opts.main.sublabel } : {}),
        ...(opts.main?.hud ? { hud: opts.main.hud } : {}),
        meta: { agentId: n.id }
      })
      continue
    }
    const sub = helperSublabel(n)
    const aside = helperDuration(n, opts.now)
    nodes.push({
      id: n.id,
      kind: 'item',
      label: n.agentType,
      labelStyle: 'tag',
      tone: n.status === 'running' ? 'running' : 'done',
      ...(sub !== undefined ? { sublabel: sub } : {}),
      ...(aside !== undefined ? { aside } : {}),
      meta: { agentId: n.id }
    })
  }

  // Parent → helper, re-pointed into folds and merged by the shared step.
  const treeEdges: DiagramEdge[] = tree.flatMap((n) => (n.parentId === null ? [] : [{ id: `${n.parentId}->${n.id}`, source: n.parentId, target: n.id }]))
  const edges = repointEdges(treeEdges, (e) => [resolve(e.source), resolve(e.target)])

  // The cap keeps Main and running helpers whatever it costs, then what leads to them (folds included).
  const running = new Set(tree.filter((n) => n.parentId !== null && n.status === 'running').map((n) => n.id))
  const roots = new Set(tree.filter((n) => n.parentId === null).map((n) => n.id))
  const parentOf = new Map(tree.map((n) => [n.id, n.parentId]))
  const towardRunning = new Set<string>()
  for (const id of running) {
    const seen = new Set<string>()
    for (let p = parentOf.get(id); p && !seen.has(p); p = parentOf.get(p)) {
      seen.add(p)
      towardRunning.add(resolve(p))
    }
  }
  const capped = capNodes({ nodes, edges }, opts.cap ?? DEFAULT_CAP, (node) =>
    roots.has(node.id) || running.has(node.id) ? Infinity : towardRunning.has(node.id) ? 1 : 0
  )

  // Ids name the endpoints, so they stay stable. An edge is live when it leads to a running helper; running helpers
  // are never folded or capped, so this holds after every re-pointing.
  return {
    nodes: capped.nodes,
    edges: capped.edges.map((e) => ({ ...e, id: `${e.source}->${e.target}`, ...(running.has(e.target) ? { live: true } : {}) }))
  }
}

/** What the Main node says: its latest own real tool call, or the status once it is waiting or over. */
export function mainSublabel(events: readonly TdEvent[], status: TicketStatus, statusText: string): string {
  if (status === 'your-turn' || status === 'ended') return statusText
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (e?.kind !== 'tool-start' || e.agentId) continue
    const activity = describeActivity(e.tool, e.input)
    if (activity !== null) return clip(activity, MAX_MAIN_ACTIVITY)
  }
  return statusText
}

export function mainTone(status: TicketStatus, hasEvents: boolean): Tone {
  if (RUNNING_STATUSES.includes(status)) return 'running'
  return hasEvents ? 'done' : 'queued'
}

/**
 * Main as the Tree and its own card show it. The event tree cannot tell: a ticket's events span its sessions, and only the
 * ticket's status knows whether Main works now. As on its Timeline lane, Main runs only while it works itself, and its time
 * ends at its last event otherwise. The time is that of the current session (since the last session-launched event), as in the HUD.
 */
export function mainNow(root: AgentNode, events: readonly TdEvent[], status: TicketStatus): AgentNode {
  let startedAt = root.startedAt
  for (const e of events) if (e.kind === 'session-launched') startedAt = e.at
  const main: AgentNode = { ...root, status: 'running', startedAt }
  delete main.endedAt
  if (status === 'working') return main
  return { ...main, status: 'done', endedAt: Math.max(startedAt, lastMainEventAt(events) ?? startedAt) }
}

/**
 * The model and effort that this process of Claude Code reported last for its main session; null for what it has not said. What the
 * process before it had is left out: a Resume can ask for others. `refusal`: Claude Code's own words about a model it could not
 * use, until something newer is known.
 */
export function latestSettings(events: readonly TdEvent[]): ReportedModel & { refusal?: string } {
  let model: string | null = null
  let effort: string | null = null
  let refusal: string | undefined
  let isLatest = true
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!
    if (e.kind === 'session-launched' && e.mode !== 'clear') break
    if (e.kind === 'turn-failed' && isLatest) refusal = e.message
    if (e.kind === 'model-switched') model ??= e.model
    if (e.kind === 'turn-stop' || (e.kind === 'tool-start' && !e.agentId)) {
      model ??= e.model || null
      effort ??= e.effort || null
    }
    if (e.kind === 'turn-failed' || e.kind === 'prompt' || e.kind === 'model-switched' || e.kind === 'turn-stop') isLatest = false
  }
  return { model, effort, ...(refusal !== undefined && { refusal }) }
}

/**
 * The HUD over Main: "12 MIN · 41 TOOL CALLS", from event times and tool-start events only (never the clock). The
 * minutes span the current session (since the last session-launched event), so a ticket resumed the next day does not
 * read as a day of work; the call count stays ticket-wide.
 */
export function hudFacts(events: readonly TdEvent[], status: TicketStatus): string | null {
  if (events.length === 0 || status === 'not-started') return null
  let first = Infinity
  let last = -Infinity
  let calls = 0
  for (const e of events) {
    if (e.kind === 'session-launched') {
      first = Infinity
      calls = 0
    }
    first = Math.min(first, e.at)
    last = Math.max(last, e.at)
    if (e.kind === 'tool-start') calls++
  }
  const minutes = Math.floor((last - first) / 60_000)
  return `${minutes < 1 ? '<1' : minutes} MIN · ${calls} TOOL ${calls === 1 ? 'CALL' : 'CALLS'}`
}

const TOOL_ICON: Record<string, IconName> = {
  Read: 'file',
  Edit: 'pencil',
  MultiEdit: 'pencil',
  Write: 'pencil',
  NotebookEdit: 'pencil',
  Bash: 'terminal',
  Grep: 'search',
  Glob: 'search',
  Agent: 'bot',
  Task: 'bot'
}

const ownedBy = (e: Extract<TdEvent, { kind: 'tool-start' }>, agentId: string): boolean => (e.agentId ?? MAIN_ID) === agentId

/** An agent's last `n` activities (Main's are the calls with no agent id), newest first; plumbing calls are skipped. */
export function latestActivities(events: readonly TdEvent[], agentId: string, n = 3): Array<{ icon: IconName; text: string; at: number }> {
  const out: Array<{ icon: IconName; text: string; at: number }> = []
  for (let i = events.length - 1; i >= 0 && out.length < n; i--) {
    const e = events[i]
    if (e?.kind !== 'tool-start' || !ownedBy(e, agentId)) continue
    const text = describeActivity(e.tool, e.input)
    if (text !== null) out.push({ icon: TOOL_ICON[e.tool] ?? 'wrench', text: clip(text, MAX_ACTIVITY), at: e.at })
  }
  return out
}

/**
 * How many tool calls an agent made: a helper all of its own, also those before a Resume or a /clear; Main those of the
 * current session (since the last session-launched event), as the HUD counts.
 */
export function toolCallCount(events: readonly TdEvent[], agentId: string): number {
  let calls = 0
  for (const e of events) {
    if (e.kind === 'session-launched' && agentId === MAIN_ID) calls = 0
    else if (e.kind === 'tool-start' && ownedBy(e, agentId)) calls++
  }
  return calls
}

export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  const m = Math.floor(s / 60)
  return m > 0 ? `${m}m ${s % 60}s` : `${s}s`
}

export const isAbsolutePath = (p: string): boolean => p.startsWith('/') || /^[A-Za-z]:[\\/]/.test(p)
