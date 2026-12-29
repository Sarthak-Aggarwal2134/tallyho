import { describe, expect, it } from 'vitest'
import { isWaiting, latestAsk, linkText, MAX_MESSAGES, mergeMessages, openAsks, savedText, slackAbout, slackBody, slackMessage, slackParts, slackPlain, slackPreview, slackSource, slackTexts, threadOf, ticketLabel, type SlackPart } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { seeded } from './random'
import { applyInboxItem } from '../../src/main/watcher/inbox'
import { asks, directTicket, mine, MINUTE, oldSlackTicket, SENT, slackTicket, textTicket } from './slackTickets'
import { cpuMs } from './cpuTime'

/** The n-th message of an invented thread, a second after the one before. */
const ts = (n: number): string => `17000000${String(n).padStart(2, '0')}.000100`
const msg = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'maya', text: `message ${n}`, ...over })
const link = (n: number, thread?: number, channel = 'C0123ABCD'): string =>
  `https://x.slack.com/archives/${channel}/p${ts(n).replace('.', '')}${thread === undefined ? '' : `?thread_ts=${ts(thread)}&cid=${channel}`}`

describe('mergeMessages', () => {
  it('is the union by ts, in time order', () => {
    expect(mergeMessages([msg(3), msg(1)], [msg(2)]).map((m) => m.ts)).toEqual([ts(1), ts(2), ts(3)])
    expect(mergeMessages(undefined, [msg(2), msg(1)]).map((m) => m.ts)).toEqual([ts(1), ts(2)])
  })

  it('the later report of a message wins, but one that does not say whose it is keeps what was known', () => {
    const old = [msg(1, { mentionsMe: true }), msg(2, { mine: true })]
    expect(mergeMessages(old, [msg(1, { text: 'edited' }), msg(2, { mine: undefined })])).toEqual([msg(1, { text: 'edited', mentionsMe: true }), msg(2, { mine: true })])
    expect(mergeMessages(undefined, [msg(1, { mine: undefined })])[0]).not.toHaveProperty('mine')
  })

  it('a mark once seen is not taken back, and a report without a thread label keeps the one that is known', () => {
    const old = [msg(1, { mentionsMe: true }), msg(2, { threadTs: ts(1) })]
    expect(mergeMessages(old, [msg(1, { mentionsMe: false }), msg(2, { threadTs: undefined })])).toEqual(old)
    expect(mergeMessages([msg(2)], [msg(2, { threadTs: ts(1), mentionsMe: false })])).toEqual([msg(2, { threadTs: ts(1), mentionsMe: false })])
    expect(mergeMessages(undefined, [msg(2, { threadTs: undefined })])[0]).not.toHaveProperty('threadTs')
  })

  it('one without words or without an author keeps those that are known, whichever comes first', () => {
    const [known, blank] = [msg(1), msg(1, { author: '', text: ' ' })]
    expect(mergeMessages([known], [blank])).toEqual([known])
    expect(mergeMessages([blank], [known])).toEqual([known])
    expect(mergeMessages(undefined, [known, blank])).toEqual([known])
    expect(mergeMessages([known], [msg(1, { author: '', text: 'edited' })])).toEqual([msg(1, { text: 'edited' })])
    expect(mergeMessages(undefined, [msg(1, { author: '', text: '' })])).toEqual([msg(1, { author: '', text: '' })])
  })

  it('a shorter second report removes nothing', () => {
    const old = [msg(1), msg(2), msg(3)]
    expect(mergeMessages(old, [msg(3)])).toEqual(old)
    expect(mergeMessages(old, [])).toEqual(old)
  })

  it('keeps the fields another version of the app saved', () => {
    const old = [{ ...msg(1), reactions: ['eyes'] }]
    expect(mergeMessages(old, [msg(1, { text: 'edited' })])).toEqual([{ ...msg(1, { text: 'edited' }), reactions: ['eyes'] }])
  })

  it('over 30 it keeps the first and the latest 29', () => {
    const all = Array.from({ length: 40 }, (_, i) => msg(i))
    const kept = mergeMessages(all.slice(0, 20), all.slice(20))
    expect(kept).toHaveLength(MAX_MESSAGES)
    expect(kept).toEqual([all[0], ...all.slice(-29)])
  })

  it('and in a busy thread also my latest message and the latest mention: they say whether it waits', () => {
    const all = Array.from({ length: 50 }, (_, i) => msg(i, i === 3 || i === 5 ? { mentionsMe: true } : i === 4 || i === 6 ? { mine: true } : {}))
    const kept = mergeMessages(undefined, all)
    expect(kept).toEqual([all[0], all[5], all[6], ...all.slice(-27)])
    expect(isWaiting({ done: false, slack: { channel: 'c', author: 'a', permalink: link(5, 0), threadTs: ts(0), messages: kept } })).toBe(false)
  })
})

