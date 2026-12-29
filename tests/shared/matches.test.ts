// Which tickets look like one piece of work, whom the user is asked about, and what a page says. By rule here; what Claude finds has its own test.
import { describe, expect, it } from 'vitest'
import { matchesByRule, pairOf, pairsBetween, pairsOf, standingOf, type Match } from '@shared/matches'
import type { Ticket } from '@shared/ticket'
import { asks, directTicket, MINUTE, SENT, slackLink, slackTicket, tsAt } from './slackTickets'

const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Title ${n}`, createdAt: n, updatedAt: n, done: false, ...over })
const at = (n: number): number => SENT + n * MINUTE
const slack = (n: number, text: string, over: Partial<Ticket> = {}): Ticket =>
  slackTicket([asks('Ann Poe', text, at(n))], { channelId: `C0CHAN0${n}`, permalink: slackLink(at(n), `C0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: 100 + n, ...over })
const direct = (n: number, text: string, over: Partial<Ticket> = {}): Ticket =>
  directTicket([asks('Bob Loe', text, at(n))], { channelId: `D0CHAN0${n}`, permalink: slackLink(at(n), `D0CHAN0${n}`) }, { id: `slack-${n}`, key: `SLACK-${n}`, createdAt: 100 + n, ...over })
const groups = (...tickets: Ticket[]): Array<[ids: string, why: string]> => matchesByRule(tickets).map((m) => [m.ids.join(' '), m.why])
const NONE = { apart: new Set<string>(), asked: new Set<string>() }
const standing = (tickets: Ticket[], over: Partial<typeof NONE> = {}, found: Match[] = []): ReturnType<typeof standingOf> => standingOf([...matchesByRule(tickets), ...found], tickets, { ...NONE, ...over })
const claude = (ids: string[], isSure = true): Match => ({ ids, why: 'both about the refund mails', by: 'claude', isSure })

