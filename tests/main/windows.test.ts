import { describe, expect, it } from 'vitest'
import { ownUntil } from '../../src/main/watcher/checkPrompt'
import * as windows from '../../src/main/watcher/windows'
import type { CheckWindow, Windows } from '../../src/main/watcher/windows'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const NOW = 1_800_000_000_000
const INTERVAL = 20 * MIN
/** One that goes back 14 days, unless a test says otherwise: more days in a row than the three that the watcher reads by itself. */
const createWindows = (from: number | undefined, reachMs = windows.MAX_BACK_MS, ...kept: [ahead?: windows.Stretch[], trouble?: windows.Trouble]): Windows => windows.createWindows(from, reachMs, ...kept)
const at = (daysAgo: number): number => NOW - daysAgo * DAY
/** The next check as its kind and its window, in days before NOW. */
const say = (w: CheckWindow): string => {
  const days = (ms: number): string => String(Math.round(((NOW - ms) / DAY) * 100) / 100)
  return `${w.kind} ${w.since === null ? 'the last day' : days(w.since)}${w.until === undefined ? '' : ` to ${days(w.until)}`}`
}
const next = (w: Windows, now = NOW): string => say(w.next(now, INTERVAL))
/** Runs checks that all count, one right after the other, each taking `ms`. */
function readOn(w: Windows, n: number, ms = 5 * MIN, from = NOW): string[] {
  let now = from
  return Array.from({ length: n }, () => {
    const check = w.next(now, INTERVAL)
    w.counted(check, now)
    now += ms
    return say(check)
  })
}

describe('what the next check reads', () => {
  it('the last day before any check has read Slack, and then from where the last one started', () => {
    const w = createWindows(undefined)
    const first = w.next(NOW, INTERVAL)
    expect(say(first)).toBe('all the last day')
    w.counted(first, NOW)
    expect(w.start()).toBe(NOW)
    expect(w.next(NOW + INTERVAL, INTERVAL)).toEqual({ kind: 'all', since: NOW })
  })

  it('all of it while that is at most a day: an hour more goes with it, for it would be a check of its own', () => {
    expect(next(createWindows(at(1)))).toBe('all 1')
    expect(next(createWindows(at(1.04)))).toBe('all 1.04')
    expect(next(createWindows(at(1.05)))).toBe('today 1')
  })

  it('after an absence today first, then the days before in order, and today again after each interval', () => {
    const w = createWindows(at(5.5))
    // Five minutes each: today is due again after four of them, and then only what is new since.
    expect(readOn(w, 9)).toEqual(['today 1', 'old 5.5 to 4.5', 'old 4.5 to 3.5', 'old 3.5 to 2.5', 'today 0', 'old 2.5 to 1.5', 'old 1.5 to 1', 'all -0.01', 'all -0.02'])
  })

  it('today does not move the window, and what it read is not read again: three days take three checks', () => {
    const w = createWindows(at(3))
    const today = w.next(NOW, INTERVAL)
    w.counted(today, NOW)
    expect(w.start()).toBe(at(3))
    expect(w.isBehind(NOW, INTERVAL)).toBe(true)
    expect(readOn(w, 2, 0)).toEqual(['old 3 to 2', 'old 2 to 1'])
    expect(w.start()).toBe(NOW)
    expect(w.isBehind(NOW, INTERVAL)).toBe(false)
  })

  it('a rest of less than an hour goes with the day before it, up to what today has read', () => {
    const w = createWindows(at(3) - 50 * MIN)
    expect(readOn(w, 3, 5 * MIN)).toEqual(['today 1', 'old 3.03 to 2.03', 'old 2.03 to 1'])
    expect(w.isBehind(NOW, INTERVAL)).toBe(false)
  })

  it('each day before today that is read by itself looks for the answers of the user up to now, in however small parts', () => {
    // Today is read before them, so an answer may lie there already. The most that the window goes back is an hour more than three days.
    const w = createWindows(NOW - windows.BY_ITSELF_MS - HOUR, windows.BY_ITSELF_MS)
    w.counted(w.next(NOW, INTERVAL), NOW)
    for (let i = 0; i < 6; i++) w.ranOut(w.next(NOW, INTERVAL), NOW)
    const ends: number[] = []
    for (let next = w.next(NOW, INTERVAL); next.kind === 'old'; next = w.next(NOW, INTERVAL)) {
      ends.push(next.until!)
      w.counted(next, NOW)
    }
    expect(ends[0]).toBe(NOW - windows.BY_ITSELF_MS)
    expect(ends.length).toBeGreaterThan(3)
    for (const until of ends) expect(ownUntil(NOW, until)).toBe(NOW)
    // One of the days that wait for a click does not: it looks through each conversation instead.
    expect(ownUntil(NOW, NOW - windows.BY_ITSELF_MS - HOUR)).toBe(NOW - 2 * DAY - HOUR)
  })

  it('a check of today that did not count is made again before any older day, over the whole day', () => {
    const w = createWindows(at(5))
    w.next(NOW, INTERVAL)
    expect(next(w, NOW + MIN)).toBe('today 1')
    expect(next(w, NOW + 2 * INTERVAL)).toBe('today 0.97')
  })

  it('what is new today is read from the last check of today on, at most a day', () => {
    const w = createWindows(at(5))
    w.counted(w.next(NOW, INTERVAL), NOW)
    expect(w.next(NOW + INTERVAL, INTERVAL)).toEqual({ kind: 'today', since: NOW })
    expect(w.next(NOW + 3 * DAY, INTERVAL)).toEqual({ kind: 'today', since: NOW + 2 * DAY })
  })

  it('knows when today is due again, for a wait that must not go past it', () => {
    const w = createWindows(at(5))
    // Nothing newer than five days ago was read.
    expect(w.todayDueAt(INTERVAL)).toBe(at(5) + INTERVAL)
    w.counted(w.next(NOW, INTERVAL), NOW)
    expect(w.todayDueAt(INTERVAL)).toBe(NOW + INTERVAL)
  })
})