describe('trimming never changes what a ticket says', () => {
  const at = (n: number): string => `${1_700_000_000 + n}.000100`

  /** A long random conversation, or thread of a channel, and the ticket's own fields beside it. */
  function long(seed: number): { ref: SlackRef; all: SlackMessage[] } {
    const random = seeded(seed)
    const direct = random() < 0.6
    const [mine, marked, threads] = [random() * 0.6, random() < 0.3 ? 0 : random() * 0.3, random() < 0.5 ? 0 : random() * 0.7]
    const all: SlackMessage[] = []
    for (let n = 0, size = 31 + Math.floor(random() * 90); n < size; n++) {
      // Often a long run of one side at the end, which is what pushes the other side out.
      const isMine = random() < (n > 60 ? Math.round(mine) : mine)
      const roots = all.filter((m) => m.threadTs === undefined)
      const root = direct && roots.length > 0 && random() < threads ? roots[Math.floor(random() * roots.length)]!.ts : undefined
      all.push({ ts: at(n), author: 'a', text: '', ...(isMine ? { mine: true } : !direct && random() < marked && { mentionsMe: true }), ...(root && { threadTs: root }) })
    }
    const channelId = direct ? 'D0123ABCD' : 'C0123ABCD'
    const linked = all[Math.floor(random() * all.length)]!
    const permalink = random() < 0.2 ? '' : `https://x.slack.com/archives/${channelId}/p${linked.ts.replace('.', '')}${direct ? '' : `?thread_ts=${at(0)}`}`
    return { ref: { channel: 'c', author: 'a', permalink, threadTs: at(0), channelId }, all }
  }

  it('on random long ones: the same latest ask, the same answer to whether it waits, and no ask changes sides', () => {
    const wrong: string[] = []
    let overflowed = 0
    for (let seed = 1; seed <= 500; seed++) {
      const { ref, all } = long(seed)
      const whole = { ...ref, messages: all }
      const open = openAsks(whole).map((m) => m.ts)
      // At once, and in the pieces that several checks bring.
      const cut = Math.floor(seeded(seed + 9999)() * all.length)
      const most = Math.max(open.length, openAsks({ ...ref, messages: all.slice(0, cut) }).length)
      for (const messages of [mergeMessages(undefined, all, ref), mergeMessages(mergeMessages(undefined, all.slice(0, cut), ref), all.slice(cut), ref)]) {
        const slack = { ...ref, messages }
        const kept = new Set(messages.map((m) => m.ts))
        const openNow = openAsks(slack).map((m) => m.ts)
        if (latestAsk(slack) !== latestAsk(whole)) wrong.push(`seed ${seed}: another latest ask`)
        if (isWaiting({ slack, done: false }) !== isWaiting({ slack: whole, done: false })) wrong.push(`seed ${seed}: waiting changed`)
        if (openNow.join() !== open.filter((ts) => kept.has(ts)).join()) wrong.push(`seed ${seed}: an ask changed sides`)
        // Of a conversation every open ask is kept, as each may be answered in its own thread; the oldest go when there are too many.
        if (ref.channelId === 'D0123ABCD') {
          if (most > 22) overflowed++
          else if (openNow.length !== open.length) wrong.push(`seed ${seed}: an open ask is gone`)
        }
        if (messages.length !== MAX_MESSAGES || messages[0]?.ts !== all[0]?.ts) wrong.push(`seed ${seed}: not 30, or not the first`)
        if (JSON.stringify(mergeMessages(messages, messages, ref)) !== JSON.stringify(messages)) wrong.push(`seed ${seed}: not the same again`)
      }
    }
    expect(wrong).toEqual([])
    // The case with more open asks than there is room for is among them.
    expect(overflowed).toBeGreaterThan(20)
  })

  it('and tagged messages change nothing of that: all is there that would be without them, and they too', () => {
    const wrong: string[] = []
    const seen = { saved: 0, answered: 0, mine: 0, open: 0, over: 0 }
    for (let seed = 1; seed <= 500; seed++) {
      const { ref, all } = long(seed)
      const random = seeded(seed + 5555)
      const open = new Set(openAsks({ ...ref, messages: all }).map((m) => m.ts))
      const tagged = [...new Set(Array.from({ length: 1 + Math.floor(random() * 14) }, () => all[Math.floor(random() * all.length)]!.ts))]
      const pinned = new Set(tagged.slice(-10))
      const cut = Math.floor(random() * all.length)
      // At once, and in the pieces that several checks bring. A message can only be tagged while the ticket has it.
      const old = mergeMessages(undefined, all.slice(0, cut), ref)
      const later = tagged.filter((ts) => old.some((m) => m.ts === ts))
      const runs = [
        { without: mergeMessages(undefined, all, ref), messages: mergeMessages(undefined, all, ref, tagged), pins: [...pinned], tags: tagged },
        { without: mergeMessages(old, all.slice(cut), ref), messages: mergeMessages(old, all.slice(cut), ref, later), pins: later.slice(-10), tags: later }
      ]
      for (const { without, messages, pins, tags } of runs) {
        const say = (what: string): number => wrong.push(`seed ${seed}: ${what}`)
        const has = new Set(messages.map((m) => m.ts))
        const [before, after] = [without, messages].map((of) => ({ ...ref, messages: of })) as [SlackRef, SlackRef]
        if (without.some((m) => !has.has(m.ts))) say('a tag took the place of a message')
        if (pins.some((ts) => !has.has(ts))) say('a tagged message is gone')
        if (messages.length > MAX_MESSAGES + 20) say(`${messages.length} messages`)
        if (isWaiting({ slack: after, done: false }) !== isWaiting({ slack: before, done: false })) say('waiting changed')
        if (latestAsk(after) !== latestAsk(before)) say('another latest ask')
        // What waits is the same; a tagged one that waits, and that would have been left out, says so too.
        const [asked, asks] = [before, after].map((s) => openAsks(s).map((m) => m.ts)) as [string[], string[]]
        const more = asks.filter((ts) => !asked.includes(ts))
        if (asked.some((ts) => !asks.includes(ts))) say('an ask is gone')
        if (more.some((ts) => !pins.includes(ts) || !open.has(ts))) say('an ask changed sides')
        if (JSON.stringify(mergeMessages(messages, messages, ref, tags)) !== JSON.stringify(messages)) say('not the same again')
        const extra = messages.filter((m) => !without.includes(m) && !without.some((x) => x.ts === m.ts))
        seen.saved += extra.filter((m) => pins.includes(m.ts)).length
        seen.answered += extra.filter((m) => pins.includes(m.ts) && !m.mine && !open.has(m.ts)).length
        seen.mine += extra.filter((m) => pins.includes(m.ts) && m.mine).length
        seen.open += more.length
        seen.over += Number(messages.length > MAX_MESSAGES)
      }
    }
    expect(wrong).toEqual([])
    // Each kind was among those that would have been left out.
    for (const [kind, count] of Object.entries(seen)) expect(count, kind).toBeGreaterThan(20)
  })

  it('of more than ten tagged ones the latest ten are kept, and without room they stand beside the 30', () => {
    const all = Array.from({ length: 60 }, (_, n): SlackMessage => ({ ts: at(n), author: 'a', text: '' }))
    const tagged = Array.from({ length: 12 }, (_, n) => at(n + 1))
    const kept = mergeMessages(undefined, all, undefined, tagged).map((m) => m.ts)
    expect(kept).toEqual([at(0), ...tagged.slice(-10), ...all.slice(-29).map((m) => m.ts)])
    // Taken off, they go as any other message does.
    expect(mergeMessages(mergeMessages(undefined, all, undefined, tagged), [])).toEqual(mergeMessages(undefined, all))
  })

  it('a direct message with 25 open asks: an old answered one that is tagged stays, with its answer, and pushes none out', () => {
    const all = Array.from({ length: 40 }, (_, n): SlackMessage => ({ ts: at(n), author: 'a', text: '', ...((n === 3 || n === 9) && { mine: true }) }))
    const ref = { permalink: '', channelId: 'D0123ABCD' }
    const kept = mergeMessages(undefined, all, ref, [at(2)])
    expect(kept.map((m) => m.ts)).toEqual(expect.arrayContaining([at(2)]))
    expect(openAsks({ ...ref, messages: kept })).toEqual(openAsks({ ...ref, messages: mergeMessages(undefined, all, ref) }))
  })
})

describe('threadOf', () => {
  const words = { threadTs: 'whatever', channel: '#team-x', channelId: 'C9' }

  it('is the start of the thread in the link, or the message itself outside a thread, and never the words', () => {
    expect(threadOf({ ...words, permalink: link(5, 1) })).toEqual({ channelId: 'C0123ABCD', threadTs: ts(1) })
    expect(threadOf({ ...words, permalink: link(5) })).toEqual({ channelId: 'C0123ABCD', threadTs: ts(5) })
  })

  it.each(['', 'https://example.slack.com/p1', 'https://example.com/archives/C1/p1700000001000100'])('is undefined for the link %j', (permalink) => {
    expect(threadOf({ ...words, permalink })).toBeUndefined()
  })
})

