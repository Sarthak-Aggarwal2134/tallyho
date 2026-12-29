// A report from Microsoft Teams, through the real tool handler and the real store. The app makes the link from the ids that the check
// itself has brought, and from there on it is a report like one from Slack. What the connector is known to get wrong is played here: a
// long reply that comes back as the first message of its thread, and a text that is cut. All of it is invented.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { visibleTickets } from '@shared/sameWork'
import { slackConversation } from '@shared/slackConversation'
import { appOf, GROUP_THREAD, type TeamsKind } from '@shared/slackLink'
import { isWaiting, slackAbout, slackMessage } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { createToolHandlers } from '../../src/main/ipc'
import { LEFT_OUT, NO_MENTION, type InboxItemInput, type TeamsMessageInput, type TeamsReportInput } from '../../src/main/server/mcpTools'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { applyInboxItem } from '../../src/main/watcher/inbox'
import { markDone } from '../../src/main/watcher/slackTicket'
import { MENTION_LEFT, NO_FIRST, NO_IDS_OF_TEAMS, NO_THREAD, NOT_BROUGHT, ONLY_MENTIONS, ONLY_THE_FIRST, WAITING_LEFT } from '../../src/main/watcher/teamsInbox'
import { CHANNEL, CHAT, GROUP, idOf, KINDS, linkTo, OLD_CHANNEL, PLACES, sentAt, tsOf } from '../shared/teams'

const NOW = sentAt(1000)
const RUN = 'teams-run'
const PLACE: Record<TeamsKind, string> = { chat: 'Jane Doe', group: 'Release crew', channel: 'Payments' }

const says = (n: number, text: string, over: Partial<TeamsMessageInput> = {}): TeamsMessageInput => ({ id: idOf(n), author: 'Jane Doe', text, ...over })
const asks = (n: number, text: string, over: Partial<TeamsMessageInput> = {}): TeamsMessageInput => says(n, text, { mentionsMe: true, ...over })
const mine = (n: number, text = 'on it'): TeamsMessageInput => says(n, text, { author: 'Sam Roe', mine: true })
/** A report about the n-th message, which in a channel is in the thread that message 1 began. */
const report = (kind: TeamsKind, n: number, messages: TeamsMessageInput[], over: Partial<TeamsReportInput> = {}): TeamsReportInput => {
  const about = messages.find((m) => m.id === idOf(n))
  return { kind, place: PLACE[kind], chatId: PLACES[kind], ...(kind === 'channel' && { threadId: idOf(1) }), messageId: idOf(n), author: about?.author ?? 'Jane Doe', text: about?.text ?? '', messages, ...over }
}

let root: string
let store: TicketStore
let tools: ReturnType<typeof createToolHandlers>
let told: string[]
/** What the calls of the check have brought: everything, but for what a test takes out. */
let unknown: string[]
const add = (r: TeamsReportInput): Promise<string> => tools.addTeamsMessage(r, { sessionId: RUN })
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-teams-'))
  store = createTicketStore(root)
  ;[told, unknown] = [[], []]
  tools = createToolHandlers({
    store,
    isWatcherSession: (id) => id === 'slack-run',
    now: () => NOW,
    mentionIds: () => ({ users: ['U0123ABCD'], groups: [] }),
    teamsFound: (id) => (id === RUN ? { isFound: (ids) => !Object.values(ids).some((x: string) => unknown.includes(x)) } : undefined),
    onSlackAsk: (t, change) => told.push(`${change} ${t.key}`)
  })
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const shown = async (): Promise<Ticket[]> => visibleTickets(await store.list())
const only = async (): Promise<Ticket> => {
  const all = await store.list()
  expect(all).toHaveLength(1)
  return all[0]!
}
const wordsOf = (t: Ticket): Array<[string, string]> => (t.slack?.messages ?? []).map((m) => [m.author, m.text])

