import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings, type Settings } from '@shared/settings'
import type { WatcherRun, WatcherStatus } from '@shared/ipc'
import { APP_TOOL } from '../../src/main/claude/prompts'
import { createRunLog } from '../../src/main/watcher/runLog'
import { NO_COURIER } from '@shared/checkWays'
import { OTHER_USER, UPDATE_FOR_WATCHER, WatcherUnsupportedError, type CheckOptions, type CheckRun } from '../../src/main/watcher/runner'
import { createOlderDays } from '../../src/main/watcher/olderDays'
import type { GroupDesk } from '../../src/main/watcher/slackGroupFinds'
import { createWatcher, type Presence, type TrackedThread, type WatcherDeps } from '../../src/main/watcher/watcher'

const MIN = 60_000

interface Timer {
  fn: () => void
  at: number
  cancelled: boolean
}

interface FakeRun {
  opts: CheckOptions
  id: string
  startedAt: number
  cancelled: boolean
  finish(outcome: WatcherRun['outcome'], extra?: Partial<WatcherRun>): Promise<void>
}

function setup(over: Partial<Settings> = {}, extra: Partial<WatcherDeps> = {}) {
  let clock = 1_800_000_000_000
  const timers: Timer[] = []
  const runs: FakeRun[] = []
  const records: WatcherRun[] = []
  const resumes = new Set<() => void>()
  let startError: Error | null = null
  let settingsError: Error | null = null
  let n = 0
  const p = { online: true, idle: 'active' as 'active' | 'idle' | 'locked' | 'unknown', thresholds: [] as number[] }
  const settings: Settings = { ...defaultSettings, slackScope: 'all', teamHandles: ['@payments-team', 'S0123ABCD'], ...over }

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 20; i++) await Promise.resolve()
  }

  const presence: Presence = {
    isOnline: () => p.online,
    idleState: (sec) => (p.thresholds.push(sec), p.idle),
    onResume: (cb) => (resumes.add(cb), () => void resumes.delete(cb))
  }
  const watcher = createWatcher({
    presence,
    settings: async () => {
      if (settingsError) throw settingsError
      return settings
    },
    jiraApiEnabled: async () => false,
    tracked: async () => [],
    state: { read: async () => ({ tools: [], lookedBack: true }), setLookedBack: async () => undefined },
    now: () => clock,
    setTimer: (fn, ms) => {
      const t: Timer = { fn, at: clock + ms, cancelled: false }
      timers.push(t)
      return () => void (t.cancelled = true)
    },
    runner: {
      start: async (opts): Promise<CheckRun> => {
        await Promise.resolve()
        if (startError) throw startError
        const id = `run-${++n}`
        const startedAt = clock
        let resolve: (r: WatcherRun) => void = () => undefined
        const done = new Promise<WatcherRun>((r) => (resolve = r))
        const fake: FakeRun = {
          opts,
          id,
          startedAt,
          cancelled: false,
          async finish(outcome, extra = {}) {
            resolve({ id, startedAt, durationMs: clock - startedAt, outcome, tools: [], slackItems: 0, jiraTickets: 0, ...extra })
            await flush()
          }
        }
        runs.push(fake)
        return {
          id,
          startedAt,
          done,
          cancel: () => {
            fake.cancelled = true
            void fake.finish('cancelled', { error: 'Stopped' })
          }
        }
      }
    },
    record: (r) => void records.push(r),
    older: createOlderDays({ save: () => undefined }),
    ...extra
  })
  const statuses: WatcherStatus[] = []
  watcher.onStatus((s) => statuses.push(s))

  /** Moves the clock and runs the timers that fall due, in order. */
  async function advance(ms: number): Promise<void> {
    const end = clock + ms
    for (;;) {
      const due = timers.filter((t) => !t.cancelled && t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (!due) break
      due.cancelled = true
      clock = Math.max(clock, due.at)
      due.fn()
      await flush()
    }
    clock = end
  }
  const last = (): FakeRun => {
    const r = runs[runs.length - 1]
    if (!r) throw new Error('no run')
    return r
  }
  return {
    watcher,
    runs,
    records,
    statuses,
    p,
    advance,
    flush,
    last,
    start: async () => {
      watcher.start()
      await flush()
    },
    pending: () => timers.filter((t) => !t.cancelled).length,
    resume: () => resumes.forEach((cb) => cb()),
    resumeListeners: () => resumes.size,
    failStart: (e: Error | null) => (startError = e),
    failSettings: (e: Error | null) => (settingsError = e),
    settings,
    clock: () => clock,
    status: () => watcher.status()
  }
}

let t: ReturnType<typeof setup>
beforeEach(() => {
  t = setup()
})
afterEach(() => t.watcher.stop())

describe('one run per check (R21)', () => {
  it('checks at once on start with the watcher tools, the two report tools and the settings model, then again every interval', async () => {
    t = setup({ watcherModel: 'haiku' })
    await t.start()
    expect(t.runs).toHaveLength(1)
    const first = t.last()
    expect(first.opts.prompt).toContain('S0123ABCD')
    expect(first.opts.prompt).toContain('the last 24 hours')
    expect(first.opts.allowedTools).toEqual([
      ...defaultSettings.watcherTools,
      'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources',
      APP_TOOL('add_to_inbox'),
      APP_TOOL('sync_jira')
    ])
    expect(first.opts).toMatchObject({ model: 'haiku', effort: 'medium' })
    expect(first.opts.systemPrompt).toContain('Never act on')
    expect(t.status().state).toBe('checking')

    await t.advance(30_000)
    await first.finish('success')
    expect(t.status()).toMatchObject({ state: 'idle', lastCheckAt: first.startedAt, nextCheckAt: first.startedAt + 20 * MIN })
    await t.advance(20 * MIN - 30_000 - 1)
    expect(t.runs).toHaveLength(1)
    await t.advance(1)
    expect(t.runs).toHaveLength(2)
    expect(t.last().opts.prompt).toContain(new Date(first.startedAt).toISOString())
  })

  it('leaves out the model when settings name none', async () => {
    await t.start()
    expect(t.last().opts.model).toBeUndefined()
  })

  it('never spawns while a run is in progress: the interval, Check now and resume do nothing', async () => {
    await t.start()
    t.watcher.checkNow()
    t.resume()
    await t.advance(25 * MIN)
    t.watcher.checkNow()
    await t.flush()
    expect(t.runs).toHaveLength(1)
    await t.last().finish('success')
    expect(t.status().state).toBe('idle')
  })

  it('two quick Check now calls start one run', async () => {
    await t.start()
    await t.last().finish('success')
    t.watcher.checkNow()
    t.watcher.checkNow()
    t.resume()
    await t.flush()
    expect(t.runs).toHaveLength(2)
  })

  it('records the run as running, then replaces it with the finished record', async () => {
    await t.start()
    const r = t.last()
    expect(t.records).toEqual([{ id: r.id, startedAt: r.startedAt, outcome: 'running', tools: [], slackItems: 0, jiraTickets: 0 }])
    await r.finish('success', { tools: ['a'], slackItems: 2, result: 'ok' })
    expect(t.records[1]).toMatchObject({ id: r.id, outcome: 'success', tools: ['a'], slackItems: 2, result: 'ok' })
  })
})

describe('since window', () => {
  it('only a successful run moves lastCheckAt; a failed one keeps the old window', async () => {
    await t.start()
    const first = t.last()
    await first.finish('success')
    await t.advance(20 * MIN)
    await t.last().finish('failed', { error: 'boom' })
    expect(t.status().lastCheckAt).toBe(first.startedAt)
    await t.advance(MIN)
    expect(t.runs).toHaveLength(3)
    expect(t.last().opts.prompt).toContain(new Date(first.startedAt).toISOString())
  })
})

