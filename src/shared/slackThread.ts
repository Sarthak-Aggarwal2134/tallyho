// What a Slack thread says: which one it is, whether it waits on the user, its text without Slack's markup, and what is shown
// of it. The link decides which thread it is and the saved messages whether it waits: fixed rules, for a model's own words
// differ from one check to the next. All of it is untrusted text, taken as data only.
import { plainParagraphs, plainText } from './sanitize'
import { appOf, isDirectMessage, parseSlackLink, slackTsToMs } from './slackLink'
import { withEmoji } from './slackEmoji'
import { readSigns } from './slackSigns'
import { taggedIn } from './slackTags'
import { shorten } from './text'
import { mayBeThanks, saysOnlyThanks } from './thanks'
import { ROW, type SlackMessage, type SlackRef, type Ticket } from './ticket'

export const MAX_MESSAGES = 30
export const MAX_MESSAGE_CHARS = 2000

/** What the rules below look at. */
type Conversation = Pick<SlackRef, 'permalink' | 'channelId' | 'messages'>

/** The latest of these messages' ts. A ts has a fixed number of digits, so its text sorts as its time does. */
const latest = (messages: SlackMessage[]): string | undefined => messages.reduce<string | undefined>((max, m) => (max === undefined || m.ts > max ? m.ts : max), undefined)

/** The thread a message is a reply in. The label of a thread's first message is its own ts, which says that it is outside. */
export const threadIn = (m: SlackMessage): string | undefined => (m.threadTs === m.ts ? undefined : m.threadTs)

export const isDirect = (s: Conversation): boolean => isDirectMessage(parseSlackLink(s.permalink)?.channelId ?? s.channelId ?? '')

/**
 * The messages that are meant for the user, thanks among them: in a direct message each one of someone else; elsewhere one that mentions
 * the user, which its mark says and nothing else does, not the link either. Without a usable link it may be a direct message: when none
 * has a mark there, each one of someone else may be. What an app wrote never is.
 */
export function meantForUser(s: Conversation): SlackMessage[] {
  const others = (s.messages ?? []).filter((m) => !m.mine && !m.byApp)
  if (isDirect(s)) return others
  const marked = others.filter((m) => m.mentionsMe)
  return marked.length > 0 || parseSlackLink(s.permalink) ? marked : others
}

/**
 * Whether a message says nothing but thanks, and so waits for nobody (thanks.ts). Not one that was cut, nor one that the user has made a
 * ticket of himself. Of names only the user's own counts and that of its author: other people's messages can be left out of a thread.
 */
const isOnlyThanks = (m: SlackMessage, { messages = [] }: Conversation): boolean =>
  !m.cut && m.byApp !== false && mayBeThanks(m.text) && saysOnlyThanks(slackWords(m.text), [m.author, ...messages.filter((x) => x.mine).map((x) => x.author)])

/** Those of them that ask. The one place that says which do: who waits, alerts, the time of a ticket and what opens a done one go by it. */
const asksOf = (s: Conversation): SlackMessage[] => meantForUser(s).filter((m) => !isOnlyThanks(m, s))

/** The messages that tag a Slack group of the user's, and not the user. They ask nobody by name, so none of them waits on the user. */
const meantForGroups = (s: Conversation): SlackMessage[] => (isDirect(s) ? [] : (s.messages ?? []).filter((m) => !m.mine && !m.byApp && !m.mentionsMe && m.groups !== undefined))

/**
 * Whether all that these messages have for the user, or for a group of his, is thanks. `beside`: more of the same place, that nobody asks about here: the user's
 * name may stand on his messages there alone.
 */
export function isThanksAlone(s: Conversation, beside: readonly SlackMessage[] = []): boolean {
  const meant = [...meantForUser(s), ...meantForGroups(s)]
  const all = { ...s, messages: [...beside, ...(s.messages ?? [])] }
  return meant.length > 0 && meant.every((m) => isOnlyThanks(m, all))
}

/**
 * Whether the user's message `mine` answers `ask`: it is later and in the same scope. A thread of a channel is one scope. In a
 * direct message the messages outside threads are one, and each thread is another, its first message being in both.
 */
export function answers(mine: SlackMessage, ask: SlackMessage, direct: boolean): boolean {
  if (mine.ts <= ask.ts) return false
  return !direct || threadIn(mine) === threadIn(ask) || threadIn(mine) === ask.ts
}

/** The asks that the user has not answered yet, in time order. */
export function openAsks(s: Conversation): SlackMessage[] {
  const mine = (s.messages ?? []).filter((m) => m.mine)
  const direct = isDirect(s)
  return asksOf(s).filter((ask) => !mine.some((m) => answers(m, ask, direct)))
}

