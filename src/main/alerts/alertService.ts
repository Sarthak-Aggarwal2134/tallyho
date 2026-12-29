// Alerts (spec §5.8, and section 5 of the real-data design): the one place that decides what glows in the window and what gets
// a banner of the system. A status per ticket is kept in memory; each question, each "Claude finished" and each Slack message
// that asks for the user are told. The glow goes out at once. A banner is only for when the app is out of sight: the
// first comes at once, and what follows is one more, 5 s later, or a minute later for Slack. The Dock badge count is kept here too.
import type { TdEvent } from '@shared/events'
import { alertFor, alertSubject, coalesce, errorWords, slackNotice, type Alert, type AlertKind, type AlertNotification, type Cause, type Notice } from '@shared/alerts'
import { IPC } from '@shared/ipc'
import type { NotificationSettings } from '@shared/settings'
import { asThread } from '@shared/sameWork'
import { plainText } from '@shared/sanitize'
import { slackAbout, slackSource } from '@shared/slackThread'
import { createFollower, type TicketStatus } from '@shared/status'
import { shorten } from '@shared/text'
import { WATCHER_TICKET_ID, type SlackRef, type Ticket } from '@shared/ticket'
import type { Presence } from '../watcher/presence'

export interface OsNotification extends AlertNotification {
  silent: boolean
}

export interface AlertInfo {
  key?: string
  message?: string
  /** What the event was, where the status alone does not say it. */
  cause?: Cause
}

/** `title`: who wrote, or without a name where. All of it is untrusted, but `from` and `label` are clean. */
export interface SlackAsk extends Pick<Notice, 'from' | 'label' | 'thread' | 'app'> {
  id: string
  key: string
  message: string
  title?: string
}

export interface AlertService {
  onStatus(ticketId: string, status: TicketStatus, info?: AlertInfo): void
  /** A Slack message asks for the user, in a new ticket or again in a known one (`slackAsk`). */
  onSlackAsk(t: SlackAsk): void
  /** A Slack group of the user's was tagged, and nobody asked the user: the row has its dot. No banner, sound, glow or badge. */
  onGroupAsk(ticketId: string): void
  /** A ticket is open again, as its issue is in Jira, or that of a ticket which is joined to it (`issueKey`). It glows and has a dot, as news of Jira never have a banner or a sound. */
  onReopened(ticketId: string, issueKey?: string): void
  /** A ticket marked done leaves the badge. */
  onTicket(t: { id: string; done: boolean }): void
  /** A ticket whose process has gone is "ended" whatever its last event says, as in the status bar. */
  onRunning(ids: readonly string[]): void
  /** The app may have come to the front. If it has, the person sees what glows, and the banners that were held are dropped. */
  onFront(): void
  /** A new session starts for the ticket: what it was before is stale, so the next status is a silent baseline. */
  reset(ticketId: string): void
  /** Settings changed: the badge may need to appear or go. */
  refresh(): void
}

const KEY_CHARS = 40
export const ALERT_WINDOW_MS = 5000
/** Slack has a window of its own: a check reports its messages one by one, for longer than 5 s. */
export const SLACK_WINDOW_MS = 60_000
export const FLICKER_MS = 10_000

