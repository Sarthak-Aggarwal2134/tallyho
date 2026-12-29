// Whether a message says nothing but thanks: nobody waits for an answer to that. One word more and it does not, as that word can be what
// is asked for: so the words are a short list, and "done", "ok" or "+1" are not in it. "Done" often means "look again".
import type { SlackPart } from './slackThread'

/** No thanks is longer, with a few names in it. It is asked of every message of every row, so most of them end here. */
const MAX_CHARS = 300
const HOLDS_THANKS = /thank|thx|\bty\b/i
/** `:name:`, also one that a workspace has made for itself. */
const PICTURE_NAME = /:[a-z0-9_+'-]+:/gi
const PICTURE = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}]/gu
/** As a sign, in another script, or as a picture. */
const QUESTION = /[?¿؟⁇⁈⁉❓❔]|:[a-z0-9_-]*(?:question|interrobang)[a-z0-9_-]*:/iu
/** It may go on where nobody can see it. */
const GOES_ON = /\.{2}/
/** What may stand around the words. Any other sign is left, and then it is no thanks alone. */
const MARKS = /[\s.,!~*_()"'“”„‘’\-–—:;^]+/u
/** Each of them once or more, with what may stand behind it. */
const THANKS = /^ (?:(?:many )?(?:thanks|thank you|thx|ty) (?:(?:so much|a lot|again) )*)+$/

const wordsOf = (text: string): string[] => text.toLowerCase().split(MARKS).filter((w) => w !== '')

/** Whether it is worth taking the message apart (`saysOnlyThanks`). */
export const mayBeThanks = (text: string): boolean => text.length <= MAX_CHARS && HOLDS_THANKS.test(text)

/** `parts`: the whole message (`slackWords`). `names`: of whom it may name beside its mentions. Any other name is a word that nobody here knows. */
export function saysOnlyThanks(parts: readonly SlackPart[], names: readonly string[]): boolean {
  if (parts.some((p) => p.kind !== 'text' && p.kind !== 'mention')) return false
  const typed = parts.map((p) => (p.kind === 'text' ? p.text : ' ')).join('')
  // Pictures go first: as plain letters some of them would be a word.
  const text = typed.replace(PICTURE_NAME, ' ').replace(PICTURE, ' ').replace(/\p{Default_Ignorable_Code_Point}/gu, '').normalize('NFKC')
  if (QUESTION.test(typed) || QUESTION.test(text) || GOES_ON.test(text)) return false
  let rest = ` ${wordsOf(text).join(' ')} `
  const said = names.map(wordsOf).filter((name) => name.length > 0)
  for (const name of [...said.map((n) => n.join(' ')), ...said.map((n) => n[0]!)]) rest = rest.replaceAll(` @${name} `, ' ').replaceAll(` ${name} `, ' ')
  return THANKS.test(rest.replace(/ @[^ ]+/g, ''))
}