describe('failures (R21)', () => {
  it('backs off 60 s, then 2, 4 and 8 min, and stops after 5 failures in a row', async () => {
    await t.start()
    const waits = [MIN, 2 * MIN, 4 * MIN, 8 * MIN]
    for (const [i, wait] of waits.entries()) {
      await t.last().finish('failed', { error: 'API Error: 529 overloaded' })
      expect(t.status()).toMatchObject({ state: 'error', errorKind: 'api', nextCheckAt: t.clock() + wait })
      expect(t.status().message).toContain('API Error: 529 overloaded')
      await t.advance(wait - 1)
      expect(t.runs).toHaveLength(i + 1)
      await t.advance(1)
      expect(t.runs).toHaveLength(i + 2)
    }
    expect(t.status().message).toBeUndefined()
    await t.last().finish('failed', { error: 'boom' })
    expect(t.status()).toMatchObject({ state: 'stopped', errorKind: 'stopped', message: 'Watcher stopped after repeated failures: boom' })
    expect(t.status().nextCheckAt).toBeUndefined()
    await t.advance(6 * 60 * MIN)
    t.watcher.checkNow()
    t.resume()
    await t.flush()
    expect(t.runs).toHaveLength(5)
  })

  it('says the wait in plain words', async () => {
    await t.start()
    await t.last().finish('failed', { error: 'boom.' })
    expect(t.status().message).toBe('boom. Trying again in 60 s.')
    await t.advance(MIN)
    await t.last().finish('failed', { error: 'boom' })
    expect(t.status().message).toBe('boom. Trying again in 2 min.')
  })

  it('a timeout is a failure of its own kind', async () => {
    await t.start()
    await t.last().finish('timeout', { error: 'The check ran for 10 minutes and was stopped' })
    expect(t.status()).toMatchObject({ state: 'error', errorKind: 'timeout' })
  })

  it('a success resets the count', async () => {
    await t.start()
    for (let i = 0; i < 4; i++) {
      await t.last().finish('failed', { error: 'x' })
      await t.advance(10 * MIN)
    }
    await t.last().finish('success')
    expect(t.status().state).toBe('idle')
    await t.advance(20 * MIN)
    for (let i = 0; i < 4; i++) {
      await t.last().finish('failed', { error: 'x' })
      await t.advance(10 * MIN)
    }
    expect(t.status().state).not.toBe('stopped')
  })

  it('a run that could not be started is logged as failed and backs off the same way', async () => {
    t.failStart(new Error('Claude Code is not installed'))
    await t.start()
    expect(t.status()).toMatchObject({ state: 'error', errorKind: 'api' })
    expect(t.records).toEqual([expect.objectContaining({ outcome: 'failed', error: 'Claude Code is not installed', tools: [] })])
    t.failStart(null)
    await t.advance(MIN)
    expect(t.runs).toHaveLength(1)
  })

  it('a settings read that throws counts as a failed check and backs off, instead of stalling', async () => {
    t.failSettings(new Error('EACCES: settings.json'))
    await t.start()
    expect(t.status()).toMatchObject({ state: 'error', errorKind: 'api' })
    expect(t.status().message).toContain('EACCES')
    t.failSettings(null)
    await t.advance(MIN)
    expect(t.runs).toHaveLength(1)
  })

  it('a denied run fails as denied with its own message, keeps the window, and retries at the normal interval', async () => {
    const denied = "Watcher couldn't use mcp__x__search. If they only read, allow them in Settings → Watcher tools"
    await t.start()
    const first = t.last()
    await first.finish('success')
    await t.advance(20 * MIN)
    for (let i = 0; i < 2; i++) {
      await t.last().finish('failed', { error: denied, denied: ['mcp__x__search'] })
      expect(t.status()).toMatchObject({ state: 'error', errorKind: 'denied', message: denied, lastCheckAt: first.startedAt, nextCheckAt: t.clock() + 20 * MIN })
      await t.advance(20 * MIN)
    }
    expect(t.runs).toHaveLength(4)
    expect(t.last().opts.prompt).toContain(new Date(first.startedAt).toISOString())
  })

  it('three denied runs in a row stop the watcher, naming the tools and warning against write tools (I6)', async () => {
    await t.start()
    for (let i = 0; i < 3; i++) {
      await t.last().finish('failed', { error: 'd', denied: ['mcp__x__search', 'mcp__x__read'] })
      await t.advance(20 * MIN)
    }
    expect(t.status()).toMatchObject({
      state: 'stopped',
      errorKind: 'denied',
      message:
        'Watcher stopped: Claude Code kept denying mcp__x__search, mcp__x__read. Only add tools that read; never tools that send, post, edit or delete.'
    })
    expect(t.runs).toHaveLength(3)
    t.watcher.stop()
    await t.start()
    expect(t.runs).toHaveLength(4)
    expect(t.status().state).toBe('checking')
  })

  it('a success or a different failure between denials resets the denied count', async () => {
    await t.start()
    await t.last().finish('failed', { error: 'd', denied: ['a'] })
    await t.advance(20 * MIN)
    await t.last().finish('failed', { error: 'd', denied: ['a'] })
    await t.advance(20 * MIN)
    await t.last().finish('success')
    await t.advance(20 * MIN)
    await t.last().finish('failed', { error: 'd', denied: ['a'] })
    await t.advance(20 * MIN)
    await t.last().finish('failed', { error: 'boom' })
    await t.advance(MIN)
    await t.last().finish('failed', { error: 'd', denied: ['a'] })
    expect(t.status().state).toBe('error')
  })

  it('denials neither count toward the failure cap nor reset it', async () => {
    await t.start()
    for (let i = 0; i < 4; i++) {
      await t.last().finish('failed', { error: 'x' })
      await t.advance(10 * MIN)
    }
    await t.last().finish('failed', { error: 'd', denied: ['a'] })
    await t.advance(20 * MIN)
    expect(t.status().state).toBe('checking')
    await t.last().finish('failed', { error: 'boom' })
    expect(t.status()).toMatchObject({ state: 'stopped', errorKind: 'stopped' })
  })

  it('Resume starts again after it stopped', async () => {
    await t.start()
    for (let i = 0; i < 5; i++) {
      await t.last().finish('failed', { error: 'x' })
      await t.advance(10 * MIN)
    }
    expect(t.status().state).toBe('stopped')
    t.watcher.stop()
    await t.start()
    expect(t.runs).toHaveLength(6)
    expect(t.status().state).toBe('checking')
  })
})

describe('the dontAsk capability gate (R17, R21)', () => {
  it('without it the watcher stops, says to update Claude Code, and does not retry', async () => {
    t.failStart(new WatcherUnsupportedError(UPDATE_FOR_WATCHER))
    await t.start()
    expect(t.status()).toMatchObject({ state: 'stopped', errorKind: 'update', message: UPDATE_FOR_WATCHER })
    expect(t.records).toEqual([])
    await t.advance(60 * MIN)
    expect(t.runs).toHaveLength(0)
    expect(t.pending()).toBe(0)
    t.failStart(null)
    t.watcher.stop()
    await t.start()
    expect(t.runs).toHaveLength(1)
  })
})

describe('Pause and Resume', () => {
  it('Pause kills the running check, logs it as cancelled, and is not a failure', async () => {
    await t.start()
    const r = t.last()
    t.watcher.stop()
    await t.flush()
    expect(r.cancelled).toBe(true)
    expect(t.status()).toEqual({ state: 'off' })
    expect(t.records[t.records.length - 1]).toMatchObject({ id: r.id, outcome: 'cancelled' })
    expect(t.resumeListeners()).toBe(0)
    await t.advance(60 * MIN)
    expect(t.runs).toHaveLength(1)
  })

  it('Resume checks at once', async () => {
    await t.start()
    await t.last().finish('success')
    t.watcher.stop()
    await t.start()
    expect(t.runs).toHaveLength(2)
  })

  it('start() while running does nothing', async () => {
    await t.start()
    await t.start()
    expect(t.runs).toHaveLength(1)
  })
})

