// The board of a ticket: the one that Claude has drawn, or why there is none and the way to one. Nothing is drawn without a press.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import type { Board, BoardState, KeptBoard } from '@shared/board'
import type { BoardSpot } from '@shared/ipc'
import { ON_TICKET } from '@shared/diff'
import { plainText } from '@shared/sanitize'
import type { TicketSummary } from '@shared/summary'
import { useSettled } from '../../meetings/useStrip'
import { getApi } from '../../api'
import { useLeadsToApp } from '../../popout/onlyReads'
import { usePhone } from '../../shell/usePhone'
import { useUi } from '../../store'
import { noRepeat } from '../../terminal/presses'
import { useTesting } from '../../testing/testingStore'
import { clock, dayInFull } from '../../util/time'
import { askForTab } from '../askTab'
import { openPaths } from '../changes/changesStore'
import { useIsLow } from '../change/inView'
import { Files } from '../change/parts'
import { useTurnsEnded } from '../turns'
import { TurnClock } from '../TurnClock'
import { useSummary } from '../useSummary'
import { EXAMPLE_BOARD, EXAMPLE_WORDS } from './exampleBoard'
import { EXAMPLE_SOURCE } from './exampleSource'
import type { BoardWords } from './words'
import { keepSpot } from './spots'
import { copyAsPicture } from './story/picture'
import { StoryBoard, type StoryView } from './story/StoryBoard'
import { sourceOf } from './story/source'
import { useBoard, type TicketBoard } from './useBoard'

const COSTS = 'It uses some of your Claude limit.'

function wordsOf(summary: TicketSummary | null): BoardWords {
  const why = plainText(summary?.why.short ?? '')
  return {
    ...(why !== '' && { why }),
    ways: (summary?.ways ?? []).filter((w) => !w.isTaken).map((w) => ({ name: plainText(w.name), gist: plainText(w.gist) }))
  }
}

/** A run that has left neither a board nor a reason was stopped: here, in another window, or as the ticket was done. */
function useIsStopped(state: BoardState | null): boolean {
  const [isRunning, drawnAt] = [state?.run !== undefined, state?.kept?.drawnAt]
  const [last, setLast] = useState({ isRunning, drawnAt, isStopped: false })
  if (isRunning !== last.isRunning || drawnAt !== last.drawnAt) setLast({ isRunning, drawnAt, isStopped: last.isRunning && !isRunning && drawnAt === last.drawnAt })
  return last.isStopped && state?.failure === undefined && state?.cannot === undefined
}

