// Thanks that a check brings, through the real tool handler and the real store: nobody waits, nobody is told, a done ticket stays done,
// and nothing but thanks makes no ticket. Where there is an open one, the message is in it. All of it is invented.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { isTodo, withTodo } from '@shared/todo'
import { isWaiting, slackPreview } from '@shared/slackThread'
import { slackTsToMs } from '@shared/slackLink'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { createToolHandlers } from '../../src/main/ipc'
import { THANKS_ALONE, type InboxItemInput, type TeamsReportInput } from '../../src/main/server/mcpTools'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { markDone } from '../../src/main/watcher/slackTicket'
import { idOf, PLACES, sentAt } from '../shared/teams'

const ME = 'U0EXAMPLE1'
const [DM, CH] = ['D0EXAMPLE1', 'C0EXAMPLE1']
const ts = (n: number): string => `17000000${String(n).padStart(2, '0')}.000100`
const at = (n: number): number => slackTsToMs(ts(n))!
const jane = (n: number, text: string, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text, ...over })
const mine = (n: number, text = 'fixed'): SlackMessage => ({ ts: ts(n), author: 'Sam Roe', text, mine: true })
const asked = (n: number, text = 'can you look at the export?'): SlackMessage => jane(n, `<@${ME}|sam> ${text}`)
const THANKS = `Thank you <@${ME}|sam>!`
/** A report about the `about`-th message; in the channel, of the thread that message 1 began. */
const report = (channel: string, about: number, messages: SlackMessage[]): InboxItemInput => {
  const m = messages.find((x) => x.ts === ts(about))!
  const thread = channel === CH ? `?thread_ts=${ts(1)}&cid=${channel}` : ''
  return { channel: channel === CH ? '#web-shop' : 'Jane Doe', author: m.author, permalink: `https://example.slack.com/archives/${channel}/p${m.ts.replace('.', '')}${thread}`, threadTs: '', text: m.text, messages }
}

let dir: string
let store: TicketStore
let told: string[]
let now: number
let tools: ReturnType<typeof createToolHandlers>
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-thanks-'))
  store = createTicketStore(dir)
  ;[told, now] = [[], 1_800_000_000_000]
  tools = createToolHandlers({
    store,
    isWatcherSession: (id) => id === 'check',
    now: () => now,
    mentionIds: () => ({ users: [ME], groups: [] }),
    teamsFound: (id) => (id === 'teams' ? { isFound: () => true } : undefined),
    onSlackAsk: (t, change) => told.push(`${change} ${t.key}`)
  })
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

const add = (channel: string, about: number, messages: SlackMessage[]): Promise<string> => ((now += 1000), tools.addToInbox(report(channel, about, messages), { sessionId: 'check' }))
const only = async (): Promise<Ticket> => {
  const all = await store.list()
  expect(all).toHaveLength(1)
  return all[0]!
}
const texts = (t: Ticket): string[] => (t.slack?.messages ?? []).map((m) => m.text)

