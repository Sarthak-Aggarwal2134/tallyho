// Where an answer in Slack goes, what stands beside it, and what a check has seen of it. The window and main both go by these.
import { describe, expect, it } from 'vitest'
import { askedElsewhere, blocksAt, callsOut, evenText, isPlaceIn, isSeen, newSince, placeNames, placesIn, replyPlaceOf, textKey, textProblem, whereWords, type ReplyMark } from '@shared/slackReply'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { ticketSchema } from '@shared/ticket'

const ts = (n: number): string => `17667000${String(n).padStart(2, '0')}.000100`
const link = (channel: string, at: number, thread?: number): string =>
  `https://example.slack.com/archives/${channel}/p${ts(at).replace('.', '')}${thread === undefined ? '' : `?thread_ts=${ts(thread)}&cid=${channel}`}`
const by = (at: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(at), author: 'Robin', text: `m${at}`, ...over })
const ref = (over: Partial<SlackRef> = {}): SlackRef => ({ channel: 'support', author: 'Robin', channelId: 'C0EXAMPLE1', permalink: link('C0EXAMPLE1', 12, 10), threadTs: ts(10), readAt: 1, messages: [by(10), by(12, { threadTs: ts(10), mentionsMe: true })], ...over })
const dm = (messages: SlackMessage[], over: Partial<SlackRef> = {}): SlackRef => ref({ channel: 'Robin', channelId: 'D0EXAMPLE1', permalink: link('D0EXAMPLE1', 12), threadTs: ts(12), messages, ...over })

