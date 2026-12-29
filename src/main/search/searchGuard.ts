// What a Claude Code run that searches for the user may do: one call, with one tool and exactly the words that were typed. Claude Code
// asks before every call (the hook of writeGuardPlugin), and everything else is refused, whatever a model, a message or the user's own
// permission rules say.
import * as z from 'zod'
import { ISSUE_KEY_PATTERN } from '@shared/jiraMoves'
import type { SlackScope } from '@shared/settings'
import { isJiraSearch, isPublicSearch, isToolOf } from '@shared/watcherTools'
import { isToolName } from '../watcher/watcherState'
import { epicJql, isJqlOfApp, type SearchCall } from './searchCall'

/** Slack's own two searches. What another connector's search reads, and what its fields mean, nobody knows here. */
export const isKnownSlackSearch = (tool: string): boolean => isPublicSearch(tool) || (isToolOf('slack', tool) && tool.endsWith('__slack_search_public_and_private'))
export const SITE_ADDRESS = /^[a-z0-9][a-z0-9-]*\.atlassian\.net$/

/** Whether such a run may be at all. Slack only as far as the user has allowed it: without an answer, or with "not at all", there is none. */
export function mayRun({ source, tool, input, epic }: SearchCall, scope: SlackScope | undefined): boolean {
  if (!isToolName(tool)) return false
  const jql = String(input['jql'])
  if (source === 'jira') return isJiraSearch(tool) && SITE_ADDRESS.test(String(input['cloudId'])) && (epic === undefined ? isJqlOfApp(jql) : ISSUE_KEY_PATTERN.test(epic) && jql === epicJql(epic))
  if (epic !== undefined) return false
  const hasWords = Array.isArray(input['keywords']) && input['keywords'].length > 0
  return hasWords && (scope === 'all' ? isKnownSlackSearch(tool) : scope === 'public' && isPublicSearch(tool))
}

/** The very same value: the same fields and no other, lists as lists, a number as a number. */
function isSame(a: unknown, b: unknown): boolean {
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return a === b
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false
  const [keys, others] = [Reflect.ownKeys(a), Reflect.ownKeys(b)]
  return keys.length === others.length && keys.every((k) => Object.hasOwn(b, k) && isSame(a[k as keyof typeof a], b[k as keyof typeof b]))
}

/** What Claude Code posts before a call. */
const askedSchema = z.object({ hook_event_name: z.literal('PreToolUse'), tool_name: z.string(), tool_input: z.unknown(), tool_use_id: z.string().min(1) })

export interface SearchGuard {
  /** Whether the call that Claude Code asks about may run. `asked`: the body of the hook. Answers at once, so of two at the same moment one is the second. */
  permits(asked: unknown): boolean
  /** What it said to a call; undefined for one that it was never asked about. */
  said(callId: string): 'permitted' | 'refused' | undefined
  wasAsked(): boolean
  /** From now on nothing is allowed: the run is over, or being stopped. */
  end(): void
}

/** The guard of one run: its call, once, and only until `until`, by the clock on the wall. */
export function createSearchGuard(call: SearchCall, o: { until: number; now(): number }): SearchGuard {
  const { tool, input } = structuredClone(call)
  const answers = new Map<string, 'permitted' | 'refused'>()
  let isUsedUp = false
  return {
    permits(asked) {
      const read = askedSchema.safeParse(asked).data
      if (!read) return false
      const isIt = !isUsedUp && o.now() < o.until && read.tool_name === tool && isSame(read.tool_input, input)
      isUsedUp ||= isIt
      // One that was let through may have run, whatever is said when it is asked about again.
      if (answers.get(read.tool_use_id) !== 'permitted') answers.set(read.tool_use_id, isIt ? 'permitted' : 'refused')
      return isIt
    },
    said: (callId) => answers.get(callId),
    wasAsked: () => answers.size > 0,
    end: () => void (isUsedUp = true)
  }
}