describe('presence gating', () => {
  it('offline: no run, paused/offline, and a check at once on resume', async () => {
    t.p.online = false
    await t.start()
    expect(t.runs).toHaveLength(0)
    expect(t.status()).toMatchObject({ state: 'paused', pausedReason: 'offline' })
    expect(t.status().nextCheckAt).toBeUndefined()
    t.p.online = true
    t.resume()
    await t.flush()
    expect(t.runs).toHaveLength(1)
  })

  it.each([
    ['locked', 'locked'],
    ['idle', 'idle'],
    ['unknown', 'idle']
  ] as const)('%s pauses (%s) and checks within a minute of being active', async (state, reason) => {
    t.p.idle = state
    await t.start()
    expect(t.status()).toMatchObject({ state: 'paused', pausedReason: reason })
    t.p.idle = 'active'
    await t.advance(MIN)
    expect(t.runs).toHaveLength(1)
  })

  it.each([
    [0, 15],
    [-5, 15],
    [999, 30]
  ])('clamps a watcherIntervalMin of %i to %i minutes', async (n, want) => {
    const c = setup({ watcherIntervalMin: n })
    await c.start()
    const first = c.last()
    await first.finish('success')
    expect(c.status().nextCheckAt).toBe(first.startedAt + want * MIN)
    await c.advance(want * MIN - 1)
    expect(c.runs).toHaveLength(1)
    await c.advance(1)
    expect(c.runs).toHaveLength(2)
    c.watcher.stop()
  })

  it('uses the clamped idle threshold', async () => {
    t = setup({ idleThresholdMin: 0 })
    await t.start()
    expect(t.p.thresholds).toEqual([5 * 60])
  })

  it('a resume checks nothing before it is due, after a good check and during a backoff', async () => {
    await t.start()
    await t.last().finish('success')
    await t.advance(19 * MIN)
    t.resume()
    await t.flush()
    expect(t.runs).toHaveLength(1)
    await t.advance(MIN)
    await t.last().finish('failed', { error: 'x' })
    t.resume()
    await t.flush()
    expect(t.runs).toHaveLength(2)
  })
})

it('a report that failed beside a harmless refused tool is a failure with its wait, not a setting to fix', async () => {
  await t.start()
  for (let i = 0; i < 3; i++) {
    await t.last().finish('failed', { error: 'The app could not take a report: disk full', denied: ['mcp__x__send'], reportFailed: true })
    expect(t.status()).toMatchObject({ state: 'error', errorKind: 'api' })
    await t.advance(10 * MIN)
  }
  expect(t.runs).toHaveLength(4)
})

describe('denials a message may have caused (I6)', () => {
  const warning = "Watcher tried tools it isn't allowed to use (mcp__x__send). This can happen when a message asks it to; nothing was run."

  it('ok-with-denials moves the window on, shows the warning, and never counts toward the denial cap', async () => {
    await t.start()
    for (let i = 0; i < 4; i++) {
      const run = t.last()
      await run.finish('ok-with-denials', { warning, denied: ['mcp__x__send'] })
      expect(t.status()).toMatchObject({ state: 'idle', lastCheckAt: run.startedAt, message: warning })
      await t.advance(20 * MIN)
    }
    expect(t.runs).toHaveLength(5)
    expect(t.status().state).toBe('checking')
    // The next check looks only from the last one, so the same message is not read again and again.
    expect(t.last().opts.prompt).toContain(new Date(t.runs[3]!.startedAt).toISOString())
  })

  it('three successful runs in a row, each with a read-shaped denial, leave the watcher running (I6)', async () => {
    const read = "Claude Code tried mcp__x__read_thread, which isn't in the watcher's allowed tools. If it only reads, you can add it in Settings → Watcher tools."
    await t.start()
    for (let i = 0; i < 3; i++) {
      const run = t.last()
      await run.finish('ok-with-denials', { warning: read, denied: ['mcp__x__read_thread'] })
      expect(t.status()).toMatchObject({ state: 'idle', lastCheckAt: run.startedAt, message: read })
      await t.advance(20 * MIN)
    }
    expect(t.status().state).toBe('checking')
    expect(t.runs).toHaveLength(4)
  })

  it('a clean check afterwards clears the warning', async () => {
    await t.start()
    await t.last().finish('ok-with-denials', { warning, denied: ['mcp__x__send'] })
    await t.advance(20 * MIN)
    await t.last().finish('success')
    expect(t.status()).not.toHaveProperty('message')
  })
})

describe('the first check looks for the connectors (I6)', () => {
  const MISSING = "Watcher can't see a Slack/Jira connector in your Claude Code"

  const none = { connectors: { slack: false, jira: false } }

  it('connector check retries twice before halting: two errors with backoff, then stopped with the setup message; Resume checks again', async () => {
    await t.start()
    await t.last().finish('success', none)
    expect(t.status()).toMatchObject({ state: 'error', message: expect.stringContaining(MISSING) })
    expect(t.status().nextCheckAt).toBeGreaterThan(t.clock())
    await t.advance(10 * MIN)
    expect(t.runs).toHaveLength(2)
    await t.last().finish('success', none)
    expect(t.status()).toMatchObject({ state: 'error', message: expect.stringContaining(MISSING) })
    await t.advance(10 * MIN)
    expect(t.runs).toHaveLength(3)
    await t.last().finish('success', none)
    expect(t.status()).toMatchObject({ state: 'stopped', errorKind: 'setup', message: MISSING })
    expect(t.status()).not.toHaveProperty('lastCheckAt')
    await t.advance(60 * MIN)
    expect(t.runs).toHaveLength(3)
    t.watcher.start()
    await t.flush()
    expect(t.runs).toHaveLength(4)
    await t.last().finish('success', { connectors: { slack: true, jira: false } })
    expect(t.status()).toMatchObject({ state: 'idle' })
  })

  it('says what it knows: signed out, or a search that is not allowed', async () => {
    await t.start()
    await t.last().finish('success', { slackRead: false, connectors: { slack: false, jira: false, signedOut: ['slack', 'jira'] } })
    expect(t.status()).toMatchObject({ state: 'error', message: expect.stringMatching(/^Slack is signed out in Claude Code\. Trying again/) })
    await t.advance(10 * MIN)
    await t.last().finish('success', { slackRead: false, connectors: { slack: false, jira: false, notAllowed: 'mcp__y__slack_search' } })
    expect(t.status().message).toMatch(/^Claude Code has mcp__y__slack_search, which isn't in the watcher's allowed tools\./)
    await t.advance(10 * MIN)
    await t.last().finish('success', { slackRead: false, connectors: { slack: false, jira: false, signedOut: ['jira'] } })
    expect(t.status()).toMatchObject({ state: 'stopped', errorKind: 'setup', message: MISSING })
  })

  it('a connector that shows up on the retry settles the check', async () => {
    await t.start()
    await t.last().finish('success', none)
    await t.advance(10 * MIN)
    await t.last().finish('success', { connectors: { slack: true, jira: false } })
    expect(t.status()).toMatchObject({ state: 'idle' })
  })

  it('a check that saw no connector is logged as failed, never as a finished check a restart would start from (M12)', async () => {
    await t.start()
    const run = t.last()
    await run.finish('success', { connectors: { slack: false, jira: false } })
    expect(t.records.at(-1)).toMatchObject({ id: run.id, outcome: 'failed', error: MISSING })
  })

  it('checked on the first run only: a later run without them is not stopped for it', async () => {
    await t.start()
    await t.last().finish('success', { connectors: { slack: false, jira: true } })
    await t.advance(20 * MIN)
    await t.last().finish('success', { connectors: { slack: false, jira: false } })
    expect(t.status().state).toBe('idle')
  })

  it('a run that never printed its init line is not judged', async () => {
    await t.start()
    await t.last().finish('timeout', { error: 'The check ran for 10 minutes and was stopped' })
    expect(t.status()).toMatchObject({ state: 'error', errorKind: 'timeout' })
  })
})

const DAY = 24 * 60 * MIN
/** The `after` of the searches that a check was asked for, as the moment the window starts. */
const windowOf = (r: { opts: CheckOptions }): number => (Number(/\bafter parameter set to (\d{10})\b/.exec(r.opts.prompt)?.[1]) + 120) * 1000
const SLACK_READ = 'mcp__claude_ai_Slack__slack_read_thread'
const both = { slack: true, jira: true }

