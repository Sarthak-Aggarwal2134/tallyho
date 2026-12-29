// The threads of a ticket in Slack and Teams, to read: an opened ticket shows them before the start, and folded in its header after that.
// Every word of it is other people's (M10) and only ever text; main decides again which of its links it opens.
import { createContext, useContext, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type JSX, type MouseEvent } from 'react'
import { appName, appNames, ownAppName, type AppName } from '@shared/appName'
import { placeOfId, threadIdOf, type ThreadId } from '@shared/sameWork'
import { keepPlaces, slackConversation, slackThreads, type ShownThread, type SlackEntry } from '@shared/slackConversation'
import { MESSAGE_TS_PATTERN, parseSlackLink, PLACE_ID_PATTERN } from '@shared/slackLink'
import { groupName } from '@shared/slackGroups'
import { slackAbout, slackSource, threadOf } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { unreadMessage } from '@shared/todo'
import { useLook, useNewsThread } from '../notices/useGlow'
import { useFoundOn, type FoundAt } from '../search/foundStore'
import { TodoButton } from '../tickets/TodoButton'
import { useUi } from '../store'
import { useNow } from '../watcher/useNow'
import { restSentence } from '../watcher/whatIsRead'
import { CutNote, MessageText, useOpenLink } from './MessageText'
import { useOriginal } from './OriginalSwitch'
import { replyAt } from './replyStore'
import { SlackReply, useHasReply } from './SlackReply'
import { SplitButton, SplitFailure, SplitNote, useSplits, type Split } from './splitThread'

/** Whether it is the thread that a notice is about. */
function isAbout({ ticket: { slack } }: ShownThread, told: ThreadId): boolean {
  const id = slack && threadIdOf(slack)
  return id !== undefined && placeOfId(id) === placeOfId(told)
}

/** Whether opening the ticket is reading its conversation: it is from Slack, and Claude has not begun to work on it. */
export const opensOnSlack = (t: Ticket): boolean => t.source === 'slack' && t.sessionId === undefined

/** The apps that the threads of a ticket are from. When the last one has left, those that it had: what became of it is still said there. */
export function useThreadApps(ticket: Ticket): AppName[] {
  const apps = appNames(slackThreads(ticket).flatMap((x) => x.ticket.slack ?? []))
  const [kept, setKept] = useState(apps)
  if (apps.length === 0 || apps.join() === kept.join()) return kept
  setKept(apps)
  return apps
}

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const fullTime = (at: number): string => new Date(at).toLocaleString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const shortDay = (at: number): string => new Date(at).toLocaleDateString([], { day: 'numeric', month: 'short' })

function dayName(at: number, now: number): string {
  const day = new Date(at)
  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (day.toDateString() === new Date(now).toDateString()) return 'Today'
  if (day.toDateString() === yesterday.toDateString()) return 'Yesterday'
  const thisYear = day.getFullYear() === new Date(now).getFullYear()
  return day.toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', ...(!thisYear && { year: 'numeric' }) })
}

/** On its own, so that midnight changes "Today" and nothing else renders for the clock. */
function Day({ at }: { at: number }) {
  return dayName(at, useNow())
}

/** The time beside the author. A reply on another day than the message above it has the date too. */
function When({ entry: { at, savedAt }, dated }: { entry: SlackEntry; dated: boolean }) {
  if (at === undefined) {
    return (
      <span className="slack-time" title={savedAt === undefined ? undefined : `The app saved it on ${fullTime(savedAt)}`}>
        without a time
      </span>
    )
  }
  return (
    <time className="slack-time" dateTime={new Date(at).toISOString()} title={fullTime(at)}>
      {dated ? `${shortDay(at)}, ${clock(at)}` : clock(at)}
    </time>
  )
}

/** Messages are shown as the app saved them (OriginalSwitch.tsx). */
const IsOriginal = createContext(false)

/** Whose conversation it is. */
const ShownTicket = createContext<Ticket | null>(null)

/** The message that a search led to, in the thread that has it. */
const FoundEntry = createContext<Pick<FoundAt, 'entry' | 'since'> | null>(null)
/** The same for all threads of the ticket. */
const FoundThread = createContext<FoundAt | null>(null)

/** Puts this one message in To do. A text without a time has no button: nothing would tell it from another. */
function MessageTag({ entryId, onError }: { entryId: string; onError(message: string | null): void }) {
  const ticket = useContext(ShownTicket)
  const messageTs = MESSAGE_TS_PATTERN.test(entryId) ? entryId : ticket && unreadMessage(ticket)
  return ticket && messageTs ? <TodoButton ticket={ticket} messageTs={messageTs} className="slack-todo" onError={onError} /> : null
}

