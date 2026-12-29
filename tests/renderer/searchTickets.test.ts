import { describe, expect, it } from 'vitest'
import type { TicketStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { filterTickets, groupTickets, newestFirst, readyToSearch, searchTickets, whyFound, type Found } from '../../src/renderer/src/tickets/searchTickets'
import { cpuMs } from '../shared/cpuTime'
import { asks, directTicket, mine, MINUTE, oldSlackTicket, SENT, slackTicket, textTicket, tsAt, withThreads } from '../shared/slackTickets'
import { asks as teamsAsks, teamsRef, teamsTicket } from '../shared/teams'

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({
  id,
  source: 'manual',
  key: id.toUpperCase(),
  title: `Title ${id}`,
  createdAt: 1,
  updatedAt: 1,
  done: false,
  ...over
})
const ids = (list: Ticket[]): string[] => list.map((t) => t.id)
const search = (list: Ticket[], q: string): Ticket[] => searchTickets(list, q).hits.map((h) => h.ticket)

describe('searchTickets', () => {
  it('searchTickets ranks key prefix over title contains', () => {
    const list = [
      ticket('a', { key: 'WEB-1', title: 'Fix the pay page' }),
      ticket('b', { key: 'PAY-412', title: 'Upgrade the SDK' }),
      ticket('c', { key: 'OPS-2', title: 'Payments alerts' })
    ]
    // PAY-412: key prefix; OPS-2: title prefix; WEB-1: title contains.
    expect(ids(search(list, 'pay'))).toEqual(['b', 'c', 'a'])
  })

  it('matches key, title and source, ignoring case and surrounding spaces', () => {
    const list = [ticket('a', { key: 'TD-1', title: 'One' }), ticket('b', { key: 'ABC-9', title: 'Two', source: 'jira' })]
    expect(ids(search(list, '  td-1 '))).toEqual(['a'])
    expect(ids(search(list, 'TWO'))).toEqual(['b'])
    expect(ids(search(list, 'jira'))).toEqual(['b'])
  })

  it('keeps the given order within a rank, and finds nothing for an empty query', () => {
    const list = [ticket('a', { key: 'X-1', title: 'retry export' }), ticket('b', { key: 'X-2', title: 'export retry' })]
    expect(ids(search(list, 'retry'))).toEqual(['a', 'b'])
    expect(search(list, '   ')).toEqual([])
    expect(search(list, 'nothing like it')).toEqual([])
  })
})

describe('searchTickets: a Slack ticket', () => {
  const asked = slackTicket([asks('Jane Doe', `the export\nis late ${'and so on '.repeat(40)} since Monday`)], {}, { id: 'new', title: 'Jane Doe: the export' })
  const answered = slackTicket([asks('Ann Poe', 'who owns the invoices?'), mine('I do', SENT + MINUTE)], { channel: 'billing' }, { id: 'answered', title: 'Ann Poe: who owns the invoices?' })
  // As a ticket from before that was started and then answered.
  const nameless = slackTicket([asks('', 'a word?'), mine('yes', SENT + MINUTE)], { channel: 'ops', author: 'Lena Orr' }, { id: 'nameless', title: '@you in #ops: a word?' })
  const list = [oldSlackTicket(), asked, answered, nameless, ticket('m', { title: 'About the export, for Jane' })]

  it.each([
    ['its author', 'jane doe', ['new']],
    ['its channel, with or without #', '#payments', ['slack-old', 'new']],
    ['', 'billing', ['answered']],
    ['its message, across a line break', 'export is late', ['new']],
    ['the end of a long message, which the preview does not reach', 'since monday', ['new']],
    ['the message of a ticket from before', 'fail? it began', ['slack-old']],
    ['what was asked, when the latest message is mine', 'who owns', ['answered']],
    ['and by that message, which its row shows', 'you: i do', ['answered']],
    ['the author saved beside an answered message that has none', 'lena', ['nameless']],
    ['its source', 'slack', ['slack-old', 'new', 'answered', 'nameless']]
  ])('is found by %s: %j', (_name, query, found) => {
    expect(ids(search(list, query))).toEqual(found)
  })

  it('is found by each of its texts without a time, as they are read', () => {
    const t = textTicket([['Jane Doe', 'the <https://a.test/x|export log> &amp; more'], ['Ann Poe', 'who owns it?'], ['Bob Loe', 'any news?']], {}, { id: 'texts' })
    for (const query of ['export log & more', 'who owns', 'any news']) expect(ids(search([t], query)), query).toEqual(['texts'])
  })

  describe('and by every thread that is attached to it', () => {
    const [first, second] = [slackTicket([asks('Lena Orr', 'the <https://a.test/x|export log> &amp; more'), { ...asks('Ivo Tal', 'mind the\ngap', SENT + MINUTE), mentionsMe: undefined }], { channel: '#exports' }), slackTicket([asks('Uma Fox', 'who owns it?')], { channel: 'billing' })]
    const jira = ticket('j', { source: 'jira', key: 'ABC-1', title: 'Fix the pay page', linked: [first.slack!, second.slack!] })
    const plain = ticket('p', { source: 'jira', key: 'ABC-2', title: 'Fix the pay page' })

    it.each(['lena', 'ivo tal', 'export log & more', 'mind the gap', '#exports', 'uma fox', 'who owns', 'billing'])('%j', (query) => {
      expect(ids(search([plain, jira], query))).toEqual(['j'])
    })

    it('its own title and key still find it, and "slack" does not: it is from Jira', () => {
      expect(ids(search([plain, jira], 'pay page'))).toEqual(['p', 'j'])
      expect(ids(search([plain, jira], 'abc-1'))).toEqual(['j'])
      expect(search([plain, jira], 'slack')).toEqual([])
    })

    it('a ticket from Slack is found by all of its own messages too', () => {
      const t = slackTicket([asks('Lena Orr', 'first of all'), asks('Ivo Tal', 'in between', SENT + MINUTE), asks('Uma Fox', 'and the last', SENT + 2 * MINUTE)], {}, { id: 's' })
      for (const query of ['first of all', 'ivo tal', 'in between', 'and the last']) expect(ids(search([t], query)), query).toEqual(['s'])
    })
  })

  it('one whose author or message begins with the words comes before one that only has them', () => {
    expect(ids(search([...list].reverse(), 'jane'))).toEqual(['new', 'm'])
    expect(ids(search([...list].reverse(), 'the export'))).toEqual(['new', 'm'])
    expect(ids(search([ticket('m', { title: 'So can you check?' }), oldSlackTicket()], 'can you check'))).toEqual(['slack-old', 'm'])
  })
})

describe('searchTickets: several words', () => {
  const jira = ticket('j', { source: 'jira', key: 'PAY-7', title: 'Checkout total is wrong' })
  const thread = slackTicket([asks('Jane Doe', 'the refund page is slow'), asks('Bob Loe', 'and the export fails', SENT + MINUTE)], {}, { id: 's' })
  const list = [jira, thread, { ...jira, id: 'l', key: 'PAY-8', linked: [thread.slack!] }]

  it('a ticket has to hold each of them, in any order and place', () => {
    expect(ids(search(list, 'wrong checkout'))).toEqual(['j', 'l'])
    // One in each message.
    expect(ids(search(list, 'fails refund'))).toEqual(['s', 'l'])
    // One in the title and one in a thread that is attached to it.
    expect(ids(search(list, 'refund checkout'))).toEqual(['l'])
    expect(ids(search(list, 'bob pay-8'))).toEqual(['l'])
    expect(search(list, 'refund checkout missing')).toEqual([])
  })

  it('those in quotes stand together, in one place', () => {
    expect(ids(search(list, '"refund page"'))).toEqual(['s', 'l'])
    expect(search(list, '"page refund"')).toEqual([])
    expect(ids(search(list, '"refund page" fails'))).toEqual(['s', 'l'])
    // The end of one message and the beginning of the next are no phrase.
    expect(search(list, '"slow and"')).toEqual([])
  })

  it('one that has them side by side, as they were typed, comes before one that has them apart', () => {
    const apart = ticket('a', { title: 'Page about the late refund' })
    const together = ticket('t', { title: 'The refund page' })
    expect(ids(search([apart, together], 'refund page'))).toEqual(['t', 'a'])
  })
})

describe('searchTickets: the filters', () => {
  const jira = ticket('j', { source: 'jira', key: 'PAY-7', title: 'The late export' })
  const both = withThreads({ ...jira, id: 'b', key: 'PAY-8' }, [asks('Jane Doe', 'late?')])
  const slack = slackTicket([asks('Jane Doe', 'late again')], {}, { id: 's' })
  const list = [jira, both, slack, ticket('m', { title: 'Late' }), ticket('n')]

  it('says how many there are of each, whatever the filter; one with a Slack thread is under Slack too, as in the list', () => {
    const counts = { all: 4, slack: 2, teams: 0, jira: 2, manual: 1 }
    expect(searchTickets(list, 'late').counts).toEqual(counts)
    expect(searchTickets(list, 'slack: late').counts).toEqual(counts)
    expect(searchTickets(list, 'nowhere').counts).toEqual({ all: 0, slack: 0, teams: 0, jira: 0, manual: 0 })
  })

  it.each([
    ['slack: late', ['s', 'b']],
    ['jira: late', ['j', 'b']],
    ['manual:late', ['m']],
    // Nothing but the filter: all of them.
    ['manual:', ['m', 'n']]
  ])('%j', (typed, found) => {
    expect(ids(search(list, typed)).sort()).toEqual([...found].sort())
  })
})

describe('searchTickets: Teams', () => {
  const slack = slackTicket([asks('Jane Doe', 'late again')], {}, { id: 's' })
  const teams = teamsTicket('chat', [teamsAsks(1, 'late too')], { id: 't' })
  const both = ticket('b', { source: 'jira', key: 'PAY-9', title: 'The late export', linked: [teamsRef('group', [teamsAsks(1, 'why?')])] })

  it('has a filter of its own, and is not under Slack, also when its name is typed as a word', () => {
    const list = [slack, teams, both]
    expect(searchTickets(list, 'late').counts).toEqual({ all: 3, slack: 1, teams: 2, jira: 1, manual: 0 })
    expect(ids(search(list, 'teams: late')).sort()).toEqual(['b', 't'])
    expect(ids(search(list, 'slack: late'))).toEqual(['s'])
    expect(ids(search([slack, teams], 'slack late'))).toEqual(['s'])
    expect(ids(search([slack, teams], 'teams late'))).toEqual(['t'])
  })
})

describe('searchTickets: tickets that went into another one', () => {
  const thread = slackTicket([asks('Jane Doe', 'the late export')], {}, { id: 'gone', key: 'SLACK-3', mergedInto: 'home' })
  const home = ticket('home', { source: 'jira', key: 'PAY-7', title: 'Checkout', linked: [thread.slack!] })

  it('lead to where they went, once', () => {
    const { hits, counts } = searchTickets([home], 'slack-3', [thread])
    expect(hits).toEqual([{ ticket: home, went: thread }])
    expect(counts).toEqual({ all: 1, slack: 1, teams: 0, jira: 1, manual: 0 })
    expect(whyFound(hits[0]!, 'slack-3')).toEqual({ kind: 'went', key: 'SLACK-3' })
  })

  it('and are not there beside a ticket that is found by itself', () => {
    expect(searchTickets([home], 'late export', [thread]).hits).toEqual([{ ticket: home }])
  })

  it('a done one is found as any other', () => {
    expect(ids(search([{ ...home, done: true }], 'late export'))).toEqual(['home'])
  })
})

describe('whyFound', () => {
  const why = (t: Ticket, typed: string): Found | undefined => whyFound({ ticket: t }, typed)
  /** The sentence with its marks as [ ]. */
  const said = (found: Found | undefined): string | undefined => (found?.kind === 'message' ? found.text.map((p) => (p.isHit ? `[${p.text}]` : p.text)).join('') : undefined)
  const jira = ticket('j', { source: 'jira', key: 'PAY-7', title: 'Checkout total is wrong' })

  it('nothing for a hit in the title or the key alone: that is on the line already', () => {
    const t = withThreads(jira, [asks('Jane Doe', 'the total is off')])
    expect(why(t, 'checkout wrong')).toBeUndefined()
    expect(why(t, 'pay-7 total')).toBeUndefined()
    expect(why(ticket('m', { source: 'manual' }), 'manual')).toBeUndefined()
  })

  it('the sentence that holds the words, with the words marked, who wrote it and when, and where it stands', () => {
    const at = SENT + MINUTE
    const t = withThreads(jira, [asks('Jane Doe', 'hello'), asks('Bob Loe', 'It broke today. The Export is late, and nobody knows why! Any idea?', at)])
    const found = why(t, 'export LATE')
    expect(said(found)).toBe('The [Export] is [late], and nobody knows why!')
    expect(found).toMatchObject({ kind: 'message', who: [{ text: 'Bob Loe', isHit: false }], where: [{ text: '#on-call', isHit: false }], at: Math.floor(at / 1000) * 1000, thread: `C0LINKED0/${tsAt(SENT)}`, entry: tsAt(at) })
  })

  it('of several messages the one that holds the most of them, and then the newest', () => {
    const t = withThreads(jira, [asks('Jane Doe', 'late'), asks('Bob Loe', 'the export is late', SENT + MINUTE), asks('Ann Poe', 'the export was late', SENT + 2 * MINUTE), asks('Uma Fox', 'late', SENT + 3 * MINUTE)])
    expect(said(why(t, 'late export'))).toBe('the [export] was [late]')
  })

  it('a long sentence is cut so that the first of them is seen, at a space', () => {
    const t = withThreads(jira, [asks('Jane Doe', `${'and so on '.repeat(40)}the invoices are gone ${'and so on '.repeat(40)}`)])
    const text = said(why(t, 'invoices'))!
    expect(text).toMatch(/^… ?(?:[a-z]+ )+the \[invoices\] are gone and so on .*…$/)
    expect(text.indexOf('[invoices]')).toBeLessThan(50)
    expect(text.length).toBeLessThan(220)
  })

  it('a name or a channel: what that person wrote last, with the name marked, or the last message there', () => {
    const t = withThreads(jira, [asks('Jane Doe', 'one'), asks('Jane Doe', 'two', SENT + MINUTE), asks('Bob Loe', 'three', SENT + 2 * MINUTE)])
    expect(why(t, 'jane')).toMatchObject({ who: [{ text: 'Jane', isHit: true }, { text: ' Doe', isHit: false }], text: [{ text: 'two', isHit: false }] })
    expect(why(t, '#on-call')).toMatchObject({ where: [{ text: '#on-call', isHit: true }], text: [{ text: 'three', isHit: false }] })
  })

  it("the user's own message says so", () => {
    expect(why(withThreads(jira, [asks('Jane Doe', 'one'), mine('I will ship it', SENT + MINUTE)]), 'ship')).toMatchObject({ who: [{ text: 'You', isHit: false }] })
  })

  it('a ticket from Slack is called by its message: the line comes only when that is too long to see the words in it', () => {
    const short = slackTicket([asks('Jane Doe', 'the export is late')])
    expect(why(short, 'export')).toBeUndefined()
    const long = slackTicket([asks('Jane Doe', `${'and so on '.repeat(12)}the export is late`)])
    expect(said(why(long, 'export'))).toMatch(/the \[export\] is late$/)
    // One that was answered is called by what was asked.
    const direct = directTicket([asks('Jane Doe', 'lunch?'), mine('after the review', SENT + MINUTE)])
    expect(said(why(direct, 'review'))).toBe('after the [review]')
  })

  it('texts are data: what looks like a pattern is searched for as it stands, and marks are only of whole letters', () => {
    const t = withThreads(jira, [asks('Jane Doe', 'is (a|b)* right? <b>no</b>'), asks('Jane Doe', 'say hi 👋🏽 there', SENT + MINUTE)])
    expect(said(why(t, '(a|b)*'))).toBe('is [(a|b)*] right?')
    expect(said(why(t, '<b>no'))).toBe('[<b>no]</b>')
  })

  it('a message without a time that the app knows only from its description', () => {
    const t = textTicket([['Jane Doe', 'who owns the export?'], ['Bob Loe', 'any news?']])
    expect(why(t, 'owns')).toMatchObject({ kind: 'message', entry: 'text-1', thread: 'own' })
  })
})

it('1,000 tickets with 30 messages each: under 30 ms for each key, once they were read, and one that changes is read alone', () => {
  const WORDS = 'the export is late again refund fails checkout page invoice total wrong customer asks deploy broke staging build review'.split(' ')
  let seed = 7
  const say = (n: number): string => Array.from({ length: n }, () => WORDS[(seed = (seed * 1103515245 + 12345) & 0x7fffffff) % WORDS.length]).join(' ')
  const list = Array.from({ length: 1000 }, (_, i) => slackTicket(Array.from({ length: 30 }, (_, m) => asks('Jane Doe', `${say(30)} <https://a.test/x|log>`, SENT + (i * 100 + m) * MINUTE)), {}, { id: `t${i}` }))
  readyToSearch(list)
  const typed = ['refund fails', 'zzzz', 'late "export is"'].flatMap((w) => Array.from(w, (_, i) => w.slice(0, i + 1)))
  const times = typed.map((q) => cpuMs(() => searchTickets(list, q).hits.slice(0, 8).map((h) => whyFound(h, q)))).sort((a, b) => a - b)
  expect(times[Math.floor(times.length / 2)]).toBeLessThan(30)
  const changed = [...list.slice(1), { ...list[0]! }]
  expect(cpuMs(() => searchTickets(changed, 'refund'))).toBeLessThan(30)
})

describe('groupTickets', () => {
  it('groupTickets places needs-you first and collapses done', () => {
    const list = [
      ticket('w', { updatedAt: 5 }),
      ticket('h', { updatedAt: 4 }),
      ticket('n', { updatedAt: 3 }),
      ticket('y', { updatedAt: 2 }),
      ticket('d', { updatedAt: 1, done: true }),
      ticket('i', { updatedAt: 0 }),
      ticket('e', { updatedAt: 0 })
    ]
    const status: Record<string, TicketStatus> = {
      w: 'working',
      h: 'helpers-running',
      n: 'needs-you',
      y: 'your-turn',
      // A done ticket goes to Done whatever its status says.
      d: 'needs-you',
      i: 'not-started',
      e: 'ended'
    }
    const groups = groupTickets(list, status)
    expect(Object.keys(groups)).toEqual(['needsYou', 'working', 'yourTurn', 'waiting', 'toGroups', 'todo', 'other', 'mentions', 'done'])
    expect(ids(groups.needsYou)).toEqual(['n'])
    expect(ids(groups.working)).toEqual(['w', 'h'])
    expect(ids(groups.yourTurn)).toEqual(['y'])
    expect(ids(groups.other)).toEqual(['i', 'e'])
    expect(ids(groups.done)).toEqual(['d'])
  })

  it('treats a ticket with no known status as not started', () => {
    expect(ids(groupTickets([ticket('a')], {}).other)).toEqual(['a'])
  })

  describe('a Slack ticket', () => {
    const waits = slackTicket([asks('Jane Doe', 'can you look?')], {}, { id: 'waits' })
    const answered = slackTicket([asks('Ann Poe', 'who owns this?'), mine('I do', SENT + MINUTE)], {}, { id: 'answered' })
    /** The groups that hold something, with what they hold. */
    const filled = (list: Ticket[], status: Record<string, TicketStatus> = {}): Record<string, string[]> =>
      Object.fromEntries(Object.entries(groupTickets(list, status)).filter(([, of]) => of.length > 0).map(([key, of]) => [key, ids(of as Ticket[])]))

    it('that was not started waits on my reply, or is another mention; Jira and manual ones are neither', () => {
      expect(filled([waits, answered, oldSlackTicket(), ticket('j', { source: 'jira' }), ticket('m')])).toEqual({
        waiting: ['waits', 'slack-old'],
        mentions: ['answered'],
        other: ['j', 'm']
      })
    })

    it.each<[TicketStatus, string]>([
      ['needs-you', 'needsYou'],
      ['working', 'working'],
      ['helpers-running', 'working'],
      ['your-turn', 'yourTurn'],
      ['ended', 'other'],
      // Launched, and nothing heard from it yet.
      ['not-started', 'other']
    ])('with a session is where its session puts it (%s), whether the thread waits or not', (status, key) => {
      const list = [waits, answered].map((t) => ({ ...t, sessionId: 's' }))
      expect(filled(list, { waits: status, answered: status })).toEqual({ [key]: ['waits', 'answered'] })
    })

    it('that is tagged is only in To do, also when somebody waits for it; so are the others', () => {
      const todo = { at: 1 }
      const list = [waits, answered, ticket('j', { source: 'jira' }), ticket('m')]
      expect(filled(list.map((t) => ({ ...t, todo })))).toEqual({ todo: ['answered', 'waits', 'j', 'm'] })
      expect(filled([{ ...ticket('j', { source: 'jira' }), linked: [waits.slack!], todo }])).toEqual({ todo: ['j'] })
      // One message of it is enough.
      expect(filled([{ ...answered, todo: { at: 1, messages: [tsAt(SENT)] } }, waits])).toEqual({ todo: ['answered'], waiting: ['waits'] })
    })

    it.each<[TicketStatus, string]>([
      ['needs-you', 'needsYou'],
      ['working', 'working'],
      ['your-turn', 'yourTurn'],
      ['ended', 'other'],
      ['not-started', 'other']
    ])('that is tagged and has a session stays where its session puts it (%s)', (status, key) => {
      expect(filled([{ ...waits, sessionId: 's', todo: { at: 1 } }], { waits: status })).toEqual({ [key]: ['waits'] })
    })

    it('that is done is under Done, and nowhere else', () => {
      expect(filled([{ ...waits, done: true }, { ...answered, done: true }])).toEqual({ done: ['waits', 'answered'] })
    })
  })
})

describe('To do', () => {
  it('has the newest tag first, whatever the time of the ticket, and equal ones in one order', () => {
    const at = (id: string, tagged: number, sent: number): Ticket => ticket(id, { todo: { at: tagged }, sourceTime: { at: sent, kind: 'sent' } })
    const list = [at('a', 10, 900), at('b', 30, 100), at('c', 20, 500), at('e', 5, 7), at('d', 5, 7)]
    expect(ids(groupTickets(list, {}).todo)).toEqual(['b', 'c', 'a', 'd', 'e'])
    // Everywhere else it is the ticket's own time.
    expect(ids(newestFirst(list))).toEqual(['a', 'c', 'b', 'd', 'e'])
  })
})

describe('newestFirst', () => {
  it('goes by the time of the message or issue, else by when the app saved it', () => {
    const list = [
      ticket('old', { sourceTime: { at: 10, kind: 'created' }, createdAt: 900, updatedAt: 999 }),
      ticket('saved', { createdAt: 20 }),
      ticket('new', { sourceTime: { at: 30, kind: 'sent' } })
    ]
    expect(ids(newestFirst(list))).toEqual(['new', 'saved', 'old'])
    expect(ids(list)).toEqual(['old', 'saved', 'new'])
  })

  it('of a Slack ticket by the message that its row shows, which can be my own', () => {
    const answered = slackTicket([asks('Jane Doe', 'an older ask'), mine('on it', SENT + 90 * MINUTE)], {}, { id: 'answered' })
    const later = slackTicket([asks('Ann Poe', 'a later ask', SENT + 60 * MINUTE)], {}, { id: 'later' })
    expect(ids(newestFirst([later, answered]))).toEqual(['answered', 'later'])
    // An ask that still waits is what its row shows, whatever came after it.
    const waits = slackTicket([asks('Jane Doe', 'still open', SENT + 30 * MINUTE), { ts: '1700005400.000200', author: 'Bob Loe', text: 'me too' }], {}, { id: 'waits' })
    expect(ids(newestFirst([waits, later]))).toEqual(['later', 'waits'])
  })

  it('tickets of the same moment, as after a first sync, have one order, whatever was saved last', () => {
    const list = ['ABC-10', 'ABC-9', 'ABC-100'].map((id, i) => ticket(id, { createdAt: 5, updatedAt: i }))
    const order = ['ABC-9', 'ABC-10', 'ABC-100']
    expect(ids(newestFirst(list))).toEqual(order)
    expect(ids(newestFirst([...list].reverse()))).toEqual(order)
  })
})

describe('filterTickets', () => {
  const list = [
    ticket('a', { repoPath: '/r/payments', source: 'jira' }),
    ticket('b', { repoPath: '/r/web', source: 'slack' }),
    ticket('c', { source: 'manual' })
  ]

  it('filterTickets(repo) keeps tickets without repoPath', () => {
    expect(ids(filterTickets(list, { repo: '/r/payments' }))).toEqual(['a', 'c'])
    // A trailing slash on either side names the same repo.
    expect(ids(filterTickets(list, { repo: '/r/web/' }))).toEqual(['b', 'c'])
  })

  it('filters by source, and "all" or nothing keeps everything', () => {
    expect(ids(filterTickets(list, { source: 'slack' }))).toEqual(['b'])
    expect(ids(filterTickets(list, { source: 'all' }))).toEqual(['a', 'b', 'c'])
    expect(ids(filterTickets(list, {}))).toEqual(['a', 'b', 'c'])
    expect(ids(filterTickets(list, { repo: '/r/payments', source: 'manual' }))).toEqual(['c'])
  })

  it('under Slack also a ticket that a thread is attached to, answered or not; under its own source it stays', () => {
    const issue = withThreads(ticket('j', { source: 'jira' }), [asks('Jane Doe', 'hi'), mine('done', SENT + MINUTE)])
    const all = [...list, issue]
    expect(ids(filterTickets(all, { source: 'slack' }))).toEqual(['b', 'j'])
    expect(ids(filterTickets(all, { source: 'jira' }))).toEqual(['a', 'j'])
    expect(ids(filterTickets(all, { source: 'manual' }))).toEqual(['c'])
  })
})