describe('after a check that ran out of time', () => {
  it('the next one of that day takes half, down to one hour; a day that is through is over', () => {
    const w = createWindows(at(5))
    w.counted(w.next(NOW, INTERVAL), NOW)
    const tries: string[] = []
    for (let i = 0; i < 6; i++) {
      const check = w.next(NOW, INTERVAL)
      tries.push(`${((check.until! - check.since!) / HOUR).toFixed(1)} ${w.ranOut(check, NOW)}`)
    }
    // From the hour on there is no half to try.
    expect(tries).toEqual(['24.0 true', '12.0 true', '6.0 true', '3.0 true', '1.5 true', '1.0 false'])
    let now = NOW
    const spans: number[] = []
    while (w.start()! < at(3)) {
      const check = w.next(now, 1e12)
      spans.push((check.until! - check.since!) / HOUR)
      w.counted(check, now++)
    }
    expect(spans.slice(0, 24)).toEqual(Array(24).fill(1))
    expect(spans.slice(24)).toEqual([24])
  })

  it('a heavy today is read from its newest part back to its start, before any older day', () => {
    const w = createWindows(at(5))
    for (let i = 0; i < 2; i++) expect(w.ranOut(w.next(NOW, INTERVAL), NOW)).toBe(true)
    expect(readOn(w, 5, 0)).toEqual(['today 0.25', 'today 0.5 to 0.25', 'today 0.75 to 0.5', 'today 1 to 0.75', 'old 5 to 4'])
    expect(w.start()).toBe(at(4))
  })

  it('the minutes that went by meanwhile are no check of their own', () => {
    const w = createWindows(at(1))
    // Ten minutes until a check is stopped, and one more until the next.
    for (let i = 0; i < 2; i++) w.ranOut(w.next(NOW + i * 11 * MIN, INTERVAL), NOW + i * 11 * MIN)
    const later = NOW + 22 * MIN
    expect(readOn(w, 4, 0, later)).toEqual(['today 0.23', 'today 0.48 to 0.23', 'today 0.73 to 0.48', 'today 1 to 0.73'])
    expect([w.start(), w.isBehind(later, INTERVAL)]).toEqual([later, false])
  })

  it('what is new comes before the rest of today, and the rest is not lost for it', () => {
    const w = createWindows(at(5))
    w.ranOut(w.next(NOW, INTERVAL), NOW)
    expect(readOn(w, 4, INTERVAL)).toEqual(['today 0.5', 'today 0', 'today -0.01', 'today -0.03'])
    expect(next(w, NOW + 3 * INTERVAL + MIN)).toBe('today 1 to 0.5')
  })

  it('asleep for some hours in the middle of it: what was still ahead is read too, unless it is over a day old by then', () => {
    const half = (): Windows => {
      const w = createWindows(at(5))
      for (let i = 0; i < 2; i++) w.ranOut(w.next(NOW, INTERVAL), NOW)
      expect(readOn(w, 2, 0)).toEqual(['today 0.25', 'today 0.5 to 0.25'])
      return w
    }
    expect(readOn(half(), 4, 0, NOW + 0.4 * DAY)).toEqual(['today 0', 'today 0.75 to 0.5', 'old 5 to 4', 'old 4 to 3'])
    expect(readOn(half(), 3, 0, NOW + 0.5 * DAY)).toEqual(['today 0', 'old 5 to 4', 'old 4 to 3'])
  })

  it('a restart in the middle of it: the rest of today still comes before any older day', () => {
    const w = createWindows(at(5))
    for (let i = 0; i < 2; i++) w.ranOut(w.next(NOW, INTERVAL), NOW)
    expect(readOn(w, 2, 0)).toEqual(['today 0.25', 'today 0.5 to 0.25'])
    const again = createWindows(w.start(), undefined, w.readAhead())
    expect(again.isBehind(NOW, INTERVAL)).toBe(true)
    expect(readOn(again, 2, 0)).toEqual(['today 1 to 0.5', 'old 5 to 4'])
  })

  it('a part of the rest that cannot be read waits for its turn among the older days', () => {
    const w = createWindows(at(5))
    w.ranOut(w.next(NOW, INTERVAL), NOW)
    w.counted(w.next(NOW, INTERVAL), NOW)
    const rest = w.next(NOW, INTERVAL)
    expect(say(rest)).toBe('today 1 to 0.5')
    expect(w.missed(rest, NOW)).toBe(0)
    expect(next(w)).toBe('old 5 to 4')
    // A shorter piece of it is tried first when it only took too long.
    const again = createWindows(at(5))
    again.ranOut(again.next(NOW, INTERVAL), NOW)
    again.counted(again.next(NOW, INTERVAL), NOW)
    expect(again.ranOut(again.next(NOW, INTERVAL), NOW)).toBe(true)
    expect(next(again)).toBe('today 0.75 to 0.5')
  })

  it('a part that failed is read by itself too, however new it is: what is new never waits behind it, nor is anything read twice', () => {
    const w = createWindows(at(2.5))
    for (let i = 0; i < 2; i++) w.ranOut(w.next(NOW, INTERVAL), NOW)
    w.counted(w.next(NOW, INTERVAL), NOW)
    const part = w.next(NOW, INTERVAL)
    expect(say(part)).toBe('today 0.5 to 0.25')
    w.missed(part, NOW)
    expect(readOn(w, 4, 0)).toEqual(['today 0.75 to 0.5', 'today 1 to 0.75', 'old 2.5 to 1.5', 'old 1.5 to 1'])
    expect(w.isBehind(NOW, INTERVAL)).toBe(true)
    expect(next(w, NOW + INTERVAL)).toBe('today 0')
    expect(readOn(w, 1, 0)).toEqual(['old 0.5 to 0.25'])
    expect([w.start(), w.isBehind(NOW, INTERVAL)]).toEqual([NOW, false])
  })

  it('of a part that failed only what the window has not come to since is read after Resume', () => {
    const w = createWindows(at(2.8))
    w.ranOut(w.next(NOW, INTERVAL), NOW)
    w.counted(w.next(NOW, INTERVAL), NOW)
    w.missed(w.next(NOW, INTERVAL), NOW)
    expect(readOn(w, 2, 0)).toEqual(['old 2.8 to 1.8', 'old 1.8 to 0.8'])
    w.tryAgain()
    const later = NOW + 0.3 * DAY
    expect(readOn(w, 2, 0, later)).toEqual(['today 0', 'today 0.8 to 0.5'])
    expect(w.isBehind(later, INTERVAL)).toBe(false)
  })

  it('an ordinary check too: the newest part first, and nothing is skipped', () => {
    const w = createWindows(at(0.5))
    expect(w.ranOut(w.next(NOW, INTERVAL), NOW)).toBe(true)
    expect(readOn(w, 3, 0)).toEqual(['today 0.25', 'old 0.5 to 0.25', 'all 0'])
  })

  it('the first check ever has a start from then on', () => {
    const w = createWindows(undefined)
    expect(w.ranOut(w.next(NOW, INTERVAL), NOW)).toBe(true)
    expect(w.start()).toBe(at(1))
    expect(next(w, NOW + MIN)).toBe('today 0.5')
  })

  it('a short one has no half', () => {
    const w = createWindows(NOW - INTERVAL)
    expect(w.ranOut(w.next(NOW, INTERVAL), NOW)).toBe(false)
  })
})

