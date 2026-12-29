// When Teams is read, with the real watcher beside it: a clock that runs, checks that take their time, and what is saved.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { WatcherRun } from '@shared/ipc'
import { defaultSettings, type Settings } from '@shared/settings'
import type { TeamsStatus } from '@shared/teamsStatus'
import { createOlderDays } from '../../src/main/watcher/olderDays'
import type { CheckRun } from '../../src/main/watcher/runner'
import { afterTeams, createTeamsCheck, type TeamsCheck } from '../../src/main/watcher/teamsCheck'
import type { TeamsRun } from '../../src/main/watcher/teamsRun'
import type { KeptTeams } from '../../src/main/watcher/teamsState'
import { createWatcher, type Watcher } from '../../src/main/watcher/watcher'
import { seeded } from '../shared/random'

const MIN = 60_000
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const NOW = 1_800_000_000_000

interface Row {
  what: 'slack' | 'teams'
  from: number
  to?: number
  /** Of a Teams check. */
  since?: number | null
  until?: number
  timeoutMs?: number
  model?: string
  outcome?: string
}

interface Options {
  settings?: Partial<Settings>
  kept?: Partial<KeptTeams>
  /** What comes of a Teams check. */
  ends?(row: Row, n: number): Partial<TeamsRun>
  takes?: number | ((row: Row) => number)
  slackTakes?: number
  /** How long the stop of a Teams check takes. */
  dies?: number
  slackEnds?(n: number): Partial<WatcherRun>
}

