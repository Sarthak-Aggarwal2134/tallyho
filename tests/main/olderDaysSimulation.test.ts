// Random weeks of one computer: it sleeps for minutes or for weeks, is locked, the app is quit in the middle of anything, and the
// user asks for the older days, leaves them, pauses, or changes the interval. Checks fail, take too long, or find no Slack. What
// was read is kept here as stretches of time, from the prompts alone. What must hold is said at `settle` and `isPaidForNothing`.
import { describe, expect, it } from 'vitest'
import { checksFor, without, type Stretch } from '../../src/main/watcher/windows'
import { seeded } from '../shared/random'
import { createWorld, DAY, HOUR, MIN, NOW, type Check } from './watcherWorld'

interface Kind {
  /** Checks fail, run out of time or find no Slack at random. */
  flaky?: boolean
  /** Some days are too much for one check. */
  heavy?: boolean
  /** The app is quit and started again. */
  quits?: boolean
}

/** A window begins and ends on a full second. */
const ROUNDING = 5000
const lengthOf = (all: Stretch[]): number => all.reduce((sum, s) => sum + s.to - s.from, 0)

async function simulate(seed: number, kind: Kind): Promise<{ wrong: string[]; older: number; asked: number }> {
  const random = seeded(seed)
  const between = (from: number, to: number): number => Math.floor(from + random() * (to - from))
  const wrong = new Set<string>()
  /** Nothing goes wrong while this is on. */
  let isCalm = false
  const slow = Array.from({ length: kind.heavy ? 12 : 0 }, () => {
    const from = NOW + between(-20 * DAY, 60 * DAY)
    return { from, to: from + DAY, most: between(4, 12) * HOUR }
  })
  const first = between(0, 20 * DAY)
  const w = createWorld({
    away: first,
    takes: () => between(30_000, 6 * MIN),
    ends: (c) => {
      if (slow.some((s) => Math.min(c.until, s.to) - Math.max(c.since, s.from) > s.most)) return { outcome: 'timeout', slackRead: false, error: 'too long' }
      const chance = kind.flaky && !isCalm ? random() : 1
      if (chance < 0.08) return { outcome: 'timeout', slackRead: false, error: 'too long' }
      if (chance < 0.2) return { outcome: 'failed', slackRead: false, error: 'boom' }
      return chance < 0.3 ? { slackRead: false, connectors: { slack: false, jira: true } } : {}
    }
  })

  /** Everything before was read, and what the user left counts as if it was. */
  let isLeft: Stretch[] = [{ from: 0, to: NOW - first }]
  const wasRead = (c: Check): boolean => c.isRead === true
  const unread = (from: number, to: number): Stretch[] =>
    without({ from, to }, [...isLeft, ...w.checks.filter(wasRead).map((c) => ({ from: c.since, to: c.until }))]).filter((s) => s.to - s.from > ROUNDING)

  // --- What each check may be ---
  let seen = 0
  /** Checks up to here were made before the last click: Resume, "Read them", Check now. */
  let clicked = 0
  let hasAsked = false
  let older = 0
  /** None by itself sooner than an interval after the last one began, but for a failure's wait and the days of an absence. */
  function isPaidForNothing(): void {
    for (; seen < w.checks.length; seen++) {
      const c = w.checks[seen]!
      const before = w.checks[seen - 1]
      const isPiece = c.until !== c.at
      const known = w.checks.slice(0, seen).filter(wasRead).map((x) => ({ from: x.since, to: x.until }))
      const twice = c.until - c.since - lengthOf(without({ from: c.since, to: c.until }, known))
      if (twice > ROUNDING) wrong.add(`${isPiece ? 'a day' : 'today'} was read twice`)
      if (c.at - c.since > 85 * HOUR) {
        older++
        if (!hasAsked) wrong.add('an older day was read and nobody had asked')
      }
      if (!before || seen <= clicked || before.outcome === undefined || !wasRead(before)) continue
      const lastNewest = w.checks.slice(0, seen).findLast((x) => x.until === x.at && wasRead(x))
      const interval = w.settings.watcherIntervalMin * MIN
      if (!isPiece && before.until === before.at && c.at - before.at < interval) wrong.add('a check came too soon')
      if (!isPiece && lastNewest && c.at - lastNewest.at < interval) wrong.add('today was read again too soon')
    }
  }

  /** Waits until everything that is ahead was read, and compares what is left with what the app says is left. */
  async function settle(): Promise<void> {
    isCalm = true
    w.user.state = 'active'
    await w.wake()
    for (let i = 0; ; i++) {
      await w.pass(MIN)
      const { state, message, older: line } = w.status()
      const last = w.checks.at(-1)
      if (state === 'stopped' || message?.includes('Pause and resume')) {
        w.watcher().stop()
        w.watcher().start()
        clicked = w.checks.length
        await w.flush()
      } else if (state === 'idle' && last && wasRead(last) && last.until === last.at && !line?.reading && w.now() - last.at < 8 * MIN && (w.status().nextCheckAt ?? 0) > w.now()) break
      if (i > 3000) return void wrong.add('it never comes to rest')
    }
    isPaidForNothing()
    const newest = w.checks.at(-1)!.at
    if (unread(newest - 3 * DAY, newest).length > 0) wrong.add('something of the last three days was missed')
    // The line in the panel: exactly what is not read of 14 days, by the time that it was written.
    const says = w.status().older?.days ?? 0
    const isTrue = [0, 1, 2, 3, 4, 5, 6, 7].some((m) => unread(w.now() - m * MIN - 14 * DAY, newest).reduce((sum, s) => sum + checksFor(s), 0) === says)
    if (!isTrue) wrong.add('the panel does not say what is left')
    isCalm = false
  }

  let asked = 0
  await w.launch()
  for (let i = 0; i < 45; i++) {
    const what = random()
    if (what < 0.35) await w.pass(between(1, 90) * MIN)
    else if (what < 0.45) {
      for (let n = 0; n < 4; n++) {
        await w.wake()
        await w.pass(between(1, 10) * MIN)
      }
    } else if (what < 0.53) await w.sleep(between(1, 20) * HOUR)
    else if (what < 0.6) await w.sleep(between(1, random() < 0.7 ? 12 : 40) * DAY)
    else if (what < 0.65) {
      w.user.state = 'locked'
      await w.pass(between(5, 300) * MIN)
      w.user.state = 'active'
      await w.wake()
    } else if (what < 0.75 && kind.quits) {
      w.quit()
      if (random() < 0.3) w.setClock(between(1, 120) * HOUR)
      await w.launch()
    } else if (what < 0.87 && w.status().older && !w.status().older!.reading) {
      isPaidForNothing()
      clicked = w.checks.length
      hasAsked = true
      asked++
      await w.answer('read')
    } else if (what < 0.9) {
      w.settings.watcherIntervalMin = between(15, 31)
      w.watcher().settingsSaved(w.settings)
      await w.flush()
      // One that is due by the new one is due.
      clicked = w.checks.length
    } else if (what < 0.93) {
      isPaidForNothing()
      clicked = w.checks.length
      w.watcher().stop()
      await w.pass(between(1, 60) * MIN)
      w.watcher().start()
      await w.flush()
    } else {
      await settle()
      if (random() < 0.3) {
        const left = unread(0, w.now() - 3 * DAY)
        await w.answer('leave')
        isLeft = [...isLeft, ...left]
      }
    }
    isPaidForNothing()
    if (!w.status().older?.reading) hasAsked = false
  }
  await settle()
  return { wrong: [...wrong], older, asked }
}

/** More of them with `TD_HISTORIES=2000 npx vitest run --testTimeout 900000 ...`. */
const HISTORIES = Number(process.env['TD_HISTORIES'] ?? 40)

describe('no check that nobody expected, and nothing missed in silence', () => {
  it.each<[string, Kind]>([
    ['with absences, clicks and unlocks', {}],
    ['with starts of the app in the middle of anything', { quits: true }],
    ['with days that are too much for one check', { heavy: true, quits: true }],
    ['with checks that fail at random', { flaky: true }],
    ['with all of it', { flaky: true, heavy: true, quits: true }]
  ])('%s', async (_n, kind) => {
    const runs = []
    for (let seed = 0; seed < HISTORIES; seed++) runs.push({ seed, ...(await simulate(seed, kind)) })
    expect(runs.filter((r) => r.wrong.length > 0).map((r) => `seed ${r.seed}: ${r.wrong.join('; ')}`)).toEqual([])
    // It would also find nothing if nobody ever asked.
    expect(runs.reduce((sum, r) => sum + r.older, 0)).toBeGreaterThan(5 * HISTORIES)
  })
})