describe('a report that brings nothing but thanks', () => {
  it.each([CH, DM])('makes no ticket and tells nobody, and the model hears why: %s', async (channel) => {
    expect(await add(channel, 1, [jane(1, THANKS)])).toBe(THANKS_ALONE)
    expect(await add(channel, 1, [jane(1, THANKS)])).toBe(THANKS_ALONE)
    expect([await store.list(), told]).toEqual([[], []])
  })

  it('nor does it beside messages that are for nobody, or that an app or I wrote', async () => {
    for (const messages of [[jane(1, 'We ship on Monday.'), jane(2, THANKS)], [mine(1), jane(2, THANKS)], [jane(1, 'We ship on Monday.'), mine(2), jane(3, THANKS)], [jane(1, 'Build 7 is green.', { author: 'Build App', byApp: 'U0EXAMPLE7' }), jane(2, THANKS)]])
      expect(await add(CH, Number(messages.at(-1)!.ts.slice(8, 10)), messages)).toBe(THANKS_ALONE)
    expect(await add(CH, 2, [jane(1, 'We ship on Monday.'), mine(2), jane(3, THANKS)])).toBe(THANKS_ALONE)
    expect([await store.list(), told]).toEqual([[], []])
  })

  it('nor when all that came is its text, without a link', async () => {
    const bare = { ...report(CH, 1, [jane(1, THANKS)]), permalink: '' }
    await expect(tools.addToInbox(bare, { sessionId: 'check' })).rejects.toThrow('no usable permalink')
    expect(await tools.finishReports('check', true)).toMatchObject({ added: 0 })
    expect([await store.list(), told]).toEqual([[], []])
  })

  it.each([CH, DM])('an ask behind it, in the next report or in the same one, alerts as always, with the thanks beside it: %s', async (channel) => {
    await add(channel, 1, [jane(1, THANKS)])
    expect(await add(channel, 2, [jane(1, THANKS), asked(2)])).toBe('Added to the inbox.')
    const t = await only()
    expect([isWaiting(t), told, t.title, t.description]).toEqual([true, ['new SLACK-1'], 'Jane Doe: @sam can you look at the export?', asked(2).text])
    expect(texts(t)).toEqual([THANKS, asked(2).text])
  })

  it('one that asked and was answered in the same report has its ticket, as before', async () => {
    expect(await add(CH, 3, [asked(1), mine(2), jane(3, THANKS)])).toBe('Added to the inbox.')
    expect([isWaiting(await only()), told]).toEqual([false, []])
  })

  it('makes one when the user has asked for it by hand: it waits for nobody', async () => {
    for (const channel of [CH, DM]) {
      const t = await tools.addFound(report(channel, 1, [jane(1, THANKS)]), { users: [ME], groups: [] })
      expect(t).toMatchObject({ title: 'Jane Doe: Thank you @sam!', description: THANKS, sourceTime: { at: at(1), kind: 'sent' }, done: false })
      expect([isWaiting(t!), slackPreview(t!)?.text]).toEqual([false, 'Thank you @sam!'])
    }
    expect([(await store.list()).length, told]).toEqual([2, []])
  })
})

describe('thanks in a thread that has a ticket', () => {
  it.each([CH, DM])('after my answer: it is saved, the ticket waits for nobody, and its name and time stay those of the ask: %s', async (channel) => {
    await add(channel, 1, [asked(1), mine(2)])
    expect(await add(channel, 3, [asked(1), mine(2), jane(3, THANKS)])).toBe('Updated in the inbox.')
    const t = await only()
    // Nor was the ask told, as it came with its answer.
    expect([isWaiting(t), told]).toEqual([false, []])
    expect(texts(t)).toHaveLength(3)
    expect(t).toMatchObject({ title: 'Jane Doe: @sam can you look at the export?', sourceTime: { at: at(1) } })
  })

  it('an older ask that has no answer waits as before, and is told once', async () => {
    await add(CH, 1, [asked(1)])
    await add(CH, 2, [asked(1), jane(2, THANKS)])
    const t = await only()
    expect([isWaiting(t), told, t.sourceTime?.at]).toEqual([true, ['new SLACK-1'], at(1)])
  })

  it('one that is done stays done, and has the message; an ask behind the thanks opens it', async () => {
    await add(CH, 1, [asked(1)])
    await store.update((await only()).id, (t) => markDone(t, now))
    await add(CH, 2, [asked(1), jane(2, THANKS)])
    const t = await only()
    expect([t.done, isWaiting(t), texts(t).length, told]).toEqual([true, false, 2, ['new SLACK-1']])
    await add(CH, 3, [asked(1), jane(2, THANKS), asked(3, 'and the import?')])
    expect([(await only()).done, told]).toEqual([false, ['new SLACK-1', 'asked SLACK-1']])
  })

  it.each(['Thanks!', 'Thanks Sam!'])('in a direct message whose ticket is done: no new one for "%s", though only the done one knows my name; an ask behind it has its own', async (words) => {
    await add(DM, 1, [asked(1), mine(2)])
    await store.update((await only()).id, (t) => markDone(t, now))
    const done = await only()
    expect(await add(DM, 3, [jane(3, words)])).toBe(THANKS_ALONE)
    expect([await only(), told]).toEqual([done, []])
    await add(DM, 4, [jane(3, words), asked(4, 'and the import?')])
    const all = await store.list()
    expect(all.map((t) => [t.key, t.done, isWaiting(t)]).sort()).toEqual([['SLACK-1', true, false], ['SLACK-2', false, true]])
    expect(told).toEqual(['new SLACK-2'])
  })

  it('in a direct message whose ticket is started: they are added to it, and an ask behind them has its own ticket', async () => {
    await add(DM, 1, [asked(1), mine(2)])
    await store.update((await only()).id, (t) => ({ ...t, sessionId: '11111111-1111-4111-8111-111111111111' }))
    expect(await add(DM, 3, [jane(3, 'Thanks!')])).toBe('Updated in the inbox.')
    expect([texts(await only()).length, isWaiting(await only()), told]).toEqual([3, false, []])
    await add(DM, 4, [jane(3, 'Thanks!'), asked(4)])
    expect([(await store.list()).length, told]).toEqual([2, ['new SLACK-2']])
  })

  it('that turn into more, as somebody edits them, ask from then on', async () => {
    await add(CH, 3, [asked(1), mine(2), jane(3, THANKS)])
    await add(CH, 3, [asked(1), mine(2), jane(3, `${THANKS} One more thing: the import.`)])
    expect([isWaiting(await only()), told]).toEqual([true, ['asked SLACK-1']])
  })

  it('that came without their words wait until these are known', async () => {
    await add(CH, 1, [asked(1), mine(2)])
    await add(CH, 3, [asked(1), mine(2), jane(3, '', { mentionsMe: true })])
    expect(isWaiting(await only())).toBe(true)
    await add(CH, 3, [asked(1), mine(2), jane(3, THANKS)])
    expect(isWaiting(await only())).toBe(false)
  })
})

