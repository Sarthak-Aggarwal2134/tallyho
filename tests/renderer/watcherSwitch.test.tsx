import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi, WatcherStatus, WatcherSwitchResult } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import { WatcherPanel } from '../../src/renderer/src/dashboard/WatcherPanel'
import { WatcherSection } from '../../src/renderer/src/settings/SettingsSections'
import { toForm } from '../../src/renderer/src/settings/settingsForm'
import { StatusBar } from '../../src/renderer/src/shell/StatusBar'
import { useUi } from '../../src/renderer/src/store'
import { switchTitle } from '../../src/renderer/src/watcher/watcherText'

const at1430 = (): number => {
  const d = new Date()
  d.setHours(14, 30, 0, 0)
  return d.getTime()
}

/** Main's side: setEnabled saves the switch, then the watcher's new status reaches the store, as App's onStatus does. */
function fake() {
  const setEnabled = vi.fn(async (on: boolean): Promise<WatcherSwitchResult> => {
    const next: WatcherStatus = on ? { state: 'idle', nextCheckAt: at1430() } : { state: 'off' }
    act(() => useUi.getState().setWatcher(next))
    return { ok: true }
  })
  setApi({ watcher: { setEnabled, checkNow: vi.fn() } } as unknown as TdApi)
  return { setEnabled }
}

function renderBoth(): { bar: HTMLElement; settings: HTMLElement } {
  render(
    <>
      <StatusBar claudeVersion={null} />
      <WatcherSection form={toForm(defaultSettings)} errors={{ tools: {}, portVariable: {}, promptAdditions: {} }} change={() => undefined} />
    </>
  )
  return { bar: screen.getByRole('switch', { name: /^Watcher ·/ }), settings: screen.getByRole('switch', { name: 'Watch Slack and Jira' }) }
}

