// Node components for every diagram. Labels come from untrusted sources (tool input, file paths,
// Slack titles), so they are only ever rendered as React text, never as HTML.
import { Handle, Position, type Node, type NodeProps, type NodeTypes } from '@xyflow/react'
import { createContext, memo, useContext } from 'react'
import type { Tone } from '@shared/diagram/types'
import { Icon } from '../shell/Icon'
import { HudLabel } from './HudLabel'

export type DiagramNodeData = {
  label: string
  sublabel?: string
  tone: Tone
  /** For 'more' bubbles: how many nodes they stand for. */
  hidden?: number
  /** Nesting depth of a group (0 = top level), so deeper boxes get stronger borders. */
  depth: number
  /** A folder folded into one box (`meta.folded`); a click opens it again. */
  folded?: boolean
  /** 'tag': draw the label as a mono type tag. */
  labelStyle?: 'tag'
  /** Right of the label: a duration, with a live dot while running or a check once done. */
  aside?: string
  /** The root card's fill. */
  primary?: boolean
  /** The card whose details are open. */
  selected?: boolean
  /** A HUD label above the card. */
  hud?: string
}
export type GroupFlowNode = Node<DiagramNodeData, 'diagramGroup'>
export type ItemFlowNode = Node<DiagramNodeData, 'diagramItem'>
export type MoreFlowNode = Node<DiagramNodeData, 'diagramMore'>
export type DiagramFlowNode = GroupFlowNode | ItemFlowNode | MoreFlowNode

export interface DiagramActions {
  onNodeClick?(id: string): void
  onMoreClick?(id: string): void
  /** Folds a folder (its label is clicked) or opens a folded one (the box is clicked). */
  onToggleGroup?(id: string): void
}
/** Click handlers reach the nodes through context, so node objects stay plain data. */
export const DiagramActionsContext = createContext<DiagramActions>({})

/** Invisible connection points; edges attach to them, users cannot drag new edges from them. */
function Handles({ source, target }: { source: Position | undefined; target: Position | undefined }) {
  return (
    <>
      <Handle type="target" position={target ?? Position.Top} isConnectable={false} className="diagram-handle" />
      <Handle type="source" position={source ?? Position.Bottom} isConnectable={false} className="diagram-handle" />
    </>
  )
}

const GroupNode = memo(function GroupNode({ id, data, sourcePosition, targetPosition }: NodeProps<GroupFlowNode>) {
  const { onToggleGroup } = useContext(DiagramActionsContext)
  return (
    <div className={`diagram-group depth-${Math.min(data.depth, 3)}`}>
      <Handles source={sourcePosition} target={targetPosition} />
      {onToggleGroup ? (
        <button type="button" className="diagram-group-label is-button" title={`Fold ${data.label} into one box`} aria-label={`Fold ${data.label}`} onClick={() => onToggleGroup(id)}>
          {data.label}
        </button>
      ) : (
        <span className="diagram-group-label" title={data.label}>
          {data.label}
        </span>
      )}
    </div>
  )
})

function Aside({ tone, text }: { tone: Tone; text: string }) {
  return (
    <span className="diagram-item-aside">
      {tone === 'running' ? <span className="diagram-live-dot" aria-hidden="true" /> : tone === 'done' ? <Icon name="check" size={11} /> : null}
      {text}
    </span>
  )
}

const ItemNode = memo(function ItemNode({ id, data, sourcePosition, targetPosition }: NodeProps<ItemFlowNode>) {
  const { onNodeClick: onClick, onToggleGroup } = useContext(DiagramActionsContext)
  const onNodeClick = data.folded && onToggleGroup ? onToggleGroup : onClick
  const className = `diagram-item tone-${data.tone}${data.primary ? ' is-primary' : ''}${data.selected ? ' is-selected' : ''}`
  const title = data.sublabel ? `${data.label}\n${data.sublabel}` : data.label
  const text = (
    <>
      <span className="diagram-item-head">
        <span className={data.labelStyle === 'tag' ? 'diagram-tag' : 'diagram-item-label'}>{data.label}</span>
        {data.aside && <Aside tone={data.tone} text={data.aside} />}
      </span>
      {data.sublabel && <span className="diagram-item-sublabel">{data.sublabel}</span>}
    </>
  )
  return (
    <>
      <Handles source={sourcePosition} target={targetPosition} />
      {data.hud && <HudLabel text={data.hud} />}
      {onNodeClick ? (
        <button
          type="button"
          className={className}
          title={title}
          aria-label={data.folded ? `Open ${title}` : undefined}
          aria-pressed={data.selected}
          onClick={() => onNodeClick(id)}
        >
          {text}
        </button>
      ) : (
        <div className={className} title={title}>
          {text}
        </div>
      )}
    </>
  )
})

const MoreNode = memo(function MoreNode({ id, data, sourcePosition, targetPosition }: NodeProps<MoreFlowNode>) {
  const { onMoreClick } = useContext(DiagramActionsContext)
  const title = data.hidden !== undefined ? `${data.hidden} more` : data.label
  return (
    <>
      <Handles source={sourcePosition} target={targetPosition} />
      {onMoreClick ? (
        <button type="button" className="diagram-more" title={`Show ${title}`} onClick={() => onMoreClick(id)}>
          {data.label}
        </button>
      ) : (
        <div className="diagram-more" title={title}>
          {data.label}
        </div>
      )}
    </>
  )
})

/** Custom type names, so React Flow's built-in `group` styles (padding, fixed width) never apply. */
export const NODE_TYPES = {
  diagramGroup: GroupNode,
  diagramItem: ItemNode,
  diagramMore: MoreNode
} satisfies NodeTypes
