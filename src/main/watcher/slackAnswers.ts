// The answers of Slack's search and of its thread reader, as messages. A check takes them from the stream, letter for letter, so that no
// model types them again (docs/architecture/watcher.md, Slack's connector, has both forms). A list that lacks a message looks like a
// whole one, so this fails closed: what is not known to be the form that was looked at is not readable, and never half a list. What
// somebody wrote stands behind a `>` on each line. So it can look like none of what Slack writes, but for the two lines named below.
import * as z from 'zod'
import { plainText, stripHidden } from '@shared/sanitize'
import { CHANNEL_ID_PATTERN, MESSAGE_TS_PATTERN } from '@shared/slackLink'
import { HEAD, headOf, hitsOf, isNone, type Head } from '../search/slackHits'

/** `why`: in fixed words, never in those of the answer. */
export interface Unreadable {
  why: string
}
export const isUnreadable = (a: object): a is Unreadable => 'why' in a
const unreadable = (why: string): Unreadable => ({ why })

/** One that a search has found: `url` and all that its head says. */
export type FoundMessage = Pick<Head, 'channelId' | 'place' | 'ts' | 'url' | 'fields' | 'name' | 'text'> & { id: string; threadTs?: string; isMarked: boolean }
export interface SearchAnswer {
  messages: FoundMessage[]
  /** Of the next page. */
  cursor?: string
}

/** One of a thread. Whether an app wrote it is not said there. */
export interface ThreadMessage {
  ts: string
  name: string
  id: string
  text: string
}
export interface ThreadAnswer {
  place: string
  /** The message that began it. A later page may be without it. */
  parent?: ThreadMessage
  replies: ThreadMessage[]
  /** How many replies the thread has, those of other pages too. */
  total: number
  cursor?: string
}

/** Another field may say that something is missing. */
const wrapped = z.strictObject({ results: z.string().optional(), messages: z.string().optional(), pagination_info: z.string().nullish(), reader_note: z.string().nullish() })

/** The one text of an answer that is not empty, and its pages. */
function answerIn(texts: readonly string[], field: 'results' | 'messages'): { said: string; pages: string } | Unreadable {
  const [only, ...others] = texts.filter((t) => t.trim() !== '')
  if (only === undefined || others.length > 0) return unreadable('not one text')
  try {
    const { data } = wrapped.safeParse(JSON.parse(only))
    const said = data?.[field]
    return said === undefined ? unreadable('another form') : { said, pages: data?.pagination_info?.trim() ?? '' }
  } catch {
    // Cut off, an error, or the note that a long one was left in a file.
    return unreadable('no JSON')
  }
}