describe('where an answer goes', () => {
  it('in a channel: the thread, by the message it began with, never by a reply', () => {
    expect(replyPlaceOf(ref())).toEqual({ channelId: 'C0EXAMPLE1', threadTs: ts(10) })
    expect(replyPlaceOf(ref({ permalink: link('C0EXAMPLE1', 10), messages: [by(10, { mentionsMe: true })] }))).toEqual({ channelId: 'C0EXAMPLE1', threadTs: ts(10) })
  })

  it.each<[string, Partial<SlackRef>]>([
    ['the link is none', { permalink: 'https://example.com/x' }],
    ['the link names another channel than was saved', { channelId: 'C0EXAMPLE2' }],
    ['it is from Teams', { app: 'teams', channelId: '19:abc@thread.tacv2', permalink: 'https://teams.microsoft.com/l/message/19%3Aabc%40thread.tacv2/1766700010000?createdTime=1766700010000&parentMessageId=1766700010000' }],
    ['a reply says that it is in another thread', { messages: [by(10), by(12, { threadTs: ts(9) })] }],
    ['a message is older than what would be the first', { messages: [by(9), by(12)] }],
    ['the link has no thread, and nobody has read whether it is a reply', { permalink: link('C0EXAMPLE1', 12), readAt: undefined, messages: undefined }],
    ['the link has no thread, and the message says that it is a reply', { permalink: link('C0EXAMPLE1', 12), messages: [by(12, { threadTs: ts(10) })] }],
    ['the first message is not among them, and the link does not name it', { permalink: link('C0EXAMPLE1', 10), messages: [by(12)] }],
    ['the place is a person and no conversation', { channelId: 'U0EXAMPLE1', permalink: link('U0EXAMPLE1', 12) }]
  ])('nowhere when %s', (_name, over) => {
    expect(replyPlaceOf(ref(over))).toBeUndefined()
  })

  it('in direct messages: the conversation itself, or the thread there when the asking message stands in one', () => {
    expect(replyPlaceOf(dm([by(10), by(12)]))).toEqual({ channelId: 'D0EXAMPLE1' })
    expect(replyPlaceOf(dm([by(10), by(12, { threadTs: ts(10) })]))).toEqual({ channelId: 'D0EXAMPLE1', threadTs: ts(10) })
    // The latest that waits says it, and once all are answered the latest that asked.
    expect(replyPlaceOf(dm([by(10), by(11, { threadTs: ts(10) }), by(12)]))).toEqual({ channelId: 'D0EXAMPLE1' })
    expect(replyPlaceOf(dm([by(10), by(11, { threadTs: ts(10) }), by(12, { threadTs: ts(10), mine: true }), by(13, { mine: true })]))).toEqual({ channelId: 'D0EXAMPLE1', threadTs: ts(10) })
    // The first message of a thread is outside it, also when it is labelled with itself.
    expect(replyPlaceOf(dm([by(12, { threadTs: ts(12) })]))).toEqual({ channelId: 'D0EXAMPLE1' })
    // Not read yet: what the link says.
    expect(replyPlaceOf(dm([], { messages: undefined, permalink: link('D0EXAMPLE1', 12, 10) }))).toEqual({ channelId: 'D0EXAMPLE1', threadTs: ts(10) })
    expect(replyPlaceOf(dm([by(12, { threadTs: ts(14) })]))).toBeUndefined()
  })

  it('a thread of direct messages with a ticket of its own is always answered in that thread', () => {
    expect(replyPlaceOf(dm([by(10)]), ts(10))).toEqual({ channelId: 'D0EXAMPLE1', threadTs: ts(10) })
  })

  it('what the window showed is still a place of it, though the latest ask is elsewhere by now', () => {
    const s = dm([by(10), by(11, { threadTs: ts(10) }), by(12)])
    for (const threadTs of [undefined, ts(10)]) expect(isPlaceIn(s, { channelId: 'D0EXAMPLE1', ...(threadTs && { threadTs }) })).toBe(true)
    for (const place of [{ channelId: 'D0EXAMPLE2' }, { channelId: 'D0EXAMPLE1', threadTs: ts(12) }]) expect(isPlaceIn(s, place)).toBe(false)
    expect(isPlaceIn(s, { channelId: 'D0EXAMPLE1' }, ts(10))).toBe(false)
    expect(isPlaceIn(ref(), { channelId: 'C0EXAMPLE1', threadTs: ts(10) })).toBe(true)
    for (const place of [{ channelId: 'C0EXAMPLE1' }, { channelId: 'C0EXAMPLE1', threadTs: ts(12) }]) expect(isPlaceIn(ref(), place)).toBe(false)
  })

  it('the line above says so in words', () => {
    const line = (s: SlackRef, n: number, where: string): string => whereWords(placesIn(s)[n]!, where, placeNames(s, placesIn(s))[n]!).join('')
    expect(line(ref(), 0, '#support')).toBe('Answer in the thread in #support, as you')
    expect(line(dm([by(12)]), 0, 'Robin')).toBe('Answer in your direct messages with Robin, as you')
    expect(line(dm([by(12)]), 0, 'Direct message')).toBe('Answer in these direct messages, as you')
    const threads = dm([by(10, { text: 'Shall I delete the old <https://example.com/x|bucket> now, or do you still need it?' }), by(11, { threadTs: ts(10) }), by(12)])
    expect(line(threads, 0, 'Robin')).toBe('Answer in the conversation itself with Robin, as you')
    expect(line(threads, 1, 'Robin')).toBe('Answer in the thread "Shall I delete the old bucket now, or d…" with Robin, as you')
    expect(line(threads, 1, 'Direct message')).toBe('Answer in the thread "Shall I delete the old bucket now, or d…" in these direct messages, as you')
  })

  it('no two threads of direct messages have the same name, whatever their first messages say', () => {
    const names = (messages: SlackMessage[]): string[] => placeNames(dm(messages), placesIn(dm(messages)))
    const replies = [by(20, { threadTs: ts(10), text: 'yes' }), by(21, { threadTs: ts(11), text: 'no' })]
    expect(names([by(10, { text: 'Old one' }), by(11, { text: 'New one' }), ...replies])).toEqual(['the conversation itself', 'the thread "New one"', 'the thread "Old one"'])
    // The first message was not saved, or has nothing to read: what the thread has says it.
    expect(names([by(11, { text: ' \u200B' }), ...replies])).toEqual(['the conversation itself', 'the thread with "no"', 'the thread with "yes"'])
    for (const text of ['hi', 'x'.repeat(200), '']) {
      const same = names([by(10, { text }), by(11, { text }), by(20, { threadTs: ts(10), text: '' }), by(21, { threadTs: ts(11), text: '' })])
      expect(new Set(same).size).toBe(3)
    }
    // A name cannot close its own quotes, and one written from right to left does not turn what follows it.
    expect(names([by(10, { text: 'a" with Sam, or "b' }), replies[0]!])[1]).toBe(`the thread "a' with Sam, or 'b"`)
    expect(names([by(10, { text: 'שלום' }), replies[0]!])[1]).toBe('the thread "\u2068שלום\u2069"')
  })

  it('the places to choose from are the conversation and its threads, the latest first, and one alone everywhere else', () => {
    const s = dm([by(10), by(11, { threadTs: ts(10) }), by(12), by(14, { threadTs: ts(12) }), by(15, { threadTs: ts(16), mine: true })])
    expect(placesIn(s)).toEqual([{ channelId: 'D0EXAMPLE1' }, ...[12, 10].map((n) => ({ channelId: 'D0EXAMPLE1', threadTs: ts(n) }))])
    for (const place of placesIn(s)) expect(isPlaceIn(s, place)).toBe(true)
    // A thread does not begin after its reply.
    expect(isPlaceIn(s, { channelId: 'D0EXAMPLE1', threadTs: ts(16) })).toBe(false)
    expect(placesIn(s, ts(10))).toEqual([{ channelId: 'D0EXAMPLE1', threadTs: ts(10) }])
    expect(placesIn(ref())).toEqual([{ channelId: 'C0EXAMPLE1', threadTs: ts(10) }])
    expect(placesIn(ref({ permalink: 'x' }))).toEqual([])
  })

  it('a question that came since, in another place than the answer goes to, is known with its place', () => {
    const s = dm([by(10), by(11, { threadTs: ts(10) }), by(12), by(14, { threadTs: ts(12) }), by(15, { threadTs: ts(12), mine: true })])
    const inThread = { channelId: 'D0EXAMPLE1', threadTs: ts(12) }
    expect(askedElsewhere(s, inThread, ts(9))).toEqual({ channelId: 'D0EXAMPLE1', threadTs: ts(10) })
    expect(askedElsewhere(s, inThread, ts(11))).toBeUndefined()
    expect(askedElsewhere(s, { channelId: 'D0EXAMPLE1', threadTs: ts(10) }, ts(9))).toBeUndefined()
    // Of a ticket that is about one thread alone there is no other place.
    expect(askedElsewhere(dm([by(10), by(12, { threadTs: ts(10) })]), { channelId: 'D0EXAMPLE1', threadTs: ts(10) }, ts(1), ts(10))).toBeUndefined()
  })

  it('what is typed belongs to its thread, or to the conversation itself, whichever ticket has it', () => {
    expect(textKey({ channelId: 'C1', threadTs: ts(1) })).toBe(`C1/${ts(1)}`)
    expect(textKey({ channelId: 'D1', threadTs: ts(1) })).toBe(`D1/${ts(1)}`)
    expect(textKey({ channelId: 'D1' })).toBe('D1')
  })
})

