// The user's Slack groups: which rows of the list are there only for a tag of one, and what a group is called. Slack's connector tells
// neither the groups that somebody is in nor their names, so both are the user's own word (settings: `teamHandles`, `groupNames`).
// A tag of a group asks nobody by name. So nothing here makes a ticket wait (slackThread.ts): it has a place of its own, and leaves it by itself.
import { isDirectMessage, parseSlackLink, slackTsToMs } from './slackLink'
import { tagsGroup } from './slackTags'
import { isWaiting, meantForUser, openGroupAsks } from './slackThread'
import { slackRefs } from './sameWork'
import { ROW, type SlackMessage, type SlackRef, type Ticket } from './ticket'

/** So long a message to a group stands in "To your Slack groups" when nobody answers it. */
export const GROUP_ASK_MS = 3 * 86_400_000

/** The groups whose tag in this thread is still open, that of the latest message first. */
const askedIn = (s: SlackRef, now: number): string[] =>
  openGroupAsks(s)
    .filter((m) => now - (slackTsToMs(m.ts) ?? 0) < GROUP_ASK_MS)
    .toReversed()
    .flatMap((m) => m.groups ?? [])

type Asked = Pick<Ticket, 'source' | 'slack' | 'linked' | 'done' | typeof ROW>

/** The groups that a ticket, or one that is joined to it, was asked by, each once. Empty while it waits on the user: that says more. */
export function groupsAsked(t: Asked, now: number): string[] {
  if (t.done || isWaiting(t)) return []
  return [...new Set([...slackRefs(t).flatMap((s) => askedIn(s, now)), ...(t[ROW]?.others ?? []).flatMap((x) => groupsAsked(x, now))])]
}

/** Whether a ticket is there only because one of the user's groups was tagged: its thread has no message for the user himself. */
export const isToGroup = (t: Asked, now: number): boolean =>
  t.source === 'slack' && !t.done && t.slack !== undefined && !isWaiting(t) && meantForUser(t.slack).length === 0 && askedIn(t.slack, now).length > 0

export const A_GROUP = 'a Slack group'
/** What the user calls it. */
export const groupName = (id: string, names: Readonly<Record<string, string>> | undefined): string => names?.[id] || A_GROUP

/** A ticket whose messages have the marks of these groups and of no other, or the same one: after the user has said which are his. */
export function withGroups(t: Ticket, groups: string[]): Ticket {
  const marked = (ref: SlackRef): SlackRef => {
    if (!ref.messages || isDirectMessage(parseSlackLink(ref.permalink)?.channelId ?? ref.channelId ?? '')) return ref
    const messages = ref.messages.map((m) => {
      // Of a text that was cut the tag may be gone.
      const its = m.mine ? [] : groups.filter((id) => tagsGroup(m.text, id) || m.groups?.includes(id))
      if (its.join() === (m.groups ?? []).join()) return m
      const next: SlackMessage = { ...m, groups: its }
      if (its.length === 0) delete next.groups
      return next
    })
    return messages.every((m, i) => m === ref.messages![i]) ? ref : { ...ref, messages }
  }
  const [slack, linked] = [t.slack && marked(t.slack), t.linked?.map(marked)]
  const isSame = slack === t.slack && (linked ?? []).every((ref, i) => ref === t.linked![i])
  return isSame ? t : { ...t, ...(slack && { slack }), ...(linked && { linked }) }
}