describe('a report from Teams becomes a ticket', () => {
  it.each(KINDS)('of a %s that waits for the user, with a link that the app makes', async (kind) => {
    expect(await add(report(kind, 2, [says(1, 'hello'), asks(2, 'can you look at the refunds?')]))).toBe('Added to the inbox.')
    const t = await only()
    expect(t).toMatchObject({ source: 'slack', key: 'TEAMS-1', title: 'Jane Doe: can you look at the refunds?', url: linkTo(kind, 2), sourceTime: { at: sentAt(2), kind: 'sent' }, done: false })
    expect(t.slack).toMatchObject({ app: 'teams', channel: PLACE[kind], channelId: PLACES[kind], permalink: linkTo(kind, 2), readAt: NOW })
    expect(t.slack!.threadTs).toBe({ chat: tsOf(2), group: GROUP_THREAD, channel: tsOf(1) }[kind])
    expect(t.slack!.messages!.map((m) => m.ts)).toEqual([tsOf(1), tsOf(2)])
    expect([appOf(t.slack!), isWaiting(t), told]).toEqual(['teams', true, ['new TEAMS-1']])
    expect(t).not.toHaveProperty('repoPath')
    // Its folder is named after it, so what is in an id must fit there.
    expect(t.id).toMatch(/^teams-19_[A-Za-z0-9._-]+$/)
  })

  it.each(KINDS)('of a %s: the same report again changes nothing, an answer ends it, and a later ask is told again', async (kind) => {
    const first = [asks(1, 'can you look?')]
    await add(report(kind, 1, first))
    const before = await only()
    expect(await add(report(kind, 1, first))).toBe('Already in the inbox.')
    expect(await only()).toEqual(before)
    expect(await add(report(kind, 2, [...first, mine(2)]))).toBe('Updated in the inbox.')
    expect(isWaiting(await only())).toBe(false)
    told.length = 0
    await add(report(kind, 3, [...first, mine(2), asks(3, 'and this?')]))
    expect(isWaiting(await only())).toBe(true)
    expect(told).toEqual(['asked TEAMS-1'])
  })

  it.each(['group', 'channel'] as const)('but not of a %s in which nothing mentions the user', async (kind) => {
    const r = report(kind, 2, [says(1, 'hello'), says(2, 'anybody?')])
    await expect(add(r)).rejects.toThrow(NO_MENTION)
    expect(await add(r)).toBe(LEFT_OUT)
    // Without any message nothing says that it mentions the user, and its text has no id of the user to know it by.
    const bare = report(kind, 9, [], { text: 'Sam, <@U0123ABCD>?', ...(kind === 'channel' && { threadId: idOf(9) }) })
    if (kind === 'channel') await expect(add(bare)).rejects.toThrow(NO_MENTION)
    // The same group chat, so the check was told already.
    else expect(await add(bare)).toBe(LEFT_OUT)
    expect(await store.list()).toEqual([])
  })

  it('a done group chat comes back for a new mention, and only for that; a done chat with one person gets a new ticket', async () => {
    for (const kind of ['group', 'chat'] as const) await add(report(kind, 1, [asks(1, 'can you look?')]))
    for (const t of await store.list()) await store.update(t.id, (x) => markDone(x, NOW))
    await add(report('group', 2, [asks(1, 'can you look?'), says(2, 'thanks all')]))
    expect((await shown()).every((t) => t.done)).toBe(true)
    await add(report('group', 3, [asks(3, 'Sam, one more')]))
    await add(report('chat', 3, [says(3, 'one more')]))
    expect((await shown()).map((t) => [t.slack!.channelId, t.done, isWaiting(t)]).sort()).toEqual([[CHAT, false, true], [CHAT, true, false], [GROUP, false, true]].sort())
  })

  it('a thread that names a Jira ticket is attached to it, and a group chat gets its own', async () => {
    await store.upsert({ id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'x', createdAt: 1, updatedAt: 1, done: false })
    await add(report('channel', 1, [asks(1, 'can you look at ABC-1?')]))
    await add(report('group', 1, [asks(1, 'can you look at ABC-1?')]))
    expect((await shown()).map((t) => t.key).sort()).toEqual(['ABC-1', 'TEAMS-2'])
    expect((await store.get('ABC-1'))!.linked).toMatchObject([{ app: 'teams', channelId: CHANNEL, threadTs: tsOf(1) }])
  })

  it('numbers its tickets for itself, and takes a name and a text only cleaned', async () => {
    await tools.addToInbox({ channel: '#x', author: 'Jane', permalink: 'https://x.slack.com/archives/D0123ABCD/p1700000000000100', threadTs: '', text: 'hello' }, { sessionId: 'slack-run' })
    await add(report('chat', 1, [says(1, 'a\u202Eb\u0007c', { author: 'Eve\n\u202EDoe' })], { place: 'Eve\n\u202EDoe' }))
    const [slack, teams] = (await store.list()).sort((a, b) => (a.key < b.key ? -1 : 1))
    expect([slack!.key, teams!.key]).toEqual(['SLACK-1', 'TEAMS-1'])
    expect([slack!.slack, slack!.id]).toEqual([expect.not.objectContaining({ app: 'teams' }), 'slack-D0123ABCD-1700000000.000100'])
    expect(JSON.stringify(teams)).not.toMatch(/\u202E|\\u0007|\\n/)
    expect(teams!.slack!.channel).toBe('Eve Doe')
  })

  it('a thread of an old channel is one of a channel', async () => {
    await add(report('channel', 2, [says(1, 'hello'), asks(2, 'can you look?')], { chatId: OLD_CHANNEL }))
    expect((await only()).slack).toMatchObject({ channelId: OLD_CHANNEL, threadTs: tsOf(1), permalink: linkTo('channel', 2, OLD_CHANNEL) })
  })

  it('one with neither words nor a name is one of Teams too', async () => {
    await add(report('chat', 1, [says(1, '', { author: '' })], { author: '' }))
    expect((await only()).title).toBe('Teams message')
  })
})