/**
 * One message. `under`: it is a reply that stands under the message its thread began with. `onSplit`: gives the thread that begins
 * here a ticket of its own, where that can be done, and `split` is what became of it.
 */
function Message({ entry, under = false, split, onSplit }: { entry: SlackEntry; under?: boolean; split?: Split; onSplit?(): void }) {
  const { error, setError, open } = useOpenLink()
  const isOriginal = useContext(IsOriginal)
  const ticket = useContext(ShownTicket)
  const { author, mine, at, asked, groups = [], head, begins, inThread, replies } = entry
  const names = useUi((s) => s.settings?.groupNames)
  const found = useContext(FoundEntry)
  const glow = useLook(found?.entry === entry.id ? found.since : undefined, false, entry.id)
  // Isolated, so that a right-to-left name does not change the order of what stands beside it.
  const who = <bdi className="slack-who">{mine ? 'You' : (author ?? 'Someone')}</bdi>
  const when = <When entry={entry} dated={under && begins === 'day'} />
  const isKnown = at !== undefined || mine || author !== undefined
  const action = onSplit && (
    <>
      <SplitButton split={split} onSplit={onSplit} />
      <SplitFailure split={split} />
    </>
  )
  return (
    <li className={`slack-item${head || at === undefined ? ' is-apart' : ''}`}>
      {begins !== undefined && !under && (
        <>
          <div className="slack-divider">{begins === 'untimed' ? 'Earlier, without a time' : at !== undefined && <Day at={at} />}</div>{' '}
        </>
      )}
      <div className={`slack-message${mine ? ' is-mine' : ''}${asked ? ' is-asked' : ''} ${glow.className}`.trimEnd()} style={glow.style} data-asked={asked || undefined} data-entry={entry.id}>
        {head ? (
          <div className="slack-head">
            {who} {when}
            {inThread && <> <span className="slack-in-thread">in a thread</span></>}
            {asked && <> <span className="slack-asked">Asked you</span></>}
            {!asked && groups.length > 0 && <> <span className="slack-asked-group" dir="auto">Asked {[...new Set(groups.map((id) => groupName(id, names)))].join(', ')}</span></>}
            {replies.length === 0 && action && <> {action}</>}
          </div>
        ) : (
          isKnown && (
            <span className="sr-only">
              {who} {when}
            </span>
          )
        )}{' '}
        {isOriginal ? (
          <pre className="slack-original" dir="auto">
            {entry.raw.trim() === '' ? entry.parts.map((p) => p.text).join('') : entry.raw}
          </pre>
        ) : (
          <MessageText parts={entry.parts} onOpen={open} title={head || at === undefined ? undefined : fullTime(at)} />
        )}
        {entry.cut && <CutNote app={ownAppName(ticket ?? {})} url={entry.cut.url} onOpen={open} />}
        <MessageTag entryId={entry.id} onError={setError} />
        {error && (
          <p className="inline-error small" role="alert">
            {error}
          </p>
        )}
      </div>
      {replies.length > 0 && (
        <div className="slack-replies">
          <div className="slack-head">
            <span className="slack-in-thread" aria-hidden="true">
              in thread
            </span>{' '}
            {action}
          </div>
          <ol className="slack-list" aria-label="in thread">
            {replies.map((r) => (
              <Message key={r.id} entry={r} under />
            ))}
          </ol>
        </div>
      )}
    </li>
  )
}

function RestNote({ ticket, count }: { ticket: Ticket; count: number }): JSX.Element {
  const settings = useUi((s) => s.settings)
  const watcher = useUi((s) => s.watcher)
  return <p className="slack-more muted small">{restSentence(settings, watcher, count, ownAppName(ticket))}</p>
}