/** `spot`: where it begins, and each new one is where it goes. */
export function BoardTab({ ticketId, spot }: { ticketId: string; spot?: BoardSpot | undefined }): JSX.Element {
  const ticketBoard = useBoard(ticketId)
  const { state, error, retry } = ticketBoard
  const isStopped = useIsStopped(state)
  const { summary } = useSummary(ticketId)
  const words = useMemo(() => wordsOf(summary), [summary])
  const base = useUi((s) => s.tickets[ticketId]?.worktreePath ?? s.tickets[ticketId]?.repoPath)
  const [openError, setOpenError] = useState<string | null>(null)
  const files = useMemo(() => ({ base, onError: setOpenError }), [base])

  // Another board waits while somebody reads a box of this one, a case, or the card of a line. The same one comes anew with each word of main.
  const kept = state?.kept ?? null
  const [shown, setShown] = useState<KeptBoard | null>(null)
  const [isInUse, setInUse] = useState(false)
  const isAnother = kept?.drawnAt !== shown?.drawnAt
  if (isAnother && !isInUse) setShown(kept)
  /** The keyboard was in the board, or on the Stop, that has just gone: it goes on in what stands there now, and on no button that costs. */
  const isKeyboardLost = useRef(false)
  const onGone = useCallback(() => void (isKeyboardLost.current = true), [])

  const [page, setPage] = useState<HTMLDivElement | null>(null)
  const isLow = useIsLow(page)
  useEffect(() => {
    if (!isKeyboardLost.current) return
    isKeyboardLost.current = false
    if (document.activeElement !== document.body) return
    const words = page?.querySelector<HTMLElement>('.board-told.is-end') ?? page?.querySelector<HTMLElement>('.tale, .board, .board-none-yet')
    words?.focus({ preventScroll: true, focusVisible: false } as FocusOptions)
  })
  const [hasExample, setExample] = useState(false)
  const exampleButton = useRef<HTMLButtonElement>(null)
  /** The example was closed: the keyboard goes back to what opened it, once that is there again. */
  const isClosed = useRef(false)
  const closeExample = useCallback(() => {
    isClosed.current = true
    setExample(false)
  }, [])
  useEffect(() => {
    if (hasExample || !isClosed.current) return
    isClosed.current = false
    exampleButton.current?.focus()
  }, [hasExample])

  if (state === null) {
    return error === null ? (
      <p className="board-page is-empty" aria-busy="true">
        Reading the board…
      </p>
    ) : (
      <div className="board-page is-empty" role="alert">
        <h2>Couldn&apos;t read the board</h2>
        <p>{error}</p>
        <button type="button" className="btn" onClick={retry}>
          Retry
        </button>
      </div>
    )
  }

  const board = shown?.drawn.kind === 'board' && shown.drawn.board.services.length > 0 ? shown.drawn.board : null
  const waits = isAnother && isInUse && (
    <div className="board-line" role="status">
      <p className="board-told">{kept ? 'Another board is there.' : 'This board is not there any more.'}</p>
      <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={() => setShown(kept)}>
        {kept ? 'Show it' : 'Close it'}
      </button>
    </div>
  )
  const problems = [openError, error].filter((x) => x !== null).map((says) => (
    <p key={says} className="why-error" role="alert">
      {says}
    </p>
  ))

  return (
    <Files.Provider value={files}>
      <div ref={setPage} className={`board-page${board || hasExample ? ' is-drawn' : ''}${isLow ? ' is-low' : ''}`}>
        {board && shown ? (
          <TicketsBoard isOld={state.isOld === true} key={shown.drawnAt} ticketId={ticketId} board={board} drawnAt={shown.drawnAt} words={words} spot={spot} onInUse={setInUse} onGone={onGone}>
            {waits || <Status ticketBoard={ticketBoard} state={state} hasBoard isStopped={isStopped} onGone={onGone} />}
            {problems}
          </TicketsBoard>
        ) : hasExample ? (
          <ExampleBoard onClose={closeExample} onInUse={setInUse} onGone={onGone}>
            {waits || (state.run && <Status ticketBoard={ticketBoard} state={state} hasBoard={false} isStopped={isStopped} onGone={onGone} />)}
            {problems}
          </ExampleBoard>
        ) : (
          <div className="board-none-yet" tabIndex={-1}>
            {shown?.drawn.kind === 'nothing' && (
              <>
                <h2>Nobody would notice this change</h2>
                <p dir="auto">{plainText(shown.drawn.why)}</p>
              </>
            )}
            <Status ticketBoard={ticketBoard} state={state} hasBoard={shown?.drawn.kind === 'nothing'} isStopped={isStopped} onGone={onGone}>
              <button ref={exampleButton} type="button" className="btn" onKeyDown={noRepeat} onClick={() => setExample(true)}>
                See an example
              </button>
            </Status>
            {problems}
          </div>
        )}
      </div>
    </Files.Provider>
  )
}

/** The same page with a story that is made up. It says so all the time, and nothing in it is asked for or leads to a file. */
function ExampleBoard({ onClose, onInUse, onGone, children }: { onClose(): void; onInUse(isInUse: boolean): void; onGone(): void; children: ReactNode }): JSX.Element {
  const [view, setView] = useState<StoryView>('changed')
  return (
    <StoryBoard
      board={EXAMPLE_BOARD}
      at={0}
      onAt={() => undefined}
      source={EXAMPLE_SOURCE}
      tests="none"
      turns={0}
      isExample
      view={view}
      onView={setView}
      notice={children}
      words={EXAMPLE_WORDS}
      buttons={
        <>
          <span className="board-example">Example</span>
          <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={onClose}>
            Close the example
          </button>
        </>
      }
      onInUse={onInUse}
      onGone={onGone}
    />
  )
}

