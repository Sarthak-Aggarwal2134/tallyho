import { describe, expect, it } from 'vitest'
import { isWaiting, slackPreview } from '@shared/slackThread'
import { ticketSchema, type SlackRef, type Ticket, type Todo } from '@shared/ticket'
import { holdsMessage, isTagged, isTodo, joinTodo, keptTags, MAX_TAGGED, reopened, splitMarks, splitTodo, tickedOff, todoFields, todoLabel, todoPreview, withMarks, withTodo } from '@shared/todo'
import { asks, directTicket, mine, MINUTE, oldSlackTicket, SENT, slackLink, slackTicket, textTicket, tsAt } from './slackTickets'

const NOW = SENT + 1000 * MINUTE
const [A, B, C] = [tsAt(SENT), tsAt(SENT + MINUTE), tsAt(SENT + 2 * MINUTE)] as [string, string, string]
const manual = (over: Partial<Ticket> = {}): Ticket => ({ id: 'td-1', source: 'manual', key: 'TD-1', title: 'Water the plants', createdAt: 1, updatedAt: 1, done: false, ...over })
const thread = (over: Partial<Ticket> = {}): Ticket =>
  slackTicket([asks('Jane Doe', 'first <@U1|sam>', SENT), mine('on it', SENT + MINUTE), asks('Bob Loe', '> and\n> this?', SENT + 2 * MINUTE)], {}, over)
const file = (t: Ticket): Ticket => ticketSchema.parse(JSON.parse(JSON.stringify(t)))

