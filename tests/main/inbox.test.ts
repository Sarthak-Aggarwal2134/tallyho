import { describe, expect, it } from 'vitest'
import { visibleTickets } from '@shared/sameWork'
import { isWaiting, waitingLinked } from '@shared/slackThread'
import { TICKET_ID_PATTERN, type SlackMessage, type SlackRef, type Ticket } from '@shared/ticket'
import type { InboxItemInput, JiraSyncInput } from '../../src/main/server/mcpTools'
import { planMerges } from '../../src/main/store/mergeDuplicates'
import { applyInboxItem, applyJiraSync, DONE_IN_JIRA, mergeSynced, NOT_IN_JIRA_LIST } from '../../src/main/watcher/inbox'
import { belongsTo, hiddenAs, hiddenFor, splitOff, takeIn } from '../../src/main/watcher/joining'
import type { CheckedReport } from '../../src/main/watcher/mentions'
import { markDone } from '../../src/main/watcher/slackTicket'
import { seeded } from '../shared/random'

const item: InboxItemInput = {
  channel: 'payments',
  author: 'maya',
  permalink: 'https://example.slack.com/archives/C0/p1',
  threadTs: '1700000000.000100',
  text: 'can you check why refunds fail?'
}

const jira = (key: string, over: Partial<Ticket> = {}): Ticket => ({
  id: key,
  source: 'jira',
  key,
  title: `Title ${key}`,
  url: `https://example.atlassian.net/browse/${key}`,
  sourceStatus: 'In Progress',
  createdAt: 1,
  updatedAt: 1,
  done: false,
  ...over
})

const entry = (key: string, over: Partial<JiraSyncInput['tickets'][number]> = {}): JiraSyncInput['tickets'][number] => ({
  key,
  title: `Title ${key}`,
  status: 'In Progress',
  url: `https://example.atlassian.net/browse/${key}`,
  updated: '2026-12-21T10:00:00Z',
  ...over
})

describe('applyInboxItem', () => {
  it('creates one plan-mode Slack ticket per thread; the same thread again changes nothing', () => {
    const first = applyInboxItem([], item, 100)
    expect(first.change).toBe('new')
    expect(first.ticket).toMatchObject({
      source: 'slack',
      permissionMode: 'plan',
      key: 'SLACK-1',
      done: false,
      createdAt: 100,
      slack: { channel: 'payments', author: 'maya', permalink: item.permalink, threadTs: item.threadTs }
    })
    expect(first.ticket.title).toBe('maya: can you check why refunds fail?')
    expect(TICKET_ID_PATTERN.test(first.ticket.id)).toBe(true)

    const again = applyInboxItem([first.ticket], { ...item, text: 'Can you check why refunds fail' }, 200)
    expect(again.change).toBe('none')
    expect(again.ticket).toBe(first.ticket)
    // Nothing says when it was written, so another text is taken for a new ask of the same thread.
    expect(applyInboxItem([first.ticket], { ...item, text: 'edited' }, 200)).toMatchObject({ change: 'asked', ticket: { id: first.ticket.id } })
    const other = applyInboxItem([first.ticket], { ...item, threadTs: '2' }, 300)
    expect(other.change).toBe('new')
    expect(other.ticket.key).toBe('SLACK-2')
    expect(other.ticket.id).not.toBe(first.ticket.id)
  })

  // Claude writes `mine: false` in its reports; one that the app makes of Slack's own answer leaves it out.
  it.each([['Claude', 'the app'], ['the app', 'Claude']])('a ticket is not taken for changed when first %s and then %s made the report', (first) => {
    const report = (isTold: boolean): InboxItemInput => ({
      ...item,
      permalink: 'https://example.slack.com/archives/C0EXAMPLE1/p1700000060000100?thread_ts=1700000000.000100&cid=C0EXAMPLE1',
      text: '<@U0EXAMPLE1> can you look?',
      messages: [
        { ts: '1700000000.000100', author: 'Jane Doe', text: 'the shop is slow', ...(isTold && { mine: false, mentionsMe: false }) },
        { ts: '1700000060.000100', author: 'Bo Ek', text: '<@U0EXAMPLE1> can you look?', threadTs: '1700000000.000100', mentionsMe: true, ...(isTold && { mine: false }) }
      ]
    })
    const made = applyInboxItem([], report(first === 'Claude'), 1_700_000_100_000).ticket
    expect(made.slack?.messages).toHaveLength(2)
    const again = applyInboxItem([made], report(first !== 'Claude'), 1_700_000_200_000)
    expect(again.change).toBe('none')
    expect(again.ticket).toEqual(made)
  })

  it('never sets a repo, and drops a permalink that is not a web link', () => {
    const { ticket } = applyInboxItem([], { ...item, permalink: 'file:///etc/passwd' }, 1)
    expect(ticket).not.toHaveProperty('repoPath')
    expect(ticket).not.toHaveProperty('worktreePath')
    expect(ticket.url).toBeUndefined()
  })

  it('only keeps https links', () => {
    expect(applyInboxItem([], { ...item, permalink: 'http://example.com/x' }, 1).ticket.url).toBeUndefined()
    expect(applyInboxItem([], item, 1).ticket.url).toBe(item.permalink)
  })

  it('keeps the title to one short line', () => {
    const long = `line one\n\x1b[31m${'x'.repeat(300)}`
    const { ticket } = applyInboxItem([], { ...item, text: long }, 1)
    expect(ticket.title).not.toMatch(/[\n\x1b]/)
    expect(ticket.title.length).toBeLessThan(140)
  })
})

