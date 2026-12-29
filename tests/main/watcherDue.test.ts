// When a check runs by itself (design section 4, "What a check costs"): each one is paid for, so none comes before it is due.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { WatcherRun } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { createClaudeMoves } from '../../src/main/jira/claudeMoves'
import { jiraTools } from '../../src/main/jira/moveGuard'
import { createOlderDays } from '../../src/main/watcher/olderDays'
import { createRunLog } from '../../src/main/watcher/runLog'
import { createWatcher, type Watcher } from '../../src/main/watcher/watcher'
import { createWatcherState } from '../../src/main/watcher/watcherState'
import { createWorld, DAY, HOUR, MIN, NOW } from './watcherWorld'

const seen = { away: 20 * MIN }

describe('no check by itself sooner than one interval after the last one began', () => {
  it('two hours take the same checks with six unlocks as without', async () => {
    const quiet = createWorld(seen)
    await quiet.launch()
    await quiet.pass(2 * HOUR)
    const busy = createWorld(seen)
    await busy.launch()
    for (let i = 0; i < 6; i++) {
      await busy.pass(17 * MIN)
      await busy.wake()
    }
    await busy.pass(2 * HOUR - 6 * 17 * MIN)
    expect(quiet.checks).toHaveLength(7)
    expect(busy.checks).toHaveLength(7)
    expect(busy.gaps()).toEqual([20, 20, 20, 20, 20, 20])
  })

  it('an unlock says when the next one is, and changes nothing about it', async () => {
    const w = createWorld(seen)
    await w.launch()
    await w.pass(7 * MIN)
    const before = w.status()
    await w.wake()
    expect(w.status()).toEqual(before)
    expect(w.status()).toMatchObject({ state: 'idle', nextCheckAt: NOW + 20 * MIN })
  })

  it('closed and opened five times within one interval: none more, and the next one when it is due', async () => {
    const w = createWorld(seen)
    await w.launch()
    for (let i = 0; i < 5; i++) {
      await w.pass(3.5 * MIN)
      w.quit()
      await w.launch()
      expect(w.status()).toMatchObject({ state: 'idle', nextCheckAt: NOW + 20 * MIN })
    }
    expect(w.checks).toHaveLength(1)
    await w.pass(3 * MIN)
    expect(w.gaps()).toEqual([20])
  })

  it('closed in the middle of a check, which no log knows of: that one counts too', async () => {
    const w = createWorld({ ...seen, takes: 5 * MIN })
    await w.launch()
    await w.pass(2 * MIN)
    expect(w.checks[0]).not.toHaveProperty('outcome')
    w.quit()
    await w.launch()
    await w.pass(17 * MIN)
    expect(w.checks).toHaveLength(1)
    await w.pass(1 * MIN)
    expect(w.gaps()).toEqual([20])
    // It read nothing: the next one starts where that one did.
    expect(w.checks[1]!.since).toBe(w.checks[0]!.since)
  })

  it('asleep for longer than an interval: one check at once on waking, and the next an interval later', async () => {
    const w = createWorld(seen)
    await w.launch()
    await w.pass(5 * MIN)
    await w.sleep(90 * MIN)
    await w.wake()
    expect(w.gaps()).toEqual([95])
    await w.pass(20 * MIN)
    expect(w.gaps()).toEqual([95, 20])
  })

  it('asleep for less: the wait goes on by the clock on the wall', async () => {
    const w = createWorld(seen)
    await w.launch()
    await w.pass(5 * MIN)
    await w.sleep(8 * MIN)
    expect(w.checks).toHaveLength(1)
    await w.pass(7 * MIN)
    expect(w.gaps()).toEqual([20])
  })

  it('away or offline when it was due: one check when the user is back, by the unlock or within a minute', async () => {
    const w = createWorld(seen)
    await w.launch()
    await w.pass(10 * MIN)
    w.user.state = 'locked'
    await w.pass(3 * HOUR)
    expect(w.status()).toMatchObject({ state: 'paused', pausedReason: 'locked' })
    w.user.state = 'active'
    await w.wake()
    expect(w.checks).toHaveLength(2)
    await w.pass(5 * MIN)
    w.user.state = 'idle'
    await w.pass(1 * MIN)
    w.user.state = 'active'
    await w.wake()
    // Back before it is due.
    expect(w.checks).toHaveLength(2)
    w.user.online = false
    await w.pass(30 * MIN)
    w.user.online = true
    await w.pass(1 * MIN)
    expect(w.checks).toHaveLength(3)
  })

  it('the interval that is in the settings now is the one that counts, for a longer wait and a shorter one', async () => {
    const w = createWorld(seen)
    await w.launch()
    await w.pass(10 * MIN)
    w.settings.watcherIntervalMin = 30
    w.watcher().settingsSaved(w.settings)
    await w.flush()
    expect(w.status().nextCheckAt).toBe(NOW + 30 * MIN)
    await w.pass(19 * MIN)
    expect(w.checks).toHaveLength(1)
    w.settings.watcherIntervalMin = 15
    w.watcher().settingsSaved(w.settings)
    await w.flush()
    expect(w.gaps()).toEqual([29])
    // By hand in the file, which nobody hears of: a longer one is seen when the check would run.
    w.settings.watcherIntervalMin = 30
    await w.pass(16 * MIN)
    expect(w.checks).toHaveLength(2)
    expect(w.status().nextCheckAt).toBe(NOW + 59 * MIN)
    await w.pass(14 * MIN)
    expect(w.gaps()).toEqual([29, 30])
    // While a check runs.
    w.settings.watcherIntervalMin = 15
    w.watcher().settingsSaved(w.settings)
    await w.pass(15 * MIN)
    expect(w.gaps()).toEqual([29, 30, 15])
  })

  it('a clock that was set back never puts it further away than one interval, however often the screen is unlocked', async () => {
    for (const unlocks of [0, 1, 4]) {
      const w = createWorld(seen)
      await w.launch()
      await w.pass(10 * MIN)
      w.setClock(-5 * HOUR)
      const from = w.now()
      for (let i = 0; i < unlocks; i++) {
        await w.wake()
        await w.pass(4 * MIN)
      }
      await w.pass(20 * MIN)
      expect(w.checks.length).toBeGreaterThanOrEqual(2)
      expect(w.checks[1]!.at - from).toBeLessThanOrEqual(20 * MIN)
    }
    // Also when the last one seems to have begun tomorrow.
    const w = createWorld({ away: 20 * MIN, began: -DAY })
    await w.launch()
    expect(w.status().nextCheckAt).toBe(NOW + 20 * MIN)
    await w.pass(20 * MIN)
    expect(w.checks).toHaveLength(1)
  })

  it('a start in the future, from a clock that was ahead, is taken as now: also with sessions shorter than an interval', async () => {
    const w = createWorld({ away: 20 * MIN, began: -DAY })
    await w.launch()
    for (let i = 0; i < 5 && w.checks.length === 0; i++) {
      await w.pass(8 * MIN)
      w.quit()
      await w.launch()
    }
    expect(w.checks).toHaveLength(1)
    expect(w.checks[0]!.at - NOW).toBeLessThanOrEqual(24 * MIN)
  })

  it('a check that is due already is not put off by a longer interval while the user is away', async () => {
    const w = createWorld(seen)
    await w.launch()
    await w.pass(10 * MIN)
    w.user.state = 'locked'
    await w.pass(40 * MIN)
    expect(w.status().state).toBe('paused')
    w.settings.watcherIntervalMin = 30
    w.watcher().settingsSaved(w.settings)
    w.user.state = 'active'
    await w.wake()
    expect(w.gaps()).toEqual([50])
  })

  it('a failure keeps its own wait: an unlock does not shorten it, and after a start it is one interval', async () => {
    const w = createWorld({ ...seen, ends: () => ({ outcome: 'failed', slackRead: false, error: 'boom' }) })
    await w.launch()
    await w.pass(3 * MIN)
    expect(w.status()).toMatchObject({ state: 'error', message: 'boom. Trying again in 60 s.' })
    const before = w.status()
    await w.wake()
    expect(w.status()).toEqual(before)
    await w.pass(1 * MIN)
    expect(w.gaps()).toEqual([4])
    await w.pass(1 * MIN)
    w.quit()
    await w.launch()
    await w.pass(18 * MIN)
    expect(w.checks).toHaveLength(2)
    await w.pass(1 * MIN)
    expect(w.gaps()).toEqual([4, 20])
  })
})