describe('by rule', () => {
  it('the Jira key that a talk names, also in a direct message', () => {
    expect(groups(jira(214), jira(9), direct(1, 'any news on SHOP-214?'), slack(2, 'SHOP-214 fails, see https://x.atlassian.net/browse/SHOP-214'), slack(3, 'lunch?'))).toEqual([['SHOP-214 slack-1 slack-2', 'all name SHOP-214']])
  })

  it('a talk that names more than one thing says nothing: a list of keys, one in passing, a key beside a pull request, a scan', () => {
    const tasks = [jira(1), jira(2), jira(3)]
    for (const text of [
      'Standup: SHOP-1, SHOP-2 and SHOP-3 are still open',
      'can you review the login page? Like what we did in SHOP-2, not blocked by SHOP-3',
      // The user does not have the other one, and it is one all the same.
      'SHOP-1 or SHOP-300, which one first?',
      'SHOP-1 waits for https://github.com/acme/shop/pull/12',
      `SHOP-1, as in ${slackLink(at(9), 'C0OTHER1')}`
    ])
      expect(groups(...tasks, slack(1, text)), text).toEqual([])
    expect(groups(slack(1, 'Scan: CVE-2026-1111 CVE-2026-2222'), slack(2, 'is CVE-2026-1111 in the app?'))).toEqual([])
    expect(groups(slack(1, 'refunds fail'), slack(2, 'gifts fail'), slack(3, `see ${slackLink(at(1), 'C0CHAN01')} and ${slackLink(at(2), 'C0CHAN02')}`))).toEqual([])
    // A link to a message of its own thread is no other thing.
    expect(groups(jira(1), slack(1, `SHOP-1 again, see ${slackLink(at(1), 'C0CHAN01')}`))).toHaveLength(1)
  })

  it('a key says something only when its ticket is there and open', () => {
    const two = [slack(1, 'the export is slow again, like in SHOP-7'), slack(2, 'who can give me access? Same as SHOP-7')]
    expect(groups(...two, jira(7, { done: true }), jira(8))).toEqual([])
    expect(groups(...two, jira(8))).toEqual([])
    // Its row is open for another one.
    expect(groups(...two, jira(7, { done: true }), jira(8, { joinedTo: 'SHOP-7' }))).toEqual([])
    expect(groups(...two, jira(7))).toHaveLength(1)
  })

  it('the digest of a bot says nothing, also by the title that was made of it, and the words of people below it do', () => {
    const bot = (...more: ReturnType<typeof asks>[]): Ticket => ({ ...slackTicket([{ ...asks('Release Bot', 'Deployed: SHOP-1', at(1)), byApp: 'U0APP0001' }, ...more], {}, { id: 'slack-1', key: 'SLACK-1' }), title: 'Deployed: SHOP-1', description: 'Deployed: SHOP-1' })
    expect(groups(jira(1), bot(asks('Ann Poe', 'can you check this?', at(2))))).toEqual([])
    expect(groups(jira(1), bot(asks('Ann Poe', 'SHOP-1 broke the login', at(2))))).toHaveLength(1)
    // An old file has no messages: there the description is what was written.
    const old = bot()
    delete old.slack!.messages
    expect(groups(jira(1), old)).toHaveLength(1)
  })

  it('what an issue says of another one is no match: its epic, any above that, one that blocks it', () => {
    expect(groups(jira(1), jira(2, { description: 'Blocked by SHOP-1' }))).toEqual([])
    expect(groups(jira(1), jira(2, { parent: { key: 'SHOP-1' } }), jira(3, { parent: { key: 'SHOP-2' }, description: 'Part of SHOP-1' }))).toEqual([])
    // Nor do they join a talk about the one that they name.
    expect(groups(jira(1), jira(2, { description: 'Epic: SHOP-1' }), slack(1, 'how far is SHOP-1?'))).toEqual([['SHOP-1 slack-1', 'both name SHOP-1']])
  })

  it('a pull request, a CVE or GHSA id, whatever the case', () => {
    expect(groups(slack(1, 'see https://github.com/acme/shop/pull/12/files'), direct(2, 'https://github.com/Acme/shop/pull/12 is red'))).toEqual([['slack-1 slack-2', 'both link to acme/shop #12']])
    expect(groups(slack(1, 'is cve-2026-12345 ours?'), slack(2, 'CVE-2026-12345, again'), slack(3, 'CVE-2026-123456 is another'), slack(4, 'CVE-2026'))).toEqual([['slack-1 slack-2', 'both name CVE-2026-12345']])
    expect(groups(slack(1, 'GHSA-2345-cfgh-jmpq'), slack(2, 'ghsa-2345-cfgh-jmpq.'))).toEqual([['slack-1 slack-2', 'both name GHSA-2345-CFGH-JMPQ']])
  })

  it('a link to a message of the thread of the other one, and in a direct message only to that very message', () => {
    expect(groups(slack(1, 'refunds fail'), slack(2, `as in ${slackLink(at(1), 'C0CHAN01')}`))).toEqual([['slack-1 slack-2', 'SLACK-2 links to the thread of SLACK-1']])
    expect(groups(direct(1, 'refunds fail'), slack(2, `as in ${slackLink(at(1), 'D0CHAN01')}`))).toHaveLength(1)
    expect(groups(direct(1, 'refunds fail'), slack(2, `as in ${slackLink(at(7), 'D0CHAN01')}`))).toEqual([])
  })

  it('what stands in more than five tickets says nothing, done ones too', () => {
    const five = [1, 2, 3, 4].map((n) => slack(n, 'about SHOP-214'))
    expect(groups(jira(214), ...five)).toHaveLength(1)
    expect(groups(jira(214), ...five, slack(5, 'SHOP-214 is done', { done: true }))).toEqual([])
  })

  it('no half of a key, no word that only looks like one, no message of an app', () => {
    expect(groups(jira(21), jira(9), slack(1, `${'x'.repeat(1992)} SHOP-21`), slack(2, 'UTF-8'), slack(3, 'UTF-8 please'))).toEqual([])
    const byApp = slack(4, 'SHOP-21 was updated')
    byApp.title = ''
    byApp.description = ''
    byApp.slack!.messages![0]!.byApp = 'U0APP0001'
    expect(groups(jira(21), byApp)).toEqual([])
  })

  it('a done ticket is in no group, and joined ones are one', () => {
    expect(groups(jira(214, { done: true }), slack(1, 'SHOP-214'))).toEqual([])
    expect(groups(jira(214), slack(1, 'SHOP-214', { joinedTo: 'SHOP-214' }))).toEqual([])
    expect(groups(jira(214), slack(1, 'CVE-2026-12345', { joinedTo: 'SHOP-214' }), slack(2, 'CVE-2026-12345'))).toEqual([['SHOP-214 slack-2', 'both name CVE-2026-12345']])
  })
})

