// An invented Slack that answers in the forms of the real one, and a model that makes the calls of a courier's prompt and nothing more.
import { profileOf, searchPage, threadPage, type Sent } from './slackForms'

export interface Written extends Sent {
  mine?: boolean
  /** A search for the group finds it. */
  forGroup?: boolean
  /** "to:me" does not find it. */
  isOdd?: boolean
}
type Input = Record<string, unknown>
export interface Answer {
  text: string
  found: Written[]
  cursor?: string
}

const PAGE = 20
export const REPLIES_A_PAGE = 5
const cursorOf = (at: number): string => Buffer.from(`page:${at}`).toString('base64')
const startOf = (cursor: unknown): number => (typeof cursor === 'string' && cursor !== '' ? Number(Buffer.from(cursor, 'base64').toString().slice(5)) : 0)
const byTs = (a: Sent, b: Sent): number => (a.ts < b.ts ? -1 : 1)

export function search(all: readonly Written[], input: Input): Answer {
  const { keywords = [], filters = '', channel_types: types = '', after = '0', before, sort_dir: dir } = input as { keywords?: string[]; filters?: string; channel_types?: string; after?: string; before?: string; sort_dir?: string }
  const place = /in:<#(D\w+)>/.exec(filters)?.[1]
  const finds = (m: Written): boolean =>
    Math.floor(Number(m.ts)) >= Number(after) &&
    Math.floor(Number(m.ts)) <= Number(before ?? Infinity) &&
    (types !== 'im' || m.channelId.startsWith('D')) &&
    (!filters.includes('to:me') || (m.channelId.startsWith('D') && !m.mine && !m.isOdd)) &&
    (!filters.includes('from:me') || m.mine === true) &&
    (place === undefined || m.channelId === place) &&
    keywords.every((k) => (k.endsWith('*') ? new RegExp(`<(?:!subteam\\^|@)${k.slice(0, -1)}`).test(m.text) : k.startsWith('S') ? m.forGroup === true : m.text.includes(k.replace('>', '|')) || m.text.includes(k)))
  const hits = all.filter(finds).sort(byTs)
  if (dir !== 'asc') hits.reverse()
  const from = startOf(input.cursor)
  const page = hits.slice(from, from + PAGE)
  const cursor = from + PAGE < hits.length ? cursorOf(from + PAGE) : undefined
  // A search gives a mention without the name, and the tag of a group as if it were a person's (both looked at on 29 December 2026).
  return { text: searchPage(page.map((m) => ({ ...m, text: m.text.replace(/<(?:@|!subteam\^)(\w+)(?:\|[^>]*)?>/g, '<@$1>') })), cursor), found: page, ...(cursor !== undefined && { cursor }) }
}

export function thread(all: readonly Written[], input: Input): Answer | undefined {
  const parent = all.find((m) => m.channelId === input.channel_id && m.ts === input.message_ts)
  if (!parent) return undefined
  const replies = all.filter((m) => m.channelId === parent.channelId && m.threadTs === parent.ts && m !== parent).sort(byTs)
  const from = startOf(input.cursor)
  const page = replies.slice(from, from + REPLIES_A_PAGE)
  const cursor = from + REPLIES_A_PAGE < replies.length ? cursorOf(from + REPLIES_A_PAGE) : undefined
  return { text: threadPage(parent, page, replies.length, cursor), found: [parent, ...page], ...(cursor !== undefined && { cursor }) }
}

export interface Obeying {
  all: readonly Written[]
  /** What the app hears of a call, from the stream. True: it ends the run. */
  heard(kind: 'search' | 'thread' | 'profile', input: Input, text: string, error?: string): boolean
  /** The hits of a search whose head the app can read. Of an answer that came otherwise that may be some: each head stands for itself. */
  found?(hits: readonly Written[]): void
  /** The model leaves this call out. */
  forgets?(input: Input): boolean
  /** Who the user is, which the model has from the description of the search, and his profile says. */
  me?: string
  /** The tool for that is not there, or answers with this error. */
  profileError?: string
  /** Slack answers each read of a thread with it. */
  threadError?: string
  /** The answer comes in another way than Slack gave it. */
  spoils?(text: string): string
}