function createWorld(o: Options = {}) {
  let now = NOW
  let timers: Array<{ fn(): void | Promise<void>; at: number; app: number }> = []
  let wakes: Array<{ cb(): void; app: number }> = []
  let app = 0
  const rows: Row[] = []
  const settings: Settings = { ...defaultSettings, slackScope: 'all', teamsEnabled: true, ...o.settings }
  const user = { online: true, state: 'active' as 'active' | 'idle' | 'locked', isUnreadable: false }
  let kept: KeptTeams = { tools: [], ahead: [], ...o.kept }
  const statuses: TeamsStatus[] = []
  /** What Teams costs beside its checks: how often it wrote its file, and set a timer. */
  const cost = { saves: 0, timers: 0 }
  /** A read of the settings takes until then, and gives what was there when it began. */
  let held: Promise<void> | undefined
  let watcher: Watcher
  let teams: TeamsCheck

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 60; i++) await Promise.resolve()
  }
  const later = (fn: () => void | Promise<void>, ms: number): (() => void) => {
    const t = { fn, at: now + ms, app }
    timers.push(t)
    return () => void (timers = timers.filter((x) => x !== t))
  }
  const presence = {
    isOnline: () => user.online,
    idleState: () => user.state,
    onResume: (cb: () => void) => {
      const w = { cb, app }
      wakes.push(w)
      return () => void (wakes = wakes.filter((x) => x !== w))
    }
  }
  const read = async (): Promise<Settings> => {
    if (user.isUnreadable) throw new Error('settings.json could not be read')
    const old = { ...settings }
    await held
    return old
  }

  async function beginSlack(): Promise<CheckRun> {
    const row: Row = { what: 'slack', from: now }
    rows.push(row)
    const n = rows.filter((r) => r.what === 'slack').length
    let settle: (r: WatcherRun) => void = () => undefined
    const done = new Promise<WatcherRun>((r) => (settle = r))
    const finish = (r: Partial<WatcherRun>): void => {
      if (row.to !== undefined) return
      row.to = now
      settle({ id: `s${n}`, startedAt: row.from, outcome: 'success', tools: [], slackItems: 0, jiraTickets: 0, slackRead: true, connectors: { slack: true, jira: true }, ...r })
    }
    later(() => finish(o.slackEnds?.(n) ?? {}), o.slackTakes ?? 3 * MIN)
    return { id: `s${n}`, startedAt: row.from, done, cancel: () => finish({ outcome: 'cancelled' }) }
  }

  function launch(): void {
    const mine = ++app
    watcher = createWatcher({
      presence,
      settings: read,
      jiraApiEnabled: async () => false,
      tracked: async () => [],
      state: { read: async () => ({ tools: [], lookedBack: true, scope: settings.slackScope }), setLookedBack: async () => undefined },
      now: () => now,
      setTimer: later,
      runner: afterTeams({ start: beginSlack }, () => teams),
      older: createOlderDays({ save: () => undefined }),
      record: () => undefined,
      lastCheckAt: now - 5 * MIN,
      lastBeganAt: now - 5 * MIN,
      ...(settings.slackScope && { slackScope: settings.slackScope })
    })
    teams = createTeamsCheck({
      presence,
      settings: read,
      watcher,
      state: { read: async () => ({ ...kept }), save: async (part) => void (cost.saves++, mine === app && (kept = JSON.parse(JSON.stringify({ ...kept, ...part })) as KeptTeams)) },
      runner: {
        run: (request, signal) =>
          new Promise<TeamsRun>((resolve) => {
            const row: Row = { what: 'teams', from: now, since: request.since, timeoutMs: request.timeoutMs, ...(request.model !== undefined && { model: request.model }), ...(request.until !== undefined && { until: request.until }) }
            rows.push(row)
            const n = rows.filter((r) => r.what === 'teams').length
            const finish = (r: Partial<TeamsRun>): void => {
              if (row.to !== undefined) return
              row.to = now
              const result: TeamsRun = { id: `t${n}`, startedAt: row.from, outcome: 'read', reports: 0, ...r }
              row.outcome = result.outcome
              resolve(result)
            }
            const takes = typeof o.takes === 'function' ? o.takes(row) : (o.takes ?? 2 * MIN)
            later(() => finish(takes > request.timeoutMs ? { outcome: 'too-much', message: 'Out of time' } : (o.ends?.(row, n) ?? {})), Math.min(takes, request.timeoutMs))
            signal.addEventListener('abort', () => void later(() => finish({ outcome: 'cancelled' }), o.dies ?? 0))
          })
      },
      now: () => now,
      setTimer: (fn, ms) => (cost.timers++, later(fn, ms))
    })
    teams.onStatus((s) => statuses.push(s))
    teams.start()
    if (settings.watcherEnabled) watcher.start({ atLaunch: true })
  }

  async function pass(ms: number): Promise<void> {
    const end = now + ms
    for (;;) {
      const next = timers.filter((t) => t.app === app && t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      timers = timers.filter((t) => t !== next)
      now = Math.max(now, next.at)
      await next.fn()
      await flush()
    }
    now = end
  }
  const of = (what: Row['what']): Row[] => rows.filter((r) => r.what === what)

  return {
    rows,
    now: () => now,
    hold: (until: Promise<void> | undefined): void => void (held = until),
    settings,
    user,
    statuses,
    cost,
    flush,
    pass,
    teams: () => teams,
    watcher: () => watcher,
    status: () => teams.status(),
    kept: () => kept,
    slack: () => of('slack'),
    checks: () => of('teams'),
    /** When each Teams check began, in minutes from the start. */
    begins: () => of('teams').map((r) => Math.round((r.from - NOW) / MIN)),
    windows: () => of('teams').map((r) => [r.since, r.until].map((at) => (at === undefined || at === null ? at : Math.round((at - NOW) / HOUR)))),
    async launch(): Promise<void> {
      launch()
      await flush()
    },
    async save(part: Partial<Settings>): Promise<void> {
      Object.assign(settings, part)
      teams.settingsSaved({ ...settings })
      watcher.settingsSaved({ ...settings })
      await flush()
    },
    async pause(): Promise<void> {
      settings.watcherEnabled = false
      watcher.stop()
      await flush()
    },
    async sleep(ms: number): Promise<void> {
      now += ms
      for (const t of timers) t.at += ms
      for (const w of wakes.filter((x) => x.app === app)) w.cb()
      await flush()
    },
    setClock: (ms: number): void => {
      now += ms
      for (const t of timers) t.at += ms
    },
    quit: (): void => {
      teams.stop()
      watcher.stop()
      app++
      // Their processes are killed with it.
      for (const r of rows) r.to ??= now
    }
  }
}