export function createAlertService(deps: {
  notify(n: OsNotification): void
  /** Sends notices to the window, which decides where they glow, and when: with the app not in front, once it is (`front`). */
  glow(batch: Notice[], inFront: boolean): void
  /** Tells the window that the app is in front: what waited there can glow. */
  front(): void
  /** The sound of a notice while the app is in front; a banner has its own. */
  beep(): void
  setBadge(n: number): void
  /** Somebody has the app before them. With a ticket: and can see the window that shows this kind of its news. */
  isInFront(ticketId?: string, kind?: AlertKind): boolean
  settings(): NotificationSettings
  /** The ticket whose row stands for this one, when it is joined to another (joined/rowBook.ts). What is told of it glows there, is seen there, and leads there. */
  rowOf?(ticketId: string): string
  now?(): number
  setTimer?(fn: () => void, ms: number): () => void
}): AlertService {
  const now = deps.now ?? Date.now
  const rowOf = deps.rowOf ?? ((id: string) => id)
  const isInFront = (a: Pick<Alert, 'ticketId' | 'kind'>): boolean => deps.isInFront(rowOf(a.ticketId), a.kind)
  const setTimer = deps.setTimer ?? ((fn, ms) => { const t = setTimeout(fn, ms); return () => clearTimeout(t) })
  const statuses = new Map<string, TicketStatus>()
  const done = new Set<string>()
  let running = new Set<string>()
  let lastBadge = -1
  // Until when a ticket's next question is held, and how to cancel the one that is.
  const quietUntil = new Map<string, number>()
  const heldQuestions = new Map<string, () => void>()
  // When each ticket last had a banner, by what it was about.
  const firedAt = new Map<string, Map<string, number>>()

  // The same count as the status bar's "N need you": rows, and neither done tickets nor the watcher.
  const updateBadge = (): void => {
    const rows = new Set<string>()
    if (deps.settings().dockBadge) for (const [id, st] of statuses) if (st === 'needs-you' && !done.has(id) && id !== WATCHER_TICKET_ID) rows.add(rowOf(id))
    const n = rows.size
    if (n === lastBadge) return
    lastBadge = n
    deps.setBadge(n)
  }

  /** Banners and beeps with a window of their own. Leading edge: the first at once; what follows is one banner at its end, and no beep. */
  const createOutlet = (windowMs: number) => {
    let pending: Alert[] = []
    let waits = false
    let lastFireAt: number | undefined
    let lastBeepAt: number | undefined
    const tryFire = (followUp: boolean): void => {
      const waiting = pending
      const { fire, hold } = coalesce(waiting, lastFireAt, now(), { windowMs, followUp })
      pending = hold
      if (fire.length > 0) {
        lastFireAt = now()
        for (const a of waiting) firedAt.set(a.ticketId, (firedAt.get(a.ticketId) ?? new Map<string, number>()).set(alertSubject(a), lastFireAt))
        const silent = !deps.settings().sound
        for (const n of fire) deps.notify({ ...n, ticketIds: [...new Set(n.ticketIds.map(rowOf))], silent })
      }
      if (hold.length === 0 || lastFireAt === undefined || waits) return
      waits = true
      setTimer(() => {
        waits = false
        // No event may have told that the app is in front again: an unlocked screen gives its window no new focus.
        pending = pending.filter((a) => !isInFront(a))
        tryFire(true)
      }, Math.max(0, lastFireAt + windowMs - now()))
    }
    return {
      banner(a: Alert): void {
        pending.push(a)
        tryFire(false)
      },
      beep(): void {
        if (!deps.settings().sound || (lastBeepAt !== undefined && now() - lastBeepAt < windowMs)) return
        lastBeepAt = now()
        deps.beep()
      },
      /** Forgets these of the banners that are held. */
      drop(gone: (a: Alert) => boolean = () => true): void {
        pending = pending.filter((a) => !gone(a))
      }
    }
  }
  const claude = createOutlet(ALERT_WINDOW_MS)
  const slack = createOutlet(SLACK_WINDOW_MS)

  const tell = (alert: Omit<Alert, 'at'>): void => {
    const outlet = alert.kind === 'new' ? slack : claude
    const a = { ...alert, at: now() }
    const inFront = deps.isInFront()
    const { ticketId, kind, failed, from, label, thread } = a
    deps.glow([{ ticketId: rowOf(ticketId), kind, ...(failed && { failed }), ...(from !== undefined && { from }), ...(label !== undefined && { label }), ...(thread && { thread }) }], inFront)
    if (isInFront(a)) return outlet.beep()
    // Within a window a ticket has one banner about the same. Another Slack message is not the same: it has its own words.
    const fired = firedAt.get(a.ticketId)?.get(alertSubject(a))
    if (a.kind !== 'new' && fired !== undefined && a.at - fired < ALERT_WINDOW_MS) return
    outlet.banner(a)
  }

  const beQuiet = (ticketId: string): void => void quietUntil.set(ticketId, now() + FLICKER_MS)

  /**
   * A ticket's questions are told at most once in FLICKER_MS, and one so soon after "needs you" ended may be a flicker. Such a
   * question is held until that time is over, unless the ticket no longer needs the person by then. Of several, the latest.
   */
  const tellQuestion = (alert: Omit<Alert, 'at'>): void => {
    const { ticketId } = alert
    heldQuestions.get(ticketId)?.()
    heldQuestions.delete(ticketId)
    if (!deps.settings().needsYou) return
    const wait = (quietUntil.get(ticketId) ?? 0) - now()
    if (wait > 0) {
      heldQuestions.set(ticketId, setTimer(() => tellQuestion(alert), wait))
      return
    }
    beQuiet(ticketId)
    tell(alert)
  }

  /**
   * What waits to be told of a ticket's question or turn is over. A Slack message that waits is still news, and so is an error
   * that stopped Main while only its helpers go on (`butErrors`).
   */
  const dropWaiting = (ticketId: string, butErrors = false): void => {
    heldQuestions.get(ticketId)?.()
    heldQuestions.delete(ticketId)
    claude.drop((a) => a.ticketId === ticketId && !(butErrors && a.failed))
  }
  /** The ticket's process is gone, or another begins: nothing that was told of it counts for what comes next. */
  const forget = (ticketId: string): void => {
    dropWaiting(ticketId)
    quietUntil.delete(ticketId)
    firedAt.delete(ticketId)
  }

  return {
    onStatus(ticketId, status, info) {
      if (ticketId === WATCHER_TICKET_ID) return
      const prev = statuses.get(ticketId)
      statuses.set(ticketId, status)
      updateBadge()
      if (prev !== status) dropWaiting(ticketId, status !== 'working')
      if (prev === 'needs-you' && status !== 'needs-you') beQuiet(ticketId)
      const kind = alertFor(prev, status, deps.settings(), info?.cause)
      if (!kind) return
      const alert = {
        ticketId,
        kind,
        ...(kind === 'finished' && info?.cause === 'error' && { failed: true as const }),
        ...(info?.key !== undefined && { key: info.key }),
        ...(info?.message !== undefined && { message: info.message })
      }
      if (kind === 'needs-you') tellQuestion(alert)
      else tell(alert)
    },
    onSlackAsk({ id, ...ask }) {
      tell({ ...ask, ticketId: id, kind: 'new' })
    },
    onGroupAsk(ticketId) {
      deps.glow([{ ticketId: rowOf(ticketId), kind: 'new', quiet: true }], deps.isInFront())
    },
    onReopened(ticketId, issueKey) {
      const label = shorten(plainText(issueKey ?? ''), KEY_CHARS)
      deps.glow([{ ticketId, kind: 'new', ...(label !== '' && { label }), reopened: true }], deps.isInFront())
    },
    onTicket(t) {
      if (t.done) {
        done.add(t.id)
        dropWaiting(t.id)
        slack.drop((a) => a.ticketId === t.id)
      } else done.delete(t.id)
      updateBadge()
    },
    onRunning(ids) {
      const next = new Set(ids)
      for (const id of running) {
        if (next.has(id) || !statuses.has(id)) continue
        statuses.set(id, 'ended')
        forget(id)
      }
      running = next
      updateBadge()
    },
    onFront() {
      if (!deps.isInFront()) return
      claude.drop(isInFront)
      slack.drop(isInFront)
      deps.front()
    },
    reset(ticketId) {
      statuses.delete(ticketId)
      forget(ticketId)
      updateBadge()
    },
    refresh: updateBadge
  }
}

