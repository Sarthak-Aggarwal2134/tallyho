// The way through the user's own Google Calendar connector: which call is written down, and what of its answer counts.
import { describe, expect, it } from 'vitest'
import { localTime } from '@shared/meetings'
import type { OneCallEnd, OneCallRequest } from '../../src/main/claude/oneCall'
import { calendarServer, createClaudeCalendar, readEvents } from '../../src/main/meetings/claudeCalendar'

const SERVER = 'mcp__claude_ai_Google_Calendar__'
const TOOLS = [`${SERVER}list_events`, `${SERVER}list_calendars`, `${SERVER}create_event`]
const FROM = new Date(2026, 11, 28).getTime()
const TO = new Date(2026, 11, 30).getTime()
/** What an answer holds of guests and notes: it must be nowhere behind this file. */
const SECRET = 'secret-guest@example.com'
const event = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'ev1',
  summary: 'PRD review',
  status: 'confirmed',
  eventType: 'DEFAULT',
  start: { dateTime: '2026-12-28T09:00:00+05:30', timeZone: 'Asia/Kolkata' },
  end: { dateTime: '2026-12-28T09:30:00+05:30', timeZone: 'Asia/Kolkata' },
  attendees: [{ email: 'sam@example.com', self: true, responseStatus: 'needsAction' }, { email: SECRET, responseStatus: 'accepted' }],
  conferenceData: {},
  conferenceUrl: 'https://meet.google.com/abc-defg-hij',
  htmlLink: 'https://www.google.com/calendar/event?eid=abc',
  location: 'Room 1',
  description: `Call ${SECRET}: https://zoom.us/j/1`,
  ...over
})
const answer = (events: unknown[], more: Record<string, unknown> = {}): unknown => [{ type: 'text', text: JSON.stringify({ events, timeZone: 'Asia/Kolkata', ...more }) }]

describe('the connector', () => {
  it('is known by two tools of one server, whatever it is called; the latest seen', () => {
    expect(calendarServer(TOOLS)).toBe(SERVER)
    expect(calendarServer(['mcp__my_calendar__list_events', 'mcp__my_calendar__list_calendars', ...TOOLS])).toBe(SERVER)
    expect(calendarServer(['mcp__a__list_events', 'mcp__b__list_calendars', 'mcp__a__xlist_calendars'])).toBeUndefined()
    expect(calendarServer([])).toBeUndefined()
  })
})

describe('what of an answer counts', () => {
  it('the few fields that every way has, and nothing of guests and notes but the links', () => {
    const read = readEvents(answer([event()]))
    expect(read).toEqual({
      events: [
        {
          id: `ev1/${Date.UTC(2026, 11, 28, 3, 30)}`,
          title: 'PRD review',
          start: Date.UTC(2026, 11, 28, 3, 30),
          end: Date.UTC(2026, 11, 28, 4, 0),
          answer: 'open',
          hasOthers: true,
          call: 'https://meet.google.com/abc-defg-hij',
          links: ['https://zoom.us/j/1'],
          page: 'https://www.google.com/calendar/event?eid=abc'
        }
      ]
    })
    expect(JSON.stringify(read)).not.toContain(SECRET)
  })

  it.each<[string, Record<string, unknown>, object]>([
    ['the whole day', { start: { date: '2026-12-28' }, end: { date: '2026-12-29' } }, { isAllDay: true }],
    ['cancelled', { status: 'cancelled' }, { isCancelled: true }],
    ['a time to focus', { eventType: 'FOCUS_TIME' }, { isBlock: true }],
    ['declined', { attendees: [{ self: true, responseStatus: 'declined' }] }, { answer: 'no' }],
    ['maybe', { attendees: [{ self: true, responseStatus: 'tentative' }] }, { answer: 'maybe' }],
    ['a room is nobody', { attendees: [{ self: true, responseStatus: 'accepted' }, { email: 'room@example.com', resource: true }] }, { hasOthers: false, answer: 'yes' }],
    ['alone, without a list of guests', { attendees: undefined }, { hasOthers: false, answer: 'yes' }],
    ['a guest of whom nothing is known is still somebody', { attendees: [{ self: true, responseStatus: 'accepted' }, { resource: 'no', responseStatus: 5 }] }, { hasOthers: true, answer: 'yes' }],
    ['no title', { summary: undefined }, { title: '' }]
  ])('%s', (_n, over, is) => {
    const read = readEvents(answer([event(over)]))
    expect('events' in read! && read.events[0]).toMatchObject(is)
  })

  it('an answer with events of which none can be read is no empty day, but no answer', () => {
    expect(readEvents(answer([event({ start: { dateTime: '28.12.2026 9 Uhr' } })]))).toBeUndefined()
  })

  it('an event that cannot be read goes alone and is counted, and a further page is only noted', () => {
    expect(readEvents(answer([{ id: 5 }, event(), event({ id: 'ev2', start: { dateTime: 'soon' } })], { nextPageToken: 'x' }))).toMatchObject({ events: [{ title: 'PRD review' }], isCut: true, unread: 2 })
    expect(readEvents(answer([]))).toEqual({ events: [] })
  })

  it.each([['words', 'No events.'], ['a note that it lies in a file', [{ type: 'text', text: 'Output too large. Saved to /tmp/x.txt' }]], ['another object', [{ type: 'text', text: '{"error":"x"}' }]], ['nothing', undefined]])('%s is no empty day, but no answer', (_n, content) => {
    expect(readEvents(content)).toBeUndefined()
  })
})