describe('whom the user is asked about', () => {
  const [a, b, c] = [jira(214), slack(1, 'SHOP-214 fails'), slack(2, 'SHOP-214 again')]
  it('a group with one from Slack or Teams, and a line on the page of each', () => {
    const { question, lines } = standing([a, b, c])
    expect(question).toEqual([{ ids: ['SHOP-214', 'slack-1', 'slack-2'], why: 'all name SHOP-214', by: 'rule', among: ['SHOP-214', 'slack-1', 'slack-2'] }])
    expect(lines['slack-1']).toEqual({ ids: ['SHOP-214', 'slack-2'], why: 'all name SHOP-214', by: 'rule' })
    expect(Object.keys(lines)).toHaveLength(3)
  })

  it('of Jira alone, or when Claude is not sure: only the line', () => {
    const { question, lines } = standing([jira(2, { description: 'CVE-2026-1111' }), jira(3, { description: 'CVE-2026-1111' })])
    expect([question, Object.keys(lines)]).toEqual([[], ['SHOP-2', 'SHOP-3']])
    const maybe = standing([jira(1), slack(2, 'mails')], {}, [claude(['SHOP-1', 'slack-2'], false)])
    expect([maybe.question, maybe.lines['SHOP-1']]).toEqual([[], { ids: ['slack-2'], why: 'both about the refund mails', by: 'claude' }])
  })

  it('kept apart: neither, and for good, also under another lead', () => {
    const apart = new Set([pairOf('SHOP-214', 'slack-1')])
    expect(standing([a, b], { apart })).toEqual({ question: [], lines: {} })
    // SLACK-1 leads another one by now.
    expect(standing([a, b, slack(3, 'hm', { joinedTo: 'slack-1' })], { apart })).toEqual({ question: [], lines: {} })
  })

  it('kept apart, also when the app has merged one of them into another ticket since, or a third one leads both', () => {
    const [x, y] = [direct(1, 'CVE-2026-1111 in the shop'), direct(2, 'CVE-2026-1111 in the app')]
    const apart = new Set([pairOf('slack-1', 'slack-2')])
    // SHOP-5 has the thread of SLACK-1, whose own ticket is hidden.
    const merged = [{ ...slack(1, 'CVE-2026-1111 in the shop'), mergedInto: 'SHOP-5' }, y, jira(5, { linked: [slack(1, 'CVE-2026-1111 in the shop').slack!] })]
    expect(groups(...merged)).toEqual([['slack-2 SHOP-5', 'both name CVE-2026-1111']])
    expect(standing(merged, { apart })).toEqual({ question: [], lines: {} })
    expect(standing(merged, { asked: apart }).question).toEqual([])
    expect(standing([{ ...x, joinedTo: 'SHOP-6' }, y, jira(6)], { apart })).toEqual({ question: [], lines: {} })
  })

  it('a ticket that the user made of a thread is never asked about, by a rule or by Claude', () => {
    const own = slack(1, 'is SHOP-214 the reason?', { ownTicket: true })
    expect(standing([a, own, c], {}, [claude(['slack-1', 'SHOP-9']), claude(['SHOP-214', 'slack-1'])]).question.map((q) => q.ids)).toEqual([['SHOP-214', 'slack-2']])
    expect(standing([jira(9), own], {}, [claude(['SHOP-9', 'slack-1'], false)])).toEqual({ question: [], lines: {} })
    // Joined by the user, it is a part of that row, and its words still ask nothing.
    expect(standing([jira(9), slack(1, 'CVE-2026-1111', { ownTicket: true, joinedTo: 'SHOP-9' }), slack(2, 'CVE-2026-1111')], {}, [claude(['slack-1', 'slack-2'])])).toEqual({ question: [], lines: {} })
  })

  it('asked once: then only the line', () => {
    const { question, lines } = standing([a, b, c], { asked: new Set(pairsOf(['SHOP-214', 'slack-1', 'slack-2'])) })
    expect([question, Object.keys(lines).length]).toEqual([[], 3])
  })

  it('a new one in a group that was answered: that one alone', () => {
    const kept = { apart: new Set([pairOf('SHOP-214', 'slack-1')]) }
    expect(standing([a, b, c], kept).question).toMatchObject([{ ids: ['SHOP-214', 'slack-2'], among: ['SHOP-214', 'slack-1', 'slack-2'] }])
    const later = { asked: new Set([pairOf('SHOP-214', 'slack-1')]) }
    expect(standing([a, b, c], later).question).toMatchObject([{ ids: ['SHOP-214', 'slack-2'] }])
    expect(standing([a, { ...b, joinedTo: 'SHOP-214' }, c]).question).toMatchObject([{ ids: ['SHOP-214', 'slack-2'] }])
  })

  it('two in which Claude Code has worked are asked about like any others: the question says who goes on', () => {
    const [s, t] = [{ ...a, sessionId: 'one' }, { ...b, sessionId: 'two' }]
    const three = standing([s, t, c])
    expect(three.question).toMatchObject([{ ids: ['SHOP-214', 'slack-1', 'slack-2'] }])
    expect(three.lines['slack-1']).toEqual({ ids: ['SHOP-214', 'slack-2'], why: expect.any(String) as string, by: 'rule' })
  })

  it('a ticket stands in one group of the question, and a larger group that is as sure takes the smaller one in', () => {
    const { question } = standing([a, jira(9), slack(4, 'mails')], {}, [claude(['SHOP-214', 'slack-4']), claude(['SHOP-9', 'slack-4'])])
    expect(question.map((q) => q.ids)).toEqual([['SHOP-214', 'slack-4']])
    const wider = standing([a, b, slack(5, 'gift cards')], {}, [claude(['SHOP-214', 'slack-1', 'slack-5'])])
    expect(wider.question).toMatchObject([{ ids: ['SHOP-214', 'slack-1', 'slack-5'], by: 'claude' }])
  })

  it('one that a newer version has joined in a way of its own is left alone', () => {
    expect(standing([a, slack(1, 'SHOP-214 fails', { joinedTo: { lead: 'SHOP-214' } })])).toEqual({ question: [], lines: {} })
  })

  it('what is gone, done or joined since is in none', () => {
    const found = [claude(['SHOP-1', 'slack-2', 'slack-9'])]
    expect(standing([jira(1), slack(2, 'x', { done: true })], {}, found)).toEqual({ question: [], lines: {} })
    expect(standing([jira(1), slack(2, 'x', { joinedTo: 'SHOP-1' })], {}, found)).toEqual({ question: [], lines: {} })
  })
})

