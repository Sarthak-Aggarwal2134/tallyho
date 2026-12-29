// What the person has not looked at yet (a dot), what glows right now, and what is said of it. Main decides what is told
// (alertService.ts); here it is decided when it shows. Where, useGlow.ts works out from this. Nothing is kept across launches.
import { create } from 'zustand'
import { noticeWords, type AlertKind, type Notice } from '@shared/alerts'
import type { TdApi } from '@shared/ipc'
import { placeOfId, threadIdOf, threadWith } from '@shared/sameWork'
import { isToGroup } from '@shared/slackGroups'
import { isWaiting } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { flushEvents, selectOnScreen, selectOpenTicket, selectRowStatus, shownFor, useUi, type UiState } from '../store'
import type { HeadingId } from '../tickets/folders'
import { headingOf } from '../tickets/headingOf'
import { reducesMotion } from '../util/useMediaQuery'

/** One play of the glow in styles/notices.css, and the steady highlight in its place with reduce motion. */
export const GLOW_MS = 1100
export const HIGHLIGHT_MS = 2000
/**
 * More tickets than MOST within this time are a crowd: their headings glow, and no other row begins to. Each kind is counted for
 * itself, so a question never drowns in what else happens. A check reports its Slack messages one by one, for a minute or two.
 */
const MOST = 3
const CROWD_MS: Record<AlertKind, number> = { 'needs-you': 5000, finished: 5000, new: 60_000 }
/** A crowd is said this long after it began, with the tickets that came by then. */
const SETTLED_MS = 1000
/** What was on screen on the open ticket for less than this, at one time, has not been looked at. */
const GLANCE_MS = 500
/** How long words stay in the screen reader's region. */
const READ_MS = 5000

/** The heading of a group or a folder, or the top of the list ('all') for what none of them can show. */
export type HeadingKey = HeadingId | 'all'
/** What glows: a ticket by its id, or a heading by its key after a '#', which no id has. */
export type Target = string
const heading = (key: HeadingKey): Target => `#${key}`

/** What a glow is about: its kind, and of a new message the thread it is in, when main says it. */
export type News = Pick<Notice, 'kind' | 'thread'>

/** A notice that nobody could see yet. `wasSaid`: its words were said before, of the ticket that went into this one. */
interface Waiting extends Notice {
  wasSaid?: true
}

interface Crowd {
  tickets: string[]
  /** The headings that have glowed for it. */
  headings: HeadingId[]
  /** The number that was said last. */
  said: number
}

export interface NoticeState {
  /** Tickets with news that was not looked at yet, and of what kind it is: their dot. */
  unread: Record<string, AlertKind>
  /** Of those, the ones with a Slack message among their news, also when Claude has done something since. */
  hasMessage: Record<string, true>
  /** Tickets that glow, and since when: a row, or a part of the open ticket. */
  glowing: Record<string, number>
  /** Headings that glow, and since when. */
  groupGlow: Record<string, number>
  /** What the glow of each target is about, or was. */
  about: Record<Target, News>
  /** When each target was last given something to show, also when it glowed already: the list then looks whether it can be seen. */
  asked: Record<Target, number>
  /** What came during a target's glow and glows after it. */
  next: Record<Target, News[]>
  /** The tickets among `glowing` whose row cannot be seen: a heading glows for them. */
  handedOver: Record<string, true>
  /** What nobody could see yet, by ticket. It glows when the app is in front again. */
  held: Record<string, Waiting[]>
  /** What was shown lately, for the crowds. */
  recent: Array<{ ticketId: string; kind: AlertKind; at: number }>
  crowds: Partial<Record<AlertKind, Crowd>>
  /** The dot that the open ticket lost last, as what it stood for came on screen, and when. */
  glanced: { ticketId: string; kind: AlertKind; at: number } | null
  /** What the screen reader's region holds. */
  said: Array<{ id: number; text: string }>
}