const END: OneCallEnd = { isSent: true, isDenied: false, isOther: false, isPastGuard: false, refused: [], hasCalled: true, why: 'Claude Code made no call.', isModelRefused: false }
function make(ends: Array<Partial<OneCallEnd>>, over: { tools?: string[]; model?: string } = {}) {
  const asked: OneCallRequest[] = []
  const reader = createClaudeCalendar({
    runner: {
      problem: async () => undefined,
      makeCall: async (r) => (asked.push(r), { ...END, ...(ends.shift() ?? {}) }),
      stop: () => undefined
    },
    knownTools: async () => over.tools ?? TOOLS,
    settings: async () => ({ ...(over.model !== undefined && { watcherModel: over.model }) }),
    zone: () => 'Asia/Kolkata'
  })
  return { reader, asked, read: () => reader.read({ from: FROM, to: TO }) }
}
const good = { answer: { isError: false, content: answer([event()]) } }

describe('one reading', () => {
  it('is one call, written down whole, of the smallest model', async () => {
    const { read, asked } = make([good])
    expect(await read()).toMatchObject({ events: [{ title: 'PRD review' }] })
    expect(asked).toHaveLength(1)
    expect(asked[0]!.call).toEqual({
      tool: `${SERVER}list_events`,
      input: { startTime: '2026-12-28T00:00:00', endTime: '2026-12-30T00:00:00', timeZone: 'Asia/Kolkata', pageSize: 25, orderBy: 'startTime', eventType: ['DEFAULT'] }
    })
    expect(localTime(FROM)).toBe('2026-12-28T00:00:00')
    expect(asked[0]!.model).toBe('haiku')
    expect(asked[0]!.known).toEqual(TOOLS)
    expect([asked[0]!.isAsPromised(TOOLS), asked[0]!.isAsPromised(['x'])]).toEqual([true, false])
  })

  it('never follows a further page', async () => {
    const { read, asked } = make([{ answer: { isError: false, content: answer([event()], { nextPageToken: 'x' }) } }])
    expect(await read()).toMatchObject({ isCut: true })
    expect(asked).toHaveLength(1)
  })

  it.each([['opus', 'opus'], ['haiku', 'sonnet']])('a model that is refused costs nothing, so that of the checks is taken at once, and from then on (%s)', async (model, other) => {
    const { read, asked } = make([{ isModelRefused: true, isSent: false, hasCalled: false }, good, good], { model })
    expect(await read()).toMatchObject({ events: [{ title: 'PRD review' }] })
    await read()
    expect(asked.map((r) => r.model)).toEqual(['haiku', other, other])
  })

  it.each<[string, Partial<OneCallEnd>, object]>([
    ['the connector is signed out', { isSent: false, why: 'The Google Calendar connector is signed out in Claude Code. Sign in again with /mcp there.' }, { problem: expect.stringContaining('signed out') as string }],
    ['an error of the tool', { answer: { isError: true, content: 'quota' } }, { problem: 'Google Calendar answered with an error.' }],
    ['an answer that cannot be read', { answer: { isError: false, content: 'Saved to a file' } }, { problem: 'The app could not read what Google Calendar answered.' }],
    // Whatever that run did, another one would do again.
    ['nobody asked the app', { unguarded: 'not-asked', isSent: false, why: 'Claude Code did not ask the app' }, { problem: 'Claude Code did not ask the app', isOver: true }],
    ['a call went past the guard', { isPastGuard: true, why: 'x' }, { problem: 'x', isOver: true }]
  ])('%s', async (_n, end, is) => {
    const { read, asked } = make([end])
    expect(await read()).toEqual(is)
    expect(asked).toHaveLength(1)
  })

  it('without the connector no run is started, and the way says how to connect it', async () => {
    const { read, reader, asked } = make([], { tools: ['mcp__claude_ai_Slack__slack_read_thread'] })
    expect(await reader.problem()).toMatch(/\/mcp/)
    expect(await read()).toEqual({ problem: await reader.problem(), isOver: true })
    expect(asked).toEqual([])
  })
})