it('two rows are apart with all that is in them, also what went into one of their tickets', () => {
  const tickets = [jira(1), slack(2, 'x', { joinedTo: 'SHOP-1' }), slack(3, 'y'), { ...slack(4, 'y'), mergedInto: 'slack-3' }, jira(5)]
  tickets[2]!.linked = [tickets[3]!.slack!]
  // Whichever ticket of a row is named.
  expect(pairsBetween(['slack-2', 'slack-3'], tickets).toSorted()).toEqual(['SHOP-1\nslack-3', 'SHOP-1\nslack-4', 'slack-2\nslack-3', 'slack-2\nslack-4'])
  expect(pairsBetween(['SHOP-1', 'slack-2'], tickets)).toEqual([])
})

it('a time of a message is one of the other thread only in its own channel', () => {
  expect(groups(slack(1, 'refunds fail'), slack(2, `as in ${slackLink(at(1), 'C0OTHER1')}`), slack(3, tsAt(at(1))))).toEqual([])
})

it('an issue that was made for a ticket is asked about, whatever the two are from, and one in doubt is not', () => {
  const its = (id: string, over: Partial<Ticket>): Ticket => ({ id, source: 'manual', key: id.toUpperCase(), title: 'Words', createdAt: 1, updatedAt: 1, done: false, ...over })
  const [mine, made] = [its('my-1', {}), its('shop-7', { source: 'jira', madeFor: 'my-1' })]
  const askedOf = (tickets: Ticket[], apart: string[] = []): string[] => standingOf(matchesByRule(tickets), tickets, { apart: new Set(apart), asked: new Set() }).question.map((q) => q.why)
  expect(askedOf([mine, made])).toEqual(['you made SHOP-7 for MY-1'])
  expect(askedOf([mine, made], [pairOf('my-1', 'shop-7')])).toEqual([])
  expect(askedOf([{ ...mine, joinedTo: 'shop-7' }, made])).toEqual([])
  expect(askedOf([{ ...mine, jiraNew: { site: 'example.atlassian.net', key: 'SHOP', title: 'x', at: 1, isOpen: true } }, made])).toEqual([])
})
