// A check that only fetches, with real processes: a stand-in for Claude Code makes the calls, and the app makes the reports of the answers.
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { COURIER, NO_COURIER } from '@shared/checkWays'
import type { Ticket } from '@shared/ticket'
import { JIRA_FIELDS } from '@shared/watcherTools'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { APP_TOOL } from '../../src/main/claude/prompts'
import { createToolHandlers } from '../../src/main/ipc'
import { startEventServer, type EventServer } from '../../src/main/server/eventServer'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { createCheckRunner, movesWindow, OTHER_USER, type CheckOptions, type CheckRunner } from '../../src/main/watcher/runner'
import { slotsOf, type CourierRequest } from '../../src/main/watcher/slackCourier'
import { createWatcherState } from '../../src/main/watcher/watcherState'
import { search, thread, type Written } from '../shared/courier'
import { profileOf } from '../shared/slackForms'
import { jiraPage, jiraRow, SITE_ID, siteId, siteRow, sites } from '../shared/jiraForms'

const SEARCH = 'mcp__claude_ai_Slack__slack_search_public_and_private'
const THREAD = 'mcp__claude_ai_Slack__slack_read_thread'
const PROFILE = 'mcp__claude_ai_Slack__slack_read_user_profile'
const ME = 'U0EXAMPLE1'
const now = 1_798_520_000_000
const S = now / 1000
const root: Written = { channelId: 'C0EXAMPLE1', place: '#web-shop', author: 'Jane Doe', authorId: 'U0EXAMPLE2', ts: `${S - 9000}.000100`, text: 'the shop is slow' }
const asked: Written = { ...root, ts: `${S - 600}.000100`, threadTs: root.ts, text: `<@${ME}> can you look?` }
const mine: Written = { ...root, author: 'Ann Lee', authorId: ME, mine: true, ts: `${S - 700}.000100`, text: 'nothing for me' }
const slack = [root, asked, mine]

interface Call {
  tool: string
  input: Record<string, unknown>
  text: string
  is_error?: boolean
}
const request: CourierRequest & { threadTool: string } = { scope: 'all', now, since: now - 1_200_000, teamHandles: [], tracked: [], searchTool: SEARCH, threadTool: THREAD }
const searchesFor = (id: string, all = slack): Call[] => slotsOf(request, id).map(({ input }) => ({ tool: SEARCH, input, text: search(all, input).text }))
/** Each runner is new, so its first check asks who the user is too. */
const who = (id = ME): Call => ({ tool: PROFILE, input: {}, text: profileOf(id) })
const searches: Call[] = [...searchesFor(ME), who()]
const input = { channel_id: root.channelId, message_ts: root.ts }
const read: Call = { tool: THREAD, input, text: thread(slack, input)!.text }
const old: CheckOptions = { scope: 'all', prompt: 'The old way.', systemPrompt: 'x', allowedTools: [SEARCH, THREAD, APP_TOOL('add_to_inbox')], after: S - 1320, courier: request }

let dir: string
let server: EventServer
let store: TicketStore
let runner: CheckRunner
let version = '2.1.355'
let noHooks = false
let clock = (): number => Date.now()
beforeEach(async () => {
  version = '2.1.355'
  noHooks = false
  clock = () => Date.now()
  toGroups.mockClear()
  dir = await mkdtemp(join(tmpdir(), 'td-courier-'))
  await writeFile(join(dir, 'claude'), `#!/bin/sh\nexec "${process.execPath}" "${join(__dirname, '../fake-claude/fake-claude-courier.mjs')}" "$@"\n`)
  await chmod(join(dir, 'claude'), 0o755)
  store = createTicketStore(join(dir, 'data'))
  const tools = createToolHandlers({ store, isWatcherSession: (s) => runner.isRunSession(s), now: () => now, mentionIds: (s) => runner.mentionIds(s), apps: (s) => runner.apps(s) })
  server = await startEventServer({ onEvent: () => undefined, tools })
  runner = createCheckRunner({
    claudeBinary: async () => join(dir, 'claude'),
    caps: async () => detectCapabilities(version),
    server,
    pluginDir: join(dir, 'plugin'),
    promptFile: join(dir, 'watcher.md'),
    cwd: join(dir, 'watcher'),
    now: () => clock(),
    state: createWatcherState(join(dir, 'state.json')),
    putIn: { report: (item, run) => tools.addToInbox(item, { sessionId: run }, true), list: (list, run) => tools.syncJira(list, { sessionId: run }, true) },
    finishReports: tools.finishReports,
    toGroups,
    env: { ...process.env, FAKE_C: join(dir, 'c.json') }
  })
})
afterEach(async () => {
  await server.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 5 })
})