describe('applyInboxItem: Slack threads', () => {
  const NOW = Date.UTC(2023, 10, 16)
  /** The n-th message of an invented conversation, a second after the one before. */
  const ts = (n: number): string => `17000000${String(n).padStart(2, '0')}.000100`
  const at = (n: number): number => 1_700_000_000_000 + n * 1000
  const msg = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text: `message ${n}`, ...over })
  const link = (n: number, thread?: number, channel = 'C0123ABCD'): string =>
    `https://x.slack.com/archives/${channel}/p${ts(n).replace('.', '')}${thread === undefined ? '' : `?thread_ts=${ts(thread)}&cid=${channel}`}`
  /** A mention in a thread of a channel that began with message 0. */
  const mention = (n: number, over: Partial<InboxItemInput> = {}): InboxItemInput => ({
    channel: '#team-x',
    author: 'Jane Doe',
    permalink: link(n, 0),
    threadTs: ts(0),
    text: `message ${n}`,
    ...over
  })
  /** A direct message outside a thread. */
  const dm = (n: number, over: Partial<InboxItemInput> = {}): InboxItemInput =>
    mention(n, { channel: 'DM with Jane Doe', permalink: link(n, undefined, 'D0123ABCD'), threadTs: ts(n), ...over })
  /** A message as it is saved when a link says that it is a reply in the thread of message 0. */
  const linked = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => msg(n, { threadTs: ts(0), ...over })
  const mine = (n: number): Partial<InboxItemInput> => ({ author: 'me', messages: [msg(n, { author: 'me', mine: true })] })

  /** Reports one after another, each on what the one before left. */
  function inbox(...stored: Ticket[]) {
    let tickets = stored
    return {
      add(i: CheckedReport, now = NOW, isRunning?: (id: string) => boolean) {
        const r = applyInboxItem(tickets, i, now, isRunning)
        const saved = [...(r.change === 'none' ? [] : [r.ticket]), ...(r.also ?? [])]
        tickets = [...tickets.map((t) => saved.find((s) => s.id === t.id) ?? t), ...(r.change === 'new' ? [r.ticket] : [])]
        return r
      },
      edit: (id: string, over: Partial<Ticket>) => void (tickets = tickets.map((t) => (t.id === id ? { ...t, ...over } : t))),
      all: () => tickets,
      only(): Ticket {
        expect(tickets).toHaveLength(1)
        return tickets[0]!
      }
    }
  }
  const STARTED = { sessionId: '11111111-1111-4111-8111-111111111111', worktreePath: '/repos/a/wt', branch: 'b' }

  /** As version 1.1 saved it: no channel id, no messages, the model's own words, a title with markup. */
  const v11 = (n: number, permalink: string, over: Partial<Ticket> = {}): Ticket => ({
    id: `slack-old-${n}`,
    source: 'slack',
    key: `SLACK-${n}`,
    title: `@you in #DM with Jane Doe: message ${n}`,
    url: permalink,
    description: `message ${n}`,
    permissionMode: 'plan',
    slack: { channel: 'Jane Doe', author: 'Jane Doe', permalink, threadTs: 'odd' },
    createdAt: 5,
    updatedAt: 5,
    done: false,
    ...over
  })

  it('makes a ticket from the link and the messages, with the time of the ask', () => {
    const { ticket, change } = applyInboxItem([], mention(2, { messages: [msg(0), msg(1), msg(2, { mentionsMe: true })] }), NOW)
    expect(change).toBe('new')
    expect(ticket).toEqual({
      id: `slack-C0123ABCD-${ts(0)}`,
      source: 'slack',
      key: 'SLACK-1',
      title: 'Jane Doe: message 2',
      url: link(2, 0),
      description: 'message 2',
      permissionMode: 'plan',
      slack: { channel: '#team-x', author: 'Jane Doe', permalink: link(2, 0), channelId: 'C0123ABCD', threadTs: ts(0), messages: [msg(0), msg(1), linked(2, { mentionsMe: true })], readAt: NOW },
      sourceTime: { at: at(2), kind: 'sent' },
      createdAt: NOW,
      updatedAt: NOW,
      done: false
    })
  })

  describe('a report without messages is one message: nothing marks it but the text of the report', () => {
    it.each<[string, boolean | undefined]>([
      ['holds a mention', true],
      ['was looked at by nobody: then it was reported as a mention', undefined]
    ])('it asks when that %s, and its thread is still to be read', (_n, mentionsMe) => {
      const { ticket } = applyInboxItem([], { ...mention(2), ...(mentionsMe !== undefined && { mentionsMe }) }, NOW)
      expect(ticket.slack?.messages).toEqual([linked(2, { mentionsMe: true })])
      expect(ticket.slack?.readAt).toBeUndefined()
      expect(isWaiting(ticket)).toBe(true)
    })

    it('without a mention it does not ask in a thread that a ticket has, but it is saved', () => {
      const box = inbox()
      box.add(mention(2, { messages: [msg(2, { mentionsMe: true }), msg(3, { mine: true })] }))
      expect(box.add({ ...mention(5), mentionsMe: false }).change).toBe('updated')
      expect(isWaiting(box.only())).toBe(false)
      expect(box.only().slack?.messages?.at(-1)).toEqual(linked(5))
    })

    it('in a direct message it asks whatever it holds, and needs no mark', () => {
      const { ticket } = applyInboxItem([], { ...dm(2), mentionsMe: false }, NOW)
      expect(ticket.slack?.messages).toEqual([msg(2)])
      expect(isWaiting(ticket)).toBe(true)
    })

    it('one that is older than an answer asks nothing new', () => {
      const box = inbox()
      box.add(mention(2, { messages: [msg(2, { mentionsMe: true }), msg(5, { mine: true })] }))
      expect(box.add(mention(4)).change).toBe('updated')
      expect(isWaiting(box.only())).toBe(false)
    })
  })

  describe('a linked message that is missing among the messages, of someone who wrote one that is mine, is mine too', () => {
    const me = (n: number): SlackMessage => msg(n, { author: 'Sam Roe', mine: true })
    it.each<[string, InboxItemInput, InboxItemInput]>([
      ['in a direct message', dm(1), dm(4, { author: 'Sam Roe', text: 'done', messages: [msg(1), me(3)] })],
      ['in a channel', mention(1, { messages: [msg(1, { mentionsMe: true })] }), mention(4, { author: 'Sam Roe', text: 'done', messages: [me(3)] })]
    ])('%s: it asks nothing, and answers', (_n, first, report) => {
      const box = inbox()
      box.add(first)
      box.add(report)
      expect(box.only().slack?.messages?.at(-1)).toMatchObject({ ts: ts(4), text: 'done', mine: true })
      expect(isWaiting(box.only())).toBe(false)
      expect(box.add(report).change).toBe('none')
    })

    it('a name that is missing says nothing of it', () => {
      const report = dm(4, { author: '', messages: [msg(3, { author: '', mine: true })] })
      expect(isWaiting(applyInboxItem([], report, NOW).ticket)).toBe(true)
    })
  })

  describe('readAt: whether the thread was read, and not only one message of it', () => {
    it('is set when a report brings messages, not for a bare one or for a list with nothing usable', () => {
      const readAt = (over: Partial<InboxItemInput>) => applyInboxItem([], mention(2, over), NOW).ticket.slack?.readAt
      expect(readAt({ messages: [msg(2, { mentionsMe: true })] })).toBe(NOW)
      expect(readAt({})).toBeUndefined()
      expect(readAt({ messages: [] })).toBeUndefined()
      expect(readAt({ messages: [{ ...msg(2), ts: 'odd' }] })).toBeUndefined()
    })

    it('is set by the first full report, and moves only when a later one brings something', () => {
      const box = inbox()
      box.add(mention(2), NOW)
      const full = mention(2, { messages: [msg(2, { mentionsMe: true })] })
      expect(box.add(full, NOW + 1)).toMatchObject({ change: 'updated', ticket: { updatedAt: NOW, slack: { readAt: NOW + 1 } } })
      expect(box.add(full, NOW + 2).change).toBe('none')
      expect(box.only().slack?.readAt).toBe(NOW + 1)
      expect(box.add(mention(3), NOW + 3).ticket.slack?.readAt).toBe(NOW + 1)
      expect(box.add(mention(3, { messages: [msg(3, { mentionsMe: true }), msg(4)] }), NOW + 4).ticket.slack?.readAt).toBe(NOW + 4)
    })
  })

  describe('which ticket', () => {
    it('one thread is one ticket, however the model words the channel and the thread', () => {
      const box = inbox()
      box.add(mention(2))
      for (const over of [{ channel: 'team-x' }, { channel: 'C0123ABCD' }, { threadTs: ts(2) }, { threadTs: '' }, { channel: 'x', threadTs: 'y' }]) {
        expect(box.add(mention(2, over)).change).toBe('none')
      }
      expect(box.only().slack).toMatchObject({ channel: '#team-x', channelId: 'C0123ABCD', threadTs: ts(0) })
    })

    it('what is stored comes from the link, not from the words beside it', () => {
      const { ticket } = applyInboxItem([], mention(2, { channel: 'general', threadTs: ts(2) }), NOW)
      expect(ticket.slack).toMatchObject({ channelId: 'C0123ABCD', threadTs: ts(0) })
    })

    it('a ticket from version 1.1 is found by its link, and put right; its first full read is no new ask', () => {
      const old = v11(2, link(2, 0))
      const { ticket, change } = applyInboxItem([old], mention(2, { messages: [msg(0), msg(2, { mentionsMe: true })] }), NOW)
      expect(change).toBe('updated')
      expect(ticket).toMatchObject({ id: old.id, key: old.key, title: 'Jane Doe: message 2', createdAt: 5, updatedAt: 5, sourceTime: { at: at(2), kind: 'sent' } })
      expect(ticket.slack).toMatchObject({ channel: 'Jane Doe', channelId: 'C0123ABCD', threadTs: ts(0) })
      expect(ticket.slack?.messages).toHaveLength(2)
    })

    it('two threads of one channel are two tickets, and so are the same times in two channels', () => {
      const box = inbox()
      box.add(mention(2))
      box.add(mention(5, { permalink: link(5, 4) }))
      box.add(mention(2, { permalink: link(2, 0, 'C0999') }))
      expect(box.all().map((t) => t.key)).toEqual(['SLACK-1', 'SLACK-2', 'SLACK-3'])
    })

    it('a message outside a thread and the replies to it are one ticket', () => {
      const box = inbox()
      box.add(mention(0, { permalink: link(0) }))
      expect(box.add(mention(3)).change).toBe('asked')
      expect(box.only().slack?.messages?.map((m) => m.ts)).toEqual([ts(0), ts(3)])
    })

    it('of two old tickets for one thread, the open one gets the news', () => {
      const done = v11(1, link(1, 0), { done: true })
      const open = v11(2, link(2, 0))
      expect(applyInboxItem([done, open], mention(3), NOW).ticket.id).toBe(open.id)
      expect(applyInboxItem([open, done], mention(3), NOW).ticket.id).toBe(open.id)
    })

    it('the next key is one more than the highest in use, not a count', () => {
      const stored = [v11(1, link(1, 1)), v11(9, link(9, 9), { done: true })]
      expect(applyInboxItem(stored, mention(5), NOW).ticket.key).toBe('SLACK-10')
      expect(applyInboxItem([v11(1, link(1, 1), { key: 'odd' })], mention(5), NOW).ticket.key).toBe('SLACK-1')
    })

    it('an id that differs from another only in case is taken', () => {
      const id = `slack-C0123ABCD-${ts(0)}`
      const { ticket } = applyInboxItem([jira('ABC-1', { id: id.toLowerCase() }), jira('ABC-2', { id: `slack-${NOW}-2` })], mention(2), NOW)
      expect(ticket.id.toLowerCase()).not.toBe(id.toLowerCase())
      expect(ticket.id).not.toBe(`slack-${NOW}-2`)
      expect(TICKET_ID_PATTERN.test(ticket.id)).toBe(true)
    })
  })

  describe('without a usable link', () => {
    const plain = (over: Partial<InboxItemInput> = {}) => mention(2, { permalink: 'https://example.slack.com/p1', ...over })

    it('the channel, without its # and in any case, and the thread decide', () => {
      const box = inbox()
      expect(box.add(plain({ channel: '#Team-X' })).change).toBe('new')
      expect(box.add(plain({ channel: 'team-x' })).change).toBe('none')
      expect(box.add(plain({ channel: 'team-y' })).change).toBe('new')
      expect(box.add(plain({ threadTs: ts(1) })).change).toBe('new')
      expect(box.all()).toHaveLength(3)
      // A ticket that holds only a text is not the one of a message with a link.
      expect(box.add(mention(3, { channel: 'TEAM-X' })).change).toBe('new')
    })

    describe('and without messages: a text without a time', () => {
      const SAME = 'Can you review the plan?'
      const texts = (t: Ticket): unknown => [t.description, t.title, t.slack?.textAt, isWaiting(t)]

      it('is one ticket for its thread: a later text joins it and asks again, the same one changes nothing', () => {
        const box = inbox()
        expect(box.add(plain({ text: SAME }), NOW).change).toBe('new')
        expect(texts(box.only())).toEqual([SAME, `Jane Doe: ${SAME}`, NOW, true])
        const { change } = box.add(plain({ text: 'prod is down' }), NOW + 5)
        expect(change).toBe('asked')
        expect(texts(box.only())).toEqual([`${SAME}\n\nprod is down`, 'Jane Doe: prod is down', NOW + 5, true])
        for (const text of [SAME, 'prod is down']) expect(box.add(plain({ text }), NOW + 9).change).toBe('none')
      })

      it.each([
        ['case, spaces and punctuation at the ends', '  can you REVIEW   the plan ', true],
        ['its beginning', 'Can you review the', true],
        ['more after it: that is another ask', 'Can you review the plan? It is the one for the export job.', false],
        ['a beginning that is too short to tell', 'Can you', false],
        ['a beginning in the middle of a word', 'Can you review the pl', false],
        ['another text', 'Can you review the page?', false],
      ])('is compared without %s: %j', (_name, text, same) => {
        const box = inbox()
        box.add(plain({ text: SAME }))
        expect(box.add(plain({ text })).change).toBe(same ? 'none' : 'asked')
        expect(box.add(plain({ text })).change).toBe('none')
        box.only()
      })

      it('with many paragraphs is known again, beside others and from its beginning', () => {
        const long = (name: string): string => Array.from({ length: 45 }, (_, i) => `${name} ${i + 1}.`).join('\n\n')
        const box = inbox()
        expect([long('Step'), 'ok?', long('Point')].map((text) => box.add(plain({ text })).change)).toEqual(['new', 'asked', 'asked'])
        for (const text of [long('Step'), 'ok?', long('Point'), long('Step').slice(0, 60)]) expect(box.add(plain({ text })).change).toBe('none')
        // Some of its paragraphs, or its end, are another text.
        for (const text of ['Step 3.\n\nStep 2.', 'Step 45.', 'Point 7.\n\nPoint 8.']) expect(box.add(plain({ text })).change).toBe('asked')
        box.only()
      })

      it('that does not fit beside the others gets a ticket of its own: none is dropped, and none asks twice', () => {
        const box = inbox()
        const texts = ['a', 'b', 'c'].map((c) => `${c} `.repeat(1200).trim())
        expect(texts.map((text, i) => box.add(plain({ text }), NOW + i).change)).toEqual(['new', 'new', 'new'])
        expect(box.add(plain({ text: 'and a short one' }), NOW + 9).change).toBe('asked')
        for (const text of [...texts, 'and a short one', ...texts]) expect(box.add(plain({ text })).change).toBe('none')
        expect(box.all()).toHaveLength(3)
        expect(box.all().every((t) => (t.description ?? '').length <= 4000 && isWaiting(t))).toBe(true)
        // The newest of them that has room takes the next one, and those that are done stay known.
        expect(box.all().map((t) => t.description?.endsWith('and a short one'))).toEqual([false, false, true])
        box.edit(box.all()[0]!.id, { done: true })
        expect(box.add(plain({ text: texts[0]! })).change).toBe('none')
      })

      it.each([
        ['one paragraph', 'word '.repeat(2000)],
        ['many paragraphs', 'some words.\n\n'.repeat(900)],
        ['emoji', '😀 ok '.repeat(1500)]
      ])('that is longer than a ticket keeps is cut, and known again by what was saved: %s', (_name, text) => {
        const box = inbox()
        expect(box.add(plain({ text })).change).toBe('new')
        expect(Array.from(box.only().description ?? '').length).toBeLessThanOrEqual(4000)
        for (const again of [text, text.toUpperCase(), text.slice(0, 1500)]) expect(box.add(plain({ text: again })).change).toBe('none')
        expect(['new', 'asked']).toContain(box.add(plain({ text: 'another one' })).change)
        for (const again of [text, 'another one']) expect(box.add(plain({ text: again })).change).toBe('none')
      })

      it('of version 1.1 with empty lines in it asks once more, and then never again', () => {
        const text = 'Can you review the plan?\n\nIt is the one for the export job.'
        const box = inbox(v11(1, '', { description: text, slack: { channel: '#team-x', author: 'Jane Doe', permalink: '', threadTs: ts(0) } }))
        expect([1, 2, 3].map(() => box.add(plain({ text })).change)).toEqual(['asked', 'none', 'none'])
        const short = inbox(v11(1, '', { description: SAME, slack: { channel: '#team-x', author: 'Jane Doe', permalink: '', threadTs: ts(0) } }))
        expect(short.add(plain({ text: SAME })).change).toBe('none')
      })

      it('that is empty, as for a file, asks once, and not while its ticket waits', () => {
        const box = inbox()
        expect(box.add(plain({ text: '' })).change).toBe('new')
        expect(box.add(plain({ text: '' })).change).toBe('none')
        const later = inbox()
        later.add(plain({ text: SAME }), at(5))
        expect(later.add(plain({ text: '' }), at(5)).change).toBe('none')
        later.add(mention(9, mine(9)), at(9))
        expect(isWaiting(later.only())).toBe(false)
        expect(later.add(plain({ text: '' }), at(20)).change).toBe('asked')
        expect(isWaiting(later.only())).toBe(true)
      })

      it('without a thread belongs to its channel: one ticket for all of them', () => {
        const box = inbox()
        box.add(plain({ threadTs: '', text: SAME }))
        expect(box.add(plain({ threadTs: '', text: 'prod is down' })).change).toBe('asked')
        box.only()
      })

      it('whose ticket is started or done makes a new one, and the same text stays known', () => {
        for (const over of [STARTED, { done: true }]) {
          const box = inbox()
          const first = box.add(plain({ text: SAME })).ticket
          box.edit(first.id, over)
          expect(box.add(plain({ text: SAME })).change).toBe('none')
          expect(box.add(plain({ text: 'it broke again' })).change).toBe('new')
          expect(box.add(plain({ text: 'and again' })).change).toBe('asked')
          // Each check may report any of them again, also those of the done one.
          for (const text of [SAME, 'it broke again', 'and again']) expect(box.add(plain({ text })).change).toBe('none')
          expect(box.all()).toHaveLength(2)
          expect(box.all()[0]).toEqual({ ...first, ...over })
        }
      })

      it.each([
        ['that waits', []],
        ['that I answered', [msg(3, { mine: true })]]
      ])('goes beside the ticket of its thread %s, and is told', (_name, more) => {
        const box = inbox()
        const first = box.add(mention(2, { messages: [msg(2, { mentionsMe: true }), ...more] })).ticket
        const { ticket, change } = box.add(mention(5, { permalink: '', text: 'prod is down' }))
        expect(change).toBe('new')
        expect(ticket).toMatchObject({ description: 'prod is down', slack: { channelId: 'C0123ABCD', threadTs: ts(0) } })
        expect(isWaiting(ticket)).toBe(true)
        expect(box.add(mention(6, { permalink: '', text: 'and slow' }))).toMatchObject({ change: 'asked', ticket: { id: ticket.id } })
        expect(box.all()[0]).toEqual(first)
        expect(box.all()).toHaveLength(2)
      })

      it.each(['DEV', 'DAVE', 'CI', 'DEPLOYMENT', 'GENERAL2'])('a name in capitals is no id: %s stays a channel by its name', (channel) => {
        const { ticket } = applyInboxItem([], plain({ channel, text: SAME }), NOW)
        expect(ticket.slack).not.toHaveProperty('channelId')
        // As a direct message all its threads would be one.
        expect(applyInboxItem([ticket], plain({ channel, threadTs: ts(1), text: 'prod is down' }), NOW).change).toBe('new')
        expect(applyInboxItem([], plain({ channel: 'D0123ABCD', text: SAME }), NOW).ticket.slack?.channelId).toBe('D0123ABCD')
      })

      it('in a direct message is one for the conversation, whatever the thread is called', () => {
        const box = inbox()
        box.add(dm(1))
        const { ticket } = box.add(dm(5, { permalink: '', text: 'prod is down' }))
        expect(ticket.slack).toMatchObject({ channelId: 'D0123ABCD' })
        expect(box.add(dm(6, { permalink: 'https://x.slack.com/archives/D0123ABCD/p9999999999000000', text: 'and slow' }))).toMatchObject({ change: 'asked', ticket: { id: ticket.id } })
        expect(box.all()).toHaveLength(2)
      })

      it('is answered by my message only when that was written after the app saved the text', () => {
        const LATER = at(20)
        const box = inbox()
        const chan = box.add(mention(2, { permalink: '', text: 'prod is down' }), LATER).ticket
        const conversation = box.add(dm(1), LATER).ticket
        const direct = box.add(dm(5, { permalink: '', text: 'call me' }), LATER).ticket
        const waits = () => [chan, conversation, direct].map((t) => isWaiting(box.all().find((x) => x.id === t.id)!))
        expect(waits()).toEqual([true, true, true])
        // Written before that moment: nothing says that it is an answer to the text.
        box.add(dm(10, mine(10)), LATER + 9000)
        expect(waits()).toEqual([true, false, true])
        box.add(dm(30, { ...mine(30), permalink: link(30, 1, 'D0123ABCD') }), LATER + 90_000)
        expect(waits()).toEqual([true, false, false])
        // In a channel only one in its thread is.
        box.add(mention(31, { ...mine(31), permalink: link(31, 9) }), LATER + 90_000)
        expect(waits()[0]).toBe(true)
        box.add(mention(32, mine(32)), LATER + 90_000)
        expect(waits()).toEqual([false, false, false])
        // A new text waits again, in the same ticket.
        expect(box.add(mention(33, { permalink: '', text: 'down again' }), LATER + 99_000)).toMatchObject({ change: 'asked', ticket: { id: chan.id } })
        expect(waits()).toEqual([true, false, false])
      })

      it.each([
        ['first without a link', ['text', 'link', 'text', 'link', 'text']],
        ['first with one', ['link', 'text', 'link', 'text', 'link']]
      ])('the same message with a link and without one is two tickets, each told once: %s', (_name, order) => {
        const box = inbox()
        const reports = { text: mention(5, { permalink: '' }), link: mention(5) }
        expect(order.map((kind) => box.add(reports[kind as 'text' | 'link']).change)).toEqual(['new', 'new', 'none', 'none', 'none'])
        expect(box.all()).toHaveLength(2)
      })

      it('holds only texts also when the time in its link has come by now', () => {
        const box = inbox()
        // Ten minutes ahead of the clock when it was reported.
        const ahead = dm(1, { permalink: link(60, undefined, 'D0123ABCD'), text: SAME })
        const { ticket } = box.add(ahead, at(60) - 600_000)
        expect(ticket.slack).toMatchObject({ textAt: at(60) - 600_000 })
        box.add(dm(90, mine(90)), at(95))
        expect(box.only().slack?.messages).toEqual([msg(90, { author: 'me', mine: true })])
        expect(isWaiting(box.only())).toBe(false)
      })

      it('holds only texts, and my own answers', () => {
        const box = inbox()
        const LATER = at(20)
        const { id } = box.add(dm(1, { permalink: '', channel: 'D0123ABCD', text: SAME }), LATER).ticket
        box.add(dm(5, { messages: [msg(3), msg(5)] }), LATER)
        box.add(dm(30, mine(30)), LATER + 90_000)
        expect(box.all().find((t) => t.id === id)?.slack?.messages).toEqual([msg(30, { author: 'me', mine: true })])
        expect(box.all().map(isWaiting)).toEqual([false, false])
      })
    })
  })

  describe('what changed', () => {
    it('a later ask: the link, the title and the time follow it', () => {
      const box = inbox()
      box.add(mention(2), NOW)
      const { ticket, change } = box.add(mention(5, { text: 'any news on <https://a.test/x|this>?' }), NOW + 9)
      expect(change).toBe('asked')
      expect(ticket).toMatchObject({
        title: 'Jane Doe: any news on this?',
        url: link(5, 0),
        description: 'message 2\n\nany news on <https://a.test/x|this>?',
        sourceTime: { at: at(5), kind: 'sent' },
        createdAt: NOW,
        updatedAt: NOW + 9
      })
      expect(ticket.slack).toMatchObject({ permalink: link(5, 0), threadTs: ts(0) })
    })

    it('the time follows the ask also when the ticket already has the time of the old link', () => {
      const old = v11(2, link(2, 0), { sourceTime: { at: at(2), kind: 'sent' } })
      expect(applyInboxItem([old], mention(5), NOW).ticket.sourceTime).toEqual({ at: at(5), kind: 'sent' })
    })

    it('a started ticket keeps its title and text, and hears of the ask', () => {
      const box = inbox()
      const first = box.add(mention(2)).ticket
      box.edit(first.id, STARTED)
      const { ticket, change } = box.add(mention(5))
      expect(change).toBe('asked')
      expect(ticket).toMatchObject({ ...STARTED, title: first.title, description: first.description, sourceTime: { at: at(5) } })
      expect(ticket.slack?.messages).toHaveLength(2)
    })

    it('a new ask brings a done thread back, and everything else on the ticket stays', () => {
      const box = inbox()
      const first = box.add(mention(2)).ticket
      box.edit(first.id, { ...STARTED, done: true })
      const { ticket, change } = box.add(mention(5))
      expect(change).toBe('asked')
      expect(ticket).toMatchObject({ ...STARTED, id: first.id, key: first.key, done: false, createdAt: first.createdAt })
    })

    it('an ask that I answered already leaves it done, and its messages are saved', () => {
      const box = inbox()
      const first = box.add(mention(2)).ticket
      box.edit(first.id, { done: true })
      const both = mention(5, { messages: [msg(5, { mentionsMe: true }), msg(6, { mine: true })] })
      const { ticket, change } = box.add(both, NOW + 9)
      expect(change).toBe('updated')
      expect(ticket).toMatchObject({ done: true, updatedAt: NOW + 9, sourceTime: { at: at(5) } })
      expect(ticket.slack?.messages?.map((m) => m.ts)).toEqual([ts(2), ts(5), ts(6)])
      expect(box.add(both, NOW + 10).change).toBe('none')
      // The next one that waits brings it back.
      expect(box.add(mention(7))).toMatchObject({ change: 'asked', ticket: { done: false } })
    })

    it('an open ticket is not told of such an ask either, and has its text', () => {
      const box = inbox()
      box.add(mention(2))
      const { ticket, change } = box.add(mention(5, { messages: [msg(5, { mentionsMe: true }), msg(6, { mine: true })] }))
      expect(change).toBe('updated')
      expect(ticket).toMatchObject({ title: 'Jane Doe: message 5', description: 'message 5' })
      expect(isWaiting(ticket)).toBe(false)
    })

    it('the same report again does not bring it back, and changes nothing', () => {
      const box = inbox()
      const report = mention(2, { messages: [msg(0), msg(2, { mentionsMe: true })] })
      box.add(report)
      box.edit(box.only().id, { done: true })
      const stored = box.only()
      const again = box.add(report, NOW + 9)
      expect(again.change).toBe('none')
      expect(again.ticket).toBe(stored)
      // The link of the same message may be written in another way.
      expect(box.add({ ...report, permalink: link(2, 0).replace('&cid=C0123ABCD', '') }, NOW + 9).change).toBe('none')
    })

    it('other new messages are news without an ask, also in a done thread', () => {
      const box = inbox()
      box.add(mention(2, { messages: [msg(2, { mentionsMe: true })] }))
      const { ticket, change } = box.add(mention(2, { messages: [msg(2, { mentionsMe: true }), msg(3)] }), NOW + 9)
      expect(change).toBe('updated')
      expect(ticket).toMatchObject({ title: 'Jane Doe: message 2', sourceTime: { at: at(2) }, updatedAt: NOW + 9 })
      box.edit(ticket.id, { done: true })
      expect(box.add(mention(2, { messages: [msg(4)] }))).toMatchObject({ change: 'updated', ticket: { done: true } })
    })

    it('a correction without news is saved, and the ticket is no newer for it', () => {
      const box = inbox()
      box.add(mention(2))
      const { ticket, change } = box.add(mention(2, { author: 'Jane Q. Doe', text: 'message two' }), NOW + 9)
      expect(change).toBe('updated')
      expect(ticket).toMatchObject({ title: 'Jane Q. Doe: message two', updatedAt: NOW })
    })

    it('the message that a report points to asks only with a mark, and is saved without one as it is', () => {
      const box = inbox()
      box.add(mention(2, { messages: [msg(2, { mentionsMe: true }), msg(3, { mine: true })] }))
      expect(box.add(mention(5, { messages: [msg(4), msg(5)] })).change).toBe('updated')
      expect(isWaiting(box.only())).toBe(false)
      expect(box.only().slack).toMatchObject({ permalink: link(2, 0), messages: [{}, {}, {}, linked(5)] })
      expect(box.only().slack?.messages?.map((m) => m.mentionsMe)).toEqual([true, undefined, undefined, undefined])
      // The mark may come with a later report.
      expect(box.add(mention(5, { messages: [msg(5, { mentionsMe: true })] })).change).toBe('asked')
      expect(isWaiting(box.only())).toBe(true)
    })

    it('the message that a report does not have among its messages asks no more than another one', () => {
      const box = inbox()
      box.add(mention(2, { messages: [msg(2, { mentionsMe: true }), msg(3, { mine: true })] }))
      expect(box.add(mention(5, { messages: [msg(4)] })).change).toBe('updated')
      expect(isWaiting(box.only())).toBe(false)
      expect(box.only().slack?.messages?.at(-1)).toEqual(linked(5))
    })
  })

  describe('the sequences of the review', () => {
    const inThread = (n: number, root: number, over: Partial<InboxItemInput> = {}): InboxItemInput => dm(n, { permalink: link(n, root, 'D0123ABCD'), ...over })
    const me = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => msg(n, { author: 'me', mine: true, ...over })
    const reply = (n: number, root: number): SlackMessage => msg(n, { threadTs: ts(root) })

    it.each([
      ['open', {}],
      ['done', { done: true }]
    ])('1: a new text without a link or a time is not lost on an answered ticket that is %s', (_name, over) => {
      for (const permalink of ['', 'https://app.slack.com/client/T1/C0123ABCD', 'https://x.slack.com/archives/C0123ABCD/p9999999999000100?thread_ts=1700000000.000100']) {
        const box = inbox()
        const first = box.add(mention(1, { messages: [msg(1, { mentionsMe: true }), me(2)] })).ticket
        box.edit(first.id, over)
        const report = mention(5, { permalink, text: 'prod is down, can you?' })
        const { ticket, change } = box.add(report)
        expect(change).toBe('new')
        expect([isWaiting(ticket), ticket.title]).toEqual([true, 'Jane Doe: prod is down, can you?'])
        expect(box.add({ ...report, text: 'Prod is down, can you' }).change).toBe('none')
        expect(box.all()).toHaveLength(2)
      }
    })

    it('2a: Jane writes 1 and 2 in a thread under it, I write 3 outside: it waits for 2, in both orders', () => {
      const outside = dm(3, { author: 'me', messages: [msg(1), me(3)] })
      const inside = inThread(2, 1, { messages: [msg(1), reply(2, 1)] })
      for (const order of [[outside, inside], [inside, outside]]) {
        const box = inbox()
        for (const i of order) box.add(i)
        expect(isWaiting(box.only())).toBe(true)
        expect(box.only().slack?.messages?.map((m) => m.ts)).toEqual([ts(1), ts(2), ts(3)])
        box.add(inThread(4, 1, { author: 'me', messages: [me(4, { threadTs: ts(1) })] }))
        expect(isWaiting(box.only())).toBe(false)
      }
    })

    it('2b: 1 and her reply 3 in its thread are done; when a check repeats 1, nothing comes back', () => {
      const box = inbox()
      box.add(dm(1))
      box.add(inThread(3, 1, { messages: [msg(1), reply(3, 1)] }))
      box.edit(box.only().id, { done: true })
      const stored = box.only()
      expect(box.add(dm(1))).toEqual({ ticket: stored, change: 'none' })
    })

    it('2c: a ticket with 1 and 5, and my answer in the thread under 1: no second ticket, and it waits for 5', () => {
      const box = inbox()
      box.add(dm(1))
      box.add(dm(5))
      expect(box.add(inThread(6, 1, { author: 'me', messages: [msg(1), me(6, { threadTs: ts(1) })] })).change).toBe('updated')
      expect(isWaiting(box.only())).toBe(true)
      expect(box.only().title).toBe('Jane Doe: message 5')
    })

    it('2d: a link to the first message of a thread that names itself as the thread: no second ticket', () => {
      const box = inbox()
      box.add(dm(1))
      box.add(dm(5))
      box.edit(box.only().id, { done: true })
      expect(box.add(inThread(1, 1)).change).toBe('none')
      box.only()
    })

    it('3: a done thread comes back for a later ask, also when the report brings an older message of mine', () => {
      const box = inbox()
      box.add(mention(1, { messages: [msg(1, { mentionsMe: true }), msg(5)] }))
      box.edit(box.only().id, { done: true })
      expect(box.add(mention(5, { messages: [msg(1, { mentionsMe: true }), me(4), msg(5, { mentionsMe: true })] }))).toMatchObject({ change: 'asked', ticket: { done: false } })
    })

    it('4: a mark is not taken back by a later report', () => {
      const box = inbox()
      box.add(mention(1, { messages: [msg(1, { mentionsMe: true }), me(2)] }))
      box.add(mention(5))
      expect(box.add(mention(5, { messages: [msg(1, { mentionsMe: true }), me(2), msg(5, { mentionsMe: false })] })).ticket.slack?.messages?.at(-1)?.mentionsMe).toBe(true)
      expect(isWaiting(box.only())).toBe(true)
    })
  })

  describe('the findings of the second review', () => {
    const LATER = at(60)
    const text = (t: string, over: Partial<InboxItemInput> = {}): InboxItemInput => mention(5, { permalink: '', text: t, ...over })

    it('1: a longer text that begins with a known one is another ask', () => {
      const box = inbox()
      box.add(text('Can you take a look?'), at(5))
      box.add(mention(20, mine(20)), at(20))
      expect(isWaiting(box.only())).toBe(false)
      expect(box.add(text('Can you take a look at the prod incident?'), at(40)).change).toBe('asked')
      expect(isWaiting(box.only())).toBe(true)
    })

    it('1: also when the known one is a message with a link that I answered', () => {
      const box = inbox()
      box.add(mention(5, { text: 'Can you take a look?', messages: [linked(5, { text: 'Can you take a look?', mentionsMe: true }), msg(6, { mine: true })] }))
      const { ticket, change } = box.add(text('Can you take a look at the prod incident?'))
      expect(change).toBe('new')
      expect(isWaiting(ticket)).toBe(true)
    })

    it('2: a text beside another one still waits when the other comes with its link and my answer', () => {
      const box = inbox()
      box.add(text('Can you review the plan?'), LATER)
      const both = box.add(text('prod is down'), LATER).ticket
      box.add(mention(5, { text: 'Can you review the plan?', messages: [linked(5, { text: 'Can you review the plan?', mentionsMe: true }), msg(6, { mine: true })] }), LATER)
      const kept = box.all().find((t) => t.id === both.id)!
      expect(isWaiting(kept)).toBe(true)
      expect(kept.description).toBe('Can you review the plan?\n\nprod is down')
    })

    it('3: the words of a done text, asked again with a link, are a new ask', () => {
      const box = inbox()
      const { id } = box.add(text('any update on this?'), at(5)).ticket
      box.edit(id, { done: true })
      const { ticket, change } = box.add(mention(70, { text: 'any update on this?' }), at(71))
      expect(change).toBe('new')
      expect(isWaiting(ticket)).toBe(true)
    })

    describe('4: two people whose conversations have the same name', () => {
      const jane = (n: number, over: Partial<InboxItemInput> = {}) => dm(n, { channel: 'DM', ...over })
      const bob = (n: number, over: Partial<InboxItemInput> = {}) => jane(n, { author: 'Bob', permalink: link(n, undefined, 'D0999WXYZ'), ...over })

      it('a text without a link goes to neither of them, and my answer to one does not end it', () => {
        const box = inbox()
        box.add(jane(1))
        box.add(bob(2))
        const { ticket, change } = box.add(bob(5, { permalink: '', text: 'prod is down' }), at(10))
        expect(change).toBe('new')
        expect(ticket.slack).not.toHaveProperty('channelId')
        box.add(jane(30, mine(30)), at(30))
        box.add(bob(31, mine(31)), at(31))
        expect(box.all().map(isWaiting)).toEqual([false, false, true])
        expect(box.add(bob(5, { permalink: '', text: 'prod is down' }), at(40)).change).toBe('none')
      })

      it('a text from before the app knew any of them gets no answer by its name alone', () => {
        const box = inbox()
        const { id } = box.add(bob(5, { permalink: '', text: 'prod is down' }), at(10)).ticket
        box.add(jane(20), at(20))
        box.add(jane(30, mine(30)), at(30))
        expect(isWaiting(box.all().find((t) => t.id === id)!)).toBe(true)
      })

      it('a known limit: while only one has been seen, the name is hers', () => {
        const box = inbox()
        box.add(jane(1))
        expect(box.add(bob(5, { permalink: '', text: 'prod is down' }), at(10)).ticket.slack?.channelId).toBe('D0123ABCD')
      })
    })

    it('5: an ask that came with its answer is not told, though the ticket waits for another one', () => {
      const box = inbox()
      box.add(dm(1))
      const report = dm(5, { messages: [msg(5), msg(6, { author: 'me', mine: true, threadTs: ts(5) })] })
      expect(box.add(report)).toMatchObject({ change: 'updated' })
      expect(isWaiting(box.only())).toBe(true)
      expect(box.only().title).toBe('Jane Doe: message 5')
    })

    it('5: an older ask found late in an open conversation is told: nobody has shown it yet', () => {
      const box = inbox()
      box.add(dm(5))
      expect(box.add(dm(3)).change).toBe('asked')
      expect(box.add(dm(3)).change).toBe('none')
    })

    describe('6: more than 30 messages', () => {
      const long = (n: number): string => `1700001${String(n).padStart(3, '0')}.000100`
      const at30 = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: long(n), author: 'Jane Doe', text: `m${n}`, ...over })
      const linkTo = (n: number, channel = 'D0123ABCD'): string => `https://x.slack.com/archives/${channel}/p${long(n).replace('.', '')}${channel.startsWith('D') ? '' : `?thread_ts=${long(0)}`}`

      it('an older ask that an earlier check missed is new, and one that was left out is not', () => {
        const box = inbox()
        const all = Array.from({ length: 45 }, (_, n) => at30(n)).filter((_, n) => n !== 7)
        const report = dm(1, { permalink: linkTo(44), messages: all })
        box.add(report)
        expect(box.only().slack?.messages).toHaveLength(30)
        expect(box.only().slack?.leftOut).toEqual(all.map((m) => m.ts).filter((x) => !box.only().slack?.messages?.some((m) => m.ts === x)))
        for (const over of [{}, STARTED, { done: true }]) {
          box.edit(box.only().id, over)
          expect(box.add(report)).toEqual({ ticket: box.only(), change: 'none' })
        }
        const { ticket, change } = box.add(dm(1, { permalink: linkTo(7), text: 'm7' }))
        expect(change).toBe('new')
        expect(ticket.slack?.messages).toEqual([at30(7)])
      })

      it('remembers the latest 200 that were left out: an older one makes a second ticket rather than none', () => {
        const box = inbox()
        for (const from of [0, 100, 200]) box.add(dm(1, { permalink: linkTo(from + 99), messages: Array.from({ length: 100 }, (_, n) => at30(from + n)) }))
        expect(box.only().slack?.leftOut).toHaveLength(200)
        box.edit(box.only().id, { done: true })
        expect(box.add(dm(1, { permalink: linkTo(200), text: 'm200' })).change).toBe('none')
        expect(box.add(dm(1, { permalink: linkTo(5), text: 'm5' })).change).toBe('new')
      })

      it('a whole read of a thread in a channel changes nothing the second time', () => {
        const box = inbox()
        const all = Array.from({ length: 60 }, (_, n) => at30(n, n % 7 === 3 ? { mentionsMe: true } : n % 11 === 5 ? { mine: true } : {}))
        const report = mention(1, { permalink: linkTo(59, 'C0123ABCD'), messages: all })
        expect(box.add(report).change).toBe('new')
        for (const over of [{}, { done: true }]) {
          box.edit(box.only().id, over)
          expect(box.add(report)).toEqual({ ticket: box.only(), change: 'none' })
        }
      })
    })

    it('7: marked done again after it was opened, it covers what it has by then', () => {
      const box = inbox()
      const { id } = box.add(mention(1)).ticket
      const done = () => box.edit(id, markDone(box.only(), NOW))
      done()
      box.add(mention(1, { messages: [linked(1, { mentionsMe: true }), msg(8)] }))
      box.edit(id, { ...STARTED, done: false })
      done()
      expect(box.only().slack?.doneUpTo).toBe(ts(8))
      expect(box.add(mention(5, { messages: [linked(5, { mentionsMe: true })] }))).toMatchObject({ change: 'updated', ticket: { done: true } })
      expect(box.add(mention(9)).change).toBe('asked')
    })
  })

  describe('marking done covers what the thread had at that time', () => {
    it('is noted when the ticket is marked done, by its messages or by its link', () => {
      const of = (t: Ticket): unknown => markDone(t, NOW).slack?.doneUpTo
      const { ticket } = applyInboxItem([], mention(5, { messages: [msg(3), msg(5)] }), NOW)
      expect(markDone({ ...ticket, updatedAt: 1 }, NOW)).toEqual({ ...ticket, done: true, updatedAt: NOW, slack: { ...ticket.slack, doneUpTo: ts(5) } })
      expect(of(v11(2, link(2, 0)))).toBe(ts(2))
      expect(markDone(jira('ABC-1'), NOW)).toEqual(jira('ABC-1', { done: true, updatedAt: NOW }))
      // A text has no time to cover anything by, and what was noted before is no longer true.
      const text = applyInboxItem([], mention(5, { permalink: '' }), NOW).ticket
      expect(markDone({ ...text, slack: { ...text.slack!, doneUpTo: ts(1) } }, NOW).slack).toEqual(text.slack)
    })

    it('in a direct message it covers every message the ticket has, also one that was wrongly taken for mine', () => {
      const box = inbox()
      const wrong = dm(5, { messages: [msg(3), msg(5, { mine: true })] })
      box.add(wrong)
      box.edit(box.only().id, markDone(box.only(), NOW))
      expect(box.add(dm(5, { messages: [msg(3), msg(5, { mine: false })] }))).toMatchObject({ change: 'updated', ticket: { done: true } })
      expect(box.add(dm(6)).change).toBe('new')
    })

    it('a done ticket that is opened again waits for its asks again', () => {
      const box = inbox()
      const { id } = box.add(mention(2)).ticket
      box.edit(id, markDone(box.only(), NOW))
      expect(isWaiting(box.only())).toBe(false)
      box.edit(id, { done: false })
      expect(isWaiting(box.only())).toBe(true)
    })

    const report = (n: number, ...messages: SlackMessage[]): InboxItemInput => mention(n, { messages })
    const ask = (n: number): SlackMessage => msg(n, { mentionsMe: true })

    it('an older ask that is found later is saved, and it stays done', () => {
      const box = inbox()
      box.add(report(1, ask(1), msg(5), msg(7)))
      box.edit(box.only().id, { done: true })
      for (const late of [report(3, ask(3)), report(5, ask(5))]) expect(box.add(late)).toMatchObject({ change: 'updated', ticket: { done: true } })
      expect(box.only().slack).toMatchObject({ doneUpTo: ts(7) })
      expect(box.only().slack?.messages?.map((m) => m.mentionsMe)).toEqual([true, true, true, undefined])
    })

    it('one that is newer than that brings it back, also when the done ticket got still later messages meanwhile', () => {
      const box = inbox()
      box.add(mention(1))
      box.edit(box.only().id, { done: true })
      expect(box.add(report(1, ask(1), msg(8)))).toMatchObject({ change: 'updated', ticket: { done: true } })
      const { ticket, change } = box.add(report(6, ask(6)))
      expect([change, ticket.done]).toEqual(['asked', false])
    })
  })

  describe('my own messages', () => {
    it('an answer ends the waiting, and is no ask', () => {
      const box = inbox()
      box.add(mention(2))
      const { ticket, change } = box.add(mention(3, mine(3)))
      expect(change).toBe('updated')
      expect(isWaiting(ticket)).toBe(false)
      expect(ticket).toMatchObject({ title: 'Jane Doe: message 2', url: link(2, 0), sourceTime: { at: at(2) } })
      expect(ticket.slack).toMatchObject({ author: 'Jane Doe', permalink: link(2, 0) })
    })

    it('never bring a done thread back, and never make a ticket', () => {
      const box = inbox()
      expect(box.add(mention(3, mine(3))).change).toBe('none')
      expect(box.all()).toEqual([])
      box.add(mention(2))
      box.edit(box.only().id, { done: true })
      expect(box.add(mention(3, mine(3)))).toMatchObject({ change: 'updated', ticket: { done: true } })
    })
  })

  describe('a new thread in which nothing asks', () => {
    const lunch = [msg(1, { text: 'lunch?' }), msg(2, { mine: true })]

    it('makes no ticket when the link is to my own message', () => {
      expect(applyInboxItem([], mention(2, { messages: lunch }), NOW).change).toBe('none')
    })

    it('makes one when it is to a message of someone else, when something asks, and in a direct message', () => {
      expect(applyInboxItem([], mention(1, { messages: lunch }), NOW).change).toBe('new')
      expect(applyInboxItem([], mention(2, { messages: [msg(1, { mentionsMe: true }), msg(2, { mine: true })] }), NOW).change).toBe('new')
      expect(applyInboxItem([], mention(2, { messages: lunch, permalink: link(2, 1, 'D0123ABCD') }), NOW).change).toBe('new')
    })

    it('a bare report without a usable link still makes one', () => {
      expect(applyInboxItem([], mention(2, { permalink: '' }), NOW).change).toBe('new')
    })

    it('a ticket that is there gets its messages all the same', () => {
      const box = inbox()
      box.add(mention(0, { permalink: link(0) }))
      expect(box.add(mention(2, { messages: lunch })).change).toBe('updated')
      expect(box.only().slack?.messages).toHaveLength(3)
    })
  })

  describe('the text of a ticket', () => {
    it('has at most 4000 characters: the oldest asks go first, and the newest stays whole', () => {
      const box = inbox()
      for (const n of [1, 2, 3, 4]) box.add(dm(n, { text: `${n}`.repeat(1500) }))
      expect(box.only().description).toBe(['3', '4'].map((c) => c.repeat(1500)).join('\n\n'))
      const long = applyInboxItem([], dm(1, { text: 'x'.repeat(9000) }), NOW).ticket
      expect(long.description).toBe('x'.repeat(4000))
    })

    it('of a started ticket is never touched, by any report', () => {
      const box = inbox()
      const { id } = box.add(mention(2)).ticket
      box.edit(id, { ...STARTED, title: 'My title', description: 'My text' })
      for (const i of [mention(3), mention(4, mine(4)), mention(5, { messages: [msg(2, { text: 'edited' }), msg(5, { mentionsMe: true })] }), mention(6)]) box.add(i)
      box.edit(id, { done: true })
      expect(box.add(mention(7)).change).toBe('asked')
      expect(box.only()).toMatchObject({ title: 'My title', description: 'My text', done: false })
    })
  })

  describe('direct messages outside a thread', () => {
    it('join the open ticket of their conversation, and both are kept', () => {
      const box = inbox()
      box.add(dm(1, { text: 'can you review the plan?', threadTs: '' }))
      const { ticket, change } = box.add(dm(5, { text: 'prod is down', threadTs: '' }))
      expect(change).toBe('asked')
      expect(box.only().slack?.messages?.map((m) => m.text)).toEqual(['can you review the plan?', 'prod is down'])
      expect(ticket).toMatchObject({ title: 'Jane Doe: prod is down', description: 'can you review the plan?\n\nprod is down', url: link(5, undefined, 'D0123ABCD') })
      expect(ticket.slack).toMatchObject({ channelId: 'D0123ABCD', threadTs: ts(5) })
    })

    it('only what I did not answer yet goes into the text for Claude', () => {
      const box = inbox()
      box.add(dm(1))
      box.add(dm(2, mine(2)))
      expect(box.only().description).toBe('message 1')
      box.add(dm(3))
      expect(box.only().description).toBe('message 3')
    })

    it('join a ticket of version 1.1 without losing its own message', () => {
      const old = v11(1, link(1, undefined, 'D0123ABCD'))
      const { ticket, change } = applyInboxItem([old], dm(5), NOW)
      expect(change).toBe('asked')
      expect(ticket.id).toBe(old.id)
      expect(ticket.slack?.messages?.map((m) => m.text)).toEqual(['message 1', 'message 5'])
    })

    it.each([
      ['started', STARTED],
      ['done', { done: true }]
    ])('make a new ticket when that one is %s, and a repeat of an old message goes to its own', (_name, over) => {
      const box = inbox()
      const first = box.add(dm(1)).ticket
      box.edit(first.id, over)
      const second = box.add(dm(5))
      expect(second.change).toBe('new')
      expect(second.ticket.id).not.toBe(first.id)
      expect(box.add(dm(1))).toMatchObject({ change: 'none', ticket: { id: first.id } })
      expect(box.add(dm(5))).toMatchObject({ change: 'none', ticket: { id: second.ticket.id } })
      expect(box.all()).toHaveLength(2)
    })

    it('a repeat stays known after the ticket moved on to a later message', () => {
      const box = inbox()
      box.add(dm(1))
      box.add(dm(5))
      box.edit(box.only().id, { done: true })
      expect(box.add(dm(1)).change).toBe('none')
      expect(box.add(dm(5)).change).toBe('none')
      box.only()
    })

    it('a done ticket of version 1.1, and a report that brings the history of its conversation: one new ticket, told once', () => {
      const box = inbox(v11(5, link(5, undefined, 'D0123ABCD'), { done: true }))
      const history = dm(5, { messages: [msg(1), msg(2, { author: 'me', mine: true }), msg(3), msg(4), msg(5)] })
      const { ticket, change, also } = box.add(history)
      expect(change).toBe('new')
      expect(ticket.slack?.messages?.map((m) => m.ts)).toEqual([ts(1), ts(2), ts(3), ts(4)])
      expect(also?.filter((t) => !t.done) ?? []).toEqual([])
      expect(box.all()).toHaveLength(2)
      expect(box.add(history).change).toBe('none')
    })

    it('older messages that no ticket has are asks too, also when they come along with a known one', () => {
      const box = inbox()
      box.add(dm(5))
      box.edit(box.only().id, { done: true })
      const { ticket, change } = box.add(dm(5, { messages: [msg(3), msg(4), msg(5)] }))
      expect(change).toBe('new')
      expect(ticket.slack?.messages?.map((m) => m.ts)).toEqual([ts(3), ts(4)])
      expect(box.add(dm(6, { messages: [msg(5), msg(6)] })).change).toBe('asked')
      expect(box.all()).toHaveLength(2)
    })

    it('an older message that is reported for itself is not lost, though a later one is known', () => {
      const box = inbox()
      const first = box.add(dm(5)).ticket
      expect(box.add(dm(2)).ticket.id).toBe(first.id)
      expect(box.only().slack?.messages?.map((m) => m.ts)).toEqual([ts(2), ts(5)])
      // Nor when the later one comes along, and its ticket is done.
      box.edit(first.id, { done: true })
      const { ticket, change } = box.add(dm(3, { messages: [msg(3), msg(5)] }))
      expect(change).toBe('new')
      expect(ticket.slack?.messages?.map((m) => m.ts)).toEqual([ts(3)])
    })

    it('join the newest of several open ones', () => {
      const old = [v11(1, link(1, undefined, 'D0123ABCD'), { sourceTime: { at: at(1), kind: 'sent' } }), v11(3, link(3, undefined, 'D0123ABCD'), { sourceTime: { at: at(3), kind: 'sent' } })]
      expect(applyInboxItem(old, dm(5), NOW).ticket.id).toBe('slack-old-3')
      expect(applyInboxItem([...old].reverse(), dm(5), NOW).ticket.id).toBe('slack-old-3')
    })

    it('of another person are another conversation', () => {
      const box = inbox()
      box.add(dm(1))
      expect(box.add(dm(2, { permalink: link(2, undefined, 'D0999') })).change).toBe('new')
    })

    it('a thread in it is only a label: its messages are in the ticket of the conversation', () => {
      const box = inbox()
      box.add(dm(1))
      const { ticket, change } = box.add(dm(3, { permalink: link(3, 2, 'D0123ABCD') }))
      expect(change).toBe('asked')
      box.add(dm(4))
      expect(box.only().slack?.messages).toEqual([msg(1), msg(3, { threadTs: ts(2) }), msg(4)])
      expect(ticket.slack?.permalink).toBe(link(3, 2, 'D0123ABCD'))
      expect(box.only().url).toBe(link(4, undefined, 'D0123ABCD'))
    })

    it('the label comes from the link of a message, else from the report, which may leave it out later', () => {
      const labels = (t: Ticket): unknown => t.slack?.messages?.map((m) => m.threadTs)
      const inThread = link(3, 1, 'D0123ABCD')
      const box = inbox()
      box.add(dm(3, { permalink: inThread, messages: [msg(1), msg(2, { threadTs: ts(1) }), msg(3), msg(4, { threadTs: 'general' })] }))
      expect(labels(box.only())).toEqual([undefined, ts(1), ts(1), undefined])
      expect(box.add(dm(3, { messages: [msg(2), msg(3)] })).change).toBe('none')
      // A link that names the message itself as its thread says that it is outside.
      expect(labels(applyInboxItem([], dm(1, { permalink: link(1, 1, 'D0123ABCD'), messages: [msg(1, { threadTs: ts(1) })] }), NOW).ticket)).toEqual([undefined])
    })

    it('a ticket of version 1.1 that is a reply in a thread waits for an answer in that thread', () => {
      const old = v11(3, link(3, 1, 'D0123ABCD'))
      const box = inbox(old)
      box.add(dm(5, mine(5)))
      expect(isWaiting(box.only())).toBe(true)
      expect(box.only().slack?.messages?.[0]).toEqual(msg(3, { threadTs: ts(1) }))
      box.add(dm(6, { ...mine(6), permalink: link(6, 1, 'D0123ABCD') }))
      expect(isWaiting(box.only())).toBe(false)
    })

    it('my own answer joins the newest open ticket, started or not, which then stops waiting', () => {
      const box = inbox()
      const first = box.add(dm(1)).ticket
      box.edit(first.id, STARTED)
      const { ticket, change } = box.add(dm(2, mine(2)))
      expect(change).toBe('updated')
      expect(ticket.id).toBe(first.id)
      expect(isWaiting(ticket)).toBe(false)
    })

    it('my own answer counts in every open ticket of the conversation, each by its own times', () => {
      const box = inbox()
      const started = box.add(dm(1)).ticket
      box.edit(started.id, STARTED)
      const second = box.add(dm(3)).ticket
      const { ticket, change, also } = box.add(dm(4, mine(4)))
      expect([change, ticket.id, also?.map((t) => t.id)]).toEqual(['updated', second.id, [started.id]])
      expect(box.all().map((t) => [t.slack?.messages?.map((m) => m.ts), isWaiting(t)])).toEqual([
        [[ts(1), ts(4)], false],
        [[ts(3), ts(4)], false]
      ])
      expect(box.all()[0]).toMatchObject({ ...STARTED, title: started.title, description: started.description, url: started.url })
      expect(box.add(dm(4, mine(4)))).toEqual({ ticket: box.all()[1], change: 'none' })
      // An answer from before the second one was sent, that arrives late, is no answer to it.
      box.add(dm(6))
      box.add(dm(5, mine(5)))
      expect(isWaiting(box.all()[1]!)).toBe(true)
    })

    it('in a done ticket only what answers its ask, and nothing with someone else', () => {
      const box = inbox()
      const done = box.add(dm(1)).ticket
      box.edit(done.id, { done: true })
      const other = box.add(dm(2, { permalink: link(2, undefined, 'D0999') })).ticket
      const open = box.add(dm(3)).ticket
      const its = (id: string): Ticket => box.all().find((t) => t.id === id)!
      const { ticket, also } = box.add(dm(4, mine(4)))
      expect([ticket.id, also?.map((t) => t.id)]).toEqual([open.id, [done.id]])
      expect([its(done.id).done, its(done.id).slack?.messages?.map((m) => m.ts)]).toEqual([true, [ts(1), ts(4)]])
      expect(its(other.id).slack?.messages).toEqual(other.slack?.messages)
      // It has its answer: what I write next is for the open one alone.
      expect(box.add(dm(5, mine(5))).also).toBeUndefined()
    })

    it('a message found late goes with my later answer, which another ticket has', () => {
      const box = inbox()
      const started = box.add(dm(1)).ticket
      box.edit(started.id, STARTED)
      box.add(dm(5, mine(5)))
      const { ticket, change } = box.add(dm(3))
      expect(change).toBe('new')
      expect(ticket.slack?.messages).toEqual([msg(3), msg(5, { author: 'me', mine: true })])
      expect(isWaiting(ticket)).toBe(false)
      expect(box.add(dm(3)).change).toBe('none')
      expect(isWaiting(box.add(dm(6)).ticket)).toBe(true)
    })

    it('also when only the ticket for texts has that answer', () => {
      const box = inbox()
      const text = box.add(dm(9, { permalink: '', channel: 'D0123ABCD', text: 'call me' }), at(2)).ticket
      box.add(dm(5, mine(5)), at(6))
      expect(box.only().id).toBe(text.id)
      const { ticket, change } = box.add(dm(3), at(7))
      expect(change).toBe('new')
      expect(isWaiting(ticket)).toBe(false)
    })

    it('a ticket whose start is still running counts as started', () => {
      const box = inbox()
      const first = box.add(dm(1)).ticket
      const running = (id: string): boolean => id === first.id
      expect(box.add(dm(3), NOW, running)).toMatchObject({ change: 'new' })
      const thread = inbox()
      const { id } = thread.add(mention(2)).ticket
      expect(thread.add(mention(5), NOW, (t) => t === id)).toMatchObject({ change: 'asked', ticket: { title: 'Jane Doe: message 2', description: 'message 2' } })
    })

    it('the link that the app writes stays at the place of the ticket, and names the thread of a reply', () => {
      const box = inbox()
      box.add(dm(1))
      const elsewhere = link(5, undefined, 'D0123ABCD').replace('x.slack.com', 'y.slack.com')
      expect(box.add(dm(5, { permalink: elsewhere })).ticket.url).toBe(link(5, undefined, 'D0123ABCD'))
      expect(box.add(dm(5, { messages: [msg(5), msg(6, { threadTs: ts(5) })] })).ticket).toMatchObject({ url: link(6, 5, 'D0123ABCD'), slack: { permalink: link(6, 5, 'D0123ABCD'), threadTs: ts(5) } })
    })

    describe('one report with all messages of the conversation', () => {
      /** Its link is to message n: the second one is mine. */
      const all = (n: number, ...messages: SlackMessage[]): InboxItemInput => dm(n, { messages, ...(n === 2 && { author: 'me' }) })
      const me = (n: number): SlackMessage => msg(n, { author: 'me', mine: true })

      it('an ask that I answered: one ticket, which does not wait', () => {
        const box = inbox()
        const { change } = box.add(all(1, msg(1), me(2)))
        expect(change).toBe('new')
        expect(isWaiting(box.only())).toBe(false)
      })

      it.each([1, 2, 3])('an ask, my answer and another ask: it waits, whichever the link is to (%i)', (n) => {
        const box = inbox()
        const report = all(n, msg(1), me(2), msg(3))
        box.add(report)
        expect(isWaiting(box.only())).toBe(true)
        expect(box.only()).toMatchObject({ title: 'Jane Doe: message 3', description: 'message 3', url: link(3, undefined, 'D0123ABCD'), sourceTime: { at: at(3) } })
        expect(box.only().slack).toMatchObject({ permalink: link(3, undefined, 'D0123ABCD'), threadTs: ts(3) })
        for (const again of [report, all(n, msg(3)), all(3, me(2), msg(3)), all(1, msg(1), me(2))]) expect(box.add(again)).toEqual({ ticket: box.only(), change: 'none' })
      })

      it.each([1, 2, 3])('a started ticket gets my answer, and what was asked after it goes to a new one (link to %i)', (n) => {
        const box = inbox()
        const started = box.add(dm(1)).ticket
        box.edit(started.id, STARTED)
        const report = all(n, msg(1), me(2), msg(3))
        const { ticket, change, also } = box.add(report)
        expect([change, also?.map((t) => t.id)]).toEqual(['new', [started.id]])
        expect(box.all().map((t) => t.slack?.messages?.map((m) => m.ts))).toEqual([[ts(1), ts(2)], [ts(2), ts(3)]])
        expect(box.all().map(isWaiting)).toEqual([false, true])
        expect(ticket).toMatchObject({ id: `slack-D0123ABCD-${ts(3)}`, description: 'message 3', url: link(3, undefined, 'D0123ABCD') })
        // Again, also when the new one is done by now: nothing goes over to the started one.
        expect(box.add(report)).toMatchObject({ change: 'none' })
        box.edit(ticket.id, { done: true })
        const before = box.all()
        expect(box.add(report).change).toBe('none')
        expect(box.all()).toEqual(before)
      })
    })

    it('a correction reaches the ticket that has the message, also when the report goes to another one', () => {
      const box = inbox()
      const done = box.add(dm(1)).ticket
      box.edit(done.id, { done: true })
      box.add(dm(3))
      const report = dm(4, { messages: [msg(1, { text: 'edited' }), msg(3), msg(4)] })
      const { change, also } = box.add(report, NOW + 9)
      expect([change, also?.map((t) => t.id)]).toEqual(['asked', [done.id]])
      expect(box.all()[0]).toMatchObject({ done: true, updatedAt: NOW, slack: { messages: [{ text: 'edited' }] } })
      expect(box.add(report, NOW + 10)).toEqual({ ticket: box.all()[1], change: 'none' })
    })

    it('my own message in a conversation that has no ticket is dropped; of one whose only ticket is done, all but the answer', () => {
      const box = inbox()
      expect(box.add(dm(1, mine(1))).change).toBe('none')
      expect(box.all()).toEqual([])
      box.add(dm(2))
      box.edit(box.only().id, { done: true })
      expect(box.add(dm(3, mine(3))).change).toBe('updated')
      const stored = box.only()
      expect([stored.done, stored.slack?.messages?.map((m) => m.ts)]).toEqual([true, [ts(2), ts(3)]])
      expect(box.add(dm(4, mine(4))).change).toBe('none')
      expect(box.only()).toBe(stored)
    })
  })

  describe('one piece of work, one ticket (section 4a)', () => {
    const KEY = 'ABC-123'
    const asks = (n: number, text: string, over: Partial<InboxItemInput> = {}): InboxItemInput => mention(n, { text, messages: [linked(n, { text, mentionsMe: true })], ...over })
    const texts = (t: Ticket, i = 0): unknown => t.linked?.[i]?.messages?.map((m) => m.text)

    describe('a new thread that names one Jira ticket', () => {
      it('is attached to it, which keeps all that it has of Jira', () => {
        const host = jira(KEY, { sourceTime: { at: 7, kind: 'assigned' }, description: 'from Jira' })
        const box = inbox(host)
        const { ticket, change } = box.add(asks(2, 'please look at ABC-123'))
        expect(change).toBe('asked')
        expect(box.only()).toBe(ticket)
        expect({ ...ticket, linked: undefined }).toEqual({ ...host, updatedAt: NOW, linked: undefined })
        expect(ticket.linked).toMatchObject([{ channelId: 'C0123ABCD', threadTs: ts(0), author: 'Jane Doe' }])
        expect([isWaiting(ticket), waitingLinked(ticket)]).toEqual([true, true])
      })

      it('the same report again changes nothing, a later ask is told, and my answer ends the waiting', () => {
        const box = inbox(jira(KEY))
        const first = asks(2, 'please look at ABC-123')
        const { ticket } = box.add(first)
        expect(box.add(first, NOW + 5)).toMatchObject({ change: 'none', ticket })
        expect(box.add(asks(4, 'and now?'), NOW + 6)).toMatchObject({ change: 'asked', ticket: { id: KEY, updatedAt: NOW + 6, title: `Title ${KEY}`, url: jira(KEY).url } })
        expect(box.add(mention(5, mine(5)), NOW + 7).change).toBe('updated')
        expect(texts(box.only())).toEqual(['please look at ABC-123', 'and now?', 'message 5'])
        expect(isWaiting(box.only())).toBe(false)
      })

      it('an answered one is attached without a word, and a done ticket stays done', () => {
        const box = inbox(jira(KEY, { done: true }))
        const { change } = box.add(mention(2, { text: 'see ABC-123', messages: [linked(2, { text: 'see ABC-123', mentionsMe: true }), linked(3, { mine: true })] }))
        expect([change, box.only().done, texts(box.only())]).toEqual(['updated', true, ['see ABC-123', 'message 3']])
      })

      it('brings a done ticket back when it asks, at first and later on', () => {
        const box = inbox(jira(KEY, { done: true }))
        expect(box.add(asks(2, 'ABC-123 again')).ticket.done).toBe(false)
        const done = markDone(box.only(), NOW)
        expect(done.linked?.[0]?.doneUpTo).toBe(ts(2))
        expect(isWaiting(done)).toBe(false)
        box.edit(KEY, done)
        // Found late, an older ask is finished with it, as in any thread of a channel.
        expect(box.add(asks(1, 'older'))).toMatchObject({ change: 'updated', ticket: { done: true } })
        expect(box.add(asks(6, 'it is back'))).toMatchObject({ change: 'asked', ticket: { done: false } })
      })

      it('on a ticket with a session it waits all the same, and the ticket keeps its session', () => {
        const box = inbox(jira(KEY, STARTED))
        const { ticket, change } = box.add(asks(2, 'any news on ABC-123?'))
        expect(change).toBe('asked')
        expect(ticket).toMatchObject({ ...STARTED, title: `Title ${KEY}` })
        expect(waitingLinked(ticket)).toBe(true)
      })

      it('two known keys, an unknown one or no usable link: a ticket of its own', () => {
        for (const item of [asks(2, 'ABC-123 or DEF-4'), asks(2, 'UTF-8'), asks(2, 'ABC-123', { permalink: '', messages: undefined })]) {
          const box = inbox(jira(KEY), jira('DEF-4'))
          expect(box.add(item).change).toBe('new')
          expect(box.all()).toHaveLength(3)
        }
      })

      it('a list of keys is not about the one that you have', () => {
        const box = inbox(jira(KEY))
        expect(box.add(asks(2, 'Ready for review: ABC-121, ABC-122 and ABC-123. Please take PAY-7')).change).toBe('new')
        expect(box.all()).toHaveLength(2)
        // Nor does a ticket go there that names a second one by now.
        const later = inbox(jira(KEY))
        later.add(asks(2, 'the export fails'))
        const { ticket } = later.add(asks(4, 'is it ABC-123 or ABC-124?'))
        expect(belongsTo(later.all(), ticket, NOW)).toBeUndefined()
      })

      it('a direct message goes to the ticket of its conversation, whatever it names', () => {
        const box = inbox(jira(KEY))
        expect(box.add(dm(2, { text: 'ABC-123?' })).change).toBe('new')
        expect(box.add(dm(3, { text: 'ABC-123!' })).change).toBe('asked')
        expect(box.all()).toHaveLength(2)
      })

      it('one that is only my own words makes no ticket and is attached nowhere', () => {
        const box = inbox(jira(KEY))
        expect(box.add(mention(2, { ...mine(2), text: 'ABC-123' })).change).toBe('none')
        expect(box.only()).toEqual(jira(KEY))
      })
    })

    describe('the same message in another channel', () => {
      const TEXT = 'can someone review the export job before the release goes out today?'
      const post = (n: number, channel: string, text = TEXT): InboxItemInput =>
        mention(n, { permalink: link(n, undefined, channel), threadTs: ts(n), text, messages: [msg(n, { text, mentionsMe: true })] })

      it('is attached to the first, and each is followed for itself', () => {
        const box = inbox()
        const first = box.add(post(1, 'C0123ABCD')).ticket
        expect(box.add(post(2, 'C0999WXYZ'))).toMatchObject({ change: 'asked', ticket: { id: first.id, title: first.title } })
        const answer = (n: number, thread: number, channel: string): InboxItemInput => mention(n, { ...mine(n), permalink: link(n, thread, channel), threadTs: ts(thread) })
        box.add(answer(3, 1, 'C0123ABCD'))
        expect([isWaiting(box.only()), waitingLinked(box.only())]).toEqual([true, true])
        box.add(answer(4, 2, 'C0999WXYZ'))
        expect(isWaiting(box.only())).toBe(false)
      })

      it('brings a done one back', () => {
        const box = inbox()
        const { id } = box.add(post(1, 'C0123ABCD')).ticket
        box.edit(id, markDone(box.only(), NOW))
        expect(box.add(post(2, 'C0999WXYZ'))).toMatchObject({ change: 'asked', ticket: { id, done: false } })
      })

      it('another link behind the same words is another ask', () => {
        const box = inbox()
        for (const [n, channel] of [[1, 'C0123ABCD'], [2, 'C0999WXYZ']] as const) box.add(post(n, channel, `please review <https://example.com/${n}|this PR> today`))
        expect(box.all()).toHaveLength(2)
      })
    })

    describe('a key that comes later', () => {
      const later = (...hosts: Ticket[]): ReturnType<typeof inbox> => {
        const box = inbox(...hosts)
        box.add(asks(2, 'the export fails'))
        box.add(asks(4, 'it is ABC-123'))
        return box
      }
      const slackTicket = (box: ReturnType<typeof inbox>): Ticket => box.all().find((t) => t.source === 'slack')!

      it('says where a ticket that is not started belongs', () => {
        const box = later(jira(KEY))
        const t = slackTicket(box)
        expect(belongsTo(box.all(), t, NOW)).toBe(KEY)
        const host = takeIn(box.all()[0]!, t, NOW)!
        expect(texts(host)).toEqual(['the export fails', 'it is ABC-123'])
      })

      it.each<[string, Partial<Ticket>]>([
        ['started', STARTED],
        ['done', { done: true }],
        ['split off by the user', { ownTicket: true }]
      ])('not of one that is %s', (_name, over) => {
        const box = later(jira(KEY))
        expect(belongsTo(box.all(), { ...slackTicket(box), ...over }, NOW)).toBeUndefined()
      })

      it('not while its session starts, not with two keys, and not for the same words elsewhere', () => {
        const box = later(jira(KEY))
        expect(belongsTo(box.all(), slackTicket(box), NOW, (id) => id === slackTicket(box).id)).toBeUndefined()
        const two = later(jira(KEY), jira('DEF-4'))
        two.add(asks(5, 'or DEF-4'))
        expect(belongsTo(two.all(), slackTicket(two), NOW)).toBeUndefined()
        const copy: Ticket = { ...slackTicket(box), id: 'copy', slack: { ...slackTicket(box).slack!, channelId: 'C0999WXYZ', permalink: link(4, 0, 'C0999WXYZ') } }
        expect(belongsTo([slackTicket(box), copy], copy, NOW)).toBeUndefined()
      })

      it('a thread that is attached already takes its own ticket in: what a crash between two writes leaves', () => {
        const box = later(jira(KEY))
        const t = slackTicket(box)
        const cut = [takeIn(box.all()[0]!, t, NOW)!, t]
        expect(belongsTo(cut, t, NOW)).toBe(KEY)
        // Also when nothing names the key any more.
        const silent: Ticket = { ...t, description: '', slack: { ...t.slack!, messages: [linked(2, { mentionsMe: true })] } }
        expect(belongsTo([cut[0]!, silent], silent, NOW)).toBe(KEY)
      })
    })

    describe('the hidden ticket of an attached thread', () => {
      const thread = (n: number, channel: string, messages: SlackMessage[]): SlackRef => ({ channel: '#x', author: 'Jane Doe', permalink: link(n, 0, channel), threadTs: ts(0), channelId: channel, messages })
      const own = (id: string, slack: SlackRef, over: Partial<Ticket> = {}): Ticket => ({ ...v11(1, slack.permalink), id, key: id, slack, ...over })

      it('is none beside the ticket that the user gave the thread', () => {
        const ref = thread(2, 'C0123ABCD', [linked(2, { mentionsMe: true })])
        const host = jira(KEY, { linked: [ref] })
        expect(hiddenFor([host, own('mine', ref, { ownTicket: true })], host, ref, NOW)).toBeUndefined()
      })

      it('is made once, says what the thread has, and changes only with it', () => {
        const ref = thread(2, 'C0123ABCD', [linked(2, { text: 'see ABC-123', mentionsMe: true })])
        const host = jira(KEY, { linked: [ref] })
        const hidden = hiddenFor([host], host, ref, NOW)!
        expect(hidden).toMatchObject({ source: 'slack', key: 'SLACK-1', mergedInto: KEY, done: false, title: 'Jane Doe: see ABC-123', slack: { messages: ref.messages } })
        expect(visibleTickets([host, hidden])).toEqual([host])
        expect(hiddenFor([host, hidden], host, ref, NOW + 5)).toBeUndefined()
        const more = { ...ref, messages: [...ref.messages!, linked(4, { mentionsMe: true })] }
        expect(hiddenFor([host, hidden], host, more, NOW + 5)).toMatchObject({ id: hidden.id, key: 'SLACK-1', createdAt: hidden.createdAt, updatedAt: NOW + 5, slack: { messages: more.messages } })
      })

      it('never says that something is finished: the user may open the other one again, and then only that file knows', () => {
        const ref: SlackRef = { ...thread(2, 'C0123ABCD', [linked(2, { mentionsMe: true })]), doneUpTo: ts(2), finished: true }
        expect(isWaiting({ slack: ref, done: false })).toBe(false)
        const host = jira(KEY, { linked: [ref] })
        const [made, gone] = [hiddenFor([host], host, ref, NOW)!, hiddenAs(own('mine', ref), KEY, NOW)]
        expect([made, gone].map((t) => [t.mergedInto, t.slack?.finished, isWaiting(t)])).toEqual([[KEY, undefined, true], [KEY, undefined, true]])
        // Nor of a thread that was attached to it: with that, it may go back into a ticket that has lost it.
        const other: SlackRef = { ...ref, channelId: 'C0999WXYZ', permalink: link(2, 0, 'C0999WXYZ') }
        expect(waitingLinked(hiddenAs(own('mine', ref, { linked: [other] }), KEY, NOW))).toBe(true)
      })

      it('is there also beside a ticket of that thread that is shown: that one may be done, or know less', () => {
        const ref = thread(2, 'C0123ABCD', [linked(1), linked(2, { mentionsMe: true })])
        const host = jira(KEY, { linked: [ref] })
        for (const over of [{ done: true }, { sessionId: 's', mergedInto: KEY }]) {
          const twin = own('slack-C0123ABCD-1700000000.000100', { ...ref, messages: [linked(1)] }, over)
          const hidden = hiddenFor([host, twin], host, ref, NOW)!
          expect(hidden.id).not.toBe(twin.id)
          expect(visibleTickets([twin, hidden]).filter(isWaiting)).toEqual([hidden])
          expect(hiddenFor([host, twin, hidden], host, ref, NOW)).toBeUndefined()
        }
      })

      it('points to the ticket that has the thread now: not to a hidden one with an older copy of it, which would hide it when that is gone', () => {
        const [first, second] = [thread(1, 'C0123ABCD', [linked(1)]), thread(2, 'C0999WXYZ', [linked(2, { mentionsMe: true }), linked(3, { mine: true })])]
        const now2 = { ...second, messages: [...second.messages!, linked(4, { mentionsMe: true })] }
        const host = jira(KEY, { linked: [first, now2] })
        const middle = own('middle', first, { linked: [second], mergedInto: KEY })
        const last = own('last', second, { mergedInto: 'middle' })
        const hidden = hiddenFor([host, middle, last], host, now2, NOW)!
        expect(hidden).toMatchObject({ id: 'last', mergedInto: KEY })
        const alone = visibleTickets([middle, hidden])
        expect(alone.filter(isWaiting).map((t) => t.id)).toContain('last')
      })
    })

    describe('several threads on one ticket, each finished for itself', () => {
      const THREADS = { a: 'C0123ABCD', b: 'C0999WXYZ', c: 'C0777LMNO' }
      type Name = keyof typeof THREADS
      const at0 = (name: Name, n: number, over: Partial<InboxItemInput> = {}): InboxItemInput => ({ ...asks(n, `ABC-123, number ${n}`), permalink: link(n, 0, THREADS[name]), ...over })
      const waits = (t: Ticket): Name[] => (Object.keys(THREADS) as Name[]).filter((name) => (t.linked ?? []).some((ref) => ref.channelId === THREADS[name] && isWaiting({ slack: ref, done: false })))
      /** Two threads that ask, on a ticket that the user then marks done. */
      const finished = (): ReturnType<typeof inbox> => {
        const box = inbox(jira(KEY))
        box.add(at0('a', 1))
        box.add(at0('b', 2))
        expect(waits(box.only())).toEqual(['a', 'b'])
        box.edit(KEY, markDone(box.only(), NOW))
        return box
      }

      it('a new ask in one opens the ticket, and the other stays finished', () => {
        const box = finished()
        expect(box.add(at0('b', 5))).toMatchObject({ change: 'asked', ticket: { done: false } })
        expect(waits(box.only())).toEqual(['b'])
        box.add(at0('b', 6, { ...mine(6) }))
        expect([waits(box.only()), isWaiting(box.only())]).toEqual([[], false])
      })

      it('so does a thread that is attached to it later', () => {
        const box = finished()
        expect(box.add(at0('c', 5)).ticket.done).toBe(false)
        expect(waits(box.only())).toEqual(['c'])
      })

      it('the finished one asks again with its next ask, and is quiet about an older one that is found late', () => {
        const box = finished()
        box.add(at0('b', 5))
        expect(box.add(at0('a', 0)).change).toBe('updated')
        expect(waits(box.only())).toEqual(['b'])
        expect(box.add(at0('a', 7)).change).toBe('asked')
        expect(waits(box.only())).toEqual(['a', 'b'])
      })

      it('up to the last message it had: an older ask is quiet, and that message itself asks when it is marked only later', () => {
        const box = inbox(jira(KEY))
        // Of three messages only the first one asks, as far as the app knows.
        box.add(at0('a', 6, { permalink: link(1, 0, THREADS.a), messages: [linked(1, { text: 'ABC-123', mentionsMe: true }), linked(6)] }))
        box.add(at0('b', 2))
        box.edit(KEY, markDone(box.only(), NOW))
        box.add(at0('b', 7))
        expect(box.add(at0('a', 4)).change).toBe('updated')
        expect(waits(box.only())).toEqual(['b'])
        expect(box.add(at0('a', 6)).change).toBe('asked')
        expect(waits(box.only())).toEqual(['a', 'b'])
      })

      it('goes along finished when its ticket goes into another one', () => {
        const [a, b] = [at0('a', 1, { text: 'the export fails' }), at0('b', 2)]
        const slack = (i: InboxItemInput): SlackRef => applyInboxItem([], i, NOW).ticket.slack!
        const from: Ticket = { ...applyInboxItem([], a, NOW).ticket, slack: { ...slack(a), doneUpTo: ts(1), finished: true }, linked: [slack(b)] }
        expect(waits(takeIn(jira(KEY), from, NOW)!)).toEqual(['b'])
      })

      it('opened by hand it waits for all its unanswered asks again, as the design says', () => {
        const box = finished()
        box.add(at0('b', 5))
        box.edit(KEY, { ...markDone(box.only(), NOW), done: false })
        expect(waits(box.only())).toEqual(['a', 'b'])
      })

      it("the ticket's own thread and an attached one do not wake each other either", () => {
        const TEXT = 'can someone please review the export job before the release goes out today?'
        const post = (n: number, channel: string): InboxItemInput => mention(n, { permalink: link(n, undefined, channel), threadTs: ts(n), text: TEXT, messages: [msg(n, { text: TEXT, mentionsMe: true })] })
        const state = (t: Ticket): boolean[] => [t.slack!, ...(t.linked ?? [])].map((ref) => isWaiting({ slack: ref, done: false }))
        const box = inbox()
        const { id } = box.add(post(1, THREADS.a)).ticket
        box.edit(id, markDone(box.only(), NOW))
        box.add(post(2, THREADS.b))
        expect([box.only().done, state(box.only())]).toEqual([false, [false, true]])
        box.edit(id, markDone(box.only(), NOW))
        box.add(mention(5, { permalink: link(5, 1), threadTs: ts(1), messages: [msg(5, { mentionsMe: true })] }))
        expect([box.only().done, state(box.only())]).toEqual([false, [true, false]])
      })

      it('without a done mark of the user nothing is finished: a sync closes a ticket too', () => {
        // Answered at 2, and at 6 someone said something that asks nobody.
        const known = [linked(1, { text: 'ABC-123', mentionsMe: true }), linked(2, { mine: true }), linked(6)]
        const box = inbox(jira(KEY))
        box.add(at0('a', 6, { text: 'ABC-123', permalink: link(1, 0), messages: known }))
        expect(isWaiting(box.only())).toBe(false)
        box.edit(KEY, { done: true })
        expect(box.add(at0('a', 4, { text: 'and this?', messages: [linked(4, { mentionsMe: true })] }))).toMatchObject({ change: 'asked', ticket: { done: false } })
        // Marked done by the user it covers that ask, as in any thread of a channel.
        const other = inbox(jira(KEY))
        other.add(at0('a', 6, { text: 'ABC-123', permalink: link(1, 0), messages: known }))
        other.edit(KEY, markDone(other.only(), NOW))
        expect(other.add(at0('a', 4, { text: 'and this?', messages: [linked(4, { mentionsMe: true })] }))).toMatchObject({ change: 'updated', ticket: { done: true } })
      })

      it('a finished one that gets a ticket of its own is done there', () => {
        const box = finished()
        box.add(at0('b', 5))
        const { own, rest } = splitOff(box.all(), KEY, { channelId: THREADS.a, threadTs: ts(0) }, NOW)!
        expect([own.done, own.slack?.finished, isWaiting(own), isWaiting(rest!)]).toEqual([true, undefined, false, true])
        expect(inbox(own).add(at0('a', 8))).toMatchObject({ change: 'asked', ticket: { id: own.id, done: false } })
      })
    })

    describe('two tickets for one thread, as version 1.1 made them', () => {
      const old = (n: number, over: Partial<Ticket> = {}): Ticket => v11(n, link(n, 0), { sourceTime: { at: at(n), kind: 'sent' }, ...over })

      it('a done one does not keep the open one from the ticket it is about', () => {
        const [done, open] = [old(1, { done: true }), old(2, { description: 'it is ABC-123' })]
        expect(belongsTo([jira(KEY), done, open], open, NOW)).toBe(KEY)
      })

      it('once the open one went to its Jira ticket, the same report is no news for the started one', () => {
        const box = inbox(jira(KEY), old(1, STARTED), old(2))
        const news = asks(5, 'it is ABC-123')
        const own = box.add(news).ticket
        const host = takeIn(box.all()[0]!, own, NOW)!
        const after = inbox(host, box.all()[1]!, { ...own, mergedInto: KEY })
        expect(after.add(news)).toMatchObject({ change: 'none', ticket: { id: KEY } })
        expect(after.add(asks(6, 'and now?')).ticket.id).toBe(KEY)
      })

      it('my answer counts in both, or the one that is not told would wait for ever', () => {
        const box = inbox(old(1, STARTED), old(2))
        expect(box.add(mention(5, mine(5))).change).toBe('updated')
        expect(box.all().map(isWaiting)).toEqual([false, false])
        expect(box.all()[0]).toMatchObject({ ...STARTED, title: old(1).title })
        expect(box.add(mention(5, mine(5)))).toMatchObject({ change: 'none' })
      })
    })

    describe('a ticket that went into another one', () => {
      const merged = (): ReturnType<typeof inbox> => {
        const box = inbox(jira(KEY))
        const t = applyInboxItem([], asks(2, 'the export fails'), NOW).ticket
        return inbox(takeIn(box.all()[0]!, t, NOW)!, { ...t, key: 'SLACK-7', mergedInto: KEY })
      }

      it('a reply in its thread lands on the one that is left', () => {
        const box = merged()
        const hidden = box.all()[1]
        expect(box.add(asks(4, 'and now?'))).toMatchObject({ change: 'asked', ticket: { id: KEY } })
        expect(texts(box.all()[0]!)).toEqual(['the export fails', 'and now?'])
        expect(box.all()[1]).toBe(hidden)
      })

      it('its key and its id are never used again', () => {
        const box = merged()
        const other = box.add(mention(5, { permalink: link(5), threadTs: ts(5) })).ticket
        expect(other.key).toBe('SLACK-8')
        // The id it would get from its thread belongs to the hidden one.
        const [, hidden] = box.all()
        const gone = inbox({ ...hidden!, slack: { ...hidden!.slack!, permalink: link(9), threadTs: ts(9), messages: [msg(9)] } })
        expect(gone.add(asks(2, 'the export fails')).ticket.id).not.toBe(hidden!.id)
      })

      it('when that one is gone it is a normal ticket, and with news it stays one', () => {
        const box = merged()
        const [host, hidden] = box.all()
        const alone = inbox(hidden!)
        expect(alone.add(asks(4, 'and now?'))).toMatchObject({ change: 'asked', ticket: { id: hidden!.id } })
        expect(alone.only().mergedInto).toBeUndefined()
        // The other one can be read again: it does not know of the new ask, so both are shown until they are one again.
        const both = [host!, alone.only()]
        expect(visibleTickets(both)).toHaveLength(2)
        expect(belongsTo(both, alone.only(), NOW)).toBe(KEY)
        expect(texts(takeIn(host!, alone.only(), NOW)!)).toEqual(['the export fails', 'and now?'])
      })
    })

    describe('a thread gets a ticket of its own ("Show as its own ticket")', () => {
      const AT = { channelId: 'C0123ABCD', threadTs: ts(0) }
      const split = (tickets: Ticket[], id: string, at = AT, now = NOW + 50): { all: Ticket[]; own: Ticket; rest?: Ticket } => {
        const r = splitOff(tickets, id, at, now)!
        const changed = [r.own, ...(r.rest ? [r.rest] : []), ...r.also]
        const all = tickets.map((t) => changed.find((c) => c.id === t.id) ?? t)
        return { all: all.some((t) => t.id === r.own.id) ? all : [...all, r.own], own: r.own, ...(r.rest && { rest: r.rest }) }
      }

      it('one that never had one: a new ticket with all of it, and the other is as it was before', () => {
        const box = inbox(jira(KEY, STARTED))
        box.add(asks(2, 'any news on ABC-123?'))
        const { own, rest, all } = split(box.all(), KEY)
        expect(own).toMatchObject({ source: 'slack', key: 'SLACK-1', ownTicket: true, done: false, title: 'Jane Doe: any news on ABC-123?', description: 'any news on ABC-123?', url: link(2, 0), slack: { ...AT, author: 'Jane Doe' } })
        expect(rest).toEqual({ ...jira(KEY, STARTED), updatedAt: NOW + 50 })
        expect(all.map(isWaiting)).toEqual([false, true])
        expect(TICKET_ID_PATTERN.test(own.id)).toBe(true)
      })

      it('is never attached again: not by a report, by its key, by a sync or at the next launch', () => {
        const box = inbox(jira(KEY))
        box.add(asks(2, 'see ABC-123'))
        const { all, own } = split(box.all(), KEY)
        const after = inbox(...all)
        expect(after.add(asks(2, 'see ABC-123'))).toMatchObject({ change: 'none', ticket: { id: own.id } })
        const { ticket, change } = after.add(asks(4, 'ABC-123, really'))
        expect([change, ticket.id, ticket.ownTicket]).toEqual(['asked', own.id, true])
        expect(belongsTo(after.all(), ticket, NOW)).toBeUndefined()
        expect(planMerges(after.all(), NOW)).toEqual([])
        expect(after.all()[0]?.linked).toBeUndefined()
      })

      it('gives a merged ticket back, with its key, its id and its time; the others of that thread follow it', () => {
        const box = inbox()
        const long = `see ABC-123 ${'and more '.repeat(300)}`.trim()
        const first = box.add(asks(2, long)).ticket
        const host = takeIn(jira(KEY), first, NOW)!
        const twin: Ticket = { ...first, id: 'twin', key: 'SLACK-9', createdAt: NOW + 1, mergedInto: first.id }
        const { all, own } = split([host, { ...first, mergedInto: KEY }, twin], KEY)
        expect(own).toMatchObject({ id: first.id, key: first.key, createdAt: first.createdAt, ownTicket: true })
        expect(own.mergedInto).toBeUndefined()
        expect([own.description, own.slack?.messages?.[0]?.text.length]).toEqual([long, 2000])
        expect(visibleTickets(all).map((t) => t.id)).toEqual([KEY, first.id])
        expect(all.find((t) => t.id === 'twin')?.mergedInto).toBe(first.id)
      })

      it('of a chain only the one thread leaves, and nothing that was hidden comes back with it', () => {
        const post = (id: string, n: number, channelId: string): Ticket => ({ ...v11(n, link(n, undefined, channelId)), id, slack: { ...v11(n, link(n, undefined, channelId)).slack!, channelId, threadTs: ts(n) } })
        const [a, b] = [post('a', 1, 'C0123ABCD'), post('b', 2, 'C0999WXYZ')]
        const both = takeIn(a, b, NOW)!
        const host = takeIn(jira(KEY), both, NOW)!
        const tickets = [host, { ...both, mergedInto: KEY }, { ...b, mergedInto: 'a' }]
        expect(visibleTickets(tickets).map((t) => t.id)).toEqual([KEY])
        const first = split(tickets, KEY, { channelId: 'C0123ABCD', threadTs: ts(1) })
        expect(visibleTickets(first.all).map((t) => t.id)).toEqual([KEY, 'a'])
        expect([first.own.linked, first.rest?.linked?.length]).toEqual([undefined, 1])
        const second = split(tickets, KEY, { channelId: 'C0999WXYZ', threadTs: ts(2) })
        expect(visibleTickets(second.all).map((t) => t.id)).toEqual([KEY, 'b'])
      })

      it('again, after a write that failed in between: the ticket it got is the one, with what it heard since', () => {
        const box = inbox(jira(KEY))
        box.add(asks(2, 'see ABC-123'))
        const [host] = box.all()
        const both = inbox(host!, split(box.all(), KEY).own)
        const own = both.add(asks(4, 'and now?')).ticket
        const again = splitOff(both.all(), KEY, AT, NOW + 90)!
        expect(again.own).toBe(own)
        expect(again.rest?.linked).toBeUndefined()
      })

      it('again, when a hidden ticket of that thread is there too: it follows, and does not take the thread back', () => {
        const box = inbox(jira(KEY))
        box.add(asks(2, 'see ABC-123'))
        const [host] = box.all()
        const own = split(box.all(), KEY).own
        const second: Ticket = { ...own, id: 'second', key: 'SLACK-9', mergedInto: KEY }
        delete second.ownTicket
        const { all } = split([host!, own, second], KEY)
        expect(visibleTickets(all).map((t) => t.id)).toEqual([KEY, own.id])
        expect(all.find((t) => t.id === 'second')?.mergedInto).toBe(own.id)
        const after = inbox(...all)
        expect(after.add(asks(5, 'ABC-123, really')).ticket.id).toBe(own.id)
      })

      it('of a done ticket it is done too, and a new ask brings it back', () => {
        const box = inbox(jira(KEY))
        box.add(asks(2, 'see ABC-123'))
        const { all, own } = split([markDone(box.only(), NOW)], KEY)
        expect(own).toMatchObject({ done: true, slack: { doneUpTo: ts(2) } })
        expect(inbox(...all).add(asks(5, 'again'))).toMatchObject({ change: 'asked', ticket: { id: own.id, done: false } })
      })

      it('of a ticket that a sync closed it is open: the user has not finished anything there', () => {
        const box = inbox(jira(KEY))
        box.add(asks(2, 'see ABC-123'))
        box.add(mention(6, { ...mine(6), messages: [linked(6, { author: 'me', mine: true }), linked(8)] }))
        const { all, own } = split([{ ...box.only(), done: true }], KEY)
        expect([own.done, isWaiting(own)]).toEqual([false, false])
        // An ask from before the last message, found only now.
        expect(inbox(...all).add(asks(7, 'and this?'))).toMatchObject({ change: 'asked', ticket: { id: own.id } })
      })

      it('off a ticket that is shown because the other one is gone: neither of the two goes back there when that one returns', () => {
        const box = inbox(jira(KEY))
        const both = takeIn({ ...jira('ABC-9'), source: 'slack', slack: applyInboxItem([], mention(1, { permalink: link(1, 0, 'C0999WXYZ') }), NOW).ticket.slack! }, box.add(mention(2)).ticket, NOW)!
        const { own, rest } = split([{ ...both, mergedInto: 'gone' }], both.id)
        const D = 'D0123ABCD'
        const talk = (...messages: SlackMessage[]): Ticket => {
          const { ticket } = applyInboxItem([], dm(3, { permalink: link(3, 2, D), messages }), NOW)
          return { ...ticket, mergedInto: 'gone' }
        }
        const reply = msg(3, { threadTs: ts(2) })
        const [two, whole] = [talk(msg(1), msg(2), reply), talk(msg(2), reply)].map((t) => split([t], t.id, { channelId: D, threadTs: ts(2) }))
        expect([own, rest, two!.own, two!.rest, whole!.own].map((t) => t && 'mergedInto' in t)).toEqual([false, false, false, false, false])
      })

      it('a thread that is not there, or that is all there is, is no split', () => {
        const box = inbox(jira(KEY))
        box.add(asks(2, 'see ABC-123'))
        expect(splitOff(box.all(), KEY, { ...AT, threadTs: ts(7) }, NOW)).toBeUndefined()
        expect(splitOff(box.all(), 'nobody', AT, NOW)).toBeUndefined()
        const own = inbox()
        const { ticket } = own.add(asks(2, 'hello'))
        expect(splitOff(own.all(), ticket.id, AT, NOW)).toBeUndefined()
      })

      describe('of a direct message', () => {
        const D = 'D0123ABCD'
        const inThread = (n: number, root: number, over: Partial<SlackMessage> = {}): SlackMessage => msg(n, { threadTs: ts(root), ...over })
        const talk = (messages: SlackMessage[]): InboxItemInput => {
          const last = messages.at(-1)!
          return dm(0, { permalink: link(Number(last.ts.slice(8, 10)), last.threadTs === undefined ? undefined : Number(last.threadTs.slice(8, 10)), D), author: last.author, text: last.text, messages })
        }
        const words = (t: Ticket | undefined): string[] => (t?.slack?.messages ?? []).map((m) => m.text.replace('message ', ''))
        const ROOT = { channelId: D, threadTs: ts(2) }
        /** 1 and 5 outside, and a thread of 2, 3 and 4. */
        const start = (): Ticket[] => {
          const box = inbox()
          box.add(talk([msg(1), msg(2), inThread(3, 2), inThread(4, 2), msg(5)]))
          return box.all()
        }

        it('its messages leave the conversation, the first one too; everything else stays', () => {
          const [before] = start()
          const { own, rest } = split([before!], before!.id, ROOT)
          expect([words(own), words(rest)]).toEqual([['2', '3', '4'], ['1', '5']])
          expect(own).toMatchObject({ ownTicket: true, ownThread: ts(2), title: 'Jane Doe: message 4', url: link(4, 2, D) })
          expect(rest).toMatchObject({ id: before!.id, key: before!.key, title: 'Jane Doe: message 5', description: 'message 1\n\nmessage 5', url: link(5, undefined, D) })
          expect(rest?.ownTicket).toBeUndefined()
        })

        it('the conversation is named after what is left, when the thread had its latest ask', () => {
          const box = inbox()
          box.add(talk([msg(1), msg(2), inThread(3, 2)]))
          const { rest } = split(box.all(), box.only().id, ROOT)
          expect(rest).toMatchObject({ title: 'Jane Doe: message 1', url: link(1, undefined, D), sourceTime: { at: at(1) }, slack: { permalink: link(1, undefined, D), author: 'Jane Doe' } })
        })

        it('later replies go there, and what is outside goes to the conversation, also in one report', () => {
          const { all, own, rest } = split(start(), start()[0]!.id, ROOT)
          const box = inbox(...all)
          const r = box.add(talk([msg(2), inThread(3, 2), inThread(6, 2), msg(7), inThread(8, 5)]))
          const find = (id: string): Ticket | undefined => box.all().find((t) => t.id === id)
          expect([words(find(own.id)), words(find(rest!.id))]).toEqual([['2', '3', '4', '6'], ['1', '5', '7', '8']])
          expect(box.all()).toHaveLength(2)
          expect([r.change, r.also?.length]).toEqual(['asked', 1])
        })

        it('a reply there never starts a ticket for the conversation, and a new message never lands there', () => {
          const { all, own, rest } = split(start(), start()[0]!.id, ROOT)
          const box = inbox(...all)
          box.edit(rest!.id, { done: true })
          expect(box.add(talk([inThread(6, 2)]))).toMatchObject({ change: 'asked', ticket: { id: own.id } })
          expect(box.add(talk([msg(7)]))).toMatchObject({ change: 'new' })
          expect(words(box.all().find((t) => t.id === own.id))).toEqual(['2', '3', '4', '6'])
        })

        it('a done or started one goes on with its thread, as the thread of a channel does', () => {
          const { all, own } = split(start(), start()[0]!.id, ROOT)
          const box = inbox(...all)
          box.edit(own.id, markDone(own, NOW))
          expect(box.add(talk([inThread(3, 2), inThread(4, 2)])).change).toBe('none')
          expect(box.add(talk([inThread(6, 2)]))).toMatchObject({ change: 'asked', ticket: { id: own.id, done: false } })
          box.edit(own.id, STARTED)
          expect(box.add(talk([inThread(8, 2)]))).toMatchObject({ change: 'asked', ticket: { id: own.id, ...STARTED } })
        })

        it('my answers count as before: in the thread for all of it, outside for its first message only', () => {
          const answered = (m: SlackMessage): boolean[] => {
            const { all, own, rest } = split(start(), start()[0]!.id, ROOT)
            const box = inbox(...all)
            box.add(talk([{ ...m, author: 'me', mine: true }]))
            return [own.id, rest!.id].map((id) => isWaiting(box.all().find((t) => t.id === id)!))
          }
          expect(answered(inThread(9, 2))).toEqual([false, true])
          expect(answered(msg(9))).toEqual([true, false])
          const box = inbox()
          box.add(talk([msg(1), msg(2), msg(3, { mine: true })]))
          const { own, rest } = split(box.all(), box.only().id, ROOT)
          expect([isWaiting(own), isWaiting(rest!)]).toEqual([false, false])
        })

        it('my own first message stays in the conversation as well, where it answers what was before it', () => {
          const box = inbox()
          box.add(talk([msg(1), msg(2, { mine: true }), inThread(3, 2)]))
          const { own, rest } = split(box.all(), box.only().id, ROOT)
          expect([words(own), words(rest), isWaiting(own), isWaiting(rest!)]).toEqual([['2', '3'], ['1', '2'], true, false])
        })

        it('when the thread is all that the ticket has, the ticket itself is the one', () => {
          const box = inbox()
          box.add(talk([msg(2), inThread(3, 2)]))
          const before = box.only()
          const { own, rest, all } = split(box.all(), before.id, ROOT)
          expect(own).toEqual({ ...before, ownTicket: true, ownThread: ts(2), updatedAt: NOW + 50 })
          expect(rest).toBeUndefined()
          expect(inbox(...all).add(talk([msg(5)])).change).toBe('new')
          expect(splitOff(all, before.id, ROOT, NOW)).toBeUndefined()
        })

        it('the next launch does not join the two again', () => {
          const { all } = split(start(), start()[0]!.id, ROOT)
          expect(planMerges(all, NOW)).toEqual([])
        })
      })

      it('random conversations: together the two wait exactly when the one did, and have all its messages', () => {
        let splits = 0
        for (let seed = 1; seed <= 1500; seed++) {
          const random = seeded(seed)
          const messages: SlackMessage[] = []
          for (let n = 1; n <= 9; n++) {
            const root = random() < 0.5 && n > 1 ? 1 + Math.floor(random() * (n - 1)) : undefined
            messages.push(msg(n, { ...(random() < 0.35 && { author: 'me', mine: true }), ...(root !== undefined && { threadTs: ts(root) }) }))
          }
          const slack: SlackRef = { channel: 'DM', author: 'Jane Doe', permalink: link(9, undefined, 'D0123ABCD'), threadTs: ts(9), channelId: 'D0123ABCD', messages }
          const before: Ticket = { ...v11(9, link(9, undefined, 'D0123ABCD')), slack }
          const r = splitOff([before], before.id, { channelId: 'D0123ABCD', threadTs: ts(1 + Math.floor(random() * 9)) }, NOW)
          if (!r) continue
          splits++
          const after = [r.own, ...(r.rest ? [r.rest] : [])]
          expect([seed, after.some(isWaiting)]).toEqual([seed, isWaiting(before)])
          const others = after.flatMap((t) => t.slack!.messages!.filter((m) => !m.mine).map((m) => m.ts))
          expect(others.sort()).toEqual(messages.filter((m) => !m.mine).map((m) => m.ts))
          expect(new Set(after.flatMap((t) => t.slack!.messages!.map((m) => m.ts))).size).toBe(messages.length)
        }
        expect(splits).toBeGreaterThan(700)
      })
    })

    it('a direct message with a time but no link, and then with its link, is one ticket', () => {
      const said = [msg(2, { text: 'can you look?' })]
      const box = inbox()
      const first = box.add(dm(2, { permalink: '', text: 'can you look?', messages: said })).ticket
      expect(first.slack?.channelId).toBeUndefined()
      expect(box.add(dm(2, { text: 'can you look?', messages: said }), NOW + 5).change).not.toBe('new')
      expect(box.only()).toMatchObject({ id: first.id, slack: { channelId: 'D0123ABCD', permalink: link(2, undefined, 'D0123ABCD') } })
      expect(box.add(dm(3)).ticket.id).toBe(first.id)
      // My own message is in every ticket of a conversation: it says nothing about which one that is.
      const other = inbox(...box.all().map((t) => ({ ...t, slack: { ...t.slack!, channelId: undefined, permalink: '', messages: [msg(1), msg(5, { mine: true })] } })))
      expect(other.add(dm(6, { messages: [msg(5, { mine: true }), msg(6)] })).change).toBe('new')
    })

    it('the beginning of a known text is known only while its ticket waits', () => {
      const plain = (text: string): InboxItemInput => dm(2, { channel: 'D0123ABCD', permalink: '', text })
      const box = inbox()
      box.add(plain('Good morning, prod is down'), at(10))
      expect(box.add(plain('Good morning'), at(11)).change).toBe('none')
      box.add(dm(20, mine(20)), at(21))
      expect(isWaiting(box.only())).toBe(false)
      expect(box.add(plain('Good morning, prod is down'), at(22)).change).toBe('none')
      expect(box.add(plain('Good morning'), at(23)).change).toBe('asked')
    })
  })

  describe('messages are cleaned before they are kept', () => {
    it('one without a time that can be, or with a time in the future, is left out: it would be the latest for good', () => {
      const odd = ['', '1.1', '1700000003', 'now', '9999999999.000000'].map((bad) => ({ ...msg(3, { mentionsMe: true }), ts: bad }))
      const { ticket } = applyInboxItem([], mention(2, { messages: [msg(1), ...odd, msg(2, { mentionsMe: true })] }), NOW)
      expect(ticket.slack?.messages?.map((m) => m.ts)).toEqual([ts(1), ts(2)])
    })

    it('the message the link points to is always there', () => {
      const { ticket } = applyInboxItem([], mention(2, { messages: [msg(1)], text: 'please look' }), NOW)
      expect(ticket.slack?.messages).toEqual([msg(1), linked(2, { text: 'please look' })])
    })

    it('hidden characters go, line breaks and markup stay, and long texts are cut', () => {
      const text = `one\r\ntwo\x1b[31m <@U1|sam>\u202E ${'x'.repeat(5000)}`
      const [m] = applyInboxItem([], mention(2, { messages: [msg(2, { text, author: 'Jane\n Doe\u202E' })] }), NOW).ticket.slack!.messages!
      expect(m).toMatchObject({ author: 'Jane Doe' })
      expect(m!.text.startsWith('one\ntwo[31m <@U1|sam> xxx')).toBe(true)
      expect(m!.text).toHaveLength(2000)
    })

    it('a link from the future still makes a ticket, without that time', () => {
      const future = 'https://x.slack.com/archives/D0123ABCD/p9999999999000000'
      const { ticket, change } = applyInboxItem([], dm(2, { permalink: future }), NOW)
      expect(change).toBe('new')
      expect(ticket).not.toHaveProperty('sourceTime')
      expect(ticket.slack).not.toHaveProperty('messages')
      expect(isWaiting(ticket)).toBe(true)
      expect(applyInboxItem([ticket], dm(2, { permalink: future }), NOW).change).toBe('none')
    })
  })

  describe('the title', () => {
    it('is the author and the message, plain and short', () => {
      const text = '<@U0123|sam.lee> see <https://example.com/a|the doc> &amp; reply'
      expect(applyInboxItem([], mention(2, { text }), NOW).ticket.title).toBe('Jane Doe: @sam.lee see the doc & reply')
      const long = applyInboxItem([], mention(2, { text: 'x'.repeat(300), author: 'y'.repeat(300) }), NOW).ticket.title
      expect(long).toHaveLength(103)
    })

    it('has only what there is', () => {
      expect(applyInboxItem([], mention(2, { text: '' }), NOW).ticket.title).toBe('Jane Doe')
      expect(applyInboxItem([], mention(2, { author: ' ' }), NOW).ticket.title).toBe('message 2')
      expect(applyInboxItem([], mention(2, { text: '', author: '' }), NOW).ticket.title).toBe('Slack message')
    })
  })
})

