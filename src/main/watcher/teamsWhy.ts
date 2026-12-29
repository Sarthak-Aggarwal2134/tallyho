// Why a check of Teams did not read all of its time: each reason has a code, for the test report and for what outlasts a restart, and
// words for the user, without a full stop. What the connector said is in none of them: it can hold anything.
import { RUN_SETTINGS_SINCE } from '../claude/capabilities'

const left = (why: string): string => `The app did not take a report, as ${why}`

export const TEAMS_WHY = {
  'not-asked': 'Claude Code used a tool without asking the app first, so the app cannot make sure that a check reads only Teams. Its settings may turn hooks off',
  'ran-though-refused': 'Claude Code used a tool that the app had refused',
  'old-claude-code': `Update Claude Code to ${RUN_SETTINGS_SINCE} or newer: with an older one the app cannot make sure that a check reads only Teams`,
  'no-claude-code': 'Claude Code is not installed',
  'signed-out': 'Microsoft 365 is signed out in Claude Code. Sign in again with /mcp there',
  'still-loading': 'Microsoft 365 was still loading in Claude Code',
  'no-teams-tools': 'Your Microsoft 365 connector shows no tools for Teams. They need a work or school account, and an administrator can turn them off',
  'not-connected': 'Microsoft 365 is not connected in Claude Code',
  'cut-off': 'Teams cut an answer off',
  'out-of-time': 'The check ran out of time and was stopped',
  'app-not-in-time': 'The app did not answer Claude Code in time',
  'connector-error': 'Teams answered with an error',
  'not-searched': 'The check did not look for your chats and messages',
  'not-all-read': 'Claude Code could not read all of Teams',
  'id-of-another-kind': 'Teams showed a chat of a form that the app does not know, so it was not read',
  'not-understood': 'The app did not understand what Teams answered, so nothing was read',
  'reply-misread': 'A reply that mentions you came with the text of another message, so the app left it out',
  'message-not-shown': 'A message that may wait for you came with an id that Teams had not shown, so the app left it out',
  'first-missing': 'The first message of a thread was missing, so the app could not tell whose words are whose in it',
  'made-up-id': left('it named a message that Teams had not shown'),
  'report-without-thread': left('it did not say which thread its messages are of'),
  'report-of-another-kind': left('it named a chat as another kind of place than it is'),
  'report-not-taken': 'The app could not take a report',
  'claude-code-failed': 'Claude Code failed',
  'app-error': 'Something went wrong in the app'
} as const satisfies Record<string, string>

export type TeamsWhy = keyof typeof TEAMS_WHY
export const isTeamsWhy = (s: unknown): s is TeamsWhy => typeof s === 'string' && Object.hasOwn(TEAMS_WHY, s)
