// After some days away the newest day is read first. A question from the days before it is found later than its answer then, and the
// check that finds it is the only one that knows what to look for: what comes after it may be hours away, or never come. Each way in
// which a check reads Slack, with the real watcher, prompts and tool of the app.
import { describe, expect, it } from 'vitest'
import { visibleTickets } from '@shared/sameWork'
import { isWaiting } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { createToolHandlers } from '../../src/main/ipc'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import type { TicketStore } from '../../src/main/store/ticketStore'
import { trackedThreads } from '../../src/main/watcher/checkPrompt'
import { fetchParts } from '../../src/main/watcher/courierPrompt'
import { createSlackCourier } from '../../src/main/watcher/slackCourier'
import { obeyCourier, search, type Written } from '../shared/courier'
import { createWorld, DAY, HOUR, MIN, NOW, type Check } from './watcherWorld'

const USER = 'U0123ABCD'
const tsAt = (ms: number): string => `${Math.floor(ms / 1000)}.000100`
/** In days from the first check after the absence. */
const said = (day: number, text: string, over: Partial<Written> = {}): Written => ({ channelId: 'D0123ABCD', place: 'DM', ts: tsAt(NOW + day * DAY), author: 'Jane', authorId: 'U0999WXYZ', text, ...over })
const mine = (day: number, text: string, over: Partial<Written> = {}): Written => said(day, text, { author: 'me', authorId: USER, mine: true, ...over })

/** Claude only makes the calls, and the app reads the answers itself. */
async function fetched(c: Check, all: Written[]): Promise<InboxItemInput[]> {
  const asked = { ...c.opts.courier!, user: USER }
  const courier = createSlackCourier(asked)
  const how = await fetchParts({ now: asked.now, slack: { asked, courier } }, async (prompt) => {
    obeyCourier(prompt, { all, heard: (kind, input, text, error) => (courier.answered(kind === 'search' ? asked.searchTool : asked.threadTool, input, [text], error), false) })
    return true
  })
  expect(how.slack).toBe('read')
  return courier.reports()
}

/** Claude searches and copies what the prompt says: here of direct messages alone. */
async function copied(c: Check, all: Written[]): Promise<InboxItemInput[]> {
  const of = (re: RegExp): string | undefined => re.exec(c.opts.prompt)?.[1]
  const after = of(/\bafter parameter set to (\d+)/)!
  const direct = search(all, { after, before: of(/before parameter: in a\) and b\) to (\d+)/), filters: 'to:me' }).found
  const own = search(all, { after, before: of(/before parameter: .*, in c\) to (\d+)/), filters: 'from:me' }).found
  const listed = [...c.opts.prompt.matchAll(/^(D\w+)\/\d{10}\.\d{6}, direct messages$/gm)].map(([, id]) => id!)
  const places = [...new Set([...direct.map((m) => m.channelId), ...listed.filter((id) => own.some((m) => m.channelId === id))])]
  const answersAfter = of(/^d\) For each conversation .*, after set to (\d+), sort timestamp, sort_dir asc, one page/m)
  return places.map((id) => {
    const answers = answersAfter === undefined ? [] : search(all, { after: answersAfter, filters: `from:me in:<#${id}>`, sort_dir: 'asc' }).found
    const its = [...new Set([...direct, ...own, ...answers])].filter((m) => m.channelId === id).sort((a, b) => (a.ts < b.ts ? -1 : 1))
    const about = its.findLast((m) => !m.mine) ?? its.at(-1)!
    return { channel: 'x', author: about.author, permalink: `https://x.slack.com/archives/${id}/p${about.ts.replace('.', '')}`, threadTs: '', text: about.text, messages: its.map(({ ts, author, text, mine: isMine }) => ({ ts, author, text, ...(isMine && { mine: true }) })) }
  })
}

