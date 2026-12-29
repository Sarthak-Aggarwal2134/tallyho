// By which path could a tag disappear without the user? One row for everything that changes a ticket (section 11 of
// docs/specs/2026-12-22-real-data-design.md). inboxSimulation.test.ts plays the same at random.
import { describe, expect, it } from 'vitest'
import { visibleTickets } from '@shared/sameWork'
import { isWaiting } from '@shared/slackThread'
import type { SlackMessage, SlackRef, Ticket, Todo } from '@shared/ticket'
import { isTodo, reopened, todoLabel, withTodo } from '@shared/todo'
import type { JiraSyncInput } from '../../src/main/server/mcpTools'
import { planMerges } from '../../src/main/store/mergeDuplicates'
import { applyInboxItem, applyJiraSync, DONE_IN_JIRA, mergeSynced } from '../../src/main/watcher/inbox'
import { hiddenAs, hiddenFor, splitOff, takeIn } from '../../src/main/watcher/joining'
import { markDone } from '../../src/main/watcher/slackTicket'

const NOW = 1_700_100_000_000
const CHANNEL = 'C0123ABCD'
const OTHER = 'C0999WXYZ'
const DM = 'D0123ABCD'
const ts = (n: number): string => `${1_700_000_000 + n}.000100`
const link = (channelId: string, n: number, root?: number): string => `https://x.slack.com/archives/${channelId}/p${ts(n).replace('.', '')}${root === undefined ? '' : `?thread_ts=${ts(root)}&cid=${channelId}`}`
const said = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(n), author: 'Jane Doe', text: `message ${n}`, ...over })
const asks = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => said(n, { mentionsMe: true, ...over })
const mine = (n: number, over: Partial<SlackMessage> = {}): SlackMessage => said(n, { author: 'Sam Roe', mine: true, ...over })

const ref = (channelId: string, messages: SlackMessage[], over: Partial<SlackRef> = {}): SlackRef => {
  const root = Number(messages[0]!.ts.slice(0, 10)) - 1_700_000_000
  return { channel: '#x', channelId, author: 'Jane Doe', permalink: link(channelId, root), threadTs: ts(root), messages, readAt: 5, ...over }
}
const slack = (id: string, channelId: string, messages: SlackMessage[], over: Partial<Ticket> = {}): Ticket => ({
  id, source: 'slack', key: id.toUpperCase(), title: `Jane Doe: ${messages[0]!.text}`, description: messages[0]!.text, slack: ref(channelId, messages), createdAt: 10, updatedAt: 10, done: false, ...over
})
const jira = (over: Partial<Ticket> = {}): Ticket => ({ id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'Refunds', sourceStatus: 'To Do', createdAt: 1, updatedAt: 1, done: false, ...over })
const tag = (...n: number[]): Todo => ({ at: 5, messages: n.map(ts) })
const WHOLE: Todo = { at: 5 }
const report = (channelId: string, messages: SlackMessage[], root?: number) => {
  const last = messages.at(-1)!
  return { channel: '#x', author: last.author, permalink: link(channelId, Number(last.ts.slice(0, 10)) - 1_700_000_000, root), threadTs: '', text: last.text, messages }
}
const list = (over: Partial<JiraSyncInput['tickets'][number]> = {}): JiraSyncInput => ({ tickets: [{ key: 'ABC-1', title: 'Refunds', status: 'To Do', statusCategory: 'todo', url: 'https://x.atlassian.net/browse/ABC-1', updated: '', ...over }] })
const kept = (t: Ticket | undefined): string[] => (t?.slack?.messages ?? []).map((m) => m.ts)

describe('the user', () => {
  it('marks it done: it is ticked, and out of To do; undone, it is there as it was', () => {
    const t = slack('s', CHANNEL, [asks(1), asks(2)], { todo: tag(1) })
    const done = markDone(t, NOW)
    expect(done).toMatchObject({ done: true, ticked: tag(1) })
    expect(done).not.toHaveProperty('todo')
    expect(withTodo(done, true, NOW + 1)).toMatchObject({ done: false, todo: tag(1) })
    // Started or resumed instead, it is open again without the tag: the session manager changes only `done`.
    const resumed: Ticket = { ...done, done: false, sessionId: 's' }
    expect(isTodo(resumed)).toBe(false)
    expect(markDone(resumed, NOW)).not.toHaveProperty('ticked')
    // Two quick clicks are one tick.
    expect(markDone(done, NOW + 1).ticked).toEqual(tag(1))
  })
})

