// What the dialog says before "Create in Jira" is pressed, and what stands in it before anybody has written.
import { describe, expect, it } from 'vitest'
import { askedFor, becomesWords, canHaveIssue, firstDescription, leadsOn, quotedMessage } from '@shared/issueFor'
import { asRow } from '@shared/joined'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { asks, slackLink, slackTicket, SENT } from './slackTickets'

const LINK = slackLink(SENT, 'C0CHAN02')
const slack = (over: Partial<Ticket> = {}, text = 'Can you look?\n\n"Done", he said.'): Ticket => slackTicket([asks('Ann Poe', text)], { channelId: 'C0CHAN02', permalink: LINK }, { id: 'slack-2', key: 'SLACK-2', ...over })
const mine = (over: Partial<Ticket> = {}): Ticket => ({ id: 'my-1', source: 'manual', key: 'MY-1', title: 'Retry', description: 'My own words', createdAt: 1, updatedAt: 1, done: false, ...over })
const jira = (over: Partial<Ticket> = {}): Ticket => ({ ...mine(), id: 'j-1', source: 'jira', key: 'SHOP-1', ...over })
const mark = { site: 'example.atlassian.net', key: 'SHOP', title: 'x', at: 1 }
const idle = (): boolean => false

it('is offered for a ticket from Slack or made here, and never where one from Jira is in the row, or may be', () => {
  expect([slack(), mine(), asRow(slack(), [mine()])].map(canHaveIssue)).toEqual([true, true, true])
  expect([jira(), asRow(slack(), [jira()]), mine({ jiraNew: { ...mark, isOpen: true } }), mine({ id: WATCHER_TICKET_ID })].map(canHaveIssue)).toEqual([false, false, false, false])
  // The user has said that it is not there.
  expect(canHaveIssue(mine({ jiraNew: { ...mark, saidAt: 2 } }))).toBe(true)
})

describe('who leads', () => {
  it('the new issue, unless a ticket of the row has a session or a folder: then the words say so, and that its branch keeps its name', () => {
    expect([leadsOn(slack(), idle), leadsOn(asRow(slack(), [mine()]), idle)]).toEqual([undefined, undefined])
    expect(becomesWords(undefined)).toBe('The two become one row, and Claude works under the key.')
    expect(becomesWords(leadsOn(slack({ worktreePath: '/x', branch: 'slack-2' }), idle))).toBe('The two become one row. SLACK-2 leads, as it has a folder already. Its branch keeps its name.')
    const started = slack({ sessionId: 's', worktreePath: '/x', branch: 'slack-2' })
    expect(becomesWords(leadsOn(started, idle))).toBe('The two become one row. SLACK-2 leads, as it has the session. Its branch keeps its name. Claude hears of the key only by a text in its prompt that you send, or by “Tell Claude”.')
    expect(leadsOn(slack(), (id) => id === 'slack-2')?.lead.id).toBe('slack-2')
  })
})

describe('the description', () => {
  it('begins with the link alone, and one that was made here begins empty', () => {
    expect([firstDescription(slack()), firstDescription(mine()), firstDescription(mine({ url: 'https://example.com' }))]).toEqual([`From Slack: ${LINK}`, '', ''])
    expect(firstDescription(slackTicket([], { permalink: 'javascript:alert(1)' }, { url: 'javascript:alert(1)' }))).toBe('')
  })
  it('gets the message with who wrote it, and each of its lines is marked', () => {
    expect(quotedMessage(slack())).toBe('Ann Poe wrote:\n> Can you look?\n>\n> "Done", he said.')
    expect(quotedMessage(mine())).toBeUndefined()
  })
})

it('knows what was asked for it before, also of one that is joined to it, and nothing of what is over', () => {
  const [row, waits, made] = [asRow(slack(), [mine({ joinedTo: 'slack-2' })]), mine({ id: 'my-2', jiraNew: { ...mark, isOpen: true, for: 'my-1' } }), jira({ madeFor: 'slack-2' })]
  expect(askedFor(row, [slack(), mine({ joinedTo: 'slack-2' }), waits, made])).toEqual({ waits, made })
  expect(askedFor(row, [slack(), { ...waits, done: true }, { ...made, done: true }])).toEqual({})
  expect(askedFor(row, [slack({ joinedTo: 'j-1' }), made])).toEqual({})
})
