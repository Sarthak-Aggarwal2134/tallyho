import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type RefObject } from 'react'
import type { AlertKind } from '@shared/alerts'
import type { ThreadId } from '@shared/sameWork'
import type { Ticket } from '@shared/ticket'
import { isPhone } from '../shell/usePhone'
import { selectColumns, selectFlipFace, selectLayout, selectOnScreen, useUi, type FlipState, type UiState } from '../store'
import type { HeadingId } from '../tickets/folders'
import { restingRect } from '../util/useListMotion'
import { reducesMotion } from '../util/useMediaQuery'
import { handOver, noticeStore, type HeadingKey } from './noticeStore'

/** Where a ticket can glow: its row, or a part of it while it is open. */
export type GlowPart = 'row' | 'terminal' | 'status' | 'conversation'

export interface Glow {
  /** For the element that glows (styles/notices.css); empty while it does not. */
  className: string
  style?: CSSProperties
}

/** The part of the open ticket that a notice is about, or the one that can be seen in its place. */
function partOf(kind: AlertKind | undefined, s: FlipState & Pick<UiState, 'settings' | 'phoneTerminalOpen'>): GlowPart {
  // Of a ticket that has a column there is nothing else on screen.
  if (selectColumns(s).length > 0) return 'terminal'
  const phone = isPhone()
  const flip = !phone && selectLayout(s) === 'flip'
  // Below 900 px the open terminal lies over the page, and in Flip only one face is seen.
  if (phone ? s.phoneTerminalOpen : flip && selectFlipFace(s) === 'terminal') return 'terminal'
  if (kind === 'needs-you') return flip ? 'status' : 'terminal'
  return kind === 'finished' ? 'status' : 'conversation'
}

/** `of`: whose glow it is. What shows one ticket after the other has a new element for each. */
export function useLook(since: number | undefined, needsYou: boolean, of: string): Glow {
  // How long it has played already, once for each element: a row that changes group is a new one, and one that is opened glows on
  // at another part. Worked out anew while it plays, it would make the glow jump.
  const played = useMemo(() => (since === undefined ? 0 : Math.max(0, Date.now() - since)), [since, of])
  // A glow can follow another on the same element without a frame between them. The browser starts an animation again only under
  // another name, so they take turns between two that are the same.
  const turn = useRef({ since, again: false })
  if (since !== undefined && since !== turn.current.since) turn.current = { since, again: !turn.current.again }
  if (since === undefined) return { className: '' }
  return {
    className: `${reducesMotion() ? 'is-highlighted' : 'is-glowing'}${turn.current.again ? ' is-again' : ''}${needsYou ? ' is-needs-you' : ''}`,
    style: { '--glow-delay': played === 0 ? '0ms' : `-${played}ms` } as CSSProperties
  }
}

/**
 * How this part of a ticket glows now, whether the ticket has news that was not looked at yet, and whether that is a question.
 * `isShown`: of several elements for one part, the one that is on screen glows. Each calls this for itself.
 */
export function useGlow(ticketId: string, part: GlowPart = 'row', isShown = true): Glow & { unread: boolean; needsYou: boolean } {
  const since = noticeStore((s) => s.glowing[ticketId])
  const about = noticeStore((s) => s.about[ticketId]?.kind)
  const news = noticeStore((s) => s.unread[ticketId])
  const handedOver = noticeStore((s) => ticketId in s.handedOver)
  const isHere = useUi((s) => (selectOnScreen(s, ticketId) ? part === partOf(about, s) : part === 'row' && !handedOver))
  return { ...useLook(isHere && isShown ? since : undefined, about === 'needs-you', ticketId), unread: news !== undefined, needsYou: news === 'needs-you' }
}

/** The thread that the glow of a ticket is about, when its notice says it. */
export const useNewsThread = (ticketId: string): ThreadId | undefined => noticeStore((s) => s.about[ticketId]?.thread)

/** How a heading glows now: that of a group or a folder, or the top of the list ('all'). */
export const useHeadingGlow = (key: HeadingKey): Glow => useLook(noticeStore((s) => s.groupGlow[key]), noticeStore((s) => s.about[`#${key}`]?.kind) === 'needs-you', key)

