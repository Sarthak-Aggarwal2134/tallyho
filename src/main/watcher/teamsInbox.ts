// A report from Microsoft Teams, put into the form that one from Slack has (docs/specs/2026-12-25-teams-design.md): from there on the
// rules are the same. It comes from a model that read what strangers wrote. So only ids that the calls of the check itself have brought
// are taken, and the link is made of them here. Pure.
import { isCut, placeOfId, slackRefs } from '@shared/sameWork'
import { appOf, GROUP_THREAD, messageLink, teamsLink, teamsTs } from '@shared/slackLink'
import { isBlank, MAX_MESSAGE_CHARS, threadOf } from '@shared/slackThread'
import { clip } from '@shared/text'
import type { SlackMessage, Ticket } from '@shared/ticket'
import type { InboxItemInput, TeamsMessageInput, TeamsReportInput } from '../server/mcpTools'
import { aboutOf } from './checkPrompt'
import { oneLine } from './slackTicket'
import type { TeamsFound } from './teamsFound'

export const NO_IDS_OF_TEAMS =
  'These are no ids of Teams that belong together. chatId ends in @unq.gbl.spaces for a chat, in @thread.v2 for a group and in @thread.tacv2 or @thread.skype for a channel; the ids of messages are 13 digits. Correct the report and send it again.'
export const NOT_BROUGHT = 'No call of this check has brought these ids. Copy the ids of the chat, the thread and the message from what the Teams tools gave you, and report it again.'
export const NO_THREAD = 'The report has messages from before messageId, but no threadId. Set threadId to the id of the first message of the thread and report it again.'
export const NO_FIRST =
  'The first message of this thread is missing, so the app cannot tell whether a reply came with its words. Read the thread with teams_list_channel_messages and report it again with the message whose id is threadId.'
export const ONLY_MENTIONS = 'The first message of the thread is still missing, so only what mentions the user and what they wrote is taken.'
/** What the connector does with a long reply now and then. */
const READ_AGAIN = 'came with the text of the first message of its thread. Read the thread again with teams_list_channel_messages, and report it if its own text is there.'
export const ONLY_THE_FIRST = `Not taken: the reply ${READ_AGAIN}`
/** Said of such a reply when the first message mentions nobody: then it had other words, and an ask is missing. */
export const MENTION_LEFT = 'That reply mentions the user, so it must not be missing.'
/** Said of a message that the check has not brought when it mentions the user, or stands in a chat with one person and is not the user's. */
export const WAITING_LEFT = 'What waits for the user must not be missing: copy the ids of its message from what the Teams tools gave you, and report it again.'

const SHORTEST_BEGINNING = 12
/** What marks a text that was cut, by Teams, a model or this app. */
const CUT_MARK = /\s*(?:…|\.\.\.)$/

type Words = Pick<TeamsMessageInput, 'text' | 'cut'>
/** Whether two messages have the same text, as far as each of them goes. One without words is like no other. */
function isSameText(a: Words, b: Words): boolean {
  const [x, y] = [oneLine(a.text), oneLine(b.text)]
  const isBeginning = (cut: Words, text: string, whole: string): boolean => {
    const beginning = text.replace(CUT_MARK, '')
    return (cut.cut === true || isCut(text)) && beginning.length >= SHORTEST_BEGINNING && whole.startsWith(beginning)
  }
  return x !== '' && y !== '' && (x === y || isBeginning(a, x, y) || isBeginning(b, y, x))
}

/** A text that Teams has cut ends with the mark that the app gives its own, so it is shown and told as cut wherever it goes. */
const withCutMark = (text: string): string => (isBlank(text) ? '' : `${clip(text.trimEnd().replace(CUT_MARK, ''), MAX_MESSAGE_CHARS - 1).trimEnd()}…`)

/** The place that a link names, in the words of `placeOfId`. */
function placeOf(permalink: string): string | undefined {
  const thread = threadOf({ permalink, threadTs: '', channel: '' })
  return thread && placeOfId(thread)
}

const MAX_NAMED = 10
const MAX_ID_CHARS = 20
const named = (messages: readonly TeamsMessageInput[]): string =>
  `${messages.slice(0, MAX_NAMED).map((m) => oneLine(m.id).slice(0, MAX_ID_CHARS)).join(', ')}${messages.length > MAX_NAMED ? ` and ${messages.length - MAX_NAMED} more` : ''}`

/**
 * The report as one from Slack, and in words for the model what of it is left out: messages that the check has not brought, and
 * replies that came with the text of the first message of their thread. Nobody's words may stand under another name, so such a one is
 * known by `tickets` too, when the report does not have the first message. When nobody has that one, the report goes back as long as
 * `isToGoBack` says so for its thread. Throws when nothing is left, or when its ids name no place.
 */
