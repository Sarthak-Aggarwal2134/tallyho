// From the click to the ticket, with real files and the real way of a report, and a stand-in for the run: the mark that is there
// before anything goes out, one at a time, never twice, also over a restart, and a ticket that is answered only once Slack says so.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { slackConversation } from '@shared/slackConversation'
import { isWaiting } from '@shared/slackThread'
import { evenText, type ReplyHow, type ReplyRequest } from '@shared/slackReply'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { createToolHandlers } from '../../src/main/ipc'
import { BUSY, createReplies, MOVED, type ReplyService } from '../../src/main/slack/replies'
import type { ReplyCalls, ReplyEnd } from '../../src/main/slack/replyCall'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { seeded } from '../shared/random'

const NOW = 1766700100_000
const ts = (n: number): string => `17667000${String(n).padStart(2, '0')}.000100`
const link = (channel: string, at: number, thread?: number): string => `https://example.slack.com/archives/${channel}/p${ts(at).replace('.', '')}${thread === undefined ? '' : `?thread_ts=${ts(thread)}&cid=${channel}`}`
const by = (at: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(at), author: 'Robin', text: `m${at}`, ...over })
const base = { source: 'slack' as const, title: 't', createdAt: 1, updatedAt: 1, done: false }
const inChannel: Ticket = { ...base, id: 'chan', key: 'SLACK-1', slack: { channel: 'support', author: 'Robin', channelId: 'C0EXAMPLE1', permalink: link('C0EXAMPLE1', 12, 10), threadTs: ts(10), readAt: 1, messages: [by(10), by(12, { threadTs: ts(10), mentionsMe: true })] } }
const direct: Ticket = { ...base, id: 'dm', key: 'SLACK-2', slack: { channel: 'Robin', author: 'Robin', channelId: 'D0EXAMPLE1', permalink: link('D0EXAMPLE1', 12), threadTs: ts(12), readAt: 1, messages: [by(12)] } }
const toChannel = (over: Partial<ReplyRequest> = {}): ReplyRequest => ({ place: { channelId: 'C0EXAMPLE1', threadTs: ts(10) }, text: 'On it', how: 'send', ...over })
const toDirect = (over: Partial<ReplyRequest> = {}): ReplyRequest => ({ place: { channelId: 'D0EXAMPLE1' }, text: 'On it', how: 'send', ...over })

let dir: string
let store: TicketStore
let how: ReplyHow
let isOnline: boolean
let made: Array<Parameters<ReplyCalls['call']>[0]>
let marksAtCall: Array<Ticket['replies']>
let answer: (r: Parameters<ReplyCalls['call']>[0]) => ReplyEnd | Promise<ReplyEnd>
let changed: Ticket[]
let service: ReplyService

let told: unknown[]
const start = (over: { store?: Partial<TicketStore> } = {}): ReplyService => {
  const its = { ...store, ...over.store }
  const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW, onTicketChanged: (t) => changed.push(t) })
  return createReplies({
    store: its,
    calls: {
      way: async () => ({ ok: true, how }),
      call: async (r) => {
        made.push(r)
        marksAtCall.push((await store.listAll()).flatMap((t) => t.replies ?? []))
        return answer(r)
      },
      stop: () => undefined
    },
    isOnline: () => isOnline,
    now: () => NOW,
    onTicketChanged: (t) => changed.push(t),
    onGoing: (all) => told.push(all),
    onOver: (over) => told.push(over),
    addOwn: (item) => tools.addFound(item, { users: [], groups: [] })
  })
}
const get = async (id: string): Promise<Ticket> => (await store.get(id))!

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-replies-'))
  store = createTicketStore(dir)
  await store.upsert(inChannel)
  await store.upsert(direct)
  how = 'send'
  isOnline = true
  made = []
  marksAtCall = []
  answer = () => ({ is: 'sent', ts: ts(90) })
  changed = []
  told = []
  service = start()
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

