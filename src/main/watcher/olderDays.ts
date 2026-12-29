// The days of a long absence that the watcher does not read by itself (design section 4, "What a check costs"): each check is paid
// for, so they wait until the user has them read, or leaves them. Beside the window of windows.ts, which was cut where they end and
// always goes first. They are saved in watcher-state.json, so a restart loses neither them nor how far the reading has come.
import type { OlderDaysStatus } from '@shared/ipc'
import { DAY_MS } from './checkPrompt'
import { BY_ITSELF_MS, checksFor, MAX_BACK_MS, MAX_MISSES, MIN_SPAN_MS, NO_TROUBLE, pieceEnd, without, type CheckWindow, type Stretch, type Trouble, type Windows } from './windows'

export interface KeptOlder {
  /** Oldest first, and apart from each other. */
  stretches: Stretch[]
  /** How many days they were when the user asked for them; 0 while nobody has. */
  askedDays: number
  /** Where the window began after its last cut. The log knows that only after a check that counted, and a restart may come before. */
  upTo: number
  /** The user has dismissed the notice about them, or answered. */
  isTold: boolean
  /** `readAhead` of windows.ts: without it a restart would read those hours again, or offer them as not read. */
  ahead: Stretch[]
  /** Of the days that the user asked for, and of the window's own. */
  trouble: Trouble
  windowTrouble: Trouble
}

export interface OlderDays {
  /** Where the window begins at a start of the app, when the log says `logged`. */
  windowStart(logged: number | undefined, now: number): number | undefined
  /** What was read already of the time after that. */
  ahead(now: number): Stretch[]
  windowTrouble(): Trouble
  /** Keeps both of the window for the next start of the app. */
  keep(window: Pick<Windows, 'readAhead' | 'trouble'>): void
  /**
   * Takes what the window has left out. After another long absence the click for those before is over, for nobody waits for them any
   * more; without one they are days that would have been read by themselves, and go with those that the user has asked for.
   */
  setAside(window: Pick<Windows, 'leftOut' | 'start' | 'newestReadAt'>, now: number): void
  /** The user's answers. */
  read(now: number): void
  leave(): void
  told(): void
  /** What the next check reads of them, once the user has asked for it. */
  next(): CheckWindow | undefined
  counted(piece: CheckWindow): void
  /** As in windows.ts: the next piece is half of it, or false when it was too short for that. */
  ranOut(piece: CheckWindow): boolean
  /** How many pieces in a row could not be read. After five the click is over, and they are offered again. */
  missed(piece: CheckWindow, startedAt: number, lacksAnswers?: boolean): number
  /** As in windows.ts. */
  trouble(): Trouble
  /** What could not be read since the click. */
  gap(now: number): Stretch | undefined
  status(now: number): OlderDaysStatus | undefined
}

const daysOf = (all: Stretch[]): number => all.reduce((sum, s) => sum + checksFor(s), 0)

/** In order, and those that touch are one. */
function union(all: Stretch[]): Stretch[] {
  const joined: Stretch[] = []
  for (const s of [...all].sort((a, b) => a.from - b.from)) {
    const last = joined.at(-1)
    if (last && s.from <= last.to) last.to = Math.max(last.to, s.to)
    else joined.push({ ...s })
  }
  return joined
}

