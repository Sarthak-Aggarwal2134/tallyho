/**
 * Characters that change how text looks without being visible: bidi overrides and isolates (U+202A-U+202E, U+2066-U+2069)
 * and Unicode tag characters (U+E0000-U+E007F), which can carry hidden instructions. Text from Slack and Jira loses them.
 */
const HIDDEN = /[\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/gu

export const stripHidden = (s: string): string => s.replace(HIDDEN, '')

/** Line-ending characters beyond LF: CR, VT, FF, NEL, and the Unicode line and paragraph separators. */
const OTHER_BREAKS = /[\r\v\f\u0085\u2028\u2029]/g
/**
 * Invisible characters, all written as escapes so they can be seen in review: C0 and C1 controls (but not tab or LF), the
 * Arabic letter mark U+061C, zero-width characters U+200B-U+200D, the left and right marks U+200E-U+200F, the word joiner
 * U+2060 and the byte order mark U+FEFF.
 */
const INVISIBLE = /[\u0000-\u0008\u000E-\u001F\u007F-\u0084\u0086-\u009F\u061C\u200B-\u200F\u2060\uFEFF]/g

/**
 * Everything that leaves nothing on screen, those above among them, for a text whose reader has to know that something is there (a plan
 * that is approved): what Unicode says is not drawn, the blank letters of Braille and Hangul, the marks of a note between lines, and
 * control characters but tab and line breaks. The joiner and the variation sign are left out behind an emoji: they are part of it. Digits
 * are no emoji here, though Unicode calls them so, but for the variation sign of a keycap.
 * Nothing is taken out for these: text from Slack and Jira may have them for good reasons.
 */
const UNSEEN = /(?![\u200D\uFE0E\uFE0F])\p{Default_Ignorable_Code_Point}|(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}])[\uFE0E\uFE0F](?!\u20E3)|(?<![\p{Extended_Pictographic}\p{Emoji_Modifier}\uFE0F])\u200D|[\u2800\uFFF9-\uFFFB\u0000-\u0008\u000E-\u001F\u007F-\u009F]/u
export const hasUnseen = (s: string): boolean => UNSEEN.test(s)
const EACH_UNSEEN = new RegExp(`${UNSEEN.source}|[\\v\\f\\u0085\\u2028\\u2029]`, 'gu')
/** The same text with a sign in the place of each such character, and of what breaks a line without being one: for lines of code, which stay as they are. */
export const showUnseen = (s: string): string => eachUnseen(s, signOf)
/** The name of a file or a branch: git allows a line break in it, and that has its sign too, so that no name can stand as a line of its own. */
export const showUnseenName = (s: string): string => showUnseen(s).replace(/[\t\r\n]/g, (c) => signOf(c.charCodeAt(0)))
/** For a call that somebody allows, also a return, which breaks no line on a page, and each blank that looks like a plain one: a shell takes it for a letter. */
const UNSEEN_IN_CALL = new RegExp(`${EACH_UNSEEN.source}|\\r|(?! )\\p{Zs}`, 'gu')
/** Such a text in pieces, each of these characters as a sign of its own, so that it can be drawn apart from what was written. */
export function seenPieces(s: string): Array<{ text: string; isSign: boolean }> {
  const pieces: Array<{ text: string; isSign: boolean }> = []
  let from = 0
  for (const m of s.matchAll(UNSEEN_IN_CALL)) {
    if (m.index > from) pieces.push({ text: s.slice(from, m.index), isSign: false })
    pieces.push({ text: signOf(m[0].codePointAt(0)!), isSign: true })
    from = m.index + m[0].length
  }
  return from < s.length ? [...pieces, { text: s.slice(from), isSign: false }] : pieces
}
/** The same for a name in it, which has no line breaks of its own. */
export const seenName = (s: string): string =>
  seenPieces(s)
    .map((p) => p.text)
    .join('')
    .replace(/[\t\n]/g, (c) => signOf(c.charCodeAt(0)))
/** On one line, for a title. */
export const showUnseenLine = (s: string): string => showUnseen(s.replace(/[\t\r\n]+/g, ' ')).trim()
export const eachUnseen = (s: string, by: (code: number) => string): string => s.replace(EACH_UNSEEN, (c) => by(c.codePointAt(0)!))
export const signOf = (code: number): string => `\u27E8U+${code.toString(16).toUpperCase().padStart(4, '0')}\u27E9`

/** Plain text on one line: hidden characters gone, every kind of line break a space (never joining two words), spaces collapsed. */
export const plainText = (s: string): string =>
  stripHidden(s)
    .replace(/\n/g, ' ')
    .replace(OTHER_BREAKS, ' ')
    .replace(INVISIBLE, '')
    .replace(/\s+/g, ' ')
    .trim()

/** One line of a screen: as `plainText`, but the spaces in it and before it stay, which hold its columns apart. */
export const plainLine = (s: string): string =>
  stripHidden(s)
    .replace(/\r?\n|\t/g, ' ')
    .replace(OTHER_BREAKS, ' ')
    .replace(INVISIBLE, '')
    .trimEnd()

/** Plain text that keeps its line breaks (every kind becomes one LF); for text shown with `white-space: pre-wrap`. */
export const plainParagraphs = (s: string): string =>
  stripHidden(s)
    .replace(/\r\n/g, '\n')
    .replace(OTHER_BREAKS, '\n')
    .replace(INVISIBLE, '')
    .replace(/\t/g, ' ')
    .trim()

/** A link for a text that Claude reads: one word, as an address has no spaces, so nothing behind it can read as a sentence. Undefined when it is none of the web. */
export function plainLink(raw: string | undefined): string | undefined {
  if (raw === undefined || !URL.canParse(raw)) return undefined
  const u = new URL(raw)
  return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : undefined
}

/** Others' text with `>` before every line, whatever breaks its lines, so that none of them can stand as a heading or a line of the app. */
export const quotedLines = (s: string): string =>
  s
    .split(/\r\n?|[\n\v\f\u0085\u2028\u2029]/)
    .map((line) => (line === '' ? '>' : `> ${line}`))
    .join('\n')

/** Text for a bracketed paste: every line break one LF, and no control character that could act as a key. */
export const sanitizePaste = (text: string): string => text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f\u0080-\u009f]/g, '')

/** Claude Code puts a file into the conversation for an "@" with a path behind it, at the start of a word. */
export const withoutMentions = (s: string): string => s.replace(/(^|\s)@(?!@)/g, '$1\\@')
