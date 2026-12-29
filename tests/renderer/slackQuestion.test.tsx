import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { TdApi, WatcherStatus } from '@shared/ipc'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { tourStore } from '../../src/renderer/src/onboarding/useTour'
import { createPreviewApi, previewOptionsFrom, type PreviewOptions } from '../../src/renderer/src/preview/previewApi'
import { PHONE_QUERY } from '../../src/renderer/src/shell/usePhone'
import { useUi } from '../../src/renderer/src/store'
import { questionStore } from '../../src/renderer/src/watcher/slackQuestion'

// xterm needs a real canvas; nothing here looks inside the terminal.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    options: Record<string, unknown> = {}
    attachCustomWheelEventHandler(): void {}
    buffer = { active: { type: 'normal' } }
    hasSelection(): boolean {
      return false
    }
    loadAddon(): void {}
    open(): void {}
    write(): void {}
    onData(): void {}
    onKey(): void {}
    focus(): void {}
    blur(): void {}
    dispose(): void {}
  }
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit(): void {} } }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const TITLE = 'May the app look into your Slack?'
const LABELS = ['All I can see, with private channels and direct messages', 'Only public channels', 'Do not check Slack']
let api: TdApi
let hasFocus = true
let patch: MockInstance<TdApi['settings']['patch']>
const question = (): HTMLElement | null => screen.queryByRole('dialog', { name: TITLE })
const statusBar = (): HTMLElement => within(screen.getByRole('contentinfo')).getByRole('button', { name: /^Watcher/ })
const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })

async function open(options: PreviewOptions = {}, change: (api: TdApi) => void = () => undefined): Promise<void> {
  api = createPreviewApi({ inboxDelayMs: 0, asks: true, ...options })
  change(api)
  patch = vi.spyOn(api.settings, 'patch')
  setApi(api)
  await act(async () => void render(<App />))
  // In its first second nothing answers or closes it (slackQuestionTyping.test.tsx).
  if (question()) await later(1100)
}
const later = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  useUi.setState(useUi.getInitialState(), true)
  tourStore.setState({ open: false, step: 0, autoStarted: false })
  questionStore.setState({ open: false })
  sessionStorage.clear()
  hasFocus = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus)
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the question about Slack', () => {
  it('says what is read, how, where it goes, how often and what it costs, and offers three answers that look alike', async () => {
    await open()
    const text = question()!.textContent!
    // Exactly what the searches of a check look for, in their order (checkPrompt.ts).
    expect(within(question()!).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'messages that mention you, or a Slack group that you say is yours, in channels and in group conversations,',
      'your direct messages,',
      'what you wrote yourself,',
      'the whole thread around such a message, with what others wrote in it.'
    ])
    for (const part of [/The first check goes back 24 hours\. Later ones read what came since: up to three days back, and up to 14 if you ask for it\./, /go to Anthropic, like anything that Claude Code reads/, /every 20 minutes while you are active/, /costs like any other Claude Code run/, /Until you have answered, none runs/]) expect(text).toMatch(part)
    const given = LABELS.map((name) => button(name))
    expect(new Set(given.map((b) => b.className)).size).toBe(1)
    expect(given.every((b) => !b.className.includes('primary'))).toBe(true)
    // What it leaves out is said beside the answer, to a screen reader too.
    const described = document.getElementById(button('Only public channels').getAttribute('aria-describedby')!)!
    expect(described.textContent).toMatch(/Direct messages, group conversations and private channels are not searched/)
    expect(question()!.getAttribute('aria-modal')).toBe('true')
    expect(document.getElementById(question()!.getAttribute('aria-describedby')!)!.textContent).toMatch(/Anthropic/)
  })

  it.each<[Array<'threads' | 'messages'> | undefined, string]>([
    [undefined, ''],
    [['messages'], ' Once, for older tickets that are still open, it also looks for your own direct messages of up to 14 days.'],
    [['threads'], ' Once, for older tickets that are still open, it also reads their threads.'],
    [['threads', 'messages'], ' Once, for older tickets that are still open, it also reads their threads, and looks for your own direct messages of up to 14 days.']
  ])('how far back a check goes, and what one check reads beyond that, if there is such a thing: %s', async (olderTickets, more) => {
    await open({}, (a) => void (a.watcher.status = async () => ({ state: 'idle', asks: true, ...(olderTickets && { olderTickets }) })))
    expect(screen.getByText(/^The first check goes back 24 hours/).textContent).toBe(`The first check goes back 24 hours. Later ones read what came since: up to three days back, and up to 14 if you ask for it.${more}`)
  })

  it('has the interval of the settings, and says what becomes of Jira, by the way it is read', async () => {
    const jira = (): string => document.getElementById('slack-answer-off')!.textContent!
    await open({}, (a) => {
      const { read } = a.settings
      a.settings.read = async () => ({ ...(await read()), watcherIntervalMin: 30 })
    })
    expect(question()!.textContent).toContain('every 30 minutes')
    expect(question()!.textContent).toContain('It also brings in your Jira tickets')
    expect(jira()).toMatch(/The checks still run, for your Jira tickets alone/)
    act(() => useUi.getState().setJira({ configured: true, site: 'https://team.atlassian.net' }))
    expect(jira()).toMatch(/no check runs\. Jira goes on with your API token/)
    expect(question()!.textContent).not.toContain('brings in your Jira tickets')
    act(() => {
      useUi.getState().setJira({ configured: false })
      const s = useUi.getState().settings!
      useUi.getState().setSettings({ ...s, watcherTools: s.watcherTools.filter((t) => !/Jira/.test(t)) })
    })
    expect(jira()).toBe('Nothing of Slack is read, and no check runs.')
    // Teams has checks of its own.
    const withTeams = (): void => act(() => useUi.getState().setSettings({ ...useUi.getState().settings!, teamsEnabled: true }))
    withTeams()
    expect(jira()).toBe('Nothing of Slack is read, and no check of Slack or Jira runs.')
    act(() => useUi.getState().setJira({ configured: true, site: 'https://team.atlassian.net' }))
    expect(jira()).toBe('Nothing of Slack is read, and no check of Slack or Jira runs. Jira goes on with your API token.')
  })

  it.each([
    [1280, 'the Watcher panel and the status bar lead back to it'],
    [880, 'the Watcher panel leads back to it']
  ])('at %i px it names the ways back that are there', async (width, ways) => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === PHONE_QUERY && width < 900, addEventListener() {}, removeEventListener() {} }))
    await open()
    expect(screen.queryByRole('contentinfo') !== null).toBe(ways.includes('status bar'))
    expect(screen.getByRole('button', { name: 'Watcher' })).toBeTruthy()
    expect(question()?.querySelector('.slack-question-end p')?.textContent).toBe(`You can change your answer in Settings. If you close this, ${ways}.`)
  })

  it('has the focus itself when it opens, and Shift+Tab from there goes round inside', async () => {
    await open()
    expect(document.activeElement).toBe(question())
    fireEvent.keyDown(question()!, { key: 'Tab', shiftKey: true })
    expect(document.activeElement).toBe(button('Not now'))
  })

  it.each([['all', LABELS[0]!], ['public', LABELS[1]!], ['off', LABELS[2]!]])('"%s" is saved once and closes it, and the status bar is the switch again', async (slackScope, label) => {
    await open()
    // A double click.
    const given = button(label)
    fireEvent.click(given)
    fireEvent.click(given)
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope }]])
    expect(question()).toBeNull()
    expect(useUi.getState().settings?.slackScope).toBe(slackScope)
    expect(within(screen.getByRole('contentinfo')).getByRole('switch', { name: 'Watcher · on' })).toBeTruthy()
  })

  it('an answer that could not be saved is none: it stays, says why, and nothing looks answered', async () => {
    await open({}, (a) => void (a.settings.patch = async () => Promise.reject(new Error('disk full'))))
    fireEvent.click(button(LABELS[0]!))
    await later(10)
    expect(within(question()!).getByRole('alert').textContent).toBe('Your answer could not be saved, so no check runs: disk full')
    expect(useUi.getState().settings?.slackScope).toBeUndefined()
    act(() => useUi.getState().setSettings({ ...useUi.getState().settings!, teamsEnabled: true }))
    expect(within(question()!).getByRole('alert').textContent).toBe('Your answer could not be saved, so no check of Slack or Jira runs: disk full')
    fireEvent.click(button(LABELS[1]!))
    expect(patch).toHaveBeenCalledTimes(2)
  })

  it('closed without an answer it does not come back by itself in this launch, nor after a reload; the next start asks again', async () => {
    await open()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(question()).toBeNull()
    expect(patch).not.toHaveBeenCalled()
    await later(60_000)
    expect(question()).toBeNull()
    cleanup()
    await open()
    await later(5000)
    expect(question()).toBeNull()
    cleanup()
    // Session storage goes with the window.
    sessionStorage.clear()
    await open()
    expect(question()).toBeTruthy()
  })
})