export const noticeStore = create<NoticeState>()(() => ({ unread: {}, hasMessage: {}, glowing: {}, groupGlow: {}, about: {}, asked: {}, next: {}, handedOver: {}, held: {}, recent: [], crowds: {}, glanced: null, said: [] }))

/** Works on a copy of the state, which then takes its place. */
function change(edit: (draft: NoticeState) => void): void {
  const s = noticeStore.getState()
  const draft: NoticeState = {
    ...s,
    unread: { ...s.unread },
    hasMessage: { ...s.hasMessage },
    glowing: { ...s.glowing },
    groupGlow: { ...s.groupGlow },
    about: { ...s.about },
    asked: { ...s.asked },
    next: { ...s.next },
    handedOver: { ...s.handedOver },
    held: { ...s.held },
    crowds: { ...s.crowds }
  }
  edit(draft)
  noticeStore.setState(draft)
}

/** It can be seen now, as the open ticket or in a column beside that one: it glows there and not on its row. Its dot goes only with the open one. */
const isSeen = (target: Target): boolean => selectOnScreen(useUi.getState(), target)
const isListed = (ticketId: string): boolean => ticketId in useUi.getState().tickets
/** Claude's question is still open. Nothing else takes its place then: neither on the dot, nor among what waits to be shown. */
const stillAsks = (ticketId: string): boolean => selectRowStatus(useUi.getState(), ticketId) === 'needs-you'

// ---------- glows ----------

/** Where a target's glow is kept. */
const placeOf = (d: NoticeState, target: Target): [Record<string, number>, string] => (target.startsWith('#') ? [d.groupGlow, target.slice(1)] : [d.glowing, target])

/** What tells two glows of a target apart: the part of the open ticket, which goes by the kind and the thread, and anywhere else the colour. */
const lookOf = (target: Target, { kind, thread }: News): string =>
  isSeen(target) ? `${kind} ${thread ? placeOfId(thread) : ''}` : String(kind === 'needs-you')

export const glowMs = (): number => (reducesMotion() ? HIGHLIGHT_MS : GLOW_MS)

/**
 * Lets a target glow. A glow that plays is never cut off nor started afresh. What comes meanwhile glows after it, a question first;
 * but once is enough for all that look the same, and while at least half of an equal glow is left, that one says it.
 */
function begin(d: NoticeState, target: Target, news: News, at: number): void {
  const [glows, key] = placeOf(d, target)
  d.asked[target] = at
  // One that a heading has taken over does not play here any more, nor does one whose timer is only late.
  const isElsewhere = target in d.handedOver && !isSeen(target)
  const since = glows[key]
  if (since === undefined || isElsewhere || at - since >= glowMs()) {
    glows[key] = at
    d.about[target] = news
    delete d.handedOver[target]
    return
  }
  const waiting = d.next[target] ?? []
  const isSame = (n: News | undefined): boolean => n !== undefined && lookOf(target, n) === lookOf(target, news)
  if (waiting.some(isSame) || (isSame(d.about[target]) && at - since <= glowMs() / 2)) return
  d.next[target] = news.kind === 'needs-you' ? [news, ...waiting] : [...waiting, news]
}

/** Ends the glows that began at `at` once they have played, and begins what waited for that. */
function endLater(at: number): void {
  setTimeout(() => {
    // Not `at + ms`: a timer can be late, and the glow that comes now has all of its time.
    const over = Date.now()
    let goesOn = false
    change((d) => {
      for (const target of [...Object.keys(d.glowing), ...Object.keys(d.groupGlow).map((key) => heading(key as HeadingKey))]) {
        const [glows, key] = placeOf(d, target)
        if (glows[key] !== at) continue
        delete glows[key]
        delete d.handedOver[target]
        // No other row begins to glow while its crowd lasts.
        const isRow = !target.startsWith('#') && !isSeen(target)
        const [news, ...rest] = (d.next[target] ?? []).filter((n) => !isRow || !d.crowds[n.kind])
        delete d.next[target]
        if (!news) continue
        begin(d, target, news, over)
        if (rest.length > 0) d.next[target] = rest
        goesOn = true
      }
    })
    if (goesOn) endLater(over)
  }, glowMs())
}