describe('a check', () => {
  it.each<[string, Todo]>([['on the ticket', WHOLE], ['on a message', tag(1)]])('brings news to a ticket with a tag %s, which stays as it is', (_name, todo) => {
    const t = slack('s', CHANNEL, [asks(1)], { todo })
    for (const messages of [[asks(2, { threadTs: ts(1) })], [mine(2, { threadTs: ts(1) })], [asks(1, { text: 'edited' })]]) {
      const { ticket, change } = applyInboxItem([t], report(CHANNEL, messages, 1), NOW)
      expect(change).not.toBe('none')
      expect(ticket.todo).toEqual(todo)
    }
    // Texts without a time, in a ticket that holds such ones.
    const texts: Ticket = { ...t, slack: { channel: '#x', author: 'Jane Doe', permalink: '', threadTs: '', textAt: 7 }, todo: WHOLE }
    expect(applyInboxItem([texts], { channel: '#x', author: 'Jane Doe', permalink: '', threadTs: '', text: 'one more thing' }, NOW).ticket).toMatchObject({ id: 's', todo: WHOLE })
  })

  it('brings more messages than a ticket keeps: a tagged one stays, one whose tag was taken off goes', () => {
    const t = slack('s', CHANNEL, Array.from({ length: 20 }, (_, n) => said(n + 1)))
    const many = report(CHANNEL, Array.from({ length: 30 }, (_, n) => said(n + 21, { threadTs: ts(1) })), 1)
    expect(kept(applyInboxItem([t], many, NOW).ticket)).not.toContain(ts(5))
    const { ticket } = applyInboxItem([{ ...t, todo: tag(5) }], many, NOW)
    expect(kept(ticket)).toContain(ts(5))
    // And once more, which changes nothing.
    expect(applyInboxItem([ticket], many, NOW).change).toBe('none')
    const news = report(CHANNEL, [said(60, { threadTs: ts(1) })], 1)
    const later = applyInboxItem([withTodo(ticket, false, NOW, ts(5))], news, NOW).ticket
    expect(kept(later)).not.toContain(ts(5))
    expect(later.slack?.leftOut).toContain(ts(5))
    // Taken out with one press it can come back with the next: so it stays, also in the same report again.
    const out = applyInboxItem([withTodo(ticket, false, NOW)], news, NOW).ticket
    expect(kept(out)).toContain(ts(5))
    expect(applyInboxItem([out], news, NOW).change).toBe('none')
  })

  it('and none of a thread goes for the many that are tagged in another thread of the ticket', () => {
    const long = Array.from({ length: 20 }, (_, n) => said(n + 1))
    const other = Array.from({ length: 12 }, (_, n) => 100 + n)
    const host = jira({ linked: [ref(CHANNEL, long), ref(OTHER, other.map((n) => said(n)))], todo: tag(5, ...other) })
    const { ticket } = applyInboxItem([host], report(CHANNEL, Array.from({ length: 30 }, (_, n) => said(n + 21, { threadTs: ts(1) })), 1), NOW)
    expect(ticket.linked?.[0]?.messages?.map((m) => m.ts)).toContain(ts(5))
  })

  it('the same while it is done: a tick that is undone finds its message', () => {
    const done = markDone(slack('s', CHANNEL, Array.from({ length: 20 }, (_, n) => said(n + 1)), { todo: tag(5) }), 20)
    const { ticket } = applyInboxItem([done], report(CHANNEL, Array.from({ length: 30 }, (_, n) => said(n + 21, { threadTs: ts(1) })), 1), NOW)
    expect(ticket.done).toBe(true)
    expect(kept(withTodo(ticket, true, NOW))).toContain(ts(5))
  })

  it('and an older tick changes nothing about it: what one press took out can still come back', () => {
    const t = slack('s', CHANNEL, Array.from({ length: 20 }, (_, n) => said(n + 1)), { todo: tag(5), ticked: tag(7) })
    const { ticket } = applyInboxItem([withTodo(t, false, NOW)], report(CHANNEL, Array.from({ length: 30 }, (_, n) => said(n + 21, { threadTs: ts(1) })), 1), NOW)
    expect(kept(ticket)).toEqual(expect.arrayContaining([ts(5), ts(7)]))
    // A split goes on giving it back, so it is needed there.
    const long = jira({ linked: [ref(CHANNEL, Array.from({ length: 40 }, (_, n) => said(n + 1)))], todo: tag(5), ticked: tag(7) })
    const own = splitOff([withTodo(long, false, NOW)], 'ABC-1', { channelId: CHANNEL, threadTs: ts(1) }, NOW)!.own
    expect(kept(own)).toEqual(expect.arrayContaining([ts(5), ts(7)]))
    expect(withTodo(own, true, NOW).todo).toEqual(tag(5))
  })

  it('and also in a thread that is attached, and in its hidden ticket', () => {
    const host = jira({ linked: [ref(CHANNEL, Array.from({ length: 20 }, (_, n) => asks(n + 1)))], todo: tag(5) })
    const many = report(CHANNEL, Array.from({ length: 30 }, (_, n) => said(n + 21, { threadTs: ts(1) })), 1)
    const { ticket } = applyInboxItem([host], many, NOW)
    const its = (t: Ticket | undefined): string[] => (t?.linked?.[0]?.messages ?? []).map((m) => m.ts)
    expect(its(ticket)).toContain(ts(5))
    expect(ticket.todo).toEqual(tag(5))
    const hidden = hiddenFor([ticket], ticket, ticket.linked![0]!, NOW, many)!
    expect(kept(hidden)).toEqual(its(ticket))
    // It says the same already, so it is not written at each report; nor when the tag is only noted.
    expect(hiddenFor([ticket, hidden], ticket, ticket.linked![0]!, NOW, many)).toBeUndefined()
    for (const over of [markDone(host, 20), withTodo(host, false, 20)]) {
      const { ticket: now } = applyInboxItem([over], many, NOW)
      const its = hiddenFor([now], now, now.linked![0]!, NOW, many)!
      expect(kept(its)).toEqual((now.linked![0]!.messages ?? []).map((m) => m.ts))
      expect(kept(its)).toContain(ts(5))
      expect(hiddenFor([now, its], now, now.linked![0]!, NOW, many)).toBeUndefined()
    }
  })

  it('opens a done ticket again: what was ticked there stays ticked, and it waits for a reply', () => {
    const done = markDone(slack('s', CHANNEL, [asks(1)], { todo: tag(1) }), 20)
    const { ticket, change } = applyInboxItem([done], report(CHANNEL, [asks(2, { threadTs: ts(1) })], 1), NOW)
    expect([change, isWaiting(ticket), isTodo(ticket)]).toEqual(['asked', true, false])
    const host = markDone(jira({ linked: [ref(CHANNEL, [asks(1)])], todo: WHOLE }), 20)
    const again = applyInboxItem([host], report(CHANNEL, [asks(2, { threadTs: ts(1) })], 1), NOW).ticket
    expect([again.id, isWaiting(again), isTodo(again)]).toEqual(['ABC-1', true, false])
    // Without an ask it stays done, and the tick can still be undone.
    expect(applyInboxItem([done], report(CHANNEL, [said(2, { threadTs: ts(1) })], 1), NOW).ticket).toMatchObject({ done: true, ticked: tag(1) })
  })
})

