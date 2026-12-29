import { describe, expect, it } from 'vitest'
import { asThread, attachedFor, homeOf, jiraKeysIn, sameWork, slackRefs, threadIdOf, threadKeys, threadWith, visibleTickets, type SlackReport } from '@shared/sameWork'
import { slackTsToMs } from '@shared/slackLink'
import { isWaiting, slackAbout, slackPlain, waitingLinked } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { seeded } from './random'
import { asks, directTicket, MINUTE, SENT, slackLink, slackTicket, tsAt } from './slackTickets'
import { cpuMs } from './cpuTime'

const ts = (n: number): string => `${1_700_000_000 + n}.000100`
const HOUR = 3600
const link = (channelId: string, n: number, thread?: number): string =>
  `https://x.slack.com/archives/${channelId}/p${ts(n).replace('.', '')}${thread === undefined ? '' : `?thread_ts=${ts(thread)}&cid=${channelId}`}`
const said = (n: number, text: string, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text, ...over })

const ref = (channelId: string, n: number, messages: SlackMessage[], over: Partial<SlackRef> = {}): SlackRef => ({
  channel: '#payments',
  author: 'Jane Doe',
  permalink: link(channelId, n),
  threadTs: ts(n),
  channelId,
  messages,
  ...over
})
const slack = (id: string, r: SlackRef, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'slack', key: id.toUpperCase(), title: id, slack: r, createdAt: 1, updatedAt: 1, done: false, ...over })
const jira = (key: string, over: Partial<Ticket> = {}): Ticket => ({ id: key, source: 'jira', key, title: `Title ${key}`, createdAt: 1, updatedAt: 1, done: false, ...over })
const report = (channelId: string, n: number, text: string, over: Partial<SlackReport> = {}): SlackReport => ({
  channel: '#x',
  author: 'Jane Doe',
  permalink: link(channelId, n),
  threadTs: ts(n),
  text,
  ...over
})

describe('jiraKeysIn', () => {
  it.each<[string, string[], string[]]>([
    ['a key in a sentence', ['please look at ABC-123, thanks'], ['ABC-123']],
    ['at the ends, in brackets and in Slack markup', ['ABC-1 (DEF-2) *GHI-3* _JKL-4_ `MNO-5`'], ['ABC-1', 'DEF-2', 'GHI-3', 'JKL-4', 'MNO-5']],
    ['a /browse/ link, also in lower case', ['see https://x.atlassian.net/browse/abc-123?focusedCommentId=1'], ['ABC-123']],
    ['the same key in the text and in the link, in two texts', ['<https://x.atlassian.net/browse/ABC-123|ABC-123>', 'ABC-123 again'], ['ABC-123']],
    ['a project key with a number and an underscore', ['A1_B-7'], ['A1_B-7']],
    ['what only looks like one is told apart by the tickets, not here', ['UTF-8 COVID-19 SLACK-3 TD-4'], ['UTF-8', 'COVID-19', 'SLACK-3', 'TD-4']],
    ['nothing in words, versions and longer codes', ['step-3 abc-123 XABC-1x ABC-0 ABC-12-34 fix/ABC-123-refunds A-1 éABC-1'], []],
    ['nothing in nothing', [], []]
  ])('%s', (_name, texts, keys) => expect(jiraKeysIn(texts)).toEqual(keys))

  it('is quick on a long hostile text', () => {
    const texts = ['A'.repeat(200_000), 'A_'.repeat(100_000), 'AB-'.repeat(70_000), '/browse/'.repeat(30_000), 'AB-1'.repeat(50_000)]
    expect(cpuMs(() => texts.map((text) => jiraKeysIn([text])))).toBeLessThan(1000)
  })
})

