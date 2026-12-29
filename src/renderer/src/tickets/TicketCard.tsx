// The card beside the list: the whole of what a row cuts off. It comes when the pointer rests on a row, or with → from the keyboard.
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { cardMessages, type CardThread, type SlackEntry } from '@shared/slackConversation'
import type { Ticket } from '@shared/ticket'
import { descriptionOf, JIRA_WORDS } from '../dashboard/Description'
import { useJiraStatus } from '../dashboard/JiraStatus'
import { CutNote, MessageText, useOpenLink } from '../dashboard/MessageText'
import { stateWords } from '../dashboard/TicketHeader'
import { useDialogOpen } from '../notices/noticeStore'
import { tourStore } from '../onboarding/useTour'
import { isTextEntry } from '../shell/nextNeedsYouKey'
import { useSidebarPlace } from '../shell/sidebarPlace'
import { selectRowStatus, useUi } from '../store'
import { timeInFull } from '../util/time'
import { useNow } from '../watcher/useNow'

/** How long the pointer rests on a row before its card comes, and how long it may be on its way between the two. */
export const REST_MS = 500
export const GRACE_MS = 250
/** Between the list and the card, and between the card and the window's edges. At the top the title bar stays free. */
const GAP = 6
const EDGE = 8
const TOP_EDGE = 44

const idAt = (target: EventTarget | null): string | null => (target instanceof Element ? (target.closest<HTMLElement>('[data-row-id]')?.dataset['rowId'] ?? null) : null)
const hasModifier = (e: KeyboardEvent): boolean => e.metaKey || e.ctrlKey || e.altKey || e.shiftKey
const isCovered = (): boolean => document.querySelector('[aria-modal="true"]') !== null

interface Opened {
  id: string
  /** By →, which goes into it: then the pointer has no say in when it goes. */
  byKey: boolean
  /** The row's top and the list's right edge, when it was opened. */
  top: number
  left: number
}

/** `where` is said with each message: who wrote it in which place. */
function CardMessage({ entry: { author, mine, at, parts, cut }, thread: { app, where, direct }, saysCut, now, onOpen }: { entry: SlackEntry; thread: CardThread; saysCut: boolean; now: number; onOpen(url: string): void }) {
  return (
    <div className="card-message">
      <div className="slack-head">
        <bdi className="slack-who">{mine ? 'You' : (author ?? 'Someone')}</bdi> <span className="slack-in-thread">{direct ? 'in a direct message' : `in ${where}`}</span>{' '}
        <span className="slack-time">{at === undefined ? 'without a time' : timeInFull(at, now)}</span>
      </div>
      <MessageText parts={parts} onOpen={onOpen} />
      {saysCut && <CutNote app={app} url={cut?.url} onOpen={onOpen} />}
    </div>
  )
}

