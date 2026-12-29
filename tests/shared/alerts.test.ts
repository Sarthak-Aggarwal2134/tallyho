import { describe, expect, it } from 'vitest'
import { alertBody, alertFor, coalesce, DEFAULT_BODY, errorWords, noticeWords, slackNotice, type Alert, type Notice } from '@shared/alerts'
import { defaultNotifications } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { asks, directTicket, mine, MINUTE, oldSlackTicket, SENT, slackTicket, tsAt, withThreads } from './slackTickets'
import { asks as teamsAsk, teamsTicket } from './teams'

const on = defaultNotifications

describe('alertFor', () => {
  it('fires on change into needs-you, not on repeat, not on flicker back within the same status', () => {
    expect(alertFor('working', 'needs-you', on)).toBe('needs-you')
    expect(alertFor(undefined, 'needs-you', on)).toBeNull() // first sight never alerts
    expect(alertFor('needs-you', 'needs-you', on)).toBeNull()
    expect(alertFor('needs-you', 'working', on)).toBeNull()
    expect(alertFor('working', 'working', on)).toBeNull()
  })

  it('finished alert obeys its toggle', () => {
    expect(alertFor('working', 'your-turn', on)).toBe('finished')
    expect(alertFor('helpers-running', 'your-turn', on)).toBe('finished')
    expect(alertFor('working', 'your-turn', { ...on, finished: false })).toBeNull()
    expect(alertFor('working', 'needs-you', { ...on, needsYou: false })).toBeNull()
  })

  it('a launched session (not-started or first sight to your-turn) is not "finished"', () => {
    expect(alertFor(undefined, 'your-turn', on)).toBeNull()
    expect(alertFor('not-started', 'your-turn', on)).toBeNull()
    expect(alertFor('ended', 'your-turn', on)).toBeNull()
  })

  it('a turn the person stopped is no news, and one that an error stopped is', () => {
    for (const prev of ['working', 'helpers-running'] as const) {
      expect(alertFor(prev, 'your-turn', on, 'person')).toBeNull()
      expect(alertFor(prev, 'your-turn', on, 'error')).toBe('finished')
    }
    expect(alertFor('working', 'your-turn', { ...on, finished: false }, 'error')).toBeNull()
    for (const prev of [undefined, 'not-started', 'your-turn', 'ended'] as const) expect(alertFor(prev, 'your-turn', on, 'error')).toBeNull()
  })

  it('a question that is open after a stopped turn still counts', () => {
    expect(alertFor('working', 'needs-you', on, 'person')).toBe('needs-you')
  })

  it('from "needs you" a turn has finished only when Claude, a helper or an error ended it', () => {
    for (const cause of ['stop', 'error'] as const) {
      expect(alertFor('needs-you', 'your-turn', on, cause)).toBe('finished')
      expect(alertFor('needs-you', 'your-turn', { ...on, finished: false }, cause)).toBeNull()
    }
    for (const cause of ['person', 'question', undefined] as const) expect(alertFor('needs-you', 'your-turn', on, cause)).toBeNull()
  })

  it('another question counts while one is open, and nothing else does', () => {
    expect(alertFor('needs-you', 'needs-you', on, 'question')).toBe('needs-you')
    expect(alertFor('needs-you', 'needs-you', { ...on, needsYou: false }, 'question')).toBeNull()
    expect(alertFor(undefined, 'needs-you', on, 'question')).toBeNull()
    for (const cause of ['stop', 'person', undefined] as const) expect(alertFor('needs-you', 'needs-you', on, cause)).toBeNull()
  })

  it('an error ends a turn, also while a question stays open', () => {
    for (const prev of ['needs-you', 'working', 'helpers-running'] as const) expect(alertFor(prev, 'needs-you', on, 'error')).toBe('finished')
    expect(alertFor('needs-you', 'needs-you', { ...on, finished: false }, 'error')).toBeNull()
    expect(alertFor(undefined, 'needs-you', on, 'error')).toBeNull()
  })
})