describe('an old day that cannot be read', () => {
  it('is set aside after five misses in a row, which a good check of today does not make good', () => {
    const w = createWindows(at(5))
    let now = NOW
    for (let i = 0; i < 5; i++) {
      w.counted(w.next(now, INTERVAL), now)
      expect(w.gap(now)).toBeUndefined()
      const old = w.next(now, INTERVAL)
      expect(old.kind).toBe('old')
      w.missed(old, now)
      now += INTERVAL
    }
    expect(w.gap(now)).toEqual({ from: at(5), to: at(1), isTodayRead: true })
    // From now on only today, never a day before, also when today is not due.
    for (const later of [now, now + MIN, now + INTERVAL]) {
      const check = w.next(later, INTERVAL)
      expect(check.kind).toBe('today')
      w.counted(check, later)
    }
    expect(w.start()).toBe(at(5))
    w.tryAgain()
    expect(w.gap(now)).toBeUndefined()
    expect(w.next(now + INTERVAL + MIN, INTERVAL)).toMatchObject({ kind: 'old', since: at(5) })
  })

  it('then only what is left of today is still ahead, and each part of it follows at once', () => {
    const w = createWindows(at(5))
    w.ranOut(w.next(NOW, INTERVAL), NOW)
    w.counted(w.next(NOW, INTERVAL), NOW)
    for (let i = 0; i < 5; i++) w.missed({ kind: 'old', since: at(5), until: at(4) }, NOW)
    expect(w.isBehind(NOW, INTERVAL)).toBe(true)
    expect(readOn(w, 1, 0)).toEqual(['today 1 to 0.5'])
    expect(w.isBehind(NOW, INTERVAL)).toBe(false)
  })

  it('misses are counted in a row: a day that was read ends them, and other checks are none', () => {
    const w = createWindows(at(9))
    w.counted(w.next(NOW, INTERVAL), NOW)
    for (let i = 0; i < 4; i++) w.missed(w.next(NOW, INTERVAL), NOW)
    w.counted(w.next(NOW, INTERVAL), NOW)
    for (let i = 0; i < 4; i++) w.missed(w.next(NOW, INTERVAL), NOW)
    for (let i = 0; i < 9; i++) w.missed({ kind: 'today', since: NOW }, NOW)
    expect(w.gap(NOW)).toBeUndefined()
  })
})