async function world(o: Options = {}) {
  const w = createWorld(o)
  await w.launch()
  return w
}

/** No two checks at one moment, and none of Slack later than it would have been. */
function expectInTurn(rows: Row[]): void {
  const sorted = [...rows].sort((a, b) => a.from - b.from)
  for (const [i, r] of sorted.slice(1).entries()) expect(r.from, `${r.what} at ${(r.from - NOW) / MIN}`).toBeGreaterThanOrEqual(sorted[i]!.to ?? Infinity)
}

describe('whether Teams is read at all', () => {
  it('not before the user turns it on, whatever they allow of Slack; turned on it is read at once, and off never again', async () => {
    const w = await world({ settings: { teamsEnabled: false } })
    await w.pass(5 * HOUR)
    expect(w.checks()).toEqual([])
    expect(w.status()).toEqual({ state: 'off' })
    await w.save({ teamsEnabled: true })
    await w.pass(20 * MIN)
    expect(w.checks()).toHaveLength(1)
    await w.save({ teamsEnabled: false })
    await w.pass(5 * HOUR)
    expect(w.checks()).toHaveLength(1)
    expect(w.status()).toEqual({ state: 'off' })
  })

  it('for somebody who never turned it on there is no check, no timer and no file of it, over many starts of the app', async () => {
    const w = await world({ settings: { teamsEnabled: false } })
    for (let day = 0; day < 3; day++) {
      await w.pass(DAY)
      await w.save({ watcherIntervalMin: 20 + day })
      w.quit()
      await w.launch()
    }
    expect(w.slack().length).toBeGreaterThan(50)
    expect([w.checks(), w.cost, w.statuses]).toEqual([[], { saves: 0, timers: 0 }, []])
  })

  it('nor with settings that cannot be read, later or from the start', async () => {
    const w = await world({ settings: { teamsEnabled: false } })
    w.user.isUnreadable = true
    await w.pass(DAY)
    expect(w.cost).toEqual({ saves: 0, timers: 0 })
    w.quit()
    // The watcher does not start with such settings (watcherSwitch.ts), nor does the app without them.
    w.settings.watcherEnabled = false
    await w.launch()
    await w.pass(HOUR)
    expect(w.cost).toEqual({ saves: 0, timers: 0 })
  })

  it('turned off again after a check, that is remembered once', async () => {
    const w = await world()
    await w.pass(2 * HOUR)
    await w.save({ teamsEnabled: false })
    await w.pass(MIN)
    const { saves } = w.cost
    expect(w.kept().wasOff).toBe(true)
    await w.pass(DAY)
    expect(w.cost.saves).toBe(saves)
  })

  it('turned off while it is read, that check stops at once and nothing of it counts', async () => {
    const w = await world()
    await w.pass(MIN)
    expect(w.status().state).toBe('checking')
    await w.save({ teamsEnabled: false })
    await w.pass(MIN)
    expect(w.checks()).toMatchObject([{ outcome: 'cancelled' }])
    expect(w.kept().start).toBeUndefined()
    expect(w.status()).toEqual({ state: 'off' })
  })

  it('turned off while a check looks at the settings, which still say yes: none begins', async () => {
    const w = await world()
    await w.pass(50 * MIN)
    let go = (): void => undefined
    w.hold(new Promise<void>((resolve) => (go = resolve)))
    w.teams().checkNow()
    await w.flush()
    w.hold(undefined)
    await w.save({ teamsEnabled: false })
    go()
    await w.flush()
    await w.pass(HOUR)
    expect(w.checks()).toHaveLength(1)
    expect(w.status()).toEqual({ state: 'off' })
  })

  it('without an answer about Slack it is read all the same: each answer is for itself', async () => {
    const w = await world({ settings: { slackScope: undefined } })
    await w.pass(MIN)
    expect([w.checks().length, w.slack().length]).toEqual([1, 0])
  })

  it('not while the watcher is paused; a pause stops a check that runs', async () => {
    const w = await world()
    await w.pass(MIN)
    await w.pause()
    await w.pass(5 * HOUR)
    expect(w.checks()).toMatchObject([{ outcome: 'cancelled' }])
    expect(w.status()).toEqual({ state: 'off' })
  })

  it.each(['offline', 'locked', 'idle'] as const)('not while the user is %s, and soon when they are back', async (why) => {
    const w = createWorld()
    if (why === 'offline') w.user.online = false
    else w.user.state = why
    await w.launch()
    await w.pass(3 * HOUR)
    expect(w.rows).toEqual([])
    ;[w.user.online, w.user.state] = [true, 'active']
    await w.pass(10 * MIN)
    // Slack first, as it was due too.
    expect(w.rows.map((r) => r.what)).toEqual(['slack', 'teams'])
  })

  it('not with settings that cannot be read, and again when they can', async () => {
    const w = createWorld()
    w.user.isUnreadable = true
    await w.launch()
    await w.pass(HOUR)
    expect(w.checks()).toEqual([])
    w.user.isUnreadable = false
    await w.pass(30 * MIN)
    expect(w.checks()).toHaveLength(1)
  })
})