/** A row or a heading that cannot be seen hands its glow to a heading that can (useGlow.ts). */
export function handOver(target: Target, to: HeadingKey): void {
  change((d) => {
    const [glows, key] = placeOf(d, target)
    const since = d.asked[target]
    const news = d.about[target]
    if (glows[key] === undefined || since === undefined || news === undefined) return
    if (!target.startsWith('#')) d.handedOver[target] = true
    else delete glows[key]
    begin(d, heading(to), news, since)
    if (!target.startsWith('#')) return
    for (const n of d.next[target] ?? []) begin(d, heading(to), n, since)
    delete d.next[target]
  })
}

// ---------- words ----------

let lastSaid = 0

/** Puts words into the screen reader's region, and takes them out once they can have been read. */
export function say(texts: string[]): void {
  if (texts.length === 0) return
  const lines = texts.map((text) => ({ id: ++lastSaid, text }))
  noticeStore.setState((s) => ({ said: [...s.said, ...lines] }))
  setTimeout(() => noticeStore.setState((s) => ({ said: s.said.filter((line) => !lines.includes(line)) })), READ_MS)
}

/** Says how many tickets a crowd has, if that was not said yet. */
function sayCrowd(kind: AlertKind): void {
  const crowd = noticeStore.getState().crowds[kind]
  const count = crowd?.tickets.length ?? 0
  if (!crowd || count <= crowd.said) return
  change((d) => (d.crowds[kind] = { ...crowd, said: count }))
  say([`${count === 1 ? '1 ticket needs' : `${count} tickets need`} ${kind === 'needs-you' ? 'you' : 'attention'}`])
}

function endCrowd(kind: AlertKind): void {
  sayCrowd(kind)
  change((d) => delete d.crowds[kind])
}

const crowdEnds: Partial<Record<AlertKind, ReturnType<typeof setTimeout>>> = {}

// ---------- notices ----------

/** Shows these now, all at the same moment. `openId`: the ticket on screen. */
function show(notices: Waiting[], openId: string | null, now: number): void {
  const ui = useUi.getState()
  const kinds = [...new Set(notices.map((n) => n.kind))]
  const earlier = noticeStore.getState().recent.filter((r) => now - r.at < CROWD_MS[r.kind])
  const recent = [...earlier, ...notices.map(({ ticketId, kind }) => ({ ticketId, kind, at: now }))]
  const ticketsOf = (kind: AlertKind): string[] => [...new Set(recent.filter((r) => r.kind === kind && isListed(r.ticketId)).map((r) => r.ticketId))]
  const crowded = kinds.filter((kind) => ticketsOf(kind).length > MOST)

  // One that was going on is over when fewer come, or when its time is up and the timer is late, as in a hidden window.
  for (const kind of kinds) {
    if (noticeStore.getState().crowds[kind] && !(crowded.includes(kind) && earlier.some((r) => r.kind === kind))) endCrowd(kind)
  }
  const begun = crowded.filter((kind) => !noticeStore.getState().crowds[kind])

  change((d) => {
    d.recent = recent
    for (const n of notices) delete d.held[n.ticketId]
    const dot = d.unread[openId ?? '']
    if (openId !== null && dot !== undefined) {
      d.glanced = { ticketId: openId, kind: dot, at: now }
      delete d.unread[openId]
    }
    for (const kind of crowded) {
      const crowd = d.crowds[kind] ?? { tickets: [], headings: [], said: 0 }
      const tickets = ticketsOf(kind)
      const keys = tickets.filter((id) => id !== openId && !isSeen(id)).map((id) => headingOf(ui, id))
      const headings = [...new Set([...crowd.headings, ...keys])]
      for (const key of headings.slice(crowd.headings.length)) begin(d, heading(key), { kind }, now)
      d.crowds[kind] = { tickets: [...new Set([...crowd.tickets, ...tickets])], headings, said: crowd.said }
    }
    for (const { ticketId: id, kind, thread } of notices) if (isListed(id) && (id === openId || isSeen(id) || !crowded.includes(kind))) begin(d, id, { kind, thread }, now)
  })
  endLater(now)

  say(notices.filter((n) => !n.wasSaid && !crowded.includes(n.kind)).map((n) => noticeWords(n, ui.tickets[n.ticketId])))
  for (const kind of begun) setTimeout(() => sayCrowd(kind), SETTLED_MS)
  for (const kind of crowded) {
    clearTimeout(crowdEnds[kind])
    crowdEnds[kind] = setTimeout(() => endCrowd(kind), CROWD_MS[kind])
  }
}

