// What the own link of a message in Slack or in Microsoft Teams says: its channel, its time and the start of its thread, the same
// every time. What the rest of the app knows of a place it knows from here, so its rules are the same for both. A link comes from a
// model that read untrusted text: it is only taken apart here, never opened.
import type { SlackRef } from './ticket'

export interface SlackLink {
  /** In Teams the id of the channel or the chat. */
  channelId: string
  messageTs: string
  /** The start of the thread; absent for a message outside one. */
  threadTs?: string
}

/** Slack's id of a channel or a conversation. Never a name: it says which thread this is, and goes into prompts. */
export const CHANNEL_ID_PATTERN = /^[A-Z0-9]{2,20}$/
/** Slack's id of a message, its `ts`: seconds, a dot, and six more digits. */
export const MESSAGE_TS_PATTERN = /^\d{10}\.\d{6}$/
/** In a link the dot is left out. */
const MESSAGE_PATH = /^\/archives\/([^/]+)\/p(\d{10})(\d{6})\/?$/

/** A chat with one person, a chat of several, or a channel. */
export type TeamsKind = 'chat' | 'group' | 'channel'
/** Teams' id of a chat or a channel; an old channel ends in `@thread.skype`. Its end says which of them it is. No other is taken: how to read it is not known. */
const TEAMS_ID = /^19:[A-Za-z0-9_-]{1,80}@(unq\.gbl\.spaces|thread\.v2|thread\.tacv2|thread\.skype)$/
const KIND_OF: Record<string, TeamsKind> = { 'unq.gbl.spaces': 'chat', 'thread.v2': 'group', 'thread.tacv2': 'channel', 'thread.skype': 'channel' }
/** What an id of Teams is of; undefined for one of Slack, and for anything else. */
export const teamsKindOf = (id: string): TeamsKind | undefined => KIND_OF[TEAMS_ID.exec(id)?.[1] ?? '']
/** The id of a place in either app, for what a ticket keeps and the window names. Slack's prompt takes CHANNEL_ID_PATTERN alone. */
export const PLACE_ID_PATTERN = new RegExp(`${CHANNEL_ID_PATTERN.source}|${TEAMS_ID.source}`)

const TEAMS = 'https://teams.microsoft.com'
/** Teams' id of a message: when it was sent, in milliseconds. */
const TEAMS_MESSAGE = /^[1-9]\d{12}$/
const TEAMS_PATH = /^\/l\/message\/([^/]+)\/(\d+)\/?$/
/** Those who can open it, by Microsoft's ids: only these two are taken over from a link. */
const GUID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i
/** The thread that every message of a group chat is in, as the chat is one. It has the form of a `ts`, and is no message's time. */
export const GROUP_THREAD = '0000000000.000000'

/** The `ts` of a message of Teams: Slack's form, so that both are put in order in the same way. Undefined for an id that is no time. */
export const teamsTs = (id: string): string | undefined => (TEAMS_MESSAGE.test(id) ? `${id.slice(0, 10)}.${id.slice(10)}000` : undefined)
/** And back. Undefined for a time that no message of Teams can have. */
function teamsMessage(ts: string): string | undefined {
  const id = ts.slice(0, 14).replace('.', '')
  return teamsTs(id) === ts ? id : undefined
}

/** The link of a message in Teams, as Teams writes it. Undefined for ids that are none, and for one that is not of this kind. */
export function teamsLink({ kind, chat, thread, message }: { kind: TeamsKind; chat: string; thread?: string; message: string }): string | undefined {
  // The first message of a thread is its own parent.
  const parent = thread ?? message
  if (teamsKindOf(chat) !== kind || !TEAMS_MESSAGE.test(message) || (kind === 'channel' && !TEAMS_MESSAGE.test(parent))) return undefined
  const query = kind === 'channel' ? `createdTime=${message}&parentMessageId=${parent}` : `context=${encodeURIComponent('{"contextType":"chat"}')}`
  return `${TEAMS}/l/message/${encodeURIComponent(chat)}/${message}?${query}`
}