describe('one check at a time, and Slack goes first', () => {
  it('Teams is read once an hour, between the checks of Slack, which come as they would without it', async () => {
    const alone = await world({ settings: { teamsEnabled: false } })
    const w = await world()
    for (const x of [alone, w]) await x.pass(10 * HOUR)
    expect(w.slack().map((r) => r.from)).toEqual(alone.slack().map((r) => r.from))
    expect(w.checks().length).toBeGreaterThanOrEqual(9)
    expect(w.checks().length).toBeLessThanOrEqual(11)
    expectInTurn(w.rows)
  })

  it('waits for a check of Slack that runs or is due soon, and ends before the next one is due', async () => {
    const w = await world({ settings: { watcherIntervalMin: 15 }, takes: 30 * MIN, slackTakes: 8 * MIN })
    await w.pass(3 * HOUR)
    expect(w.checks().length).toBeGreaterThan(1)
    expect(w.checks().every((r) => r.outcome === 'too-much' && r.timeoutMs! >= 3 * MIN)).toBe(true)
    expectInTurn(w.rows)
    // Each check of Slack began 15 minutes after the last one.
    expect(new Set(w.slack().slice(1).map((r, i) => r.from - w.slack()[i]!.from))).toEqual(new Set([15 * MIN]))
  })

  it('a click on "Check now" goes before it: the check of Teams is stopped first, and made again after it, with the same time', async () => {
    const w = await world({ dies: 2000 })
    await w.pass(MIN)
    expect(w.status().state).toBe('checking')
    w.watcher().checkNow()
    await w.flush()
    await w.pass(MIN)
    expect(w.rows.map((r) => [r.what, r.outcome])).toEqual([['teams', 'cancelled'], ['slack', undefined]])
    await w.pass(10 * MIN)
    expect(w.checks().map((r) => r.outcome)).toEqual(['cancelled', 'read'])
    expect(w.checks()[1]!.since).toBe(w.checks()[0]!.since)
    expectInTurn(w.rows)
  })

  it('a Slack that has stopped or has nothing to check holds nothing up', async () => {
    const stopped = await world({ slackEnds: () => ({ outcome: 'failed', unguarded: true, error: 'x' }) })
    await stopped.pass(4 * HOUR)
    expect(stopped.watcher().status().state).toBe('stopped')
    expect(stopped.checks().length).toBeGreaterThanOrEqual(4)
    const none = await world({ settings: { slackScope: 'off', watcherTools: [] } })
    await none.pass(3.5 * HOUR)
    expect([none.slack().length, none.checks().length]).toEqual([0, 4])
  })

  it('whatever is wrong with Teams, the watcher checks on and says nothing of it', async () => {
    for (const outcome of ['failed', 'not-there', 'unguarded', 'part', 'too-much'] as const) {
      const alone = await world({ settings: { teamsEnabled: false } })
      const w = await world({ ends: () => ({ outcome, message: 'Something of Teams' }) })
      for (const x of [alone, w]) await x.pass(12 * HOUR)
      expect(w.slack().map((r) => r.from), outcome).toEqual(alone.slack().map((r) => r.from))
      expect(w.watcher().status(), outcome).toEqual(alone.watcher().status())
    }
  })
})