describe('the ways to it', () => {
  it('the status bar says what it waits for, and a click opens it instead of switching the watcher', async () => {
    await open()
    fireEvent.click(button('Not now'))
    expect(statusBar().textContent).toBe('Watcher · waiting for your answer')
    expect(statusBar().getAttribute('role')).toBeNull()
    expect(statusBar().getAttribute('aria-haspopup')).toBe('dialog')
    expect(statusBar().title).toMatch(/^No check runs until you have said/)
    act(() => useUi.getState().setSettings({ ...useUi.getState().settings!, teamsEnabled: true }))
    expect(statusBar().title).toBe('No check of Slack or Jira runs until you have said what it may read of your Slack. Click to answer.')
    act(() => useUi.getState().setSettings({ ...useUi.getState().settings!, teamsEnabled: false }))
    const setEnabled = vi.spyOn(api.watcher, 'setEnabled')
    statusBar().focus()
    fireEvent.click(statusBar())
    expect(question()).toBeTruthy()
    expect(setEnabled).not.toHaveBeenCalled()
    fireEvent.click(button('Not now'))
    expect(document.activeElement).toBe(statusBar())
  })

  it('the Watcher panel has it too, with nothing to check until then, and the watcher can be paused there', async () => {
    await open()
    fireEvent.click(button('Not now'))
    act(() => useUi.getState().select('watcher'))
    expect(screen.getByText('Waiting for your answer: may the checks read your Slack?').getAttribute('role')).toBe('status')
    expect((button('Check now') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('when you have answered')).toBeTruthy()
    fireEvent.click(button('Answer'))
    expect(question()).toBeTruthy()
    fireEvent.click(button('Not now'))
    fireEvent.click(button('Pause watcher'))
    await later(10)
    expect(useUi.getState().watcher.state).toBe('off')
    expect(screen.queryByRole('button', { name: 'Answer' })).toBeNull()
  })

  /** Settings, with the group of answers. */
  async function settings(slackScope?: 'all' | 'public' | 'off', change?: (api: TdApi) => void): Promise<HTMLElement> {
    await open({ asks: slackScope === undefined })
    if (slackScope === undefined) fireEvent.click(button('Not now'))
    else await act(async () => void (await api.settings.patch({ slackScope })))
    change?.(api)
    patch = vi.spyOn(api.settings, 'patch')
    patch.mockClear()
    act(() => useUi.getState().setView('settings'))
    return screen.findByRole('group', { name: 'What the checks may read of your Slack' })
  }
  const failing = (a: TdApi): void => void (a.settings.patch = async () => Promise.reject(new Error('settings.json could not be read.')))
  const chosen = (group: HTMLElement): boolean[] => (within(group).getAllByRole('radio') as HTMLInputElement[]).map((r) => r.checked)
  const pick = (group: HTMLElement, i: number): void => void fireEvent.click(within(group).getAllByRole('radio')[i]!)
  const allow = (group: HTMLElement): HTMLElement | null => within(group).queryByRole('button')

  it.each([
    ['all', 0, 'Allow this'],
    ['public', 1, 'Allow this'],
    ['off', 2, 'Save this answer']
  ] as const)('in Settings a first answer is only chosen at first, and saved by the button beside it: %s', async (slackScope, i, name) => {
    const group = await settings()
    expect(chosen(group)).toEqual([false, false, false])
    expect(group.textContent).toMatch(/You have not answered yet, so no check runs/)
    expect(allow(group)).toBeNull()
    pick(group, i)
    await later(5000)
    expect(chosen(group).indexOf(true)).toBe(i)
    expect(patch).not.toHaveBeenCalled()
    expect(useUi.getState().watcher.asks).toBe(true)
    expect(within(group).getByRole('status').textContent).toMatch(/^Chosen, but not saved yet\. Until you press the button, no check runs\. The "Save" at the top does not save this\.$/)
    expect(allow(group)!.textContent).toBe(name)
    fireEvent.click(allow(group)!)
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope }]])
    expect(useUi.getState().watcher).not.toHaveProperty('asks')
    expect(allow(group)).toBeNull()
    if (slackScope === 'public') expect(screen.getByText(/^You allow only public channels\. So slack_search_public_and_private is not used: the checks take slack_search_public/)).toBeTruthy()
    // The button is gone, and the keyboard is on the answer that it saved.
    expect(document.activeElement).toBe(within(group).getAllByRole('radio')[i])
  })

  it.each([
    ['off', 'public', 1, 'Do not check Slack'],
    ['off', 'all', 0, 'Do not check Slack'],
    ['public', 'all', 0, 'Only public channels']
  ] as const)('from "%s" to "%s", which allows more, takes the button; until then the saved one counts', async (from, to, i, label) => {
    const group = await settings(from)
    pick(group, i)
    await later(5000)
    expect(patch).not.toHaveBeenCalled()
    expect(useUi.getState().settings?.slackScope).toBe(from)
    expect(within(group).getByRole('status').textContent).toContain(`Until you press the button, "${label}" counts.`)
    // Described by it, for whoever comes to the button with Tab.
    expect(document.getElementById(allow(group)!.getAttribute('aria-describedby')!)!.textContent).toMatch(/not saved yet/)
    fireEvent.click(allow(group)!)
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: to }]])
  })

  it.each([
    ['all', 'public', 1],
    ['all', 'off', 2],
    ['public', 'off', 2]
  ] as const)('from "%s" to "%s", which allows less, is saved at once', async (from, to, i) => {
    const group = await settings(from)
    pick(group, i)
    await later(10)
    expect(patch.mock.calls).toEqual([[{ slackScope: to }]])
    expect(chosen(group).indexOf(true)).toBe(i)
    expect(allow(group)).toBeNull()
  })

  it('a choice that was not saved is gone when Settings is left, or when the saved one is chosen again', async () => {
    let group = await settings('off')
    pick(group, 0)
    pick(group, 2)
    expect(allow(group)).toBeNull()
    pick(group, 0)
    act(() => useUi.getState().editSettings({ jql: 'project = SHOP' }))
    fireEvent.click(within(screen.getByRole('region', { name: 'Not saved yet' })).getByRole('button', { name: 'Save' }))
    await later(10)
    expect(patch).toHaveBeenCalled()
    expect(patch.mock.calls.every(([p]) => !('slackScope' in p))).toBe(true)
    act(() => useUi.getState().setView('dashboard'))
    act(() => useUi.getState().setView('settings'))
    group = await screen.findByRole('group', { name: 'What the checks may read of your Slack' })
    expect(chosen(group)).toEqual([false, false, true])
    expect(allow(group)).toBeNull()
    expect(useUi.getState().settings?.slackScope).toBe('off')
  })

  it('an answer that allows less and could not be saved: the checks go on, and it says what stops them', async () => {
    const group = await settings('all', failing)
    pick(group, 2)
    await later(10)
    expect(within(group).getByRole('alert').textContent).toBe('Your answer could not be saved: settings.json could not be read. The checks go on as before until you pause the watcher.')
    expect(chosen(group)).toEqual([true, false, false])
    act(() => useUi.getState().setWatcher({ state: 'off' }))
    pick(group, 1)
    await later(10)
    expect(within(group).getByRole('alert').textContent).toBe('Your answer could not be saved: settings.json could not be read. "All I can see, with private channels and direct messages" still counts.')
  })

  it('one that allows more, or the first one, does not look as if it were in force either', async () => {
    let group = await settings('off', failing)
    pick(group, 0)
    fireEvent.click(allow(group)!)
    await later(10)
    expect(within(group).getByRole('alert').textContent).toBe('Your answer could not be saved: settings.json could not be read. "Do not check Slack" still counts.')
    expect(allow(group)).toBeTruthy()
    cleanup()
    sessionStorage.clear()
    group = await settings(undefined, failing)
    pick(group, 0)
    fireEvent.click(allow(group)!)
    await later(10)
    expect(within(group).getByRole('alert').textContent).toBe('Your answer could not be saved: settings.json could not be read. No check runs.')
    expect(useUi.getState().settings?.slackScope).toBeUndefined()
  })

  // Teams has checks of its own, and they go on without the answer ("without an answer about Slack" in tests/main/teamsCheck.test.ts).
  it('with Teams on, it says of the checks of Slack and Jira alone that none runs', async () => {
    const group = await settings(undefined, failing)
    act(() => useUi.getState().setSettings({ ...useUi.getState().settings!, teamsEnabled: true }))
    expect(group.textContent).toContain('You have not answered yet, so no check of Slack or Jira runs.')
    pick(group, 0)
    expect(within(group).getByRole('status').textContent).toBe('Chosen, but not saved yet. Until you press the button, no check of Slack or Jira runs. The "Save" at the top does not save this.')
    fireEvent.click(allow(group)!)
    await later(10)
    expect(within(group).getByRole('alert').textContent).toBe('Your answer could not be saved: settings.json could not be read. No check of Slack or Jira runs.')
  })

  it('the switch in Settings does not call the status bar one while that leads to the question', async () => {
    await settings()
    expect(screen.getByText('Saved at once. The status bar has the same switch once you have answered below.')).toBeTruthy()
  })
})

