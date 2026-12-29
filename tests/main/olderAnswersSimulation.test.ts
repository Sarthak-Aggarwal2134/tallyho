// Two weeks away, and the older days are read at once, after some hours, or a week later. In between the user goes on writing in
// Slack: what was asked in an older day may be answered in a day that was read long before it. An invented Slack, the real watcher
// and prompt, and a model that does what the prompt says, but now and then forgets the search for the answers. Its searches go
// through the app's own classifier, and its reports through the app's own tool. No ticket may wait for what was answered, but of a
// day that counted without that search in the end, which the check's log row says.
import { describe, expect, it } from 'vitest'
import { visibleTickets } from '@shared/sameWork'
import { isWaiting, openAsks } from '@shared/slackThread'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { createToolHandlers } from '../../src/main/ipc'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import type { TicketStore } from '../../src/main/store/ticketStore'
import { trackedThreads } from '../../src/main/watcher/checkPrompt'
import { createSlackSearches } from '../../src/main/watcher/slackSearches'
import { seeded } from '../shared/random'
import { createWorld, DAY, HOUR, MIN, NOW, type Check } from './watcherWorld'

interface Said {
  /** In Unix seconds. */
  s: number
  channelId: string
  thread?: number
  mine: boolean
}

const USER = 'U0123ABCD'
const TOOL = 'mcp__claude_ai_Slack__slack_search_public_and_private'
const PAGE = 20
const tsOf = (s: number): string => `${s}.000100`
const isDm = (m: Pick<Said, 'channelId'>): boolean => m.channelId.startsWith('D')
const threadOf = (m: Said): string => `${m.channelId}/${tsOf(m.thread ?? m.s)}`
const linkOf = (m: Said): string => `https://x.slack.com/archives/${m.channelId}/p${tsOf(m.s).replace('.', '')}${m.thread === undefined ? '' : `?thread_ts=${tsOf(m.thread)}&cid=${m.channelId}`}`
const messageOf = (m: Said): SlackMessage => ({
  ts: tsOf(m.s),
  author: m.mine ? 'me' : 'Jane',
  text: `${!m.mine && !isDm(m) ? `<@${USER}> ` : ''}message ${m.s}`,
  ...(m.mine && { mine: true }),
  ...(!m.mine && !isDm(m) && { mentionsMe: true }),
  ...(m.thread !== undefined && { threadTs: tsOf(m.thread) })
})
/** By the design: a message of the user's answers what is before it in each scope it is in; the first one of a thread is in both. */
const answers = (mine: Said, ask: Said): boolean =>
  mine.mine && mine.s > ask.s && mine.channelId === ask.channelId && (mine.thread === undefined ? isDm(ask) && ask.thread === undefined : mine.thread === (ask.thread ?? ask.s))

interface Scenario {
  /** From the first check after the absence until the click. */
  clickAfter: number
  ownPerDay: number
  /** How often the model leaves the searches for the answers out. */
  skips: number
}

