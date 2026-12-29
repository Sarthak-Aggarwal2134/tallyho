// What both ways to read a calendar have in common: the same answer, so that nobody behind them knows which one it was.
import type { CalendarEvent, MeetingsView } from '@shared/meetings'

/** A calendar of the Mac, for the user to switch off. */
export interface ReadCalendar {
  id: string
  name: string
}

export type Reading =
  | {
      events: CalendarEvent[]
      calendars?: ReadCalendar[]
      /** No account that could have the user's meetings is there. */
      hasNoAccount?: true
      /** There were more than were read. */
      isCut?: true
      /** So many could not be read. */
      unread?: number
    }
  | {
      problem: string
      /** Trying again by itself is for nothing: the user has to do something, or the way cannot be trusted. */
      isOver?: true
      is?: Extract<NonNullable<MeetingsView['trouble']>['is'], 'refused' | 'ask-again'>
    }

export interface MeetingReader {
  /** Why this way cannot be chosen now, for the user. It reads nothing of a calendar, and asks nobody. */
  problem(): Promise<string | undefined>
  /** The events between two times. Never rejects. */
  read(range: { from: number; to: number }): Promise<Reading>
  stop(): void
}