describe('applyJiraSync (R15)', () => {
  it('adds new keys and updates the title and status of known ones', () => {
    const known = jira('SHOP-1')
    const { upserts, missing } = applyJiraSync(
      [known],
      { tickets: [entry('SHOP-1', { title: 'Renamed', status: 'In Review' }), entry('SHOP-2')] },
      50
    )
    expect(missing).toEqual([])
    const updated = upserts.find((t) => t.key === 'SHOP-1')
    expect(updated).toMatchObject({ title: 'Renamed', sourceStatus: 'In Review', done: false, updatedAt: 50 })
    expect(upserts.find((t) => t.key === 'SHOP-2')).toMatchObject({ source: 'jira', sourceStatus: 'In Progress', done: false, createdAt: 50 })
  })

  it('does not rewrite tickets that did not change', () => {
    const { upserts } = applyJiraSync([jira('SHOP-1')], { tickets: [entry('SHOP-1')] }, 50)
    expect(upserts).toEqual([])
  })

  it('never marks a ticket done because it is missing; it says so in sourceStatus', () => {
    const { upserts, missing } = applyJiraSync([jira('SHOP-1'), jira('SHOP-2')], { tickets: [entry('SHOP-1')] }, 50)
    expect(missing).toEqual(['SHOP-2'])
    const gone = upserts.find((t) => t.key === 'SHOP-2')
    expect(gone).toMatchObject({ done: false, sourceStatus: NOT_IN_JIRA_LIST })
  })

  it('marks a ticket done only when the sync lists it with a Done-category status', () => {
    const { upserts } = applyJiraSync(
      [jira('SHOP-1'), jira('SHOP-2')],
      { tickets: [entry('SHOP-1', { status: 'Done', statusCategory: 'done' }), entry('SHOP-2', { status: 'Closed' })] },
      50
    )
    expect(upserts.find((t) => t.key === 'SHOP-1')).toMatchObject({ done: true, sourceStatus: 'Done' })
    // A name like "Closed" without a category is not enough.
    expect(upserts.find((t) => t.key === 'SHOP-2')?.done).toBe(false)
  })

  it('never marks a started ticket done: a Done in Jira only shows in sourceStatus (I5)', () => {
    const started = jira('SHOP-1', { sessionId: 's1', worktreePath: '/repos/a/wt' })
    const { upserts } = applyJiraSync([started], { tickets: [entry('SHOP-1', { status: 'Closed', statusCategory: 'done' })] }, 50)
    expect(upserts.find((t) => t.key === 'SHOP-1')).toMatchObject({ done: false, sourceStatus: DONE_IN_JIRA })
  })

  it('never marks a ticket with a live session done, even before its session id is stored (I5)', () => {
    const { upserts } = applyJiraSync([jira('SHOP-1')], { tickets: [entry('SHOP-1', { statusCategory: 'done' })] }, 50, (id) => id === 'SHOP-1')
    expect(upserts.find((t) => t.key === 'SHOP-1')).toMatchObject({ done: false, sourceStatus: DONE_IN_JIRA })
  })

  it('the store merge checks the fresh copy: a ticket started since the list was read is not marked done (I5)', () => {
    const { upserts } = applyJiraSync([jira('SHOP-1')], { tickets: [entry('SHOP-1', { status: 'Done', statusCategory: 'done' })] }, 50)
    const synced = upserts.find((t) => t.key === 'SHOP-1')!
    expect(synced.done).toBe(true)
    const merged = mergeSynced(jira('SHOP-1', { sessionId: 'started-meanwhile' }), synced)
    expect(merged).toMatchObject({ done: false, sourceStatus: DONE_IN_JIRA, sessionId: 'started-meanwhile' })
    expect(mergeSynced(jira('SHOP-1'), synced)).toMatchObject({ done: true, sourceStatus: 'Done' })
  })

  it('never marks a ticket done while an attached thread waits: Done would hide the ask', () => {
    const ask = { ts: '1700000000.000100', author: 'maya', text: 'SHOP-1?', mentionsMe: true }
    const ref = { channel: '#x', author: 'maya', permalink: 'https://x.slack.com/archives/C0123ABCD/p1700000000000100', threadTs: ask.ts, channelId: 'C0123ABCD' }
    const waits = jira('SHOP-1', { linked: [{ ...ref, messages: [ask] }] })
    const answered = jira('SHOP-1', { linked: [{ ...ref, messages: [ask, { ts: '1700000001.000100', author: 'me', text: 'yes', mine: true }] }] })
    const closed = { tickets: [entry('SHOP-1', { status: 'Closed', statusCategory: 'done' as const })] }
    expect(applyJiraSync([waits], closed, 50).upserts).toMatchObject([{ done: false, sourceStatus: DONE_IN_JIRA }])
    const [synced] = applyJiraSync([answered], closed, 50).upserts
    expect(synced).toMatchObject({ done: true })
    // The ask came since the list was read.
    expect(mergeSynced(waits, synced!)).toMatchObject({ done: false, sourceStatus: DONE_IN_JIRA })
  })

  it('closes a ticket without the marks of what was finished: opened by hand, it waits for all its unanswered asks again', () => {
    const ask = (n: number) => ({ ts: `170000000${n}.000100`, author: 'maya', text: 'SHOP-1?', mentionsMe: true })
    const thread = (channelId: string, n: number, over: Partial<SlackRef> = {}): SlackRef => ({
      channel: '#x', author: 'maya', permalink: `https://x.slack.com/archives/${channelId}/p170000000${n}000100`, threadTs: ask(n).ts, channelId, messages: [ask(n)], ...over
    })
    // The first one was finished with the ticket, which the second one opened again; that is answered by now.
    const answered = [ask(2), { ts: '1700000003.000100', author: 'me', text: 'yes', mine: true }]
    const open = jira('SHOP-1', { linked: [thread('C0123ABCD', 1, { doneUpTo: ask(1).ts, finished: true }), thread('C0999WXYZ', 2, { messages: answered })] })
    expect(isWaiting(open)).toBe(false)
    const [synced] = applyJiraSync([open], { tickets: [entry('SHOP-1', { status: 'Closed', statusCategory: 'done' as const })] }, 50).upserts
    for (const closed of [synced!, mergeSynced(open, synced!)]) {
      expect(closed.done).toBe(true)
      expect(isWaiting({ ...closed, done: false })).toBe(true)
      // For a report that opens it again it is still finished: that was the user's own mark.
      expect(closed.linked?.[0]?.doneUpTo).toBe(ask(1).ts)
    }
  })

  it('does not create a ticket that is already done, and does not reopen one the user finished', () => {
    const { upserts } = applyJiraSync(
      [jira('SHOP-1', { done: true })],
      { tickets: [entry('SHOP-1', { statusCategory: 'in-progress' }), entry('SHOP-9', { statusCategory: 'done', status: 'Done' })] },
      50
    )
    expect(upserts.find((t) => t.key === 'SHOP-9')).toBeUndefined()
    expect(upserts.find((t) => t.key === 'SHOP-1')?.done ?? true).toBe(true)
  })

  it('marks nothing missing when the sync says its list may be partial', () => {
    const { upserts, missing } = applyJiraSync([jira('SHOP-1')], { tickets: [], complete: false }, 50)
    expect(missing).toEqual([])
    expect(upserts).toEqual([])
  })

  it('leaves Slack and manual tickets alone', () => {
    const slack = applyInboxItem([], item, 1).ticket
    const { upserts } = applyJiraSync([slack], { tickets: [] }, 50)
    expect(upserts).toEqual([])
  })

  it('never writes repoPath (carry from Task 8)', () => {
    const withRepo = jira('SHOP-1', { repoPath: '/repos/a', worktreePath: '/repos/a/wt', branch: 'b', sessionId: 's' })
    const { upserts } = applyJiraSync([withRepo], { tickets: [entry('SHOP-1', { title: 'New title' }), entry('SHOP-2')] }, 50)
    const created = upserts.find((t) => t.key === 'SHOP-2')
    expect(created).not.toHaveProperty('repoPath')
    // The pure result may carry the old repoPath of a known ticket, but the store merge takes only synced fields:
    const merged = mergeSynced({ ...withRepo, repoPath: '/repos/trusted' }, { ...upserts.find((t) => t.key === 'SHOP-1')!, repoPath: '/etc' })
    expect(merged.repoPath).toBe('/repos/trusted')
    expect(merged).toMatchObject({ title: 'New title', worktreePath: '/repos/a/wt', branch: 'b', sessionId: 's' })
  })
})

