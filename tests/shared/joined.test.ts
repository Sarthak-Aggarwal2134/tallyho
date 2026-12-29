// The one rule for which row stands for a ticket: who leads, who is joined to whom, over any files. Whatever stands in them, every ticket has
// a row that stands for it, and that row says it when one of them waits.
import { describe, expect, it } from 'vitest'
import { asRow, fileOf, leadIdOf, othersIn, partsOf, rowsFrom, rowStatus, whereRowsStand } from '@shared/joined'
import { byId, homeOf, visibleTickets } from '@shared/sameWork'
import { isWaiting } from '@shared/slackThread'
import { cardMessages, slackLinks, slackThreads } from '@shared/slackConversation'
import { ticketSchema, type Ticket } from '@shared/ticket'
import { isTodo, todoLabel } from '@shared/todo'
import { seeded } from './random'
import { asks, directTicket, MINUTE, mine, SENT, slackLink, slackTicket, withThreads } from './slackTickets'

const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Title ${n}`, createdAt: n, updatedAt: n, done: false, ...over })
/** Each in a channel of its own. */
const slack = (n: number, over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Ann Poe', `Ask ${n}`)], { channelId: `C0CHAN0${n}`, permalink: slackLink(SENT, `C0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: n, ...over })
const answered = (n: number, over: Partial<Ticket> = {}): Ticket =>
  slackTicket([asks('Ann Poe', `Ask ${n}`), mine('On it', SENT + MINUTE)], { channelId: `C0CHAN0${n}`, permalink: slackLink(SENT, `C0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: n, ...over })
/** Of each ticket the id of its row. */
const rows = (...tickets: Ticket[]): Record<string, string> => Object.fromEntries(whereRowsStand(tickets).rowOf)

describe('which row stands for a ticket', () => {
  it('its own, and of a joined one that of its lead', () => {
    expect(rows(jira(1), slack(2, { joinedTo: 'SHOP-1' }), slack(3))).toEqual({ 'SHOP-1': 'SHOP-1', 'slack-2': 'SHOP-1', 'slack-3': 'slack-3' })
  })

  it('a lead that is joined itself leads on, over any number of steps', () => {
    expect(rows(jira(1), slack(2, { joinedTo: 'SHOP-1' }), slack(3, { joinedTo: 'slack-2' }), slack(4, { joinedTo: 'slack-3' }))).toEqual({ 'SHOP-1': 'SHOP-1', 'slack-2': 'SHOP-1', 'slack-3': 'SHOP-1', 'slack-4': 'SHOP-1' })
  })

  it('a lead that is gone, or whose file cannot be read, frees the others', () => {
    expect(rows(slack(2, { joinedTo: 'SHOP-1' }), slack(3, { joinedTo: 'slack-2' }))).toEqual({ 'slack-2': 'slack-2', 'slack-3': 'slack-2' })
  })

  it('two that name each other, and a longer ring, each have their own row; who points into it stands with that one', () => {
    expect(rows(jira(1, { joinedTo: 'slack-2' }), slack(2, { joinedTo: 'SHOP-1' }))).toEqual({ 'SHOP-1': 'SHOP-1', 'slack-2': 'slack-2' })
    const ring = [jira(1, { joinedTo: 'slack-2' }), slack(2, { joinedTo: 'slack-3' }), slack(3, { joinedTo: 'SHOP-1' })]
    expect(rows(...ring, slack(4, { joinedTo: 'slack-2' }))).toEqual({ 'SHOP-1': 'SHOP-1', 'slack-2': 'slack-2', 'slack-3': 'slack-3', 'slack-4': 'slack-2' })
    expect(rows(jira(1, { joinedTo: 'SHOP-1' }))).toEqual({ 'SHOP-1': 'SHOP-1' })
  })

  it('a value of another version is no lead, and stays in the file', () => {
    for (const joinedTo of [{ id: 'SHOP-1' }, ['SHOP-1'], 7, null, '', '../SHOP-1']) {
      expect(leadIdOf(slack(2, { joinedTo }))).toBeUndefined()
      expect(rows(jira(1), slack(2, { joinedTo }))['slack-2']).toBe('slack-2')
      expect(ticketSchema.parse(JSON.parse(JSON.stringify(slack(2, { joinedTo }))))).toHaveProperty('joinedTo', joinedTo)
    }
  })
})

describe('a ticket that went into another one as well', () => {
  /** SLACK-2, whose thread stands in SHOP-9, as an older version may have done with one that was joined. */
  const merged = slack(2, { mergedInto: 'SHOP-9', joinedTo: 'SHOP-1' })
  const host = withThreads(jira(9), [asks('Ann Poe', 'Ask 2')])
  const hostOfIt = { ...host, linked: [merged.slack!] }

  it('stands where its thread is, and what it was joined to says nothing meanwhile', () => {
    expect(rows(jira(1), hostOfIt, merged)).toEqual({ 'SHOP-1': 'SHOP-1', 'SHOP-9': 'SHOP-9', 'slack-2': 'SHOP-9' })
  })

  it('is joined again when the other one does not have its thread', () => {
    expect(rows(jira(1), jira(9), merged)).toEqual({ 'SHOP-1': 'SHOP-1', 'SHOP-9': 'SHOP-9', 'slack-2': 'SHOP-1' })
  })

  it('takes those that were joined to it along, and a lead that is joined to what went into it leads', () => {
    expect(rows(hostOfIt, { ...merged, joinedTo: undefined }, slack(3, { joinedTo: 'slack-2' }))).toEqual({ 'SHOP-9': 'SHOP-9', 'slack-2': 'SHOP-9', 'slack-3': 'SHOP-9' })
    expect(rows({ ...hostOfIt, joinedTo: 'slack-2' }, { ...merged, joinedTo: undefined })).toEqual({ 'SHOP-9': 'SHOP-9', 'slack-2': 'SHOP-9' })
  })
})

describe('a row', () => {
  it('has the lead as it is in its file, and the others by their age', () => {
    const [lead, a, b] = [jira(1), slack(3, { joinedTo: 'SHOP-1' }), slack(2, { joinedTo: 'SHOP-1' })]
    const [row] = rowsFrom([a, b, lead])
    expect(row).toMatchObject({ id: 'SHOP-1', title: 'Title 1', done: false })
    expect(fileOf(row!)).toBe(lead)
    expect(othersIn(row!)).toEqual([b, a])
    expect(partsOf(row!).map((t) => t.id)).toEqual(['SHOP-1', 'slack-2', 'slack-3'])
  })

  it('of a ticket with nothing joined to it is that very ticket', () => {
    const lead = jira(1)
    expect(rowsFrom([lead])[0]).toBe(lead)
    expect([fileOf(lead), othersIn(lead), partsOf(lead)]).toEqual([lead, [], [lead]])
  })

  it('is in no file and in no message between main and the window', () => {
    const row = asRow(jira(1), [slack(2)])
    expect(JSON.parse(JSON.stringify(row))).toEqual(JSON.parse(JSON.stringify(jira(1))))
    expect(othersIn(structuredClone(row))).toEqual([])
    expect(othersIn(ticketSchema.parse(row))).toEqual([])
  })

  it('waits when any of them does', () => {
    expect(isWaiting(asRow(jira(1), [answered(2)]))).toBe(false)
    expect(isWaiting(asRow(jira(1), [answered(2), slack(3)]))).toBe(true)
    expect(isWaiting(asRow(slack(3), [answered(2)]))).toBe(true)
  })

  it('is done only when all of them are, and what was finished in one does not wait for that', () => {
    expect(asRow(jira(1, { done: true }), [slack(2, { done: true })]).done).toBe(true)
    // A new ask in the joined one, of which the lead's file does not know yet.
    const row = asRow(slack(1, { done: true }), [answered(2)])
    expect([row.done, isWaiting(row)]).toEqual([false, false])
    expect(isWaiting(asRow(slack(1, { done: true }), [slack(2)]))).toBe(true)
    expect(isWaiting(asRow(jira(1), [slack(2, { done: true })]))).toBe(false)
  })

  it('is in To do when any open one is, with the tags of all', () => {
    const tagged = (n: number, at: number): Partial<Ticket> => ({ todo: { at, messages: [`170000000${n}.000000`] } })
    expect(isTodo(asRow(jira(1), [slack(2, tagged(2, 5))]))).toBe(true)
    expect(asRow(jira(1, tagged(1, 9)), [slack(2, tagged(2, 5))]).todo).toEqual({ at: 5, messages: ['1700000001.000000', '1700000002.000000'] })
    expect(isTodo(asRow(jira(1), [slack(2)]))).toBe(false)
  })

  it('has the state of the one that needs the user most', () => {
    expect(rowStatus(['your-turn', 'needs-you', 'working'])).toBe('needs-you')
    expect(rowStatus(['ended', 'helpers-running'])).toBe('helpers-running')
    expect(rowStatus(['ended', 'your-turn'])).toBe('your-turn')
    expect(rowStatus(['not-started', 'ended'])).toBe('not-started')
    expect(rowStatus(['ended', 'not-started'])).toBe('ended')
    expect(rowStatus([])).toBe('not-started')
  })
})

describe('the threads of a row', () => {
  const direct = directTicket([asks('Bob Loe', 'See https://example.com/report', SENT + 5 * MINUTE)], {}, { id: 'dm', key: 'SLACK-8', ownThread: '1700000300.000100' })
  const attached = withThreads(slack(3), [asks('Cleo Fox', 'And the invoices?')])

  it('are those of all, those that wait first, and each is of the ticket that has it', () => {
    const threads = slackThreads(asRow(answered(1), [direct, attached]))
    expect(threads.map((x) => [x.of?.id, x.ticket.id, x.waits, x.ref !== undefined])).toEqual([
      ['dm', 'dm', true, false],
      ['slack-3', 'slack-3', true, false],
      ['slack-3', 'slack-3', true, true],
      [undefined, 'slack-1', false, false]
    ])
    expect(new Set(threads.map((x) => x.key)).size).toBe(4)
    // All that is known of a direct message goes along: the answer to it goes into its own thread.
    expect(threads[0]!.ticket).toBe(direct)
  })

  it('of a lead from Jira are only theirs, and a text that stands in the description alone is there too', () => {
    const unread: Ticket = { ...slack(2), description: 'Only here' }
    delete unread.slack!.messages
    const threads = slackThreads(asRow(jira(1), [unread]))
    expect(threads.map((x) => x.ticket.description)).toEqual(['Only here'])
    expect(slackThreads(asRow(jira(1), [jira(2)]))).toEqual([])
  })

  it('are on the card of the row, and their links open', () => {
    expect(cardMessages(asRow(jira(1), [direct])).map((x) => x.messages.map((m) => m.author))).toEqual([['Bob Loe']])
    expect(slackLinks(asRow(jira(1), [direct]))).toEqual(['https://example.com/report'])
  })

  it('a tagged message of a joined ticket is what the row in To do says', () => {
    const tagged = { ...direct, todo: { at: 1, messages: [direct.slack!.messages![0]!.ts] } }
    expect(todoLabel(asRow(jira(1), [tagged]))).toContain('example.com/report')
  })
})

describe('any files at all', () => {
  it('every ticket has one row, no row is one of another, and nobody who waits is without a row that says so', () => {
    let joined = 0
    for (let seed = 1; seed <= 3000; seed++) {
      const next = seeded(seed)
      const n = 1 + Math.floor(next() * 7)
      const ids = Array.from({ length: n }, (_, i) => (i % 2 === 0 ? `SHOP-${i + 1}` : `slack-${i + 1}`))
      const pick = (): string => ids[Math.floor(next() * n)] ?? 'gone'
      const tickets = ids.map((id, i): Ticket => {
        const base = i % 2 === 0 ? jira(i + 1) : (next() < 0.5 ? slack : answered)(i + 1)
        return { ...base, id, done: next() < 0.2, ...(next() < 0.5 && { joinedTo: next() < 0.15 ? 'gone' : pick() }), ...(next() < 0.2 && { mergedInto: pick() }), ...(next() < 0.2 && { sessionId: '11111111-1111-4111-8111-111111111111' }) }
      })
      for (const t of tickets) if (next() < 0.3 && t.source === 'jira') t.linked = tickets.filter((x) => x.mergedInto === t.id && x.slack).map((x) => x.slack!)
      const all = byId(tickets)
      const shown = rowsFrom(tickets)
      const { rowOf } = whereRowsStand(tickets)
      for (const t of tickets) {
        const row = shown.find((r) => r.id === rowOf.get(t.id))
        expect(row, `seed ${seed}: ${t.id} has a row`).toBeDefined()
        const home = homeOf(all, t.id)!
        expect(partsOf(row!).includes(home), `seed ${seed}: ${t.id} is in its row`).toBe(true)
        if (home === t && isWaiting(t)) expect(isWaiting(row!), `seed ${seed}: ${t.id} waits`).toBe(true)
      }
      // Each that is shown at all stands in exactly one.
      const parts = shown.flatMap(partsOf)
      expect(parts.map((t) => t.id).sort(), `seed ${seed}`).toEqual(visibleTickets(tickets).map((t) => t.id).sort())
      joined += parts.length - shown.length
    }
    // The random files do reach what this is about.
    expect(joined).toBeGreaterThan(1500)
  })

  it('a direct message is a part like any other', () => {
    expect(isWaiting(asRow(jira(1), [directTicket([asks('Bob Loe', 'Any news?')])]))).toBe(true)
  })
})
