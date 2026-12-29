// A check whose model only makes the calls (docs/architecture/watcher.md, "The courier"). It is told which ones, and the app reads the
// answers from the stream itself. This is all of it that needs no process: which calls a check needs, by the rules that stand in the
// prompt, whether each was made and followed to its last page, and the reports that come of the answers. So the random days of
// checkSimulation.test.ts run over the same code as a real check. Nothing here trusts the model: a call counts only when its input is,
// to the letter, the one that was asked for, and what is missing is named by ids, numbers and cursors alone.
import * as z from 'zod'
import { isGroupId, type SlackScope } from '@shared/settings'
import { CHANNEL_ID_PATTERN, isDirectMessage, MESSAGE_TS_PATTERN, messageLink } from '@shared/slackLink'
import { GROUP_ASK_MS } from '@shared/slackGroups'
import type { GroupTag } from '@shared/groupCandidates'
import { groupsIn, tagsGroup, tagsUser } from '@shared/slackTags'
import { MAX_MESSAGES } from '@shared/slackThread'
import type { SlackMessage } from '@shared/ticket'
import { isKnownThreadRead, isPublicSearch, serverOf } from '@shared/watcherTools'
import { whereOf } from '../search/slackHits'
import { selfIn } from '../slack/replyAnswer'
import type { InboxItemInput } from '../server/mcpTools'
import { entryOf, listed, LOOK_BACK_PAGES, ownUntil, searchAfter, toReadNow, type TrackedThread } from './checkPrompt'
import { CURSOR_PATTERN, FULL_PAGE, isUnreadable, readSearch, readThread, type FoundMessage, type SearchAnswer, type ThreadAnswer, type ThreadMessage } from './slackAnswers'
import { MAX_ASKED_EACH } from './slackSearches'

export interface CourierRequest {
  scope: Exclude<SlackScope, 'off'>
  now: number
  since: number | null
  until?: number
  /** As in the settings. Of these only the ids of groups are searched for. */
  teamHandles: string[]
  tracked: TrackedThread[]
  lookBack?: number
  answersAfter?: number
  /** Of the groups those that no check has looked for yet: their first search goes three days back, so that a group has its messages at once. */
  newGroups?: string[]
  /** Which groups are tagged at all, for the question which of them the user is in: once, and when he asks for it (slackGroupFinds.ts). */
  find?: FindRequest
  /** Threads in which only a group of the user's was tagged: read when the check finds no other thread to read, to see whether somebody has answered. */
  spare?: TrackedPlace[]
  /** One of Slack's own two searches. The reader of threads is of the same server. */
  searchTool: string
  /** What says who the user is, of the same server. */
  profileTool?: string
  /** It is to be asked in any case. Otherwise only when somebody else than the known one has written what "from:me" finds. */
  asksWho?: boolean
}

/** `isLook`: a search for each beginning of an id. `threads`: those of messages that the user has given a link to. */
export interface FindRequest {
  /** Those of ID_BEGINS that this check searches for; none when only threads are to be read. */
  begins: readonly string[]
  threads: TrackedPlace[]
}
type Input = Record<string, unknown>
export interface NeededCall {
  tool: string
  input: Input
}

/** What a check still needs. */
export interface CourierState {
  missing: NeededCall[]
  /** Worth waiting for in this run, but not worth another one: threads of `spare`, where the check has no other to read. */
  spare: NeededCall[]
  /** Everything is there but the user's answers after an older day. */
  isRead: boolean
  lacksAnswers: boolean
  /** An answer that is needed and cannot be read, in fixed words. */
  problem?: string
}