describe.each([['Claude only makes the calls', fetched], ['Claude copies', copied]])('%s', (_name, read) => {
  /** The app with this Slack, and what waits in its list. */
  function openApp(all: Written[], o: { away: number; ends?: (c: Check) => { outcome: 'timeout'; slackRead: false } | undefined }) {
    let tickets: Ticket[] = []
    const store = {
      listAll: async () => tickets,
      get: async (id: string) => tickets.find((t) => t.id === id),
      add: async (t: Ticket) => ((tickets = [...tickets, t]), t),
      note: () => undefined,
      update: async (id: string, fn: (t: Ticket) => Ticket) => {
        const next = fn(tickets.find((t) => t.id === id)!)
        tickets = tickets.map((t) => (t.id === id ? next : t))
        return next
      }
    } as Partial<TicketStore> as TicketStore
    const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => w.now(), mentionIds: () => ({ users: [USER], groups: [] }) })
    const w = createWorld({
      away: o.away,
      takes: MIN,
      tracked: () => trackedThreads(visibleTickets(tickets)),
      async ends(c) {
        const failed = o.ends?.(c)
        if (failed) return failed
        for (const r of await read(c, all.filter((m) => m.ts <= tsAt(c.at)))) await tools.addToInbox(r, { sessionId: 'run' })
        return {}
      }
    })
    return { w, has: () => visibleTickets(tickets).length, waiting: () => visibleTickets(tickets).filter(isWaiting).map((t) => t.title) }
  }

  const QUESTION = said(-2.5, 'Can you look at the export?')
  const ANSWER = mine(-0.5, 'It works again.')

  it('a question that the user has answered since does not wait when it is found, so nothing alerts for it', async () => {
    const { w, has, waiting } = openApp([QUESTION, ANSWER], { away: 3 * DAY })
    await w.launch()
    await w.pass(2.5 * MIN)
    // Today, the day of the question, and the one after it, which is not over yet.
    expect(w.windows()).toEqual(['1 to 0', '3 to 2', '2 to 1'])
    expect(w.checks.map((c) => c.isRead)).toEqual([true, true, undefined])
    expect(has()).toBe(1)
    expect(waiting()).toEqual([])
  })

  it('nor does it wait for good when the app is closed then, and the days after it are never read', async () => {
    const { w, has, waiting } = openApp([QUESTION, ANSWER], { away: 3 * DAY })
    await w.launch()
    await w.pass(2.5 * MIN)
    w.quit()
    await w.sleep(6 * DAY)
    await w.launch()
    await w.pass(20 * MIN)
    expect(w.status().older).toBeDefined()
    await w.answer('leave')
    await w.pass(1 * HOUR)
    expect(has()).toBe(1)
    expect(waiting()).toEqual([])
  })

  it('nor when its day is too much for one check, and is read in parts on the day after', async () => {
    // The question is in the first part. The user answers between two checks of today, which leave no hole.
    const isStuck = (c: Check): boolean => c.until < NOW && c.at < NOW + 1 * DAY
    const { w, has, waiting } = openApp([said(-1.7, 'Can you look at the export?'), mine(0.3, 'It works again.')], { away: 1.8 * DAY, ends: (c) => (isStuck(c) ? { outcome: 'timeout', slackRead: false } : undefined) })
    for (const asleep of [0, 0.5 * DAY, 0.65 * DAY]) {
      await w.sleep(asleep)
      await w.launch()
      await w.pass(2.5 * MIN)
      if (asleep < 0.6 * DAY) w.quit()
    }
    await w.pass(1 * HOUR)
    // All of it is read by now, without a click, and the question in a check that ended before the days that were read already.
    const old = w.checks.filter((c) => c.isRead && c.until < NOW)
    expect(old.length).toBeGreaterThan(1)
    expect([old[0]!.since < NOW - 1.7 * DAY, old[0]!.until > NOW - 1.7 * DAY, old.at(-1)!.until > NOW - 1.01 * DAY]).toEqual([true, true, true])
    expect(w.status()).not.toHaveProperty('older')
    expect(has()).toBe(1)
    expect(waiting()).toEqual([])
  })

  it('and one that nobody has answered waits, whatever the user wrote to others', async () => {
    const { w, waiting } = openApp([QUESTION, mine(-0.5, 'On my way.', { channelId: 'D0999WXYZ' })], { away: 3 * DAY })
    await w.launch()
    await w.pass(1 * HOUR)
    expect(waiting()).toEqual(['Jane: Can you look at the export?'])
  })
})