describe('a Jira sync', () => {
  const closed = list({ status: 'Done', statusCategory: 'done' })
  it('keeps the tag when Jira says something else, or nothing', () => {
    const t = jira({ todo: WHOLE })
    for (const input of [list({ title: 'Refunds fail' }), list({ status: 'In Review' }), { tickets: [] }]) {
      const [synced] = applyJiraSync([t], input, NOW).upserts
      expect(synced).toMatchObject({ todo: WHOLE, done: false })
      expect(mergeSynced(t, synced!).todo).toEqual(WHOLE)
    }
  })
  it('does not close a ticket in To do: it would be gone from there. It says "Done in Jira", and closes once the tag is off', () => {
    const t = jira({ todo: WHOLE })
    const [synced] = applyJiraSync([t], closed, NOW).upserts
    expect(synced).toMatchObject({ done: false, sourceStatus: DONE_IN_JIRA, todo: WHOLE })
    // Tagged since the list was read.
    const [before] = applyJiraSync([jira()], closed, NOW).upserts
    expect(mergeSynced(t, before!)).toMatchObject({ done: false, sourceStatus: DONE_IN_JIRA, todo: WHOLE })
    expect(applyJiraSync([withTodo(synced!, false, NOW)], closed, NOW).upserts).toMatchObject([{ done: true }])
    // What the user ticked before a report opened it is not what the sync closes.
    for (const by of [applyJiraSync([jira({ ticked: tag(1) })], closed, NOW).upserts[0]!, mergeSynced(jira({ ticked: tag(1) }), before!)]) expect(by).toMatchObject({ done: true, sourceStatus: 'Done' })
    expect(applyJiraSync([jira({ ticked: tag(1) })], closed, NOW).upserts[0]).not.toHaveProperty('ticked')
    expect(mergeSynced(jira({ ticked: tag(1) }), before!)).not.toHaveProperty('ticked')
  })
  it('does not close one that the user has opened again, as long as Jira says done; once Jira had it open, it does', () => {
    const sync = (t: Ticket, input: JiraSyncInput): Ticket => {
      const { upserts: [synced], says } = applyJiraSync([t], input, NOW)
      return synced ? mergeSynced(t, synced, undefined, says.get(t.id)) : t
    }
    const done = sync(jira(), closed)
    expect(done).toMatchObject({ done: true, sourceStatus: 'Done' })
    let t = reopened(done, NOW)
    for (const input of [closed, closed, { tickets: [] }, closed]) {
      t = sync(t, input)
      expect(t).toMatchObject({ done: false, reopened: true })
    }
    expect(t.sourceStatus).toBe(DONE_IN_JIRA)
    t = sync(t, list())
    expect(t).toMatchObject({ done: false, sourceStatus: 'To Do' })
    expect(t).not.toHaveProperty('reopened')
    expect(sync(t, closed).done).toBe(true)
    // Also when only that note is left to go, and when it was opened after the list was read.
    expect(sync(jira({ url: 'https://x.atlassian.net/browse/ABC-1', reopened: true }), list())).not.toHaveProperty('reopened')
    for (const read of [jira(), jira({ sourceStatus: 'In Review', done: true })]) {
      const { upserts: [synced], says } = applyJiraSync([read], closed, NOW)
      expect(mergeSynced(reopened(done, NOW), synced!, undefined, says.get('ABC-1'))).toMatchObject({ done: false, reopened: true })
    }
  })
})

