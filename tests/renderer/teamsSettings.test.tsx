// Teams in Settings, and in the Watcher panel once it is on.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultSettings, type Settings } from '@shared/settings'
import type { TeamsStatus } from '@shared/teamsStatus'
import { RUN_SETTINGS_SINCE } from '../../src/main/claude/capabilities'
import { setApi } from '../../src/renderer/src/api'
import { WatcherPanel } from '../../src/renderer/src/dashboard/WatcherPanel'
import { TeamsField } from '../../src/renderer/src/settings/TeamsField'
import { FEATURES } from '../../src/renderer/src/onboarding/features'
import { useUi } from '../../src/renderer/src/store'
import { teamsFacts } from '../../src/renderer/src/watcher/whatIsRead'
import { fakeSettings, patchesOf } from './settingsFake'

let checkNow: ReturnType<typeof vi.fn>
let copyReport: ReturnType<typeof vi.fn>
let settings: ReturnType<typeof fakeSettings>
function open(over: Partial<Settings> = {}, teams: TeamsStatus = { state: 'off' }): void {
  settings = fakeSettings({ ...defaultSettings, slackScope: 'all', ...over })
  setApi({ settings, watcher: { checkNow: vi.fn() }, teams: { checkNow, copyReport } } as unknown as TdApi)
  useUi.setState({ settings: settings.saved(), watcher: { state: 'idle' }, teams })
}
beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  checkNow = vi.fn()
  copyReport = vi.fn(async () => 'Test report\n1. teams_list_chats: worked')
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('that nobody has tried it with a real account yet', () => {
  it('is said by a small sign beside its name, in Settings, in the Watcher panel and in the guide, and its name stays as it is', () => {
    open({ teamsEnabled: true }, { state: 'idle' })
    const beside = (el: HTMLElement): string | undefined => el.parentElement?.querySelector('.beta-tag')?.textContent ?? undefined
    render(<TeamsField />)
    expect(beside(screen.getByRole('heading', { name: 'Microsoft Teams' }))).toBe('Beta')
    cleanup()
    render(<WatcherPanel />)
    expect(beside(within(screen.getByRole('region', { name: 'Microsoft Teams' })).getByRole('heading', { name: 'Microsoft Teams' }))).toBe('Beta')
    expect(document.querySelectorAll('.beta-tag')).toHaveLength(1)
    expect(FEATURES.filter((f) => f.isBeta).map((f) => f.id)).toEqual(['teams'])
  })
})

describe('Settings', () => {
  const theSwitch = (): HTMLElement => screen.getByRole('switch', { name: 'Read Microsoft Teams' })

  it('Teams is off, and all that one has to know stands beside the switch', () => {
    open()
    const { container } = render(<TeamsField />)
    expect(theSwitch().getAttribute('aria-checked')).toBe('false')
    for (const words of [
      /off until you turn it on/i,
      /once an hour/,
      /uses some of your Claude limit/,
      /any chat you are in/,
      /never sends anything/,
      /never reads your mail, files or calendar/,
      /work or school account/,
      /administrator/,
      new RegExp(`Claude Code ${RUN_SETTINGS_SINCE.replaceAll('.', '\\.')} or newer`),
      /Not yet tried with a real Teams account/
    ])
      expect(container.textContent).toMatch(words)
  })

  it('says how often it really is', () => {
    expect(teamsFacts(60).join(' ')).toContain('once an hour')
    expect(teamsFacts(90).join(' ')).toContain('every 90 minutes')
  })

  it('a click turns it on and off, saved at once and nothing else with it', async () => {
    open()
    render(<TeamsField />)
    fireEvent.click(theSwitch())
    await waitFor(() => expect(theSwitch().getAttribute('aria-checked')).toBe('true'))
    fireEvent.click(theSwitch())
    await waitFor(() => expect(theSwitch().getAttribute('aria-checked')).toBe('false'))
    expect(patchesOf(settings)).toEqual([{ teamsEnabled: true }, { teamsEnabled: false }])
  })

  it('a key that is held down turns it once', () => {
    open()
    render(<TeamsField />)
    const press = (repeat: boolean): boolean => fireEvent.keyDown(theSwitch(), { key: 'Enter', repeat })
    expect(press(false)).toBe(true)
    // Not prevented, the browser would click again.
    expect(press(true)).toBe(false)
  })

  it('when it could not be saved it stays as it was, and says why', async () => {
    open()
    settings.patch.mockRejectedValueOnce(new Error('the disk is full'))
    render(<TeamsField />)
    fireEvent.click(theSwitch())
    expect((await screen.findByRole('alert')).textContent).toContain('the disk is full')
    expect(theSwitch().getAttribute('aria-checked')).toBe('false')
  })

  it('says when it is on and nothing is read, as the watcher is off', () => {
    open({ teamsEnabled: true })
    useUi.setState({ watcher: { state: 'off' } })
    render(<TeamsField />)
    expect(screen.getByRole('status').textContent).toMatch(/watcher is off, so Teams is not read/)
  })
})

