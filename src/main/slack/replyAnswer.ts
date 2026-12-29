// What Slack's connector answered to the one call of an answer or of a note to oneself, read strictly: a draft or a message counts only
// when the answer names it, in the conversation that it was for. Whatever else comes back may have gone through. Pure.
import { isDirectMessage, MESSAGE_TS_PATTERN, parseSlackLink, slackTsToMs } from '@shared/slackLink'
import { isConversationId, type ReplyHow, type ReplyPlace } from '@shared/slackReply'
import { jsonIn, textsOf } from '../claude/headless'

export type ReplyAnswer = { is: 'sent'; ts: string } | { is: 'drafted' } | { is: 'refused'; reason: string } | { is: 'unsure' }

/** The documented errors of the draft tool: no draft was made. */
const REFUSALS: Record<string, string> = {
  attached_draft_exists: 'A draft already waits in this conversation. Send or delete it in Slack first.',
  channel_not_found: 'The Slack connector does not find this conversation. Answer in Slack.',
  not_in_channel: 'You are not in this channel, so Slack takes no draft for it.',
  failed_to_create_draft: 'Slack could not make the draft. Try again.'
}

interface Evidence {
  /** The ids of all conversations that it names. */
  channels: Set<string>
  /** The times of all messages, and the threads that they are in. */
  messages: Set<string>
  threads: Set<string>
  drafts: Set<string>
  errors: Set<string>
  /** What it says of whether that is a conversation with one person. */
  direct: Set<unknown>
  /** The links in it, as they came. */
  links: Set<string>
}