export interface SlackCourier {
  /** A call that was made and answered. `error`: Slack's own. One that was refused, or that nobody answered for, was not made. */
  answered(tool: string, input: unknown, texts: readonly string[], error?: string): void
  state(): CourierState
  /** Who the user is, as far as this check knows. */
  me(): string | undefined
  /** The same by Slack's own word alone: his profile, or who wrote what "from:me" finds. What was searched for proves nothing. */
  sure(): string | undefined
  /** The threads that Slack answered with an error twice. `isGivenUp`: it is gone or not for the user, or has held the window long enough. */
  notGiven(): Array<{ entry: string; error: string; isGivenUp: boolean }>
  /** Nothing is missing but what Slack itself answers with errors: no fault of the model's. */
  lacksOnlyErrors(): boolean
  /** The profile cannot be asked here. */
  cannotSayWho(): void
  /** It has said who the user is, or cannot be asked here: no need to ask again soon. */
  hasAskedWho(): boolean
  hasLookedBack(): boolean
  /** What it has found of `find`. `isWhole`: nothing of it is still to be asked for. Undefined when nobody asked for it. */
  tags(): { found: GroupTag[]; wrote: string[]; isWhole: boolean; hasErrors: boolean } | undefined
  /** The threads of `spare` that it has asked for, as nothing else was to be read. Each costs, whatever came of it. */
  spared(): string[]
  /** One for each thread and conversation, with the words as Slack has them. Only for a check that has read all. */
  reports(): InboxItemInput[]
}

/** One of the two of Slack's own connector. */
export const isOwnSearch = (tool: string): boolean => isPublicSearch(tool) || tool.endsWith('__slack_search_public_and_private')
/** Of another connector nobody knows what its search takes, and what it answers. */
export function threadToolFor(searchTool: string | undefined, allowed: readonly string[]): string | undefined {
  if (searchTool === undefined || !isOwnSearch(searchTool)) return undefined
  return allowed.find((t) => isKnownThreadRead(t) && serverOf(t) === serverOf(searchTool))
}

/** Every connector of Slack's own has it. It is called without an input alone (slackGuard.ts), so it is in no list of the user's. */
export const profileToolFor = (searchTool: string): string => `${serverOf(searchTool)}slack_read_user_profile`

export const ASKED_USER = /^<@([UW][A-Z0-9]{5,20})>$/

/** What a tool does by itself: an input that says so is the same as one that does not (the tools' descriptions, 29 Dec 2026). */
const BY_ITSELF: Input = { limit: String(FULL_PAGE), include_bots: 'false', only_my_channels: 'false', response_format: 'detailed', sort_dir: 'desc' }
const plain = (v: unknown): string => (Array.isArray(v) ? v.map(plain).filter(Boolean).join(' ') : v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v as string | number | boolean).trim().replace(/^"(.*)"$/, '$1'))
/** The same for two inputs that ask for the same. Any field that is not known makes it another one. */
const keyOf = (tool: string, input: Input): string =>
  `${tool} ${JSON.stringify(
    Object.entries(input)
      // How many come at once changes nothing of what the cursors lead to, and a page without one has to say that it is the last.
      .filter(([name, v]) => !(name === 'limit' && (isKnownThreadRead(tool) || typeof v === 'number')))
      .map(([name, v]) => [name, plain(v)] as const)
      .filter(([name, v]) => v !== '' && v !== BY_ITSELF[name])
      .sort(([a], [b]) => (a < b ? -1 : 1))
  )}`

type SlotName = 'mention' | 'direct' | 'own' | 'history' | `group ${string}` | `answers ${string}` | `find ${string}`
interface Slot {
  name: SlotName
  input: Input
  maxPages: number
}
/** What was read of one search or one thread, page after page. */
interface Walk<A> {
  pages: A[]
  /** The input of the first page that is not there. */
  missing?: Input
  problem?: string
}

/** Stands for the user's own id while the app does not know it: Slack's search has it in its description. */
export const MY_ID = 'MY_USER_ID'

