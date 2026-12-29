import type { OlderDaysStatus, WatcherStatus } from '@shared/ipc'
import { relativeTime } from '../util/time'
import { besideTeams } from './whatIsRead'

/** In the status bar and the Watcher panel, until the user has said what a check may read of Slack. */
const WAITING = 'waiting for your answer'
/** The user wants no Slack read, and Jira is not for a check to read. */
const NOTHING = 'nothing to check'
const PAUSE_REASON = { offline: 'offline', locked: 'screen locked', idle: 'you are away' } as const

/** Check now does nothing while a check runs, while off, after the watcher stopped (Resume starts it), or with nothing to check. */
export function canCheckNow(s: WatcherStatus): boolean {
  return s.state !== 'off' && s.state !== 'stopped' && s.state !== 'checking' && !s.asks && !s.hasNothing
}

/** One plain line for the state, never colour alone. */
export function stateLabel(s: WatcherStatus): string {
  switch (s.state) {
    case 'off':
      return 'off'
    case 'idle':
      return s.asks ? WAITING : s.hasNothing ? NOTHING : 'idle'
    case 'checking':
      return 'checking now'
    case 'paused':
      return s.pausedReason ? `paused: ${PAUSE_REASON[s.pausedReason]}` : 'paused'
    case 'error':
      return s.errorKind === 'denied' ? 'tools not allowed' : 'check failed'
    case 'stopped':
      return 'stopped'
  }
}

export function lastCheckText(s: WatcherStatus, now: number): string {
  return s.lastCheckAt === undefined ? 'not yet' : relativeTime(Math.min(s.lastCheckAt, now), now)
}

export function nextCheckText(s: WatcherStatus, now: number): string {
  if (s.state === 'paused') return 'when you are back'
  if (s.state === 'checking') return 'after this one'
  if (s.asks) return 'when you have answered'
  if (s.hasNothing) return 'none'
  return s.nextCheckAt === undefined ? '-' : relativeTime(s.nextCheckAt, now)
}

const notRead = (days: number): string => (days === 1 ? '1 older day is not read.' : `${days} older days are not read.`)

/** The days of a long absence that the watcher does not read by itself: how many there are, or how far the reading is. */
export function olderText({ days, reading }: OlderDaysStatus): string {
  if (!reading) return notRead(days)
  return reading.of === 1 ? 'Reading the older day' : `Reading older days, ${reading.day} of ${reading.of}`
}

/** The same as a notice, when the user is back. */
export const olderNotice = (days: number): string => `${notRead(days)} You can have ${days === 1 ? 'it' : 'them'} read in the Watcher panel.`

/** Each check is paid for, so the button says how many. */
export const readOlderText = (days: number): string => (days === 1 ? 'Read it (1 check)' : `Read them (${days} checks)`)

const pad = (n: number): string => String(n).padStart(2, '0')
/** 24-hour "14:30". */
const clock = (at: number): string => {
  const d = new Date(at)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** The switch's words after "Watcher · " (Ruling P28): on or off, held off, or what needs a look (paused, failed, stopped). */
export function switchLabel(s: WatcherStatus): string {
  if (s.held) return 'held off'
  return s.state === 'idle' && !s.asks && !s.hasNothing ? 'on' : stateLabel(s)
}

/** The status bar switch's tooltip: why it is held off, or the state with the next check time and that Slack is not being read, then what a click does. */
export function switchTitle(s: WatcherStatus, hasTeams = false): string {
  if (s.held) return s.message ?? 'Held off for this launch'
  if (s.asks) return besideTeams('No check runs until you have said what it may read of your Slack. Click to answer.', hasTeams)
  // Stopped reads as off (review I2): a click starts it again, as the Watcher panel's Resume does.
  if (s.state === 'stopped') {
    const why = s.errorKind === 'update' ? ': Claude Code needs an update for the watcher' : ' after repeated failures'
    return `Stopped${why}. Click to start it again.`
  }
  if (s.hasNothing) return `${s.message ?? 'Nothing to check'}. Click to turn the watcher off.`
  const next = s.nextCheckAt === undefined ? null : `Next check ${clock(s.nextCheckAt)}.`
  const label = stateLabel(s)
  // The watcher has a next check time only while idle or after a failed check.
  const parts = s.state === 'idle' ? (s.unread ? [`${s.unread}.`, next] : [next ?? 'On.']) : [`${label.charAt(0).toUpperCase()}${label.slice(1)}.`, s.state === 'error' ? next : null]
  parts.push(`Click to turn the watcher ${s.state === 'off' ? 'on' : 'off'}.`)
  return parts.filter((p): p is string => p !== null).join(' ')
}

/** To somebody whose checks run on another model than the small one. The price is held by tests/shared/prices.test.ts. */
export const smallerText = (model: string | undefined): string =>
  `Your checks run on ${model ?? 'the default model of your Claude Code'}. Haiku is enough for them, and usually costs a tenth of Sonnet or less at list price.`
export const refusedModelText = (model: string): string => `Your Claude Code did not take the model ${model}, so the checks run on Sonnet. That costs more.`

/** Of answers that the app could not read twice in a day or more. */
export const copiesText = (of: 'slack' | 'jira'): string =>
  `${of === 'slack' ? 'Slack' : 'Jira'} answered in a form that the app does not know, so Claude copies the ${of === 'slack' ? 'messages' : 'tickets'} as before. That costs more.`
