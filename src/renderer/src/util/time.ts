import { slackPreview } from '@shared/slackThread'
import { ticketTime } from '@shared/sourceTime'
import type { Ticket } from '@shared/ticket'

/** "4 min ago", "in 16 min", and from two days on "6 days ago", rounded down as a row's age is. Coarse on purpose. */
export function relativeTime(at: number, now: number): string {
  const diff = at - now
  const min = Math.round(Math.abs(diff) / 60_000)
  if (min < 1) return diff <= 0 ? 'just now' : 'in under a minute'
  const span = min < 60 ? `${min} min` : min < 2 * 1440 ? `${Math.round(min / 60)} h` : `${Math.floor(min / 1440)} days`
  return diff < 0 ? `${span} ago` : `in ${span}`
}

/** "4m", "1h", "3d": a ticket row's age, never negative. */
export function shortAge(at: number, now: number): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000)
  if (min < 1) return 'now'
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`
}

/** "4:12", from an hour on "1:02:07": a time that counts up, never negative. */
export function stopwatch(ms: number): string {
  const s = Math.floor(Math.max(0, ms) / 1000)
  const two = (n: number): string => String(n).padStart(2, '0')
  const min = Math.floor(s / 60)
  return min < 60 ? `${min}:${two(s % 60)}` : `${Math.floor(min / 60)}:${two(min % 60)}:${two(s % 60)}`
}

/** "3 days ago". Rounded down as `shortAge` is, so that a row's age and its tooltip never disagree. */
function ageInWords(at: number, now: number): string {
  const min = Math.floor(Math.max(0, now - at) / 60_000)
  if (min < 1) return 'just now'
  const [n, unit] = min < 60 ? [min, 'minute'] : min < 1440 ? [Math.floor(min / 60), 'hour'] : [Math.floor(min / 1440), 'day']
  return `${n} ${unit}${n === 1 ? '' : 's'} ago`
}

// Written out here, as `Intl` in en-GB does it: a `DateTimeFormat` stays in the time zone in which it was made, also after the Mac has another.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sept', 'Oct', 'Nov', 'Dec']
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
/** "14:02" */
export function clock(at: number): string {
  const d = new Date(at)
  return [d.getHours(), d.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')
}
/** "Mon" */
export const weekday = (at: number): string => DAYS[new Date(at).getDay()] ?? ''
const dayAlone = (d: Date): string => `${d.getDate()} ${MONTHS[d.getMonth()] ?? ''}`
/** "19 Dec", with the year when it is not this one. */
const dayLabel = (at: number, now: number): string => (isThisYear(at, now) ? dayAlone(new Date(at)) : dayInFull(at))

const isThisYear = (at: number, now: number): boolean => new Date(at).getFullYear() === new Date(now).getFullYear()

/** "19 Dec 2026", for what is kept or handed on. */
export const dayInFull = (at: number): string => `${dayAlone(new Date(at))} ${new Date(at).getFullYear()}`

/** "14:02" for today, else "19 Dec", with the year when it is not this one. */
export const shortDate = (at: number, now: number): string =>
  new Date(at).toDateString() === new Date(now).toDateString() ? clock(at) : dayLabel(at, now)

/** "19 Dec, 14:02", with the year when it is not this one. */
export const dateLabel = (at: number, now: number): string => `${dayLabel(at, now)}, ${clock(at)}`

const isToday = (at: number, now: number): boolean => new Date(at).toDateString() === new Date(now).toDateString()
/** "14:02" for today, else "19 Dec, 14:02". */
export const clockOrDate = (at: number, now: number): string => (isToday(at, now) ? clock(at) : dateLabel(at, now))
/** "at 14:02" for today, else "on 19 Dec, 14:02". */
export const atTime = (at: number, now: number): string => `${isToday(at, now) ? 'at' : 'on'} ${clockOrDate(at, now)}`

/** "at 14:02" for today, else "on 19 Dec". */
export const onDay = (at: number, now: number): string => `${isToday(at, now) ? 'at' : 'on'} ${shortDate(at, now)}`

/** "3 days ago · 19 Dec, 14:02". */
export const timeInFull = (at: number, now: number): string => `${ageInWords(at, now)} · ${dateLabel(at, now)}`

const HAPPENED = { sent: 'Sent', created: 'Created', assigned: 'Assigned' } as const

/**
 * A ticket's one time in the window, and what happened then: its row shows its age, and lists are sorted by it. A row from Slack
 * has the time of the message it shows. Without a time from the source it is when the user made the ticket, or the app added it.
 * In the group To do (`inTodo`) it is when the user put it there.
 */
export function rowTime(t: Ticket, inTodo = false): { at: number; what: string } {
  if (inTodo && t.todo) return { at: t.todo.at, what: 'Tagged' }
  const shown = slackPreview(t)?.at
  if (shown !== undefined) return { at: shown, what: shown === t.slack?.textAt ? 'Added' : 'Sent' }
  return { at: ticketTime(t), what: t.sourceTime ? HAPPENED[t.sourceTime.kind] : t.source === 'manual' ? 'Created' : 'Added' }
}

/** What the age on a ticket's row says in full: "Assigned 3 days ago · 19 Dec, 14:02". */
export function sourceTimeLabel(t: Ticket, now: number, inTodo = false): string {
  const { at, what } = rowTime(t, inTodo)
  return `${what} ${timeInFull(at, now)}`
}