describe('the Watcher panel', () => {
  const part = (): HTMLElement => screen.getByRole('region', { name: 'Microsoft Teams' })

  it('has nothing of Teams for somebody who did not turn it on', () => {
    open()
    const { container } = render(<WatcherPanel />)
    expect(container.textContent).not.toContain('Teams')
  })

  it('says when it was read and when it is read next', () => {
    open({ teamsEnabled: true }, { state: 'idle', last: 'read', lastReadAt: Date.now() - 4 * 60_000, nextCheckAt: Date.now() + 56 * 60_000 })
    render(<WatcherPanel />)
    expect(part().textContent).toContain('4 min ago')
    expect(part().textContent).toContain('in 56 min')
    // The list below has none of Teams.
    expect(screen.getByRole('heading', { name: 'Recent checks of Slack and Jira' })).toBeTruthy()
    fireEvent.click(within(part()).getByRole('button', { name: 'Check Teams now' }))
    expect(checkNow).toHaveBeenCalledTimes(1)
  })

  it.each<[string, TeamsStatus, RegExp[]]>([
    ['read', { state: 'idle', last: 'read' }, [/read all that was new/]],
    ['part', { state: 'idle', last: 'part', message: 'Claude Code could not read all of Teams' }, [/could not read all/, /each time is read twice at most/i, /look into Teams yourself/]],
    ['too much', { state: 'idle', last: 'too-much', message: 'Teams cut an answer off' }, [/more than one check can read/, /takes a shorter time/, /You need to do nothing/]],
    ['failed', { state: 'idle', last: 'failed', message: 'API Error' }, [/failed/, /tries again/, /look into Teams yourself/]],
    ['not there', { state: 'idle', last: 'not-there', message: 'Microsoft 365 is not connected in Claude Code' }, [/could not get to Teams/, /none of your Claude limit/, /Check Teams now/]],
    ['past the app', { state: 'stopped', last: 'unguarded', message: 'Claude Code used a tool without asking the app first' }, [/stopped/, /Check Teams now/]],
    ['stopped', { state: 'stopped', last: 'failed', message: 'Teams is not read any more after repeated failures: API Error' }, [/stopped/, /Check Teams now/]],
    ['nothing yet', { state: 'idle' }, [/first check/]]
  ])('says of a check that ended with "%s" what it means and what to do', (_, teams, says) => {
    open({ teamsEnabled: true }, teams)
    render(<WatcherPanel />)
    for (const words of says) expect(part().textContent).toMatch(words)
    if (teams.message) expect(part().textContent).toContain(teams.message)
    // The codes are not words.
    expect(part().textContent).not.toMatch(/not-there|too-much|unguarded/)
  })

  it('copies the test report after a check, and shows what was copied', async () => {
    open({ teamsEnabled: true }, { state: 'idle' })
    render(<WatcherPanel />)
    const button = (): HTMLButtonElement => within(part()).getByRole<HTMLButtonElement>('button', { name: 'Copy test report' })
    // There is nothing to tell yet.
    expect(button().disabled).toBe(true)
    act(() => useUi.setState({ teams: { state: 'idle', last: 'part' } }))
    expect(part().textContent).toMatch(/holds no text, name, address, id or time of a message/)
    fireEvent.click(button())
    await waitFor(() => expect(part().textContent).toContain('Copied.'))
    fireEvent.click(within(part()).getByText('Show what was copied'))
    expect(part().querySelector('pre')?.textContent).toBe('Test report\n1. teams_list_chats: worked')
    // The keyboard can scroll it.
    expect(part().querySelector('pre')?.tabIndex).toBe(0)
    copyReport.mockRejectedValueOnce(new Error('no clipboard'))
    fireEvent.click(button())
    expect((await within(part()).findByRole('alert')).textContent).toContain('no clipboard')
    expect(part().textContent).not.toContain('Copied.')
  })

  it('cannot be asked for a check while one runs, or while the watcher is off, and says so', () => {
    open({ teamsEnabled: true }, { state: 'checking' })
    render(<WatcherPanel />)
    const button = within(part()).getByRole('button', { name: 'Check Teams now' })
    // Not `disabled`: a check begins by this button, and would take the keyboard away from it.
    button.focus()
    expect(button.getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(button)
    act(() => useUi.setState({ teams: { state: 'off' }, watcher: { state: 'off' } }))
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button)
    fireEvent.click(button)
    expect(checkNow).not.toHaveBeenCalled()
    expect(part().textContent).toMatch(/watcher is off, so Teams is not read/)
  })
})