/**
 * The part of the window in which the list can be seen. From 900 px a list beside the window is that of a hidden sidebar: it comes back
 * as a whole, so what stands in it counts as seen. Below, the strip runs out of the window at its sides.
 */
interface View {
  left: number
  right: number
  top: number
  bottom: number
}
function viewOf(list: HTMLElement): View {
  const box = list.getBoundingClientRect()
  const [left, right] = isPhone() ? [Math.max(box.left, 0), Math.min(box.right, window.innerWidth)] : [box.left, box.right]
  return { left, right, top: Math.max(box.top, 0), bottom: Math.min(box.bottom, window.innerHeight) }
}

/** Where a row's dot stands: from its right end past the padding and an age of two to four characters (30 to 42 px), and on its first line. */
const DOT_FROM_END = 36
const DOT_FROM_TOP = 17
/** What a glide's transform can be out by, so that a row exactly half in sight does not change its mind. */
const ROUNDING = 0.5

/** Whether the middle of a heading is in view, or of a row the place of its dot: the edge of the list can cut a row off. */
function canBeSeen(view: View, el: Element | null): boolean {
  if (!el) return false
  const r = restingRect(el)
  const isRow = el.hasAttribute('data-row-id')
  const x = isRow ? Math.max(r.left, r.right - DOT_FROM_END) : (r.left + r.right) / 2
  const y = isRow ? Math.min(r.bottom, r.top + DOT_FROM_TOP) : (r.top + r.bottom) / 2
  return x >= view.left - ROUNDING && x <= view.right + ROUNDING && y >= view.top - ROUNDING && y <= view.bottom + ROUNDING
}

/** What the headings show in place of rows that cannot be seen. */
export interface HeadingNews {
  /** The groups and folders with news on such a row, and whether a question is among it. */
  groups: Partial<Record<HeadingId, { needsYou: boolean }>>
  /** News that no such heading can show either: on how many rows out of sight, and how many a filter hides. */
  top?: { needsYou: boolean; away: number; hidden: number }
}
const NO_NEWS = '{"groups":{}}'

/**
 * Finds a place that can be seen for what a ticket has to show: its row, else the heading it stands under, else the top of the list. The
 * dots are kept there, and a glow that begins out of sight is handed over. `headingOf`: the heading of each ticket
 * in the list. `isDrawn`: there is such a heading on this screen.
 * `layout`: says the same as long as every group, row and note stands where it did, so that they are measured when one may have
 * moved, and not for every event of a session, which draws the list again too.
 */
