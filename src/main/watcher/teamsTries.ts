// What came of checks of Teams with something missing (`part`). A time that was read twice so counts as read, as days that are never read
// are worse than a message too few: a chat of a form that the app does not know is missing each time. What is given up is
// kept, so that the panel goes on saying it. Pure.
import { DAY_MS } from './checkPrompt'
import type { TeamsWhy } from './teamsWhy'
import { BY_ITSELF_MS, without, type CheckWindow, type Stretch } from './windows'

export interface Missing extends Stretch {
  whys: TeamsWhy[]
}
export interface KeptTries {
  /** Read once with something missing, and not yet given up. */
  tried?: Stretch[]
  /** Given up. */
  missing?: Missing[]
}

export interface TeamsTries {
  /** As for the windows: a time later than now is of a clock that was ahead. What was given up is forgotten after three days. */
  setNow(now: number): void
  read(w: CheckWindow, startedAt: number): void
  /** Something was missing. Gives up to where its time counts as read now: what is new since the first try has a second one ahead. */
  partly(w: CheckWindow, startedAt: number, why: TeamsWhy | undefined): number | undefined
  missing(): readonly Missing[]
  kept(): Required<KeptTries>
  forget(): void
}

/** So many are told one by one. Of more the oldest two are told as one. */
const MAX_TOLD = 5

/** In order, and those that touch as one. */
function joined<S extends Stretch>(all: S[], join: (a: S, b: S) => S): S[] {
  const list: S[] = []
  for (const s of [...all].sort((a, b) => a.from - b.from)) {
    const last = list.at(-1)
    if (last && s.from <= last.to) list[list.length - 1] = join(last, s)
    else list.push(s)
  }
  return list
}
const hull = (a: Stretch, b: Stretch): Stretch => ({ from: a.from, to: Math.max(a.to, b.to) })
const asOne = (a: Missing, b: Missing): Missing => ({ ...hull(a, b), whys: [...new Set([...a.whys, ...b.whys])] })

export function createTeamsTries({ tried: triedBefore = [], missing: missingBefore = [] }: KeptTries): TeamsTries {
  let [tried, missing] = [triedBefore, missingBefore]
  const stretchOf = ({ since, until }: CheckWindow, startedAt: number): Stretch => ({ from: since ?? startedAt - DAY_MS, to: until ?? startedAt })

  return {
    setNow(now) {
      tried = tried.filter((s) => s.to <= now)
      // No check goes back further, so it is told no longer.
      const told = now - BY_ITSELF_MS
      missing = missing.filter((m) => m.to > told).map((m) => (m.from < told ? { ...m, from: told } : m))
    },
    read(w, startedAt) {
      const its = stretchOf(w, startedAt)
      tried = tried.flatMap((s) => without(s, [its]))
      missing = missing.flatMap((m) => without(m, [its]).map((s) => ({ ...s, whys: m.whys })))
    },
    partly(w, startedAt, why) {
      const its = stretchOf(w, startedAt)
      const before = tried.find((s) => s.from <= its.from && s.to > its.from)
      tried = joined([...tried, its], hull)
      // A part of the newest day is given back to the windows as a whole.
      if (!before || (w.kind === 'today' && w.until !== undefined && before.to < w.until)) return undefined
      const to = Math.min(before.to, its.to)
      // Before the first check that read all, each one goes back a day: what the last one left behind has no other turn.
      const from = w.since === null ? before.from : its.from
      tried = tried.flatMap((s) => without(s, [{ from, to }]))
      missing = joined([...missing, { from, to, whys: why === undefined ? [] : [why] }], asOne)
      while (missing.length > MAX_TOLD) missing = [asOne(missing[0]!, missing[1]!), ...missing.slice(2)]
      return to
    },
    missing: () => missing,
    kept: () => ({ tried, missing }),
    forget() {
      ;[tried, missing] = [[], []]
    }
  }
}
