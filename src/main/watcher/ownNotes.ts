// A note that the user sent to himself from the app is his own message, whatever a check says of it: it makes no second ticket. In his
// conversation with himself everything is his own. Pure.
import { isDirectMessage, parseSlackLink, slackTsToMs } from '@shared/slackLink'
import { CLOCKS_MS, isSameText } from '@shared/slackReply'
import type { NoteMark } from '@shared/newTicket'
import type { Ticket } from '@shared/ticket'
import type { InboxItemInput } from '../server/mcpTools'
import { isLinkedMine } from './mentions'

/** So long after the click the words of a note tell it, where nobody saw the conversation that it went to. */
const BY_WORDS_MS = 10 * 60_000

const isByWords = (n: NoteMark, m: { ts: string; text: string }): boolean => {
  const since = (slackTsToMs(m.ts) ?? 0) - n.at
  return since >= -CLOCKS_MS && since < BY_WORDS_MS && isSameText(m.text, n.text)
}

/** The report with a mark on each message that is the user's own by what the app itself knows. `tickets`: all of them, hidden ones too. */
export function withOwnNotes(tickets: readonly Ticket[], item: InboxItemInput): InboxItemInput {
  const notes = tickets.flatMap(({ note }) => (note && note.failed === undefined ? [note] : []))
  const link = parseSlackLink(item.permalink)
  if (notes.length === 0 || (link && !isDirectMessage(link.channelId))) return item
  const { messages = [] } = item
  if (link === undefined || !notes.some((n) => n.channelId === link.channelId)) {
    // Somebody else can write the very same words, and his message must get its ticket: so they say something only of one whose author
    // is the user by another mark in this report, and nothing at all once the user's conversation with himself is known.
    if (notes.some((n) => n.channelId !== undefined)) return item
    const isNote = (m: (typeof messages)[number]): boolean => !m.mine && isLinkedMine({ author: m.author, messages }) && notes.some((n) => isByWords(n, m))
    return messages.some(isNote) ? { ...item, messages: messages.map((m) => (isNote(m) ? { ...m, mine: true } : m)) } : item
  }
  const own = messages.map((m) => ({ ...m, mine: true }))
  // The linked message is not always among them.
  if (!own.some((m) => m.ts === link.messageTs)) own.push({ ts: link.messageTs, author: item.author, text: item.text, mine: true, ...(link.threadTs !== undefined && { threadTs: link.threadTs }) })
  return { ...item, messages: own.sort((a, b) => (a.ts < b.ts ? -1 : 1)) }
}