describe('withTodo', () => {
  const whole: Todo = { at: 5 }
  const one: Todo = { at: 5, messages: [A] }
  const two: Todo = { at: 5, messages: [A, B] }
  const both: Todo = { at: 5, messages: [A], whole: true }

  // What the ticket has, what the user does, on the ticket or on message B or A, and what it has then.
  it.each<[string, Todo | undefined, boolean, string | undefined, Todo | undefined]>([
    ['nothing, the ticket is tagged', undefined, true, undefined, { at: NOW }],
    ['nothing, a message is tagged', undefined, true, B, { at: NOW, messages: [B] }],
    ['nothing, and a tag is taken off', undefined, false, undefined, undefined],
    ['nothing, and a message’s tag is taken off', undefined, false, A, undefined],
    ['the ticket, tagged again', whole, true, undefined, whole],
    ['the ticket, and now a message too: both are my word', whole, true, A, both],
    ['the ticket, and a message’s tag is taken off that has none', whole, false, A, whole],
    ['the ticket, its tag is taken off', whole, false, undefined, undefined],
    ['a message, tagged again', one, true, A, one],
    ['a message, and a second one', one, true, B, two],
    ['a message, and now the ticket too', one, true, undefined, both],
    ['a message, and its tag is taken off', one, false, A, undefined],
    ['a message, and everything is taken off', one, false, undefined, undefined],
    ['two, one is taken off', two, false, A, { at: 5, messages: [B] }],
    ['two, all is taken off', two, false, undefined, undefined],
    ['both, the message’s is taken off: the ticket’s stays', both, false, A, whole],
    ['both, all is taken off', both, false, undefined, undefined]
  ])('%s', (_name, had, on, ts, has) => {
    const t = thread({ ...(had && { todo: had }) })
    const next = withTodo(t, on, NOW, ts)
    expect(next.todo).toEqual(has)
    expect('todo' in next).toBe(has !== undefined)
    // Nothing else of the ticket changes, and its clocks are the app's own. What was taken out is noted, for the next press.
    expect({ ...next, todo: undefined, takenOut: undefined }).toEqual({ ...t, todo: undefined })
    expect(next.takenOut).toEqual(!on && ts === undefined && had?.messages ? { ...had, ticketAt: t.updatedAt } : undefined)
    expect(file(next)).toEqual(next)
  })

  it('a done ticket that is tagged is open again, and nothing of its thread changes', () => {
    const done = thread({ done: true, updatedAt: 7 })
    expect(withTodo(done, true, NOW)).toEqual({ ...done, done: false, updatedAt: NOW, todo: { at: NOW } })
    expect(withTodo(done, true, NOW, A)).toEqual({ ...done, done: false, updatedAt: NOW, todo: { at: NOW, messages: [A] } })
    expect(withTodo(done, false, NOW)).toEqual(done)
  })

  it('a tick that is undone gives back what was tagged, where it stood', () => {
    const ticked: Ticket = { ...tickedOff(thread({ todo: two })), done: true }
    expect(ticked).toMatchObject({ ticked: two })
    expect(ticked).not.toHaveProperty('todo')
    expect(file(ticked)).toEqual(ticked)
    expect(withTodo(ticked, true, NOW)).toEqual(thread({ todo: two, updatedAt: NOW }))
    // One of its messages is a new choice.
    expect(withTodo(ticked, true, NOW, C)).toEqual(thread({ todo: { at: NOW, messages: [C] }, updatedAt: NOW }))
    // Of a ticket that was not in To do when it was done, there is nothing to give back; not what was ticked another time either.
    expect(tickedOff(thread({ ticked: two }))).toEqual(thread())
  })

  describe('one press takes everything out, and the next one brings it back', () => {
    it.each<[string, Todo]>([['two messages', two], ['the ticket and a message', both]])('%s, with their time', (_name, todo) => {
      const out = withTodo(thread({ todo }), false, NOW)
      expect(isTodo(out)).toBe(false)
      expect(file(out)).toEqual(out)
      expect(withTodo(out, true, NOW + 9)).toEqual(thread({ todo }))
    })
    it('but not once there is news: then it is a new tag', () => {
      const out: Ticket = { ...withTodo(thread({ todo: two }), false, NOW), updatedAt: NOW + 5 }
      expect(withTodo(out, true, NOW + 9)).toEqual(thread({ updatedAt: NOW + 5, todo: { at: NOW + 9 } }))
    })
    it('nor when a message was tagged instead, or the ticket was done in between', () => {
      const out = withTodo(thread({ todo: two }), false, NOW)
      expect(withTodo(out, true, NOW + 9, C)).toEqual(thread({ todo: { at: NOW + 9, messages: [C] } }))
      const done: Ticket = { ...tickedOff(out), done: true }
      expect(done).not.toHaveProperty('takenOut')
      expect(withTodo(done, true, NOW + 9).todo).toEqual({ at: NOW + 9 })
    })
    it('a tag on the ticket alone has nothing to lose: the next one is new', () => {
      const out = withTodo(thread({ todo: whole }), false, NOW)
      expect(out).toEqual(thread())
      expect(withTodo(out, true, NOW + 9).todo).toEqual({ at: NOW + 9 })
    })
    it('a damaged note is dropped, and the ticket loads', () => {
      for (const takenOut of [null, 5, { at: 5 }, { ticketAt: 5 }, { at: 'x', ticketAt: 5 }]) expect(ticketSchema.parse({ ...thread(), takenOut })).toEqual(thread())
    })
  })

  it('refuses the 31st message, rather than forget one', () => {
    const many = Array.from({ length: MAX_TAGGED }, (_, n) => tsAt(SENT + n * MINUTE))
    const full = many.reduce((t, ts) => withTodo(t, true, NOW, ts), manual())
    expect(full.todo?.messages).toEqual(many)
    expect(file(full)).toEqual(full)
    expect(() => withTodo(full, true, NOW, tsAt(SENT + 99 * MINUTE))).toThrow('At most 30 messages')
    expect(withTodo(full, true, NOW, many[0]).todo).toEqual(full.todo)
    expect(withTodo(full, false, NOW, many[0]).todo?.messages).toHaveLength(29)
  })
})

describe('reopened: a done ticket that the user opens again, and not in To do', () => {
  const done = (over: Partial<Ticket> = {}): Ticket => ({ ...tickedOff(thread(over)), done: true })
  it('is open, and nothing else about it changes', () => {
    const t = done()
    expect(reopened(t, NOW)).toEqual({ ...t, done: false, updatedAt: NOW })
    expect(isWaiting(reopened(t, NOW))).toBe(true)
  })
  it('one that is open stays the very same: two clicks are one', () => {
    const open = thread({ todo: { at: 1, messages: [A] } })
    expect(reopened(open, NOW)).toBe(open)
  })
  it('what was ticked off is not in To do again; its button gives the messages back, as after a press that took them out', () => {
    const open = reopened(done({ todo: { at: 1, messages: [A, B], whole: true } }), NOW)
    expect(isTodo(open)).toBe(false)
    expect(open).not.toHaveProperty('ticked')
    expect(withTodo(open, true, NOW + 1).todo).toEqual({ at: 1, messages: [A, B], whole: true })
    expect(withTodo({ ...open, updatedAt: NOW + 1 }, true, NOW + 1).todo).toEqual({ at: NOW + 1 })
    expect(reopened(done({ todo: { at: 1 } }), NOW)).not.toHaveProperty('takenOut')
  })
  it('of a Jira ticket it is noted that the user did it, until it is marked done; the note loads, and a damaged one goes', () => {
    const open = reopened(manual({ source: 'jira', done: true }), NOW)
    expect(open.reopened).toBe(true)
    expect(file(open)).toEqual(open)
    expect(ticketSchema.parse({ ...open, reopened: 'yes' }).reopened).toBeUndefined()
    expect(tickedOff(open)).not.toHaveProperty('reopened')
    expect(reopened(manual({ done: true }), NOW)).not.toHaveProperty('reopened')
  })
})