describe('coalesce (leading edge)', () => {
  const a = (ticketId: string, at: number, kind: 'needs-you' | 'finished' = 'needs-you') => ({ ticketId, kind, at, key: ticketId.toUpperCase(), message: 'Allow Bash?' })

  it('the first alert fires immediately', () => {
    const r = coalesce([a('p-1', 0)], undefined, 0)
    expect(r.fire.map((n) => n.title)).toEqual(['P-1 needs you'])
    expect(r.fire[0]?.body).toBe('Allow Bash?')
    expect(r.hold).toEqual([])
    expect(coalesce([a('p-1', 0, 'finished')], undefined, 0).fire[0]?.title).toBe('P-1: Claude finished')
  })

  it('alerts within 5s are held, then merged into one follow-up', () => {
    const queued = [a('p-2', 1000), a('p-3', 4000)]
    const held = coalesce(queued, 0, 4000)
    expect(held.fire).toEqual([])
    expect(held.hold).toEqual(queued)
    const out = coalesce(queued, 0, 5000, { followUp: true })
    expect(out.fire.map((n) => n.title)).toEqual(['2 more tickets need you'])
    expect(out.fire[0]?.ticketIds).toEqual(['p-2', 'p-3'])
    expect(coalesce([a('p-2', 1000)], 0, 5000, { followUp: true }).fire[0]?.title).toBe('P-2 needs you')
  })

  it('a quiet period resets to immediate; one ticket twice is one alert', () => {
    expect(coalesce([a('p-9', 20_000)], 0, 20_000).fire.map((n) => n.title)).toEqual(['P-9 needs you'])
    expect(coalesce([a('p-1', 0), a('p-1', 1000)], undefined, 1000).fire[0]?.ticketIds).toEqual(['p-1'])
  })
})

describe('alertBody', () => {
  it('body is plain text capped at 120', () => {
    const out = alertBody('a‮b\nc\u0007' + 'x'.repeat(300))
    expect(out.length).toBeLessThanOrEqual(120)
    expect(out.startsWith('ab c')).toBe(true)
    expect(out).not.toMatch(/[‮\u0007\n]/)
    expect(alertBody('short')).toBe('short')
  })
})

describe('what is held longer than 5 s', () => {
  it.each([[4500, 60_000], [7000, 600_000]])('14 messages, one every %d ms, are one banner after %d ms: also when the timer came late, as after a sleep', (gap, now) => {
    const asks: Alert[] = Array.from({ length: 14 }, (_, n) => ({ ticketId: `s-${n}`, kind: 'new', at: 1000 + n * gap, key: `SLACK-${n}`, title: 'Jane Doe' }))
    expect(coalesce(asks, 0, 59_999, { windowMs: 60_000, followUp: true }).fire).toEqual([])
    expect(coalesce(asks, 0, now, { windowMs: 60_000, followUp: true }).fire.map((n) => n.title)).toEqual(['14 more new Slack messages'])
  })
})

describe('titles and bodies', () => {
  it('title uses the key; empty body gets the default line', () => {
    const q = (key: string | undefined, kind: 'needs-you' | 'finished', message?: string) => ({ ticketId: 'c5f1-uuid', kind, at: 0, ...(key !== undefined && { key }), ...(message !== undefined && { message }) })
    const need = coalesce([q('PAY-1\u202E', 'needs-you')], undefined, 0).fire[0]
    expect(need?.title).toBe('PAY-1 needs you')
    expect(need?.body).toBe(DEFAULT_BODY['needs-you'])
    expect(need?.body).toBe('Claude Code is waiting for you')
    const fin = coalesce([q('PAY-1', 'finished', '  ')], undefined, 0).fire[0]
    expect(fin?.body).toBe('Claude finished, your turn')
    expect(coalesce([q(undefined, 'needs-you')], undefined, 0).fire[0]?.title).not.toContain('uuid')
  })
})

describe('a turn that ended on an API error', () => {
  const failed = (ticketId: string, at = 0): Alert => ({ ticketId, kind: 'finished', failed: true, at, key: ticketId.toUpperCase(), message: errorWords('rate_limit') })

  it('says so with the error in plain words, never that Claude finished', () => {
    const [n] = coalesce([failed('td-1')], undefined, 0).fire
    expect(n).toMatchObject({ title: 'TD-1: Claude stopped on an error', body: 'The rate limit was reached. Try again in a while.' })
    expect(coalesce([{ ...failed('td-1'), message: undefined }], undefined, 0).fire[0]?.body).toBe(errorWords(undefined))
  })

  it('is not counted among the finished ones', () => {
    const finished: Alert = { ticketId: 'td-3', kind: 'finished', at: 2, key: 'TD-3' }
    const { fire } = coalesce([failed('td-1'), failed('td-2', 1), finished], undefined, 2)
    expect(fire.map((n) => n.title)).toEqual(['2 tickets stopped on an error', 'TD-3: Claude finished'])
    expect(coalesce([failed('td-1'), failed('td-2', 1)], 0, 5000, { followUp: true }).fire[0]?.title).toBe('2 more tickets stopped on an error')
  })

  it.each([['authentication_failed'], ['billing_error'], ['server_error'], ['max_output_tokens'], ['model_not_found']])('%s has words of its own', (code) => {
    expect(errorWords(code)).not.toBe(errorWords('unknown'))
    expect(errorWords(code)).not.toContain('_')
  })

  it('an error it does not know is never shown as a code', () => {
    for (const code of [undefined, '', 'unknown', 'some_new_code', 'constructor', '__proto__']) expect(errorWords(code)).toBe('Claude Code got an error from the API.')
  })
})

