// When Teams is read. A check of its own beside the watcher's (watcher.ts), with its own window, failures and state: whatever is wrong
// with Teams, Slack and Jira are checked as if it were not there. There is one check at a time. This one takes the room between two of
// the watcher's, and gives way when the watcher begins one all the same.
import { besideChecks } from '@shared/checkModel'
import { clampIdleThreshold, clampTeamsInterval, type Settings } from '@shared/settings'
import type { TeamsStatus } from '@shared/teamsStatus'
import type { Presence } from './presence'
import type { CheckRunner } from './runner'
import type { TeamsRun, TeamsRunner } from './teamsRun'
import type { TeamsState } from './teamsState'
import { createTeamsTries, type TeamsTries } from './teamsTries'
import { TEAMS_WHY } from './teamsWhy'
import type { Watcher, WatcherStatus } from './watcher'
import { DAY_MS } from './checkPrompt'
import { BY_ITSELF_MS, createWindows, NO_TROUBLE, type CheckWindow, type Stretch, type Windows } from './windows'

const MIN = 60_000
/** While something keeps a check waiting, look again this often. That costs nothing. */
const RECHECK_MS = MIN
const MOST_MS = 10 * MIN
/** With less time than this before the next check of Slack none is begun: it would be paid for and stopped. */
const LEAST_MS = 4 * MIN
/** Its end is to be over before that check begins. */
const MARGIN_MS = 15_000
/** Failures in a row until it stops. */
const MAX_FAILURES = 5

export interface TeamsCheckDeps {
  presence: Presence
  settings(): Promise<Settings>
  /** Its Pause is one for Teams too, and its checks go first. */
  watcher: Pick<Watcher, 'status' | 'onStatus'>
  state: TeamsState
  runner: Pick<TeamsRunner, 'run'>
  now(): number
  setTimer(fn: () => void, ms: number): () => void
  onError?(err: unknown): void
}

export interface TeamsCheck {
  /** From now on Teams is read, whenever the settings and the watcher allow it. */
  start(): void
  /** The app quits: a check that runs is killed. */
  stop(): void
  /** The settings were saved. Turned off, a check that runs is stopped at once. */
  settingsSaved(saved: Settings): void
  /** The user's click: a check as soon as there is room for it, also after it had stopped. Does nothing while it is off. */
  checkNow(): void
  /** The watcher begins a check: the one of Teams is stopped, and made again later. Resolves when its process is gone. */
  makeWay(): Promise<void>
  status(): TeamsStatus
  onStatus(cb: (s: TeamsStatus) => void): () => void
}

/** The watcher's runner, whose checks wait until one of Teams is gone. */
export const afterTeams = (runner: Pick<CheckRunner, 'start'>, teams: () => Pick<TeamsCheck, 'makeWay'> | undefined): Pick<CheckRunner, 'start'> => ({
  async start(o) {
    await teams()?.makeWay()
    return runner.start(o)
  }
})

/** How long there will be no check of the watcher's. While it does not say, one may begin at any moment. */
function roomBefore({ state, nextCheckAt, asks, hasNothing }: WatcherStatus, now: number): number {
  if (state === 'stopped' || (state === 'idle' && (asks === true || hasNothing === true))) return Infinity
  return (state === 'idle' || state === 'error') && nextCheckAt !== undefined ? nextCheckAt - now : 0
}

/** "19 Dec, 14:02" */
const MOMENT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
const fromTo = (s: Stretch): string => `from ${MOMENT.format(s.from)} to ${MOMENT.format(s.to)}`
const between = (...all: Stretch[]): string => `Teams messages ${all.map(fromTo).join(', and ')}`
/** So many reasons are said for what was given up, the latest ones. */
const MAX_WHYS = 3

