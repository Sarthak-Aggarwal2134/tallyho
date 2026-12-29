// The one canvas behind every diagram: visible graph → layout (once per structure) → React Flow.
// Mostly read-only: pan, zoom and fit; no dragging, selecting or connecting.
import '@xyflow/react/dist/style.css'
import './diagram.css'
import {
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type EdgeTypes,
  type FitViewOptions,
  type OnNodesChange
} from '@xyflow/react'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type JSX } from 'react'
import { structureKey } from '@shared/diagram/structureKey'
import type { DiagramEdge, DiagramGraph, DiagramNode, LayoutBox, LayoutDirection, LayoutEngine, LayoutPreset } from '@shared/diagram/types'
import { impactRanks } from '@shared/impactGraph'
import { createElkEngine, LayoutSupersededError } from './elkEngine'
import { layoutParents } from './elkGraph'
import { DiagramActionsContext, NODE_TYPES, type DiagramActions, type DiagramFlowNode, type DiagramNodeData } from './nodes'
import { SpokeEdge, spokeEnds } from './SpokeEdge'
import { ThreadEdge } from './ThreadEdge'

export interface DiagramCanvasProps {
  graph: DiagramGraph
  direction: LayoutDirection
  /** The Graph tab's view (see `LayoutPreset`); absent is Folders. Left to right and Rings expect a graph without groups. */
  preset?: LayoutPreset
  /** Defaults to an ELK engine of this canvas's own (the worker behind it is shared). */
  engine?: LayoutEngine
  onNodeClick?(id: string): void
  onMoreClick?(id: string): void
  /** Folder labels fold their folder; a folded box (`meta.folded`) opens again. */
  onToggleGroup?(id: string): void
  /** The card whose details are open; null for none. Leave it out where cards are not selectable. */
  selectedId?: string | null
}

/** The last finished layout: the structure it was computed for and where everything went. */
interface LaidOut {
  graph: DiagramGraph
  direction: LayoutDirection
  preset: LayoutPreset | undefined
  boxes: Map<string, LayoutBox>
}

const FIT: FitViewOptions<DiagramFlowNode> = { padding: '24px', maxZoom: 1 }
// A HUD label sits above its card, outside the card's box, so leave room for it at the top.
const FIT_HUD: FitViewOptions<DiagramFlowNode> = { padding: { top: '64px', right: '24px', bottom: '24px', left: '24px' }, maxZoom: 1 }
// A card that is alone needs no more room than itself, or it would be small beside the note about helpers in a low window.
const FIT_ALONE: FitViewOptions<DiagramFlowNode> = { padding: '6px', maxZoom: 1 }
const FIT_ALONE_HUD: FitViewOptions<DiagramFlowNode> = { padding: { top: '42px', right: '6px', bottom: '6px', left: '6px' }, maxZoom: 1 }
/** At most this many HUD labels at once (spec §5.0). */
const MAX_HUD = 2
const REFIT_MS = 200
/** How far out a fit or the zoom-out control may go. Rings grow fast with crowded rings (ruling on Task 13), so further. */
const MIN_ZOOM = 0.1
const MIN_ZOOM_RINGS = 0.05
// color: null leaves the arrowhead's colour to diagram.css, so it follows the theme.
const ARROW = { type: MarkerType.ArrowClosed, width: 16, height: 16, color: null }
const FLOW_TYPE = { group: 'diagramGroup', item: 'diagramItem', more: 'diagramMore' } as const
/** Live edges are the thread; Rings' edges are straight spokes; every other edge is React Flow's default bezier. */
const EDGE_TYPES = { thread: ThreadEdge, spoke: SpokeEdge } satisfies EdgeTypes
// Stacking (zIndexMode="manual"): folder boxes by depth, then every edge, then every card, so an
// edge never draws over a card, whichever folders its ends sit in.
const Z_EDGE = 10
const Z_CARD = 20

/** How the canvas shows one node: `selected` only where the canvas has a selection, `hud` only for the first few. */
interface Shown {
  selectedId: string | null | undefined
  hud: ReadonlySet<string>
}