describe('latestAsk and isWaiting', () => {
  const slack = (messages: SlackMessage[] | undefined, permalink = link(1, 0), over: Partial<SlackRef> = {}): SlackRef => ({
    channel: '#team-x',
    author: 'maya',
    permalink,
    threadTs: ts(0),
    ...(messages && { messages }),
    ...over
  })
  const waits = (s: SlackRef, done = false): boolean => isWaiting({ slack: s, done })
  const dm = (n: number): string => link(n, undefined, 'D0123ABCD')

  it('a thread that was not read yet waits, and its link is the ask', () => {
    expect(waits(slack(undefined))).toBe(true)
    expect(latestAsk(slack(undefined))).toBe(ts(1))
    expect(waits(slack(undefined, ''))).toBe(true)
    // readAt alone does not say so either.
    expect(waits(slack(undefined, link(1, 0), { readAt: 5 }))).toBe(true)
  })

  it.each([
    ['asked and never answered', [msg(1, { mentionsMe: true })], true, 1],
    ['my message after the ask', [msg(1, { mentionsMe: true }), msg(2, { mine: true })], false, 1],
    ['a new ask after my message', [msg(1, { mentionsMe: true }), msg(2, { mine: true }), msg(3, { mentionsMe: true })], true, 3],
    ['someone else’s reply without a mention after my message', [msg(1, { mentionsMe: true }), msg(2, { mine: true }), msg(3)], false, 1],
    ['a mention of myself by me', [msg(1, { mentionsMe: true }), msg(2, { mine: true, mentionsMe: true })], false, 1]
  ])('in a channel: %s', (_name, messages, waiting, ask) => {
    expect(waits(slack(messages))).toBe(waiting)
    expect(latestAsk(slack(messages))).toBe(ts(ask))
  })

  it('in a direct message any message of someone else asks', () => {
    const answered = [msg(1), msg(2, { mine: true })]
    expect(waits(slack(answered, dm(1)))).toBe(false)
    expect(waits(slack([...answered, msg(3)], dm(1)))).toBe(true)
    expect(latestAsk(slack([...answered, msg(3)], dm(1)))).toBe(ts(3))
  })

  it('a group direct message has a channel’s id: only a mention asks', () => {
    expect(waits(slack([msg(1, { mentionsMe: true }), msg(2, { mine: true }), msg(3)], link(1, undefined, 'G0123ABCD')))).toBe(false)
  })

  it('in a channel a message without a mark is no ask, also when the link points to it', () => {
    expect(latestAsk(slack([msg(0), msg(1), msg(2)]))).toBeUndefined()
    expect(waits(slack([msg(0), msg(1), msg(2)]))).toBe(false)
    const later = slack([msg(0, { mentionsMe: true }), msg(1, { mine: true }), msg(3, { mentionsMe: false })], link(3, 0))
    expect(latestAsk(later)).toBe(ts(0))
    expect(waits(later)).toBe(false)
    // Without a link it may be a direct message, where everything is for the user.
    expect(waits(slack([msg(1)], ''))).toBe(true)
    expect(waits(slack([msg(1, { mentionsMe: true }), msg(2, { mine: true }), msg(3)], ''))).toBe(false)
  })

  it('a thread of a channel is one scope, whether its messages are labelled or not', () => {
    const labelled = [msg(0), msg(1, { mentionsMe: true, threadTs: ts(0) }), msg(2, { mine: true })]
    expect(waits(slack(labelled))).toBe(false)
    expect(waits(slack([...labelled, msg(3, { mentionsMe: true })]))).toBe(true)
  })

  describe('threads in a direct message', () => {
    const inside = (n: number, root: number, over: Partial<SlackMessage> = {}): SlackMessage => msg(n, { threadTs: ts(root), ...over })
    const me = { mine: true }

    it.each<[string, SlackMessage[], number[]]>([
      ['an ask outside, my answer outside', [msg(1), msg(2, me)], []],
      ['an ask in a thread, my answer in it', [msg(1, me), inside(2, 1), inside(3, 1, me)], []],
      ['an ask in a thread, my answer outside it', [msg(1, me), inside(2, 1), msg(3, me)], [2]],
      ['an ask outside, my answer in the thread under it', [msg(1), inside(2, 1, me)], []],
      ['the first message and a reply under it, my answer outside', [msg(1), inside(2, 1), msg(3, me)], [2]],
      ['the first message and a reply under it, my answer in the thread', [msg(1), inside(2, 1), inside(3, 1, me)], []],
      ['two asks outside, my answer in the thread under the first', [msg(1), msg(2), inside(3, 1, me)], [2]],
      ['two asks outside, my answer in the thread under the second: it answers the second only', [msg(1), msg(2), inside(3, 2, me)], [1]],
      ['an ask in one thread, my answer in another', [msg(1, me), msg(2, me), inside(3, 1), inside(4, 2, me)], [3]],
      ['my answer before the ask', [msg(1, me), msg(2)], [2]],
      ['a label that is the message itself is no thread', [msg(1, { threadTs: ts(1) }), msg(2, me)], []]
    ])('%s', (_name, messages, open) => {
      const s = slack(messages, dm(1))
      expect(openAsks(s).map((m) => m.ts)).toEqual(open.map(ts))
      expect(waits(s)).toBe(open.length > 0)
    })

    it('the latest ask is the latest one of all, answered or not: a time never moves back', () => {
      expect(latestAsk(slack([msg(1), inside(2, 1), msg(4), msg(5, me)], dm(1)))).toBe(ts(4))
    })
  })

  it('a text without a time is answered only by a message of mine written after the app saved it', () => {
    const textAt = Number(ts(5).slice(0, 10)) * 1000
    const of = (...messages: SlackMessage[]) => slack(messages.length > 0 ? messages : undefined, '', { channelId: 'D0123ABCD', textAt })
    expect(waits(of())).toBe(true)
    expect(waits(of(msg(4, { mine: true })))).toBe(true)
    expect(waits(of(msg(4, { mine: true }), msg(6, { mine: true, threadTs: ts(1) })))).toBe(false)
    expect(waits(of(msg(6)))).toBe(true)
    // An ask that has a time still goes by its own.
    expect(waits(of(msg(6, { mine: true }), msg(7)))).toBe(true)
  })

  it('unless the linked one is mine: then nothing asks', () => {
    const mine = slack([msg(0), msg(1, { mine: true })])
    expect(latestAsk(mine)).toBeUndefined()
    expect(waits(mine)).toBe(false)
  })

  it('without a usable link either, the latest message of someone else is the ask', () => {
    expect(latestAsk(slack([msg(1), msg(2, { mine: true })], ''))).toBe(ts(1))
    expect(waits(slack([msg(1, { mine: true }), msg(2)], ''))).toBe(true)
  })

  it('a done ticket does not wait, nor does one that is not from Slack', () => {
    expect(waits(slack([msg(1, { mentionsMe: true })]), true)).toBe(false)
    expect(isWaiting({ done: false })).toBe(false)
  })
})

describe('slackParts', () => {
  const text = (t: string) => ({ kind: 'text', text: t })

  it('takes a message apart as people wrote it', () => {
    expect(slackParts('<@U1|jane.doe> see <https://a.test/x|the doc> in <#C1|general> &amp; &lt;b&gt;')).toEqual([
      { kind: 'mention', text: '@jane.doe' },
      text(' see '),
      { kind: 'link', text: 'the doc', url: 'https://a.test/x' },
      text(' in '),
      { kind: 'channel', text: '#general' },
      text(' & <b>')
    ])
  })

  it('a mention without a name uses the names it is given, else says someone', () => {
    expect(slackParts('<@U9>', new Map([['U9', 'sam']]))).toEqual([{ kind: 'mention', text: '@sam' }])
    expect(slackParts('<@U9>')).toEqual([{ kind: 'mention', text: '@someone' }])
    expect(slackParts('<@U9|>')).toEqual([{ kind: 'mention', text: '@someone' }])
  })

  it.each([
    ['<!here>', '@here'],
    ['<!channel|channel>', '@channel'],
    ['<!everyone>', '@everyone'],
    ['<!subteam^S1|@payments-team>', '@payments-team'],
    ['<!subteam^S1>', '@group'],
    // As a search writes it.
    ['<@S1>', '@group'],
    ['<@S1|payments-team>', '@payments-team']
  ])('%s is the mention %s', (raw, shown) => expect(slackParts(raw)).toEqual([{ kind: 'mention', text: shown }]))

  it('a link without a label shows its address, and &amp; in it is decoded', () => {
    expect(slackParts('<https://a.test/?a=1&amp;b=2>')).toEqual([{ kind: 'link', text: 'https://a.test/?a=1&b=2', url: 'https://a.test/?a=1&b=2' }])
  })

  it.each([
    ['<javascript:alert(1)|x>', 'x (javascript:alert(1))'],
    ['<http://a.test/doc|the doc>', 'the doc (http://a.test/doc)'],
    ['<http://a.test|a.test>', 'a.test'],
    ['<http://a.test/x>', 'http://a.test/x'],
    ['<mailto:sam@a.test|sam@a.test>', 'sam@a.test'],
    ['<file:///etc/passwd>', 'file:///etc/passwd']
  ])('only https is a link: %s is text, and keeps its target', (raw, shown) => expect(slackParts(raw)).toEqual([text(shown)]))

  it.each([
    ['an unclosed <', 'if a < b then <@U1'],
    ['a tag that is none of Slack’s', 'a <b> c'],
    ['an empty one', 'a <> b'],
    ['an unknown command', '<!unknown>']
  ])('%s stays as typed', (_name, raw) => expect(slackParts(raw)).toEqual([text(raw)]))

  it('decodes once, and only after taking the markup out', () => {
    expect(slackParts('&lt;@U1|jane&gt; &amp;lt;b&amp;gt;')).toEqual([text('<@U1|jane> &lt;b&gt;')])
  })

  it('code is its own part, with what is in it as text', () => {
    expect(slackParts('run `npm test &amp;&amp; echo` now')).toEqual([text('run '), { kind: 'code', text: 'npm test && echo' }, text(' now')])
    expect(slackParts('```a &lt; b\nsee <https://a.test/x>```')).toEqual([{ kind: 'code', text: 'a < b\nsee https://a.test/x' }])
    expect(slackParts('`curl <https://a.test>`')).toEqual([{ kind: 'code', text: 'curl https://a.test' }])
    expect(slackParts('`see <https://a.test/x|the doc>`')).toEqual([{ kind: 'code', text: 'see the doc (https://a.test/x)' }])
    expect(slackParts('one ` alone')).toEqual([text('one ` alone')])
  })

  it('a date shows its fallback', () => {
    expect(slackParts('by <!date^1700000000^{date_short}|14 Nov 2023>')).toEqual([text('by 14 Nov 2023')])
  })

  it('nothing in, nothing out', () => expect(slackParts('')).toEqual([]))

  it('an address with a user name or a password in it is no link: it is never opened', () => {
    expect(slackParts('<https://sam:pw@a.test/x|the doc>')).toEqual([text('the doc (https://sam:pw@a.test/x)')])
    expect(slackParts('<https://bank.test@evil.test/>')).toEqual([text('https://bank.test@evil.test/')])
  })
})