describe('while the old days are set aside', () => {
  /** Five days away, the last day read at once or in two halves of which one is left, and the old day failed five times. */
  function aside(o: { half?: boolean } = {}): Windows {
    const w = createWindows(at(5))
    if (o.half) w.ranOut(w.next(NOW, INTERVAL), NOW)
    w.counted(w.next(NOW, INTERVAL), NOW)
    if (o.half) w.missed(w.next(NOW, INTERVAL), NOW)
    for (let i = 0; i < 5; i++) w.missed(w.next(NOW, INTERVAL), NOW)
    return w
  }
  const minute = (n: number): number => NOW + n * MIN

  it('a part of the last day that failed once is tried again at each interval, after what is new', () => {
    const w = aside({ half: true })
    expect(w.gap(NOW)).toEqual({ from: at(5), to: at(0.5), isTodayRead: false })
    // Not at once: each try costs.
    expect(next(w, minute(5))).toBe('today 0')
    expect(readOn(w, 1, 0, minute(20))).toEqual(['today 0'])
    expect(w.isBehind(minute(21), INTERVAL)).toBe(true)
    const part = w.next(minute(21), INTERVAL)
    expect(say(part)).toBe('today 1 to 0.5')
    w.missed(part, minute(21))
    expect(w.isBehind(minute(22), INTERVAL)).toBe(false)
    readOn(w, 1, 0, minute(41))
    expect(readOn(w, 1, 0, minute(42))).toEqual(['today 1 to 0.5'])
    expect(w.gap(minute(42))).toEqual({ from: at(5), to: at(1), isTodayRead: true })
  })

  it('one that is over a day old by now belongs to the older days, and no check follows at once for it', () => {
    const w = aside({ half: true })
    const later = NOW + 0.6 * DAY
    expect(readOn(w, 1, 0, later)).toEqual(['today 0'])
    expect(w.isBehind(later, INTERVAL)).toBe(false)
  })

  it('of several parts one that fails goes behind the others', () => {
    const w = createWindows(at(5))
    for (let i = 0; i < 2; i++) w.ranOut(w.next(NOW, INTERVAL), NOW)
    w.counted(w.next(NOW, INTERVAL), NOW)
    for (let i = 0; i < 5; i++) w.missed({ kind: 'old', since: at(5), until: at(4) }, NOW)
    const first = w.next(NOW, INTERVAL)
    expect(say(first)).toBe('today 0.5 to 0.25')
    w.missed(first, NOW)
    expect(readOn(w, 2, 0)).toEqual(['today 0.75 to 0.5', 'today 1 to 0.75'])
    expect(w.isBehind(NOW, INTERVAL)).toBe(false)
    readOn(w, 1, 0, minute(20))
    expect(next(w, minute(21))).toBe('today 0.5 to 0.25')
  })

  it("the last day counts as read only while its last check was good", () => {
    const w = aside()
    expect(w.gap(NOW)?.isTodayRead).toBe(true)
    w.missed(w.next(minute(20), INTERVAL), minute(20))
    expect(w.gap(minute(20))?.isTodayRead).toBe(false)
    w.counted(w.next(minute(40), INTERVAL), minute(40))
    expect(w.gap(minute(40))?.isTodayRead).toBe(true)
    w.ranOut({ kind: 'today', since: minute(-100) }, minute(60))
    expect(w.gap(minute(60))?.isTodayRead).toBe(false)
  })

  it('Resume tries the old days again, and leaves out what was read since', () => {
    const w = aside()
    // Two days with the app open, and only the old day in the way.
    for (let n = 20; n <= 2 * 24 * 60; n += 20) w.counted(w.next(minute(n), INTERVAL), minute(n))
    const now = minute(2 * 24 * 60 + 5)
    expect(w.gap(now)).toEqual({ from: at(5), to: at(1), isTodayRead: true })
    w.tryAgain()
    expect(readOn(w, 5, 0, now)).toEqual(['old 5 to 4', 'old 4 to 3', 'old 3 to 2', 'old 2 to 1', 'all -2'])
  })

  it('it stops at a hole in what was read since', () => {
    const w = aside()
    w.counted(w.next(minute(20), INTERVAL), minute(20))
    // Asleep for two days: the day between was never read.
    const later = NOW + 2.5 * DAY
    w.counted(w.next(later, INTERVAL), later)
    w.tryAgain()
    expect(readOn(w, 7, 0, later).slice(4)).toEqual(['old -0.01 to -1.01', 'old -1.01 to -1.5', 'all -2.5'])
  })

  it('a restart tries it again, and knows what was read since', () => {
    const w = aside()
    w.counted(w.next(minute(20), INTERVAL), minute(20))
    expect(readOn(createWindows(w.start(), undefined, w.readAhead()), 5, 0, minute(30))).toEqual(['old 5 to 4', 'old 4 to 3', 'old 3 to 2', 'old 2 to 1', 'all -0.01'])
    // Without that it reads all of it again.
    expect(readOn(createWindows(w.start()), 2, 0)).toEqual(['today 1', 'old 5 to 4'])
  })

  it('asleep for a day and some minutes in the middle of it: the minutes go with the day', () => {
    const w = createWindows(at(3))
    w.counted(w.next(NOW, INTERVAL), NOW)
    expect(readOn(w, 4, 0, NOW + DAY + 5 * MIN)).toEqual(['today 0', 'old 3 to 2', 'old 2 to 1', 'all -1'])
  })
})

