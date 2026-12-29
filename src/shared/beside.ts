// Two tickets that are the same work, each with a session of its own, and the user has kept both (docs/architecture/two-sessions.md). Each names the
// other in its file. Whoever reads goes by either of the two, as one of the files can be behind.
import type { Ticket } from './ticket'

/** What is new in one for the Claude of the other. `all`: it was never told of it in this conversation. */
export type BesideNews = 'all' | 'page' | 'commits' | 'messages'
export interface Beside {
  ticketId: string
  news: BesideNews[]
}
/** What Claude was told of another ticket: in which conversation and when, and how that one stood then. */
export interface ToldBeside {
  sessionId: string
  at: number
  /** A print of what changed there and what is still open, the commit, and the time of the latest message of somebody else. */
  page?: string
  commit?: string
  message?: string
}

/** Another version may have written it in another form: that stays in the file, and is nobody here. */
export const isUnknownBesides = ({ besides }: Pick<Ticket, 'besides'>): boolean => besides !== undefined && !Array.isArray(besides)
export const besidesOf = ({ besides }: Pick<Ticket, 'besides'>): string[] => (Array.isArray(besides) ? besides.filter((x): x is string => typeof x === 'string') : [])
export const areBeside = (a: Ticket, b: Ticket): boolean => a.id !== b.id && (besidesOf(a).includes(b.id) || besidesOf(b).includes(a.id))

const isText = (x: unknown): x is string => typeof x === 'string'
export function toldBesideOf({ toldBesides }: Pick<Ticket, 'toldBesides'>, id: string): ToldBeside | undefined {
  const all = typeof toldBesides === 'object' && toldBesides !== null ? (toldBesides as Record<string, unknown>) : {}
  const t = Object.hasOwn(all, id) ? (all[id] as Partial<ToldBeside> | null) : undefined
  if (typeof t !== 'object' || !isText(t?.sessionId) || typeof t.at !== 'number') return undefined
  return { sessionId: t.sessionId, at: t.at, ...(isText(t.page) && { page: t.page }), ...(isText(t.commit) && { commit: t.commit }), ...(isText(t.message) && { message: t.message }) }
}

const NEWS: Record<Exclude<BesideNews, 'all'>, string> = { page: 'its page has changed', commits: 'it has new commits', messages: 'somebody wrote in its thread' }
/** What is new there, in words that follow the state of its session. Undefined when Claude has heard all of it. */
export function newsWords(news: readonly BesideNews[]): string | undefined {
  if (news.length === 0) return undefined
  if (news.includes('all')) return 'Claude here does not know what it has done.'
  const words = new Intl.ListFormat('en-GB').format(news.flatMap((n) => (n === 'all' ? [] : [NEWS[n]])))
  return `${words[0]!.toUpperCase()}${words.slice(1)}.`
}
