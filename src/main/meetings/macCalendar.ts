// The meetings from the Mac's own calendar, by the permission of macOS: free, and without a run of Claude Code. The helper reads
// (calendarHelper.ts); here is what its answers mean for the user.
import { HELPER_NAME, HelperError, type CalendarHelper, type HelperEvents, type Permission } from './calendarHelper'
import type { MeetingReader, Reading } from './reader'

export const REFUSED = `macOS does not let the app read your calendar. You can allow it in System Settings, Privacy & Security, Calendars: "${HELPER_NAME}".`
export const ASK_AGAIN = 'macOS has to ask you once more, as the part that reads the calendar is new.'

/** An account that a calendar of work can be in. Of iCloud alone nobody's meetings are to be expected. */
const isAccount = ({ kind, account }: HelperEvents['calendars'][number]): boolean => (kind === 'caldav' || kind === 'exchange') && !/^icloud$/i.test(account.trim())

export interface MacCalendar extends MeetingReader {
  /** Builds the helper if it is not there, and says why that did not work. It asks nobody. */
  prepare(): Promise<string | undefined>
  /** Takes away what a crash has left of an earlier reading or build. */
  sweep(): Promise<void>
  /** Has macOS ask the user, unless he has answered already. Only on his own press. */
  ask(): Promise<Permission>
}

const problemOf = (e: unknown): string => (e instanceof HelperError ? e.message : "The Mac's calendar could not be read.")

export function createMacCalendar(helper: CalendarHelper): MacCalendar {
  const prepare = (): Promise<string | undefined> => helper.prepare().then(() => undefined, problemOf)
  async function read(range: { from: number; to: number }): Promise<Reading> {
    // It would not be built the next time either, and each try is the work of some seconds: so only a press tries again.
    const problem = await prepare()
    if (problem !== undefined) return { problem, isOver: true }
    const found = await helper.events(range)
    if (found === 'refused') return { problem: REFUSED, is: 'refused' }
    if (found === 'not-asked') return { problem: ASK_AGAIN, is: 'ask-again' }
    const { calendars, events } = found
    return { events, calendars: calendars.map(({ id, name }) => ({ id, name })), ...(!calendars.some(isAccount) && { hasNoAccount: true as const }) }
  }
  return {
    problem: helper.problem,
    prepare,
    sweep: helper.sweep,
    async ask() {
      const state = await helper.state()
      return state === 'not-asked' ? helper.ask() : state
    },
    read: (range) => read(range).catch((e: unknown) => ({ problem: problemOf(e) })),
    stop: helper.stop
  }
}
