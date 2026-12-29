import { useCallback, useEffect, useMemo, useRef, useState, type JSX } from 'react'
import type { ImpactResult } from '@shared/ipc'
import { shownCountOf } from '@shared/impactGraph'
import { foldGroups, ungroup } from '@shared/diagram/visible'
import { errorMessage, getApi } from '../api'
import { DiagramCanvas } from '../diagram/DiagramCanvas'
import { useUi } from '../store'
import { useTurnsEnded } from './turns'
import { usePresetSetting } from './PresetSwitch'

const DEFAULT_DEPTH = 2
const DEFAULT_CAP = 60
const CAP_STEP = 60
const MAX_CAP = 240

/**
 * "3 changed · 36 of 255 shown", or how many folders the changed nodes are folded into, one card each. With very many folders a
 * card stands for several (foldChanged): then it is the cards that are counted. What such a card stands for counts as shown; what
 * is in a "+N" does not.
 */
function countsOf({ graph, changedCount, total }: Extract<ImpactResult, { kind: 'ok' }>): string {
  const shown = `${shownCountOf(graph)} of ${total} shown`
  const cards = graph.nodes.filter((n) => n.kind === 'item' && n.tone === 'changed' && n.hidden !== undefined)
  if (cards.length === 0) return `${changedCount} changed · ${shown}`
  const word = cards.some((n) => n.meta?.['folders'] !== undefined) ? 'card' : 'folder'
  return `${changedCount} changed, in ${cards.length} ${word}${cards.length === 1 ? '' : 's'} · ${shown}`
}

function Legend(): JSX.Element {
  return (
    <ul className="graph-legend" aria-label="Legend">
      <li>
        <span className="swatch tone-changed" aria-hidden="true" />
        Changed
      </li>
      <li>
        <span className="swatch tone-impacted" aria-hidden="true" />
        Depends on it
      </li>
      <li>
        <span className="swatch tone-neutral" aria-hidden="true" />
        Uses
      </li>
      <li>
        <span className="swatch more" aria-hidden="true">
          +N
        </span>
        More, folded
      </li>
    </ul>
  )
}

/**
 * The whole drawing of the Graph tab: the code around the change, function by function.
 * Keyed by ticket id by its parent, so depth, cap and the last result reset when the ticket changes. The view (Folders,
 * Left to right, Rings; switched in the tab bar) changes only how the same graph is laid out (spec §5.4).
 */
