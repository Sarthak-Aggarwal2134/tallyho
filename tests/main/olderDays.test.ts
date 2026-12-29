import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createOlderDays, type KeptOlder } from '../../src/main/watcher/olderDays'
import { createWatcherState } from '../../src/main/watcher/watcherState'
import { without } from '../../src/main/watcher/windows'
import { createWorld, DAY, HOUR, MIN, NOW, type Check } from './watcherWorld'

const at = (daysAgo: number): number => NOW - daysAgo * DAY
const days = (from: number, to: number): { from: number; to: number } => ({ from: at(from), to: at(to) })

function create(kept?: KeptOlder) {
  const saved: KeptOlder[] = []
  const older = createOlderDays({ ...(kept && { kept }), save: (k) => void saved.push(structuredClone(k)) })
  /** The window leaves these out at `now`. `newestReadAt`: the user was not away, and only an old day was in the way. */
  const cut = (left: Array<{ from: number; to: number }>, now = NOW, newestReadAt?: number): void =>
    older.setAside({ leftOut: () => left, start: () => left.at(-1)!.to, newestReadAt: () => newestReadAt }, now)
  /** Reads until nothing is left of what was asked for, as "from to to" in days before NOW. */
  const readAll = (): string[] => {
    const read: string[] = []
    for (let piece = older.next(); piece && read.length < 50; piece = older.next()) {
      read.push(`${(NOW - piece.since!) / DAY} to ${(NOW - piece.until!) / DAY}`)
      older.counted(piece)
    }
    return read
  }
  return { older, cut, readAll, last: () => saved.at(-1)! }
}

