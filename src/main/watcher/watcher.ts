// The Watcher: checks Slack and Jira through the user's own connectors while the user is online and active.
// Each check is one headless `claude -p` run (R21): nothing is ever typed into Claude Code, so nothing can answer a dialog.
import { randomUUID } from 'node:crypto'
import { ofChecks } from '@shared/checkModel'
import { NO_COURIER } from '@shared/checkWays'
import type { OlderAnswer, WatcherRun, WatcherStatus } from '@shared/ipc'
import { clampIdleThreshold, clampInterval, isGroupId, type Settings, type SlackScope } from '@shared/settings'
import { allowsLess, hasNoPublicSearch, isJiraSearch, toolsFor } from '@shared/watcherTools'
import { APP_TOOL, watcherSystemPrompt } from '../claude/prompts'
import { checkPrompt, DAY_MS, entryOf, jiraPrompt, lookBackFrom, ownUntil, readOnce, searchAfter, toReadNow, withSiteLookup, type TrackedThread } from './checkPrompt'
import type { JiraRequest } from './courierPrompt'
import type { OlderDays } from './olderDays'
import type { Presence } from './presence'
import { deniedNote, movesWindow, WatcherUnsupportedError, type CheckOptions, type CheckRun, type CheckRunner } from './runner'
import type { WatcherState } from './watcherState'
import { isOwnSearch, threadToolFor } from './slackCourier'
import type { GroupDesk } from './slackGroupFinds'
import { BY_ITSELF_MS, createWindows, MAX_UNANSWERED, type CheckWindow, type Windows } from './windows'

export { checkPrompt, withSiteLookup, type TrackedThread }
export type { WatcherStatus }
export type { Presence }

const MIN = 60_000
/** While paused, look again this often. */
const RECHECK_MS = MIN
/** Waits after the 1st, 2nd, 3rd... failure in a row. */
const BACKOFF_MS = [1, 2, 4, 8, 10].map((m) => m * MIN)
const waitAfter = (failures: number): number => BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1] ?? MIN
/** Failures in a row (denials aside) before the watcher stops. */
const MAX_FAILURES = 5
/** Connector checks that fail and retry before the watcher stops for setup. */
const SETUP_RETRIES = 2
const MESSAGE_MAX = 300
/** How often a check asks for the Jira list by itself. */
const JIRA_EVERY_MS = 60 * MIN
/** Denied runs in a row before the watcher stops and sends the user to Settings → Watcher tools. */
const MAX_DENIED = 3
/** It names the tools, and never invites the user to allow one that writes (a message may have asked for it). */
const deniedStopped = (tools: string[]): string =>
  `Watcher stopped: Claude Code kept denying ${tools.join(', ') || 'tools'}. Only add tools that read; never tools that send, post, edit or delete.`
export const NO_CONNECTOR = "Watcher can't see a Slack/Jira connector in your Claude Code"
const NO_JIRA_CONNECTOR = "Watcher can't see a Jira connector in your Claude Code"
export const WAITS_FOR_ANSWER = 'Waiting for your answer: may the checks read your Slack?'
export const NO_PUBLIC_SEARCH =
  'You allow only public channels, and your Slack connector has no search that is known to see nothing else. So nothing is checked. Settings → Watcher has your answer'
const NOTHING_TO_CHECK = {
  token: 'Nothing to check: you do not want Slack read, and Jira is read with your API token',
  noSearch: "Nothing to check: you do not want Slack read, and no Jira search is among the watcher's tools"
}

export interface WatcherDeps {
  presence: Presence
  settings(): Promise<Settings>
  jiraApiEnabled(): Promise<boolean>
  /** The threads that the open Slack tickets are about (trackedThreads), as they are at that moment. */
  tracked(): Promise<TrackedThread[]>
  /** Whether the one look back at the user's own direct messages is done, across restarts. */
  state: Pick<WatcherState, 'read' | 'setLookedBack'> & Partial<Pick<WatcherState, 'setScope' | 'haveReread'>>
  now(): number
  setTimer(fn: () => void, ms: number): () => void
  runner: Pick<CheckRunner, 'start'>
  /** Each run, once when it starts and again when it ends (same id). */
  record(run: WatcherRun): void
  /** Set when this launch keeps the watcher off (see launchGates): start() then only shows this reason, held. */
  offReason?: string
  /** Where the last check that read Slack before this launch stopped (from the run log): the first one looks from there (M12). */
  lastCheckAt?: number
  /** Start of the last check before this launch whose Jira list was taken. */
  lastJiraSyncAt?: number
  /** When the last check before this launch began, whatever came of it: a launch makes none before the next one is due. */
  lastBeganAt?: number
  /** Whose answers the app could not read twice in the last day (from the run log). */
  copies?(now: number): Array<'slack' | 'jira'>
  /** Saves when a check began. */
  began?(startedAt: number): void
  /** The days that it does not read by itself. */
  older: OlderDays
  /** What a check does beside its own work for the user's Slack groups. */
  groups?: Pick<GroupDesk, 'forCheck'>
  /** The user's answer as the settings had it at the launch. */
  slackScope?: SlackScope
}