function parseTeamsLink(u: URL): SlackLink | undefined {
  const [, path, message] = TEAMS_PATH.exec(u.pathname) ?? []
  const messageTs = teamsTs(message ?? '')
  if (path === undefined || messageTs === undefined) return undefined
  let channelId: string
  try {
    channelId = decodeURIComponent(path)
  } catch {
    return undefined
  }
  const kind = teamsKindOf(channelId)
  if (kind === undefined) return undefined
  const threadTs = { chat: undefined, group: GROUP_THREAD, channel: teamsTs(u.searchParams.get('parentMessageId') ?? '') }[kind]
  return { channelId, messageTs, ...(threadTs !== undefined && { threadTs }) }
}

/** Undefined for anything but an https link to a message in Teams, or on slack.com or below it. Never throws. */
export function parseSlackLink(raw: string): SlackLink | undefined {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return undefined
  }
  if (u.protocol !== 'https:' || u.username !== '' || u.password !== '') return undefined
  if (u.origin === TEAMS) return parseTeamsLink(u)
  if (u.hostname !== 'slack.com' && !u.hostname.endsWith('.slack.com')) return undefined
  const [, channelId, seconds, rest] = MESSAGE_PATH.exec(u.pathname) ?? []
  if (channelId === undefined || !CHANNEL_ID_PATTERN.test(channelId)) return undefined
  const threadTs = u.searchParams.get('thread_ts')
  return { channelId, messageTs: `${seconds}.${rest}`, ...(threadTs !== null && MESSAGE_TS_PATTERN.test(threadTs) && { threadTs }) }
}

/**
 * The link of another message in the channel that a usable link names, as Slack or Teams itself writes it; of a reply, with its
 * thread. Of a link to Teams nothing is kept but the ids: of the message, of the place, and of the team and the tenant, which Teams
 * may need to open it.
 */
export function messageLink(raw: string, ts: string, threadTs?: string): string {
  const u = new URL(raw)
  const place = parseSlackLink(raw)
  const kind = teamsKindOf(place?.channelId ?? '')
  if (place && kind) {
    const thread = threadTs === undefined ? undefined : teamsMessage(threadTs)
    const link = teamsLink({ kind, chat: place.channelId, ...(thread !== undefined && { thread }), message: teamsMessage(ts) ?? '' })
    const team = ['groupId', 'tenantId'].map((name) => [name, u.searchParams.get(name) ?? ''] as const).filter(([, id]) => kind === 'channel' && GUID.test(id))
    return link === undefined ? raw : link.replace('?', `?${team.map(([name, id]) => `${name}=${id}&`).join('')}`)
  }
  u.pathname = u.pathname.replace(/\/p\d{16}\/?$/, `/p${ts.replace('.', '')}`)
  u.search = threadTs === undefined ? '' : `?thread_ts=${threadTs}&cid=${place?.channelId ?? ''}`
  u.hash = ''
  return u.href
}

/**
 * Whether it is the link of a message in Teams just as `teamsLink` makes it, to the letter. Teams has links on the same host that call
 * somebody, join a meeting or have a text ready to be sent.
 */
export function isTeamsLink(raw: string): boolean {
  const place = parseSlackLink(raw)
  return place !== undefined && teamsKindOf(place.channelId) !== undefined && messageLink(raw, place.messageTs, place.threadTs) === raw
}

/** A conversation with one person, in which everything is for the user. */
export const isDirectMessage = (channelId: string): boolean => channelId.startsWith('D') || teamsKindOf(channelId) === 'chat'

/** All that is ever said between some people, and no thread that is about one thing: a direct message, or a group chat of Teams. */
export const isWholeChat = (channelId: string): boolean => isDirectMessage(channelId) || teamsKindOf(channelId) === 'group'

/** Which app a thread is from. Its link says it, as `app` may be missing; without a usable one, what else is kept of it. */
export function appOf(ref: Pick<SlackRef, 'permalink' | 'channelId' | 'app'>): 'slack' | 'teams' {
  const id = parseSlackLink(ref.permalink)?.channelId ?? ref.channelId
  return (id === undefined ? ref.app === 'teams' : teamsKindOf(id) !== undefined) ? 'teams' : 'slack'
}

/** The time in milliseconds, cut and not rounded. */
export function slackTsToMs(ts: string): number | undefined {
  // Ten digits, the dot and three more: a number of seconds times 1000, without the rounding of a fraction.
  return MESSAGE_TS_PATTERN.test(ts) ? Number(ts.slice(0, 14).replace('.', '')) : undefined
}
