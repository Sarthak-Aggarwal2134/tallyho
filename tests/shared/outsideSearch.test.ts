import { describe, expect, it } from 'vitest'
import { ticketOf, type OutsideHit } from '@shared/outsideSearch'
import type { Ticket } from '@shared/ticket'
import { asks, directTicket, SENT, slackTicket, tsAt, MINUTE } from './slackTickets'

const TS = tsAt(SENT)
const LATER = tsAt(SENT + MINUTE)
const inSlack = (channelId: string, ts: string, threadTs?: string): OutsideHit => ({ id: '1-0', source: 'slack', url: '', text: '', where: '', slack: { channelId, ts, ...(threadTs && { threadTs }) } })
const inJira = (key: string, site = 'team.atlassian.net'): OutsideHit => ({ id: '1-0', source: 'jira', url: `https://${site}/browse/${key}`, text: '', where: key })
const jira = (over: Partial<Ticket> = {}): Ticket => ({ id: 'j', source: 'jira', key: 'PAY-7', title: 'x', url: 'https://team.atlassian.net/browse/PAY-7', createdAt: 1, updatedAt: 1, done: false, ...over })

describe('the ticket that a hit is already', () => {
  const thread = slackTicket([asks('Jane Doe', 'hello')])

  it('a message of a channel: the ticket with its thread, its own or attached to it', () => {
    expect(ticketOf(inSlack('C0123ABCD', TS), [thread])).toBe(thread)
    // A reply that the ticket does not have yet.
    expect(ticketOf(inSlack('C0123ABCD', LATER, TS), [thread])).toBe(thread)
    expect(ticketOf(inSlack('C0123ABCD', LATER), [thread])).toBeUndefined()
    expect(ticketOf(inSlack('C0OTHER00', TS), [thread])).toBeUndefined()
    const home = jira({ linked: [thread.slack!] })
    expect(ticketOf(inSlack('C0123ABCD', TS), [{ ...thread, mergedInto: 'j' }, home])).toBe(home)
  })

  it('a direct message: only when the ticket has that very message, for a conversation is about many things', () => {
    const direct = directTicket([asks('Jane Doe', 'lunch?')], { leftOut: [tsAt(SENT - MINUTE)] })
    expect(ticketOf(inSlack('D0123ABCD', TS), [direct])).toBe(direct)
    expect(ticketOf(inSlack('D0123ABCD', tsAt(SENT - MINUTE)), [direct])).toBe(direct)
    expect(ticketOf(inSlack('D0123ABCD', LATER), [direct])).toBeUndefined()
  })

  it('an issue: by its key and its site, or one that the user made by hand for it', () => {
    expect(ticketOf(inJira('PAY-7'), [jira()])?.id).toBe('j')
    expect(ticketOf(inJira('PAY-7', 'old.atlassian.net'), [jira()])).toBeUndefined()
    expect(ticketOf(inJira('PAY-8'), [jira()])).toBeUndefined()
    expect(ticketOf(inJira('PAY-7'), [jira({ source: 'manual', url: undefined, key: 'pay-7' })])?.id).toBe('j')
  })

  it('an issue whose ticket has no address is that ticket, but one with the right address goes first', () => {
    for (const url of [undefined, '', 'PAY-7']) expect(ticketOf(inJira('PAY-7'), [jira({ url })])?.id, String(url)).toBe('j')
    expect(ticketOf(inJira('PAY-7'), [jira({ url: undefined }), jira({ id: 'k' })])?.id).toBe('k')
    expect(ticketOf(inJira('PAY-7'), [jira({ source: 'manual', url: undefined }), jira({ id: 'k', url: undefined })])?.id).toBe('k')
  })

  it('an issue whose ticket went into another one is the one that it is in', () => {
    const home = jira({ id: 'home', source: 'manual', key: 'TD-1', url: undefined })
    expect(ticketOf(inJira('PAY-7'), [jira({ mergedInto: 'home' }), home])).toBe(home)
  })
})