/** `text`: the user's own words, which an answer may repeat, with links and ids of anything in them. */
function evidenceIn(content: unknown, text: string): Evidence {
  const e: Evidence = { channels: new Set(), messages: new Set(), threads: new Set(), drafts: new Set(), errors: new Set(), direct: new Set(), links: new Set() }
  const readLink = (raw: string): void => {
    const link = parseSlackLink(raw)
    if (link) {
      e.links.add(raw)
      e.channels.add(link.channelId)
      e.messages.add(link.messageTs)
      if (link.threadTs !== undefined) e.threads.add(link.threadTs)
      return
    }
    const [, channel] = /^https:\/\/[a-z0-9.-]+\.slack\.com\/archives\/([A-Z0-9]+)\/?$/.exec(raw) ?? []
    if (channel === undefined) return
    e.links.add(raw)
    e.channels.add(channel)
  }
  const read = (key: string, v: unknown, depth: number, above: string): void => {
    if (depth > 6) return
    if (typeof v === 'object' && v !== null) {
      for (const [k, x] of Object.entries(v)) read(Array.isArray(v) ? key : k, x, depth + 1, Array.isArray(v) ? above : key)
      return
    }
    if (key === 'is_dm') e.direct.add(v)
    if (typeof v !== 'string' || v === text || key === 'text') return
    readLink(v)
    const isChannel = /^(channel|channel_id)$/.test(key) || (key === 'id' && /^channel/.test(above))
    if (isChannel && isConversationId(v)) e.channels.add(v)
    if (/^(ts|message_ts)$/.test(key) && MESSAGE_TS_PATTERN.test(v)) e.messages.add(v)
    if (key === 'thread_ts' && MESSAGE_TS_PATTERN.test(v)) e.threads.add(v)
    if (key === 'draft_id' && v !== '') e.drafts.add(v)
    if (key === 'error') e.errors.add(v)
  }
  const json = jsonIn(content)
  for (const j of json) read('', j, 0, '')
  if (json.length === 0) for (const t of textsOf(content)) for (const [link] of t.replace(text, ' ').matchAll(/https:\/\/[^\s"'<>|)\]]+/g)) readLink(link)
  return e
}

/** Which of the documented errors of the draft tool it is; undefined for any other answer. */
function refusalIn(answer: { isError: boolean; content: unknown }, e: Evidence, text: string): string | undefined {
  const said = textsOf(answer.content).join(' ')
  const code = Object.keys(REFUSALS).find((c) => e.errors.has(c) || (answer.isError && !text.includes(c) && said.includes(c)))
  return e.drafts.size === 0 ? code : undefined
}

/** A message that was sent now, by Slack's clock, which is not the Mac's. */
const NEAR_MS = 10 * 60_000

/** `after`: the latest message of the conversation that the app knew, so that none of those before passes for the new one. */
export function readReplyAnswer(answer: { isError: boolean; content: unknown }, of: { how: ReplyHow; place: ReplyPlace; text: string; after: string; now: number }): ReplyAnswer {
  const { how, place, text } = of
  const e = evidenceIn(answer.content, text)
  if (how === 'draft') {
    const code = refusalIn(answer, e, text)
    if (code !== undefined) return { is: 'refused', reason: REFUSALS[code]! }
  }
  const isHere = e.channels.size === 1 && e.channels.has(place.channelId)
  if (answer.isError || e.errors.size > 0 || !isHere) return { is: 'unsure' }
  if (how === 'draft') return e.drafts.size === 1 ? { is: 'drafted' } : { is: 'unsure' }
  const fresh = [...e.messages].filter((ts) => ts > of.after && ts !== place.threadTs && Math.abs((slackTsToMs(ts) ?? 0) - of.now) < NEAR_MS)
  const isInThread = [...e.threads].every((ts) => ts === place.threadTs || (place.threadTs === undefined && ts === fresh[0]))
  return fresh.length === 1 && isInThread ? { is: 'sent', ts: fresh[0]! } : { is: 'unsure' }
}

export type NoteAnswer = { is: 'sent' | 'drafted'; channelId: string; url?: string } | { is: 'refused'; reason: string } | { is: 'unsure' }

/**
 * The same of a note to oneself. It was sent to the user's own id, and Slack answers with that of the conversation: it has to be one
 * with a single person, and `known`, the one of the notes before, if there was any.
 */
export function readNoteAnswer(answer: { isError: boolean; content: unknown }, of: { how: ReplyHow; text: string; known?: string; now: number }): NoteAnswer {
  const { how, text, known } = of
  const e = evidenceIn(answer.content, text)
  const code = how === 'draft' ? refusalIn(answer, e, text) : undefined
  if (code === 'attached_draft_exists') return { is: 'refused', reason: 'A draft to yourself already waits in Slack, and Slack keeps only one. Send or delete it there first.' }
  if (code !== undefined) return { is: 'refused', reason: 'Slack did not take a draft for your own direct messages.' }
  const [channelId, ...others] = e.channels
  if (answer.isError || e.errors.size > 0 || channelId === undefined || others.length > 0 || !isDirectMessage(channelId)) return { is: 'unsure' }
  const isOwn = known === undefined ? e.direct.has(true) : channelId === known
  if (!isOwn || [...e.direct].some((is) => is !== true)) return { is: 'unsure' }
  const [url] = e.links
  const at = { channelId, ...(url !== undefined && { url }) }
  if (how === 'draft') return e.drafts.size === 1 ? { is: 'drafted', ...at } : { is: 'unsure' }
  const fresh = [...e.messages].filter((ts) => Math.abs((slackTsToMs(ts) ?? 0) - of.now) < NEAR_MS)
  return fresh.length === 1 && e.threads.size === 0 ? { is: 'sent', ...at } : { is: 'unsure' }
}

/** The user's own id, from the connector's answer about his profile: it begins with it, and what he wrote of himself comes later. */
export function selfIn(content: unknown): string | undefined {
  const results = jsonIn(content).flatMap((j) => (typeof j === 'object' && j !== null && 'result' in j && typeof j.result === 'string' ? [j.result] : []))
  const ids = new Set([...results, ...textsOf(content)].flatMap((text) => /^\s*User ID: ([UW][A-Z0-9]{5,20})(?:\n|$)/.exec(text)?.[1] ?? []))
  return ids.size === 1 ? [...ids][0] : undefined
}