describe('homeOf: where a merged ticket went', () => {
  const plain = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'slack', key: id, title: id, createdAt: 1, updatedAt: 1, done: false, ...over })
  const home = (list: Ticket[], id: string): string | undefined => homeOf(new Map(list.map((t) => [t.id, t])), id)?.id
  const shown = (list: Ticket[]): string[] => visibleTickets(list).map((t) => t.id)

  it('follows a chain to its end', () => {
    const list = [plain('a', { mergedInto: 'b' }), plain('b', { mergedInto: 'c' }), plain('c')]
    expect(['a', 'b', 'c'].map((id) => home(list, id))).toEqual(['c', 'c', 'c'])
    expect(shown(list)).toEqual(['c'])
  })

  it('a ticket whose target is gone is a normal ticket', () => {
    const list = [plain('a', { mergedInto: 'b' }), plain('b', { mergedInto: 'gone' })]
    expect(['a', 'b'].map((id) => home(list, id))).toEqual(['b', 'b'])
    expect(shown(list)).toEqual(['b'])
    expect(home(list, 'gone')).toBeUndefined()
  })

  it('a loop ends, and nothing in it is hidden', () => {
    const list = [plain('a', { mergedInto: 'b' }), plain('b', { mergedInto: 'a' }), plain('x', { mergedInto: 'a' }), plain('self', { mergedInto: 'self' })]
    expect(shown(list)).toEqual(['a', 'b', 'self'])
    expect(home(list, 'x')).toBe('a')
  })

  it('nor in a loop of three, where each has the thread of the one before', () => {
    const [one, two, three] = ['C0123ABCD', 'C0999WXYZ', 'C0777LMNO'].map((channel) => ref(channel, 1, [said(1, 'can you?')]))
    const list = [slack('a', one!, { mergedInto: 'b', linked: [three!] }), slack('b', two!, { mergedInto: 'c', linked: [one!] }), slack('c', three!, { mergedInto: 'a', linked: [two!] })]
    expect(shown(list)).toEqual(['a', 'b', 'c'])
    // One that only leads into the loop is hidden where it has its thread.
    expect(shown([...list, slack('x', two!, { mergedInto: 'b' })])).toEqual(['a', 'b', 'c'])
  })

  it('whatever damaged files say: every thread is shown somewhere, at least as new, and a list is never empty', () => {
    const channels = ['C0123ABCD', 'C0999WXYZ', 'C0777LMNO', 'D0123ABCD']
    let hidden = 0
    let loops = 0
    for (let seed = 1; seed <= 20_000; seed++) {
      const random = seeded(seed)
      const some = (n: number): number => Math.floor(random() * n)
      // In a thread, or in a conversation, the messages from the first one up to some later one.
      const thread = (): SlackRef => ref(channels[some(4)]!, 1, Array.from({ length: 1 + some(3) }, (_, i) => said(i + 1, 'x')))
      const count = 1 + some(7)
      const list = Array.from({ length: count }, (_, i) =>
        slack(`t${i}`, thread(), {
          // Of one that is not there, too, and of itself.
          ...(random() < 0.8 && { mergedInto: `t${some(count + 1)}` }),
          ...(random() < 0.6 && { linked: Array.from({ length: 1 + some(3) }, thread) }),
          ...(random() < 0.1 && { sessionId: 's' })
        })
      )
      const visible = visibleTickets(list)
      const newest = (r: SlackRef): string => r.messages!.at(-1)!.ts
      const has = (t: Ticket, r: SlackRef): boolean => slackRefs(t).some((x) => x.channelId === r.channelId && (r.channelId!.startsWith('D') || newest(x) >= newest(r)))
      expect([seed, visible.length > 0]).toEqual([seed, true])
      expect([seed, list.filter((t) => !visible.some((v) => has(v, t.slack!))).map((t) => t.id)]).toEqual([seed, []])
      // The way from any ticket leads to one that is shown.
      expect([seed, list.filter((t) => !visible.some((v) => v.id === home(list, t.id))).map((t) => t.id)]).toEqual([seed, []])
      hidden += list.length - visible.length
      const follow = (id: string, steps: number): string | undefined => (steps === 0 ? id : follow(list.find((t) => t.id === id)?.mergedInto ?? '', steps - 1))
      if (list.some((t) => follow(t.id, 3) === t.id && t.mergedInto !== t.id)) loops++
    }
    // It would also find nothing without hidden tickets and loops.
    expect([hidden > 5000, loops > 500]).toEqual([true, true])
  })

  it.each([
    ['a session', { sessionId: 's' }],
    ['a worktree', { worktreePath: '/w' }],
    ['a branch', { branch: 'b' }]
  ])('a ticket with %s is always shown', (_name, over) => {
    expect(shown([plain('a', { mergedInto: 'b', ...over }), plain('b')])).toEqual(['a', 'b'])
  })

  it('the way ends at a ticket that is shown, also when that one went into another one once', () => {
    const r = ref('C0123ABCD', 1, [said(1, 'the export fails'), said(2, 'and now?')])
    // ABC-1 has lost the thread, so its ticket is shown again. The older double of it stays hidden in that one.
    const own = slack('slack-1', r, { mergedInto: 'ABC-1' })
    const double = slack('slack-2', { ...r, messages: [said(2, 'and now?')] }, { mergedInto: 'slack-1' })
    const list = [jira('ABC-1'), own, double]
    expect(shown(list)).toEqual(['ABC-1', 'slack-1'])
    expect(home(list, 'slack-2')).toBe('slack-1')
    expect(shown([jira('ABC-1', { linked: [r] }), own, double])).toEqual(['ABC-1'])
  })

  it('a ticket that knows something newer of its thread than the other one is shown: that one may have an older copy', () => {
    const messages = [said(1, 'the export fails'), said(2, 'yes', { mine: true }), said(3, 'and now?', { mentionsMe: true })]
    const own = slack('slack-1', ref('C0123ABCD', 1, messages), { mergedInto: 'ABC-1' })
    const host = (n: number, over: Partial<SlackRef> = {}): Ticket => jira('ABC-1', { linked: [ref('C0123ABCD', 1, messages.slice(0, n), over)] })
    expect(shown([host(2), own])).toEqual(['ABC-1', 'slack-1'])
    expect(shown([host(3), own])).toEqual(['ABC-1'])
    // One that was left out, as there were too many, is known as well.
    expect(shown([host(2, { leftOut: [ts(3)] }), own])).toEqual(['ABC-1'])
    // A conversation of direct messages goes on in the other one, and a thread of it may have left that again.
    const talk = (id: string, n: number, over: Partial<Ticket> = {}): Ticket => slack(id, ref('D0123ABCD', n, [said(n, 'hi')]), over)
    expect(shown([talk('a', 1), talk('b', 5, { mergedInto: 'a' })])).toEqual(['a'])
  })

  it('a ticket is hidden only while the other one has its thread: an older build may have dropped `linked`', () => {
    const r = ref('C0123ABCD', 1, [said(1, 'please look at ABC-123')])
    const gone = slack('slack-1', r, { mergedInto: 'ABC-123' })
    expect(shown([jira('ABC-123', { linked: [r] }), gone])).toEqual(['ABC-123'])
    expect(shown([jira('ABC-123'), gone])).toEqual(['ABC-123', 'slack-1'])
  })
})