describe('the window moves only after a check that read Slack (audit B1)', () => {
  /** A good check, then this one, then the next: gives the start of the good one, of this one, and of the next one's window. */
  async function after(outcome: WatcherRun['outcome'], extra: Partial<WatcherRun>): Promise<{ good: number; it: number; next: number }> {
    await t.start()
    const good = t.last()
    await good.finish('success', { slackRead: true, connectors: both })
    await t.advance(20 * MIN)
    const it = t.last()
    await it.finish(outcome, extra)
    await t.advance(20 * MIN)
    expect(t.runs.length).toBeGreaterThan(2)
    return { good: good.startedAt, it: it.startedAt, next: windowOf(t.runs[2]!) }
  }

  it.each<[string, WatcherRun['outcome'], Partial<WatcherRun>]>([
    ['a success that searched Slack', 'success', { slackRead: true, connectors: both }],
    ['a refused tool of another connector', 'ok-with-denials', { slackRead: true, connectors: both, denied: ['mcp__x__read_page'], warning: 'w' }],
    // A message can ask for it: the same one must not hold the window for good.
    ['a refused Slack tool that writes', 'ok-with-denials', { slackRead: true, connectors: both, denied: ['mcp__claude_ai_Slack__slack_send_message'], warning: 'w' }],
    // Neither a search for messages nor a thread: the reports have all they need without it.
    ['a refused look at a profile', 'ok-with-denials', { slackRead: true, connectors: both, denied: ['mcp__claude_ai_Slack__slack_read_user_profile'], warning: 'w' }],
    ['a connector that was slow, and searched after all', 'success', { slackRead: true, connectors: { slack: false, jira: true, loading: ['slack'] } }]
  ])('it moves to the start of the run after %s', async (_n, outcome, extra) => {
    const { it, next } = await after(outcome, extra)
    expect(next).toBe(it)
  })

  it.each<[string, WatcherRun['outcome'], Partial<WatcherRun>]>([
    ['no Slack search, or one that failed', 'success', { slackRead: false, connectors: both }],
    ['a refused read of a thread', 'ok-with-denials', { slackRead: true, connectors: both, denied: [SLACK_READ], warning: 'w' }],
    ['a refused tool, and no Slack search', 'ok-with-denials', { slackRead: false, connectors: both, denied: ['mcp__x__send'], warning: 'w' }],
    ['the Slack connector gone, Jira there', 'success', { slackRead: false, connectors: { slack: false, jira: true } }],
    ['both connectors gone', 'success', { slackRead: false, connectors: { slack: false, jira: false } }],
    ['Slack still loading', 'success', { slackRead: false, connectors: { slack: false, jira: true, loading: ['slack'] } }],
    ['a failure after a good search', 'failed', { slackRead: true, connectors: both, error: 'boom' }],
    ['a timeout after a good search', 'timeout', { slackRead: true, connectors: both, error: 'too long' }]
  ])('it stays after %s', async (_n, outcome, extra) => {
    const { good, next } = await after(outcome, extra)
    expect(next).toBe(good)
    expect(t.status().lastCheckAt).toBe(good)
  })

  it('stays also when the first check ever did not read Slack: still the last 24 hours', async () => {
    await t.start()
    await t.last().finish('success', { slackRead: false, connectors: both })
    expect(t.status()).not.toHaveProperty('lastCheckAt')
    await t.advance(20 * MIN)
    expect(t.last().opts.prompt).toContain('the last 24 hours')
  })

  const GONE = /^Slack is not connected in Claude Code\. Messages since \d{1,2} \w{3,4},? \d{2}:\d{2} will be read when it is back$/

  it.each([
    ['Slack', { slack: false, jira: true }],
    ['both', { slack: false, jira: false }]
  ])('says since when messages wait while the connector is gone (%s), in the status and in the log, and goes on at the normal interval', async (_n, connectors) => {
    await t.start()
    await t.last().finish('success', { slackRead: true, connectors: both })
    for (let i = 0; i < 6; i++) {
      await t.advance(20 * MIN)
      const run = t.last()
      await run.finish('success', { slackRead: false, connectors })
      expect(t.status()).toMatchObject({ state: 'idle', message: expect.stringMatching(GONE), nextCheckAt: run.startedAt + 20 * MIN })
      expect(t.records.at(-1)).toMatchObject({ id: run.id, outcome: 'success', warning: t.status().message })
    }
    await t.advance(20 * MIN)
    await t.last().finish('success', { slackRead: true, connectors: both })
    expect(t.status()).not.toHaveProperty('message')
  })

  it('promises no messages of before the last 24 hours while no check has read Slack yet', async () => {
    await t.start()
    await t.last().finish('success', { slackRead: false, connectors: { slack: false, jira: true } })
    expect(t.status().message).toBe('Slack is not connected in Claude Code. The last 24 hours will be read when it is back')
  })

  it('says that Slack is signed out, that its search is not allowed, or why it failed', async () => {
    await t.start()
    await t.last().finish('success', { slackRead: true, connectors: both })
    const say = async (extra: Partial<WatcherRun>): Promise<string | undefined> => {
      await t.advance(20 * MIN)
      await t.last().finish('success', { slackRead: false, ...extra })
      return t.status().message
    }
    expect(await say({ connectors: { slack: false, jira: true, signedOut: ['slack'] } })).toMatch(/^Slack is signed out in Claude Code\. Messages since .+ will be read when you have signed in again$/)
    const other = 'mcp__plugin_slack_slack__slack_search_public'
    expect(await say({ connectors: { slack: false, jira: true, notAllowed: other } })).toMatch(
      new RegExp(`^Claude Code has ${other}, which isn't in the watcher's allowed tools\\. If it only reads, you can add it in Settings → Watcher tools\\. Messages since .+ will be read then$`)
    )
    const thread = 'mcp__plugin_slack_slack__slack_read_thread'
    expect(await say({ connectors: { slack: false, jira: true, notAllowed: other, notAllowedThread: thread } })).toMatch(
      new RegExp(`^Claude Code has ${other} and ${thread}, which aren't in the watcher's allowed tools\\. If they only read, you can add them in Settings → Watcher tools\\. Messages since .+ will be read then$`)
    )
    const tool = 'mcp__claude_ai_Slack__slack_search_public'
    expect(await say({ connectors: { slack: false, jira: true, publicOnly: tool } })).toMatch(
      new RegExp(`^${tool} sees public channels only, and no direct messages\\. Add a search that sees them in Settings → Watcher tools\\. Messages since .+ will be read then$`)
    )
    expect(await say({ connectors: both, slackError: 'ratelimited.' })).toMatch(/^A Slack search failed: ratelimited\. Messages since .+ will be read again at the next check$/)
  })

  it('says it for a check that did not read all of Slack, after what was refused', async () => {
    await t.start()
    await t.last().finish('success', { slackRead: true, connectors: both })
    await t.advance(20 * MIN)
    await t.last().finish('success', { slackRead: false, connectors: both })
    expect(t.status().message).toMatch(/^This check did not read all of Slack\. Messages since .+ will be read again at the next one$/)
    await t.advance(20 * MIN)
    await t.last().finish('ok-with-denials', { slackRead: true, connectors: both, denied: [SLACK_READ], warning: 'Claude Code tried a tool.' })
    expect(t.status().message).toMatch(/^Claude Code tried a tool\. This check did not read all of Slack\./)
  })
})

