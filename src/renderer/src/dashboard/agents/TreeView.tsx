// The Agents tab's Tree view (spec §5.3): Main and its helpers as nested rows. A row opens the same HelperDetail as a
// Flow node. One tab stop (roving tabindex); Up/Down/Home/End move between rows. Text is plain React text.
import { useMemo, useRef, type JSX, type KeyboardEvent } from 'react'
import { runStart, type AgentNode } from '@shared/agents'
import { formatDuration } from '../agentsGraph'

interface Row {
  node: AgentNode
  depth: number
}

/** Depth-first from Main, children in the order they started. */
function flatten(tree: readonly AgentNode[]): Row[] {
  const children = new Map<string, AgentNode[]>()
  for (const n of tree) if (n.parentId !== null) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n])
  const rows: Row[] = []
  const walk = (n: AgentNode, depth: number): void => {
    rows.push({ node: n, depth })
    for (const c of children.get(n.id) ?? []) walk(c, depth + 1)
  }
  const root = tree.find((n) => n.parentId === null)
  if (root) walk(root, 1)
  return rows
}

export interface TreeViewProps {
  /** With Main as the ticket's status has it (mainNow). */
  tree: readonly AgentNode[]
  now: number
  selectedId: string | null
  onOpen(id: string): void
}

export function TreeView({ tree, now, selectedId, onOpen }: TreeViewProps): JSX.Element {
  const rows = useMemo(() => flatten(tree), [tree])
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  // The selected row is the tab stop, else the first.
  const stop = Math.max(0, rows.findIndex((r) => r.node.id === selectedId))

  const onKey = (e: KeyboardEvent, i: number): void => {
    const next = e.key === 'ArrowDown' ? Math.min(rows.length - 1, i + 1) : e.key === 'ArrowUp' ? Math.max(0, i - 1) : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null
    if (next === null) return
    e.preventDefault()
    refs.current[next]?.focus()
  }

  return (
    <div className="tree-view" role="tree" aria-label="Agents">
      {rows.map(({ node, depth }, i) => {
        const isMain = node.parentId === null
        const running = node.status === 'running'
        const label = isMain ? 'Main session' : node.description || node.agentType
        return (
          <button
            key={node.id}
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            role="treeitem"
            aria-level={depth}
            aria-selected={node.id === selectedId}
            tabIndex={i === stop ? 0 : -1}
            className={`tree-row${node.id === selectedId ? ' is-selected' : ''}`}
            style={{ paddingLeft: 12 + (depth - 1) * 20 }}
            onClick={() => onOpen(node.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            <span className={`tree-dot${running ? ' is-running' : ''}`} aria-hidden="true" />
            <span className="tree-label">{label}</span>
            {!isMain && node.description && <span className="tree-type">{node.agentType}</span>}
            <span className="tree-time">
              {running ? 'running ' : 'ran '}
              {formatDuration((node.endedAt ?? now) - runStart(node))}
            </span>
            {node.lastActivity && <span className="tree-activity">{node.lastActivity}</span>}
          </button>
        )
      })}
    </div>
  )
}
