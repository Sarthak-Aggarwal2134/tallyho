// The page of a window that shows one part of a ticket: its graph, its board, or the chat about its change (OWN_PAGES in src/shared/ipc.ts). The frame is the same for each
// kind; what stands in it, and the switches in its header, are the kind's own.
import { useEffect, useMemo, useRef, useState, type ComponentType } from 'react'
import type { AppPart, BoardSpot, OwnPage } from '@shared/ipc'
import { plainText } from '@shared/sanitize'
import type { Appearance } from '@shared/settings'
import { getApi } from '../api'
import { BoardTab } from '../dashboard/board/BoardTab'
import { GraphSwitches, GraphTab, useGraphPage } from '../dashboard/GraphTab'
import { OwnPresets } from '../dashboard/PresetSwitch'
import { useSummary } from '../dashboard/useSummary'
import { SidePanel } from '../dashboard/why/SidePanel'
import { keepInMain, useSide } from '../dashboard/why/sideStore'
import { useSideChat } from '../dashboard/why/useSideChat'
import { Icon } from '../shell/Icon'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { useLiveFonts } from '../theme/fonts'
import { useLiveTheme } from '../theme/useLiveTheme'
import { hasTrafficLights, PinButton } from './frame'
import { OnlyReads } from './onlyReads'
import { useTicketTold } from './ticketTold'

interface Kind {
  /** What it is called in the title and for a screen reader. */
  name: string
  Switches?: ComponentType<{ ticketId: string }>
  Body: ComponentType<{ ticketId: string; spot?: BoardSpot | undefined }>
  /** The part of the page in the app that it belongs to. */
  part: AppPart
  /** It is in one window at a time, and this is the way back. */
  isMoved?: true
}
const KINDS: Record<OwnPage, Kind> = {
  graph: { name: 'Graph', Switches: GraphSwitches, Body: GraphBody, part: 'graph' },
  board: { name: 'Board', Body: BoardBody, part: 'board' },
  side: { name: 'Ask about this change', Body: ChatBody, part: 'why', isMoved: true }
}

/** The same chat as beside Why / Impact, and over it in one sentence what it is about. */
function ChatBody({ ticketId }: { ticketId: string }) {
  const side = useSideChat(ticketId)
  const { summary } = useSummary(ticketId)
  const panel = useRef<HTMLElement>(null)
  const field = useRef<HTMLTextAreaElement>(null)
  const arrived = useSide((s) => s.arrived)
  useEffect(() => keepInMain(ticketId), [ticketId])
  const what = plainText(summary?.what.short ?? '')
  return (
    <div className="page-chat">
      {what !== '' && (
        <p className="page-about" title={what}>
          {what}
        </p>
      )}
      {/* It came to the front for a question, by its button or by "Ask about this". */}
      <SidePanel ticketId={ticketId} side={side} panel={panel} field={field} isBeside led={arrived + 1} />
    </div>
  )
}

/** To present it on another screen. It begins where the press in the app was, and goes where the next one leads. */
function BoardBody({ ticketId, spot: first }: { ticketId: string; spot?: BoardSpot | undefined }) {
  const [spot, setSpot] = useState(first)
  useEffect(() => getApi().popouts.onSpot(setSpot), [])
  return (
    <div className="tab-panel is-scroll">
      <BoardTab key={ticketId} ticketId={ticketId} spot={spot} />
    </div>
  )
}

/** The film and the lists scroll; the drawing of all the code fills the window. */
function GraphBody({ ticketId }: { ticketId: string }) {
  const [page] = useGraphPage()
  return (
    <div className={`tab-panel ${page === 'functions' ? 'is-fill' : 'is-scroll'}`}>
      <GraphTab key={ticketId} ticketId={ticketId} />
    </div>
  )
}

export function PageWindow({ ticketId, page, isOnTop, spot }: { ticketId: string; page: OwnPage; isOnTop: boolean; spot?: BoardSpot | undefined }) {
  useLiveTheme()
  useLiveFonts()
  const hasAnswer = useTicketTold(ticketId)
  const ticket = useUi((s) => s.tickets[ticketId])
  // What is switched here is of this window, and saved nowhere.
  const [own, setOwn] = useState<Partial<Appearance>>({})
  const presets = useMemo(() => ({ own, set: (next: Partial<Appearance>) => setOwn((was) => ({ ...was, ...next })) }), [own])
  const { name, Switches, Body, part, isMoved } = KINDS[page]
  return (
    <OnlyReads value>
      <OwnPresets value={presets}>
        <main className="page-window">
          {!ticket && hasAnswer && (
            <p className="own-none" role="status">
              This ticket cannot be shown now. You can close this window.
            </p>
          )}
          {ticket && (
            <>
              <header className={`page-head${hasTrafficLights ? ' has-traffic-lights' : ''}`}>
                <h1 className="own-name">
                  <span className="own-key">{ticket.key}</span>
                  <span className="own-title" title={ticket.title} dir="auto">
                    {ticket.title}
                  </span>
                  <span className="page-kind">{name}</span>
                </h1>
                {Switches && <Switches ticketId={ticketId} />}
                <span className="page-buttons">
                  <button type="button" className="column-button" aria-label="Open the page in the app" title="Open the page in the app" onClick={() => getApi().popouts.openPage(part)}>
                    <Icon name="layout-dashboard" size={13} />
                  </button>
                  <PinButton wasOnTop={isOnTop} />
                  {isMoved && (
                    <button type="button" className="column-button" aria-label="Bring it back into the app" title="Bring it back into the app" onKeyDown={noRepeat} onClick={() => getApi().popouts.bringBack(ticketId)}>
                      <Icon name="undo-2" size={13} />
                    </button>
                  )}
                </span>
              </header>
              <Body ticketId={ticketId} spot={spot} />
            </>
          )}
        </main>
      </OwnPresets>
    </OnlyReads>
  )
}