describe('what is no reason for a check either', () => {
  it('settings that cannot be read for a moment, at an unlock before the next one is due', async () => {
    const w = createWorld(seen)
    await w.launch()
    await w.pass(8 * MIN)
    const before = w.status()
    w.user.isUnreadable = true
    await w.wake()
    expect(w.status()).toEqual(before)
    w.user.isUnreadable = false
    await w.pass(12 * MIN)
    expect(w.gaps()).toEqual([20])
    // When it is due they are a failure, as before.
    w.user.isUnreadable = true
    await w.pass(20 * MIN)
    expect(w.status()).toMatchObject({ state: 'error', message: expect.stringMatching(/^settings\.json could not be read\. Trying again in/) })
  })

  it('a day of an absence that fails after the clock was set back: today waits for one interval at most', async () => {
    const w = createWorld({ away: 3 * DAY, ends: (c) => (c.until !== c.at ? { outcome: 'failed', slackRead: false, error: 'boom' } : {}) })
    await w.launch()
    await w.pass(4 * MIN)
    w.setClock(-5 * HOUR)
    for (let i = 0; i < 60; i++) {
      await w.pass(MIN)
      expect((w.status().nextCheckAt ?? 0) - w.now()).toBeLessThanOrEqual(20 * MIN)
    }
  })
})