describe('isTodo and isTagged', () => {
  it('a ticket is in To do for itself or for a message, until it is done', () => {
    expect([undefined, { at: 1 }, { at: 1, messages: [A] }].map((todo) => isTodo(manual({ ...(todo && { todo }) })))).toEqual([false, true, true])
    expect(isTodo(manual({ todo: { at: 1 }, done: true }))).toBe(false)
  })
  it('a message only for itself', () => {
    expect(isTagged(thread({ todo: { at: 1 } }), A)).toBe(false)
    expect(isTagged(thread({ todo: { at: 1, messages: [A] } }), A)).toBe(true)
    expect(isTagged(thread({ todo: { at: 1, messages: [A] } }), B)).toBe(false)
    expect(isTagged(thread({ todo: { at: 1, messages: [A] }, done: true }), A)).toBe(false)
  })
})

describe('joinTodo and splitTodo', () => {
  it('two tags are one: the older time, all the messages, and the ticket’s own tag', () => {
    expect(joinTodo(undefined, undefined)).toBeUndefined()
    expect(joinTodo({ at: 5 }, undefined)).toEqual({ at: 5 })
    expect(joinTodo(undefined, { at: 5, messages: [A] })).toEqual({ at: 5, messages: [A] })
    expect(joinTodo({ at: 5, messages: [A, B] }, { at: 3, messages: [B, C] })).toEqual({ at: 3, messages: [A, B, C] })
    expect(joinTodo({ at: 5 }, { at: 9 })).toEqual({ at: 5 })
    expect(joinTodo({ at: 5 }, { at: 9, messages: [A] })).toEqual({ at: 5, messages: [A], whole: true })
    expect(joinTodo({ at: 5, messages: [A] }, { at: 9 })).toEqual({ at: 5, messages: [A], whole: true })
  })
  it('joining forgets no message, also over 30, and such a ticket loads', () => {
    const many = (from: number): string[] => Array.from({ length: 20 }, (_, n) => tsAt(SENT + (from + n) * MINUTE))
    const todo = joinTodo({ at: 5, messages: many(0) }, { at: 9, messages: many(20) })
    expect(todo?.messages).toHaveLength(40)
    expect(file(manual({ ...(todo && { todo }) })).todo).toEqual(todo)
  })
  it('a split takes the tags of its messages along, and the ticket’s own stays', () => {
    const goes = (ts: string): boolean => ts === A
    expect(splitTodo(undefined, goes)).toEqual({})
    expect(splitTodo({ at: 5 }, goes)).toEqual({ stays: { at: 5 } })
    expect(splitTodo({ at: 5, messages: [A] }, goes)).toEqual({ gone: { at: 5, messages: [A] } })
    expect(splitTodo({ at: 5, messages: [B, A] }, goes)).toEqual({ gone: { at: 5, messages: [A] }, stays: { at: 5, messages: [B] } })
    expect(splitTodo({ at: 5, messages: [A], whole: true }, goes)).toEqual({ gone: { at: 5, messages: [A] }, stays: { at: 5 } })
    expect(splitTodo({ at: 5, messages: [B] }, goes)).toEqual({ stays: { at: 5, messages: [B] } })
  })
})