describe('applyJiraSync: when a ticket was created or assigned', () => {
  const NOW = Date.UTC(2026, 11, 22, 12)
  const CREATED = '2026-12-01T09:30:00.000+0530'
  const ASSIGNED = '2026-12-19T14:02:00.000Z'
  const created = { at: Date.UTC(2026, 11, 1, 4), kind: 'created' as const }
  const assigned = { at: Date.UTC(2026, 11, 19, 14, 2), kind: 'assigned' as const }
  const sync = (known: Ticket[], over: Partial<JiraSyncInput['tickets'][number]>) => applyJiraSync(known, { tickets: [entry('ABC-1', over)] }, NOW).upserts

  it('a new ticket has the assigned time, else the created one, else none', () => {
    expect(sync([], { created: CREATED, assigned: ASSIGNED })[0]?.sourceTime).toEqual(assigned)
    expect(sync([], { created: CREATED })[0]?.sourceTime).toEqual(created)
    expect(sync([], {})[0]).not.toHaveProperty('sourceTime')
  })

  it('a time that cannot be is left out, and the next best one is used', () => {
    expect(sync([], { created: 'last week' })[0]).not.toHaveProperty('sourceTime')
    expect(sync([], { created: CREATED, assigned: '2027-01-01T00:00:00Z' })[0]?.sourceTime).toEqual(created)
  })

  it('no ticket is assigned before it exists: such a time is not believed', () => {
    expect(sync([], { created: CREATED, assigned: '1970-01-21T19:24:17.559Z' })[0]?.sourceTime).toEqual(created)
    expect(sync([], { created: CREATED, assigned: '2026-12-01T03:59:59.999Z' })[0]?.sourceTime).toEqual(created)
    // Assigned as it was created is fine, and so is an assigned time with nothing to compare it with.
    expect(sync([], { created: CREATED, assigned: CREATED })[0]?.sourceTime).toEqual({ ...created, kind: 'assigned' })
    expect(sync([], { assigned: ASSIGNED })[0]?.sourceTime).toEqual(assigned)
    expect(sync([jira('ABC-1', { sourceTime: assigned })], { created: CREATED, assigned: '1970-01-21T19:24:17.559Z' })).toEqual([])
  })

  it('a known ticket that only gains its time keeps its updatedAt', () => {
    expect(sync([jira('ABC-1')], { created: CREATED })).toEqual([{ ...jira('ABC-1'), sourceTime: created }])
    expect(sync([jira('ABC-1', { sourceTime: created })], { created: CREATED, assigned: ASSIGNED })).toEqual([{ ...jira('ABC-1'), sourceTime: assigned }])
  })

  it('the same time again changes nothing', () => {
    expect(sync([jira('ABC-1', { sourceTime: { ...created } })], { created: CREATED })).toEqual([])
    expect(sync([jira('ABC-1', { sourceTime: { ...assigned } })], { created: CREATED, assigned: ASSIGNED })).toEqual([])
  })

  it('without a time in the sync, the stored one stays', () => {
    expect(sync([jira('ABC-1', { sourceTime: assigned })], {})).toEqual([])
    expect(sync([jira('ABC-1', { sourceTime: created })], { title: 'Renamed' })[0]).toMatchObject({ title: 'Renamed', sourceTime: created })
  })

  it('a created time never replaces an assigned one: only one of the two ways to read Jira knows it', () => {
    expect(sync([jira('ABC-1', { sourceTime: assigned })], { created: CREATED })).toEqual([])
    expect(sync([jira('ABC-1', { sourceTime: assigned })], { created: CREATED, title: 'Renamed' })[0]).toMatchObject({ title: 'Renamed', sourceTime: assigned })
    const synced = { ...jira('ABC-1'), sourceTime: created }
    expect(mergeSynced(jira('ABC-1', { sourceTime: assigned }), synced).sourceTime).toEqual(assigned)
  })

  it('a later assignment replaces an earlier one', () => {
    const again = '2026-12-21T08:00:00.000Z'
    expect(sync([jira('ABC-1', { sourceTime: assigned })], { assigned: again })[0]?.sourceTime).toEqual({ at: Date.parse(again), kind: 'assigned' })
  })

  it('the store merge takes the time onto the fresh copy, and never turns its updatedAt back', () => {
    const [synced] = sync([jira('ABC-1')], { created: CREATED })
    const startedMeanwhile = jira('ABC-1', { sessionId: 's', updatedAt: NOW - 5 })
    expect(mergeSynced(startedMeanwhile, synced!)).toEqual({ ...startedMeanwhile, sourceTime: created })
    const [renamed] = sync([jira('ABC-1')], { title: 'Renamed' })
    expect(mergeSynced(startedMeanwhile, renamed!)).toMatchObject({ title: 'Renamed', updatedAt: NOW })
    expect(mergeSynced({ ...startedMeanwhile, updatedAt: NOW + 5 }, renamed!)).toMatchObject({ title: 'Renamed', updatedAt: NOW + 5 })
  })
})

