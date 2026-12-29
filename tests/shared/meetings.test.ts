// What counts as a meeting, which link may open, and what the strip says at which moment. Times are those of the clock on the wall.
import { afterEach, describe, expect, it } from 'vitest'
import { callLinkOf, dayWords, isCallLink, isEventPage, leftWords, linksIn, localTime, meetingFrom, MINUTE, momentAfter, readingRange, soonWords, stateOf, stripOf, withoutDoubles, type CalendarEvent, type KeptMeeting } from '@shared/meetings'

const zone = process.env['TZ']
const inZone = (tz: string): void => void (process.env['TZ'] = tz)
afterEach(() => {
  if (zone === undefined) delete process.env['TZ']
  else process.env['TZ'] = zone
})

const MEET = 'https://meet.google.com/abc-defg-hij'
const at = (text: string): number => new Date(text).getTime()
const event = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({ id: 'e1', title: 'PRD review', start: at('2026-12-28T12:00:00'), end: at('2026-12-28T12:30:00'), hasOthers: true, links: [], ...over })
const kept = (id: string, start: string, end: string, over: Partial<KeptMeeting> = {}): KeptMeeting => ({ id, title: id, start: at(start), end: at(end), answer: 'yes', link: MEET, ...over })

describe('what counts as a meeting', () => {
  it.each<[string, Partial<CalendarEvent>]>([
    ['another person is in it', {}],
    ['alone, but with a link to join', { hasOthers: false, call: MEET }],
    ['not answered yet', { answer: 'open' }],
    ['answered with maybe', { answer: 'maybe' }]
  ])('it does when %s', (_n, over) => expect(meetingFrom(event(over))).toMatchObject({ id: 'e1', title: 'PRD review' }))

  it.each<[string, Partial<CalendarEvent>]>([
    ['it lasts the whole day', { isAllDay: true }],
    ['the user has declined it', { answer: 'no', call: MEET }],
    ['it is cancelled', { isCancelled: true, call: MEET }],
    ['nobody else is in it, and nothing to join, as a time to work', { hasOthers: false }],
    ['a link in it leads to some other page', { hasOthers: false, links: ['https://docs.example.com/d/1'] }],
    ['it is a time to focus, or a place of work', { isBlock: true, call: MEET }],
    ['its times are none', { start: NaN }],
    ['it ends before it begins', { end: at('2026-12-28T11:00:00') }]
  ])('it does not when %s', (_n, over) => expect(meetingFrom(event(over))).toBeUndefined())

  it('keeps nothing but the id, the title, the times, the answer, where it opens and its calendar', () => {
    const page = 'https://www.google.com/calendar/event?eid=abc'
    const all = { ...event({ call: MEET, page, calendar: 'c1', answer: 'open', links: ['https://zoom.us/j/1'] }), guests: ['jane@example.com'], description: 'secret' }
    expect(meetingFrom(all)).toEqual({ id: 'e1', title: 'PRD review', start: all.start, end: all.end, answer: 'open', link: MEET, page, calendar: 'c1' })
  })

  it('a title is plain text on one line, and never empty', () => {
    expect(meetingFrom(event({ title: ' <b>Plan</b>\u202E\n now ' }))?.title).toBe('<b>Plan</b> now')
    expect(meetingFrom(event({ title: ' \u200B' }))?.title).toBe('No title')
    expect(meetingFrom(event({ title: 'x'.repeat(500) }))!.title.length).toBeLessThanOrEqual(200)
  })

  it('the same meeting in two calendars is one', () => {
    const one = kept('a', '2026-12-28T12:00:00', '2026-12-28T12:30:00', { title: 'Plan' })
    expect(withoutDoubles([one, { ...one, id: 'b' }, { ...one, id: 'c', link: 'https://zoom.us/j/1' }]).map((m) => m.id)).toEqual(['a', 'c'])
  })
})

