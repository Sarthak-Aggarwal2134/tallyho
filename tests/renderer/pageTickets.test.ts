// What the page of a folder says of its tickets, and in which order (tickets/pageTickets.ts). That it has the same ones as the list, and the same
// ones that need the user, holds folderWorlds.test.ts in random worlds.
import { describe, expect, it } from 'vitest'
import type { OwnFolder } from '@shared/folders'
import type { TicketStatus } from '@shared/status'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { membersOf, pageOf, pageWords, saidLast } from '../../src/renderer/src/tickets/pageTickets'
import { asks, mine, MINUTE, SENT, slackTicket, withThreads } from '../shared/slackTickets'

const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Title ${n}`, parent: { key: 'SHOP-100', title: 'Faster checkout' }, sourceTime: { at: n * MINUTE, kind: 'assigned' }, createdAt: 1, updatedAt: 1, done: false, ...over })
const started = (n: number, over: Partial<Ticket> = {}): Ticket => jira(n, { sessionId: `s${n}`, ...over })
const waits = (n: number, over: Partial<Ticket> = {}): Ticket => withThreads(jira(n, over), [asks('Jane Doe', 'where are we?')])
const page = (list: Ticket[], status: Record<string, TicketStatus> = {}, key = 'SHOP-100', own: OwnFolder[] = []) => {
  const tickets = Object.fromEntries(list.map((t) => [t.id, t]))
  return pageOf(membersOf(tickets, own, key), tickets, status, own, key)
}
const words = (...a: Parameters<typeof page>): string => pageWords(page(...a)!, a[1] ?? {})

describe('the tickets on the page', () => {
  it('those that ask first, then those where somebody waits, then my turn, then what works, then the rest, each the newest first', () => {
    const list = [jira(1), started(2), started(3), waits(4), started(5), jira(6), waits(7), started(8), jira(9, { done: true })]
    const p = page(list, { 'SHOP-2': 'working', 'SHOP-3': 'your-turn', 'SHOP-5': 'needs-you', 'SHOP-8': 'needs-you' })!
    expect(p.needs.map((t) => t.id)).toEqual(['SHOP-8', 'SHOP-5', 'SHOP-7', 'SHOP-4'])
    expect(p.others.map((t) => t.id)).toEqual(['SHOP-3', 'SHOP-2', 'SHOP-6', 'SHOP-1'])
    expect(p.folder.done.map((t) => t.id)).toEqual(['SHOP-9'])
  })

  it('the watcher is no ticket of a folder', () => {
    const watcher = jira(1, { id: WATCHER_TICKET_ID })
    expect(page([watcher, jira(2)])!.others.map((t) => t.id)).toEqual(['SHOP-2'])
  })

  it('a folder of mine is there when it is empty, and one that is gone is not, nor is an epic that nobody names any more', () => {
    const own: OwnFolder[] = [{ id: 'own-1', name: 'Bugs', madeAt: 1, conversations: [] }]
    expect(page([jira(1)], {}, 'own-1', own)).toMatchObject({ folder: { title: 'Bugs', isOwn: true, rows: [], done: [] }, needs: [], others: [] })
    expect(page([jira(1)], {}, 'own-2', own)).toBeUndefined()
    expect(page([jira(1)], {}, 'SHOP-7')).toBeUndefined()
  })
})

describe('the line on top', () => {
  it('says what goes on in the words of the list, and each ticket once', () => {
    const list = [started(1), started(2), waits(3), started(4), started(5), jira(6), jira(7), jira(8, { done: true })]
    expect(words(list, { 'SHOP-1': 'needs-you', 'SHOP-2': 'needs-you', 'SHOP-4': 'your-turn', 'SHOP-5': 'helpers-running' })).toBe('2 need you, 1 waiting on your reply, 1 your turn, 1 working, 2 more open, 1 done')
    // One that asks while somebody waits in its thread is one that needs me.
    expect(words([withThreads(started(1), [asks('Jane Doe', 'x')])], { 'SHOP-1': 'needs-you' })).toBe('1 needs you')
  })

  it('is short when little goes on', () => {
    expect(words([jira(1), jira(2)])).toBe('2 open')
    expect(words([jira(1), jira(2, { done: true })])).toBe('1 open, 1 done')
    expect(words([jira(1, { done: true })])).toBe('1 done')
    expect(words([], {}, 'own-1', [{ id: 'own-1', name: 'Bugs', madeAt: 1, conversations: [] }])).toBe('Empty')
  })

  it('a thread that is answered waits no more', () => {
    const t = slackTicket([asks('Jane Doe', 'x'), mine('done', SENT + MINUTE)], {}, { inFolder: 'own-1' })
    expect(words([t], {}, 'own-1', [{ id: 'own-1', name: 'Bugs', madeAt: 1, conversations: [] }])).toBe('1 open')
  })
})

describe('what was done last', () => {
  it.each([
    ['The postcode stays. It was lost before.', 'The postcode stays.'],
    ['Reads `v1.2` of file.ts, e.g. its head, and stops', 'Reads `v1.2` of file.ts, e.g. its head, and stops'],
    ['Does it work? It does now.', 'Does it work?'],
    ['One line\nand another. Third.', 'One line and another.'],
    ['  \u202eodd\u200b  ', 'odd'],
    ['', '']
  ])('%j: %j', (short, said) => {
    expect(saidLast(short)).toBe(said)
  })
})
