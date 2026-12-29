// The pills above the list: only what the user has. One that nobody has connected would lead to an empty list and ask what it is for.
import { describe, expect, it } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { pillsOf, sourcesShown, type Connected } from '../../src/renderer/src/tickets/sourceFilter'
import { asks, slackTicket } from '../shared/slackTickets'
import { asks as teamsAsks, teamsRef, teamsTicket } from '../shared/teams'

const of = (source: Ticket['source'], over: Partial<Ticket> = {}): Ticket => ({ id: `${source}-1`, source, key: 'X-1', title: 'x', createdAt: 1, updatedAt: 1, done: false, ...over })
const slack = slackTicket([asks('Ann Poe', 'can you look?')])
const teams = teamsTicket('chat', [teamsAsks(1, 'hello')])
const NONE: Connected = { slack: false, teams: false, jira: false }

describe('which pills there are', () => {
  it.each<[string, Ticket[], Partial<Connected>, string[]]>([
    ['nothing at all: no row of pills', [], {}, []],
    ['Slack alone, with or without a ticket', [], { slack: true }, []],
    ['Slack and Jira are read, and there is no ticket yet', [], { slack: true, jira: true }, ['all', 'slack', 'jira']],
    ['Teams and Jira, never Slack', [teams, of('jira')], { teams: true, jira: true }, ['all', 'teams', 'jira']],
    ['tickets of my own alone', [of('manual')], {}, []],
    ['tickets of my own beside Slack', [of('manual')], { slack: true }, ['all', 'slack', 'manual']],
    ['my own ones that are done count, or the pill would come and go', [of('manual', { done: true })], { slack: true }, ['all', 'slack', 'manual']],
    ['Slack was turned off, and one of its tickets is open', [slack, of('jira')], { jira: true }, ['all', 'slack', 'jira']],
    ['Slack was turned off, and its tickets are done', [{ ...slack, done: true }, of('jira'), of('manual')], { jira: true }, ['all', 'jira', 'manual']],
    ['a thread of Teams that is attached to a ticket of Jira', [of('jira', { linked: [teamsRef('group', [teamsAsks(1, 'hello')])] })], { jira: true }, ['all', 'teams', 'jira']],
    ['all of them', [of('manual')], { slack: true, teams: true, jira: true }, ['all', 'slack', 'teams', 'jira', 'manual']]
  ])('%s', (_name, tickets, connected, expected) => {
    expect(pillsOf(sourcesShown(tickets, { ...NONE, ...connected }))).toEqual(expected)
  })
})