describe('waiting, with attached threads', () => {
  const asks = ref('C0123ABCD', 1, [said(1, 'can you?', { mentionsMe: true })])
  const answered = ref('C0999WXYZ', 1, [said(1, 'can you?', { mentionsMe: true }), said(2, 'done', { mine: true })])

  it('a ticket waits when its own thread or an attached one does', () => {
    expect([jira('A-1'), jira('A-1', { linked: [answered] }), jira('A-1', { linked: [answered, asks] })].map(isWaiting)).toEqual([false, false, true])
    expect(isWaiting(slack('s', answered, { linked: [asks] }))).toBe(true)
    expect(isWaiting(slack('s', answered))).toBe(false)
  })

  it('waitingLinked looks at the attached ones only, and says so for a ticket with a session too', () => {
    expect(waitingLinked(jira('A-1', { sessionId: 's', linked: [asks] }))).toBe(true)
    expect(waitingLinked(slack('s', asks, { linked: [answered] }))).toBe(false)
    expect(waitingLinked(jira('A-1'))).toBe(false)
  })

  it('marking the ticket done ends it', () => {
    expect([isWaiting, waitingLinked].map((f) => f(jira('A-1', { done: true, linked: [asks] })))).toEqual([false, false])
  })

  it('one that the user has finished with waits only for what came later', () => {
    const over = { ...asks, doneUpTo: ts(1), finished: true as const }
    expect(isWaiting(jira('A-1', { linked: [over] }))).toBe(false)
    expect(isWaiting(jira('A-1', { linked: [{ ...over, messages: [...asks.messages!, said(5, 'again?', { mentionsMe: true })] }] }))).toBe(true)
    // The mark alone, without up to where, says nothing.
    expect(isWaiting(jira('A-1', { linked: [{ ...over, doneUpTo: undefined }] }))).toBe(true)
  })

  it('slackRefs gives its own thread first, then the attached ones', () => {
    expect(slackRefs(slack('s', asks, { linked: [answered] }))).toEqual([asks, answered])
    expect(slackRefs(jira('A-1'))).toEqual([])
  })
})