/** Of those that ask, the ones that the user has answered. */
export function answeredAsks(s: Conversation): SlackMessage[] {
  const open = new Set(openAsks(s))
  return asksOf(s).filter((m) => !open.has(m))
}

/**
 * The ts of the latest message that asks for the user, answered or not: the time a ticket has never moves back. Where none ever did,
 * the latest that tags a group of the user's. Before the thread was read, the one its link points to.
 */
export function latestAsk(s: Conversation): string | undefined {
  return latest(asksOf(s)) ?? latest(groupAsksOf(s)) ?? (s.messages?.length ? undefined : parseSlackLink(s.permalink)?.messageTs)
}

/** The asks of a thread or conversation that wait on the user: not answered, and none of those that the user has finished with. */
export function waitingAsks(s: SlackRef): SlackMessage[] {
  const { finished, doneUpTo } = s
  const open = openAsks(s)
  return finished && doneUpTo !== undefined ? open.filter((m) => m.ts > doneUpTo) : open
}

/**
 * Whether a thread or conversation waits on the user: one of its asks is not answered. One that was not read yet waits, so that
 * nothing unread is hidden. A text without a time counts as written before the app saved it, so a later message of the user's
 * answers it. One that the user has finished with waits only for what came later.
 */
function threadWaits(s: SlackRef): boolean {
  const { messages, textAt, finished, doneUpTo } = s
  if (!finished || doneUpTo === undefined) {
    if (!messages?.length) return true
    if (textAt !== undefined && !messages.some((m) => m.mine && (slackTsToMs(m.ts) ?? 0) > textAt)) return true
  }
  return waitingAsks(s).length > 0
}

const groupAsksOf = (s: Conversation): SlackMessage[] => meantForGroups(s).filter((m) => !isOnlyThanks(m, s))

const writerOf = (m: SlackMessage): string => (m.mine ? 'you' : m.author.trim().toLowerCase())
/** Whether somebody else than its author, or the user, has written after a tag of a group. One without a name says nothing. */
const answersGroup = (m: SlackMessage, ask: SlackMessage): boolean => m.ts > ask.ts && !m.byApp && writerOf(m) !== '' && writerOf(m) !== writerOf(ask)

/** The tags of the user's groups that nobody has answered, as far as the app has read the thread, and that the user has not finished with. */
export function openGroupAsks(s: SlackRef): SlackMessage[] {
  const { messages = [], notForMe, finished, doneUpTo } = s
  if (notForMe) return []
  return groupAsksOf(s).filter((ask) => !(finished && doneUpTo !== undefined && ask.ts <= doneUpTo) && !messages.some((m) => answersGroup(m, ask)))
}

/** Whether a thread that is attached to the ticket waits on the user, also while the ticket has a session. */
export function waitingLinked(t: Pick<Ticket, 'linked' | 'done'>): boolean {
  return !t.done && (t.linked ?? []).some(threadWaits)
}

/**
 * Whether the ticket waits on the user: its own thread or an attached one does. Only an answer ends it, or marking the ticket done. A row
 * of the list also waits when a ticket that is joined to it does (joined.ts).
 */
export function isWaiting(t: Pick<Ticket, 'slack' | 'linked' | 'done' | typeof ROW>): boolean {
  return waitingLinked(t) || (!t.done && t.slack !== undefined && threadWaits(t.slack)) || (t[ROW]?.others.some(isWaiting) ?? false)
}

/** The latest message a thread has, or the one its link names before it was read. */
export const latestOf = (slack: SlackRef): string | undefined => latest(slack.messages ?? []) ?? parseSlackLink(slack.permalink)?.messageTs

/**
 * A done ticket that a report opens again by the threads that `ask`. What the user had finished in the others stays finished. An
 * attached one without a done mark of the user's is not: a Jira sync closes tickets too.
 */
export function openedBy(t: Ticket, ask: (ref: SlackRef) => boolean): Ticket {
  const still = (ref: SlackRef, upTo = ref.doneUpTo): SlackRef => (upTo === undefined || ask(ref) ? ref : { ...ref, doneUpTo: upTo, finished: true })
  const own = t.slack && still(t.slack, t.slack.doneUpTo ?? latestOf(t.slack))
  return { ...t, done: false, ...(own && { slack: own }), ...(t.linked && { linked: t.linked.map((ref) => still(ref)) }) }
}

const KEPT = ['mine', 'threadTs'] as const
const WORDS = ['author', 'text'] as const

/** Whether a report says nothing with this text or name: a model leaves one out now and then. */
export const isBlank = (s: string): boolean => s.trim() === ''

/**
 * The saved messages with those of a new report, in time order. The report wins, but where it does not say what a message says,
 * whose it is or which thread it is in, what was known stays, and a mark once seen is not taken back. Of a text that is cut the
 * longer one stays, and a whole one always. `of` is the ticket's link and
 * channel, which say what asks: over 30, what is left out never changes what the ticket says. `tagged`: those the user wants to
 * look at later, by their ts, which are not left out.
 */
