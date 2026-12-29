import { describe, expect, it } from 'vitest'
import { withGroups } from '@shared/slackGroups'
import type { SlackMessage, Ticket } from '@shared/ticket'
import type { InboxItemInput } from '../../src/main/server/mcpTools'
import { isForNobody, withMentions } from '../../src/main/watcher/mentions'

const IDS = { users: ['U0123ABCD'], groups: ['S0123ABCD'] }
const A = '1700000100.000100'
const B = '1700000200.000100'
const said = (text: string, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: A, author: 'Jane', text, ...over })
const item = (over: Partial<InboxItemInput> = {}): InboxItemInput => ({
  channel: '#x',
  author: 'Jane',
  permalink: `https://x.slack.com/archives/C0123ABCD/p${B.replace('.', '')}`,
  threadTs: '',
  text: 'the linked one',
  ...over
})
const marks = (messages: SlackMessage[], over: Partial<InboxItemInput> = {}): Array<boolean | undefined> => withMentions(item({ messages, ...over }), IDS).messages!.map((m) => m.mentionsMe)

describe('withMentions: the app marks what holds the user, and does not ask the model', () => {
  it.each<[string, string, boolean | undefined]>([
    ['the user, as Slack writes a person', 'hey <@U0123ABCD|jane.doe> can you look?', true],
    ['the user without a name', '<@U0123ABCD>', true],
    ['another group as a search has it', '<@S0999WXYZ>', undefined],
    ['a group whose id only begins like it', '<@S0123ABCD2> and <!subteam^S0123ABCD2>', undefined],
    ['somebody else', '<@U0999WXYZ|joe> can you look?', undefined],
    ['another group', '<!subteam^S0999WXYZ>', undefined],
    ['an id that only begins like it', '<@U0123ABCDE|jane.d>', undefined],
    ['the bare id, which is no mention', 'U0123ABCD and S0123ABCD', undefined],
    ['the name of a group', '@oncall please', undefined]
  ])('%s', (_n, text, mark) => {
    expect(marks([said(text)])).toEqual([mark])
  })

  it.each<[string, string, Partial<SlackMessage>, Partial<SlackMessage>]>([
    ['as a thread has it', '<!subteam^S0123ABCD> please', {}, { groups: ['S0123ABCD'] }],
    ['with its name', '<!subteam^S0123ABCD|@oncall> please', {}, { groups: ['S0123ABCD'] }],
    ['as a search has it', '<@S0123ABCD> please', {}, { groups: ['S0123ABCD'] }],
    ['as a search has it, with a name', '<@S0123ABCD|oncall> please', {}, { groups: ['S0123ABCD'] }],
    ['beside the user', '<@S0123ABCD> and <@U0123ABCD>', {}, { groups: ['S0123ABCD'], mentionsMe: true }],
    ['which the model took for the user, as it is told to', '<!subteam^S0123ABCD> please', { mentionsMe: true }, { groups: ['S0123ABCD'] }]
  ])('a tag of a group of the user is a mark of its own: %s', (_n, text, over, expected) => {
    expect(withMentions(item({ messages: [said(text, over)] }), IDS).messages).toEqual([{ ...said(text), ...expected }])
  })
  it('while nobody knows who the user is, a mark of the model beside a group and somebody stays', () => {
    const of = (text: string): SlackMessage => withMentions(item({ messages: [said(text, { mentionsMe: true })] }), { users: [], groups: IDS.groups }).messages![0]!
    expect(of('<@S0123ABCD> and <@U0999WXYZ>').mentionsMe).toBe(true)
    expect(of('<@S0123ABCD> please')).not.toHaveProperty('mentionsMe')
  })

  it('a mark of the model stays: it may have worded the mention anew', () => {
    expect(marks([said('@jane.doe look', { mentionsMe: true }), said('x', { ts: B, mentionsMe: false })])).toEqual([true, false])
    expect(marks([said('<@U0123ABCD> look', { mentionsMe: false })])).toEqual([true])
  })

  it('never marks what the user wrote', () => {
    expect(marks([said('as <@U0123ABCD|me> said', { mine: true })])).toEqual([undefined])
  })

  it('the linked message is also looked at in the text of the report, which is kept longer', () => {
    const long = `${'x'.repeat(2500)} <@U0123ABCD|jane.doe>`
    expect(marks([said('first'), said('x'.repeat(2000), { ts: B })], { text: long })).toEqual([undefined, true])
  })

  describe('the linked message when the report does not have it among its messages', () => {
    const LINKED = { ts: B, author: 'Jane', text: 'look <@U0123ABCD|jane.doe>', mentionsMe: true }
    it('is added with its mark, in its place, when it mentions the user', () => {
      const later = said('and?', { ts: '1700000300.000100' })
      const marked = withMentions(item({ text: LINKED.text, messages: [said('first'), later] }), IDS)
      expect(marked.messages).toEqual([said('first'), LINKED, later])
      expect(isForNobody(marked, IDS)).toBe(false)
    })
    it.each<[string, Partial<InboxItemInput>]>([
      ['it does not mention the user', { text: 'x', messages: [said('first')] }],
      ['there is no usable link', { text: LINKED.text, permalink: 'https://x.slack.com/p1', messages: [said('first')] }],
      ['its author wrote one that is mine', { author: 'Sam Roe', text: LINKED.text, messages: [said('on it', { author: 'Sam Roe', mine: true })] }],
      ['the same, spelled in another way', { author: ' sam roe', text: LINKED.text, messages: [said('on it', { author: 'Sam Roe', mine: true })] }]
    ])('is not when %s', (_n, over) => {
      expect(withMentions(item(over), IDS)).toEqual(item(over))
    })
    it('a name that is missing on both says nothing of who wrote it', () => {
      const marked = withMentions(item({ author: '', text: LINKED.text, messages: [said('on it', { author: '', mine: true })] }), IDS)
      expect(marked.messages?.at(-1)).toEqual({ ...LINKED, author: '' })
    })
  })

  describe('a report without messages gets none: the inbox would take its thread for one that was read', () => {
    it.each<[string, Partial<InboxItemInput>, boolean]>([
      ['it says that its text mentions the user', { text: 'look <@U0123ABCD|jane.doe>', messages: undefined }, true],
      ['the same with an empty list', { text: 'look <@U0123ABCD|jane.doe>', messages: [] }, true],
      ['or that it does not', { text: 'similar words', messages: undefined }, false]
    ])('%s', (_n, over, mentionsMe) => {
      expect(withMentions(item(over), IDS)).toEqual({ ...item(over), mentionsMe })
      // As long as no id is known only a mark of the model counts, and such a report has none. Its check never moves the window.
      expect(withMentions(item(over), { users: [], groups: [] })).toEqual({ ...item(over), mentionsMe: false })
    })
  })

  it('every id that a check searched for counts, and without any nothing is marked', () => {
    const two = { users: ['U0999WXYZ', 'U0123ABCD'], groups: [] }
    expect(withMentions(item({ messages: [said('<@U0123ABCD>'), said('<@U0999WXYZ|joe>')] }), two).messages!.map((m) => m.mentionsMe)).toEqual([true, true])
    const report = item({ messages: [said('<@U0123ABCD>')] })
    expect(withMentions(report, { users: [], groups: [] })).toEqual(report)
  })
})

