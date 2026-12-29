import { plainText } from '@shared/sanitize'

const MAX = 140

/** Jira descriptions carry Markdown-style heading markers ("## Context"); the header shows the words, not the marker. */
export function stripHeadingMarkers(text: string): string {
  return text.replace(/^#{1,6}[ \t]+/gm, '')
}

/**
 * The header caption: the first sentence of the description as plain text, at most 140 characters with an ellipsis.
 * Descriptions come from Slack and Jira, so control, invisible and bidi characters are dropped (see `plainText`); it is only ever rendered as text.
 */
export function captionOf(description?: string): string | null {
  if (!description) return null
  const text = plainText(stripHeadingMarkers(description))
  if (!text) return null
  const end = text.search(/[.!?](\s|$)/)
  const sentence = end === -1 ? text : text.slice(0, end + 1)
  const chars = Array.from(sentence)
  return chars.length <= MAX ? sentence : `${chars.slice(0, MAX - 1).join('').trimEnd()}…`
}
