// What the answers of the Teams connector say. Their form is not documented and nobody has seen a real one yet, so every guess about
// it stands in this file. What is not recognised finds nothing: then a chat cannot be opened, a report is not taken, and the time
// is read again. Which chats a check may open hangs on it, so nothing here may come from what somebody wrote in a message. Nor from
// what a call asked for: that comes from the model, which a message may have told what to write there.
import { teamsKindOf } from '@shared/slackLink'
import { teamsTools } from '@shared/watcherTools'

/** Ids as Teams has them. `chatId`: of a chat, or of the channel. `threadId`: of the message that began the thread. */
export interface TeamsIds {
  chatId: string
  threadId?: string
  messageId?: string
}

export interface TeamsFound {
  /** An answer to a call that the guard has let through, one text for each block. */
  heard(tool: string, input: unknown, texts: readonly string[]): void
  /** A list or a search has brought this chat, by itself. A channel is none. */
  hasChat(id: string): boolean
  /** The connector has shown this check each of these ids, without being asked for them by their names, and the messages in this place. */
  isFound(ids: TeamsIds): boolean
  /** No answer has named a place that the app knows. */
  isEmpty(): boolean
  /** An answer has named a chat or a channel by an id of a form that the app does not know: what is in it cannot be read or reported. */
  hasUnknownPlace(): boolean
}

/** Exactly an id: it becomes a part of an address. And only one that a ticket can have, or a report of its place could never be taken. */
const isPlace = (s: string): boolean => teamsKindOf(s) !== undefined
const isChannel = (id: string): boolean => teamsKindOf(id) === 'channel'
/** A time in milliseconds. */
const MESSAGE = /^\d{13}$/

/** The fields of a record in which the connector itself says what it is of. What somebody wrote, or named, is in none of them. */
const ID_FIELD = /^(?:id|uri|url|link|web_?url|web_?link|resource_?uri|(?:chat|channel|conversation|thread|message|parent_?message|root_?message|reply_?to)_?id)$/i
/** Where a record holds more of them. Any other field of it is its content: an attachment, a mention or a quoted message has ids too. */
const LIST_FIELD = /^(?:messages|replies|value|items|results|hits)$/i
/** And never looked into, also where the app does not recognise the record around it. */
const CONTENT_FIELD = /^(?:body|attachments?|mentions?|mentioned|quoted?\w*|message_?reference|cards?|hosted_?contents?|reactions?|last_?message_?preview)$/i
const DEPTH = 10
/** The fields that name a place and nothing else, and how Teams begins the id of one wherever it stands. */
const PLACE_FIELD = /^(?:chat|channel|conversation)_?id$/i
const LIKE_PLACE = /^19:[^\s/]*@/
/** Teams' own places, such as the notes of the user, the notifications and the calls: nobody waits there. */
export const isOwnPlace = (id: string): boolean => id.startsWith('48:')

type Fields = Record<string, unknown>
const isObject = (v: unknown): v is Fields => typeof v === 'object' && v !== null && !Array.isArray(v)

interface Named {
  place?: string
  /** What it says of its place when that has no form that the app knows. */
  unknown?: string
  /** It is in a place of Teams' own. */
  isOwn?: true
  messages: string[]
}

const decoded = (s: string): string => {
  try {
    return decodeURIComponent(s)
  } catch {
    return ''
  }
}

/** The place and the messages that an address of the connector or a link of Teams names. */
function inAddress(raw: string): Named {
  const isLink = /^https:\/\/teams\.microsoft\.com\/l\/message\//.test(raw)
  if (!isLink && !raw.startsWith('teams:///')) return { messages: [] }
  const [path = '', query = ''] = raw.split('#')[0]!.split('?')
  const parts = path.split('/').map(decoded)
  const place = parts.find(isPlace)
  const unknown = place === undefined ? parts.find((p) => LIKE_PLACE.test(p)) : undefined
  const thread = isLink ? (new URLSearchParams(query).get('parentMessageId') ?? '') : ''
  return { ...(place !== undefined && { place }), ...(unknown !== undefined && { unknown }), messages: [...parts, thread].filter((p) => MESSAGE.test(p)) }
}

