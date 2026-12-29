// The meetings in the preview: `?meetings=ask` and the other names here. Without one it is a day with one that runs, one in 8 minutes,
// and two at once.
import { MINUTE, readingRange, type Meeting, type MeetingsFrom, type MeetingsView } from '@shared/meetings'

export const DEMO_MEETINGS = ['day', 'quiet', 'empty', 'none', 'friday', 'cut', 'ask', 'noway', 'asking', 'first', 'refused', 'again', 'account', 'failed', 'stopped', 'old', 'off'] as const
export type DemoMeetings = (typeof DEMO_MEETINGS)[number]
export const isDemoMeetings = (name: string | null): name is DemoMeetings => (DEMO_MEETINGS as readonly string[]).includes(name ?? '')

const HOUR = 60 * MINUTE
const NO_CONNECTOR = 'No Google Calendar connector has been seen in your Claude Code. Connect it there with /mcp: the next check of the watcher finds it.'

export function demoMeetings(scene: DemoMeetings, at: number, calendarsOff: readonly string[] = []): MeetingsView {
  const now = Math.floor(at / MINUTE) * MINUTE
  const meeting = (id: string, title: string, start: number, minutes: number, over: Partial<Meeting> = {}): Meeting => ({ id, title, start, end: start + minutes * MINUTE, answer: 'yes', opens: 'call', ...over })
  const nextDay = readingRange(now).to - 24 * HOUR
  const planning = meeting('planning', 'Sprint planning', nextDay + 10 * HOUR, 60)
  const day = [
    meeting('standup', 'Standup', now - 18 * MINUTE, 30),
    meeting('prd', 'PRD review: search filters', now + 8 * MINUTE, 45),
    meeting('design', 'Design sync', now + 95 * MINUTE, 30, { answer: 'open' }),
    meeting('interview', 'Interview: backend engineer', now + 95 * MINUTE, 60, { answer: 'maybe' }),
    meeting('release', 'Release check', now + 170 * MINUTE, 15, { opens: 'app' }),
    planning
  ]
  const isOff = (id: string): boolean => calendarsOff.includes(id)
  const calendars = [{ id: 'work', name: 'robin@example.com', isOff: isOff('work') }, { id: 'team', name: 'Team', isOff: isOff('team') }]
  const ways: MeetingsView['ways'] = { mac: { ok: true }, claude: { ok: true } }
  const base: MeetingsView = { from: 'mac', ways, meetings: isOff('work') ? [] : day.filter((m) => m.id !== 'release' || !isOff('team')), readAt: at - 4 * MINUTE, calendars }
  const nothing: MeetingsView = { from: 'mac', ways, meetings: [], calendars: [] }
  switch (scene) {
    case 'day':
      return base
    case 'quiet':
      return { ...base, meetings: [day[2]!, planning] }
    case 'empty':
      return { ...base, meetings: [planning] }
    case 'none':
      return { ...base, meetings: [] }
    case 'friday':
      return { ...base, meetings: [], readAt: at - 80 * HOUR }
    case 'cut':
      return { ...base, meetings: [planning], isCut: true }
    case 'ask':
      return { ways, meetings: [], calendars: [] }
    case 'noway':
      return { ways: { mac: { ok: false, reason: 'This needs macOS 14 or newer.' }, claude: { ok: false, reason: NO_CONNECTOR } }, meetings: [], calendars: [] }
    case 'asking':
      return { ...nothing, doing: 'asking' }
    case 'first':
      return { ...nothing, from: 'claude', doing: 'reading' }
    case 'refused':
      return { ...nothing, trouble: { is: 'refused', text: 'macOS does not let the app read your calendar. You can allow it in System Settings, Privacy & Security, Calendars: "Tallyho Calendar".' } }
    case 'again':
      return { ...nothing, trouble: { is: 'ask-again', text: 'macOS has to ask you once more, as the part that reads the calendar is new.' } }
    case 'account':
      return { ...nothing, readAt: at, trouble: { is: 'no-account', text: "No account of Google or of your work is in the Mac's Calendar." } }
    case 'failed':
      return { ...base, trouble: { is: 'failed', text: "The Mac's calendar gave no answer." } }
    case 'stopped':
      return { ...nothing, from: 'claude', trouble: { is: 'stopped', text: 'Claude Code did not answer in time.' } }
    case 'old':
      return { ...base, from: 'claude', calendars: [], readAt: at - 3 * HOUR }
    case 'off':
      return { ...nothing, from: 'off' }
  }
}

/** What a press on one of the ways brings in the preview. */
export const demoChoice = (from: MeetingsFrom): DemoMeetings[] => (from === 'mac' ? ['asking', 'day'] : from === 'claude' ? ['first', 'day'] : ['off'])
