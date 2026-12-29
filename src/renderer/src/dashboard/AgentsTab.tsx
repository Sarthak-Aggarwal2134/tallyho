import { useCallback, useMemo, useRef, useState, type JSX } from 'react'
import { deriveAgentTree } from '@shared/agents'
import { modelLabel } from '@shared/modelChoice'
import { DiagramCanvas } from '../diagram/DiagramCanvas'
import { EmptyState } from '../onboarding/EmptyState'
import { usePhone } from '../shell/usePhone'
import { selectDone, selectFlipFace, selectFolded, selectLayout, selectStatus, useUi } from '../store'
import { openTerminal } from '../terminal/openTerminal'
import { statusWords } from '../util/statusWords'
import { useColumnWidth } from '../util/useColumnWidth'
import { useSecondClock } from '../util/useSecondClock'
import { HelperDetail } from './agents/HelperDetail'
import { TimelineView } from './agents/TimelineView'
import { TreeView } from './agents/TreeView'
import { usePresetSetting } from './PresetSwitch'
import { agentsToDiagram, hudFacts, isFoldId, latestSettings, mainNow, mainSublabel, mainTone } from './agentsGraph'

const NO_EVENTS: never[] = []
/**
 * From this width of the dashboard column the detail panel docks beside the canvas (spec §5.0); below it the card opens
 * over the canvas. The column, not the window: in Side by side a wide window still has a narrow dashboard. 820 px of
 * column is about the 1100 px window Task 5 docked from in Dashboard first (ruling P17).
 */
const DOCK_MIN_WIDTH = 820

/** Keyed by ticket id by its parent, so the expanded folds, the cap and the open card reset when the ticket changes. */
export function AgentsTab({ ticketId }: { ticketId: string }): JSX.Element {
  const events = useUi((s) => s.events[ticketId]) ?? NO_EVENTS
  const status = useUi((s) => selectStatus(s, ticketId))
  const isDone = useUi((s) => selectDone(s, ticketId))
  const [view] = usePresetSetting('agentsView')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [openId, setOpenId] = useState<string | null>(null)
  // "+N" shows everything; there is no partial step for helpers.
  const [uncapped, setUncapped] = useState(false)
  const phone = usePhone()
  // Folded, on Flip's other face, or closed under a narrow window's page.
  const isTerminalAway = useUi((s) => (phone ? !s.phoneTerminalOpen : selectLayout(s) === 'flip' ? selectFlipFace(s) === 'dashboard' : selectFolded(s)))
  const rootRef = useRef<HTMLDivElement>(null)
  const docked = useColumnWidth(rootRef) >= DOCK_MIN_WIDTH

  const ended = status === 'ended'
  const tree = useMemo(() => deriveAgentTree(events, ended), [events, ended])
  // For the Tree and the cards. The Flow and the Timeline work Main out from the status themselves.
  const rows = useMemo(() => tree.map((n) => (n.parentId === null ? mainNow(n, events, status) : n)), [tree, events, status])
  const helpers = tree.filter((n) => n.parentId !== null)
  const running = helpers.filter((n) => n.status === 'running').length
  // Running durations on the cards count up every second, and the Timeline's "now" and Main's row in the Tree move on while
  // the session is busy, Main working alone included (final review I4).
  const busy = status === 'working' || status === 'helpers-running'
  const now = useSecondClock(running > 0 || (view !== 'flow' && busy))
  const { model, effort } = useMemo(() => latestSettings(events), [events])
  const sublabel = useMemo(() => mainSublabel(events, status, statusWords(status, events, isDone)), [events, status, isDone])
  const hud = useMemo(() => hudFacts(events, status), [events, status])
  const graph = useMemo(
    () =>
      agentsToDiagram(tree, {
        expanded,
        now,
        ...(uncapped ? { cap: Infinity } : {}),
        main: { sublabel, tone: mainTone(status, events.length > 0), ...(hud ? { hud } : {}) }
      }),
    [tree, expanded, now, uncapped, sublabel, status, events.length, hud]
  )

  const onOpen = useCallback((id: string) => setOpenId((prev) => (prev === id ? null : id)), [])
  const onNodeClick = useCallback((id: string) => {
    if (isFoldId(id)) setExpanded((prev) => new Set(prev).add(id))
    else onOpen(id)
  }, [onOpen])
  const onMoreClick = useCallback(() => setUncapped(true), [])
  const closeDetail = useCallback(() => setOpenId(null), [])

  const done = helpers.length - running
  const open = openId === null ? undefined : rows.find((n) => n.id === openId)
  const detail = open ? <HelperDetail node={open} events={events} onClose={closeDetail} placement={docked ? 'docked' : 'overlay'} /> : null

  return (
    <div ref={rootRef} className="agents-tab">
      <dl className="agents-header">
        <div>
          <dt>Model</dt>
          <dd title={model ?? undefined}>{model === null ? '—' : modelLabel(model)}</dd>
        </div>
        <div>
          <dt>Effort</dt>
          <dd>{effort ?? '—'}</dd>
        </div>
        <div>
          <dt>Helpers</dt>
          <dd>{helpers.length === 0 ? '—' : `${running} running · ${done} done`}</dd>
        </div>
      </dl>
      <div className="agents-body">
        <div className="agents-stage">
          {view === 'tree' ? (
            <TreeView tree={rows} now={now} selectedId={open ? open.id : null} onOpen={onOpen} />
          ) : view === 'timeline' ? (
            <TimelineView tree={tree} events={events} now={now} status={status} selectedId={open ? open.id : null} onOpen={onOpen} />
          ) : (
            <DiagramCanvas graph={graph} direction="RIGHT" onNodeClick={onNodeClick} onMoreClick={onMoreClick} selectedId={open ? open.id : null} />
          )}
          {helpers.length === 0 && (
            <div className="agents-empty">
              <EmptyState compact title="No helpers yet." body="Helpers appear here when Claude hands part of the work to them." action={isTerminalAway ? { label: 'Open the terminal', onClick: openTerminal } : undefined} />
            </div>
          )}
          {!docked && detail}
        </div>
        {docked && detail}
      </div>
    </div>
  )
}