it('when the cut takes the heavy day away, nothing is behind any more: no check follows at once', () => {
  const w = createWindows(at(2.5), 3 * DAY)
  w.counted(w.next(NOW, INTERVAL), NOW)
  for (let i = 0; i < 5; i++) w.ranOut(w.next(NOW, INTERVAL), NOW)
  // Two more days with the app open now and then, and only today was read in them.
  for (const days of [0.9, 1.8]) w.counted(w.next(NOW + days * DAY, INTERVAL), NOW + days * DAY)
  const later = NOW + 2.3 * DAY
  expect(readOn(w, 1, 0, later)).toEqual(['all -1.8'])
  const left = w.leftOut()
  expect([left[0]!.from, left.at(-1)!.to]).toEqual([at(2.5), at(1)])
  expect([w.start(), w.isBehind(later, INTERVAL)]).toEqual([later, false])
})

it('asleep in the middle of a heavy day: what is new since is not read in the small pieces that the heavy one needs', () => {
  const w = createWindows(at(2.5))
  // An hour is all that a check gets through.
  for (let i = 0; i < 5; i++) w.ranOut(w.next(NOW, INTERVAL), NOW)
  expect(readOn(w, 2, 0)).toEqual(['today 0.04', 'today 0.08 to 0.04'])
  const later = NOW + 14 * HOUR
  expect(readOn(w, 1, 0, later)).toEqual(['today 0'])
  // And the rest of the heavy one goes on as it was.
  expect(readOn(w, 1, 0, later)).toEqual(['today 0.13 to 0.08'])
})

