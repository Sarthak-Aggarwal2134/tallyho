// The one answer to where a ticket stands: the user's choice for it, then the folder of its conversation, then Jira's parents. What the
// list makes of it is in tests/renderer/folders.test.ts.
import { describe, expect, it } from 'vitest'
import { chatOf, chatWords, cleanFolderName, folderNameProblem, whereTicketsStand, type OwnFolder } from '@shared/folders'
import { rowsFrom } from '@shared/joined'
import type { Ticket } from '@shared/ticket'
import { asks, directTicket, MINUTE, mine, SENT, slackLink, slackTicket, withThreads } from './slackTickets'
import { asks as teamsAsks, teamsTicket } from './teams'

const jira = (n: number, parent?: number, over: Partial<Ticket> = {}): Ticket => ({
  id: `SHOP-${n}`,
  source: 'jira',
  key: `SHOP-${n}`,
  title: `Title ${n}`,
  ...(parent !== undefined && { parent: { key: `SHOP-${parent}`, title: `Epic ${parent}` } }),
  createdAt: 1,
  updatedAt: n,
  done: false,
  ...over
})
const slack = (id: string, channelId = 'C0123ABCD', over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Jane Doe', id)], { channelId, permalink: slackLink(SENT, channelId) }, { id, key: id, ...over })
const own = (id: string, name: string, ...channels: string[]): OwnFolder => ({ id, name, madeAt: 1, conversations: channels.map((c) => ({ app: 'slack', id: c, name: `#${c}` })) })
const [PAY, BUGS] = [own('own-1', 'Payments', 'C0123ABCD'), own('own-2', 'Bugs')]

/** "s: own-1 by choice", for each ticket that is in a folder. */
const standing = (tickets: Ticket[], folders: OwnFolder[] = [PAY, BUGS]): Record<string, string> =>
  Object.fromEntries([...whereTicketsStand(tickets, folders).places].map(([id, p]) => [id, `${p.folder} by ${p.by}`]))

describe('what goes first', () => {
  it('my choice for the ticket, then the folder of its conversation, then what Jira says', () => {
    const epic = [jira(1, 100), jira(2, 100)]
    expect(standing([...epic, slack('a'), slack('b', 'C0OTHER01')])).toEqual({ 'SHOP-1': 'SHOP-100 by parents', 'SHOP-2': 'SHOP-100 by parents', a: 'own-1 by conversation' })
    const chosen = [jira(1, 100, { inFolder: 'own-2' }), jira(2, 100), slack('a', undefined, { inFolder: 'own-2' }), slack('b', 'C0OTHER01', { inFolder: 'SHOP-100' })]
    expect(standing(chosen)).toEqual({ 'SHOP-1': 'own-2 by choice', 'SHOP-2': 'SHOP-100 by parents', a: 'own-2 by choice', b: 'SHOP-100 by choice' })
  })

  it('every kind of ticket can be moved: by hand, from Jira, from Slack, from Teams, and a done one', () => {
    const all = [jira(1), { ...jira(2), id: 'm', source: 'manual' as const, key: 'TD-4' }, slack('s'), teamsTicket('channel', [teamsAsks(1, 'x')]), jira(3, undefined, { done: true })]
    expect(Object.values(standing(all.map((t) => ({ ...t, inFolder: 'own-2' }))))).toEqual(Array(5).fill('own-2 by choice'))
  })

  it('a thread that is part of a Jira ticket stays with it, whatever becomes of its conversation', () => {
    const host = withThreads(jira(1, 100), [asks('Ann Poe', 'x')])
    expect(standing([host], [own('own-1', 'On call', 'C0LINKED0')])).toEqual({ 'SHOP-1': 'SHOP-100 by parents' })
  })

  it('a choice for a folder that is gone counts as none, and is there again with it', () => {
    const all = [slack('a', undefined, { inFolder: 'own-9' }), jira(1, 100, { inFolder: 'own-9' }), slack('b', 'C0OTHER01', { inFolder: 'SHOP-900' }), slack('c', 'C0OTHER01', { inFolder: '' })]
    expect(standing(all)).toEqual({ a: 'own-1 by conversation', 'SHOP-1': 'SHOP-100 by parents' })
    expect(standing(all, [PAY, own('own-9', 'Again')])).toEqual({ a: 'own-9 by choice', 'SHOP-1': 'own-9 by choice' })
  })

  it('a choice in a form that this version does not know counts as none', () => {
    for (const inFolder of [['own-2'], { is: 'own-2' }, 7, null]) expect(standing([slack('a', undefined, { inFolder }), jira(1, 100, { inFolder })])).toEqual({ a: 'own-1 by conversation', 'SHOP-1': 'SHOP-100 by parents' })
  })

  it('a conversation that stands in two folders of a file belongs to the first', () => {
    expect(standing([slack('a')], [PAY, own('own-3', 'Also', 'C0123ABCD')])).toEqual({ a: 'own-1 by conversation' })
  })

  it('one of Teams with the same id is another conversation', () => {
    const teams = { ...PAY, conversations: [{ app: 'teams' as const, id: 'C0123ABCD', name: 'x' }] }
    expect(standing([slack('a')], [teams])).toEqual({})
  })
})

describe('tickets that are joined to others', () => {
  it('have no place, but the way from a subtask to its epic leads over a task that is joined elsewhere', () => {
    const [task, subtask, lead] = [jira(2, 100), jira(3, 2), slack('s-1')]
    expect(whereTicketsStand(rowsFrom([task, subtask, lead]), []).places.get('SHOP-3')?.folder).toBe('SHOP-100')
    const { places } = whereTicketsStand(rowsFrom([{ ...task, joinedTo: 's-1' }, subtask, lead]), [])
    expect([...places].map(([id, at]) => [id, at.folder])).toEqual([['SHOP-3', 'SHOP-100']])
  })

  it('an epic in which only joined ones would stand is no folder', () => {
    const { places } = whereTicketsStand(rowsFrom([jira(100), { ...jira(2, 100), joinedTo: 's-1' }, slack('s-1')]), [])
    expect(places.size).toBe(0)
  })
})

describe('an epic that I chose', () => {
  it('is there while a ticket of mine names it, also a done one or one that I moved away', () => {
    expect(standing([jira(1, 100, { done: true }), slack('b', 'C0OTHER01', { inFolder: 'SHOP-100' })])['b']).toBe('SHOP-100 by choice')
    expect(standing([jira(1, 100, { inFolder: 'own-2' }), slack('b', 'C0OTHER01', { inFolder: 'SHOP-100' })])['b']).toBe('SHOP-100 by choice')
  })

  it('stays a folder when it is my own ticket, also once Jira has nothing else in it', () => {
    const { places, titles } = whereTicketsStand([jira(100), slack('b', 'C0OTHER01', { inFolder: 'SHOP-100' })], [])
    expect([...places].map(([id, p]) => [id, p.folder])).toEqual([['SHOP-100', 'SHOP-100'], ['b', 'SHOP-100']])
    expect(titles.get('SHOP-100')).toBe('Title 100')
  })

  it('a task that was the folder and got an epic takes along what I had put into it, below itself', () => {
    const { places } = whereTicketsStand([jira(1, 100), jira(10, 1), slack('b', 'C0OTHER01', { inFolder: 'SHOP-1' })], [])
    expect(places.get('b')).toEqual({ folder: 'SHOP-100', above: ['SHOP-1'], by: 'choice' })
  })

  it('the epic itself goes into another folder alone, and one that nobody else is left in is none', () => {
    const all = [jira(100, undefined, { inFolder: 'own-2' }), jira(1, 100), jira(2, 100)]
    expect(standing(all)).toEqual({ 'SHOP-100': 'own-2 by choice', 'SHOP-1': 'SHOP-100 by parents', 'SHOP-2': 'SHOP-100 by parents' })
    expect(standing([jira(100), jira(1, 100, { inFolder: 'own-2' })])).toEqual({ 'SHOP-1': 'own-2 by choice' })
    // Nor does it go into itself.
    expect(standing([jira(100, undefined, { inFolder: 'SHOP-100' })])).toEqual({})
  })

  it('the epics to choose from are those with something open, wherever I have moved it', () => {
    const { epics, titles } = whereTicketsStand([jira(1, 100), jira(2, 200, { done: true }), jira(3, 300, { inFolder: 'own-2' }), slack('a', 'C0OTHER01', { inFolder: 'SHOP-200' }), jira(4, 400, { done: true })], [BUGS])
    expect(epics.toSorted()).toEqual(['SHOP-100', 'SHOP-200', 'SHOP-300'])
    expect(titles.get('SHOP-300')).toBe('Epic 300')
  })
})

describe('any mixture', () => {
  it.each(Array.from({ length: 200 }, (_, n) => n + 1))('puts each ticket in one place, and nobody above himself: seed %i', (seed) => {
    let x = seed * 7919
    const rnd = (n: number): number => ((x = (x * 48271) % 2147483647), x % n)
    const count = 2 + rnd(25)
    const folders = [PAY, BUGS, own('own-3', 'On call', 'C0OTHER01')].slice(rnd(4))
    const choices = [undefined, undefined, 'own-1', 'own-2', 'own-3', 'own-9', `SHOP-${1 + rnd(count + 3)}`]
    const tickets = Array.from({ length: count }, (_, n): Ticket => {
      const choice = choices[rnd(choices.length)]
      const over = { done: rnd(5) === 0, ...(choice !== undefined && { inFolder: choice }) }
      return rnd(3) === 0 ? slack(`s${n}`, ['C0123ABCD', 'C0OTHER01', 'C0OTHER02'][rnd(3)]!, over) : jira(n + 1, rnd(2) ? 1 + rnd(count + 3) : undefined, over)
    })
    const { places, titles } = whereTicketsStand(tickets, folders)
    // By the test's own reading: the choice, the conversation, and what Jira alone would say.
    const byJira = whereTicketsStand(tickets.map((t) => ({ ...t, inFolder: undefined })), []).places
    const isHere = (key: string): boolean => tickets.some((t) => t.source !== 'slack' && (t.key === key || t.parent?.key === key))
    for (const t of tickets) {
      const at = places.get(t.id)
      const choice = t.inFolder as string | undefined
      if (folders.some((f) => f.id === choice)) expect(at).toMatchObject({ folder: choice, by: 'choice' })
      else if (choice?.startsWith('SHOP-') && choice !== t.key && isHere(choice)) expect(at?.by).toBe('choice')
      else if (t.source === 'slack') expect(at?.folder).toBe(folders.find((f) => f.conversations.some((c) => c.id === t.slack!.channelId))?.id)
      else if (at) expect(at).toMatchObject({ folder: byJira.get(t.id)?.folder ?? t.key, by: 'parents' })
      if (at) expect(titles.get(at.folder)).toBeTruthy()
      // Up from one to the next always ends.
      for (let next = at?.above[0], steps = 0; next !== undefined; next = places.get(next)?.above[0]) expect(++steps).toBeLessThan(count + 1)
    }
    const again = whereTicketsStand(tickets.toReversed(), folders).places
    expect(new Map([...again].toSorted())).toEqual(new Map([...places].toSorted()))
  })
})

describe('the conversation of a ticket', () => {
  it('is that of its own thread, by the link, and none for a ticket that is not from Slack or Teams', () => {
    expect(chatOf(slack('a'))).toEqual({ app: 'slack', id: 'C0123ABCD', name: '#payments' })
    expect(chatOf(directTicket([asks('Ivo Brandt', 'hi')], { channel: 'DM' }))).toEqual({ app: 'slack', id: 'D0123ABCD', name: 'Ivo Brandt' })
    expect(chatOf(directTicket([asks('Ivo Brandt', 'hi'), mine('yes', SENT + MINUTE)], { channel: 'Ivo Brandt' }))?.name).toBe('Ivo Brandt')
    expect(chatOf(teamsTicket('group', [teamsAsks(1, 'x')]))).toMatchObject({ app: 'teams', name: 'Release crew' })
    expect(chatOf(withThreads(jira(1), [asks('Ann Poe', 'x')]))).toBeUndefined()
    // Nobody knows where it was.
    expect(chatOf(slackTicket([asks('Jane Doe', 'x')], { permalink: '', channelId: undefined }))).toBeUndefined()
  })

  it('is named in the words of the tick, a channel by its name and a person by his', () => {
    expect(chatWords(chatOf(slack('a'))!)).toBe('All of #payments')
    expect(chatWords(chatOf(directTicket([asks('Ivo Brandt', 'hi')], { channel: 'Ivo Brandt' }))!)).toBe('All with Ivo Brandt')
    expect(chatWords({ app: 'slack', id: 'D0123ABCD', name: '' })).toBe('All of this conversation')
    expect(chatOf(slackTicket([asks('Jane Doe', 'x')], { channel: '' }))!.name).toBe('')
  })
})

describe('the name of a folder', () => {
  it('is cleaned like other text that is shown', () => {
    expect(cleanFolderName('  On\u202E \n call\u200B ')).toBe('On call')
  })
  it('has 1 to 60 characters, and is there once, whatever the case', () => {
    expect(folderNameProblem('Payments', [])).toBeUndefined()
    expect(folderNameProblem('', [])).toBe('Give it a name.')
    expect(folderNameProblem('\u3164', [])).toBe('Give it a name.')
    expect(folderNameProblem('x'.repeat(60), [])).toBeUndefined()
    expect(folderNameProblem('\u{1F600}'.repeat(60), [])).toBeUndefined()
    expect(folderNameProblem('x'.repeat(61), [])).toBe('A name has at most 60 characters.')
    expect(folderNameProblem('payMENTS', [PAY])).toBe('You have a folder "Payments" already.')
    // Its own name, written another way, is no second one.
    expect(folderNameProblem('payMENTS', [PAY], PAY.id)).toBeUndefined()
  })
})
