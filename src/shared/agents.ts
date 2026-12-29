import type { TdEvent } from './events'
import { hasSelfOrCaller, MAIN, typeAskedFor } from './helpersAtWork'
import { processGone, runningTaskIds, type TicketStatus } from './status'
import { clip } from './text'
import { isAppTool } from './watcherTools'

export interface AgentNode {
  id: string
  parentId: string | null
  agentType: string
  description: string
  prompt?: string
  model?: string
  status: 'running' | 'done'
  lastActivity?: string
  startedAt: number
  /** When a helper that had ended last went to work again. */
  resumedAt?: number
  endedAt?: number
  lastMessage?: string
  /** Paths and search patterns the agent's tool calls named, in first-seen order. */
  filesTouched: string[]
  /** The entries of `filesTouched` that came from a `pattern` argument. */
  patterns?: string[]
}

/** When the agent's present or last run began: a helper continued the next day has not run all night. */
export const runStart = (n: Pick<AgentNode, 'startedAt' | 'resumedAt'>): number => n.resumedAt ?? n.startedAt

type ToolStart = Extract<TdEvent, { kind: 'tool-start' }>
type ToolEnd = Extract<TdEvent, { kind: 'tool-end' }>

/** What is known of the `Agent` call a helper runs for: its start, and its end when that end named the helper. */
interface Launch {
  start?: ToolStart
  end?: ToolEnd
}

/** What names a file or a search in the input of a tool call. */
export const FILE_KEYS = ['file_path', 'path', 'pattern'] as const
const MAX_ACTIVITY = 80

function firstStringArg(input: Record<string, unknown>): string {
  for (const v of Object.values(input)) if (typeof v === 'string') return v
  return ''
}

/** The tool a helper hands its report over with; its SubagentStop then carries no last message. */
const HANDBACK_TOOL = 'SubagentHandback'
const INTERNAL_TOOLS = new Set([HANDBACK_TOOL, 'ToolSearch'])
const MCP_TOOL = /^mcp__.+?__(.+)$/

/**
 * One line for what a tool call is doing, "Read /a.ts". Null for plumbing that says nothing about the
 * work (SubagentHandback, ToolSearch, this app's own MCP tools), so callers keep the earlier activity.
 * Other MCP tools show as their bare tool name.
 */
export function describeActivity(tool: string, input: Record<string, unknown>): string | null {
  if (INTERNAL_TOOLS.has(tool) || isAppTool(tool)) return null
  const name = MCP_TOOL.exec(tool)?.[1] ?? tool
  return `${name} ${firstStringArg(input)}`.trim()
}

function strInput(start: ToolStart | undefined, key: string): string | undefined {
  const v = start?.input[key]
  return typeof v === 'string' ? v : undefined
}

/** The helper that made the call a helper runs for; undefined when Main did, or when the call is not known. */
const callerOf = (launch: Launch | undefined): string | undefined => launch?.end?.agentId ?? launch?.start?.agentId

/** Whether a helper goes on after a Stop: it lists the helper or, at any level, its caller. A helper started by another need not be listed itself. */
const goesOnAfter = (listed: ReadonlySet<string>, id: string, launches: ReadonlyMap<string, Launch>): boolean => hasSelfOrCaller(listed, id, (h) => callerOf(launches.get(h)))

/**
 * The helpers on the map, each with the `Agent` call it runs for as far as that is known.
 *
 * Proof: the end of a call that succeeds names its helper; no event says it earlier. Until then the call is a guess, made
 * again from the whole list each time, so what is known by now corrects what was guessed before. In the order they show,
 * each helper gets the oldest call that can be its own:
 * - it asks for the helper's type, and was open when the helper first showed: started, not ended, and its caller not over;
 * - its end names no other helper, and no helper that showed earlier has it;
 * - it did not fail before the helper's latest tool call: a helper that goes on does not run for a failed call.
 *
 * `createHelpersAtWork` in helpersAtWork.ts guesses for the status, and otherwise: there it is the latest open call of another
 * helper.
 *
 * For the last point `lastCallAt` looks ahead over the whole list: a tool call that comes after the guess can disprove it.
 *
 * A helper with no such call is on the map all the same, without a call, when an earlier call launched its type. A type no
 * call launched is one of Claude Code's own helpers and stays hidden.
 *
 * Cost: a helper looks through the calls of its type open when it shows, and calls close with the turn. So the time grows with
 * the events, times the calls of one type in flight at once, which are few.
 */
