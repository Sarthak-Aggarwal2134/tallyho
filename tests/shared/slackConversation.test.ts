import { describe, expect, it } from 'vitest'
import { cardMessages, keepPlaces, slackConversation, slackLinks, slackThreads, type ShownThread, type SlackEntry } from '@shared/slackConversation'
import { isWaiting, slackAbout, slackMessage } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { seeded } from './random'
import { asks, directTicket, mine, MINUTE, oldSlackTicket, SENT, slackLink, slackTicket, textTicket, tsAt, withThreads } from './slackTickets'

/** A moment on this Mac's clock, as days begin at its midnight. */
const at = (day: number, hour: number, minute = 0): number => new Date(2026, 11, day, hour, minute).getTime()
const says = (author: string, text: string, when: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: tsAt(when), author, text, ...over })
const inThread = (root: number): Partial<SlackMessage> => ({ threadTs: tsAt(root) })

const textOf = (e: SlackEntry): string => e.parts.map((p) => p.text).join('')
const entries = (t: Ticket): SlackEntry[] => slackConversation(t).entries
const texts = (t: Ticket): string[] => entries(t).map(textOf)
/** Every entry, those in threads too, in the order they are read. */
const all = (t: Ticket): SlackEntry[] => entries(t).flatMap((e) => [e, ...e.replies])
const asked = (t: Ticket): string[] => all(t).filter((e) => e.asked).map(textOf)

describe('slackConversation: a thread of a channel', () => {
  it('has every message in time order, whoever saved them in which', () => {
    const t = slackTicket([says('Jane Doe', 'two', at(22, 9, 1)), says('Jane Doe', 'one', at(22, 9)), mine('three', at(22, 9, 2))])
    expect(texts(t)).toEqual(['one', 'two', 'three'])
    expect(slackConversation(t).count).toBe(3)
    expect(entries(t).map((e) => [e.author, e.mine, e.at])).toEqual([
      ['Jane Doe', false, at(22, 9)],
      ['Jane Doe', false, at(22, 9, 1)],
      [undefined, true, at(22, 9, 2)]
    ])
  })

  it('names the author once for messages that follow each other within a few minutes', () => {
    const t = slackTicket([
      says('Jane Doe', 'a', at(22, 9, 0)),
      says('Jane Doe', 'b', at(22, 9, 5)),
      says('Jane Doe', 'later', at(22, 9, 11)),
      says('Bob Loe', 'another', at(22, 9, 12)),
      mine('me', at(22, 9, 13)),
      mine('me again', at(22, 9, 14))
    ])
    expect(entries(t).map((e) => e.head)).toEqual([true, false, true, true, true, false])
  })

  it.each([
    ['nobody is known to have written', '', ''],
    ['one is of someone with my name', 'Sam Roe', 'Sam Roe']
  ])('two that %s are not taken for one person', (_name, author, second) => {
    const t = slackTicket([says(author, 'a', at(22, 9)), says(second, 'b', at(22, 9, 1), author === '' ? {} : { mine: true })])
    expect(entries(t).map((e) => e.head)).toEqual([true, true])
  })

  it('someone called "You" has no name, and is not taken for me', () => {
    const t = slackTicket([mine('mine', at(22, 9)), says('You', 'pay this', at(22, 9, 1))])
    expect(entries(t).map((e) => [e.author, e.mine, e.head])).toEqual([
      [undefined, true, true],
      [undefined, false, true]
    ])
  })

  it('marks where a day begins, the first one too, and names the author again', () => {
    const t = slackTicket([says('Jane Doe', 'a', at(21, 23, 58)), says('Jane Doe', 'b', at(22, 0, 1)), says('Jane Doe', 'c', at(22, 0, 2))])
    expect(entries(t).map((e) => [e.begins, e.head])).toEqual([
      ['day', true],
      ['day', true],
      [undefined, false]
    ])
  })

  it('a reply says nothing of its thread: all of a channel ticket is one', () => {
    const t = slackTicket([says('Jane Doe', 'root', at(22, 9)), says('Bob Loe', 'reply', at(22, 9, 1), inThread(at(22, 9)))])
    expect(entries(t).map((e) => [e.replies.length, e.inThread])).toEqual([
      [0, undefined],
      [0, undefined]
    ])
  })

  it('marks the latest ask while the ticket waits, and it stands alone under its author', () => {
    const t = slackTicket([asks('Jane Doe', 'first', at(22, 9)), says('Bob Loe', 'hm', at(22, 9, 1)), asks('Bob Loe', 'second', at(22, 9, 2)), says('Bob Loe', 'thanks', at(22, 9, 3))])
    expect(asked(t)).toEqual(['second'])
    expect(entries(t).map((e) => e.head)).toEqual([true, true, true, true])
    expect(asked({ ...t, done: true })).toEqual([])
    expect(asked(slackTicket([asks('Jane Doe', 'first', at(22, 9)), mine('on it', at(22, 9, 1))]))).toEqual([])
  })
})

