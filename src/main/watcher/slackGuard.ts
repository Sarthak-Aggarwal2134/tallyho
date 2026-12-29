// What a check may do. Claude Code asks the app before every tool call (the hook of writeWatcherPlugin), and a refusal goes before
// everything else that is said about it: the user's own allow rules count in a check too, and a message could steer it into using
// what they allow. A check that may read everything has the tools of its list, and nothing else. One whose user has not allowed it to
// read private messages has them within limits, for a thread is read by its id, whatever channel it is in. What is not known to be
// allowed is refused. No check searches for what bots and apps wrote.
import * as z from 'zod'
import type { SlackScope } from '@shared/settings'
import { JIRA_FIELDS, JIRA_VIEW } from '@shared/watcherTools'
import { isJiraSearch, isKnownThreadRead, isProfile, isPublicSearch, isSlackSearch, isToolOf } from './toolNames'

const askedSchema = z.object({ hook_event_name: z.literal('PreToolUse'), tool_name: z.string(), tool_input: z.unknown(), tool_use_id: z.string().min(1) })
const threadInput = z.object({ channel_id: z.string() })
/** What bots and apps wrote asks nobody (slackApps.ts), and would only cost: by itself the search leaves it out. */
const noBots = { include_bots: z.literal(false).optional() }
const withoutBots = z.object(noBots)
/** What the search does without these is more: it also finds files, those of private places with them, and brings what stands around a hit. */
const messagesOnly = z.object({
  content_types: z.literal('messages'),
  include_context: z.literal(false),
  /** The concise form names no channel, so no thread could be read after it. */
  response_format: z.literal('detailed').optional(),
  ...noBots
})

const ofHimself = z.strictObject({})

/**
 * Without `fields` the search of Jira brings the description and more, and `expand` brings what was changed (its description). A
 * `view` cuts down what the fields bring; the longest one has no business here.
 */
const fieldsOnly = z.object({ fields: z.array(z.enum(JIRA_FIELDS)).min(1), view: z.enum(['compact', JIRA_VIEW]).optional(), expand: z.undefined().optional() })

const LIST = new Intl.ListFormat('en-GB')
/** The limits of each search, and in words for the log. */
const LIMITS = {
  slack: { schema: messagesOnly, words: { content_types: 'messages', include_context: 'false', response_format: 'detailed', include_bots: 'false' } },
  jira: { schema: fieldsOnly, words: { fields: LIST.format(JIRA_FIELDS), view: JIRA_VIEW, expand: 'nothing' } }
}
type Limited = keyof typeof LIMITS

const searchResult = z.object({ results: z.string() })
const HIT = /^### Result \d+ of \d+\s*$/
const CHANNEL = /^Channel: #\S+ \(ID: (C[A-Z0-9]{7,})\)\s*$/

/**
 * The channels that a public search found something in, each from the head of its hit (the shape was looked at with the real
 * connector on 23 Dec): the line `Channel: #name (ID: C...)` right below `### Result 1 of 2`. Every line of a message begins with
 * `>`, so none can look like a head, and a link or a channel that somebody quotes says nothing. A head of another shape is not known
 * to be of a public channel.
 */
export function channelsIn(texts: readonly string[]): string[] {
  return texts.flatMap((text) => {
    let results = text
    try {
      results = searchResult.parse(JSON.parse(text)).results
    } catch {
      // Not wrapped: the text is the result itself.
    }
    const lines = results.split('\n')
    return lines.flatMap((line, i) => (HIT.test(line) ? (CHANNEL.exec(lines[i + 1] ?? '')?.[1] ?? []) : []))
  })
}

export interface SlackGuard {
  /** `asked`: the body of the hook. */
  permits(asked: unknown): boolean
  /** What it said to a call; undefined for one that it was never asked about. */
  said(callId: string): 'permitted' | 'refused' | undefined
  /** What was not set in the searches of this run, when it has let none of them through: "include_context to false". */
  unset(of: Limited): string | undefined
  /** The texts that a public search of this run has returned. Only a thread of a channel that it found may be read. */
  found(texts: readonly string[]): void
}

export function createSlackGuard(allowed: readonly string[], scope: SlackScope): SlackGuard {
  const answers = new Map<string, 'permitted' | 'refused'>()
  const channels = new Set<string>()
  const unset = { slack: new Set<string>(), jira: new Set<string>() }
  const searched = new Set<Limited>()

  function isLimited(of: Limited, input: unknown): boolean {
    const read = (of === 'slack' && scope === 'all' ? withoutBots : LIMITS[of].schema).safeParse(input)
    if (read.success) searched.add(of)
    else for (const { path } of read.error.issues) unset[of].add(String(path[0]))
    return read.success
  }

  function isAllowed(tool: string, input: unknown): boolean {
    if (!allowed.includes(tool)) return false
    if (isJiraSearch(tool)) return isLimited('jira', input)
    // Without an input it is about the user, and with one about anybody.
    if (isProfile(tool)) return scope !== 'off' && ofHimself.safeParse(input).success
    if (scope === 'all') return !isSlackSearch(tool) || isLimited('slack', input)
    if (isPublicSearch(tool)) return isLimited('slack', input)
    if (!isToolOf('slack', tool)) return true
    if (!isKnownThreadRead(tool)) return false
    // Of a channel the id does not say whether it is private, so it must be one that a public search has found.
    return channels.has(threadInput.safeParse(input).data?.channel_id ?? '')
  }

  return {
    permits(asked) {
      const call = askedSchema.safeParse(asked).data
      if (!call) return false
      const answer = isAllowed(call.tool_name, call.tool_input) ? 'permitted' : 'refused'
      answers.set(call.tool_use_id, answer)
      return answer === 'permitted'
    },
    said: (callId) => answers.get(callId),
    unset(of) {
      const names = Object.entries(LIMITS[of].words).filter(([name]) => unset[of].has(name)).map(([name, value]) => `${name} to ${value}`)
      return searched.has(of) || names.length === 0 ? undefined : LIST.format(names)
    },
    found: (texts) => channelsIn(texts).forEach((id) => channels.add(id))
  }
}