describe('an answer that Slack confirmed', () => {
  it('stands in the thread as "You", and the ticket counts as answered from then on, not before', async () => {
    let isWaitingYet: boolean | undefined
    answer = async () => {
      isWaitingYet = isWaiting(await get('chan'))
      return { is: 'sent', ts: ts(90) }
    }
    const r = await service.sendReply('chan', toChannel({ text: 'a < b & "c"' }))
    expect(isWaitingYet).toBe(true)
    expect(r).toMatchObject({ ok: true, how: 'send' })
    const t = await get('chan')
    expect(isWaiting(t)).toBe(false)
    expect(t.replies).toBeUndefined()
    const last = slackConversation(t).entries.at(-1)!
    expect([last.mine, last.parts.map((p) => p.text).join(''), last.id]).toEqual([true, 'a < b & "c"', ts(90)])
    expect(made).toEqual([{ how: 'send', place: { channelId: 'C0EXAMPLE1', threadTs: ts(10) }, text: 'a < b & "c"', after: ts(12) }])
  })

  it('in direct messages too, in the conversation or in the thread there', async () => {
    await service.sendReply('dm', toDirect())
    expect(isWaiting(await get('dm'))).toBe(false)
    await store.update('dm', (t) => ({ ...t, slack: { ...t.slack!, messages: [...t.slack!.messages!, by(92, { threadTs: ts(12) })] } }))
    expect(isWaiting(await get('dm'))).toBe(true)
    answer = () => ({ is: 'sent', ts: ts(95) })
    await service.sendReply('dm', toDirect({ place: { channelId: 'D0EXAMPLE1', threadTs: ts(12) } }))
    expect((await get('dm')).slack!.messages!.at(-1)).toMatchObject({ ts: ts(95), threadTs: ts(12), mine: true })
    expect(isWaiting(await get('dm'))).toBe(false)
  })

  it('a check that brings it again changes nothing', async () => {
    await service.sendReply('chan', toChannel())
    const before = await get('chan')
    const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW + 1 })
    await tools.addToInbox({ channel: 'support', author: 'Robin', permalink: link('C0EXAMPLE1', 12, 10), threadTs: ts(10), text: 'm12', messages: [by(10), by(12, { threadTs: ts(10), mentionsMe: true }), { ts: ts(90), author: 'Sam', text: 'On it', mine: true, threadTs: ts(10) }] }, { sessionId: 'x' })
    const after = await get('chan')
    expect(after.slack!.messages).toHaveLength(3)
    expect([after.done, isWaiting(after), after.updatedAt]).toEqual([before.done, false, before.updatedAt])
  })

  it('a thread that is attached to a Jira ticket gets it as well', async () => {
    await store.upsert({ ...base, id: 'PAY-7', source: 'jira', key: 'PAY-7', linked: [{ ...inChannel.slack!, permalink: link('C0EXAMPLE5', 12, 10), channelId: 'C0EXAMPLE5' }] })
    await service.sendReply('PAY-7', toChannel({ place: { channelId: 'C0EXAMPLE5', threadTs: ts(10) } }))
    const t = await get('PAY-7')
    expect(t.linked![0]!.messages!.at(-1)).toMatchObject({ mine: true, text: 'On it' })
    expect(t.replies).toBeUndefined()
  })
})

// The window that has sent it can be gone by then, and the ticket's page in another one.
describe('what every window hears of it', () => {
  const place = { channelId: 'C0EXAMPLE1', threadTs: ts(10) }

  it('that it is on its way, and that it has arrived, with the text as it was sent', async () => {
    let during: unknown
    answer = () => ((during = service.going()), { is: 'sent', ts: ts(90) })
    expect(service.going()).toEqual({ all: [], n: 0 })
    await service.sendReply('chan', toChannel({ text: 'On\u00a0it' }))
    expect(during).toEqual({ all: [{ place, how: 'send' }], n: 0 })
    expect(told).toEqual([[{ place, how: 'send' }], { n: 1, place, text: 'On it', isSent: true }, []])
    expect(service.going()).toEqual({ all: [], n: 1 })
  })

  it('why it did not go, but for one of which nobody knows: there the ticket says what to do', async () => {
    answer = () => ({ is: 'not-sent', reason: 'Slack said no.' })
    await service.sendReply('chan', toChannel())
    answer = () => ({ is: 'unsure', reason: 'No answer.' })
    await service.sendReply('chan', toChannel())
    expect(told.filter((x) => !Array.isArray(x))).toEqual([{ n: 1, place, text: 'On it', isSent: false, reason: 'Slack said no.' }, { n: 2, place, text: 'On it', isSent: false }])
  })

  it('nothing of a press that began nothing', async () => {
    let end: (() => void) | undefined
    answer = () => new Promise((resolve) => void (end = () => resolve({ is: 'sent', ts: ts(90) })))
    const first = service.sendReply('chan', toChannel())
    expect(await service.sendReply('chan', toChannel({ text: 'Twice' }))).toEqual({ ok: false, reason: BUSY })
    expect(told).toHaveLength(1)
    while (!end) await new Promise((r) => setTimeout(r, 2))
    end()
    await first
    expect(told).toHaveLength(3)
  })
})