describe('what does check at once', () => {
  it('Resume, switching it on, and Check now', async () => {
    const w = createWorld(seen)
    await w.launch()
    await w.pass(4 * MIN)
    w.watcher().stop()
    w.watcher().start()
    await w.flush()
    expect(w.checks).toHaveLength(2)
    await w.pass(4 * MIN)
    w.watcher().checkNow()
    await w.flush()
    expect(w.checks).toHaveLength(3)
    // From there on the interval counts anew.
    await w.pass(19 * MIN)
    expect(w.checks).toHaveLength(3)
  })

  it('a start of the app after the interval has passed, and the very first check', async () => {
    const w = createWorld({ away: 21 * MIN })
    await w.launch()
    expect(w.checks).toHaveLength(1)
    const first = createWorld()
    await first.launch()
    expect(first.checks).toHaveLength(1)
  })
})

describe('when the last check began, over a restart', () => {
  const run = (over: Partial<WatcherRun>): WatcherRun => ({ id: String(over.startedAt), startedAt: NOW, outcome: 'success', tools: [], slackItems: 0, jiraTickets: 0, ...over })

  it('is the last line of the log, whatever came of it, or a later start that has no line', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'td-due-'))
    const file = join(dir, 'log.jsonl')
    const log = createRunLog({ file })
    // The very first one is not kept waiting: nothing has come of any check yet.
    expect(log.lastBeganAt(NOW, NOW)).toBeUndefined()
    log.record(run({ startedAt: NOW - 90 * MIN, outcome: 'cancelled' }))
    await log.settled()
    const second = createRunLog({ file })
    await second.load()
    expect(second.lastBeganAt(NOW, NOW)).toBeUndefined()
    second.record(run({ startedAt: NOW - 60 * MIN, outcome: 'failed' }))
    second.record(run({ startedAt: NOW - 40 * MIN, outcome: 'cancelled' }))
    await second.settled()
    const third = createRunLog({ file })
    await third.load()
    expect(third.lastBeganAt(undefined, NOW)).toBe(NOW - 40 * MIN)
    expect(third.lastBeganAt(NOW - 50 * MIN, NOW)).toBe(NOW - 40 * MIN)
    expect(third.lastBeganAt(NOW - 5 * MIN, NOW)).toBe(NOW - 5 * MIN)
    // A line of a clock that was ahead stays in the log, and says nothing.
    third.record(run({ startedAt: NOW + DAY, outcome: 'success' }))
    await third.settled()
    const fourth = createRunLog({ file })
    await fourth.load()
    expect(fourth.lastBeganAt(NOW - 5 * MIN, NOW)).toBe(NOW - 5 * MIN)
    expect(fourth.lastBeganAt(undefined, NOW)).toBe(NOW)
    expect(fourth.lastBeganAt(NOW + DAY, NOW)).toBe(NOW)
    await rm(dir, { recursive: true })
  })

  it('is saved when a check begins, and no other write loses it', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'td-due-'))
    const file = join(dir, 'watcher-state.json')
    const state = createWatcherState(file)
    await state.setBegan(NOW)
    await state.saw({ tools: ['mcp__a__one'], users: ['U0123ABCD'] })
    await state.setLookedBack()
    expect(await createWatcherState(file).read()).toEqual({ tools: ['mcp__a__one'], user: 'U0123ABCD', lookedBack: true, beganAt: NOW })
    await rm(dir, { recursive: true })
  })
})

