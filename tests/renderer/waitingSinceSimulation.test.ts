import { describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { waitingSince } from '../../src/renderer/src/store'

/**
 * `waitingSince` finds the question that has waited longest by asking `deriveStatus` about shorter logs. Here random sessions
 * keep their own record of when each question was asked and which event dealt with it, and after every event the two must
 * agree. An answer sends no event, so for both a question is open until the event that shows it.
 *
 * Each helper has a type of its own, so that it is certain which call it runs for; what the status does when it is not is the
 * matter of tests/shared/questionsSimulation.test.ts. One rule of the status is in the record too (createGoneHelpers): a helper
 * that a Stop has listed by itself runs on its own from then on, so what becomes of its caller tells nothing about it.
 */

interface Call {
  id: string
  tool: string
  input: Record<string, unknown>
  asked: boolean
}
interface Agent {
  id: string
  caller: Agent | undefined
  background: boolean
  alive: boolean
  /** By a Stop, although its caller waits for it. */
  listed: boolean
  /** The caller, once the end of the helper's `Agent` call has named the two. */
  knownCaller?: Agent
  calls: Call[]
}
/** `call`: none for a question whose event does not say who asks. */
interface Question {
  at: number
  asker: Agent | undefined
  call?: Call
}
interface Result {
  wrong?: string
  checks: number
  /** Checks with a question open, and with more than one. */
  open: number
  several: number
}

function play(seed: number, steps: number): Result {
  let state = seed * 2_654_435_761 + 1
  const random = (n: number): number => {
    state = Math.imul(state ^ (state >>> 15), 2_246_822_519) + 0x9e37_79b9
    return ((state ^ (state >>> 13)) >>> 0) % n
  }
  const pick = <T,>(list: readonly T[]): T | undefined => list[random(list.length || 1)]

  const events: TdEvent[] = []
  const log: string[] = []
  const main: Agent = { id: 'main', caller: undefined, background: true, alive: true, listed: false, calls: [] }
  let helpers: Agent[] = []
  let questions: Question[] = []
  let handBacks: Agent[] = []
  /** Helpers that went with a turn that was cut off, and no event has told of it yet. */
  let cutOff: Agent[] = []
  let turnOpen = false
  let ids = 0
  // Whether a Stop also lists the helpers that other helpers wait for is not known, so sessions differ.
  const listsForeground = random(2) === 0
  const result: Result = { checks: 0, open: 0, several: 0 }

  const by = (a: Agent) => (a === main ? {} : { agentId: a.id, agentType: `type-${a.id}` })
  const waitsFor = (a: Agent): Agent[] => helpers.filter((h) => h.alive && !h.background && h.caller === a)
  /** Nothing of the agent's is on its way, so it can start something. */
  const free = (a: Agent): boolean => a.alive && a.calls.length === 0 && waitsFor(a).length === 0 && (a !== main || turnOpen)
  const dealtWith = (gone: (q: Question) => boolean): void => void (questions = questions.filter((q) => !gone(q)))
  const ofNobody = (q: Question): boolean => q.asker === undefined

  function send(what: string, e: Record<string, unknown>): void {
    events.push({ at: events.length + 1, sessionId: 's', ...e } as TdEvent)
    log.push(what)
    const since = questions.length > 0 ? Math.min(...questions.map((q) => q.at)) : undefined
    const found = waitingSince(events)
    if (found !== since) result.wrong ??= `seed ${seed}: open since ${since}, found ${found}, after: ${log.join('; ')}`
    result.checks++
    if (since !== undefined) result.open++
    if (questions.length > 1) result.several++
  }
  const next = (): number => events.length + 1

  /** The helper is gone, and with it those it waits for. Gives those of them that are known to be, once the end of `a` is. */
  function die(a: Agent): Agent[] {
    const inner = waitsFor(a).flatMap(die)
    a.alive = false
    a.calls = []
    return a.listed ? [] : [a, ...inner]
  }
  /** Main's turn is over: whoever ran inside it is gone. */
  function mainIsOver(): void {
    const gone = new Set<Agent | undefined>([main, ...cutOff, ...waitsFor(main).flatMap(die)])
    cutOff = []
    main.calls = []
    dealtWith((q) => ofNobody(q) || gone.has(q.asker))
  }
  function startCalls(a: Agent): void {
    for (let n = 1 + random(3); n > 0; n--) {
      const call: Call = { id: `t${++ids}`, tool: pick(['Bash', 'Edit'])!, input: { command: `c${ids}` }, asked: false }
      a.calls.push(call)
      dealtWith((q) => ofNobody(q) || q.asker === a)
      send(`${a.id} starts ${call.id}`, { kind: 'tool-start', toolUseId: call.id, tool: call.tool, input: call.input, ...by(a) })
    }
  }
  function ask(a: Agent): void {
    const call = pick(a.calls)
    if (!call) return
    // Asked about again, it still waits since the first time.
    if (!call.asked) questions.push({ at: next(), asker: a, call })
    call.asked = true
    send(`${a.id} asks about ${call.id}`, { kind: 'permission-request', tool: call.tool, input: { ...call.input }, ...(a === main ? {} : { agentId: a.id }) })
  }
  function endCall(a: Agent): void {
    const call = pick(a.calls)
    if (!call) return
    a.calls = a.calls.filter((c) => c !== call)
    dealtWith((q) => ofNobody(q) || q.call === call)
    send(`${call.id} ends`, { kind: 'tool-end', toolUseId: call.id, tool: call.tool, ok: random(4) > 0, ...by(a) })
  }
  function endOfHelpersCall(h: Agent, ok: boolean): void {
    if (ok) h.knownCaller = h.caller
    dealtWith(ofNobody)
    send(`the call of ${h.id} ${ok ? 'ends' : 'fails'}`, { kind: 'tool-end', toolUseId: `u-${h.id}`, tool: 'Agent', ok, ...(ok && { launchedAgentId: h.id }), ...by(h.caller!) })
  }
  function startHelper(a: Agent): void {
    const h: Agent = { id: `h${++ids}`, caller: a, background: random(2) === 0, alive: true, listed: false, calls: [] }
    dealtWith((q) => ofNobody(q) || q.asker === a)
    send(`${a.id} calls ${h.id}${h.background ? ' in the background' : ''}`, { kind: 'tool-start', toolUseId: `u-${h.id}`, tool: 'Agent', input: { subagent_type: `type-${h.id}` }, ...by(a) })
    helpers.push(h)
    if (h.background) endOfHelpersCall(h, true)
  }
  function finish(h: Agent): void {
    h.alive = false
    dealtWith((q) => q.asker === h)
    send(`${h.id} stops`, { kind: 'helper-stop', agentId: h.id, agentType: `type-${h.id}` })
    if (!h.background) endOfHelpersCall(h, true)
    else if (h.caller === main) handBacks.push(h)
  }
  function fail(h: Agent): void {
    const gone = new Set<Agent | undefined>(die(h))
    dealtWith((q) => gone.has(q.asker))
    endOfHelpersCall(h, false)
  }
  /** Whether a Stop that lists `listed` tells that a dead helper is gone: itself, or through the one that waited for it. */
  function told(a: Agent, listed: readonly Agent[]): boolean {
    if (listed.length === 0) return true
    for (let at: Agent | undefined = a; at; at = at.knownCaller) {
      if (at === main) return true
      if (listed.includes(at)) return false
    }
    return !a.background && !a.listed && a.caller !== undefined && !a.caller.alive && told(a.caller, listed)
  }
  function stop(): void {
    turnOpen = false
    const listed = helpers.filter((h) => h.alive && (h.background || listsForeground))
    for (const h of listed) h.listed = !h.background
    mainIsOver()
    dealtWith((q) => q.asker !== undefined && !q.asker.alive && told(q.asker, listed))
    const tasks = [{ id: 'dev', type: 'shell', status: 'running' }, ...listed.map((h) => ({ id: h.id, type: 'subagent', status: 'running' }))]
    send(`Stop, listing ${listed.map((h) => h.id).join(' ') || 'nobody'}`, { kind: 'turn-stop', backgroundTasks: tasks })
  }
  function prompt(): void {
    // One that comes during a turn is a message sent meanwhile, or the turn was cut off and no event said so. The prompt does not tell
    // which, so it ends no question.
    if (turnOpen && random(2) === 0) {
      log.push('(the turn is aborted)')
      cutOff.push(...waitsFor(main).flatMap(die))
      main.calls = []
    }
    turnOpen = true
    send('prompt', { kind: 'prompt', text: 'go', fromHelper: false })
  }
  function handBack(): void {
    const h = handBacks.shift()
    if (!h) return
    turnOpen = true
    send(`hand-back of ${h.id}`, { kind: 'prompt', text: '<agent-message', fromHelper: true })
  }
  function notice(): void {
    // Mostly a reminder; alone, it is the only sign of a question.
    if (questions.length === 0) questions.push({ at: next(), asker: undefined })
    send('notice', { kind: 'notification', notificationType: 'permission_prompt' })
  }
  function elicit(): void {
    if (!questions.some(ofNobody)) questions.push({ at: next(), asker: undefined })
    send('an MCP server asks', { kind: 'elicitation' })
  }
  function restart(): void {
    for (const h of helpers) die(h)
    mainIsOver()
    questions = []
    helpers = []
    handBacks = []
    cutOff = []
    turnOpen = false
    send('resume', { kind: 'session-launched', mode: 'resume' })
  }

  for (let step = 0; step < steps && !result.wrong; step++) {
    const agents = [main, ...helpers].filter((a) => a.alive)
    const a = pick(agents)!
    const roll = random(30) - 6
    if (roll < 5) ask(a)
    else if (roll < 8) endCall(a)
    else if (roll < 13 && free(a)) startCalls(a)
    else if (roll < 16 && free(a)) startHelper(a)
    else if (roll < 18 && a !== main && free(a)) finish(a)
    else if (roll === 18 && a !== main) {
      if (!a.background) fail(a)
      else {
        // Main ends it: no event tells, only a later Stop that does not list it.
        die(a)
        log.push(`(${a.id} is ended)`)
      }
    } else if (roll === 19) handBack()
    else if (roll === 20) (random(2) === 0 ? notice : elicit)()
    else if (roll === 21 && turnOpen && free(main)) stop()
    else if (roll === 22 && turnOpen) {
      turnOpen = false
      mainIsOver()
      send('Esc', { kind: random(4) > 0 ? 'interrupt' : 'turn-failed' })
    } else if (roll === 23) {
      if (random(12) === 0) restart()
      else if (!turnOpen && random(4) === 0) {
        dealtWith((q) => ofNobody(q) || q.asker === main)
        send('/clear', { kind: 'session-end', reason: 'clear' })
        send('/clear goes on', { kind: 'session-launched', mode: 'clear' })
      } else prompt()
    } else if (!turnOpen) prompt()
  }
  return result
}

describe('the question that has waited longest', () => {
  it('is the oldest one that is open by the record of random sessions, after every event', () => {
    const runs = Number(process.env['QUESTION_RUNS'] ?? 400)
    const total = { checks: 0, open: 0, several: 0, wrong: 0 }
    const failures: string[] = []
    for (let seed = 1; seed <= runs; seed++) {
      const r = play(seed, 60)
      total.checks += r.checks
      total.open += r.open
      total.several += r.several
      if (r.wrong) {
        total.wrong++
        failures.push(r.wrong)
      }
    }
    if (process.env['QUESTION_RUNS']) process.stderr.write(`SIM waitingSince, ${runs} sessions: ${JSON.stringify(total)}\n`)
    const shortest = failures.sort((a, b) => a.length - b.length)[0]
    expect(shortest, `${total.wrong} of ${runs} sessions; the shortest`).toBeUndefined()
    // Else the sessions would say little about which question is the oldest.
    expect(total.several).toBeGreaterThan(total.open / 4)
  })
})
