// What the test report (teamsReport.ts) may say of what it has seen: only words that stand in this file. A name, an address or a text
// goes in, and one of these words comes out. Nothing is ever cut, cleaned or quoted: a rule for what to take away always misses one.
import { teamsKindOf, type TeamsKind } from '@shared/slackLink'

const listed = (names: string): Set<string> => new Set(names.split(/\s+/).filter(Boolean))

/**
 * The names of fields that may be said, each whole and in these very letters. A name of a field can be anything in an answer: some give
 * a list by person, by team or by project, and such a name can be made of the same words as a field's ("data_team"). So nothing
 * is said of one that is not here, not even the part of it that is known. No name that a person or a team could have may be added.
 */
const FIELDS = listed(
  `@odata.context @odata.count @odata.deltaLink @odata.etag @odata.id @odata.nextLink @odata.type
  about after appliedConversationContext application attachmentCount attachments attachments_count author authorName author_name before body bodyPreview bodyTruncated body_preview body_truncated by
  channel channelId channelIdentity channelName channel_id channel_name chat chatId chatName chatType chat_id chat_name chat_type clientInfo code content contentType contentUrl content_type conversationId conversationIdentityType conversation_id count createdAt createdBy createdDateTime created_at created_date_time cursor cut
  data date dateTime deletedDateTime description device displayName display_name editedAt email end endDateTime end_time entityType error errorCode errors etag eventDetail filter from fromEmail from_email
  hasMore hasMoreResults has_more hits hitsContainers hostedContents html id importance incomplete innerError instance_id isError isRead isTruncated is_read is_truncated items kind
  lastEditedDateTime lastMessagePreview lastModifiedDateTime lastUpdatedDateTime last_message_preview last_modified last_updated limit limitReached limit_reached link links locale
  members membershipType mentionText mentioned mentions mentionsMe message messageCount messageId messageType message_count message_id message_type messages metadata mimeType mime_type mine moreResultsAvailable
  name nextCursor nextLink nextPageToken next_cursor next_link next_page_token note odata offset onlineMeetingInfo
  pageSize pageToken page_size page_token parentMessageId parentReference parent_message_id participants permalink place policyViolation query
  reactionType reactions receivedDateTime recipient recipients replies replyCount replyToId reply_count reply_to_id resource resourceUri resource_uri result results role roles rootMessageId root_message_id
  sender senderEmail senderName sender_email sender_name sent sentAt sentDateTime sent_at size skip skipToken snippet start startDateTime start_time status subject summary
  teamId teamName team_id team_name tenantId tenant_id text threadId thread_id time timestamp title to top topic total totalCount total_count truncated type
  updatedAt updated_at uri url user userId userIdentityType userPrincipalName user_id value values viewpoint warning warnings webLink webUrl web_link web_url`
)
/** The same for the tools of the connector: those that somebody has written about. */
const TOOLS = listed(
  `authenticate complete_authentication chat_message_search read_resource teams_list_chats teams_list_channel_messages
  teams_send_chat_message teams_send_channel_message teams_reply_channel_message teams_create_chat
  outlook_email_search outlook_calendar_search outlook_send_mail find_meeting_availability sharepoint_search sharepoint_folder_search`
)

/** What stands for a name that the app does not know. */
export const UNKNOWN = '?'
/** An "@" is left out, or it would look like an address. */
export const fieldName = (raw: string): string => (FIELDS.has(raw) ? raw.replace('@', '') : UNKNOWN)
export const toolOfConnector = (raw: string): string => (TOOLS.has(raw) ? raw : UNKNOWN)

const KIND: Record<TeamsKind, string> = { chat: 'chat', group: 'group chat', channel: 'channel' }
/** The ends that ids of Teams are known or said to have, beside those that the app takes. */
const ENDS = ['thread.skype', 'unq.gbl.spaces', 'thread.v2', 'thread.tacv2']
const SEGMENTS = new Set(['l', 'chats', 'chat', 'messages', 'message', 'replies', 'teams', 'channels', 'channel', 'me', 'users', 'members'])
const MESSAGE = /^\d{13}$/
const GUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i

const decoded = (s: string): string => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

function segment(raw: string): string {
  const plain = decoded(raw)
  const kind = teamsKindOf(plain)
  if (kind) return `{${KIND[kind]}${plain === raw ? '' : ', encoded'}}`
  if (MESSAGE.test(raw)) return '{message}'
  return SEGMENTS.has(raw) ? raw : '{?}'
}

/** "teams:///chats/{group chat}/messages": the form of an address, without what it names. Of a query only that there is one: its names are anybody's. */
function addressForm(raw: string): string {
  const isOwn = raw.startsWith('teams://')
  const [, rest] = /^(?:teams:\/\/\/?|https:\/\/teams\.microsoft\.com\/)(.*)$/s.exec(raw) ?? []
  if (rest === undefined) return 'another address'
  const [path = '', query] = rest.split('?')
  const segments = path.split('/').filter((s) => s !== '')
  return `${isOwn ? 'teams:///' : 'web address of Teams, /'}${segments.slice(0, 10).map(segment).join('/')}${query === undefined ? '' : ' with a query'}`
}