describe('when it opens by itself', () => {
  it('not while the window is behind others: it waits until somebody is there', async () => {
    hasFocus = false
    await open()
    await later(10_000)
    expect(question()).toBeNull()
    hasFocus = true
    await later(1100)
    expect(question()).toBeTruthy()
  })

  it('not over the tour, nor before one that is about to start: after it', async () => {
    await open({ tour: true })
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy()
    await later(5000)
    expect(question()).toBeNull()
    fireEvent.click(button('Skip'))
    await later(1100)
    expect(question()).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Skip' })).toBeNull()
  })

  it('nor when the tour is due and waits itself, as in Settings', async () => {
    act(() => useUi.getState().setView('settings'))
    await open({ tour: true })
    await later(5000)
    expect(screen.queryByRole('dialog')).toBeNull()
    act(() => useUi.getState().setView('dashboard'))
    await later(1100)
    expect(question()).toBeNull()
    fireEvent.click(button('Skip'))
    await later(1100)
    expect(question()).toBeTruthy()
  })

  it('nor over the welcome: a new user gets that, a repo, the tour, and then this', async () => {
    await open({ empty: true, tour: true })
    await later(10_000)
    expect(button('Add a repo')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull()
    await act(async () => void useUi.getState().setSettings(await api.settings.patch({ repos: [{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}' }] })))
    await later(5000)
    expect(screen.getByRole('button', { name: 'Skip' })).toBeTruthy()
    expect(question()).toBeNull()
    fireEvent.click(button('Skip'))
    await later(1100)
    expect(question()).toBeTruthy()
  })

  it('nor over the welcome when the tour was seen: it comes with the first repo', async () => {
    await open({ empty: true })
    await later(10_000)
    expect(question()).toBeNull()
    await act(async () => void useUi.getState().setSettings(await api.settings.patch({ repos: [{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}' }] })))
    await later(1100)
    expect(question()).toBeTruthy()
  })

  it('not over a dialog of a ticket, which the frame of the app does not know of', async () => {
    hasFocus = false
    await open()
    act(() => useUi.getState().select('ABC-9'))
    fireEvent.click(await screen.findByRole('button', { name: /^Start/ }))
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    hasFocus = true
    await later(5000)
    expect(question()).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    // A key was pressed, so it waits for a pause.
    await later(4100)
    expect(question()).toBeTruthy()
  })

  it('not over another dialog', async () => {
    hasFocus = false
    await open()
    fireEvent.click(button('New ticket'))
    hasFocus = true
    await later(5000)
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(question()).toBeNull()
    fireEvent.keyDown(document, { key: 'Escape' })
    // A key was pressed, so it waits for a pause.
    await later(4100)
    expect(question()).toBeTruthy()
  })

  it.each<[string, WatcherStatus]>([
    ['the watcher is off', { state: 'off' }],
    ['this launch holds it off', { state: 'off', held: true, message: 'Held off by TD_WATCHER=0' }],
    ['it is answered', { state: 'idle' }]
  ])('not when %s', async (_n, status) => {
    await open({}, (a) => void (a.watcher.status = async () => status))
    await later(5000)
    expect(question()).toBeNull()
  })

  it('it goes when the watcher is turned off meanwhile', async () => {
    await open()
    await act(async () => void (await api.watcher.setEnabled(false)))
    expect(question()).toBeNull()
  })

  it('the preview asks only with ?ask=1', () => {
    expect(previewOptionsFrom('?ask=1')).toEqual({ asks: true, empty: false, tour: false })
    expect(previewOptionsFrom('')).not.toHaveProperty('asks')
  })
})

describe('with "Do not check Slack" and an API token, or no Jira search', () => {
  const nothing: WatcherStatus = { state: 'idle', hasNothing: true, message: 'Nothing to check: you do not want Slack read, and Jira is read with your API token' }

  it('no sentence promises a check, and none can be asked for', async () => {
    await open({ asks: false }, (a) => {
      a.watcher.status = async () => nothing
      a.settings.jira.status = async () => ({ configured: true, site: 'https://team.atlassian.net' })
      a.watcher.runs = async () => []
    })
    await act(async () => useUi.getState().setSettings(await api.settings.patch({ slackScope: 'off' })))
    act(() => {
      useUi.getState().setJira({ configured: true, site: 'https://team.atlassian.net' })
      useUi.getState().setWatcher(nothing)
      useUi.getState().setWatcherRuns([])
      useUi.getState().select('watcher')
    })
    expect(screen.getByText(/^No check runs: you do not want Slack read, and Jira is read with your API token\.$/)).toBeTruthy()
    expect(screen.queryByText(/Each check runs Claude Code|Nothing to check|The first one runs/)).toBeNull()
    expect(screen.getByText('With your settings now none runs.')).toBeTruthy()
    expect((button('Check now') as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Run a check' })).toBeNull()
    const bar = within(screen.getByRole('contentinfo')).getByRole('switch', { name: 'Watcher · nothing to check' })
    expect(bar.title).toBe('Nothing to check: you do not want Slack read, and Jira is read with your API token. Click to turn the watcher off.')
    act(() => useUi.getState().setView('settings'))
    expect((await screen.findByText(/^Claude Code talks to Anthropic, as in the terminal\./)).textContent).toContain('The watcher runs no check, so it reads nothing.')
  })
})

describe('the panel after the answer', () => {
  it('its last check without Slack is the last one that brought the Jira list', async () => {
    await open({ asks: false })
    act(() => useUi.getState().select('watcher'))
    act(() => useUi.getState().setSettings({ ...useUi.getState().settings!, slackScope: 'off' }))
    act(() => useUi.getState().setWatcher({ state: 'idle', lastCheckAt: Date.now() - 86_400_000, lastJiraSyncAt: Date.now() - 4 * 60_000 }))
    await waitFor(() => expect(screen.getAllByText('4 min ago').length).toBeGreaterThan(0))
  })
})