const IDLE_SEC = 60
/** Whether the person can see the app: one of its windows has the focus, and the screen is not locked. An idle Mac still counts. */
export function isInFront(windows: ReadonlyArray<{ isDestroyed(): boolean; isFocused(): boolean }>, presence: Pick<Presence, 'idleState'>): boolean {
  // The threshold only tells idle from active.
  return windows.some((w) => !w.isDestroyed() && w.isFocused()) && presence.idleState(IDLE_SEC) !== 'locked'
}

/** For what is not worth doing in front of an empty chair. `idle`: the app is in front, but nobody has used the Mac for a minute; `unknown` is no proof of anybody either. */
export function whoLooks(...app: Parameters<typeof isInFront>): 'somebody' | 'idle' | 'nobody' {
  if (!isInFront(...app)) return 'nobody'
  return app[1].idleState(IDLE_SEC) === 'active' ? 'somebody' : 'idle'
}

/**
 * What to tell of a ticket that asks: who asked and what, or without a name where. From the ticket and not from the report that
 * changed it, whose text can be the user's own. `thread`: the one attached to the ticket that asks, when it is not the ticket's own. `of`: the
 * ticket that has the thread, when that is joined to this one.
 */
export function slackAsk(t: Ticket, thread?: SlackRef, of: Ticket = t): SlackAsk {
  const attached = thread === of.slack ? undefined : thread
  const about = slackAbout(attached ? asThread(of, attached) : of)
  return { id: t.id, key: t.key, message: about?.text ?? '', ...(about && { title: about.author ?? slackSource(about) }), ...slackNotice(of, attached) }
}

