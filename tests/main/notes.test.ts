// A ticket with a note to oneself, with real files and the real way of a report, and a stand-in for the run in Slack.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { noteText, type NoteRequest } from '@shared/newTicket'
import type { ReplyHow } from '@shared/slackReply'
import type { Ticket } from '@shared/ticket'
import { createToolHandlers } from '../../src/main/ipc'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { createNotes, NOTE_BUSY, type NoteService } from '../../src/main/slack/notes'
import type { NoteEnd } from '../../src/main/slack/replyCall'
import { createTicketMaker } from '../../src/main/store/newTicket'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'

const NOW = 1766700100_000
const URL = 'https://example.slack.com/archives/D0EXAMPLE5'
const click = (over: Partial<NoteRequest> = {}): NoteRequest => ({ title: 'Look at the invoice', description: 'It is in `drafts`', todo: true, how: 'draft', ...over })

let dir: string
let store: TicketStore
let how: ReplyHow
let isOnline: boolean
let sent: Array<{ how: ReplyHow; text: string }>
let atCall: Ticket[]
let changed: Ticket[]
let answer: () => NoteEnd | Promise<NoteEnd>
let service: NoteService
const start = (over: Partial<TicketStore> = {}): NoteService => {
  const its = { ...store, ...over }
  return createNotes({
    store: its,
    makeTicket: createTicketMaker({ store: its, now: () => NOW }),
    calls: {
      way: async () => ({ ok: true, how }),
      learnSelf: async () => undefined,
      note: async (r) => {
        sent.push(r)
        atCall = await store.listAll()
        return answer()
      }
    },
    isOnline: () => isOnline,
    now: () => NOW,
    onTicketChanged: (t) => changed.push(t)
  })
}
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'td-notes-'))
  store = createTicketStore(dir)
  how = 'draft'
  isOnline = true
  sent = []
  atCall = []
  changed = []
  answer = () => ({ is: 'drafted', channelId: 'D0EXAMPLE5', url: URL })
  service = start()
})
afterEach(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))

describe('the click', () => {
  it('makes the ticket first, in To do and with an open mark, and then sends what stood on the screen', async () => {
    const r = await service.createWithNote(click())
    expect(atCall).toMatchObject([{ source: 'manual', key: 'TD-1', title: 'Look at the invoice', description: 'It is in `drafts`', todo: { at: NOW }, note: { isOpen: true, how: 'draft', at: NOW } }])
    expect(sent).toEqual([{ how: 'draft', text: 'Look at the invoice\n\nIt is in `drafts`' }])
    expect(r).toMatchObject({ ok: true, ticket: { note: { channelId: 'D0EXAMPLE5', url: URL } } })
    const [saved] = await store.listAll()
    expect(saved!.note).toEqual({ at: NOW, how: 'draft', text: sent[0]!.text, channelId: 'D0EXAMPLE5', url: URL })
    // The window hears of it once it is known what became of the note.
    expect(changed.map((t) => t.note?.isOpen)).toEqual([undefined])
  })

  it('one that Slack refuses leaves the ticket, which says so', async () => {
    answer = () => ({ is: 'not-sent', reason: 'A draft to yourself already waits.', isRefused: true })
    expect(await service.createWithNote(click())).toMatchObject({ ok: true, ticket: { todo: {}, note: { failed: 'A draft to yourself already waits.' } } })
    expect((await store.listAll())[0]!.note?.isOpen).toBeUndefined()
  })

  it.each<[string, NoteEnd]>([
    ['the button has to say something else', { is: 'not-sent', reason: 'It can send: press it to send.', how: 'send' }],
    ['another model is taken for the next press', { is: 'not-sent', reason: 'Press it again.' }],
    ['the connector did not load in time', { is: 'not-sent', reason: "Claude Code's Slack connector did not load in time. Try again." }]
  ])('%s: nothing was sent, no ticket is left, and the next press makes one, not two', async (_name, end) => {
    answer = async () => {
      expect((await store.listAll()).map((t) => service.isMaking(t.id))).toEqual([true])
      return end
    }
    expect(await service.createWithNote(click())).toEqual({ ok: false, reason: end.is === 'not-sent' ? end.reason : '', ...('how' in end && { how: 'send' }) })
    expect([await store.listAll(), changed]).toEqual([[], []])
    answer = () => ({ is: 'sent', channelId: 'D0EXAMPLE5' })
    how = 'send'
    expect(await service.createWithNote(click({ how: 'send' }))).toMatchObject({ ok: true })
    expect(await store.listAll()).toHaveLength(1)
  })

  it('the app is closed before it went: the ticket stays with all that was typed, as the dialog is gone too, and says so', async () => {
    answer = () => (service.stop(), { is: 'not-sent', reason: 'Stopped by the app.' })
    expect(await service.createWithNote(click())).toMatchObject({ ok: true, ticket: { note: { failed: 'The app was closed before anything went there.' } } })
    expect(await store.listAll()).toMatchObject([{ title: 'Look at the invoice', description: 'It is in `drafts`', todo: {} }])
  })

  it('one whose end nobody saw stays open, and nothing goes a second time by itself', async () => {
    answer = () => ({ is: 'unsure', reason: 'x' })
    expect(await service.createWithNote(click())).toMatchObject({ ok: true, ticket: { note: { isOpen: true } } })
    start()
    expect(sent).toHaveLength(1)
  })

  it.each<[string, Partial<NoteRequest>, () => void]>([
    ['no title', { title: ' \u200b ' }, () => undefined],
    ['a text that is too long', { description: 'x'.repeat(4000) }, () => undefined],
    ['the button said something else', {}, () => (how = 'send')],
    ['the Mac is offline', {}, () => (isOnline = false)]
  ])('%s: no ticket, and no note', async (_name, over, change) => {
    change()
    expect(await service.createWithNote(click(over))).toMatchObject({ ok: false })
    expect([await store.listAll(), sent]).toEqual([[], []])
  })

  it('nothing goes when the ticket cannot be saved', async () => {
    service = start({ upsert: async () => Promise.reject(new Error('disk full')) })
    expect(await service.createWithNote(click())).toEqual({ ok: false, reason: 'The app could not save the ticket, so nothing went to Slack.' })
    expect(sent).toEqual([])
  })

  it('two at once are one', async () => {
    const both = await Promise.all([service.createWithNote(click()), service.createWithNote(click())])
    expect(both[1]).toEqual({ ok: false, reason: NOTE_BUSY })
    expect([(await store.listAll()).length, sent.length, service.isSending()]).toEqual([1, 1, false])
  })

  it('that he has read what became of it is kept, and what the app learned of the conversation too', async () => {
    const r = await service.createWithNote(click())
    const t = await service.read(r.ok ? r.ticket.id : '')
    expect(t.note).toMatchObject({ isRead: true, channelId: 'D0EXAMPLE5' })
  })
})