export function mergeMessages(old: SlackMessage[] | undefined, next: SlackMessage[], of: Omit<Conversation, 'messages'> = { permalink: '' }, tagged: readonly string[] = []): SlackMessage[] {
  const byTs = new Map<string, SlackMessage>()
  for (const m of [...(old ?? []), ...next]) {
    const known = byTs.get(m.ts)
    const merged: SlackMessage = { ...known, ...m }
    for (const field of KEPT) if (merged[field] === undefined) Object.assign(merged, { [field]: known?.[field] })
    for (const field of WORDS) if (known && isBlank(m[field])) merged[field] = known[field]
    const isLess = known !== undefined && m.cut === true && !isBlank(known.text) && (!known.cut || known.text.length >= m.text.length)
    if (isLess) merged.text = known.text
    // Whether it is cut goes with the text.
    if ((known && (isLess || isBlank(m.text)) ? known : m).cut) merged.cut = true
    else delete merged.cut
    if (known?.mentionsMe || merged.mentionsMe === undefined) merged.mentionsMe = known?.mentionsMe
    // What the user has said of it goes before what Slack says.
    if (known?.byApp !== undefined && merged.byApp !== false) merged.byApp = known.byApp
    for (const field of [...KEPT, 'mentionsMe', 'byApp'] as const) if (merged[field] === undefined) delete merged[field]
    byTs.set(m.ts, merged)
  }
  const all = [...byTs.values()].sort((a, b) => (a.ts < b.ts ? -1 : 1))
  return all.length <= MAX_MESSAGES ? all : trimmed(all, of, tagged)
}

/** How many tagged messages of a thread are kept for sure, the latest that were tagged. */
const MAX_KEPT_TAGGED = 10

/**
 * 30 of the messages: the first, the user's latest, the latest ask and the linked one, each of these with an answer to it, or it
 * would wait again; then the asks that wait, and the latest of the rest. Each open ask of a direct message counts, as it may be
 * answered in a thread of its own; in a channel the latest speaks for all. Only when more than 22 wait do the oldest of them go.
 * The tagged ones, each with its answer, are kept beside these 30: so they take the place of none that waits.
 */
function trimmed(all: SlackMessage[], of: Omit<Conversation, 'messages'>, tagged: readonly string[]): SlackMessage[] {
  const whole: Conversation = { ...of, messages: all }
  const direct = isDirect(whole)
  const byTs = (ts: string | undefined): SlackMessage | undefined => all.find((m) => m.ts === ts)
  // Without a link a mark says that this is no direct message, and it can be on thanks alone.
  const marked = parseSlackLink(of.permalink) ? undefined : meantForUser(whole).findLast((m) => m.mentionsMe)
  const pinned = [all[0], all.findLast((m) => m.mine), byTs(latestAsk(whole)), byTs(parseSlackLink(of.permalink)?.messageTs), marked].filter((m) => m !== undefined)
  const isOfGroup = (m: SlackMessage): boolean => m.groups !== undefined && !m.mentionsMe
  const answer = (m: SlackMessage): SlackMessage | undefined => (m.mine ? undefined : all.findLast((a) => (isOfGroup(m) ? answersGroup(a, m) : a.mine && answers(a, m, direct))))
  const waiting = openAsks(whole).reverse()
  const wanted = [...pinned, ...pinned.map(answer), ...(direct ? waiting : waiting.slice(0, 1)), ...all.toReversed()]
  const kept = new Set<SlackMessage>()
  for (const m of wanted) if (m && kept.size < MAX_MESSAGES) kept.add(m)
  // A ticket can have tagged messages in other threads too.
  const later = tagged.map(byTs).filter((m) => m !== undefined).slice(-MAX_KEPT_TAGGED)
  for (const m of [...later, ...later.map(answer)]) if (m) kept.add(m)
  return all.filter((m) => kept.has(m))
}

/**
 * Which thread a link is about: the start of the thread, or the message itself outside one. Undefined without a usable link. The
 * only place that says so: the words beside the link are a model's. In a channel that is which ticket it is; a direct message
 * has one conversation, in which a thread is only a label.
 */
export function threadOf(s: Pick<SlackRef, 'permalink' | 'threadTs' | 'channel' | 'channelId'>): { channelId: string; threadTs: string } | undefined {
  const link = parseSlackLink(s.permalink)
  return link && { channelId: link.channelId, threadTs: link.threadTs ?? link.messageTs }
}

/** `bold`, `italic`, `strike`: the look that Slack's signs gave it (slackSigns.ts). */
export type SlackPart = ({ kind: 'text' | 'mention' | 'channel' | 'code'; text: string } | { kind: 'link'; text: string; url: string }) & { bold?: true; italic?: true; strike?: true }