describe('a Slack connector that is still loading', () => {
  const loading = { slackRead: false, connectors: { slack: false, jira: false, loading: ['slack' as const] } }

  it('is tried again after one minute, once, and is never called not connected', async () => {
    await t.start()
    await t.last().finish('success', { slackRead: true, connectors: both })
    t.watcher.checkNow()
    await t.flush()
    await t.last().finish('success', loading)
    expect(t.status()).toMatchObject({ state: 'idle', message: 'Slack was still loading in Claude Code. Trying again in 60 s', nextCheckAt: t.clock() + MIN })
    await t.advance(MIN)
    expect(t.runs).toHaveLength(3)
    const second = t.last()
    await second.finish('success', loading)
    expect(t.status()).toMatchObject({ state: 'idle', nextCheckAt: second.startedAt + 20 * MIN })
    expect(t.status().message).toMatch(/^Slack was still loading in Claude Code\. Messages since .+ will be read at the next check$/)
    await t.advance(20 * MIN - 1)
    expect(t.runs).toHaveLength(3)
    await t.advance(1)
    await t.last().finish('success', { slackRead: true, connectors: both })
    // Later it may be slow again, and gets its one more try again.
    await t.advance(20 * MIN)
    await t.last().finish('success', loading)
    expect(t.status().nextCheckAt).toBe(t.clock() + MIN)
    expect(t.records.every((r) => !/not connected|can't see/.test(`${r.warning} ${r.error}`))).toBe(true)
  })

  it('does not count as a missing connector: only checks that see neither stop the watcher for setup', async () => {
    await t.start()
    await t.last().finish('success', loading)
    await t.advance(MIN)
    await t.last().finish('success', { slackRead: false, connectors: { slack: false, jira: false } })
    expect(t.status()).toMatchObject({ state: 'error', message: expect.stringContaining("can't see a Slack/Jira connector") })
    expect(t.records.at(-1)).toMatchObject({ outcome: 'failed' })
  })
})

describe('the Jira list', () => {
  const good = { slackRead: true, connectors: both }
  const hasJira = (): boolean => t.last().opts.allowedTools.includes(APP_TOOL('sync_jira'))

  it('is asked for only when a search for it is among the tools: without one no check would ever go another way', async () => {
    const its = (): Array<object | undefined> => [t.last().opts.jira, t.last().opts.alone]
    await t.start()
    expect(hasJira()).toBe(true)
    expect(its()).toEqual([
      { jql: defaultSettings.jiraJql, tools: ['mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql', 'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources'] },
      { slack: expect.objectContaining({ scope: 'all', prompt: expect.not.stringContaining('sync_jira') }), jira: expect.objectContaining({ scope: 'off', prompt: expect.not.stringMatching(/slack/i) }) }
    ])
    t = setup({ watcherTools: defaultSettings.watcherTools.filter((name) => !/jira/i.test(name)) })
    await t.start()
    expect([hasJira(), ...its()]).toEqual([false, undefined, undefined])
  })

  it('is asked for once an hour, and at once with a click', async () => {
    t = setup()
    await t.start()
    const asked: boolean[] = []
    for (let i = 0; i < 5; i++) {
      asked.push(hasJira())
      await t.last().finish('success', { ...good, ...(hasJira() && { jiraSynced: true }) })
      await t.advance(20 * MIN)
    }
    expect(asked).toEqual([true, false, false, true, false])
    await t.last().finish('success', good)
    await t.advance(MIN)
    t.watcher.checkNow()
    await t.flush()
    expect(t.runs).toHaveLength(7)
    expect(hasJira()).toBe(true)
  })

  it('is asked for again when it was not taken', async () => {
    t = setup()
    await t.start()
    await t.last().finish('success', good)
    await t.advance(20 * MIN)
    expect(hasJira()).toBe(true)
  })

  it('says to the check whether the user has asked for it, and why no model only fetches', async () => {
    t = setup({ watcherTools: defaultSettings.watcherTools.filter((name) => !name.endsWith('__slack_read_thread')) })
    await t.start()
    await t.last().finish('success', good)
    await t.advance(20 * MIN)
    expect(t.last().opts).toMatchObject({ noCourier: NO_COURIER.noThreads })
    expect(t.last().opts).not.toHaveProperty('isAsked')
    await t.last().finish('success', good)
    t.watcher.checkNow()
    await t.flush()
    expect(t.last().opts.isAsked).toBe(true)
  })

  it('gives the check what a model needs that only fetches', async () => {
    t = setup()
    await t.start()
    expect(t.last().opts.courier).toMatchObject({ scope: 'all', searchTool: expect.stringMatching(/slack_search_public_and_private$/) as string, threadTool: expect.stringMatching(/slack_read_thread$/) as string })
  })

  it('gives a check what it does beside its work for the Slack groups, and only the way with calls alone', async () => {
    const work = { find: { begins: ['S0A', 'S0B'], threads: [] }, newGroups: ['S0123ABCD'] }
    const forCheck = vi.fn<GroupDesk['forCheck']>(async () => work)
    t = setup({}, { groups: { forCheck } })
    await t.start()
    expect(forCheck.mock.calls.map(([o]) => o)).toEqual([{ teamHandles: ['@payments-team', 'S0123ABCD'], scope: 'all', hasReads: false }])
    expect(t.last().opts.courier).toMatchObject(work)
    expect(t.last().opts.prompt).not.toMatch(/S0A\*/)
  })
})

describe('when Slack is connected as somebody else', () => {
  const NOW = 1_800_000_000_000
  const good = { slackRead: true, connectors: both }

  it('the window goes back once, whatever was read since, and a restart knows of it until a check has counted', async () => {
    let rereadFrom: number | undefined
    const cleared: number[] = []
    const state = {
      read: async () => ({ tools: [], lookedBack: true, ...(rereadFrom !== undefined && { rereadFrom }) }),
      setLookedBack: async () => undefined,
      haveReread: async (from: number) => (cleared.push(from), void (rereadFrom = undefined))
    }
    const t = setup({}, { state, lastCheckAt: NOW - 20 * MIN })
    await t.start()
    // This check has found it out.
    const from = t.clock() - 5 * 60 * MIN
    rereadFrom = from
    await t.last().finish('success', { ...good, warning: OTHER_USER })
    expect(cleared).toEqual([])
    expect(t.status().message).toBe(OTHER_USER)
    await t.advance(20 * MIN)
    expect(t.last().opts.courier?.since).toBe(from)
    await t.last().finish('failed', { error: 'x' })
    expect(cleared).toEqual([])
    await t.advance(MIN)
    expect(t.last().opts.courier?.since).toBe(from)
    await t.last().finish('success', good)
    expect(cleared).toEqual([from])
    const readAt = t.last().startedAt
    await t.advance(20 * MIN)
    expect(t.last().opts.courier?.since).toBe(readAt)
    expect(t.status().message).toBeUndefined()
  })
})

describe('after a long absence today is read first, then the days before, one at a time', () => {
  const NOW = 1_800_000_000_000
  const good = { slackRead: true, connectors: both }
  const before = (r: { opts: CheckOptions }): number | undefined => {
    const [, until] = /\bbefore parameter: in a\) and b\) to (\d+)/.exec(r.opts.prompt) ?? []
    return until === undefined ? undefined : Number(until) * 1000
  }
  const away = (days: number): number => NOW - days * DAY
  const hasJira = (): boolean => t.last().opts.allowedTools.includes(APP_TOOL('sync_jira')) && t.last().opts.prompt.includes(APP_TOOL('sync_jira'))
  const until = (): boolean => before(t.last()) !== undefined
  /** One of today starts a day ago at most, also one that reads a part of it. */
  const isToday = (): boolean => t.clock() - windowOf(t.last()) <= DAY + 5 * MIN
  /** Ends the running check after `ms`, and lets the next one start if it follows at once. */
  async function end(outcome: WatcherRun['outcome'], extra: Partial<WatcherRun> = {}, ms = 0): Promise<void> {
    await t.advance(ms)
    await t.last().finish(outcome, extra)
    await t.advance(0)
  }

  it('one check follows the other until it has caught up, and then the interval is back', async () => {
    t = setup({}, { lastCheckAt: away(3) })
    await t.start()
    const windows: Array<[number, number | undefined]> = []
    for (let i = 0; i < 3; i++) {
      expect(t.runs).toHaveLength(i + 1)
      windows.push([windowOf(t.last()), before(t.last())])
      await end('success', good, i === 2 ? 2 * MIN : 0)
    }
    expect(windows).toEqual([
      [away(1), undefined],
      [away(3), away(2)],
      [away(2), away(1)]
    ])
    expect(t.runs).toHaveLength(3)
    const last = t.last()
    expect(t.status()).toMatchObject({ state: 'idle', lastCheckAt: last.startedAt, nextCheckAt: last.startedAt + 20 * MIN })
    expect(t.status()).not.toHaveProperty('message')
    await t.advance(20 * MIN)
    expect(windowOf(t.last())).toBe(last.startedAt)
  })

  it('says how far it is, and the last check is when it ran, not where it read up to', async () => {
    t = setup({}, { lastCheckAt: away(3) })
    await t.start()
    expect(t.status()).toMatchObject({ state: 'checking', message: 'Catching up: this check reads the newest messages first' })
    const first = t.last()
    await end('success', good)
    expect(t.status()).toMatchObject({ state: 'checking', lastCheckAt: first.startedAt, message: expect.stringMatching(/^Catching up: this check reads messages up to \d{1,2} \w{3,4}, \d{2}:\d{2}$/) })
  })

  it('the log line of today has the old start: a restart after it reads the old days still', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'td-slices-'))
    const file = join(dir, 'watcher-log.jsonl')
    /** The app quits: its running check is cancelled, which is one more line in the log. */
    async function quit(): Promise<void> {
      t.watcher.stop()
      await t.flush()
      await settled()
    }
    /** The app starts again: a new watcher from what the log file says. */
    async function restart(): Promise<void> {
      await quit()
      const log = createRunLog({ file })
      await log.load()
      t = setup({}, { ...(log.lastSuccessAt() !== undefined && { lastCheckAt: log.lastSuccessAt()! }), record: (r) => log.record(r) })
      settled = log.settled
      await t.start()
    }
    let settled = async (): Promise<void> => undefined
    await writeFile(file, `${JSON.stringify({ id: 'old', startedAt: away(3), outcome: 'success', tools: [], slackItems: 0, jiraTickets: 0, slackRead: true })}\n`)
    await restart()
    expect(isToday()).toBe(true)
    await end('success', good)
    await restart()
    expect([isToday(), windowOf(t.last())]).toEqual([true, away(1)])
    await end('success', good)
    expect([isToday(), windowOf(t.last())]).toEqual([false, away(3)])
    await end('success', good)
    await restart()
    await end('success', good)
    expect([isToday(), windowOf(t.last())]).toEqual([false, away(2)])
    await quit()
    await rm(dir, { recursive: true })
  })

  it('the first check after it has the look back and the threads to read now, for its time is not read again', async () => {
    const unread: TrackedThread[] = [
      { channelId: 'D0123ABCD', threadTs: '1799000000.000100', read: false },
      { channelId: 'C0123ABCD', threadTs: '1799000000.000200', read: false }
    ]
    let lookedBack = false
    const state = { read: async () => ({ tools: [], lookedBack }), setLookedBack: async () => void (lookedBack = true) }
    t = setup({}, { lastCheckAt: away(3), tracked: async () => unread, state })
    await t.start()
    expect(isToday()).toBe(true)
    expect(t.last().opts.lookBack).toBe(1_799_000_000)
    expect(t.last().opts.prompt).toMatch(/C0123ABCD\/1799000000\.000200, read now/)
    // Once each, however many days are still ahead. The thread stays in the list: the user may answer in it.
    await end('success', { ...good, lookedBack: true })
    expect(lookedBack).toBe(true)
    expect(t.last().opts).not.toHaveProperty('lookBack')
    expect(t.last().opts.prompt).not.toMatch(/^d\) |, read now$/m)
    expect(t.last().opts.prompt).toContain('C0123ABCD/1799000000.000200')
  })

  it('today comes again after each interval, with only what is new, and with Jira, which the older days never have', async () => {
    t = setup({}, { lastCheckAt: away(3) })
    await t.start()
    const first = t.last()
    expect(hasJira()).toBe(true)
    await end('success', good, 8 * MIN)
    expect([isToday(), hasJira()]).toEqual([false, false])
    // Another day is still ahead.
    await end('success', good, 14 * MIN)
    expect([isToday(), hasJira(), windowOf(t.last())]).toEqual([true, true, first.startedAt])
    await end('success', good, 8 * MIN)
    expect([isToday(), hasJira()]).toEqual([false, false])
  })

  describe('an old day that does not work', () => {
    it('after a timeout half of it is tried soon, as often as there is a half: that is no failure', async () => {
      t = setup({}, { lastCheckAt: away(3) })
      await t.start()
      await end('success', good)
      const spans: number[] = []
      for (let i = 0; i < 6; i++) {
        spans.push((before(t.last())! - windowOf(t.last())) / DAY * 24)
        await end('timeout', { error: 'The check ran for 10 minutes and was stopped' })
        expect(t.status()).toMatchObject({ state: 'error', errorKind: 'timeout', message: 'The check ran for 10 minutes and was stopped. Trying again in 60 s.', nextCheckAt: t.clock() + MIN })
        await t.advance(MIN)
      }
      expect(spans).toEqual([24, 12, 6, 3, 1.5, 1])
    })

    it('never stops the watcher and never keeps today waiting, whatever its failures', async () => {
      t = setup({}, { lastCheckAt: away(3) })
      await t.start()
      await end('success', good)
      let today = t.runs[0]!.startedAt
      let old = 0
      for (let i = 0; i < 40; i++) {
        if (isToday()) {
          expect(t.last().startedAt - today).toBeLessThanOrEqual(20 * MIN)
          today = t.last().startedAt
          await end('success', good, MIN)
        } else {
          old++
          // So long that the wait after the fourth one would go past the moment when today is due.
          await end('failed', { error: 'API Error: 529 overloaded' }, 3 * MIN)
        }
        expect(t.status().state).not.toBe('stopped')
        const wait = (t.status().nextCheckAt ?? t.clock()) - t.clock()
        await t.advance(Math.max(0, wait))
      }
      // Five tries, and then it is left alone: each one costs.
      expect(old).toBe(5)
    })

    it('the wait that ends with the check of today is no wait for this one', async () => {
      t = setup({}, { lastCheckAt: away(3) })
      await t.start()
      await end('success', good)
      await end('failed', { error: 'boom' }, 21 * MIN)
      expect(t.statuses.map((s) => s.message)).toContain('boom. Trying again now.')
      expect(t.statuses.some((s) => s.message?.includes(' 0 s'))).toBe(false)
    })

    it('says so for as long as it lasts, also in the tooltip, and Resume tries again', async () => {
      t = setup({}, { lastCheckAt: away(2.5) })
      await t.start()
      await end('success', good)
      for (let i = 0; i < 20; i++) {
        await end(isToday() ? 'success' : 'failed', isToday() ? good : { error: 'boom' }, MIN)
        await t.advance(Math.max(0, (t.status().nextCheckAt ?? t.clock()) - t.clock()))
      }
      await end('success', good)
      const stuck = /^Messages from \d{1,2} \w{3,4}, \d{2}:\d{2} to \d{1,2} \w{3,4}, \d{2}:\d{2} could not all be read, but today's are\. Pause and resume the watcher to try again$/
      expect(t.status()).toMatchObject({ state: 'idle', message: expect.stringMatching(stuck), unread: expect.stringMatching(stuck) })
      const runs = t.runs.length
      await t.advance(20 * MIN - 1)
      expect(t.runs).toHaveLength(runs)
      t.watcher.stop()
      await t.start()
      expect([isToday(), windowOf(t.last())]).toEqual([false, away(2.5)])
      expect(t.status().message).not.toMatch(/could not all be read/)
    })

    it('a part of the last day that an outage kept away is read as soon as it is over, and until then nobody says that today is read', async () => {
      t = setup({}, { lastCheckAt: away(5) })
      await t.start()
      // Too much for one check, and then the newest half.
      await end('timeout', { error: 'too long' })
      await t.advance(MIN)
      const newest = t.last().startedAt
      await end('success', good, MIN)
      expect(windowOf(t.last())).toBe(newest - DAY)
      // An outage: the other half once, the old day five times.
      let failed = 0
      while (failed < 6) {
        if (before(t.last()) === undefined) await end('success', good, MIN)
        else {
          failed++
          await end('failed', { error: 'API Error: 529 overloaded' }, MIN)
        }
        if (failed < 6) await t.advance(Math.max(0, (t.status().nextCheckAt ?? t.clock()) - t.clock()))
      }
      expect(t.status().message).toMatch(/^API Error: 529 overloaded\. Messages from .+ to .+ could not all be read\. Pause and resume the watcher to try again$/)
      // From now on every check is good.
      const windows: Array<[number, number | undefined]> = []
      for (let i = 0; i < 4; i++) {
        await t.advance(Math.max(0, (t.status().nextCheckAt ?? t.clock()) - t.clock()))
        windows.push([windowOf(t.last()), before(t.last())])
        await end('success', good, MIN)
      }
      expect(windows).toContainEqual([newest - DAY, newest - DAY / 2])
      expect(t.status().message).toMatch(/could not all be read, but today's are\./)
    })

    it('one status gives one answer: with Slack signed out it says that, and since when nothing was read', async () => {
      t = setup({}, { lastCheckAt: away(3) })
      await t.start()
      await end('success', good)
      let today = 0
      for (let i = 0; i < 20; i++) {
        if (isToday()) today = t.last().startedAt
        await end(isToday() ? 'success' : 'failed', isToday() ? good : { error: 'boom' }, MIN)
        await t.advance(Math.max(0, (t.status().nextCheckAt ?? t.clock()) - t.clock()))
      }
      await end('success', { slackRead: false, connectors: { slack: false, jira: true, signedOut: ['slack'] } })
      const since = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(today)
      expect(t.status().message).toBe(`Slack is signed out in Claude Code. Messages since ${since} will be read when you have signed in again`)
      expect(t.status().unread).toBe(t.status().message)
    })

    it('one that finished without reading Slack is a miss too, and waits: paid checks must not run in a circle', async () => {
      t = setup({}, { lastCheckAt: away(3) })
      await t.start()
      await end('success', good)
      let old = 0
      for (let i = 0; i < 30; i++) {
        if (!isToday()) old++
        await end('success', isToday() ? good : { slackRead: false, connectors: both }, MIN)
        const wait = (t.status().nextCheckAt ?? t.clock()) - t.clock()
        if (wait > 0) await t.advance(wait)
      }
      expect(old).toBe(5)
    })
  })

  it('a heavy today is read in parts, all of them before an older day, and one that fails is left for its turn', async () => {
    t = setup({}, { lastCheckAt: away(3) })
    await t.start()
    await end('timeout', { error: 'too long' })
    await t.advance(MIN)
    const newest = t.last().startedAt
    expect([isToday(), windowOf(t.last()), before(t.last())]).toEqual([true, newest - DAY / 2, undefined])
    expect(hasJira()).toBe(true)
    await end('success', good)
    // Jira was looked at a moment ago.
    expect([isToday(), windowOf(t.last()), before(t.last()), hasJira()]).toEqual([true, newest - DAY, newest - DAY / 2, false])
    await end('failed', { error: 'boom' })
    expect(t.status()).toMatchObject({ state: 'error', message: 'boom. Trying again in 60 s.' })
    await t.advance(MIN)
    expect([isToday(), windowOf(t.last())]).toEqual([false, away(3)])
  })

  it('a check of today that fails is an ordinary failure, and is tried again before any older day', async () => {
    t = setup({}, { lastCheckAt: away(3) })
    await t.start()
    for (const wait of [1, 2, 4, 8]) {
      await end('failed', { error: 'API Error: 529 overloaded' })
      await t.advance(wait * MIN)
      expect(isToday()).toBe(true)
    }
    await end('failed', { error: 'API Error: 529 overloaded' })
    expect(t.status()).toMatchObject({ state: 'stopped', errorKind: 'stopped' })
  })

  it('after a check of today that did not read Slack it waits for the interval, with Jira still looked at', async () => {
    t = setup({}, { lastCheckAt: away(3) })
    await t.start()
    await end('success', { slackRead: false, connectors: { slack: false, jira: true } })
    expect(t.runs).toHaveLength(1)
    expect(t.status().message).toMatch(/^Slack is not connected in Claude Code\. Messages since .+ will be read when it is back$/)
    await t.advance(20 * MIN)
    expect([isToday(), hasJira()]).toEqual([true, true])
  })

  it('stops when the watcher is turned off, and goes on from there', async () => {
    t = setup({}, { lastCheckAt: away(3) })
    await t.start()
    await end('success', good)
    await t.last().finish('success', good)
    t.watcher.stop()
    await t.advance(60 * MIN)
    expect(t.runs).toHaveLength(2)
    await t.start()
    await end('success', good)
    expect(windowOf(t.last())).toBe(away(2))
  })

  describe('longer than 14 days', () => {
    const MESSAGE = /Messages from before \d{1,2} \w{3,4} were not read$/

    it('says from when on, in the log row of that check and in the status, until it has caught up', async () => {
      t = setup({}, { lastCheckAt: away(30) })
      await t.start()
      expect(t.status().message).toMatch(MESSAGE)
      await end('success', good)
      expect(t.records.at(-2)).toMatchObject({ outcome: 'success', readUpTo: away(3), warning: expect.stringMatching(/^Messages from before \d{1,2} \w{3,4} were not read$/) })
      expect(windowOf(t.last())).toBe(away(3))
      for (let i = 0; i < 2; i++) {
        expect(t.status().message).toMatch(MESSAGE)
        await end('success', good)
        // Said once in the log.
        expect(t.records.filter((r) => r.warning !== undefined)).toHaveLength(1)
      }
      expect(t.status()).toMatchObject({ state: 'idle', message: expect.stringMatching(MESSAGE) })
      await t.advance(20 * MIN)
      await end('success', good)
      expect(t.records.filter((r) => r.warning !== undefined)).toHaveLength(1)
      expect(t.status()).toMatchObject({ state: 'idle' })
      expect(t.status()).not.toHaveProperty('message')
    })

    it('with a day in the way the line moves on, and the log says it once all the same', async () => {
      t = setup({}, { lastCheckAt: away(30) })
      await t.start()
      for (let i = 0; i < 120; i++) {
        await end(until() ? 'failed' : 'success', until() ? { error: 'boom' } : good, MIN)
        await t.advance(Math.max(0, (t.status().nextCheckAt ?? t.clock()) - t.clock()))
      }
      expect(t.clock() - NOW).toBeGreaterThan(1.5 * DAY)
      expect(t.status().message).toMatch(MESSAGE)
      expect(t.records.filter((r) => r.warning !== undefined)).toHaveLength(1)
    })

    it('of 14 days nothing is said: three are read, and the others are offered', async () => {
      t = setup({}, { lastCheckAt: away(14) })
      await t.start()
      expect(t.status().message).not.toMatch(MESSAGE)
      expect(t.status().older).toMatchObject({ days: 11 })
      await end('success', good)
      expect(windowOf(t.last())).toBe(away(3))
    })
  })
})

