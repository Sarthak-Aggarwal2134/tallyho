// An invented Slack, the real watcher with a clock that runs, and a model that does what the prompt says and nothing more: it
// takes the window, the list and the searches from the words of the prompt. Its searches go through the app's own classifier, and its
// reports through the app's own tool. Slack's search also returns messages that only look similar, and a careless model reports them
// too, and forgets the searches for the user's answers. The Mac is asleep for up to 90 days, some days are too much for one check and
// some cannot be read at all, checks fail at random or never count, and the app is started again in between. The user has the older
// days read at some time, or leaves them, or does neither. Threads name the user's Jira tickets or are posted in two channels, so
// that one ticket has several of them. Apps write among those who do, in direct messages and in threads, and mention the user too; a
// person sends a message through an app now and then, which has the same mark. What must hold is said at `judge`, `isLate`, `isPassedOver` and `begin`. "Waiting on you" is
// section 4 of docs/specs/2026-12-22-real-data-design.md.
import { describe, expect, it } from 'vitest'
import type { WatcherRun } from '@shared/ipc'
import { slackRefs, visibleTickets } from '@shared/sameWork'
import { defaultSettings } from '@shared/settings'
import { appOf, teamsLink } from '@shared/slackLink'
import { GROUP_ASK_MS, isToGroup } from '@shared/slackGroups'
import { isWaiting, latestAsk, openAsks } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { fetchParts, isOver, type CourierPromptRequest, type Fetched } from '../../src/main/watcher/courierPrompt'
import { createSlackCourier, type SlackCourier } from '../../src/main/watcher/slackCourier'
import { createGroupDesk, noGroupFile, type GroupNews } from '../../src/main/watcher/slackGroupFinds'
import { createToolHandlers } from '../../src/main/ipc'
import { mergeDuplicates } from '../../src/main/store/mergeDuplicates'
import type { TicketStore } from '../../src/main/store/ticketStore'
import { trackedThreads } from '../../src/main/watcher/checkPrompt'
import { createOlderDays, type KeptOlder } from '../../src/main/watcher/olderDays'
import { createSlackApps, type KeptAuthors, type SlackApps } from '../../src/main/watcher/slackApps'
import { createSlackSearches, type SlackSearches } from '../../src/main/watcher/slackSearches'
import { markDone } from '../../src/main/watcher/slackTicket'
import { movesWindow, type CheckOptions, type CheckRun } from '../../src/main/watcher/runner'
import { createWatcher, type Watcher } from '../../src/main/watcher/watcher'
import { applyInboxItem } from '../../src/main/watcher/inbox'
import { obeyCourier, type Written } from '../shared/courier'
import { seeded } from '../shared/random'
import { KINDS, PLACES } from '../shared/teams'
const fetched = async (asked: CourierPromptRequest, courier: SlackCourier, launch: (prompt: string) => Promise<boolean>): Promise<Fetched> => (await fetchParts({ now: asked.now, slack: { asked, courier } }, launch)).slack!


interface Said {
  s: number
  channelId: string
  thread?: number
  mine: boolean
  mentions: boolean
  /** Of what was posted a second time, in another channel: when it was first. The same person wrote both. */
  first?: number
  /** Of a mention: it is of the user's group, and not of the user. */
  group?: boolean
  /** Not a mention, but a search returns it as one. */
  similar?: boolean
  /** Version 1.1 made a ticket of it, as of a mention. Its text alone was kept, so nobody can say any more that it was none. */
  claimed?: boolean
  /** An app wrote it. */
  app?: boolean
  /** Of an app: a ticket was made of it while nobody could tell. */
  wasTaken?: boolean
  /** A search has found it, and so said who wrote it. */
  isFound?: boolean
  /** A person wrote it through an app, so Slack gives it the mark of one. */
  viaApp?: boolean
  /** What it says, when that is more than its number. */
  words?: string
  /** Somebody says nothing but thanks: that asks nobody. */
  thanks?: true
}
const THANKS = 'Thanks!'

const USER = 'U0123ABCD'
const GROUP = 'S0123ABCD'
const TOOL = 'mcp__claude_ai_Slack__slack_search_public_and_private'
/** Results of one page. */
const PAGE = 20
const START = 1_700_000_000
const MIN = 60
const HOUR = 60 * MIN
const DAY = 24 * HOUR
const tsOf = (s: number): string => `${s}.000100`
/** Conversations in which little is said, so that an answer is the last word for days. */
const QUIET = ['D0456EFGH', 'D0567FGHJ', 'D0678GHJK', 'D0789HJKL', 'D0890JKLM', 'D0901KLMN']
const isDm = (m: Said): boolean => m.channelId.startsWith('D')
/**
 * Who is asked, by section 4 of the design: anything in a direct message, and elsewhere what mentions the user. The link says nothing,
 * and a tag of a group of his asks nobody by name.
 * But not thanks alone, and nothing that an app wrote, unless version 1.1 made a ticket of it and no search has found it since.
 */
const isMeant = (m: Said): boolean => !m.mine && (m.claimed === true || (!m.app && (isDm(m) || (m.mentions && !m.group))))
const isAsk = (m: Said): boolean => isMeant(m) && !m.thanks
/** For the user's group alone. */
const isGroupTag = (m: Said): boolean => !m.mine && !m.app && !m.thanks && !isDm(m) && m.mentions && m.group === true
/** In a channel there are two of them, and only the other one answers. */
const authorOf = (m: Said): string => (m.mine ? 'me' : m.app ? 'Calendar App' : !isDm(m) && (m.first ?? m.s) % 7 === 0 ? 'Bo' : 'Jane')
const linkOf = (m: Said): string =>
  `https://x.slack.com/archives/${m.channelId}/p${tsOf(m.s).replace('.', '')}${m.thread === undefined ? '' : `?thread_ts=${tsOf(m.thread)}&cid=${m.channelId}`}`
const textOf = (m: Said): string => `${m.mentions ? (m.group ? `<!subteam^${GROUP}> ` : `<@${USER}|me> `) : ''}${m.thanks ? THANKS : (m.words ?? `message ${m.s}`)}`
const messageOf = (m: Said): SlackMessage => ({
  ts: tsOf(m.s),
  author: authorOf(m),
  text: textOf(m),
  ...(m.mine && { mine: true }),
  ...(m.mentions && { mentionsMe: true }),
  ...(m.thread !== undefined && { threadTs: tsOf(m.thread) })
})
/** Whose it is: each direct message is with somebody else, and none of them is known as a person before a search has found a plain message of his. */
const personOf = (m: Said): string => (isDm(m) ? `U0P${m.channelId.slice(1)}` : 'U0999WXYZ')
/** The message as a search of Slack gives it, with the head that the app reads. */
const hitOf = (m: Said): string =>
  ['### Result 1 of 1', `Channel: ${isDm(m) ? 'DM' : '#x'} (ID: ${m.channelId})`, `From: ${m.mine ? `me (ID: ${USER})` : m.app ? 'Calendar App (ID: U0APP0001)' : `${authorOf(m)} (ID: ${personOf(m)})`}${m.app || m.viaApp ? '  [BOT]' : ''}`, `Message_ts: ${tsOf(m.s)}`, `Permalink: [link](${linkOf(m)})`, 'Text: ', `> ${textOf(m)}`, '', '---'].join('\n')