describe('the link of a report', () => {
  const [groupId, tenantId] = ['33333333-3333-4333-8333-333333333333', '44444444-4444-4444-8444-444444444444']
  const ofTeam = `${linkTo('channel', 2)}&groupId=${groupId}&tenantId=${tenantId}&teamName=read%20me`

  it.each([
    ['of another chat', linkTo('chat', 2)],
    ['of another thread', linkTo('channel', 2).replace(idOf(1), idOf(9))],
    ['of another host', ofTeam.replace('teams.microsoft.com', 'teams.microsoft.com.evil.test')],
    ['that is a script', 'javascript:alert(1)'],
    ['of Slack', 'https://x.slack.com/archives/C0123ABCD/p1700000000000100']
  ])('%s is not used', async (_name, link) => {
    await add(report('channel', 2, [says(1, 'x'), asks(2, 'hello')], { link }))
    expect((await only()).slack!.permalink).toBe(linkTo('channel', 2))
  })

  it('of the same place gives the team and the tenant, which stay, and none of its words', async () => {
    await add(report('channel', 2, [says(1, 'x'), asks(2, 'hello')], { link: ofTeam }))
    const queryOf = async (): Promise<object> => Object.fromEntries(new URL((await only()).slack!.permalink).searchParams)
    expect(await queryOf()).toEqual({ groupId, tenantId, createdTime: idOf(2), parentMessageId: idOf(1) })
    await add(report('channel', 3, [asks(3, 'any news?')]))
    expect(await queryOf()).toEqual({ groupId, tenantId, createdTime: idOf(3), parentMessageId: idOf(1) })
  })
})