describe('which time a check reads', () => {
  it.each([['haiku', 'sonnet'], ['opus', 'opus'], [undefined, undefined]])('has the model of the checks, and Sonnet in the place of the small one, as Claude copies here (%s)', async (watcherModel, model) => {
    const w = await world({ settings: { ...(watcherModel !== undefined && { watcherModel }) } })
    await w.pass(2 * HOUR)
    expect(w.checks()[0]!.model).toBe(model)
  })

  it('first the last 24 hours, then what came since the start of the last one that read all', async () => {
    const w = await world({ ends: (_r, n) => (n === 2 ? { outcome: 'part', message: 'Teams answered: busy' } : {}) })
    await w.pass(4 * HOUR)
    const [first, second, third, fourth] = w.checks()
    expect(first!.since).toBeNull()
    expect(second!.since).toBe(first!.from)
    expect(third!.since).toBe(first!.from)
    expect(fourth!.since).toBe(third!.from)
  })

  it('after some days today comes first, then the days before it one after the other, at most three', async () => {
    const w = await world({ kept: { start: NOW - 6 * DAY, beganAt: NOW - 6 * DAY } })
    await w.pass(3 * HOUR)
    expect(w.windows()[0]).toEqual([-24, undefined])
    expect(w.windows().slice(1, 3)).toEqual([[-72, -48], [-48, -24]])
    // What lies before them is said, and not left out without a word.
    expect(w.statuses.some((s) => /^Teams messages from 9 Jan.* to 12 Jan.* were not read/.test(s.message ?? ''))).toBe(true)
  })

  it('too much for one check: the next one takes half of it, and soon, as the half is only remembered for an hour', async () => {
    const w = await world({ ends: (_r, n) => (n < 3 ? { outcome: 'too-much', message: 'Teams cut an answer off' } : {}) })
    await w.pass(3 * HOUR)
    expect(w.statuses.some((s) => s.message === 'Teams cut an answer off. The next check reads less at once')).toBe(true)
    const [, second, third, fourth] = w.checks()
    expect(second!.since).toBe(second!.from - 12 * HOUR)
    expect(third!.since).toBe(third!.from - 6 * HOUR)
    expect(third!.from - NOW).toBeLessThan(HOUR)
    // Then the rest of that day.
    expect(fourth).toMatchObject({ until: third!.since })
  })

  it('a day that cannot be read is left after five tries, today is read on, and it is said', async () => {
    const w = await world({ kept: { start: NOW - 2.5 * DAY, beganAt: NOW - 2.5 * DAY }, ends: (r) => (r.until !== undefined ? { outcome: 'failed', message: 'Nothing works' } : {}) })
    await w.pass(12 * HOUR)
    expect(w.checks().filter((r) => r.until !== undefined)).toHaveLength(5)
    expect(w.status().state).toBe('idle')
    expect(w.status().message).toMatch(/^Teams messages from .* to .* could not all be read/)
  })

  describe('while something is missing each time', () => {
    const PART = { outcome: 'part', message: 'Teams showed a chat of a form that the app does not know, so it was not read', why: 'id-of-another-kind' } as const
    const AWAY = { start: NOW - 2.6 * DAY, beganAt: NOW - 2.6 * DAY }
    /** How often each hour was read, from that time on. */
    const triesOf = (rows: Row[], from: number, to: number): number[] =>
      Array.from({ length: Math.floor((to - from) / HOUR) }, (_, i) => from + (i + 0.5) * HOUR).map((at) => rows.filter((r) => (r.since ?? r.from - DAY) <= at && (r.until ?? r.from) >= at).length)

    it('the older days come all the same: each time counts as read after two tries', async () => {
      const w = await world({ kept: AWAY, ends: () => PART })
      await w.pass(6 * HOUR)
      const tries = triesOf(w.checks(), AWAY.start, NOW)
      expect(Math.min(...tries)).toBe(2)
      expect(Math.max(...tries)).toBeLessThanOrEqual(3)
      expect(w.kept().start).toBeGreaterThanOrEqual(NOW)
      // And from then on one an hour, as ever.
      const before = w.checks().length
      expect(before).toBeLessThanOrEqual(12)
      await w.pass(10 * HOUR)
      expect(w.checks().length - before).toBeLessThanOrEqual(10)
      const later = triesOf(w.checks(), NOW, w.now() - 3 * HOUR)
      expect([Math.min(...later), Math.max(...later)]).toEqual([2, 2])
    })

    it('what was given up stays said, also after a new start, when later checks read all that is new', async () => {
      let isGood = false
      const w = await world({ ends: () => (isGood ? {} : PART) })
      await w.pass(90 * MIN)
      isGood = true
      await w.pass(4 * HOUR)
      expect(w.checks().at(-1)!.outcome).toBe('read')
      const SAID = /^Teams messages from 14 Jan, .* to 15 Jan, .* could not all be read: Teams showed a chat of a form that the app does not know, so it was not read$/
      expect(w.status().message).toMatch(SAID)
      w.quit()
      await w.launch()
      await w.pass(5 * MIN)
      expect(w.status().message).toMatch(SAID)
      // Turned off and on, Teams begins anew.
      await w.save({ teamsEnabled: false })
      await w.save({ teamsEnabled: true })
      await w.pass(80 * MIN)
      expect(w.status()).not.toHaveProperty('message')
    })

    it('and no longer once a check has read that time after all', async () => {
      const missing = [{ from: NOW - 5 * HOUR, to: NOW - 3 * HOUR, whys: ['connector-error' as const] }]
      const w = await world({ kept: { start: NOW - 4 * HOUR, beganAt: NOW - 4 * HOUR, missing } })
      await w.pass(10 * MIN)
      expect(w.kept().missing).toMatchObject([{ from: NOW - 5 * HOUR, to: NOW - 4 * HOUR }])
      const all = await world({ kept: { start: NOW - 6 * HOUR, beganAt: NOW - 4 * HOUR, missing } })
      await all.pass(10 * MIN)
      expect(all.status()).not.toHaveProperty('message')
    })

    it('one slip loses nothing: the time that is new since then is tried twice too, over a new start of the app', async () => {
      const w = await world({ ends: (_r, n) => (n <= 2 ? PART : {}) })
      await w.pass(10 * MIN)
      w.quit()
      await w.launch()
      await w.pass(4 * HOUR)
      const [first, , third] = w.checks()
      expect(third).toMatchObject({ since: first!.from, outcome: 'read' })
    })
  })

  it('of the time when it was turned off nothing is made up for but the last day', async () => {
    const w = await world({ settings: { teamsEnabled: false }, kept: { start: NOW - 2.5 * DAY, beganAt: NOW - 2.5 * DAY } })
    await w.save({ teamsEnabled: true })
    await w.pass(10 * MIN)
    expect(w.windows()).toEqual([[-24, undefined]])
  })
})

