// The user's meetings (docs/architecture/meetings.md): what counts as one, which link of it may open, and what is when. Pure, and the
// same whichever calendar it came from. Titles and links are written by other people: a title is text, and a link leads only to a
// known place.
import { plainText } from './sanitize'
import { shorten } from './text'

export const MINUTE = 60_000
/** So long before its start a meeting stands out. */
export const SOON_MS = 10 * MINUTE
const MAX_TITLE = 200
const MAX_ID = 1000

/** Where the meetings are read from, by the user's own word: the calendar of the Mac, his connector in Claude Code, or nowhere. */
export const MEETINGS_FROM = ['mac', 'claude', 'off'] as const
export type MeetingsFrom = (typeof MEETINGS_FROM)[number]
export type MeetingsWay = Exclude<MeetingsFrom, 'off'>

/** `open`: the user has not answered. Without anybody to answer it is `yes`. */
export type MeetingAnswer = 'yes' | 'maybe' | 'open'

/** An event as a reader of a calendar gives it, of which little is kept (`meetingFrom`). */
export interface CalendarEvent {
  id: string
  title: string
  /** In milliseconds. */
  start: number
  end: number
  isAllDay?: boolean
  isCancelled?: boolean
  /** A time to focus, a place of work, a birthday: no meeting, whatever is in it. */
  isBlock?: boolean
  answer?: MeetingAnswer | 'no'
  /** Another person is in it. A room is nobody. */
  hasOthers: boolean
  /** The link of its call, where the calendar has a field for it. */
  call?: string
  /** Those that stand in its place, then in its notes. */
  links: string[]
  /** Its own page in Google Calendar. */
  page?: string
  /** The id of the calendar it is in, where there are several. */
  calendar?: string
}

/** What is kept of a meeting, in the file too: no guests, no notes, no place. */
export interface KeptMeeting {
  id: string
  title: string
  start: number
  end: number
  answer: MeetingAnswer
  link?: string
  page?: string
  calendar?: string
}

/** What the window gets. It names the meeting by its id, and never an address. `opens`: the call, the event's page in Google Calendar, or the Mac's Calendar. */
export interface Meeting extends Pick<KeptMeeting, 'id' | 'title' | 'start' | 'end' | 'answer'> {
  opens: 'call' | 'page' | 'app'
}

export type WayState = { ok: true } | { ok: false; reason: string }

export interface MeetingsView {
  /** The user's answer. Absent until there is one: no calendar is read before. */
  from?: MeetingsFrom
  /** Whether each way can be chosen on this Mac. Absent until both were looked at: before that neither is offered. */
  ways?: Record<MeetingsWay, WayState>
  meetings: Meeting[]
  /** When they were last read. */
  readAt?: number
  doing?: 'preparing' | 'asking' | 'reading'
  /**
   * Why there is nothing new. `refused`: macOS does not let the app read the calendar. `ask-again`: it has to ask the user once more.
   * `no-account`: no account of a calendar is on the Mac. `stopped`: after failures in a row, until "Read again".
   */
  trouble?: { is: 'refused' | 'ask-again' | 'no-account' | 'failed' | 'stopped'; text: string }
  /** The calendars of the Mac, those that are switched off too. */
  calendars: Array<{ id: string; name: string; isOff: boolean }>
  /** There were more events in these days than are read at once. */
  isCut?: true
  /** So many of them could not be read. */
  unread?: number
}

/** After that long without a reading what is known is old. */
export const OLD_MS = 120 * MINUTE
/** Also of a time ahead of the clock, which was set back. */
export const isOld = (readAt: number, now: number): boolean => Math.abs(now - readAt) > OLD_MS

/** Whether the last reading says all of today: only then may be said that nothing more comes. */
export const knowsToday = ({ readAt, isCut, unread, trouble }: Pick<MeetingsView, 'readAt' | 'isCut' | 'unread' | 'trouble'>, now: number): boolean =>
  readAt !== undefined && !isOld(readAt, now) && dayAfter(readAt, 0) === dayAfter(now, 0) && !isCut && !unread && trouble === undefined

