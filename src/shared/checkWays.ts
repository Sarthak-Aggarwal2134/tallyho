// How a check got what it brought, for its row in the log: Claude only made the calls and the app read the answers, or Claude copied, and
// then why. One word for each connector that the check was to read.
export const COURIER = 'courier'
export const NO_COURIER = {
  oldClaude: 'an older Claude Code, which does not ask the app before each call',
  otherSlack: 'another connector than that of Slack itself',
  noThreads: 'the tool that reads threads is not among those of the watcher',
  leftOut: 'Claude left out calls in two checks in a row',
  notSetUp: 'the app cannot put in reports of its own',
  manySites: 'more than three sites of Jira'
} as const
/** From how many such checks in a day on the panel says it: one alone may have been a slip. */
export const TOLD_FROM = 2
/** Whether Claude copied because the answer had a form that the app does not know. */
export const isUnknownForm = (way: string | undefined): boolean => way !== undefined && way !== COURIER && !(Object.values(NO_COURIER) as string[]).includes(way)
