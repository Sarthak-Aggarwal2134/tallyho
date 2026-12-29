// Which stretch of time the next check reads (design section 4, "What a check costs"). The start of the window is the record of
// what was read: it moves over each day in order. A check of today comes before its turn, and the window later steps over what it
// read. What lies further back than the watcher goes by itself is left out: see olderDays.ts.
import { DAY_MS } from './checkPrompt'

export interface Stretch {
  from: number
  to: number
}

/**
 * `all`: from the start of the window to now. `old`: a day, or a part of one, of a longer absence, up to `until`. `today`: the
 * newest day while older ones are still ahead, so that a day which cannot be read never hides it. It does not move the window.
 * One that is too much for a check is read in parts, the newest first: the others have an `until`. `older`: a day that the user
 * asked for (olderDays.ts), which this window has nothing to do with.
 */
export interface CheckWindow {
  kind: 'all' | 'old' | 'today' | 'older'
  /** Null before any check has read Slack: the last 24 hours. */
  since: number | null
  until?: number
}

/** The messages that are left out while the old days are set aside. */
export interface Gap {
  from: number
  /** Where that begins which checks of today have read without a hole. */
  to?: number
  /** Nothing of the last day is missing, and its last check was good. */
  isTodayRead: boolean
}

const HOUR_MS = 60 * 60_000
/** Nothing is ever read that is older. */
export const MAX_BACK_MS = 14 * DAY_MS
/** How far the watcher goes back by itself, so that a weekend needs no click. */
export const BY_ITSELF_MS = 3 * DAY_MS
/** The least that a check takes after it ran out of time. */
export const MIN_SPAN_MS = HOUR_MS
/** So much more is still read: a restart in the middle of a long absence would cut it a second time. */
const BACK_TOLERANCE_MS = HOUR_MS
/** Misses of old days in a row, until they are set aside: each one is paid for. */
export const MAX_MISSES = 5

/** A rest that is not worth a check: an hour of a day. It goes with the piece before it. */
const crumb = (span: number): number => span / 24

/** Where a piece ends that begins at `from` and takes `span`, of what goes to `end`. */
export const pieceEnd = (from: number, span: number, end: number): number => (end - from <= span + crumb(span) ? end : from + span)

/** How many checks it takes at a day each. */
export const checksFor = ({ from, to }: Stretch): number => Math.max(1, Math.ceil((to - from - crumb(DAY_MS)) / DAY_MS))

/**
 * What a restart must know of days that could not be read, or every start of the app would pay for the same tries again: how many
 * misses there were in a row, and how much of a day a check takes until where, after some that ran out of time.
 */
export interface Trouble {
  misses: number
  /** The end of the stretch that they are of. Behind it are other days, which nobody has tried. */
  missedUntil: number
  span: number
  heavyUntil: number
  /** How many of the misses lacked only the search for the user's answers: in a row, or of the older days since the click. */
  unanswered: number
}
export const NO_TROUBLE: Trouble = { misses: 0, missedUntil: 0, span: DAY_MS, heavyUntil: 0, unanswered: 0 }
/** So often a day is tried again for want of that search. Then it counts without: days that are never read are worse than a wait too long. */
export const MAX_UNANSWERED = 2

/** What is left of a stretch without the others. */
export const without = (s: Stretch, others: Stretch[]): Stretch[] =>
  others.reduce(
    (left, o) => left.flatMap((l) => [{ from: l.from, to: Math.min(l.to, o.from) }, { from: Math.max(l.from, o.to), to: l.to }].filter((x) => x.from < x.to)),
    [s]
  )

export interface Windows {
  /**
   * To be told before anything is asked of it. A time later than now is of a clock that was ahead: a start there becomes a day ago,
   * for what came since the last check would never be read.
   */
  setNow(now: number): void
  /** Forgets what was read, and reads from there on: the user lets a check see more than the last one did. */
  restart(from: number): void
  /** What the check that starts now is to read. A start too far back is cut first: see leftOut and notReadBefore. */
  next(now: number, intervalMs: number): CheckWindow
  /** It read Slack. */
  counted(w: CheckWindow, startedAt: number): void
  /** It ran into its time limit: the next one of that stretch takes half. False when it was too short for that. */
  ranOut(w: CheckWindow, startedAt: number): boolean
  /**
   * It did not read Slack, for any other reason than its length. Gives how many old days in a row were missed now. An older part
   * of today is left for its turn then, or while the old days are set aside for the next interval. `lacksAnswers`: it read Slack, and
   * only the search for the user's answers was missing.
   */
  missed(w: CheckWindow, startedAt: number, lacksAnswers?: boolean): number
  /** Tries what was set aside again: Resume. */
  tryAgain(): void
  start(): number | undefined
  /** Something older is still ahead that a next check can read right away. */
  isBehind(now: number, intervalMs: number): boolean
  /** Start of the last check that read up to its own present. */
  newestReadAt(): number | undefined
  /** When today is to be read again. */
  todayDueAt(intervalMs: number): number
  /** What is not read since the old days were set aside; undefined while they are not. */
  gap(now: number): Gap | undefined
  /** What checks of today have read that the window has not come to yet: a restart needs it too. */
  readAhead(): Stretch[]
  trouble(): Trouble
  /** What was cut off since this was asked last, without what was read of it. */
  leftOut(): Stretch[]
  /** The end of the 14 days, when something was before it that is not read. Until the first check after all the days since. */
  notReadBefore(): number | undefined
}