export function useHeadingNews(
  listRef: RefObject<HTMLElement | null>,
  { headingOf, tickets, layout, isDrawn }: { headingOf: ReadonlyMap<string, HeadingId>; tickets: Record<string, Ticket>; layout: string; isDrawn: (key: HeadingId) => boolean }
): HeadingNews {
  const unread = noticeStore((s) => s.unread)
  const glowing = noticeStore((s) => s.glowing)
  const groupGlow = noticeStore((s) => s.groupGlow)
  const asked = noticeStore((s) => s.asked)
  const about = noticeStore((s) => s.about)

  // An id has only letters, digits, dots, dashes and underscores (TICKET_ID_PATTERN).
  const headingIsSeen = (list: HTMLElement, view: View, key: HeadingId): boolean => isDrawn(key) && canBeSeen(view, list.querySelector(`[data-group-id="${key}"]`))
  const placeOf = (list: HTMLElement, view: View, ticketId: string): 'row' | HeadingKey => {
    const key = headingOf.get(ticketId)
    if (key === undefined) return 'all'
    if (canBeSeen(view, list.querySelector(`[data-row-id="${ticketId}"]`))) return 'row'
    return headingIsSeen(list, view, key) ? key : 'all'
  }

  const placed = useRef({ asked, about })
  useLayoutEffect(() => {
    const before = placed.current
    placed.current = { asked, about }
    const list = listRef.current
    if (!list || before.asked === asked) return
    // By what it is about as well: two notices can come in the same millisecond.
    const isPlaced = (target: string): boolean => before.asked[target] === asked[target] && before.about[target] === about[target]
    const view = viewOf(list)
    for (const id of Object.keys(glowing)) {
      if (isPlaced(id) || selectOnScreen(useUi.getState(), id) || !(id in tickets)) continue
      const place = placeOf(list, view, id)
      if (place !== 'row') handOver(id, place)
    }
    for (const key of Object.keys(groupGlow)) {
      if (isPlaced(`#${key}`) || key === 'all') continue
      if (!headingIsSeen(list, view, key as HeadingId)) handOver(`#${key}`, 'all')
    }
  })

  const [news, setNews] = useState(NO_NEWS)
  const look = (): void => {
    const list = listRef.current
    if (!list) return
    const found: HeadingNews = { groups: {} }
    const news = Object.entries(unread).filter(([id]) => id in tickets)
    const view = news.length > 0 ? viewOf(list) : undefined
    for (const [id, kind] of news) {
      const place = placeOf(list, view!, id)
      if (place === 'row') continue
      const asks = kind === 'needs-you'
      const key = headingOf.get(id)
      // Also when it cannot be seen now: the dot is there once it is scrolled into sight.
      if (key) found.groups[key] = { needsYou: asks || found.groups[key]?.needsYou === true }
      if (place !== 'all') continue
      const { needsYou = false, away = 0, hidden = 0 } = found.top ?? {}
      found.top = { needsYou: needsYou || asks, away: away + (key ? 1 : 0), hidden: hidden + (key ? 0 : 1) }
    }
    setNews(JSON.stringify(found))
  }
  const latest = useRef(look)
  useLayoutEffect(() => {
    latest.current = look
  })
  // A row goes elsewhere when the layout changes, and those below it when its text does.
  useLayoutEffect(() => latest.current(), [unread, layout, tickets])
  const hasNews = Object.keys(unread).length > 0
  useEffect(() => {
    if (!hasNews) return
    const lookAgain = (): void => latest.current()
    // The list scrolls by itself, below 900 px with all that is around it: scrolling does not bubble, so it is caught on its way in.
    const onScroll = (e: Event): void => {
      if (e.target instanceof Node && listRef.current && e.target.contains(listRef.current)) lookAgain()
    }
    window.addEventListener('scroll', onScroll, { capture: true, passive: true })
    window.addEventListener('resize', lookAgain)
    // What stands over the list can grow too, such as the repo tiles.
    const size = typeof ResizeObserver === 'function' ? new ResizeObserver(lookAgain) : undefined
    if (listRef.current) size?.observe(listRef.current)
    return () => {
      size?.disconnect()
      window.removeEventListener('scroll', onScroll, { capture: true })
      window.removeEventListener('resize', lookAgain)
    }
  }, [hasNews, listRef])

  return useMemo(() => JSON.parse(news) as HeadingNews, [news])
}

/** What a glow may be out by before it is put right: the browser counts it in frames. */
const A_FEW_FRAMES_MS = 50

/**
 * Lets the rows' glows go on when `layout` changes. A row that another one passes is put into the page anew by React, and the
 * browser then starts its animation from the beginning. The row itself is not drawn again for that, so this is done for the list.
 */
export function useUnbrokenGlows(listRef: RefObject<HTMLElement | null>, layout: string): void {
  useLayoutEffect(() => {
    const { glowing } = noticeStore.getState()
    // Missing in tests.
    if (Object.keys(glowing).length === 0 || typeof listRef.current?.getAnimations !== 'function') return
    for (const animation of listRef.current.getAnimations({ subtree: true })) {
      if (!('animationName' in animation) || !String(animation.animationName).startsWith('notice-glow')) continue
      const { target } = animation.effect as KeyframeEffect
      const since = glowing[target?.getAttribute('data-row-id') ?? '']
      if (since === undefined) continue
      // One that began in the middle has a delay below zero (`--glow-delay`), which is not in its time.
      const time = Date.now() - since + Number(animation.effect?.getTiming().delay ?? 0)
      if (Math.abs(time - Number(animation.currentTime ?? 0)) > A_FEW_FRAMES_MS) animation.currentTime = time
    }
  }, [listRef, layout])
}