/** The board of a ticket with its three views, and the facts of the app beside Claude's words. */
function TicketsBoard({ ticketId, board, drawnAt, isOld, words, spot, onInUse, onGone, children }: { ticketId: string; board: Board; drawnAt: number; isOld: boolean; words: BoardWords; spot: BoardSpot | undefined; onInUse(isInUse: boolean): void; onGone(): void; children: ReactNode }): JSX.Element {
  const serviceOf = (its: BoardSpot | undefined): number => (its && board.services[its.service] ? its.service : 0)
  const [at, setAt] = useState(() => serviceOf(spot))
  const hasStory = board.services.some((s) => s.story !== undefined)
  // One of before the stories opens on what it has.
  const [view, setView] = useState<StoryView>(spot?.view ?? (hasStory ? 'changed' : 'connects'))
  const [last, setLast] = useState(spot)
  if (spot !== last) {
    setLast(spot)
    if (spot) {
      setAt(serviceOf(spot))
      setView(spot.view)
    }
  }
  const onSpot = useCallback((its: BoardSpot) => keepSpot(ticketId, its), [ticketId])
  useEffect(() => () => keepSpot(ticketId, undefined), [ticketId])
  const leadsToApp = useLeadsToApp()
  const isPhone = usePhone()
  const source = useMemo(() => sourceOf(ticketId, leadsToApp === undefined, drawnAt), [ticketId, leadsToApp, drawnAt])
  const { tests } = useTesting(ticketId, hasStory)
  const turns = useTurnsEnded(ticketId)
  const openDiff = useCallback(
    (path: string) => {
      openPaths.getState().open(ticketId, ON_TICKET, path)
      askForTab(ticketId, 'changes')
    },
    [ticketId]
  )
  const copy = useCallback(
    async (el: HTMLElement) => {
      const ticket = useUi.getState().tickets[ticketId]
      return ticket !== undefined && copyAsPicture(ticketId, el, { key: plainText(ticket.key), title: plainText(ticket.title), day: `drawn ${dayInFull(drawnAt)}${isOld ? ', code changed since' : ''}` })
    },
    [ticketId, drawnAt, isOld]
  )
  const openOwn = useCallback((its: BoardSpot) => void getApi().popouts.openOwnPage(ticketId, 'board', its).catch(() => undefined), [ticketId])
  return (
    <StoryBoard
      board={board}
      at={at}
      onAt={setAt}
      source={source}
      tests={tests.is}
      turns={turns}
      drawnAt={drawnAt}
      view={view}
      onView={setView}
      notice={children}
      words={words}
      spot={spot}
      onSpot={onSpot}
      onCopy={copy}
      onDiff={leadsToApp ? undefined : openDiff}
      onOwnWindow={leadsToApp || isPhone ? undefined : openOwn}
      onLookElsewhere={leadsToApp && (() => leadsToApp('board'))}
      onInUse={onInUse}
      onGone={onGone}
    />
  )
}

/** It costs. In its first moment, and after each change of what it says, a press was meant for what stood there before: a Stop, or a tab. */
function DrawButton({ label, isFirst, isAsking, onPress }: { label: string; isFirst: boolean; isAsking: boolean; onPress(): void }): JSX.Element {
  const words = isAsking ? 'Starting…' : label
  const settled = useSettled(words)
  return (
    <button type="button" className={`btn${isFirst ? ' btn-primary' : ''}`} aria-disabled={isAsking} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && settled() && onPress()}>
      {words}
    </button>
  )
}

/** `onGone`: the run is over, whoever ended it, and the keyboard was on this. */
function StopButton({ onPress, onGone }: { onPress(): void; onGone(): void }): JSX.Element {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const el = button.current
    return () => {
      if (el === document.activeElement) onGone()
    }
  }, [onGone])
  return (
    // The second half of a double click was for "Draw", which stood here before.
    <button ref={button} type="button" data-does="stop" className="btn" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && onPress()}>
      Stop
    </button>
  )
}