/** The hook's own words for what is needed, what Claude said when it finished, or why it stopped. Untrusted: alertBody cleans it. */
export function eventMessage(e: TdEvent): string | undefined {
  switch (e.kind) {
    case 'notification':
    case 'elicitation':
      return e.message
    case 'permission-request':
      return e.tool ? `Permission needed to use ${e.tool}` : 'Permission needed'
    case 'turn-stop':
      return e.lastMessage
    case 'turn-failed':
      return errorWords(e.error)
    default:
      return undefined
  }
}

/** A reminder of a question (`notification`) is not another one. */
function causeOf(e: TdEvent): Cause | undefined {
  switch (e.kind) {
    case 'permission-request':
    case 'elicitation':
      return 'question'
    case 'turn-stop':
    case 'helper-stop':
      return 'stop'
    case 'turn-failed':
      return 'error'
    case 'interrupt':
      // Another session, a hook or a plugin can stop a turn too: the person did not do that.
      return e.source === undefined || e.source === 'user' ? 'person' : undefined
    case 'session-end':
      return 'person'
    default:
      return undefined
  }
}

const sameEvent = (a: TdEvent, b: TdEvent): boolean => a.at === b.at && a.kind === b.kind && JSON.stringify(a) === JSON.stringify(b)
const TAIL = 50

/** What is kept of a ticket's log: what it comes to, and its last events, to know one that comes twice. */
interface Followed {
  follower: ReturnType<typeof createFollower>
  tail: TdEvent[]
}

/**
 * Follows each ticket's events for its status. A ticket's log is read from the store on first sight, and never again; the store
 * has already appended the event that triggered that read, so an event already in it is not taken again.
 */