export interface Watcher {
  /** Starts checking, at once: the user's click. `atLaunch`: when the next check is due. Does nothing while already on. */
  start(o?: { atLaunch: boolean }): void
  /** Turns it off (Pause, quit) and kills a running check. */
  stop(): void
  /** Checks now, unless a check is running or the watcher is off or stopped. */
  checkNow(): void
  /**
   * The settings were saved: the interval may be another one, and so may be the time of the next check. A check that may read more of
   * Slack than the user allows now is stopped at once.
   */
  settingsSaved(saved: Settings): void
  /** What the user wants with the older days. Asking for them checks at once, and does nothing while the watcher is off or stopped. */
  olderDays(answer: OlderAnswer): void
  status(): WatcherStatus
  onStatus(cb: (s: WatcherStatus) => void): () => void
}

const fmtWait = (ms: number): string => (ms >= 2 * MIN ? `${Math.round(ms / MIN)} min` : `${Math.round(ms / 1000)} s`)
/** "19 Dec, 14:02" */
const MOMENT = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })

/** "19 Dec" */
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' })

/** Some sentences as one text; without a full stop at its end only when the last one has none. */
const joined = (sentences: Array<string | undefined>): string | undefined => {
  const all = sentences.filter((s) => s !== undefined && s !== '')
  return all.length === 0 ? undefined : all.map((s, i) => (i === all.length - 1 ? s : s!.replace(/\.+$/, ''))).join('. ')
}

/** Slack's connector was not there yet when the check began, and no search ran after all. That is slow, not disconnected. */
const slackWasLoading = (run: WatcherRun): boolean => run.slackRead !== true && run.connectors?.loading?.includes('slack') === true

/** Why a check without a Slack connector had none, as far as its init line says. */
function missingWhy({ signedOut, notAllowed, notAllowedThread, publicOnly }: NonNullable<WatcherRun['connectors']>): string | undefined {
  if (signedOut?.includes('slack')) return 'Slack is signed out in Claude Code'
  if (publicOnly !== undefined) return `${publicOnly} sees public channels only, and no direct messages. Add a search that sees them in Settings → Watcher tools`
  if (notAllowed === undefined) return undefined
  if (notAllowedThread === undefined) return deniedNote(notAllowed, 'has').replace(/\.$/, '')
  return `Claude Code has ${notAllowed} and ${notAllowedThread}, which aren't in the watcher's allowed tools. If they only read, you can add them in Settings → Watcher tools`
}

/**
 * What a finished check says when it did not read Slack: why, and what will be read when. `since`: the start of its window.
 * Without one the window is always the last 24 hours, so no more is promised.
 */
function unreadMessage(run: WatcherRun, since: number | null, retrying: boolean): string {
  const messages = `${since === null ? 'The last 24 hours' : `Messages since ${MOMENT.format(since)}`} will be read`
  if (slackWasLoading(run)) return `Slack was still loading in Claude Code. ${retrying ? `Trying again in ${fmtWait(MIN)}` : `${messages} at the next check`}`
  if (run.connectors?.slack === false && run.slackRead !== true) {
    const why = missingWhy(run.connectors)
    if (why === undefined) return `Slack is not connected in Claude Code. ${messages} when it is back`
    return `${why}. ${messages} ${run.connectors.signedOut?.includes('slack') ? 'when you have signed in again' : 'then'}`
  }
  if (run.slackError !== undefined) return `A Slack search failed: ${run.slackError.replace(/\.+$/, '')}. ${messages} again at the next check`
  return `This check did not read all of Slack. ${messages} again at the next one`
}

