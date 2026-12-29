import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '@shared/settings'
import { createSettingsWriter } from '../../src/main/store/settingsWriter'
import { createTicketStore, type TicketStore } from '../../src/main/store/ticketStore'
import { createOlderDays } from '../../src/main/watcher/olderDays'
import { createWatcher } from '../../src/main/watcher/watcher'
import { createWatcherSwitch } from '../../src/main/watcher/watcherSwitch'

let root: string
let store: TicketStore
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'td-switch-'))
  store = createTicketStore(root)
})
afterEach(() => rm(root, { recursive: true, force: true, maxRetries: 5 }))

const fakeWatcher = () => ({ start: vi.fn(), stop: vi.fn() })

describe('the watcher switch in main (Ruling P28): one setting behind the status bar, Settings → Watcher and the Watcher panel', () => {
  it('status bar switch and Settings switch toggle watcherEnabled, stay in step, and persist', async () => {
    await store.writeSettings({ ...defaultSettings, teamHandles: ['@team'] })
    const watcher = fakeWatcher()
    const sw = createWatcherSwitch({ settings: createSettingsWriter({ store }), watcher })

    expect(await sw.setEnabled(false)).toEqual({ ok: true })
    expect(watcher.stop).toHaveBeenCalledOnce()
    // Only the switch changes: everything else in settings.json stays.
    expect(await createTicketStore(root).readSettings()).toEqual({ ...defaultSettings, teamHandles: ['@team'], watcherEnabled: false })

    // The next launch starts from what was saved.
    const next = fakeWatcher()
    await createWatcherSwitch({ settings: createSettingsWriter({ store: createTicketStore(root) }), watcher: next }).startAtLaunch()
    expect(next.start).not.toHaveBeenCalled()

    expect(await sw.setEnabled(true)).toEqual({ ok: true })
    // A click: it checks at once.
    expect(watcher.start.mock.calls).toEqual([[]])
    expect((await createTicketStore(root).readSettings()).watcherEnabled).toBe(true)
    const after = fakeWatcher()
    await createWatcherSwitch({ settings: createSettingsWriter({ store: createTicketStore(root) }), watcher: after }).startAtLaunch()
    // No click: it checks when the next one is due.
    expect(after.start.mock.calls).toEqual([[{ atLaunch: true }]])
  })

  it('setEnabled(true) while env-held does not start it', async () => {
    // A stale window, or any caller: main itself keeps the hold, and the saved switch is left as it was.
    await store.writeSettings({ ...defaultSettings, watcherEnabled: false })
    const watcher = fakeWatcher()
    const sw = createWatcherSwitch({ settings: createSettingsWriter({ store }), watcher, heldReason: 'Held off by TD_WATCHER=0' })
    expect(await sw.setEnabled(true)).toEqual({ ok: false, reason: 'Held off by TD_WATCHER=0' })
    expect(watcher.start).not.toHaveBeenCalled()
    expect((await store.readSettings()).watcherEnabled).toBe(false)
    await store.writeSettings({ ...defaultSettings, watcherEnabled: true })
    expect(await sw.setEnabled(false)).toEqual({ ok: false, reason: 'Held off by TD_WATCHER=0' })
    expect(watcher.stop).not.toHaveBeenCalled()
    expect((await store.readSettings()).watcherEnabled).toBe(true)
  })

  it.skipIf(process.getuid?.() === 0)('while settings.json cannot be read, it does not start at launch, On is refused, and Pause still stops it', async () => {
    await store.writeSettings({ ...defaultSettings, watcherEnabled: true })
    const file = join(root, 'settings.json')
    const watcher = fakeWatcher()
    const sw = createWatcherSwitch({ settings: createSettingsWriter({ store: createTicketStore(root) }), watcher })
    await chmod(file, 0o000)
    try {
      await expect(sw.startAtLaunch()).resolves.toBeUndefined()
      await expect(sw.setEnabled(true)).rejects.toThrow('settings.json could not be read (EACCES), so nothing was changed in it.')
      expect(watcher.start).not.toHaveBeenCalled()
      expect(await sw.setEnabled(false)).toEqual({
        ok: false,
        reason: 'The watcher is off now, but that was not saved: settings.json could not be read (EACCES), so nothing was changed in it.'
      })
      expect(watcher.stop).toHaveBeenCalledOnce()
    } finally {
      await chmod(file, 0o644)
    }
    expect((await store.readSettings()).watcherEnabled).toBe(true)
  })
})

describe('the switch, the watcher and settings.json together', () => {
  /** Main as the composition root wires it, with a check that finishes at once and timers the test fires. */
  function app(o: Parameters<typeof createTicketStore>[1] = { wait: async () => undefined }) {
    const own = createTicketStore(root, o)
    const checks: string[] = []
    let next: (() => void) | undefined
    const watcher = createWatcher({
      presence: { isOnline: () => true, idleState: () => 'active', onResume: () => () => undefined },
      // Of a user who was asked what a check may read of Slack.
      settings: async () => ({ slackScope: 'all', ...(await own.readSettings()) }),
      jiraApiEnabled: async () => false,
      tracked: async () => [],
      state: { read: async () => ({ tools: [], lookedBack: true }), setLookedBack: async () => undefined },
      now: () => 0,
      setTimer: (fn) => {
        next = fn
        return () => void (next = undefined)
      },
      runner: {
        start: async (check) => {
          checks.push(check.prompt)
          const id = String(checks.length)
          return { id, startedAt: 0, cancel: () => undefined, done: Promise.resolve({ id, startedAt: 0, outcome: 'success', tools: [], slackItems: 0, jiraTickets: 0 }) }
        }
      },
      record: () => undefined,
      older: createOlderDays({ save: () => undefined })
    })
    return {
      own,
      watcher,
      sw: createWatcherSwitch({ settings: createSettingsWriter({ store: own }), watcher }),
      checks,
      /** The next check falls due. */
      due: () => next?.(),
      idleAfter: (n: number) =>
        vi.waitFor(() => {
          expect(checks).toHaveLength(n)
          expect(watcher.status().state).toBe('idle')
        })
    }
  }

  it.each([
    ['is no longer JSON', '{ "watcherEnabled": true, "teamHandles": ["@team"', /was not valid JSON.* with the watcher left off\.$/],
    ['has a damaged switch', JSON.stringify({ ...defaultSettings, watcherEnabled: 'false' }), /^watcherEnabled .* so the watcher was left off\.$/]
  ])('a running watcher checks nothing more once settings.json %s', async (_n, text, notice) => {
    await store.writeSettings({ ...defaultSettings, teamHandles: ['@team'] })
    const a = app()
    await a.sw.startAtLaunch()
    await a.idleAfter(1)
    await writeFile(join(root, 'settings.json'), text)
    a.due()
    await vi.waitFor(() => expect(a.watcher.status().state).toBe('off'))
    expect(a.checks).toHaveLength(1)
    expect(a.own.settingsNotices()).toEqual([expect.stringMatching(notice)])

    // The user turns it on again: the switch is saved first, so the first check is not taken for one that is off.
    expect(await a.sw.setEnabled(true)).toEqual({ ok: true })
    await a.idleAfter(2)
  })

  it('starts at the first launch, when there is no settings.json yet, and from off', async () => {
    const first = app()
    await first.sw.startAtLaunch()
    await first.idleAfter(1)
    expect(await first.sw.setEnabled(false)).toEqual({ ok: true })
    expect(first.watcher.status().state).toBe('off')

    const next = app()
    await next.sw.startAtLaunch()
    expect(next.watcher.status().state).toBe('off')
    await next.sw.setEnabled(true)
    await next.idleAfter(1)
  })
})