describe('a draft', () => {
  it('leaves the ticket waiting, and a note that it is there', async () => {
    how = 'draft'
    answer = () => ({ is: 'drafted' })
    expect(await service.sendReply('chan', toChannel({ how: 'draft' }))).toMatchObject({ ok: true, how: 'draft' })
    const t = await get('chan')
    expect(isWaiting(t)).toBe(true)
    expect(t.replies).toEqual([{ channelId: 'C0EXAMPLE1', threadTs: ts(10), at: NOW, after: ts(12), how: 'draft', text: 'On it' }])
    // It is no reason to hold back the next one; Slack says itself that one waits, and then the note of the first is there again.
    answer = () => ({ is: 'not-sent', reason: 'A draft already waits' })
    expect(await service.sendReply('chan', toChannel({ how: 'draft', text: 'Two' }))).toMatchObject({ ok: false, reason: 'A draft already waits' })
    expect((await get('chan')).replies).toEqual(t.replies)
    await service.forget(toChannel().place)
    expect((await get('chan')).replies).toBeUndefined()
  })
})

describe('what must not go out', () => {
  it.each<[string, string, ReplyRequest, string]>([
    ['nothing', 'chan', toChannel({ text: ' \n' }), 'Write something first.'],
    ['more than Slack takes', 'chan', toChannel({ text: 'x'.repeat(4001) }), '4,001 characters. Slack takes 4,000 at most.'],
    ['an answer for another thread', 'chan', toChannel({ place: { channelId: 'C0EXAMPLE1', threadTs: ts(12) } }), MOVED],
    ['one for the channel itself', 'chan', toChannel({ place: { channelId: 'C0EXAMPLE1' } }), MOVED],
    ['one for the conversation of another ticket', 'chan', toDirect(), MOVED],
    ['one of a ticket that is gone', 'nope', toChannel(), MOVED]
  ])('%s', async (_name, id, r, reason) => {
    expect(await service.sendReply(id, r)).toMatchObject({ ok: false, reason })
    expect(made).toEqual([])
    expect((await store.listAll()).flatMap((t) => t.replies ?? [])).toEqual([])
  })

  it('what the button did not say', async () => {
    how = 'draft'
    expect(await service.sendReply('chan', toChannel())).toMatchObject({ ok: false, how: 'draft' })
    how = 'send'
    expect(await service.sendReply('chan', toChannel({ how: 'draft' }))).toMatchObject({ ok: false, how: 'send' })
    expect(made).toEqual([])
  })

  it('anything while the Mac is offline, or when the mark cannot be saved', async () => {
    isOnline = false
    expect(await service.sendReply('chan', toChannel())).toMatchObject({ ok: false, reason: expect.stringContaining('offline') as string })
    isOnline = true
    service = start({ store: { update: async () => Promise.reject(new Error('disk full')) } })
    expect(await service.sendReply('chan', toChannel())).toEqual({ ok: false, reason: 'The app could not save the ticket, so nothing went to Slack.' })
    expect(made).toEqual([])
  })
})