describe('slackPlain', () => {
  it('is one line without markup', () => {
    expect(slackPlain('<@U0123|jane.doe> see\n <https://a.test/x|the doc> &amp; reply')).toBe('@jane.doe see the doc & reply')
  })
  it('has no hidden characters', () => {
    expect(slackPlain('he\u202Ello\u200B <https://a.test|w\u{E0041}orld>\x1b')).toBe('hello world')
  })
})

describe('slackPreview', () => {
  const textOf = (t: Ticket): string | undefined => slackPreview(t)?.text
  /** The preview's text of a message with this one. */
  const shown = (text: string): string | undefined => textOf(slackTicket([asks('Jane Doe', text)]))

  it('says who wrote, where, the message and when it was written', () => {
    expect(slackPreview(slackTicket([asks('Jane Doe', '<@U0123|sam> can you look?')]))).toEqual({
      author: 'Jane Doe',
      where: '#payments',
      direct: false,
      text: '@sam can you look?',
      at: SENT
    })
  })

  it('is nothing for a ticket that is not from Slack', () => {
    expect(slackPreview({ id: 'j', source: 'jira', key: 'PAY-1', title: 'Upgrade', createdAt: 1, updatedAt: 1, done: false })).toBeUndefined()
  })

  describe('which message', () => {
    it('the latest ask that is open, also when someone wrote after it', () => {
      const t = slackTicket([asks('Jane Doe', 'first'), asks('Ann Poe', 'second', SENT + MINUTE), { ...asks('Bob Loe', 'by the way', SENT + 2 * MINUTE), mentionsMe: false }])
      expect(slackPreview(t)).toMatchObject({ author: 'Ann Poe', text: 'second', at: SENT + MINUTE })
    })

    it('an ask that still waits in a thread of a direct message, and not the answered one outside it', () => {
      const root = asks('Jane Doe', 'one', SENT - MINUTE)
      const t = directTicket([root, { ...asks('Jane Doe', 'in the thread'), threadTs: root.ts }, asks('Jane Doe', 'outside', SENT + MINUTE), mine('done', SENT + 2 * MINUTE)])
      expect(slackPreview(t)).toMatchObject({ author: 'Jane Doe', text: 'in the thread' })
    })

    it('none open: the latest message, and mine says so and has no author', () => {
      const answered = [asks('Jane Doe', 'can you look?'), mine('on it', SENT + MINUTE)]
      const preview = slackPreview(slackTicket(answered))
      expect(preview).toMatchObject({ text: 'You: on it', at: SENT + MINUTE })
      expect(preview).not.toHaveProperty('author')
      const after = [...answered, { ...asks('Ann Poe', 'thanks', SENT + 2 * MINUTE), mentionsMe: false }]
      expect(slackPreview(slackTicket(after))).toMatchObject({ author: 'Ann Poe', text: 'thanks' })
    })

    it('no messages: the description, which has no time of its own', () => {
      const preview = slackPreview(oldSlackTicket())
      expect(preview).toEqual({ where: '#payments', direct: false, text: 'can you check why the refunds fail? It began after the last release.' })
      expect(slackPreview(oldSlackTicket({}, { author: 'Jane Doe' }))?.author).toBe('Jane Doe')
    })

    it('a text without a time that still waits is only in the description: my older message does not stand for it', () => {
      const t = textTicket([['Jane Doe', 'can you look?']], { channel: 'Jane Doe', channelId: 'D0123ABCD', messages: [mine('morning', SENT - MINUTE)] })
      expect(isWaiting(t)).toBe(true)
      // It was written before the app saved it: that is all there is to say when.
      expect(slackPreview(t)).toEqual({ author: 'Jane Doe', where: 'Jane Doe', direct: true, text: 'can you look?', at: SENT })
    })

    it.each([
      ['@you in #payments: > can you check the refunds?', 'payments', 'can you check the refunds?'],
      ['@you in #payments: can you check: the refunds?', '#payments', 'can you check: the refunds?'],
      ['@you in @jane: hello', '@jane', 'hello'],
      ['@you in #DM: Jane Doe: hello', 'DM: Jane Doe', 'hello'],
      ['@you in #an-older-name: hello', 'payments', 'hello'],
      ['you are in #payments: hello', 'payments', 'you are in #payments: hello']
    ])('neither: the title %j without where it was', (title, channel, text) => {
      expect(textOf(oldSlackTicket({ title, description: undefined }, { channel }))).toBe(text)
    })

    it('a message without text, such as a picture, says so', () => {
      expect(shown('')).toBe('(no text)')
      expect(textOf(slackTicket([asks('Jane Doe', 'x'), mine('', SENT + MINUTE)]))).toBe('You: (no text)')
      expect(textOf(oldSlackTicket({ title: '@you in #payments:', description: '' }))).toBe('(no text)')
    })
  })

  it.each([
    ['> one\n>\n> two', 'one two'],
    ['>one\r\n>  two', 'one two'],
    ['&gt; one\n&gt; two', 'one two'],
    ['>>> all of it\nand this', 'all of it and this'],
    ['> > twice', 'twice'],
    ['\u200B> hidden first', 'hidden first'],
    ['a > b\nc -> d', 'a > b c -> d'],
    ['yes\n> only this\nis a quote', 'yes only this is a quote'],
    ['see <https://a.test/x|the doc> &amp; <#C1|general>', 'see the doc & #general']
  ])('%j reads %j: one line, without markup and without the marks that begin a line', (raw, text) => {
    expect(shown(raw)).toBe(text)
  })

  it('has at most 300 characters, never half of one', () => {
    expect(shown('a'.repeat(300))).toBe('a'.repeat(300))
    const cut = shown('🚀'.repeat(301)) as string
    expect(Array.from(cut)).toHaveLength(300)
    expect(cut).toBe(`${'🚀'.repeat(299)}…`)
    expect(Array.from(textOf(slackTicket([mine('b'.repeat(400), SENT)])) as string)).toHaveLength(300)
  })

  it.each<[string, Partial<SlackRef>, string, boolean]>([
    ['a channel saved without its #', { channel: 'payments' }, '#payments', false],
    ['a channel saved with it', { channel: '#payments' }, '#payments', false],
    ['a direct message', { channel: '#Jane Doe', permalink: directTicket([]).slack!.permalink }, 'Jane Doe', true],
    ['a direct message known only by its id', { channel: 'D0123ABCD', permalink: directTicket([]).slack!.permalink }, 'Direct message', true],
    ['a direct message that is only called one', { channel: 'DM', permalink: directTicket([]).slack!.permalink }, 'Direct message', true],
    ['a direct message by the id of a person', { channel: 'U0123ABCD', permalink: directTicket([]).slack!.permalink }, 'Direct message', true],
    ['a direct message with a name after that', { channel: 'DM with Jane Doe', permalink: directTicket([]).slack!.permalink }, 'Jane Doe', true],
    ['a name that begins like it', { channel: 'Dmitri Roe', permalink: directTicket([]).slack!.permalink }, 'Dmitri Roe', true],
    ['a direct message without a label', { channel: '', permalink: directTicket([]).slack!.permalink }, 'Direct message', true],
    ['a channel without a label', { channel: '' }, 'Slack', false]
  ])('where: %s', (_name, slack, where, direct) => {
    expect(slackPreview(slackTicket([asks('Jane Doe', 'hi')], slack))).toMatchObject({ where, direct })
  })

  it('a ticket that lost its Slack fields still shows its message', () => {
    expect(slackPreview(oldSlackTicket({ slack: undefined }))).toEqual({ where: 'Slack', direct: false, text: 'can you check why the refunds fail? It began after the last release.' })
  })

  it('names have no hidden characters', () => {
    expect(slackPreview(slackTicket([asks('Jane\u202E\nDoe', 'hi')]))?.author).toBe('Jane Doe')
    expect(slackPreview(slackTicket([asks(' \u200B', 'hi')]))).not.toHaveProperty('author')
    expect(slackPreview(slackTicket([asks('\u3164', 'hi')]))).not.toHaveProperty('author')
  })

  it('someone called "You" does not pass for the user: the name says nothing, so the channel stands there', () => {
    for (const name of ['You', ' you ', 'YOU\u200B', 'You\u00AD', 'Y\u00ADou', 'You\uFE0F', '\u3164You', '\uFF39\uFF4F\uFF55', 'You\u2800']) expect(slackPreview(slackTicket([asks(name, 'pay this')]))).toMatchObject({ text: 'pay this' })
    for (const name of ['You', ' you ', 'YOU\u200B', 'You\u00AD', 'Y\u00ADou', 'You\uFE0F', '\u3164You', '\uFF39\uFF4F\uFF55', 'You\u2800']) expect(slackPreview(slackTicket([asks(name, 'pay this')]))).not.toHaveProperty('author')
    expect(ticketLabel(slackTicket([asks('You', 'pay this')]))).toBe('pay this')
    expect(slackPreview(slackTicket([asks('Young Roe', 'hi')]))?.author).toBe('Young Roe')
  })

  it.each([
    ['a zero width space', '\u200B\u200B'],
    ['a soft hyphen', '\u00AD'],
    ['a Hangul filler', '\u3164'],
    ['an empty braille cell', '\u2800 \u2800'],
    ['a variation selector', '\uFE0F'],
    ['an invisible separator', '> \u2063']
  ])('a message of nothing to be seen, %s, has no text', (_name, raw) => {
    expect(shown(raw)).toBe('(no text)')
    expect(slackMessage(slackTicket([asks('Jane Doe', raw)]))).toBe('(no text)')
  })

  it.each(['👍', '❤️', '#', '한', 'é'])('%s is a text', (raw) => {
    expect(shown(raw)).toBe(raw)
  })
})