describe('the days that are set aside', () => {
  it('wait until the user asks, and are read in order then, a day at a time', () => {
    const { cut, older, readAll } = create()
    expect(older.status(NOW)).toBeUndefined()
    cut([days(7, 3)])
    expect(older.status(NOW)).toEqual({ days: 4, isNew: true })
    expect(older.next()).toBeUndefined()
    older.read(NOW)
    expect(older.status(NOW)).toEqual({ days: 4, reading: { day: 1, of: 4 } })
    expect(readAll()).toEqual(['7 to 6', '6 to 5', '5 to 4', '4 to 3'])
    expect(older.status(NOW)).toBeUndefined()
  })

  it('at most 14 days back: what is older drops out, more of it each day, and at none the line goes', () => {
    const { cut, older } = create()
    cut([days(60, 3)])
    expect(older.status(NOW)?.days).toBe(11)
    expect(older.status(NOW + 0.5 * DAY)?.days).toBe(11)
    expect(older.status(NOW + DAY)?.days).toBe(10)
    expect(older.status(NOW + 10.5 * DAY)?.days).toBe(1)
    expect(older.status(NOW + 11 * DAY)).toBeUndefined()
    older.read(NOW + 11 * DAY)
    expect(older.next()).toBeUndefined()
  })

  it('the number is that of the checks: a rest of less than an hour goes with the day before it', () => {
    const { cut, older, readAll } = create()
    cut([{ from: at(7) - 50 * MIN, to: at(3) }])
    expect(older.status(NOW)?.days).toBe(4)
    older.read(NOW)
    expect(readAll()).toHaveLength(4)
    cut([{ from: at(3), to: at(3) + 2 * HOUR }, days(2, 0.5)])
    expect(older.status(NOW)?.days).toBe(3)
    older.read(NOW)
    expect(readAll()).toHaveLength(3)
  })

  it('a second absence is added; the notice comes once for each', () => {
    const { cut, older, readAll } = create()
    cut([days(14, 3)])
    older.told()
    expect(older.status(NOW)).toEqual({ days: 11 })
    // Nothing was read since, and the line moved on: the same absence.
    cut([{ from: at(3), to: at(3) + 2 * HOUR }], NOW + 2 * HOUR)
    expect(older.status(NOW)).not.toHaveProperty('isNew')
    const later = NOW + 8 * DAY
    cut([{ from: NOW + DAY, to: later - 3 * DAY }], later)
    // Of the first one three days are left, of which two hours came later, and four of the second one.
    expect(older.status(later)).toEqual({ days: 4 + 4, isNew: true })
    older.read(later)
    expect(readAll()).toHaveLength(8)
  })

  it('without an absence they are days that would have been read by themselves: they go with those that the user has asked for', () => {
    const { cut, older, readAll } = create()
    cut([days(9, 3)])
    older.read(NOW)
    older.counted(older.next()!)
    // The app was open or closed for hours, with a day in the way that is more than three days old by now.
    cut([days(2, 1)], NOW + DAY, NOW + 0.5 * DAY)
    expect(older.status(NOW + DAY)).toEqual({ days: 6, reading: { day: 2, of: 7 } })
    expect(readAll()).toHaveLength(6)
    cut([days(0.9, 0.5)], NOW + 1.5 * DAY, NOW + 1.4 * DAY)
    expect(older.status(NOW + 1.5 * DAY)).toEqual({ days: 1, isNew: true })
  })

  it('left ones are gone, the running one ends without an effect, and nothing follows it', () => {
    const { cut, older, last } = create()
    cut([days(7, 3)])
    older.leave()
    expect(older.status(NOW)).toBeUndefined()
    cut([days(2, 1)])
    older.read(NOW)
    const running = older.next()!
    older.leave()
    older.counted(running)
    expect(older.next()).toBeUndefined()
    expect(last()).toMatchObject({ stretches: [], askedDays: 0 })
  })

  it('a day that ran out of time is halved down to an hour, and whole days come after it again', () => {
    const { cut, older } = create()
    cut([days(6, 3)])
    older.read(NOW)
    const hours = (): number => (older.next()!.until! - older.next()!.since!) / HOUR
    expect(older.ranOut(older.next()!)).toBe(true)
    expect(hours()).toBe(12)
    older.counted(older.next()!)
    expect(hours()).toBe(12)
    // Still the first of three days: it takes two checks.
    expect(older.status(NOW)?.reading).toEqual({ day: 1, of: 3 })
    older.counted(older.next()!)
    expect(hours()).toBe(24)
    for (let i = 0; i < 5; i++) expect(older.ranOut(older.next()!)).toBe(true)
    expect(hours()).toBe(1)
    expect(older.ranOut(older.next()!)).toBe(false)
  })

  it('five misses in a row end the click: they are offered again, and named, until the user answers', () => {
    const { cut, older, readAll } = create()
    cut([days(6, 3)])
    older.read(NOW)
    older.counted(older.next()!)
    for (let i = 1; i <= 5; i++) {
      expect(older.gap(NOW)).toBeUndefined()
      expect(older.missed(older.next()!, NOW)).toBe(i)
    }
    expect(older.next()).toBeUndefined()
    expect(older.gap(NOW)).toEqual(days(5, 3))
    expect(older.status(NOW)).toEqual({ days: 2 })
    older.read(NOW)
    expect(older.gap(NOW)).toBeUndefined()
    expect(readAll()).toEqual(['5 to 4', '4 to 3'])
  })
})