export function createAlertFeed(deps: {
  store: { readEvents(id: string): Promise<TdEvent[]>; get(id: string): Promise<{ key: string } | undefined> }
  service: Pick<AlertService, 'onStatus' | 'reset'>
  /** Hears each status, and the event that led to it, before the alerts and whatever becomes of them (createKeepAwake). */
  onStatus?(ticketId: string, status: TicketStatus, e: TdEvent): void
  onError?(err: unknown): void
}): { onEvent(ticketId: string, e: TdEvent): Promise<void> } {
  const followed = new Map<string, Followed>()
  const chains = new Map<string, Promise<void>>()

  async function firstSightOf(ticketId: string): Promise<Followed> {
    const log = await deps.store.readEvents(ticketId)
    const follower = createFollower()
    for (const e of log) follower.take(e)
    const its = { follower, tail: log }
    followed.set(ticketId, its)
    return its
  }

  async function handle(ticketId: string, e: TdEvent): Promise<void> {
    const known = followed.get(ticketId)
    const firstSight = !known
    const its = known ?? (await firstSightOf(ticketId))
    if (!its.tail.some((x) => sameEvent(x, e))) {
      its.follower.take(e)
      its.tail.push(e)
    }
    // At first sight all of the log was looked at.
    if (its.tail.length > TAIL) its.tail = its.tail.slice(-TAIL)
    const { status } = its.follower.now()
    deps.onStatus?.(ticketId, status, e)
    // A new session makes whatever the ticket was before stale (a quit writes no session-end), so it starts from a silent
    // baseline. But /clear goes on in the same process, and a helper's question that is still open is not stale.
    if (e.kind === 'session-launched' && !(e.mode === 'clear' && status === 'needs-you')) deps.service.reset(ticketId)
    // First sight: the history (which already holds this event) is only a baseline, never an alert.
    if (firstSight && e.kind !== 'session-launched') {
      deps.service.onStatus(ticketId, status)
      return
    }
    // The key only names the ticket in the alert: a file that cannot be read must not swallow the alert itself.
    const key = (await deps.store.get(ticketId).catch(() => undefined))?.key
    const message = eventMessage(e)
    const cause = causeOf(e)
    deps.service.onStatus(ticketId, status, { ...(key !== undefined && { key }), ...(message !== undefined && { message }), ...(cause && { cause }) })
  }

  return {
    onEvent(ticketId, e) {
      const run = (chains.get(ticketId) ?? Promise.resolve()).then(() => handle(ticketId, e)).catch((err: unknown) => (deps.onError ?? console.error)(err))
      chains.set(ticketId, run)
      return run
    }
  }
}

/** Routes the app's own broadcasts to the alert code: events, ticket changes and the running list. */
export function createAlertTap(feed: Pick<ReturnType<typeof createAlertFeed>, 'onEvent'>, service: Pick<AlertService, 'onTicket' | 'onRunning'>): (channel: string, args: readonly unknown[]) => void {
  return (channel, args) => {
    if (channel === IPC.eventsOnEvent) void feed.onEvent(args[0] as string, args[1] as TdEvent)
    else if (channel === IPC.ticketsOnChanged) service.onTicket(args[0] as { id: string; done: boolean })
    else if (channel === IPC.terminalOnRunningChanged) service.onRunning(args[0] as string[])
  }
}

/**
 * Keeps each Notification referenced until it is clicked, closed or replaced: an unreferenced one can be garbage-collected
 * before the user sees or clicks it. At most `max` are held; the oldest is dropped first.
 */
export function createNotificationHolder(max = 20): { hold(n: object): () => void; size(): number } {
  const held = new Set<object>()
  return {
    hold(n) {
      held.add(n)
      while (held.size > max) held.delete(held.values().next().value as object)
      return () => void held.delete(n)
    },
    size: () => held.size
  }
}

export interface NotifierDeps {
  isSupported(): boolean
  holder: Pick<ReturnType<typeof createNotificationHolder>, 'hold'>
  create(options: { title: string; body: string; silent: boolean }): { on(event: 'click' | 'close', cb: () => void): void; show(): void }
  showWindow(): void
  /** Brings the ticket's own window to the front, when it has one that shows what this news is about. */
  showOwn?(ticketId: string, kind: AlertKind): boolean
  send(channel: string, ...args: unknown[]): void
}

/**
 * The OS notification. A click selects the (first) ticket, asks the renderer to show its terminal, but not for a Slack message, as
 * its ticket may have no session, and brings the window forward. In this order: the ticket that was open is on screen as soon as
 * the window is, and would count as looked at.
 */
export function createNotifier(deps: NotifierDeps): (n: OsNotification) => void {
  return (n) => {
    if (!deps.isSupported()) return
    const note = deps.create({ title: n.title, body: n.body, silent: n.silent })
    const release = deps.holder.hold(note)
    note.on('close', release)
    note.on('click', () => {
      release()
      const id = n.ticketIds[0]
      if (id !== undefined && deps.showOwn?.(id, n.kind)) return
      if (id !== undefined) deps.send(IPC.systemOnSelectTicket, id, { terminal: n.kind !== 'new' })
      deps.showWindow()
    })
    note.show()
  }
}