const threadOf = (n: Notice): string => (n.thread ? placeOfId(n.thread) : '')
/** Of one ticket, whether both are about the same thread. */
const isSameThread = (a: Notice, b: Notice): boolean => a.kind === 'new' && b.kind === 'new' && threadOf(a) === threadOf(b)

/** Of what waits, a question is shown first. */
const questionsFirst = (list: Waiting[]): Waiting[] => list.toSorted((a, b) => Number(b.kind === 'needs-you') - Number(a.kind === 'needs-you'))

/** How many dialogs lie over the page, and who wants to know when one goes. */
const openDialogs = create<{ count: number }>()(() => ({ count: 0 }))
/** Whether one does: the notes at the window's corner wait for its end. */
export const useDialogOpen = (): boolean => openDialogs((s) => s.count > 0)
const onUncovered = new Set<() => void>()
/** A dialog opens. Returns how to say that it is gone. */
export function coversPage(): () => void {
  lookAway()
  openDialogs.setState((s) => ({ count: s.count + 1 }))
  return () => {
    openDialogs.setState((s) => ({ count: s.count - 1 }))
    onUncovered.forEach((heard) => heard())
  }
}

/**
 * Takes in what main tells. `visible`: somebody can see the window; else there is only the dot, and the glow waits for the next
 * call that is. `selectedId`: the ticket on screen, so null behind Settings or Worktrees; under a dialog what is told of it waits
 * too. An empty batch lets what waited glow.
 */
export function receive(batch: Notice[], { visible, selectedId, now }: { visible: boolean; selectedId: string | null; now: number }): void {
  const { held, unread } = noticeStore.getState()
  // Nothing comes or waits, and the ticket on screen has no dot, which is there while it was told of something nobody could see.
  if (batch.length === 0 && Object.keys(held).length === 0 && !(selectedId !== null && selectedId in unread)) return
  change((d) => {
    // A question that is over is no news to show any more, as main drops its banner. A plain dot stays: the ticket was not looked at.
    for (const [id, list] of Object.entries(d.held)) {
      d.held[id] = list.filter((n) => n.kind !== 'needs-you' || stillAsks(id))
      if (d.held[id].length === 0) delete d.held[id]
    }
    for (const told of batch) {
      // Main may tell of one that is hidden by now.
      const n = { ...told, ticketId: shownFor(useUi.getState(), told.ticketId) ?? told.ticketId }
      const asks = stillAsks(n.ticketId)
      if (n.quiet) {
        // The dot alone: it neither waits to be shown nor counts for a crowd.
        d.unread[n.ticketId] ??= 'new'
        d.hasMessage[n.ticketId] = true
        continue
      }
      // Without a dot all that was before has been looked at.
      if (!(n.ticketId in d.unread)) delete d.hasMessage[n.ticketId]
      if (n.kind === 'new') d.hasMessage[n.ticketId] = true
      if (d.unread[n.ticketId] !== 'needs-you' || !asks) d.unread[n.ticketId] = n.kind
      // Of what waits, the latest of each thread; and of Claude's own news the latest, beside a question that is still open.
      const stays = (h: Waiting): boolean => (h.kind === 'new' ? !isSameThread(h, n) : n.kind === 'new' || (asks && h.kind === 'needs-you' && n.kind !== 'needs-you'))
      d.held[n.ticketId] = [...(d.held[n.ticketId] ?? []).filter(stays), n]
    }
  })
  if (!visible) return
  const isCovered = openDialogs.getState().count > 0 && selectedId !== null
  const waiting = Object.entries(noticeStore.getState().held).filter(([id]) => !isCovered || (id !== selectedId && !isSeen(id)))
  show(waiting.flatMap(([, list]) => questionsFirst(list)), isCovered ? null : selectedId, now)
}