const ENTITIES: Record<string, string> = { '&amp;': '&', '&lt;': '<', '&gt;': '>' }
/** Slack escapes these three, and only these. */
const decoded = (s: string): string => s.replace(/&(?:amp|lt|gt);/g, (e) => ENTITIES[e]!)

/** Code in a block or a line, or one of Slack's <...> tokens. */
const TOKEN = /```([\s\S]+?)```|`([^`\n]+)`|<([^<>\n]+)>/g

function urlOf(address: string): URL | undefined {
  try {
    return new URL(address)
  } catch {
    return undefined
  }
}

/** Whether the app may make a link of it. One with a user name or a password in it is never opened, so it is no link either. */
const isWebLink = (url: URL): boolean => url.protocol === 'https:' && url.username === '' && url.password === ''

/** An address without its scheme and a www., which say nothing of where it leads. */
const withoutPrefix = (s: string): string => s.replace(/^https?:\/\//i, '').replace(/^www\./i, '')

/** Whether a label is the address itself, however the two are spelled: with a scheme, www. or a last slash or not, in capitals, escaped. */
function isSameAddress(label: string, target: string): boolean {
  const read = (s: string): string | undefined => urlOf(`https://${withoutPrefix(s)}`)?.href.replace(/\/$/, '')
  return label === target || (read(label) !== undefined && read(label) === read(target))
}

/** An address as text, never hidden behind its label: `x (javascript:alert(1))`. A label that only repeats it stands alone. */
function withTarget(label: string, target: string): string {
  const shown = target.replace(/^mailto:/i, '')
  if (label === '') return shown
  return isSameAddress(label, shown) ? label : `${label} (${shown})`
}