function matchHelpers(events: readonly TdEvent[]): Map<string, Launch> {
  const launches = new Map<string, Launch>()
  const starts = new Map<string, ToolStart>()
  const named = new Set<string>() // calls whose end names a helper
  const failedAt = new Map<string, number>() // call -> index of its failure
  const lastCallAt = new Map<string, number>() // helper -> index of its latest tool call
  events.forEach((e, i) => {
    if (e.kind === 'tool-start') {
      if (e.agentId) lastCallAt.set(e.agentId, i)
      if (e.tool === 'Agent') starts.set(e.toolUseId, e)
    } else if (e.kind === 'tool-end' && e.tool === 'Agent') {
      if (e.ok === false) failedAt.set(e.toolUseId, i)
      if (!e.launchedAgentId) return
      named.add(e.toolUseId)
      if (!launches.has(e.launchedAgentId)) launches.set(e.launchedAgentId, { start: starts.get(e.toolUseId), end: e })
    }
  })

  // The open calls nobody has, oldest first, by the type they ask for; every type asked for so far has an entry.
  const open = new Map<string, Map<string, ToolStart>>()
  const callsOf = new Map<string, ToolStart[]>() // caller -> the calls it made since it last was over

  const openCall = (call: ToolStart): void => {
    const type = typeAskedFor(call)
    let calls = open.get(type)
    if (!calls) open.set(type, (calls = new Map()))
    if (named.has(call.toolUseId)) return
    calls.set(call.toolUseId, call)
    const caller = call.agentId ?? MAIN
    const made = callsOf.get(caller)
    if (made) made.push(call)
    else callsOf.set(caller, [call])
  }
  const closeCall = (call: ToolStart): void => void open.get(typeAskedFor(call))?.delete(call.toolUseId)
  /** A call does not outlive the turn, or the helper, that made it. */
  const callerOver = (caller: string): void => {
    callsOf.get(caller)?.forEach(closeCall)
    callsOf.delete(caller)
  }
  const show = (id: string, type: string | undefined): void => {
    const calls = type ? open.get(type) : undefined
    if (launches.has(id) || !calls) return
    const lastCall = lastCallAt.get(id) ?? -1
    for (const start of calls.values()) {
      if ((failedAt.get(start.toolUseId) ?? Infinity) < lastCall) continue
      closeCall(start)
      launches.set(id, { start })
      return
    }
    launches.set(id, {})
  }

  for (const e of events) {
    switch (e.kind) {
      case 'tool-start':
        // The helper first: a call it makes is never the one it runs for.
        if (e.agentId) show(e.agentId, e.agentType)
        if (e.tool === 'Agent') openCall(e)
        break
      case 'tool-end': {
        if (e.agentId) show(e.agentId, e.agentType)
        const start = starts.get(e.toolUseId)
        if (start) closeCall(start)
        break
      }
      case 'helper-stop':
        show(e.agentId, e.agentType)
        callerOver(e.agentId)
        break
      case 'turn-stop': {
        const listed = runningTaskIds(e)
        for (const caller of [...callsOf.keys()]) if (!goesOnAfter(listed, caller, launches)) callerOver(caller)
        break
      }
      case 'interrupt':
      case 'turn-failed':
        callerOver(MAIN)
        break
      case 'session-launched':
      case 'session-end':
        for (const caller of processGone(e) ? [...callsOf.keys()] : [MAIN]) callerOver(caller)
        break
      default:
    }
  }
  return launches
}