interface Seen {
  prompt: string
  tools: string
  model: string | null
  effort: string | null
  hasAppTools: boolean
  isAtEnd: boolean
}
/** What the user's Slack groups hear of a check. */
const toGroups = vi.fn(async () => undefined)
async function check(runs: Call[][], o: CheckOptions = old, refuses?: string) {
  await writeFile(join(dir, 'c.json'), JSON.stringify({ runs, seen: [], refuses, noHooks }))
  const started = await runner.start(o)
  const run = await started.done
  return { run, id: started.id, seen: (JSON.parse(await readFile(join(dir, 'c.json'), 'utf8')) as { seen: Seen[] }).seen, tickets: await store.listAll() }
}

describe('a check that only fetches', () => {
  it('makes the reports itself, has none of the app’s tools, and is ended with the last answer', async () => {
    const { run, id, seen, tickets } = await check([[...searches, read]])
    expect(run).toMatchObject({ id, outcome: 'success', slackRead: true, slackItems: 1, connectors: { slack: true } })
    expect(movesWindow(run)).toBe(true)
    expect(seen).toMatchObject([{ tools: `${SEARCH},${THREAD},${PROFILE}`, hasAppTools: false, isAtEnd: false }])
    expect(tickets).toHaveLength(1)
    expect(tickets[0]!.slack).toMatchObject({ channel: 'web-shop', messages: [{ text: root.text }, { text: asked.text, mentionsMe: true }] })
    expect(toGroups.mock.calls).toEqual([[expect.objectContaining({ threadTool: THREAD }), { finds: undefined, isRead: true, spared: [] }]])
  })

  it('asks once more for what was left out', async () => {
    const { run, seen, tickets } = await check([searches, [read]])
    expect(run).toMatchObject({ outcome: 'success', slackRead: true })
    expect(seen).toHaveLength(2)
    expect(seen[1]!.prompt).toContain(`- slack_read_thread ${JSON.stringify(input)}`)
    expect(tickets).toHaveLength(1)
  })

  it('has not read Slack when it is left out twice, and makes no report', async () => {
    const { run, seen, tickets } = await check([searches, []])
    expect(run).toMatchObject({ outcome: 'success', slackRead: false, slackItems: 0 })
    expect(movesWindow(run)).toBe(false)
    expect([seen.length, tickets.length]).toEqual([2, 0])
    expect(toGroups.mock.calls).toEqual([[expect.anything(), { finds: undefined, isRead: false, spared: [] }]])
  })

  it('lets Claude copy, in the same check, what the app cannot read', async () => {
    const { run, id, seen } = await check([[...searches, { ...read, text: read.text.slice(0, 200) }], []])
    expect(run).toMatchObject({ id, way: { slack: 'a thread: no JSON' } })
    expect(seen.map((s) => [s.hasAppTools, s.isAtEnd])).toEqual([[false, false], [true, true]])
    expect(seen[1]!.prompt).toBe('The old way.')
  })

  it('says of a check that went another way why it did, and lets Sonnet copy', async () => {
    const other: CheckOptions = { ...old, model: 'haiku' }
    delete other.courier
    const { run, seen } = await check([[]], other)
    expect(run.way).toEqual({ slack: NO_COURIER.otherSlack })
    expect(seen).toMatchObject([{ prompt: 'The old way.', model: 'sonnet', effort: 'medium' }])
    version = '2.1.340'
    expect((await check([[]])).run.way).toEqual({ slack: NO_COURIER.oldClaude })
  })

  it('fetches with the model and the effort that it was given', async () => {
    const { seen } = await check([[...searches, read]], { ...old, model: 'haiku', effort: 'medium' })
    expect(seen).toMatchObject([{ model: 'haiku', effort: 'medium' }])
  })

  it('takes Sonnet when Claude Code does not have the small model, in the same check, and says so; the next one begins with it', async () => {
    const small: CheckOptions = { ...old, model: 'haiku', effort: 'medium' }
    const { run, id, seen, tickets } = await check([[], [...searches, read]], small, 'haiku')
    expect(run).toMatchObject({ id, outcome: 'success', slackRead: true, slackItems: 1, way: { slack: COURIER }, refusedModel: 'haiku' })
    expect(run.error).toBeUndefined()
    expect(seen).toMatchObject([{ model: 'haiku' }, { model: 'sonnet', effort: 'medium' }])
    expect(tickets).toHaveLength(1)
    const next = await check([[...searches, read]], small, 'haiku')
    expect(next.seen).toMatchObject([{ model: 'sonnet' }])
    expect(next.run.refusedModel).toBe('haiku')
  })

  it('does not give Haiku up for an error that Sonnet has too: the next check begins with it again', async () => {
    const small: CheckOptions = { ...old, model: 'haiku', effort: 'medium' }
    const { run, seen } = await check([[], [], []], small, '*')
    expect(run).toMatchObject({ outcome: 'failed' })
    expect(run.refusedModel).toBeUndefined()
    expect(seen.slice(0, 2)).toMatchObject([{ model: 'haiku' }, { model: 'sonnet' }])
    expect((await check([[...searches, read]], small)).seen).toMatchObject([{ model: 'haiku' }])
  })

  it('lets the model of the settings copy where Sonnet is not there, says it once, and begins with it from then on', async () => {
    const [opus, bad] = [{ ...old, model: 'opus' }, [...searches, { ...read, text: 'saved to a file' }]]
    const { run, seen } = await check([bad, [], [...searches.slice(0, -1), read]], opus, 'sonnet')
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, warning: expect.stringContaining('does not have Sonnet') as string })
    expect(seen.map((s) => [s.model, s.prompt === 'The old way.'])).toEqual([['opus', false], ['sonnet', true], ['opus', true]])
    const copy: CheckOptions = { ...opus }
    delete copy.courier
    const next = await check([[]], copy, 'sonnet')
    expect([next.seen.map((s) => s.model), next.run.warning]).toEqual([['opus'], undefined])
  })

  it('begins with the old way after two checks for nothing, and tries again with a click, another version, or a day later', async () => {
    const bad = [...searches, { ...read, text: 'saved to a file' }]
    const begins = async (o = old): Promise<boolean> => (await check([bad, []], o)).seen[0]!.prompt === 'The old way.'
    expect([await begins(), await begins(), await begins()]).toEqual([false, false, true])
    const { run, seen } = await check([[]])
    expect([run.way, seen.length]).toEqual([{ slack: 'a thread: no JSON' }, 1])
    expect(await begins({ ...old, isAsked: true })).toBe(false)
    expect(await begins()).toBe(true)
    version = '2.1.356'
    expect([await begins(), await begins()]).toEqual([false, true])
    clock = () => Date.now() + 25 * 3_600_000
    expect(await begins()).toBe(false)
    // Left out twice is for nothing too. One that is read ends it.
    expect((await check([[...searches, read]], { ...old, isAsked: true })).run.way).toEqual({ slack: COURIER })
    expect((await createWatcherState(join(dir, 'state.json')).read()).notRead?.slack).toBeUndefined()
    for (let i = 0; i < 2; i++) await check([searches, []])
    expect((await check([[]])).run.way).toEqual({ slack: NO_COURIER.leftOut })
  }, 90_000)

  it('waits two checks for a thread that Slack does not give for now, then goes on without it and says so', async () => {
    const no = { ...read, text: 'ratelimited', is_error: true }
    for (let i = 0; i < 2; i++) {
      const { run, tickets } = await check([[...searches, no], [no]])
      expect(run).toMatchObject({ slackRead: false, warning: 'Slack did not give a thread (ratelimited)', way: { slack: COURIER } })
      expect(tickets).toHaveLength(0)
    }
    const { run, tickets } = await check([[...searches, no], [no]])
    expect(run).toMatchObject({ slackRead: true, warning: 'Slack did not give a thread (ratelimited), so only what the searches found of it is there' })
    expect(tickets).toHaveLength(1)
  }, 60_000)

  it('gives no second run more time for a clock that was set back', async () => {
    // While the first one runs, which stays for a while after its last call.
    const setBackAt = Date.now() + 1000
    clock = () => Date.now() - (Date.now() > setBackAt ? 40 * 86_400_000 : 0)
    expect((await check([searches, [read]])).run).toMatchObject({ outcome: 'success', slackRead: true })
  })

  describe('in a Slack that is connected as somebody else now', () => {
    const NEW = 'U0EXAMPLE9'
    const state = () => createWatcherState(join(dir, 'state.json'))
    const forNew = [root, { ...asked, text: `<@${NEW}> can you look?` }]
    const its: Call = { ...read, text: thread(forNew, input)!.text }
    beforeEach(() => state().isUser(ME, now - 3_600_000))

    it('finds what mentions him in the same check, keeps who he is, and says it once', async () => {
      const { run, seen, tickets } = await check([[...searchesFor(ME, forNew), who(NEW)], [...searchesFor(NEW, forNew), its]])
      expect(run).toMatchObject({ outcome: 'success', slackRead: true, slackItems: 1, warning: OTHER_USER })
      expect([seen.length, tickets.length]).toEqual([2, 1])
      expect(await state().read()).toMatchObject({ user: NEW, rereadFrom: expect.any(Number) as number })
      const next = await check([[...searchesFor(NEW, forNew), its]])
      expect([next.run.slackRead, next.run.warning, next.seen.length]).toEqual([true, undefined, 1])
      expect(next.seen[0]!.prompt).not.toContain('profile')
    })

    it('lets Claude copy for that one at once, where the app cannot read an answer', async () => {
      const copies: CheckOptions = { ...old, after: request.since! / 1000 - 120 }
      const { run } = await check([[...searchesFor(ME, forNew), who(NEW)], [...searchesFor(NEW, forNew), { ...its, text: 'saved to a file' }], searchesFor(NEW, forNew)], copies)
      expect(run).toMatchObject({ outcome: 'success', slackRead: true, warning: OTHER_USER, way: { slack: 'a thread: no JSON' } })
    })

    it('goes on without an answer to that where the tool cannot be used', async () => {
      const { run } = await check([[...searches.slice(0, -1), { ...who(), text: `Permission to use ${PROFILE} has been denied.`, is_error: true }, read]])
      expect(run).toMatchObject({ outcome: 'success', slackRead: true })
      expect(await state().read()).toMatchObject({ user: ME })
    })
  })

  it('leaves a model that the user has picked and Claude Code refuses to the user', async () => {
    const { run, seen } = await check([[], [], []], { ...old, model: 'opus' }, 'opus')
    expect(run).toMatchObject({ outcome: 'failed', error: expect.stringContaining('selected model (opus)') as string })
    expect(run.refusedModel).toBeUndefined()
    expect(seen.every((s) => s.model === 'opus')).toBe(true)
  })
})