describe('noticeWords, what a screen reader says', () => {
  const ticket = (key: string): Ticket => ({ id: 't', source: 'jira', key, title: 'T', createdAt: 1, updatedAt: 1, done: false })

  it.each<[Notice, string]>([
    [{ ticketId: 't', kind: 'needs-you' }, 'ABC-123 needs you'],
    [{ ticketId: 't', kind: 'finished' }, 'ABC-123: Claude finished'],
    [{ ticketId: 't', kind: 'finished', failed: true }, 'ABC-123: Claude stopped on an error'],
    [{ ticketId: 't', kind: 'new' }, 'New message in ABC-123'],
    [{ ticketId: 't', kind: 'new', reopened: true }, 'ABC-123 is in your Jira list again']
  ])('%j: "%s"', (notice, words) => {
    expect(noticeWords(notice, ticket('ABC-123'))).toBe(words)
  })

  it('of a Slack message it is who wrote, or without a name where', () => {
    const said = (t: Ticket): string => noticeWords({ ticketId: t.id, kind: 'new', ...slackNotice(t) }, t)
    expect(said(slackTicket([asks('Jane Doe', 'hi')]))).toBe('New message from Jane Doe')
    expect(said(slackTicket([asks('Jane\u202E\nDoe', 'hi')]))).toBe('New message from Jane Doe')
    expect(said(slackTicket([asks('x'.repeat(99), 'hi')]))).toBe(`New message from ${'x'.repeat(59)}…`)
    expect(said(oldSlackTicket())).toBe('New message in #payments')
    expect(said(directTicket([asks('Jane Doe', 'hi')]))).toBe('New message from Jane Doe')
    // As the banner says it, by the label of the conversation.
    expect(said(directTicket([asks('', 'hi')], { author: '' }))).toBe('New direct message with Jane Doe')
    expect(said(directTicket([asks('', 'hi')], { author: '', channel: `DM with Jane\u202E\nDoe${'x'.repeat(99)}` }))).toMatch(/^New direct message with Jane Doex+…$/)
    expect(said(directTicket([asks('', 'hi')], { author: '', channel: 'DM' }))).toBe('New direct message')
    // Its question is of its session, which goes by the key.
    expect(noticeWords({ ticketId: 't', kind: 'needs-you' }, slackTicket([asks('Jane Doe', 'hi')]))).toBe('SLACK-1 needs you')
  })

  describe('of several threads', () => {
    const LATER = SENT + 9 * MINUTE
    // Ann asked first and has her answer; Jane asks in another thread.
    const [hers, janes] = [[asks('Ann Poe', 'first'), mine('done', SENT + MINUTE)], [asks('Jane Doe', 'second', LATER)]]
    const issue = withThreads(ticket('ABC-123'), hers, janes)
    const [annsRef, janesRef] = issue.linked!

    it('main says who asked in the one that asks, and which it is', () => {
      expect(slackNotice(issue, janesRef)).toEqual({ from: 'Jane Doe', thread: { channelId: 'C0LINKED1', threadTs: tsAt(LATER) } })
      expect(slackNotice(issue, annsRef)).toEqual({ from: 'Ann Poe', thread: { channelId: 'C0LINKED0', threadTs: tsAt(SENT) } })
      const both = withThreads(slackTicket(hers), janes)
      expect(slackNotice(both)).toEqual({ from: 'Ann Poe', thread: { channelId: 'C0123ABCD', threadTs: tsAt(SENT) } })
      expect(slackNotice(both, both.linked![0])).toMatchObject({ from: 'Jane Doe', thread: { channelId: 'C0LINKED0' } })
      // Without a link and a channel nothing says which thread it is.
      expect(slackNotice(slackTicket([asks('Jane Doe', 'hi')], { permalink: '', channelId: undefined }))).toEqual({ from: 'Jane Doe' })
      expect(slackNotice(ticket('ABC-1'))).toEqual({})
      // When nobody knows who, it says where, as the banner does.
      const nobody = withThreads(ticket('ABC-1'), [asks('', 'hi')])
      expect(slackNotice(nobody, nobody.linked![0])).toEqual({ label: 'Message in #on-call', thread: { channelId: 'C0LINKED0', threadTs: tsAt(SENT) } })
    })

    it('and the window says that name, never one that it works out itself', () => {
      const both = withThreads(slackTicket(hers), janes)
      const said = (t: Ticket, over: Partial<Notice> = {}): string => noticeWords({ ticketId: t.id, kind: 'new', ...over }, t)
      expect(said(issue, { from: 'Jane Doe' })).toBe('New message from Jane Doe')
      expect(said(both, { from: 'Jane Doe' })).toBe('New message from Jane Doe')
      expect(said(both, { label: 'Direct message with Jane Doe' })).toBe('New direct message with Jane Doe')
      expect(said(issue, { label: 'Message in #on-call' })).toBe('New message in #on-call')
      // What main did not send is not said, whoever is in the ticket.
      expect(said(both, { thread: slackNotice(both, both.linked![0]).thread })).toBe('New message in SLACK-1')
      expect(said(issue)).toBe('New message in ABC-123')
    })
  })

  it('has the key as plain text, and none for a ticket the window does not know', () => {
    expect(noticeWords({ ticketId: 't', kind: 'needs-you' }, ticket('ABC\u202E\n-1'))).toBe('ABC -1 needs you')
    expect(noticeWords({ ticketId: 't', kind: 'needs-you' }, undefined)).toBe('A ticket needs you')
    expect(noticeWords({ ticketId: 't', kind: 'new' }, undefined)).toBe('New message')
  })
})