describe('splitMarks: what is tagged and what is noted, when some messages leave', () => {
  const goes = (ts: string): boolean => ts === A
  const two: Todo = { at: 5, messages: [A, B] }

  it('each is shared out alike', () => {
    expect(splitMarks(thread({ todo: two }), goes, NOW)).toEqual({ gone: { todo: { at: 5, messages: [A] } }, stays: { todo: { at: 5, messages: [B] } } })
    expect(splitMarks(thread({ done: true, ticked: { ...two, whole: true } }), goes, NOW)).toEqual({ gone: { ticked: { at: 5, messages: [A] } }, stays: { ticked: { at: 5, messages: [B], whole: true } } })
    expect(splitMarks(thread({ done: true, ticked: { at: 5 } }), goes, NOW)).toEqual({ gone: {}, stays: { ticked: { at: 5 } } })
    expect(splitMarks(thread(), goes, NOW)).toEqual({ gone: {}, stays: {} })
  })
  it('the note of what was taken out counts for both as they are after it, if it did before', () => {
    const out = withTodo(thread({ todo: two }), false, 1)
    expect(splitMarks(out, goes, NOW)).toEqual({ gone: { takenOut: { at: 5, messages: [A], ticketAt: NOW } }, stays: { takenOut: { at: 5, messages: [B], ticketAt: NOW } } })
    expect(splitMarks({ ...out, updatedAt: 9 }, goes, NOW)).toEqual({ gone: {}, stays: {} })
    // Without a message there is nothing in it to give back.
    expect(splitMarks(withTodo(thread({ todo: { at: 5, messages: [A], whole: true } }), false, 1), goes, NOW).stays).toEqual({})
  })
  it('withMarks gives a ticket these, and none that it had', () => {
    const had = thread({ todo: two, ticked: two, takenOut: { ...two, ticketAt: 1 } })
    expect(withMarks(had, {})).toEqual(thread())
    expect(withMarks(had, { ticked: { at: 1 } })).toEqual(thread({ ticked: { at: 1 } }))
  })
  it('keptTags: what a trimmed thread keeps, for what is tagged and for what can come back; the tagged ones are the last to go', () => {
    const [todo, ticked, takenOut] = [[A], [B], [C]].map((messages) => ({ at: 1, messages, ticketAt: 1 }))
    expect(keptTags({ todo, ticked, takenOut })).toEqual([B, C, A])
    // An old tick does not stand before what the next press gives back.
    expect(keptTags({ ticked, takenOut })).toEqual([B, C])
    expect(keptTags({ todo: { at: 1, messages: [A, C] }, ticked: { at: 1, messages: [C, B] } })).toEqual([B, A, C])
    expect(keptTags({ todo: { at: 1 }, ticked })).toEqual([B])
    expect(keptTags({ todo: { at: 1 } })).toEqual([])
    expect(keptTags({})).toEqual([])
  })
})

describe('todoLabel and todoPreview: what a row in To do shows', () => {
  it('the tagged message, plain, under the name of who wrote it', () => {
    expect(todoLabel(thread({ todo: { at: 1, messages: [A] } }))).toBe('first @sam')
    expect(todoPreview(thread({ todo: { at: 1, messages: [A] } }))).toMatchObject({ author: 'Jane Doe', where: '#payments', text: 'first @sam' })
    expect(todoPreview(thread({ todo: { at: 1, messages: [C] } }))).toMatchObject({ author: 'Bob Loe', text: 'and this?' })
  })
  it('my own says so, and has no author', () => {
    const shown = todoPreview(thread({ todo: { at: 1, messages: [B] } }))
    expect(shown?.text).toBe('You: on it')
    expect(shown).not.toHaveProperty('author')
  })
  it('of several how many, and nobody’s name', () => {
    const t = thread({ todo: { at: 1, messages: [A, C], whole: true } })
    expect(todoLabel(t)).toBe('2 messages')
    expect(todoPreview(t)).toEqual({ where: '#payments', direct: false, text: '2 messages' })
    expect(todoPreview({ ...directTicket(thread().slack!.messages!), todo: { at: 1, messages: [A, C] } })).toMatchObject({ where: 'Jane Doe', direct: true })
  })
  it('for a tag on the ticket, what its row shows anywhere: never "@you in #channel"', () => {
    expect(todoLabel(manual({ todo: { at: 1 } }))).toBe('Water the plants')
    expect(todoLabel(thread({ todo: { at: 1 } }))).toBe('and this?')
    for (const t of [oldSlackTicket({ todo: { at: 1 } }), oldSlackTicket({ todo: { at: 1, messages: [A] } })]) {
      expect(todoLabel(t)).toBe('can you check why the refunds fail? It began after the last release.')
      expect(todoPreview(t)).toEqual(slackPreview(t))
    }
  })
  it('a message of a thread that is attached to another ticket is found there', () => {
    const { slack } = thread()
    const linked: SlackRef = { ...slack!, textAt: SENT, finished: true, doneUpTo: C }
    const jira = manual({ source: 'jira', key: 'ABC-1', title: 'Refunds', linked: [linked], todo: { at: 1, messages: [A] } })
    expect(todoLabel(jira)).toBe('first @sam')
    expect(todoPreview(jira)).toMatchObject({ author: 'Jane Doe', where: '#payments' })
    expect(todoLabel({ ...jira, todo: { at: 1 } })).toBe('Refunds')
    expect(todoLabel({ ...jira, todo: { at: 1, messages: [A, C] } })).toBe('2 messages')
  })
  it('counts only the messages that the ticket still has', () => {
    const gone = (n: number): string => `160000000${n}.000100`
    expect(todoLabel(thread({ todo: { at: 1, messages: [gone(1)] } }))).toBe('and this?')
    expect(todoLabel(thread({ todo: { at: 1, messages: [gone(1), gone(2)] } }))).toBe('and this?')
    expect(todoPreview(thread({ todo: { at: 1, messages: [gone(1), A] } }))).toMatchObject({ author: 'Jane Doe', text: 'first @sam' })
    expect(todoLabel(thread({ todo: { at: 1, messages: [gone(1), A, gone(2), C] } }))).toBe('2 messages')
    // In whichever of its threads they are.
    const other = { ...thread().slack!, channelId: 'C0999WXYZ', messages: [asks('Ann Poe', 'elsewhere', SENT + 9 * MINUTE)] }
    expect(todoLabel(manual({ source: 'jira', linked: [thread().slack!, other], todo: { at: 1, messages: [A, tsAt(SENT + 9 * MINUTE), gone(1)] } }))).toBe('2 messages')
  })
})