/** `reachMs`: how far it goes back. `ahead` and `trouble`: what it gave before a restart. */
export function createWindows(startedFrom: number | undefined, reachMs: number, ahead: Stretch[] = [], trouble = NO_TROUBLE): Windows {
  let start = startedFrom
  let newestReadAt: number | undefined = ahead.length > 0 ? Math.max(...ahead.map((s) => s.to)) : undefined
  /** The most that a check takes: of the window, and of today. Less than a day after one that ran out of time. */
  let span = trouble.span
  let newestSpan = DAY_MS
  /** The end of what was too much of the newest day: only that needs small pieces, and not what is new since. */
  let newestHeavyUntil = 0
  /** The end of the stretch that was too long: the window takes whole days again after it. */
  let heavyUntil = trouble.heavyUntil
  /** The parts of the newest day that are still ahead, when it was too much for one check: the newest first, one that failed last. */
  let rest: Array<Stretch & { failedAt?: number }> = []
  // After a restart they are what is missing of the last day. When the window begins in that day, it comes there next anyway.
  if (newestReadAt !== undefined && newestReadAt - DAY_MS > (start ?? 0)) rest = without({ from: newestReadAt - DAY_MS, to: newestReadAt }, ahead).reverse()
  /** What checks of today have read. */
  let read: Stretch[] = ahead.map((s) => ({ ...s }))
  let wasTodayGood = false
  let { misses, missedUntil, unanswered } = trouble
  let cutAt: number | undefined
  let cutOff: Stretch[] = []

  const isSetAside = (): boolean => misses >= MAX_MISSES
  /** More than one check takes, or with a hole before what is read: the newest and the older part are read apart then. */
  const isApart = (now: number): boolean => start !== undefined && (now - start > span + crumb(span) || read.length > 0)
  const todayDueAt = (intervalMs: number): number => Math.max(newestReadAt ?? 0, start ?? 0) + intervalMs
  /**
   * One that is over a day old by now belongs to the older days. One that failed waits for the window to come by; while that stands
   * still, for the next interval.
   */
  function nextPart(now: number, intervalMs: number): Stretch | undefined {
    const parts = rest.filter((r) => r.to > now - DAY_MS)
    return parts.find((r) => r.failedAt === undefined) ?? (isSetAside() ? parts.find((r) => now - r.failedAt! >= intervalMs) : undefined)
  }

  /** Steps over what was read before its turn, up to the first hole in it. */
  function stepOver(): void {
    for (;;) {
      const known = read.find((r) => start !== undefined && r.from <= start && r.to > start)
      if (!known) break
      start = known.to
    }
    read = read.filter((r) => r.to > (start ?? 0))
    rest = rest.filter((r) => r.to > (start ?? 0))
    if ((start ?? 0) >= heavyUntil) span = DAY_MS
    if ((start ?? 0) >= missedUntil) misses = unanswered = 0
  }

  function cut(from: number, now: number): void {
    start = now - reachMs
    cutOff.push(...without({ from, to: start }, read))
    if (now - from > MAX_BACK_MS + BACK_TOLERANCE_MS) cutAt = now - MAX_BACK_MS
  }

  /** From where on checks of today have read everything up to the last one. */
  function newestFrom(): number | undefined {
    let from: number | undefined
    for (const r of [...read].sort((a, b) => b.to - a.to)) if (from === undefined || r.to >= from) from = Math.min(from ?? r.from, r.from)
    return from
  }

  return {
    setNow(now) {
      if (start !== undefined && start > now) start = now - DAY_MS
      if (newestReadAt !== undefined && newestReadAt > now) newestReadAt = undefined
      read = read.filter((r) => r.to <= now)
      rest = rest.filter((r) => r.to <= now)
    },

    restart(from) {
      start = from
      newestReadAt = undefined
      ;[span, newestSpan, heavyUntil, newestHeavyUntil, misses] = [DAY_MS, DAY_MS, 0, 0, 0]
      ;[rest, read, cutOff] = [[], [], []]
      cutAt = undefined
    },

    next(now, intervalMs) {
      if (start === undefined) return { kind: 'all', since: null }
      if (now - start > reachMs + BACK_TOLERANCE_MS) cut(start, now)
      stepOver()
      if (!isApart(now)) return { kind: 'all', since: start }
      const isDue = now >= todayDueAt(intervalMs)
      const part = nextPart(now, intervalMs)
      // The window may have come into it meanwhile.
      if (!isDue && part) {
        const [from, piece] = [Math.max(part.from, start), part.to - newestSpan]
        return { kind: 'today', since: piece - from <= Math.min(HOUR_MS, newestSpan / 4) ? from : piece, until: part.to }
      }
      // Only what is new since the last one: with a day that cannot be read this goes on for as long as the app is open.
      if (isDue || isSetAside()) {
        // A check that ran out of time is tried again within minutes.
        const most = now - newestHeavyUntil > HOUR_MS ? DAY_MS : newestSpan
        const [from, known] = [now - most, Math.max(newestReadAt ?? 0, start)]
        return { kind: 'today', since: from - known <= crumb(most) ? known : from }
      }
      const known = Math.min(...read.map((r) => r.from))
      return { kind: 'old', since: start, until: pieceEnd(start, span, known) }
    },

    counted({ kind, since, until }, startedAt) {
      if (kind === 'today' && since !== null) {
        const last = read.at(-1)
        const to = until ?? startedAt
        if (last?.to === since) last.to = to
        else read.push({ from: since, to })
        if (until !== undefined) rest = rest.flatMap((r) => (r.to !== until ? [r] : since > r.from ? [{ from: r.from, to: since }] : []))
        else {
          // Where the last one stopped, or a day ago; but not before the window, whose days come next anyway. When the window begins
          // only some minutes earlier, they go with it: they would be a check of their own.
          const from = Math.max(startedAt - DAY_MS, newestReadAt ?? 0, start ?? 0)
          const isNear = start !== undefined && from - start <= crumb(DAY_MS)
          if (since > from && from > (start ?? 0)) rest.unshift({ from: isNear ? start! : from, to: since })
          newestReadAt = startedAt
          wasTodayGood = true
        }
        if (rest.every((r) => r.to <= startedAt - DAY_MS)) newestSpan = DAY_MS
      } else {
        start = until ?? startedAt
        misses = unanswered = 0
        if (kind === 'all') {
          newestReadAt = startedAt
          newestSpan = DAY_MS
          rest = []
          read = []
          cutAt = undefined
        }
      }
      stepOver()
    },

    ranOut({ kind, since, until }, startedAt) {
      if (kind === 'today' && until === undefined) wasTodayGood = false
      const from = since ?? startedAt - DAY_MS
      const end = until ?? startedAt
      if (end - from <= MIN_SPAN_MS) return false
      const half = Math.max(MIN_SPAN_MS, (end - from) / 2)
      if (kind !== 'old') {
        newestSpan = half
        newestHeavyUntil = end
      }
      if (kind !== 'today') {
        // The first check ever has no start yet: half of nothing would be the last day again.
        start = from
        span = half
        heavyUntil = Math.max(heavyUntil, end)
      }
      return true
    },

    missed({ kind, since, until }, startedAt, lacksAnswers = false) {
      if (kind === 'old') {
        // Up to what is read already: with the end of the piece alone a day that is tried in halves would begin anew behind each.
        const known = read.map((r) => r.from).filter((from) => from > (start ?? 0))
        missedUntil = Math.max(until ?? startedAt, known.length > 0 ? Math.min(...known) : 0)
        if (lacksAnswers) unanswered++
        return ++misses
      }
      if (kind === 'today' && until === undefined) wasTodayGood = false
      if (kind === 'today' && until !== undefined && since !== null) {
        // Only this piece goes behind the others, so that one bad hour does not hide the rest.
        rest = rest.flatMap((r) => (r.to !== until ? [r] : since > r.from ? [{ from: r.from, to: since }] : []))
        rest.push({ from: since, to: until, failedAt: startedAt })
      }
      return misses
    },

    tryAgain() {
      misses = unanswered = 0
      rest = rest.map(({ from, to }) => ({ from, to }))
    },

    start: () => start,
    isBehind: (now, intervalMs) => isApart(now) && (nextPart(now, intervalMs) !== undefined || !isSetAside()),
    newestReadAt: () => newestReadAt,
    todayDueAt,

    gap(now) {
      if (!isSetAside() || start === undefined) return undefined
      const to = newestFrom()
      // A part that is missing ends the stretch.
      const isTodayRead = wasTodayGood && to !== undefined && to <= Math.max(now - DAY_MS, start)
      return { from: start, ...(to !== undefined && to > start && { to }), isTodayRead }
    },

    readAhead: () => read.map((s) => ({ ...s })),
    trouble: () => ({ misses, missedUntil, span, heavyUntil, unanswered }),

    leftOut() {
      const given = cutOff
      cutOff = []
      return given
    },

    notReadBefore: () => cutAt
  }
}