/** Whether an answer that was spoiled still has the head of this hit. One that was cut off is no JSON any more, and says nothing. */
function saysTs(text: string, ts: string): boolean {
  try {
    return (JSON.parse(text) as { results: string }).results.includes(`\nMessage_ts: ${ts}\n`)
  } catch {
    return false
  }
}

/** Does what such a prompt says, and stops when the app ends the run. */
export function obeyCourier(asked: string, o: Obeying): void {
  const prompt = o.me === undefined ? asked : asked.replaceAll('<@MY_USER_ID>', `<@${o.me}>`)
  const isAgain = prompt.includes('Make these calls, ')
  const [list, read] = [new Map<string, boolean>(), new Set<string>()]
  for (const [, id, now] of prompt.matchAll(/^([A-Z0-9]+\/\d{10}\.\d{6})( read now)?$/gm)) list.set(id!, now !== undefined)
  let isEnded = false
  /** Page after page. */
  const make = (kind: 'search' | 'thread', input: Input, most = Infinity): Written[] => {
    const got: Written[] = []
    for (let [asked, n]: [Input | undefined, number] = [input, 0]; asked && n < most && !isEnded; n++) {
      if (o.forgets?.(asked)) break
      const answer: Answer | undefined = kind === 'search' ? search(o.all, asked) : o.threadError === undefined ? thread(o.all, asked) : undefined
      got.push(...(answer?.found ?? []))
      const its = asked
      const text: string | undefined = answer && (o.spoils?.(answer.text) ?? answer.text)
      if (kind === 'search' && answer && text !== undefined) o.found?.(answer.found.filter((m) => text === answer.text || saysTs(text, m.ts)))
      isEnded = text !== undefined ? o.heard(kind, its, text) : o.heard(kind, its, o.threadError ?? 'thread_not_found', o.threadError ?? 'thread_not_found')
      asked = answer?.cursor === undefined ? undefined : { ...input, cursor: answer.cursor }
    }
    return got
  }
  if (/slack_read_user_profile/.test(prompt) && !o.forgets?.({})) isEnded = o.profileError === undefined ? o.heard('profile', {}, profileOf(o.me ?? '')) : o.heard('profile', {}, o.profileError, o.profileError)
  if (isAgain) {
    for (const [, tool, input] of prompt.matchAll(/^- (\w+) (\{.*\})$/gm)) if (tool !== 'slack_read_user_profile') make(tool === 'slack_read_thread' ? 'thread' : 'search', JSON.parse(input!) as Input)
    return
  }
  const threadOf = (m: Written): string => `${m.channelId}/${m.threadTs ?? m.ts}`
  for (const [, , json, most] of prompt.matchAll(/^([a-z])\) (\{.*\})(?: \(at most (\d+) pages\))?$/gm)) {
    const input = JSON.parse(json!) as Input & { filters?: string }
    const hits = make('search', input, most === undefined ? undefined : Number(most))
    for (const m of hits) {
      const isDirect = m.channelId.startsWith('D')
      if (input.filters === 'from:me') void (list.has(threadOf(m)) && read.add(threadOf(m)))
      else if (input.filters === 'to:me') void (m.threadTs !== undefined && read.add(threadOf(m)))
      else if (!isDirect && !/^S/.test(String((input.keywords as string[])[0]))) read.add(threadOf(m))
    }
  }
  const most = /at most (\d+) pages of each/.exec(prompt)?.[1]
  for (const [, json] of prompt.matchAll(/^- (\{.*\})$/gm)) make('search', JSON.parse(json!) as Input, Number(most))
  for (const id of /^Also the threads (.+), as channel id/m.exec(prompt)?.[1]?.split(', ') ?? []) read.add(id)
  for (const [id, isNow] of list) if (isNow) read.add(id)
  const spare = /^Only if none of these is there to read, the threads (.+) instead, as channel id/m.exec(prompt)?.[1]?.split(', ') ?? []
  if (read.size === 0) for (const id of spare) read.add(id)
  for (const id of read) if (!isEnded) make('thread', { channel_id: id.split('/')[0]!, message_ts: id.split('/')[1]! })
}