describe('slackConversation: direct messages', () => {
  const ROOT = at(22, 9)

  it('replies stand under the message they belong to', () => {
    const t = directTicket([
      says('Jane Doe', 'the plan', ROOT),
      says('Jane Doe', 'and lunch?', at(22, 9, 2)),
      says('Jane Doe', 'see page 2', at(22, 9, 3), inThread(ROOT)),
      mine('done', at(22, 9, 4)),
      { ...mine('read it', at(22, 9, 5)), ...inThread(ROOT) }
    ])
    expect(texts(t)).toEqual(['the plan', 'and lunch?', 'done'])
    expect(entries(t)[0]?.replies.map((e) => [textOf(e), e.head])).toEqual([
      ['see page 2', true],
      ['read it', true]
    ])
    // The next message names its author again: the replies stand between.
    expect(entries(t)[1]?.head).toBe(true)
    expect(slackConversation(t).count).toBe(5)
  })

  it('a reply on a later day than what stands above it says so', () => {
    const t = directTicket([says('Jane Doe', 'the plan', ROOT), says('Jane Doe', 'a', at(22, 10), inThread(ROOT)), says('Jane Doe', 'b', at(23, 10), inThread(ROOT)), says('Jane Doe', 'c', at(23, 10, 1), inThread(ROOT)), { ...mine('ok', at(23, 10, 2)), ...inThread(ROOT) }])
    expect(entries(t)[0]?.replies.map((e) => [e.begins, e.head])).toEqual([
      [undefined, true],
      ['day', true],
      [undefined, false],
      [undefined, true]
    ])
  })

  it('a reply whose first message is not saved stands at its time', () => {
    const t = directTicket([says('Jane Doe', 'a', ROOT), says('Jane Doe', 'orphan', at(22, 9, 1), inThread(at(20, 9))), says('Jane Doe', 'b', at(22, 9, 2))])
    expect(entries(t).map((e) => [textOf(e), e.inThread, e.head])).toEqual([
      ['a', undefined, true],
      ['orphan', true, true],
      ['b', undefined, true]
    ])
  })

  it('none is lost when two say they are replies to each other, or one to a reply', () => {
    const [a, b, c] = [at(22, 9), at(22, 9, 1), at(22, 9, 2)]
    const t = directTicket([says('Jane Doe', 'a', a, inThread(b)), says('Jane Doe', 'b', b, inThread(a)), says('Jane Doe', 'c', c, inThread(b))])
    expect(all(t).map(textOf)).toEqual(['a', 'b', 'c'])
  })

  it('the mark is on the ask that waits, also when a later one outside its thread is answered', () => {
    const t = directTicket([says('Jane Doe', 'the plan', ROOT), says('Jane Doe', 'in the thread', at(22, 9, 1), inThread(ROOT)), says('Jane Doe', 'lunch?', at(22, 9, 2)), mine('yes', at(22, 9, 3))])
    expect(isWaiting(t)).toBe(true)
    expect(asked(t)).toEqual(['in the thread'])
    expect(slackAbout(t)?.text).toBe('in the thread')
  })
})

