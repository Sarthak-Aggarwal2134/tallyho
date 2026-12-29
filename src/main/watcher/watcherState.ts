// What the watcher remembers across restarts, in <appData>/watcher-state.json: the tools that Claude Code showed, who the user is
// in Slack, whether the user's own older direct messages were looked for, when the last check began, and the older days that wait
// for the user. Nothing here is needed: without the file a check loads every tool, learns the id from its own search, looks for
// those messages once more, takes its start from the log, and offers no older days.
import { readFile } from 'node:fs/promises'
import * as z from 'zod'
import type { Connector } from '@shared/watcherTools'
import { SLACK_SCOPES, WATCHER_TOOL_PATTERN, type SlackScope } from '@shared/settings'
import type { KnownSelf, SeenReplyTools } from '../slack/replyCall'
import { writeAtomic } from '../store/files'
import { DAY_MS } from './checkPrompt'
import type { KeptOlder } from './olderDays'
import type { KeptAuthors } from './slackApps'
import { NO_TROUBLE } from './windows'

export const MAX_KEPT_TOOLS = 1000
export const MAX_KEPT_PEOPLE = 500
export const MAX_KEPT_MARKED = 500
export const MAX_KEPT_CHANNELS = 1000
const MAX_NAME_CHARS = 200

/** Only what can be the name of an MCP tool: it goes onto a command line. */
export const isToolName = (name: string): boolean => name.length <= MAX_NAME_CHARS && WATCHER_TOOL_PATTERN.test(name)

/** `why`: in fixed words. `versions`: of the app and of Claude Code at that time. `at`: when it was tried last. */
export interface NotRead {
  checks: number
  at: number
  versions: string
  why: string
}

export interface KeptState {
  /** Every MCP tool that a check saw in the user's Claude Code, so far, the latest at the end. */
  tools: string[]
  /** The user's own id in Slack, from the search for mentions. */
  user?: string
  /** Another id that the last check looked for alone. It is the user's once a second one does: a message can ask for one search. */
  maybe?: string
  /** The start of the last check that was sure of `user`: Slack itself had said it, or a check in the old way had looked for that one. */
  sureAt?: number
  /** Slack is connected as somebody else since: from here on it is read once more, as nobody had looked for what mentions him. */
  rereadFrom?: number
  /** By connector: that the app could not read it by Claude's calls alone, in how many checks in a row. */
  notRead?: Partial<Record<Connector, NotRead>>
  /** Ids of those who have written something that no app wrote, the latest at the end: they are people, whatever they use (slackApps.ts). */
  people?: string[]
  /** The messages that Slack called those of an app, the latest at the end (KeptAuthors). */
  marked?: string[]
  /** Channels that a search of public ones alone has found, the latest at the end. Of no other does the app know that it is public: an id does not say it. */
  publicChannels?: string[]
  /** The one-time look back at the user's own direct messages is done. */
  lookedBack: boolean
  /** When the last check began, also one that was cut off by closing the app. */
  beganAt?: number
  /** See olderDays.ts. */
  older?: KeptOlder
  /** What the user let the last check read of Slack: when that is less than now, what it did not see is read once more. */
  scope?: SlackScope
  /** What the last answer in Slack from the app was shown of its connector (slack/replyCall.ts): no check is shown these tools. */
  replyTools?: SeenReplyTools
  /** Who the user is by the connector's own word, for a note to himself (slack/replyCall.ts). `user` above is what searches looked for. */
  self?: KnownSelf
}

export interface WatcherState {
  read(): Promise<KeptState>
  /** What a check saw, whom its search for mentions looked for, and who wrote without the mark of an app. Its tools are added to the others: one that it does not load is not among them, and is not forgotten. */
  saw(seen: { tools: string[]; users: string[]; publicChannels?: string[]; at?: number } & Partial<KeptAuthors>): Promise<void>
  /** Slack itself has said who the user is, to a check that began at `at`: that counts at once, whoever it was before. */
  isUser(id: string, at: number): Promise<void>
  /** How the last check of its calls went for that connector; undefined for one that was read. */
  setNotRead(of: Connector, how: NotRead | undefined): Promise<void>
  /** A check has counted since the window went back there. */
  haveReread(from: number): Promise<void>
  setLookedBack(): Promise<void>
  setBegan(at: number): Promise<void>
  setOlder(older: KeptOlder): Promise<void>
  setScope(scope: SlackScope): Promise<void>
  setReplyTools(replyTools: SeenReplyTools): Promise<void>
  setSelf(self: KnownSelf): Promise<void>
}