export function fromTeams(
  r: TeamsReportInput,
  found: Pick<TeamsFound, 'isFound'>,
  tickets: readonly Ticket[],
  isToGoBack: (thread: string) => boolean
): { item: InboxItemInput; left: string } {
  // A chat has no threads, whatever a report says of one.
  const thread = r.kind === 'channel' && r.threadId ? r.threadId : undefined
  const own = teamsLink({ kind: r.kind, chat: r.chatId, ...(thread !== undefined && { thread }), message: r.messageId })
  if (own === undefined) throw new Error(NO_IDS_OF_TEAMS)
  // It would begin a thread of its own, and the same message would have two tickets once the thread is told.
  if (r.kind === 'channel' && thread === undefined && r.messages.some((m) => (teamsTs(m.id) ?? '9') < teamsTs(r.messageId)!)) throw new Error(NO_THREAD)
  if (!found.isFound({ chatId: r.chatId, messageId: r.messageId, ...(thread !== undefined && { threadId: thread }) })) throw new Error(NOT_BROUGHT)

  const place = placeOf(own)
  const known = tickets.flatMap(slackRefs).filter((ref) => appOf(ref) === 'teams' && placeOf(ref.permalink) === place)
  const root = r.kind === 'channel' ? (thread ?? r.messageId) : undefined
  const first = r.messages.find((m) => m.id === root)
  const beside = { id: r.messageId, author: r.author, text: r.text }
  const firsts: Array<Words & Pick<TeamsMessageInput, 'mentionsMe'>> = [...(first ? [first] : r.messageId === root ? [beside] : []), ...known.flatMap((ref) => ref.messages ?? []).filter((m) => root !== undefined && m.ts === teamsTs(root))]
  const isFirstAgain = (m: Words & { id: string }): boolean => root !== undefined && m.id !== root && firsts.some((x) => isSameText(m, x))
  const isFirstMissing = root !== undefined && firsts.length === 0
  if (isFirstMissing && isToGoBack(`${r.chatId} ${root}`)) throw new Error(NO_FIRST)
  const isBesideWrong = isFirstAgain(beside)

  const foreign = r.messages.filter((m) => teamsTs(m.id) === undefined || !found.isFound({ chatId: r.chatId, messageId: m.id }))
  const isWaitingLeft = foreign.some((m) => !m.mine && (r.kind === 'chat' || m.mentionsMe))
  // The first message has one author: a second one under its id is a reply that was read wrongly. Said once more, it is the same one.
  const seconds = r.messages.filter((m) => m.id === root && m !== first && !foreign.includes(m))
  const isAskLeft = seconds.some((m) => m.mentionsMe && !m.mine && !(first && isSameText(m, first) && (first.mentionsMe || m.author === first.author)))
  const misplaced = isAskLeft ? ` Left out ${named(seconds.slice(0, 1))}: it came a second time, with another message. ${WAITING_LEFT}` : ''
  const notBrought =
    foreign.length === 0 ? '' : ` Left out ${named(foreign)}: no call of this check has brought ${foreign.length === 1 ? 'it' : 'them'}.${isWaitingLeft ? ` ${WAITING_LEFT}` : ''}`
  const brought = r.messages
    .filter((m) => !foreign.includes(m) && !seconds.includes(m))
    // The words of a reply may be there beside its message.
    .map((m) => (m.id === r.messageId && isFirstAgain(m) && !isBesideWrong && !isBlank(r.text) ? { ...m, text: r.text, cut: false } : m))
  const again = brought.filter(isFirstAgain)
  const isOnlyBeside = isBesideWrong && !r.messages.some((m) => m.id === r.messageId)
  const isMentionLeft = (isOnlyBeside || again.some((m) => m.mentionsMe && !m.mine)) && !firsts.some((x) => x.mentionsMe)
  const missing = isMentionLeft ? ` ${MENTION_LEFT}` : ''
  const taken = brought.filter((m) => !again.includes(m) && (!isFirstMissing || m.mentionsMe || m.mine))
  const messages = taken.map((m) => toMessage(m, r.kind === 'group' ? GROUP_THREAD : m.id === root ? undefined : thread && teamsTs(thread))).sort((a, b) => (a.ts < b.ts ? -1 : 1))

  const about = messages.find((m) => m.ts === teamsTs(r.messageId))
  // Without its own words it is not what the report is about.
  const other = about || !(isBesideWrong || isFirstMissing) ? undefined : aboutOf(messages, r.kind === 'chat')
  if (!about && isBesideWrong && !other) throw new Error(`${ONLY_THE_FIRST}${missing}${notBrought}${misplaced}`)
  if (!about && isFirstMissing && !other) throw new Error(`${ONLY_MENTIONS}${notBrought}${misplaced}`)
  const says = other ?? (about && (isBesideWrong || about.cut || isBlank(r.text) || isFirstMissing) ? about : { ts: teamsTs(r.messageId)!, author: about && !isBlank(about.author) ? about.author : r.author, text: r.text })

  // Only the team and the tenant are taken from a link that was there: Teams may need them.
  const base = [r.link ?? '', ...known.map((ref) => ref.permalink)].find((link) => placeOf(link) === place) ?? own
  const misread = again.length > 0 || (isBesideWrong && !about) ? ` Left out ${named(again.length > 0 ? again : [beside])}: it ${READ_AGAIN}${missing}` : ''
  return {
    item: {
      channel: r.place,
      author: says.author,
      permalink: messageLink(base, says.ts, thread === undefined ? undefined : teamsTs(thread)),
      threadTs: '',
      text: says.text,
      ...(messages.length > 0 && { messages })
    },
    left: `${notBrought}${misplaced}${misread}${isFirstMissing ? ` ${ONLY_MENTIONS}` : ''}`
  }
}

/** `threadTs`: the thread it is a reply in; a group chat is one for all of its messages. */
const toMessage = ({ id, author, text, mine, mentionsMe, cut }: TeamsMessageInput, threadTs: string | undefined): SlackMessage => ({
  ts: teamsTs(id)!,
  author,
  text: cut ? withCutMark(text) : text,
  ...(mine !== undefined && { mine }),
  ...(mentionsMe !== undefined && { mentionsMe }),
  ...(cut && !isBlank(text) && { cut: true as const }),
  ...(threadTs !== undefined && { threadTs })
})