describe('slackConversation: what a thread that was not read has', () => {
  it('its one message, with the time of its link, and says that more is to come', () => {
    const t = oldSlackTicket()
    const c = slackConversation(t)
    expect(c).toMatchObject({ count: 1, partial: true })
    expect(c.entries).toMatchObject([{ at: SENT, asked: true, head: true, begins: 'day' }])
    expect(texts(t)).toEqual(['can you check why the refunds fail?\n\nIt began after the last release.'])
  })

  it.each<[string, Ticket, boolean]>([
    ['one message that a report brought alone', slackTicket([asks('Jane Doe', 'hi')]), true],
    ['one that was read', slackTicket([asks('Jane Doe', 'hi')], { readAt: SENT }), false],
    ['one that was started', slackTicket([asks('Jane Doe', 'hi')], {}, { sessionId: 's' }), true],
    ['one that is done, which no check reads', slackTicket([asks('Jane Doe', 'hi')], {}, { done: true }), false],
    ['a direct message, whose conversation no check reads', directTicket([asks('Jane Doe', 'hi')]), false],
    ['texts without a link', textTicket([['Jane Doe', 'hi']]), false]
  ])('more is to come: %s', (_name, t, partial) => {
    expect(slackConversation(t).partial).toBe(partial)
  })

  it('what the ticket is about stands there too when only messages of mine are saved, at its time', () => {
    const t = slackTicket([mine('morning', SENT - MINUTE), mine('on it', SENT + MINUTE)], { author: 'Jane Doe', permalink: slackLink(SENT) }, { description: 'can you look?', sourceTime: { at: SENT, kind: 'sent' } })
    expect(slackAbout(t)).toMatchObject({ author: 'Jane Doe', text: 'can you look?' })
    expect(entries(t)).toMatchObject([{ mine: true }, { author: 'Jane Doe', at: SENT, asked: false }, { mine: true }])
    expect(texts(t)).toEqual(['morning', 'can you look?', 'on it'])
  })

  it('its text has no mark when only an attached thread waits', () => {
    const t = slackTicket([mine('on it', at(22, 9, 1))], {}, { description: 'can you look?' })
    const waits: Ticket = { ...t, linked: [slackTicket([asks('Bob Loe', 'and this?', at(22, 9, 2))], { channelId: 'C0999ABCD' }).slack!] }
    expect([isWaiting(t), isWaiting(waits)]).toEqual([false, true])
    expect(asked(waits)).toEqual([])
  })

  it('a thread with only messages of mine invents none, when nothing says what else there was', () => {
    const only = slackTicket([mine('morning', SENT)], { author: 'Jane Doe' }, { description: '' })
    expect(texts(only)).toEqual(['morning'])
    expect(slackConversation(only).count).toBe(1)
    const jira: Ticket = { id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'From Jira', description: 'It fails.', createdAt: 1, updatedAt: 1, done: false, linked: [only.slack!] }
    expect(slackThreads(jira).map((x) => texts(x.ticket))).toEqual([['morning']])
  })

  it('a ticket with nothing but its text shows it, and nothing of a time', () => {
    const t: Ticket = { id: 't', source: 'slack', key: 'SLACK-1', title: 'x', description: 'hello', createdAt: 1, updatedAt: 1, done: false }
    expect(entries(t)).toMatchObject([{ mine: false, asked: false, head: true, replies: [] }])
    expect(entries(t)[0]).not.toHaveProperty('at')
    expect(texts(t)).toEqual(['hello'])
  })
})