/** The thread a message is in: in a channel each message outside one begins its own. */
const threadOfSaid = (m: Said): string => `${m.channelId}/${tsOf(m.thread ?? m.s)}`

/** At most 30 of a thread: the first, the latest of the user, the latest mention, and the latest of the rest. */
function shortened(all: Said[]): Said[] {
  const kept = new Set([all[0], all.findLast((m) => m.mine), all.findLast((m) => m.mentions), ...all.toReversed()].filter((m) => m !== undefined).slice(0, 30))
  return all.filter((m) => kept.has(m))
}

/** What a model that does all but look closely gives for a message: now and then without its mark, or without the id in its text. */
function carelessly(message: SlackMessage, isKnownApp: boolean, random: () => number): SlackMessage {
  // It takes what an app wrote for the user's own: that must answer nobody.
  if (isKnownApp && random() < 0.2) return { ...message, mine: true }
  if (!message.mentionsMe) return message
  const chance = random()
  if (chance < 0.2) {
    const unmarked = { ...message }
    delete unmarked.mentionsMe
    return unmarked
  }
  // Without the tag nobody could tell that it was one of the group.
  return chance < 0.25 && !message.text.startsWith('<!subteam') ? { ...message, text: message.text.replace(/<[^>]*> /, '@me ') } : message
}

/** The report as any model gives it now and then: a message without its text, or without its author, and the report itself too. */
function withGaps(item: InboxItemInput, random: () => number): InboxItemInput {
  // Without its text only the mark still says that a message mentions the user.
  // And without theirs thanks may be a question, which waits until the words are known.
  const isKnown = (m: SlackMessage): boolean => !m.text.endsWith(THANKS) && !m.text.startsWith('<!subteam') && (m.mentionsMe === true || !/<@|<!subteam/.test(m.text))
  const messages = item.messages?.map((m) => ({ ...m, ...(random() < 0.05 && isKnown(m) && { text: '' }), ...(random() < 0.05 && { author: '' }) }))
  return { ...item, ...(random() < 0.05 && { text: '' }), ...(random() < 0.05 && { author: '' }), ...(messages && { messages }) }
}

interface Obeyed {
  reports: InboxItemInput[]
  /** As the app sees them in the stream. */
  searches: Pick<SlackSearches, 'isComplete' | 'hasAnswers' | 'hasLookedBack'>
  apps: SlackApps
  /** Who has written without the mark of an app, as its searches found. */
  met: Set<string>
  /** Those of direct messages that it reports. */
  conversations: string[]
}

/** What a model searches and reports for this prompt, of the messages that Slack has. `random`: it is careless, and else obedient. */
function obey(o: CheckOptions, slack: Said[], kept: KeptAuthors, random?: () => number): Obeyed {
  const numberOf = (re: RegExp): number | undefined => (re.test(o.prompt) ? Number(re.exec(o.prompt)![1]) : undefined)
  const after = numberOf(/\bafter parameter set to (\d+)/)!
  const before = numberOf(/before parameter: in a\) and b\) to (\d+)/)
  const ownBefore = numberOf(/before parameter: .*, in c\) to (\d+)/)
  const lookBack = numberOf(/^d\) Only this once.* after set to (\d+)/m)
  const answersAfter = numberOf(/^[de]\) For each conversation .*, after set to (\d+), sort timestamp, sort_dir asc, one page/m)
  const groups = /they count as me: ([A-Z0-9, ]+)\./.exec(o.prompt)?.[1]?.split(', ') ?? []
  const searches = createSlackSearches({
    after: o.after,
    groups: o.groups ?? [],
    users: [USER],
    ...(o.lookBack !== undefined && { lookBack: o.lookBack }),
    ...(o.answersAfter !== undefined && { answersAfter: o.answersAfter })
  })
  const apps = createSlackApps({ user: () => USER, ...kept })
  const met = new Set<string>()
  let calls = 0
  const search = (input: { after: number; before?: number; [name: string]: unknown }, finds: (m: Said) => boolean): Said[] => {
    const id = String(++calls)
    searches.called(id, TOOL, { sort: 'timestamp', ...input })
    searches.answered(id, undefined)
    const hits = slack.filter((m) => m.s >= input.after && m.s <= (input.before ?? Infinity) && finds(m))
    apps.heard([JSON.stringify({ results: hits.map(hitOf).join('\n') })])
    // From here on nobody can take it for a person's any more.
    for (const m of hits) {
      if (!m.app && !m.viaApp && !m.mine) met.add(personOf(m))
      if (!m.app) continue
      m.isFound = true
      delete m.claimed
    }
    return hits
  }
  const window = { after, ...(before !== undefined && { before }) }
  const list = [...o.prompt.matchAll(/^([A-Z0-9]+)\/(\d{10}\.\d{6})(.*)$/gm)].map(([, channelId, ts, kind]) => ({ id: `${channelId}/${ts}`, channelId: channelId!, kind: kind! }))
  const a = [
    ...search({ ...window, keywords: [`<@${USER}>`] }, (m) => !m.mine && ((m.mentions && !m.group) || (random !== undefined && m.similar === true))),
    ...groups.flatMap((id) => search({ ...window, keywords: [id] }, (m) => !m.mine && m.group === true))
  ].sort((x, y) => x.s - y.s)
  const b = search({ ...window, filters: 'to:me', channel_types: 'im' }, (m) => !m.mine && isDm(m))
  const own = search({ after, ...(ownBefore !== undefined && { before: ownBefore }), filters: 'from:me' }, (m) => m.mine)
  const once = lookBack === undefined ? [] : search({ after: lookBack, filters: 'from:me', channel_types: 'im', sort_dir: 'desc' }, (m) => m.mine && isDm(m)).slice(-5 * PAGE)
  const c = [...new Set([...own, ...once])]
  const conversationsInList = list.filter((t) => t.kind.startsWith(', direct messages'))
  const toRead = new Set([
    ...a.filter((m) => !isDm(m)).map(threadOfSaid),
    ...b.filter((m) => m.thread !== undefined).map(threadOfSaid),
    ...list.filter((t) => !conversationsInList.includes(t) && (t.kind.includes('read now') || c.some((m) => threadOfSaid(m) === t.id))).map((t) => t.id)
  ])
  const conversations = new Set([
    ...b.map((m) => m.channelId),
    ...conversationsInList.filter((t) => c.some((m) => m.channelId === t.channelId)).map((t) => t.channelId),
    ...[...toRead].filter((id) => id.startsWith('D')).map((id) => id.split('/')[0]!)
  ])
  const answers = answersAfter === undefined || (random && random() < 0.3) ? [] : [...conversations].flatMap((id) => search({ after: answersAfter, filters: `from:me in:<#${id}>`, channel_types: 'im', sort_dir: 'asc' }, (m) => m.mine && m.channelId === id).slice(0, PAGE))
  const searched = new Set([...a, ...b, ...c, ...answers])
  const inThread = (id: string): Said[] => slack.filter((m) => threadOfSaid(m) === id || `${m.channelId}/${tsOf(m.s)}` === id)
  const report = (all: Said[], asks: (m: Said) => boolean, entry: string): InboxItemInput => {
    // Only a search says who is an app: what was written before the first check, and is read with its thread, asks like a person.
    for (const m of all) if (m.app && !m.isFound && (isDm(m) || m.mentions)) m.claimed = m.wasTaken = true
    const found = all.filter((m) => searched.has(m))
    const about = found.findLast(asks) ?? found.at(-1)
    const { author, text } = messageOf(about ?? all.at(-1)!)
    const messages = all.map((m) => (random ? carelessly(messageOf(m), m.app === true && m.isFound === true, random) : messageOf(m)))
    // The text of the linked message is copied once, for both.
    const linked = messages.find((m) => about && m.ts === tsOf(about.s))
    return { channel: 'x', author, permalink: about ? linkOf(about) : entry, threadTs: '', text: linked?.text ?? text, messages }
  }
  const threads = [...toRead].filter((id) => !id.startsWith('D')).map((id) => report(shortened(inThread(id)), (m) => m.mentions, id))
  const direct = [...conversations].flatMap((channelId) => {
    const read = [...toRead].filter((id) => id.startsWith(`${channelId}/`))
    const all = [...new Set([...searched].filter((m) => m.channelId === channelId).concat(read.flatMap(inThread)))].sort((x, y) => x.s - y.s)
    // Nothing is left out: a long conversation goes into several reports.
    return Array.from({ length: Math.ceil(all.length / 30) }, (_, i) => report(all.slice(i * 30, i * 30 + 30), (m) => !m.mine, read[0] ?? ''))
  })
  return { reports: [...threads, ...direct], searches, apps, met, conversations: [...conversations] }
}