describe('the signs of Slack in what a row and a title show', () => {
  it('are gone, also in a quote that an app made', () => {
    const t = slackTicket([asks('Jane Doe', '> *_ Hello Sam, the *build* failed _*'), asks('Jane Doe', '> *Today*-2030-01-02 and a_file_name', SENT + MINUTE)])
    expect(slackPreview(t)?.text).toBe('Today-2030-01-02 and a_file_name')
    expect(slackAbout(t)?.text).toBe('Today-2030-01-02 and a_file_name')
    expect(slackMessage(t)).toBe('Today-2030-01-02 and a_file_name')
  })
})

describe('slackMessage, the whole message', () => {
  const whole = (text: string): string => slackMessage(slackTicket([asks('Jane Doe', text)]))

  it.each([
    ['every line is quoted, so the model did it', '> one\n>\n> two', 'one\n\ntwo'],
    ['and a quote inside such a message stays', '> > they said\n> I agree', '> they said\nI agree'],
    ['one line behind three marks', '>>> all of it', 'all of it'],
    ['empty lines between do not matter', '> one\n\n&gt; two', 'one\n\ntwo'],
    ['only some lines are: a real quote', 'I saw\n> it fails\nin the log', 'I saw\n> it fails\nin the log'],
    ['only marks', '>\n>', '(no text)'],
    ['no marks', 'a > b\n\nc', 'a > b\n\nc']
  ])('%s', (_name, raw, text) => {
    expect(whole(raw)).toBe(text)
  })

  it('is markup as people wrote it, and a link that hides its address shows it', () => {
    expect(whole('<@U1|jane> see <https://a.test/x|the doc>\n&amp; <https://a.test>')).toBe('@jane see the doc (https://a.test/x)\n& https://a.test')
  })

  it('is what the ticket is about, also after my answer', () => {
    expect(slackMessage(slackTicket([asks('Jane Doe', 'can\nyou?'), mine('yes', SENT + MINUTE)]))).toBe('can\nyou?')
    expect(slackMessage(oldSlackTicket())).toBe('can you check why the refunds fail?\n\nIt began after the last release.')
  })

  it('one that was cut when it was saved says so, and never goes on into another text', () => {
    const text = Array.from({ length: 500 }, (_, n) => `word${n}`).join(' ')
    const cut = asks('Jane Doe', text.slice(0, 2000))
    const t = slackTicket([cut], {}, { description: `${text}\n\nanother ask, of Bob` })
    expect(slackMessage(t)).toBe(`${text.slice(0, 2000).trim()}…`)
  })
})

