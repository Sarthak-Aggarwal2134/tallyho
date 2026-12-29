// Spec §5.8, and section 5 of the real-data design: what is worth telling the person, and how a banner reads.
import { asThread, threadIdOf, type ThreadId } from './sameWork'
import { plainText } from './sanitize'
import type { NotificationSettings } from './settings'
import { appOf } from './slackLink'
import { slackAbout, slackSource } from './slackThread'
import type { TicketStatus } from './status'
import { shorten } from './text'
import type { SlackRef, Ticket } from './ticket'

/** `new`: a Slack message that asks for the user, in a new ticket or again in a known one. */
export type AlertKind = 'needs-you' | 'finished' | 'new'

/** What the window hears of an alert, to let the ticket glow. No text of a message is ever in it. */
export interface Notice {
  ticketId: string
  kind: AlertKind
  /** With `finished`: the turn ended on an API error, so nothing may say that Claude finished. */
  failed?: true
  /** With `new`: who wrote, clean and short as on a banner. */
  from?: string
  /** Without `from`: where, as the banner says it, "Message in #payments" or "Direct message with Jane Doe". With `reopened`: the key of the issue. Clean and short too. */
  label?: string
  /** With `new`: the message is from Microsoft Teams. Without it, from Slack. */
  app?: 'teams'
  /** With `new`: the thread of the ticket that asks. */
  thread?: ThreadId
  /** With `new`: no message, but its issue is in the user's Jira list again, and the ticket is open again. */
  reopened?: true
  /** With `new`: a message to a Slack group of the user's, in a row that is there for it alone. It has its dot, and nothing else tells of it. */
  quiet?: true
}

export interface Alert extends Notice {
  at: number
  /** The ticket's key, for the title. Untrusted (it can come from Slack or Jira): cleaned before it is shown. */
  key?: string
  /** With `new`: who wrote, or without a name where. The title of its banner. Untrusted. */
  title?: string
  /** The hook's own message, or that of Slack. Untrusted. */
  message?: string
}

export interface AlertNotification {
  kind: AlertKind
  title: string
  body: string
  ticketIds: string[]
}

export const BODY_MAX = 120
const KEY_MAX = 40
const TITLE_MAX = 60

/** What a notification says when there are no words of the hook or of Slack. */
export const DEFAULT_BODY: Record<AlertKind, string> = {
  'needs-you': 'Claude Code is waiting for you',
  finished: 'Claude finished, your turn',
  new: 'Waiting on your reply'
}

/** The error types that Claude Code documents for its StopFailure hook, but `unknown`. */
const ERROR_WORDS = new Map([
  ['rate_limit', 'The rate limit was reached. Try again in a while.'],
  ['authentication_failed', 'Claude Code could not sign in.'],
  ['oauth_org_not_allowed', 'Your organization does not allow this sign-in.'],
  ['account_on_hold', 'Your account is on hold.'],
  ['billing_error', 'There is a problem with the billing of your account.'],
  ['invalid_request', 'The API did not accept the request.'],
  ['model_not_found', 'The chosen model was not found.'],
  ['server_error', 'The API is overloaded or has a problem. Try again in a while.'],
  ['max_output_tokens', 'The answer was longer than the limit.'],
  ['cloud_credential_error', 'Your cloud credentials did not work.']
])

/** Why a turn stopped, in plain words; never the code itself. */
export const errorWords = (code: string | undefined): string => ERROR_WORDS.get(code ?? '') ?? 'Claude Code got an error from the API.'

/** The hook's message as plain text: control and bidi characters gone, one line, at most 120 characters. */
export const alertBody = (message: string): string => shorten(plainText(message), BODY_MAX)

/**
 * What the event behind a status says that the status does not: somebody asks (`question`), Claude's turn or a helper came to its
 * end (`stop`), an API `error` ended the turn, or the `person` did.
 */
export type Cause = 'question' | 'stop' | 'error' | 'person'

const RUNS: ReadonlySet<TicketStatus> = new Set(['working', 'helpers-running'])

/**
 * Only a change into a state alerts, never a repeat. "Finished" means a turn that was running ended: a session that has just
 * launched (or been resumed) also reads as "your turn", and that is not Claude finishing anything. A turn that the person
 * stopped is no news to them.
 *
 * No event says that a question was answered, so "needs you" can stand for a ticket that works. Behind it another question is
 * news, and so is an end that Claude, a helper or an error made. An error of Main leaves a helper's question open: both are told.
 */
export function alertFor(prev: TicketStatus | undefined, next: TicketStatus, s: NotificationSettings, cause?: Cause): AlertKind | null {
  // First sight (a ticket this run has not seen yet) only sets the baseline: its history may be from a run that is long gone.
  if (prev === undefined) return null
  const failed = cause === 'error' && (RUNS.has(prev) || prev === 'needs-you')
  if (next === 'needs-you' && !failed) return s.needsYou && (prev !== next || cause === 'question') ? 'needs-you' : null
  const ended = failed || (next === 'your-turn' && (RUNS.has(prev) ? cause !== 'person' : prev === 'needs-you' && cause === 'stop'))
  return ended && s.finished ? 'finished' : null
}

