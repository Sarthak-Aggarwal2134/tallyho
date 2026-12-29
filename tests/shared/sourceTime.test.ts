import { describe, expect, it } from 'vitest'
import { sourceTimeFrom, ticketTime, withSourceFields } from '@shared/sourceTime'
import type { Ticket } from '@shared/ticket'

const NOW = Date.UTC(2026, 11, 22, 12)
const MIN = 60_000

describe('sourceTimeFrom', () => {
  const at = Date.UTC(2026, 11, 1, 4)

  it.each([
    ['an offset without a colon, as Jira writes it', '2026-12-01T09:30:00.000+0530'],
    ['an offset with a colon', '2026-12-01T09:30:00.000+05:30'],
    ['an offset west of Greenwich', '2026-11-30T20:00:00-0800'],
    ['UTC', '2026-12-01T04:00:00Z'],
    ['no seconds, and an offset without a colon, as the new Jira connector writes it', '2026-11-30T20:00-0800'],
    ['no seconds, east of Greenwich', '2026-12-01T09:30+0530'],
    ['no seconds, and an offset with a colon', '2026-12-01T09:30+05:30'],
    ['no seconds in UTC', '2026-12-01T04:00Z'],
    ['milliseconds', at]
  ])('reads %s', (_name, raw) => {
    expect(sourceTimeFrom(raw, 'created', NOW)).toEqual({ at, kind: 'created' })
  })

  it('keeps the kind it is given', () => {
    expect(sourceTimeFrom(at, 'assigned', NOW)?.kind).toBe('assigned')
    expect(sourceTimeFrom(at, 'sent', NOW)?.kind).toBe('sent')
  })

  it.each([
    undefined,
    '',
    'yesterday',
    '1797857559353',
    // Without a time zone it is another moment on another Mac.
    '2026-12-01',
    '2026-12-01T09:30:00',
    '2026-12-01T09:30:00.000',
    '2026-12-01T09:30',
    '2026-12-01T09-0800',
    '2026-12-01T09:30-08',
    '2026-02-30T09:30-0800',
    '2026-12-01T25:30-0800',
    '2026-12-01 09:30-0800',
    '2026-02-30T09:30:00Z',
    '2026-13-01T09:30:00Z',
    '2026-12-01T25:30:00Z',
    '2026-12-01T09:30:00Z and more',
    NaN,
    Infinity,
    -Infinity,
    0,
    -1,
    -1e300
  ])('is undefined for %j', (raw) => {
    expect(sourceTimeFrom(raw, 'created', NOW)).toBeUndefined()
  })

  it.each([[{}], [[]], [['2026-12-01T04:00:00Z']], [true], [null]])('is undefined, and does not throw, for %j from unchecked JSON', (raw) => {
    expect(sourceTimeFrom(raw as unknown as string, 'created', NOW)).toBeUndefined()
  })

  it('drops a time more than 5 minutes after now: up to there the clocks may differ', () => {
    expect(sourceTimeFrom(NOW + 5 * MIN, 'sent', NOW)).toEqual({ at: NOW + 5 * MIN, kind: 'sent' })
    expect(sourceTimeFrom(NOW + 5 * MIN + 1, 'sent', NOW)).toBeUndefined()
    expect(sourceTimeFrom('2027-12-01T09:30:00Z', 'sent', NOW)).toBeUndefined()
  })
})

describe('ticketTime', () => {
  it('is the time at the source, or else when the app saved the ticket', () => {
    expect(ticketTime({ createdAt: 5 })).toBe(5)
    expect(ticketTime({ createdAt: 5, sourceTime: { at: 3, kind: 'sent' } })).toBe(3)
  })
})

describe('withSourceFields', () => {
  const LINK = 'https://x.slack.com/archives/C0123ABCD/p1797857559353509?thread_ts=1797330728.483089&cid=C0123ABCD'
  const SENT = { at: 1797857559353, kind: 'sent' as const }
  const slack = { channel: 'payments', author: 'maya', permalink: LINK, threadTs: '1797330728.483089' }
  const ticket: Ticket = { id: 's1', source: 'slack', key: 'SLACK-1', title: 'x', slack, createdAt: 1, updatedAt: 2, done: false }

  it('fills the channel id and the time of the message, not of its thread, and leaves its argument alone', () => {
    const before = structuredClone(ticket)
    expect(withSourceFields(ticket, NOW)).toEqual({ ...ticket, slack: { ...slack, channelId: 'C0123ABCD' }, sourceTime: SENT })
    expect(ticket).toEqual(before)
  })

  it('never overwrites what is there, and fills the one that is missing', () => {
    const timed: Ticket = { ...ticket, sourceTime: { at: 7, kind: 'sent' } }
    expect(withSourceFields(timed, NOW)).toEqual({ ...timed, slack: { ...slack, channelId: 'C0123ABCD' } })
    const placed: Ticket = { ...ticket, slack: { ...slack, channelId: 'C9' } }
    expect(withSourceFields(placed, NOW)).toEqual({ ...placed, sourceTime: SENT })
  })

  it('is the same object when nothing changes', () => {
    const full = withSourceFields(ticket, NOW)
    expect(withSourceFields(full, NOW)).toBe(full)
  })

  it.each(['', 'not a link', 'https://example.com/archives/C1/p1797857559353509', 'https://x.slack.com/archives/C1/p2'])(
    'does not guess: with the link %j it is the same object',
    (permalink) => {
      const t: Ticket = { ...ticket, slack: { ...slack, permalink } }
      expect(withSourceFields(t, NOW)).toBe(t)
    }
  )

  describe('a link from the future', () => {
    const later = (ms: number): string => `https://x.slack.com/archives/C1/p${NOW + ms}000`
    const linked = (permalink: string, channelId?: string): Ticket => ({ ...ticket, slack: { ...slack, permalink, ...(channelId && { channelId }) } })

    it('says where, not when', () => {
      const t = linked('https://x.slack.com/archives/C1/p9999999999000000')
      expect(withSourceFields(t, NOW)).toEqual({ ...t, slack: { ...t.slack, channelId: 'C1' } })
      expect(withSourceFields(t, NOW)).not.toHaveProperty('sourceTime')
    })

    it('changes nothing on a ticket that has its channel: the same object', () => {
      const t = linked('https://x.slack.com/archives/C1/p9999999999000000', 'C1')
      expect(withSourceFields(t, NOW)).toBe(t)
    })

    it('may be 5 minutes ahead, as the clocks may differ', () => {
      expect(withSourceFields(linked(later(5 * MIN)), NOW).sourceTime).toEqual({ at: NOW + 5 * MIN, kind: 'sent' })
      expect(withSourceFields(linked(later(5 * MIN + 1)), NOW).sourceTime).toBeUndefined()
    })

    it('is measured against this Mac’s clock when no time is given', () => {
      expect(withSourceFields(linked('https://x.slack.com/archives/C1/p9999999999000000')).sourceTime).toBeUndefined()
    })
  })

  it('is about Slack tickets only', () => {
    const jira: Ticket = { ...ticket, source: 'jira' }
    expect(withSourceFields(jira, NOW)).toBe(jira)
    const bare: Ticket = { id: 's2', source: 'slack', key: 'SLACK-2', title: 'x', url: LINK, createdAt: 1, updatedAt: 2, done: false }
    expect(withSourceFields(bare, NOW)).toBe(bare)
  })
})