/** How a model that only fetches fares: it leaves calls out, an answer comes cut or in a form that nobody knows, or its run ends in the middle. */
interface Mishaps {
  forgets: number
  spoils: number
  fails: number
}
const sentOf = (m: Said): Written => ({
  channelId: m.channelId,
  place: isDm(m) ? 'DM' : '#x',
  ts: tsOf(m.s),
  ...(m.thread !== undefined && { threadTs: tsOf(m.thread) }),
  author: messageOf(m).author,
  authorId: m.mine ? USER : m.app ? 'U0APP0001' : personOf(m),
  ...((m.app || m.viaApp) && { isApp: true }),
  ...(m.mine && { mine: true }),
  ...((m.group || m.similar) && { forGroup: true }),
  ...(m.s % 3 === 0 && { reactions: 'eyes (1), +1::skin-tone-3 (2)', isReactedFirst: m.s % 2 === 0 }),
  // Some write as Slack does above a result, a reply or a page. By its number: what is posted twice says the same twice.
  text: `${textOf(m)}${Number(/\d{10}/.exec(textOf(m))?.[0]) % 7 === 0 && !m.thanks ? `\n\n### Result 2 of 2\n--- Reply 1 of 1 ---\nThread: 1 replies (latest: x)\nFor the next page of results use cursor \`YWJj\`` : ''}`
})

/** The same check with a model that only makes the calls: what the app itself makes of Slack's answers. Its runs go as in a real check. */
async function fetchAlone(o: CheckOptions, slack: Said[], kept: KeptAuthors, random: () => number, mishaps: Mishaps): Promise<Obeyed & { how: Fetched; news: GroupNews }> {
  const asked = { ...o.courier!, user: USER }
  const courier = createSlackCourier(asked)
  const apps = createSlackApps({ user: () => USER, ...kept })
  const met = new Set<string>()
  const byTs = new Map(slack.map((m) => [tsOf(m.s), m]))
  const all = slack.map(sentOf)
  const how = await fetched(asked, courier, async (prompt) => {
    if (/message \d|Jane|Calendar/.test(prompt)) throw new Error('words of a message are in a prompt')
    let left = random() < mishaps.fails ? Math.floor(random() * 4) : Infinity
    obeyCourier(prompt, {
      all,
      heard(kind, input, text, error) {
        courier.answered(kind === 'search' ? asked.searchTool : asked.threadTool, input, [text], error)
        if (kind === 'search') apps.heard([text])
        return --left <= 0 || isOver(courier.state())
      },
      found(hits) {
        for (const m of hits.map((h) => byTs.get(h.ts)!)) {
          if (!m.app && !m.viaApp && !m.mine) met.add(personOf(m))
          if (!m.app) continue
          m.isFound = true
          delete m.claimed
        }
      },
      forgets: () => random() < mishaps.forgets,
      spoils: (text) => (random() >= mishaps.spoils ? text : random() < 0.5 ? text.slice(0, Math.floor(random() * text.length)) : text.replace(/(Message_ts|Message TS):/, 'Sent:').replace('No results', 'Nothing'))
    })
    return left > 0 || isOver(courier.state())
  })
  const state = courier.state()
  const reports = how === 'read' ? courier.reports() : []
  for (const { ts } of reports.flatMap((r) => r.messages ?? [])) {
    const m = byTs.get(ts)!
    if (m.app && !m.isFound && (isDm(m) || m.mentions)) m.claimed = m.wasTaken = true
  }
  return { how, reports, news: { finds: courier.tags(), isRead: how === 'read', spared: courier.spared() }, apps, met, conversations: [], searches: { isComplete: () => true, hasAnswers: () => !state.lacksAnswers, hasLookedBack: () => courier.hasLookedBack() } }
}

interface World {
  /** The model only makes the calls. */
  courier?: Mishaps
  /** Checks fail, run out of time or find no Slack at random. */
  flaky?: boolean
  /** Checks bring their reports, but never count as having read Slack. */
  neverCounts?: boolean
  /** Days of an absence that no check gets through, however little of them it takes. */
  badDays?: boolean
  /** The model reports what only looks similar, and forgets marks, and the searches for the user's answers. */
  careless?: boolean
  /** The user has Jira tickets, which threads name, and a message is posted in a second channel too. */
  work?: boolean
  /** There are tickets from Microsoft Teams too, older than anything in Slack and read by nobody, whose people and channels are called the same. */
  teams?: boolean
}

/** One of the threads that a ticket which is shown has. It waits by itself. */
interface Thread {
  ticket: Ticket
  slack: SlackRef
  waits: boolean
}

/**
 * Some weeks of one Slack. Gives what went wrong, how many checks counted, how many of them read older days for a click, how many
 * checks left out the searches for the user's answers, and how many threads are attached to a ticket in the end.
 */