const LOOK_BACK_DAYS = 30
const LOOK_PAGES = 2
/** What the ids of groups begin with. The search takes a `*` behind three characters, and finds next to nothing behind two (tried on 29 December 2026). */
export const ID_BEGINS: readonly string[] = ['S0A', 'S0B', 'S09', 'S08', 'S0C', 'S07', 'S06']
/** The searches for the groups that are tagged at all. They are none that a check needs: without them it has read Slack all the same. */
export const findSlots = ({ find, now }: Pick<CourierRequest, 'find' | 'now'>): Slot[] =>
  (find?.begins ?? []).map((begin) => ({ name: `find ${begin}`, input: { keywords: [`${begin}*`], after: String(Math.floor(now / 1000) - LOOK_BACK_DAYS * 86_400), content_types: 'messages', include_context: false, sort: 'timestamp' }, maxPages: LOOK_PAGES }))

/** The searches of a check, by the user's id. */
export function slotsOf(o: CourierRequest, me: string | undefined): Slot[] {
  const seconds = (ms: number): string => String(Math.ceil(ms / 1000))
  const base = { content_types: 'messages', include_context: false, sort: 'timestamp' }
  const window = { after: String(searchAfter(o.now, o.since)), ...(o.until !== undefined && { before: seconds(o.until) }) }
  const own = o.until === undefined ? o.now : ownUntil(o.now, o.until)
  const all = Infinity
  const forGroup = (id: string): Input => ({ ...window, ...(o.newGroups?.includes(id) && { after: String(Math.min(Number(window.after), Math.floor((o.now - GROUP_ASK_MS) / 1000))) }) })
  return [
    { name: 'mention', input: { keywords: [`<@${me ?? MY_ID}>`], ...window, ...base }, maxPages: all },
    ...o.teamHandles.filter(isGroupId).map((id): Slot => ({ name: `group ${id}`, input: { keywords: [id], ...forGroup(id), ...base }, maxPages: all })),
    ...(o.scope === 'public' ? [] : [{ name: 'direct', input: { filters: 'to:me', channel_types: 'im', ...window, ...base }, maxPages: all } as const]),
    { name: 'own', input: { filters: 'from:me', after: window.after, ...(own < o.now && { before: seconds(own) }), ...base }, maxPages: all },
    ...(o.lookBack === undefined ? [] : [{ name: 'history', input: { filters: 'from:me', channel_types: 'im', after: String(o.lookBack), ...base }, maxPages: LOOK_BACK_PAGES } as const])
  ]
}

const inThreadOf = (m: Pick<FoundMessage, 'channelId' | 'ts' | 'threadTs'>): TrackedPlace => ({ channelId: m.channelId, threadTs: m.threadTs ?? m.ts })
export type TrackedPlace = Pick<TrackedThread, 'channelId' | 'threadTs'>
const byTime = (a: { ts: string }, b: { ts: string }): number => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : 0)

/** From so many signs on a hit counts as one that Slack may have cut. Nobody has seen a cut one yet. */
const MAY_BE_CUT = 200
/** The most that a report may have (mcpTools.ts). */
const MAX_REPORTED = 200
/** Of a very long thread the first message, the user's latest, the latest that mentions the user, that with a tag of a group, and the latest of the rest. */
function shortened(all: SlackMessage[], isTagged: (m: SlackMessage) => boolean): SlackMessage[] {
  const kept = new Set([all[0], all.findLast((m) => m.mine), all.findLast((m) => m.mentionsMe), all.findLast(isTagged), ...all.toReversed()].filter((m) => m !== undefined).slice(0, MAX_REPORTED))
  return all.length <= MAX_REPORTED ? all : all.filter((m) => kept.has(m))
}

/** Slack's words for a thread that no later check gets either. Whatever else it says, such as "ratelimited", may be over soon. */
const IS_GONE = /\b(?:thread|channel|message|conversation)s?[ _]not[ _]found\b|\bnot[ _](?:in[ _]channel|allowed|permitted|authorized)\b|\b(?:access|permission)[ _]denied\b|\b(?:no|without)[ _](?:access|permission)\b|\bmissing[ _]scope\b/i