describe('what stands beside the text', () => {
  it('empty and too long texts do not go', () => {
    for (const t of ['', '  \n', '\u200B\u2800', '\u00AD']) expect(textProblem(t)).toBe('Write something first.')
    expect(textProblem('x'.repeat(4000))).toBeUndefined()
    expect(textProblem('x'.repeat(4001))).toBe('4,001 characters. Slack takes 4,000 at most.')
    expect(textProblem('👍')).toBeUndefined()
  })

  it('what a model does not copy for sure is evened out, and nothing else', () => {
    expect(evenText('e\u0301 a\u00A0b\u202Fc\u2003d\u3000e\u1680f\u205Fg\r\nh')).toBe('\u00E9 a b c d e f g\nh')
    // Neither the ends, nor signs that nobody sees, tabs, more spaces, typographic signs, wide letters or the parts of an emoji.
    for (const same of ['  x \n\n', 'a\tb  c', '“x” … – ﬁ Ａ ²', 'שלום \u200Fx', '👩‍💻 ❤️', '\u200Bx\uFEFF', '`x`\n```\n{ "a": 1 }\n```', 'a\rb']) expect(evenText(same)).toBe(same)
    expect(evenText(evenText('A\u030A\u00A0'))).toBe('Å ')
  })

  it('words that call everybody are pointed out, and an address with them is not', () => {
    expect(callsOut('@here and (@Channel), <!everyone>')).toEqual(['@here', '@channel', '@everyone'])
    expect(callsOut('a@here.example @hereby @channels @robin')).toEqual([])
  })

  it('counts what others wrote since', () => {
    const s = ref({ messages: [by(10), by(12), by(13, { mine: true }), by(14)] })
    expect([newSince(s, ts(12)), newSince(s, ts(14)), newSince(s, ts(1))]).toEqual([1, 0, 3])
  })
})

