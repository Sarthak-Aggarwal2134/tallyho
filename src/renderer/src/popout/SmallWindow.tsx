// The page of a small window: one ticket's live terminal with two lines over it, or all of the ticket with its terminal below. It has a store of
// its own with this ticket alone, so what keeps the keys of tickets apart works here as it does in the app. The terminal is one and the same
// element in both, or it would have to be filled anew.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react'
import type { TdEvent } from '@shared/events'
import type { LeadsTo } from '@shared/ipc'
import { modelLabel } from '@shared/modelChoice'
import { deriveCssVars } from '@shared/theme'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { latestSettings } from '../dashboard/agentsGraph'
import { listenForPlans, usePlan } from '../dashboard/planStore'
import { listenForNotices, noticeStore } from '../notices/noticeStore'
import { useLook } from '../notices/useGlow'
import { Divider } from '../shell/Divider'
import { Icon } from '../shell/Icon'
import { MIN_DRAWER, selectDone, selectRunning, selectStatus, useUi } from '../store'
import { latestActivityLine } from '../terminal/latestActivity'
import { AttachButton } from '../terminal/AttachButton'
import { TerminalDot, TerminalSweep } from '../terminal/TerminalFrame'
import { TerminalCover } from '../terminal/TerminalCover'
import { noRepeat } from '../terminal/presses'
import { useTerminalTheme } from '../terminal/terminalTheme'
import { useLiveFonts } from '../theme/fonts'
import { useLiveTheme } from '../theme/useLiveTheme'
import { statusWords } from '../util/statusWords'
import { REDUCED_MOTION_QUERY, useMediaQuery } from '../util/useMediaQuery'
import { listenForStarts } from '../tickets/starts'
import { resumeTicket } from '../tickets/startTicket'
import { hasTrafficLights, PinButton } from './frame'
import { changeTo } from './face'
import { OwnCover } from './OwnCover'
import { goIn, OwnTerminal } from './OwnTerminal'
import { ownWindow, useIsWholeTicket } from './ownWindow'
import { TicketPage, useOwnSwitches } from './TicketPage'
import { useTicketTold } from './ticketTold'

const NO_EVENTS: TdEvent[] = []

/** Everything that main tells of this ticket. True once it has said which tickets there are. */
function useTold(ticketId: string): boolean {
  useEffect(() => {
    const api = getApi()
    const ui = useUi.getState
    const isOwn = (id: string): boolean => id === ticketId
    /** Seen is what came while somebody is at this window, or before they came to it. What stands on the page alone the app keeps a dot for. */
    const seen = (): void => {
      if (document.hasFocus()) api.popouts.seen()
    }
    window.addEventListener('focus', seen)
    const offs = [
      () => window.removeEventListener('focus', seen),
      api.tickets.onStartFailed((id, problem) => isOwn(id) && ui().setStartProblem(id, problem)),
      listenForStarts(api, ticketId),
      listenForPlans(api),
      listenForNotices({
        system: {
          ...api.system,
          onNotices: (cb) =>
            api.system.onNotices((batch, inFront) => {
              const own = batch.filter((n) => isOwn(n.ticketId))
              cb(own, inFront)
              // The words of a Slack message stand on the page alone.
              if (own.some((n) => n.kind !== 'new' || ownWindow.getState().face === 'ticket') && inFront) seen()
            })
        }
      }),
      api.popouts.onChoose(() => goIn(ticketId))
    ]
    const lookAtClaude = (again: boolean): void =>
      void api.system.claudeInfo(...(again ? [true] : [])).then(
        (info) => ui().setClaudeProblem(info.problem ?? null),
        (err: unknown) => ui().setClaudeProblem(errorMessage(err))
      )
    lookAtClaude(false)
    // It is installed or updated somewhere else, and Start and Resume wait for that.
    const lookAgain = (): void => void (ui().claudeProblem !== null && lookAtClaude(true))
    window.addEventListener('focus', lookAgain)
    offs.push(() => window.removeEventListener('focus', lookAgain))
    return () => offs.forEach((off) => off())
  }, [ticketId])
  return useTicketTold(ticketId)
}