function displayData(n: DiagramNode, depth: number, shown: Shown): DiagramNodeData {
  return {
    label: n.label,
    tone: n.tone,
    depth,
    ...(n.meta?.['folded'] === 'true' ? { folded: true } : {}),
    ...(n.sublabel !== undefined ? { sublabel: n.sublabel } : {}),
    ...(n.hidden !== undefined ? { hidden: n.hidden } : {}),
    ...(n.labelStyle !== undefined ? { labelStyle: n.labelStyle } : {}),
    ...(n.aside !== undefined ? { aside: n.aside } : {}),
    ...(n.primary ? { primary: true } : {}),
    ...(shown.selectedId !== undefined ? { selected: n.id === shown.selectedId } : {}),
    ...(n.hud !== undefined && shown.hud.has(n.id) ? { hud: n.hud } : {})
  }
}

/**
 * React Flow nodes for the laid-out structure, parents before children. Text and tone come from
 * `current` (so status and label changes show at once), positions from the last layout.
 */
function toFlowNodes(laidOut: LaidOut, current: DiagramGraph, selectedId: string | null | undefined): DiagramFlowNode[] {
  const latest = new Map(current.nodes.map((n) => [n.id, n]))
  const shown: Shown = { selectedId, hud: new Set(current.nodes.filter((n) => n.hud).slice(0, MAX_HUD).map((n) => n.id)) }
  const parents = layoutParents(laidOut.graph.nodes)
  const [source, target] = laidOut.direction === 'DOWN' ? [Position.Bottom, Position.Top] : [Position.Right, Position.Left]
  const out: DiagramFlowNode[] = []
  const depth = new Map<string, number>()
  const waiting = new Map<string, DiagramNode[]>()
  const emit = (n: DiagramNode, parentId: string | null): void => {
    const box = laidOut.boxes.get(n.id)
    if (!box || depth.has(n.id)) return
    const d = parentId === null ? 0 : (depth.get(parentId) ?? 0) + 1
    depth.set(n.id, d)
    out.push({
      id: n.id,
      type: FLOW_TYPE[n.kind],
      position: { x: box.x, y: box.y },
      width: box.width,
      height: box.height,
      ...(parentId !== null ? { parentId } : {}),
      zIndex: n.kind === 'group' ? d : Z_CARD,
      sourcePosition: source,
      targetPosition: target,
      data: displayData(latest.get(n.id) ?? n, d, shown)
    } as DiagramFlowNode)
    for (const child of waiting.get(n.id) ?? []) emit(child, n.id)
    waiting.delete(n.id)
  }
  for (const n of laidOut.graph.nodes) {
    const parentId = parents.get(n.id) ?? null
    if (parentId === null || depth.has(parentId)) emit(n, parentId)
    else waiting.set(parentId, [...(waiting.get(parentId) ?? []), n])
  }
  return out
}

function toFlowEdges(laidOut: LaidOut, current: DiagramGraph, shown: ReadonlySet<string>): Edge[] {
  const latest = new Map<string, DiagramEdge>()
  for (const e of current.edges) if (!latest.has(e.id)) latest.set(e.id, e)
  const seen = new Set<string>()
  const out: Edge[] = []
  for (const e of laidOut.graph.edges) {
    if (seen.has(e.id) || e.source === e.target || !shown.has(e.source) || !shown.has(e.target)) continue
    seen.add(e.id)
    // Count and liveness from the current graph: a helper finishing changes them without a new layout.
    const now = latest.get(e.id) ?? e
    const count = now.count ?? 1
    // Rings has no folders, so its boxes are all in canvas coordinates.
    const [from, to] = [laidOut.boxes.get(e.source), laidOut.boxes.get(e.target)]
    const spoke = laidOut.preset === 'rings' && !now.live && from && to ? spokeEnds(from, to) : null
    out.push({
      id: e.id,
      source: e.source,
      target: e.target,
      zIndex: Z_EDGE,
      // The thread needs no arrowhead: it runs one way, and its dot shows which.
      ...(now.live
        ? { type: 'thread', className: 'diagram-edge is-live' }
        : spoke
          ? { type: 'spoke', className: 'diagram-edge', markerEnd: ARROW, data: spoke }
          : { type: 'default', className: 'diagram-edge', markerEnd: ARROW }),
      ...(count > 1 ? { label: `×${count}` } : {})
    })
  }
  return out
}