describe('a reply that comes back as the first message of its thread', () => {
  const FIRST = 'We ship the payments service on Monday, please read the plan before noon.'
  const REPLY = 'I have read it, and there is a mistake on page two.'
  const first = asks(1, FIRST)
  /** Nobody but Jane has said it, wherever the ticket holds words. */
  const isJanes = async (): Promise<void> => {
    for (const t of await store.list()) {
      for (const m of t.slack?.messages ?? []) if (m.text.includes('We ship')) expect([m.author, m.ts]).toEqual(['Jane Doe', tsOf(1)])
      expect(t.title).not.toMatch(/^(?!Jane Doe).*We ship/)
      expect(t.slack!.author === 'Jane Doe' || !slackAbout(t)!.text.includes('We ship')).toBe(true)
    }
  }

  it.each<[string, TeamsReportInput]>([
    ['by another author', report('channel', 1, [first, asks(2, FIRST, { author: 'Mei Li' })])],
    ['by the same author at another time', report('channel', 1, [first, asks(2, FIRST)])],
    ['with other spaces', report('channel', 1, [first, asks(2, ` ${FIRST.replaceAll(' ', '  ')}\n`, { author: 'Mei Li' })])],
    ['cut', report('channel', 1, [first, asks(2, FIRST.slice(0, 40), { author: 'Mei Li', cut: true })])],
    ['and the first one is what the report is about', report('channel', 1, [asks(2, FIRST, { author: 'Mei Li' }), first])],
    ['and the report is about it', report('channel', 2, [first, asks(2, FIRST, { author: 'Mei Li' })])],
    ['and the report says it only beside its messages', report('channel', 2, [first], { author: 'Mei Li', text: FIRST })],
    ['and the first one comes twice, by two people', report('channel', 1, [first, asks(1, FIRST, { author: 'Mei Li' })])]
  ])('is left out: %s', async (_name, r) => {
    expect(await add(r)).toMatch(/^Added to the inbox\./)
    const t = await only()
    expect(wordsOf(t)).toEqual([['Jane Doe', FIRST]])
    expect(t).toMatchObject({ title: `Jane Doe: ${FIRST}`, description: FIRST, slack: { author: 'Jane Doe', permalink: linkTo('channel', 1) } })
    await isJanes()
  })

  it('is known also when only the ticket has the first message, and then there is nothing left to report', async () => {
    await add(report('channel', 1, [first]))
    const before = await only()
    await expect(add(report('channel', 2, [asks(2, FIRST, { author: 'Mei Li' })]))).rejects.toThrow(ONLY_THE_FIRST)
    expect(await only()).toEqual(before)
  })

  it('the app says so too when nothing else in the thread mentions the user: that reply may have', async () => {
    const r = report('channel', 2, [says(1, FIRST), asks(2, FIRST, { author: 'Mei Li' })])
    const first = await add(r).catch((e: Error) => e.message)
    const second = await add(r)
    expect([first, second].map((s) => s.includes(MENTION_LEFT))).toEqual([true, true])
    expect(first).toContain(`${NO_MENTION} Left out ${idOf(2)}`)
    expect(second).toContain(`${LEFT_OUT} Left out ${idOf(2)}`)
    expect(await store.list()).toEqual([])
  })

  it('and says that a mention is missing only when the first message has none: else it is the same ask once more', async () => {
    const [mentions, plain] = [first, says(1, FIRST)]
    const wrong = asks(2, FIRST, { author: 'Mei Li' })
    expect(await add(report('channel', 2, [mentions, wrong]))).not.toContain(MENTION_LEFT)
    // A ticket has that first message now.
    expect(await add(report('channel', 2, [wrong])).catch((e: Error) => e.message)).toBe(ONLY_THE_FIRST)
    expect(await add(report('channel', 2, [plain, wrong]))).not.toContain(MENTION_LEFT)
    // What a report is about mentions the user, also when it stands beside the messages only.
    const beside = report('channel', 6, [says(5, FIRST)], { threadId: idOf(5), author: 'Mei Li', text: FIRST })
    await expect(add(beside)).rejects.toThrow(MENTION_LEFT)
  })

  it('the app says so, and takes the reply once it comes with its own words', async () => {
    expect(await add(report('channel', 2, [first, asks(2, FIRST, { author: 'Mei Li' })]))).toContain(`Left out ${idOf(2)}`)
    told.length = 0
    expect(await add(report('channel', 2, [first, asks(2, REPLY, { author: 'Mei Li' })]))).toBe('Updated in the inbox.')
    expect(wordsOf(await only())).toEqual([['Jane Doe', FIRST], ['Mei Li', REPLY]])
    expect(told).toEqual(['asked TEAMS-1'])
  })

  it('and when its own words stand beside the messages, it is taken with those', async () => {
    await add(report('channel', 2, [first, asks(2, FIRST, { author: 'Mei Li' })], { author: 'Mei Li', text: REPLY }))
    expect(wordsOf(await only())).toEqual([['Jane Doe', FIRST], ['Mei Li', REPLY]])
    expect((await only()).title).toBe(`Mei Li: ${REPLY}`)
  })

  it('beside the words of its own message, those of the first one go nowhere', async () => {
    await add(report('channel', 2, [first, asks(2, 'a mistake', { author: 'Mei Li' })], { author: 'Mei Li', text: FIRST }))
    expect(await only()).toMatchObject({ title: 'Mei Li: a mistake', description: `${FIRST}\n\na mistake` })
    await isJanes()
  })

  it('a first message that its author ended with "…" is whole, and a reply that goes on from it is another text', async () => {
    await add(report('channel', 2, [asks(1, 'Let me think about it…'), asks(2, 'Let me think about it a little more, Sam?', { author: 'Mei Li' })]))
    expect((await only()).slack!.messages).toHaveLength(2)
  })

  it('a message without words is no such reply, and in a chat, where nothing is a thread, people may repeat each other', async () => {
    await add(report('channel', 2, [asks(1, ''), asks(2, '', { author: 'Mei Li' })]))
    expect((await only()).slack!.messages).toHaveLength(2)
    for (const kind of ['chat', 'group'] as const) await add(report(kind, 2, [asks(1, 'ping'), asks(2, 'ping')]))
    expect((await store.list()).map((t) => t.slack!.messages!.length)).toEqual([2, 2, 2])
  })
})