function FaceButton({ isWhole }: { isWhole: boolean }) {
  // One without a session has no terminal to show alone.
  const hasSession = useUi((s) => s.tickets[s.selectedId ?? '']?.sessionId !== undefined)
  if (isWhole && !hasSession) return null
  const name = isWhole ? 'Terminal only' : 'Show the whole ticket'
  return (
    <button type="button" className="column-button" aria-label={name} title={name} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && changeTo(isWhole ? 'terminal' : 'ticket')}>
      <Icon name={isWhole ? 'terminal' : 'ticket'} size={13} />
    </button>
  )
}

/** What Claude does now, over the terminal. */
function DoesNow({ ticket: { id, model: chosen } }: { ticket: Ticket }) {
  const status = useUi((s) => selectStatus(s, id))
  const isDone = useUi((s) => selectDone(s, id))
  const events = useUi((s) => s.events[id]) ?? NO_EVENTS
  const line = useMemo(() => latestActivityLine(events, status, isDone) ?? statusWords(status, events, isDone), [status, events, isDone])
  const model = useMemo(() => latestSettings(events).model, [events]) ?? chosen
  return (
    <div className="own-line own-state">
      <TerminalDot status={status} />
      <span className="own-does" title={line}>
        {line}
      </span>
      {model !== undefined && <span className="own-model">{modelLabel(model)}</span>}
      <AttachButton ticketId={id} className="term-toggle term-attach" />
    </div>
  )
}
function Sweep({ ticketId }: { ticketId: string }) {
  const status = useUi((s) => selectStatus(s, ticketId))
  const sweeps = !useMediaQuery(REDUCED_MOTION_QUERY)
  return sweeps && (status === 'working' || status === 'helpers-running') ? <TerminalSweep /> : null
}

/** The page has a title of its own, so with it this line is only what the window is moved by. */
function Header({ ticket, isWhole, isOnTop }: { ticket: Ticket; isWhole: boolean; isOnTop: boolean }) {
  const { id, key, title } = ticket
  const Name = isWhole ? 'p' : 'h1'
  return (
    <header className={`own-head${hasTrafficLights ? ' has-traffic-lights' : ''}`}>
      {!isWhole && <Sweep ticketId={id} />}
      <div className="own-line">
        <Name className="own-name">
          <span className="own-key">{key}</span>
          <span className="own-title" title={title} dir="auto">
            {title}
          </span>
        </Name>
        <FaceButton isWhole={isWhole} />
        {!isWhole && (
          <button type="button" className="column-button" aria-label="Open the page in the app" title="Open the page in the app" onClick={() => getApi().popouts.openPage()}>
            <Icon name="layout-dashboard" size={13} />
          </button>
        )}
        <PinButton wasOnTop={isOnTop} />
        <button type="button" className="column-button" aria-label="Bring it back into the app" title="Bring it back into the app" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && getApi().popouts.bringBack(id)}>
          <Icon name="undo-2" size={13} />
        </button>
      </div>
      {!isWhole && <DoesNow ticket={ticket} />}
    </header>
  )
}

/** Claude's plan is read and answered on the ticket's page: here is only that there is one. */
function PlanWaits({ ticketId }: { ticketId: string }) {
  const isOpen = usePlan(ticketId)?.state === 'open'
  return (
    // Always there, or a screen reader would not hear what comes into it.
    <div className="own-plan" role="status">
      {isOpen && (
        <>
          <span>Claude has a plan for you</span>
          <button type="button" className="btn btn-small btn-primary" onClick={() => getApi().popouts.openPage('plan')}>
            Read it in the app
          </button>
        </>
      )}
    </div>
  )
}

/** The glow of the ticket's news, around the whole window. */
function Ring({ ticketId }: { ticketId: string }) {
  const { className, style } = useLook(
    noticeStore((s) => s.glowing[ticketId]),
    noticeStore((s) => s.about[ticketId]?.kind) === 'needs-you',
    ticketId
  )
  return <span className={`term-frame own-ring ${className}`} style={style} aria-hidden="true" />
}