/** One conversation. A ticket with several shows one of these for each. */
export function SlackThread({ ticket }: { ticket: Ticket }): JSX.Element | null {
  const { entries, count, partial } = useMemo(() => slackConversation(ticket), [ticket])
  const about = useMemo(() => slackAbout(ticket), [ticket])
  const { splits, split } = useSplits(ticket.id)
  if (!about) return null
  const { where, direct } = about
  const channelId = ticket.slack && (threadOf(ticket.slack)?.channelId ?? ticket.slack.channelId)
  const items = entries.map((e) => {
    const { splits: threadTs } = e
    const onSplit = threadTs !== undefined && channelId !== undefined ? () => split(threadTs, { channelId, threadTs }) : undefined
    return { id: e.id, item: <Message key={e.id} entry={e} split={splits[threadTs ?? '']} onSplit={onSplit} /> }
  })
  // A thread that has left, mostly for a ticket of its own: that is said where it began.
  for (const [ts, its] of Object.entries(splits)) {
    if (entries.some((e) => e.splits === ts)) continue
    const at = items.findIndex((x) => x.id > ts)
    const note = { id: ts, item: <li key={`split-${ts}`} className="slack-item is-apart"><SplitNote split={its} /></li> }
    items.splice(at < 0 ? items.length : at, 0, note)
  }
  const label = !direct ? `Messages in ${where}` : where === 'Direct message' ? 'Direct messages' : `Direct messages with ${where}`
  return (
    <div className="slack-thread">
      <ol className="slack-list" aria-label={label}>
        <ShownTicket value={ticket}>{items.map((x) => x.item)}</ShownTicket>
      </ol>
      {partial && <RestNote ticket={ticket} count={count} />}
    </div>
  )
}

/** One of several threads, or one that is attached or joined to the ticket: who and where, and what can be done with it, over what was said. */
function Section({ thread, split, onSplit, isNews, glow, reply }: { thread: ShownThread; split?: Split; onSplit(): void; isNews: boolean; glow?: { className: string; style?: CSSProperties }; reply?: { isOpen: boolean; isBelow: boolean; onToggle(): void } }) {
  const { key: threadKey, ticket, ref, of } = thread
  const found = useContext(FoundThread)
  const { error, open } = useOpenLink()
  const nameId = useId()
  const about = useMemo(() => slackAbout(ticket), [ticket])
  // The own thread of the page's ticket has its link in the header.
  const its = ref ?? of?.slack
  const link = its && parseSlackLink(its.permalink) ? its.permalink : undefined
  const app = its && appName(its)
  const at = useMemo(() => replyAt(thread), [thread])
  const hasReply = useHasReply(at)
  const canSplit = ref !== undefined && PLACE_ID_PATTERN.test(ref.channelId ?? '') && MESSAGE_TS_PATTERN.test(ref.threadTs)
  return (
    <section className={`slack-section ${glow?.className ?? ''}`.trimEnd()} style={glow?.style} aria-labelledby={nameId} data-news={isNews || undefined} data-thread={threadKey}>
      <div className="slack-source">
        <h2 id={nameId} dir="auto">
          {about && slackSource(about)}
        </h2>
        <div className="slack-actions">
          {link !== undefined && (
            <button type="button" className="slack-action" title={link} aria-describedby={nameId} onClick={() => open(link)}>
              Open in {app}
            </button>
          )}
          {canSplit && <SplitButton split={split} about={nameId} onSplit={onSplit} />}
        </div>
        {/* Not among the actions, which would make way for it. */}
        <SplitFailure split={split} />
        {error && (
          <p className="inline-error small" role="alert">
            {error}
          </p>
        )}
      </div>
      <FoundEntry value={found?.thread === threadKey ? found : null}>
        <SlackThread ticket={ticket} />
      </FoundEntry>
      {reply && at && (
        <div className="reply-fold">
          <button type="button" className="btn btn-small btn-ghost" aria-expanded={reply.isOpen} aria-describedby={nameId} onClick={reply.onToggle}>
            {reply.isOpen ? 'Fold the answer' : hasReply ? 'Reply (not sent yet)' : 'Reply'}
          </button>
          {reply.isOpen && !reply.isBelow && <SlackReply thread={thread} at={at} isOpened />}
        </div>
      )}
    </section>
  )
}

/**
 * The field for an answer that is open: one at a time, so that nobody writes into another thread than he thinks. `key`: of its thread.
 * `isBelow`: it stands below all that scrolls, as that of a thread alone does, and stays there when a second thread comes: moved, it
 * would lose the keyboard.
 */
interface OpenField {
  key: string
  isBelow: boolean
}

/**
 * All threads of a ticket, one under the other. Its own one alone needs no heading: the ticket's title says who and where. `isRead`:
 * someone reads them, and nothing comes in above.
 */