/**
 * Builds the agent tree from events. The first element is the root, id 'main'.
 *
 * A helper runs from its first event until its own stop, the failure of the call it runs for, a turn-stop that lists neither
 * it nor a caller of it, or the end of the process. A tool call of its own after that opens it again.
 *
 * `ended`: the ticket's process is gone, which the events do not say when the app was quit.
 */
export function deriveAgentTree(events: readonly TdEvent[], ended = false): AgentNode[] {
  const root: AgentNode = {
    id: MAIN,
    parentId: null,
    agentType: 'main',
    description: 'Main session',
    status: 'running',
    startedAt: events[0]?.at ?? 0,
    filesTouched: []
  }
  const nodes = new Map<string, AgentNode>([[MAIN, root]])
  const files = new Map<string, Set<string>>([[MAIN, new Set()]])
  const launches = matchHelpers(events)
  const helperOf = new Map<string, string>() // call -> the helper that runs for it
  for (const [id, { start }] of launches) if (start) helperOf.set(start.toolUseId, id)

  const running = new Set<AgentNode>() // helpers only
  const lastSeenAt = new Map<string, number>() // helper -> its latest event

  const ensure = (id: string, type: string | undefined, at: number): AgentNode | undefined => {
    const known = nodes.get(id)
    if (known) return known
    const launch = launches.get(id)
    if (!launch) return undefined
    const { start } = launch
    const caller = callerOf(launch)
    const node: AgentNode = {
      id,
      parentId: caller && launches.has(caller) ? caller : MAIN,
      agentType: start ? typeAskedFor(start) : type || 'general-purpose',
      description: strInput(start, 'description') ?? '',
      status: 'running',
      startedAt: start?.at ?? at,
      filesTouched: []
    }
    const prompt = strInput(start, 'prompt')
    if (prompt !== undefined) node.prompt = prompt
    const model = strInput(start, 'model')
    if (model !== undefined) node.model = model
    nodes.set(id, node)
    files.set(id, new Set())
    running.add(node)
    return node
  }
  const close = (node: AgentNode, at: number): void => {
    running.delete(node)
    node.status = 'done'
    node.endedAt = at
  }
  /** For an end nobody reported: found out later, so the time of finding out would count hours in which nothing ran. */
  const closeUnreported = (node: AgentNode): void => close(node, lastSeenAt.get(node.id) ?? node.startedAt)

  for (const e of events) {
    if ('agentId' in e && e.agentId) lastSeenAt.set(e.agentId, e.at)
    if (e.kind === 'tool-start') {
      const node = ensure(e.agentId ?? MAIN, e.agentType, e.at)
      if (!node) continue
      if (node.status === 'done' && node !== root) {
        running.add(node)
        node.status = 'running'
        node.resumedAt = e.at
        delete node.endedAt
      }
      const activity = describeActivity(e.tool, e.input)
      if (activity !== null) node.lastActivity = clip(activity, MAX_ACTIVITY)
      if (e.agentId && !node.model && e.model) node.model = e.model
      const report = e.agentId && e.tool === HANDBACK_TOOL ? strInput(e, 'message') : undefined
      if (report) node.lastMessage = report
      const seen = files.get(node.id)
      for (const k of FILE_KEYS) {
        const v = e.input[k]
        if (typeof v === 'string' && v && seen && !seen.has(v)) {
          seen.add(v)
          node.filesTouched.push(v)
          if (k === 'pattern') (node.patterns ??= []).push(v)
        }
      }
    } else if (e.kind === 'tool-end') {
      if (e.agentId) ensure(e.agentId, e.agentType, e.at)
      if (e.tool !== 'Agent') continue
      if (e.launchedAgentId) ensure(e.launchedAgentId, undefined, e.at)
      // A failed call names no helper: the one matched to it is over, unless its own stop said so first.
      const node = e.ok === false ? nodes.get(helperOf.get(e.toolUseId) ?? '') : undefined
      if (node && running.has(node)) close(node, e.at)
    } else if (e.kind === 'helper-stop') {
      const node = ensure(e.agentId, e.agentType, e.at)
      if (!node || node === root) continue
      close(node, e.at)
      if (e.lastMessage !== undefined) node.lastMessage = e.lastMessage
    } else if (e.kind === 'turn-stop') {
      if (e.lastMessage !== undefined) root.lastMessage = e.lastMessage
      const listed = runningTaskIds(e)
      for (const node of running) if (!goesOnAfter(listed, node.id, launches)) closeUnreported(node)
    } else if (e.kind === 'session-end') {
      root.status = 'done'
      root.endedAt = e.at
      if (processGone(e)) for (const node of running) close(node, e.at)
    } else if (processGone(e)) {
      for (const node of running) closeUnreported(node)
    }
  }
  if (ended) for (const node of running) closeUnreported(node)
  return [...nodes.values()]
}