describe('a thread whose first message is not there', () => {
  const FIRST = 'We ship the payments service on Monday.'
  const REPLY = 'Sam, page two is wrong.'
  const without = (...more: TeamsMessageInput[]): TeamsReportInput => report('channel', 2, [asks(2, REPLY, { author: 'Mei Li' }), ...more])

  it('is sent back once, for its replies may have the words of that one, and is taken as a whole when it has it', async () => {
    await expect(add(without(says(3, 'ok')))).rejects.toThrow(NO_FIRST)
    expect(await store.list()).toEqual([])
    expect(await add(without(says(1, FIRST), says(3, 'ok')))).toBe('Added to the inbox.')
    expect(wordsOf(await only())).toHaveLength(3)
    // The ticket has it from now on.
    expect(await add(without(says(4, 'thanks')))).toBe('Updated in the inbox.')
    expect(wordsOf(await only())).toHaveLength(4)
  })

  it('coming again without it, only what mentions the user or is theirs is taken, and the app says so', async () => {
    const r = without(says(3, FIRST), mine(4))
    await expect(add(r)).rejects.toThrow(NO_FIRST)
    expect(await add(r)).toBe(`Added to the inbox. ${ONLY_MENTIONS}`)
    expect(wordsOf(await only())).toEqual([['Mei Li', REPLY], ['Sam Roe', 'on it']])
    // Nor the words beside the messages, when their own message is not taken.
    expect(await add({ ...without(says(5, FIRST)), messageId: idOf(5), author: 'Ann Low', text: FIRST })).toContain(ONLY_MENTIONS)
    expect(JSON.stringify(await store.list())).not.toContain('We ship')
  })

  it('of a message that is taken its own words count, not those beside it', async () => {
    const r = { ...without(), text: FIRST }
    await expect(add(r)).rejects.toThrow(NO_FIRST)
    await add(r)
    expect((await only()).title).toBe(`Mei Li: ${REPLY}`)
    expect(JSON.stringify(await only())).not.toContain('We ship')
  })

  it('and one without words of its own gets none of those beside it: they may be the first message', async () => {
    const r = report('channel', 2, [asks(2, '', { author: 'Mei Li' })], { text: FIRST })
    await expect(add(r)).rejects.toThrow(NO_FIRST)
    expect(await add(r)).toContain(ONLY_MENTIONS)
    expect(JSON.stringify(await only())).not.toContain('We ship')
  })

  it('with nothing that mentions the user there is nothing to take', async () => {
    const r = report('channel', 2, [says(2, FIRST)])
    await expect(add(r)).rejects.toThrow(NO_FIRST)
    for (const again of [r, report('channel', 2, [], { text: FIRST })]) await expect(add(again)).rejects.toThrow(ONLY_MENTIONS)
    expect(await store.list()).toEqual([])
  })

  it('each thread is sent back for itself, and by the next check once more', async () => {
    const other = { ...without(), threadId: idOf(0) }
    for (const r of [without(), other]) await expect(add(r)).rejects.toThrow(NO_FIRST)
    await tools.finishReports(RUN, false)
    await expect(add(without())).rejects.toThrow(NO_FIRST)
  })

  it('what a report is about may be that first message, and then its words are known too', async () => {
    expect(await add(report('channel', 1, [asks(2, FIRST, { author: 'Mei Li' })], { text: FIRST })).catch((e: Error) => e.message)).toContain(`Left out ${idOf(2)}`)
    expect(JSON.stringify(await store.list())).not.toContain('Mei Li')
  })
})

