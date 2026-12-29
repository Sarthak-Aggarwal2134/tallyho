// The meetings through the user's own Google Calendar connector in Claude Code: one call of `list_events`, written down by the app and let
// through by its guard to the letter (oneCall.ts). The answer is read from the stream, so no model copies a time or a link. An event
// brings all its guests, and the run is paid for: so the smallest model, and one page.
import * as z from 'zod'
import { besideChecks } from '@shared/checkModel'
import { linksIn, localTime, type CalendarEvent } from '@shared/meetings'
import type { Settings } from '@shared/settings'
import { serverOf } from '@shared/watcherTools'
import { jsonIn } from '../claude/headless'
import type { OneCallEnd, OneCallRunner } from '../claude/oneCall'
import type { MeetingReader, Reading } from './reader'

const MODEL = 'haiku'
const MAX_EVENTS = 25
export const NO_CONNECTOR = 'No Google Calendar connector has been seen in your Claude Code. Connect it there with /mcp: the next check of the watcher finds it.'

/** How the tools of the calendar begin: by two tools that only read, as the connector can have another name. The one that was seen last. */
export function calendarServer(known: readonly string[]): string | undefined {
  const has = (server: string, tool: string): boolean => known.includes(`${server}${tool}`)
  return known.filter((t) => t.startsWith('mcp__') && t.endsWith('__list_events')).map(serverOf).findLast((server) => has(server, 'list_events') && has(server, 'list_calendars'))
}

const time = z.object({ dateTime: z.string().optional(), date: z.string().optional() })
const text = z.string().optional().catch(undefined)
const yes = z.boolean().optional().catch(undefined)
/** Of a guest only whether he is the user or a room, and what the user has answered. */
const guest = z.object({ self: yes, resource: yes, responseStatus: text })
const eventSchema = z.object({
  id: z.string().min(1),
  summary: text,
  status: text,
  eventType: text,
  start: time,
  end: time,
  attendees: z.array(guest).optional().catch(undefined),
  conferenceUrl: text,
  htmlLink: text,
  location: text,
  description: text
})
const answerSchema = z.object({ events: z.array(z.unknown()), nextPageToken: text })
const ANSWERS: Record<string, CalendarEvent['answer']> = { accepted: 'yes', tentative: 'maybe', declined: 'no', needsAction: 'open' }

/** Undefined for one that says no time: it cannot be shown anywhere. */
function eventFrom(raw: unknown): CalendarEvent | undefined {
  const { data: e } = eventSchema.safeParse(raw)
  if (!e) return undefined
  const isAllDay = e.start.dateTime === undefined && e.start.date !== undefined
  // With its offset, so it is one point in time on any Mac.
  const [start, end] = [e.start, e.end].map((t) => Date.parse(t.dateTime ?? t.date ?? '')) as [number, number]
  if (Number.isNaN(start) || Number.isNaN(end)) return undefined
  const me = e.attendees?.find((a) => a.self)
  return {
    // Each time of a meeting that repeats is one of its own.
    id: `${e.id}/${start}`,
    title: e.summary ?? '',
    start,
    end,
    ...(isAllDay && { isAllDay }),
    ...(e.status === 'cancelled' && { isCancelled: true }),
    ...(e.eventType !== undefined && e.eventType.toUpperCase() !== 'DEFAULT' && { isBlock: true }),
    answer: me === undefined ? 'yes' : (ANSWERS[me.responseStatus ?? ''] ?? 'open'),
    hasOthers: e.attendees?.some((a) => !a.self && !a.resource) ?? false,
    ...(e.conferenceUrl !== undefined && { call: e.conferenceUrl }),
    links: [...linksIn(e.location ?? ''), ...linksIn(e.description ?? '')].slice(0, 20),
    ...(e.htmlLink !== undefined && { page: e.htmlLink })
  }
}

/** The events of an answer. Undefined for one that is none, such as the note that it was left in a file, and for one with events of which none can be read: that is no empty day. */
export function readEvents(content: unknown): { events: CalendarEvent[]; isCut?: true; unread?: number } | undefined {
  for (const json of jsonIn(content)) {
    const { data } = answerSchema.safeParse(json)
    if (!data) continue
    const events = data.events.map(eventFrom).filter((e) => e !== undefined)
    const unread = data.events.length - events.length
    if (events.length === 0 && unread > 0) return undefined
    return { events, ...((data.nextPageToken ?? '') !== '' && { isCut: true as const }), ...(unread > 0 && { unread }) }
  }
  return undefined
}

export interface ClaudeCalendarDeps {
  runner: OneCallRunner
  /** Every connector tool that a check was ever shown, the latest at the end. */
  knownTools(): Promise<string[]>
  settings(): Promise<Pick<Settings, 'watcherModel'>>
  /** The time zone of this Mac: without it the connector takes the times for those of the zone in Google's settings. */
  zone(): string
}

export function createClaudeCalendar(d: ClaudeCalendarDeps): MeetingReader {
  /** Claude Code does not have the smallest model here. */
  let hasNoSmall = false

  async function call(server: string, known: string[], { from, to }: { from: number; to: number }): Promise<OneCallEnd> {
    const model = hasNoSmall ? besideChecks((await d.settings()).watcherModel) : MODEL
    const tool = `${server}list_events`
    return d.runner.makeCall({
      call: { tool, input: { startTime: localTime(from), endTime: localTime(to), timeZone: d.zone(), pageSize: MAX_EVENTS, orderBy: 'startTime', eventType: ['DEFAULT'] } },
      errand: 'Read the next meetings in my calendar for me.',
      name: 'Google Calendar',
      isAsPromised: (tools) => tools.includes(tool),
      known,
      ...(model !== undefined && { model })
    })
  }

  async function read(range: { from: number; to: number }): Promise<Reading> {
    const known = await d.knownTools()
    const server = calendarServer(known)
    if (server === undefined) return { problem: NO_CONNECTOR, isOver: true }
    let end = await call(server, known, range)
    if (end.isModelRefused && !hasNoSmall) {
      hasNoSmall = true
      end = await call(server, known, range)
    }
    if (end.unguarded !== undefined || end.isPastGuard) return { problem: end.why, isOver: true }
    if (!end.answer || end.isDenied) return { problem: end.why }
    if (end.answer.isError) return { problem: 'Google Calendar answered with an error.' }
    return readEvents(end.answer.content) ?? { problem: 'The app could not read what Google Calendar answered.' }
  }

  return {
    problem: async () => (calendarServer(await d.knownTools()) === undefined ? NO_CONNECTOR : d.runner.problem()),
    read: (range) => read(range).catch((e: unknown) => ({ problem: e instanceof Error ? e.message : 'Claude Code could not be started. Try again.' })),
    stop: () => d.runner.stop()
  }
}