it('a first check ever that runs out of time takes half of the day then', async () => {
  await t.start()
  await t.last().finish('timeout', { error: 'too long' })
  await t.advance(MIN)
  expect(windowOf(t.last())).toBe(t.last().startedAt - DAY / 2)
})

describe('the one look back at the user\'s own direct messages', () => {
  const OLD = '1799900000.000100'
  const unread: TrackedThread = { channelId: 'D0123ABCD', threadTs: OLD, read: false }
  const good = { slackRead: true, connectors: both }
  const lookBack = (): string | undefined => /^d\) .*after set to (\d+)/m.exec(t.last().opts.prompt)?.[1]

  it('is asked for until a check moved the window, and never again', async () => {
    let lookedBack = false
    const state = { read: async () => ({ tools: [], lookedBack }), setLookedBack: async () => void (lookedBack = true) }
    t = setup({}, { state, tracked: async () => [unread], lastCheckAt: 1_800_000_000_000 - 60 * MIN })
    await t.start()
    expect(lookBack()).toBe('1799900000')
    await t.last().finish('success', { ...good, slackRead: false })
    expect(lookedBack).toBe(false)
    await t.advance(20 * MIN)
    expect(lookBack()).toBe('1799900000')
    // It read Slack, but forgot this one search.
    await t.last().finish('success', good)
    expect(lookedBack).toBe(false)
    await t.advance(20 * MIN)
    expect(lookBack()).toBe('1799900000')
    expect(t.last().opts.lookBack).toBe(1_799_900_000)
    await t.last().finish('success', { ...good, lookedBack: true })
    expect(lookedBack).toBe(true)
    await t.advance(20 * MIN)
    expect(lookBack()).toBeUndefined()
  })

  it('is over also when there was nothing to look for', async () => {
    let lookedBack = false
    const state = { read: async () => ({ tools: [], lookedBack }), setLookedBack: async () => void (lookedBack = true) }
    t = setup({}, { state })
    await t.start()
    expect(lookBack()).toBeUndefined()
    await t.last().finish('success', good)
    expect(lookedBack).toBe(true)
  })

  it('a mark that cannot be saved is no reason to stop: it is asked for once more', async () => {
    const state = { read: async () => ({ tools: [], lookedBack: false }), setLookedBack: async () => Promise.reject(new Error('EACCES')) }
    t = setup({}, { state, tracked: async () => [unread] })
    await t.start()
    await t.last().finish('success', { ...good, lookedBack: true })
    expect(t.status().state).toBe('idle')
    await t.advance(20 * MIN)
    expect(t.runs).toHaveLength(2)
  })
})