/** Where a press may lead, beside a meeting: two pages of the System Settings. */
export const MEETING_PAGES = ['privacy', 'accounts'] as const
export type MeetingPage = (typeof MEETING_PAGES)[number]
export type MeetingOpened = { ok: true } | { ok: false; reason: string }

function webUrl(raw: string): URL | undefined {
  if (!URL.canParse(raw)) return undefined
  const u = new URL(raw)
  return u.protocol === 'https:' && u.username === '' && u.password === '' && u.port === '' ? u : undefined
}

const isUnder = (host: string, name: string): boolean => host === name || host.endsWith(`.${name}`)

/**
 * The hosts of calls, each with the paths that join one. Everything else there is no call: `meet.google.com/linkredirect` leads on to any
 * address, Teams has links that call somebody or have a text ready to be sent, and an invitation of Zoom or Webex has more links than one.
 * In doubt it is none, and the page of the event is what opens.
 */
const CALLS: Array<{ isHost(host: string): boolean; joins(u: URL): boolean }> = [
  { isHost: (host) => host === 'meet.google.com', joins: (u) => /^\/(?:[a-z]{3}-[a-z]{4}-[a-z]{3}|lookup\/[\w-]+)\/?$/i.test(u.pathname) },
  { isHost: (host) => host === 'teams.microsoft.com' || host === 'teams.live.com', joins: (u) => /^\/(?:l\/meetup-join|meet)\/[^/]/.test(u.pathname) },
  { isHost: (host) => isUnder(host, 'zoom.us'), joins: (u) => /^\/(?:(?:j|w|s)\/\d+|my\/[^/]+|wc\/join\/\d+|wc\/\d+\/join)\/?$/.test(u.pathname) },
  { isHost: (host) => isUnder(host, 'webex.com'), joins: (u) => /^\/(?:meet|join)\/[^/]+\/?$/.test(u.pathname) || (/^\/[^/]+\/j\.php$/.test(u.pathname) && u.searchParams.has('MTID')) }
]

/** Whether this link joins a call at a place that the app knows. */
export function isCallLink(raw: string): boolean {
  const u = webUrl(raw)
  // Two dots behind an escaped slash are for the server to make something of.
  return u !== undefined && !/\.\.|%2e%2e/i.test(u.pathname) && CALLS.some((c) => c.isHost(u.hostname) && c.joins(u))
}

/** Whether it is the page of one event in Google Calendar. */
export function isEventPage(raw: string): boolean {
  const u = webUrl(raw)
  if (!u || (u.hostname !== 'www.google.com' && u.hostname !== 'calendar.google.com') || u.pathname !== '/calendar/event') return false
  // With more in it such a link can answer an invitation.
  return (u.searchParams.get('eid') ?? '') !== '' && [...u.searchParams.keys()].every((k) => k === 'eid' || k === 'ctz')
}