export function AllCode({ ticketId }: { ticketId: string }): JSX.Element {
  const [view] = usePresetSetting('graphView')
  const [depth, setDepth] = useState(DEFAULT_DEPTH)
  const [cap, setCap] = useState(DEFAULT_CAP)
  const [result, setResult] = useState<ImpactResult | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [reload, setReload] = useState(0)
  const worktreePath = useUi((s) => s.tickets[ticketId]?.worktreePath)
  const turnsEnded = useTurnsEnded(ticketId)
  const requestId = useRef(0)

  // Re-query when the controls change, when the ticket gets its worktree and after each of Claude's turns,
  // however it ended (the diff has moved). The previous picture stays up meanwhile, so the graph does not blink.
  useEffect(() => {
    const mine = ++requestId.current
    getApi()
      .graph.impact(ticketId, { depth, cap })
      .then(
        (r) => {
          if (mine !== requestId.current) return
          setResult(r)
          setLoadError(null)
        },
        (err: unknown) => {
          if (mine !== requestId.current) return
          setLoadError(errorMessage(err))
        }
      )
  }, [ticketId, depth, cap, reload, worktreePath, turnsEnded])

  const showMore = useCallback(() => setCap((c) => Math.min(MAX_CAP, c + CAP_STEP)), [])

  // Folders the user folded into one box (spec §7.5); drawn here, so main is not asked again.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const toggleGroup = useCallback(
    (id: string) =>
      setCollapsed((cur) => {
        const next = new Set(cur)
        if (!next.delete(id)) next.add(id)
        return next
      }),
    []
  )
  const shown = useMemo(() => {
    if (result?.kind !== 'ok') return null
    // Only Folders draws folders; the other views lay out the same nodes without them.
    if (view !== 'folders') return ungroup(result.graph)
    const g = foldGroups(result.graph, collapsed)
    if (g === result.graph) return g
    return { ...g, nodes: g.nodes.map((n) => (collapsed.has(n.id) && n.kind === 'item' ? { ...n, meta: { ...n.meta, folded: 'true' } } : n)) }
  }, [result, collapsed, view])

  const truncated = result?.kind === 'ok' && result.truncated
  /** The default branch, when it has everything of the ticket: nothing is matched then, neither well nor approximately. */
  const sameAs = result?.kind === 'empty' ? result.sameAs : undefined

  const isRough = result?.kind !== undefined && result.kind !== 'empty' ? result.approximate : result?.reason === 'no-changes' && result.approximate

  let body: JSX.Element
  if (loadError !== null && result === null) {
    body = (
      <div className="graph-empty" role="alert">
        <h2>Couldn't load the graph</h2>
        <p className="muted">{loadError}</p>
        <button type="button" className="btn" onClick={() => setReload((n) => n + 1)}>
          Retry
        </button>
      </div>
    )
  } else if (result === null) {
    body = <p className="graph-empty muted">Reading the code…</p>
  } else if (result.kind === 'ok') {
    // Keyed by the view, so a switch fits the new picture afresh.
    body = (
      <DiagramCanvas
        key={view}
        graph={shown ?? result.graph}
        direction="RIGHT"
        preset={view}
        onMoreClick={showMore}
        {...(view === 'folders' ? { onToggleGroup: toggleGroup } : {})}
      />
    )
  } else if (result.reason === 'no-code') {
    body = <p className="graph-empty muted">The app knows no language in this repository, so there is nothing to draw. The board and the story still work.</p>
  } else if (result.reason === 'no-changes' && sameAs !== undefined) {
    // An untouched ticket and one whose branch is merged look the same in git, so this holds for both.
    body = (
      <div className="graph-empty">
        <h2>Everything here is already in {sameAs}.</h2>
      </div>
    )
  } else if (result.reason === 'no-changes') {
    body = (
      <div className="graph-empty">
        <h2>Nothing changed yet</h2>
        <p className="muted">Once this ticket edits code the graph knows about, what it touches appears here.</p>
      </div>
    )
  } else if (result.reason === 'no-worktree' && result.why !== undefined) {
    body = (
      <div className="graph-empty">
        <h2>There is no graph here</h2>
        <p className="muted">{result.why}</p>
      </div>
    )
  } else {
    body = (
      <div className="graph-empty">
        <h2>This ticket hasn't started</h2>
        <p className="muted">Start it to see which parts of the code its changes touch.</p>
      </div>
    )
  }

  return (
    <div className="graph-tab">
      <div className="graph-controls">
        <label className="graph-depth">
          Depth <span className="graph-depth-value">{depth}</span>
          <input type="range" min={1} max={3} step={1} value={depth} aria-label="Depth" onChange={(e) => setDepth(Number(e.currentTarget.value))} />
        </label>
        <button type="button" className="btn" disabled={!truncated || cap >= MAX_CAP} onClick={showMore}>
          Show more
        </button>
        {result?.kind === 'ok' && (
          <span className="muted small">
            {countsOf(result)}
          </span>
        )}
      </div>
      {isRough && sameAs === undefined && <p className="graph-note muted small">Some lines are matched roughly.</p>}
      {loadError !== null && result !== null && (
        <p className="graph-note small is-error" role="alert">
          Couldn't refresh the graph view: {loadError}
        </p>
      )}
      {result?.kind === 'ok' && <Legend />}
      <div className="graph-stage">{body}</div>
    </div>
  )
}
