import type { TdEvent } from './events'
import { MAIN, typeAskedFor } from './helpersAtWork'

/** An open `Agent` call. Who made it is a fact; which helper runs for it is not, until its end names one. */
interface OpenCall {
  caller: string
  type: string
}

/** What is known of the helpers of one type that no call's end has named. */
interface Unnamed {
  /** The open calls that ask for this type, by tool use id. */
  open: Set<string>
  /** Those that showed while such a call was open, so that one of these calls can be theirs. */
  helpers: Set<string>
  /** When such calls died, since none was open last: a call failed, or its caller is gone. */
  deaths: number[]
}

type ToolStart = Extract<TdEvent, { kind: 'tool-start' }>
type ToolEnd = Extract<TdEvent, { kind: 'tool-end' }>

/**
 * The helpers that are gone for certain, followed event by event. `createHelpersAtWork` guesses which call a helper runs for;
 * here a guess counts for nothing, because what follows from it cannot be taken back.
 *
 * - A helper is gone when its own stop says so.
 * - A helper named by the end of a call runs on its own from then on. It is gone when a Stop lists neither it nor a caller of it,
 *   at any level. Where the caller of one of them is not known, the list does not tell.
 * - A helper not named yet runs for a call that is still open. When the last open call for its type is over it is gone too,
 *   whichever of the calls was its own: provided enough of them died, since it last worked, for every such helper to have had
 *   one. Otherwise one of these helpers was started in a way no event tells, and nobody knows which.
 * - A helper whose start was not seen, such as one from before a Resume, is gone when a Stop lists no helper at all.
 *
 * With a helper the calls it made are over, and so on. A helper that works again was not gone, or has been continued.
 */
export function createGoneHelpers(known: Set<string>) {
  const calls = new Map<string, OpenCall>() // by tool use id
  const callsBy = new Map<string, Set<string>>() // caller -> its open calls
  const byType = new Map<string, Unnamed>()
  const callerOf = new Map<string, string>() // helper named by a call's end -> who made the call
  const typeOf = new Map<string, string>() // helper not named that has one of the open calls -> its type
  // The helpers not known to be gone: those in typeOf, and the others, which are named or whose start was not seen.
  const waitedFor = new Set<string>()
  const onTheirOwn = new Set<string>()
  const workedAt = new Map<string, number>()
  const gone = new Set<string>()
  let news: string[] = []
  let time = 0

  const ofType = (type: string): Unnamed => {
    const found = byType.get(type)
    if (found) return found
    const none: Unnamed = { open: new Set(), helpers: new Set(), deaths: [] }
    byType.set(type, none)
    return none
  }
  /** None of the open calls is this helper's any more: its call is known, or cannot be known. */
  const setApart = (id: string): void => {
    byType.get(typeOf.get(id) ?? '')?.helpers.delete(id)
    typeOf.delete(id)
    waitedFor.delete(id)
    if (!gone.has(id)) onTheirOwn.add(id)
  }

  /**
   * Whether every helper can have run for a call of its own that died after it last worked. Two helpers, and two calls that
   * failed after both had worked: yes, both are gone, whoever had which.
   * Two helpers and one such call: no. One of them had another start, may be alive, and nobody knows which one it is.
   */
  const eachHadOne = ({ helpers, deaths }: Unnamed): boolean => {
    const latestFirst = (a: number, b: number): number => b - a
    const died = [...deaths].sort(latestFirst)
    return [...helpers].map((id) => workedAt.get(id) ?? 0).sort(latestFirst).every((at, i) => (died[i] ?? -1) > at)
  }

  /** Whether a Stop with this list tells that the helper is gone: its known callers lead up to Main, and none of them is listed. */
  const isLeftOut = (id: string, listed: ReadonlySet<string>): boolean => {
    const seen = new Set<string>()
    for (let at: string | undefined = id; at !== undefined && !listed.has(at) && !seen.has(at); at = callerOf.get(at)) {
      if (at === MAIN) return true
      seen.add(at) // stored events can be damaged: a loop of callers ends too
    }
    return false
  }

  /** Marks helpers as gone, with the calls they made and whoever that leaves without an open call. */
  const lose = (ids: readonly string[]): void => {
    const all = [...ids]
    // The list grows while it is walked.
    for (const id of all) {
      if (gone.has(id)) continue
      gone.add(id)
      news.push(id)
      waitedFor.delete(id)
      onTheirOwn.delete(id)
      for (const call of callsBy.get(id) ?? []) all.push(...close(call, true))
    }
  }
  /** The call is over. Returns the helpers that are gone with the last open call of their type. */
  function close(callId: string, died: boolean): string[] {
    const call = calls.get(callId)
    if (!call) return []
    calls.delete(callId)
    callsBy.get(call.caller)?.delete(callId)
    const unnamed = ofType(call.type)
    unnamed.open.delete(callId)
    if (died) unnamed.deaths.push(time)
    if (unnamed.open.size > 0) return []
    const helpers = [...unnamed.helpers]
    const theyAreGone = eachHadOne(unnamed)
    helpers.forEach(setApart)
    byType.delete(call.type)
    return theyAreGone ? helpers : []
  }

  return {
    /** The helpers found gone since the last time. */
    take(): string[] {
      const taken = news
      news = []
      return taken
    },

    /** A helper works or asks. A permission request does not tell its type. */
    works(id: string, type?: string): void {
      workedAt.set(id, ++time)
      gone.delete(id)
      if (typeOf.has(id)) waitedFor.add(id)
      else if (type !== undefined && !known.has(id) && (byType.get(type)?.open.size ?? 0) > 0) {
        ofType(type).helpers.add(id)
        typeOf.set(id, type)
        waitedFor.add(id)
      } else onTheirOwn.add(id)
      known.add(id)
    },
    /** Main or a helper calls a helper. */
    callStarts(caller: string, e: ToolStart): void {
      const type = typeAskedFor(e)
      calls.set(e.toolUseId, { caller, type })
      ofType(type).open.add(e.toolUseId)
      const own = callsBy.get(caller) ?? new Set()
      callsBy.set(caller, own.add(e.toolUseId))
    },
    callEnds(e: ToolEnd): void {
      time++
      const named = e.launchedAgentId
      const type = calls.get(e.toolUseId)?.type
      if (named) {
        setApart(named)
        known.add(named)
        callerOf.set(named, e.agentId ?? MAIN)
      } else if (e.ok !== false && type !== undefined) {
        // It ended well and does not say for whom: any helper of the type may go on in the background.
        for (const id of [...ofType(type).helpers]) setApart(id)
      }
      lose(close(e.toolUseId, e.ok === false))
    },
    stops(id: string): void {
      time++
      known.add(id)
      lose([id])
    },
    /** Main's turn is over, and with it the calls it made. `listed`: the helpers a Stop lists. */
    turnOver(listed?: ReadonlySet<string>): void {
      time++
      for (const call of [...(callsBy.get(MAIN) ?? [])]) lose(close(call, true))
      if (!listed) return
      if (listed.size === 0) {
        lose([...onTheirOwn, ...waitedFor])
        return
      }
      for (const id of listed) {
        gone.delete(id)
        setApart(id)
        known.add(id)
      }
      lose([...onTheirOwn].filter((id) => isLeftOut(id, listed)))
    }
  }
}
