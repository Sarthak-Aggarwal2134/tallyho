import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi, WatcherRun, WatcherStatus, WatcherSwitchResult } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import { Dashboard } from '../../src/renderer/src/dashboard/Dashboard'
import { useUi } from '../../src/renderer/src/store'
import { WatcherPanel } from '../../src/renderer/src/dashboard/WatcherPanel'

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  useUi.getState().select('watcher')
})
afterEach(() => {
  cleanup()
  setApi(null)
})

const SLACK = 'mcp__claude_ai_Slack__slack_search_public_and_private'
const INBOX = 'mcp__plugin_tallyho_tallyho__add_to_inbox'

const run = (over: Partial<WatcherRun> = {}): WatcherRun => ({
  id: 'r1',
  startedAt: Date.now() - 4 * 60_000,
  durationMs: 12_400,
  outcome: 'success',
  tools: [SLACK, SLACK, INBOX],
  slackItems: 1,
  jiraTickets: 3,
  result: 'Found one new thread in #payments.',
  ...over
})

describe('Watcher panel (R21: a read-only run log)', () => {
  it('replaces the dashboard tabs when the watcher is selected, with last and next check', () => {
    useUi.getState().setWatcher({ state: 'idle', lastCheckAt: Date.now() - 4 * 60_000, nextCheckAt: Date.now() + 16 * 60_000 })
    render(<Dashboard />)
    // Once, as on the other pages.
    expect(screen.getAllByText(/^watcher$/i)).toEqual([screen.getByRole('heading', { name: 'Watcher' })])
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(screen.getAllByText('4 min ago').length).toBeGreaterThan(0)
    expect(screen.getByText('in 16 min')).toBeTruthy()
  })

  it('lists the recent runs: when, how long, outcome, tool names, Slack and Jira counts, result and error', () => {
    useUi.getState().setWatcher({ state: 'idle' })
    useUi.getState().setWatcherRuns([
      run({ id: 'r2', startedAt: Date.now() - 60_000, outcome: 'failed', tools: [], slackItems: 0, jiraTickets: 0, result: undefined, error: 'API Error: 529 overloaded' }),
      run()
    ])
    render(<Dashboard />)
    const log = screen.getByRole('list', { name: 'Recent checks' })
    const rows = within(log).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]?.textContent).toContain('failed')
    expect(rows[0]?.textContent).toContain('API Error: 529 overloaded')
    expect(rows[1]?.textContent).toContain('finished')
    expect(rows[1]?.textContent).toContain('12 s')
    expect(rows[1]?.textContent).toContain('slack_search_public_and_private ×2')
    expect(rows[1]?.textContent).toContain('add_to_inbox')
    expect(rows[1]?.textContent).toContain('Slack: 1')
    expect(rows[1]?.textContent).toContain('Jira: 3')
    expect(rows[1]?.textContent).toContain('Found one new thread in #payments.')
  })

  it('shows a check that finished with refused tools as finished, with its warning (I6)', () => {
    useUi.getState().setWatcher({ state: 'idle' })
    const warning = "Watcher tried a tool it isn't allowed to use (mcp__claude_ai_Slack__slack_send_message). This can happen when a message asks it to; nothing was run."
    useUi.getState().setWatcherRuns([run({ outcome: 'ok-with-denials', warning, denied: ['mcp__claude_ai_Slack__slack_send_message'] })])
    render(<Dashboard />)
    const row = within(screen.getByRole('list', { name: 'Recent checks' })).getByRole('listitem')
    expect(row.textContent).toContain('finished; tools refused')
    expect(row.textContent).toContain(warning)
  })

  it('says how many threads were left out because they do not mention the user', () => {
    useUi.getState().setWatcher({ state: 'idle' })
    useUi.getState().setWatcherRuns([run({ id: 'a', leftOut: 2 }), run({ id: 'b', leftOut: 1 }), run({ id: 'c' })])
    render(<Dashboard />)
    const rows = within(screen.getByRole('list', { name: 'Recent checks' })).getAllByRole('listitem')
    expect(rows[0]?.textContent).toContain('2 threads that do not mention you were left out')
    expect(rows[1]?.textContent).toContain('1 thread that does not mention you was left out')
    expect(rows[2]?.textContent).not.toContain('left out')
  })

  it('says what apps wrote, what the user leaves out by hand, and which tickets went to Done for it', () => {
    useUi.getState().setWatcher({ state: 'idle' })
    useUi.getState().setWatcherRuns([
      run({ id: 'a', fromApps: { messages: 3, names: ['Calendar App', 'Build Status'] }, closed: ['SLACK-3'] }),
      run({ id: 'b', fromApps: { messages: 1, names: ['Calendar App'] }, byHand: { messages: 2, names: ['Jane Doe'] } }),
      run({ id: 'c', byHand: { messages: 1, names: ['Jane Doe'] }, closed: ['SLACK-3', 'SLACK-5'] })
    ])
    render(<Dashboard />)
    const rows = within(screen.getByRole('list', { name: 'Recent checks' })).getAllByRole('listitem')
    expect(rows[0]?.textContent).toContain('Left out: 3 messages from apps (Calendar App, Build Status)')
    expect(rows[0]?.textContent).toContain('SLACK-3 went to Done: only an app had written in it')
    expect(rows[1]?.textContent).toContain('Left out: 1 message from an app (Calendar App), 2 messages from a conversation that you leave out (Jane Doe)')
    expect(rows[2]?.textContent).toContain('Left out: 1 message from a conversation that you leave out (Jane Doe)')
    expect(rows[2]?.textContent).toContain('SLACK-3 and SLACK-5 went to Done: only apps had written in them')
  })

  it('a missing connector stops it with a setup message and no Open Settings button (I6)', () => {
    useUi.getState().setWatcher({ state: 'stopped', errorKind: 'setup', message: "Watcher can't see a Slack/Jira connector in your Claude Code" })
    render(<Dashboard />)
    expect(screen.getByRole('alert').textContent).toContain("can't see a Slack/Jira connector")
    expect(screen.queryByRole('button', { name: 'Open Settings' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Resume watcher' })).toBeTruthy()
  })

  it('says so when there are no runs yet, and shows a running one', () => {
    useUi.getState().setWatcher({ state: 'checking' })
    const { rerender } = render(<Dashboard />)
    expect(screen.getByText('No checks yet.')).toBeTruthy()
    useUi.getState().setWatcherRuns([run({ outcome: 'running', durationMs: undefined, result: undefined, tools: [] })])
    rerender(<Dashboard />)
    expect(within(screen.getByRole('list', { name: 'Recent checks' })).getByRole('listitem').textContent).toContain('running')
  })

  it('has no terminal and asks nothing of the user: no "answer in the terminal" hint', () => {
    useUi.getState().setWatcher({ state: 'error', errorKind: 'api', message: 'API Error: 529 overloaded. Trying again in 60 s.' })
    render(<Dashboard />)
    expect(screen.getByRole('alert').textContent).toContain('Trying again in 60 s')
    expect(screen.queryByText(/terminal below/i)).toBeNull()
    expect(screen.getByText(/runs Claude Code in the background/)).toBeTruthy()
  })

  it('offers Resume after the watcher stopped, and disables Check now', () => {
    const setEnabled = vi.fn().mockResolvedValue({ ok: true })
    const checkNow = vi.fn()
    setApi({ watcher: { setEnabled, checkNow } } as unknown as TdApi)
    useUi.getState().setWatcher({ state: 'stopped', message: 'Watcher stopped after repeated failures: boom', errorKind: 'stopped' })
    render(<Dashboard />)
    expect(screen.getByRole('alert').textContent).toContain('repeated failures')
    expect((screen.getByRole('button', { name: 'Check now' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Resume watcher' }))
    expect(setEnabled).toHaveBeenCalledWith(true)
  })

  it('shows a stopped-by-denials watcher with an Open Settings button that switches to Settings', () => {
    const message = 'Watcher stopped: Claude Code kept denying tools. Check Settings → Watcher tools.'
    useUi.getState().setWatcher({ state: 'stopped', errorKind: 'denied', message })
    render(<Dashboard />)
    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(screen.getByRole('button', { name: 'Resume watcher' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open Settings' }))
    expect(useUi.getState().view).toBe('settings')
  })

  it('offers no Open Settings button for other failures', () => {
    useUi.getState().setWatcher({ state: 'error', errorKind: 'api', message: 'boom' })
    render(<Dashboard />)
    expect(screen.queryByRole('button', { name: 'Open Settings' })).toBeNull()
  })

  it('shows a denied check with its message, and still allows Check now', () => {
    const message = "Watcher couldn't use mcp__claude_ai_Slack__slack_search_public_and_private. If they only read, allow them in Settings → Watcher tools"
    useUi.getState().setWatcher({ state: 'error', errorKind: 'denied', message, nextCheckAt: Date.now() + 60_000 })
    render(<Dashboard />)
    expect(screen.getByRole('alert').textContent).toBe(message)
    expect(screen.getByText('tools not allowed')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Check now' }) as HTMLButtonElement).disabled).toBe(false)
  })

  it('says to update Claude Code when it is too old', () => {
    useUi.getState().setWatcher({ state: 'stopped', message: 'Update Claude Code to use the watcher', errorKind: 'update' })
    render(<Dashboard />)
    expect(screen.getByRole('alert').textContent).toBe('Update Claude Code to use the watcher')
    expect(screen.getByRole('button', { name: 'Resume watcher' })).toBeTruthy()
  })

  it('runs Check now when idle, and not while a check is running', () => {
    const checkNow = vi.fn()
    setApi({ watcher: { checkNow } } as unknown as TdApi)
    useUi.getState().setWatcher({ state: 'idle', lastCheckAt: 1, nextCheckAt: 2 })
    const { rerender } = render(<Dashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }))
    expect(checkNow).toHaveBeenCalledOnce()
    useUi.getState().setWatcher({ state: 'checking' })
    rerender(<Dashboard />)
    expect((screen.getByRole('button', { name: 'Check now' }) as HTMLButtonElement).disabled).toBe(true)
  })

  /** Main's answer to the switch; a pause stops the watcher whether or not it could be saved. */
  function answer(reply: (on: boolean) => Promise<WatcherSwitchResult>) {
    const setEnabled = vi.fn(async (on: boolean) => {
      if (!on) act(() => useUi.getState().setWatcher({ state: 'off' }))
      return reply(on)
    })
    setApi({ watcher: { setEnabled } } as unknown as TdApi)
    return setEnabled
  }

  it('Pause turns the watcher off and Resume turns it on', async () => {
    const setEnabled = answer(async () => ({ ok: true }))
    useUi.getState().setSettings(defaultSettings)
    useUi.getState().setWatcher({ state: 'idle' })
    render(<Dashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Pause watcher' }))
    expect(setEnabled).toHaveBeenLastCalledWith(false)
    await waitFor(() => expect(useUi.getState().settings?.watcherEnabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Resume watcher' }))
    expect(setEnabled).toHaveBeenLastCalledWith(true)
    await waitFor(() => expect(useUi.getState().settings?.watcherEnabled).toBe(true))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('a Pause that could not be saved says so, though the watcher is off', async () => {
    const reason = 'The watcher is off now, but that was not saved: settings.json could not be read (EACCES), so nothing was changed in it.'
    answer(async () => ({ ok: false, reason }))
    useUi.getState().setWatcher({ state: 'idle' })
    render(<Dashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Pause watcher' }))
    expect((await screen.findByRole('alert')).textContent).toBe(reason)
    expect(screen.getByRole('button', { name: 'Resume watcher' })).toBeTruthy()
  })

  it('a Resume that main refuses says why, and the watcher stays off', async () => {
    answer(async () => Promise.reject(new Error('settings.json could not be read (EACCES), so nothing was changed in it.')))
    useUi.getState().setWatcher({ state: 'off' })
    render(<Dashboard />)
    fireEvent.click(screen.getByRole('button', { name: 'Resume watcher' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The watcher could not be switched on: settings.json could not be read (EACCES), so nothing was changed in it.'
    )
    expect(screen.getByRole('button', { name: 'Resume watcher' })).toBeTruthy()
  })
})

describe('answers that the app cannot read', () => {
  it.each<[NonNullable<WatcherStatus['copies']>, string[]]>([
    [['slack'], ['Slack answered in a form that the app does not know, so Claude copies the messages as before. That costs more.']],
    [['jira'], ['Jira answered in a form that the app does not know, so Claude copies the tickets as before. That costs more.']]
  ])('are told of %s, with what follows from it', (copies, said) => {
    act(() => useUi.getState().setWatcher({ state: 'idle', copies }))
    render(<WatcherPanel />)
    expect(screen.getAllByTestId('watcher-copies').map((p) => p.textContent)).toEqual(said)
    act(() => useUi.getState().setWatcher({ state: 'idle' }))
    expect(screen.queryByTestId('watcher-copies')).toBeNull()
  })
})

describe('the older days that nobody has read', () => {
  const olderDays = vi.fn()
  const show = (older: WatcherStatus['older'], over: Partial<WatcherStatus> = {}): void => act(() => useUi.getState().setWatcher({ state: 'idle', ...(older && { older }), ...over }))
  const line = (): HTMLElement => screen.getByTestId('older-days')
  const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name }) as HTMLButtonElement

  beforeEach(() => {
    olderDays.mockReset()
    setApi({ watcher: { olderDays } } as unknown as TdApi)
  })

  it('are offered with what they cost, and can be left', () => {
    show({ days: 11 })
    render(<Dashboard />)
    expect(line().textContent).toBe('11 older days are not read.')
    expect(screen.getByText(/none is read that is older than 14 days/)).toBeTruthy()
    fireEvent.click(button('Read them (11 checks)'))
    fireEvent.click(button('Leave them'))
    expect(olderDays.mock.calls).toEqual([['read'], ['leave']])
  })

  it('one day is one day', () => {
    show({ days: 1 })
    render(<Dashboard />)
    expect(line().textContent).toBe('1 older day is not read.')
    expect(button('Read it (1 check)')).toBeTruthy()
    expect(button('Leave it')).toBeTruthy()
  })

  it('say how far the reading is, and can be left then too', () => {
    show({ days: 8, reading: { day: 4, of: 11 } }, { state: 'checking' })
    render(<Dashboard />)
    expect(line().textContent).toBe('Reading older days, 4 of 11')
    expect(screen.queryByRole('button', { name: /^Read/ })).toBeNull()
    fireEvent.click(button('Leave them'))
    expect(olderDays.mock.calls).toEqual([['leave']])
    show({ days: 1, reading: { day: 1, of: 1 } }, { state: 'checking' })
    expect(line().textContent).toBe('Reading the older day')
    expect(button('Leave it')).toBeTruthy()
    // The last one of several is still one of them.
    show({ days: 1, reading: { day: 11, of: 11 } }, { state: 'checking' })
    expect(button('Leave them')).toBeTruthy()
  })

  it('the line is there before it says anything, so that a screen reader hears each change, and the end of it', () => {
    show(undefined)
    render(<Dashboard />)
    expect(line().getAttribute('role')).toBe('status')
    expect(line().textContent).toBe('')
    show({ days: 2 })
    expect(line().textContent).toBe('2 older days are not read.')
    show({ days: 1, reading: { day: 2, of: 2 } })
    show(undefined)
    expect(line().textContent).toBe('The older days are read.')
    show({ days: 2 })
    fireEvent.click(button('Leave them'))
    show(undefined)
    expect(line().textContent).toBe('The older days stay unread.')
    expect(screen.queryByRole('button', { name: /Leave|Read/ })).toBeNull()
    // Another absence.
    show({ days: 4 })
    expect(line().textContent).toBe('4 older days are not read.')
  })

  it('by keyboard: the button that was pressed goes, and the focus is on the line then, not lost', () => {
    show({ days: 11 })
    render(<Dashboard />)
    for (const name of ['Read them (11 checks)', 'Leave them']) {
      button(name).focus()
      fireEvent.click(button(name))
      expect(document.activeElement).toBe(line())
    }
  })

  it('cannot be read while the watcher is off or has stopped, and can be left', () => {
    show({ days: 11 }, { state: 'off' })
    render(<Dashboard />)
    expect(button('Read them (11 checks)').disabled).toBe(true)
    expect(button('Leave them').disabled).toBe(false)
    show({ days: 11 }, { state: 'stopped' })
    expect(button('Read them (11 checks)').disabled).toBe(true)
    show({ days: 11 }, { state: 'paused', pausedReason: 'offline' })
    expect(button('Read them (11 checks)').disabled).toBe(false)
  })
})

describe('the model of the checks', () => {
  const OFFER = 'Haiku is enough for them, and usually costs a tenth of Sonnet or less at list price.'
  const line = (): string => screen.getByTestId('check-model').textContent
  /** Main, which has what was saved. */
  function show(settings: Partial<typeof defaultSettings> & { watcherModel?: string }, over: Partial<WatcherRun> = {}, fails = false) {
    const patches: unknown[] = []
    let saved = { ...defaultSettings, ...settings }
    setApi({
      settings: {
        patch: async (patch: Partial<typeof saved>) => {
          if (fails) throw new Error('settings.json could not be read')
          patches.push(patch)
          return (saved = { ...saved, ...patch })
        }
      }
    } as unknown as TdApi)
    useUi.setState({ settings: saved })
    useUi.getState().setWatcherRuns([run({ way: { slack: 'courier' }, ...over })])
    render(<WatcherPanel />)
    return patches
  }

  it.each([
    ['sonnet', 'Your checks run on sonnet.'],
    [undefined, 'Your checks run on the default model of your Claude Code.']
  ])('says to whoever has %s that Haiku is enough and what it saves, and takes it with one click', async (watcherModel, first) => {
    const patches = show({ ...(watcherModel !== undefined && { watcherModel }) })
    expect(line()).toBe(`${first} ${OFFER}`)
    fireEvent.click(screen.getByRole('button', { name: 'Use Haiku' }))
    await waitFor(() => expect(line()).toBe('The next check runs on Haiku.'))
    expect(patches).toEqual([{ watcherModel: 'haiku' }])
    expect(document.activeElement).toBe(screen.getByTestId('check-model'))
    expect(screen.queryByRole('button', { name: 'Use Haiku' })).toBeNull()
  })

  it('does not say it again to whoever keeps his own', async () => {
    const patches = show({ watcherModel: 'opus' })
    fireEvent.click(screen.getByRole('button', { name: 'Keep mine' }))
    await waitFor(() => expect(line()).toBe('The model stays. You can change it in Settings, under Watcher.'))
    expect(patches).toEqual([{ watcherModelKept: true }])
    cleanup()
    show({ watcherModel: 'opus', watcherModelKept: true })
    expect(line()).toBe('')
    expect(screen.queryByRole('button', { name: 'Keep mine' })).toBeNull()
  })

  it.each<[string, { watcherModel?: string }, Partial<WatcherRun>]>([
    ['has Haiku already', { watcherModel: 'haiku' }, {}],
    ['has a Haiku by its full name', { watcherModel: 'claude-haiku-5-5' }, {}],
    ['has no check yet in which Claude only made the calls, as the setting would save nothing', { watcherModel: 'sonnet' }, { way: { slack: 'another connector than that of Slack itself' } }]
  ])('says nothing to somebody who %s', (_who, settings, over) => {
    show(settings, over)
    expect(line()).toBe('')
    expect(screen.queryByRole('button', { name: 'Use Haiku' })).toBeNull()
  })

  it('says that Claude Code did not take Haiku, for as long as that is so', () => {
    show({ watcherModel: 'haiku' }, { refusedModel: 'haiku' })
    expect(line()).toBe('Your Claude Code did not take the model haiku, so the checks run on Sonnet. That costs more.')
    act(() => useUi.getState().setWatcherRuns([run({ id: 'r2', way: { slack: 'courier' } }), run({ refusedModel: 'haiku' })]))
    expect(line()).toBe('')
  })

  it('says why it could not be saved, and leaves the choice there', async () => {
    show({ watcherModel: 'sonnet' }, {}, true)
    fireEvent.click(screen.getByRole('button', { name: 'Use Haiku' }))
    expect((await screen.findByRole('alert')).textContent).toBe('This could not be saved: settings.json could not be read')
    expect(screen.getByRole('button', { name: 'Use Haiku' })).toBeTruthy()
  })
})