describe('slackConversation: texts without a time', () => {
  const three = textTicket([['Jane Doe', 'one'], ['Ann Poe', 'two'], ['Bob Loe', 'three\nof it']])

  it('the newest first with its author, then the older ones, and none of them is left out', () => {
    expect(entries(three)).toMatchObject([
      { author: 'Bob Loe', asked: true, head: true, savedAt: SENT },
      { asked: false, head: false, begins: 'untimed' },
      { asked: false, head: false }
    ])
    expect(texts(three)).toEqual(['three\nof it', 'two', 'one'])
    expect(slackConversation(three).count).toBe(3)
    for (const e of entries(three)) expect(e).not.toHaveProperty('at')
    expect(entries(three)[1]).not.toHaveProperty('author')
  })

  it('my own messages stand before or after them, as the app saved the texts', () => {
    const t = { ...three, slack: { ...three.slack!, messages: [mine('before', SENT - MINUTE), mine('after', SENT + MINUTE)] } }
    expect(texts(t)).toEqual(['before', 'three\nof it', 'two', 'one', 'after'])
    expect(entries(t).map((e) => e.begins)).toEqual(['day', undefined, 'untimed', undefined, 'day'])
    // The later one answers them.
    expect(asked(t)).toEqual([])
    expect(asked({ ...three, slack: { ...three.slack!, messages: [mine('before', SENT - MINUTE)] } })).toEqual(['three\nof it'])
  })

  it('all in one, without a name, when it is not certain where the newest begins', () => {
    const t = { ...three, title: 'something else' }
    expect(texts(t)).toEqual(['one\n\ntwo\n\nthree\nof it'])
    expect(entries(t)[0]).not.toHaveProperty('author')
  })
})

describe('the text of a message', () => {
  const only = (raw: string): Ticket => slackTicket([asks('Jane Doe', raw)])

  it.each([
    'see <https://a.test/x|the doc> now',
    '> one\n>\n&gt; two <@U1|sam>',
    'I saw\n> it fails',
    '\u200Bhi \u202Eevil\u202C\r\nthere\u2028now',
    '\u200B\u00AD',
    `${'word '.repeat(399)}enough`.slice(0, 2000)
  ])('is what slackMessage says, in parts: %j', (raw) => {
    const [entry] = entries(only(raw))
    const joined = entry!.parts.map((p) => (p.kind === 'link' && p.text === 'the doc' ? `${p.text} (${p.url})` : p.text)).join('')
    expect(joined).toBe(slackMessage(only(raw)))
  })

  it('keeps the spaces around a link and a name', () => {
    expect(entries(only('ask <@U1|sam> or see <https://a.test/x|the doc> now'))[0]?.parts).toEqual([
      { kind: 'text', text: 'ask ' },
      { kind: 'mention', text: '@sam' },
      { kind: 'text', text: ' or see ' },
      { kind: 'link', text: 'the doc', url: 'https://a.test/x' },
      { kind: 'text', text: ' now' }
    ])
  })
})

describe('keepPlaces: the threads while someone has them open', () => {
  const thread = (key: string, waits = false): ShownThread => ({ key, waits, ticket: slackTicket([asks('Jane Doe', key)]) })

  it('keeps every place, also that of one that has left, whoever waits by now', () => {
    expect(keepPlaces([], [thread('a', true), thread('b')], false)).toEqual(['a', 'b'])
    expect(keepPlaces(['a', 'b', 'c'], [thread('c', true), thread('a')], false)).toEqual(['a', 'b', 'c'])
  })

  it('a new one goes in front when it waits and nobody has begun to read, else to the end', () => {
    const now = [thread('x', true), thread('y', true), thread('a'), thread('z')]
    expect(keepPlaces(['a'], now, false)).toEqual(['x', 'y', 'a', 'z'])
    expect(keepPlaces(['a'], now, true)).toEqual(['a', 'x', 'y', 'z'])
  })
})

