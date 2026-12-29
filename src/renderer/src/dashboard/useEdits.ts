import { useEffect, useMemo, useReducer } from 'react'
import type { TdEvent } from '@shared/events'
import { repoPath } from '@shared/changePicture'
import { useUi } from '../store'

export interface Edits {
  /** When Claude has changed each file, by its path from the root of the repository. */
  done: ReadonlyMap<string, readonly number[]>
  /** Files that it is changing at this moment. */
  now: ReadonlySet<string>
}
const TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
/** An edit takes a moment. One that nothing was heard of for so long waits for an answer, or its end never came. */
export const SILENCE_MS = 60_000

/** A call that has begun and not ended. */
interface OpenEdit {
  path: string
  at: number
  /** The helper that makes it; absent for Main. */
  agentId?: string | undefined
}

/** What the event log says of Claude's edits, those of its helpers included. A change made by a command is not among them. */
export function editsIn(events: readonly TdEvent[], roots: readonly string[]): { done: Map<string, number[]>; open: OpenEdit[] } {
  const done = new Map<string, number[]>()
  const open = new Map<string, OpenEdit>()
  const end = (isOver: (edit: OpenEdit) => boolean): void => {
    for (const [id, edit] of open) if (isOver(edit)) open.delete(id)
  }
  for (const e of events) {
    if (e.kind === 'tool-start' && TOOLS.has(e.tool)) {
      const named = e.input['file_path'] ?? e.input['notebook_path']
      const path = typeof named === 'string' ? repoPath(named, roots) : null
      if (path !== null) open.set(e.toolUseId, { path, at: e.at, agentId: e.agentId })
    } else if (e.kind === 'tool-end') {
      const edit = open.get(e.toolUseId)
      open.delete(e.toolUseId)
      if (edit && e.ok !== false) done.set(edit.path, [...(done.get(edit.path) ?? []), e.at])
      // Main's turn is over, or a new one begins: helpers may go on in the background, if there are any.
    } else if (e.kind === 'turn-stop') end((edit) => edit.agentId === undefined || e.backgroundTasks.length === 0)
    else if (e.kind === 'prompt') end((edit) => edit.agentId === undefined)
    else if (e.kind === 'helper-stop') end((edit) => edit.agentId === e.agentId)
    else if (e.kind === 'interrupt' || e.kind === 'turn-failed' || e.kind === 'session-end' || e.kind === 'session-launched') open.clear()
  }
  return { done, open: [...open.values()] }
}

const NO_EVENTS: TdEvent[] = []
export function useEdits(ticketId: string): Edits {
  const events = useUi((s) => s.events[ticketId]) ?? NO_EVENTS
  const folder = useUi((s) => s.tickets[ticketId]?.worktreePath)
  const { done, open } = useMemo(() => editsIn(events, folder === undefined ? [] : [folder]), [events, folder])
  const [, look] = useReducer((n: number) => n + 1, 0)
  const time = Date.now()
  const live = open.filter(({ at }) => at + SILENCE_MS > time)
  const next = Math.min(...live.map(({ at }) => at + SILENCE_MS))
  useEffect(() => {
    if (next === Infinity) return
    const timer = setTimeout(look, next - Date.now())
    return () => clearTimeout(timer)
  }, [next])
  const paths = live.map(({ path }) => path).join('\n')
  return useMemo(() => ({ done, now: new Set(paths ? paths.split('\n') : []) }), [done, paths])
}