describe('what a check costs', () => {
  it('a new start of the app pays for nothing twice: not for the hour, and not for the time that was read', async () => {
    const w = await world()
    await w.pass(10 * MIN)
    expect(w.checks()).toHaveLength(1)
    for (let i = 0; i < 4; i++) {
      w.quit()
      await w.launch()
      await w.pass(5 * MIN)
    }
    expect(w.checks()).toHaveLength(1)
    await w.pass(60 * MIN)
    expect(w.checks()).toHaveLength(2)
    expect(w.checks()[1]!.since).toBe(w.checks()[0]!.from)
  })

  it('a saved setting, an unlock, and Teams turned off and on again bring no check forward; a click does', async () => {
    const w = await world()
    await w.pass(10 * MIN)
    await w.save({ keepAwake: true })
    await w.sleep(0)
    await w.save({ teamsEnabled: false })
    await w.save({ teamsEnabled: true })
    await w.pass(10 * MIN)
    expect(w.checks()).toHaveLength(1)
    w.teams().checkNow()
    await w.pass(20 * MIN)
    expect(w.checks()).toHaveLength(2)
  })

  it('goes by the clock on the wall: after a sleep it is due, and a clock that is set back keeps it waiting for one hour at most', async () => {
    const w = await world()
    await w.pass(10 * MIN)
    await w.sleep(2 * HOUR)
    await w.pass(10 * MIN)
    expect(w.checks()).toHaveLength(2)
    w.setClock(-DAY)
    await w.pass(90 * MIN)
    expect(w.checks()).toHaveLength(3)
  })

  it('a check that fails is tried again with the next hour, and after five in a row it stops until a click', async () => {
    const w = await world({ ends: () => ({ outcome: 'failed', message: 'API Error: overloaded' }) })
    await w.pass(12 * HOUR)
    expect(w.checks()).toHaveLength(5)
    expect(new Set(w.begins().slice(1).map((at, i) => at - w.begins()[i]! >= 60))).toEqual(new Set([true]))
    expect(w.status()).toEqual({ state: 'stopped', message: 'Teams is not read any more after repeated failures: API Error: overloaded' })
    w.teams().checkNow()
    await w.pass(20 * MIN)
    expect(w.checks()).toHaveLength(6)
    expect(w.status().state).toBe('idle')
  })

  it('a time that is too much for a check even when it is one hour stops it too, after some more tries', async () => {
    const w = await world({ ends: () => ({ outcome: 'too-much', message: 'Teams cut an answer off' }) })
    await w.pass(48 * HOUR)
    expect(w.checks().length).toBeGreaterThan(8)
    expect(w.checks().length).toBeLessThan(25)
    expect(w.status()).toMatchObject({ state: 'stopped', message: expect.stringContaining('after repeated failures: Teams cut an answer off') as string })
  })

  it('no tools or signed out: looked at again with each hour and never stopped, and said in one line', async () => {
    let isThere = false
    const w = await world({ ends: () => (isThere ? {} : { outcome: 'not-there', message: 'Microsoft 365 is signed out in Claude Code' }) })
    await w.pass(12.5 * HOUR)
    expect(w.checks().length).toBeGreaterThan(9)
    expect(w.status()).toMatchObject({ state: 'idle', message: 'Microsoft 365 is signed out in Claude Code' })
    isThere = true
    await w.pass(80 * MIN)
    expect(w.status()).not.toHaveProperty('message')
    expect(w.checks().at(-1)).toMatchObject({ outcome: 'read' })
  })

  it('a call past the guard stops Teams at once, until the user looks: turned off and on again, or a click', async () => {
    const w = await world({ ends: () => ({ outcome: 'unguarded', message: 'Claude Code used a tool' }) })
    await w.pass(6 * HOUR)
    expect(w.checks()).toHaveLength(1)
    expect(w.status()).toEqual({ state: 'stopped', message: 'Claude Code used a tool' })
    await w.save({ keepAwake: true })
    await w.pass(HOUR)
    expect(w.checks()).toHaveLength(1)
    await w.save({ teamsEnabled: false })
    await w.save({ teamsEnabled: true })
    await w.pass(HOUR)
    expect(w.checks()).toHaveLength(2)
  })
})