/** The person has the ticket on screen. Not so while something of it still waits to be shown: they are away, or it is under a dialog. */
export function markSeen(ticketId: string): void {
  const { unread, held } = noticeStore.getState()
  if (ticketId in unread && !(ticketId in held)) change((d) => delete d.unread[ticketId])
}

/**
 * The person has looked at the ticket in its own window. What waited to be shown here is no news any more either, but for a message of
 * Slack: its words stand on the page alone, which can be there too (`isWhole`).
 */
export function seenElsewhere(ticketId: string, isWhole = false): void {
  const { unread, held } = noticeStore.getState()
  if (!(ticketId in unread) && !(ticketId in held)) return
  const messages = isWhole ? [] : (held[ticketId] ?? []).filter((n) => n.kind === 'new')
  change((d) => {
    if (messages.length > 0) d.held[ticketId] = messages
    else delete d.held[ticketId]
    if (!isWhole && ticketId in d.unread && ticketId in d.hasMessage) d.unread[ticketId] = 'new'
    else delete d.unread[ticketId]
    if (d.glanced?.ticketId === ticketId && d.glanced.kind !== 'new') d.glanced = null
  })
}

/**
 * The open ticket is on screen no more. When its news had only just come there, it was not looked at: after a click on a banner,
 * which can choose another ticket a moment after the window has the focus, or on a short visit. Once it is back, that begins anew.
 */
function takeBack(left: string, now: number): void {
  const { glanced } = noticeStore.getState()
  if (glanced?.ticketId !== left || now - glanced.at >= GLANCE_MS || !isListed(left)) return
  change((d) => {
    d.unread[left] ??= glanced.kind === 'needs-you' && !stillAsks(left) ? 'new' : glanced.kind
    d.glanced = null
  })
}

/** Nobody sees the open ticket for now: the window lost the focus, the screen is locked, or a dialog lies over it. */
function lookAway(): void {
  const openId = selectOpenTicket(useUi.getState())
  if (openId !== null) takeBack(openId, Date.now())
}

/** The crowd with these tickets. Fewer than it had need no words; one that comes to them later does. */
const crowdOf = (crowd: Crowd, tickets: string[]): Crowd => ({ ...crowd, tickets, said: Math.min(crowd.said, tickets.length) })

/**
 * The messages of a ticket ask for nothing any more: it was answered, or it is done. Its dot goes, what waits to be shown, and its
 * place in a crowd. What Claude did stays, as nobody looked at it, and a glow that plays goes on to its end.
 */
function settle(d: NoticeState, id: string): void {
  const isNews = (n: News): boolean => n.kind !== 'new'
  if (d.unread[id] === 'new') delete d.unread[id]
  for (const map of [d.held, d.next] as Array<Record<string, News[]>>) {
    const rest = (map[id] ?? []).filter(isNews)
    if (rest.length > 0) map[id] = rest
    else delete map[id]
  }
  if (d.glanced?.ticketId === id && d.glanced.kind === 'new') d.glanced = null
  d.recent = d.recent.filter((r) => r.ticketId !== id || r.kind !== 'new')
  if (d.crowds.new) d.crowds.new = crowdOf(d.crowds.new, d.crowds.new.tickets.filter((x) => x !== id))
}

/**
 * The tickets without a session for which that has just become so. By the change and not by how they are: a ticket that never waited
 * has news too, and keeps it.
 */
