import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type JSX, type ReactNode, type RefObject } from 'react'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { useQueuedWords } from '../terminal/usePrefillPending'
import { AskAgain } from './AskAgain'
import { AskClaude, RESUMING } from './AskClaude'
import { pageOf } from './change/inView'
import { usePresetSetting } from './PresetSwitch'
import { staleness } from './staleness'
import { askForSummary, useSummaryAsk } from './summaryAsk'
import { useChange, usePicture, useRoots } from './useChange'
import { useSummary } from './useSummary'
import { AskPartContext, type AskPart } from './why/askPart'
import { ByChange } from './why/ByChange'
import { listAges, Overview } from './why/Overview'
import { useOverviewOpened } from './why/OverviewMark'
import { SidePanel } from './why/SidePanel'
import { showChat, SideOut } from './why/SideOut'
import { askAbout, askInItsWindow, setClosed, useSide } from './why/sideStore'
import { useSideChat } from './why/useSideChat'

export { resolveLinkPath } from './why/FileChip'

const NO_EVENTS: never[] = []

/** From this width of the page on the chat stands beside it, else below. */
export const BESIDE_FROM = 900
/** A page lower than this has no room for more than the talk itself. */
const LOW_BELOW = 360

/** What the page has for itself, whatever the window's size is: the terminal, the list and other columns take from it. */
function useRoom(ref: RefObject<HTMLElement | null>): { width: number; height: number } {
  const [room, setRoom] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const page = pageOf(el)
    const measure = (): void => {
      const next = { width: el.getBoundingClientRect().width, height: page.clientHeight }
      setRoom((was) => (was.width === next.width && was.height === next.height ? was : next))
    }
    measure()
    if (typeof ResizeObserver !== 'function') return
    const size = new ResizeObserver(measure)
    size.observe(el)
    size.observe(page)
    return () => size.disconnect()
  }, [ref])
  return room
}

/**
 * Why / Impact: the page to read, and the chat beside it, or below where the page is narrow. The chat is there whatever became of the
 * summary. Keyed by ticket id by its parent. `onSummaryAt` reports the summary's own time to the tab row (null when there is none).
 */
export function WhyImpactTab({ ticketId, onSummaryAt, top }: { ticketId: string; onSummaryAt?(at: number | null): void; /** Above all that Claude wrote. */ top?: ReactNode }): JSX.Element {
  const root = useRef<HTMLDivElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLElement>(null)
  const { width, height } = useRoom(root)
  const isBeside = width >= BESIDE_FROM
  const side = useSideChat(ticketId)
  const isClosed = useSide((s) => s.isClosed)
  const isOut = useSide((s) => s.out.includes(ticketId))
  const [led, setLed] = useState(0)
  // It may come back by itself: then nobody was led to its field.
  useEffect(() => {
    if (isOut) setLed(0)
  }, [isOut])
  const lead = useCallback((): void => {
    setClosed(false)
    setLed((n) => n + 1)
  }, [])
  const canAsk = side.chat !== undefined && side.chat.cannot === undefined
  const part = useMemo<AskPart | null>(
    () =>
      canAsk
        ? {
            ask: (about, question) => {
              if (isOut) return void askInItsWindow(ticketId, about, question)
              const done = askAbout(ticketId, about, question)
              // Beside the page the answer is in sight, and the keyboard stays where he reads.
              if (isClosed || !isBeside || done === 'noted') lead()
            },
            // The button that leads there is only drawn where the chat is not beside the page.
            toChat: () => (opener.current ?? panel.current)?.focus({ preventScroll: true })
          }
        : null,
    [canAsk, ticketId, isClosed, isBeside, isOut, lead]
  )
  const close = (): void => {
    setClosed(true)
    setLed(0)
    isClosing.current = true
  }
  const isClosing = useRef(false)
  useEffect(() => {
    if (!isClosed || !isClosing.current) return
    isClosing.current = false
    opener.current?.focus()
  }, [isClosed])
  const toChat = isOut ? (
    isBeside ? null : (
      <button ref={opener} type="button" className="btn btn-small why-to-chat" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && showChat(ticketId)}>
        Show the window of the chat
      </button>
    )
  ) : isClosed || !isBeside ? (
      <button ref={opener} type="button" className="btn btn-small why-to-chat" onClick={lead}>
        Ask about this change
      </button>
    ) : null
  // While it is out its place says so, whether the chat was closed here or not.
  const hasPlace = isOut || !isClosed
  return (
    <AskPartContext value={part}>
      <div ref={root} className={`why-tab${isBeside && hasPlace ? ' is-beside' : ''}${height > 0 && height < LOW_BELOW ? ' is-low' : ''}`} style={{ '--why-height': `${height}px` } as CSSProperties}>
        <div className="why-read">
          {top}
          <Words ticketId={ticketId} toChat={toChat} {...(onSummaryAt && { onSummaryAt })} />
        </div>
        {isOut && <SideOut ticketId={ticketId} chat={side.chat} onBack={lead} />}
        {!isOut && !isClosed && <SidePanel ticketId={ticketId} side={side} panel={panel} field={field} isBeside={isBeside} led={led} onClose={close} />}
      </div>
    </AskPartContext>
  )
}