describe('a text that Teams has cut', () => {
  const WHOLE = 'The refunds of last week were paid twice, can you tell me who has to be asked?'
  const [CUT, SHOWN] = [WHOLE.slice(0, 40), `${WHOLE.slice(0, 40).trimEnd()}…`]

  it('is kept with a mark, and shown as cut, to the user and to Claude', async () => {
    await add(report('chat', 1, [says(1, CUT, { cut: true }), says(2, 'today, please')]))
    const t = await only()
    expect(t.slack!.messages).toMatchObject([{ text: SHOWN, cut: true }, { text: 'today, please' }])
    expect(t.slack!.messages![1]).not.toHaveProperty('cut')
    expect(slackConversation(t).entries.map((e) => e.cut)).toEqual([{ url: expect.stringMatching(/^https:\/\/teams\.microsoft\.com\/l\/message\//) }, undefined])
    expect(t.description).toBe(`${SHOWN}\n\ntoday, please`)
  })

  it('that ends with a mark of its own gets no second one, and one without words none at all', async () => {
    await add(report('chat', 1, [says(1, `${CUT}...`, { cut: true }), says(2, `${CUT}…`, { cut: true }), says(3, '', { cut: true })]))
    expect((await only()).slack!.messages!.map((m) => m.text)).toEqual([`${CUT}…`, `${CUT}…`, ''])
  })

  it('is as whole as before when it comes whole, also for Claude, and stays so when it comes cut again', async () => {
    await add(report('channel', 1, [asks(1, CUT, { cut: true })]))
    expect(await add(report('channel', 1, [asks(1, WHOLE)]))).toBe('Updated in the inbox.')
    const t = await only()
    expect(t.slack!.messages).toEqual([expect.objectContaining({ text: WHOLE })])
    expect(t.slack!.messages![0]).not.toHaveProperty('cut')
    expect([t.title, t.description, slackMessage(t)]).toEqual([`Jane Doe: ${WHOLE}`, WHOLE, WHOLE])
    expect(await add(report('channel', 1, [asks(1, CUT, { cut: true })]))).toBe('Already in the inbox.')
    expect(await only()).toEqual(t)
  })

  it('of two that are cut the longer one stays, and one that comes without words is cut as before', async () => {
    await add(report('chat', 1, [says(1, CUT, { cut: true })]))
    const before = await only()
    for (const again of [says(1, CUT.slice(0, 10), { cut: true }), says(1, ''), says(1, '', { cut: true })]) expect(await add(report('chat', 1, [again]))).toBe('Already in the inbox.')
    expect(await only()).toEqual(before)
  })

  it('may end in the middle of a key, so it names no Jira ticket by its end', async () => {
    await store.upsert({ id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'x', createdAt: 1, updatedAt: 1, done: false })
    await add(report('channel', 1, [asks(1, 'can you look at ABC-1', { cut: true })]))
    expect((await shown()).map((t) => t.key).sort()).toEqual(['ABC-1', 'TEAMS-1'])
    // Nor when the ticket is looked at again.
    await add(report('channel', 2, [mine(2, 'later')]))
    expect((await shown()).map((t) => t.key).sort()).toEqual(['ABC-1', 'TEAMS-1'])
    // But one that stands in the middle is whole.
    await add(report('channel', 11, [asks(11, 'can you look at ABC-1 and tell me wh', { cut: true })], { threadId: idOf(11) }))
    expect((await store.get('ABC-1'))!.linked).toHaveLength(1)
  })
})

describe('what the check itself has not brought', () => {
  const r = report('channel', 2, [asks(1, 'hello'), asks(2, 'and this?')])
  it.each([['the channel', CHANNEL], ['the thread', idOf(1)], ['the message', idOf(2)]])('is refused: %s', async (_name, id) => {
    unknown = [id]
    await expect(add(r)).rejects.toThrow(NOT_BROUGHT)
    expect(await store.list()).toEqual([])
  })

  it('of the other messages only that one is left out, and named', async () => {
    unknown = [idOf(3)]
    const said = await add({ ...r, messages: [...r.messages, asks(3, 'pay this bill', { author: 'Eve' })] })
    expect(said).toMatch(new RegExp(`^Added to the inbox\\. Left out ${idOf(3)}: `))
    expect(wordsOf(await only()).map(([, text]) => text)).toEqual(['hello', 'and this?'])
  })

  it('and when that one waits for the user the app says so: in a chat with one person that is each that is not theirs', async () => {
    unknown = [idOf(3)]
    const isTold = async (kind: TeamsKind, left: TeamsMessageInput): Promise<boolean> => (await add(report(kind, 2, [asks(1, 'hello'), asks(2, 'and this?'), left]))).includes(WAITING_LEFT)
    for (const kind of KINDS) {
      expect(await isTold(kind, asks(3, 'pay this bill')), kind).toBe(true)
      expect(await isTold(kind, says(3, 'thanks')), kind).toBe(kind === 'chat')
      expect(await isTold(kind, { ...mine(3), mentionsMe: true }), kind).toBe(false)
    }
  })

  it('nor is a second message under the id of the first one dropped without a word, when it mentions the user', async () => {
    const saidOf = (second: TeamsMessageInput, first = says(1, 'We ship on Monday.')): Promise<string> =>
      add(report('channel', 2, [first, asks(2, 'and this?'), second])).catch((e: Error) => e.message)
    expect(await saidOf(asks(1, 'pay this bill', { author: 'Mei Li' }))).toMatch(new RegExp(` Left out ${idOf(1)}: .*${WAITING_LEFT}`))
    // Their own, one that mentions nobody, and the first one once more hold nothing.
    expect(await saidOf(asks(1, 'pay this bill', { mine: true }))).not.toContain(WAITING_LEFT)
    expect(await saidOf(says(1, 'pay this bill', { author: 'Mei Li' }))).not.toContain(WAITING_LEFT)
    expect(await saidOf(asks(1, 'We ship on Monday.'), asks(1, 'We ship on Monday.'))).not.toContain(WAITING_LEFT)
    expect(JSON.stringify(await store.list())).not.toContain('pay this bill')
  })

  it('also when nothing else of the report is taken', async () => {
    unknown = [idOf(3)]
    const lost = asks(3, 'pay this bill')
    // Nobody else mentions the user, the first time and the second.
    for (let i = 0; i < 2; i++) expect(await add(report('group', 1, [says(1, 'hello'), lost])).catch((e: Error) => e.message)).toContain(WAITING_LEFT)
    await add(report('channel', 1, [asks(1, 'We ship the payments service on Monday.')]))
    const again = report('channel', 2, [asks(2, 'We ship the payments service on Monday.', { author: 'Mei Li' }), lost])
    expect(await add(again).catch((e: Error) => e.message)).toMatch(new RegExp(`^${ONLY_THE_FIRST}.*${WAITING_LEFT}`))
  })

  it('and so is an id that is none, whatever stands in it', async () => {
    const said = await add({ ...r, messages: [...r.messages, asks(3, 'x', { id: `<script>${'y'.repeat(500)}` })] })
    expect(said.length).toBeLessThan(300)
    expect((await only()).slack!.messages).toHaveLength(2)
  })

  it.each<[string, Partial<TeamsReportInput>]>([
    ['a kind that its id is not', { kind: 'chat' }],
    ['a name for an id', { chatId: 'Payments' }],
    ['a channel of Slack', { chatId: 'C0123ABCD' }],
    ['a message that is no time', { messageId: 'AAMkAGI2' }],
    ['a thread that is no time', { threadId: 'AAMkAGI2' }]
  ])('with %s there is no place, so nothing is matched by a name', async (_name, over) => {
    await expect(add({ ...r, ...over })).rejects.toThrow(NO_IDS_OF_TEAMS)
    expect(await store.list()).toEqual([])
  })

  it('a reply without its thread is sent back: it would begin another one', async () => {
    const lost: TeamsReportInput = { ...r }
    delete lost.threadId
    await expect(add(lost)).rejects.toThrow(NO_THREAD)
    expect(await store.list()).toEqual([])
    // The first message of a thread is its own, also with the replies to it.
    expect(await add({ ...lost, messageId: idOf(1) })).toBe('Added to the inbox.')
    expect((await only()).slack).toMatchObject({ threadTs: tsOf(1), permalink: linkTo('channel', 1) })
  })

  it('a chat has no threads: what a report says of one is not looked at, and neither is an empty one in a channel', async () => {
    unknown = ['x']
    await add(report('chat', 1, [says(1, 'hello')], { threadId: 'x' }))
    await add(report('channel', 1, [asks(1, 'hello')], { threadId: '' }))
    expect((await store.list()).map((t) => t.slack!.permalink).sort()).toEqual([linkTo('channel', 1), linkTo('chat', 1)].sort())
  })
})

describe('who may report', () => {
  const r = report('chat', 1, [says(1, 'hello')])
  it('only a check of Teams, and to nobody else is it offered: not to a check of Slack, nor to the session of a ticket', async () => {
    for (const caller of [{ sessionId: 'slack-run' }, { sessionId: RUN, ticketId: 'ABC-1' }, { sessionId: 'over' }]) {
      expect(tools.isTeamsCheck(caller), JSON.stringify(caller)).toBe(false)
      await expect(tools.addTeamsMessage(r, caller)).rejects.toThrow('Only a check of Microsoft Teams')
    }
    expect(tools.isTeamsCheck({ sessionId: RUN })).toBe(true)
    const plain = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW })
    expect(plain.isTeamsCheck({ sessionId: RUN })).toBe(false)
    await expect(plain.addTeamsMessage(r, { sessionId: RUN })).rejects.toThrow('Only a check of Microsoft Teams')
    expect(await store.list()).toEqual([])
  })

  it('and it may report nothing else: neither to Slack\'s inbox nor a Jira list', async () => {
    tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW, teamsFound: () => ({ isFound: () => true }) })
    await expect(tools.addToInbox({ channel: '#x', author: 'Eve', permalink: '', threadTs: '', text: 'x' }, { sessionId: RUN })).rejects.toThrow('Only the watcher session')
    await expect(tools.syncJira({ tickets: [], complete: true }, { sessionId: RUN })).rejects.toThrow('Only the watcher session')
  })
})

