import type { TdEvent } from './events'
import { pushTo } from './maps'

export const MAIN = 'main'

/** An `Agent` call, as far as it matters who made it. */
interface AgentCall {
  caller: string
  type: string
  /** `open`: the caller waits for it. `dead`: it failed, or its caller is gone, and whoever ran for it with it. */
  state: 'open' | 'ended' | 'dead'
  /** The helpers taken to run for it. */
  helpers: string[]
}

type ToolStart = Extract<TdEvent, { kind: 'tool-start' }>
type ToolEnd = Extract<TdEvent, { kind: 'tool-end' }>

/** The type of helper an `Agent` call asks for; `subagent_type` is optional and then means general-purpose. */
export function typeAskedFor(call: ToolStart): string {
  const type = call.input['subagent_type']
  return typeof type === 'string' && type ? type : 'general-purpose'
}

/** Whether the set has the helper or, at any level, its caller. Stored events can be damaged, so a loop of callers ends too. */
export function hasSelfOrCaller(set: ReadonlySet<string>, id: string, callerOf: (id: string) => string | undefined): boolean {
  const seen = new Set<string>()
  for (let at: string | undefined = id; at !== undefined && !seen.has(at); at = callerOf(at)) {
    if (set.has(at)) return true
    seen.add(at)
  }
  return false
}

/**
 * The helpers that keep a ticket going when Main itself has nothing to do, followed event by event: those the last Stop
 * listed and those that work after the turn, each with the callers that wait for it. A helper that has started another in
 * the foreground sends no event of its own until that one is done.
 *
 * Who called a helper is known once the call's end names it. Until then it is a guess, made when the helper first shows: the
 * latest open call of another helper that asks for its type, one that no helper has yet if there is any. The guess is made
 * again when the end of that call names somebody else, and when the call turns out to be dead while the helper works on.
 * `matchHelpers` in agents.ts guesses for the map, and otherwise: there it is the oldest open call of any caller.
 *
 * Nothing says which helpers Esc cancelled. So one that ran before counts again only when it works, or when a helper that
 * works needs it as its caller; and only a helper that outlives Main's turn can be that caller.
 *
 * Cost: the end of a turn walks up from each helper that has called others, so it grows with how deep helpers are nested.
 */
export function createHelpersAtWork() {
  const atWork = new Set<string>()
  let background = new Set<string>() // helpers that go on without Main's turn: their call has ended, or the last Stop lists them
  const calls = new Map<string, AgentCall>() // the calls made by helpers, by tool use id
  const callsBy = new Map<string, AgentCall[]>() // the same by caller
  const callsFor = new Map<string, AgentCall[]>() // the same by the type asked for, latest last
  const freeFor = new Map<string, AgentCall[]>() // those of them that no helper has
  const callOf = new Map<string, AgentCall | undefined>() // each helper seen -> the call it runs for

  const outlivesTurn = (id: string): boolean => hasSelfOrCaller(background, id, (h) => callOf.get(h)?.caller)

  /** The latest open call on a list, other than the helper's own. Takes the calls that are over off the end of the list. */
  const latestOpen = (list: AgentCall[], id: string): AgentCall | undefined => {
    while (list.length > 0 && list[list.length - 1]?.state !== 'open') list.pop()
    return list.findLast((c) => c.state === 'open' && c.caller !== id)
  }
  const guess = (id: string, type: string): void => {
    const free = freeFor.get(type) ?? []
    const unclaimed = latestOpen(free, id)
    if (unclaimed) free.splice(free.lastIndexOf(unclaimed), 1)
    const call = unclaimed ?? latestOpen(callsFor.get(type) ?? [], id)
    callOf.set(id, call)
    call?.helpers.push(id)
  }
  /** The helper runs for another call than the one it was taken to run for. */
  const letGo = (id: string): void => {
    const call = callOf.get(id)
    if (call?.state !== 'open') return
    call.helpers = call.helpers.filter((h) => h !== id)
    if (call.helpers.length === 0) pushTo(freeFor, call.type, call)
  }

  /** The helper is at work, and so are the callers that wait for it. */
  const works = (id: string): void => {
    atWork.add(id)
    for (let call = callOf.get(id); call?.state === 'open' && !atWork.has(call.caller); call = callOf.get(call.caller)) atWork.add(call.caller)
  }

  /** The call is over without a result. Returns the helpers guessed to be gone with it: those taken to run for it. */
  const kill = (call: AgentCall): string[] => {
    if (call.state !== 'open') return []
    call.state = 'dead'
    return call.helpers.filter((id) => callOf.get(id) === call)
  }
  /** Counts these helpers no more, nor those guessed to be gone with the calls they made. One that is not gone counts again when it works. */
  const discount = (helpers: readonly string[]): void => {
    const all = [...helpers]
    // The list grows while it is walked.
    for (const helper of all) {
      atWork.delete(helper)
      for (const call of callsBy.get(helper) ?? []) all.push(...kill(call))
      callsBy.delete(helper)
    }
  }

  return {
    any: (): boolean => atWork.size > 0,
    works,
    /** The helper's own stop. */
    stops: (id: string): void => discount([id]),

    /**
     * The helper sent an event: guesses its call if need be. One that works although its call has ended is marked as outliving
     * Main's turn. To be called before `callStarts`: a helper does not run for a call it makes itself.
     */
    seen(id: string, type: string): void {
      const call = callOf.get(id)
      if (!callOf.has(id) || call?.state === 'dead') guess(id, type)
      // Nobody waits for a helper whose call has ended: it was started in the background, or Main has continued it.
      else if (call?.state === 'ended') background.add(id)
    },
    /** A helper calls another. */
    callStarts(caller: string, e: ToolStart): void {
      const call: AgentCall = { caller, type: typeAskedFor(e), state: 'open', helpers: [] }
      calls.set(e.toolUseId, call)
      pushTo(callsBy, caller, call)
      pushTo(callsFor, call.type, call)
      pushTo(freeFor, call.type, call)
    },
    /** An `Agent` call ended, Main's too. */
    callEnds(e: ToolEnd): void {
      const call = calls.get(e.toolUseId)
      if (e.ok === false) {
        if (call) discount(kill(call))
        return
      }
      if (call?.state === 'open') call.state = 'ended'
      const named = e.launchedAgentId
      if (!named) return
      // Its earlier guess is free now, for the helpers that were taken to run for this call.
      letGo(named)
      callOf.set(named, { caller: e.agentId ?? MAIN, type: call?.type ?? '', state: 'ended', helpers: [named] })
      background.add(named)
      for (const id of call?.helpers ?? []) {
        if (id === named || callOf.get(id) !== call) continue
        guess(id, call?.type ?? '')
        if (atWork.has(id)) works(id)
      }
    },
    /** Main is at work: who else is does not matter until its turn is over. */
    mainWorks: (): void => atWork.clear(),
    /** Main's turn is over, and so are the helpers that ran inside it. `listed`: the background tasks a Stop lists. */
    turnOver(listed?: ReadonlySet<string>): void {
      atWork.clear()
      if (listed) background = new Set(listed)
      for (const caller of [...callsBy.keys()]) if (!outlivesTurn(caller)) discount([caller])
    }
  }
}