export function createWatcher(d: WatcherDeps): Watcher {
  const listeners = new Set<(s: WatcherStatus) => void>()
  const offStatus: WatcherStatus = d.offReason === undefined ? { state: 'off' } : { state: 'off', message: d.offReason, held: true }
  /** What `set` was given last. */
  let given: WatcherStatus = offStatus
  let status: WatcherStatus = offStatus
  /** Between start() and stop(). */
  let enabled = false
  /** Gave up after repeated failures, or Claude Code is too old: only Resume starts again. */
  let halted = false
  /** From the moment a tick decides to look until its run has ended: there is never a second one. */
  let inFlight = false
  let current: CheckRun | null = null
  const { older } = d
  /** What each check reads. Only one that read Slack moves the start of the window (audit B1). */
  const windows = createWindows(older.windowStart(d.lastCheckAt, d.now()), BY_ITSELF_MS, older.ahead(d.now()), older.windowTrouble())
  /** The older days are beside the window: whose day a check has read. */
  const ownerOf = (w: CheckWindow): Pick<Windows, 'counted' | 'ranOut' | 'missed' | 'trouble'> => (w.kind === 'older' ? older : windows)
  /** Start of the last check that read Slack: later than the window's while the watcher catches up after a long absence. */
  let lastCheckAt: number | undefined = d.lastCheckAt
  let lastJiraSyncAt: number | undefined = d.lastJiraSyncAt
  /** A log row has told of the cut of the window: once, though with a day in the way the cut moves on. */
  let isCutTold = false
  /** When a check of this start of the app last brought the Jira list, and whether the user has asked for one since. */
  let lastJiraAsked: number | undefined
  let asksJira = false
  /** The next check is the user's own click. */
  let isAsked = false
  let nextCheckAt: number | undefined
  /**
   * When the next check is due: at `at`, and never further away than `within`, for the clock may be set back. With an `interval` it
   * was worked out with that one, and moves when the settings have another. No tick checks before it; a click sets it to now.
   */
  let due: { at: number; within: number; interval?: number } = { at: 0, within: 0 }
  /** Failed checks in a row, of any kind: sets the wait. */
  let streak = 0
  /** Failed checks in a row that were not denials: reaching MAX_FAILURES stops the watcher. */
  let failures = 0
  /** Denied checks in a row: reaching MAX_DENIED stops the watcher. */
  let deniedRuns = 0
  /** Set once a check since start() showed a Slack or Jira connector in Claude Code (the first-run check, I6). */
  let connectorsSeen = false
  /** Checks in a row that saw no connector. */
  let setupMisses = 0
  /** A check that found Slack still loading was tried again already: once, until a check finds it loaded. */
  let loadingRetried = false
  /** Threads that a check was asked to read. One that cannot be read is not asked for again: each time would cost a call. */
  const askedToRead = new Set<string>()
  let cancelTimer: (() => void) | undefined
  let offResume: (() => void) | undefined
  /** Bumped by start and stop, so a run begun before a Pause changes nothing after it. */
  let generation = 0
  /** What the user lets a check read of Slack, as far as it is known here. Every check asks the settings itself. */
  let answer: SlackScope | undefined = d.slackScope
  /** What the check that runs, or is about to, may read; until it has ended. */
  let running: SlackScope | undefined
  /** The user allows less than that now. */
  let isNarrowed = false
  /** The settings were saved while a check ran, or was about to. */
  let isSaved = false
  /** What the last check that read Slack could see of it, or `off` since the user did not want it read. Before one: see the state. */
  let readWith: SlackScope | undefined
  /** The window goes back for what a check could not see before: once, however many checks it takes. */
  let widened: SlackScope | undefined
  /** Where the window went back to, as Slack is connected as somebody else: once, until the state has another such time. */
  let wentBackTo: number | undefined
  /** Set by a click: a connector that had no search for public channels alone may have one now. */
  let looksAgain = false

  /** The messages that are left out while the old days are set aside, whatever the last check did. */
  function gapNote(): string | undefined {
    const gap = windows.gap(d.now())
    if (!gap) return undefined
    const until = gap.to === undefined ? 'on' : `to ${MOMENT.format(gap.to)}`
    return `Messages from ${MOMENT.format(gap.from)} ${until} could not all be read${gap.isTodayRead ? ", but today's are" : ''}. Pause and resume the watcher to try again`
  }
  /** The same of the older days. */
  function olderGapNote(): string | undefined {
    const gap = older.gap(d.now())
    return gap && `Messages from ${MOMENT.format(gap.from)} to ${MOMENT.format(gap.to)} could not all be read. "Read them" in the Watcher panel tries again`
  }
  /** And those from too long ago, until it has caught up. */
  function cutNote(): string | undefined {
    const before = windows.notReadBefore()
    return before === undefined ? undefined : `Messages from before ${DATE.format(before)} were not read`
  }

  function set(next: WatcherStatus): void {
    given = next
    const out: WatcherStatus = { ...next }
    if (out.state === 'idle' || out.state === 'checking' || out.state === 'error') {
      // One answer: what kept the last check from reading comes before what is left out since long.
      const gap = out.state === 'error' || out.unread !== undefined ? undefined : joined([gapNote(), olderGapNote()])
      const message = joined([out.message, gap, cutNote()])
      if (message !== undefined) out.message = message
      if (out.state === 'idle' && gap !== undefined) out.unread = gap
    }
    const copies = out.state === 'off' ? [] : (d.copies?.(d.now()) ?? [])
    if (copies.length > 0) out.copies = copies
    if (lastCheckAt !== undefined) out.lastCheckAt = lastCheckAt
    if (lastJiraSyncAt !== undefined) out.lastJiraSyncAt = lastJiraSyncAt
    if (nextCheckAt !== undefined && (out.state === 'idle' || out.state === 'error')) out.nextCheckAt = nextCheckAt
    const olderDays = answer === undefined || answer === 'off' ? undefined : older.status(d.now())
    if (olderDays) out.older = olderDays
    status = out
    for (const cb of [...listeners]) {
      try {
        cb(out)
      } catch {
        // a broken listener must not stop the watcher
      }
    }
  }

  /** There is at most one timer: the next tick. */
  function schedule(ms: number): void {
    cancelTimer?.()
    cancelTimer = d.setTimer(() => {
      cancelTimer = undefined
      // That time has passed, whatever the clock says.
      due.within = 0
      void tick()
    }, ms)
  }

  const dueIn = (ms: number): void => void (due = { at: d.now() + ms, within: ms })
  /** One interval after a check began, by the interval that is in the settings then. */
  const dueAfter = (startedAt: number): void => void (due = { at: startedAt, within: 0, interval: 0 })
  /** How long that is from now, by the clock on the wall: no timer runs while the computer sleeps. */
  function untilDue(intervalMs: number): number {
    const longer = due.interval === undefined ? 0 : intervalMs - due.interval
    const within = Math.max(0, due.within + longer)
    // One that has passed stays as it was: moved to now, a longer interval would put off a check that is due already.
    due = { at: Math.min(due.at + longer, d.now() + within), within, ...(due.interval !== undefined && { interval: intervalMs }) }
    return Math.max(0, due.at - d.now())
  }

  /** Until today is to be read again, which no wait for an older day goes past. */
  const untilToday = (intervalMs: number): number => Math.min(Math.max(0, windows.todayDueAt(intervalMs) - d.now()), intervalMs)

  function unschedule(): void {
    cancelTimer?.()
    cancelTimer = undefined
  }

  /** The next check is not due yet: nothing changes but the time when it is. */
  function waitFor(ms: number): void {
    nextCheckAt = d.now() + ms
    if (status.state === 'paused') set({ state: 'idle' })
    else if (status.nextCheckAt !== nextCheckAt) set(given)
    schedule(ms)
  }

  function pause(reason: 'offline' | 'locked' | 'idle'): void {
    nextCheckAt = undefined
    set({ state: 'paused', pausedReason: reason })
    schedule(RECHECK_MS)
  }

  function halt(message: string, errorKind: 'stopped' | 'update' | 'denied' | 'setup'): void {
    halted = true
    unschedule()
    nextCheckAt = undefined
    set({ state: 'stopped', message, errorKind })
  }

  function fail(error: string, kind: 'api' | 'timeout' | 'denied', intervalMs: number = MIN, denied: string[] = []): void {
    if (kind === 'denied') {
      // A setting to fix, not a crash: try again at the normal interval, and stop after a few in a row.
      deniedRuns++
      if (deniedRuns >= MAX_DENIED) return halt(deniedStopped(denied), 'denied')
      dueIn(intervalMs)
      nextCheckAt = due.at
      set({ state: 'error', errorKind: 'denied', message: error })
      return schedule(intervalMs)
    }
    deniedRuns = 0
    streak++
    failures++
    const reason = error.trim().replace(/\.+$/, '') || 'The check failed'
    if (failures >= MAX_FAILURES) return halt(`Watcher stopped after repeated failures: ${reason}`.slice(0, MESSAGE_MAX), 'stopped')
    tryAgainIn(waitAfter(streak), reason, kind)
  }

  function tryAgainIn(wait: number, error: string, kind: 'api' | 'timeout'): void {
    dueIn(wait)
    nextCheckAt = due.at
    set({ state: 'error', errorKind: kind, message: `${error.trim().replace(/\.+$/, '').slice(0, MESSAGE_MAX)}. Trying again ${wait < 1000 ? 'now' : `in ${fmtWait(wait)}`}.` })
    schedule(wait)
  }

  /**
   * A day or a part of one that lies behind was not read. That is no failure of the watcher, which goes on reading today and never
   * waits past that; and after a few old days in a row it leaves them alone, since each try is paid for.
   */
  function missOldPart(window: CheckWindow, error: string, kind: 'api' | 'timeout', intervalMs: number): void {
    const misses = ownerOf(window).missed(window, d.now())
    const wait = untilToday(intervalMs)
    const gap = window.kind === 'older' ? olderGapNote() : gapNote()
    if (gap === undefined) return tryAgainIn(Math.min(waitAfter(Math.max(1, misses)), wait), error, kind)
    dueIn(wait)
    nextCheckAt = due.at
    set({ state: 'error', errorKind: kind, message: joined([error.slice(0, MESSAGE_MAX), gap])! })
    schedule(wait)
  }

  async function tick(): Promise<void> {
    if (!enabled || halted || inFlight) return
    inFlight = true
    const gen = generation
    try {
      // Whatever came of a check: what the window knows of its days outlasts the app.
      await look(gen).finally(() => older.keep(windows))
    } catch (e) {
      if (gen === generation) {
        // Settings or the Jira switch could not be read: a failed check, so the watcher backs off instead of stalling. Before one
        // is due it is nothing yet.
        const wait = untilDue(due.interval ?? 0)
        if (wait > 0) waitFor(wait)
        else fail(e instanceof Error ? e.message : String(e), 'api')
      }
    } finally {
      inFlight = false
      running = undefined
      // A Resume that came while the old run was still ending gets its check now; and what was saved meanwhile counts.
      const isStale = gen !== generation || isSaved
      isSaved = false
      if (isStale) void tick()
    }
  }

  async function look(gen: number): Promise<void> {
    const settings = await d.settings()
    // Saved while they were read: these may be the old ones, with an answer that allowed more.
    if (gen !== generation || isSaved) return
    // Turned off outside the switch: by hand in settings.json, or because the file was damaged and can no longer say that
    // the watcher may run. The switch itself saves before it starts, so a start never meets an old "off" here.
    if (!settings.watcherEnabled) return stop()
    // Every check comes through here, whoever or whatever asked for it: without the user's answer there is none.
    const scope = settings.slackScope
    answer = scope
    if (scope === undefined) return waitForAnswer(gen)
    running = scope
    isNarrowed = false
    let intervalMs = clampInterval(settings.watcherIntervalMin) * MIN
    if (scope === 'off') {
      if (readWith !== 'off') await readsWith('off', (await d.state.read()).scope)
      const nothing = await whyNothing(settings)
      if (gen !== generation) return
      if (nothing !== undefined) {
        nextCheckAt = undefined
        set({ state: 'idle', hasNothing: true, message: nothing })
        // A token can be removed without the settings being saved, so it looks again. That costs nothing.
        return schedule(intervalMs)
      }
      // The list alone is brought as often as with Slack: once an hour, but for a click.
      intervalMs = Math.max(intervalMs, JIRA_EVERY_MS)
    }
    // There was nothing to check, and there is again.
    if (given.hasNothing) set({ state: 'idle' })
    const wait = untilDue(intervalMs)
    if (wait > 0) return waitFor(wait)
    if (!d.presence.isOnline()) return pause('offline')
    const idle = d.presence.idleState(clampIdleThreshold(settings.idleThresholdMin) * 60)
    if (idle === 'locked') return pause('locked')
    // 'unknown' is not proof the user is here.
    if (idle !== 'active') return pause('idle')
    if (scope === 'off') return lookAtJira(gen, settings, intervalMs)
    const now = d.now()
    windows.setNow(now)
    const kept = await d.state.read()
    if (gen !== generation || isNarrowed) return
    if (scope === 'public' && !looksAgain && hasNoPublicSearch(settings.watcherTools, kept.tools)) return halt(NO_PUBLIC_SEARCH, 'setup')
    looksAgain = false
    const before = readWith ?? kept.scope
    if (before !== undefined && allowsLess(before, scope) && widened !== scope) {
      // Of the time when Slack was not to be read nothing is made up for but the last day.
      const from = now - DAY_MS
      windows.restart(before === 'off' ? from : Math.min(windows.start() ?? from, from))
      widened = scope
    }
    if (kept.rereadFrom !== undefined && wentBackTo !== kept.rereadFrom) {
      wentBackTo = kept.rereadFrom
      windows.restart(Math.min(windows.start() ?? wentBackTo, wentBackTo))
    }
    // What is new comes first, and then what the watcher reads by itself.
    const isNewestDue = now >= windows.todayDueAt(intervalMs) || windows.isBehind(now, intervalMs)
    const window = (isNewestDue ? undefined : older.next()) ?? windows.next(now, intervalMs)
    older.setAside(windows, now)
    const { kind, since, until } = window
    // Jira is as it is now: once for each interval is enough, with the check that reads up to now.
    // By itself once an hour, and with a click or after a start of the app at once.
    const isJiraDue = asksJira || lastJiraAsked === undefined || now - lastJiraAsked >= JIRA_EVERY_MS || now < lastJiraAsked
    // A search for it must be among the tools, too: without one there is nothing to ask, and each check would go on asking.
    const includeJira = until === undefined && isJiraDue && settings.watcherTools.some(isJiraSearch) && !(await d.jiraApiEnabled())
    // Only a user who lets a check see everything has a thread read that no search found, or looked for in direct messages.
    const tracked = (await d.tracked()).map((t) => (scope === 'public' || askedToRead.has(entryOf(t)) ? { ...t, read: true } : t))
    const forGroups = until === undefined ? await d.groups?.forCheck({ teamHandles: settings.teamHandles, scope, hasReads: toReadNow(tracked).length > 0 }) : undefined
    const { tools: seen } = kept
    const lookedBack = scope === 'public' || kept.lookedBack
    if (gen !== generation || isNarrowed) return

    unschedule()
    nextCheckAt = undefined
    const progress =
      until !== undefined ? `messages up to ${MOMENT.format(until)}`
      : kind === 'today' && windows.gap(d.now()) === undefined ? 'the newest messages first'
      : undefined
    set({ state: 'checking', ...(progress !== undefined && { message: `Catching up: this check reads ${progress}` }) })
    const { allowed, refused, search: searchTool } = toolsFor(scope, settings.watcherTools, seen)
    const lookBack = lookedBack ? undefined : lookBackFrom(tracked, now, since ?? now - DAY_MS)
    // The user's answers to what this check finds, where the search for all that the user wrote does not go up to now.
    const answersAfter = scope === 'all' && until !== undefined && ownUntil(now, until) < now ? Math.floor(until / 1000) : undefined
    const threadTool = threadToolFor(searchTool, allowed)
    const asked = { scope, now, since, ...(until !== undefined && { until }), teamHandles: settings.teamHandles, tracked, ...(lookBack !== undefined && { lookBack }), ...(answersAfter !== undefined && { answersAfter }) }
    /** The way in which Claude copies: Slack, and with it the Jira list or not. */
    const copies = (withJira: boolean): CheckOptions => ({
        scope,
        prompt: checkPrompt({ ...asked, includeJira: withJira, jql: settings.jiraJql, ...(searchTool !== undefined && { searchTool }) }),
        after: searchAfter(now, since),
        groups: settings.teamHandles.filter(isGroupId),
        ...(lookBack !== undefined && { lookBack }),
        ...(answersAfter !== undefined && { answersAfter }),
        ...(answersAfter !== undefined && ownerOf(window).trouble().unanswered >= MAX_UNANSWERED && { mayLackAnswers: true }),
        systemPrompt: watcherSystemPrompt(settings, { jira: withJira }),
        // With the direct Jira connection on, a list made by a model must not replace that one.
        allowedTools: [...withSiteLookup(allowed), APP_TOOL('add_to_inbox'), ...(withJira ? [APP_TOOL('sync_jira')] : [])],
        ...(refused.length > 0 && { refusedTools: refused }),
        ...ofChecks(settings.watcherModel)
      })
    const run = await begin(gen, {
      ...copies(includeJira),
      ...(searchTool !== undefined && threadTool !== undefined && { courier: { ...asked, ...forGroups, searchTool, threadTool } }),
      ...(searchTool !== undefined && threadTool === undefined && isOwnSearch(searchTool) && { noCourier: NO_COURIER.noThreads }),
      ...(includeJira && { jira: jiraAsked(settings), alone: { slack: copies(false), jira: jiraCopied(settings, now, seen) } })
    })
    if (!run) return
    const result = await run.done
    current = null
    // It may have been changed while the check ran.
    intervalMs = await d.settings().then((s) => clampInterval(s.watcherIntervalMin) * MIN, () => intervalMs)
    const { connectors } = result
    // The first check that shows the connectors at all settles it; with neither one, no later check can work either. Such a
    // check read nothing, so it is logged as failed: a restart must never start looking from it (M12). One that still loads is there.
    const isGone = connectors !== undefined && !connectors.slack && !connectors.jira && !connectors.loading?.length && result.slackRead !== true
    const noConnector = gen === generation && !connectorsSeen && isGone
    const whyNone = (connectors && missingWhy(connectors)) ?? NO_CONNECTOR
    const isFinished = result.outcome === 'success' || result.outcome === 'ok-with-denials'
    const retrying = isFinished && slackWasLoading(result) && !loadingRetried
    // With the old days set aside only what is new is still to come.
    const unreadSince = kind === 'older' ? since : windows.gap(d.now()) ? windows.newestReadAt() : windows.start()
    const unread = isFinished && !movesWindow(result) ? unreadMessage(result, unreadSince ?? null, retrying) : undefined
    const message = joined([result.warning, unread])
    const warning = joined([message, isCutTold ? undefined : cutNote()])
    isCutTold = windows.notReadBefore() !== undefined
    const line = { ...result, ...(warning !== undefined && { warning }) }
    const isCounted = isFinished && unread === undefined && !noConnector
    if (isCounted) ownerOf(window).counted(window, run.startedAt)
    if (noConnector) d.record({ ...line, outcome: 'failed', error: whyNone })
    // The log says from where a restart goes on. That is not when this check ran, nor where one of today or of the older days
    // ended: the days before today would be skipped, or all since the older one read again.
    else d.record(isCounted ? { ...line, readUpTo: windows.start() ?? run.startedAt } : line)
    // From here on the log knows from where to go on, also after a restart.
    if (isCounted && wentBackTo !== undefined) await d.state.haveReread?.(wentBackTo).catch(() => undefined)
    // A Pause is not a failure, and changes nothing after it.
    if (gen !== generation) return
    if (isCounted) await readsWith(scope, kept.scope)
    if (endsWatching(result, run.startedAt, intervalMs)) return
    if (noConnector) {
      // A connector that failed to connect at launch (offline, a sign-in that expired) is often back a minute later: two
      // ordinary failures with backoff, then the setup stop.
      if (++setupMisses > SETUP_RETRIES) return halt(whyNone, 'setup')
      return fail(whyNone, 'api', intervalMs)
    }
    if (result.jiraSynced) {
      lastJiraSyncAt = lastJiraAsked = run.startedAt
      asksJira = false
    }
    if (connectors?.slack || connectors?.jira) connectorsSeen = true
    // As with a connector that is not there: twice more, in case that was a slip of the model's, and then no more is paid for.
    if (result.noSearchPassed) return ++setupMisses > SETUP_RETRIES ? halt(result.error ?? '', 'setup') : fail(result.error ?? '', 'api', intervalMs)
    setupMisses = 0
    if (isFinished) {
      if (unread === undefined) {
        lastCheckAt = run.startedAt
        for (const t of toReadNow(tracked)) askedToRead.add(entryOf(t))
        // Forgotten by the model, or not saved: it is only asked for once more.
        if (!lookedBack && (lookBack === undefined || result.lookedBack)) await d.state.setLookedBack().catch(() => undefined)
        if (gen !== generation) return
      } else if (!retrying) ownerOf(window).missed(window, run.startedAt, result.lacksAnswers)
      loadingRetried = slackWasLoading(result)
      failures = 0
      streak = 0
      deniedRuns = 0
      // Only a check that read Slack is followed at once: one that read nothing would be repeated without an end.
      const isFollowed = unread === undefined && (windows.isBehind(d.now(), intervalMs) || older.next() !== undefined)
      if (retrying) dueIn(MIN)
      else if (isFollowed) dueIn(0)
      else if (unread !== undefined && until !== undefined) dueIn(untilToday(intervalMs))
      else dueAfter(run.startedAt)
      const next = untilDue(intervalMs)
      nextCheckAt = d.now() + next
      set({ state: 'idle', ...(message && { message }), ...(unread !== undefined && { unread }) })
      return schedule(next)
    }
    const error = result.error ?? 'The check failed'
    if (result.outcome === 'timeout' && ownerOf(window).ranOut(window, run.startedAt)) {
      return tryAgainIn(until === undefined ? MIN : Math.min(MIN, untilToday(intervalMs)), error, 'timeout')
    }
    const failedBy = result.outcome === 'timeout' ? 'timeout' : result.denied?.length && !result.reportFailed ? 'denied' : 'api'
    if (until !== undefined && failedBy !== 'denied') return missOldPart(window, error, failedBy, intervalMs)
    ownerOf(window).missed(window, run.startedAt)
    fail(error, failedBy, intervalMs, result.denied)
  }

  /** Starts one check. Undefined when there is none: the watcher was turned off meanwhile, or it could not be started. */
  async function begin(gen: number, options: CheckOptions): Promise<CheckRun | undefined> {
    let run: CheckRun
    const asked = isAsked
    isAsked = false
    try {
      run = await d.runner.start({ ...options, ...(asked && { isAsked: true }) })
    } catch (e) {
      if (gen !== generation) return undefined
      const message = e instanceof Error ? e.message : String(e)
      if (e instanceof WatcherUnsupportedError) halt(message, 'update')
      else {
        d.record({ id: randomUUID(), startedAt: d.now(), durationMs: 0, outcome: 'failed', tools: [], slackItems: 0, jiraTickets: 0, error: message })
        fail(message, 'api')
      }
      return undefined
    }
    current = run
    d.began?.(run.startedAt)
    d.record({ id: run.id, startedAt: run.startedAt, outcome: 'running', tools: [], slackItems: 0, jiraTickets: 0 })
    // Paused, or no longer allowed to read that much, while the process was being spawned.
    if (gen !== generation || isNarrowed) run.cancel()
    return run
  }

  /** Whether a check has ended in a way that says nothing of Slack: the app stopped it, or the next one could do no better. */
  function endsWatching(result: WatcherRun, startedAt: number, intervalMs: number): boolean {
    if (result.unguarded) halt(result.error ?? '', 'setup')
    else if (result.connectors?.noPublicSearch !== undefined) halt(NO_PUBLIC_SEARCH, 'setup')
    else if (result.outcome === 'cancelled') {
      // Not a failure: the user allows less now, and the next check, when it is due, reads no more than that.
      dueAfter(startedAt)
      const next = untilDue(intervalMs)
      nextCheckAt = d.now() + next
      set({ state: 'idle' })
      schedule(next)
    } else return false
    return true
  }

  /** The user has not said yet what a check may read. Nothing is started, and nothing waits but the question. */
  async function waitForAnswer(gen: number): Promise<void> {
    unschedule()
    nextCheckAt = undefined
    // When that cannot be found out the question says too much rather than too little.
    const olderTickets = await Promise.all([d.tracked(), d.state.read()]).then(([tracked, kept]) => readOnce(tracked, kept.lookedBack), () => ['threads' as const, 'messages' as const])
    if (gen !== generation || isSaved) return
    set({ state: 'idle', asks: true, ...(olderTickets.length > 0 && { olderTickets }), message: WAITS_FOR_ANSWER })
  }

  /** Remembers it over a restart too. When that fails, a restart only reads the last day once more. */
  async function readsWith(scope: SlackScope, kept: SlackScope | undefined): Promise<void> {
    readWith = scope
    widened = undefined
    if (kept !== scope) await d.state.setScope?.(scope).catch(() => undefined)
  }

  /** Why no check is to run for a user who does not want Slack read; undefined when there is Jira to read this way. */
  async function whyNothing(settings: Settings): Promise<string | undefined> {
    if (await d.jiraApiEnabled()) return NOTHING_TO_CHECK.token
    return settings.watcherTools.some(isJiraSearch) ? undefined : NOTHING_TO_CHECK.noSearch
  }

  /** What a check that brings the Jira list asks for. */
  const jiraAsked = (settings: Settings): JiraRequest => ({ jql: settings.jiraJql, tools: withSiteLookup(settings.watcherTools.filter(isJiraSearch)) })
  /** The way in which Claude writes that list, and nothing else. */
  function jiraCopied(settings: Settings, now: number, seen: string[]): CheckOptions {
    const { allowed, refused } = toolsFor('off', settings.watcherTools, seen)
    return {
      scope: 'off',
      prompt: jiraPrompt({ now, jql: settings.jiraJql }),
      after: Math.floor(now / 1000),
      systemPrompt: watcherSystemPrompt(settings, { jira: true, slack: false }),
      allowedTools: [...withSiteLookup(allowed), APP_TOOL('sync_jira')],
      refusedTools: refused,
      ...ofChecks(settings.watcherModel)
    }
  }

  /** A check for a user who does not want Slack read: Jira alone. The window stays where it is. */
  async function lookAtJira(gen: number, settings: Settings, intervalMs: number): Promise<void> {
    const kept = await d.state.read()
    if (gen !== generation) return
    unschedule()
    nextCheckAt = undefined
    set({ state: 'checking' })
    const run = await begin(gen, { ...jiraCopied(settings, d.now(), kept.tools), jira: jiraAsked(settings) })
    if (!run) return
    const result = await run.done
    current = null
    const { connectors } = result
    const isGone = !connectorsSeen && connectors !== undefined && !connectors.jira && !connectors.loading?.length && !connectors.signedOut?.length
    d.record(gen === generation && isGone ? { ...result, outcome: 'failed', error: NO_JIRA_CONNECTOR } : result)
    if (gen !== generation || endsWatching(result, run.startedAt, intervalMs)) return
    if (isGone) return ++setupMisses > SETUP_RETRIES ? halt(NO_JIRA_CONNECTOR, 'setup') : fail(NO_JIRA_CONNECTOR, 'api', intervalMs)
    if (connectors?.jira) connectorsSeen = true
    if (result.noSearchPassed) return ++setupMisses > SETUP_RETRIES ? halt(result.error ?? '', 'setup') : fail(result.error ?? '', 'api', intervalMs)
    setupMisses = 0
    if (result.jiraSynced) lastJiraSyncAt = run.startedAt
    if (result.outcome !== 'success' && result.outcome !== 'ok-with-denials') {
      return fail(result.error ?? 'The check failed', result.outcome === 'timeout' ? 'timeout' : result.denied?.length && !result.reportFailed ? 'denied' : 'api', intervalMs, result.denied)
    }
    ;[failures, streak, deniedRuns] = [0, 0, 0]
    dueAfter(run.startedAt)
    const next = untilDue(intervalMs)
    nextCheckAt = d.now() + next
    set({ state: 'idle', ...(result.warning !== undefined && { message: result.warning }) })
    schedule(next)
  }

  function stop(): void {
    enabled = false
    halted = false
    generation++
    unschedule()
    offResume?.()
    offResume = undefined
    current?.cancel()
    nextCheckAt = undefined
    set(offStatus)
  }

  /** A click: at once, whatever is still to wait for. */
  function checkAtOnce(withJira = true): void {
    asksJira ||= withJira
    isAsked ||= withJira
    dueIn(0)
    void tick()
  }

  set(offStatus)

  function start(o?: { atLaunch: boolean }): void {
    // Gated off for this launch: say so (Resume would otherwise look like it did nothing).
    if (d.offReason !== undefined) return set(offStatus)
    if (enabled && !halted) return
    enabled = true
    halted = false
    failures = 0
    streak = 0
    deniedRuns = 0
    connectorsSeen = false
    setupMisses = 0
    loadingRetried = false
    looksAgain = !o?.atLaunch
    // A start of the app is no reason to pay for the same days again.
    if (!o?.atLaunch) windows.tryAgain()
    generation++
    // Back from sleep or the lock screen: the timer stood still, so the clock says what is left of the wait.
    offResume ??= d.presence.onResume(() => void tick())
    nextCheckAt = undefined
    set({ state: 'idle' })
    if (!o?.atLaunch || d.lastBeganAt === undefined) return checkAtOnce()
    // Never later than now, and saved so: a time in the future would keep each short session waiting.
    const beganAt = Math.min(d.lastBeganAt, d.now())
    d.began?.(beganAt)
    dueAfter(beganAt)
    void tick()
  }

  return {
    start,

    stop,

    checkNow() {
      if (enabled && !halted && !inFlight) checkAtOnce()
    },

    settingsSaved(saved) {
      const isOther = saved.slackScope !== answer
      answer = saved.slackScope
      if (running !== undefined && allowsLess(answer ?? 'off', running)) {
        isNarrowed = true
        current?.cancel()
      }
      // Another answer is a click: it gets a watcher that had stopped going again.
      if (isOther && enabled && halted) return start()
      // What stood there was said of the old one.
      if (isOther && status.state === 'idle') set({ state: 'idle' })
      if (inFlight) isSaved = true
      else void tick()
    },

    olderDays(wish) {
      // Before there is an answer, or without Slack, nothing of it is to be read, and a click must not wait for later.
      if (wish === 'read' && (!enabled || halted || answer === undefined || answer === 'off')) return
      older[wish](d.now())
      set(given)
      // While a check runs, they follow it.
      if (older.next() && wish === 'read' && !inFlight) checkAtOnce(false)
    },

    status: () => status,

    onStatus(cb) {
      listeners.add(cb)
      return () => void listeners.delete(cb)
    }
  }
}