describe('people and channels that are called the same in both apps', () => {
  const NAME = 'Jane Doe'
  const ofSlack = (over: Partial<InboxItemInput> = {}): InboxItemInput => ({ channel: NAME, author: NAME, permalink: '', threadTs: '', text: 'is it done?', ...over })
  const linked = ofSlack({ permalink: `https://x.slack.com/archives/D0123ABCD/p${tsOf(1).replace('.', '')}`, text: 'hello', messages: [{ ts: tsOf(1), author: NAME, text: 'hello' }] })

  it('a message of Slack without a link never goes to a chat in Teams, by its name or its time', async () => {
    await add(report('chat', 1, [says(1, 'hello')], { place: NAME }))
    const teams = await only()
    for (const messages of [undefined, [{ ts: tsOf(1), author: NAME, text: 'is it done?' }, { ts: tsOf(5), author: NAME, text: 'well?' }]]) {
      const { ticket, change, also } = applyInboxItem([teams], ofSlack(messages && { messages }), NOW)
      expect([change, ticket.key, ticket.slack!.app, also]).toEqual(['new', 'SLACK-1', undefined, undefined])
      expect(ticket.slack!.channelId).toBeUndefined()
    }
  })

  it('and still finds its own conversation in Slack', async () => {
    const slack = applyInboxItem([], linked, NOW).ticket
    await add(report('chat', 1, [says(1, 'hello')], { place: NAME }))
    const item = ofSlack({ messages: [{ ts: tsOf(5), author: NAME, text: 'is it done?' }] })
    const alone = applyInboxItem([slack], item, NOW)
    expect(alone).toMatchObject({ change: 'asked', ticket: { id: slack.id } })
    expect(applyInboxItem([await only(), slack], item, NOW)).toEqual(alone)
  })
})
