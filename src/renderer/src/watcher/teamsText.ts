// How the window says what came of a check of Teams: what it means, and what somebody can do. Why it was so is the line of main beside it.
import type { TeamsOutcome, TeamsStatus } from '@shared/teamsStatus'
import { relativeTime } from '../util/time'

const NOTHING_TO_DO = 'You need to do nothing.'
const MEANWHILE = 'Until then, look into Teams yourself.'
const SAYS: Record<TeamsOutcome, string> = {
  read: 'The last check has read all that was new.',
  part: 'The last check could not read all. Each time is read twice at most. When something is missing then too, it says so below: look into Teams yourself for that.',
  'too-much': `There was more than one check can read. The next one takes a shorter time. ${NOTHING_TO_DO}`,
  failed: `The last check failed. The app tries again with the next one. ${MEANWHILE}`,
  'not-there': 'The app could not get to Teams, so nothing was read, and none of your Claude limit was used. The reason is below. When you have dealt with it, press "Check Teams now".',
  unguarded: ''
}
const STOPPED = `The checks of Teams have stopped. The reason is below. When you have dealt with it, press "Check Teams now". ${MEANWHILE}`
export const TEAMS_WATCHER_OFF = 'The watcher is off, so Teams is not read. "Resume watcher" turns both on again.'

/** Teams is turned on. */
export function teamsSays({ state, last }: TeamsStatus): string {
  if (state === 'off') return TEAMS_WATCHER_OFF
  if (state === 'checking') return 'A check of Teams runs now.'
  if (state === 'stopped') return STOPPED
  return last ? SAYS[last] : 'The first check since the app was started has not run yet. It begins when there is time between two checks of Slack and Jira.'
}

export const teamsLastRead = ({ lastReadAt }: TeamsStatus, now: number): string => (lastReadAt === undefined ? 'not yet' : relativeTime(Math.min(lastReadAt, now), now))

export function teamsNextCheck({ state, nextCheckAt }: TeamsStatus, now: number): string {
  if (state === 'off' || state === 'stopped') return 'none'
  if (state === 'checking') return 'after this one'
  return nextCheckAt === undefined ? 'soon' : relativeTime(nextCheckAt, now)
}

export const canCheckTeams = ({ state }: TeamsStatus): boolean => state === 'idle' || state === 'stopped'
