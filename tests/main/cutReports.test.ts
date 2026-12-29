import { describe, expect, it } from 'vitest'
import { MAX_MESSAGE_CHARS } from '@shared/slackThread'
import { shorten } from '@shared/text'
import type { SlackRef, Ticket } from '@shared/ticket'
import { hiddenFor, splitOff, takeIn } from '../../src/main/watcher/joining'
import { applyInboxItem } from '../../src/main/watcher/inbox'

// A message is kept up to 2,000 characters and the text of a report up to 4,000. The schema of `add_to_inbox` cuts both, and what
// it cut ends in "…": the longer text has to be found by the shorter one all the same.
const NOW = 1_700_100_000_000
const [T1, T2] = ['1700000000.000100', '1700000060.000100']
const long = (what: string): string => `${what} ABC-1. ${'word '.repeat(600)}and that is the end`
const link = (channelId: string, ts: string): string => `https://x.slack.com/archives/${channelId}/p${ts.replace('.', '')}`
const report = (text: string, channelId = 'C0123ABCD', ts = T1) => ({
  channel: '#x', author: 'Jane Doe', permalink: link(channelId, ts), threadTs: '', text: shorten(text, 4000),
  messages: [{ ts, author: 'Jane Doe', text: shorten(text, MAX_MESSAGE_CHARS), mentionsMe: true }]
})
const jira = (over: Partial<Ticket> = {}): Ticket => ({ id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'x', createdAt: 1, updatedAt: 1, done: false, ...over })

describe('a long ask, cut by the schema of the report, keeps all of its text', () => {
  const text = long('see')
  const alone = (): Ticket => applyInboxItem([], report(text), NOW).ticket

  it('as a ticket of its own', () => {
    expect(alone().slack?.messages?.[0]?.text).toMatch(/\u2026$/)
    expect(alone().description).toBe(text)
  })

  it('when it goes into a Jira ticket and is given its own again', () => {
    const own = alone()
    const host = takeIn(jira(), own, NOW)!
    const hidden: Ticket = { ...own, mergedInto: host.id }
    const [ref] = host.linked as [SlackRef]
    const split = splitOff([host, hidden], host.id, { channelId: ref.channelId!, threadTs: ref.threadTs }, NOW)
    expect(split?.own.description).toBe(text)
  })

  it('in the hidden ticket that a check brings up to date', () => {
    const own = alone()
    const host = takeIn(jira(), own, NOW)!
    const [ref] = host.linked as [SlackRef]
    const later: SlackRef = { ...ref, messages: [...ref.messages!, { ts: T2, author: 'Bob Loe', text: 'me too' }] }
    const hidden = hiddenFor([host, { ...own, mergedInto: host.id }], { ...host, linked: [later] }, later, NOW)
    expect(hidden?.description).toBe(text)
  })

  it('when two old tickets of one conversation become one', () => {
    const [one, two] = [text, long('and')]
    const talk = (t: string, ts: string): Ticket => ({ ...applyInboxItem([], report(t, 'D0123ABCD', ts), NOW).ticket, id: ts })
    const joined = takeIn(talk(one, T1), talk(two, T2), NOW)
    // There is no room for both, and the later one is whole.
    expect(joined?.description).toBe(two)
  })
})
