// What is typed on a ticket's page and not sent, while the page goes into a window of its own and back: an answer in Slack, and a comment on
// lines whose field is open. It is in one window at a time, never lost, and what has arrived in Slack is nowhere any more.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { OpenComment } from '@shared/pageWords'
import type { KeptUnsent } from '@shared/sideChat'
import type { ReplyOnWay, ReplyOver, ReplyResult } from '@shared/slackReply'
import type { SlackRef, Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { beginDraft, resetReviews, reviews, writeDraft } from '../../src/renderer/src/dashboard/changes/reviewStore'
import { keepReply, listenForReplies, onWayAt, resetReplies, send, useReplies } from '../../src/renderer/src/dashboard/replyStore'
import { keepInMain, leavePage, listenForChats, resetSide, setChatsOut, setDraft, setWhole, takeWaiting, useSide } from '../../src/renderer/src/dashboard/why/sideStore'
import { ownWindow } from '../../src/renderer/src/popout/ownWindow'
import { useUi } from '../../src/renderer/src/store'
import { fakeSide } from './sideFake'

const ts = (n: number): string => `17667000${n}.000100`
const ref = (channelId: string, at: number): SlackRef => ({ channel: 'support', author: 'Robin', channelId, permalink: `https://example.slack.com/archives/${channelId}/p${ts(at).replace('.', '')}${channelId.startsWith('D') ? '' : `?thread_ts=${ts(at)}&cid=${channelId}`}`, threadTs: ts(at), readAt: 1, messages: [{ ts: ts(at), author: 'Robin', text: 'Hello' }] })
const make = (id: string, slack: SlackRef): Ticket => ({ id, source: 'slack', key: `${id}-1`, title: id, createdAt: 1, updatedAt: 1, done: false, slack })
const A = { channelId: 'C0EXAMPLE1', threadTs: ts(10) }
const KEY = `${A.channelId}/${A.threadTs}`
const B = { channelId: 'C0EXAMPLE1', threadTs: ts(20) }
const COMMENT = '11111111-1111-4111-8111-111111111111'
const input = (text: string): OpenComment['input'] => ({ id: COMMENT, on: 'ticket', path: 'src/a.ts', side: 'new', start: 1, end: 1, lines: ['x'], text })

let side: ReturnType<typeof fakeSide>
let sendReply: ReturnType<typeof vi.fn<() => Promise<ReplyResult>>>
let comment: ReturnType<typeof vi.fn<() => Promise<{ ok: true } | { ok: false; reason: string }>>>
let going: (all: ReplyOnWay[]) => void
let over: (o: ReplyOver) => void
let waiting: string[]
const settle = async (): Promise<void> => void (await new Promise((r) => setTimeout(r, 0)))
const type = (text: string, place = A): void => keepReply(place.threadTs === undefined ? place.channelId : `${place.channelId}/${place.threadTs}`, { text, place, since: ts(10) })
const texts = (): Record<string, string> => Object.fromEntries(Object.entries(useReplies.getState().kept).map(([key, k]) => [key, k.text]))
const stored = (): string => localStorage.getItem('td.replies') ?? ''
const given = (): unknown[] => side.give.mock.calls.map(([id, w]) => [id, w.page?.replies.map((r) => r.text), w.page?.lines.map((l) => l.input.text)])
const kept = (): KeptUnsent | undefined => side.keep.mock.calls.at(-1)?.[0]
beforeEach(() => {
  localStorage.clear()
  resetSide()
  resetReplies()
  resetReviews()
  side = fakeSide()
  sendReply = vi.fn(async () => ({ ok: false, reason: 'Slack said no.' }))
  comment = vi.fn(async () => ({ ok: true }))
  waiting = []
  setApi({
    side: { ...side, waiting: async () => waiting },
    slackReply: { sendReply, way: async () => ({ ok: true, how: 'send' }), forget: async () => undefined, going: async () => ({ all: [], n: 0 }), onGoing: (cb: typeof going) => ((going = cb), () => undefined), onOver: (cb: typeof over) => ((over = cb), () => undefined) },
    diff: { comment }
  } as unknown as TdApi)
  useUi.setState({ ...useUi.getInitialState() }, true)
  useUi.getState().setTickets([make('A', ref('C0EXAMPLE1', 10)), make('B', ref('C0EXAMPLE1', 20))])
})
afterEach(() => {
  ownWindow.setState({ face: 'app' })
  setApi(null)
})

describe('in the app, when all of a ticket goes out', () => {
  it('its answer goes along and those of other tickets stay, also in what is kept for a restart', async () => {
    type('Dear Robin')
    type('For the other one', B)
    setWhole(['A'])
    await settle()
    expect(given()).toEqual([['A', ['Dear Robin'], []]])
    expect(texts()).toEqual({ [`${B.channelId}/${B.threadTs}`]: 'For the other one' })
    expect(stored()).not.toContain('Dear Robin')
    // Once.
    setWhole(['A'])
    await settle()
    expect(given()).toHaveLength(1)
  })

  describe('and what is known only later', () => {
    const popouts = { ownPages: async () => [], onOwnPages: () => () => undefined }
    let off: () => void
    const listen = (): void => void (off = listenForChats({ popouts, side: { ...side, waiting: async () => waiting } } as unknown as TdApi))
    const LIST = [make('A', ref('C0EXAMPLE1', 10)), make('B', ref('C0EXAMPLE1', 20))]
    afterEach(() => off())

    it('at a start main says which are out before the tickets were read: its answer goes along once they are', async () => {
      type('Dear Robin')
      type('For the other one', B)
      useUi.setState({ ...useUi.getInitialState() }, true)
      listen()
      useUi.getState().setOut(['A'], ['A'])
      await settle()
      expect(given()).toEqual([])
      useUi.getState().setTickets(LIST)
      await settle()
      expect([given(), Object.values(texts())]).toEqual([[['A', ['Dear Robin'], []]], ['For the other one']])
    })

    it('a thread that main puts into the ticket that is out, while he writes in it', async () => {
      listen()
      useUi.getState().setOut(['A'], ['A'])
      type('Half an answer for B', B)
      const [a, b] = LIST as [Ticket, Ticket]
      // In the order of main: the thread is in A before B goes.
      useUi.getState().upsertTicket({ ...a, linked: [b.slack!] })
      expect(Object.values(texts())).toEqual(['Half an answer for B'])
      useUi.getState().upsertTicket({ ...b, mergedInto: 'A' })
      await settle()
      expect([given(), texts()]).toEqual([[['A', ['Half an answer for B'], []]], {}])
    })

    it('a thread that is on a page here too stays here, whatever comes in: he may be writing in it', async () => {
      listen()
      useUi.getState().setOut(['A'], ['A'])
      useUi.getState().setTickets([make('A', ref('D0EXAMPLE1', 10)), make('B', ref('D0EXAMPLE1', 20))].map((t) => ({ ...t, updatedAt: 2 })))
      type('Dear Robin', { channelId: 'D0EXAMPLE1' } as typeof A)
      useUi.getState().upsertTicket({ ...make('A', ref('D0EXAMPLE1', 10)), updatedAt: 9 })
      await settle()
      expect([given(), Object.values(texts())]).toEqual([[], ['Dear Robin']])
    })

    it('in direct messages also what was written for a thread that no ticket has any more, as its field offers that', async () => {
      const LEFT = { channelId: 'D0EXAMPLE1', threadTs: ts(33) }
      useUi.getState().setTickets([make('A', ref('D0EXAMPLE1', 10)), make('B', ref('C0EXAMPLE1', 20))].map((t) => ({ ...t, updatedAt: 2 })))
      type('For the thread that left', LEFT)
      type('For another conversation', { ...LEFT, channelId: 'D0EXAMPLE2' })
      listen()
      useUi.getState().setOut(['A'], ['A'])
      await settle()
      expect([given(), Object.values(texts())]).toEqual([[['A', ['For the thread that left'], []]], ['For another conversation']])
    })
  })

  it('without a word nothing is given', async () => {
    setWhole(['A'])
    await settle()
    expect(given()).toEqual([])
  })

  it('a comment whose field is open goes with it: what main could not save is nowhere else', async () => {
    comment.mockResolvedValue({ ok: false, reason: 'The disk is full.' })
    beginDraft('A', input(''))
    await writeDraft('A', input('Why not a map?'))
    setWhole(['A'])
    await settle()
    expect(given()).toEqual([['A', [], ['Why not a map?']]])
    expect(side.give.mock.calls[0]![1].page!.lines[0]).toMatchObject({ problem: 'The disk is full.', isKnown: false })
    expect(reviews.getState().drafts['A']).toEqual({})
  })

  it('what main does not take stays here', async () => {
    side.give.mockRejectedValue(new Error('too long'))
    type('Dear Robin')
    beginDraft('A', input('Why?'))
    setWhole(['A'])
    await settle()
    expect([texts()[KEY], Object.keys(reviews.getState().drafts['A'] ?? {})]).toEqual(['Dear Robin', [COMMENT]])
    expect(stored()).toContain('Dear Robin')
  })

  it('the chat goes along too, unless it is in its own window', async () => {
    let tellPages: (all: unknown) => void = () => undefined
    const tellOut = (out: string[], whole: string[]): void => useUi.getState().setOut(out, whole)
    const popouts = { ownPages: async () => [], onOwnPages: (cb: typeof tellPages) => ((tellPages = cb), () => undefined) }
    tellOut(['A'], ['A'])
    const off = listenForChats({ popouts, side: { ...side, waiting: async () => waiting } } as unknown as TdApi)
    await settle()
    expect(useSide.getState().out).toEqual(['A'])
    tellPages([{ ticketId: 'A', page: 'side' }, { ticketId: 'B', page: 'side' }])
    expect(useSide.getState().out.toSorted()).toEqual(['A', 'B'])
    // Its chat's window is still there.
    tellOut([], [])
    expect(useSide.getState().out.toSorted()).toEqual(['A', 'B'])
    tellPages([])
    expect(useSide.getState().out).toEqual([])
    off()
  })
})

describe('in the app, when it comes back', () => {
  const back = (text: string): void => side.waits({ text: '', page: { replies: [{ text, place: A, since: ts(10) }], lines: [{ input: input('Why?'), isKnown: true }] } }, 'A')

  it('the answer is in its field again and is kept for a restart, and the comment is open', async () => {
    setWhole(['A'])
    back('Dear all')
    setWhole([])
    await settle()
    expect([texts()[KEY], reviews.getState().drafts['A']?.[COMMENT]?.input.text]).toEqual(['Dear all', 'Why?'])
    expect(stored()).toContain('Dear all')
    await takeWaiting('A')
    expect(texts()[KEY]).toBe('Dear all')
  })

  it('what was typed here meanwhile stands behind it', async () => {
    back('Dear all')
    type('PS')
    await takeWaiting('A')
    expect(texts()[KEY]).toBe('Dear all\nPS')
  })

  it.each([
    ['Why? Because', 'Why? Because'],
    ['Why? Yes', 'Why? No\nYes'],
    ['Why?', 'Why? No'],
    ['Mine', 'Why? No\nMine']
  ])('a comment that is open here with "%s" has both, what they share once, and main has it too', async (here, both) => {
    beginDraft('A', input(here))
    side.waits({ text: '', page: { replies: [], lines: [{ input: input(here === 'Why? Because' ? 'Why?' : 'Why? No'), isKnown: true }] } }, 'A')
    await takeWaiting('A')
    await settle()
    expect(reviews.getState().drafts['A']?.[COMMENT]?.input.text).toBe(both)
    expect(comment.mock.calls.map((c) => (c as unknown as [string, { text: string }])[1].text)).toEqual(both === here ? [] : [both])
  })

  it('that is out again before the words are here gives them on', async () => {
    back('Dear all')
    const taken = takeWaiting('A')
    setWhole(['A'])
    await taken
    await settle()
    expect([given(), texts()]).toEqual([[['A', ['Dear all'], ['Why?']]], {}])
  })

  it('after a start of the app what waits is taken, without anybody opening that ticket', async () => {
    waiting = ['A']
    back('Dear all')
    const popouts = { ownPages: async () => [], onOwnPages: () => () => undefined }
    const off = listenForChats({ popouts, side: { ...side, waiting: async () => waiting } } as unknown as TdApi)
    await settle()
    expect(texts()[KEY]).toBe('Dear all')
    off()
  })
})

describe('in the window with the whole ticket', () => {
  let offs: Array<() => void> = []
  const open = async (): Promise<void> => {
    ownWindow.setState({ face: 'ticket' })
    offs = [listenForReplies({ slackReply: { ...(await import('../../src/renderer/src/api')).getApi().slackReply } } as TdApi), keepInMain('A')]
    await settle()
  }
  afterEach(() => offs.forEach((off) => off()))

  it('main has each letter of the page and of the chat', async () => {
    await open()
    type('Dear')
    beginDraft('A', input('Why?'))
    setDraft('A', { text: 'And' })
    await settle()
    expect(kept()).toMatchObject({ draft: { text: 'And' }, page: { replies: [{ text: 'Dear' }], lines: [{ input: { text: 'Why?' } }], heard: 0 } })
    type('Dear all')
    window.dispatchEvent(new Event('beforeunload'))
    expect(kept()?.page?.replies[0]?.text).toBe('Dear all')
  })

  it('takes what waited before its page was there, whichever tab is open', async () => {
    side.waits({ text: 'Half', page: { replies: [{ text: 'Dear all', place: A, since: '' }], lines: [] } }, 'A')
    side.waits({ text: 'Why?' }, 'A')
    await open()
    offs.push(listenForChats({ popouts: { ownPages: async () => [], onOwnPages: () => () => undefined }, side } as unknown as TdApi, 'A'))
    await settle()
    expect([texts()[KEY], useSide.getState().drafts['A']?.text]).toEqual(['Dear all', 'Why?'])
  })

  it('an answer to the page that was here before says nothing of where the chat is now', async () => {
    let answer: (all: unknown[]) => void = () => undefined
    let tell: (all: unknown[]) => void = () => undefined
    const popouts = { ownPages: () => new Promise((resolve) => void (answer = resolve)), onOwnPages: (cb: typeof tell) => ((tell = cb), () => undefined) }
    listenForChats({ popouts, side } as unknown as TdApi, 'A')()
    const old = answer
    offs = [listenForChats({ popouts, side } as unknown as TdApi, 'A')]
    tell([{ ticketId: 'A', page: 'side' }])
    old([])
    await settle()
    expect(useSide.getState().out).toEqual(['A'])
  })

  it('a window with the terminal or the chat alone says nothing of a page, though the app has kept answers', async () => {
    type('of the app')
    ownWindow.setState({ face: 'app' })
    offs = [keepInMain('A')]
    await settle()
    expect(kept()).not.toHaveProperty('page')
  })

  it('showing the terminal alone it has given its last word first, and nothing is left here', async () => {
    await open()
    type('Dear all')
    setDraft('A', { text: 'Why?' })
    beginDraft('A', input('Why?'))
    leavePage()
    expect(kept()).toMatchObject({ draft: { text: 'Why?' }, page: { replies: [{ text: 'Dear all' }] } })
    expect([texts(), useSide.getState().drafts, reviews.getState().drafts]).toEqual([{}, {}, {}])
  })

  it('what was on its way into it then arrives nowhere here: main gives it to the app', async () => {
    await open()
    side.waits({ text: 'Half', page: { replies: [{ text: 'Dear all', place: A, since: '' }], lines: [] } }, 'A')
    leavePage()
    await settle()
    expect([texts(), useSide.getState().drafts, useSide.getState().taken]).toEqual([{}, {}, {}])
  })

  it('a question that is refused after that is not there twice', async () => {
    await open()
    const { askTyped, watchSide } = await import('../../src/renderer/src/dashboard/why/sideStore')
    offs.push(watchSide('t'))
    await settle()
    setDraft('t', { text: 'Why?' })
    let refuse: (r: { ok: false; reason: string }) => void = () => undefined
    side.ask.mockImplementation(() => new Promise((resolve) => void (refuse = resolve)))
    const asked = askTyped('t')
    await settle()
    leavePage()
    refuse({ ok: false, reason: 'no' })
    await asked
    expect([useSide.getState().drafts, useSide.getState().problems]).toEqual([{}, {}])
  })

  it('beside the window of its chat, what is typed in the chat goes there', async () => {
    await open()
    setDraft('A', { text: 'Why?' })
    type('Dear all')
    setChatsOut(['A'])
    await settle()
    expect(side.give.mock.calls).toEqual([['A', { text: 'Why?' }]])
    expect(texts()[KEY]).toBe('Dear all')
  })
})

describe('an answer that is on its way', () => {
  it('is so in every window, and its text goes when it has arrived, whoever has sent it', async () => {
    const off = listenForReplies({ slackReply: (await import('../../src/renderer/src/api')).getApi().slackReply } as TdApi)
    type('Dear\u00a0all')
    going([{ place: A, how: 'send' }])
    expect(onWayAt(useReplies.getState(), A)).toBe('send')
    over({ n: 4, place: A, text: 'Dear all', isSent: true })
    going([])
    expect([texts(), stored(), onWayAt(useReplies.getState(), A), useReplies.getState().heard]).toEqual([{}, '{}', undefined, 4])
    // It was joined with other words when the page changed windows: only these are left.
    type('Dear all\nPS')
    over({ n: 4, place: A, text: 'Dear all', isSent: true })
    expect(texts()[KEY]).toBe('PS')
    type('PS\nDear all')
    over({ n: 4, place: A, text: 'Dear all', isSent: true })
    expect(texts()[KEY]).toBe('PS')
    // Written since: it stays.
    type('And one more thing')
    over({ n: 5, place: A, text: 'Dear all', isSent: true })
    expect(texts()[KEY]).toBe('And one more thing')
    off()
  })

  it('its text comes back from a window that is gone, and it has arrived before that: it is offered in no field', async () => {
    const off = listenForReplies({ slackReply: (await import('../../src/renderer/src/api')).getApi().slackReply } as TdApi)
    over({ n: 4, place: A, text: 'Dear all', isSent: true })
    side.waits({ text: '', page: { replies: [{ text: 'Dear all', place: A, since: '' }], lines: [], heard: 3 } }, 'A')
    await takeWaiting('A')
    expect(texts()).toEqual({})
    // Typed again there after it had heard of that.
    side.waits({ text: '', page: { replies: [{ text: 'Dear all', place: A, since: '' }], lines: [], heard: 4 } }, 'A')
    await takeWaiting('A')
    expect(texts()[KEY]).toBe('Dear all')
    off()
  })

  it('says why it did not go, where its field is by then', async () => {
    const off = listenForReplies({ slackReply: (await import('../../src/renderer/src/api')).getApi().slackReply } as TdApi)
    type('Dear all')
    over({ n: 1, place: A, text: 'Dear all', isSent: false, reason: 'Slack said no.' })
    expect([texts()[KEY], useReplies.getState().said[KEY]]).toEqual(['Dear all', 'Slack said no.'])
    off()
  })

  it('from another window holds back a second one here', async () => {
    type('Dear all')
    useReplies.setState({ onWay: [{ place: A, how: 'send' }] })
    await send('A', KEY, { text: 'Dear all', place: A, since: '' }, 'send')
    expect(sendReply).not.toHaveBeenCalled()
    // In direct messages one at a time goes, whichever thread it is for.
    useReplies.setState({ onWay: [{ place: { channelId: 'D0EXAMPLE1', threadTs: ts(30) }, how: 'draft' }] })
    expect([onWayAt(useReplies.getState(), { channelId: 'D0EXAMPLE1' }), onWayAt(useReplies.getState(), A)]).toEqual(['draft', undefined])
  })
})
