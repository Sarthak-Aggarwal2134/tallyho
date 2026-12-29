import { describe, expect, it } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { clock, dateLabel, dayInFull, relativeTime, shortAge, sourceTimeLabel, weekday } from '../../src/renderer/src/util/time'
import { asks, mine, MINUTE, oldSlackTicket, SENT, slackTicket, textTicket } from '../shared/slackTickets'

const HOUR = 60 * MINUTE
const DAY = 24 * HOUR
/** In this Mac's own time zone, as it is shown. */
const NOW = new Date(2026, 11, 22, 15, 30).getTime()
const jira = (over: Partial<Ticket> = {}): Ticket => ({ id: 'j', source: 'jira', key: 'ABC-1', title: 'T', createdAt: NOW - HOUR, updatedAt: NOW, done: false, ...over })

describe('relativeTime', () => {
  it.each([
    [0, 'just now', 'just now'],
    [4 * MINUTE, '4 min ago', 'in 4 min'],
    [HOUR, '1 h ago', 'in 1 h'],
    [30 * HOUR, '30 h ago', 'in 30 h'],
    [2 * DAY - MINUTE, '48 h ago', 'in 48 h'],
    [2 * DAY, '2 days ago', 'in 2 days'],
    [144 * HOUR, '6 days ago', 'in 6 days']
  ])('%i ms', (ms, past, future) => {
    expect([relativeTime(NOW - ms, NOW), relativeTime(NOW + ms, NOW)]).toEqual([past, future])
  })

  it('counts whole days, as a row does: the two never disagree', () => {
    for (let h = 48; h < 24 * 40; h++) expect(relativeTime(NOW - h * HOUR, NOW), `${h} h`).toBe(`${shortAge(NOW - h * HOUR, NOW).slice(0, -1)} days ago`)
  })
})

describe('dates and times', () => {
  it('are written as in British English, every month and day', () => {
    const is = (at: number, o: Intl.DateTimeFormatOptions): string => new Intl.DateTimeFormat('en-GB', o).format(at)
    for (let i = 0; i < 366; i++) {
      const at = new Date(2027, 0, 1 + i, i % 24, i % 60).getTime()
      expect(dateLabel(at, at)).toBe(`${is(at, { day: 'numeric', month: 'short' })}, ${is(at, { hour: '2-digit', minute: '2-digit' })}`)
      expect(dateLabel(at, NOW - 366 * DAY)).toBe(`${is(at, { day: 'numeric', month: 'short', year: 'numeric' })}, ${is(at, { hour: '2-digit', minute: '2-digit' })}`)
      expect(dayInFull(at)).toBe(is(at, { day: 'numeric', month: 'short', year: 'numeric' }))
      expect([clock(at), weekday(at)]).toEqual([is(at, { hour: '2-digit', minute: '2-digit' }), is(at, { weekday: 'short' })])
    }
  })
})

describe('sourceTimeLabel', () => {
  it('says what happened, how long ago, and when', () => {
    const at = new Date(2026, 11, 19, 14, 2).getTime()
    expect(sourceTimeLabel(jira({ sourceTime: { at, kind: 'assigned' } }), NOW)).toBe('Assigned 3 days ago · 19 Dec, 14:02')
    expect(sourceTimeLabel(jira({ sourceTime: { at, kind: 'created' } }), NOW)).toBe('Created 3 days ago · 19 Dec, 14:02')
  })

  it('has the year when it is another one', () => {
    const at = new Date(2025, 2, 5, 9, 7).getTime()
    expect(sourceTimeLabel(jira({ sourceTime: { at, kind: 'created' } }), NOW)).toBe('Created 657 days ago · 5 Mar 2025, 09:07')
  })

  it.each([
    [0, 'just now'],
    [59_000, 'just now'],
    [MINUTE, '1 minute ago'],
    [59 * MINUTE, '59 minutes ago'],
    [HOUR, '1 hour ago'],
    [2 * HOUR - 1, '1 hour ago'],
    [DAY - 1, '23 hours ago'],
    [DAY, '1 day ago'],
    [2 * DAY - 1, '1 day ago'],
    // The source's clock may run a little ahead.
    [-MINUTE, 'just now']
  ])('of %i ms ago it says "%s", as the short age beside it does', (ago, words) => {
    const t = jira({ sourceTime: { at: NOW - ago, kind: 'assigned' } })
    expect(sourceTimeLabel(t, NOW)).toContain(`Assigned ${words} · `)
    const short = shortAge(NOW - ago, NOW)
    expect(short).toBe(words === 'just now' ? 'now' : words.replace(/^(\d+) (\w)\w* ago$/, '$1$2'))
  })

  it('without a time from the source it is when I made the ticket, or when the app added it', () => {
    expect(sourceTimeLabel(jira({ source: 'manual' }), NOW)).toMatch(/^Created 1 hour ago · /)
    expect(sourceTimeLabel(jira(), NOW)).toMatch(/^Added 1 hour ago · /)
  })

  it('of a Slack ticket it is about the message that its row shows', () => {
    const now = SENT + 3 * HOUR
    const label = (t: Ticket): string => sourceTimeLabel(t, now).split(' · ')[0]!
    expect(label(slackTicket([asks('Jane Doe', 'hi')]))).toBe('Sent 3 hours ago')
    expect(label(slackTicket([asks('Jane Doe', 'hi'), mine('on it', SENT + 2 * HOUR)]))).toBe('Sent 1 hour ago')
    expect(label(oldSlackTicket())).toBe('Sent 3 hours ago')
    // Nothing says when it was written, only when the app saved it.
    expect(label(textTicket([['Jane Doe', 'hi']], { textAt: SENT + HOUR }))).toBe('Added 2 hours ago')
  })
})