function settled(s: UiState, prev: UiState): string[] {
  const { unread, held, next, recent, crowds, glanced } = noticeStore.getState()
  const ids = new Set([...Object.keys({ ...unread, ...held, ...next }), ...recent.map((r) => r.ticketId), ...(crowds.new?.tickets ?? []), ...(glanced ? [glanced.ticketId] : [])])
  return [...ids].filter((id) => {
    const [t, was] = [s.tickets[id], prev.tickets[id]]
    return t !== undefined && was !== undefined && t !== was && t.sessionId === undefined && ((t.done && !was.done) || (isWaiting(was) && !isWaiting(t)) || (isToGroup(was, Date.now()) && !isToGroup(t, Date.now()) && !isWaiting(t)))
  })
}

// ---------- merged tickets ----------

/** Nothing is known of the ticket's news any more. */
function forget(d: NoticeState, id: string): void {
  for (const map of [d.unread, d.hasMessage, d.held, d.glowing, d.about, d.asked, d.next, d.handedOver]) delete map[id]
}

/**
 * `t` has a row of its own again, after `home` stood for it: the news about its threads goes with it, its dot and what waits to be shown. `home`
 * keeps the dot while somebody waits there too, as nobody knows of whom else it told.
 */
function giveBack(d: NoticeState, t: Ticket, home: string): void {
  const isIts = (n: Pick<News, 'thread'> | undefined): boolean => n?.thread !== undefined && threadWith(t, n.thread) !== undefined
  const held = d.held[home] ?? []
  const its = held.filter(isIts)
  if (its.length > 0) {
    d.held[t.id] = its.map((n) => ({ ...n, ticketId: t.id }))
    d.held[home] = held.filter((n) => !isIts(n))
    if (d.held[home].length === 0) delete d.held[home]
  }
  if (home in d.unread && (its.length > 0 || isIts(d.about[home]))) {
    d.unread[t.id] ??= 'new'
    d.hasMessage[t.id] = true
  }
}

/**
 * The news of `from`, which left the list for `home`, goes with it: its dot, what waits to be shown, and its glow, which goes on
 * from where it is. Whatever news `home` has of its own stays. When `home` is on screen, what was not looked at yet is new to what
 * is seen there, so it waits to be shown as if it had just come, but for its words. The caller lets it (`receive`).
 */
function move(d: NoticeState, from: Ticket, home: string, isOnScreen: boolean, now: number): void {
  const { id } = from
  const [dot, since, news, held = []] = [d.unread[id], d.glowing[id], d.about[id], d.held[id]]
  const later = [...(news && since !== undefined ? [news] : []), ...(d.next[id] ?? [])]
  // Without a notice that says it, the thread it is about is its own.
  const thread = news?.thread ?? (from.slack && threadIdOf(from.slack))
  const arrives: Waiting[] = isOnScreen && dot !== undefined ? [{ ticketId: home, kind: 'new', ...(thread && { thread }), wasSaid: true }] : []
  const waits: Waiting[] = []
  for (const n of [...(d.held[home] ?? []), ...held, ...arrives]) if (!waits.some((x) => isSameThread(x, n))) waits.push({ ...n, ticketId: home })
  if (waits.length > 0) d.held[home] = waits
  // A question would be of a session, which ends with the ticket.
  if (dot !== undefined) {
    if (!(home in d.unread)) delete d.hasMessage[home]
    if (id in d.hasMessage) d.hasMessage[home] = true
    d.unread[home] ??= dot === 'needs-you' ? 'new' : dot
  }
  if (since !== undefined && arrives.length === 0) {
    if (d.glowing[home] === undefined) {
      d.glowing[home] = since
      d.about[home] = news ?? { kind: 'new' }
      d.asked[home] = d.asked[id] ?? since
      if (d.next[id]) d.next[home] = d.next[id]
    } else for (const n of later) begin(d, home, n, now)
  }
  if (d.glanced?.ticketId === id) d.glanced = { ...d.glanced, ticketId: home }
  d.recent = d.recent.map((r) => (r.ticketId === id ? { ...r, ticketId: home } : r))
  for (const [kind, crowd] of Object.entries(d.crowds) as Array<[AlertKind, Crowd]>) {
    d.crowds[kind] = crowdOf(crowd, [...new Set(crowd.tickets.map((x) => (x === id ? home : x)))])
  }
}

