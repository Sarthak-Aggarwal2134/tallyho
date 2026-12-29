// What a search of Slack's connector has found, read from the tool's own answer and never from what a model says about it. Its form was
// looked at with the real connector on 23 December (docs/architecture/watcher.md, Traps): each hit has a head that Slack writes, and
// each line of the message below it begins with `>`. So nothing that somebody wrote can look like a head.
import * as z from 'zod'
import type { OutsideHit } from '@shared/outsideSearch'
import { plainText, stripHidden } from '@shared/sanitize'
import { isDirectMessage, parseSlackLink, slackTsToMs } from '@shared/slackLink'
import { speaksOfError } from './answers'

const answer = z.object({ results: z.string() })
export const HEAD = /^### Result (\d+) of (\d+)\s*$/
const PLACE = /^Channel: (.+) \(ID: ([A-Z0-9]{2,20})\)\s*$/
const FIELD = /^(From|Participants|Message_ts|Permalink): (.*)$/
/** After the id of an app Slack writes `[BOT]` (seen on 28 Dec 2026). A name can hold that too, or an id, but never at the end of the line. */
const PERSON = /^(.*?)(?:\s*<[^<>]*>)?\s*\(ID: ([A-Z0-9]+)\)(\s+\[BOT\])?\s*$/
const PEOPLE = /([^,()]+?)\s*(?:<[^<>]*>)?\s*\(ID: ([UW][A-Z0-9]+)\)/g
/** What Slack's connector says without a hit, below a head with the query (seen on 25 Dec 2026). */
const NONE = /^(?:# Search Results for:[^\n]*\s+)?No results found\.$/
/** All that an answer without a hit may say: nothing, or that sentence. Anything else can be an error, or hits in a form that is not known here. */
export const isNone = (said: string): boolean => said.trim() === '' || NONE.test(said.trim())

export type FoundHit = Omit<OutsideHit, 'id'>

/** The text of an answer; undefined for one that is none, such as the note that it was left in a file. */
function resultsIn(text: string): string | undefined {
  try {
    return answer.safeParse(JSON.parse(text)).data?.results
  } catch {
    // Not wrapped: then only a head says that it is one, or that sentence.
    return text.split('\n').some((line) => HEAD.test(line)) || (text.trim() !== '' && isNone(text)) ? text : undefined
  }
}

export interface Head {
  channelId: string
  place: string
  /** Of the message, as `Message_ts` and its link both have it. */
  ts: string
  at: number
  url: string
  link: NonNullable<ReturnType<typeof parseSlackLink>>
  fields: Map<string, string>
  /** Who wrote it. Without an id nobody knows whose the name is. */
  name: string
  id?: string
  isBot: boolean
  text: string
  /** The line above the words of the message was there: all before it is Slack's own. */
  isWhole: boolean
  /** The lines below its words. */
  below: readonly string[]
}

/** What Slack says of one hit, from the lines below `### Result 1 of 2`. Undefined when it does not say which message it is. */
export function headOf(lines: readonly string[]): Head | undefined {
  // Right below the head, and nowhere else.
  const [, place = '', channelId = ''] = PLACE.exec(lines[0] ?? '') ?? []
  const textAt = lines.findIndex((l) => /^Text:\s*$/.test(l))
  const fields = new Map(lines.slice(0, textAt < 0 ? undefined : textAt).flatMap((l) => (FIELD.exec(l) ? [[FIELD.exec(l)![1]!, FIELD.exec(l)![2]!.trim()] as const] : [])))
  const ts = fields.get('Message_ts') ?? ''
  const at = slackTsToMs(ts)
  const url = /https:\/\/[^\s)>\]]+/.exec(fields.get('Permalink') ?? '')?.[0] ?? ''
  const link = parseSlackLink(url)
  if (at === undefined || !link || link.channelId !== channelId || link.messageTs !== ts) return undefined
  const from = fields.get('From') ?? ''
  const [, name = from, id, bot] = PERSON.exec(from) ?? []
  const said: string[] = []
  for (const line of textAt < 0 ? [] : lines.slice(textAt + 1)) {
    if (!line.startsWith('>')) break
    said.push(line.replace(/^> ?/, ''))
  }
  return { channelId, place, ts, at, url, link, fields, name: plainText(name), ...(id !== undefined && { id }), isBot: bot !== undefined, text: stripHidden(said.join('\n')), isWhole: textAt >= 0, below: textAt < 0 ? [] : lines.slice(textAt + 1 + said.length) }
}