describe('one of the threads of a ticket', () => {
  const [own, other] = [ref('C0123ABCD', 1, [said(1, 'own')]), ref('C0999WXYZ', 2, [said(2, 'other', { author: 'Sam Roe' })], { author: 'Sam Roe' })]

  it('attachedFor finds the attached thread that a report is about; its own is none', () => {
    const t = slack('s', own, { linked: [other] })
    expect(attachedFor(t, report('C0999WXYZ', 9, 'and now?', { permalink: link('C0999WXYZ', 9, 2) }))).toBe(other)
    expect(attachedFor(t, report('C0123ABCD', 1, 'own'))).toBeUndefined()
    expect(attachedFor(jira('ABC-1'), report('C0123ABCD', 1, 'own'))).toBeUndefined()
    expect(attachedFor(t, report('C0999WXYZ', 9, 'x', { permalink: '' }))).toBeUndefined()
  })

  it('threadWith finds the one that a notice is about: by its thread in a channel, and by the conversation in direct messages', () => {
    const inChannel = (n: number): SlackRef => slackTicket([asks('Jane Doe', `ask ${n}`, SENT + n * MINUTE)]).slack!
    const [own, first, second] = [inChannel(0), inChannel(1), inChannel(2)]
    const t = { ...slackTicket([], {}), slack: own, linked: [first, second] }
    for (const ref of [own, first, second]) expect(threadWith(t, threadIdOf(ref)!)).toBe(ref)
    expect(threadWith(t, { channelId: 'C0123ABCD', threadTs: tsAt(SENT + 9 * MINUTE) })).toBeUndefined()
    // The link of a conversation is that of its latest ask, so it changes with every message.
    const direct = directTicket([asks('Jane Doe', 'hi')])
    const later = threadIdOf({ ...direct.slack!, permalink: slackLink(SENT + 5 * MINUTE, 'D0123ABCD') })!
    expect(threadWith(direct, later)).toBe(direct.slack)
  })

  it('asThread is the ticket with that thread as its own, for who wrote and what: nothing of Jira is taken for a message', () => {
    const t = asThread(jira('ABC-1', { description: 'from Jira', linked: [other] }), other)
    expect(t).toMatchObject({ id: 'ABC-1', key: 'ABC-1' })
    expect(slackAbout(t)).toMatchObject({ author: 'Sam Roe', where: '#payments', text: 'other' })
    expect(t.description).toBeUndefined()
  })

  it('not even its title or its time, when a damaged file has the thread without its messages', () => {
    const damaged: SlackRef = { ...other, messages: undefined }
    const t = asThread(jira('ABC-1', { title: 'https://evil.test/x', sourceTime: { at: 5, kind: 'created' }, linked: [damaged] }), damaged)
    expect(slackAbout(t)).toMatchObject({ where: '#payments', text: '(no text)' })
    expect(t.sourceTime).toEqual({ at: slackTsToMs(other.threadTs), kind: 'sent' })
  })
})