/** What is between < and >. Undefined when it is nothing that Slack writes. */
function tokenPart(body: string, names?: ReadonlyMap<string, string>): SlackPart | undefined {
  const bar = body.indexOf('|')
  const target = decoded(bar < 0 ? body : body.slice(0, bar))
  const label = bar < 0 ? '' : seen(decoded(body.slice(bar + 1)))
  const tagged = taggedIn(target)
  if (tagged) {
    const name = (label || names?.get(tagged.id) || (tagged.isGroup ? 'group' : 'someone')).replace(/^@/, '')
    return { kind: 'mention', text: `@${name}` }
  }
  if (/^!(?:here|channel|everyone)$/.test(target)) return { kind: 'mention', text: `@${target.slice(1)}` }
  if (/^#[A-Z0-9]+$/.test(target)) return { kind: 'channel', text: `#${(label || 'channel').replace(/^#/, '')}` }
  if (target.startsWith('!date^') && label !== '') return { kind: 'text', text: label }
  const url = urlOf(target)
  if (!url) return undefined
  return isWebLink(url) ? { kind: 'link', text: label || target, url: url.href } : { kind: 'text', text: withTarget(label, target) }
}

/**
 * An address that stands in a text by itself, up to what is not of it: a space, < or > (escaped too), a bar, a quote mark; a
 * punctuation mark, symbol or footnote number outside ASCII, such as a long dash or an emoji; `](` in Markdown; and what follows
 * `,` `;` or `)` when it is the next address or its label.
 */
const BARE_ADDRESS = /(?<![\p{L}\p{N}+])https:\/\/(?:(?!&[lg]t;|\]\(|(?<=[,;)])(?:https:\/\/|\[)|(?![\x00-\x7F])[\p{P}\p{S}\p{No}])[^\s<>|"`])+/giu
/** A host that runs into the next address, and not one with a port: where the first one ends is not known. */
const RUNS_ON = /^https:\/\/[^/?#\\]*https:(?!\d)/i
const BRACKETS = [['(', ')'], ['[', ']'], ['{', '}']] as const
/** A host as it is after parsing: names between dots, or a number in brackets. Not `*.a.test`, nor only dots. */
const HOST = /^(?:\[[\da-f:.]+\]|[a-z\d_-]+(?:\.[a-z\d_-]+)*\.?)$/

const PARTNER: Partial<Record<string, string>> = { '(': ')', '[': ']', '{': '}', "'": "'" }
/** Where a mark that opens right before the address closes again in `run`: that is its end too. The end of `run` when it does not. */
function closingAt(run: string, before: string | undefined): number {
  const partner = before === undefined ? undefined : PARTNER[before]
  let open = 1
  for (let i = 0; partner !== undefined && i < run.length; i++) {
    if (run[i] === partner && --open === 0) return i
    if (run[i] === before) open++
  }
  return run.length
}

/** Where the address ends in what was typed without a space: before the marks of the sentence and the brackets around it. */
function endOfAddress(typed: string): number {
  const count = (c: string): number => typed.split(c).length - 1
  const unpaired = new Map<string, number>(BRACKETS.map(([open, close]) => [close, count(close) - count(open)]))
  let end = typed.length
  for (;;) {
    const last = typed[end - 1]!
    const closers = unpaired.get(last) ?? 0
    if (closers > 0) unpaired.set(last, closers - 1)
    else if (!`.,;:!?*_~'`.includes(last)) return end
    end--
  }
}

/** The parts of an address typed by itself and of the marks behind it; undefined when it is no link. */
function bareLink(typed: string): SlackPart[] | undefined {
  const end = endOfAddress(typed)
  const [text, rest] = [typed.slice(0, end), typed.slice(end)]
  const url = urlOf(text)
  if (RUNS_ON.test(typed) || rest.includes('...') || !url || !isWebLink(url) || !HOST.test(url.hostname)) return undefined
  return [{ kind: 'link', text, url: url.href }, { kind: 'text', text: rest }]
}

/** What Slack begins a token with: a mention, a channel, a command or an address. Not "<3" or "a<b". The address may come next. */
const TOKEN_BEGINS = /<(?:$|[@#!]|[a-z][a-z\d+.-]+:)/i
/** Whether a token is still open at the end of `before`: the text was cut in it. */
const isInCutToken = (before: string): boolean => TOKEN_BEGINS.test(before.slice(Math.max(before.lastIndexOf('\n'), before.lastIndexOf('>')) + 1))

/** What stands between Slack's tokens, as typed, with the addresses in it as links. */
function textParts(raw: string): SlackPart[] {
  const parts: SlackPart[] = []
  let at = 0
  const addresses = new RegExp(BARE_ADDRESS)
  for (let m = addresses.exec(raw); m; m = addresses.exec(raw)) {
    const run = m[0].slice(0, closingAt(m[0], raw[m.index - 1]))
    const end = m.index + run.length
    // The next one may begin in what does not belong to this one.
    addresses.lastIndex = end
    // The mark of a cut text on it: the address goes on where nobody can see it.
    const isCut = raw[end] === '\u2026' || isInCutToken(raw.slice(0, m.index))
    const link = isCut ? undefined : bareLink(decoded(run))
    if (!link) continue
    parts.push({ kind: 'text', text: decoded(raw.slice(at, m.index)) }, ...link)
    at = end
  }
  return [...parts, { kind: 'text', text: decoded(raw.slice(at)) }]
}

/** A part as text alone: a link that its label hides shows its address. */
export const partText = (part: SlackPart): string => (part.kind === 'link' ? withTarget(part.text, part.url) : part.text)

/** Spaces that are too thin to see, or have a width of their own; an empty braille cell; the place of a picture. NFKC does not take them out. */
const BLANK = /[\u2000-\u200A\u202F\u205F\u2800\uFFFC]/g
/** A text as the eye takes it, to compare it: letters in their plain form, and no characters that show nothing. */
const asSeen = (s: string): string => s.replace(BLANK, '').normalize('NFKC').replace(/\p{Default_Ignorable_Code_Point}/gu, '')
/** Dots of other scripts, and what looks like one. */
const LIKE_A_DOT = /[\u00B7\u0701\u0702\u06D4\u16EB\u2022\u2027\u2219\u22C5\u2E31\u2E33\u3002\u30FB\uA4F8\uA60E]/g
/** A scheme, a host's name or number, or a host with a port, somewhere in it. A file's name counts too: that costs a few words. */
const LIKE_AN_ADDRESS = /:\/\/|[\p{L}\p{N}]\.\p{L}{2,}|\d(?:\.\d+){3}|\blocalhost\b|\p{L}[\p{L}\p{N}-]*:\d{2,5}(?!\d)/iu

/**
 * The words of a link to click: its label. One that looks like an address has the host it leads to beside it, as a browser
 * reads it, unless it is that very address with the same host, letter for letter but for a www. before it.
 */
export function linkText({ text, url }: Extract<SlackPart, { kind: 'link' }>): string {
  const { host } = new URL(url)
  const typedHost = withoutPrefix(text).split(/[/?#\\]/)[0]!.toLowerCase().replace(/:443$/, '')
  if (isSameAddress(text, url) && typedHost === withoutPrefix(host)) return text
  return LIKE_AN_ADDRESS.test(asSeen(text).replace(LIKE_A_DOT, '.')) ? `${text} (${host})` : text
}

/** Code is shown as it is; a link that Slack made in it is its address again. */
const codeText = (raw: string): string =>
  raw
    .split(/(<[^<>\n]+>)/)
    .map((piece) => {
      const part = /^<[^<>\n]+>$/.test(piece) ? tokenPart(piece.slice(1, -1)) : undefined
      return part ? partText(part) : decoded(piece)
    })
    .join('')

/**
 * A message in parts, as people wrote it: @names, #channels, the labels of links, & and <. Only an https address is a link, in
 * one of Slack's tokens or typed by itself; any other is text that still shows it. `names` are those known for Slack's user ids.
 */
export function slackParts(raw: string, names?: ReadonlyMap<string, string>): SlackPart[] {
  const parts: SlackPart[] = []
  const add = (part: SlackPart): void => {
    const last = parts.at(-1)
    if (part.kind === 'text' && last?.kind === 'text') last.text += part.text
    else if (part.text !== '') parts.push(part)
  }
  let at = 0
  for (const m of raw.matchAll(TOKEN)) {
    textParts(raw.slice(at, m.index)).forEach(add)
    const code = m[1] ?? m[2]
    add(code !== undefined ? { kind: 'code', text: codeText(code) } : (tokenPart(m[3]!, names) ?? { kind: 'text', text: decoded(m[0]) }))
    at = m.index + m[0].length
  }
  textParts(raw.slice(at)).forEach(add)
  return parts
}

/** `slackParts` to be read: with the look that Slack's signs give (slackSigns.ts), and with its pictures (slackEmoji.ts). To compare texts take the plain ones. */
export const slackWords = (raw: string): SlackPart[] => readSigns(slackParts(raw)).map((p) => (p.kind === 'text' ? { ...p, text: withEmoji(p.text) } : p))

/** One plain line, for titles and labels. */
export const slackPlain = (raw: string): string =>
  plainText(
    slackParts(raw)
      .map((p) => p.text)
      .join('')
  )

/** What the app shows of a Slack ticket: who wrote, where, and the message. */
export interface SlackPreview {
  /** Who wrote the message; absent when it is the user's own, or when nobody knows. */
  author?: string
  /** "#payments", or whose a direct message is. */
  where: string
  direct: boolean
  /** The message on one line, at most 300 characters. */
  text: string
  /** When the message was written, in milliseconds, or of one that does not say, when the app saved it. Absent for one from before that. */
  at?: number
}

const PREVIEW_CHARS = 300
const NO_TEXT = '(no text)'
/** Where a direct message is when nothing names the conversation. */
/** Where the label of a direct message names nobody. */
export const DIRECT_MESSAGE = 'Direct message'

/** What the description of a ticket is cut at. */
export const MAX_DESCRIPTION_CHARS = 4000
/** A saved text that was cut at `max` says so. Since `mcpTools.ts` cuts them, most do already. */
const marked = (text: string, max: number): string => (text.length < max || text.endsWith('…') ? text : `${text.trimEnd()}…`)
/** The text of a saved message. Where it was cut its description may go on, but also with another text. */
export const savedText = (m: SlackMessage): string => marked(m.text, MAX_MESSAGE_CHARS)

/** Something to be seen: not only spaces, characters that show nothing (soft hyphens, fillers, selectors) or empty braille cells. */
const VISIBLE = /[^\s\p{Default_Ignorable_Code_Point}\u2800]/u
const seen = (text: string): string => (VISIBLE.test(text) ? text : '')

interface Shown {
  /** As it was saved, with its markup. */
  raw: string
  author: string
  mine: boolean
  at?: number
  /** All there is to read, when it is not certain where `raw` begins. */
  all?: string
  /** The older texts that stand before it in the description. */
  before?: string
}

const AT_YOU = /^@you in #?/

/** A title as the app once saved it, "@you in #channel: message", without where it was. The label may hold a colon itself. */
function withoutPlace(title: string, channel: string): string {
  if (!AT_YOU.test(title)) return title
  const rest = title.replace(AT_YOU, '')
  const label = `${plainText(channel).replace(/^#/, '')}:`
  return rest.startsWith(label) ? rest.slice(label.length) : rest.replace(/^[^:]*:?/, '')
}

/** How many paragraphs from the end the newest text may begin, and how much of it a title that was cut must hold to say so. */
const MAX_PARAGRAPHS = 30
const SHORTEST_BEGINNING = 12

/**
 * The newest of the texts in a description, which empty lines keep apart, and who wrote it. A text may have empty lines too, but
 * the title is of the newest, "Author: text": where the rest of the description reads as the title does, that text begins.
 * Undefined when no place does.
 */
function newestText(title: string, description: string): Pick<Shown, 'raw' | 'author' | 'before'> | undefined {
  const starts = [0, ...[...description.matchAll(/\n{2,}/g)].map((m) => m.index + m[0].length)].slice(-MAX_PARAGRAPHS)
  const texts = starts.reverse().map((from) => ({ raw: description.slice(from), before: description.slice(0, from), plain: slackPlain(description.slice(from)) }))
  const cut = title.endsWith('...') ? title.slice(0, -3) : undefined
  // Without an author the title is the text alone. A name or a text may hold a colon too: the longest text goes first.
  for (const from of [0, ...[...title.matchAll(/: /g)].map((m) => m.index + 2)]) {
    const beginning = cut?.slice(from) ?? ''
    const found = texts.find(({ plain }) => plain === title.slice(from) || (beginning.length >= SHORTEST_BEGINNING && plain.startsWith(beginning)))
    if (found) return { raw: found.raw, before: found.before, author: from === 0 ? '' : title.slice(0, from - 2) }
  }
  return undefined
}

/** What a ticket has only in its description: one message, from before the app kept them, or texts that nothing says the time of. */
function describedMessage({ title, description: saved = '', slack }: Ticket): Shown {
  const description = marked(saved, MAX_DESCRIPTION_CHARS)
  const one = { author: slack?.author ?? '', mine: false }
  // Without a text the title is only the name.
  if (description.trim() === '') return { ...one, raw: title === one.author ? '' : withoutPlace(title, slack?.channel ?? '') }
  if (slack?.textAt === undefined || AT_YOU.test(title)) return { ...one, raw: description }
  // They were written before the app saved them, and nothing else says when.
  const texts = { mine: false, at: slack.textAt }
  const newest = newestText(title, description)
  // Not certain: the last paragraph is of the newest one, but nobody is named, and an opened ticket shows them all.
  return newest ? { ...texts, ...newest } : { ...texts, author: '', raw: description.split(/\n{2,}/).at(-1)!, all: description }
}

/**
 * The one message that is shown of a ticket: the latest ask that waits. When none does, `latestOfAll` takes the latest message,
 * the user's own too; else it is the latest ask though it is answered, and never a message of the user's. One of an app only where
 * nobody else wrote.
 */
function shownMessage(t: Ticket, latestOfAll: boolean): Shown {
  const { slack } = t
  if (!slack) return describedMessage(t)
  const messages = slack.messages ?? []
  const newest = (of: SlackMessage[]): SlackMessage | undefined => {
    const ts = latest(of)
    return of.find((m) => m.ts === ts)
  }
  const lastAsk = (): SlackMessage | undefined => {
    const ts = latestAsk(slack)
    return messages.find((m) => m.ts === ts) ?? newest(messages.filter((m) => !m.mine && !m.byApp)) ?? newest(messages.filter((m) => !m.mine))
  }
  // One that waits without an open ask among its messages has it in the description.
  const latestThere = (): SlackMessage | undefined => (latestOfAll ? (newest(messages.filter((x) => !x.byApp)) ?? newest(messages)) : lastAsk())
  const m = newest(openAsks(slack)) ?? (isWaiting({ slack, done: false }) ? undefined : (newest(openGroupAsks(slack)) ?? latestThere()))
  if (!m) return describedMessage(t)
  return { raw: savedText(m), author: m.author, mine: m.mine === true, at: slackTsToMs(m.ts) }
}

/** One of Slack's ids where a name may stand. */
const SLACK_ID = /^[CDGUW](?=[A-Z0-9]*\d)[A-Z0-9]{8,19}$/

/** What stands for the name of a group chat: the words of a check, or Slack's own list of who is in it. No channel can have a space in its name. */
const GROUP_CHAT = /^(?:group dm(?:$|\s)|mpdm-)/i

const channelName = (slack: SlackRef | undefined): string => seen(plainText(slack?.channel ?? '').replace(/^#/, ''))
/** Whether the name that is saved with it is one of a group chat of Slack: its id does not always say so. */
export const isGroupChat = (slack: SlackRef): boolean => GROUP_CHAT.test(channelName(slack))

function whereOf(slack: SlackRef | undefined, direct: boolean): string {
  const name = channelName(slack)
  if (direct) {
    // The label is a model's: "DM with Jane Doe" is Jane Doe, and "DM" is nobody.
    const person = name.replace(/^(?:dm|direct messages?)(?:$|\s*:\s*|\s+(?:with|from)\s+)/i, '')
    return person === '' || SLACK_ID.test(person) ? DIRECT_MESSAGE : person
  }
  const isTeams = slack !== undefined && appOf(slack) === 'teams'
  if (name === '') return isTeams ? 'Teams' : 'Slack'
  if (!isTeams && GROUP_CHAT.test(name)) return 'a group chat'
  // Only Slack writes a # before a channel, and a group chat of Teams is none.
  return isTeams || name.startsWith('@') ? name : `#${name}`
}

/** A name to show. "You" is the user, so someone called that has no name here: else their words would pass for the user's. */
export function nameOf(author: string): string {
  const name = seen(plainText(author))
  return asSeen(name).trim().toLowerCase() === 'you' ? '' : name
}

/** Whose a direct message is when its label does not say it: of who wrote last beside the user, else the author saved with it. */
function partnerOf({ messages = [], author }: SlackRef): string {
  const real = (name: string): string => (SLACK_ID.test(nameOf(name)) ? '' : nameOf(name))
  const theirs = messages.filter((m) => !m.mine && real(m.author) !== '')
  const last = theirs.find((m) => m.ts === latest(theirs))
  if (last) return real(last.author)
  return messages.some((m) => m.mine && real(m.author) === real(author)) ? '' : real(author)
}

/** The quote marks that begin a line. */
const QUOTE_MARKS = /^(?:[^\S\n]*>)+/gm

function previewOf(t: Ticket, m: Shown): SlackPreview {
  const author = m.mine ? '' : nameOf(m.author)
  const direct = t.slack !== undefined && isDirect(t.slack)
  const place = whereOf(t.slack, direct)
  // The user's own message names nobody, so the conversation has to.
  const where = t.slack && m.mine && place === DIRECT_MESSAGE ? partnerOf(t.slack) || place : place
  const lines = plainParagraphs(slackWords(m.raw).map((p) => p.text).join(''))
  const text = seen(plainText(lines.replace(QUOTE_MARKS, ''))) || NO_TEXT
  return {
    ...(author !== '' && { author }),
    where,
    direct,
    text: shorten(m.mine ? `You: ${text}` : text, PREVIEW_CHARS),
    ...(m.at !== undefined && { at: m.at })
  }
}

/**
 * What a row shows, as an inbox does: the latest ask that waits, else the latest message, with "You: " before the user's own.
 * Undefined for a ticket that is not from Slack. This and `slackAbout` are the only places that say who, where and what: both
 * are made when they are shown, and a ticket saved as "@you in #channel: ..." stays as it is.
 */
export const slackPreview = (t: Ticket): SlackPreview | undefined => (t.source === 'slack' ? previewOf(t, shownMessage(t, true)) : undefined)

/**
 * What a ticket is about, everywhere but in its row: the latest ask that waits, else the latest one, answered or not. A short
 * "on it" of the user's never becomes the name of the work.
 */
export const slackAbout = (t: Ticket): SlackPreview | undefined => (t.source === 'slack' ? previewOf(t, shownMessage(t, false)) : undefined)

/** The mark of a quoted line, as typed or as Slack escapes it. */
const LINE_MARK = /^\s*(?:>|&gt;) ?/

/** Without the marks when every line has one: then the whole message was quoted for us. On some lines they are a real quote. */
function unquoted(raw: string): string {
  let lines = raw.split('\n')
  const isEmpty = (line: string): boolean => line.trim() === ''
  while (!lines.every(isEmpty) && lines.every((line) => isEmpty(line) || LINE_MARK.test(line))) lines = lines.map((line) => line.replace(LINE_MARK, ''))
  return lines.join('\n').trim()
}

/**
 * A message to read as a whole, in parts, with its line breaks. The hidden characters and the marks of a quote go first: the
 * parts themselves are not trimmed, or the words around a link would stick to it.
 */
export function slackBody(raw: string): SlackPart[] {
  const parts = slackWords(unquoted(plainParagraphs(raw)))
  return seen(parts.map((p) => p.text).join('')) ? parts : [{ kind: 'text', text: NO_TEXT }]
}

/** The whole message that `slackAbout` is about. Text only: a link shows its address and is none. */
export function slackMessage(t: Ticket): string {
  const { raw, all = raw } = shownMessage(t, false)
  return slackBody(all).map(partText).join('').trim()
}

/** What a ticket has only in its description, the newest first: one message, or the texts that nothing says the time of. */
export function slackTexts(t: Ticket): Array<{ raw: string; author: string }> {
  const { raw, all = raw, author, before = '' } = describedMessage(t)
  const older = before.split(/\n{2,}/).filter((text) => text.trim() !== '').reverse()
  return [{ raw: all, author }, ...older.map((text) => ({ raw: text, author: '' }))]
}

/** "Jane Doe in #payments" or "Direct message from Jane Doe"; without an author "Message in #payments" or "Direct message with Jane Doe". */
export function slackSource({ author, where, direct }: SlackPreview): string {
  if (!direct) return `${author ?? 'Message'} in ${where}`
  if (author !== undefined) return `${DIRECT_MESSAGE} from ${author}`
  return where === DIRECT_MESSAGE ? where : `${DIRECT_MESSAGE} with ${where}`
}

/** One line for a ticket where its title would stand: "Jane Doe: can you look?" for one from Slack. */
export function ticketLabel(t: Ticket): string {
  const slack = slackAbout(t)
  if (!slack) return t.title
  return slack.author === undefined ? slack.text : `${slack.author}: ${slack.text}`
}
