import { useEffect, useMemo, useState } from 'react'
import { slackThreads } from '@shared/slackConversation'
import { lastEventAt } from '@shared/status'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { markSeen } from '../notices/noticeStore'
import { useGlow } from '../notices/useGlow'
import { FirstTicket } from '../onboarding/FirstRun'
import { useFoundOn, type FoundAt } from '../search/foundStore'
import { OwnPageButton } from '../popout/OwnPageButton'
import { TicketOut } from '../popout/TicketOut'
import { selectIsWhole, useUi } from '../store'
import { relativeTime } from '../util/time'
import { useNow } from '../watcher/useNow'
import { AgentsTab } from './AgentsTab'
import { useAskedTab } from './askTab'
import { Description, descriptionOf } from './Description'
import { ChangesTab } from './changes/ChangesTab'
import { chooseSource, pullStore } from './changes/pullStore'
import { GraphSwitches, GraphTab } from './GraphTab'
import { OriginalSwitch } from './OriginalSwitch'
import { useChosen, usePlan } from './planStore'
import { PlanMark, PlanTab, PlanVersions } from './PlanTab'
import { PresetSwitch, usePresetSetting } from './PresetSwitch'
import { opensOnSlack, SlackArea } from './SlackThread'
import { useSameLook } from '../same/sameStore'
import { SawLine } from '../testing/SawLine'
import { TestingPage } from '../testing/TestingPage'
import { TestMark } from '../testing/TestingTab'
import { useFindings, useTesting } from '../testing/testingStore'
import { ExplorationTab, FindingsMark } from '../testing/ExplorationTab'
import { Tabs } from './Tabs'
import { TicketHeader } from './TicketHeader'
import { TicketLines } from './TicketLines'
import { WatcherPanel } from './WatcherPanel'
import { OverviewMark } from './why/OverviewMark'
import { WhyImpactTab } from './WhyImpactTab'

/** "summary from 2 min ago": when Claude last wrote the Why / Impact summary. Nothing without one. */
function SummaryFrom({ at }: { at: number | null }) {
  const now = useNow()
  return at === null ? null : <span className="tabs-updated">summary from {relativeTime(Math.min(at, now), now)}</span>
}

/** "updated 4 min ago": the ticket's last change or its session's last event, whichever is newer, refreshed every 30 s. */
function Updated({ ticket }: { ticket: Ticket }) {
  const now = useNow()
  const eventAt = useUi((s) => lastEventAt(s.events[ticket.id] ?? [])) ?? 0
  // An event can be newer than the 30 s clock.
  const at = Math.min(Math.max(ticket.updatedAt, eventAt), now)
  return <span className="tabs-updated">updated {relativeTime(at, now)}</span>
}

/** The page of the ticket at hand, or its place while all of it is in a window of its own. `onNew` opens "New ticket", for the first one. */
export function Dashboard({ onNew = () => undefined }: { onNew?(): void }) {
  const away = useUi((s) => (selectIsWhole(s) ? s.tickets[s.selectedId!] : undefined))
  return away ? <TicketOut key={away.id} ticket={away} /> : <Page onNew={onNew} />
}