/** These tickets left the list, and take their news to the ones they went into. `letIn`: something waits to be shown. */
function takeAlong(s: UiState, left: string[], letIn: () => void): void {
  const now = Date.now()
  const openId = selectOpenTicket(s)
  let arrived = false
  change((d) => {
    for (const id of left) {
      const home = s.tickets[shownFor(s, id) ?? '']
      const from = s.merged[id]
      // One that is done, also after this, or that has no session and waits for nothing: all of it is answered. One that is gone went nowhere.
      if (home && from && !home.done && (home.sessionId !== undefined || isWaiting(home))) {
        move(d, from, home.id, home.id === openId, now)
        arrived ||= home.id === openId
      }
      forget(d, id)
    }
  })
  endLater(now)
  if (arrived) letIn()
}

/** Subscribes the window to main's notices. Returns how to stop. */
export function listenForNotices(api: Pick<TdApi, 'system'>): () => void {
  // Main said that nobody sees the app while this window had the focus: the screen is locked, and a focus event says nothing. Main
  // tells of the lock and of the unlock; should it not of that, the person has been here once the window loses the focus.
  let locked = false
  const take = (batch: Notice[], visible: boolean): void => {
    // The event behind a notice came before it, and may still wait for the next frame, which a hidden window does not draw. It
    // decides in which group the row stands, and whether a question that waited here is over.
    flushEvents()
    receive(batch, { visible, selectedId: selectOpenTicket(useUi.getState()), now: Date.now() })
  }
  const onFocus = (): void => {
    if (!locked) take([], true)
  }
  const onBlur = (): void => {
    locked = false
    lookAway()
  }
  window.addEventListener('focus', onFocus)
  window.addEventListener('blur', onBlur)
  const isInFront = (): boolean => !locked && document.hasFocus()
  const onPage = (): void => {
    if (isInFront()) take([], true)
  }
  onUncovered.add(onPage)
  const offs = [
    api.system.onNotices((batch, inFront) => {
      locked = !inFront && document.hasFocus()
      if (!inFront) lookAway()
      take(batch, inFront)
    }),
    // A question that is over is plain news: nobody asks any more. A message that was answered is none. The news of a ticket that is no
    // longer listed goes along with it.
    useUi.subscribe((s, prev) => {
      const wasOpen = selectOpenTicket(prev)
      if (wasOpen !== null && wasOpen !== selectOpenTicket(s)) takeBack(wasOpen, Date.now())
      if (s.tickets === prev.tickets && s.status === prev.status && s.running === prev.running) return
      const { unread, held, glowing } = noticeStore.getState()
      const over = Object.keys(unread).filter((id) => unread[id] === 'needs-you' && !stillAsks(id))
      if (over.length > 0) change((d) => over.forEach((id) => (d.unread[id] = 'new')))
      if (s.tickets !== prev.tickets) {
        const back = Object.values(s.tickets).filter((t) => !(t.id in prev.tickets) && t.id in prev.merged)
        if (back.length > 0) change((d) => back.forEach((t) => giveBack(d, t, shownFor(prev, t.id) ?? t.id)))
      }
      const quiet = s.tickets === prev.tickets ? [] : settled(s, prev)
      if (quiet.length > 0) change((d) => quiet.forEach((id) => settle(d, id)))
      const left = Object.keys({ ...unread, ...held, ...glowing }).filter((id) => id in prev.tickets && !(id in s.tickets))
      if (left.length > 0) takeAlong(s, left, onPage)
    })
  ]
  return () => {
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('blur', onBlur)
    onUncovered.delete(onPage)
    offs.forEach((off) => off())
  }
}