describe('thanks and what else a ticket can have', () => {
  it('To do: a ticket and a message in it stay there, and thanks can be put in it', async () => {
    await add(CH, 1, [asked(1), mine(2)])
    const { id } = await only()
    await store.update(id, (t) => withTodo(t, true, now, ts(1)))
    await add(CH, 3, [asked(1), mine(2), jane(3, THANKS)])
    expect((await only()).todo?.messages).toEqual([ts(1)])
    await store.update(id, (t) => withTodo(t, true, now, ts(3)))
    const t = await only()
    expect([isTodo(t), t.todo?.messages, isWaiting(t)]).toEqual([true, [ts(1), ts(3)], false])
  })

  it('a thread that names an issue is attached to its ticket without an alert, and thanks in it later tell nobody either', async () => {
    await store.upsert({ id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'The export', url: 'https://example.atlassian.net/browse/ABC-1', createdAt: 1, updatedAt: 1, done: false })
    await add(CH, 2, [jane(1, 'ABC-1 is out.'), jane(2, THANKS)])
    const jira = async (): Promise<Ticket> => (await store.get('ABC-1'))!
    expect([(await jira()).linked?.length, isWaiting(await jira()), told]).toEqual([1, false, []])
    await add(CH, 3, [jane(1, 'ABC-1 is out.'), jane(2, THANKS), asked(3)])
    expect([isWaiting(await jira()), told]).toEqual([true, ['asked ABC-1']])
    await add(CH, 5, [mine(4), jane(5, THANKS)])
    expect([isWaiting(await jira()), told.length]).toEqual([false, 1])
  })

  it.each(['chat', 'group', 'channel'] as const)('Teams, by the same rule: a %s', async (kind) => {
    const said = (n: number, text: string, mentionsMe = true) => ({ id: idOf(n), author: 'Jane Doe', text, mentionsMe })
    const from = (n: number, messages: TeamsReportInput['messages']): Promise<string> => {
      now = sentAt(1000 + n)
      return tools.addTeamsMessage({ kind, place: 'Jane Doe', chatId: PLACES[kind], ...(kind === 'channel' && { threadId: idOf(1) }), messageId: idOf(n), author: 'Jane Doe', text: messages.find((m) => m.id === idOf(n))!.text, messages }, { sessionId: 'teams' })
    }
    await from(1, [said(1, '@Sam Roe can you look?'), { id: idOf(2), author: 'Sam Roe', text: 'fixed', mine: true }])
    await from(3, [said(1, '@Sam Roe can you look?'), { id: idOf(2), author: 'Sam Roe', text: 'fixed', mine: true }, said(3, '@Sam Roe thank you so much!')])
    expect([isWaiting(await only()), told, texts(await only()).length]).toEqual([false, [], 3])
  })

  it('a ticket that an older version has saved with the name and the time of the thanks gets those of the ask back, without news', async () => {
    await add(CH, 1, [asked(1), mine(2), jane(3, THANKS)])
    const { id, updatedAt } = await store.update((await only()).id, (t) => ({ ...t, title: 'Jane Doe: Thank you @sam!', sourceTime: { at: at(3), kind: 'sent' } }))
    expect(isWaiting(await only())).toBe(false)
    await add(CH, 1, [asked(1), mine(2), jane(3, THANKS)])
    expect(await store.get(id)).toMatchObject({ title: 'Jane Doe: @sam can you look at the export?', sourceTime: { at: at(1) }, updatedAt })
    expect(told).toEqual([])
  })
})