const NEXT_PAGE = /^(?:For the next page of results use cursor|There are more messages in this thread\. To view the next page, use cursor:) `([^`\s]+)`$/
/** What a search says on its last page (seen on 25 Dec 2026). */
const LAST_PAGE = /^End of results\b/
/** The most that a search gives on one page, and what it gives by itself (its description). */
export const FULL_PAGE = 20
/** A cursor goes into the next prompt, so it may hold nothing that reads like words. */
export const CURSOR_PATTERN = /^[A-Za-z0-9+/_:.-]{1,400}={0,2}$/

const cursorIn = (pages: string): string | undefined => {
  const cursor = NEXT_PAGE.exec(pages)?.[1]
  return cursor !== undefined && CURSOR_PATTERN.test(cursor) ? cursor : undefined
}

const TITLE = /^# Search Results for:/
const COUNT = /^## Messages \((\d+) results?\)\s*$/
/**
 * A line above the words of a hit: a name and what it is, such as "Reply count: 19". Slack writes all of them, and what people typed begins
 * with "> " further down, so one that nobody has seen yet hides nothing, unless it says itself that something is missing.
 */
const HEAD_LINE = /^([A-Z][A-Za-z_]*(?: [a-z]+)?): /
const SAYS_CUT = /trunc|\bcut\b|partial|omitted|incomplete|shortened/i
const isHeadLine = (line: string): boolean => HEAD_LINE.test(line) && !SAYS_CUT.test(HEAD_LINE.exec(line)![1]!)
const isEmpty = (line: string): boolean => line.trim() === ''

function messageIn(lines: readonly string[]): FoundMessage | undefined {
  const head = headOf(lines)
  if (head?.id === undefined || !head.isWhole) return undefined
  const above = lines.slice(0, lines.findIndex((l) => /^Text:\s*$/.test(l))).filter((l) => !isEmpty(l))
  if (!above.every(isHeadLine) || new Set(above.map((l) => HEAD_LINE.exec(l)![1])).size < above.length) return undefined
  if (!head.below.every((l) => isEmpty(l) || l === '---')) return undefined
  const { channelId, place, ts, url, fields, name, id, text, link } = head
  return { channelId, place, ts, url, fields, name, id, text, isMarked: head.isBot, ...(link.threadTs !== undefined && { threadTs: link.threadTs }) }
}

/** `limit`: how many it was asked for at once, where that was said. */
export function readSearch(texts: readonly string[], limit = FULL_PAGE): SearchAnswer | Unreadable {
  const answer = answerIn(texts, 'results')
  if (isUnreadable(answer)) return answer
  const { said, pages } = answer
  const isLast = LAST_PAGE.test(pages)
  if (said.trim() !== '' && isNone(said)) return isLast || pages === '' ? { messages: [] } : unreadable('nothing found, and more pages')
  const lines = said.split('\n')
  const above = lines.slice(0, lines.findIndex((l) => HEAD.test(l)) + 1).filter((l) => !isEmpty(l)).slice(0, -1)
  const count = COUNT.exec(above.at(-1) ?? '')?.[1]
  if (count === undefined || !above.slice(0, -1).every((l, i) => i === 0 && TITLE.test(l))) return unreadable('what stands above the results')
  const numbers = lines.flatMap((l) => HEAD.exec(l)?.slice(1, 3).map(Number) ?? [])
  const hits = hitsOf(said)
  if (Number(count) !== hits.length || hits.some((_, i) => numbers[2 * i] !== i + 1 || numbers[2 * i + 1] !== hits.length)) return unreadable('the number of results')
  const messages = hits.flatMap((hit) => messageIn(hit) ?? [])
  if (messages.length < hits.length) return unreadable('a result')
  const cursor = cursorIn(pages)
  if (cursor !== undefined) return { messages, cursor }
  // Without a word on pages only a page that is not full says that there is no other.
  return isLast || (pages === '' && hits.length < Math.min(limit, FULL_PAGE)) ? { messages } : unreadable('whether there are more pages')
}

const PLACE = /^Channel: (.+) \(([A-Z0-9]{2,20})\)\s*$/
const PARENT = '=== THREAD PARENT MESSAGE ==='
const REPLIES = /^=== THREAD REPLIES \((\d+) of (\d+) replies\) ===\s*$/
const REPLY = /^--- Reply (\d+) of (\d+) ---\s*$/
const AUTHOR = /^From: (.*?)(?:\s*<[^<>]*>)?\s*\(([A-Z0-9]{5,})\)(?:\s+\[BOT\])?\s*$/
const TS = /^Message TS: (\d{10}\.\d{6})\s*$/
/** Slack's own line behind the words of the first message, in the same form as what was typed. */
const SUMMARY = /^> Thread: (\d+) repl(?:y|ies) \(latest: [^)]*\)\s*$/
/** And the one on the reactions, below the words of any message (seen on 29 Dec 2026): names of emojis, each with how often it was given. */
const REACTIONS = /^> Reactions: [\p{L}\p{N}_+:'-]+ \(\d+\)(?:, [\p{L}\p{N}_+:'-]+ \(\d+\))*\s*$/u
/** Seen on 29 December 2026: "No thread messsages", as Slack writes it. */
const NO_REPLIES = /^no (?:thread )?(?:replies|responses|mes+ages)\b/i

/**
 * What somebody typed, without Slack's own lines at the end: each once at most, in either order. Above them such a line is his own.
 * `isFirst`: only the message that began a thread has one on the replies, and `replies` is the number in it.
 */
function typedIn(quoted: readonly string[], isFirst: boolean): { typed: readonly string[]; replies?: number } {
  let end = quoted.length
  let replies: number | undefined
  let hasReactions = false
  for (;;) {
    const last: string = quoted[end - 1] ?? ''
    const count: string | undefined = isFirst && replies === undefined ? SUMMARY.exec(last)?.[1] : undefined
    if (count !== undefined) replies = Number(count)
    else if (!hasReactions && REACTIONS.test(last)) hasReactions = true
    else return { typed: quoted.slice(0, end), ...(replies !== undefined && { replies }) }
    end--
  }
}

const said = (quoted: readonly string[]): string => stripHidden(quoted.map((l) => l.replace(/^> ?/, '')).join('\n'))

/** Who, when, its ts, its words, and nothing else. */
function threadMessageIn(block: readonly string[]): (Omit<ThreadMessage, 'text'> & { quoted: string[] }) | undefined {
  const lines = block.filter((l) => !isEmpty(l))
  const [, name = '', id] = AUTHOR.exec(lines[0] ?? '') ?? []
  const ts = TS.exec(lines[2] ?? '')?.[1]
  const quoted = lines.slice(3)
  return id === undefined || ts === undefined || !/^Time: /.test(lines[1] ?? '') || !quoted.every((l) => l.startsWith('>')) ? undefined : { ts, name: plainText(name), id, quoted }
}

/** `asked`: the thread that was read. */
export function readThread(texts: readonly string[], asked: { channelId: string; threadTs: string }): ThreadAnswer | Unreadable {
  const answer = answerIn(texts, 'messages')
  if (isUnreadable(answer)) return answer
  const lines = answer.said.split('\n')
  const [, place = '', channelId = ''] = PLACE.exec(lines[0] ?? '') ?? []
  if (channelId !== asked.channelId || !CHANNEL_ID_PATTERN.test(channelId) || !MESSAGE_TS_PATTERN.test(asked.threadTs)) return unreadable('which thread it is')
  // Of a conversation of several a line more names them.
  const parentAt = lines.findIndex((l) => l.trim() === PARENT || REPLIES.test(l))
  if (!lines.slice(1, Math.max(1, parentAt)).every((l) => isEmpty(l) || isHeadLine(l))) return unreadable('which thread it is')
  const repliesAt = lines.findIndex((l) => REPLIES.test(l))
  const [count, total] = repliesAt < 0 ? [0, 0] : REPLIES.exec(lines[repliesAt]!)!.slice(1, 3).map(Number) as [number, number]
  const top = lines.slice(Math.max(1, parentAt), repliesAt < 0 ? undefined : repliesAt).filter((l) => !isEmpty(l))
  if (repliesAt < 0 && NO_REPLIES.test(top.at(-1) ?? '')) top.pop()

  let parent: ThreadMessage | undefined
  if (top.length > 0) {
    const read = top[0]?.trim() === PARENT ? threadMessageIn(top.slice(1)) : undefined
    if (read?.ts !== asked.threadTs) return unreadable('the first message of a thread')
    const { quoted, ...own } = read
    const { typed, replies } = typedIn(quoted, true)
    // Somebody may have typed such a line himself: his own is above that of Slack, which stands there when there are replies.
    if (replies !== undefined && replies !== total) return unreadable('the number of replies')
    parent = { ...own, text: said(typed) }
  } else if (repliesAt < 0) return unreadable('the first message of a thread')

  const below = repliesAt < 0 ? [] : lines.slice(repliesAt + 1)
  const heads = below.flatMap((l, i) => (REPLY.test(l) ? [i] : []))
  const isCounted = heads.length === count && heads.every((at, i) => REPLY.exec(below[at]!)!.slice(1, 3).map(Number).join() === `${i + 1},${count}`)
  if (!isCounted || count > total || !below.slice(0, heads[0]).every(isEmpty)) return unreadable('the number of replies')
  const replies = heads.flatMap((at, i) => threadMessageIn(below.slice(at + 1, heads[i + 1])) ?? [])
  if (replies.length < count) return unreadable('a reply')
  const cursor = cursorIn(answer.pages)
  // It says that there is more, and not how to get it.
  if (cursor === undefined && /cursor|there are more/i.test(answer.pages)) return unreadable('whether there are more pages')
  return { place, ...(parent && { parent }), replies: replies.map(({ quoted, ...m }) => ({ ...m, text: said(typedIn(quoted, false).typed) })), total, ...(cursor !== undefined && { cursor }) }
}
