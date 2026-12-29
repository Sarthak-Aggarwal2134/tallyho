// What may run in the background in this launch (I1, Ruling P27). Pure, so the composition root's decision is tested.

/** Each reason is what the watcher switches show while they are disabled (Ruling P28). */
export const WATCHER_ZERO_OFF = 'Held off by TD_WATCHER=0'
export const NO_WATCHER_OFF = 'Held off by TD_NO_WATCHER'
export const TEST_RUN_WATCHER_OFF = 'Off in smoke, end-to-end and screenshot runs.'

export interface LaunchGates {
  /** TD_SMOKE: throwaway data, quit once the window loads. Never in a packaged app (M14). */
  smoke: boolean
  /** TD_SCREENSHOT / TD_E2E: dev-only visual and end-to-end checks. Never in a packaged app. */
  devChecks: boolean
  /** Why the watcher stays off in this launch; absent when it may run. */
  watcherOff?: string
  /** The direct Jira API poll reads only the user's own Jira with their own token, so only test runs skip it. */
  jiraPoll: boolean
}

/** Set, and not switched back off: an empty value or 0 does not count. */
const isSet = (v: string | undefined): boolean => v !== undefined && v !== '' && v !== '0'

/**
 * For the watcher alone, a test or screenshot run is anything that looks like one, so a near miss fails closed (review
 * I1): any TD_SCREENSHOT* variable (TD_SCREENSHOT_VIEW without TD_SCREENSHOT), or TD_E2E or TD_SMOKE with any value.
 * The data folder and the Jira poll still follow the exact switches.
 */
const looksLikeTestRun = (env: Record<string, string | undefined>): boolean =>
  Object.keys(env).some((k) => k.startsWith('TD_SCREENSHOT')) || !!env['TD_E2E'] || !!env['TD_SMOKE']

/**
 * The watcher runs in development runs too (Ruling P27: the dev build is in daily use), unless TD_WATCHER=0 there.
 * TD_NO_WATCHER holds it off in any build. Test runs use a throwaway data dir and touch neither the real Slack nor Jira.
 */
export function launchGates(env: Record<string, string | undefined>, isPackaged: boolean): LaunchGates {
  const smoke = !isPackaged && env['TD_SMOKE'] === '1'
  const devChecks = !isPackaged && (env['TD_SCREENSHOT'] !== undefined || env['TD_E2E'] === '1')
  const testRun = smoke || devChecks
  const watcherOff =
    testRun || (!isPackaged && looksLikeTestRun(env))
      ? TEST_RUN_WATCHER_OFF
      : isSet(env['TD_NO_WATCHER'])
        ? NO_WATCHER_OFF
        : !isPackaged && env['TD_WATCHER'] === '0'
          ? WATCHER_ZERO_OFF
          : undefined
  return { smoke, devChecks, ...(watcherOff !== undefined && { watcherOff }), jiraPoll: !testRun }
}