describe('days with everything in them', () => {
  /** What of the time from `from` to `to` was read in full by no check, nor twice by one with something missing. */
  function unread(rows: Row[], from: number, to: number): number[][] {
    const timesOf = (outcome: string): Array<readonly [number, number]> => rows.filter((r) => r.outcome === outcome).map((r) => [r.since ?? r.from - DAY, r.until ?? r.from] as const)
    const parts = timesOf('part')
    const twice = parts.flatMap((a, i) => parts.slice(i + 1).map((b) => [Math.max(a[0], b[0]), Math.min(a[1], b[1])] as const)).filter(([since, until]) => since < until)
    const read = [...timesOf('read'), ...twice]
    let at = from
    const holes: number[][] = []
    for (const [since, until] of [...read].sort((a, b) => a[0] - b[0])) {
      if (since > at) holes.push([at, since])
      at = Math.max(at, until)
    }
    return at < to ? [...holes, [at, to]] : holes
  }

  it('no two checks at one moment, and at the end nothing is unread, however the checks went', async () => {
    for (let seed = 1; seed <= Number(process.env['TD_HISTORIES'] ?? 60); seed++) {
      const random = seeded(seed)
      let isGood = false
      const heavy = random() * 12
      const outcomes = ['read', 'read', 'read', 'part', 'too-much', 'failed', 'not-there'] as const
      const w = await world({
        dies: 1000,
        slackTakes: Math.ceil(random() * 9) * MIN,
        // A day may be too much for one check, and an hour never is.
        takes: (r) => MIN + (heavy * ((r.until ?? r.from) - (r.since ?? r.from - DAY)) * MIN) / DAY,
        ends: () => ({ outcome: isGood ? 'read' : outcomes[Math.floor(random() * outcomes.length)]!, message: 'x' })
      })
      for (let i = 0; i < 40; i++) {
        const chance = random()
        if (chance < 0.1) {
          w.quit()
          w.setClock(random() * 5 * HOUR)
          await w.launch()
        } else if (chance < 0.2) await w.sleep(random() * 10 * HOUR)
        else if (chance < 0.3) w.watcher().checkNow()
        else if (chance < 0.4) w.teams().checkNow()
        else if (chance < 0.5) await w.save({ teamsIntervalMin: 30 + Math.floor(random() * 90), watcherIntervalMin: 15 + Math.floor(random() * 15) })
        await w.flush()
        await w.pass(random() * 4 * HOUR)
      }
      isGood = true
      // One that runs has begun before.
      await w.pass(30 * MIN)
      w.teams().checkNow()
      const back = w.now() - 3 * DAY
      await w.pass(12 * HOUR)
      expectInTurn(w.rows)
      const first = w.checks().find((r) => r.outcome === 'read')!
      const holes = unread(w.checks(), Math.min(first.since ?? first.from, w.checks()[0]!.from), w.checks().findLast((r) => r.outcome === 'read')!.from)
      // What could not be read for three days is given up, and it is said.
      expect(holes.filter(([, to]) => to! > back + HOUR), `seed ${seed}`).toEqual([])
      if (holes.length > 0) expect(w.statuses.some((x) => /were not read|could not all be read/.test(x.message ?? '')), `seed ${seed}`).toBe(true)
    }
  })
})