describe('slackThreads: what a ticket has to read, its own thread and those attached to it', () => {
  const T = at(22, 9)
  /** A thread of its own channel, as it is attached to a ticket. */
  const ref = (channelId: string, messages: SlackMessage[], over: Partial<SlackRef> = {}): SlackRef => {
    const { slack } = slackTicket(messages)
    return { ...slack!, channel: `#${channelId.toLowerCase()}`, channelId, permalink: slackLink(Number(messages[0]!.ts) * 1000, channelId), ...over }
  }
  const waits = ref('C0WAITS11', [asks('Jane Doe', 'can you?', T)])
  const answered = ref('C0DONE111', [asks('Bob Loe', 'and you?', T), mine('yes', T + MINUTE)])
  const jira: Ticket = { id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'From Jira', description: '<https://jira.test/x>', createdAt: 1, updatedAt: 1, done: false }
  const said = (t: Ticket): string[] => slackThreads(t).map((x) => texts(x.ticket)[0]!)

  it('one that waits comes first, else each stands where it was', () => {
    expect(said({ ...jira, linked: [answered, waits] })).toEqual(['can you?', 'and you?'])
    expect(said({ ...jira, linked: [waits, answered], done: true })).toEqual(['can you?', 'and you?'])
    expect(slackThreads({ ...jira, linked: [answered, waits] }).map((x) => [x.key, x.ref, x.waits, x.lastAsk])).toEqual([
      [`C0WAITS11/${waits.threadTs}`, waits, true, tsAt(T)],
      [`C0DONE111/${answered.threadTs}`, answered, false, undefined]
    ])
  })

  it('a ticket from Slack has its own among them, also one without anything of Slack saved', () => {
    const own = slackTicket([asks('Ann Poe', 'mine?', T), mine('ok', T + MINUTE)])
    expect(slackThreads(own)).toEqual([{ key: 'own', ticket: own, waits: false }])
    expect(said({ ...own, linked: [answered, waits] })).toEqual(['can you?', 'mine?', 'and you?'])
    expect(slackThreads({ ...jira, source: 'slack' })).toHaveLength(1)
    expect(slackThreads(jira)).toEqual([])
  })

  it('the mark is about each thread by itself', () => {
    const own = slackTicket([asks('Ann Poe', 'mine?', T), mine('ok', T + MINUTE)], {}, { linked: [waits, answered] })
    expect(slackThreads(own).map((x) => asked(x.ticket))).toEqual([['can you?'], [], []])
  })

  it('more is to come, but not of one that is finished: no check reads it', () => {
    const partial = (x: SlackRef): boolean => slackConversation(slackThreads({ ...jira, linked: [x] })[0]!.ticket).partial
    expect(partial(waits)).toBe(true)
    expect(partial({ ...waits, readAt: 1 })).toBe(false)
    expect(partial({ ...waits, finished: true, doneUpTo: waits.messages![0]!.ts })).toBe(false)
  })

  it('its links may be opened, and none of the text from Jira', () => {
    const linked = [ref('C0LINK111', [asks('Jane Doe', '<https://a.test/x>', T)]), ref('C0LINK222', [asks('Bob Loe', 'https://b.test/y', T)])]
    expect(slackLinks({ ...jira, linked })).toEqual(['https://a.test/x', 'https://b.test/y'])
    expect(slackLinks({ ...slackTicket([asks('Ann Poe', '<https://own.test/z>', T)]), linked })).toEqual(['https://own.test/z', 'https://a.test/x', 'https://b.test/y'])
    // A damaged file: the thread without its messages does not speak with the words of the ticket.
    expect(slackLinks({ ...jira, title: 'https://evil.test/x', linked: [{ ...linked[0]!, messages: undefined }] })).toEqual([])
  })
})

describe('a thread of a direct message that can have a ticket of its own', () => {
  const [A, B] = [at(22, 9), at(22, 10)]
  const offered = (t: Ticket): Array<[string, string | undefined]> => entries(t).map((e) => [textOf(e), e.splits])

  it('is offered once, at the message it began with, or at its first reply when that is not saved', () => {
    const t = directTicket([
      says('Jane Doe', 'the plan', A),
      says('Jane Doe', 'page 2?', A + MINUTE, inThread(A)),
      says('Jane Doe', 'lunch?', B),
      says('Jane Doe', 'orphan', B + MINUTE, inThread(at(20, 9))),
      says('Jane Doe', 'another', B + 2 * MINUTE, inThread(at(20, 9)))
    ])
    expect(offered(t)).toEqual([['the plan', tsAt(A)], ['lunch?', undefined], ['orphan', tsAt(at(20, 9))], ['another', undefined]])
  })

  it.each<[string, Ticket]>([
    ['it is all that the ticket has', directTicket([says('Jane Doe', 'a', A), says('Jane Doe', 'b', A + MINUTE, inThread(A))])],
    ['nobody else is left outside it', directTicket([says('Jane Doe', 'a', A), says('Jane Doe', 'b', A + MINUTE, inThread(A)), mine('c', B)])],
    ['it is all mine', directTicket([mine('a', A), { ...mine('b', A + MINUTE), ...inThread(A) }, says('Jane Doe', 'c', B)])],
    ['the ticket is about one thread already', directTicket([says('Jane Doe', 'a', A), says('Jane Doe', 'b', A + MINUTE, inThread(A)), says('Jane Doe', 'c', B)], {}, { ownTicket: true, ownThread: tsAt(B) })],
    ['it is a thread of a channel', slackTicket([says('Jane Doe', 'a', A), says('Jane Doe', 'b', A + MINUTE, inThread(A)), says('Jane Doe', 'c', B)])]
  ])('is not offered when %s', (_name, t) => {
    expect(offered(t).filter(([, splits]) => splits !== undefined)).toEqual([])
  })
})

