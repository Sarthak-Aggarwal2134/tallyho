// The real watcher over some days: a clock that runs, a computer that sleeps, locks and is quit, and a Claude Code whose checks take
// their time. What the app saves is all that outlasts a quit. Shared by the tests of when a check runs and of the older days.
import type { WatcherRun, WatcherStatus } from '@shared/ipc'
import { defaultSettings, type Settings, type SlackScope } from '@shared/settings'
import { createOlderDays, type KeptOlder } from '../../src/main/watcher/olderDays'
import { movesWindow, type CheckOptions, type CheckRun } from '../../src/main/watcher/runner'
import { createWatcher, type TrackedThread, type Watcher } from '../../src/main/watcher/watcher'

export const MIN = 60_000
export const HOUR = 60 * MIN
export const DAY = 24 * HOUR
export const NOW = 1_800_000_000_000

export interface Check {
  at: number
  /** The window that its prompt names, without the two minutes that it starts early. */
  since: number
  until: number
  opts: CheckOptions
  outcome?: WatcherRun['outcome']
  /** It read Slack, and the app has heard of it. */
  isRead?: boolean
}

export interface WorldOptions {
  /** When Slack was last read, before now. Undefined: never. */
  away?: number
  /** When the last check began, before now; as long ago as `away` by default. */
  began?: number
  takes?: number | ((c: Check) => number)
  /** What comes of a check. It may put its reports in before. */
  ends?(c: Check): Partial<WatcherRun> | Promise<Partial<WatcherRun>>
  tracked?(): TrackedThread[]
  /** The user's answer: what a check may read of Slack. `null` for one who was not asked yet. */
  scope?: SlackScope | null
  /** What the last check of before could read, as its state file says. */
  readWith?: SlackScope
  /** The tools that Claude Code has shown so far. */
  known?: string[]
  /** The one look back at the user's own direct messages is done. True unless a test says otherwise. */
  lookedBack?: boolean
  /** How long it takes until the process of a check is there. */
  spawns?: number
}

const READ: Partial<WatcherRun> = { outcome: 'success', slackRead: true, connectors: { slack: true, jira: true } }