export function createOlderDays(o: { kept?: KeptOlder; save(kept: KeptOlder): void }): OlderDays {
  let { stretches, askedDays, upTo, isTold, ahead, windowTrouble }: KeptOlder =
    o.kept ?? { stretches: [], askedDays: 0, upTo: 0, isTold: true, ahead: [], trouble: NO_TROUBLE, windowTrouble: NO_TROUBLE }
  /** The most that a check takes, and until where: less than a day after one that ran out of time, as in windows.ts. */
  let { misses, span, heavyUntil, unanswered } = o.kept?.trouble ?? NO_TROUBLE
  let isGivenUp = false

  // The misses end with the click, so nothing depends on where they were.
  const trouble = (): Trouble => ({ misses, missedUntil: 0, span, heavyUntil, unanswered })
  const save = (): void => o.save({ stretches, askedDays, upTo, isTold, ahead, trouble: trouble(), windowTrouble })
  /** Those that are still offered. What the user has asked for is read, also when it passes the 14 days meanwhile. */
  const offered = (now: number): Stretch[] =>
    // The end is in the past, unless the clock was wrong.
    stretches.filter((s) => s.to > now - MAX_BACK_MS && s.to <= now).map((s) => ({ ...s, from: Math.max(s.from, now - MAX_BACK_MS) }))
  function endClick(): void {
    askedDays = 0
    misses = unanswered = 0
    span = DAY_MS
    heavyUntil = 0
  }
  /** An answer: with it nothing is left to say about them but what comes of it. */
  function answered(): void {
    endClick()
    isGivenUp = false
    isTold = true
  }

  return {
    windowStart: (logged, now) => (upTo > 0 && upTo <= now ? Math.max(logged ?? 0, upTo) : logged),

    ahead: (now) => ahead.filter((s) => s.to <= now),

    windowTrouble: () => windowTrouble,

    keep(window) {
      const before = JSON.stringify([ahead, windowTrouble])
      ahead = window.readAhead()
      windowTrouble = window.trouble()
      if (JSON.stringify([ahead, windowTrouble]) !== before) save()
    },

    setAside(window, now) {
      const left = window.leftOut()
      const first = left[0]
      if (!first) return
      const before = daysOf(stretches)
      stretches = union([...stretches, ...left])
      const isAway = now - Math.max(window.newestReadAt() ?? 0, first.from) > BY_ITSELF_MS
      if (askedDays > 0 && !isAway) askedDays += daysOf(stretches) - before
      else {
        endClick()
        stretches = offered(now)
        // From where the last cut ended: nothing was read in between, so it is still the same absence.
        if (first.from !== upTo) isTold = false
      }
      upTo = window.start() ?? 0
      save()
    },

    read(now) {
      answered()
      stretches = offered(now)
      askedDays = daysOf(stretches)
      save()
    },

    leave() {
      answered()
      stretches = []
      save()
    },

    told() {
      if (isTold) return
      isTold = true
      save()
    },

    next() {
      const s = stretches[0]
      return askedDays === 0 || !s ? undefined : { kind: 'older', since: s.from, until: pieceEnd(s.from, span, s.to) }
    },

    counted({ since, until }) {
      const piece = { from: since ?? 0, to: until ?? 0 }
      stretches = stretches.flatMap((s) => without(s, [piece]))
      // Not `unanswered`: a model that leaves the searches out twice does it on the next day too, and a click should cost about what
      // was offered. It ends with the click.
      misses = 0
      if (piece.to >= heavyUntil) span = DAY_MS
      if (stretches.length === 0) endClick()
      save()
    },

    ranOut({ since, until }) {
      const length = (until ?? 0) - (since ?? 0)
      if (length <= MIN_SPAN_MS) return false
      span = Math.max(MIN_SPAN_MS, length / 2)
      heavyUntil = Math.max(heavyUntil, until ?? 0)
      save()
      return true
    },

    trouble,

    missed(_piece, _startedAt, lacksAnswers = false) {
      const inARow = ++misses
      if (lacksAnswers) unanswered++
      if (inARow >= MAX_MISSES && askedDays > 0) {
        endClick()
        isGivenUp = true
      }
      save()
      return inARow
    },

    gap(now) {
      const all = isGivenUp ? offered(now) : []
      return all.length === 0 ? undefined : { from: all[0]!.from, to: all.at(-1)!.to }
    },

    status(now) {
      if (askedDays > 0) {
        const days = daysOf(stretches)
        return { days, reading: { day: Math.min(askedDays, Math.max(1, askedDays - days + 1)), of: askedDays } }
      }
      const days = daysOf(offered(now))
      return days === 0 ? undefined : { days, ...(!isTold && { isNew: true }) }
    }
  }
}