interface StatusProps {
  ticketBoard: TicketBoard
  state: BoardState
  /** One is shown, or the sentence that says why there is none. */
  hasBoard: boolean
  isStopped: boolean
  onGone(): void
  children?: ReactNode
}
/** What there is to say about the drawing itself, and the one button for it. */
function Status({ ticketBoard: { isAsking, draw, stop }, state, hasBoard, isStopped, onGone, children }: StatusProps): JSX.Element {
  const leadsToApp = useLeadsToApp()
  const place = useRef<HTMLDivElement>(null)
  /** "Draw" was pressed and goes: Stop takes its place, and gets the keyboard. */
  const pressed = useRef(false)
  const isRunning = state.run !== undefined
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    if (document.activeElement === document.body) place.current?.querySelector<HTMLElement>('[data-does="stop"]')?.focus({ preventScroll: true })
  }, [isRunning])

  const drawButton = (label: string, isFirst = false): JSX.Element =>
    leadsToApp ? (
      <button type="button" className={`btn${isFirst ? ' btn-primary' : ''}`} onKeyDown={noRepeat} onClick={() => leadsToApp('board')}>
        {label} in the app
      </button>
    ) : (
      <>
        <DrawButton
          label={label}
          isFirst={isFirst}
          isAsking={isAsking}
          onPress={() => {
            pressed.current = true
            draw()
          }}
        />
        <span className="board-costs">{COSTS}</span>
      </>
    )

  let says: JSX.Element | null = null
  let button: JSX.Element | null = null
  if (state.run) {
    const doing = plainText(state.run.doing ?? '')
    says = (
      <>
        <p role="status">{hasBoard ? 'Claude draws it again. This one stays until then.' : 'Claude reads the change and draws its board.'}</p>
        <p className="board-doing">
          <span className="live-dot" aria-hidden="true" />
          <span dir="auto">{doing || 'Begins'}</span>
          <span>
            since {clock(state.run.startedAt)}, <TurnClock since={state.run.startedAt} />
          </span>
        </p>
      </>
    )
    button = leadsToApp ? null : <StopButton onPress={stop} onGone={onGone} />
  } else {
    const lines: ReactNode[] = []
    const isWanted = !hasBoard || state.isOld !== false || state.failure !== undefined
    if (state.failure !== undefined) lines.push(<p key="failure" className="why-error" role="alert">{plainText(state.failure)}</p>)
    if (isStopped) lines.push(<p key="stopped" role="status">The drawing was stopped.</p>)
    if (state.isUnreadable && state.cannot === undefined) lines.push(<p key="unreadable">The board of this ticket is there and cannot be read. Drawing it again writes a new one, and the old file stays.</p>)
    if (hasBoard && state.isOld !== false && !state.isTakenBack) lines.push(<p key="old">{state.isOld ? 'The code has changed since.' : 'The app cannot tell whether the code has changed since.'}</p>)
    if (!hasBoard && !state.isUnreadable && state.failure === undefined && state.cannot === undefined) lines.push(<p key="none">Claude can tell what this change does by one example: how it ended before, how it ends now, and the code behind it.</p>)
    if (state.cannot !== undefined && isWanted) lines.push(<p key="cannot">{plainText(state.cannot)}</p>)
    says = lines.length > 0 ? <>{lines}</> : null
    if (isWanted && state.cannot === undefined) button = drawButton(state.failure !== undefined ? 'Try again' : hasBoard || state.isUnreadable ? 'Draw it again' : 'Draw the board', !hasBoard)
  }
  if (!says && !button && !children) return <div ref={place} hidden />
  const isEnd = !state.run && (state.failure !== undefined || isStopped || (state.cannot !== undefined && !hasBoard))
  return (
    <div ref={place} className={hasBoard && !children ? 'board-line' : 'board-status'}>
      {says && (
        <div className={`board-told${isEnd ? ' is-end' : ''}`} tabIndex={-1}>
          {says}
        </div>
      )}
      <div className="board-buttons">
        {button}
        {children}
      </div>
    </div>
  )
}