export interface ToolTick {
  at: number
  tool: string
}

/** Each agent's tool calls in event order, keyed by agent id ('main' for calls with none). Agent ids no helper owns are ignored. */
export function toolTicks(events: readonly TdEvent[]): Map<string, ToolTick[]> {
  const known = new Set(deriveAgentTree(events).map((n) => n.id))
  const ticks = new Map<string, ToolTick[]>()
  for (const e of events) {
    if (e.kind !== 'tool-start') continue
    const id = e.agentId ?? MAIN
    if (!known.has(id)) continue
    const list = ticks.get(id)
    if (list) list.push({ at: e.at, tool: e.tool })
    else ticks.set(id, [{ at: e.at, tool: e.tool }])
  }
  return ticks
}

export interface TimelineBar {
  id: string
  label: string
  start: number
  end: number
  running: boolean
}

/**
 * One bar per helper (not Main), in start order. A helper with no `startedAt` starts at its first tick. A running bar
 * ends at `now`; a finished one at `endedAt`, else its last tick.
 */
export function timelineBars(
  tree: ReadonlyArray<Omit<AgentNode, 'startedAt'> & { startedAt?: number }>,
  ticks: ReadonlyMap<string, readonly ToolTick[]>,
  now: number
): TimelineBar[] {
  return tree
    .filter((n) => n.parentId !== null)
    .map((n) => {
      const own = ticks.get(n.id) ?? []
      const start = n.startedAt ?? own[0]?.at ?? now
      const running = n.status === 'running'
      const end = running ? now : Math.max(start, n.endedAt ?? own[own.length - 1]?.at ?? start)
      return { id: n.id, label: n.description || n.agentType, start, end, running }
    })
    .sort((a, b) => a.start - b.start)
}

/** The fixed time scale never drops below this; a longer span scrolls instead of squeezing. */
export const MIN_PX_PER_SEC = 4

/** Browsers lay out elements only up to a size limit (tens of millions of px); the track never gets near it. */
export const MAX_TIMELINE_WIDTH_PX = 200_000

const DAY_SEC = 86_400

/**
 * Fills the viewport while the whole span fits at 4 px/s or more; otherwise 4 px/s and a scrollable width, capped at
 * `MAX_TIMELINE_WIDTH_PX`: a longer span (14 hours and more, or a skewed clock) coarsens the scale instead, to that of
 * the whole days it has begun, so that no tick moves while a session runs, except when a new day begins. A bad span
 * (not finite, or negative) uses the viewport width.
 */
export function timelineScale(spanMs: number, viewportPx: number): { pxPerSec: number; widthPx: number } {
  const spanSec = Number.isFinite(spanMs) ? Math.max(0, spanMs) / 1000 : 0
  if (spanSec * MIN_PX_PER_SEC <= viewportPx) {
    return { pxPerSec: spanSec > 0 ? Math.max(MIN_PX_PER_SEC, viewportPx / spanSec) : MIN_PX_PER_SEC, widthPx: viewportPx }
  }
  if (spanSec * MIN_PX_PER_SEC > MAX_TIMELINE_WIDTH_PX) {
    const daysSec = Math.ceil(spanSec / DAY_SEC) * DAY_SEC
    return { pxPerSec: MAX_TIMELINE_WIDTH_PX / daysSec, widthPx: MAX_TIMELINE_WIDTH_PX * (spanSec / daysSec) }
  }
  return { pxPerSec: MIN_PX_PER_SEC, widthPx: spanSec * MIN_PX_PER_SEC }
}