/** What the id fields of one object say. */
function namedIn(o: Fields): Named {
  const fields = Object.entries(o).flatMap(([field, v]) => (ID_FIELD.test(field) && (typeof v === 'string' || typeof v === 'number') ? [[field, String(v)] as const] : []))
  const channel = Object.entries(o).find(([field]) => /^channel_?identity$/i.test(field))?.[1]
  if (isObject(channel)) fields.push(['channelId', String(channel['channelId'] ?? '')])
  const values = fields.map(([, v]) => v)
  const addresses = values.map(inAddress)
  const place = values.find(isPlace) ?? addresses.find((a) => a.place !== undefined)?.place
  if (place === undefined && values.some(isOwnPlace)) return { isOwn: true, messages: [] }
  const unknown =
    place === undefined
      ? (fields.find(([field, v]) => LIKE_PLACE.test(v) || (PLACE_FIELD.test(field) && v !== ''))?.[1] ?? addresses.find((a) => a.unknown !== undefined)?.unknown)
      : undefined
  return { ...(place !== undefined && { place }), ...(unknown !== undefined && { unknown }), messages: [...values.filter((v) => MESSAGE.test(v)), ...addresses.flatMap((a) => a.messages)] }
}

/** The one place that the input of a call names, by an id or an address. */
function placeOfCall(input: unknown): string | undefined {
  const values = isObject(input) ? Object.values(input).filter((v) => typeof v === 'string') : []
  const places = new Set(values.flatMap((v) => (isPlace(v) ? [v] : (inAddress(v).place ?? []))))
  return places.size === 1 ? [...places][0] : undefined
}

/**
 * Whether the input of a call names an id anywhere, in whatever letters. By its middle: the signs around that are often encoded, and
 * the connector may give an id back in another form than it was asked with.
 */