it('today is read by the day again once the heavy part of it is through', () => {
  const w = createWindows(at(9))
  for (let i = 0; i < 2; i++) w.ranOut(w.next(NOW, INTERVAL), NOW)
  expect(readOn(w, 5, 0).slice(-2)).toEqual(['today 1 to 0.75', 'old 9 to 8'])
  // Asleep for two days: not in quarters, which took four checks.
  const later = NOW + 2 * DAY
  expect(readOn(w, 2, 0, later)).toEqual(['today -1', 'old 8 to 7'])
})

describe('how far back it goes by itself', () => {
  const THREE = 3 * DAY

  it('what is older is left out, given once, and never read by itself', () => {
    const w = createWindows(at(14), THREE)
    expect(w.leftOut()).toEqual([])
    expect(readOn(w, 4, 0)).toEqual(['today 1', 'old 3 to 2', 'old 2 to 1', 'all 0'])
    expect(w.leftOut()).toEqual([{ from: at(14), to: at(3) }])
    expect(w.leftOut()).toEqual([])
    // Nothing of these 14 days is too old, so nothing is named.
    expect(w.notReadBefore()).toBeUndefined()
  })

  it('a day more or less than three: an hour is no reason to ask', () => {
    const near = createWindows(at(3) - 55 * MIN, THREE)
    near.next(NOW, INTERVAL)
    expect(near.leftOut()).toEqual([])
    const over = createWindows(at(3.2), THREE)
    over.next(NOW, INTERVAL)
    expect(over.leftOut()).toEqual([{ from: at(3.2), to: at(3) }])
  })

  it('what is older than 14 days is named as before', () => {
    const w = createWindows(at(30), THREE)
    w.next(NOW, INTERVAL)
    expect(w.leftOut()).toEqual([{ from: at(30), to: at(3) }])
    expect(w.notReadBefore()).toBe(at(14))
    readOn(w, 4, 0)
    expect(w.notReadBefore()).toBeUndefined()
  })

  it('a day in the way passes the three days while the app is open: what today has read since is not left out', () => {
    const w = createWindows(at(2.5), THREE)
    w.counted(w.next(NOW, INTERVAL), NOW)
    for (let i = 0; i < 5; i++) w.missed(w.next(NOW, INTERVAL), NOW)
    const minute = (n: number): number => NOW + n * MIN
    for (let n = 20; n <= 3 * 24 * 60; n += 20) w.counted(w.next(minute(n), INTERVAL), minute(n))
    const left = w.leftOut()
    expect(Math.min(...left.map((s) => s.from))).toBe(at(2.5))
    expect(Math.max(...left.map((s) => s.to))).toBe(at(1))
    expect(w.start()).toBe(minute(3 * 24 * 60))
  })
})