/** The https links in a text, also in one that is HTML, without the marks of the sentence behind them. */
export const linksIn = (text: string): string[] => [...text.matchAll(/https:\/\/[^\s<>"')\]]+/gi)].map(([link]) => link.replaceAll('&amp;', '&').replace(/[.,;:!?]+$/, ''))

/** The link that joins it: that of its call, or else the first in its place and its notes that joins one. As it is parsed, for that is what was checked. */
export function callLinkOf({ call, links }: Pick<CalendarEvent, 'call' | 'links'>): string | undefined {
  const link = [...(call === undefined ? [] : [call]), ...links.flatMap(linksIn)].find(isCallLink)
  return link === undefined ? undefined : new URL(link).href
}

/** The meeting that an event is, with what is kept of it. Undefined for one that is none: see the design. */
export function meetingFrom(e: CalendarEvent): KeptMeeting | undefined {
  const isTimed = !e.isAllDay && Number.isFinite(e.start) && Number.isFinite(e.end) && e.end >= e.start
  if (!isTimed || e.isCancelled || e.isBlock || e.answer === 'no' || e.id === '' || e.id.length > MAX_ID) return undefined
  const link = callLinkOf(e)
  if (link === undefined && !e.hasOthers) return undefined
  const page = e.page !== undefined && isEventPage(e.page) ? new URL(e.page).href : undefined
  return {
    id: e.id,
    title: shorten(plainText(e.title), MAX_TITLE) || 'No title',
    start: e.start,
    end: e.end,
    answer: e.answer ?? 'yes',
    ...(link !== undefined && { link }),
    ...(page !== undefined && { page }),
    ...(e.calendar !== undefined && { calendar: e.calendar })
  }
}

const inOrder = <T extends Pick<Meeting, 'start' | 'end' | 'title'>>(all: readonly T[]): T[] => [...all].sort((a, b) => a.start - b.start || a.end - b.end || (a.title < b.title ? -1 : 1))

/** Each meeting once: an invitation can stand in two calendars of the same person. */
export function withoutDoubles(all: readonly KeptMeeting[]): KeptMeeting[] {
  const seen = new Set<string>()
  return inOrder(all).filter((m) => {
    const key = JSON.stringify([m.start, m.end, m.title, m.link])
    return !seen.has(key) && seen.add(key) !== undefined
  })
}

type Timed = Pick<Meeting, 'start' | 'end'>
export type MeetingState = 'later' | 'soon' | 'now' | 'over'
export const stateOf = ({ start, end }: Timed, now: number): MeetingState => (now >= end ? 'over' : now >= start ? 'now' : start - now <= SOON_MS ? 'soon' : 'later')

/** Midnight at the begin of the day that is `days` after that of `at`. By the calendar, as a day can have 23 or 25 hours. */
export function dayAfter(at: number, days: number): number {
  const d = new Date(at)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days).getTime()
}

/** When the strip looks different next: ten minutes before a meeting, at its start, at its end, or with a new day. */
export const momentAfter = (meetings: readonly Timed[], now: number): number => Math.min(dayAfter(now, 1), ...meetings.flatMap((m) => [m.start - SOON_MS, m.start, m.end]).filter((at) => at > now))

/** What the strip shows: those that run or come today, and the first one of a later day. */
export function stripOf<T extends Pick<Meeting, 'start' | 'end' | 'title'>>(meetings: readonly T[], now: number): { today: T[]; next?: T } {
  const left = inOrder(meetings).filter((m) => stateOf(m, now) !== 'over')
  const tomorrow = dayAfter(now, 1)
  const next = left.find((m) => m.start >= tomorrow)
  return { today: left.filter((m) => m.start < tomorrow), ...(next && { next }) }
}

/** From now to the end of the next working day. What runs now is in it, as it ends later. */
export function readingRange(now: number): { from: number; to: number } {
  let days = 1
  while ([0, 6].includes(new Date(dayAfter(now, days)).getDay())) days++
  return { from: now, to: dayAfter(now, days + 1) }
}

const two = (n: number): string => String(n).padStart(2, '0')
/** The time on the clock of this Mac, without a zone: `2026-12-28T09:00:00`. */
export function localTime(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}T${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
}

const minutesTo = (at: number, now: number): number => Math.max(1, Math.ceil((at - now) / MINUTE))
export const soonWords = ({ start }: Timed, now: number): string => `in ${minutesTo(start, now)} min`
export function leftWords({ end }: Timed, now: number): string {
  const all = minutesTo(end, now)
  const [hours, minutes] = [Math.floor(all / 60), all % 60]
  return `${[...(hours > 0 ? [`${hours} h`] : []), ...(minutes > 0 ? [`${minutes} min`] : [])].join(' ')} left`
}
/** Within a week from now, so a weekday is enough. */
export const dayWords = (at: number, now: number): string => (at < dayAfter(now, 1) ? 'Today' : at < dayAfter(now, 2) ? 'Tomorrow' : new Date(at).toLocaleDateString('en-GB', { weekday: 'long' }))
