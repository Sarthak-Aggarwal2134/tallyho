// What Claude knew before its memory was made shorter, taken from the ticket's log and its summary. All of it is bounded, and says what is missing.
import type { TdEvent } from '@shared/events'
import { MAX_COMMAND_CHARS, MAX_KEPT_COMMANDS, MAX_KEPT_SUMMARY, type CommandEnd } from '@shared/memory'
import { plainParagraphs, plainText } from '@shared/sanitize'
import type { TicketSummary } from '@shared/summary'
import { clip } from '@shared/text'
import type { KeptCheckpoint } from './files'

/** A way or an idea has a few hundred characters; a file by hand can have anything. */
const MAX_ITEMS = 20
const MAX_ITEM_CHARS = 2000
const short = (s: string): string => clip(plainParagraphs(s), MAX_ITEM_CHARS)

type ToolEnd = Extract<TdEvent, { kind: 'tool-end' }>

/** Nothing is taken for a success that the log does not say for certain. */
function endOf(e: ToolEnd): CommandEnd {
  if (e.end === 'cut-off' || e.end === 'background') return e.end
  if (e.ok === false) return 'failed'
  // What ran may be another command than the one that stands here, or its output tells of errors.
  return e.ok === true && e.end === 'whole' && !e.isOther && e.says !== 'errors' ? 'well' : 'ended'
}

/** The commands of one conversation, those of its helpers too, the latest first. */
export function commandsOf(events: readonly TdEvent[], sessionId: string): Pick<KeptCheckpoint, 'commands' | 'left'> {
  const all = new Map<string, KeptCheckpoint['commands'][number]>()
  for (const e of events) {
    if (e.sessionId !== sessionId) continue
    if (e.kind === 'tool-start' && e.tool === 'Bash' && typeof e.input['command'] === 'string') {
      // One without a type is Claude Code's own.
      if (e.agentId !== undefined && !e.agentType) continue
      const said = plainParagraphs(e.input['command'])
      const command = clip(said, MAX_COMMAND_CHARS)
      all.set(e.toolUseId, { at: e.at, command, end: 'unseen', ...(command !== said && { isCut: true }), ...(e.agentType && e.agentId !== undefined && { helper: clip(plainText(e.agentType), 100) }) })
    } else if (e.kind === 'tool-end') {
      const its = all.get(e.toolUseId)
      if (its) Object.assign(its, { end: endOf(e), ...(e.error !== undefined && { error: plainText(e.error) }) })
    }
  }
  const latest = [...all.values()].reverse()
  return { commands: latest.slice(0, MAX_KEPT_COMMANDS), left: Math.max(0, latest.length - MAX_KEPT_COMMANDS) }
}

/**
 * The ways that were not taken and the ideas, as far as they were written in this conversation. The summary is the ticket's and outlives a
 * /clear. `summary-updated` has the time that the summary has, and the conversation that wrote it; what nothing tells of is not taken for this one's.
 */
export function thoughtsOf(summary: TicketSummary | null, events: readonly TdEvent[], sessionId: string): Pick<KeptCheckpoint, 'ways' | 'ideas' | 'noneTaken' | 'leftOut'> {
  const isFromHere = (at: number | undefined): boolean => events.findLast((e) => e.kind === 'summary-updated' && e.at === at)?.sessionId === sessionId
  const { ways: allWays = [], ideas: allIdeas = [] } = summary ?? {}
  const ways = isFromHere(summary?.waysAt ?? summary?.updatedAt) ? allWays : []
  const ideas = isFromHere(summary?.ideasAt ?? summary?.updatedAt) ? allIdeas : []
  const notTaken = (w: { isTaken: boolean }): boolean => !w.isTaken
  const isLeftOut = (ways !== allWays && allWays.some(notTaken)) || (ideas !== allIdeas && allIdeas.length > 0)
  return {
    ways: ways
      .filter(notTaken)
      .slice(0, MAX_ITEMS)
      .map(({ name, gist, weighed, con }) => ({ name: short(name), gist: short(gist), ...(weighed === 'afterwards' && { isLate: true }), ...(con !== undefined && { con: short(con) }) })),
    ...(ways.length > 0 && ways.every(notTaken) && { noneTaken: true }),
    ideas: ideas.slice(0, MAX_ITEMS).map(({ name, what }) => ({ name: short(name), what: short(what) })),
    ...(isLeftOut && { leftOut: true })
  }
}

/** What Claude Code goes on with, from the body of its PostCompact hook. */
export function summaryIn(body: unknown): Pick<KeptCheckpoint, 'summary' | 'summaryChars'> {
  const said = typeof body === 'object' && body !== null ? (body as Record<string, unknown>)['compact_summary'] : undefined
  if (typeof said !== 'string') return {}
  // Claude Code puts it between two marks.
  const all = plainParagraphs(plainParagraphs(said).replace(/^<summary>|<\/summary>$/g, ''))
  if (all === '') return {}
  const summary = clip(all, MAX_KEPT_SUMMARY)
  return { summary, ...(summary !== all && { summaryChars: all.length }) }
}