it('a start later than now, from a clock that was ahead, is a day before now: what came since would never be read', () => {
  const w = createWindows(NOW + 3 * HOUR)
  expect(w.todayDueAt(INTERVAL)).toBeGreaterThan(NOW)
  w.setNow(NOW)
  expect(w.todayDueAt(INTERVAL)).toBeLessThanOrEqual(NOW)
  expect(w.isBehind(NOW, INTERVAL)).toBe(false)
  expect(next(w)).toBe('all 1')
  // Set back while the app is open, in the middle of an absence too: only what was read later than now is forgotten.
  const open = createWindows(at(3))
  open.counted(open.next(NOW, INTERVAL), NOW)
  const before = NOW - 2 * HOUR
  open.setNow(before)
  expect(open.newestReadAt()).toBeUndefined()
  expect(open.readAhead()).toEqual([])
  expect(next(open, before)).toBe('today 1.08')
  const calm = createWindows(at(0.1))
  calm.setNow(NOW)
  expect(next(calm)).toBe('all 0.1')
})

it('its misses are of one stretch, and end with it: behind a cut that has left it the days are tried', () => {
  const w = createWindows(at(2.6), 3 * DAY)
  w.counted(w.next(NOW, INTERVAL), NOW)
  for (let i = 0; i < 5; i++) w.missed(w.next(NOW, INTERVAL), NOW)
  for (const days of [0.9, 1.8]) w.counted(w.next(NOW + days * DAY, INTERVAL), NOW + days * DAY)
  // Away for two more days, over a restart too: what is left of the first stretch is more than three days ago.
  const later = NOW + 4.1 * DAY
  for (const next of [w, createWindows(w.start(), 3 * DAY, w.readAhead(), w.trouble())]) {
    expect(readOn(next, 3, 0, later)).toEqual(['today -3.1', 'old -1.8 to -2.8', 'old -2.8 to -3.1'])
    expect(next.gap(later)).toBeUndefined()
  }
  // While it is still in reach, it is left alone, whatever of it was tried in pieces.
  const near = createWindows(at(2.6), 3 * DAY)
  near.counted(near.next(NOW, INTERVAL), NOW)
  for (let i = 0; i < 3; i++) near.ranOut(near.next(NOW, INTERVAL), NOW)
  for (let i = 0; i < 5; i++) near.missed(near.next(NOW, INTERVAL), NOW)
  near.counted(near.next(NOW + 0.5 * DAY, INTERVAL), NOW + 0.5 * DAY)
  expect(near.isBehind(NOW + 0.5 * DAY, INTERVAL)).toBe(false)
  expect(near.gap(NOW + 0.5 * DAY)).toBeDefined()
})