describe('which link may open', () => {
  it.each([
    MEET,
    `${MEET}?authuser=0`,
    'https://meet.google.com/lookup/abcdefg',
    'https://zoom.us/j/123?pwd=x',
    'https://example.zoom.us/j/123',
    'https://example.zoom.us/my/jane',
    'https://example.zoom.us/w/123?tk=x',
    'https://zoom.us/wc/join/123',
    'https://teams.microsoft.com/l/meetup-join/19%3ameeting',
    'https://teams.microsoft.com/meet/123',
    'https://teams.live.com/meet/123',
    'https://example.webex.com/meet/jane',
    'https://example.webex.com/join/jane',
    'https://example.webex.com/example/j.php?MTID=m1'
  ])('%s', (url) => expect(isCallLink(url)).toBe(true))

  it.each([
    'http://meet.google.com/abc-defg-hij',
    'https://meet.google.com.evil.example/abc-defg-hij',
    'https://evil.example/?u=https://meet.google.com/abc-defg-hij',
    'https://notzoom.us/j/1',
    'https://zoom.us.evil.example/j/1',
    'https://meet.google.com@evil.example/abc-defg-hij',
    'https://jane:pw@meet.google.com/abc-defg-hij',
    'https://meet.google.com:8443/abc-defg-hij',
    'https://x.meet.google.com/abc-defg-hij',
    'javascript:alert(1)//meet.google.com',
    'zoommtg://zoom.us/join?confno=1',
    // Of the same hosts, but they join nothing: one leads on to any address, the others to help, a sign-in, or a list of numbers.
    'https://meet.google.com/linkredirect?authuser=0&dest=https%3A%2F%2Fevil.example%2Flogin',
    'https://meet.google.com/new',
    'https://meet.google.com/',
    'https://zoom.us/oauth/authorize?client_id=x&redirect_uri=https://evil.example',
    'https://zoom.us/signout',
    'https://example.zoom.us/u/abc-defg-hij',
    'https://example.zoom.us/rec/share/x',
    'https://zoom.us/j/%2e%2e/%2e%2e/oauth',
    'https://help.webex.com/article',
    'https://www.webex.com/downloads.html',
    'https://webex.com/x',
    'https://example.webex.com/example/globalcallin.php?x=1',
    'https://example.webex.com/example/j.php',
    'https://teams.microsoft.com/l/meetup-join/..%2f..%2fcall',
    // They call somebody, or have a text ready to be sent.
    'https://teams.microsoft.com/l/call/0/0?users=jane@example.com',
    'https://teams.microsoft.com/l/chat/0/0?users=jane@example.com&message=hi',
    'https://teams.microsoft.com/L/Chat/0/0?users=x',
    'https://teams.microsoft.com//l/chat/0/0?users=x',
    'https://teams.microsoft.com/%6c/chat/0/0?users=x',
    '',
    'meet.google.com/abc-defg-hij'
  ])('not %s', (url) => expect(isCallLink(url)).toBe(false))

  it("the event's own page, and no other of that host", () => {
    for (const url of ['https://www.google.com/calendar/event?eid=abc', 'https://calendar.google.com/calendar/event?eid=abc&ctz=Asia/Kolkata']) expect(isEventPage(url)).toBe(true)
    for (const url of ['https://www.google.com/url?q=https://evil.example', 'https://www.google.com/calendar/event', 'https://www.google.com/calendar/render?eid=abc', 'http://www.google.com/calendar/event?eid=a', 'https://google.com.evil.example/calendar/event?eid=a', 'https://www.google.com/calendar/event/../../url?eid=1&q=x', 'https://calendar.google.com/calendar/event?action=RESPOND&eid=x&rst=1&tok=t']) expect(isEventPage(url), url).toBe(false)
  })

  it('the link of the call comes first, then those in the texts in their order; of Zoom only one that joins', () => {
    expect(callLinkOf(event({ call: MEET, links: ['https://zoom.us/j/1'] }))).toBe(MEET)
    expect(callLinkOf(event({ call: 'https://evil.example/x', links: ['https://docs.example.com', 'https://zoom.us/j/1', MEET] }))).toBe('https://zoom.us/j/1')
    expect(callLinkOf(event({ links: ['https://example.zoom.us/u/abc', 'https://zoom.us/download', 'https://example.zoom.us/my/jane'] }))).toBe('https://example.zoom.us/my/jane')
    expect(callLinkOf(event({ links: ['https://example.com'] }))).toBeUndefined()
  })

  it('what stands behind a link in a sentence is no part of it, from whichever calendar it came', () => {
    for (const [said, is] of [
      ['https://example.zoom.us/j/9123?pwd=abc,', 'https://example.zoom.us/j/9123?pwd=abc'],
      ['https://example.zoom.us/j/9123?pwd=abc&amp;from=addon', 'https://example.zoom.us/j/9123?pwd=abc&from=addon'],
      [`${MEET};`, MEET],
      [`${MEET}.`, MEET]
    ])
      expect(meetingFrom(event({ links: [said!] }))?.link).toBe(is)
  })

  it('a page of help before the link that joins is passed over, in the field of the call too', () => {
    expect(callLinkOf(event({ links: ['https://help.webex.com/x', 'https://example.webex.com/example/j.php?MTID=m1'] }))).toBe('https://example.webex.com/example/j.php?MTID=m1')
    expect(callLinkOf(event({ call: 'https://zoom.us/oauth/authorize?x=1', links: [] }))).toBeUndefined()
  })

  it('links in a text, also in HTML and at the end of a sentence', () => {
    expect(linksIn('Join <a href="https://zoom.us/j/1?a=1&amp;b=2">here</a>, or (https://meet.google.com/abc). See https://x.example/a, b')).toEqual(['https://zoom.us/j/1?a=1&b=2', 'https://meet.google.com/abc', 'https://x.example/a'])
    expect(linksIn('no link, http://zoom.us/j/1')).toEqual([])
  })
})

