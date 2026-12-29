import { describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { deriveStatus, openQuestions } from '@shared/status'

/**
 * Plays random sessions in which helpers start helpers, and knows what the events do not say: which helper runs for which
 * call, and which question a person has not answered yet. After every event: while such a question is open, the status is
 * "Needs you", and the list of what is open has it, with its asker and its input. That side is independent of the code.
 *
 * The other way round it may stay "Needs you" for a while, which is counted, but not without a reason: some question has been
 * asked, and since then its asker has sent no event that ends it and no Stop has told that it is gone. A prompt tells nothing: the
 * person can send a message while a question is on screen, and that is played too. What a Stop can tell
 * follows the code's own rule: with a list that is not empty, only of helpers whose callers are all named by a call's end.
 */

/**
 * Esc ends Main's turn. What it does to a question that a background helper has on screen at that moment is known only from
 * Claude Code's documentation, so both readings are played: it stays, or Esc denies that one call and the helper goes on.
 */
type Esc = 'leaves the question of a background helper open' | 'dismisses the question of a background helper'

interface ToolCall {
  id: string
  tool: string
  input: Record<string, unknown>
  /** On screen, not answered. */
  asked: boolean
}
interface Agent {
  id: string
  type: string
  /** The agent whose `Agent` call started it. */
  caller: Agent | undefined
  background: boolean
  alive: boolean
  /** Its `Agent` call has not ended. */
  callOpen: boolean
  /** The end of its call has told its caller its id. */
  named: boolean
  /** Who called it, as far as the events of this process have told. */
  knownCaller?: Agent
  /** How many more helpers it may still call beside those it waits for: parallel `Agent` calls of one message. */
  more: number
  tools: ToolCall[]
}
interface Result {
  lost?: string
  /** "Needs you" without a reason. */
  outlived?: string
  checks: number
  stale: number
  longestStale: number
}

const TOOLS = ['Bash', 'Edit']

function play(seed: number, steps: number, esc: Esc): Result {
  let state = seed * 2_654_435_761 + 1
  const random = (n: number): number => {
    state = Math.imul(state ^ (state >>> 15), 2_246_822_519) + 0x9e37_79b9
    return ((state ^ (state >>> 13)) >>> 0) % n
  }
  const pick = <T,>(list: readonly T[]): T | undefined => list[random(list.length || 1)]

  const events: TdEvent[] = []
  const log: string[] = []
  const main: Agent = { id: 'main', type: '', caller: undefined, background: true, alive: true, callOpen: false, named: false, more: 0, tools: [] }
  const helpers: Agent[] = []
  const handBacks: Agent[] = []
  const lateFailures: Agent[] = []
  const reasons = new Map<Agent, ToolCall>() // asker -> the call whose question may still show
  // What a Stop lists of the helpers that helpers started is not known, so sessions differ: those in the foreground or not, and
  // those in the background always or only when no caller of theirs is left to be listed.
  const listsForeground = random(2) === 0
  const listsNested = random(2) === 0
  let turnOpen = false
  let ids = 0
  const result: Result = { checks: 0, stale: 0, longestStale: 0 }
  let staleRun = 0

  const by = (a: Agent) => (a === main ? {} : { agentId: a.id, agentType: a.type })
  const alive = (): Agent[] => helpers.filter((h) => h.alive)
  const children = (a: Agent): Agent[] => helpers.filter((h) => h.alive && !h.background && h.caller === a)
  const asking = (a: Agent): boolean => a.tools.some((t) => t.asked)
  const waits = (a: Agent): boolean => children(a).length > 0 || helpers.some((h) => h.caller === a && h.callOpen)
  /** An agent starts nothing while it asks, or while it waits for its calls, except the other calls of the same message. */
  const free = (a: Agent): boolean => a.alive && !asking(a) && !waits(a)
  const mayCall = (a: Agent): boolean => free(a) || (a.alive && !asking(a) && a.more > 0)

  function send(what: string, e: Record<string, unknown>): void {
    events.push({ at: events.length + 1, sessionId: 's', ...e } as TdEvent)
    log.push(what)
    const askers = [main, ...helpers].filter((a) => a.alive && asking(a))
    const open = askers.map((a) => a.id)
    const status = deriveStatus(events)
    const list = openQuestions(events)
    result.checks++
    for (const a of askers) {
      const asked = a.tools.find((t) => t.asked)!
      if (!list.some((q) => q.asker === a.id && q.tool === asked.tool && JSON.stringify(q.input) === JSON.stringify(asked.input))) result.lost ??= `seed ${seed}: the list is without ${a.id} and ${asked.tool}, after: ${log.join('; ')}`
    }
    if (list.length > 0 !== (status === 'needs-you')) result.outlived ??= `seed ${seed}: ${list.length} in the list, the status is ${status}, after: ${log.join('; ')}`
    if (open.length > 0 && status !== 'needs-you') result.lost ??= `seed ${seed}: ${open.join(', ')} asks, the status is ${status}, after: ${log.join('; ')}`
    if (status === 'needs-you' && reasons.size === 0) result.outlived ??= `seed ${seed}: nobody asks any more, after: ${log.join('; ')}`
    staleRun = open.length === 0 && status === 'needs-you' ? staleRun + 1 : 0
    if (staleRun > 0) result.stale++
    result.longestStale = Math.max(result.longestStale, staleRun)
  }

  function hasLivingCaller(h: Agent): boolean {
    for (let c = h.caller; c && c !== main; c = c.caller) if (c.alive) return true
    return false
  }
  /** Whether a Stop with this list tells that the helper is gone. */
  function endsWithout(listed: readonly Agent[], a: Agent): boolean {
    for (let at: Agent | undefined = a; at; at = at.knownCaller) {
      if (at === main) return true
      if (listed.includes(at)) return false
    }
    return false
  }
  function die(a: Agent): void {
    a.alive = false
    a.tools = []
    for (const child of children(a)) {
      child.callOpen = false
      die(child)
    }
  }
  function startTool(a: Agent): void {
    const tool: ToolCall = { id: `t${++ids}`, tool: pick(TOOLS)!, input: { command: `c${random(3)}` }, asked: false }
    a.tools.push(tool)
    reasons.delete(a)
    send(`${a.id} starts ${tool.id}`, { kind: 'tool-start', toolUseId: tool.id, tool: tool.tool, input: tool.input, ...by(a) })
    if (random(5) > 2) return
    tool.asked = true
    reasons.set(a, tool)
    send(`${a.id} asks`, { kind: 'permission-request', tool: tool.tool, input: { ...tool.input }, ...(a === main ? {} : { agentId: a.id }) })
    if (random(4) === 0) send('notice', { kind: 'notification', notificationType: 'permission_prompt' })
  }
  function endTool(a: Agent): void {
    const tool = pick(a.tools)
    if (!tool) return
    finishTool(a, tool, random(3) > 0)
  }
  function finishTool(a: Agent, tool: ToolCall, ok: boolean): void {
    a.tools = a.tools.filter((t) => t !== tool)
    if (reasons.get(a) === tool) reasons.delete(a)
    send(`${tool.id} ends`, { kind: 'tool-end', toolUseId: tool.id, tool: tool.tool, ok, ...by(a) })
  }
  const endCall = (h: Agent, ok: boolean): void => {
    h.callOpen = false
    h.named ||= ok
    if (ok) h.knownCaller = h.caller
    send(`call of ${h.id} ${ok ? 'ends' : 'fails'}`, { kind: 'tool-end', toolUseId: `u-${h.id}`, tool: 'Agent', ok, ...(ok && { launchedAgentId: h.id }), ...by(h.caller!) })
  }
  function startHelper(a: Agent): void {
    a.more = waits(a) ? a.more - 1 : random(3)
    // Mostly of one type, as in real sessions: then nothing but the end of a call tells whose helper is whose.
    const h: Agent = { id: `h${++ids}`, type: random(4) > 0 ? 'T0' : 'T1', caller: a, background: random(2) === 0, alive: true, callOpen: true, named: false, more: 0, tools: [] }
    helpers.push(h)
    reasons.delete(a)
    send(`${a.id} calls ${h.id} (${h.type}${h.background ? ', background' : ''})`, { kind: 'tool-start', toolUseId: `u-${h.id}`, tool: 'Agent', input: { subagent_type: h.type }, ...by(a) })
    if (h.background && random(3) > 0) endCall(h, true)
  }
  function stopHelper(h: Agent): void {
    reasons.delete(h)
    send(`${h.id} stops`, { kind: 'helper-stop', agentId: h.id, agentType: h.type })
  }
  function finish(h: Agent): void {
    if (!free(h) || h.tools.length > 0 || (h.background && h.callOpen)) return
    h.alive = false
    stopHelper(h)
    if (!h.background) endCall(h, true)
    else if (h.caller === main) handBacks.push(h)
  }

  function mainStep(): void {
    const quiet = free(main) && main.tools.length === 0
    const roll = random(20)
    if (!turnOpen) {
      if (roll < 8) {
        turnOpen = true
        send('prompt', { kind: 'prompt', text: 'go', fromHelper: false })
      } else if (roll < 10) {
        send('/clear', { kind: 'session-end', reason: 'clear' })
        send('/clear goes on', { kind: 'session-launched', mode: 'clear' })
      } else if (roll === 10) {
        for (const h of alive()) die(h)
        for (const h of helpers) {
          h.callOpen = false
          delete h.knownCaller
        }
        handBacks.length = lateFailures.length = 0
        reasons.clear()
        if (random(2) === 0) send('exit', { kind: 'session-end', reason: 'process-exit' })
        send('resume', { kind: 'session-launched', mode: 'resume' })
      }
      return
    }
    if (roll === 19) send('a message meanwhile', { kind: 'prompt', text: 'and this', fromHelper: false })
    else if (roll < 5 && mayCall(main)) startHelper(main)
    else if (roll < 8 && free(main)) startTool(main)
    else if (roll === 8 && quiet) {
      // Main continues a helper that has finished, with SendMessage: it goes on in the background. That takes its id.
      const old = pick(helpers.filter((h) => !h.alive && h.named && !handBacks.includes(h)))
      if (!old) return
      Object.assign(old, { alive: true, background: true, caller: main })
      log.push(`(main continues ${old.id})`)
    } else if (roll === 9 && quiet) {
      const victim = pick(alive().filter((h) => h.background && !h.callOpen))
      if (!victim) return
      die(victim)
      log.push(`(main ends ${victim.id})`)
      if (random(2) === 0) stopHelper(victim)
    } else if (roll < 13 && quiet) {
      turnOpen = false
      const listed = alive().filter((h) => (h.background ? listsNested || !hasLivingCaller(h) : listsForeground && h.caller !== main))
      reasons.delete(main)
      for (const a of [...reasons.keys()]) if (listed.length === 0 || endsWithout(listed, a)) reasons.delete(a)
      send(`Stop, listing ${listed.map((h) => h.id).join(' ') || 'nobody'}`, { kind: 'turn-stop', backgroundTasks: [{ id: 'dev', type: 'shell', status: 'running' }, ...listed.map((h) => ({ id: h.id, type: 'subagent', status: 'running' }))] })
    } else if (roll === 13 && quiet) {
      turnOpen = false
      reasons.delete(main)
      send('turn fails', { kind: 'turn-failed', error: 'overloaded' })
    } else if (roll === 14) {
      // Esc, or an abort that no event tells of (Claude Code before 2.1.352). Helpers in the background go on.
      const told = random(2) === 0
      if (helpers.some((h) => h.caller === main && h.background && h.callOpen)) return
      for (const h of helpers) if (h.caller === main && h.callOpen && told) lateFailures.push(h)
      die(main)
      main.alive = true
      for (const h of helpers) if (h.caller === main) h.callOpen = false
      turnOpen = false
      if (!told) {
        log.push('(the turn is aborted)')
        return
      }
      reasons.delete(main)
      const denied = esc.startsWith('dismisses') ? alive().flatMap((h) => h.tools.filter((t) => t.asked).map((t) => ({ h, t }))) : []
      for (const { t } of denied) t.asked = false
      send('Esc', { kind: 'interrupt' })
      // Whether an event tells of the call that was denied is not known either.
      for (const { h, t } of denied) {
        if (random(2) === 0) finishTool(h, t, false)
        else h.tools = h.tools.filter((x) => x !== t)
      }
    } else endTool(main)
  }
  function helperStep(h: Agent): void {
    const roll = random(12)
    if (h.background && h.callOpen && roll < 6) endCall(h, true)
    else if (roll < 3 && free(h)) startTool(h)
    else if (roll < 6 && mayCall(h)) startHelper(h)
    else if (roll < 8) finish(h)
    else if (roll === 8 && !h.background && h.callOpen) {
      die(h)
      if (random(3) === 0) stopHelper(h)
      endCall(h, false)
    } else endTool(h)
  }

  for (let step = 0; step < steps && !result.lost && !result.outlived; step++) {
    const roll = random(10)
    const asker = pick([main, ...helpers].filter(asking))
    const back = handBacks[0]
    const late = lateFailures[0]
    if (roll === 0 && asker) for (const t of asker.tools) t.asked = false // the person answers; no event says so
    else if (roll === 1 && back) {
      handBacks.shift()
      turnOpen = true
      send(`hand-back of ${back.id}`, { kind: 'prompt', text: '<agent-message', fromHelper: true })
    } else if (roll === 2 && late) {
      lateFailures.shift()
      endCall(late, false)
    } else if (roll < 5) mainStep()
    else {
      const h = pick(alive())
      if (h) helperStep(h)
    }
  }
  return result
}

describe('a question on screen is never lost, and none outlives its reason', () => {
  it.each<Esc>(['leaves the question of a background helper open', 'dismisses the question of a background helper'])('in random sessions, when Esc %s', (esc) => {
    const runs = Number(process.env['QUESTION_RUNS'] ?? 1_500)
    const total = { checks: 0, stale: 0, longestStale: 0, lost: 0, outlived: 0 }
    const failures: string[] = []
    for (let seed = 1; seed <= runs; seed++) {
      const r = play(seed, 60, esc)
      total.checks += r.checks
      total.stale += r.stale
      total.longestStale = Math.max(total.longestStale, r.longestStale)
      if (r.lost) total.lost++
      if (r.outlived) total.outlived++
      const failure = r.lost ?? r.outlived
      if (failure) failures.push(failure)
    }
    if (process.env['QUESTION_RUNS']) process.stderr.write(`SIM Esc ${esc}, ${runs} sessions: ${JSON.stringify(total)}\n`)
    const shortest = failures.sort((a, b) => a.length - b.length)[0]
    expect(shortest, `of ${runs} sessions ${total.lost} lose a question and in ${total.outlived} one outlives its reason; the shortest`).toBeUndefined()
  })
})