describe('what a check has seen', () => {
  const mark = (over: Partial<ReplyMark> = {}): ReplyMark => ({ channelId: 'C0EXAMPLE1', threadTs: ts(10), at: 1766700015000, after: ts(13), how: 'send', text: 'It is **done**, see `x`', isOpen: true, ...over })
  const mine = (text: string, at = 16): SlackRef => ref({ messages: [by(10), by(12), by(at, { mine: true, text, threadTs: ts(10) })] })

  it('one whose end nobody saw is there once a later message of the user has its words', () => {
    expect(isSeen(mark(), mine('It is *done*, see `x`'))).toBe(true)
    expect(isSeen(mark(), mine('Something else'))).toBe(false)
    expect(isSeen(mark(), mine('It is *done*, see `x`', 13))).toBe(false)
    expect(isSeen(mark(), ref())).toBe(false)
    expect(isSeen(mark({ text: '👍' }), mine(':+1:'))).toBe(false)
    expect(isSeen(mark({ text: '👍' }), mine('👍'))).toBe(true)
  })

  it('a draft is used up by whatever the user wrote there later: it may have been changed in Slack', () => {
    expect(isSeen(mark({ how: 'draft', isOpen: undefined }), mine('Something else'))).toBe(true)
    expect(isSeen(mark({ how: 'draft', isOpen: undefined }), ref())).toBe(false)
  })

  it('an open mark holds the place in every ticket that has it: all of a conversation of direct messages, and one thread of a channel', () => {
    const t = (id: string, over: Partial<Ticket>): Ticket => ({ id, source: 'slack', key: id, title: 't', createdAt: 1, updatedAt: 1, done: false, ...over })
    const m = mark()
    expect(blocksAt([t('a', { slack: ref(), replies: [m] })], { channelId: 'C0EXAMPLE1', threadTs: ts(10) })).toEqual(m)
    expect(blocksAt([t('a', { slack: ref(), replies: [m] })], { channelId: 'C0EXAMPLE1', threadTs: ts(20) })).toBeUndefined()
    const d = mark({ channelId: 'D0EXAMPLE1', threadTs: undefined })
    expect(blocksAt([t('hidden', { mergedInto: 'x', replies: [d] })], { channelId: 'D0EXAMPLE1', threadTs: ts(10) })).toEqual(d)
    // Neither a draft that waits nor one that a check has seen since.
    expect(blocksAt([t('a', { replies: [mark({ how: 'draft', isOpen: undefined })] })], { channelId: 'C0EXAMPLE1', threadTs: ts(10) })).toBeUndefined()
    expect(blocksAt([t('a', { replies: [m] }), t('b', { slack: mine('It is *done*, see `x`') })], { channelId: 'C0EXAMPLE1', threadTs: ts(10) })).toBeUndefined()
  })

  it('is kept in the file of the ticket, and a bad one goes alone', () => {
    const file = { id: 'a', source: 'slack', key: 'a', title: 't', createdAt: 1, updatedAt: 1, done: false }
    const m = mark()
    expect(ticketSchema.parse({ ...file, replies: [m, { ...m, channelId: '../x' }, 3] }).replies).toEqual([m])
    expect(ticketSchema.parse({ ...file, replies: 'x' }).replies).toBeUndefined()
  })
})
