// A model gives a message without its words or its author now and then. What was known of it stays, and what the report says beside
// its messages is not lost (D1). All through the real tool handler and the real store.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { slackPreview } from '@shared/slackThread'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { createToolHandlers } from '../../src/main/ipc'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'

const [C, D] = ['C0123ABCD', 'D0123ABCD']
const NOW = 1_700_100_000_000
const ts = (n: number): string => `${1_700_000_000 + n}.000100`
const link = (channelId: string, n: number): string => `https://x.slack.com/archives/${channelId}/p${ts(n).replace('.', '')}${n === 1 ? '' : `?thread_ts=${ts(1)}&cid=${channelId}`}`
const ME = '<@U0123ABCD|sam>'
const said = (n: number, text: string, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text, ...(n > 1 && { threadTs: ts(1) }), ...over })
const asks = (n: number, text: string, over: Partial<SlackMessage> = {}): SlackMessage => said(n, text, { mentionsMe: true, ...over })
/** A report about the n-th message. `text` and `author` are what it says beside its messages. */
const report = (n: number, messages: SlackMessage[], over: Partial<InboxItemInput> = {}, channelId = C): InboxItemInput => {
  const about = messages.find((m) => m.ts === ts(n))
  return { channel: channelId === D ? 'DM with Jane' : '#x', author: about?.author ?? '', permalink: link(channelId, n), threadTs: ts(1), text: about?.text ?? '', messages, ...over }
}

let root: string
let store: TicketStore
let tools: ReturnType<typeof createToolHandlers>
let add: (item: InboxItemInput) => Promise<string>
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-words-'))
  store = createTicketStore(root)
  tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW, mentionIds: () => ({ users: ['U0123ABCD'], groups: [] }) })
  add = (item) => tools.addToInbox(item, { sessionId: 'w' })
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const only = async (): Promise<Ticket> => {
  const all = await store.list()
  expect(all).toHaveLength(1)
  return all[0]!
}
const wordsOf = (t: Ticket): Array<[string, string]> => (t.slack?.messages ?? t.linked?.[0]?.messages ?? []).map((m) => [m.author, m.text])

const FIRST = `${ME} stop the migration of the orders table today`
const NEXT = `${ME} any news?`

describe('a report that gives a known message without its words or its author', () => {
  it.each([['a channel', C], ['a direct message', D]])('in %s: both stay, in the list, the title and the description', async (_name, channelId) => {
    await add(report(1, [asks(1, FIRST)], {}, channelId))
    const before = await only()
    expect(await add(report(1, [asks(1, '', { author: '' })], { text: FIRST }, channelId))).toBe('Already in the inbox.')
    expect(await only()).toEqual(before)
    await add(report(2, [said(1, '', { author: '' }), asks(2, NEXT, { author: 'Mei Li' })], {}, channelId))
    const t = await only()
    expect(wordsOf(t)).toEqual([['Jane Doe', FIRST], ['Mei Li', NEXT]])
    expect([t.title, t.description]).toEqual(['Mei Li: @sam any news?', `${FIRST}\n\n${NEXT}`])
  })

  it('and nothing beside its messages either, or something else: what is known counts', async () => {
    await add(report(1, [asks(1, FIRST)]))
    const before = await only()
    for (const text of ['', 'a summary of the thread']) await add(report(1, [asks(1, '', { author: '' })], { text, author: '' }))
    expect(await only()).toEqual(before)
  })

  it('of a ticket from version 1.1, which has the words only in its description', async () => {
    await add(report(1, [asks(1, FIRST)]))
    const t = await only()
    delete t.slack!.messages
    delete t.slack!.readAt
    await store.upsert(t)
    await add(report(2, [asks(1, '', { author: '' }), asks(2, NEXT)]))
    expect(wordsOf(await only())).toEqual([['Jane Doe', FIRST], ['Jane Doe', NEXT]])
  })

  it('in a thread that is attached to a ticket, and in its hidden ticket', async () => {
    await store.upsert({ id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'Refunds', createdAt: 1, updatedAt: 1, done: false })
    const words = `${FIRST}, see ABC-1`
    await add(report(1, [asks(1, words)]))
    await add(report(2, [said(1, '', { author: '' }), asks(2, NEXT)]))
    const [host, hidden] = [await store.get('ABC-1'), (await store.listAll()).find((t) => t.mergedInto === 'ABC-1')]
    for (const t of [host!, hidden!]) expect(wordsOf(t)).toEqual([['Jane Doe', words], ['Jane Doe', NEXT]])
  })
})

describe('a new message whose words are only beside the messages of the report', () => {
  it.each([['a channel', C], ['a direct message', D]])('in %s: it has them, and its author', async (_name, channelId) => {
    await add(report(1, [asks(1, '', { author: '' })], { author: 'Raj Rao', text: FIRST }, channelId))
    const t = await only()
    expect(wordsOf(t)).toEqual([['Raj Rao', FIRST]])
    expect([t.title, t.description, t.slack?.author]).toEqual(['Raj Rao: @sam stop the migration of the orders table today', FIRST, 'Raj Rao'])
    expect(slackPreview(t)?.text).toBe('@sam stop the migration of the orders table today')
  })

  it('but not when they are those of another message in it: a file has no words', async () => {
    await add(report(2, [asks(1, FIRST), said(2, '', { author: 'Mei Li' })], { author: 'Jane Doe', text: FIRST }))
    expect(wordsOf(await only())).toEqual([['Jane Doe', FIRST], ['Mei Li', '']])
  })

  it('they come with a later report: the title and the description have them too', async () => {
    await add(report(1, [asks(1, '')], { text: '' }))
    expect((await only()).description).toBe('')
    await add(report(1, [asks(1, FIRST)]))
    const t = await only()
    expect([wordsOf(t), t.title, t.description]).toEqual([[['Jane Doe', FIRST]], 'Jane Doe: @sam stop the migration of the orders table today', FIRST])
  })

  it('when the report names its thread as the list does, and is about a message that the ticket has: the new one has them', async () => {
    await add(report(1, [asks(1, FIRST)]))
    await add({ ...report(2, [asks(1, FIRST), asks(2, '', { author: '' })]), permalink: `${C}/${ts(1)}`, author: 'Mei Li', text: NEXT })
    expect(wordsOf(await only())).toEqual([['Jane Doe', FIRST], ['Mei Li', NEXT]])
    // It never puts them in the place of what is known.
    await add({ ...report(2, [asks(1, FIRST), asks(2, '', { author: '' })]), permalink: `${C}/${ts(1)}`, author: 'Raj Rao', text: 'something else' })
    expect(wordsOf(await only())).toEqual([['Jane Doe', FIRST], ['Mei Li', NEXT]])
  })

  it('when the report never had a link, and is put in at the end of the run', async () => {
    await expect(add(report(1, [asks(1, '', { author: '' })], { permalink: '', author: 'Raj Rao', text: FIRST }))).rejects.toThrow(/permalink/)
    expect(await tools.finishReports('w', true)).toEqual({ added: 1, leftOut: 0 })
    const t = await only()
    expect([wordsOf(t), t.description]).toEqual([[['Raj Rao', FIRST]], FIRST])
  })
})
