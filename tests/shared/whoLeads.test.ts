// Who leads when tickets are joined: by what the app itself knows, and never by a word of others.
import { describe, expect, it } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { busyWords, covers, hiddenWords, leadWords, markedOf, onlyThereWords, pauseWords, whoLeads, workWords, type Worked } from '@shared/whoLeads'
import { slackTicket, asks } from './slackTickets'

const S = '11111111-1111-4111-8111-111111111111'
const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: 'Refunds', createdAt: n, updatedAt: n, done: false, ...over })
const slack = (n: number, over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Ann Poe', 'x')], {}, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: n, ...over })
const who = (tickets: Ticket[], running: string[] = []): string => {
  const r = whoLeads(tickets, (id) => running.includes(id))
  return 'refused' in r ? r.refused : 'choose' in r ? `one of ${r.choose.map((t) => t.id).join(', ')}` : `${r.lead.id}: ${leadWords(r)}`
}

describe('who leads', () => {
  it('none is started: the one from Jira, else the oldest', () => {
    expect(who([slack(1), jira(5)])).toBe('SHOP-5: SHOP-5 leads, as it is the one from Jira.')
    expect(who([slack(3), slack(2)])).toBe('slack-2: SLACK-2 leads, as it is the oldest.')
    expect(who([jira(5), slack(1), jira(4)])).toBe('SHOP-4: SHOP-4 leads, as it is the oldest from Jira.')
  })

  it('one is started: that one, whatever it is from, also while its session is only starting', () => {
    expect(who([jira(1), slack(9, { sessionId: S })])).toBe('slack-9: SLACK-9 leads, as it has the session.')
    expect(who([jira(1), slack(9)], ['slack-9'])).toBe('slack-9: SLACK-9 leads, as it has the session.')
  })

  it('without a session one that has a folder already, or its branch would be out of sight', () => {
    expect(who([jira(1), slack(9, { worktreePath: '/w/x' })])).toBe('slack-9: SLACK-9 leads, as it has a folder already.')
    expect(who([jira(1, { worktreePath: '/w/y' }), slack(9, { sessionId: S })])).toBe('slack-9: SLACK-9 leads, as it has the session.')
  })

  it('two are started: the user says who goes on, and the other one is to be paused', () => {
    const [a, b, c] = [jira(1, { sessionId: S, worktreePath: '/w/1' }), slack(9, { sessionId: S, worktreePath: '/w/9' }), slack(3, { worktreePath: '/w/3' })]
    expect(who([a, b, c])).toBe('one of SHOP-1, slack-9')
    const r = whoLeads([a, b, c], () => false, 'slack-9')
    expect(r).toMatchObject({ lead: { id: 'slack-9' }, why: 'picked', pauses: [{ id: 'SHOP-1' }], hides: ['SLACK-3'] })
    if (!('lead' in r)) throw new Error('nobody leads')
    expect([leadWords(r), pauseWords(r), hiddenWords(r)]).toEqual([
      'SLACK-9 leads, as it goes on.',
      'SHOP-1 hands over what it knows, and its session is paused. Its folder and its branch stay.',
      'The folder of SLACK-3 stays on the disk, and is out of sight until you press "Separate".'
    ])
    // Whoever has no session is no answer, and a name that is not there neither.
    for (const id of ['slack-3', 'slack-77']) expect(whoLeads([a, b, c], () => false, id)).toHaveProperty('choose')
    // The question is only for two that have one: a pick does not lift another one over the only session.
    expect(whoLeads([a, c], () => false, 'slack-3')).toMatchObject({ lead: { id: 'SHOP-1' }, why: 'session', pauses: [] })
  })

  it('one that was paused by an earlier join keeps its session, and is no second answer', () => {
    const [a, b] = [jira(1, { sessionId: S }), slack(9, { sessionId: S, joinedTo: 'SHOP-1' })]
    expect(who([a, b, slack(3)])).toBe('SHOP-1: SHOP-1 leads, as it has the session.')
    expect(whoLeads([a, b, slack(3)], () => false)).toMatchObject({ pauses: [] })
    // With a third one the choice is between the two that go on by now, and it goes along with its lead.
    const third = slack(4, { sessionId: S })
    expect(who([a, b, third])).toBe('one of SHOP-1, slack-4')
    expect(whoLeads([a, b, third], () => false, 'slack-4')).toMatchObject({ pauses: [{ id: 'SHOP-1' }] })
    // Joined to one without a session, or in a ring, it has handed nothing over.
    expect(who([jira(1), b])).toBe('slack-9: SLACK-9 leads, as it has the session.')
    expect(who([{ ...a, joinedTo: 'slack-9' }, b])).toBe('one of SHOP-1, slack-9')
  })

  it('two of the same age have one order', () => {
    expect(who([slack(2, { id: 'b', key: 'B' }), slack(2, { id: 'a', key: 'A' })])).toBe(who([slack(2, { id: 'a', key: 'A' }), slack(2, { id: 'b', key: 'B' })]))
  })

  it('nobody, when one of them is joined in a way of another version: the dialog says so before the press', () => {
    const [one, other] = [{ id: 'SHOP-1', source: 'jira' as const, key: 'SHOP-1', title: 'x', createdAt: 1, updatedAt: 1, done: false }, { id: 'td-2', source: 'manual' as const, key: 'TD-2', title: 'x', createdAt: 2, updatedAt: 2, done: false }]
    expect(whoLeads([one, { ...other, joinedTo: { group: 'g-1' } }], () => false)).toEqual({ refused: expect.stringMatching(/^TD-2 is joined in a way that this version of the app does not know/) as string })
  })
})

describe('what each of two with a session has', () => {
  const has = (ticketId: string, over: Partial<Worked> = {}): Worked => ({ ticketId, folder: 'own', files: 0, commits: 0, unpushed: 0, ...over })

  it('marked is the one with work that is only in its folder, else the one used last', () => {
    expect(markedOf([has('a', { lastAt: 5 }), has('b', { lastAt: 9 })])).toBe('b')
    expect(markedOf([has('a', { lastAt: 5, files: 1 }), has('b', { lastAt: 9 })])).toBe('a')
    expect(markedOf([has('a', { lastAt: 5, commits: 2, unpushed: 2 }), has('b', { lastAt: 9, commits: 4 })])).toBe('a')
    // Of two that both have some, again the last one.
    expect(markedOf([has('a', { lastAt: 5, files: 1 }), has('b', { lastAt: 9, commits: 1, unpushed: 1 })])).toBe('b')
    // Pushed or not is not known: that never counts as only there, and for more than nothing.
    const unknown: Worked = { ticketId: 'b', folder: 'own', files: 0, commits: 1, lastAt: 9 }
    expect(markedOf([has('a', { lastAt: 5, files: 1 }), unknown])).toBe('a')
    expect(markedOf([has('a', { lastAt: 12 }), unknown])).toBe('b')
    expect(markedOf([has('a', { untold: 1 }), has('b', { lastAt: 9 })])).toBe('a')
    expect(markedOf([])).toBeUndefined()
  })

  it('is said beside it, and what is not known is never said to be nothing', () => {
    expect(workWords(has('a', { files: 3, commits: 2, unpushed: 2 }))).toBe('2 commits not pushed, 3 changed files')
    expect(workWords(has('a', { files: 1, commits: 1, unpushed: 0 }))).toBe('1 changed file, 1 commit pushed')
    expect(workWords(has('a'))).toBe('no changes')
    expect(workWords({ ticketId: 'a', folder: 'own', files: 0, commits: 2 })).toBe('2 commits, pushed or not is not known')
    expect(workWords({ ticketId: 'a', folder: 'own', files: 0 })).toBe('its commits are not known')
    expect(workWords({ ticketId: 'a', folder: 'own', commits: 0, unpushed: 0 })).toBe('its changed files are not known')
    expect(workWords(has('a', { untold: 2 }))).toBe('maybe changed files')
    expect(workWords({ ticketId: 'a', folder: 'gone' })).toBe('its folder is gone')
    expect(workWords({ ticketId: 'a', folder: 'gone', branch: 't-1', commits: 2, unpushed: 1 })).toBe('its folder is gone, 1 commit not pushed')
    expect(workWords({ ticketId: 'a', folder: 'gone', branch: 't-1', commits: 0 })).toBe('its folder is gone')
    expect(workWords(has('a', { commits: 1, isMerged: true }))).toBe('1 commit, its branch is deleted on the server')
    expect(workWords({ ticketId: 'a', folder: 'shared' })).toBe('no folder of its own, so its changes are not known')
    expect(workWords({ ticketId: 'a', folder: 'unread' })).toBe('git could not say what it has')
  })

  it('a command that runs is named where it has a name, and the word for one is none for another', () => {
    expect(busyWords('SLACK-8', { runs: ['npm run dev'] })).toBe('SLACK-8 has a command running (npm run dev). It ends with the session.')
    expect(busyWords('SLACK-8', { runs: [''] })).toBe('SLACK-8 has a command running. It ends with the session.')
    expect(busyWords('SLACK-8', { runs: ['a', '', 'b', 'c'] })).toBe('SLACK-8 has 4 commands running (a, b and 2 more). They end with the session.')
    expect(covers([{ runs: ['a', 'b'] }, 'text'], [{ runs: ['b'] }])).toBe(true)
    expect(covers([{ runs: ['', 'b'] }], [{ runs: ['', ''] }])).toBe(false)
    expect(covers(['works'], ['works', { runs: ['a'] }])).toBe(false)
    // One that is on its way can only be waited for.
    expect(covers(['starting'], ['starting'])).toBe(false)
  })

  it('what becomes of its folder is said as it is there', () => {
    const words = (worked: Worked): string => pauseWords({ pauses: [slack(8)] }, [{ ...worked, ticketId: 'slack-8' }])!.replace('SLACK-8 hands over what it knows, and its session is paused. ', '')
    expect(words(has('a', { branch: 't-1' }))).toBe('Its folder and its branch stay.')
    expect(words(has('a', { branch: null }))).toBe('Its folder stays.')
    expect(words({ ticketId: 'a', folder: 'gone', branch: 't-1' })).toBe('Its folder is gone already, and its branch stays.')
    expect(words({ ticketId: 'a', folder: 'gone' })).toBe('Its folder is gone already.')
    expect(words({ ticketId: 'a', folder: 'shared' })).toBe('It has no folder of its own.')
    const two = pauseWords({ pauses: [slack(8), slack(9)] }, [{ ticketId: 'slack-8', folder: 'gone' }, has('slack-9')])
    expect(two).toBe('SLACK-8 and SLACK-9 hand over what they know, and their sessions are paused. What each has stays where it is.')
  })

  it('what stays in the folder of the one that is paused is said before the press', () => {
    const keyOf = (): string => 'SLACK-8'
    expect(onlyThereWords([has('a', { files: 3, commits: 2, unpushed: 2 })], keyOf)).toBe('2 commits and 3 changed files of SLACK-8 are only in its folder. They stay there. The app merges nothing.')
    expect(onlyThereWords([has('a', { files: 1 })], keyOf)).toBe('1 changed file of SLACK-8 is only in its folder. It stays there. The app merges nothing.')
    expect(onlyThereWords([has('a', { commits: 4, unpushed: 0 })], keyOf)).toBe('Its commits stay on the branch of SLACK-8. The app merges nothing.')
    expect(onlyThereWords([has('a')], keyOf)).toBeUndefined()
    // Nobody can say whether these are anywhere else, so nobody does.
    expect(onlyThereWords([{ ticketId: 'a', folder: 'own', files: 1, commits: 2 }], keyOf)).toBe('1 changed file of SLACK-8 is only in its folder. It stays there. 2 commits of SLACK-8, pushed or not is not known: they stay there too. The app merges nothing.')
    expect(onlyThereWords([{ ticketId: 'a', folder: 'own', files: 0, commits: 1 }], keyOf)).toBe('1 commit of SLACK-8, pushed or not is not known: it stays there. The app merges nothing.')
    expect(onlyThereWords([{ ticketId: 'a', folder: 'gone', branch: 't-1', commits: 1, unpushed: 1 }], keyOf)).toBe('Its commits stay on the branch of SLACK-8. The app merges nothing.')
    expect(onlyThereWords([{ ticketId: 'a', folder: 'gone' }], keyOf)).toBeUndefined()
    expect(onlyThereWords([{ ticketId: 'a', folder: 'unread' }], keyOf)).toBe('What SLACK-8 has in its folder stays there. The app merges nothing.')
  })
})