/** Marks stand only on whole steps of this many ms. */
export const MARK_STEP_MS = 10_000
const NICE_INTERVALS_MS = [MARK_STEP_MS, 30_000, 60_000, 120_000, 300_000, 600_000, 1_800_000, 3_600_000, 7_200_000]
const MIN_MARK_GAP_PX = 60
/** On the widest track this many marks are at most 400 px apart, so a narrow window shows one wherever it is scrolled. */
const MAX_MARKS = 1_000

function markLabel(ms: number): string {
  const s = Math.round(ms / 1000)
  const m = Math.floor(s / 60)
  const h = Math.floor(m / 60)
  if (h > 0) return m % 60 === 0 ? `${h}h` : `${h}h ${m % 60}m`
  if (m > 0) return s % 60 === 0 ? `${m}m` : `${m}m ${s % 60}s`
  return `${s}s`
}

/** Labelled axis marks from 0 to the span, at the smallest "nice" interval that leaves 60 px between marks. */
export function axisTicks(spanMs: number, pxPerSec: number): Array<{ at: number; label: string }> {
  let interval = NICE_INTERVALS_MS.find((i) => (i / 1000) * pxPerSec >= MIN_MARK_GAP_PX) ?? NICE_INTERVALS_MS[NICE_INTERVALS_MS.length - 1]!
  // Past the table (days of span), keep doubling so the axis never grows unbounded.
  while (spanMs / interval > MAX_MARKS) interval *= 2
  const marks: Array<{ at: number; label: string }> = []
  for (let at = 0; at <= spanMs; at += interval) marks.push({ at, label: markLabel(at) })
  return marks
}

/**
 * When Main last did something: its own prompt, tool call, turn end, question or session start or end. Never a helper's
 * event, and never Claude Code's notice that it is waiting (a notification other than a permission prompt), which comes
 * a while after the turn and would stretch an idle bar, as a change of the model by the user would.
 */
export function lastMainEventAt(events: readonly TdEvent[]): number | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]
    if (!e || ('agentId' in e && e.agentId)) continue
    if ((e.kind === 'prompt' && e.fromHelper) || e.kind === 'model-switched') continue
    if (e.kind === 'notification' && e.notificationType !== 'permission_prompt') continue
    return e.at
  }
  return undefined
}

/** What Main's lane needs beyond the tree: the ticket's status and when Main last did something (lastMainEventAt). */
export interface MainLane {
  status: TicketStatus
  lastAt?: number
}

/**
 * The timeline's lanes: Main first, then one per helper in start order. Main starts at the session's first event (or
 * its first tick). While the session is busy (Main working, or its helpers running) its bar is open to `now`, never
 * short of Main's last event; otherwise it ends at Main's last event. It pulses only while Main itself is working
 * (final review I4: the live pulse only on running items). The ticket's status decides, not the tree's Main node: a
 * ticket's events span its sessions, and the tree marks Main done at the first session end, /clear and Resume included.
 */
export function timelineLanes(tree: readonly AgentNode[], ticks: ReadonlyMap<string, readonly ToolTick[]>, now: number, main: MainLane): TimelineBar[] {
  const root = tree.find((n) => n.parentId === null)
  const lanes = timelineBars(tree, ticks, now)
  if (!root) return lanes
  const own = ticks.get('main') ?? []
  const start = Math.min(root.startedAt, own[0]?.at ?? root.startedAt)
  const last = Math.max(start, main.lastAt ?? root.endedAt ?? own[own.length - 1]?.at ?? start)
  const busy = main.status === 'working' || main.status === 'helpers-running'
  return [{ id: 'main', label: 'Main session', start, end: busy ? Math.max(now, last) : last, running: busy && main.status === 'working' }, ...lanes]
}