/** What a ticket says: its messages, or its description. `isBelowTitle`: its key, state and title stand above already. */
export function TicketText({ ticket, isBelowTitle = false }: { ticket: Ticket; isBelowTitle?: boolean }) {
  const status = useUi((s) => selectRowStatus(s, ticket.id))
  const inJira = useJiraStatus(ticket)
  const now = useNow()
  const threads = useMemo(() => cardMessages(ticket), [ticket])
  const description = useMemo(() => descriptionOf(ticket), [ticket])
  const { error, open } = useOpenLink()
  /** The card is narrow: it is said once, under the first message that was cut. */
  const firstCut = threads.flatMap((thread) => thread.messages).find((entry) => entry.cut)
  return (
    <>
      {!isBelowTitle && <p className="card-line">{[ticket.key, inJira, stateWords(ticket, status)].filter(Boolean).join(' · ')}</p>}
      {!isBelowTitle && ticket.source !== 'slack' && (
        <p className="card-title" dir="auto">
          {ticket.title}
        </p>
      )}
      {error && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
      {threads.flatMap((thread) => thread.messages.map((entry) => <CardMessage key={`${thread.key} ${entry.id}`} entry={entry} thread={thread} saysCut={entry === firstCut} now={now} onOpen={open} />))}
      {description.length > 0 && (
        <div className="card-message">
          {ticket.source === 'jira' && <p className="slack-in-thread">{JIRA_WORDS}</p>}
          <MessageText parts={description} onOpen={open} />
        </div>
      )}
    </>
  )
}

/** The open card. All that it listens to on the page is there only with it. */
function Card({ opened: { id, byKey, top, left }, onClose }: { opened: Opened; onClose(): void }) {
  const ref = useRef<HTMLDivElement>(null)
  const ticket = useUi((s) => s.tickets[id])
  const dialogOpen = useDialogOpen()
  const tourOpen = tourStore((s) => s.open)
  const isAway = useSidebarPlace() === 'away'
  const isGone = ticket === undefined || dialogOpen || tourOpen || isAway

  useEffect(() => {
    if (isGone) onClose()
  }, [isGone, onClose])

  // Beside its row, and whole in the window: only its height says where that is.
  useLayoutEffect(() => {
    const el = ref.current
    if (el) el.style.top = `${Math.max(TOP_EDGE, Math.min(top, window.innerHeight - EDGE - el.offsetHeight))}px`
  }, [top, ticket])

  useLayoutEffect(() => {
    if (byKey) ref.current?.focus({ preventScroll: true })
  }, [byKey, id])

  useEffect(() => {
    const isIn = (target: EventTarget | null): boolean => target instanceof Node && ref.current?.contains(target) === true
    let leaving: ReturnType<typeof setTimeout> | undefined
    const stay = (): void => {
      clearTimeout(leaving)
      leaving = undefined
    }
    /** Whoever has selected words in it wants to copy them, wherever the pointer is. */
    const isInUse = (): boolean => {
      const selection = document.getSelection()
      return selection !== null && !selection.isCollapsed && isIn(selection.anchorNode)
    }
    const leave = (): void => {
      if (byKey || leaving !== undefined) return
      leaving = setTimeout(() => {
        leaving = undefined
        if (!isInUse()) onClose()
      }, GRACE_MS)
    }
    const onMove = (e: PointerEvent): void => {
      if (isIn(e.target) || idAt(e.target) === id) stay()
      else if (e.buttons === 0) leave()
    }
    const onPress = (e: PointerEvent): void => {
      if (!isIn(e.target)) onClose()
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' && !(e.key === 'ArrowLeft' && isIn(e.target) && !hasModifier(e))) return
      onClose()
      // Where somebody types the key has a meaning of its own, in the terminal for Claude. Anywhere else it was for the card alone.
      if (isTextEntry(e.target) || (e.target instanceof Element && e.target.closest('.xterm'))) return
      e.preventDefault()
      e.stopPropagation()
    }
    document.addEventListener('pointermove', onMove)
    document.addEventListener('pointerdown', onPress)
    document.addEventListener('keydown', onKey, true)
    // Out of the window there are no more moves.
    document.documentElement.addEventListener('pointerleave', leave)
    return () => {
      stay()
      document.removeEventListener('pointermove', onMove)
      document.removeEventListener('pointerdown', onPress)
      document.removeEventListener('keydown', onKey, true)
      document.documentElement.removeEventListener('pointerleave', leave)
    }
  }, [id, byKey, onClose])

  if (!ticket) return null
  return (
    <div
      ref={ref}
      className="ticket-card"
      role="dialog"
      aria-label={ticket.key}
      data-card-of={id}
      // A session that comes up meanwhile does not take the keyboard (TerminalDrawer).
      data-keeps-focus
      tabIndex={-1}
      style={{ left }}
      onBlur={(e) => {
        // Another window in front takes the keyboard from the whole page, and gives it back.
        if (document.hasFocus() && !e.currentTarget.contains(e.relatedTarget)) onClose()
      }}
    >
      <TicketText key={id} ticket={ticket} />
    </div>
  )
}

/**
 * Brings the card of a row in the list of `listRef`, where there is room for one beside it. While none is open it costs the list a
 * few listeners, however many rows it has: nothing is drawn, and nothing listens on the page.
 */
export const TicketCard = memo(function TicketCard({ listRef }: { listRef: RefObject<HTMLElement | null> }) {
  const [opened, setOpened] = useState<Opened | null>(null)

  const close = useCallback((): void => {
    // The keyboard goes back to the row, or to the stop of the list, before the card goes, or the browser would drop it.
    const card = document.querySelector<HTMLElement>('.ticket-card')
    if (card?.contains(document.activeElement)) {
      const row = listRef.current?.querySelector<HTMLElement>(`[data-row-id="${card.dataset['cardOf']}"] .ticket-main`)
      ;(row ?? listRef.current?.querySelector<HTMLElement>(':is([data-stop-id], .ticket-main)[tabindex="0"]'))?.focus({ preventScroll: true })
    }
    setOpened(null)
  }, [listRef])

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    /** The row under the pointer. After a press it stays that one, so that its card does not come back over the page it has opened. */
    let under: string | null = null
    let timer: ReturnType<typeof setTimeout> | undefined
    const open = (id: string, byKey: boolean): void => {
      const row = list.querySelector(`[data-row-id="${id}"]`)
      if (!row || isCovered()) return
      // Whoever is in a card with the keyboard goes on reading it, wherever the pointer rests.
      if (!byKey && document.activeElement?.closest('.ticket-card')) return
      setOpened({ id, byKey, top: row.getBoundingClientRect().top, left: list.getBoundingClientRect().right + GAP })
    }
    // Moves, and not the row that comes under the pointer: rows change places by themselves while somebody works on the page.
    const onMove = (e: PointerEvent): void => {
      if (e.pointerType === 'touch' || e.buttons !== 0) return
      const id = idAt(e.target)
      if (id === under) return
      under = id
      clearTimeout(timer)
      if (id !== null) timer = setTimeout(() => open(id, false), REST_MS)
    }
    const onLeave = (): void => {
      under = null
      clearTimeout(timer)
    }
    const onPress = (e: Event): void => {
      under = idAt(e.target)
      clearTimeout(timer)
      close()
    }
    const onScroll = (): void => {
      onLeave()
      close()
    }
    const onKey = (e: KeyboardEvent): void => {
      const id = idAt(e.target)
      if (e.key !== 'ArrowRight' || id === null || hasModifier(e)) return
      e.preventDefault()
      open(id, true)
    }
    list.addEventListener('pointermove', onMove, { passive: true })
    list.addEventListener('pointerleave', onLeave)
    list.addEventListener('pointerdown', onPress)
    list.addEventListener('click', onPress)
    list.addEventListener('scroll', onScroll, { passive: true })
    list.addEventListener('keydown', onKey)
    return () => {
      clearTimeout(timer)
      list.removeEventListener('pointermove', onMove)
      list.removeEventListener('pointerleave', onLeave)
      list.removeEventListener('pointerdown', onPress)
      list.removeEventListener('click', onPress)
      list.removeEventListener('scroll', onScroll)
      list.removeEventListener('keydown', onKey)
    }
  }, [listRef, close])

  return opened && <Card opened={opened} onClose={close} />
})