/** The lines of each hit, below its head. */
export function hitsOf(results: string): string[][] {
  const lines = results.split('\n')
  const heads = lines.flatMap((l, i) => (HEAD.test(l) ? [i] : []))
  return heads.map((at, n) => lines.slice(at + 1, heads[n + 1]))
}

/** One message that a search found, and who wrote it. */
export interface FoundAuthor {
  channelId: string
  ts: string
  name: string
  id: string
  /** Slack calls who wrote it an app. */
  isMarked: boolean
  text: string
  /** `#payments`, or `DM`. */
  where: string
  url: string
  threadTs?: string
}

/** Who wrote what a search has found, as far as Slack says it beyond doubt. */
export const authorsIn = (texts: readonly string[]): FoundAuthor[] =>
  texts
    .flatMap((text) => hitsOf(resultsIn(text) ?? ''))
    .map(headOf)
    .flatMap((h) => (h?.id === undefined || !h.isWhole ? [] : [{ channelId: h.channelId, ts: h.ts, name: h.name, id: h.id, isMarked: h.isBot, text: h.text, where: plainText(h.place), url: h.url, ...(h.link.threadTs !== undefined && { threadTs: h.link.threadTs }) }]))

/** What the place is called: a direct message by who else is in it. `me`: the user's own id. */
export function whereOf({ channelId, place, fields, id, name }: Pick<Head, 'channelId' | 'place' | 'fields' | 'id' | 'name'>, me: string | undefined): string {
  if (!isDirectMessage(channelId)) return plainText(place)
  const others = [...(fields.get('Participants') ?? '').matchAll(PEOPLE)].filter((m) => m[2] !== me).map((m) => plainText(m[1]!))
  return others.join(', ') || (me !== undefined && id === me ? '' : name) || 'Direct message'
}

/** One hit. `me`: the user's own id, if a check has found it out. Undefined when it does not say which message it is. */
function hitIn(lines: readonly string[], me: string | undefined): FoundHit | undefined {
  const head = headOf(lines)
  if (!head) return undefined
  const { channelId, ts, at, url, link, id, name: who, text } = head
  const isMine = me !== undefined && id === me

  return {
    source: 'slack',
    ...(who !== '' && { who }),
    ...(isMine && { mine: true as const }),
    ...(head.isBot && !isMine && { byApp: true as const }),
    ...((isMine || me === undefined) && { noTicket: isMine ? ('mine' as const) : ('who' as const) }),
    where: whereOf(head, me),
    at,
    text,
    url,
    slack: { channelId, ts, ...(link.threadTs !== undefined && { threadTs: link.threadTs }) }
  }
}

/** The hits of an answer, the newest first. Undefined when it cannot be read: that is not the same as nothing found. */
export function slackHitsIn(texts: readonly string[], me: string | undefined): { hits: FoundHit[]; unread: number } | undefined {
  const answers = texts.map(resultsIn).filter((r) => r !== undefined)
  if (answers.length === 0) return undefined
  const found = answers.flatMap(hitsOf).map((lines) => hitIn(lines, me))
  const hits = found.filter((h) => h !== undefined)
  if (hits.length === 0 && (!answers.every(isNone) || speaksOfError(texts))) return undefined
  return { hits: hits.sort((a, b) => (b.at ?? 0) - (a.at ?? 0)), unread: found.length - hits.length }
}