export function createWorld(o: WorldOptions = {}) {
  let now = NOW
  let timers: Array<{ fn(): void | Promise<void>; at: number; app: number }> = []
  let wakes: Array<{ cb(): void; app: number }> = []
  /** Counts the starts of the app: what an earlier one left behind does nothing more. */
  let app = 0
  const checks: Check[] = []
  const notices: number[] = []
  const settings: Settings = { ...defaultSettings, watcherEnabled: true, ...(o.scope !== null && { slackScope: o.scope ?? 'all' }) }
  const user = { online: true, state: 'active' as 'active' | 'idle' | 'locked', /** settings.json */ isUnreadable: false, hasJiraToken: false }
  // What is in the files: numbers and lists only, as JSON has them.
  const saved: { logged?: number; began?: number; older?: string; scope?: SlackScope } = {
    ...(o.readWith && { scope: o.readWith }),
    ...(o.away !== undefined && { logged: NOW - o.away, began: NOW - (o.began ?? o.away) })
  }
  /** The next read of the settings takes this long, and gives what was there when it began. */
  let held: { old: Settings; until: Promise<void> } | undefined
  let watcher: Watcher
  let status: WatcherStatus = { state: 'off' }

  const flush = async (): Promise<void> => {
    for (let i = 0; i < 40; i++) await Promise.resolve()
  }
  const later = (fn: () => void | Promise<void>, ms: number): (() => void) => {
    const t = { fn, at: now + ms, app }
    timers.push(t)
    return () => void (timers = timers.filter((x) => x !== t))
  }

  async function begin(opts: CheckOptions): Promise<CheckRun> {
    if (o.spawns !== undefined) await new Promise<void>((r) => void later(r, o.spawns!))
    const end = /before parameter: in a\) and b\) to (\d+)/.exec(opts.prompt)?.[1]
    const isFirst = opts.prompt.includes('(the last 24 hours)')
    const check: Check = { at: now, since: (opts.after + (isFirst ? 0 : 120)) * 1000, until: end === undefined ? now : Number(end) * 1000, opts }
    checks.push(check)
    const id = `run-${checks.length}`
    let settle: (r: WatcherRun) => void = () => undefined
    const done = new Promise<WatcherRun>((r) => (settle = r))
    const finish = (r: Partial<WatcherRun>): void => {
      if (check.outcome !== undefined) return
      const run: WatcherRun = { id, startedAt: check.at, durationMs: now - check.at, outcome: 'success', tools: [], slackItems: 0, jiraTickets: 0, ...r }
      check.outcome = run.outcome
      check.isRead = movesWindow(run)
      settle(run)
    }
    later(async () => finish({ ...READ, ...(await o.ends?.(check)) }), typeof o.takes === 'function' ? o.takes(check) : (o.takes ?? 3 * MIN))
    return { id, startedAt: check.at, done, cancel: () => finish({ outcome: 'cancelled' }) }
  }

  /** The app starts. With the switch on, the watcher does too. */
  async function launch(): Promise<void> {
    const mine = ++app
    const older = createOlderDays({
      ...(saved.older !== undefined && { kept: JSON.parse(saved.older) as KeptOlder }),
      save: (kept) => void (mine === app && (saved.older = JSON.stringify(kept)))
    })
    watcher = createWatcher({
      presence: {
        isOnline: () => user.online,
        idleState: () => user.state,
        onResume: (cb) => {
          const w = { cb, app }
          wakes.push(w)
          return () => void (wakes = wakes.filter((x) => x !== w))
        }
      },
      settings: async () => {
        if (user.isUnreadable) throw new Error('settings.json could not be read')
        if (held) {
          const { old, until } = held
          held = undefined
          await until
          return old
        }
        return { ...settings }
      },
      jiraApiEnabled: async () => user.hasJiraToken,
      tracked: async () => o.tracked?.() ?? [],
      state: {
        read: async () => ({ tools: o.known ?? [], lookedBack: o.lookedBack ?? true, ...(saved.scope && { scope: saved.scope }) }),
        setLookedBack: async () => undefined,
        setScope: async (scope) => void (mine === app && (saved.scope = scope))
      },
      now: () => now,
      setTimer: later,
      runner: { start: begin },
      older,
      began: (at) => void (mine === app && (saved.began = at)),
      record: (r) => {
        if (mine === app && movesWindow(r)) saved.logged = r.readUpTo ?? r.startedAt
      },
      ...(settings.slackScope && { slackScope: settings.slackScope }),
      ...(saved.logged !== undefined && { lastCheckAt: saved.logged }),
      ...(saved.began !== undefined && { lastBeganAt: saved.began })
    })
    const hear = (s: WatcherStatus): void => {
      if (mine !== app) return
      status = s
      // As the window does: it shows the notice, and says so.
      if (s.older?.isNew) {
        notices.push(s.older.days)
        watcher.olderDays('told')
      }
    }
    hear(watcher.status())
    watcher.onStatus(hear)
    if (settings.watcherEnabled) watcher.start({ atLaunch: true })
    await flush()
  }

  /** Runs whatever falls due in the next `ms`, in its order. */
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

  return {
    checks,
    notices,
    settings,
    user,
    saved,
    pass,
    launch,
    flush,
    now: () => now,
    status: () => status,
    watcher: () => watcher,
    /** The app is gone, in the middle of whatever it did: nothing more reaches its files. */
    quit(): void {
      app++
      status = { state: 'off' }
    },
    /** The computer wakes up, or the screen is unlocked. */
    async wake(): Promise<void> {
      for (const w of wakes.filter((x) => x.app === app)) w.cb()
      await flush()
    },
    /** Asleep: the clock goes on, and the timers do not. */
    async sleep(ms: number): Promise<void> {
      this.setClock(ms)
      await this.wake()
    },
    /** The clock is set, and nothing else happens. */
    setClock(ms: number): void {
      now += ms
      for (const t of timers) t.at += ms
    },
    holdSettings: (old: Settings, until: Promise<void>): void => void (held = { old, until }),
    /** What the window does with an answer to the question, and Settings with a change of it. */
    async allow(scope: SlackScope): Promise<void> {
      settings.slackScope = scope
      watcher.settingsSaved({ ...settings })
      await flush()
    },
    async answer(what: 'read' | 'leave'): Promise<void> {
      watcher.olderDays(what)
      await flush()
    },
    /** The checks as "since to until", in days before the start of this world. */
    windows: (from = 0): string[] => {
      const days = (ms: number): string => String(Math.round(((NOW - ms) / DAY) * 100) / 100)
      return checks.slice(from).map((c) => `${days(c.since)} to ${days(c.until)}`)
    },
    /** Between the starts of one check and the next, in minutes. */
    gaps: (): number[] => checks.slice(1).map((c, i) => Math.round((c.at - checks[i]!.at) / MIN))
  }
}

export type WatcherWorld = ReturnType<typeof createWorld>