/**
 * The terminal: all of the window below its head, or below the page with a line to drag. There it comes with the session, or with why there is
 * none. One that has ended before leaves its place to the page, but for Resume: what stood last on its screen is in the app.
 */
function TerminalPart({ ticket, isWhole, colours }: { ticket: Ticket; isWhole: boolean; colours: CSSProperties }) {
  const { id, sessionId } = ticket
  const isLive = useUi((s) => selectRunning(s, id) === true || id in s.startingSince || id in s.startProblem)
  const isKnown = useUi((s) => s.running !== null)
  const claudeProblem = useUi((s) => s.claudeProblem)
  const height = useUi((s) => s.drawerHeight)
  const [windowHeight, setWindowHeight] = useState(window.innerHeight)
  useEffect(() => {
    const onResize = (): void => setWindowHeight(window.innerHeight)
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  // Once it is there it stays, as nothing else has what is on it.
  const [isMade, setMade] = useState(!isWhole)
  const isThere = !isWhole || isLive || (isMade && sessionId !== undefined)
  if (isThere !== isMade) setMade(isThere)
  if (!isThere) {
    if (sessionId === undefined || !isKnown) return null
    return (
      <div className="own-rest" role="group" aria-label="Terminal">
        <span role="status">Session not running</span>
        <button
          type="button"
          className="btn btn-small btn-primary"
          disabled={claudeProblem !== null}
          title={claudeProblem ?? undefined}
          onKeyDown={noRepeat}
          onClick={() => void resumeTicket(id)}
        >
          Resume
        </button>
      </div>
    )
  }
  const max = Math.max(MIN_DRAWER, windowHeight - LEAST_PAGE)
  const shown = Math.min(max, Math.max(MIN_DRAWER, height))
  return (
    <section className="own-part" style={isWhole ? { height: shown, ...colours } : undefined} aria-label={isWhole ? 'Terminal' : undefined}>
      {isWhole && (
        <>
          <Divider className="drawer-handle" label="Resize terminal" isRow size={shown} min={MIN_DRAWER} max={max} onSize={(px) => useUi.getState().setDrawerHeight(Math.min(max, px))} onReset={() => useUi.getState().resetSize('drawerHeight')} />
          <div className="own-part-head">
            <Sweep ticketId={id} />
            <DoesNow ticket={ticket} />
          </div>
        </>
      )}
      <OwnTerminal key="terminal" ticket={ticket}>
        {isWhole ? <TerminalCover ticket={ticket} /> : <OwnCover ticket={ticket} />}
      </OwnTerminal>
    </section>
  )
}
/** What the page keeps of the height: its line, the ticket's header and the tabs, with something under them. */
const LEAST_PAGE = 250

export function SmallWindow({ ticketId, isOnTop, to }: { ticketId: string; isOnTop: boolean; to?: LeadsTo | undefined }) {
  useLiveTheme()
  useLiveFonts()
  const hasAnswer = useTold(ticketId)
  const isWhole = useIsWholeTicket()
  const switches = useOwnSwitches()
  const ticket = useUi((s) => s.tickets[ticketId])
  // With the terminal alone all of it in the terminal's colours, as a column is.
  const { theme } = useTerminalTheme()
  const colours = useMemo(() => ({ colorScheme: theme.type, ...deriveCssVars(theme) }), [theme])
  const led = useRef(to)
  return (
    <main className={`own-window${isWhole ? ' is-ticket' : ''}`} style={isWhole ? undefined : colours}>
      {!ticket && hasAnswer && (
        <p className="own-none" role="status">
          This ticket cannot be shown now. Close this window to have it back in the app.
        </p>
      )}
      {ticket && (
        <>
          <Header ticket={ticket} isWhole={isWhole} isOnTop={isOnTop} />
          {isWhole ? <TicketPage key="page" ticketId={ticketId} switches={switches} led={led} /> : <PlanWaits key="plan" ticketId={ticketId} />}
          <TerminalPart key="terminal" ticket={ticket} isWhole={isWhole} colours={colours} />
          <Ring ticketId={ticketId} />
        </>
      )}
    </main>
  )
}