describe('isForNobody: a channel thread in which nothing mentions the user', () => {
  const check = (over: Partial<InboxItemInput>): boolean => isForNobody(withMentions(item(over), IDS), IDS)
  it.each<[string, Partial<InboxItemInput>, boolean]>([
    ['no message mentions the user', { messages: [said('similar words'), said('on it', { mine: true })] }, true],
    ['one does', { messages: [said('<@U0123ABCD|jane.doe>'), said('x', { ts: B })] }, false],
    ['one tags a group of the user', { messages: [said('<!subteam^S0123ABCD> please'), said('x', { ts: B })] }, false],
    ['the model marked one', { messages: [said('x', { mentionsMe: true })] }, false],
    ['no messages, and the text mentions the user', { text: 'ping <!subteam^S0123ABCD>' }, false],
    ['no messages, and the text does not', { text: 'similar words' }, true],
    ['only the user\'s own message has the id', { messages: [said('<@U0123ABCD>', { mine: true })] }, true],
    ['a direct message, where everything is for the user', { permalink: 'https://x.slack.com/archives/D0123ABCD/p1700000200000100' }, false],
    ['a group conversation counts as a channel', { permalink: 'https://x.slack.com/archives/G0123ABCD/p1700000200000100' }, true],
    ['without a link nobody knows where it is from', { permalink: '' }, false]
  ])('%s', (_n, over, isNobody) => {
    expect(check(over)).toBe(isNobody)
  })
})

describe('withGroups: the marks of a ticket after the user has said which groups are his', () => {
  const slack = { channel: '#x', author: 'Jane', permalink: item().permalink, threadTs: A, channelId: 'C0123ABCD' }
  const ticket = (messages: SlackMessage[]): Ticket => ({ id: 't', source: 'slack', key: 'SLACK-1', title: 'x', slack: { ...slack, messages }, linked: [{ ...slack, messages }], createdAt: 1, updatedAt: 1, done: false })
  it('puts them on, takes them off, and leaves a ticket without any as it is', () => {
    const plain = [said('<!subteam^S0123ABCD> please'), said('<@S0123ABCD> as I said', { ts: B, mine: true })]
    const on = withGroups(ticket(plain), ['S0123ABCD', 'S0999WXYZ'])
    expect([on.slack!.messages, on.linked![0]!.messages].map((all) => all!.map((m) => m.groups))).toEqual([[['S0123ABCD'], undefined], [['S0123ABCD'], undefined]])
    expect(withGroups(on, ['S0999WXYZ'])).toEqual(ticket(plain))
    const none = ticket([said('hello')])
    expect(withGroups(none, ['S0123ABCD'])).toBe(none)
  })
})