describe('sameWork', () => {
  it('a key that a cut text ends in is none, also when the text says itself that it was cut', () => {
    const [long, short] = ['word '.repeat(390), 'could you look at ']
    const on = (text: string) => sameWork([jira('ABC-1')], report('C0123ABCD', 1, text))?.why
    expect(on(`${long}ABC-1\u2026`)).toBeUndefined()
    expect(on(`${long}ABC-1 and more\u2026`)).toBe('jira-key')
    // In a short one the author wrote it.
    expect(on(`${short}ABC-1\u2026`)).toBe('jira-key')
  })

  const known = slack('slack-1', ref('C0123ABCD', 1, [said(1, 'the export fails', { mentionsMe: true })]))

  it('a thread is found by its link, on its own ticket, on one it is attached to, and on one it was merged into', () => {
    const reply = report('C0123ABCD', 5, 'and now?', { permalink: link('C0123ABCD', 5, 1) })
    expect(sameWork([known], reply)).toEqual({ ticketId: 'slack-1', why: 'thread' })
    const host = jira('ABC-1', { linked: [known.slack!] })
    expect(sameWork([host], reply)).toEqual({ ticketId: 'ABC-1', why: 'thread' })
    expect(sameWork([host, { ...known, mergedInto: 'ABC-1' }], reply)).toEqual({ ticketId: 'ABC-1', why: 'thread' })
    expect(sameWork([known], report('C0123ABCD', 6, 'something else'))).toBeUndefined()
  })

  it('a direct message goes to the open ticket of its conversation that is not started', () => {
    const talk = (id: string, n: number, over: Partial<Ticket> = {}): Ticket => slack(id, ref('D0123ABCD', n, [said(n, 'hi')]), over)
    const next = report('D0123ABCD', 9, 'and ABC-1?')
    expect(sameWork([talk('a', 1), jira('ABC-1')], next)).toEqual({ ticketId: 'a', why: 'conversation' })
    expect(sameWork([talk('a', 1, { done: true }), talk('b', 2, { sessionId: 's' })], next)).toBeUndefined()
    expect(sameWork([talk('a', 1, { done: true })], report('D0123ABCD', 1, 'hi'))).toEqual({ ticketId: 'a', why: 'thread' })
    expect(sameWork([talk('a', 1)], report('D0999WXYZ', 9, 'hi'))).toBeUndefined()
  })

  it('a conversation of direct messages is about many things: a key or the same words elsewhere do not move it', () => {
    const text = 'can you look at ABC-1 before noon please?'
    const channel = slack('c', ref('C0123ABCD', 1, [said(1, text)]))
    expect(sameWork([jira('ABC-1'), channel], report('D0123ABCD', 5, text))).toBeUndefined()
  })

  describe('a Jira key', () => {
    const about = (text: string, over: Partial<SlackReport> = {}): SlackReport => report('C0123ABCD', 1, text, over)
    it('one that a Jira ticket has, open or done', () => {
      expect(sameWork([jira('ABC-1')], about('see ABC-1'))).toEqual({ ticketId: 'ABC-1', why: 'jira-key' })
      expect(sameWork([jira('ABC-1', { done: true })], about('see ABC-1'))).toEqual({ ticketId: 'ABC-1', why: 'jira-key' })
      expect(sameWork([jira('ABC-1')], about('see', { messages: [said(1, 'see'), said(2, 'https://x.atlassian.net/browse/ABC-1')] }))).toMatchObject({ why: 'jira-key' })
    })

    it('two known ones, or none, leave it on its own; a second one that is unknown does not', () => {
      const tickets = [jira('ABC-1'), jira('DEF-2')]
      expect(sameWork(tickets, about('ABC-1 or DEF-2'))).toBeUndefined()
      expect(sameWork(tickets, about('neither, in UTF-8'))).toBeUndefined()
      expect(sameWork(tickets, about('ABC-1 in UTF-8'))).toMatchObject({ ticketId: 'ABC-1' })
    })

    describe('a list of keys is about more than one thing, also when only one of them is yours', () => {
      const yours = [jira('ABC-12'), jira('OLD-1', { done: true })]
      it.each<[string, string, boolean]>([
        ['others of the same project', 'Ready for review: ABC-10, ABC-11, ABC-12 and PAY-7. Please take PAY-7', false],
        ['another one of a project that you know from a done ticket', 'ABC-12, and OLD-5 as well', false],
        ['another one in a link, of any project', 'ABC-12 or https://x.atlassian.net/browse/pay-7', false],
        ['the same one twice, in the text and in its link', '<https://x.atlassian.net/browse/ABC-12|ABC-12>, so ABC-12', true],
        ['what only looks like a key, as no project of yours is called so', 'ABC-12 in UTF-8, since COVID-19', true]
      ])('%s', (_name, text, isYours) => {
        expect(sameWork(yours, about(text))).toEqual(isYours ? { ticketId: 'ABC-12', why: 'jira-key' } : undefined)
      })

      it('a list that is in several messages counts as one', () => {
        expect(sameWork(yours, about('ABC-12?', { messages: [said(1, 'ABC-12?'), said(2, 'and ABC-13?')] }))).toBeUndefined()
      })
    })

    it('UTF-8, COVID-19, SLACK-3 and TD-4 count only when a Jira ticket has that key', () => {
      const text = about('UTF-8 COVID-19 SLACK-3 TD-4')
      const own: Ticket = { ...jira('TD-4'), source: 'manual' }
      expect(sameWork([own, slack('SLACK-3', ref('C0999WXYZ', 9, [said(9, 'x')]))], text)).toBeUndefined()
      expect(sameWork([jira('UTF-8')], text)).toEqual({ ticketId: 'UTF-8', why: 'jira-key' })
    })

    it('is not read from the end of a text that was cut', () => {
      const cut = `${'x'.repeat(1993)} ABC-12`
      expect(cut).toHaveLength(2000)
      expect(sameWork([jira('ABC-12')], about('see below', { messages: [said(1, cut)] }))).toBeUndefined()
    })
  })

  describe('the same message in two channels', () => {
    const text = 'can someone review the export job before the release goes out today?'
    const first = slack('first', ref('C0123ABCD', 0, [said(0, text, { mentionsMe: true })]))
    const again = (n: number, over: Partial<SlackReport> = {}): SlackReport => report('C0999WXYZ', n, text, over)

    it('by the same person within a day belongs to the first', () => {
      expect(sameWork([first], again(24 * HOUR - 1))).toEqual({ ticketId: 'first', why: 'cross-post' })
      expect(sameWork([jira('ABC-1', { linked: [first.slack!] })], again(HOUR))).toEqual({ ticketId: 'ABC-1', why: 'cross-post' })
      // One from version 1.1, which was not read yet, has its text as the description.
      expect(sameWork([{ ...first, slack: { ...first.slack!, messages: undefined }, description: text }], again(HOUR))).toMatchObject({ why: 'cross-post' })
    })

    it.each<[string, SlackReport]>([
      ['another person', again(HOUR, { author: 'Sam Roe' })],
      ['a day later', again(24 * HOUR)],
      ['another text', again(HOUR, { text: `${text} And the import.` })],
      ['the same channel', report('C0123ABCD', HOUR, text)],
      ['a reply in a thread', again(HOUR, { permalink: link('C0999WXYZ', HOUR, 5) })],
      ['my own message', again(HOUR, { messages: [said(HOUR, text, { mine: true })] })]
    ])('not from %s', (_name, item) => expect(sameWork([first], item)).toBeUndefined())

    it.each<[string, string, number, boolean]>([
      ['with a link, 19 characters', '<https://example.com/a/very/long/address|this PR> please, now', 19, false],
      ['with a link, 20 characters', '<https://example.com/a/very/long/address|this PR> please, now!', 20, true],
      ['with a bare address', 'see https://example.com/1', 25, true],
      ['without a link, 59 characters: the same short words can be two asks', 'x'.repeat(59), 59, false],
      ['without a link, 60 characters', 'x'.repeat(60), 60, true]
    ])('is long enough as people read it: %s', (_name, words, length, isSame) => {
      expect(slackPlain(words)).toHaveLength(length)
      expect(sameWork([slack('a', ref('C0123ABCD', 0, [said(0, words)]))], again(HOUR, { text: words }))?.why).toBe(isSame ? 'cross-post' : undefined)
    })

    it('a thread that names several keys does not come to a Jira ticket this way either', () => {
      const [a, b] = [jira('ABC-1', { linked: [first.slack!] }), jira('DEF-2')]
      const item = again(HOUR, { messages: [said(HOUR, text), said(HOUR + 1, 'ABC-1, or is it DEF-2?')] })
      expect(sameWork([a, b], item)).toBeUndefined()
      // Into a ticket from Slack it does: that is the same message, and its thread has a ticket of its own there.
      expect(sameWork([first, jira('ABC-1'), b], item)).toEqual({ ticketId: 'first', why: 'cross-post' })
    })

    it('two links behind the same words are two asks', () => {
      const pr = (n: number): string => `please review <https://example.com/pull/${n}|this PR> today`
      const one = slack('a', ref('C0123ABCD', 0, [said(0, pr(1))]))
      expect(sameWork([one], again(HOUR, { text: pr(2) }))).toBeUndefined()
      expect(sameWork([one], again(HOUR, { text: pr(1) }))).toMatchObject({ why: 'cross-post' })
    })

    it('not when the text was cut, as the rest may differ', () => {
      const long = 'x'.repeat(2000)
      expect(sameWork([slack('a', ref('C0123ABCD', 0, [said(0, long)]))], again(HOUR, { text: long }))).toBeUndefined()
    })
  })

  it('goes by thread, then conversation, then key, then the same words', () => {
    const text = 'please look at ABC-1 when you can, it has to go out before the release today'
    const own = slack('own', ref('C0999WXYZ', 5, [said(5, text)]))
    const copy = slack('copy', ref('C0123ABCD', 1, [said(1, text)]))
    const item = report('C0999WXYZ', 5, text)
    expect(sameWork([copy, jira('ABC-1'), own], item)?.why).toBe('thread')
    expect(sameWork([copy, jira('ABC-1')], item)?.why).toBe('jira-key')
    expect(sameWork([copy], item)?.why).toBe('cross-post')
  })

  it('texts without a link stay apart: neither found nor compared', () => {
    const text = 'can someone review the export job before the release goes out today?'
    const texts = slack('texts', { channel: '#x', author: 'Jane Doe', permalink: '', threadTs: ts(1), channelId: 'C0123ABCD', textAt: 5 }, { description: text })
    expect(sameWork([texts, jira('ABC-1')], report('C0999WXYZ', 1, text))).toBeUndefined()
    // So does one whose link is from the future, as version 1.1 saved it: its time cannot be believed.
    const future = slack('future', { channel: '#x', author: 'Jane Doe', permalink: 'https://x.slack.com/archives/C0123ABCD/p9999999999000100', threadTs: ts(1), channelId: 'C0123ABCD' }, { description: text })
    expect(sameWork([future], report('C0123ABCD', 1, text, { permalink: 'https://x.slack.com/archives/C0123ABCD/p9999999999000100' }))).toBeUndefined()
    // Not even in their own thread or conversation.
    expect(sameWork([texts], report('C0123ABCD', 1, text))).toBeUndefined()
    expect(sameWork([{ ...texts, slack: { ...texts.slack!, channelId: 'D0123ABCD' } }], report('D0123ABCD', 1, text))).toBeUndefined()
    expect(sameWork([jira('ABC-1')], report('C0999WXYZ', 1, 'see ABC-1', { permalink: '' }))).toBeUndefined()
  })
})