/** What an alert is about. Only those about the same are counted together: a turn that failed is not one that finished. */
export const alertSubject = (a: Pick<Alert, 'kind' | 'failed'>): AlertKind | 'failed' => (a.failed ? 'failed' : a.kind)

// Never the internal id (a UUID for manual tickets): without a usable key the title says "A ticket".
const keyOf = (a: Alert): string => shorten(plainText(a.key ?? ''), KEY_MAX) || 'A ticket'
const nameFor = (raw: string): string => shorten(plainText(raw), TITLE_MAX)
const writerOf = (a: Alert): string => nameFor(a.title ?? '')

/** The app that all of these are from. Undefined when they are from both. */
function appOfAll(group: Alert[]): string | undefined {
  const apps = new Set(group.map((a) => (a.app === 'teams' ? 'Teams' : 'Slack')))
  return apps.size === 1 ? [...apps][0] : undefined
}

const TITLES: Record<ReturnType<typeof alertSubject>, { one(a: Alert): string; many(group: Alert[]): string }> = {
  'needs-you': { one: (a) => `${keyOf(a)} needs you`, many: () => 'tickets need you' },
  finished: { one: (a) => `${keyOf(a)}: Claude finished`, many: () => 'tickets finished' },
  failed: { one: (a) => `${keyOf(a)}: Claude stopped on an error`, many: () => 'tickets stopped on an error' },
  new: { one: (a) => writerOf(a) || `New ${appOfAll([a])} message`, many: (group) => ['new', appOfAll(group), 'messages'].filter(Boolean).join(' ') }
}

/**
 * What a notice says of the Slack thread that asks: who asked there, or without a name where, and which it is. `thread`: an attached
 * one, else the ticket's own.
 */
export function slackNotice(t: Ticket, thread?: SlackRef): Pick<Notice, 'from' | 'label' | 'thread' | 'app'> {
  const ref = thread ?? t.slack
  const id = ref && threadIdOf(ref)
  const about = slackAbout(thread ? asThread(t, thread) : t)
  const from = nameFor(about?.author ?? '')
  return { ...(from !== '' ? { from } : about && { label: nameFor(slackSource({ ...about, author: undefined })) }), ...(id && { thread: id }), ...(ref && appOf(ref) === 'teams' && { app: 'teams' as const }) }
}

/**
 * What a screen reader says of a notice: by the ticket's key, and of a Slack message who wrote it, or where. Only main knows that: a
 * ticket can have threads of several people, so nothing is worked out from it here.
 */
export function noticeWords(n: Notice, t: Ticket | undefined): string {
  const a: Alert = { ...n, at: 0, ...(t && { key: t.key }) }
  if (n.kind !== 'new') return TITLES[alertSubject(n)].one(a)
  // It can be joined to the ticket that glows for it.
  if (n.reopened) return `${n.label ?? keyOf(a)} is in your Jira list again`
  if (n.from !== undefined) return `New message from ${n.from}`
  if (n.label !== undefined) return `New ${n.label.replace(/^./, (c) => c.toLowerCase())}`
  return t ? `New message in ${keyOf(a)}` : 'New message'
}

function notificationOf(group: Alert[], followUp: boolean): AlertNotification {
  const first = group[0]!
  const { one, many } = TITLES[alertSubject(first)]
  const of = { kind: first.kind, ticketIds: group.map((a) => a.ticketId) }
  if (group.length === 1) {
    const fallback = first.failed ? errorWords(undefined) : DEFAULT_BODY[first.kind]
    return { ...of, title: one(first), body: alertBody(first.message ?? '') || fallback }
  }
  // Who wrote says more than "SLACK-12".
  const names = new Set(group.map((a) => (a.kind === 'new' && writerOf(a)) || keyOf(a)))
  return { ...of, title: `${group.length} ${followUp ? 'more ' : ''}${many(group)}`, body: alertBody([...names].join(', ')) }
}

/**
 * Leading-edge merging. Outside a window (nothing fired in the last `windowMs`) the queue fires at once; inside one it is held
 * for the follow-up at the window's end. Of what fires, alerts about the same become one notification, however long they were
 * held, and one ticket counts once. A follow-up says "N more tickets need you".
 */
export function coalesce(
  queued: readonly Alert[],
  lastFireAt: number | undefined,
  now: number,
  opts: { windowMs?: number; followUp?: boolean } = {}
): { fire: AlertNotification[]; hold: Alert[] } {
  if (lastFireAt !== undefined && now - lastFireAt < (opts.windowMs ?? 5000)) return { fire: [], hold: [...queued] }
  const groups = new Map<ReturnType<typeof alertSubject>, Map<string, Alert>>()
  for (const a of [...queued].sort((x, y) => x.at - y.at)) {
    const subject = alertSubject(a)
    groups.set(subject, (groups.get(subject) ?? new Map<string, Alert>()).set(a.ticketId, a))
  }
  return { fire: [...groups.values()].map((group) => notificationOf([...group.values()], opts.followUp ?? false)), hold: [] }
}