async function simulate(seed: number, { clickAfter, ownPerDay, skips }: Scenario): Promise<{ hidden: number; waiting: number; forNothing: number; inThread: number; neverRead: number; lacking: number; skipped: number; older: number }> {
  const random = seeded(seed)
  const between = (from: number, to: number): number => Math.floor(from + random() * (to - from))
  const pick = <T>(all: T[]): T => all[Math.floor(random() * all.length)]!
  const [from, end] = [Math.floor((NOW - 14 * DAY) / 1000), Math.floor((NOW + clickAfter + 6 * HOUR) / 1000)]
  const conversations = Array.from({ length: 24 }, (_, i) => `D012345${String(i).padStart(2, '0')}`)
  const slack: Said[] = []
  const say = (m: Said): void => {
    while (slack.some((x) => x.s === m.s)) m.s++
    if (m.s < end) slack.push(m)
  }
  for (let s = from + 60; s < end; s += Math.floor(between(HOUR, 14 * HOUR) / 1000)) {
    const isDirect = random() < 0.6
    const channelId = isDirect ? pick(conversations) : 'C0123ABCD'
    const root = random() < 0.35 ? slack.findLast((m) => m.channelId === channelId && m.thread === undefined && !m.mine) : undefined
    const ask: Said = { s, channelId, mine: false, ...(root && { thread: root.s }) }
    say(ask)
    if (random() < 0.15) continue
    // At once, on another day, or a week later; in a conversation outside a thread or in one.
    const delay = pick([between(MIN, 3 * HOUR), between(DAY, 3 * DAY), between(4 * DAY, 12 * DAY)]) / 1000
    say({ s: ask.s + Math.floor(delay), channelId, mine: true, ...((!isDirect || random() < 0.3) && { thread: ask.thread ?? ask.s }) })
  }
  // What else the user writes: to a few people, in threads there too. An answer to one of the others lies far behind all that.
  for (let n = 0; n < (ownPerDay * (end - from) * 1000) / DAY; n++) {
    const channelId = conversations[Math.floor(random() * random() * 6)]!
    const s = between(from, end)
    const root = random() < 0.2 ? slack.filter((m) => m.channelId === channelId && m.thread === undefined && m.s < s).at(-1) : undefined
    say({ s, channelId, mine: true, ...(root && { thread: root.s }) })
  }
  slack.sort((a, b) => a.s - b.s)

  let tickets: Ticket[] = []
  const store = {
    listAll: async () => tickets,
    get: async (id: string) => tickets.find((t) => t.id === id),
    add: async (t: Ticket) => ((tickets = [...tickets, t]), t),
    upsert: async (t: Ticket) => void (tickets = [...tickets.filter((x) => x.id !== t.id), t]),
    note: () => undefined,
    update: async (id: string, fn: (t: Ticket) => Ticket) => {
      const next = fn(tickets.find((t) => t.id === id)!)
      tickets = tickets.map((t) => (t.id === id ? next : t))
      return next
    }
  } as Partial<TicketStore> as TicketStore
  const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => w.now(), mentionIds: () => ({ users: [USER], groups: [] }) })

  let skipped = 0
  const readAt = new Map<Said, number>()
  /** Of a day that counted without the search for the answers. */
  const withoutAnswers = new Set<Said>()
  /** What the model does with this prompt. */
  async function obey(c: Check): Promise<{ slackRead: boolean; lacksAnswers?: boolean }> {
    const p = c.opts.prompt
    const numberOf = (re: RegExp): number | undefined => (re.test(p) ? Number(re.exec(p)![1]) : undefined)
    const searches = createSlackSearches({ after: c.opts.after, groups: [], users: [USER], ...(c.opts.answersAfter !== undefined && { answersAfter: c.opts.answersAfter }) })
    let calls = 0
    const search = (input: Record<string, unknown>, finds: (m: Said) => boolean): Said[] => {
      const id = String(++calls)
      searches.called(id, TOOL, { sort: 'timestamp', ...input })
      searches.answered(id, undefined)
      return slack.filter((m) => m.s <= c.at / 1000 && m.s >= Number(input['after']) && m.s <= Number(input['before'] ?? Infinity) && finds(m))
    }
    const after = numberOf(/\bafter parameter set to (\d+)/)!
    const before = numberOf(/before parameter: in a\) and b\) to (\d+)/)
    const ownBefore = numberOf(/before parameter: .*, in c\) to (\d+)/)
    const a = search({ after, before, keywords: [`<@${USER}>`] }, (m) => !m.mine && !isDm(m))
    const b = search({ after, before, filters: 'to:me', channel_types: 'im' }, (m) => !m.mine && isDm(m))
    const own = search({ after, before: ownBefore, filters: 'from:me' }, (m) => m.mine)
    const list = [...p.matchAll(/^([A-Z0-9]+)\/(\d{10}\.\d{6})(.*)$/gm)].map(([, channelId, ts, kind]) => ({ id: `${channelId}/${ts}`, channelId: channelId!, isWhole: kind!.startsWith(', direct messages') }))
    const inThread = (id: string): Said[] => slack.filter((m) => m.s <= c.at / 1000 && (threadOf(m) === id || `${m.channelId}/${tsOf(m.s)}` === id))
    const toRead = new Set([...a.map(threadOf), ...b.filter((m) => m.thread !== undefined).map(threadOf), ...list.filter((t) => !t.isWhole && own.some((m) => threadOf(m) === t.id)).map((t) => t.id)])
    const found = new Set([...a, ...b, ...own])
    const direct = new Set([
      ...b.map((m) => m.channelId),
      ...list.filter((t) => t.isWhole && own.some((m) => m.channelId === t.channelId)).map((t) => t.channelId),
      ...[...toRead].filter((id) => id.startsWith('D')).map((id) => id.split('/')[0]!)
    ])
    const answersAfter = numberOf(/^[de]\) For each conversation .*, after set to (\d+), sort timestamp, sort_dir asc, one page/m)
    if (answersAfter !== undefined && direct.size > 0) {
      const limit = numberOf(/For more than (\d+) such conversations/)!
      if (random() < skips) skipped++
      else if (direct.size > limit) search({ after: answersAfter, filters: 'from:me', channel_types: 'im' }, (m) => m.mine && isDm(m)).slice(-100).forEach((m) => found.add(m))
      else for (const id of direct) search({ after: answersAfter, filters: `from:me in:<#${id}>`, channel_types: 'im', sort_dir: 'asc' }, (m) => m.mine && m.channelId === id).slice(0, PAGE).forEach((m) => found.add(m))
    }
    const report = async (all: Said[], asks: (m: Said) => boolean): Promise<void> => {
      const about = all.findLast((m) => found.has(m) && asks(m)) ?? all.at(-1)!
      const item: InboxItemInput = { channel: 'x', author: messageOf(about).author, permalink: linkOf(about), threadTs: '', text: messageOf(about).text, messages: all.map(messageOf) }
      await tools.addToInbox(item, { sessionId: 'run' })
    }
    for (const id of toRead) {
      if (id.startsWith('D')) continue
      const all = inThread(id)
      const kept = new Set([all[0], all.findLast((m) => m.mine), all.findLast((m) => !m.mine), ...all.toReversed()].filter((m) => m !== undefined).slice(0, 30))
      await report(all.filter((m) => kept.has(m)), (m) => !m.mine)
    }
    for (const id of direct) {
      const all = [...new Set([...[...found].filter((m) => m.channelId === id), ...[...toRead].filter((t) => t.startsWith(`${id}/`)).flatMap(inThread)])].sort((x, y) => x.s - y.s)
      for (let i = 0; i < all.length; i += 30) await report(all.slice(i, i + 30), (m) => !m.mine)
    }
    // As the runner has it: the third time that a click lacks these searches the day counts without them, and so do those after it.
    const lacksAnswers = !searches.hasAnswers([...direct])
    const slackRead = searches.isComplete() && (!lacksAnswers || c.opts.mayLackAnswers === true)
    if (slackRead && lacksAnswers) for (const m of slack) if (!m.mine && m.s >= after && m.s <= before!) withoutAnswers.add(m)
    if (slackRead) for (const m of slack) if (!m.mine && m.s >= after && m.s <= (before ?? c.at / 1000)) readAt.set(m, c.at / 1000)
    return { slackRead, ...(lacksAnswers && { lacksAnswers }) }
  }

  const w = createWorld({ away: 14 * DAY, takes: () => between(MIN, 3 * MIN), ends: obey, tracked: () => trackedThreads(visibleTickets(tickets)) })
  await w.launch()
  await w.pass(15 * MIN)
  // The app is open for some hours a day until then.
  for (let left = clickAfter - 15 * MIN; left > 0; ) {
    const open = Math.min(left, 9 * HOUR)
    await w.pass(open)
    left -= open
    if (left > 0) await w.sleep(Math.min(left, 15 * HOUR))
    left -= Math.min(Math.max(left, 0), 15 * HOUR)
  }
  if (w.status().older) await w.answer('read')
  for (let i = 0; i < 300 && w.status().older?.reading; i++) await w.pass(MIN)
  await w.pass(25 * MIN)

  const last = w.checks.findLast((c) => c.isRead && c.until === c.at)!.at / 1000
  const isAnswered = (ask: Said): boolean => slack.some((m) => m.s < last && answers(m, ask))
  const shown = visibleTickets(tickets).filter((t) => t.slack && isWaiting(t))
  const open = shown.flatMap((t) => openAsks(t.slack!).map((o) => ({ t, ask: slack.find((m) => tsOf(m.s) === o.ts && linkOf(m).includes(new URL(t.slack!.permalink).pathname.split('/')[2]!))! })))
  // Each question by itself: one that is really open in the same conversation would hide it.
  const answered = open.map((x) => x.ask).filter(isAnswered)
  // A new reply brings the first message of its thread along, also one of a day that no check has read, as it is too old or still
  // offered. Its answer is in no search then.
  const neverRead = answered.filter((ask) => !readAt.has(ask)).length
  // What remains by design: one page has the user's first messages after the day. When all of them went into other threads of that
  // conversation, a reply in the thread of this question may come after them.
  const isBeyond = (ask: Said): boolean => {
    const first = slack.find((m) => answers(m, ask))!
    return isDm(ask) && first.thread !== undefined && slack.filter((m) => m.mine && m.channelId === ask.channelId && m.s > ask.s && m.s < first.s).length >= PAGE
  }
  const lacking = answered.filter((ask) => withoutAnswers.has(ask)).length
  const inThread = answered.filter((ask) => readAt.has(ask) && !withoutAnswers.has(ask) && isBeyond(ask)).length
  const forNothing = answered.length - inThread - neverRead - lacking
  const hidden = [...readAt.keys()].filter((m) => !isAnswered(m) && m.s < last && !(!isDm(m) && slack.some((x) => !x.mine && x.s > m.s && threadOf(x) === threadOf(m))) && !open.some((x) => x.ask === m)).length
  return { hidden, waiting: shown.length, forNothing, inThread, neverRead, lacking, skipped, older: w.checks.filter((c) => c.opts.answersAfter !== undefined).length }
}