export function createTeamsCheck(d: TeamsCheckDeps): TeamsCheck {
  const listeners = new Set<(s: TeamsStatus) => void>()
  let status: TeamsStatus = { state: 'off' }
  let isStarted = false
  /** Gave up: only the user starts it again. */
  let isHalted = false
  /** From the moment a tick looks until its check has ended: there is never a second one. */
  let inFlight = false
  /** Something happened meanwhile, so it looks once more. */
  let isAgain = false
  /** Bumped when what a tick has read may be old. */
  let generation = 0
  let running: { controller: AbortController; done: Promise<TeamsRun> } | undefined
  /** What was kept, once it is read. */
  let windows: Windows | undefined
  let tries: TeamsTries = createTeamsTries({})
  /** How long before its start the time ends that the last check of today counts for: without this, today would be due again at once, and never the older days. */
  let lag = 0
  let beganAt: number | undefined
  let readAt: number | undefined
  let wasOff = false
  /** The setting, as far as it is known here. Every check asks for it itself. */
  let isOn: boolean | undefined
  /** Due whatever the clock says: a click, days that are still ahead, or a check that has made way. */
  let isDue = false
  let failures = 0
  /** What the last check came to, when that is to be told. */
  let told: string | undefined
  /** What lies too far back to be read, until all the rest is. */
  let tooOld: Stretch | undefined
  let cancelTimer: (() => void) | undefined
  let unsubscribe: Array<() => void> = []

  const save = (part: Parameters<TeamsState['save']>[0]): void => void d.state.save(part).catch((e: unknown) => d.onError?.(e))

  function set(next: TeamsStatus): void {
    if (JSON.stringify(next) === JSON.stringify(status)) return
    status = next
    for (const cb of [...listeners]) {
      try {
        cb(next)
      } catch {
        // A broken listener must not stop the checks.
      }
    }
  }

  function line(): string | undefined {
    const gap = windows?.gap(d.now())
    const missing = tries.missing()
    const whys = [...new Set(missing.flatMap((m) => m.whys))].map((why) => TEAMS_WHY[why]).filter((words) => words !== told)
    const givenUp = missing.length > 0 && `${between(...missing)} could not all be read${whys.length > 0 ? `: ${whys.slice(-MAX_WHYS).join('; ')}` : ''}`
    const parts = [told, givenUp || undefined, gap && `${between({ from: gap.from, to: gap.to ?? d.now() })} could not all be read`, tooOld && `${between(tooOld)} were not read: a check goes back three days at most`]
    return parts.filter((p) => p !== undefined).join('. ') || undefined
  }

  function show(state: 'idle' | 'checking' | 'stopped', nextCheckAt?: number): void {
    const message = line()
    set({ state, ...(message !== undefined && { message }), ...(readAt !== undefined && { lastReadAt: readAt }), ...(nextCheckAt !== undefined && { nextCheckAt }) })
  }

  function unschedule(): void {
    cancelTimer?.()
    cancelTimer = undefined
  }

  /** There is at most one timer: the next look. */
  function lookIn(ms: number): void {
    unschedule()
    cancelTimer = d.setTimer(() => {
      cancelTimer = undefined
      void tick()
    }, ms)
  }

  async function tick(): Promise<void> {
    if (!isStarted) return
    if (inFlight) return void (isAgain = true)
    inFlight = true
    isAgain = false
    try {
      await look()
    } catch (e) {
      // Settings that cannot be read allow nothing. Nobody waits for them who had Teams turned off, or while the watcher is off, which
      // says so when that changes.
      d.onError?.(e)
      if (isOn !== false && d.watcher.status().state !== 'off') lookIn(RECHECK_MS)
    } finally {
      inFlight = false
      if (isAgain) void tick()
    }
  }

  async function recall(): Promise<Windows> {
    const kept = await d.state.read()
    ;[beganAt, readAt, wasOff] = [kept.beganAt, kept.readAt, kept.wasOff === true]
    tries = createTeamsTries(kept)
    return createWindows(kept.start, BY_ITSELF_MS, kept.ahead, kept.trouble ?? NO_TROUBLE)
  }

  /** How long until the next check is due, by the clock on the wall, which can also be set back. */
  function untilDue(now: number, intervalMs: number): number {
    if (isDue || beganAt === undefined) return 0
    beganAt = Math.min(beganAt, now)
    return Math.max(0, beganAt + intervalMs - now)
  }

  async function look(): Promise<void> {
    const mine = generation
    const settings = await d.settings()
    windows ??= await recall()
    // Saved while they were read: these may be the old ones. It looks again then.
    if (mine !== generation || !isStarted) return
    isOn = settings.teamsEnabled
    // Who never had a check of Teams has nothing to remember, and gets no file for it.
    if (!isOn && !wasOff && beganAt !== undefined) {
      wasOff = true
      tries.forget()
      save({ wasOff, ...tries.kept() })
    }
    if (!isOn || d.watcher.status().state === 'off') {
      unschedule()
      ;[told, tooOld] = [undefined, undefined]
      return set({ state: 'off' })
    }
    if (isHalted) return
    const now = d.now()
    const intervalMs = clampTeamsInterval(settings.teamsIntervalMin) * MIN
    const wait = untilDue(now, intervalMs)
    if (wait > 0) {
      show('idle', now + wait)
      return lookIn(wait)
    }
    const isHere = d.presence.isOnline() && d.presence.idleState(clampIdleThreshold(settings.idleThresholdMin) * 60) === 'active'
    const room = roomBefore(d.watcher.status(), now)
    if (!isHere || room < LEAST_MS) {
      show('idle')
      return lookIn(RECHECK_MS)
    }
    // Nothing has waited since the last question to the watcher, and none may: from here on it has to ask for the way.
    const window = nextWindow(windows, now, intervalMs)
    const controller = new AbortController()
    const model = besideChecks(settings.watcherModel)
    const done = d.runner.run(
      {
        since: window.since,
        ...(window.until !== undefined && { until: window.until }),
        timeoutMs: Math.min(MOST_MS, room - MARGIN_MS),
        ...(model !== undefined && { model })
      },
      controller.signal
    )
    running = { controller, done }
    ;[beganAt, isDue, wasOff] = [now, false, false]
    save({ beganAt, wasOff })
    unschedule()
    show('checking')
    const run = await done.finally(() => (running = undefined))
    conclude(run, windows, window, intervalMs)
  }

  function nextWindow(w: Windows, now: number, intervalMs: number): CheckWindow {
    w.setNow(now)
    tries.setNow(now)
    // Of the time when Teams was not to be read nothing is made up for but the last day.
    if (wasOff && (w.start() ?? now) < now - DAY_MS) w.restart(now - DAY_MS)
    const window = w.next(now, intervalMs + lag)
    const cut = w.leftOut()
    if (cut.length > 0) tooOld = { from: Math.min(...cut.map((s) => s.from)), to: Math.max(...cut.map((s) => s.to)) }
    return window
  }

  function conclude(run: TeamsRun, w: Windows, window: CheckWindow, intervalMs: number): void {
    // Stopped by the app: nothing of it counts, and nothing is wrong. After making way it is due already.
    if (run.outcome === 'cancelled') return void (isAgain = true)
    isDue = false
    told = run.message
    if (run.outcome === 'unguarded') return halt()
    /** Its time was read up to there, and what is older comes at once. */
    const count = (upTo: number): void => {
      if (window.until !== undefined) w.counted({ ...window, until: upTo }, run.startedAt)
      else {
        lag = run.startedAt - upTo
        w.counted(window, upTo)
      }
      isDue = w.isBehind(d.now(), intervalMs + lag)
    }
    if (run.outcome === 'read') {
      count(window.until ?? run.startedAt)
      tries.read(window, run.startedAt)
      readAt = run.startedAt
      failures = 0
      if (!isDue && w.gap(d.now()) === undefined) tooOld = undefined
    } else if (run.outcome === 'too-much' && w.ranOut(window, run.startedAt)) {
      // At once: the window forgets after an hour that the newest day was too much (windows.ts), and would ask for all of it again.
      isDue = true
      // Half a failure: from a day to an hour it takes five, and each is paid for.
      failures += 0.5
      told = `${run.message}. The next check reads less at once`
    } else if (run.outcome === 'part') {
      failures = 0
      const upTo = tries.partly(window, run.startedAt, run.why)
      if (upTo === undefined) w.missed(window, run.startedAt)
      else count(upTo)
    } else if (run.outcome !== 'not-there') {
      w.missed(window, run.startedAt)
      failures++
    }
    const start = w.start()
    save({ ahead: w.readAhead(), trouble: w.trouble(), ...tries.kept(), ...(start !== undefined && { start }), ...(readAt !== undefined && { readAt }) })
    if (failures >= MAX_FAILURES) {
      told = `Teams is not read any more after repeated failures: ${run.message}`
      return halt()
    }
    isAgain = true
  }

  function halt(): void {
    isHalted = true
    unschedule()
    show('stopped')
  }

  function goOn(): void {
    isHalted = false
    failures = 0
    windows?.tryAgain()
  }

  return {
    start() {
      if (isStarted) return
      isStarted = true
      unsubscribe = [
        // Back from sleep or the lock screen: the timer stood still.
        d.presence.onResume(() => void tick()),
        d.watcher.onStatus(({ state }) => {
          if (state === 'off') running?.controller.abort()
          void tick()
        })
      ]
      void tick()
    },

    stop() {
      isStarted = false
      generation++
      unschedule()
      unsubscribe.forEach((off) => off())
      running?.controller.abort()
      set({ state: 'off' })
    },

    settingsSaved(saved) {
      generation++
      if (isOn !== undefined && saved.teamsEnabled !== isOn) goOn()
      isOn = saved.teamsEnabled
      if (!isOn) running?.controller.abort()
      void tick()
    },

    checkNow() {
      if (status.state === 'off') return
      goOn()
      if (!running) isDue = true
      void tick()
    },

    async makeWay() {
      if (!running) return
      const { controller, done } = running
      isDue = true
      controller.abort()
      // However it ends: nothing of Teams may keep a check of Slack from running.
      await done.catch(() => undefined)
    },

    status: () => status,

    onStatus(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    }
  }
}