describe('with the files of the app, as index.ts puts them together', () => {
  it('quit in the middle of its first check: the next start makes none, still offers the older days, and can change a Jira status', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'td-due-'))
    const [logFile, stateFile] = [join(dir, 'watcher-log.jsonl'), join(dir, 'watcher-state.json')]
    let now = NOW
    let checks = 0
    const saves: Array<Promise<void>> = []
    async function launch(): Promise<Watcher> {
      const state = createWatcherState(stateFile)
      const log = createRunLog({ file: logFile })
      await log.load()
      const { beganAt, older } = await state.read()
      const lastBeganAt = log.lastBeganAt(beganAt, now)
      const watcher = createWatcher({
        presence: { isOnline: () => true, idleState: () => 'active', onResume: () => () => undefined },
        settings: async () => ({ ...defaultSettings, slackScope: 'all' }),
        jiraApiEnabled: async () => false,
        tracked: async () => [],
        state,
        now: () => now,
        setTimer: () => () => undefined,
        // It never ends: the app is quit before.
        runner: { start: async () => ({ id: `run-${++checks}`, startedAt: now, done: new Promise(() => undefined), cancel: () => undefined }) },
        record: (r) => log.record(r),
        lastCheckAt: log.lastSuccessAt()!,
        ...(lastBeganAt !== undefined && { lastBeganAt }),
        began: (at) => void saves.push(state.setBegan(at)),
        older: createOlderDays({ ...(older && { kept: older }), save: (kept) => void saves.push(state.setOlder(kept)) })
      })
      watcher.start({ atLaunch: true })
      return watcher
    }
    const old: WatcherRun = { id: 'old', startedAt: NOW - 14 * DAY, outcome: 'success', tools: [], slackItems: 0, jiraTickets: 0, slackRead: true, readUpTo: NOW - 14 * DAY }
    await writeFile(logFile, `${JSON.stringify(old)}\n`)
    // An earlier check saw the connector of the Jira search.
    const tools = jiraTools('mcp__claude_ai_Atlassian__', 'new')
    await createWatcherState(stateFile).saw({ tools: Object.values(tools), users: ['U0123ABCD'] })

    await launch()
    await vi.waitFor(async () => expect(await createWatcherState(stateFile).read()).toMatchObject({ beganAt: NOW, older: { upTo: NOW - 3 * DAY } }))
    expect(checks).toBe(1)
    now += 5 * MIN
    const second = await launch()
    await vi.waitFor(() => expect(second.status()).toMatchObject({ state: 'idle', nextCheckAt: NOW + 20 * MIN, older: { days: 11, isNew: true } }))
    expect(checks).toBe(1)

    const moves = createClaudeMoves({
      claudeBinary: async () => join(dir, 'claude'),
      caps: async () => detectCapabilities('2.1.355'),
      server: { port: 1, registerGuard: () => undefined, revokeSession: () => undefined },
      pluginDir: dir,
      cwd: dir,
      knownTools: async () => (await createWatcherState(stateFile).read()).tools,
      settings: async () => defaultSettings,
      now: () => now
    })
    expect(await moves.problem()).toBeUndefined()
    // None failed, and none is still on its way when the folder goes.
    await Promise.all(saves)
    await rm(dir, { recursive: true })
  })
})