/** `user`: who the user is, as far as earlier checks have found it out. `mayLack`: the threads (entryOf) that have held the window for two checks. */
export function createSlackCourier(o: CourierRequest & { threadTool: string; user?: string; mayLack?: ReadonlySet<string> }): SlackCourier {
  const searches = new Map<string, SearchAnswer>()
  const threads = new Map<string, ThreadAnswer>()
  /** By the key of a call: why its answer cannot be read, and how often Slack has answered with an error. */
  const unread = new Map<string, string>()
  const failed = new Map<string, { times: number; error: string }>()
  /** Whom the searches for mentions looked for. */
  const askedFor = new Set<string>()
  /** Who the user is, by his profile. `isAskable`: false after an error, too. */
  const profile: { user?: string; isAskable: boolean; isThere: boolean } = { isAskable: o.profileTool !== undefined, isThere: true }
  const list = listed(o.scope === 'public' ? o.tracked.filter((t) => t.channelId.startsWith('C')) : o.tracked)
  const isConversation = (t: TrackedThread): boolean => isDirectMessage(t.channelId) && !t.inThread
  const readNow = new Set(toReadNow(o.tracked).map(entryOf))
  const groups = o.teamHandles.filter(isGroupId)

  function walk<A extends { cursor?: string }>(tool: string, answers: ReadonlyMap<string, A>, { input, maxPages }: Pick<Slot, 'input' | 'maxPages'>): Walk<A> {
    const [pages, seen]: [A[], Set<string>] = [[], new Set()]
    for (let asked = input; pages.length < maxPages; ) {
      const key = keyOf(tool, asked)
      const answer = answers.get(key)
      if (!answer) return { pages, missing: asked, ...(unread.has(key) && { problem: unread.get(key)! }) }
      pages.push(answer)
      if (answer.cursor === undefined) break
      if (seen.has(answer.cursor)) return { pages, problem: 'a page that leads back to itself' }
      seen.add(answer.cursor)
      asked = { ...input, cursor: answer.cursor }
    }
    return { pages }
  }
  const searched = (slot: Slot): Walk<SearchAnswer> => walk(o.searchTool, searches, slot)
  const messagesIn = (slot: Slot): FoundMessage[] => searched(slot).pages.flatMap((p) => p.messages)
  const slotsNow = (): Slot[] => slotsOf(o, me())
  const foundBy = (...names: SlotName[]): FoundMessage[] => slotsNow().filter((s) => names.includes(s.name)).flatMap(messagesIn)

  /** Slack's own word: who wrote what "from:me" finds. Undefined for nobody, or for more than one. */
  function writer(): string | undefined | 'several' {
    const own = slotsOf(o, undefined).filter((s) => s.name === 'own' || s.name === 'history').flatMap(messagesIn)
    const ids = new Set(own.map((m) => m.id))
    return ids.size > 1 ? 'several' : [...ids][0]
  }
  const oneWriter = (): string | undefined => {
    const id = writer()
    return id === 'several' ? undefined : id
  }
  /** The user may have connected Slack as somebody else since the last check. */
  function me(): string | undefined {
    const id = profile.user ?? oneWriter() ?? o.user
    if (id !== undefined) return id
    // As before: the one that the model has looked for, by the tool's own description.
    return askedFor.size === 1 ? [...askedFor][0] : undefined
  }

  function lacksWho(): boolean {
    const id = oneWriter()
    return profile.isAskable && profile.user === undefined && (o.asksWho === true || (o.user !== undefined && id !== undefined && id !== o.user))
  }

  /**
   * What the searches for the groups found: they also bring what only looks similar. Of these no thread is read by a check that has
   * others to read (`spare`), as a group costs its search and little more. So it is often not known who has answered there.
   */
  const isTagged = (m: { text: string }): boolean => groups.some((id) => tagsGroup(m.text, id))
  const toGroups = (): FoundMessage[] => groups.flatMap((id) => foundBy(`group ${id}`).filter((m) => tagsGroup(m.text, id)))
  const own = (): FoundMessage[] => foundBy('own', 'history')

  /**
   * A hit of the search for a group without its tag. A short one is there whole, and only looks similar. Of a long one Slack may have cut
   * the tag off: where its thread is read that says it, and otherwise the message is reported as one that tags the group. Rather one too
   * many than one lost.
   */
  const perhapsCut = (): Array<FoundMessage & { tag: string }> =>
    groups.flatMap((id) => foundBy(`group ${id}`).filter((m) => m.text.length >= MAY_BE_CUT && m.id !== me() && !isDirectMessage(m.channelId) && !tagsGroup(m.text, id)).map((m) => ({ ...m, tag: `<!subteam^${id}>` })))

  /** The threads to read, each once. */
  function toRead(): TrackedPlace[] {
    const mine = new Set(own().map((m) => entryOf(inThreadOf(m))))
    const all = [
      ...foundBy('mention').filter((m) => !isDirectMessage(m.channelId)).map(inThreadOf),
      ...foundBy('direct').filter((m) => m.threadTs !== undefined).map(inThreadOf),
      ...list.filter((t) => !isConversation(t) && (readNow.has(entryOf(t)) || mine.has(entryOf(t))))
    ]
    return [...new Map(all.map((t) => [entryOf(t), t])).values()]
  }
  const threadInput = (t: TrackedPlace): Input => ({ channel_id: t.channelId, message_ts: t.threadTs })
  interface ReadThread extends Walk<ThreadAnswer> {
    messages: ThreadMessage[]
    /** Slack's error, twice. */
    error?: string
  }
  function threadOf(t: TrackedPlace): ReadThread {
    const read = walk(o.threadTool, threads, { input: threadInput(t), maxPages: Infinity })
    const parent = read.pages.find((p) => p.parent)?.parent
    const replies = [...new Map(read.pages.flatMap((p) => p.replies).map((m) => [m.ts, m])).values()]
    const messages = [...(parent ? [parent] : []), ...replies].sort(byTime)
    if (read.missing !== undefined) {
      const { times = 0, error = '' } = failed.get(keyOf(o.threadTool, read.missing)) ?? {}
      if (times < 2) return { ...read, messages }
      // A thread that is gone must not hold up all that is new, and one that Slack does not give for now only for a while. What the
      // searches found of it counts then.
      return IS_GONE.test(error) || o.mayLack?.has(entryOf(t)) ? { pages: read.pages, messages, error } : { ...read, messages, error }
    }
    const isWhole = parent !== undefined && replies.length >= (read.pages.at(-1)?.total ?? 0)
    return { ...read, messages, ...(!isWhole && read.problem === undefined && { problem: 'a thread without all of its replies' }) }
  }

  /** The conversations of direct messages to report. */
  function conversations(): string[] {
    const written = new Set(own().map((m) => m.channelId))
    return [...new Set([
      ...foundBy('direct').map((m) => m.channelId),
      // "to:me" does not find each of them, such as one in a conversation of several.
      ...[...foundBy('mention'), ...toGroups()].filter((m) => m.id !== me()).map((m) => m.channelId),
      ...list.filter((t) => isConversation(t) && written.has(t.channelId)).map((t) => t.channelId),
      ...toRead().map((t) => t.channelId)
    ])].filter(isDirectMessage)
  }
  /** The searches for what the user wrote after an older day: one for each conversation, or one for all of many. */
  function answerSlots(): Slot[] {
    if (o.answersAfter === undefined || o.scope === 'public') return []
    const base = { channel_types: 'im', after: String(o.answersAfter), content_types: 'messages', include_context: false, sort: 'timestamp' }
    const places = conversations()
    if (places.length > MAX_ASKED_EACH) return [{ name: 'answers all', input: { filters: 'from:me', ...base }, maxPages: LOOK_BACK_PAGES }]
    return places.map((id) => ({ name: `answers ${id}`, input: { filters: `from:me in:<#${id}>`, ...base, sort_dir: 'asc' }, maxPages: 1 }))
  }

  /** An answer that Slack does not give, or that nobody can read, is not asked for again. */
  const isToCome = (tool: string, w: Walk<unknown>): boolean => w.missing !== undefined && w.problem === undefined && !failed.has(keyOf(tool, w.missing))
  const findThreads = (): TrackedPlace[] => o.find?.threads ?? []
  function toFind(): NeededCall[] {
    const [slots, linked] = [findSlots(o).map(searched), findThreads().map((t) => walk(o.threadTool, threads, { input: threadInput(t), maxPages: Infinity }))]
    return [...slots.filter((w) => isToCome(o.searchTool, w)).map((w) => ({ tool: o.searchTool, input: w.missing! })), ...linked.filter((w) => isToCome(o.threadTool, w)).map((w) => ({ tool: o.threadTool, input: w.missing! }))]
  }

  /** What is still to come of `spare`: nothing while anything that the check needs is missing, or if it has other threads to read. */
  const isQuiet = (): boolean => (o.spare?.length ?? 0) > 0 && !lacksWho() && slotsNow().every((s) => searched(s).missing === undefined) && toRead().length === 0
  const spareWalks = (): Array<{ t: TrackedPlace; w: Walk<ThreadAnswer> }> => (o.spare ?? []).map((t) => ({ t, w: walk(o.threadTool, threads, { input: threadInput(t), maxPages: Infinity }) }))

  const linkFor = (all: readonly FoundMessage[], channelId: string, m: SlackMessage): string | undefined => {
    const known = all.find((x) => x.channelId === channelId && x.ts === m.ts) ?? all.find((x) => x.channelId === channelId)
    return known && (known.ts === m.ts ? known.url : messageLink(known.url, m.ts, m.threadTs))
  }

  return {
    answered(tool, raw, texts, error) {
      const input = z.record(z.string(), z.unknown()).safeParse(raw).data
      if (input && tool === o.profileTool && keyOf(tool, input) === keyOf(tool, {})) {
        const id = error === undefined ? selfIn(texts.map((text) => ({ type: 'text', text }))) : undefined
        if (id === undefined) profile.isAskable = false
        else profile.user = id
        return
      }
      if (!input || (tool !== o.searchTool && tool !== o.threadTool)) return
      const key = keyOf(tool, input)
      if (tool === o.searchTool && error === undefined) for (const word of [input.keywords].flat()) if (ASKED_USER.test(plain(word))) askedFor.add(ASKED_USER.exec(plain(word))![1]!)
      if (error !== undefined) return void failed.set(key, { times: (failed.get(key)?.times ?? 0) + 1, error })
      const read = tool === o.searchTool ? readSearch(texts, typeof input.limit === 'number' ? input.limit : undefined) : readThread(texts, { channelId: plain(input.channel_id), threadTs: plain(input.message_ts) })
      if (isUnreadable(read)) return void unread.set(key, `${tool === o.searchTool ? 'a search' : 'a thread'}: ${read.why}`)
      if ('replies' in read) threads.set(key, read)
      else searches.set(key, read)
    },

    me,

    sure() {
      const [said, wrote] = [profile.user, writer()]
      return wrote === 'several' || (said !== undefined && wrote !== undefined && said !== wrote) ? undefined : (said ?? wrote)
    },

    notGiven: () => toRead().flatMap((t) => {
      const { error, missing } = threadOf(t)
      return error === undefined ? [] : [{ entry: entryOf(t), error, isGivenUp: missing === undefined }]
    }),

    lacksOnlyErrors() {
      const { missing, problem } = this.state()
      return problem === undefined && missing.length > 0 && missing.every((c) => failed.has(keyOf(c.tool, c.input)))
    },

    cannotSayWho() {
      profile.isAskable = profile.isThere = false
    },

    hasAskedWho: () => profile.user !== undefined || !profile.isThere,

    state() {
      const who = writer()
      const [id, slots] = [me(), slotsNow()]
      const found = slots.map((s) => ({ s, w: searched(s) }))
      const [read, later] = [toRead().map(threadOf), answerSlots().map(searched)]
      const isOther = who !== undefined && who !== id
      const problem = isOther ? 'who the user is' : [...found.map(({ w }) => w), ...read, ...later].find((w) => w.problem !== undefined)?.problem
      const needed = (tool: string, ws: Walk<unknown>[]): NeededCall[] => ws.flatMap((w) => (w.missing === undefined ? [] : [{ tool, input: w.missing }]))
      const whoIs: NeededCall[] = lacksWho() ? [{ tool: o.profileTool!, input: {} }] : []
      const [first, answers] = [[...whoIs, ...needed(o.searchTool, found.map(({ w }) => w)), ...needed(o.threadTool, read)], needed(o.searchTool, later)]
      return { missing: [...first, ...answers, ...toFind()], spare: isQuiet() ? spareWalks().filter(({ w }) => isToCome(o.threadTool, w)).map(({ w }) => ({ tool: o.threadTool, input: w.missing! })) : [], isRead: id !== undefined && problem === undefined && first.length === 0, lacksAnswers: answers.length > 0, ...(problem !== undefined && { problem }) }
    },

    hasLookedBack() {
      const slot = slotsNow().find((s) => s.name === 'history')
      return slot !== undefined && searched(slot).missing === undefined && searched(slot).problem === undefined
    },

    spared: () => (isQuiet() ? (o.spare ?? []).map(entryOf) : []),

    tags() {
      if (!o.find) return undefined
      const id = me()
      const tagIn = (channelId: string, place: string, root: string, m: ThreadMessage): GroupTag[] =>
        groupsIn(m.text).map((group) => ({ id: group, channelId, threadTs: root, ts: m.ts, place: place.replace(/^#/, ''), author: m.name, text: m.text, ...(m.id === id && { mine: true as const }) }))
      const hits = findSlots(o).flatMap(messagesIn).filter((m) => !m.isMarked && !isDirectMessage(m.channelId))
      const linked = findThreads().flatMap((t) => {
        const read = threadOf(t)
        return read.messages.flatMap((m) => tagIn(t.channelId, read.pages[0]?.place ?? '', t.threadTs, m))
      })
      const all = [...hits.flatMap((m) => tagIn(m.channelId, m.place, m.threadTs ?? m.ts, m)), ...linked]
      return { found: [...new Map(all.map((t) => [`${t.id}/${t.channelId}/${t.ts}`, t])).values()], wrote: [...new Set(own().filter((m) => !isDirectMessage(m.channelId)).map((m) => entryOf(inThreadOf(m))))], isWhole: toFind().length === 0, hasErrors: findSlots(o).map(searched).some((w) => w.problem !== undefined || (w.missing !== undefined && failed.has(keyOf(o.searchTool, w.missing)))) }
    },

    reports() {
      const id = me()
      if (id === undefined) return []
      const all = [...new Map([...slotsNow(), ...answerSlots()].flatMap(messagesIn).map((m) => [`${m.channelId}/${m.ts}`, m])).values()]
      const messageOf = (m: ThreadMessage, root: string | undefined): SlackMessage => ({
        ts: m.ts,
        author: m.name,
        text: m.text,
        ...(m.id === id ? { mine: true } : tagsUser(m.text, id) && { mentionsMe: true }),
        ...(root !== undefined && root !== m.ts && { threadTs: root })
      })
      const needed = toRead()
      const spare = spareWalks().filter(({ t, w }) => w.missing === undefined && w.problem === undefined && !needed.some((x) => entryOf(x) === entryOf(t))).map(({ t }) => t)
      const read = [...needed, ...spare].map((t) => ({ t, messages: threadOf(t).messages.map((m) => messageOf(m, t.threadTs)) }))
      /** The first of two is kept: that of the thread. */
      const once = (messages: SlackMessage[]): SlackMessage[] => [...new Map(messages.toReversed().map((m) => [m.ts, m])).values()].sort(byTime)
      const report = (channelId: string, messages: SlackMessage[], about: SlackMessage | undefined, entry: string, called = ''): InboxItemInput[] => {
        const its = about ?? messages.at(-1)
        if (!its) return []
        const place = all.findLast((m) => m.channelId === channelId && (m.id !== id || !isDirectMessage(channelId)))
        // Nobody has found a message of somebody else there: it is a place that a ticket has, whose name stays.
        const channel = place === undefined ? called : whereOf(place, id).replace(/^#/, '')
        return [{ channel, author: its.author, permalink: linkFor(all, channelId, its) ?? entry, threadTs: '', text: its.text, messages }]
      }
      /** The latest that is for the user, or else for a group of his. */
      const aboutIn = (its: SlackMessage[]): SlackMessage | undefined => its.findLast((m) => m.mentionsMe) ?? its.findLast((m) => !m.mine && isTagged(m))
      const inChannels = read.filter(({ t }) => !isDirectMessage(t.channelId)).flatMap(({ t, messages }) => {
        const its = once([...messages, ...all.filter((m) => entryOf(inThreadOf(m)) === entryOf(t)).map((m) => messageOf(m, m.threadTs))])
        return report(t.channelId, shortened(its, isTagged), aboutIn(its), entryOf(t), threadOf(t).pages[0]?.place.replace(/^#/, ''))
      })
      // Of a thread that only a group was tagged in: what the searches have found there, the user's own words too.
      const isRead = new Set(read.map(({ t }) => entryOf(t)))
      const places = [...new Map(toGroups().filter((m) => !isDirectMessage(m.channelId)).map((m) => [entryOf(inThreadOf(m)), inThreadOf(m)])).values()].filter((t) => !isRead.has(entryOf(t)))
      const forGroups = places.flatMap((t) => {
        const its = once(all.filter((m) => entryOf(inThreadOf(m)) === entryOf(t)).map((m) => messageOf(m, m.threadTs)))
        return report(t.channelId, shortened(its, isTagged), aboutIn(its), entryOf(t))
      })
      const direct = conversations().flatMap((channelId) => {
        const threadsHere = read.filter(({ t }) => t.channelId === channelId)
        const its = once([...threadsHere.flatMap(({ messages }) => messages), ...all.filter((m) => m.channelId === channelId).map((m) => messageOf(m, m.threadTs))])
        // Nothing is left out: a long conversation goes into several reports.
        const parts = Array.from({ length: Math.ceil(its.length / MAX_MESSAGES) }, (_, i) => its.slice(i * MAX_MESSAGES, (i + 1) * MAX_MESSAGES))
        return parts.flatMap((part) => report(channelId, part, part.findLast((m) => !m.mine), threadsHere[0] ? entryOf(threadsHere[0].t) : ''))
      })
      const readThreads = new Set(read.map(({ t }) => entryOf(t)))
      const cutOff = perhapsCut().filter((m) => !readThreads.has(entryOf(inThreadOf(m)))).flatMap((m) => {
        const its: SlackMessage = { ...messageOf(m, m.threadTs), text: `${m.text}… ${m.tag}` }
        return report(m.channelId, [its], its, entryOf(inThreadOf(m)))
      })
      return [...inChannels, ...forGroups, ...cutOff, ...direct]
    }
  }
}

/** A value that may stand in a prompt: an id, a number, a cursor, or words of the app's own. */
const SAFE = [CHANNEL_ID_PATTERN, MESSAGE_TS_PATTERN, CURSOR_PATTERN, ASKED_USER, new RegExp(`^<@${MY_ID}>$`), /^S0[0-9A-Z]\*$/, /^(?:to:me|from:me(?: in:<#D[A-Z0-9]{2,20}>)?)$/]
const isSafe = (v: unknown): boolean => typeof v === 'boolean' || typeof v === 'number' || (Array.isArray(v) ? v.every(isSafe) : typeof v === 'string' && SAFE.some((p) => p.test(v)))
export const isSafeCall = ({ input }: NeededCall): boolean => Object.values(input).every(isSafe)