const sameData = (a: DiagramNodeData, b: DiagramNodeData): boolean =>
  a.label === b.label &&
  a.sublabel === b.sublabel &&
  a.tone === b.tone &&
  a.hidden === b.hidden &&
  a.depth === b.depth &&
  a.folded === b.folded &&
  a.labelStyle === b.labelStyle &&
  a.aside === b.aside &&
  a.primary === b.primary &&
  a.selected === b.selected &&
  a.hud === b.hud

/**
 * Carries React Flow's measurements over to the new node objects, and reuses an old object
 * outright when nothing about it changed. Without `measured`, React Flow drops the handle bounds
 * of a re-created node and its edges blink out until it is measured again.
 */
function mergeNodes(prev: readonly DiagramFlowNode[], next: DiagramFlowNode[]): DiagramFlowNode[] {
  const old = new Map(prev.map((n) => [n.id, n]))
  return next.map((n) => {
    const p = old.get(n.id)
    if (!p || p.type !== n.type || p.parentId !== n.parentId || p.width !== n.width || p.height !== n.height) return n
    const moved = p.position.x !== n.position.x || p.position.y !== n.position.y || p.sourcePosition !== n.sourcePosition
    if (!moved && sameData(p.data, n.data)) return p
    return p.measured ? { ...n, measured: p.measured } : n
  })
}