const checked = (el: HTMLElement): string | null => el.getAttribute('aria-checked')

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('the watcher switch (Ruling P28): status bar and Settings → Watcher', () => {
  it('status bar switch and Settings switch toggle watcherEnabled, stay in step, and persist', async () => {
    const api = fake()
    useUi.getState().setSettings(defaultSettings)
    useUi.getState().setWatcher({ state: 'idle', nextCheckAt: at1430() })
    const { bar, settings } = renderBoth()
    expect(checked(bar)).toBe('true')
    expect(checked(settings)).toBe('true')
    expect(bar.textContent).toBe('Watcher · on')
    // The tooltip carries the next check time.
    expect(bar.getAttribute('title')).toBe('Next check 14:30. Click to turn the watcher off.')

    fireEvent.click(bar)
    await waitFor(() => expect(checked(settings)).toBe('false'))
    expect(checked(bar)).toBe('false')
    expect(bar.textContent).toBe('Watcher · off')
    expect(bar.getAttribute('title')).toBe('Off. Click to turn the watcher on.')
    expect(api.setEnabled).toHaveBeenLastCalledWith(false)
    // Main saved it (tests/main/watcherSwitch.test.ts); the window's copy of the settings follows.
    expect(useUi.getState().settings?.watcherEnabled).toBe(false)

    fireEvent.click(settings)
    await waitFor(() => expect(checked(bar)).toBe('true'))
    expect(checked(settings)).toBe('true')
    expect(api.setEnabled).toHaveBeenLastCalledWith(true)
    expect(useUi.getState().settings?.watcherEnabled).toBe(true)
    expect(api.setEnabled).toHaveBeenCalledTimes(2)
  })

  it('keeps the state in words beside the switch, and the tooltip says when the next check is', () => {
    fake()
    useUi.getState().setWatcher({ state: 'paused', pausedReason: 'offline' })
    const { bar } = renderBoth()
    expect(checked(bar)).toBe('true')
    expect(bar.textContent).toBe('Watcher · paused: offline')
    expect(bar.getAttribute('title')).toBe('Paused: offline. Click to turn the watcher off.')
    act(() => useUi.getState().setWatcher({ state: 'error', errorKind: 'api', nextCheckAt: at1430() }))
    expect(bar.textContent).toBe('Watcher · check failed')
    expect(bar.getAttribute('title')).toBe('Check failed. Next check 14:30. Click to turn the watcher off.')
    act(() => useUi.getState().setWatcher({ state: 'checking' }))
    expect(bar.getAttribute('title')).toBe('Checking now. Click to turn the watcher off.')
  })

  it('the switch is disabled with the reason when an env var holds the watcher off', () => {
    const api = fake()
    const reason = 'Held off by TD_WATCHER=0'
    useUi.getState().setWatcher({ state: 'off', message: reason, held: true })
    const { bar, settings } = renderBoth()
    for (const sw of [bar, settings]) {
      expect(checked(sw)).toBe('false')
      expect(sw.getAttribute('aria-disabled')).toBe('true')
      fireEvent.click(sw)
    }
    expect(api.setEnabled).not.toHaveBeenCalled()
    expect(bar.getAttribute('title')).toBe(reason)
    // Not the same words as a watcher the user turned off.
    expect(bar.textContent).toBe('Watcher · held off')
    // Beside the Settings switch, in words, and tied to it for screen readers.
    const note = document.getElementById(settings.getAttribute('aria-describedby') ?? '')
    expect(note?.textContent).toBe(reason)

    // The Watcher panel's Resume is the same switch: disabled too.
    render(<WatcherPanel />)
    const resume = screen.getByRole('button', { name: 'Resume watcher' }) as HTMLButtonElement
    expect(resume.disabled).toBe(true)
  })

  it('the tooltip says that Slack is not being read, although the watcher is on', () => {
    const unread = 'Slack is not connected in Claude Code. Messages since 21 Dec, 14:02 will be read when it is back'
    expect(switchTitle({ state: 'idle', unread, message: `Claude Code tried a tool. ${unread}` })).toBe(`${unread}. Click to turn the watcher off.`)
    const next = switchTitle({ state: 'idle', unread, nextCheckAt: 5 })
    expect(next).toMatch(/^Slack is not connected in Claude Code\. .* when it is back\. Next check \d\d:\d\d\. Click to turn the watcher off\.$/)
    // Another message of a good check stays in the panel.
    expect(switchTitle({ state: 'idle', message: 'Claude Code tried a tool.' })).toBe('On. Click to turn the watcher off.')
  })

  it('stopped shows off with the start-again tooltip', () => {
    fake()
    useUi.getState().setWatcher({ state: 'stopped', errorKind: 'stopped', message: 'Watcher stopped after repeated failures: boom' })
    const { bar, settings } = renderBoth()
    // Nothing is being checked, so neither switch says on (as the Watcher panel offers Resume).
    expect(checked(bar)).toBe('false')
    expect(checked(settings)).toBe('false')
    expect(bar.textContent).toBe('Watcher · stopped')
    expect(bar.getAttribute('title')).toBe('Stopped after repeated failures. Click to start it again.')
    // Too old a Claude Code is not a run of failures.
    act(() => useUi.getState().setWatcher({ state: 'stopped', errorKind: 'update', message: 'Update Claude Code' }))
    expect(bar.getAttribute('title')).toBe('Stopped: Claude Code needs an update for the watcher. Click to start it again.')
  })

  it('clicking from stopped resumes and does not persist off', async () => {
    const api = fake()
    useUi.getState().setSettings(defaultSettings)
    useUi.getState().setWatcher({ state: 'stopped', errorKind: 'stopped' })
    const { bar, settings } = renderBoth()
    fireEvent.click(bar)
    await waitFor(() => expect(checked(settings)).toBe('true'))
    expect(api.setEnabled).toHaveBeenCalledOnce()
    expect(api.setEnabled).toHaveBeenCalledWith(true)
    expect(useUi.getState().settings?.watcherEnabled).toBe(true)

    act(() => useUi.getState().setWatcher({ state: 'stopped', errorKind: 'denied' }))
    fireEvent.click(settings)
    await waitFor(() => expect(checked(bar)).toBe('true'))
    expect(api.setEnabled).not.toHaveBeenCalledWith(false)
  })

  it('all three controls agree in every state', () => {
    fake()
    render(<WatcherPanel />)
    const { bar, settings } = renderBoth()
    const states: WatcherStatus[] = [
      { state: 'off' },
      { state: 'idle', nextCheckAt: at1430() },
      { state: 'checking' },
      { state: 'paused', pausedReason: 'idle' },
      { state: 'error', errorKind: 'api', nextCheckAt: at1430() },
      { state: 'stopped', errorKind: 'stopped' },
      { state: 'stopped', errorKind: 'setup' },
      { state: 'off', message: 'Held off by TD_NO_WATCHER', held: true }
    ]
    for (const s of states) {
      act(() => useUi.getState().setWatcher(s))
      const panel = screen.getByRole('button', { name: /^(Pause|Resume) watcher$/ }) as HTMLButtonElement
      const on = panel.textContent === 'Pause watcher'
      expect(checked(bar), JSON.stringify(s)).toBe(String(on))
      expect(checked(settings), JSON.stringify(s)).toBe(String(on))
      const held = s.held === true
      expect(bar.getAttribute('aria-disabled'), JSON.stringify(s)).toBe(String(held))
      expect(settings.getAttribute('aria-disabled'), JSON.stringify(s)).toBe(String(held))
      expect(panel.disabled, JSON.stringify(s)).toBe(held)
    }
  })

  it('a refusal from main (the launch holds the watcher off) shows its reason and changes nothing', async () => {
    const setEnabled = vi.fn(async (): Promise<WatcherSwitchResult> => ({ ok: false, reason: 'Held off by TD_WATCHER=0' }))
    setApi({ watcher: { setEnabled } } as unknown as TdApi)
    useUi.getState().setSettings({ ...defaultSettings, watcherEnabled: false })
    useUi.getState().setWatcher({ state: 'off' })
    const { settings } = renderBoth()
    fireEvent.click(settings)
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Held off by TD_WATCHER=0')
    expect(useUi.getState().settings?.watcherEnabled).toBe(false)
  })
})