describe('over a restart', () => {
  let dir: string
  let file: string
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'td-older-'))
    file = join(dir, 'watcher-state.json')
  })
  afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

  it('the state keeps them, through every other write', async () => {
    const state = createWatcherState(file)
    const { cut, older, last } = create()
    cut([days(14, 3)])
    older.read(NOW)
    older.counted(older.next()!)
    await state.setOlder(last())
    await state.saw({ tools: ['mcp__a__one'], users: ['U0123ABCD'] })
    await state.setLookedBack()
    await state.setBegan(NOW)
    const { older: kept } = await createWatcherState(file).read()
    expect(kept).toEqual(last())
    const again = create(kept)
    expect(again.older.status(NOW)).toEqual({ days: 10, reading: { day: 2, of: 11 } })
    expect(again.readAll()).toHaveLength(10)
  })

  const calm = { misses: 0, missedUntil: 0, span: DAY, heavyUntil: 0, unanswered: 0 }
  const good: KeptOlder = { stretches: [days(5, 3)], askedDays: 0, upTo: at(3), isTold: true, ahead: [days(1, 0)], trouble: calm, windowTrouble: { misses: 5, missedUntil: at(1), span: HOUR, heavyUntil: at(2), unanswered: 2 } }
  it.each<[string, unknown]>([
    ['no list', { ...good, stretches: 'all' }],
    ['a stretch that ends before it begins', { ...good, stretches: [days(3, 5)] }],
    ['no number', { ...good, stretches: [{ from: 'x', to: at(3) }] }],
    ['a number of checks that nobody was asked about', { ...good, askedDays: 5000 }],
    ['hours that were read, but no times', { ...good, ahead: [{ from: null, to: at(0) }] }],
    ['far too many', { ...good, stretches: Array.from({ length: 500 }, (_, i) => days(5 + i, 4.5 + i)) }],
    ['nothing at all', null]
  ])('a damaged entry is dropped, and the rest of the file is kept: %s', async (_n, older) => {
    await writeFile(file, JSON.stringify({ tools: ['mcp__a__one'], lookedBack: true, beganAt: NOW, older }))
    expect(await createWatcherState(file).read()).toEqual({ tools: ['mcp__a__one'], lookedBack: true, beganAt: NOW })
    await writeFile(file, JSON.stringify({ tools: ['mcp__a__one'], lookedBack: true, beganAt: 'soon', older: good }))
    expect(await createWatcherState(file).read()).toEqual({ tools: ['mcp__a__one'], lookedBack: true, older: good })
    expect(JSON.parse(await readFile(file, 'utf8'))).toMatchObject({ older: good })
  })

  it('one that was saved before the misses were is taken as it is', async () => {
    const before: Partial<KeptOlder> = { ...good }
    delete before.trouble
    delete before.windowTrouble
    await writeFile(file, JSON.stringify({ tools: [], lookedBack: true, older: before }))
    expect((await createWatcherState(file).read()).older).toEqual({ ...before, trouble: calm, windowTrouble: calm })
    await writeFile(file, JSON.stringify({ tools: [], lookedBack: true, older: { ...good, trouble: { misses: 'x' } } }))
    expect((await createWatcherState(file).read()).older).toEqual({ ...good, trouble: calm })
  })

  it('a time in the future, from a clock that was wrong, holds nothing back', () => {
    const { older } = create({ ...good, stretches: [{ from: NOW + DAY, to: NOW + 9 * DAY }], upTo: NOW + 9 * DAY, ahead: [days(1, 0), days(-3, -4)] })
    expect(older.status(NOW)).toBeUndefined()
    expect(older.windowStart(at(1), NOW)).toBe(at(1))
    expect(older.ahead(NOW)).toEqual([days(1, 0)])
    expect(create({ ...good, upTo: at(3) }).older.windowStart(at(9), NOW)).toBe(at(3))
    expect(create({ ...good, upTo: at(3) }).older.windowStart(at(1), NOW)).toBe(at(1))
    expect(create().older.windowStart(undefined, NOW)).toBeUndefined()
  })
})