describe('a merge', () => {
  const from = slack('s2', CHANNEL, [asks(3)], { slack: { ...ref(CHANNEL, [asks(3), said(4)]), permalink: link(CHANNEL, 3, 1), threadTs: ts(1) } })
  const into = slack('s1', CHANNEL, [asks(1)])

  it.each<[string, Todo | undefined, Todo | undefined, Todo | undefined]>([
    ['neither is tagged', undefined, undefined, undefined],
    ['the one that goes, on a message', undefined, tag(3), tag(3)],
    ['the one that goes, as a whole', undefined, WHOLE, WHOLE],
    ['the one that stays', tag(1), undefined, tag(1)],
    ['both, on messages: the older time', { at: 9, messages: [ts(1)] }, tag(3), tag(1, 3)],
    ['both, one as a whole', WHOLE, { at: 9, messages: [ts(3)] }, { ...tag(3), whole: true }]
  ])('%s', (_name, a, b, both) => {
    const [x, y] = [{ ...into, ...(a && { todo: a }) }, { ...from, ...(b && { todo: b }) }]
    const taken = takeIn(x, y, NOW)!
    expect(taken.todo).toEqual(both)
    expect('todo' in taken).toBe(both !== undefined)
    // A tag never keeps two tickets apart, and says nothing about whether one waits.
    expect(planMerges([x, y], NOW)).toEqual([{ from: 's2', into: 's1' }])
    expect({ ...taken, todo: undefined }).toEqual({ ...takeIn(into, from, NOW), todo: undefined })
  })

  it('into a Jira ticket, also one with a session: the tag goes along, and the hidden ticket shows nothing', () => {
    for (const host of [jira(), jira({ sessionId: 's', branch: 'b' })]) {
      const t = slack('s1', CHANNEL, [asks(1, { text: 'see ABC-1' })], { todo: tag(1) })
      const taken = takeIn(host, t, NOW)!
      expect(taken).toMatchObject({ id: 'ABC-1', todo: tag(1), linked: [{ channelId: CHANNEL }] })
      const hidden = hiddenAs(t, 'ABC-1', NOW)
      expect(visibleTickets([taken, hidden]).map((x) => x.id)).toEqual(['ABC-1'])
    }
  })

  it('what one press took out of the other one is not given back after it: the ticket is about more now', () => {
    const out = withTodo(slack('s1', CHANNEL, [asks(1)], { todo: tag(1), updatedAt: 99 }), false, NOW)
    expect(out).toHaveProperty('takenOut')
    const taken = takeIn(out, { ...from, id: 's2' }, NOW)!
    expect(taken.updatedAt).toBe(out.updatedAt)
    expect(taken).not.toHaveProperty('takenOut')
  })

  it('into a done ticket: it is open again for the tag, and what was finished or ticked there stays so', () => {
    const host = markDone(jira({ linked: [ref(OTHER, [asks(7)])], todo: tag(7) }), 20)
    const answered = slack('s1', CHANNEL, [asks(1, { text: 'see ABC-1' }), mine(2)], { todo: tag(1) })
    const taken = takeIn(host, answered, NOW)!
    expect([taken.done, isWaiting(taken), taken.todo]).toEqual([false, false, tag(1)])
    expect(taken.linked?.[0]).toMatchObject({ channelId: OTHER, finished: true })
    // Without a tag it stays done, and its own tick can be undone.
    expect(takeIn(host, withTodo(answered, false, NOW), NOW)).toMatchObject({ done: true, ticked: tag(7) })
    // One that waits opens it, and does not bring back what was ticked.
    const waits = takeIn(host, slack('s1', CHANNEL, [asks(1, { text: 'see ABC-1' })]), NOW)!
    expect([waits.done, isWaiting(waits), waits.todo]).toEqual([false, true, undefined])
  })

  it('keeps the tagged messages of both, when together they have more than a ticket keeps', () => {
    const [a, b] = [slack('s1', DM, Array.from({ length: 28 }, (_, n) => said(n + 1)).concat(mine(40)), { todo: tag(4) }), slack('s2', DM, Array.from({ length: 28 }, (_, n) => said(n + 50)).concat(mine(90)), { todo: tag(52) })]
    const taken = takeIn(a, b, NOW)!
    expect(kept(taken)).toEqual(expect.arrayContaining([ts(4), ts(52)]))
    expect(taken.todo).toEqual(tag(4, 52))
  })
})

