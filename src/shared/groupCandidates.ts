// Which Slack groups the user may be in. Slack's connector does not say it, so the app shows the groups that are tagged, by what was
// written with the tag, and asks (docs/architecture/slack-groups.md). Here is only what it asks about, and in which order.
import { slackRefs } from './sameWork'
import { plainText } from './sanitize'
import { appOf, isDirectMessage } from './slackLink'
import { groupNameIn, groupsIn } from './slackTags'
import { slackPlain, threadOf } from './slackThread'
import type { Ticket } from './ticket'

/** A message with the tag of a group, whoever is in it. */
export interface GroupTag {
  id: string
  channelId: string
  threadTs: string
  ts: string
  /** The channel's name, without its #. */
  place: string
  author: string
  text: string
  mine?: true
}

export interface GroupCandidate {
  id: string
  /** What its tag says that it is called. Slack leaves it out mostly. */
  name?: string
  tags: number
  /** The channels, that with the most tags first. */
  places: string[]
  /** In so many of the threads the user has written. */
  wroteIn: number
  /** It was tagged where the user writes, or in a thread whose link they gave. */
  isNear: boolean
  /** The latest two with the tag. Plain text of others. */
  messages: Array<{ author: string; text: string }>
}

/** What the window knows of the groups that nobody has answered for. */
export interface GroupsView {
  candidates: GroupCandidate[]
  /** The user has said of any group whether they are in it. */
  hasAnswered: boolean
  /** When Slack was looked through for groups. */
  lookedAt?: number
  /** The next check does that. */
  isDue: boolean
  /** Links that the user gave, whose thread the next check reads. */
  toRead: number
  /** The latest of them brought none: no group is tagged there, or Slack does not give the thread. */
  isLinkForNothing?: true
  /** Why nothing is found or kept. */
  problem?: string
}
export const NO_GROUPS: GroupsView = { candidates: [], hasAnswered: false, isDue: false, toRead: 0 }

export const SHOWN_MESSAGES = 2
const MAX_TEXT = 160

export interface Known {
  tickets: readonly Ticket[]
  /** What the look through Slack has found, and the threads of links. */
  found: readonly GroupTag[]
  /** Threads in which the user has written, as channel id/ts, beside those of tickets. */
  wrote: readonly string[]
  /** Threads that the user gave a link to. */
  linked: readonly string[]
  /** The groups that the user is in, or not. */
  answered: ReadonlySet<string>
}

export const threadKey = ({ channelId, threadTs }: Pick<GroupTag, 'channelId' | 'threadTs'>): string => `${channelId}/${threadTs}`
const channelOf = (key: string): string => key.split('/')[0]!

/** The tags in what the app keeps of Slack's channels, without those of apps; and the threads in which the user has written. */
export function tagsInTickets(tickets: readonly Ticket[]): { tags: GroupTag[]; wrote: string[] } {
  const [tags, wrote] = [[] as GroupTag[], new Set<string>()]
  for (const ref of tickets.flatMap(slackRefs)) {
    const thread = threadOf(ref)
    if (!thread || appOf(ref) !== 'slack' || isDirectMessage(thread.channelId)) continue
    for (const m of ref.messages ?? []) {
      if (m.mine) wrote.add(threadKey(thread))
      if (m.byApp) continue
      for (const id of groupsIn(m.text)) tags.push({ id, ...thread, ts: m.ts, place: ref.channel, author: m.author, text: m.text, ...(m.mine && { mine: true as const }) })
    }
  }
  return { tags, wrote: [...wrote] }
}

/** Those that nobody has answered for: first the ones of a link, then by the threads that the user wrote in, then by how often they were tagged. */
export function groupCandidates(known: Known): GroupCandidate[] {
  const kept = tagsInTickets(known.tickets)
  const all = [...new Map([...known.found, ...kept.tags].map((t) => [`${t.id}/${t.channelId}/${t.ts}`, t])).values()].filter((t) => !known.answered.has(t.id))
  const wrote = new Set([...known.wrote, ...kept.wrote, ...known.found.filter((t) => t.mine).map(threadKey)])
  const channels = new Set([...wrote].map(channelOf))
  const byId = new Map<string, GroupTag[]>()
  for (const t of all) byId.set(t.id, [...(byId.get(t.id) ?? []), t])
  const rated = [...byId].map(([id, tags]) => {
    const latest = tags.toSorted((a, b) => (a.ts < b.ts ? 1 : -1))
    const threads = new Set(tags.map(threadKey))
    const count = new Map<string, number>()
    for (const t of latest) if (t.place !== '') count.set(t.place.replace(/^#/, ''), (count.get(t.place.replace(/^#/, '')) ?? 0) + 1)
    const isLinked = known.linked.some((key) => threads.has(key))
    const name = latest.map((t) => plainText(groupNameIn(t.text, id) ?? '').trim()).find((n) => n !== '')
    const ofOthers = latest.filter((t) => !t.mine)
    return {
      isLinked,
      at: latest[0]!.ts,
      its: {
        id,
        ...(name !== undefined && { name }),
        tags: tags.length,
        places: [...count].sort((a, b) => b[1] - a[1]).map(([place]) => slackPlain(place)),
        wroteIn: [...threads].filter((key) => wrote.has(key)).length,
        isNear: isLinked || tags.some((t) => channels.has(t.channelId)),
        messages: (ofOthers.length > 0 ? ofOthers : latest).slice(0, SHOWN_MESSAGES).map((t) => ({ author: slackPlain(t.author), text: shortText(t.text) }))
      } satisfies GroupCandidate
    }
  })
  return rated
    .sort((a, b) => Number(b.isLinked) - Number(a.isLinked) || b.its.wroteIn - a.its.wroteIn || Number(b.its.isNear) - Number(a.its.isNear) || b.its.tags - a.its.tags || (a.at < b.at ? 1 : -1))
    .map(({ its }) => its)
}

function shortText(raw: string): string {
  const text = slackPlain(raw).replace(/\s+/g, ' ').trim()
  return text.length <= MAX_TEXT ? text : `${text.slice(0, MAX_TEXT).trimEnd()}…`
}