it('what it keeps of its misses are numbers that a file can hold, also when nothing was read yet; a click forgets them all', () => {
  const w = createWindows(at(3))
  w.missed({ kind: 'old', since: at(3), until: at(2) }, NOW, true)
  expect(w.trouble()).toEqual({ misses: 1, missedUntil: at(2), span: DAY, heavyUntil: 0, unanswered: 1 })
  w.tryAgain()
  expect(w.trouble()).toMatchObject({ misses: 0, unanswered: 0 })
})

it('its misses, and how much of a day it dares to read, go over a restart; a click begins anew', () => {
  const w = createWindows(at(3))
  w.counted(w.next(NOW, INTERVAL), NOW)
  for (let i = 0; i < 3; i++) w.ranOut(w.next(NOW, INTERVAL), NOW)
  for (let i = 0; i < 4; i++) w.missed(w.next(NOW, INTERVAL), NOW)
  const again = createWindows(w.start(), undefined, w.readAhead(), w.trouble())
  expect(say(again.next(NOW, INTERVAL))).toBe('old 3 to 2.88')
  expect(again.missed(again.next(NOW, INTERVAL), NOW)).toBe(5)
  expect(again.gap(NOW)).toBeDefined()
  again.tryAgain()
  expect(again.gap(NOW)).toBeUndefined()
})

describe('at most 14 days back', () => {
  it('what was before is not read, and is named', () => {
    const w = createWindows(at(90))
    expect(next(w)).toBe('today 1')
    expect(w.start()).toBe(at(14))
    expect(w.notReadBefore()).toBe(at(14))
    expect(readOn(w, 14, 0).at(-1)).toBe('old 2 to 1')
    expect(w.notReadBefore()).toBe(at(14))
    expect(readOn(w, 1, 0)).toEqual(['all 0'])
    expect(w.notReadBefore()).toBeUndefined()
  })

  it('14 days are read, and a restart in the middle does not cut again', () => {
    expect(readOn(createWindows(at(14)), 2, 0)).toEqual(['today 1', 'old 14 to 13'])
    const again = createWindows(at(14))
    again.next(NOW + 30 * MIN, INTERVAL)
    expect(again.notReadBefore()).toBeUndefined()
    expect(again.start()).toBe(at(14))
  })

  it('a day that stays unread until the line passes it is named then', () => {
    const w = createWindows(at(13))
    w.counted(w.next(NOW, INTERVAL), NOW)
    for (let i = 0; i < 5; i++) w.missed(w.next(NOW, INTERVAL), NOW)
    w.next(NOW + DAY, INTERVAL)
    expect(w.notReadBefore()).toBeUndefined()
    w.next(NOW + 2 * DAY, INTERVAL)
    expect(w.notReadBefore()).toBe(at(12))
    w.next(NOW + 3 * DAY, INTERVAL)
    expect(w.notReadBefore()).toBe(at(11))
  })
})