describe('what is when', () => {
  const m = kept('m', '2026-12-28T12:00:00', '2026-12-28T12:30:00')

  it.each([
    ['11:49:59', 'later'],
    ['11:50:00', 'soon'],
    ['11:59:59', 'soon'],
    ['12:00:00', 'now'],
    ['12:29:59', 'now'],
    ['12:30:00', 'over']
  ])('at %s it is %s', (time, state) => expect(stateOf(m, at(`2026-12-28T${time}`))).toBe(state))

  it('counts in whole minutes, and says none that is over', () => {
    expect([soonWords(m, at('2026-12-28T11:52:00')), soonWords(m, at('2026-12-28T11:59:30'))]).toEqual(['in 8 min', 'in 1 min'])
    expect([leftWords(m, at('2026-12-28T12:18:00')), leftWords(m, at('2026-12-28T12:29:30'))]).toEqual(['12 min left', '1 min left'])
    expect(leftWords(kept('x', '2026-12-28T12:00:00', '2026-12-28T15:10:00'), at('2026-12-28T12:05:00'))).toBe('3 h 5 min left')
  })

  it('the next moment is ten minutes before, the start, the end, or a new day', () => {
    const next = (time: string): string => localTime(momentAfter([m], at(`2026-12-28T${time}`)))
    expect(next('09:00:00')).toBe('2026-12-28T11:50:00')
    expect(next('11:50:00')).toBe('2026-12-28T12:00:00')
    expect(next('12:00:00')).toBe('2026-12-28T12:30:00')
    expect(next('12:30:00')).toBe('2026-12-29T00:00:00')
  })

  it('the strip has what runs and what comes today, and the next one with its day when there is none', () => {
    const [run, both, late, monday] = [kept('run', '2026-12-28T11:30:00', '2026-12-28T12:15:00'), kept('both', '2026-12-28T11:30:00', '2026-12-28T12:00:00'), kept('late', '2026-12-28T17:00:00', '2026-12-28T17:30:00'), kept('next', '2026-12-29T10:00:00', '2026-12-29T10:30:00')]
    const ids = (time: string): unknown => {
      const { today, next } = stripOf([monday, late, m, both, run], at(time))
      return [today.map((x) => x.id), next?.id]
    }
    expect(ids('2026-12-28T11:45:00')).toEqual([['both', 'run', 'm', 'late'], 'next'])
    expect(ids('2026-12-28T18:00:00')).toEqual([[], 'next'])
    expect(ids('2026-12-29T00:00:00')).toEqual([['next'], undefined])
  })

  it('one that runs over midnight is there until it ends', () => {
    const night = kept('night', '2026-12-28T23:30:00', '2026-12-29T00:30:00')
    expect(stripOf([night], at('2026-12-29T00:10:00')).today.map((x) => x.id)).toEqual(['night'])
    expect(stripOf([night], at('2026-12-29T00:30:00')).today).toEqual([])
  })

  it('names the day', () => {
    const now = at('2026-12-28T18:00:00')
    expect(dayWords(at('2026-12-28T19:00:00'), now)).toBe('Today')
    expect(dayWords(at('2026-12-29T00:00:00'), now)).toBe('Tomorrow')
    expect(dayWords(at('2027-01-01T09:00:00'), now)).toBe('Friday')
  })
})

describe('what is read: from now to the end of the next working day', () => {
  it.each([
    ['a Monday', '2026-12-28T09:00:00', '2026-12-30T00:00:00'],
    ['a Friday: the weekend with it, and Monday', '2027-01-01T23:59:00', '2027-01-05T00:00:00'],
    ['a Saturday', '2027-01-02T09:00:00', '2027-01-05T00:00:00'],
    ['a Sunday', '2027-01-03T09:00:00', '2027-01-05T00:00:00']
  ])('%s', (_n, now, to) => {
    const range = readingRange(at(now))
    // Not from midnight: of what is read at once, nothing goes to meetings that are over.
    expect([localTime(range.from), localTime(range.to)]).toEqual([now, to])
  })

  it('a day with 23 or 25 hours is still one day', () => {
    inZone('Europe/Berlin')
    // Clocks go forward on Sunday, 28 March 2027, and back on Sunday, 31 October 2027.
    const spring = readingRange(at('2027-03-27T12:00:00'))
    expect([localTime(spring.from), localTime(spring.to), (spring.to - spring.from) / (60 * MINUTE)]).toEqual(['2027-03-27T12:00:00', '2027-03-30T00:00:00', 59])
    const night = [kept('m', '2027-10-31T10:00:00', '2027-10-31T10:30:00')]
    expect(localTime(momentAfter(night, at('2027-10-31T01:00:00')))).toBe('2027-10-31T09:50:00')
    expect(localTime(momentAfter([], at('2027-10-31T01:00:00')))).toBe('2027-11-01T00:00:00')
  })

  it('a meeting is a point in time: on a Mac that has moved to another zone it is at that place on the clock', () => {
    inZone('Asia/Kolkata')
    const m = { ...kept('m', '2026-12-28T09:00:00', '2026-12-28T09:30:00') }
    inZone('America/New_York')
    expect(localTime(m.start)).toBe('2026-12-27T22:30:00')
    expect(dayWords(m.start, at('2026-12-27T20:00:00'))).toBe('Today')
  })
})
