// What the window hears of the checks of Teams: their status, and how the last one ended. The check itself (teamsCheck.ts) says only
// why something is missing, in a line. The window says beside it what that means and what to do.
import type { TeamsOutcome, TeamsStatus } from '@shared/teamsStatus'
import type { TeamsCheck } from './teamsCheck'
import type { TeamsRunner } from './teamsRun'

type Shown = Pick<TeamsCheck, 'status' | 'checkNow' | 'onStatus'>

export interface TeamsView {
  /** The runner for `createTeamsCheck`: this is how the end of each check is heard, before its status changes. */
  runner: Pick<TeamsRunner, 'run'>
  /** The check as the window sees it. */
  over(teams: Shown): Shown
}

export function createTeamsView(runner: Pick<TeamsRunner, 'run'>): TeamsView {
  let last: TeamsOutcome | undefined
  return {
    runner: {
      async run(o, signal) {
        const run = await runner.run(o, signal)
        if (run.outcome !== 'cancelled') last = run.outcome
        return run
      }
    },
    over(teams) {
      const withLast = (s: TeamsStatus): TeamsStatus => {
        // Turned off, and on again later: what was then says nothing any more.
        if (s.state === 'off') last = undefined
        return { ...s, ...(last && { last }) }
      }
      return { status: () => withLast(teams.status()), checkNow: teams.checkNow, onStatus: (cb) => teams.onStatus((s) => cb(withLast(s))) }
    }
  }
}