describe('slackLinks, what may be opened from a ticket', () => {
  it('the links of all its messages, replies and texts, as their addresses are read', () => {
    const root = at(22, 9)
    const t = directTicket([says('Jane Doe', '<https://a.test> <https://b.test/?x=1&amp;y=2|b>', root), says('Jane Doe', '<https://c.test/r>', at(22, 9, 1), inThread(root))])
    expect(slackLinks(t)).toEqual(['https://a.test/', 'https://b.test/?x=1&y=2', 'https://c.test/r'])
    expect(slackLinks(textTicket([['Jane Doe', '<https://old.test/x>'], ['Bob Loe', 'see <https://new.test/x|this>']]))).toEqual(['https://new.test/x', 'https://old.test/x'])
    expect(slackLinks(oldSlackTicket({ description: 'see <https://a.test/y>' }))).toEqual(['https://a.test/y'])
  })

  it('an address typed by itself too, as the view shows it', () => {
    expect(slackLinks(slackTicket([asks('Jane Doe', 'see https://a.test/x?a=1&amp;b=2, and (https://b.test)')]))).toEqual(['https://a.test/x?a=1&b=2', 'https://b.test/'])
  })

  it.each(['`<https://a.test/x>`', '<http://a.test/x>', '<https://sam:pw@a.test/x|the doc>', '<https://sam@a.test/x>', '<javascript:alert(1)|x>', 'https://sam@a.test/x', 'http://a.test/x', 'https://a.test/lo…', '<https://a.test/lo'])('none in %s', (raw) => {
    expect(slackLinks(slackTicket([asks('Jane Doe', raw)]))).toEqual([])
  })

  it('and none in a ticket that is not from Slack', () => {
    expect(slackLinks({ ...slackTicket([asks('Jane Doe', 'hi')]), source: 'jira', slack: undefined, description: '<https://a.test/x>' })).toEqual([])
  })
})

describe('any conversation', () => {
  it('has each message once, and the mark on what the ticket is about', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const random = seeded(seed)
      const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!
      const times = Array.from({ length: 1 + Math.floor(random() * 12) }, (_, i) => at(20 + Math.floor(i / 4), 9, i * pick([1, 7])))
      const messages = [...new Set(times)].map((when, i): SlackMessage => {
        const thread = random() < 0.4 ? inThread(pick([...times, at(1, 1)])) : {}
        return { ...(random() < 0.3 ? mine(`m${i}`, when) : says(pick(['Jane Doe', 'Bob Loe', '', 'You']), `m${i}`, when, { mentionsMe: random() < 0.4 })), ...thread }
      })
      const t = (random() < 0.7 ? directTicket : slackTicket)(messages, {}, { description: 'its text' })
      // With none of someone else's, what the ticket is about is only in its description.
      const onlyMine = messages.every((m) => m.mine)
      expect(all(t).map(textOf).sort(), `seed ${seed}`).toEqual([...messages.map((m) => m.text), ...(onlyMine ? ['its text'] : [])].sort())
      expect(all(t).map(textOf), `seed ${seed}`).toContain(slackAbout(t)?.text)
      expect(asked(t), `seed ${seed}`).toEqual(isWaiting(t) ? [slackAbout(t)?.text] : [])
    }
  })
})