/** More of them with `TD_HISTORIES=300 npx vitest run --testTimeout 900000 ...`. */
const HISTORIES = Number(process.env['TD_HISTORIES'] ?? 6)

describe('no ticket waits for a question that was answered before the check', () => {
  const clicks: Array<[string, number]> = [['at once', 20 * MIN], ['after 9 hours', 9 * HOUR], ['after 3 days', 3 * DAY], ['after 7 days', 7 * DAY]]
  it.each(clicks.flatMap(([name, clickAfter]) => [20, 60].flatMap((ownPerDay) => [0, 0.15].map((skips) => [name, ownPerDay, skips, { clickAfter, ownPerDay, skips }] as const))))(
    'a click %s, %i own messages a day, the searches left out in %d of the days',
    async (_n, _own, _s, scenario) => {
      const runs: Array<Awaited<ReturnType<typeof simulate>>> = []
      for (let seed = 0; seed < HISTORIES; seed++) runs.push(await simulate(seed, scenario))
      const sum = (of: (r: (typeof runs)[number]) => number): number => runs.reduce((n, r) => n + of(r), 0)
      if (process.env['TD_COUNTS']) console.warn(JSON.stringify({ ...scenario, clickAfter: scenario.clickAfter / HOUR, waiting: sum((r) => r.waiting) / HISTORIES, forNothing: sum((r) => r.forNothing) / HISTORIES, inThread: sum((r) => r.inThread) / HISTORIES, neverRead: sum((r) => r.neverRead) / HISTORIES, lacking: sum((r) => r.lacking) / HISTORIES, hidden: sum((r) => r.hidden) }))
      expect(runs.map((r, seed) => `seed ${seed}: ${r.forNothing} for nothing, ${r.hidden} hidden`).filter((line) => !line.endsWith(': 0 for nothing, 0 hidden'))).toEqual([])
      expect(sum((r) => r.older)).toBeGreaterThan(3 * HISTORIES)
      if (scenario.skips > 0) expect(sum((r) => r.skipped)).toBeGreaterThan(0)
    }
  )
})
