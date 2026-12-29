// What "Move to folder" offers, and what comes first, as Enter takes that.
import { describe, expect, it } from 'vitest'
import type { OwnFolder } from '@shared/folders'
import type { Ticket } from '@shared/ticket'
import { chatTickets, moveOptions } from '../../src/renderer/src/tickets/moveOptions'
import { asks, directTicket, slackLink, slackTicket, SENT } from '../shared/slackTickets'

const jira = (n: number, parent?: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Title ${n}`, ...(parent !== undefined && { parent: { key: `SHOP-${parent}`, title: `Epic ${parent}` } }), createdAt: 1, updatedAt: n, done: false, ...over })
const slack = (id: string, over: Partial<Ticket> = {}, channelId = 'C0123ABCD'): Ticket => slackTicket([asks('Jane Doe', id)], { channelId, permalink: slackLink(SENT, channelId) }, { id, key: id, ...over })
const own = (id: string, name: string, ...channels: string[]): OwnFolder => ({ id, name, madeAt: 1, conversations: channels.map((c) => ({ app: 'slack', id: c, name: '#payments' })) })
const [PAY, BUGS, ONCALL] = [own('own-1', 'Payments'), own('own-2', 'Bugs'), own('own-3', 'On call')]
const recordOf = (list: Ticket[]): Record<string, Ticket> => Object.fromEntries(list.map((t) => [t.id, t]))

const offers = (ticket: Ticket, { others = [jira(1, 100), jira(2, 200)], folders = [PAY, BUGS, ONCALL], typed = '', all = false }: { others?: Ticket[]; folders?: OwnFolder[]; typed?: string; all?: boolean } = {}) =>
  moveOptions(ticket, { tickets: recordOf([ticket, ...others]), own: folders, typed, all })
const labels = (...args: Parameters<typeof offers>): string[] => offers(...args).map((o) => o.label)

describe('what is offered', () => {
  it('my folders by name, then the epics that are here; no way out of nowhere', () => {
    expect(labels(slack('s'))).toEqual(['Bugs', 'On call', 'Payments', 'Epic 100', 'Epic 200'])
    expect(offers(slack('s')).at(-1)).toEqual({ id: 'SHOP-200', label: 'Epic 200', key: 'SHOP-200', goes: { to: { folder: 'SHOP-200' }, all: false } })
  })

  it('what I type narrows it and is the name of a new one, after what is there', () => {
    expect(labels(slack('s'), { typed: 'pay' })).toEqual(['Payments', 'New folder “pay”'])
    expect(labels(slack('s'), { typed: 'shop-1' })).toEqual(['Epic 100', 'New folder “shop-1”'])
    expect(labels(slack('s'), { typed: 'call on' })).toEqual(['On call', 'New folder “call on”'])
    expect(offers(slack('s'), { typed: '  Later\u200B ' })).toEqual([{ id: 'new', label: 'New folder “Later”', goes: { to: { name: 'Later' }, all: false } }])
    expect(labels(slack('s'), { typed: '   ' })).toHaveLength(5)
  })

  it('the very name goes first, and is offered once', () => {
    const folders = [own('own-1', 'All payments'), own('own-2', 'Payments EU'), own('own-3', 'payments')]
    expect(labels(slack('s'), { folders, typed: 'Payments' })).toEqual(['payments', 'Payments EU', 'All payments'])
    // An epic of that name, and a folder in which it is only a part: what I wrote in full is what I mean.
    expect(labels(slack('s'), { others: [jira(1, 100, { parent: { key: 'SHOP-100', title: 'Bugs' } })], folders: [own('own-1', 'Bugs of May')], typed: 'bugs' })).toEqual(['Bugs', 'Bugs of May', 'New folder “bugs”'])
  })

  it('a name that is too long is said, and cannot be taken', () => {
    expect(offers(slack('s'), { typed: 'x'.repeat(61) })).toEqual([{ id: 'new', label: `New folder “${'x'.repeat(61)}”`, note: 'A name has at most 60 characters.', isOff: true }])
  })

  it('where it is already comes last of the folders and does nothing; one that I moved can be taken out again', () => {
    const list = offers(slack('s', { inFolder: 'own-2' }))
    expect(list.map((o) => o.label)).toEqual(['On call', 'Payments', 'Epic 100', 'Epic 200', 'Bugs', 'Take out of Bugs'])
    expect(list[4]).toEqual({ id: 'own-2', label: 'Bugs', note: 'It is here already' })
    expect(list[5]).toMatchObject({ goes: { to: null, all: false } })
    // Jira has put it there, not I.
    expect(offers(jira(1, 100), { others: [jira(2, 200)] }).map((o) => [o.label, o.goes !== undefined])).toEqual([['Bugs', true], ['On call', true], ['Payments', true], ['Epic 200', true], ['Epic 100', false]])
    // A choice for a folder that is gone is none.
    expect(labels(slack('s', { inFolder: 'own-9' }))).not.toContain('Take out of')
  })
})

describe('what would change nothing is not offered', () => {
  const targets = (...args: Parameters<typeof offers>): string[] => offers(...args).filter((o) => o.goes !== undefined).map((o) => o.label)

  it('an epic of mine, itself, when its only task is elsewhere; and it is, when it would come back from there', () => {
    const task = jira(5, 100, { inFolder: 'own-1' })
    expect(labels(jira(100), { others: [task] })).toEqual(['Bugs', 'On call', 'Payments'])
    // Somebody else can still go there.
    expect(labels(slack('s'), { others: [jira(100), task] })).toEqual(['Bugs', 'On call', 'Payments', 'Title 100'])
    expect(targets(jira(100, undefined, { inFolder: 'own-2' }), { others: [jira(5, 100)] })).toEqual(['On call', 'Payments', 'Title 100', 'Take out of Bugs'])
  })

  it('a ticket from Slack whose key looks like that of an epic can go into that', () => {
    expect(targets(slack('SHOP-100'), { others: [jira(1, 100)], folders: [] })).toEqual(['Epic 100'])
  })

  it('the way out, when the ticket belongs there by itself too: by its conversation, or by Jira', () => {
    const folders = [own('own-1', 'Payments', 'C0123ABCD'), BUGS]
    expect(targets(slack('s', { inFolder: 'own-1' }), { folders, others: [] })).toEqual(['Bugs'])
    expect(targets(jira(1, 100, { inFolder: 'SHOP-100' }), { folders: [BUGS], others: [jira(2, 100)] })).toEqual(['Bugs'])
    // All of the conversation can go, as what comes later would come there.
    expect(targets(slack('s', { inFolder: 'own-1' }), { folders, others: [], all: true })).toEqual(['Bugs', 'Take all of #payments out of Payments'])
  })
})

describe('a whole conversation', () => {
  it('goes into folders of my own alone', () => {
    expect(offers(slack('s'), { all: true }).map((o) => o.goes)).toEqual(['own-2', 'own-3', 'own-1'].map((folder) => ({ to: { folder }, all: true })))
    expect(offers(slack('s'), { all: true, typed: 'New' }).at(-1)!.goes).toEqual({ to: { name: 'New' }, all: true })
  })

  it('can be taken out again, also from a ticket that I have not moved', () => {
    const folders = [own('own-1', 'Payments', 'C0123ABCD'), BUGS]
    for (const all of [false, true]) expect(offers(slack('s'), { folders, all }).at(-1)).toMatchObject({ label: 'Take all of #payments out of Payments', goes: { to: null, all: true } })
    // My choice for this one ticket goes first: that is what is taken back.
    const moved = slack('s', { inFolder: 'own-2' })
    expect(offers(moved, { folders }).at(-1)).toMatchObject({ label: 'Take out of Bugs', goes: { all: false } })
    expect(offers(moved, { folders, all: true }).at(-1)).toMatchObject({ label: 'Take all of #payments out of Payments' })
    const direct = directTicket([asks('Ivo Brandt', 'hi')], { channel: 'Ivo Brandt' }, { id: 'd' })
    expect(labels(direct, { folders: [own('own-1', 'Ivo', 'D0123ABCD')] }).at(-1)).toBe('Take all with Ivo Brandt out of Ivo')
  })

  it('says how many go along, and how many stay where I have put them', () => {
    const list = [slack('a'), slack('b'), slack('c', { inFolder: 'own-2' }), slack('d', { inFolder: 'own-9' }), slack('e', { done: true }), slack('f', {}, 'C0OTHER01'), jira(1)]
    expect(chatTickets(list[0]!, recordOf(list), [BUGS])).toEqual({ go: 2, stay: 1 })
  })
})