describe('never twice', () => {
  it('the mark is on the ticket before the call, with the text', async () => {
    await service.sendReply('chan', toChannel())
    expect(marksAtCall).toEqual([[{ channelId: 'C0EXAMPLE1', threadTs: ts(10), at: NOW, after: ts(12), how: 'send', text: 'On it', isOpen: true }]])
  })

  it('a second click while one is on its way does nothing; another ticket goes at the same time', async () => {
    let come: (e: ReplyEnd) => void = () => undefined
    answer = ({ place }) => (place.channelId === 'C0EXAMPLE1' ? new Promise((r) => (come = r)) : { is: 'sent', ts: ts(91) })
    const first = service.sendReply('chan', toChannel())
    expect(await service.sendReply('chan', toChannel())).toEqual({ ok: false, reason: BUSY })
    expect(service.isSending()).toBe(true)
    expect(await service.sendReply('dm', toDirect())).toMatchObject({ ok: true })
    await expect(service.forget(toChannel().place)).rejects.toThrow(BUSY)
    await expect.poll(() => made.length).toBe(2)
    come({ is: 'sent', ts: ts(90) })
    expect(await first).toMatchObject({ ok: true })
    expect(service.isSending()).toBe(false)
    expect(made.map((m) => m.place.channelId).sort()).toEqual(['C0EXAMPLE1', 'D0EXAMPLE1'])
  })

  it('after "may have gone through" nothing else goes there, also from another ticket and after a restart, until the user has looked', async () => {
    await store.upsert({ ...direct, id: 'dm2', key: 'SLACK-3', slack: { ...direct.slack!, messages: [by(13)], permalink: link('D0EXAMPLE1', 13) } })
    answer = () => ({ is: 'unsure', reason: 'Claude Code did not answer in time.' })
    const r = await service.sendReply('dm', toDirect())
    expect(r).toMatchObject({ ok: false, isUnsure: true, reason: 'It may have gone through. Look in Slack. Claude Code did not answer in time.', ticket: { id: 'dm' } })
    expect(isWaiting(await get('dm'))).toBe(true)
    for (const s of [service, start()]) for (const id of ['dm', 'dm2']) expect(await s.sendReply(id, toDirect({ text: 'Again' }))).toMatchObject({ ok: false, isUnsure: true })
    expect(made).toHaveLength(1)
    await service.forget({ channelId: 'D0EXAMPLE1' })
    answer = () => ({ is: 'sent', ts: ts(91) })
    expect(await service.sendReply('dm2', toDirect())).toMatchObject({ ok: true })
  })

  it('the mark is found though its ticket goes into another one meanwhile, and is brought up to date there', async () => {
    await store.upsert({ ...base, id: 'PAY-7', source: 'jira', key: 'PAY-7', url: 'https://team.atlassian.net/browse/PAY-7' })
    answer = () => ({ is: 'unsure', reason: 'x' })
    await service.sendReply('chan', toChannel())
    const tools = createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW + 1 })
    const report = (...more: SlackMessage[]) => tools.addToInbox({ channel: 'support', author: 'Robin', permalink: link('C0EXAMPLE1', 12, 10), threadTs: ts(10), text: 'm12', messages: [by(10), by(12, { threadTs: ts(10), mentionsMe: true }), ...more] }, { sessionId: 'x' })
    await report(by(20, { threadTs: ts(10), text: 'it is PAY-7' }))
    expect((await get('chan')).mergedInto).toBe('PAY-7')
    for (const at of [21, 22]) {
      expect(await service.sendReply('PAY-7', toChannel())).toMatchObject({ ok: false, isUnsure: true })
      await report(by(at, { threadTs: ts(10), mentionsMe: true }))
    }
    expect(await service.sendReply('PAY-7', toChannel())).toMatchObject({ ok: false, isUnsure: true })
    expect(made).toHaveLength(1)
  })

  it('a mark that is being taken away holds the place: an answer that begins then would lose its own', async () => {
    how = 'draft'
    answer = () => ({ is: 'drafted' })
    await service.sendReply('chan', toChannel({ how: 'draft' }))
    let go: () => void = () => undefined
    const slow = new Promise<void>((r) => (go = r))
    let isSlow = true
    service = start({ store: { listAll: async () => (isSlow && ((isSlow = false), await slow), store.listAll()) } })
    const gone = service.forget(toChannel().place)
    // Two at once, a check's and a click's, are one.
    const again = service.forget(toChannel().place)
    expect(service.isSending()).toBe(false)
    answer = () => ({ is: 'unsure', reason: 'x' })
    const pressed = service.sendReply('chan', toChannel({ how: 'draft', text: 'Two' }))
    expect(await pressed).toEqual({ ok: false, reason: BUSY })
    go()
    await Promise.all([gone, again])
    expect((await get('chan')).replies).toBeUndefined()
    expect(await service.sendReply('chan', toChannel({ how: 'draft', text: 'Two' }))).toMatchObject({ isUnsure: true })
    expect((await get('chan')).replies).toMatchObject([{ text: 'Two', isOpen: true }])
  })

  it('a ticket that goes into another one between the click and the mark sends nothing', async () => {
    service = start({ store: { update: (id, fn) => store.update(id, (t) => fn({ ...t, mergedInto: 'dm' })) } })
    expect(await service.sendReply('chan', toChannel())).toEqual({ ok: false, reason: MOVED })
    expect(made).toEqual([])
  })

  it('a quit while it runs leaves the mark for the next start, and nothing is sent by that start', async () => {
    answer = () => new Promise(() => undefined)
    void service.sendReply('chan', toChannel())
    await expect.poll(() => made.length).toBe(1)
    const next = start()
    expect(await next.sendReply('chan', toChannel())).toMatchObject({ ok: false, isUnsure: true })
    expect(made).toHaveLength(1)
  })

  it('once a check has seen it in the thread, that is no question any more', async () => {
    answer = () => ({ is: 'unsure', reason: 'x' })
    await service.sendReply('chan', toChannel())
    await store.update('chan', (t) => ({ ...t, slack: { ...t.slack!, messages: [...t.slack!.messages!, by(99, { mine: true, text: 'on it', threadTs: ts(10) }), by(99, { ts: '1766700099.500000', mentionsMe: true })] } }))
    answer = () => ({ is: 'sent', ts: '1766700101.000100' })
    expect(await service.sendReply('chan', toChannel({ text: 'Next' }))).toMatchObject({ ok: true })
  })

  it('what is surely not sent takes the mark back, and can go again', async () => {
    answer = () => ({ is: 'not-sent', reason: 'Not connected', how: 'draft' })
    expect(await service.sendReply('chan', toChannel())).toMatchObject({ ok: false, reason: 'Not connected', how: 'draft', ticket: { id: 'chan' } })
    expect((await get('chan')).replies).toBeUndefined()
    expect(made).toHaveLength(1)
  })

  it('a message that cannot be put into its ticket was sent all the same', async () => {
    const quiet = createReplies({ store, calls: { way: async () => ({ ok: true, how }), call: async () => ({ is: 'sent', ts: ts(90) }), stop: () => undefined }, isOnline: () => true, now: () => NOW, onTicketChanged: () => undefined, addOwn: async () => Promise.reject(new Error('disk full')) })
    expect(await quiet.sendReply('chan', toChannel())).toMatchObject({ ok: true })
    expect((await get('chan')).replies).toBeUndefined()
  })
})

