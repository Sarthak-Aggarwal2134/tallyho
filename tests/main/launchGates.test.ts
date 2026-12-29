import { describe, expect, it } from 'vitest'
import { launchGates, NO_WATCHER_OFF, TEST_RUN_WATCHER_OFF, WATCHER_ZERO_OFF } from '../../src/main/launchGates'

describe('launchGates (I1, Ruling P27): what may run in the background in this launch', () => {
  it('dev runs start the watcher by default; TD_WATCHER=0 and TD_NO_WATCHER turn it off; smoke, e2e and screenshot runs never start it', () => {
    // An unpackaged run (npm run dev) starts the watcher and polls Jira, like the packaged app.
    expect(launchGates({}, false)).toEqual({ smoke: false, devChecks: false, jiraPoll: true })
    expect(launchGates({ TD_WATCHER: '1' }, false)).toEqual({ smoke: false, devChecks: false, jiraPoll: true })

    // The reason is what the switches show, disabled.
    expect(WATCHER_ZERO_OFF).toBe('Held off by TD_WATCHER=0')
    expect(NO_WATCHER_OFF).toBe('Held off by TD_NO_WATCHER')
    expect(launchGates({ TD_WATCHER: '0' }, false)).toEqual({ smoke: false, devChecks: false, watcherOff: WATCHER_ZERO_OFF, jiraPoll: true })
    expect(launchGates({ TD_NO_WATCHER: '1' }, false).watcherOff).toBe(NO_WATCHER_OFF)
    expect(launchGates({ TD_NO_WATCHER: 'yes', TD_WATCHER: '0' }, false).watcherOff).toBe(NO_WATCHER_OFF)
    // Empty or 0 is not "set".
    expect(launchGates({ TD_NO_WATCHER: '' }, false).watcherOff).toBeUndefined()
    expect(launchGates({ TD_NO_WATCHER: '0' }, false).watcherOff).toBeUndefined()

    for (const env of [{ TD_SMOKE: '1' }, { TD_E2E: '1' }, { TD_SCREENSHOT: 'out.png' }, { TD_SCREENSHOT: 'out.png', TD_SCREENSHOT_VIEW: 'about' }]) {
      expect(launchGates(env, false).watcherOff).toBe(TEST_RUN_WATCHER_OFF)
      expect(launchGates({ ...env, TD_WATCHER: '1' }, false).watcherOff).toBe(TEST_RUN_WATCHER_OFF)
    }
    // The old dev gate and its message are gone.
    expect(Object.values(launchGates({}, false)).join(' ')).not.toContain('TD_WATCHER=1')
  })

  it('TD_SCREENSHOT_VIEW alone holds the watcher off', () => {
    // A screenshot recipe that forgot TD_SCREENSHOT itself must not read the real Slack and Jira (review I1).
    for (const env of [{ TD_SCREENSHOT_VIEW: 'about' }, { TD_SCREENSHOT_THEME_ID: 'thread' }, { TD_SCREENSHOT_EMPTY: '1' }, { TD_SCREENSHOT_TAB: '' }]) {
      const g = launchGates(env, false)
      expect(g.watcherOff).toBe(TEST_RUN_WATCHER_OFF)
      // Only the watcher gate fails closed: the data folder and the Jira poll still follow the exact switches.
      expect(g).toMatchObject({ smoke: false, devChecks: false, jiraPoll: true })
    }
  })

  it('TD_E2E=true holds it off', () => {
    for (const env of [{ TD_E2E: 'true' }, { TD_E2E: '0' }, { TD_SMOKE: 'yes' }, { TD_SMOKE: '2' }, { TD_E2E: 'true', TD_WATCHER: '1' }]) {
      expect(launchGates(env, false).watcherOff).toBe(TEST_RUN_WATCHER_OFF)
    }
    // Empty is not set.
    expect(launchGates({ TD_E2E: '', TD_SMOKE: '' }, false).watcherOff).toBeUndefined()
    // A packaged app ignores the dev-only switches (M14), near misses included.
    expect(launchGates({ TD_E2E: 'true', TD_SMOKE: 'yes', TD_SCREENSHOT_VIEW: 'about' }, true).watcherOff).toBeUndefined()
  })

  it('a packaged app runs both; TD_NO_WATCHER still holds the watcher off there, TD_WATCHER (a dev switch) does nothing', () => {
    expect(launchGates({}, true)).toEqual({ smoke: false, devChecks: false, jiraPoll: true })
    expect(launchGates({ TD_NO_WATCHER: '1' }, true)).toEqual({ smoke: false, devChecks: false, watcherOff: NO_WATCHER_OFF, jiraPoll: true })
    expect(launchGates({ TD_WATCHER: '0' }, true).watcherOff).toBeUndefined()
  })

  it.each([
    ['smoke', { TD_SMOKE: '1' }],
    ['e2e', { TD_E2E: '1' }],
    ['screenshot', { TD_SCREENSHOT: 'out.png' }]
  ])('a %s run touches neither the real Slack nor the real Jira, even with TD_WATCHER=1', (_n, env) => {
    const g = launchGates({ ...env, TD_WATCHER: '1' }, false)
    expect(g.watcherOff).toBe(TEST_RUN_WATCHER_OFF)
    expect(g.jiraPoll).toBe(false)
    expect(g.smoke || g.devChecks).toBe(true)
  })

  it('a packaged app ignores the dev-only switches (M14)', () => {
    expect(launchGates({ TD_SMOKE: '1', TD_E2E: '1', TD_SCREENSHOT: 'x.png' }, true)).toEqual({ smoke: false, devChecks: false, jiraPoll: true })
  })
})
