/** What a check of Teams came to (`TeamsRun` in src/main/watcher/teamsRun.ts). One that the app stopped itself came to nothing. */
export type TeamsOutcome = 'read' | 'part' | 'too-much' | 'failed' | 'not-there' | 'unguarded'

/** What the window shows of the checks that read Microsoft Teams. */
export interface TeamsStatus {
  /** `off`: not turned on, or the watcher is off. `stopped`: not read any more until the user turns it off and on again, or asks for a check. */
  state: 'off' | 'idle' | 'checking' | 'stopped'
  /** One line: why Teams was not read, or what is missing. It ends without a full stop. */
  message?: string
  /** Start of the last check that read all of its time. */
  lastReadAt?: number
  /** Absent while a check is due and waits for one of Slack, or for the user to be back. */
  nextCheckAt?: number
  /** Of the last check since the app was started, while Teams is on. */
  last?: TeamsOutcome
}