describe('a check that finds the note later', () => {
  const ts = (n: number): string => `${Math.floor(NOW / 1000) + n}.000100`
  const report = (channel: string, text: string, n: number, over: Partial<InboxItemInput> = {}): InboxItemInput => ({
    channel: 'Robin',
    author: 'Robin',
    permalink: `https://example.slack.com/archives/${channel}/p${ts(n).replace('.', '')}`,
    threadTs: ts(n),
    text,
    messages: [{ ts: ts(n), author: 'Robin', text }],
    ...over
  })
  const check = async (item: InboxItemInput): Promise<Ticket[]> => {
    await createToolHandlers({ store, isWatcherSession: () => true, now: () => NOW + 600_000 }).addToInbox(item, { sessionId: 'run' })
    return store.listAll()
  }
  // As Slack writes it, and as a model may report it that forgets whose it is.
  const AS_SLACK = '*Look at the invoice*\nIt is in `drafts`'

  it('makes no second ticket, though the model did not mark it as his own', async () => {
    await service.createWithNote(click())
    expect(await check(report('D0EXAMPLE5', AS_SLACK, 60))).toHaveLength(1)
    expect(await check(report('D0EXAMPLE5', AS_SLACK, 60, { messages: [] }))).toHaveLength(1)
  })

  it('nor when he changed the draft before he sent it, or wrote something else to himself', async () => {
    await service.createWithNote(click())
    expect(await check(report('D0EXAMPLE5', 'Look at both invoices', 60))).toHaveLength(1)
  })

  /** The user is Kim. The model has marked one message as his, and forgot it with the note. */
  const ownWith = (n: number, author = 'Kim'): Partial<InboxItemInput> => ({ author, messages: [{ ts: ts(n - 1), author: 'Kim', text: 'Hi', mine: true }, { ts: ts(n), author, text: AS_SLACK }] })

  it('nor when nobody saw where the note went: in the ten minutes after the click its words tell, of a message of his own', async () => {
    answer = () => ({ is: 'unsure', reason: 'x' })
    await service.createWithNote(click())
    expect(await check(report('D0EXAMPLE5', AS_SLACK, 5, ownWith(5)))).toHaveLength(1)
    expect(await check(report('D0EXAMPLE5', AS_SLACK, 11 * 60, ownWith(11 * 60)))).toHaveLength(2)
  })

  it.each<[string, NoteEnd, Partial<InboxItemInput>]>([
    ['nobody saw where the note went', { is: 'unsure', reason: 'x' }, {}],
    ['the same, and he has written there too', { is: 'unsure', reason: 'x' }, ownWith(5, 'Robin')],
    ['the same, and only the text was reported', { is: 'unsure', reason: 'x' }, { messages: [] }],
    ['the note is in his own conversation', { is: 'drafted', channelId: 'D0EXAMPLE5' }, {}],
    ['the same, and he has written there too', { is: 'drafted', channelId: 'D0EXAMPLE5' }, ownWith(5, 'Robin')]
  ])('somebody else who writes the very same words gets a ticket: %s', async (_name, end, over) => {
    answer = () => end
    await service.createWithNote(click())
    expect(await check(report('D0EXAMPLE6', `${AS_SLACK}?`, 5, over))).toHaveLength(2)
  })

  it('a request of somebody else still gets its ticket, also right after it', async () => {
    await service.createWithNote(click())
    expect(await check(report('D0EXAMPLE6', 'Can you look at the invoice?', 60))).toHaveLength(2)
  })

  it('and without any note a check does what it did', async () => {
    expect(await check(report('D0EXAMPLE5', AS_SLACK, 60))).toHaveLength(1)
  })
})

it('the note is the title and below it the description', () => {
  expect(noteText('  a\u00a0b ', '\r\nx\r\ny ')).toBe('a b\n\nx\ny')
  expect(noteText('a')).toBe('a')
  expect(noteText('', 'x')).toBe('')
})
