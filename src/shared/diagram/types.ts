// The one graph shape behind every diagram (Agents tab, Graph tab). Pure data, no rendering.

export type Tone = 'changed' | 'impacted' | 'running' | 'done' | 'queued' | 'neutral'

export interface DiagramNode {
  id: string
  /** Id of the enclosing 'group' node. Parents come before their children in `nodes`. */
  parentId?: string
  kind: 'group' | 'item' | 'more'
  label: string
  sublabel?: string
  tone: Tone
  /** For 'more' nodes, and an item that is a card of folded nodes: how many nodes it stands for. */
  hidden?: number
  /** 'tag': the label is a type name, drawn as a small mono tag (the helper type in the Agents tab). */
  labelStyle?: 'tag'
  /** A short note at the right of the label line, such as a duration. */
  aside?: string
  /** The root card (Main session): the main fill, whatever its tone. */
  primary?: boolean
  /** A HUD label pinned above the card ("12 MIN · 41 TOOL CALLS"). The canvas shows at most 2. */
  hud?: string
  meta?: Record<string, string>
}

export interface DiagramEdge {
  id: string
  source: string
  target: string
  relation?: string
  /** How many underlying edges this one stands for (after folding). Absent means 1. */
  count?: number
  /** Drawn as the thread: the edge leads to running work (an Agents edge to a running helper). */
  live?: boolean
}

export interface DiagramGraph {
  nodes: DiagramNode[]
  edges: DiagramEdge[]
}

export type LayoutDirection = 'DOWN' | 'RIGHT'

/** A laid-out node. `x`/`y` are relative to the parent group's top-left corner (or the canvas for top-level nodes). */
export interface LayoutBox {
  x: number
  y: number
  width: number
  height: number
}

/**
 * The Graph tab's views (spec §5.4). 'folders' (the default) is ELK layered with folder boxes. 'left-right' is ELK
 * layered with one band per rank (depth-2 dependents | depth-1 dependents | changed | uses). 'rings' puts the change at
 * the centre with each depth on a ring around it (concentricLayout). The last two draw no folders: pass them a graph
 * without groups (`ungroup`); they rank nodes with `impactRanks`.
 */
export type LayoutPreset = 'folders' | 'left-right' | 'rings'

export interface LayoutEngine {
  layout(g: DiagramGraph, o: { direction: LayoutDirection; preset?: LayoutPreset }): Promise<Map<string, LayoutBox>>
}

/** Fixed node sizes; groups are sized by the layout engine. */
export const ITEM_SIZE = { width: 180, height: 48 } as const
export const MORE_SIZE = { width: 96, height: 32 } as const