function Threads({ ticket, isRead, glow, field, setField, onSplit }: { ticket: Ticket; isRead: boolean; glow?: { className: string; style?: CSSProperties }; field: OpenField | null; setField(next: OpenField | null): void; onSplit?(): void }) {
  const byKey = useMemo(() => new Map(slackThreads(ticket).map((x) => [x.key, x])), [ticket])
  const { splits, split } = useSplits(ticket.id)
  const told = useNewsThread(ticket.id)
  const [places, setPlaces] = useState(() => keepPlaces([], [...byKey.values()], false))
  if ([...byKey.keys()].some((key) => !places.includes(key))) setPlaces(keepPlaces(places, [...byKey.values()], isRead))
  const found = useContext(FoundThread)
  const threads = places.flatMap((key) => byKey.get(key) ?? [])
  const [only] = threads
  /** An open field stands under its thread. It stays there too when the other threads leave. */
  const isUnder = field !== null && !field.isBelow && field.key === only?.key
  if (only && !only.ref && !only.of && !isUnder && threads.length === 1 && Object.keys(splits).every((key) => byKey.has(key))) {
    return (
      <FoundEntry value={found}>
        <SlackThread ticket={only.ticket} />
      </FoundEntry>
    )
  }
  // The one that the notice is about; when the ticket does not have that one, none. Only when the notice does not say it, the one that
  // asked last is the most likely, else the first.
  const toldThread = told && threads.find((x) => isAbout(x, told))
  const news = threads.length > 1 ? (told ? toldThread : threads.reduce((a, b) => ((b.lastAsk ?? '') > (a.lastAsk ?? '') ? b : a))) : undefined
  const items = places.map((key) => {
    const thread = byKey.get(key)
    const its = splits[key]
    if (!thread) return its && <SplitNote key={key} split={its} />
    const { ref, of } = thread
    const onItsSplit = (): void => {
      onSplit?.()
      split(key, { channelId: ref?.channelId ?? '', threadTs: ref?.threadTs ?? '' }, of?.id)
    }
    return <Section key={key} thread={thread} split={its} onSplit={onItsSplit} isNews={thread === news} glow={thread === news ? glow : undefined} {...((threads.length > 1 || isUnder) && { reply: { isOpen: field?.key === key, isBelow: field?.isBelow === true, onToggle: () => setField(field?.key === key ? null : { key, isBelow: false }) } })} />
  })
  return <>{items}</>
}

/** How much of a thread is enough to see it glow: about the line that says who and where. A few pixels at the edge show nothing. */
const IN_SIGHT_PX = 24

/** What stays in sight above the ask: the day, or the end of the message before it. Not at the cost of the ask's own end. */
function peekOf(area: number, ask: number): number {
  return Math.min(40, ask <= area ? area - ask : area / 5)
}

/** Who and where stay above a thread while it scrolls, and cover what is under them: how much of it, where this message stands. */
const coveredAt = (message: Element | null): number => message?.closest('.slack-section')?.querySelector('.slack-source')?.getBoundingClientRect().height ?? 0

/**
 * Where a ticket's conversation scrolls, alone: what is around it stays. It opens on the latest ask that waits, or on the
 * latest message, and keeps that in view, also when a new one comes or the terminal below opens, until someone scrolls. Of several
 * threads it opens on the first, which waits if any does.
 * Keyed by ticket by its parents. `className` and `style`: how it glows for a new message (useGlow). `onSplit`: a thread is being
 * given a ticket of its own, and what comes of it is said here, also when it was the last one.
 */
