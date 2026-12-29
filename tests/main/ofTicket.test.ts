// What a window of one ticket names is looked up: whose it is, main says.
import { describe, expect, it } from 'vitest'
import { placesIn } from '@shared/slackReply'
import type { Ticket } from '@shared/ticket'
import { createOfTicket } from '../../src/main/windows/ofTicket'

const base = { source: 'slack' as const, title: 't', createdAt: 1, updatedAt: 1, done: false }
const ts = (n: number): string => `17667000${n}.000100`
const thread = (channelId: string, at: number, text = 'x') => ({ channel: 'support', author: 'Robin', channelId, permalink: `https://example.slack.com/archives/${channelId}/p${ts(at).replace('.', '')}?thread_ts=${ts(at)}&cid=${channelId}`, threadTs: ts(at), readAt: 1, messages: [{ ts: ts(at), author: 'Robin', text }] })
const tickets: Record<string, Ticket> = {
  A: { ...base, id: 'A', key: 'A-1', repoPath: '/tmp', slack: thread('C0EXAMPLE1', 10, 'see https://docs.example.com/a') },
  B: { ...base, id: 'B', key: 'B-1', repoPath: '/usr', slack: thread('C0EXAMPLE1', 20, 'see https://docs.example.com/b') },
  // Its thread has gone to another ticket, and what may have gone through there is still written here.
  C: { ...base, id: 'C', key: 'C-1', replies: [{ channelId: 'C0EXAMPLE1', threadTs: ts(30), at: 1, after: '', how: 'send', text: 'x', isOpen: true }] }
}
const who = createOfTicket({ ticket: async (id) => tickets[id] ?? Promise.reject(new Error('EACCES')), isOwnFile: async () => false, shownBy: new Map([['A', 'https://github.com/o/r/pull/1']]) })

describe('what is of a ticket', () => {
  it('a conversation in Slack: one of its threads, or one with a mark on it', async () => {
    const at = (n: number): object => ({ channelId: 'C0EXAMPLE1', threadTs: ts(n) })
    expect([await who.isOwnPlace('A', at(10)), await who.isOwnPlace('A', at(20)), await who.isOwnPlace('C', at(30)), await who.isOwnPlace('nobody', at(10))]).toEqual([true, false, true, false])
    for (const wrong of [undefined, null, 'C0EXAMPLE1', { channelId: 7 }, { channelId: 'C0EXAMPLE1', threadTs: {} }, { channelId: '../x', threadTs: ts(10) }]) expect(await who.isOwnPlace('A', wrong)).toBe(false)
  })

  it('each place that the field of a ticket offers is its own', async () => {
    const direct = { ...thread('D0EXAMPLE1', 40), messages: [{ ts: ts(40), author: 'Robin', text: 'x' }, { ts: ts(42), author: 'Robin', text: 'y', threadTs: ts(41) }] }
    for (const slack of [thread('C0EXAMPLE1', 10), direct]) {
      const its = createOfTicket({ ticket: async () => ({ ...tickets['A']!, slack }), isOwnFile: async () => false, shownBy: new Map() })
      expect(placesIn(slack).length).toBeGreaterThan(0)
      for (const place of placesIn(slack)) expect(await its.isOwnPlace('A', place), JSON.stringify(place)).toBe(true)
    }
  })

  it('a link: those that every ticket may open, and one that stands in its own messages', async () => {
    expect([await who.isOwnLink('A', 'https://docs.example.com/a'), await who.isOwnLink('A', 'https://docs.example.com/b'), await who.isOwnLink('A', 'https://example.atlassian.net/browse/A-1')]).toEqual([true, false, true])
    expect([await who.isOwnLink('A', undefined), await who.isOwnLink('nobody', 'https://docs.example.com/a')]).toEqual([false, false])
  })

  it('a repo, however it is written, and a pull request that this ticket was given', async () => {
    expect([await who.isOwnRepo('A', '/private/tmp'), await who.isOwnRepo('A', '/tmp/../tmp'), await who.isOwnRepo('A', '/usr'), await who.isOwnRepo('C', '/usr'), await who.isOwnRepo('A', undefined)]).toEqual([process.platform === 'darwin', true, false, false, false])
    expect([await who.isOwnPull('A', 'https://github.com/o/r/pull/1'), await who.isOwnPull('B', 'https://github.com/o/r/pull/1'), await who.isOwnPull('A', undefined)]).toEqual([true, false, false])
  })
})
