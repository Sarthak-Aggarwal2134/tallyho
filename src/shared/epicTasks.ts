// What the page of an epic asks Jira for, at a press on it: everybody's tasks under it (src/main/search/). Nothing of it is saved but the tickets
// that the user makes of it.
import { keyOf } from './folders'
import { ISSUE_KEY_PATTERN } from './jiraMoves'
import type { OutsideHit, OutsideWay } from './outsideSearch'
import type { Ticket } from './ticket'

/** At most so many are read, with a token. */
export const MAX_EPIC_TASKS = 200

/** What Jira had under an epic when the user asked. Kept in memory until the app closes. */
export interface EpicLook {
  /** When the answer came. */
  at: number
  /** The address of the Jira that was asked. */
  site: string
  /** What changed last first. Texts of others. */
  tasks: OutsideHit[]
  /** How many the app could not read, and so does not show. */
  unread: number
  /** There can be more than the app has read. */
  hasMore: boolean
  /** Why a later page could not be read: what came before it is here. In words for the user. */
  cutBy?: string
}
/** `way`: whether and how it could be asked now. `look`: what was found last, null while nobody has asked. */
export interface EpicAsked {
  way: OutsideWay
  look: EpicLook | null
}
/** `way`, in a refusal: nothing was asked, and this is how it stands now. */
export type EpicResult = { ok: true; look: EpicLook } | { ok: false; reason: string; isStopped?: true; way?: OutsideWay }

/** The beginning of a ticket's address, when that is the one of its issue. */
function originOf(t: Ticket): string | undefined {
  if (t.source !== 'jira' || t.url === undefined || !URL.canParse(t.url)) return undefined
  const { protocol, origin, pathname, username, password } = new URL(t.url)
  return protocol === 'https:' && username === '' && password === '' && pathname.toUpperCase() === `/BROWSE/${keyOf(t)}` ? origin : undefined
}

/**
 * Where the issue of a folder is in Jira, by the addresses of the user's tickets: by that of its own ticket, or else by those that name it as
 * what is above them. Undefined while none says it, and when they are of two sites: the same key is another issue there.
 */
export function epicUrl(key: string, tickets: readonly Ticket[]): string | undefined {
  if (!ISSUE_KEY_PATTERN.test(key)) return undefined
  const sitesOf = (list: readonly Ticket[]): string[] => [...new Set(list.flatMap((t) => originOf(t) ?? []))]
  const own = sitesOf(tickets.filter((t) => keyOf(t) === key))
  const [site, other] = own.length > 0 ? own : sitesOf(tickets.filter((t) => t.parent?.key === key))
  return site === undefined || other !== undefined ? undefined : `${site}/browse/${key}`
}