const USER_ID = /^[UW][A-Z0-9]{5,}$/
const MARKED = /^[A-Z0-9]{2,20}\/\d{10}\.\d{6}\/[A-Z0-9]{2,20}$/
const CHANNEL_ID = /^C[A-Z0-9]{7,}$/
const time = z.number().positive()
const inARow = z.number().int().min(0).max(1000)
/** Not worth the rest of the entry: without it a day is tried anew. */
const trouble = z
  .object({ misses: inARow, missedUntil: z.number().min(0), span: time.max(DAY_MS), heavyUntil: z.number().min(0), unanswered: inARow })
  .catch(NO_TROUBLE)
const stretches = z.array(z.object({ from: time, to: time }).refine((s) => s.from < s.to)).max(50)
/** All of it or nothing: with a part of it the user would be offered other days than those that were not read. */
const olderSchema = z.object({ stretches, askedDays: z.number().int().min(0).max(50), upTo: z.number().min(0), isTold: z.boolean(), ahead: stretches, trouble, windowTrouble: trouble })
const notRead = z.object({ checks: inARow, at: time, versions: z.string().max(MAX_NAME_CHARS), why: z.string().max(MAX_NAME_CHARS) }).optional().catch(undefined)
const stateSchema = z.object({
  tools: z.array(z.string().catch('')).catch([]),
  user: z.string().regex(USER_ID).optional().catch(undefined),
  maybe: z.string().regex(USER_ID).optional().catch(undefined),
  sureAt: time.optional().catch(undefined),
  rereadFrom: time.optional().catch(undefined),
  notRead: z.object({ slack: notRead, jira: notRead }).optional().catch(undefined),
  people: z.array(z.string().regex(USER_ID)).optional().catch(undefined),
  marked: z.array(z.string().regex(MARKED)).optional().catch(undefined),
  publicChannels: z.array(z.string().regex(CHANNEL_ID)).optional().catch(undefined),
  lookedBack: z.boolean().catch(false),
  beganAt: time.optional().catch(undefined),
  older: olderSchema.optional().catch(undefined),
  scope: z.enum(SLACK_SCOPES).optional().catch(undefined),
  replyTools: z.object({ server: z.string().max(MAX_NAME_CHARS), has: z.array(z.enum(['send', 'draft'])) }).optional().catch(undefined),
  self: z
    .object({ server: z.string().max(MAX_NAME_CHARS), user: z.string().regex(USER_ID), at: time, channelId: z.string().regex(/^D[A-Z0-9]{2,20}$/).optional() })
    .optional()
    .catch(undefined)
})

/** Who the user is after a check that looked for these people. Two at once say nothing, unless one of them is known. */
function identified({ user, maybe }: Pick<KeptState, 'user' | 'maybe'>, ids: string[]): Pick<KeptState, 'user' | 'maybe'> {
  if (user !== undefined && ids.includes(user)) return { user }
  const [id, ...others] = ids
  if (id === undefined || others.length > 0) return { user, maybe }
  return user === undefined || id === maybe ? { user: id } : { user, maybe: id }
}

/** The most that is read once more when the user is another one. */
const MAX_REREAD_MS = 2 * DAY_MS
/** What goes with an id that a check from `at` on was sure of. */
function sureOf(state: KeptState, id: string, at: number): Pick<KeptState, 'sureAt' | 'rereadFrom'> {
  if (state.user === undefined || state.user === id) return { sureAt: at }
  // One that is still to be read stays. A clock that was ahead says nothing.
  return { sureAt: at, rereadFrom: Math.min(at, state.rereadFrom ?? at, Math.max(state.sureAt ?? 0, at - MAX_REREAD_MS)) }
}