describe('the watcher after an absence', () => {
  it('a weekend needs no click and takes 3 checks, one after the other', async () => {
    const w = createWorld({ away: 63 * HOUR })
    await w.launch()
    await w.pass(15 * MIN)
    expect(w.windows()).toEqual(['1 to 0', '2.63 to 1.63', '1.63 to 1'])
    expect(w.notices).toEqual([])
    expect(w.status()).not.toHaveProperty('older')
    // The next one is a whole interval after the last one began.
    await w.pass(25 * MIN)
    expect(w.gaps()).toEqual([3, 3, 20])
    expect(w.checks[3]!.since).toBe(NOW)
  })

  it('three days exactly take 3 too', async () => {
    const w = createWorld({ away: 3 * DAY })
    await w.launch()
    await w.pass(20 * MIN)
    expect(w.windows()).toEqual(['1 to 0', '3 to 2', '2 to 1'])
  })

  it('14 days take 3, then the line says 11, and after the click 11 more: each day once', async () => {
    const w = createWorld({ away: 14 * DAY })
    await w.launch()
    await w.pass(3 * HOUR)
    // Only what is new, once for each interval.
    const own = w.checks.length
    expect(w.windows().slice(0, 3)).toEqual(['1 to 0', '3 to 2', '2 to 1'])
    expect(w.gaps().slice(2).every((g) => g === 20)).toBe(true)
    expect(w.notices).toEqual([11])
    expect(w.status().older).toEqual({ days: 11 })
    await w.answer('read')
    // At once, for it is a click.
    expect(w.checks).toHaveLength(own + 1)
    await w.pass(1 * HOUR)
    const older = w.checks.slice(own).filter((c) => c.until < at(1))
    expect(older).toHaveLength(11)
    expect(w.status()).not.toHaveProperty('older')
    const read = [...w.checks].sort((a, b) => a.since - b.since)
    // What passed the 14 days since is gone; everything after that was read, and no moment twice.
    expect(read[0]!.since).toBeGreaterThanOrEqual(at(14))
    expect(read[0]!.since).toBeLessThan(at(14) + 4 * HOUR)
    for (const [i, c] of read.slice(1).entries()) expect(Math.abs(c.since - read[i]!.until)).toBeLessThanOrEqual(1000)
  })

  it('asked for at once: the three days that it reads by itself come first, so that a day in the way never hides them', async () => {
    const w = createWorld({ away: 14 * DAY })
    await w.launch()
    await w.pass(1 * MIN)
    await w.answer('read')
    await w.pass(14 * MIN)
    expect(w.windows().slice(0, 5)).toEqual(['1 to 0', '3 to 2', '2 to 1', '14 to 13', '13 to 12'])
  })

  it('today is still read again whenever it is due, before the next older day', async () => {
    const w = createWorld({ away: 14 * DAY })
    await w.launch()
    await w.pass(15 * MIN)
    await w.answer('read')
    await w.pass(50 * MIN)
    const newest = w.checks.filter((c) => c.until === c.at)
    expect(newest.length).toBeGreaterThanOrEqual(3)
    for (const [i, c] of newest.slice(1).entries()) expect(c.at - newest[i]!.at).toBeLessThanOrEqual(23 * MIN)
    // With Jira, which the older days have not.
    for (const c of w.checks) expect(c.opts.prompt.includes('sync_jira')).toBe(c.until === c.at)
  })

  it('says how far it is, and Leave them stops after the running one', async () => {
    const w = createWorld({ away: 14 * DAY })
    await w.launch()
    await w.pass(15 * MIN)
    await w.answer('read')
    await w.pass(9.5 * MIN)
    expect(w.status()).toMatchObject({ state: 'checking', older: { days: 9, reading: { day: 3, of: 11 } } })
    const running = w.checks.length
    await w.answer('leave')
    expect(w.status()).not.toHaveProperty('older')
    expect(w.status().state).toBe('checking')
    await w.pass(10 * MIN)
    expect(w.checks[running - 1]!.outcome).toBe('success')
    expect(w.checks.slice(running).every((c) => c.until === c.at)).toBe(true)
    w.quit()
    await w.launch()
    expect(w.status()).not.toHaveProperty('older')
  })

  it.each([
    ['before the click', 0],
    ['in the middle of it', 5]
  ])('a restart %s loses nothing and reads nothing twice', async (_n, before) => {
    const w = createWorld({ away: 14 * DAY })
    await w.launch()
    await w.pass(15 * MIN)
    if (before > 0) {
      await w.answer('read')
      await w.pass(before * 3 * MIN + 1 * MIN)
      expect(w.status().older?.reading?.day).toBeGreaterThan(3)
    }
    // Hard, in the middle of whatever ran: that one was not read.
    w.quit()
    const cut = w.checks.at(-1)!
    if (cut.outcome === undefined) w.checks.pop()
    await w.launch()
    expect(w.notices).toEqual([11])
    if (before === 0) {
      expect(w.status().older).toEqual({ days: 11 })
      await w.answer('read')
    }
    await w.pass(2 * HOUR)
    expect(w.checks.filter((c) => c.until < at(2.5)).map((c) => Math.round((c.until - c.since) / HOUR))).toEqual(Array(11).fill(24))
    const read = w.checks.filter((c) => c.until < NOW).sort((a, b) => a.since - b.since)
    for (const [i, c] of read.slice(1).entries()) expect(Math.abs(c.since - read[i]!.until)).toBeLessThanOrEqual(1000)
    expect(w.status()).not.toHaveProperty('older')
  })

  it('closed when only today was read: the days before it follow, and today is not read again, nor offered later', async () => {
    const w = createWorld({ away: 5 * DAY })
    await w.launch()
    await w.pass(4 * MIN)
    w.quit()
    w.checks.pop()
    await w.launch()
    await w.pass(30 * MIN)
    expect(w.windows()).toEqual(['1 to 0', '0 to -0.02', '3 to 2', '2 to 1'])
    const again = createWorld({ away: 5 * DAY })
    await again.launch()
    await again.pass(4 * MIN)
    again.quit()
    again.setClock(6 * DAY)
    await again.launch()
    await again.pass(30 * MIN)
    // Two days of before, and what was not read of the last three then: two of them, and three since.
    expect(again.status().older).toEqual({ days: 2 + 2 + 3 })
  })

  it('closed before its first check has ended: what is set aside stays so, also when the user has left it', async () => {
    const w = createWorld({ away: 14 * DAY })
    await w.launch()
    await w.pass(1 * MIN)
    await w.answer('leave')
    w.quit()
    await w.launch()
    await w.pass(30 * MIN)
    expect(w.status()).not.toHaveProperty('older')
    expect(w.notices).toEqual([11])
    expect(w.windows(1).slice(0, 3)).toEqual(['0.99 to -0.01', '3 to 2', '2 to 0.99'])
  })

  it('a second absence before the click: both stay set aside, and no day that was read is among them', async () => {
    const w = createWorld({ away: 10 * DAY })
    await w.launch()
    await w.pass(2 * HOUR)
    expect(w.status().older).toEqual({ days: 7 })
    await w.sleep(5 * DAY - 2 * HOUR)
    await w.pass(1 * HOUR)
    // The first is 15 to 8 days ago by now, so a day of it is gone; the second had two more.
    expect(w.status().older).toEqual({ days: 6 + 2 })
    expect(w.notices).toEqual([7, 8])
    const own = w.checks.length
    await w.answer('read')
    await w.pass(1 * HOUR)
    const older = w.checks.slice(own).filter((c) => c.until !== c.at)
    expect(older).toHaveLength(8)
    // From three days before the first return until it: read then, and not again.
    for (const c of older) expect(c.until <= at(3) + 1000 || c.since >= NOW - 1000).toBe(true)
  })

  it('another long absence in the middle of it: the rest is offered again, for nobody waits for it any more', async () => {
    const w = createWorld({ away: 14 * DAY })
    await w.launch()
    await w.pass(15 * MIN)
    await w.answer('read')
    await w.pass(10 * MIN)
    await w.sleep(4 * DAY)
    await w.pass(1 * HOUR)
    expect(w.status().older).toEqual({ days: 8 })
    expect(w.notices).toEqual([11, 8])
    const n = w.checks.length
    await w.pass(1 * HOUR)
    expect(w.checks.slice(n).every((c) => c.until === c.at)).toBe(true)
  })

  it('a day that cannot be read is shown as before, today goes on, and the click can be made again', async () => {
    let isDown = true
    const bad = (c: Check): boolean => isDown && c.until < at(12)
    const w = createWorld({ away: 14 * DAY, takes: MIN, ends: (c) => (bad(c) ? { outcome: 'failed', slackRead: false, error: 'API Error: 529 overloaded' } : {}) })
    await w.launch()
    await w.pass(5 * MIN)
    await w.answer('read')
    await w.pass(3 * HOUR)
    expect(w.checks.filter(bad)).toHaveLength(5)
    const shown = /^Messages from \d{1,2} \w{3,4}, \d{2}:\d{2} to \d{1,2} \w{3,4}, \d{2}:\d{2} could not all be read\. "Read them" in the Watcher panel tries again$/
    expect(w.status()).toMatchObject({ state: 'idle', message: expect.stringMatching(shown), unread: expect.stringMatching(shown), older: { days: 11 } })
    expect(w.checks.at(-1)!.until).toBe(w.checks.at(-1)!.at)
    isDown = false
    await w.answer('read')
    expect(w.status().message).not.toMatch(/could not all be read/)
    await w.pass(1 * HOUR)
    expect(w.status()).not.toHaveProperty('older')
    expect(w.status()).not.toHaveProperty('message')
  })

  it.each(
    [38, 62].flatMap((away) => [1, 2].flatMap((workdays) => [6, 8, 9, 10, 12].flatMap((hours) => [true, false].map((isStarted) => [away, workdays, hours, isStarted ? 'started anew each morning' : 'only asleep', isStarted] as const))))
  )('days that could not be read hide no later absence: %i h away, %i workdays of %i h with the app %s, and a weekend', async (away, workdays, hours, _n, isStarted) => {
    let isDown = true
    const w = createWorld({ away: away * HOUR, takes: MIN, ends: (c) => (isDown && c.until !== c.at ? { outcome: 'failed', slackRead: false, error: 'boom' } : {}) })
    const next = async (ms: number): Promise<void> => {
      if (!isStarted) return w.sleep(ms)
      w.quit()
      w.setClock(ms)
      await w.launch()
    }
    await w.launch()
    for (let day = 0; day < workdays; day++) {
      if (day > 0) await next((24 - hours) * HOUR)
      await w.pass(hours * HOUR)
    }
    const failed = w.checks.filter((c) => c.outcome === 'failed').length
    // Slack answers again by then.
    isDown = false
    const left = w.now()
    const before = w.checks.length
    await next(63 * HOUR)
    await w.pass(2 * HOUR)
    const read = w.checks.slice(before).filter((c) => c.isRead)
    expect(without({ from: left, to: w.checks.at(-1)!.at }, read.map((c) => ({ from: c.since, to: c.until }))).filter((s) => s.to - s.from > 21 * MIN)).toEqual([])
    // The tries are no more for it.
    expect(failed).toBeLessThanOrEqual(5)
  })

  it('days that cannot be read are not tried anew by each start of the app: only a click does that', async () => {
    let isDown = true
    const bad = (c: Check): boolean => isDown && c.until !== c.at
    // Too much for one check whatever its length, so that each day would be halved down to an hour before it is given up.
    const w = createWorld({ away: 3 * DAY, takes: MIN, ends: (c) => (bad(c) ? { outcome: 'timeout', slackRead: false, error: 'too long' } : {}) })
    await w.launch()
    for (let i = 0; i < 8; i++) {
      await w.pass(1 * HOUR)
      w.quit()
      await w.launch()
    }
    await w.pass(1 * HOUR)
    // Four times half of it, and five that failed.
    expect(w.checks.filter((c) => c.until !== c.at).length).toBeLessThanOrEqual(10)
    expect(w.status().message).toMatch(/could not all be read.* Pause and resume the watcher to try again$/)
    isDown = false
    w.watcher().stop()
    w.watcher().start()
    await w.pass(1 * HOUR)
    expect(w.status()).not.toHaveProperty('message')
    // The same for those that the user asked for, quit in the middle of their misses.
    isDown = true
    const older = createWorld({ away: 14 * DAY, takes: MIN, ends: (c) => (c.until < at(3) + 1000 && isDown ? { outcome: 'failed', slackRead: false, error: 'boom' } : {}) })
    await older.launch()
    await older.pass(5 * MIN)
    await older.answer('read')
    for (let i = 0; i < 8; i++) {
      await older.pass(3 * MIN)
      older.quit()
      older.setClock(20 * MIN)
      await older.launch()
    }
    await older.pass(2 * HOUR)
    expect(older.checks.filter((c) => c.until < at(3) + 1000 && c.outcome !== undefined)).toHaveLength(5)
    expect(older.status().older).toEqual({ days: 11 })
  })

  it('an older day that is too much for one check is read in halves', async () => {
    const w = createWorld({ away: 14 * DAY, takes: 2 * MIN, ends: (c) => (c.until < at(12.5) && c.until - c.since > 13 * HOUR ? { outcome: 'timeout', slackRead: false, error: 'too long' } : {}) })
    await w.launch()
    await w.pass(7 * MIN)
    const own = w.checks.length
    await w.answer('read')
    await w.pass(2 * MIN)
    expect(w.status()).toMatchObject({ state: 'error', message: 'too long. Trying again in 60 s.', older: { reading: { day: 1, of: 11 } } })
    await w.pass(1 * HOUR)
    const older = w.checks.slice(own).filter((c) => c.until !== c.at)
    expect(older.slice(0, 4).map((c) => Math.round((c.until - c.since) / HOUR))).toEqual([24, 12, 12, 24])
    expect(older).toHaveLength(13)
  })

  it('while Slack cannot be read at all the older days wait: today comes first', async () => {
    let isOut = false
    const w = createWorld({ away: 14 * DAY, ends: () => (isOut ? { slackRead: false, connectors: { slack: false, jira: true, signedOut: ['slack'] } } : {}) })
    await w.launch()
    await w.pass(15 * MIN)
    await w.answer('read')
    await w.pass(1 * MIN)
    isOut = true
    const n = w.checks.length
    await w.pass(1 * HOUR)
    expect(w.checks.slice(n).filter((c) => c.until !== c.at).length).toBeLessThanOrEqual(2)
    isOut = false
    await w.pass(2 * HOUR)
    expect(w.status()).not.toHaveProperty('older')
  })

  it('each of them looks for the answers in the days that were read before it, also when the user leaves them in the middle', async () => {
    const w = createWorld({ away: 14 * DAY })
    await w.launch()
    await w.pass(15 * MIN)
    expect(w.checks.some((c) => c.opts.answersAfter !== undefined)).toBe(false)
    // Of the last three days the search for the user's own messages goes up to now by itself, in each of them.
    expect(w.checks.filter((c) => c.until < NOW)).toHaveLength(2)
    for (const c of w.checks) expect(c.opts.prompt).not.toMatch(/, in c\) to/)
    await w.answer('read')
    await w.pass(5 * MIN)
    await w.answer('leave')
    await w.pass(1 * HOUR)
    const older = w.checks.filter((c) => c.until < at(2.5))
    expect(older).toHaveLength(2)
    for (const c of older) {
      expect(c.opts.answersAfter).toBe(Math.floor(c.until / 1000))
      expect(c.opts.prompt).toContain(`after set to ${c.opts.answersAfter}, sort timestamp, sort_dir asc`)
      expect(c.opts).not.toHaveProperty('lookBack')
    }
  })

  it('one without these searches does not count twice; the third time it does, or the days after it would never be read', async () => {
    // A model that never gets them right. What the runner makes of it is in its own test.
    const lacks = (c: Check): boolean => c.opts.answersAfter !== undefined && c.opts.mayLackAnswers !== true
    const w = createWorld({ away: 14 * DAY, takes: MIN, ends: (c) => (lacks(c) ? { slackRead: false, lacksAnswers: true } : {}) })
    await w.launch()
    await w.pass(5 * MIN)
    await w.answer('read')
    await w.pass(1 * HOUR)
    // The count of them goes over a restart.
    w.quit()
    await w.launch()
    await w.pass(14 * HOUR)
    const older = w.checks.filter((c) => c.until < at(2.5) && c.outcome !== undefined)
    // Two tries for the first day, and none for the others: a click costs about what was offered.
    expect(older).toHaveLength(13)
    expect(older.filter((c) => c.isRead)).toHaveLength(11)
    expect(w.status()).not.toHaveProperty('older')
    // The next click asks for them anew.
    await w.sleep(6 * DAY)
    await w.pass(10 * MIN)
    const own = w.checks.length
    await w.answer('read')
    await w.pass(1 * MIN)
    expect(w.checks.slice(own).find((c) => c.opts.answersAfter !== undefined)?.opts).not.toHaveProperty('mayLackAnswers')
  })

  it('one without these searches does not count: it is made again by the rules for a day that failed', async () => {
    let skips = 2
    const w = createWorld({ away: 14 * DAY, takes: MIN, ends: (c) => (c.opts.answersAfter !== undefined && skips-- > 0 ? { slackRead: false } : {}) })
    await w.launch()
    await w.pass(5 * MIN)
    await w.answer('read')
    await w.pass(2 * HOUR)
    const older = w.checks.filter((c) => c.until < at(2.5))
    expect(older.slice(0, 3).map((c) => c.since)).toEqual([older[0]!.since, older[0]!.since, older[0]!.since])
    expect(older).toHaveLength(13)
    expect(w.status()).not.toHaveProperty('older')
  })

  it('off or stopped, a click for them starts nothing', async () => {
    const w = createWorld({ away: 14 * DAY })
    await w.launch()
    await w.pass(15 * MIN)
    w.watcher().stop()
    expect(w.status()).toMatchObject({ state: 'off', older: { days: 11 } })
    const n = w.checks.length
    await w.answer('read')
    await w.pass(1 * HOUR)
    expect(w.checks).toHaveLength(n)
    expect(w.status().older).toEqual({ days: 11 })
    await w.answer('leave')
    expect(w.status()).toEqual({ state: 'off', lastCheckAt: expect.any(Number) as number })
  })
})