describe('the Jira list has a time of its own', () => {
  it('that of the last check whose list was taken, also when Slack was not read', async () => {
    t = setup({}, { lastJiraSyncAt: 5 })
    expect(t.status()).toMatchObject({ state: 'off', lastJiraSyncAt: 5 })
    await t.start()
    await t.last().finish('success', { slackRead: true, connectors: both })
    expect(t.status().lastJiraSyncAt).toBe(5)
    await t.advance(20 * MIN)
    const run = t.last()
    await run.finish('success', { slackRead: false, connectors: { slack: false, jira: true }, jiraSynced: true })
    expect(t.status()).toMatchObject({ lastJiraSyncAt: run.startedAt })
    expect(t.status().lastCheckAt).toBeLessThan(run.startedAt)
  })
})

describe('what a check is given', () => {
  it('one search by name, the one that sees all, the groups, and the start of its window', async () => {
    t = setup({ watcherTools: ['mcp__claude_ai_Slack__slack_search_public', ...defaultSettings.watcherTools] })
    await t.start()
    const { after, prompt, groups } = t.last().opts
    expect(groups).toEqual(['S0123ABCD'])
    expect(prompt).not.toMatch(/slack_search_public\b(?!_and)/)
    expect(prompt).toContain('Search Slack with mcp__claude_ai_Slack__slack_search_public_and_private.')
    expect(prompt).toContain(`after parameter set to ${after} `.trimEnd())
  })

  it('of several allowed searches the one that Claude Code has shown last: a renamed connector is allowed still, and gone', async () => {
    const PLUGIN = 'mcp__plugin_slack_slack__slack_search_public_and_private'
    const state = { read: async () => ({ tools: [PLUGIN], lookedBack: true }), setLookedBack: async () => undefined }
    t = setup({ watcherTools: [...defaultSettings.watcherTools, PLUGIN] }, { state })
    await t.start()
    expect(t.last().opts.prompt).toContain(`Search Slack with ${PLUGIN}.`)
  })

  it('no sync_jira with the direct Jira connection on, and not a word of it (audit B, minor)', async () => {
    t = setup({}, { jiraApiEnabled: async () => true })
    await t.start()
    const { allowedTools, prompt, systemPrompt } = t.last().opts
    expect(allowedTools).toContain(APP_TOOL('add_to_inbox'))
    expect(allowedTools).not.toContain(APP_TOOL('sync_jira'))
    expect(prompt + systemPrompt).not.toContain(APP_TOOL('sync_jira'))
  })

  const thread = (n: number, over: Partial<TrackedThread> = {}): TrackedThread => ({ channelId: 'C0123ABCD', threadTs: `17000000${n}0.000100`, read: false, ...over })
  const lineOf = (th: TrackedThread): string | undefined => t.last().opts.prompt.split('\n').find((l) => l.startsWith(`${th.channelId}/${th.threadTs}`))

  it('the threads the app has at that moment', async () => {
    let tracked = [thread(1)]
    t = setup({}, { tracked: async () => tracked })
    await t.start()
    expect(lineOf(thread(1))).toContain('read now')
    tracked = [thread(2, { read: true })]
    await t.last().finish('success', { slackRead: true })
    await t.advance(20 * MIN)
    expect(lineOf(thread(1))).toBeUndefined()
    expect(lineOf(thread(2))).toBeDefined()
  })

  it('asks once for a thread that cannot be read, not at every check; the next ones get their turn', async () => {
    const all = [1, 2, 3].flatMap((x) => [0, 1, 2, 3].map((y) => thread(x * 10 + y, { threadTs: `17000000${x}${y}.000100` })))
    t = setup({}, { tracked: async () => all })
    const now = (): TrackedThread[] => all.filter((th) => lineOf(th)?.includes('read now'))
    await t.start()
    expect(now()).toEqual(all.slice(0, 10))
    // This one did not get to Slack: they are asked for again.
    await t.last().finish('success', { slackRead: false })
    await t.advance(20 * MIN)
    expect(now()).toEqual(all.slice(0, 10))
    await t.last().finish('success', { slackRead: true })
    await t.advance(20 * MIN)
    expect(now()).toEqual(all.slice(10))
    expect(all.every((th) => lineOf(th) !== undefined)).toBe(true)
    await t.last().finish('success', { slackRead: true })
    await t.advance(20 * MIN)
    expect(now()).toEqual([])
  })

  it('tickets that cannot be listed are a failed check, not a stalled watcher', async () => {
    t = setup({}, { tracked: async () => Promise.reject(new Error('EACCES: tickets')) })
    await t.start()
    expect(t.status()).toMatchObject({ state: 'error', message: expect.stringContaining('EACCES: tickets') })
    expect(t.pending()).toBe(1)
  })
})