describe('the keys that the messages of a ticket name, for its Start window', () => {
  const jira: Ticket[] = [{ id: 'j1', source: 'jira', key: 'SHOP-1', title: 'x', createdAt: 1, updatedAt: 1, done: false }]
  const says = (ts: string, text: string): SlackMessage => ({ ts, author: 'Ann Poe', text })
  const thread = (...messages: SlackMessage[]): SlackRef => ({ permalink: '', channel: 'c', author: 'Ann Poe', channelId: 'C1', threadTs: '1.000001', messages })

  it('are those of the user’s Jira projects, the newest first, each once, at most three, also in a link', () => {
    const one = { slack: thread(says('1700000001.000000', 'SHOP-10 and shop-11? UTF-8, ABC-4'), says('1700000003.000000', '<https://x.atlassian.net/browse/shop-12|that one>')) }
    const other = { linked: [thread(says('1700000002.000000', 'as SHOP-10, then SHOP-13'))] }
    expect(threadKeys([one, other], jira)).toEqual(['SHOP-12', 'SHOP-10', 'SHOP-13'])
  })

  it('are none without a message, without Jira, or for a part of a longer word', () => {
    expect(threadKeys([{}], jira)).toEqual([])
    expect(threadKeys([{ slack: thread(says('1700000001.000000', 'SHOP-10')) }], [])).toEqual([])
    expect(threadKeys([{ slack: thread(says('1700000001.000000', 'X-SHOP-10 SHOP-10-x PAY-2')) }], jira)).toEqual([])
  })
})