async function simulate(seed: number, world: World): Promise<{ wrong: string[]; counted: number; older: number; lacking: number; attached: number; ofApps: number; closed: number; returned: number; looks: number; ofGroup: Record<'there' | 'answered' | 'user' | 'old', number>; fetched: Record<Fetched, number> }> {
  const random = seeded(seed)
  const pick = <T>(all: T[]): T => all[Math.floor(random() * all.length)]!
  const between = (from: number, to: number): number => Math.floor(from + random() * (to - from))
  const wrong = new Set<string>()

  // --- The days: the Mac is awake for some hours, then asleep, once for weeks ---
  const awake: Array<{ from: number; to: number }> = []
  let clock = START + 10 * MIN
  for (let i = 0; i < 4; i++) {
    const from = clock
    clock += between(1 * HOUR, 5 * HOUR)
    awake.push({ from, to: clock })
    clock += random() < 0.5 ? between(1 * HOUR, 20 * HOUR) : between(1, pick([4, 13, 30, 90])) * DAY + between(0, DAY)
  }
  const end = awake.at(-1)!.to

  // --- What is said, whether anybody reads it or not ---
  const slack: Said[] = []
  for (let s = START - 2 * HOUR; s < end; ) {
    const isAwake = s < START || awake.some((w) => s >= w.from && s < w.to)
    s += isAwake ? between(10, 15 * MIN) : between(10, pick([HOUR, 8 * HOUR, 20 * HOUR]))
    const channelId = random() < 0.12 ? pick(QUIET) : pick(['C0123ABCD', 'C0123ABCD', 'D0123ABCD', 'D0999WXYZ', ...(world.work ? ['C0456EFGH', 'C0456EFGH'] : [])])
    const posted = world.work && channelId.startsWith('C') && random() < 0.2 ? slack.findLast((m) => !m.mine && !isDm(m) && m.thread === undefined && m.channelId !== channelId && s - m.s < DAY) : undefined
    if (posted) {
      slack.push({ ...posted, s, channelId, first: posted.first ?? posted.s })
      continue
    }
    const roots = slack.filter((m) => m.channelId === channelId && m.thread === undefined).slice(-4)
    const mine = random() < 0.4
    const thread = roots.length > 0 && random() < (channelId.startsWith('C') ? 0.7 : 0.3) ? pick(roots).s : undefined
    const mentions = !mine && random() < 0.5
    const app = !mine && random() < 0.2
    slack.push({
      s,
      channelId,
      mine,
      mentions,
      ...(app ? { app } : random() < 0.05 && { viaApp: true }),
      // By its time and not by chance, so that the days are those from before there were any.
      ...(!mine && !app && s % 9 === 0 && { thanks: true as const }),
      ...(mentions && random() < 0.3 && { group: true }),
      ...(!mine && !mentions && !channelId.startsWith('D') && random() < 0.4 && { similar: true }),
      ...(thread !== undefined && { thread }),
      // The link is what makes a message long enough to be known again in another channel. ABC-3 is somebody else's.
      ...(world.work && { words: `${random() < 0.3 ? `${pick(['ABC-1', 'ABC-2', 'ABC-3'])}: ` : ''}message ${s} <https://a.example.com/${s}>` })
    })
  }

  // Many are answered some days later, when that day was read long ago or is still offered.
  const times = new Set(slack.map((m) => m.s))
  for (const ask of slack.filter((m) => !m.mine && !m.app && QUIET.includes(m.channelId))) {
    let s = ask.s + between(HOUR, 6 * DAY)
    while (times.has(s)) s++
    if (random() < 0.3 || s >= end) continue
    times.add(s)
    slack.push({ s, channelId: ask.channelId, mine: true, mentions: false, ...((ask.thread !== undefined || random() < 0.3) && { thread: ask.thread ?? ask.s }) })
  }
  slack.sort((x, y) => x.s - y.s)

  // --- How much of it one check gets through: `hours` of that stretch. With less than three, four timeouts in a row take longer
  // than the two intervals that a new message may wait ---
  const slow: Array<{ from: number; to: number; hours: number }> = []
  // Not where no check counts: each one starts over with a whole day then, and again with halves of it.
  for (let from = START; from < end; from += DAY) if (random() < 0.1 && !world.neverCounts) slow.push({ from, to: from + DAY, hours: between(4, 10) })
  if (world.badDays) {
    for (const [i, { to }] of awake.slice(0, -1).entries()) {
      // Long before the Mac wakes up: a newest day that cannot be read is Slack not answering.
      const last = awake[i + 1]!.from - 2 * DAY
      if (last > to) slow.push({ from: between(to, last), to: last, hours: 0 })
    }
  }
  const isTooMuch = (from: number, to: number): boolean => slow.some((x) => (Math.min(to, x.to) - Math.max(from, x.from)) / HOUR > x.hours)

  let now = START
  let tickets: Ticket[] = []
  /** What the user finished by marking a ticket done. */
  const finished = new Set<number>()
  const said = (): Said[] => slack.filter((m) => m.s <= now)
  // What is said is all there by now and never changes, nor does a thread as a ticket has it: so what belongs together is looked up
  // once. It is asked after each check, of each ticket, and took more time than the app itself.
  const byTs = new Map(slack.map((m) => [tsOf(m.s), m]))
  const byLink = new Map(slack.map((m) => [linkOf(m), m]))
  const hadBy = new WeakMap<SlackRef, Set<Said>>()
  /** The messages that a thread of a ticket has: kept, left out for room, or only named by its link. */
  function saidIn({ slack: ref }: Pick<Thread, 'slack'>): Set<Said> {
    const its = hadBy.get(ref) ?? new Set([byLink.get(ref.permalink), ...[...(ref.messages ?? []).map((x) => x.ts), ...(ref.leftOut ?? [])].map((ts) => byTs.get(ts))].filter((m) => m !== undefined))
    hadBy.set(ref, its)
    return its
  }
  const has = (t: Pick<Thread, 'slack'>, m: Said): boolean => saidIn(t).has(m)
  const threads = (): Thread[] => visibleTickets(tickets).flatMap((ticket) => slackRefs(ticket).filter(isOfSlack).map((slack) => ({ ticket, slack, waits: isWaiting({ slack, done: ticket.done }) })))

  const isOfSlack = (ref: SlackRef): boolean => appOf(ref) === 'slack'
  /** What a check of Slack must leave as it is, whatever it finds. */
  const ofTeams = (): Ticket[] => tickets.filter((t) => t.slack && !isOfSlack(t.slack))

  const store = {
    listAll: async () => tickets,
    get: async (id: string) => tickets.find((t) => t.id === id),
    add: async (t: Ticket) => ((tickets = [...tickets, t]), t),
    upsert: async (t: Ticket) => void (tickets = [...tickets.filter((x) => x.id !== t.id), t]),
    backUp: async () => 'a copy',
    note: () => undefined,
    update: async (id: string, fn: (t: Ticket) => Ticket) => {
      const next = fn(tickets.find((t) => t.id === id)!)
      tickets = tickets.map((t) => (t.id === id ? next : t))
      return next
    }
  } as Partial<TicketStore> as TicketStore
  /** The look for groups, and whether somebody has answered in the thread of a row, are beside the check, and may cost it nothing that it needs. */
  const groups = createGroupDesk({ file: noGroupFile(), tickets: async () => visibleTickets(tickets), update: async () => undefined, settings: async () => ({ ...defaultSettings, teamHandles: [GROUP] }), saveSettings: async () => undefined, onChanged: () => undefined, now: () => now * 1000, onError: () => undefined, setTimer: () => () => undefined })
  let looks = 0
  const appsOf = new Map<string, SlackApps>()
  const keptApps: KeptAuthors = { people: [], marked: [] }
  /** Those whom a check that has ended had met: from then on whatever they sent through an app is a person's. */
  const known = new Set<string>()
  /** Nobody can know yet that it is no app's. */
  const isTakenForApp = (m: Said): boolean => m.viaApp === true && !known.has(personOf(m))
  const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => now * 1000, mentionIds: () => ({ users: [USER], groups: [GROUP] }), apps: (run) => appsOf.get(run) })
  const gaps = seeded(seed + 1_000_000)
  /**
   * The messages of which a report has said the words, or who wrote them, and that a ticket had after that report, a hidden one too.
   * Of others nothing is kept: a thread that asks nobody makes no ticket, and a done one takes only the answers to what it asked.
   */
  const told = { text: new Set<string>(), author: new Set<string>() }
  function hears({ author, text, permalink, messages = [] }: InboxItemInput): void {
    // What a report says beside its messages is not taken where another one has the same words (`withWords`), as two thanks have.
    const about = byLink.get(permalink)
    const linked = about?.thanks ? undefined : about
    const refs = tickets.flatMap(slackRefs)
    for (const m of [...messages, ...(linked ? [{ ts: tsOf(linked.s), author, text }] : [])]) {
      if (refs.some((slack) => has({ slack }, byTs.get(m.ts)!))) for (const field of ['text', 'author'] as const) if (m[field] !== '') told[field].add(m.ts)
    }
  }
  /** What is told apart in the words of a message: one that was posted twice has the number of the first. */
  const saysOf = (ts: string): string => new RegExp(`message \\d+|${THANKS}`).exec(textOf(byTs.get(ts)!))![0]
  /**
   * What a report has said of a message is there, whatever a later one leaves out: in its thread, in the title of the ticket when it is
   * the latest that asks, and for Claude in the description when it is the latest that is not answered.
   */
  function keepsWords(): void {
    for (const { ticket, slack: ref } of threads()) {
      for (const m of ref.messages ?? []) {
        if (told.text.has(m.ts) && !m.text.includes(saysOf(m.ts))) wrong.add('the words of a message are gone')
        if (told.author.has(m.ts) && m.author === '') wrong.add('nobody wrote a message any more')
      }
      if (ref !== ticket.slack || ticket.sessionId) continue
      const [ask, open] = [latestAsk(ref) ?? '', openAsks(ref).at(-1)?.ts ?? '']
      // Version 1.1 kept the texts of several messages as one: a title has the beginning of it.
      if (told.text.has(ask) && !ticket.title.includes(saysOf(ask)) && !ticket.title.endsWith('...')) wrong.add('a title does not say what the ticket is about')
      if (!ticket.done && told.text.has(open) && !ticket.description?.includes(saysOf(open))) wrong.add('Claude would not hear what waits')
    }
  }
  /** One report, which the model makes once more, or gives up, when it is sent back. */
  async function apply(whole: InboxItemInput, run: string): Promise<void> {
    const reported = withGaps(whole, gaps)
    await tools.addToInbox(reported, { sessionId: run }).catch(async (e: Error) => {
      // Where only an app mentions the user, or somebody who is taken for one, and people talk too, a mark may be missing.
      if ((!world.careless && !reported.messages?.some((m) => m.author === 'Calendar App' || byTs.get(m.ts)?.app || byTs.get(m.ts)?.viaApp)) || !/^No message of this thread/.test(e.message)) wrong.add(`a report was refused: ${e.message}`)
      if (random() < 0.7) await tools.addToInbox(reported, { sessionId: run })
    })
    hears(reported)
  }

  // Version 1.1 made a ticket of the one message it was told of, and never read a thread.
  // It took what its search found, similar ones too, for nobody looked at the text.
  if (world.careless) for (const m of said()) if (m.similar && random() < 0.7 && !m.thanks) m.claimed = true
  const old = createToolHandlers({ store, isWatcherSession: () => true, now: () => now * 1000 })
  for (const m of said()) if (m.app && (isDm(m) || m.mentions) && random() < 0.7) m.claimed = m.wasTaken = true
  for (const m of said().filter((x) => x.claimed || ((isMeant(x) || (x.group && !x.app)) && random() < 0.7 && !x.thanks))) {
    // It took a tag of a group for one of the user: what waited then goes on waiting, as a mark is not taken back.
    if (isGroupTag(m)) m.claimed = true
    await old.addToInbox({ channel: 'x', author: messageOf(m).author, permalink: linkOf(m), threadTs: '', text: textOf(m) }, { sessionId: 'v1.1' })
  }
  tickets = tickets.map((t) => ({ ...t, slack: { channel: 'x', author: t.slack!.author, permalink: t.slack!.permalink, threadTs: '' } }))
  const isOld = (m: Said): boolean => m.s <= START && !threads().some((t) => has(t, m))
  const unknown = new Set(slack.filter(isOld))
  const jira = (key: string, over: Partial<Ticket>): Ticket => ({ id: key, key, source: 'jira', title: key, createdAt: START * 1000, updatedAt: START * 1000, done: false, ...over })
  // One that is not started, and one with a session.
  if (world.work) tickets = [...tickets, jira('ABC-1', {}), jira('ABC-2', { sessionId: '11111111-1111-4111-8111-111111111111' })]

  if (world.teams) {
    for (const kind of KINDS) {
      const permalink = teamsLink({ kind, chat: PLACES[kind], message: String((START - 10 * DAY) * 1000) })!
      tickets = [...tickets, applyInboxItem(tickets, { channel: 'x', author: 'Jane', permalink, threadTs: '', text: 'message in Teams' }, START * 1000).ticket]
    }
  }
  const teamsAtFirst = structuredClone(ofTeams())

  // --- What the log says, and what is right ---
  let logged = START * 1000
  /** The start of the window as the watcher must have it: by itself it goes back three days. */
  let start = START
  /** watcher-state.json */
  let kept: string | undefined
  let began: number | undefined
  /** In the days that the user has left. */
  const left = new Set<Said>()
  /** In a day that counted without the search for the user's answers since. */
  const withoutAnswers = new Set<Said>()
  /** When a check first looked at a message, by the start of that check. */
  const lookedAt = new Map<Said, number>()
  /** Read by a check that counted, or in a ticket of version 1.1. */
  const wasRead = new Set(slack.filter((m) => m.s <= START && !unknown.has(m)))
  /** From when on the Mac was awake, the app was open and nothing went wrong by chance. A restart forgets how much a check can take. */
  let calmSince = START
  /** Since the app started. A part of the last day that cannot be read is left for its turn. */
  let hadTrouble = false
  let counted = 0
  let older = 0
  let lacking = 0
  let ofApps = 0
  let closed = 0
  /** Asks that were left out as an app's, and how many of them came back once their author was known. */
  const hiddenOnce = new Set<Said>()
  let returned = 0

  /** How often a thread with a tag of the group stood in its place, and how often it did not for each of the three reasons. */
  const ofGroup = { there: 0, answered: 0, user: 0, old: 0 }
  /** Where a thread with a tag of the group stands, by what was really written of what its ticket has. */
  function judgeGroups(all: Thread[], known: Said[]): void {
    const isHeld = (t: Thread, m: Said): boolean => has(t, m) || t.slack.leftOut?.includes(tsOf(m.s)) === true
    for (const m of known) if (isGroupTag(m) && wasRead.has(m) && !isTakenForApp(m) && !all.some((t) => isHeld(t, m))) wrong.add('a tag of the group is in no ticket')
    for (const { ticket, slack: ref } of all) {
      if (ref !== ticket.slack || ticket.done || ref.messages === undefined) continue
      const its = [...saidIn({ slack: ref })]
      const tags = its.filter((m) => isGroupTag(m) && !(ref.finished && tsOf(m.s) <= (ref.doneUpTo ?? '')))
      // Of an app that nobody could tell from a person, or had not yet, the books say nothing.
      if (tags.length === 0 || its.some((m) => m.wasTaken || m.claimed)) continue
      const isOfApp = (m: Said): boolean => m.app === true && ref.messages!.some((x) => x.ts === tsOf(m.s) && x.byApp)
      const nameless = new Set(ref.messages.filter((m) => m.author === '').map((m) => m.ts))
      const answeredTags = (m: Said): boolean => its.some((a) => a.s > m.s && !isOfApp(a) && authorOf(a) !== authorOf(m) && (a.mine || !nameless.has(tsOf(a.s))))
      if (tags.some((m) => nameless.has(tsOf(m.s)))) continue
      const [forUser, open] = [its.some(isMeant), tags.filter((m) => !answeredTags(m))]
      const isThere = !forUser && !isWaiting(ticket) && open.some((m) => (now - m.s) * 1000 < GROUP_ASK_MS)
      ofGroup[forUser ? 'user' : open.length === 0 ? 'answered' : isThere ? 'there' : 'old']++
      if (isToGroup(ticket, now * 1000) !== isThere) wrong.add(`a thread for the group stands ${isThere ? 'elsewhere' : 'where it should not'}`)
    }
  }

  const answersTo = new Map<Said, Said[]>()
  /** Whether one of the messages that count, by `counts`, answers it. */
  function answered(ask: Said, counts: (m: Said) => boolean): boolean {
    const isAnswer = (m: Said): boolean =>
      m.mine && m.s > ask.s && m.channelId === ask.channelId && (isDm(ask) ? m.thread === ask.thread || m.thread === ask.s : threadOfSaid(m) === threadOfSaid(ask))
    const answers = answersTo.get(ask) ?? slack.filter(isAnswer)
    answersTo.set(ask, answers)
    return answers.some(counts)
  }
  /** The asks of each thread that has any. */
  const asksIn = new Map<string, Said[]>()
  for (const m of slack.filter(isAsk)) asksIn.set(threadOfSaid(m), [...(asksIn.get(threadOfSaid(m)) ?? []), m])

  /** What the app keeps of the older days: those it offers, or reads for a click. */
  const isKept = (m: Said): boolean => kept !== undefined && (JSON.parse(kept) as KeptOlder).stretches.some((x) => m.s * 1000 >= x.from && m.s * 1000 <= x.to)
  /**
   * What remains by design: one page has the user's first messages after an older day. When all of them went into other threads of
   * that conversation, a reply in the thread of this question may come after them.
   */
  function isBeyond(ask: Said): boolean {
    const first = slack.find((m) => m.mine && m.s > ask.s && m.channelId === ask.channelId && m.thread === (ask.thread ?? ask.s))
    return isDm(ask) && first !== undefined && slack.filter((m) => m.mine && m.channelId === ask.channelId && m.s > ask.s && m.s < first.s).length >= PAGE
  }

  /**
   * After a check that counted: each ask that a check has read is in a ticket that waits, unless it is answered or finished. What no
   * check has read of the time before the window, the app offers, or reads for a click; but not what the user left, and nothing that is
   * over 14 days old. And with nothing ahead any more, no ticket waits for something that was answered, as far as both were read.
   * Where the window starts is taken from the log, as a restart does.
   */
  function judge(startedAt: number): void {
    keepsWords()
    const isAll = start >= startedAt
    const all = threads()
    const waiting = all.filter((t) => t.waits)
    const known = slack.filter((m) => m.s <= startedAt)
    judgeGroups(all, known)
    for (const m of known.filter((x) => isAsk(x) && wasRead.has(x) && !finished.has(x.s) && !answered(x, (a) => a.s <= now))) {
      // Of a thread in a channel the latest ask speaks for the older ones.
      const later = !isDm(m) && asksIn.get(threadOfSaid(m))!.some((x) => x.s > m.s && x.s <= startedAt)
      if (isTakenForApp(m)) {
        hiddenOnce.add(m)
        continue
      }
      if (hiddenOnce.delete(m) && waiting.some((t) => has(t, m))) returned++
      if (!later && !waiting.some((t) => has(t, m))) wrong.add(`an ask is hidden: ${isDm(m) ? 'direct' : 'channel'}${m.thread === undefined ? '' : ', in a thread'}`)
    }
    for (const m of known) {
      if (m.s <= START || m.s >= start || m.s < startedAt - 14 * DAY || wasRead.has(m) || left.has(m)) continue
      if (!isKept(m) || !watcher.status().older) wrong.add('a day was passed over without a word')
    }
    for (const t of all) {
      const its = [...saidIn(t)]
      if (!its.some(isDm) && !its.some((m) => m.wasTaken || isMeant(m) || (m.mentions && m.group && !m.mine && !m.app) || asksIn.has(threadOfSaid(m)))) wrong.add('a ticket for a thread that does not mention the user')
      if (t.waits && !its.some(isAsk)) wrong.add('a ticket waits without a message that asks')
      // One that is attached goes along with another one's row, and one of an app was made while nobody could tell that it is one.
      if (t.slack === t.ticket.slack && its.some(isMeant) && !its.some((m) => isAsk(m) || isGroupTag(m) || m.app)) wrong.add('a ticket for nothing but thanks')
    }
    if (!isAll) return
    for (const t of waiting) {
      const its = [...saidIn(t)].filter((m) => m.s <= startedAt && isAsk(m))
      // One that no check has read, as it is from before the first check ever or of a day that is still offered, was left or is too old,
      // comes up as the first message of a thread: its old answer is in no search.
      if (its.some((m) => !wasRead.has(m) || withoutAnswers.has(m) || isBeyond(m))) continue
      // Those of before the first check were looked for once.
      if (its.every((m) => answered(m, (a) => a.s <= START || wasRead.has(a)))) wrong.add(`a ticket waits for nothing: ${its.some(isDm) ? 'direct' : 'channel'}`)
    }
  }

  const INTERVAL = defaultSettings.watcherIntervalMin * MIN
  /** The day before the first check of today that got through, since the Mac woke up or the app started. */
  let newestDay: { from: number; to: number } | undefined
  /** While the Mac is awake and Slack answers, a check looks at each new message that starts within two intervals of it. */
  function isLate(): void {
    for (const m of slack) {
      if (m.s >= calmSince && m.s <= now && (lookedAt.get(m) ?? now) - m.s > 2 * INTERVAL) wrong.add('a new message waited for more than two intervals')
    }
  }
  /** And what came in the day before that is looked at before anything older, as far as Slack answers. */
  function isPassedOver(before: number): void {
    if (!newestDay || hadTrouble || before > newestDay.from) return
    if (slack.some((m) => m.s >= newestDay!.from && m.s <= newestDay!.to && !lookedAt.has(m))) wrong.add('an older day came before the last one')
  }

  const fetched: Record<Fetched, number> = { read: 0, unreadable: 0, missing: 0, failed: 0 }
  let timer: { fn: () => void; at: number } | undefined
  let running: { endsAt: number; end(): Promise<void> } | undefined
  let lookedBack = false
  /** Counts the starts of the app: what an earlier one left behind saves nothing more. */
  let app = 0
  const flush = async (): Promise<void> => {
    for (let i = 0; i < 25; i++) await Promise.resolve()
  }

  function launch(): Watcher {
    calmSince = now
    hadTrouble = false
    isCut14 = false
    newestDay = undefined
    const mine = ++app
    return createWatcher({
      presence: { isOnline: () => true, idleState: () => 'active', onResume: () => () => undefined },
      settings: async () => ({ ...defaultSettings, slackScope: 'all', watcherEnabled: true, teamHandles: [GROUP] }),
      jiraApiEnabled: async () => true,
      tracked: async () => trackedThreads(visibleTickets(tickets)),
      state: { read: async () => ({ tools: [], lookedBack }), setLookedBack: async () => void (lookedBack = true) },
      slackScope: 'all',
      groups,
      older: createOlderDays({ ...(kept !== undefined && { kept: JSON.parse(kept) as KeptOlder }), save: (k) => void (mine === app && (kept = JSON.stringify(k))) }),
      ...(began !== undefined && { lastBeganAt: began }),
      began: (at) => void (mine === app && (began = at)),
      now: () => now * 1000,
      setTimer: (fn, ms) => {
        const its = { fn, at: now + ms / 1000 }
        timer = its
        return () => {
          if (timer === its) timer = undefined
        }
      },
      lastCheckAt: logged,
      record: (r) => {
        if (movesWindow(r)) logged = r.readUpTo ?? r.startedAt
        start = Math.max(start, logged / 1000)
        if (start >= r.startedAt / 1000) isCut14 = false
      },
      runner: { start: begin }
    })
  }

  /** The window was cut, and has not caught up since: the status says so all the time. */
  let isCut14 = false
  /** What is to be looked at once the watcher has heard of the check that ended. */
  let due: (() => void) | undefined
  async function begin(o: CheckOptions): Promise<CheckRun> {
    const startedAt = now
    // Each older day is a check that the user pays for.
    const isOlder = o.after + 2 * MIN < Math.floor(start)
    if (isOlder && !watcher.status().older?.reading) wrong.add('an older day was read without a click')
    // While one is read the window stays where it is.
    if (!isOlder && startedAt - start > 3 * DAY + HOUR) {
      isCut14 ||= startedAt - start > 14 * DAY + HOUR
      start = startedAt - 3 * DAY
    }
    if (/@thread|@unq|teams/i.test(o.prompt) || (o.lookBack !== undefined && o.lookBack < START - DAY)) wrong.add('a check of Slack looks for something in Teams')
    const before = Number(/before parameter: in a\) and b\) to (\d+)/.exec(o.prompt)?.[1] ?? startedAt)
    const found = said()
    const chance = world.flaky ? random() : 1
    // Without a connector nobody finds anything, and so nobody hears who is an app. That held for one way alone, and the other seemed to know.
    const isAway = chance >= 0.08 && chance < 0.2
    const alone = world.courier && !isAway ? await fetchAlone(o, found, keptApps, random, world.courier) : undefined
    // What the app cannot read, Claude copies: the same window once more.
    if (alone?.how === 'unreadable') {
      // What the first run has found out of apps and people stays known: it is one check.
      const { people, marked } = alone.apps.toKeep()
      keptApps.marked.push(...marked)
      keptApps.people = [...new Set([...keptApps.people, ...people])]
      for (const id of alone.met) known.add(id)
    }
    const nothing = { reports: [], apps: createSlackApps({ user: () => USER, ...keptApps }), met: new Set<string>(), conversations: [], searches: { isComplete: () => true, hasAnswers: () => true, hasLookedBack: () => false } }
    const model: Obeyed = isAway ? nothing : alone && alone.how !== 'unreadable' ? alone : obey(o, found, keptApps, world.careless ? random : undefined)
    const isLost = alone?.how === 'missing' || alone?.how === 'failed'
    if (alone) fetched[alone.how]++
    if (alone && alone.news.spared.length > 0) looks++
    if (alone) await groups.heard(o.courier!, alone.news)
    const reports = model.reports.sort(() => random() - 0.5)
    // The app would not count such a check, and make it again and again.
    if (!model.searches.isComplete()) wrong.add('the searches that the prompt asks for are not those that count')
    const ranOut = isTooMuch(o.after, before) || chance < 0.08
    const hasSlack = chance >= 0.2
    const isBroken = chance >= 0.2 && chance < 0.25
    if (before < startedAt) isPassedOver(before)
    let resolve: (r: WatcherRun) => void = () => undefined
    const done = new Promise<WatcherRun>((r) => (resolve = r))
    const id = `run-${startedAt}-${random()}`
    appsOf.set(id, model.apps)
    /** What the end of the run says of apps. */
    const finishReports = async (take: boolean): Promise<void> => {
      const end = await tools.finishReports(id, take)
      ofApps += end.fromApps?.messages ?? 0
      closed += end.closed?.length ?? 0
      const { people, marked } = model.apps.toKeep()
      keptApps.marked.push(...marked)
      keptApps.people = [...new Set([...keptApps.people, ...people])]
      for (const id of model.met) known.add(id)
      appsOf.delete(id)
    }
    const base = { id, startedAt: startedAt * 1000, tools: [], slackItems: 0, jiraTickets: 0 }
    const finish = (r: Partial<WatcherRun>): void => {
      running = undefined
      resolve({ ...base, outcome: 'success', ...r })
    }
    running = {
      endsAt: startedAt + (ranOut ? 10 * MIN : between(30, 6 * MIN)),
      async end() {
        if (chance < 0.25 || isLost) {
          calmSince = now
          hadTrouble = true
        }
        if (ranOut || isBroken) {
          for (const r of reports.slice(0, Math.floor(random() * reports.length))) await apply(r, id)
          await finishReports(false)
          return finish({ outcome: ranOut ? 'timeout' : 'failed', error: 'x', slackRead: false })
        }
        if (isLost) {
          await finishReports(false)
          return finish(alone?.how === 'failed' ? { outcome: 'failed', error: 'x', slackRead: false } : { slackRead: false, connectors: { slack: true, jira: true } })
        }
        if (!hasSlack) return finish({ slackRead: false, connectors: { slack: false, jira: true } })
        // From here on as the runner has it.
        const lacksAnswers = !model.searches.hasAnswers(model.conversations)
        if (lacksAnswers) lacking++
        const slackRead = !world.neverCounts && (!lacksAnswers || o.mayLackAnswers === true)
        for (const r of reports) await apply(r, id)
        await finishReports(slackRead)
        const seen = found.filter((m) => m.s >= o.after && m.s <= before)
        for (const m of seen) if (!lookedAt.has(m)) lookedAt.set(m, startedAt)
        if (slackRead) {
          counted++
          if (isOlder) older++
          for (const m of seen) {
            wasRead.add(m)
            if (lacksAnswers) withoutAnswers.add(m)
          }
          if (before === startedAt && startedAt - start > DAY + HOUR) newestDay ??= { from: startedAt - DAY, to: startedAt }
          due = () => judge(startedAt)
        }
        finish({
          slackRead,
          ...(lacksAnswers && { lacksAnswers }),
          ...(o.lookBack !== undefined && model.searches.hasLookedBack() && { lookedBack: true }),
          connectors: { slack: true, jira: true }
        })
      }
    }
    return { id, startedAt: startedAt * 1000, done, cancel: () => finish({ outcome: 'cancelled' }) }
  }

  /** How soon the user clicks: after minutes, some hours, or days. */
  const eagerness = pick([0.5, 0.1, 0.02])
  /** As the app does it, before anything else reads the tickets. */
  const merge = (): Promise<number> => mergeDuplicates(store, now * 1000)
  await merge()
  let watcher = launch()
  for (const period of awake) {
    now = Math.max(now, period.from)
    calmSince = now
    newestDay = undefined
    watcher.start()
    await flush()
    while (now < period.to || running) {
      const next = Math.min(running?.endsAt ?? Infinity, timer?.at ?? Infinity)
      // Stopped after failures in a row: the user resumes it. With days it cannot read that must not happen by itself.
      if (next === Infinity) {
        if (!world.flaky) wrong.add('the watcher stopped')
        calmSince = now
        watcher.start()
        await flush()
        continue
      }
      now = Math.max(now, next)
      if (running && running.endsAt <= now) {
        await running.end()
        await flush()
        isLate()
        due?.()
        due = undefined
        const { state, message } = watcher.status()
        if (isCut14 && (state === 'idle' || state === 'checking') && !message?.includes('were not read')) wrong.add('a cut was not named')
      } else if (timer) {
        const { fn } = timer
        timer = undefined
        if (random() < 0.03) {
          watcher.stop()
          await merge()
          watcher = launch()
          watcher.start({ atLaunch: true })
        } else fn()
      }
      await flush()
      const offer = watcher.status().older
      if (offer && random() < (offer.reading ? 0.002 : eagerness / 20)) {
        for (const m of slack) if (isKept(m)) left.add(m)
        watcher.olderDays('leave')
        await flush()
      } else if (offer && !offer.reading && random() < eagerness) {
        watcher.olderDays('read')
        await flush()
      }
      if (random() < 0.04) {
        const t = pick([...visibleTickets(tickets).filter((x) => !ofTeams().includes(x)), undefined])
        if (!t || t.done) continue
        for (const ref of slackRefs(t)) {
          const its = [...saidIn({ slack: ref })]
          const latest = Math.max(...its.map((m) => m.s))
          for (const m of slack) if (its.includes(m) || (!isDm(m) && its.some((x) => threadOfSaid(x) === threadOfSaid(m)) && m.s <= latest)) finished.add(m.s)
        }
        tickets = tickets.map((x) => (x.id === t.id ? markDone(x, now * 1000) : x))
      }
    }
  }
  watcher.stop()
  if (JSON.stringify(ofTeams()) !== JSON.stringify(teamsAtFirst) || teamsAtFirst.some((t) => !visibleTickets(tickets).some((x) => x.id === t.id))) wrong.add('a check of Slack changed a ticket from Teams')
  return { wrong: [...wrong], counted, older, lacking, attached: threads().filter((t) => t.slack !== t.ticket.slack).length, ofApps, closed, returned, looks, fetched, ofGroup }
}