describe('new Slack messages', () => {
  const ask = (n: number, over: Partial<Alert> = {}): Alert => ({ ticketId: `s-${n}`, kind: 'new', at: n, key: `SLACK-${n}`, title: `Person ${n}`, message: `message ${n}`, ...over })

  it('one has who wrote as its title and the message as its text, both plain and short', () => {
    expect(coalesce([ask(1)], undefined, 1).fire).toEqual([{ kind: 'new', title: 'Person 1', body: 'message 1', ticketIds: ['s-1'] }])
    const [n] = coalesce([ask(1, { title: `Jane\u202E\nDoe${'x'.repeat(300)}`, message: `a\u202E\nb${'x'.repeat(300)}` })], undefined, 1).fire
    expect(n?.title).toMatch(/^Jane Doex+…$/)
    expect(n?.title.length).toBeLessThanOrEqual(60)
    expect(n?.body).toMatch(/^a bx+…$/)
    expect(n?.body.length).toBeLessThanOrEqual(120)
  })

  it('without a name or a text it still says what it is', () => {
    expect(coalesce([ask(1, { title: undefined, message: ' ' })], undefined, 1).fire[0]).toMatchObject({ title: 'New Slack message', body: 'Waiting on your reply' })
  })

  it('several are one, with each name once', () => {
    const asks = [ask(1), ask(2), ask(3, { title: 'Person 1' }), ask(4, { title: undefined })]
    expect(coalesce(asks, undefined, 4).fire).toEqual([{ kind: 'new', title: '4 new Slack messages', body: 'Person 1, Person 2, SLACK-4', ticketIds: ['s-1', 's-2', 's-3', 's-4'] }])
    expect(coalesce(asks, 0, 5000, { followUp: true }).fire[0]?.title).toBe('4 more new Slack messages')
  })

  it('those from Teams are not called Slack messages', () => {
    const teams = { app: 'teams' as const }
    expect(coalesce([ask(1, { ...teams, title: undefined })], undefined, 1).fire[0]?.title).toBe('New Teams message')
    expect(coalesce([ask(1, teams), ask(2, teams)], undefined, 2).fire[0]?.title).toBe('2 new Teams messages')
    expect(coalesce([ask(1, teams), ask(2)], undefined, 2).fire[0]?.title).toBe('2 new messages')
    expect(slackNotice(teamsTicket('chat', [teamsAsk(1, 'hello')]))).toMatchObject({ from: 'Jane Doe', app: 'teams' })
  })
})
