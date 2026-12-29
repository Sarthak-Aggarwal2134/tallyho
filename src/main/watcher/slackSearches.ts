// Whether a run read Slack, from the searches it made. The model chooses their arguments, so they are matched loosely; but a
// search that finds anything, that finds too little, or that failed must not count: the window would move past messages that
// nobody saw.
import * as z from 'zod'
import { plainText } from '@shared/sanitize'
import { clip } from '@shared/text'
import { seesDirectMessages } from './toolNames'

const REASON_CHARS = 200

const text = z.string().catch('')
/** The fields of a search that say what it looks for. Another Slack connector may have only a `query`. */
const searchInput = z.object({
  keywords: z.union([z.string(), z.array(z.string()).transform((all) => all.join(' '))]).catch(''),
  query: text,
  filters: text,
  cursor: text,
  channel_types: text,
  after: z.coerce.number().positive().optional().catch(undefined),
  sort: text,
  sort_dir: text
})

/** `me`, or somebody's id: the user's own is what the model has. */
const who = (modifier: 'from' | 'to'): RegExp => new RegExp(`\\b${modifier}:\\s*<?@?(?:me\\b(?![-\\w])|[UW][A-Z0-9]{5,}\\b)>?`)
const FROM_ME = who('from')
const TO_ME = who('to')
/** The user, by an id as Slack writes it. */
const USER = /^(?:<@([UW][A-Z0-9]{5,})(?:\|[^>]*)?>|@?([UW][A-Z0-9]{5,}))$/
/** One conversation of direct messages alone, by its id: `in:<#D0123ABCD>`. */
const IN_CONVERSATION = /\bin:\s*<#(D[A-Z0-9]{5,})(?:\|[^>]*)?>/
/** Any place at all: such a search finds less than one of all places. */
const IN_PLACE = /\bin:/
/** With more conversations than that in one day, one search for all of them does. */
export const MAX_ASKED_EACH = 15
/** `before:2026-12-01` and the like, which a `query` has among its words. */
const MODIFIER = /\b[a-z]+:\S+/gi

/**
 * What a check needs: the mentions, the direct messages, the user's own messages, and each group that counts as the user. Besides
 * these there is the one look back at the user's own direct messages; for an older day the user's first messages after it in one
 * conversation; and anything else.
 */
type Kind = 'mention' | 'direct' | 'own' | `group ${string}` | 'history' | `answers ${string}` | 'other'

interface Search {
  kind: Kind
  /** The same for a search that is made again: its kind and whom it looks for, or its words, and its page. */
  key: string
  /** Whom a search for mentions looks for. */
  user?: string
  /** When the answer came: 0 for not yet. */
  at: number
  error?: string
}

export interface SearchPlan {
  /** The start of the run's window, in Unix seconds: a search that starts later misses something. */
  after: number
  /** The ids of the groups that count as the user. */
  groups: string[]
  /** Who the user is, or may be, as far as earlier checks tell. Without any it is whoever this one looks for. */
  users: string[]
  /** The start of the one look back, when it is asked for. */
  lookBack?: number
  /** From when on the user may have answered what the run finds: see CheckOptions. */
  answersAfter?: number
  /** The user lets a check read only public channels: a search of these is what it needs then, and none for direct messages. */
  isPublic?: boolean
}