describe('holdsMessage', () => {
  it('one that is saved, in its own thread or an attached one, or that the link of an unread one names', () => {
    expect(holdsMessage(thread(), B)).toBe(true)
    expect(holdsMessage(thread(), '1600000000.000100')).toBe(false)
    expect(holdsMessage(manual({ linked: [thread().slack!] }), B)).toBe(true)
    expect(holdsMessage(oldSlackTicket(), A)).toBe(true)
    // Its link names a message, but its texts are not that one.
    expect(holdsMessage(textTicket([['Jane Doe', 'hi']], { permalink: slackLink(SENT) }), A)).toBe(false)
    expect(holdsMessage(manual(), A)).toBe(false)
    // An attached one that nobody has read yet.
    expect(holdsMessage(manual({ linked: [oldSlackTicket().slack!] }), A)).toBe(true)
  })
})

describe('todoFields: a line that is typed becomes a ticket', () => {
  it('up to 200 characters it is the title; a longer text is in the description in full', () => {
    expect(todoFields('  call the vet ')).toEqual({ title: 'call the vet' })
    expect(todoFields('x'.repeat(200))).toEqual({ title: 'x'.repeat(200) })
    const long = `${'word '.repeat(50)}end`
    const { title, description } = todoFields(long)
    expect(description).toBe(long)
    expect(title.length).toBeLessThanOrEqual(200)
    expect(title.endsWith('…')).toBe(true)
  })
})

describe('a ticket file with a tag', () => {
  const load = (todo: unknown): Ticket => ticketSchema.parse({ ...manual(), todo })
  it('loads as it was saved, with what another version added', () => {
    for (const todo of [{ at: 5 }, { at: 5, messages: [A, B] }, { at: 5, messages: [A], whole: true }, { at: 5, colour: 'red' }]) expect(load(todo).todo).toEqual(todo)
    expect(load(undefined)).toEqual(manual())
  })
  it.each([null, 5, 'yes', [], {}, { at: 'today' }, { at: null }, { at: 0 }, { at: -1 }, { at: 1e300 }])('a damaged one, %j, is dropped and the ticket loads', (todo) => {
    expect(load(todo)).toEqual(manual())
  })
  it('a damaged message goes alone, and without a good one the tag is the ticket’s: it is not lost', () => {
    expect(load({ at: 5, messages: [A, 7, 'x', null, B, A] }).todo).toEqual({ at: 5, messages: [A, B] })
    expect(load({ at: 5, messages: ['x'] }).todo).toEqual({ at: 5 })
    expect(load({ at: 5, messages: 'x', whole: 'x' }).todo).toEqual({ at: 5 })
  })
})