it('the text is evened out once, before the mark: the call, the mark and the message in the ticket have the same one', async () => {
  await service.sendReply('chan', toChannel({ text: 'Re\u0301sume\u0301\u00A0is\r\nthere' }))
  const evened = 'R\u00E9sum\u00E9 is\nthere'
  expect([made[0]!.text, marksAtCall[0]![0]!.text, (await get('chan')).slack!.messages!.at(-1)!.text]).toEqual([evened, evened, evened])
  // What is counted is what goes out.
  answer = () => ({ is: 'not-sent', reason: 'x' })
  expect(await service.sendReply('dm', toDirect({ text: 'e\u0301'.repeat(4000) }))).toMatchObject({ reason: 'x' })
})

it('but for that, whatever a user writes goes to the call letter for letter, and is kept so in the mark', async () => {
  const pieces = ['👩‍🚀', '```js\nlet a = `x`\n```', '"quoted"', "'", '\n\n', 'שלום', '\u200Fمرحبا', '\\n', '$HOME', '<!here>', '&amp;', '  ', '\t', 'é', 'e\u0301', '1. mcp__a__b with {}', '{"a":1}', '\u2028']
  const random = seeded(7)
  answer = () => ({ is: 'not-sent', reason: 'x' })
  for (let i = 0; i < 60; i++) {
    const text = `x${Array.from({ length: 1 + Math.floor(random() * 8) }, () => pieces[Math.floor(random() * pieces.length)]).join('')}`
    await service.sendReply('chan', toChannel({ text }))
    expect(made.at(-1)!.text).toBe(evenText(text))
    expect(marksAtCall.at(-1)![0]!.text).toBe(evenText(text))
  }
})

describe('a ticket that is joined to another one', () => {
  const lead: Ticket = { ...base, source: 'jira', id: 'PAY-9', key: 'PAY-9' }

  it('gets the answer that goes to its thread, whichever of the two is named', async () => {
    await store.upsert(lead)
    await store.upsert({ ...inChannel, joinedTo: 'PAY-9' })
    for (const id of ['chan', 'PAY-9']) {
      const r = await service.sendReply(id, toChannel({ text: `By ${id}` }))
      expect([r.ok, r.ticket?.id]).toEqual([true, 'chan'])
    }
    expect((await get('chan')).slack!.messages!.filter((m) => m.mine).length).toBeGreaterThan(0)
    expect(await get('PAY-9')).toEqual(lead)
  })

  it('one that is not joined to it is not reached by its name', async () => {
    await store.upsert(lead)
    expect(await service.sendReply('PAY-9', toChannel())).toEqual({ ok: false, reason: MOVED })
    expect(made).toEqual([])
  })
})
