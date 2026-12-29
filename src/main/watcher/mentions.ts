// What counts as a mention, checked by the app (design section 4). How Slack writes one stands in slackTags.ts: a group is tagged in one
// form in a thread that is read, and in another in what a search finds. A search also returns messages that only look similar, and a
// model may report them, or forget a mark.
import { isDirectMessage, parseSlackLink } from '@shared/slackLink'
import { tagsGroup, tagsSomebody, tagsUser } from '@shared/slackTags'
import type { SlackMessage } from '@shared/ticket'
import type { InboxItemInput } from '../server/mcpTools'

/** Whom a check looks for: the user, and the Slack groups that he is in by the settings. */
export interface MentionIds {
  users: string[]
  groups: string[]
}

/** A report, and what the app found in the text of one that has no messages to mark. */
export interface CheckedReport extends Omit<InboxItemInput, 'messages'> {
  /** Whether the text mentions the user. Absent when nobody looked: then it does, for that is why it was reported. */
  mentionsMe?: boolean
  /** The user's groups that the text tags. */
  groups?: string[]
  messages?: SlackMessage[]
}

export const holds = (text: string, { users, groups }: MentionIds): boolean =>
  users.some((id) => tagsUser(text, id)) || groups.some((id) => tagsGroup(text, id))

const groupsOf = (text: string, { groups }: Pick<MentionIds, 'groups'>): string[] => groups.filter((id) => tagsGroup(text, id))
/** `isMarked`: the model says that it mentions the user. It says so of a tag of a group too: that alone is none of the user, where the text can tell. */
function marksOf(text: string, isMarked: boolean, ids: MentionIds): { mentionsMe?: true; groups?: string[] } {
  const groups = groupsOf(text, ids)
  const isUser = holds(text, { users: ids.users, groups: [] })
  const isOnlyGroup = groups.length > 0 && !isUser && (ids.users.length > 0 || !tagsSomebody(text))
  return { ...((isUser || (isMarked && !isOnlyGroup)) && { mentionsMe: true as const }), ...(groups.length > 0 && { groups }) }
}

/** Whether the linked message, or one of this `author`, is the user's own: he wrote one that is marked so. A name that is missing says nothing. */
export function isLinkedMine({ author, messages = [] }: Pick<InboxItemInput, 'author' | 'messages'>): boolean {
  const name = (s: string): string => s.trim().toLowerCase()
  return name(author) !== '' && messages.some((m) => m.mine && name(m.author) === name(author))
}

/**
 * The report with a mark on each message of someone else that holds one of the ids: one for the user, another for his groups. A mark of
 * the model stays, but for one that only a group's tag can have brought. The linked message
 * is added when it is not among the others, mentions the user and is not the user's own; but not to a report without any, which the
 * inbox would then take for a thread that was read: of such a one it is said whether the text mentions the user.
 */
export function withMentions(item: InboxItemInput, ids: MentionIds): CheckedReport {
  if (!item.messages?.length) return { ...item, mentionsMe: false, ...marksOf(item.text, false, ids) }
  // Of the linked message the report has the text a second time, and keeps more of it.
  const linked = parseSlackLink(item.permalink)?.messageTs
  const messages = item.messages.map((m): SlackMessage => {
    if (m.mine) return m
    const marks = marksOf(m.ts === linked ? `${m.text}\n${item.text}` : m.text, m.mentionsMe === true, ids)
    const its: SlackMessage = { ...m, ...marks }
    if (m.mentionsMe && !marks.mentionsMe) delete its.mentionsMe
    return its
  })
  if (linked === undefined || messages.some((m) => m.ts === linked) || !holds(item.text, ids) || isLinkedMine(item)) return { ...item, messages }
  const added: SlackMessage = { ts: linked, author: item.author, text: item.text, ...marksOf(item.text, false, ids) }
  return { ...item, messages: [...messages, added].sort((a, b) => (a.ts < b.ts ? -1 : 1)) }
}

/**
 * Whether a report, marked by `withMentions`, is about a thread of a channel in which nothing mentions the user but what an app
 * wrote. Without a link it may be a direct message, where everything is for the user.
 */
export function isForNobody(item: CheckedReport, ids: MentionIds): boolean {
  const link = parseSlackLink(item.permalink)
  if (!link || isDirectMessage(link.channelId)) return false
  const messages = item.messages ?? []
  if (messages.some((m) => (m.mentionsMe || m.groups) && !m.mine && !m.byApp)) return false
  return typeof item.byApp === 'string' || messages.some((m) => m.ts === link.messageTs) || !holds(item.text, ids)
}