describe('the status', () => {
  it('says when the last one read Teams and when the next one is due', async () => {
    const w = await world()
    await w.pass(10 * MIN)
    const [first] = w.checks()
    expect(w.status()).toEqual({ state: 'idle', lastReadAt: first!.from, nextCheckAt: first!.from + HOUR })
    expect(w.statuses.map((s) => s.state)).toContain('checking')
  })

  it('after a new start it still knows when Teams was read', async () => {
    const w = await world({ kept: { start: NOW - 20 * MIN, readAt: NOW - 20 * MIN, beganAt: NOW - 20 * MIN } })
    expect(w.status()).toEqual({ state: 'idle', lastReadAt: NOW - 20 * MIN, nextCheckAt: NOW + 40 * MIN })
  })
})

// Nothing can start `index.ts` in a test, as it is the app. Without the first of these no report is taken, and without the second a
// check of Slack runs beside one of Teams: no other test would see either.
describe('the app itself', () => {
  const src = readFileSync(resolve(__dirname, '../../src/main/index.ts'), 'utf8')
  const callOf = (name: string): string => src.slice(src.indexOf(`${name}({`)).split(/\n {2}}\)/)[0]!

  it('hands what a check of Teams has found to the tools that take its reports', () => {
    expect(callOf('= createToolHandlers')).toMatch(/^\s*teamsFound: \(id\) => late\.teamsRunner\?\.found\(id\),$/m)
    expect(src).toMatch(/^ {2}late\.teamsRunner = teamsRunner$/m)
  })

  it('has the watcher wait until a search is over, and a check of Teams has made way', () => {
    expect(callOf('= createWatcher')).toMatch(/^\s*runner: search\.beside\(afterTeams\(runner, \(\) => late\.teams\)\),$/m)
    expect(src).toMatch(/^ {2}late\.teams = teams$/m)
  })
})