/** What is new at the end, each once, and of too many the oldest gone. */
const joined = (kept: string[] = [], added: string[], max: number): string[] => [...kept.filter((x) => !added.includes(x)), ...new Set(added)].slice(-max)

export function createWatcherState(file: string): WatcherState {
  /** One at a time, so that two changes at once do not lose each other. */
  let queue: Promise<unknown> = Promise.resolve()

  async function load(): Promise<KeptState> {
    try {
      const { tools, ...others } = stateSchema.parse(JSON.parse(await readFile(file, 'utf8')))
      const known = Object.fromEntries(Object.entries(others).filter(([, v]) => v !== undefined)) as Omit<KeptState, 'tools'>
      return { tools: tools.filter(isToolName), ...known }
    } catch {
      return { tools: [], lookedBack: false }
    }
  }

  function inTurn<T>(run: () => Promise<T>): Promise<T> {
    const next = queue.then(run)
    queue = next.catch(() => undefined)
    return next
  }

  return {
    read: () => inTurn(load),
    saw: (seen) =>
      inTurn(async () => {
        const state = await load()
        const tools = joined(state.tools, seen.tools.filter(isToolName), MAX_KEPT_TOOLS)
        const users = [...new Set(seen.users.filter((id) => USER_ID.test(id)))]
        const { user, maybe } = identified(state, users)
        const sure = user !== undefined && seen.at !== undefined && users.length === 1 && users[0] === user ? sureOf(state, user, seen.at) : {}
        const people = joined(state.people, (seen.people ?? []).filter((id) => USER_ID.test(id)), MAX_KEPT_PEOPLE)
        const marked = joined(state.marked, (seen.marked ?? []).filter((m) => MARKED.test(m)), MAX_KEPT_MARKED)
        const publicChannels = joined(state.publicChannels, (seen.publicChannels ?? []).filter((id) => CHANNEL_ID.test(id)), MAX_KEPT_CHANNELS)
        const isNew = 'sureAt' in sure || user !== state.user || maybe !== state.maybe || tools.join() !== state.tools.join() || people.join() !== (state.people ?? []).join() || marked.join() !== (state.marked ?? []).join() || publicChannels.join() !== (state.publicChannels ?? []).join()
        if (isNew) await writeAtomic(file, { ...state, tools, user, maybe, ...sure, ...(people.length > 0 && { people }), ...(marked.length > 0 && { marked }), ...(publicChannels.length > 0 && { publicChannels }) })
      }),
    isUser: (id, at) =>
      inTurn(async () => {
        if (!USER_ID.test(id)) return
        const state = await load()
        await writeAtomic(file, { ...state, user: id, maybe: undefined, ...sureOf(state, id, at) })
      }),
    setNotRead: (of, how) =>
      inTurn(async () => {
        const state = await load()
        if (how !== undefined || state.notRead?.[of]) await writeAtomic(file, { ...state, notRead: { ...state.notRead, [of]: how } })
      }),
    haveReread: (from) =>
      inTurn(async () => {
        const { rereadFrom, ...state } = await load()
        if (rereadFrom === from) await writeAtomic(file, state)
      }),
    setLookedBack: () =>
      inTurn(async () => {
        const state = await load()
        if (!state.lookedBack) await writeAtomic(file, { ...state, lookedBack: true })
      }),
    setBegan: (beganAt) => inTurn(async () => writeAtomic(file, { ...(await load()), beganAt })),
    setOlder: (older) => inTurn(async () => writeAtomic(file, { ...(await load()), older })),
    setScope: (scope) => inTurn(async () => writeAtomic(file, { ...(await load()), scope })),
    setReplyTools: (replyTools) => inTurn(async () => writeAtomic(file, { ...(await load()), replyTools })),
    setSelf: (self) => inTurn(async () => writeAtomic(file, { ...(await load()), self }))
  }
}