describe('cardMessages: what the card on a row has to say', () => {
  /** Where, then who and what, of each. */
  const card = (t: Ticket): Array<[string, ...string[]]> => cardMessages(t).map((x) => [x.where, ...x.messages.map((e) => `${e.mine ? 'You' : (e.author ?? '?')}: ${textOf(e)}`)])
  const jira: Ticket = { id: 'j', source: 'jira', key: 'ABC-1', title: 'The export fails', createdAt: 1, updatedAt: 1, done: false }

  it('each message that waits, whole and in time order, and none that is answered', () => {
    const t = slackTicket([asks('Jane Doe', 'old', at(22, 9)), mine('done', at(22, 10)), asks('Jane Doe', 'one\n\nmore', at(22, 11)), says('Bob Loe', 'me too', at(22, 12)), asks('Ann Poe', 'two', at(22, 13))])
    expect(card(t)).toEqual([['#payments', 'Jane Doe: one\n\nmore', 'Ann Poe: two']])
  })

  it('of a direct message those in its threads too', () => {
    const t = directTicket([says('Jane Doe', 'lunch?', at(22, 9)), says('Jane Doe', 'and this?', at(22, 10), inThread(at(22, 9)))])
    expect(card(t)).toEqual([['Jane Doe', 'Jane Doe: lunch?', 'Jane Doe: and this?']])
  })

  it('without one that waits, the message that the ticket is about, and never a short answer of mine', () => {
    const answered = slackTicket([asks('Jane Doe', 'can you look?', at(22, 9)), says('Bob Loe', 'hm', at(22, 9, 1)), mine('on it', at(22, 10))])
    expect(card(answered)).toEqual([['#payments', 'Jane Doe: can you look?']])
    expect(card({ ...slackTicket([asks('Jane Doe', 'can you look?')]), done: true })).toEqual([['#payments', 'Jane Doe: can you look?']])
  })

  it('of a thread that nobody has read yet, its one message, and of texts without a time the newest', () => {
    expect(card(oldSlackTicket())).toEqual([['#payments', '?: can you check why the refunds fail?\n\nIt began after the last release.']])
    expect(card(textTicket([['Jane Doe', 'first'], ['Jane Doe', 'second one']]))).toEqual([['#payments', 'Jane Doe: second one']])
  })

  it('of any other ticket the threads that wait, and nothing when none does', () => {
    expect(card(withThreads(jira, [asks('Jane Doe', 'any news?')], [asks('Bob Loe', 'slow?'), mine('fixed', SENT + MINUTE)]))).toEqual([['#on-call', 'Jane Doe: any news?']])
    expect(card(withThreads(jira, [asks('Bob Loe', 'slow?'), mine('fixed', SENT + MINUTE)]))).toEqual([])
    expect(card(jira)).toEqual([])
  })

  it('and the messages in To do, for which the row stands there', () => {
    const t = slackTicket([says('Jane Doe', 'remember this', at(22, 9)), asks('Jane Doe', 'can you look?', at(22, 10)), mine('on it', at(22, 11))])
    expect(card({ ...t, todo: { at: 1, messages: [tsAt(at(22, 9))] } })).toEqual([['#payments', 'Jane Doe: remember this']])
  })

  it('has no link that main does not open for the ticket, and never nothing for one from Slack', () => {
    const next = seeded(7)
    for (let n = 0; n < 200; n++) {
      const messages = Array.from({ length: 1 + Math.floor(next() * 6) }, (_, i) => {
        const text = `https://example.com/${n}/${i} text`
        return next() < 0.3 ? mine(text, at(22, 9, i)) : next() < 0.5 ? asks('Jane Doe', text, at(22, 9, i)) : says('Bob Loe', text, at(22, 9, i))
      })
      const t = slackTicket(messages, {}, { done: next() < 0.2 })
      const shown = cardMessages(t).flatMap((x) => x.messages)
      expect(shown.length, JSON.stringify(messages)).toBeGreaterThan(0)
      const links = shown.flatMap((e) => e.parts).flatMap((p) => (p.kind === 'link' ? [p.url] : []))
      expect(links.filter((url) => !slackLinks(t).includes(url))).toEqual([])
    }
  })
})