function Canvas({ graph, direction, preset, engine, onNodeClick, onMoreClick, onToggleGroup, selectedId }: DiagramCanvasProps): JSX.Element {
  const flowId = useId()
  const { fitView } = useReactFlow<DiagramFlowNode>()
  const ownEngine = useRef<LayoutEngine | null>(null)
  const layoutEngine = engine ?? (ownEngine.current ??= createElkEngine())

  // Layout runs only when the structure, direction or preset changes; tone and text changes re-render in place,
  // except in Left to right and Rings, where a node changing rank (say, impacted to changed) moves it.
  const key = useMemo(
    () => `${direction}|${preset ?? 'folders'}|${structureKey(graph, preset === undefined || preset === 'folders' ? undefined : impactRanks(graph))}`,
    [graph, direction, preset]
  )
  const [laidOut, setLaidOut] = useState<LaidOut | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    layoutEngine.layout(graph, { direction, ...(preset !== undefined ? { preset } : {}) }).then(
      (boxes) => {
        if (!live) return
        setLaidOut({ graph, direction, preset, boxes })
        setFailure(null)
      },
      (err: unknown) => {
        if (live && !(err instanceof LayoutSupersededError)) setFailure(err instanceof Error ? err.message : String(err))
      }
    )
    return () => {
      live = false
    }
    // `graph` is deliberately read only when its structure changes: that is the point of `key`.
  }, [key, layoutEngine])

  const desired = useMemo(() => (laidOut ? toFlowNodes(laidOut, graph, selectedId) : []), [laidOut, graph, selectedId])
  const fit = useMemo(() => {
    const hasHud = graph.nodes.some((n) => n.hud)
    if (graph.nodes.length === 1) return hasHud ? FIT_ALONE_HUD : FIT_ALONE
    return hasHud ? FIT_HUD : FIT
  }, [graph])
  const edges = useMemo(
    () => (laidOut ? toFlowEdges(laidOut, graph, new Set(desired.map((n) => n.id))) : []),
    [laidOut, graph, desired]
  )
  const [nodes, setNodes] = useState<DiagramFlowNode[]>([])
  const onNodesChange: OnNodesChange<DiagramFlowNode> = (changes) => setNodes((current) => changes.applyTo(current))

  // Fit once, after the first layout; later layouts keep the user's pan and zoom and animate instead.
  // React Flow "fits" a zero-size (hidden) canvas too, so fit only with a size, count a fit only when
  // it succeeded, and try again when the canvas gets a size.
  const wrapper = useRef<HTMLDivElement>(null)
  const fitted = useRef(false)
  const hasNodes = useRef(false)
  // A hand-made pan or zoom stops the automatic refits; the Fit control starts them again.
  const userMoved = useRef(false)
  const shownCount = useRef(0)
  const tryFit = useCallback(() => {
    const el = wrapper.current
    if (fitted.current || !hasNodes.current || !el || el.offsetWidth === 0 || el.offsetHeight === 0) return
    void fitView(fit).then((ok) => {
      if (ok) fitted.current = true
    })
  }, [fitView, fit])
  useEffect(() => {
    setNodes((prev) => mergeNodes(prev, desired))
    const grew = desired.length > shownCount.current
    shownCount.current = desired.length
    hasNodes.current = desired.length > 0
    if (!fitted.current) tryFit()
    else if (grew && !userMoved.current) void fitView({ ...fit, duration: REFIT_MS })
  }, [desired, tryFit, fitView, fit])
  // React Flow passes the DOM event for a user's pan or zoom and null for one made in code (fitView).
  const onMoveStart = useCallback((event: unknown) => {
    if (event) userMoved.current = true
  }, [])
  // The Controls' Fit button fits by itself, then calls this.
  const onFitView = useCallback(() => {
    userMoved.current = false
  }, [])
  useEffect(() => {
    const el = wrapper.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let frame = 0
    const observer = new ResizeObserver(() => {
      // Next frame, so React Flow has taken the new size first.
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => {
        // Resized after the first fit (a drawer drag, a window resize): keep the whole picture in view, unless the user has taken over.
        if (fitted.current && !userMoved.current && hasNodes.current && el.offsetWidth > 0 && el.offsetHeight > 0) void fitView(fit)
        else tryFit()
      })
    })
    observer.observe(el)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [tryFit, fitView, fit])

  // Turn the position transition on only once the first positions have been painted.
  const [animate, setAnimate] = useState(false)
  const ready = laidOut !== null
  useEffect(() => {
    if (!ready) return
    let second = 0
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => setAnimate(true))
    })
    return () => {
      cancelAnimationFrame(first)
      cancelAnimationFrame(second)
    }
  }, [ready])

  const actions = useMemo<DiagramActions>(
    () => ({ ...(onNodeClick ? { onNodeClick } : {}), ...(onMoreClick ? { onMoreClick } : {}), ...(onToggleGroup ? { onToggleGroup } : {}) }),
    [onNodeClick, onMoreClick, onToggleGroup]
  )

  return (
    <div ref={wrapper} className={`diagram${animate ? ' is-animated' : ''}`} data-layout={laidOut ? 'ready' : 'pending'} aria-busy={!laidOut}>
      <DiagramActionsContext.Provider value={actions}>
        <ReactFlow<DiagramFlowNode, Edge>
          id={flowId}
          nodes={nodes}
          edges={edges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          onNodesChange={onNodesChange}
          onMoveStart={onMoveStart}
          zIndexMode="manual"
          nodesDraggable={false}
          nodesConnectable={false}
          nodesFocusable={false}
          edgesFocusable={false}
          elementsSelectable={false}
          deleteKeyCode={null}
          selectionKeyCode={null}
          multiSelectionKeyCode={null}
          fitViewOptions={fit}
          minZoom={preset === 'rings' ? MIN_ZOOM_RINGS : MIN_ZOOM}
          maxZoom={2}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
          {/* React Flow's attribution stays (its maintainers ask that it is hidden only with a subscription); diagram.css mutes it. */}
          <Controls showInteractive={false} orientation="horizontal" fitViewOptions={fit} onFitView={onFitView} />
        </ReactFlow>
      </DiagramActionsContext.Provider>
      {failure ? (
        <p className="diagram-message" role="status">
          Could not lay out this diagram: {failure}
        </p>
      ) : (
        !laidOut && <p className="diagram-message">Laying out…</p>
      )}
    </div>
  )
}

export function DiagramCanvas(props: DiagramCanvasProps): JSX.Element {
  return (
    <ReactFlowProvider>
      <Canvas {...props} />
    </ReactFlowProvider>
  )
}