export function SlackArea({ ticket, id, className = '', style, onSplit }: { ticket: Ticket; id?: string; className?: string; style?: CSSProperties; onSplit?(): void }) {
  const area = useRef<HTMLDivElement>(null)
  const isOriginal = useOriginal(ticket.id)
  const found = useFoundOn(ticket.id)
  const apps = useThreadApps(ticket)
  /** Where it was last put, and how high it and its content were then. Null once someone has scrolled. */
  const placed = useRef<{ top: number; height: number; content: number } | null>({ top: 0, height: 0, content: 0 })
  const [isRead, setIsRead] = useState(false)
  /** Of several threads the one that has the news glows, if it is in sight: else all of them do, so that it is seen. */
  const [glowsWhole, setGlowsWhole] = useState(true)
  useLayoutEffect(() => {
    const el = area.current
    const news = el?.querySelector('[data-news]')
    if (!el || !news || className === '') return setGlowsWhole(true)
    // In a low window the main area scrolls too, and cuts the conversation off.
    const boxes = [news, el, el.closest('.main')].flatMap((x) => x?.getBoundingClientRect() ?? [])
    setGlowsWhole(Math.min(...boxes.map((b) => b.bottom)) - Math.max(...boxes.map((b) => b.top)) < IN_SIGHT_PX)
  }, [className])
  function hold(): void {
    placed.current = null
    setIsRead(true)
  }
  function place(): void {
    const el = area.current
    if (!el) return
    // So that Tab, too, brings nothing under who and where, which take more lines in a narrow window and when something failed.
    const heights = [...el.querySelectorAll('.slack-source')].map((x) => x.getBoundingClientRect().height)
    el.style.setProperty('--slack-covered', `${Math.ceil(Math.max(0, ...heights))}px`)
    if (!placed.current) return
    const asked = el.querySelector('[data-asked]')
    const ask = asked?.getBoundingClientRect()
    const covered = coveredAt(asked)
    const end = el.querySelectorAll('.slack-section').length > 1 ? 0 : el.scrollHeight
    /** From the beginning of all that scrolls. */
    const top = ask ? el.scrollTop + ask.top - el.getBoundingClientRect().top : 0
    // With a heading or more above it, what stands there is seen too, if there is room.
    const isSeenFromTheTop = ask !== undefined && covered > 0 && top + ask.height <= el.clientHeight
    // The element's own position and not scrollIntoView, which would scroll the page around it too.
    el.scrollTop = !ask ? end : isSeenFromTheTop ? 0 : top - covered - peekOf(el.clientHeight - covered, ask.height)
    placed.current = { top: el.scrollTop, height: el.clientHeight, content: el.scrollHeight }
  }
  /** Whoever presses a button in here is reading there: nothing moves away from it. */
  function onClick(e: MouseEvent): void {
    if (e.target instanceof Element && e.target.closest('button')) hold()
  }
  function onScroll(): void {
    const el = area.current
    const was = placed.current
    if (!el || !was) return
    // The browser itself scrolls when the room or the content changes. Someone does it while both stay as they are.
    if (el.clientHeight !== was.height || el.scrollHeight !== was.content) place()
    else if (Math.abs(el.scrollTop - was.top) > 1) hold()
  }
  useLayoutEffect(() => {
    place()
    if (!area.current || typeof ResizeObserver !== 'function') return
    const size = new ResizeObserver(() => place())
    for (const box of [area.current, ...area.current.children]) size.observe(box)
    return () => size.disconnect()
  }, [ticket])
  // After it was put on the ask: whoever comes from the search wants the message that was found, and nothing moves away from that.
  useLayoutEffect(() => {
    const el = area.current
    if (!el || !found) return
    const isIt = (m: HTMLElement): boolean => m.dataset['entry'] === found.entry && (m.closest<HTMLElement>('[data-thread]')?.dataset['thread'] ?? found.thread) === found.thread
    const message = [...el.querySelectorAll<HTMLElement>('[data-entry]')].find(isIt)
    if (!message) return
    const [covered, box] = [coveredAt(message), message.getBoundingClientRect()]
    el.scrollTop += box.top - el.getBoundingClientRect().top - covered - peekOf(el.clientHeight - covered, box.height)
    hold()
  }, [found])
  // One thread has its field below what scrolls, always in sight. Several have one each, folded (`Threads`), but for the one that was
  // open when the second came.
  const threads = useMemo(() => slackThreads(ticket), [ticket])
  const [field, setField] = useState<OpenField | null>(null)
  const [only] = threads
  if (only && threads.length === 1 && field?.key !== only.key) setField({ key: only.key, isBelow: true })
  const below = field?.isBelow ? threads.find((x) => x.key === field.key) : undefined
  const at = useMemo(() => below && replyAt(below), [below])
  return (
    <>
      {/* A stop for Tab of its own: with a link inside, the browser would not make it one, and the keys could not scroll it. */}
      <div
        ref={area}
        id={id}
        className={`slack-area ${glowsWhole ? className : ''}`.trimEnd()}
        style={glowsWhole ? style : undefined}
        role="region"
        data-tour="conversation"
        aria-label={apps.length === 1 ? `${apps[0]} conversation` : 'Conversation'}
        tabIndex={0}
        onScroll={onScroll}
        onClick={onClick}
      >
        <IsOriginal value={isOriginal}>
          <FoundThread value={found}>
            <Threads ticket={ticket} isRead={isRead} glow={glowsWhole ? undefined : { className, style }} field={field} setField={setField} onSplit={onSplit} />
          </FoundThread>
        </IsOriginal>
      </div>
      {below && at && <SlackReply key={below.key} thread={below} at={at} isApart={threads.length > 1} />}
    </>
  )
}
