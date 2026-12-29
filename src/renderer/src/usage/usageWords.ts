// Every sentence about the limits. Nothing here says more than is known: no number of a stretch that is over, no pace that is a guess.
import type { AppSum, RunKind } from '@shared/appUsage'
import type { WatcherStatus } from '@shared/ipc'
import { hasRestarted, isAhead, isOld, nearestWindow, percentLeft, type Provider, type ProviderUsage, type UsageWindow } from '@shared/usage'
import { clock, dateLabel, relativeTime, weekday } from '../util/time'

export const PROVIDER_NAME: Record<Provider, string> = { claude: 'Claude', codex: 'Codex', google: "Google's Antigravity" }

/** The one name of all this, wherever it is shown. */
export const USAGE = 'Usage and limits'
/** Claude's numbers come along with a run of the app, and which one is next depends on whether checks run. */
export function noNumbersWords({ state, asks, hasNothing }: WatcherStatus): string {
  const isWithoutChecks = state === 'off' || state === 'stopped' || asks === true || hasNothing === true
  const next = isWithoutChecks ? 'when Claude next works for the app, such as a search or a question beside Why / Impact' : 'with the next check of Slack and Jira'
  return `No numbers yet. They come ${next}. A sign-in with an API key has none.`
}
export const HAS_RESTARTED = 'Has started again'
/** Its end has passed, but the provider has not said that anything may be used again. */
export const NOT_READ_AGAIN = 'Not read again yet'
export const OLD_NUMBERS = 'These numbers are old. Less may be left by now.'
export const OLD_WITHOUT_END = 'These numbers are old. Less may be left by now, or more if the limit has started again.'

const isSameDay = (a: number, b: number): boolean => new Date(a).toDateString() === new Date(b).toDateString()
/** From here on a weekday could be meant for this week or the next. */
const SIX_DAYS = 6 * 24 * 60 * 60_000

/** "today 16:50", "Mon 14:30", and a week ahead "4 Jan, 14:30". */
export const whenWords = (at: number, now: number): string =>
  isSameDay(at, now) ? `today ${clock(at)}` : Math.abs(at - now) < SIX_DAYS ? `${weekday(at)} ${clock(at)}` : dateLabel(at, now)

export const leftWords = (w: UsageWindow): string => (w.isUsedUp ? 'Used up' : `${percentLeft(w.left)}% left`)
export const readWords = (at: number, now: number): string => `Read ${isAhead(at, now) ? 'before the clock was changed' : relativeTime(Math.min(at, now), now)}`

/** Only of numbers that are fresh, and of an end that is still ahead. */
export function paceWords(w: UsageWindow, now: number): string | undefined {
  if (w.usedUpAt === undefined || w.usedUpAt <= now || isOld(w, now) || hasRestarted(w, now)) return undefined
  const at = isSameDay(w.usedUpAt, now) ? `at ${clock(w.usedUpAt)}` : `on ${whenWords(w.usedUpAt, now)}`
  return `At this pace it is used up ${at}, before it starts again.`
}

/** That nothing more may be used: as of now, or with the age of that. `forCard`: a sentence below the provider's name. */
export function stopWords({ provider, stopped, windows }: ProviderUsage, now: number, forCard = false): string | undefined {
  if (!stopped) return undefined
  const name = PROVIDER_NAME[provider]
  // Numbers that came later did not repeat it.
  const isNow = !isOld(stopped, now) && windows.every((w) => w.at <= stopped.at)
  const age = isNow ? '' : `, ${readWords(stopped.at, now).toLowerCase()}`
  if (!stopped.hasCredits) return `${name} ${isNow ? 'takes no more work now' : 'took no more work'}${age}${forCard ? '.' : ''}`
  const plan = `hat your plan includes ${isNow ? 'is used up now' : 'was used up'}${age}`
  return forCard ? `W${plan}. ${name} may go on with your credits.` : `${name}: w${plan}`
}

const inWords = (w: UsageWindow): string => (w.name === 'This week' ? 'this week' : w.name)
const listed = (words: string[]): string => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words.at(-1)}`)

/** What a ring says, for its tip and for a screen reader: "Claude: 67% left of this week". */
export function ringWords(u: ProviderUsage, now: number): string {
  const stop = stopWords(u, now)
  if (stop !== undefined) return stop
  const name = PROVIDER_NAME[u.provider]
  const w = nearestWindow(u, now)
  if (!w) return `${name}: ${listed(u.windows.map(inWords))} ${u.windows.length === 1 ? 'has' : 'have'} started again`
  const of = inWords(w)
  const again = w.resetsAt === undefined ? '' : `, starts again ${whenWords(w.resetsAt, now)}`
  return `${name}: ${w.isUsedUp ? `${of} used up${again}` : `${leftWords(w)} of ${of}`}${isOld(w, now) ? `, ${readWords(w.at, now).toLowerCase()}` : ''}`
}

/** For a provider of which there is nothing else to say. */
export const onlyUnnamedWords = (u: ProviderUsage, n: number): string => `${PROVIDER_NAME[u.provider]} names ${n === 1 ? 'one limit, and this app has no name for it' : `${n} limits, and this app has no names for them`}.`
export const unnamedWords = (n: number): string => (n === 1 ? 'One more limit is not shown, as this app has no name for it.' : `${n} more limits are not shown, as this app has no names for them.`)

/** Each kind of run of the app's own, as the user knows it. */
export const KIND_NAME: Record<RunKind, string> = {
  check: 'Checks of Slack and Jira',
  teams: 'Checks of Microsoft Teams',
  matches: 'Tickets about the same work',
  board: 'What a change does, drawn',
  people: 'What people get',
  side: 'Questions beside a ticket',
  search: 'Searches in Slack and Jira',
  reply: 'Answers in Slack',
  issue: 'New tickets in Jira',
  status: 'The Jira status',
  calendar: "Today's meetings"
}
export const APP_ITSELF = 'Tallyho itself'
export const APP_NOTE = 'Runs of Claude Code that the app starts, by itself or when you press something. They count against your limits. Your own sessions are not in it. The dollars are list price: a subscription pays none of them.'
export const APP_NOTHING = 'Nothing is counted in the last seven days. It begins with the next run.'
const SHORT = new Intl.NumberFormat('en-US', { notation: 'compact', maximumSignificantDigits: 3 })
export const tokenWords = (n: number): string => `${SHORT.format(n)} ${n === 1 ? 'token' : 'tokens'}`
/** What they cost at list price; undefined when nobody knows it of any. */
export function dollarWords({ usd, runs, unpriced }: AppSum): string | undefined {
  if (runs === unpriced) return undefined
  const of = usd < 0.01 ? 'under $0.01' : `about $${usd.toFixed(2)}`
  return unpriced === 0 ? of : `${of}, ${runWords(unpriced)} without a price`
}
export const runWords = (n: number): string => (n === 1 ? '1 run' : `${n.toLocaleString('en-US')} runs`)
export const sinceWords = (at: number): string => `Counted since ${new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })}.`

/** Google's Antigravity gives no numbers to another program, so nothing is promised of it. */
export const missingWords = (all: ProviderUsage[]): string | undefined => (all.some((u) => u.provider === 'codex' && !u.isThere) ? 'Codex shows up here once it is installed.' : undefined)