function namerIn(input: unknown): (id: string) => boolean {
  const text = JSON.stringify(input) ?? ''
  const plain = text.replace(/%([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
  const asked = `${text}\n${plain}`.toLowerCase()
  return (id) => asked.includes((/^19:(.+)@/.exec(id)?.[1] ?? id).toLowerCase())
}

const jsonOf = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

/**
 * Walks an answer down to its records, and gives each with the place it is in. `outside`: what stands around
 * them, also when it names their place. `lost`: a place of no known form.
 */
function walk(v: unknown, place: string | undefined, see: { record(n: Named): void; outside?(o: Fields, isRecord: boolean): void; lost?(id: string): void }, depth = 0): void {
  if (depth > DEPTH) return
  if (Array.isArray(v)) return v.forEach((x) => walk(x, place, see, depth + 1))
  if (!isObject(v)) return
  const own = namedIn(v)
  if (own.isOwn) return
  const isRecord = own.place !== undefined || own.messages.length > 0
  const at = own.place ?? place
  if (at === undefined && own.unknown !== undefined) see.lost?.(own.unknown)
  if (isRecord) see.record({ messages: own.messages, ...(at !== undefined && { place: at }) })
  if (!isRecord || Object.entries(v).some(([field, inside]) => LIST_FIELD.test(field) && Array.isArray(inside))) see.outside?.(v, isRecord)
  for (const [field, inside] of Object.entries(v)) if (isRecord ? LIST_FIELD.test(field) : !CONTENT_FIELD.test(field)) walk(inside, at, see, depth + 1)
}

/** In a sentence of the connector, or of Claude Code, which leaves a very long answer in a file. */
const CUT_WORDS = /\b(?:rate.?limit|throttl|too many requests|timed? ?out|partial|incomplete|truncated|limit (?:was |has been )?(?:reached|exceeded)|stopped (?:early|after)|exceeds (?:the )?maximum|too large|saved to)/i
const CUT_FIELD = /trunc|partial|incomplete|limit|timed_?out/i
/** Of one message, whose text the connector always cuts at some length. */
const BODY_FIELD = /^body_?truncated$/i
/** What a message has and no wrapper that names a place: then its `message` or `note` is what somebody wrote, also when its replies stand in it. */
const WRITTEN_FIELD = /^(?:body|text|content)$/i
const NOTE_FIELD = /^(?:message|note|notice|warning|errors?|status|info|reason)$/i
/** More text than this that is no JSON is an answer the app cannot read, and not a sentence such as "Nothing found". */
const SENTENCE_CHARS = 500

/**
 * Whether an answer is not all there is. Only what stands around its records counts, as anybody can write such words into a message.
 * `isList`: of a list or a search. What was read of one chat ends somewhere, and the model says whether that is far enough back.
 */
export function isCutShort(texts: readonly string[], isList: boolean): boolean {
  const sentences: string[] = []
  let isFlagged = false
  const outside = (o: Fields, isRecord: boolean): void => {
    const isMessage = isRecord && Object.keys(o).some((field) => WRITTEN_FIELD.test(field))
    for (const [field, v] of Object.entries(o)) {
      if (v === true && CUT_FIELD.test(field) && !BODY_FIELD.test(field)) isFlagged = true
      if (!isMessage && NOTE_FIELD.test(field) && v !== null && v !== undefined) sentences.push(typeof v === 'string' ? v : JSON.stringify(v))
    }
  }
  const unread = texts.filter((text) => {
    const json = jsonOf(text)
    if (json !== undefined) walk(json, undefined, { record: () => undefined, outside })
    return json === undefined
  })
  const hasCutWords = [...unread, ...(isList ? sentences : [])].some((s) => CUT_WORDS.test(s))
  return hasCutWords || (isList && isFlagged) || unread.join('').length > SENTENCE_CHARS
}

/**
 * What the connector says went wrong in an answer that does not count as an error: `error` at its top. Beside a list (`isList` as
 * above) it may only say that this was cut off, and then it is for `isCutShort`.
 */
export function errorIn(texts: readonly string[], isList: boolean): string | undefined {
  for (const answer of texts.map(jsonOf)) {
    const error = isObject(answer) ? answer['error'] : undefined
    if (!isObject(answer) || !error) continue
    const said = typeof error === 'string' ? error : isObject(error) && typeof error['message'] === 'string' ? error['message'] : JSON.stringify(error)
    const hasList = Object.entries(answer).some(([field, v]) => LIST_FIELD.test(field) && Array.isArray(v))
    if (!(isList && hasList && CUT_WORDS.test(said))) return said
  }
  return undefined
}

export function createTeamsFound(server: string): TeamsFound {
  const t = teamsTools(server)
  /** What an answer has named that was not asked for it: chats that may be opened, and places that a report may be about. */
  const chats = new Set<string>()
  const places = new Set<string>()
  const messages = new Map<string, Set<string>>()
  let hasUnknownPlace = false
  /** The place that a call was made for, which its answer need not name. Of a search nobody knows whether it kept to that. */
  function placeOf(tool: string, input: unknown): string | undefined {
    const place = placeOfCall(input)
    return place !== undefined && (tool === t.read || (tool === t.channel && isChannel(place))) ? place : undefined
  }
  return {
    heard(tool, input, texts) {
      const isAsked = namerIn(input)
      const record = ({ place, messages: ids }: Named): void => {
        if (place === undefined) return
        if (!isAsked(place)) {
          places.add(place)
          if (tool !== t.read && !isChannel(place)) chats.add(place)
        }
        const known = messages.get(place) ?? new Set()
        ids.filter((id) => !isAsked(id)).forEach((id) => known.add(id))
        messages.set(place, known)
      }
      const lost = (id: string): void => void (hasUnknownPlace ||= !isAsked(id))
      for (const text of texts) walk(jsonOf(text), placeOf(tool, input), { record, lost })
    },
    hasChat: (id) => chats.has(id),
    isFound({ chatId, threadId, messageId }) {
      const known = messages.get(chatId)
      return places.has(chatId) && [threadId, messageId].every((id) => id === undefined || known?.has(id) === true)
    },
    isEmpty: () => places.size === 0,
    hasUnknownPlace: () => hasUnknownPlace
  }
}