describe('after a restart (M12)', () => {
  it('looks from the last finished check in the log, not the last 24 hours', async () => {
    const lastRun = 1_800_000_000_000 - 5 * 60 * MIN
    t = setup({}, { lastCheckAt: lastRun })
    expect(t.status()).toMatchObject({ state: 'off', lastCheckAt: lastRun })
    await t.start()
    expect(t.last().opts.prompt).toContain(new Date(lastRun).toISOString())
    expect(t.last().opts.prompt).not.toContain('the last 24 hours')
  })
})

describe('a launch that keeps the watcher off says why (I1, Ruling P28)', () => {
  const reason = 'Held off by TD_WATCHER=0'

  it('starts off with the reason, held (the switches are disabled), and Resume shows the same reason instead of doing nothing silently', async () => {
    t = setup({}, { offReason: reason })
    expect(t.status()).toEqual({ state: 'off', message: reason, held: true })
    t.statuses.length = 0
    await t.start()
    expect(t.runs).toHaveLength(0)
    expect(t.statuses).toEqual([{ state: 'off', message: reason, held: true }])
    t.watcher.checkNow()
    await t.flush()
    expect(t.runs).toHaveLength(0)
    t.watcher.stop()
    expect(t.status()).toEqual({ state: 'off', message: reason, held: true })
  })

  it('a normal launch has no such message, and is not held', () => {
    expect(t.status()).toEqual({ state: 'off' })
  })
})

describe('the switch in the settings is looked at before every check', () => {
  it('off there stops a running watcher: nothing is started, the window sees off, and Resume works again', async () => {
    await t.start()
    await t.last().finish('success')
    t.settings.watcherEnabled = false
    await t.advance(20 * MIN)
    expect(t.runs).toHaveLength(1)
    expect(t.statuses.at(-1)).toMatchObject({ state: 'off' })
    expect(t.status()).not.toHaveProperty('nextCheckAt')
    expect(t.pending()).toBe(0)
    expect(t.resumeListeners()).toBe(0)
    t.settings.watcherEnabled = true
    await t.start()
    expect(t.runs).toHaveLength(2)
  })

  it('off there also stops one that is only waiting for the user to come back, and Check now', async () => {
    t.p.online = false
    await t.start()
    expect(t.status().state).toBe('paused')
    t.settings.watcherEnabled = false
    await t.advance(MIN)
    expect(t.status().state).toBe('off')

    t.settings.watcherEnabled = true
    t.p.online = true
    await t.start()
    await t.last().finish('success')
    t.settings.watcherEnabled = false
    t.watcher.checkNow()
    await t.flush()
    expect(t.runs).toHaveLength(1)
    expect(t.status().state).toBe('off')
  })
})