describe('applyJiraSync: the app’s own words are no news (audit B4)', () => {
  it('a ticket that only gains "Not in your open Jira list" keeps its updatedAt', () => {
    expect(applyJiraSync([jira('ABC-1')], { tickets: [] }, 50).upserts).toEqual([jira('ABC-1', { sourceStatus: NOT_IN_JIRA_LIST })])
  })

  it('a started ticket that only gains "Done in Jira" keeps it too, also when it was started since the list was read', () => {
    const over = { status: 'Closed', statusCategory: 'done' as const }
    const started = jira('ABC-1', { sessionId: 's1' })
    expect(applyJiraSync([started], { tickets: [entry('ABC-1', over)] }, 50).upserts).toEqual([{ ...started, sourceStatus: DONE_IN_JIRA }])
    const [closed] = applyJiraSync([jira('ABC-1')], { tickets: [entry('ABC-1', over)] }, 50).upserts
    expect(closed).toMatchObject({ done: true, updatedAt: 50 })
    expect(mergeSynced(started, closed!)).toEqual({ ...started, sourceStatus: DONE_IN_JIRA })
  })

  it('a status from Jira is news', () => {
    expect(applyJiraSync([jira('ABC-1')], { tickets: [entry('ABC-1', { status: 'In Review' })] }, 50).upserts[0]?.updatedAt).toBe(50)
  })
})