describe('slackParts: an address that stands in the text by itself', () => {
  const text = (t: string): SlackPart => ({ kind: 'text', text: t })
  /** What is a link in `raw`, as typed, with where it leads. */
  const links = (raw: string): Array<[string, string]> => slackParts(raw).flatMap((p) => (p.kind === 'link' ? [[p.text, p.url]] : []))
  /** The one link that `raw` has, as typed. */
  const only = (raw: string): string | undefined => {
    const found = links(raw)
    expect(found.length, raw).toBeLessThanOrEqual(1)
    return found[0]?.[0]
  }

  it('is a link with its text as typed, and the words around it stay', () => {
    expect(slackParts('see https://a.test/x?a=1&amp;b=2 &amp; tell me')).toEqual([
      { kind: 'text', text: 'see ' },
      { kind: 'link', text: 'https://a.test/x?a=1&b=2', url: 'https://a.test/x?a=1&b=2' },
      { kind: 'text', text: ' & tell me' }
    ])
    expect(links('https://a.test and HTTPS://B.test/Q')).toEqual([['https://a.test', 'https://a.test/'], ['HTTPS://B.test/Q', 'https://b.test/Q']])
  })

  it.each([
    ['a space', 'https://a.test/x y'],
    ['a line break', 'https://a.test/x\ny'],
    ['a mention', 'https://a.test/x<@U1|sam>'],
    ['an escaped <', 'https://a.test/x&lt;b'],
    ['an escaped >, as in a quoted address', '&lt;https://a.test/x&gt;'],
    ['a >', 'https://a.test/x>y'],
    ['a bar', 'https://a.test/x|y'],
    ['a quote mark', '"https://a.test/x"'],
    ['a curved one', '\u201Chttps://a.test/x\u201D'],
    ['a backtick', 'https://a.test/x`y'],
    ['the end of a sentence', 'at https://a.test/x.'],
    ['marks that follow it', 'https://a.test/x,;:!?*_~\''],
    ['a bracket around it', '(see https://a.test/x)'],
    ['a bracket and a full stop', '(see https://a.test/x).'],
    ['a Markdown link', '[doc](https://a.test/x)'],
    ['other brackets', '{[https://a.test/x]}']
  ])('ends at %s', (_name, raw) => {
    expect(only(raw)).toBe('https://a.test/x')
  })

  /** The parts of `raw`, the links in it between two arrows. */
  const read = (raw: string): string[] => slackParts(raw).map((p) => (p.kind === 'link' ? `\u2192${p.text}\u2190` : p.text))

  it.each<[string, string, string[]]>([
    ['a long dash', 'https://a.test\u2014see', ['\u2192https://a.test\u2190', '\u2014see']],
    ['a shorter one', 'https://a.test\u2013see', ['\u2192https://a.test\u2190', '\u2013see']],
    ['an emoji', 'https://a.test\u{1F389} yes', ['\u2192https://a.test\u2190', '\u{1F389} yes']],
    ['an emoji of two characters', 'https://a.test\u2764\uFE0F', ['\u2192https://a.test\u2190', '\u2764\uFE0F']],
    ['a full stop of another script', 'https://a.test\u0964', ['\u2192https://a.test\u2190', '\u0964']],
    ['a sign', 'https://a.test\u2122', ['\u2192https://a.test\u2190', '\u2122']],
    ['the place of a picture', 'https://a.test\uFFFC', ['\u2192https://a.test\u2190', '\uFFFC']],
    ['a dash after a path', 'https://a.test/x\u2014the doc', ['\u2192https://a.test/x\u2190', '\u2014the doc']],
    ['a dash between two', 'https://a.test/x\u2014https://b.test/y', ['\u2192https://a.test/x\u2190', '\u2014', '\u2192https://b.test/y\u2190']],
    ['its own label, in Markdown', '[https://docs.test/x](https://docs.test/x)', ['[', '\u2192https://docs.test/x\u2190', '](', '\u2192https://docs.test/x\u2190', ')']],
    ['the same without a path', '[https://docs.test](https://docs.test).', ['[', '\u2192https://docs.test\u2190', '](', '\u2192https://docs.test\u2190', ').']],
    ['a comma before the next', 'https://a.test/x,https://b.test/y', ['\u2192https://a.test/x\u2190', ',', '\u2192https://b.test/y\u2190']],
    ['a semicolon before the next', 'https://a.test;HTTPS://b.test/y', ['\u2192https://a.test\u2190', ';', '\u2192HTTPS://b.test/y\u2190']],
    ['a bracket before the next', '(https://a.test/x)https://b.test/y', ['(', '\u2192https://a.test/x\u2190', ')', '\u2192https://b.test/y\u2190']],
    ['a comma before a label', 'https://a.test/x,[doc](https://b.test/y)', ['\u2192https://a.test/x\u2190', ',[doc](', '\u2192https://b.test/y\u2190', ')']],
    ['a bracket before a label', '(https://a.test/x)[doc](https://b.test/y)', ['(', '\u2192https://a.test/x\u2190', ')[doc](', '\u2192https://b.test/y\u2190', ')']],
    ['its own bracket, which it keeps', 'https://a.test/Rose_(flower)https://b.test/y', ['\u2192https://a.test/Rose_(flower)\u2190', '\u2192https://b.test/y\u2190']],
    ['a cut one before the next', 'https://a.test/lo...,https://b.test/y', ['https://a.test/lo...,', '\u2192https://b.test/y\u2190']],
    ['the partner of a quote mark before it', "fetch('https://api.test/v1').then(r)", ["fetch('", '\u2192https://api.test/v1\u2190', "').then(r)"]],
    ['such marks in a list', "['https://a.test/x','https://b.test/y']", ["['", '\u2192https://a.test/x\u2190', "','", '\u2192https://b.test/y\u2190', "']"]],
    ['the partner of a bracket before it', '(https://a.test/x)and more', ['(', '\u2192https://a.test/x\u2190', ')and more']],
    ['and not at the partner of one of its own', '(https://a.test/Rose_(flower))and more', ['(', '\u2192https://a.test/Rose_(flower)\u2190', ')and more']],
    ['the partner of another bracket', '{https://a.test/x}[https://b.test/y]z', ['{', '\u2192https://a.test/x\u2190', '}[', '\u2192https://b.test/y\u2190', ']z']],
    ['nothing before the end, when the bracket stays open', '(https://a.test/x', ['(', '\u2192https://a.test/x\u2190']],
    ['a bracket, although a cut text goes on behind it', '(https://a.test/x)\u2026', ['(', '\u2192https://a.test/x\u2190', ')\u2026']],
    ['the number of a footnote', 'https://a.test\u00B9 and https://b.test/y\u00BD', ['\u2192https://a.test\u2190', '\u00B9 and ', '\u2192https://b.test/y\u2190', '\u00BD']],
    ['nothing: its host runs into the next', 'https://a.testhttps://b.test/y', ['https://a.testhttps://b.test/y']],
    ['nothing: a scheme for a host', 'https://https://a.test/x', ['https://https://a.test/x']]
  ])('ends where the person ended it, at %s', (_name, raw, parts) => {
    expect(read(raw)).toEqual(parts)
  })

  it.each([
    ['letters with marks', 'https://a.test/Z\u00FCrich'],
    ['letters of another script, with their vowel signs', 'https://a.test/\u0939\u093F\u0928\u094D\u0926\u0940'],
    ['such a host', 'https://z\u00FCrich.test/x'],
    ['commas and semicolons of its own', 'https://a.test/map;v=1/@48.1,11.5,12z'],
    ['an address in its path', 'https://web.test/2026/https://a.test/x'],
    ['an address in its query', 'https://a.test/?next=https://b.test/y'],
    ['brackets in pairs', 'https://a.test/Rose_(flower)'],
    ['a pair inside brackets', '(https://a.test/Rose_(flower))'],
    ['marks inside it', 'https://a.test/a.b,c;d:e!f?g=*h_~i\'j'],
    ['three dots inside it', 'https://a.test/compare/main...next'],
    ['an @ in its path', 'https://a.test/@sam/post'],
    ['a port', 'https://a.test:8443/x'],
    ['one after a name that ends in https', 'https://no-https:8443/x'],
    ['a single name as host', 'https://wiki/x'],
    ['a & at its end', 'https://a.test/?a=1&amp;'],
    ['one after a < that begins no token', 'retries <=3 and a<b, I <3 it: https://a.test/x'],
    ['one after a token that lost its end in the line above', 'see <https://b.test/lo\nand https://a.test/x']
  ])('keeps %s', (_name, raw) => {
    const typed = raw.replace(/^\((.*)\)$/, '$1').replace('&amp;', '&').split(/\s/).at(-1)
    expect(only(raw)).toBe(typed)
  })

  it.each([
    ['a user name, whatever it looks like', 'https://good.test@evil.test/x'],
    ['a user name and a full stop', 'go to https://good.test@evil.test.'],
    ['a password', 'https://sam:pw@a.test/'],
    ['another scheme', 'http://a.test/x'],
    ['one that only ends so', 'xhttps://a.test/x'],
    ['no host', 'https://'],
    ['only dots for a host', 'https://.../x'],
    ['a pattern', 'https://*.a.test/x'],
    ['a host that cannot be', 'https://a.test:99999/x'],
    ['the mark of a cut message on it', 'see https://a.test/lo\u2026'],
    ['the same inside it', 'https://a.test/\u2026/edit'],
    ['three dots on it', 'see https://a.test/lo...'],
    ['three dots and a bracket', '(https://a.test/lo...)'],
    ['a token that lost its end', 'see <https://a.test/lo'],
    ['one that lost its end in the label', 'see <https://a.test/x|the d'],
    ['one of another kind', 'see <mailto:sam@b.test|https://a.test/x'],
    ['an address in such a label', 'see <https://a.test/x|https://b.test/y']
  ])('is no link with %s', (_name, raw) => {
    expect(slackParts(raw)).toEqual([text(raw)])
  })

  it.each([
    ['code in a line', '`curl https://a.test/x`'],
    ['code in a block', '```\ncurl https://a.test/x\n```'],
    ['a refused address', '<http://a.test|https://b.test/y>'],
    ['a date', '<!date^1700000000^{date}|https://b.test/y>'],
    ['a tag that is none of Slack\u2019s', '<see https://b.test/y>']
  ])('and none in %s', (_name, raw) => {
    expect(links(raw)).toEqual([])
  })

  it('a label that is an address is one link, not two', () => {
    expect(links('<https://a.test/x|https://b.test/y>')).toEqual([['https://b.test/y', 'https://a.test/x']])
  })

  it('what is read of a text stays as it was typed: titles and the inbox compare it', () => {
    const pieces = ['https://a.test/x', 'https://', '&amp;', '&lt;', '&gt;', '.', '...', '\u2026', '(', ')', ' ', '\n', '"', '|', '@b.test', 'ab', "'", '{', '}', '\u00B9', '\u00AD', '>', ';', '*', '\u2014', '\u{1F389}', '\uFE0F', ',', '](', '[', '\u0939\u093F']
    for (let seed = 1; seed <= 2000; seed++) {
      const random = seeded(seed)
      const raw = Array.from({ length: 1 + Math.floor(random() * 9) }, () => pieces[Math.floor(random() * pieces.length)]).join('')
      const typed = raw.replace(/&(amp|lt|gt);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>' })[e]!)
      expect(slackParts(raw).map((p) => p.text).join(''), JSON.stringify(raw)).toBe(typed)
    }
  })

  it('a long run of closing brackets costs no time', () => {
    expect(cpuMs(() => slackParts(`https://a.test/${')'.repeat(200_000)}`))).toBeLessThan(1000)
  })

  it('slackMessage adds nothing to it, however it is spelled', () => {
    for (const raw of ['https://A.test', 'https://a.test/\u00FC b', 'https://\u0430.test/x']) expect(slackMessage(slackTicket([asks('Jane Doe', raw)]))).toBe(raw)
  })
})

describe('linkText, the words of a link to click', () => {
  const words = (raw: string): string => {
    const [part] = slackBody(raw)
    if (part?.kind !== 'link') throw new Error(`no link: ${raw}`)
    return linkText(part)
  }

  it.each([
    ['its label', '<https://a.test/x|the doc>', 'the doc'],
    ['a number or a sentence is no address', '<https://a.test/x|v1.2 of it. See 3.5 at 10:30>', 'v1.2 of it. See 3.5 at 10:30'],
    ['the address itself, without a label', '<https://a.test/x?y=1>', 'https://a.test/x?y=1'],
    ['and typed by itself', 'https://a.test/x', 'https://a.test/x'],
    ['a label that only repeats it', '<https://a.test/x|a.test/x>', 'a.test/x'],
    ['and with a slash more', '<https://a.test|https://a.test/>', 'https://a.test/'],
    ['the same in capitals', '<https://a.test/x|A.Test/x>', 'A.Test/x'],
    ['the same with its letters escaped', '<https://a.test/stra%C3%9Fe|a.test/stra\u00DFe>', 'a.test/stra\u00DFe'],
    ['and the other way round', '<https://a.test/stra\u00DFe>', 'https://a.test/stra\u00DFe'],
    ['the same with the port that goes without saying', '<https://a.test/x|a.test:443/x>', 'a.test:443/x'],
    // Another address: the real host beside it, and the whole of it in the tooltip.
    ['another address', '<https://evil.test/login|https://good.test/login>', 'https://good.test/login (evil.test)'],
    ['another host without a scheme', '<https://evil.test/a/b|good.test>', 'good.test (evil.test)'],
    ['its port too', '<https://evil.test:8443/|good.test>', 'good.test (evil.test:8443)'],
    ['one inside other words', '<https://evil.test/|sign in at good.test now>', 'sign in at good.test now (evil.test)'],
    ['another path of the same host', '<https://a.test/pay|a.test/read>', 'a.test/read (a.test)'],
    ['a user name in the label', '<https://evil.test/|https://good.test@evil.test/>', 'https://good.test@evil.test/ (evil.test)'],
    ['a file', '<https://a.test/f/1|Q3 report.pdf>', 'Q3 report.pdf (a.test)'],
    ['a host by its number', '<https://evil.test/|203.0.113.1/admin>', '203.0.113.1/admin (evil.test)'],
    ['a host without a dot', '<https://evil.test/|localhost:8080/admin>', 'localhost:8080/admin (evil.test)'],
    ['and without a port', '<https://evil.test/|localhost/admin>', 'localhost/admin (evil.test)'],
    // Letters that look the same, and characters that show nothing.
    ['letters of another alphabet in the host', '<https://\u0430.test/x>', 'https://\u0430.test/x (xn--80a.test)'],
    ['also typed by itself', 'https://\u0430.test/x', 'https://\u0430.test/x (xn--80a.test)'],
    ['a soft hyphen before the dot', '<https://evil.test/login|good\u00AD.test/login>', 'good\u00AD.test/login (evil.test)'],
    ['and after it', '<https://evil.test/login|good.\u00ADtest/login>', 'good.\u00ADtest/login (evil.test)'],
    ['a selector after it', '<https://evil.test/login|good.\uFE0Ftest>', 'good.\uFE0Ftest (evil.test)'],
    ...['\u2006', '\u2008', '\u2009', '\u200A', '\u202F', '\u205F', '\u2800', '\uFFFC'].map((thin): [string, string, string] => ['a space too thin to see after it', `<https://evil.test/login|good.${thin}test>`, `good.${thin}test (evil.test)`]),
    ['but not the end of a sentence', '<https://a.test/x|Read it. Then call>', 'Read it. Then call'],
    ['a label without the www. of the host', '<https://www.a.test/x|a.test/x>', 'a.test/x'],
    ['and one with it', '<https://a.test/x|https://www.a.test/x/>', 'https://www.a.test/x/'],
    ['another host with it', '<https://www.evil.test/x|www.good.test/x>', 'www.good.test/x (www.evil.test)'],
    ['letters of another alphabet after it', '<https://\u0430.test/x|www.\u0430.test/x>', 'www.\u0430.test/x (xn--80a.test)'],
    ['a blank in the host that is none', 'https://good.test\u3164.evil.test/', 'https://good.test\u3164.evil.test/ (good.test.evil.test)'],
    ['a label with nothing to be seen', '<https://a.test/x|\u00AD>', 'https://a.test/x']
  ])('%s', (_name, raw, shown) => {
    expect(words(raw)).toBe(shown)
  })
})

describe('linkText: a dot that only looks like one', () => {
  it.each(['\u00B7', '\u2024', '\u2027', '\u2219', '\u22C5', '\u3002', '\u30FB', '\uA4F8', '\uFF0E', '\uFF61', '\u0701', '\u06D4'])('%j counts as one', (dot) => {
    const [part] = slackBody(`<https://evil.test/x|good${dot}test/login>`)
    expect(part?.kind === 'link' && linkText(part)).toBe(`good${dot}test/login (evil.test)`)
  })
})

describe('a text that was cut when it was saved', () => {
  const report = (text: string) => ({ channel: '#payments', author: 'Jane Doe', permalink: '', threadTs: '', text })

  it('as the text of a ticket: it says so, and an address at its end is no link', () => {
    const long = `${'word '.repeat(795)}https://a.test/a-long-address/that-goes-on`
    const { ticket } = applyInboxItem([], report(long), SENT)
    expect(ticket.description).toHaveLength(4000)
    const [{ raw } = { raw: '' }] = slackTexts(ticket)
    expect(raw.endsWith('\u2026')).toBe(true)
    expect(slackBody(raw).filter((p) => p.kind === 'link')).toEqual([])
  })

  it('one that says so already gets no second mark', () => {
    for (const text of [`${'word '.repeat(399)}and\u2026`, `${'x'.repeat(1999)}\u2026`]) expect(savedText(asks('Jane Doe', text))).toBe(text)
    expect(slackTexts(textTicket([['Jane Doe', `${'x'.repeat(3999)}\u2026`]]))[0]?.raw).toBe(`${'x'.repeat(3999)}\u2026`)
  })

  it('as a message: the same', () => {
    const t = slackTicket([asks('Jane Doe', `${'word '.repeat(395)}https://a.test/a-long-address/that-goes-on`.slice(0, 2000))])
    expect(slackMessage(t)).toMatch(/https:\/\/a\.test\/a-long[^ ]*\u2026$/)
    expect(slackBody(savedText(t.slack!.messages![0]!)).filter((p) => p.kind === 'link')).toEqual([])
  })
})

describe('the words around a preview', () => {
  const source = (t: Ticket): string => slackSource(slackPreview(t)!)

  it('who and where', () => {
    expect(source(slackTicket([asks('Jane Doe', 'hi')]))).toBe('Jane Doe in #payments')
    expect(source(directTicket([asks('Jane Doe', 'hi')]))).toBe('Direct message from Jane Doe')
    expect(source(oldSlackTicket())).toBe('Message in #payments')
  })

  it('after my own message a direct message still says whose it is, if the conversation has a name', () => {
    const answered = [asks('Jane Doe', 'hi'), mine('hello', SENT + MINUTE)]
    expect(source(directTicket(answered))).toBe('Direct message with Jane Doe')
    expect(source(slackTicket(answered))).toBe('Message in #payments')
  })

  it('and also when its label is only an id or "DM": it is of whoever wrote last, else of the author saved with the ticket', () => {
    const [ann, jane, me] = [asks('Ann Poe', 'hey'), asks('Jane Doe', 'hi', SENT + MINUTE), mine('hello', SENT + 2 * MINUTE)]
    for (const channel of ['D0123ABCD', 'DM', '']) expect(source(directTicket([ann, jane, me], { channel }))).toBe('Direct message with Jane Doe')
    // Nobody is named in the messages.
    expect(source(directTicket([asks('', 'hi'), me], { channel: 'DM', author: 'Lena Orr' }))).toBe('Direct message with Lena Orr')
    expect(source(directTicket([asks('U0123ABCD', 'hi'), me], { channel: 'DM', author: '' }))).toBe('Direct message')
    // Never my own name, nor that of someone called "You", which would pass for me.
    expect(source(directTicket([asks('', 'hi'), me], { channel: 'DM', author: 'Sam Roe' }))).toBe('Direct message')
    expect(source(directTicket([asks('You', 'hi'), me], { channel: 'DM', author: 'You' }))).toBe('Direct message')
    // A label with a name says it better.
    expect(source(directTicket([ann, me], { channel: 'Jane Doe' }))).toBe('Direct message with Jane Doe')
  })

  it('what stands where a title does: who and what for Slack, the title of any other', () => {
    expect(ticketLabel(slackTicket([asks('Jane Doe', '> can you\n> look?')]))).toBe('Jane Doe: can you look?')
    expect(ticketLabel(slackTicket([asks('Jane Doe', 'hi'), mine('hello', SENT + MINUTE)]))).toBe('Jane Doe: hi')
    expect(ticketLabel(oldSlackTicket())).toBe('can you check why the refunds fail? It began after the last release.')
    expect(ticketLabel({ ...oldSlackTicket(), source: 'jira', title: '@you in the title' })).toBe('@you in the title')
  })
})

describe('slackAbout, what a ticket is about', () => {
  const unmarked = (author: string, text: string, at: number): SlackMessage => ({ ...asks(author, text, at), mentionsMe: undefined })

  it('is the latest open ask, as in the row', () => {
    const t = slackTicket([asks('Jane Doe', 'first'), asks('Ann Poe', 'second', SENT + MINUTE), unmarked('Bob Loe', 'by the way', SENT + 2 * MINUTE)])
    expect(slackAbout(t)).toEqual(slackPreview(t))
    expect(slackAbout(t)).toMatchObject({ author: 'Ann Poe', text: 'second' })
    expect(slackAbout({ ...t, source: 'jira' })).toBeUndefined()
  })

  it.each<[string, Ticket]>([
    ['in a channel', slackTicket([asks('Jane Doe', 'can you look?'), mine('on it', SENT + MINUTE)])],
    ['in a direct message', directTicket([asks('Jane Doe', 'can you look?'), mine('on it', SENT + MINUTE)])],
    ['and when someone wrote after that', slackTicket([asks('Jane Doe', 'can you look?'), mine('on it', SENT + MINUTE), unmarked('Bob Loe', 'thanks', SENT + 2 * MINUTE)])],
    ['when the linked message has no mark', slackTicket([unmarked('Jane Doe', 'can you look?', SENT), mine('on it', SENT + MINUTE)])]
  ])('none open: the latest ask, though it is answered, %s', (_name, t) => {
    expect(isWaiting(t)).toBe(false)
    expect(slackAbout(t)).toMatchObject({ author: 'Jane Doe', text: 'can you look?', at: SENT })
  })

  it('never a message of mine, when nothing else is there', () => {
    const t = slackTicket([mine('morning', SENT)], { author: 'Jane Doe' }, { description: 'can you look?' })
    expect(slackAbout(t)).toMatchObject({ author: 'Jane Doe', text: 'can you look?' })
  })

  it('a ticket from before: the description, as in the row', () => {
    expect(slackAbout(oldSlackTicket())).toEqual(slackPreview(oldSlackTicket()))
  })
})

describe('texts without a time', () => {
  const LONG = 'the export job has failed on each of the last four nights, and nobody has looked at the log of any of them so far'

  it.each([
    ['of two people: the newest, and who wrote that', [['Jane Doe', 'can you look?'], ['Bob Loe', 'the export job']], 'Bob Loe', 'the export job'],
    ['one that the title cuts', [['Jane Doe', 'can you look?'], ['Bob Loe', LONG]], 'Bob Loe', LONG],
    ['one with empty lines and markup in it', [['Jane Doe', 'hi'], ['Bob Loe', '<@U1|sam> see\n\n<https://a.test/x|the doc>\n\n&gt; now']], 'Bob Loe', '@sam see the doc now'],
    ['two that begin alike', [['Jane Doe', `${LONG} (Jane)`], ['Bob Loe', `${LONG} (Bob)`]], 'Bob Loe', `${LONG} (Bob)`],
    ['a name and a text with a colon', [['Jane Doe', 'hi'], ['Bob: Loe', 'note: it fails']], 'Bob: Loe', 'note: it fails'],
    ['only one', [['Jane Doe', 'note:\n\ncan you look?']], 'Jane Doe', 'note: can you look?']
  ] as Array<[string, Array<[string, string]>, string, string]>)('%s', (_name, texts, author, text) => {
    const t = textTicket(texts)
    expect(slackPreview(t)).toMatchObject({ author, text, at: SENT })
    expect(slackAbout(t)).toEqual(slackPreview(t))
  })

  it('a text that nobody signed names nobody', () => {
    expect(slackPreview(textTicket([['Jane Doe', 'hi'], ['', 'note: it fails']]))).toEqual({ where: '#payments', direct: false, text: 'note: it fails', at: SENT })
  })

  it('the first one answered, then a new one: the new one', () => {
    const t = textTicket([['Jane Doe', 'can you look?'], ['Bob Loe', 'and the export job?']], { messages: [mine('done', SENT - MINUTE)] })
    expect(isWaiting(t)).toBe(true)
    for (const p of [slackPreview(t), slackAbout(t)]) expect(p).toMatchObject({ author: 'Bob Loe', text: 'and the export job?' })
    expect(slackMessage(t)).toBe('and the export job?')
  })

  it('all of them answered: the row shows my answer, and the ticket is still about the newest', () => {
    const t = textTicket([['Jane Doe', 'can you look?'], ['Bob Loe', 'and the export job?']], { messages: [mine('done', SENT + MINUTE)] })
    expect(isWaiting(t)).toBe(false)
    expect(slackPreview(t)?.text).toBe('You: done')
    expect(slackAbout(t)).toMatchObject({ author: 'Bob Loe', text: 'and the export job?' })
  })

  it.each([
    ['the title is of none of them', 'something else'],
    ['the title ends in the name', `${'Bob '.repeat(30).slice(0, 100)}...`],
    ['too little of the text is in the title', `${'B'.repeat(95)}: and...`]
  ])('not certain, as %s: nobody is named, and nothing of it is hidden once it is open', (_name, title) => {
    const t = textTicket([['Jane Doe', 'can you look?'], ['Bob Loe', 'and the export job?']], {}, { title })
    expect(slackPreview(t)).toEqual({ where: '#payments', direct: false, text: 'and the export job?', at: SENT })
    expect(slackMessage(t)).toBe('can you look?\n\nand the export job?')
  })

  it('one that a ticket from before had: its title does not name anyone, but its author is saved', () => {
    const t = textTicket([['Jane Doe', 'can you look?\n\nIt fails.']], {}, { title: '@you in #payments: can you look? It fails.' })
    expect(slackPreview(t)).toMatchObject({ author: 'Jane Doe', text: 'can you look? It fails.' })
  })

  it('is read from what the inbox saves', () => {
    const report = (author: string, text: string) => ({ channel: '#payments', author, permalink: '', threadTs: '', text })
    const first = applyInboxItem([], report('Jane Doe', 'can you look?'), SENT).ticket
    const both = applyInboxItem([first], report('Bob Loe', `${LONG}\n\nCan you?`), SENT + MINUTE).ticket
    expect(both.id).toBe(first.id)
    expect(slackPreview(first)).toMatchObject({ author: 'Jane Doe', text: 'can you look?' })
    expect(slackPreview(both)).toMatchObject({ author: 'Bob Loe', text: `${LONG} Can you?`, at: SENT + MINUTE })
    // A picture has no text, and then the title is only the name.
    expect(slackPreview(applyInboxItem([], report('Jane Doe', ''), SENT).ticket)).toMatchObject({ author: 'Jane Doe', text: '(no text)' })
  })
})