function Page({ onNew }: { onNew(): void }) {
  const selectedId = useUi((s) => s.selectedId)
  const ticket = useUi((s) => (s.selectedId ? s.tickets[s.selectedId] : undefined))
  const hasTickets = useUi((s) => Object.keys(s.tickets).some((id) => id !== WATCHER_TICKET_ID))
  const ticketsRead = useUi((s) => s.ticketsRead)
  const lastTab = useUi((s) => s.tab)
  const setTab = useUi((s) => s.setTab)
  const [agentsView, setAgentsView] = usePresetSetting('agentsView')
  const [graphPage, setGraphPage] = usePresetSetting('graphPage')
  const [whyView, setWhyView] = usePresetSetting('whyView')
  const [diffView, setDiffView] = usePresetSetting('diffView')
  const linesOf = pullStore((s) => s.source[ticket?.id ?? '']) ?? 'ticket'
  const [summaryAt, setSummaryAt] = useState<number | null>(null)
  const plan = usePlan(ticket?.id)
  const isEarlierPlan = useChosen(ticket?.id) !== undefined
  const onSlack = ticket !== undefined && opensOnSlack(ticket)
  // The threads that stand in the first tab until the ticket is started, its own one and those attached to it.
  const threads = ticket !== undefined && ticket.sessionId === undefined ? slackThreads(ticket) : []
  // Without a thread it is what the ticket says of itself.
  const description = useMemo(() => (ticket === undefined || ticket.sessionId !== undefined ? [] : descriptionOf(ticket)), [ticket])
  // A ticket opens on them in the first tab, whatever tab the ticket before had, or there would be nothing of it to see. It stays
  // there, also once it is started and the helpers have the place, until a tab is chosen. `hasSplit`: what became of a thread that gets a ticket of its own is said there until then, also when it was the last.
  const [opened, setOpened] = useState<{ id?: string; onFirst: boolean; hasSplit: boolean }>({ onFirst: false, hasSplit: false })
  if (opened.id !== ticket?.id) setOpened({ id: ticket?.id, onFirst: onSlack || threads.length > 0 || description.length > 0, hasSplit: false })
  // A search led to a message of the ticket that is open already: back to the first tab, once.
  const found = useFoundOn(ticket?.id)
  const [ledTo, setLedTo] = useState<FoundAt | null>(null)
  if (found && found !== ledTo) {
    setLedTo(found)
    if (threads.length > 0) setOpened((was) => ({ ...was, onFirst: true }))
  }

  useSameLook(ticket)
  const testing = useTesting(ticket?.id ?? '', ticket !== undefined)
  const findings = useFindings(ticket?.id ?? '')
  // A press elsewhere wants a tab: the page opens there, also when it would stay on its first one.
  const isAsked = useAskedTab((s) => s.id !== null && s.id === ticket?.id)
  if (isAsked && opened.onFirst) setOpened({ ...opened, onFirst: false })
  const askedGraph = useAskedTab((s) => s.graph)
  useEffect(() => {
    if (!isAsked) return
    if (askedGraph === 'board') setGraphPage('board')
    else if (askedGraph === 'graph' && graphPage === 'board') setGraphPage('story')
    useAskedTab.setState({ id: null, graph: undefined })
  })

  // This is the ticket on screen: Settings and Worktrees stand in the place of all this.
  useEffect(() => {
    if (selectedId) markSeen(selectedId)
  }, [selectedId])

  // Once the ticket is started, that is said in the header.
  const saysSplit = opened.hasSplit && ticket?.sessionId === undefined
  const reads = threads.length > 0 || saysSplit
  const tab = opened.onFirst ? 'agents' : lastTab
  const conversation = reads && tab === 'agents'
  const describes = !reads && description.length > 0
  // A new message glows in the conversation, or on the tab that leads to it.
  const areaGlow = useGlow(selectedId ?? '', 'conversation', conversation)
  const tabGlow = useGlow(selectedId ?? '', 'conversation', reads && !conversation)

  if (selectedId === WATCHER_TICKET_ID) return <WatcherPanel />

  // With none in the list there is none to pick. Until it was read nobody knows; that it could not be read, a note says.
  if (!hasTickets) return ticketsRead ? <FirstTicket onNew={onNew} /> : null

  if (!selectedId || !ticket) {
    return (
      <div className="empty-state">
        <h2>Pick a ticket</h2>
        <p>Choose one in the list, or make a new ticket, to see what Claude is doing.</p>
      </div>
    )
  }

  return (
    <div className="dashboard">
      {/* The header carries Start, Resume and Mark done on desktop and phone alike (Ruling P8). */}
      <TicketHeader ticket={ticket} isTextBelow={describes} />
      <TicketLines key={ticket.id} ticket={ticket} isPlanRead={tab === 'plan' && !isEarlierPlan} />
      <Tabs
        tab={tab}
        first={onSlack || reads ? 'Conversation' : describes ? 'Description' : undefined}
        firstGlow={tabGlow}
        marks={{
          plan: plan?.state === 'open' && <PlanMark />,
          exploration: findings !== null && findings.list.length > 0 && <FindingsMark count={findings.list.length} />,
          testing: testing.steps.length > 0 && <TestMark testing={testing} />
        }}
        onTab={(t) => {
          // On the tab that is open already there is something new to see only once its last thread was split off.
          if (t === tab && (threads.length > 0 || !saysSplit)) return
          // The store still has the tab of the ticket before. It has to know which one is left, as "Why" folds the terminal.
          if (opened.onFirst) setTab(tab)
          setOpened({ ...opened, onFirst: false, hasSplit: false })
          setTab(t)
        }}
        right={
          <>
            {conversation && threads.length > 0 && <OriginalSwitch ticketId={ticket.id} />}
            {tab === 'agents' && !conversation && !describes && (
              <PresetSwitch
                label="Agents view"
                tour="layouts"
                value={agentsView}
                options={[
                  { id: 'flow', label: 'Flow' },
                  { id: 'tree', label: 'Tree' },
                  { id: 'timeline', label: 'Timeline' }
                ]}
                onChange={(id) => setAgentsView(id === 'tree' ? 'tree' : id === 'timeline' ? 'timeline' : 'flow')}
              />
            )}
            {tab === 'plan' && <PlanVersions ticketId={ticket.id} />}
            {tab === 'graph' && (
              <>
                <GraphSwitches ticketId={ticket.id} />
                <OwnPageButton ticketId={ticket.id} page={graphPage === 'board' ? 'board' : 'graph'} />
              </>
            )}
            {tab === 'changes' && (
              <PresetSwitch
                label="Whose lines"
                value={linesOf}
                options={[
                  { id: 'ticket', label: 'This ticket' },
                  { id: 'pull', label: 'Pull request' }
                ]}
                onChange={(id) => chooseSource(ticket.id, id === 'pull' ? 'pull' : 'ticket')}
              />
            )}
            {tab === 'changes' && (
              <PresetSwitch
                label="How the lines stand"
                tour="layouts"
                value={diffView}
                options={[
                  { id: 'two', label: 'Two columns' },
                  { id: 'one', label: 'One column' }
                ]}
                onChange={(id) => setDiffView(id === 'one' ? 'one' : 'two')}
              />
            )}
            {tab === 'why' && (
              <PresetSwitch
                label="Why / Impact view"
                tour="layouts"
                value={whyView}
                options={[
                  { id: 'cards', label: 'Overview', mark: whyView === 'by-change' && <OverviewMark key={ticket.id} ticketId={ticket.id} /> },
                  { id: 'by-change', label: 'Change by change' }
                ]}
                onChange={(id) => setWhyView(id === 'by-change' ? 'by-change' : 'cards')}
              />
            )}
            {/* Its two switches need the room of the row. */}
            {tab === 'why' ? <SummaryFrom at={summaryAt} /> : tab !== 'changes' && <Updated ticket={ticket} />}
          </>
        }
      />
      <div className={`tab-panel${tab === 'agents' || (tab === 'plan' && plan) || (tab === 'graph' && graphPage === 'functions') ? ' is-fill' : tab === 'changes' ? ' is-fill is-changes' : tab === 'plan' || tab === 'graph' || tab === 'why' || tab === 'testing' || tab === 'exploration' ? ' is-scroll' : ''}`} role="tabpanel" id="tab-panel" aria-labelledby={`tab-${tab}`}>
        {conversation ? (
          <SlackArea
            key={selectedId}
            ticket={ticket}
            className={areaGlow.className}
            style={areaGlow.style}
            onSplit={() => setOpened((was) => ({ ...was, hasSplit: true }))}
          />
        ) : tab === 'agents' && describes ? (
          <Description key={selectedId} ticket={ticket} parts={description} />
        ) : tab === 'agents' ? (
          <AgentsTab key={selectedId} ticketId={selectedId} />
        ) : tab === 'plan' ? (
          <PlanTab key={selectedId} ticketId={selectedId} />
        ) : tab === 'graph' ? (
          <GraphTab key={selectedId} ticketId={selectedId} />
        ) : tab === 'changes' ? (
          <ChangesTab key={selectedId} ticketId={selectedId} />
        ) : tab === 'exploration' ? (
          <ExplorationTab key={selectedId} ticketId={selectedId} findings={findings} />
        ) : tab === 'testing' ? (
          <TestingPage key={selectedId} ticketId={selectedId} testing={testing} top={<SawLine ticketId={selectedId} testing={testing} />} />
        ) : (
          <WhyImpactTab key={selectedId} ticketId={selectedId} onSummaryAt={setSummaryAt} top={<SawLine ticketId={selectedId} testing={testing} />} />
        )}
      </div>
    </div>
  )
}
