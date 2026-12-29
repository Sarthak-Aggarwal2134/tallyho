import type { TdEvent } from '@shared/events'
import type { TicketSummary } from '@shared/summary'

/** Tools that change files. Bash is not one: most of its calls only look (ls, git status), and a summary is not stale after them (M15). */
const CODE_CHANGING_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

export interface Staleness {
  state: 'none' | 'fresh' | 'stale'
  changesSince: number
}

/** A summary is stale once code-changing tools (main session or helpers) have succeeded after it was written. */
export function staleness(summary: TicketSummary | null, events: readonly TdEvent[]): Staleness {
  if (!summary) return { state: 'none', changesSince: 0 }
  let changesSince = 0
  for (const e of events) {
    if (e.kind === 'tool-end' && e.ok !== false && e.at > summary.updatedAt && CODE_CHANGING_TOOLS.has(e.tool)) changesSince++
  }
  return { state: changesSince > 0 ? 'stale' : 'fresh', changesSince }
}

/**
 * What of the change is older than the code, in words: the places or the story, whichever has more edits after it. Each has a time of
 * its own, as Claude can write the rest of the summary anew without looking at them again. Null while both are up to date.
 */
export function changeStaleness(summary: TicketSummary | null, events: readonly TdEvent[]): { what: string; changesSince: number } | null {
  if (!summary) return null
  const since = (at: number | undefined): number => staleness({ ...summary, updatedAt: at ?? summary.updatedAt }, events).changesSince
  const [places, story] = [summary.affected ? since(summary.affectedAt) : 0, summary.story ? since(summary.storyAt) : 0]
  const changesSince = summary.affected || summary.story ? Math.max(places, story) : since(undefined)
  if (changesSince === 0) return null
  return { what: places === story ? 'wrote this' : places > story ? 'checked the places' : 'told the story', changesSince }
}
