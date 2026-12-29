import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { defaultSettings, type Settings } from '@shared/settings'
import { isToGroup } from '@shared/slackGroups'
import { createToolHandlers } from '../../src/main/ipc'
import { asReported } from '../../src/main/server/mcpTools'
import { createTicketStore } from '../../src/main/store/ticketStore'
import { toReadNow, trackedThreads } from '../../src/main/watcher/checkPrompt'
import { fetchParts, isOver } from '../../src/main/watcher/courierPrompt'
import { createSlackCourier } from '../../src/main/watcher/slackCourier'
import { createGroupDesk, noGroupFile } from '../../src/main/watcher/slackGroupFinds'
import { obeyCourier, type Written } from '../shared/courier'

// Invented. What it costs a user with two groups to know whether somebody has answered (docs/architecture/slack-groups.md): ten days of nine
// hours at the Mac, a check every twenty minutes, five tags a day, of which four are answered by somebody else some hours later, and two
// messages a day for the user himself.
const [ME, GROUPS] = ['U0EXAMPLE1', ['S0AEXAMPLE1', 'S09EXAMPLE2']]
const [SEARCH, THREAD] = ['mcp__s__slack_search_public_and_private', 'mcp__s__slack_read_thread']
const [MINUTE, HOUR, DAY] = [60, 3600, 86_400]
const START = 1_798_520_400
const DAYS = 10
const ts = (s: number): string => `${s}.000100`

let folder: string
beforeEach(async () => void (folder = await mkdtemp(join(tmpdir(), 'group-reads-'))))
afterEach(() => rm(folder, { recursive: true, force: true }))

function spoken(): Written[] {
  const all: Written[] = []
  const say = (s: number, over: Partial<Written> & { text: string }): void =>
    void all.push({ channelId: 'C0EXAMPLE1', place: '#deploys', ts: ts(s), author: 'Ravi Oduya', authorId: 'U0EXAMPLE2', ...over })
  for (let day = 0; day < DAYS; day++) {
    const morning = START + day * DAY
    for (let i = 0; i < 5; i++) {
      const s = morning + i * 95 * MINUTE + 7
      say(s, { text: `<!subteam^${GROUPS[i % 2]!}> number ${day * 5 + i}`, forGroup: true })
      if (i < 4) say(s + (1 + (i * day) % 5) * HOUR, { text: 'done', author: 'Mina Sato', authorId: 'U0EXAMPLE3', threadTs: ts(s) })
    }
    for (const at of [2, 6]) say(morning + at * HOUR + 11, { text: `<@${ME}> can you look?`, author: 'Mina Sato', authorId: 'U0EXAMPLE3' })
  }
  return all.sort((a, b) => (a.ts < b.ts ? -1 : 1))
}

async function live(looks: boolean): Promise<{ checks: number; reads: number[]; threads: number; calls: number; rows: number; searches: number }> {
  const all = spoken()
  let now = START
  const settings: Settings = { ...defaultSettings, teamHandles: GROUPS }
  const store = createTicketStore(join(folder, String(looks)))
  const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => now * 1000, mentionIds: () => ({ users: [ME], groups: GROUPS }) })
  const desk = createGroupDesk({ file: noGroupFile(), tickets: () => store.listAll(), update: async (id, change) => void (await store.update(id, change)), settings: async () => settings, saveSettings: async () => undefined, onChanged: () => undefined, now: () => now * 1000, onError: () => undefined, setTimer: () => () => undefined })
  const reads = Array<number>(DAYS).fill(0)
  let [checks, threads, calls, rows, searches, since] = [0, 0, 0, 0, 0, START - HOUR]
  for (let day = 0; day < DAYS; day++) {
    for (now = START + day * DAY + 10 * MINUTE; now < START + day * DAY + 9 * HOUR; now += 20 * MINUTE) {
      const tracked = trackedThreads(await store.list())
      const work = await desk.forCheck({ ...settings, scope: 'all', hasReads: !looks || toReadNow(tracked).length > 0 })
      const asked = { scope: 'all' as const, now: now * 1000, since: since * 1000, teamHandles: GROUPS, tracked, ...work, searchTool: SEARCH, threadTool: THREAD, user: ME }
      const courier = createSlackCourier(asked)
      const how = await fetchParts({ now: now * 1000, slack: { asked, courier } }, async (prompt) => {
        obeyCourier(prompt, {
          all: all.filter((m) => Number(m.ts) <= now),
          me: ME,
          heard(kind, input, text, error) {
            calls++
            if (kind === 'search') searches++
            courier.answered(kind === 'search' ? SEARCH : THREAD, input, [text], error)
            return isOver(courier.state())
          }
        })
        return true
      })
      expect(how.slack).toBe('read')
      checks++
      reads[day]! += courier.spared().length
      threads += courier.spared().length
      await desk.heard(work, { finds: courier.tags(), isRead: true, spared: courier.spared() })
      for (const r of courier.reports()) await tools.addToInbox(asReported(r), { sessionId: 'w' })
      since = now
      rows += (await store.list()).filter((t) => isToGroup(t, now * 1000)).length
    }
  }
  return { checks, reads, threads, calls, rows: rows / checks, searches }
}

it('to know whether somebody has answered costs a user with two groups and five tags a day two threads more a day at most, and no search', async () => {
  const [without, withLooks] = [await live(false), await live(true)]
  expect([without.checks, without.threads, withLooks.checks]).toEqual([withLooks.checks, 0, without.checks])
  expect(Math.max(...withLooks.reads)).toBeLessThanOrEqual(2)
  expect(withLooks.threads).toBeLessThanOrEqual(2 * DAYS)
  expect([withLooks.searches, withLooks.calls - without.calls]).toEqual([without.searches, withLooks.threads])
  // And it is worth something.
  expect(withLooks.rows).toBeLessThan(without.rows)
}, 60_000)