describe('applyJiraSync ids and matching (R17)', () => {
  it('gives two new keys that collapse to the same id different ids', () => {
    const { upserts } = applyJiraSync([], { tickets: [entry('A B'), entry('A_B')] }, 7)
    const ids = upserts.map((t) => t.id)
    expect(new Set(ids).size).toBe(2)
    expect(ids.every((id) => TICKET_ID_PATTERN.test(id))).toBe(true)
  })

  it("never gives a synced ticket the pinned Watcher item's id (M3)", () => {
    const { upserts } = applyJiraSync([], { tickets: [entry('watcher'), entry('Watcher')] }, 7)
    expect(upserts.map((t) => t.id)).not.toContain('watcher')
    expect(upserts.map((t) => t.id).every((id) => TICKET_ID_PATTERN.test(id))).toBe(true)
  })

  it('matches existing tickets by key case-insensitively, and never duplicates a manual ticket', () => {
    const manual: Ticket = { id: 'm1', source: 'manual', key: 'SHOP-5', title: 'mine', createdAt: 1, updatedAt: 1, done: false }
    const { upserts } = applyJiraSync([jira('SHOP-1'), manual], { tickets: [entry('shop-1', { title: 'Lower' }), entry('shop-5')] }, 50)
    expect(upserts.filter((t) => t.key.toLowerCase() === 'shop-1')).toHaveLength(1)
    expect(upserts.find((t) => t.key.toLowerCase() === 'shop-1')?.id).toBe('SHOP-1')
    expect(upserts.some((t) => t.key.toLowerCase() === 'shop-5')).toBe(false)
  })
})

describe('hidden characters (bidi and Unicode tags)', () => {
  it('are stripped from Slack titles and descriptions and from Jira titles', () => {
    const slack = applyInboxItem([], { ...item, text: 'hello\u202E world\u{E0041}' }, 1).ticket
    expect(slack.title).not.toMatch(/[\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}]/u)
    expect(slack.description).toBe('hello world')
    const { upserts } = applyJiraSync([], { tickets: [{ key: 'A-1', title: 'T\u202Eitle\u{E0041}', status: 'To Do', url: 'https://x.atlassian.net/browse/A-1', updated: 'n' }] }, 1)
    expect(upserts[0]?.title).toBe('Title')
  })
})