/** What kind of value it is. */
export function formOf(v: unknown): string {
  if (typeof v === 'number') return 'number'
  if (typeof v === 'boolean') return 'yes or no'
  if (v === null || v === undefined) return 'nothing'
  if (typeof v !== 'string') return Array.isArray(v) ? 'empty list' : 'no fields'
  if (v.trim() === '') return 'empty text'
  if (MESSAGE.test(v)) return '13 digits'
  if (/^\d+$/.test(v)) return 'digits, not 13'
  const kind = teamsKindOf(v)
  if (kind) return `id of a ${KIND[kind]}`
  if (v.startsWith('19:')) {
    const end = ENDS.find((e) => v.endsWith(`@${e}`))
    return `an id of Teams that the app does not take${end ? `, ending in ${end}` : ''}`
  }
  if (GUID.test(v)) return 'a GUID'
  if (/^\d{4}-\d\d-\d\dT[\d:.]+(?:Z|[+-][\d:]+)?$/.test(v)) return 'a time'
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(v)) return addressForm(v)
  return /<\/?[a-z][^>]*>/i.test(v) ? 'text with HTML' : 'text'
}

/** Why a call failed. The first that fits counts. */
const ERRORS: Array<[RegExp, string]> = [
  [/blocking because onFailure is "block"/, 'the app did not answer Claude Code in time'],
  [/input ?validation|invalid (?:input|arguments?|params?|parameters?)\b/i, 'the input was not taken'],
  [/\b429\b|too many requests|rate.?limit|throttl/i, 'too many requests'],
  [/usage limit|limit reached|quota/i, 'a limit of the account was reached'],
  [/timed? ?out|timeout|deadline/i, 'it ran out of time'],
  [/\b401\b|unauthori[sz]ed|sign(?:ed)?[ -]?(?:in|out)|log ?in|expired|authenticat/i, 'signed out, or the sign-in has expired'],
  [/\b403\b|forbidden|denied|consent|permission|not allowed|administrator|licen[sc]e/i, 'not allowed by the account or its administrator'],
  [/\b404\b|not found|does not exist|no such/i, 'not found'],
  [/\b400\b|bad request|malformed/i, 'the request was not understood'],
  [/\b5\d\d\b|unavailable|overloaded|internal (?:server )?error/i, 'the service had a problem'],
  [/network|connect|socket|ENOTFOUND|fetch failed/i, 'no connection']
]
export const errorForm = (said: string): string => ERRORS.find(([pattern]) => pattern.test(said))?.[1] ?? 'for a reason that the app does not know'

const PATHS = 40
const DEPTH = 8
const RECORDS = 200

/** "value[].id (13 digits), value[].from.name (text)": each field once, with the kinds of value it had. */
export function fieldsOf(json: unknown): string {
  const seen = new Map<string, { forms: Set<string>; unknown: Set<string> }>()
  let isMore = false
  const at = (path: string): { forms: Set<string>; unknown: Set<string> } | undefined => {
    const known = seen.get(path)
    if (known) return known
    if (seen.size >= PATHS) return void (isMore = true)
    const fresh = { forms: new Set<string>(), unknown: new Set<string>() }
    seen.set(path, fresh)
    return fresh
  }
  function walk(v: unknown, path: string, depth: number): void {
    const inside = Array.isArray(v) ? v.slice(0, RECORDS).map((x): [string, unknown] => ['[]', x]) : typeof v === 'object' && v !== null ? Object.entries(v) : []
    if (inside.length === 0 || depth > DEPTH) return void at(path)?.forms.add(depth > DEPTH ? 'more inside' : formOf(v))
    for (const [key, x] of inside) {
      const name = Array.isArray(v) ? key : fieldName(key)
      const next = Array.isArray(v) || path === '' ? path + name : `${path}.${name}`
      if (name === UNKNOWN) at(next)?.unknown.add(key)
      walk(x, next, depth + 1)
    }
  }
  walk(json, '', 0)
  const fields = [...seen].map(([path, { forms, unknown }]) => {
    const names = unknown.size > 0 ? `${unknown.size} ${unknown.size === 1 ? 'name' : 'names'} the app does not know` : ''
    const what = [names, [...forms].join(', ')].filter((s) => s !== '').join(': ')
    return what === '' ? path : `${path}${path === '' ? '' : ' '}(${what})`
  })
  return `${fields.join(', ')}${isMore ? ', and more fields' : ''}`
}

const KB = 1024
export const sizeOf = (chars: number): string => (chars === 0 ? 'empty' : chars < KB ? 'under 1 KB' : chars < 10 * KB ? '1 to 10 KB' : chars < 50 * KB ? '10 to 50 KB' : 'over 50 KB')