/** More of them with `TD_HISTORIES=1500 npx vitest run --testTimeout 900000 ...`. */
const HISTORIES = Number(process.env['TD_HISTORIES'] ?? 60)

describe('a model that does what the prompt says', () => {
  it.each<[string, World]>([
    ['with days that are too much for one check', {}],
    ['with days that no check gets through', { badDays: true }],
    ['with checks that fail at random', { flaky: true }],
    ['with all of it', { flaky: true, badDays: true }],
    ['with checks that never count', { neverCounts: true }],
    ['with a careless model', { careless: true, badDays: true }],
    ['with threads that are attached to a ticket', { work: true }],
    ['with attached threads, checks that fail at random and a careless model', { work: true, flaky: true, careless: true }],
    ['with attached threads and a careless model', { work: true, careless: true }],
    ['with tickets from Teams beside those of Slack', { teams: true, work: true }],
    ['with a model that only makes the calls', { courier: { forgets: 0, spoils: 0, fails: 0 }, work: true, badDays: true }],
    ['with one that leaves calls out, answers that cannot be read, and runs that end in the middle', { courier: { forgets: 0.02, spoils: 0.01, fails: 0.05 }, work: true, flaky: true }]
  ])('hides no ask, leaves nothing waiting that was answered, and never lets today wait: %s', async (_n, world) => {
    const runs: Array<{ seed: number } & Awaited<ReturnType<typeof simulate>>> = []
    // Side by side, but not thousands of them: those take several times as long each.
    for (let from = 0; from < HISTORIES; from += 60) {
      const seeds = Array.from({ length: Math.min(60, HISTORIES - from) }, (_, i) => from + i)
      runs.push(...(await Promise.all(seeds.map(async (seed) => ({ seed, ...(await simulate(seed, world)) })))))
    }
    expect(runs.filter((r) => r.wrong.length > 0).map((r) => `seed ${r.seed}: ${r.wrong.join('; ')}`)).toEqual([])
    // It would also find nothing if no check read anything.
    const sum = (of: (r: (typeof runs)[number]) => number): number => runs.reduce((n, r) => n + of(r), 0)
    if (!world.neverCounts) {
      expect(sum((r) => r.counted)).toBeGreaterThan(30 * HISTORIES)
      expect(sum((r) => r.older)).toBeGreaterThan(HISTORIES)
    }
    expect(sum((r) => r.lacking) > 0).toBe(world.careless === true || (world.courier?.forgets ?? 0) > 0)
    // A courier that does as it is told needs no other way.
    if (world.courier) expect((['read', 'unreadable', 'missing', 'failed'] as const).map((how) => sum((r) => r.fetched[how]) > 0)).toEqual([true, ...Array<boolean>(3).fill(world.courier.fails > 0)])
    expect(sum((r) => r.ofApps)).toBeGreaterThan(HISTORIES)
    // Once or twice in 60 histories: too seldom to be asked of each world.
    if (!world.courier) expect(sum((r) => r.closed)).toBeGreaterThan(0)
    if (!world.neverCounts) expect(sum((r) => r.returned)).toBeGreaterThan(0)
    if (!world.neverCounts) for (const why of ['there', 'answered', 'user', 'old'] as const) expect(sum((r) => r.ofGroup[why]), why).toBeGreaterThan(0)
    if (world.courier) expect(sum((r) => r.looks)).toBeGreaterThan(HISTORIES / 3)
    // Where checks fail or days cannot be read fewer come together, whoever copies: with threads alone it is 305 the old way, as it was when a
    // group counted as the user. A check that only makes the calls seldom reads a thread for a tag of a group, and so may not see the key of a
    // Jira ticket in another message of it: 239, and 252 if it always read them. A mention of the user is found by its own search, wherever it is.
    // In 360 histories the old way has 5.0 in each, before and since: a yardstick has to stand far enough below what chance gives.
    if (world.work) expect(sum((r) => r.attached)).toBeGreaterThan((world.courier ? 3 : 4) * HISTORIES)
  })
})