function kindOf(input: z.infer<typeof searchInput>, seesAll: boolean, plan: SearchPlan): Pick<Search, 'user'> & { kind: Kind } {
  // One that sees only public channels finds no direct message, and none of a private channel. That is what some want.
  if (seesAll === (plan.isPublic === true)) return { kind: 'other' }
  const asked = `${input.keywords} ${input.query}`
  const words = `${asked} ${input.filters}`
  const [own, direct] = [FROM_ME.test(words), TO_ME.test(words)]
  // The words it looks for: each one more finds less. A mention among the filters is none: the tool ignores it, and finds anything.
  const term = asked.replace(FROM_ME, ' ').replace(TO_ME, ' ').replace(MODIFIER, ' ').replace(/"/g, '').replace(/\s+/g, ' ').trim()
  const start = input.after ?? Number(/\bafter:\s*(\d{10})\b/.exec(words)?.[1] ?? NaN)
  const types = input.channel_types.split(',').map((t) => t.trim()).filter(Boolean)
  if (IN_PLACE.test(words)) {
    const place = IN_CONVERSATION.exec(words)?.[1]
    // From the end of the day, and in this order: another page may hold only messages of the day itself, or only the latest ones.
    const isWhole = own && !direct && term === '' && start === plan.answersAfter
    return { kind: place !== undefined && isWhole && input.sort === 'timestamp' && input.sort_dir === 'asc' ? `answers ${place}` : 'other' }
  }
  if (own && !direct && term === '' && (types.join() === 'im' || (plan.lookBack !== undefined && start === plan.lookBack))) return { kind: 'history' }
  if (!(start <= plan.after)) return { kind: 'other' }
  if (own || direct) return { kind: own === direct || term !== '' ? 'other' : own ? 'own' : types.length === 0 || types.includes('im') ? 'direct' : 'other' }
  // The bare id: as a message has it, or by the group's name, Slack finds nothing, or what only looks similar.
  if (plan.groups.includes(term)) return { kind: `group ${term}` }
  const [, written, bare] = USER.exec(term) ?? []
  const user = written ?? bare
  return user === undefined ? { kind: 'other' } : { kind: 'mention', user }
}

function describe(tool: string, raw: unknown, plan: SearchPlan): Omit<Search, 'at' | 'error'> {
  const input = searchInput.safeParse(raw).data
  if (!input) return { kind: 'other', key: '' }
  const { kind, user } = kindOf(input, seesDirectMessages(tool), plan)
  const words = [input.keywords, input.query, input.filters].join(' ').toLowerCase().split(/\s+/).filter(Boolean).sort().join(' ')
  return { kind, key: `${kind === 'other' ? words : `${kind} ${user ?? ''}`} page ${input.cursor}`, ...(user !== undefined && { user }) }
}

export interface SlackSearches {
  called(id: string, tool: string, input: unknown): void
  /** An answer to a call; those of other tools are none of its. `error`: what a failed or refused one said. */
  answered(id: string, error: string | undefined): void
  /**
   * All that a check needs was searched, and each failure of it was made good later. Any other search may fail. `conversations`: those
   * of direct messages that it reported. An older day is read once, so there the user's answers in each of them must be found.
   */
  isComplete(conversations?: readonly string[]): boolean
  /** That last part alone. */
  hasAnswers(conversations: readonly string[]): boolean
  /** The one look back at the user's own direct messages was made, each page that was asked for. */
  hasLookedBack(): boolean
  /** Whom its searches for mentions found: the user, and anybody else that the model was made to look for. */
  userIds(): string[]
  /** Why the last search that was not made good failed, as one short line. */
  failure(): string | undefined
}

export function createSlackSearches(plan: SearchPlan): SlackSearches {
  const needed: Kind[] = [...(plan.isPublic ? [] : ['direct' as const]), 'own', ...plan.groups.map((id) => `group ${id}` as const)]
  const searches = new Map<string, Search>()
  let answers = 0
  const isGood = (s: Search): boolean => s.at > 0 && s.error === undefined
  /** Those without a good answer, to them or to the same search made again later. */
  const lost = (): Search[] => {
    const all = [...searches.values()]
    return all.filter((s) => !isGood(s) && !(s.at > 0 && all.some((later) => isGood(later) && later.at > s.at && later.key === s.key)))
  }
  const wasMade = (kind: Kind, user?: string): boolean => {
    const isIt = (s: Search): boolean => s.kind === kind && s.user === user
    return [...searches.values()].some((s) => isIt(s) && isGood(s)) && !lost().some(isIt)
  }
  const hasAnswers = (conversations: readonly string[]): boolean =>
    plan.answersAfter === undefined || plan.isPublic === true || conversations.every((id) => wasMade(`answers ${id}`)) || (conversations.length > MAX_ASKED_EACH && wasMade('history'))
  const userIds = (): string[] => [...new Set([...searches.values()].filter(isGood).flatMap((s) => s.user ?? []))]
  return {
    called: (id, tool, input) => void searches.set(id, { ...describe(tool, input, plan), at: 0 }),
    answered(id, error) {
      const s = searches.get(id)
      if (s) searches.set(id, { ...s, at: ++answers, ...(error !== undefined && { error }) })
    },
    // A search for somebody else is none for the user.
    isComplete: (conversations = []) =>
      hasAnswers(conversations) &&
      needed.every((kind) => wasMade(kind)) && (plan.users.length > 0 ? plan.users : userIds()).some((user) => wasMade('mention', user)),
    hasAnswers,
    hasLookedBack: () => wasMade('history'),
    userIds,
    failure() {
      const reason = plainText(lost().sort((a, b) => a.at - b.at).at(-1)?.error ?? '')
      return reason === '' ? undefined : reason.length > REASON_CHARS ? `${clip(reason, REASON_CHARS)}…` : reason
    }
  }
}
