// Every sentence about the meetings.
import { dayWords, isOld, leftWords, soonWords, stateOf, type Meeting, type MeetingsView, type MeetingsWay } from '@shared/meetings'
import { relativeTime } from '../util/time'

export const MEETINGS = 'Meetings'
export const QUESTION = "Show today's meetings here?"
export const WAYS: Record<MeetingsWay, { label: string; cost: string; means: string }> = {
  mac: { label: "Use the Mac's calendar", cost: 'free, macOS will ask you', means: "Free. macOS asks you once whether the app may read it. The account of your work has to be in the Mac's Calendar." },
  claude: { label: 'Read through Claude', cost: 'a small paid run each hour', means: 'Through the Google Calendar connector of your Claude Code: a small run when the app starts, and one an hour while you are at your Mac.' }
}
export const FROM_WAY: Record<MeetingsWay, string> = { mac: "from the Mac's calendar", claude: 'through Claude' }
export const HIDDEN = 'The meetings are hidden. Settings, Meetings brings them back.'
export const DOING: Record<NonNullable<MeetingsView['doing']>, string> = {
  preparing: 'Getting the calendar ready…',
  asking: 'macOS is asking you now. Choose "Allow Full Access": the app only reads.',
  reading: 'Reading your meetings…'
}
export const NONE_TODAY = 'No more meetings today'

export const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** What stands beside its title now. */
export function whenWords(m: Meeting, now: number): string {
  const state = stateOf(m, now)
  return state === 'now' ? leftWords(m, now) : state === 'soon' ? soonWords(m, now) : ''
}

const OPENS: Record<Meeting['opens'], string> = {
  call: 'Joins the call in the browser.',
  page: 'It has no link to join: opens it in Google Calendar.',
  app: "It has no link to join: opens the Mac's Calendar."
}
export const opensLabel = (m: Meeting): string => (m.opens === 'call' ? 'Join' : 'Open')
export const answerWords = (m: Meeting): string => (m.answer === 'open' ? 'You have not answered.' : m.answer === 'maybe' ? 'You have answered with maybe.' : '')

/** The tip of a meeting, on one line each. */
export const tipOf = (m: Meeting, now: number): string => [m.title, `${dayWords(m.start, now)}, ${clock(m.start)} to ${clock(m.end)}`, answerWords(m), OPENS[m.opens]].filter((line) => line !== '').join('\n')
/** Its name for a screen reader: what the press does comes first. */
export const nameOf = (m: Meeting, now: number): string => [`${opensLabel(m)} ${m.title}`, stateOf(m, now) === 'now' ? `now, ${whenWords(m, now)}` : [dayWords(m.start, now), clock(m.start), whenWords(m, now)].filter((w) => w !== '').join(' '), answerWords(m).replace(/\.$/, '')].filter((w) => w !== '').join(', ')

const isSameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString()
const dateOf = (at: number): string => new Date(at).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })
/** From when the meetings are that stand there: the time, or on another day that day. */
export const oldWords = (readAt: number, now: number): string => `From ${isSameDay(readAt, now) ? clock(readAt) : dateOf(readAt)}`

/** What is said in place of "No more meetings today" when the last reading does not say so. */
export function unsureWords({ readAt, isCut, unread }: Pick<MeetingsView, 'readAt' | 'isCut' | 'unread'>, now: number): string {
  if (readAt === undefined) return 'Not read yet'
  if (isOld(readAt, now) || !isSameDay(readAt, now)) return `Last read ${isSameDay(readAt, now) ? `at ${clock(readAt)}` : `on ${dateOf(readAt)}`}: there may be more by now`
  if (isCut) return 'There may be more today than was read at once'
  return unread ? unreadWords(unread) : ''
}
export const unreadWords = (n: number): string => (n === 1 ? 'One event could not be read' : `${n} events could not be read`)
export const readWords = (readAt: number, way: MeetingsWay, now: number): string => `Read ${relativeTime(Math.min(readAt, now), now)}, ${FROM_WAY[way]}`
