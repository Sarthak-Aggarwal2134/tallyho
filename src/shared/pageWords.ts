// What was typed on a ticket's page and sent nowhere yet, while the page goes into a window of its own and back. The chat beside Why / Impact
// has its own words for that (sideChat.ts); both go the same way, through src/main/side/sideMoves.ts. Comments on a plan and what stands above a
// review are no part of it: main has these with each letter.
import * as z from 'zod'
import { CHANNEL_ID_PATTERN, MESSAGE_TS_PATTERN } from './slackLink'
import { commentInputSchema, MAX_COMMENTS } from './review'
import { evenText, textKey, type ReplyOver } from './slackReply'

/** Of an answer in Slack. A longer one stays in the window where it was typed, which cannot send it either (`MAX_REPLY_CHARS`). */
export const MAX_KEPT_REPLY_CHARS = 200_000

/** An answer in Slack as it stands in its field. */
export const keptReplySchema = z.object({
  text: z.string().min(1).max(MAX_KEPT_REPLY_CHARS),
  /** Where it goes: as the line above the field said when he began. */
  place: z.object({ channelId: z.string().regex(CHANNEL_ID_PATTERN), threadTs: z.string().regex(MESSAGE_TS_PATTERN).optional() }),
  /** The latest message that the thread had then. */
  since: z.string().max(100)
})
export type KeptReply = z.infer<typeof keptReplySchema>

/** A comment on lines whose field is open. Main saves each letter of it, and what it could not save is nowhere else. */
export const openCommentSchema = z.object({
  input: commentInputSchema,
  /** Why it is not saved. */
  problem: z.string().max(2000).optional(),
  /** It was there before, and is being changed. */
  isKnown: z.boolean()
})
export type OpenComment = z.infer<typeof openCommentSchema>

export const pageWordsSchema = z.object({
  replies: z.array(keptReplySchema).max(200),
  lines: z.array(openCommentSchema).max(MAX_COMMENTS),
  /** Up to which `ReplyOver` this window has heard what came of an answer. One that arrived after that is no unsent word, whatever it says. */
  heard: z.number().optional()
})
export type PageWords = z.infer<typeof pageWordsSchema>
/**
 * What is left of a field once this answer is in Slack: nothing, or what it was joined with when the page changed windows while it was on its way.
 * Undefined when the field has another text.
 */
export function leftWithout(field: string, sent: string): string | undefined {
  const text = evenText(field)
  if (text === sent) return ''
  if (text.startsWith(`${sent}\n`)) return text.slice(sent.length + 1)
  return text.endsWith(`\n${sent}`) ? text.slice(0, -sent.length - 1) : undefined
}
export type SentReply = Pick<ReplyOver, 'n' | 'place' | 'text'>
/** These words without what is in Slack by now, as far as the window that they are from has not heard of that. */
export const withoutSent = (page: PageWords, sent: readonly SentReply[]): PageWords => ({
  ...page,
  replies: page.replies.flatMap((r) => {
    for (const s of sent) {
      const left = s.n > (page.heard ?? 0) && textKey(s.place) === textKey(r.place) ? leftWithout(r.text, s.text) : undefined
      if (left !== undefined) return left === '' ? [] : [{ ...r, text: left }]
    }
    return [r]
  })
})
/** More answers than that do not arrive before a window has heard of the first one. */
export const LAST_SENT = 50
export const hasWords = (p: PageWords | undefined): p is PageWords => p !== undefined && p.replies.length + p.lines.length > 0