describe('a check that brings the Jira list too', () => {
  const JQL = 'assignee = currentUser()'
  const [JIRA, LOOKUP] = ['mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql', 'mcp__claude_ai_Atlassian__getAccessibleAtlassianResources']
  const refunds = { key: 'SHOP-236', title: 'Refunds fail for "printed" gift cards \u2013 again' }
  const cards = { key: 'SHOP-240', title: 'Cards without a balance', parent: { key: 'SHOP-200', title: 'Everything on vouchers' } }
  const asks = { cloudId: SITE_ID, jql: JQL, fields: [...JIRA_FIELDS], view: 'evidence' }
  const lookup: Call = { tool: LOOKUP, input: {}, text: sites }
  const first: Call = { tool: JIRA, input: asks, text: jiraPage([jiraRow(refunds)], 'Cl1') }
  const second: Call = { tool: JIRA, input: { ...asks, nextPageToken: 'Cl1' }, text: jiraPage([jiraRow(cards)]) }
  const jira = [lookup, first, second]
  const copied = (prompt: string, scope: 'all' | 'off', ...tools: string[]): CheckOptions => ({ scope, prompt, systemPrompt: 'x', allowedTools: tools, after: old.after })
  const both: CheckOptions = {
    ...old,
    allowedTools: [...old.allowedTools, JIRA, LOOKUP, APP_TOOL('sync_jira')],
    jira: { jql: JQL, tools: [JIRA, LOOKUP] },
    alone: { slack: copied('Copy Slack.', 'all', SEARCH, THREAD, APP_TOOL('add_to_inbox')), jira: copied('Copy Jira.', 'off', JIRA, LOOKUP, APP_TOOL('sync_jira')) }
  }
  const titles = (tickets: Ticket[]): Array<string | undefined> => tickets.filter((t) => t.source === 'jira').map((t) => t.title).sort()
  const isSlackThere = (tickets: Ticket[]): boolean => tickets.some((t) => t.source === 'slack')

  it('lets no model type a word of a message or a title of a ticket, and has both as they stood in the answers', async () => {
    const { run, seen, tickets } = await check([[...searches, ...jira, read]], both)
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, slackItems: 1, jiraSynced: true, jiraTickets: 2, way: { slack: 'courier', jira: 'courier' } })
    expect(run).not.toHaveProperty('warning')
    // It has nothing to type them into, and is ended before it could say one.
    expect(seen).toMatchObject([{ tools: [SEARCH, THREAD, PROFILE, JIRA, LOOKUP].join(), hasAppTools: false, isAtEnd: false }])
    for (const words of [root.text, 'can you look', mine.text, root.author, refunds.title, 'Refunds', cards.title, cards.parent.title, refunds.key]) expect(seen[0]!.prompt).not.toContain(words)
    expect(tickets.find((t) => t.source === 'slack')?.slack?.messages?.map((m) => [m.author, m.ts, m.text])).toEqual([root, asked].map((m) => [m.author, m.ts, m.text]))
    expect(tickets.filter((t) => t.source === 'jira').map((t) => [t.key, t.title, t.sourceStatus, t.url, t.parent?.title])).toEqual(
      expect.arrayContaining([[refunds.key, refunds.title, 'In Review', 'https://example.atlassian.net/browse/SHOP-236', undefined], [cards.key, cards.title, 'In Review', 'https://example.atlassian.net/browse/SHOP-240', cards.parent.title]])
    )
  })

  it('asks for a list that was left out once more, in the app’s own words alone', async () => {
    const { run, seen, tickets } = await check([[...searches, lookup, first, read], jira], both)
    expect([run.jiraSynced, titles(tickets).length, seen.length]).toEqual([true, 2, 2])
    expect(seen[1]!.prompt).toContain(JQL)
    for (const words of ['Cl1', SITE_ID, 'Refunds', 'SHOP']) expect(seen[1]!.prompt).not.toContain(words)
  })

  it('lets Claude copy the list alone when the app cannot read it, and has the messages all the same', async () => {
    const { run, seen, tickets } = await check([[...searches, read, lookup, { ...first, text: '{"ok":true}' }], []], both)
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, slackItems: 1, way: { slack: 'courier', jira: 'the Jira list: another form' } })
    expect(seen.map((s) => [s.prompt === 'Copy Jira.', s.model])).toEqual([[false, null], [true, 'sonnet']])
    expect(isSlackThere(tickets)).toBe(true)
    // The stand-in has written none.
    expect(run.warning).toMatch(/^The Jira list could not be brought: /)
    expect(run).not.toHaveProperty('jiraSynced')
  })

  it('lets Claude copy the messages alone when the app cannot read them, and has the list all the same', async () => {
    const { run, seen, tickets } = await check([[...searches, ...jira, { ...read, text: read.text.slice(0, 200) }], []], both)
    expect(run).toMatchObject({ jiraSynced: true, jiraTickets: 2, slackRead: false, way: { slack: 'a thread: no JSON', jira: 'courier' } })
    expect(movesWindow(run)).toBe(false)
    expect(seen.map((s) => s.prompt === 'Copy Slack.')).toEqual([false, true])
    expect(titles(tickets)).toEqual([cards.title, refunds.title])
  })

  it('tells an error of Jira’s own, asks no second time for it, and moves on with the messages', async () => {
    const { run, seen, tickets } = await check([[...searches, read, lookup, { ...first, text: 'The value SHOP does not exist', is_error: true }]], both)
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, warning: 'The Jira list could not be brought: The value SHOP does not exist' })
    expect([seen.length, isSlackThere(tickets), titles(tickets).length]).toEqual([1, true, 0])
  })

  it('waits for the list of each site that the lookup names', async () => {
    const two: Call = { ...lookup, text: JSON.stringify([siteRow(0), siteRow(1)]) }
    const ops: Call = { tool: JIRA, input: { ...asks, cloudId: siteId(1) }, text: jiraPage([jiraRow({ key: 'OPS-7', title: 'Two' })]) }
    const { run, seen, tickets } = await check([[two, ops, first, second]], { ...both.alone!.jira, jira: both.jira! })
    expect(run).toMatchObject({ outcome: 'success', jiraSynced: true, jiraTickets: 3 })
    expect(run).not.toHaveProperty('warning')
    expect([seen.length, titles(tickets)]).toEqual([1, [cards.title, refunds.title, 'Two']])
  })

  it('lets Claude copy the list of more than three sites, and says why', async () => {
    const four: Call = { ...lookup, text: JSON.stringify([0, 1, 2, 3].map((i) => siteRow(i))) }
    const { run, seen } = await check([[...searches, read, four], []], both)
    expect(run).toMatchObject({ slackRead: true, way: { slack: 'courier', jira: NO_COURIER.manySites } })
    expect(seen.map((s) => s.prompt === 'Copy Jira.')).toEqual([false, true])
  })

  it.each([
    ['is left out twice', [[...searches, read, lookup, first], [lookup, first]], 'a page of it is missing'],
    ['is answered with an error', [[...searches, read, lookup, first, { ...second, text: 'Service unavailable', is_error: true }]], 'Service unavailable']
  ])('puts in what came when a page %s, says so, and has not brought the list', async (_, runs, why) => {
    const { run, tickets } = await check(runs, both)
    expect(run).toMatchObject({ outcome: 'success', slackRead: true, jiraTickets: 1, warning: `Not all of the Jira list was brought: ${why}. The next check asks for it again` })
    expect(run).not.toHaveProperty('jiraSynced')
    expect(titles(tickets)).toEqual([refunds.title])
  })

  it('is no reason to stop where hooks are turned off and all may be read, whoever brings the list', async () => {
    noHooks = true
    const otherSlack: CheckOptions = { ...both }
    delete otherSlack.courier
    expect((await check([jira, []], otherSlack)).run).toMatchObject({ outcome: 'success', jiraSynced: true })
    const { run, tickets } = await check([[...searches, read, lookup, { ...first, text: '{"ok":true}' }], jira], both)
    expect(run.unguarded).toBeUndefined()
    expect([run.slackRead, isSlackThere(tickets)]).toEqual([true, true])
    // Who allows less is told all the same.
    expect((await check([jira], { ...both.alone!.jira, jira: both.jira! })).run.unguarded).toBe(true)
  })

  it('goes the same way without Slack', async () => {
    const { run, seen, tickets } = await check([jira], { ...both.alone!.jira, jira: both.jira! })
    expect(run).toMatchObject({ outcome: 'success', jiraSynced: true, jiraTickets: 2, way: { jira: 'courier' } })
    expect(seen).toMatchObject([{ tools: `${JIRA},${LOOKUP}`, hasAppTools: false, isAtEnd: false }])
    expect(seen[0]!.prompt).not.toMatch(/slack/i)
    expect(titles(tickets)).toEqual([cards.title, refunds.title])
  })
})