/** What Claude wrote, in one of the two views, or what stands there without it. */
function Words({ ticketId, toChat, onSummaryAt }: { ticketId: string; toChat: ReactNode; onSummaryAt?(at: number | null): void }): JSX.Element {
  const events = useUi((s) => s.events[ticketId]) ?? NO_EVENTS
  const { ask, pending } = useSummaryAsk(ticketId)
  const { summary, isLoaded, hasFailed, retry } = useSummary(ticketId)
  const queued = useQueuedWords(ticketId)
  const base = useUi((s) => s.tickets[ticketId]?.worktreePath ?? s.tickets[ticketId]?.repoPath)
  const [view, setView] = usePresetSetting('whyView')
  // The overview needs no file of git. That it cannot be read hides none of Claude's words.
  const change = useChange(ticketId, { isOn: view === 'by-change' })
  const roots = useRoots(ticketId, change.result)
  const picture = usePicture(change.result, summary, roots)
  const summaryAt = summary?.updatedAt ?? null
  useEffect(() => onSummaryAt?.(summaryAt), [summaryAt, onSummaryAt])

  // Without a summary the page says what will stand there, in both views.
  useOverviewOpened(ticketId, summary, isLoaded && view === 'cards')

  const stale = useMemo(() => staleness(summary, events), [summary, events])

  const refreshButton = (
    <button
      type="button"
      className="btn btn-small"
      disabled={pending || ask?.is === 'asking'}
      title={pending ? 'Waiting for the terminal to accept the earlier paste' : undefined}
      onClick={() => void askForSummary(ticketId)}
    >
      Refresh
    </button>
  )
  // The same request can stand there already, also when the Graph tab asked for it.
  const isAsked = ask?.is === 'queued' || ask?.is === 'sent' || ask?.is === 'resuming'
  const note = (
    <>
      {ask?.is === 'failed' && (
        <span className="why-error" role="alert">
          {ask.why === 'Session not running' ? `${ask.why}. Resume it first.` : ask.why}
        </span>
      )}
      {ask?.is === 'resuming' && (
        <span className="muted small" role="status">
          {RESUMING}
        </span>
      )}
      {ask?.is === 'queued' && (
        <>
          <span className="muted small">{queued}</span>
          <AskAgain pending={pending} refused={ask.refused} onAsk={() => void askForSummary(ticketId, { isAgain: true })} />
        </>
      )}
      {ask?.is === 'sent' && (
        <>
          <span className="muted small" role="status">
            {ask.isWorking ? 'Claude is working.' : 'Claude has the request.'} Once it has written the summary, it stands here.
          </span>
          {!ask.isWorking && <AskAgain pending={pending} refused={ask.refused} onAsk={() => void askForSummary(ticketId, { isAgain: true })} />}
        </>
      )}
    </>
  )

  if (!summary) {
    if (!isLoaded) return <div aria-busy="true" />
    return (
      <>
        {toChat && <div className="why-header">{toChat}</div>}
        {hasFailed ? (
          <p className="empty-note why-error" role="alert">
            Couldn&apos;t load the summary.{' '}
            <button type="button" className="btn btn-small" onClick={retry}>
              Retry
            </button>
          </p>
        ) : (
          <div className="why-empty">
            <h2>Claude hasn&apos;t written about this change yet</h2>
            <p>Here will stand what is different now and why, the other ways there were, and what it means for others.</p>
            <AskClaude ticketId={ticketId} name="Ask Claude for it" then="it has written the summary, it stands here" />
          </div>
        )}
      </>
    )
  }

  const isStale = stale.state === 'stale'
  const ages = listAges(summary, events)
  // A part that is missing or old has these words itself, beside the button that was pressed.
  const saysAsk = isStale || view === 'by-change' || (ages.ways === 0 && ages.ideas === 0)
  return (
    <>
      {(isStale || (saysAsk && (isAsked || ask?.is === 'failed')) || toChat) && (
        <div className="why-header">
          {isStale && (
            <>
              <span className="why-stale small">
                Code changed since ({stale.changesSince} {stale.changesSince === 1 ? 'edit' : 'edits'})
              </span>
              {!isAsked && refreshButton}
            </>
          )}
          {saysAsk && note}
          {toChat}
        </div>
      )}
      {view === 'by-change' ? (
        <ByChange summary={summary} picture={picture} change={change} roots={roots} base={base} onShowOverview={() => setView('cards')} />
      ) : (
        <Overview ticketId={ticketId} summary={summary} ages={ages} base={base} isStale={isStale} />
      )}
    </>
  )
}