describe('a thread that gets a ticket of its own', () => {
  const AT = { channelId: CHANNEL, threadTs: ts(1) }

  it.each<[string, Todo | undefined, Todo | undefined, Todo | undefined]>([
    ['no tag', undefined, undefined, undefined],
    ['on the ticket: it stays there', WHOLE, undefined, WHOLE],
    ['on a message of the thread: it goes along', tag(1), tag(1), undefined],
    ['on one of another thread: it stays', tag(7), undefined, tag(7)],
    ['on all three', { ...tag(1, 7), whole: true }, tag(1), { ...tag(7), whole: true }]
  ])('an attached one, %s', (_name, todo, own, rest) => {
    const host = jira({ linked: [ref(CHANNEL, [asks(1), mine(2, { threadTs: ts(1) })]), ref(OTHER, [asks(7)])], ...(todo && { todo }) })
    // The hidden ticket still has a tag from before it went in, which the user took off since.
    const before = hiddenAs(slack('s1', CHANNEL, [asks(1)], { todo: tag(1) }), 'ABC-1', 20)
    for (const tickets of [[host], [host, before]]) {
      const r = splitOff(tickets, 'ABC-1', AT, NOW)!
      expect(r.own.todo).toEqual(own)
      expect(r.rest?.todo).toEqual(rest)
      for (const t of [r.own, r.rest!]) expect('todo' in t).toBe(t.todo !== undefined)
    }
  })

  it('that it has already, since the second write failed: the tags of both are there', () => {
    const host = jira({ linked: [ref(CHANNEL, [asks(1), asks(2)])], todo: tag(1) })
    const own = splitOff([jira({ linked: host.linked, todo: tag(2) })], 'ABC-1', AT, NOW)!.own
    expect(splitOff([host, own], 'ABC-1', AT, NOW)).toMatchObject({ own: { id: own.id, todo: { at: 5, messages: [ts(2), ts(1)] } } })
  })

  it('and that the user had finished: tagged since then, it is open', () => {
    const host = jira({ linked: [ref(CHANNEL, [asks(1)], { finished: true, doneUpTo: ts(1) }), ref(OTHER, [asks(7)])] })
    expect(splitOff([host], 'ABC-1', AT, NOW)?.own.done).toBe(true)
    const later = splitOff([{ ...host, todo: tag(1) }], 'ABC-1', AT, NOW)!.own
    expect(later).toMatchObject({ done: false, todo: tag(1) })
    // What was finished stays so: nobody waits there, until something new is asked.
    expect(isWaiting(later)).toBe(false)
    expect(isWaiting(applyInboxItem([later], report(CHANNEL, [asks(2, { threadTs: ts(1) })], 1), NOW).ticket)).toBe(true)
    // The same when it had that ticket already, and it was done.
    const done = markDone(splitOff([host], 'ABC-1', AT, NOW)!.own, 20)
    const again = splitOff([{ ...host, todo: tag(1) }, done], 'ABC-1', AT, NOW)!.own
    expect([again.id, again.done, again.todo, isWaiting(again)]).toEqual([done.id, false, tag(1), false])
    // Of a done ticket nothing is in To do, so the thread is not either. Each can undo the tick of what it has.
    const over = splitOff([markDone({ ...host, todo: tag(1, 7) }, 20)], 'ABC-1', AT, NOW)!
    expect([over.own.done, over.own.todo, over.own.ticked, over.rest?.ticked]).toEqual([true, undefined, tag(1), tag(7)])
    expect(todoLabel(withTodo(over.rest!, true, NOW + 1))).toBe('message 7')
  })

  it('what one press took out is given back by the next, in each of the two what it has', () => {
    const host = withTodo(jira({ linked: [ref(CHANNEL, [asks(1)]), ref(OTHER, [asks(7)])], todo: tag(1, 7) }), false, 20)
    const r = splitOff([host], 'ABC-1', AT, NOW)!
    expect([r.own, r.rest!].map((t) => withTodo(t, true, NOW + 1).todo)).toEqual([tag(1), tag(7)])
  })

  describe('and that has its ticket already', () => {
    const both = ref(CHANNEL, [asks(1), said(2, { threadTs: ts(1) })])
    const own = (over: Partial<Ticket> = {}): Ticket => ({ ...splitOff([jira({ linked: [both] })], 'ABC-1', AT, 20)!.own, ...over })
    const again = (host: Partial<Ticket>, its: Ticket): Ticket => splitOff([jira({ linked: [both], ...host }), its], 'ABC-1', AT, NOW)!.own

    it('that very ticket, when nothing is new to it: only then the other one gives the thread up', () => {
      for (const [host, its] of [
        [{}, own()],
        [{ todo: tag(1) }, own({ todo: tag(1) })],
        [{ todo: tag(1) }, own({ todo: tag(2, 1) })],
        [{ todo: tag(7) }, own()],
        [{ todo: WHOLE }, own()],
        // What is only noted there is nothing for an open one.
        [{ takenOut: { ...tag(1), ticketAt: 1 } }, own({ todo: tag(2) })]
      ] as Array<[Partial<Ticket>, Ticket]>) expect(again(host, its)).toBe(its)
    })
    it('the words of a message that it has without them go along, and then it has all', () => {
      const its = own({ slack: { ...own().slack!, messages: [asks(1, { author: '', text: '' }), said(2, { threadTs: ts(1) })] } })
      const now = again({}, its)
      expect(now.slack?.messages?.[0]).toMatchObject({ author: 'Jane Doe', text: 'message 1' })
      expect(again({}, now)).toBe(now)
      // None are none here either.
      const blank = own({ slack: { ...own().slack!, messages: [asks(1), said(2, { text: '', threadTs: ts(1) })] } })
      expect(again({ linked: [{ ...both, messages: [asks(1), said(2, { text: '', threadTs: ts(1) })] }] }, blank)).toBe(blank)
    })
    it('a tag that it does not have is new: it is in To do, and otherwise as it was', () => {
      const its = own({ todo: tag(2) })
      const now = again({ todo: tag(1) }, its)
      expect(now).toEqual({ ...its, todo: tag(2, 1) })
      expect(again({ todo: tag(1) }, now)).toBe(now)
    })
    it('a done one is open for it, does not wait for what was finished, and then has it', () => {
      const its = markDone(own(), 30)
      const now = again({ todo: tag(1) }, its)
      expect([now.done, now.todo, isWaiting(now), now.updatedAt]).toEqual([false, tag(1), false, NOW])
      expect(again({ todo: tag(1) }, now)).toBe(now)
    })
    it('a tagged message that it has left out by now comes back in', () => {
      const its = own({ slack: { ...own().slack!, messages: [asks(1)], leftOut: [ts(2)] } })
      expect(again({}, its)).toBe(its)
      const now = again({ todo: tag(2) }, its)
      expect([kept(now), now.todo]).toEqual([[ts(1), ts(2)], tag(2)])
      expect(again({ todo: tag(2) }, now)).toBe(now)
    })
    it('a new message and a tag at once, in a done one: both are there, and it waits only for what is new', () => {
      const more = ref(CHANNEL, [asks(1), said(2, { threadTs: ts(1) }), said(3, { threadTs: ts(1) })])
      const now = again({ linked: [more], todo: tag(3) }, markDone(own(), 30))
      expect([now.done, kept(now), now.todo, isWaiting(now)]).toEqual([false, [ts(1), ts(2), ts(3)], tag(3), false])
      const asked = again({ linked: [ref(CHANNEL, [asks(1), asks(3, { threadTs: ts(1) })])], todo: tag(1) }, markDone(own(), 30))
      expect([asked.done, asked.todo, isWaiting(asked)]).toEqual([false, tag(1), true])
    })
    it('a tick of the other one is noted in a done one, and says nothing to an open one', () => {
      const host = markDone(jira({ linked: [both], todo: tag(1) }), 30)
      const done = markDone(own({ todo: tag(2) }), 30)
      const now = again(host, done)
      expect([now.done, now.ticked]).toEqual([true, tag(2, 1)])
      expect(again(host, now)).toBe(now)
      const open = own({ todo: tag(2) })
      expect(again(host, open)).toBe(open)
    })
  })

  it('with more messages than a ticket keeps: its tagged ones are all there', () => {
    const messages = [...Array.from({ length: 12 }, (_, n) => said(n + 1, n > 0 ? { threadTs: ts(1) } : {})), ...Array.from({ length: 24 }, (_, n) => said(n + 20, { threadTs: ts(1) }))]
    const host = jira({ linked: [ref(CHANNEL, messages)], todo: tag(3, 5) })
    expect(kept(splitOff([host], 'ABC-1', AT, NOW)?.own)).toEqual(expect.arrayContaining([ts(3), ts(5)]))
  })

  it.each<[string, Todo | undefined, Todo | undefined, Todo | undefined]>([
    ['on the conversation', WHOLE, undefined, WHOLE],
    ['on its first message, and on a reply', tag(1, 2), tag(1, 2), undefined],
    ['on a message outside it', tag(3), undefined, tag(3)],
    ['on one of my own outside it, which both have', tag(4), undefined, tag(4)],
    ['on all of these', { ...tag(1, 3), whole: true }, tag(1), { ...tag(3), whole: true }]
  ])('one of a direct message, %s', (_name, todo, own, rest) => {
    const talk = slack('s1', DM, [said(1), said(2, { threadTs: ts(1) }), said(3), mine(4)], { ...(todo && { todo }) })
    const r = splitOff([talk], 's1', { channelId: DM, threadTs: ts(1) }, NOW)!
    expect([r.own.todo, r.rest?.todo]).toEqual([own, rest])
  })

  it('a conversation that is only that thread stays one ticket, with its tag', () => {
    const talk = slack('s1', DM, [said(1), said(2, { threadTs: ts(1) })], { todo: { ...tag(2), whole: true } })
    expect(splitOff([talk], 's1', { channelId: DM, threadTs: ts(1) }, NOW)?.own.todo).toEqual(talk.todo)
  })
})
