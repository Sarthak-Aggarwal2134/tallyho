import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { AgentsTab } from '../../src/renderer/src/dashboard/AgentsTab'
import { WatcherPanel } from '../../src/renderer/src/dashboard/WatcherPanel'
import { EmptyState } from '../../src/renderer/src/onboarding/EmptyState'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'
import { WAY } from '../../src/renderer/src/onboarding/way'
import { WorktreesView } from '../../src/renderer/src/worktrees/WorktreesView'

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

const REPO = '/work/app'

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
})

async function renderEmptyApp(over: Partial<TdApi['system']> = {}): Promise<TdApi> {
  const base = createPreviewApi({ inboxDelayMs: 0, empty: true })
  const api = { ...base, system: { ...base.system, ...over } } as TdApi
  setApi(api)
  await act(async () => void render(<App />))
  return api
}

describe('first run', () => {
  it('first run shows when no repos and no tickets, hides after a repo is added', async () => {
    const api = await renderEmptyApp()
    await screen.findByRole('heading', { name: 'Welcome to Tallyho' })
    const firstRun = within(screen.getByRole('heading', { name: 'Welcome to Tallyho' }).closest('section') as HTMLElement)
    expect(firstRun.getByRole('button', { name: 'New ticket' })).toBeTruthy()
    // Jira comes with the first ticket, and the list says that it is empty: neither stands here a second time.
    expect(firstRun.queryByRole('button', { name: 'Connect Jira' })).toBeNull()
    expect(screen.getAllByText('No tickets yet.')).toHaveLength(1)
    const pick = vi.spyOn(api.settings, 'pickRepo').mockResolvedValue(REPO)
    const patch = vi.spyOn(api.settings, 'patch')
    fireEvent.click(firstRun.getByRole('button', { name: 'Add a repo' }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: 'Welcome to Tallyho' })).toBeNull())
    expect(pick).toHaveBeenCalled()
    expect(patch.mock.calls[0]?.[0].repos?.map((r) => r.path)).toEqual([REPO])
  })

  it('is a page of its own: what the app does, the three things that come next, and the picture of the first step', async () => {
    await renderEmptyApp()
    const page = (await screen.findByRole('heading', { name: 'Welcome to Tallyho' })).closest('.first-run') as HTMLElement
    expect(page.textContent).toContain('Your work from Slack and Jira in one list, each piece with a Claude Code of its own.')
    expect(within(page).getAllByRole('listitem').slice(0, 3).map((li) => li.textContent)).toEqual(['Add the repo that you work in.', 'Take a short tour.', 'Make your first ticket.'])
    // Decorative: the words beside it say the same.
    expect(page.querySelector('img')?.getAttribute('src')).toBe(WAY[0]?.pictures?.dark)
    expect(page.querySelector('img')?.getAttribute('alt')).toBe('')
    await act(async () => document.documentElement.style.setProperty('color-scheme', 'light'))
    expect(page.querySelector('img')?.getAttribute('src')).toBe(WAY[0]?.pictures?.light)
    document.documentElement.style.removeProperty('color-scheme')
  })

  it('the first ticket has the same form, with the picture of Start', async () => {
    const api = await renderEmptyApp()
    await screen.findByRole('heading', { name: 'Welcome to Tallyho' })
    vi.spyOn(api.settings, 'pickRepo').mockResolvedValue(REPO)
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Add a repo' }))
    const page = (await within(screen.getByRole('main')).findByRole('heading', { name: 'Your first ticket' })).closest('.first-run') as HTMLElement
    expect(within(page).getAllByRole('listitem')).toHaveLength(3)
    expect(page.querySelector('img')?.getAttribute('src')).toBe(WAY[2]?.pictures?.dark)
  })

  it('after the first repo it says how the first ticket comes, and still leads to Jira', async () => {
    const api = await renderEmptyApp()
    await screen.findByRole('heading', { name: 'Welcome to Tallyho' })
    vi.spyOn(api.settings, 'pickRepo').mockResolvedValue(REPO)
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Add a repo' }))
    const main = within(screen.getByRole('main'))
    expect(await main.findByRole('heading', { name: 'Your first ticket' })).toBeTruthy()
    // Beside "No tickets yet." in the list there is none to pick.
    expect(main.queryByText('Pick a ticket')).toBeNull()
    expect(main.getByRole('button', { name: 'New ticket' }).className).toContain('btn-primary')
    fireEvent.click(main.getByRole('button', { name: 'Connect Jira' }))
    expect(useUi.getState().view).toBe('settings')
    // With a token it is connected.
    act(() => {
      useUi.getState().setView('dashboard')
      useUi.getState().setJira({ configured: true, site: 'https://example.atlassian.net', email: 'robin@example.com' })
    })
    expect(within(screen.getByRole('main')).getByRole('heading', { name: 'Your first ticket' })).toBeTruthy()
    expect(within(screen.getByRole('main')).queryByRole('button', { name: 'Connect Jira' })).toBeNull()
  })

  it.each([
    ['all', false, 'What waits for you in Slack and Jira comes in by itself.'],
    ['off', false, 'Your tickets from Jira come in by themselves, with the checks.'],
    ['public', true, 'Your tickets from Jira and what waits for you in Slack come in by themselves.'],
    [undefined, false, 'What waits for you in Slack and Jira comes in by itself, once the app may look there.']
  ] as const)('says what comes in by itself, with Slack answered as %s and a token: %s', async (slackScope, configured, words) => {
    const api = await renderEmptyApp()
    await screen.findByRole('heading', { name: 'Welcome to Tallyho' })
    vi.spyOn(api.settings, 'pickRepo').mockResolvedValue(REPO)
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Add a repo' }))
    await within(screen.getByRole('main')).findByRole('heading', { name: 'Your first ticket' })
    act(() => {
      useUi.setState((s) => ({ settings: { ...s.settings!, slackScope } }))
      if (configured) useUi.getState().setJira({ configured: true, site: 'https://example.atlassian.net', email: 'robin@example.com' })
    })
    expect(within(screen.getByRole('main')).getByText(words)).toBeTruthy()
  })

  describe('before the list of tickets was read', () => {
    const openWith = async (list: () => Promise<Ticket[]>): Promise<ReturnType<typeof within>> => {
      const api = createPreviewApi({ inboxDelayMs: 0 })
      setApi({ ...api, tickets: { ...api.tickets, list } })
      await act(async () => void render(<App />))
      return within(screen.getByRole('main'))
    }
    const heading = (main: ReturnType<typeof within>): string | undefined => main.queryByRole('heading')?.textContent ?? undefined

    it.each<[string, Ticket[], string]>([
      ['none', [], 'Your first ticket'],
      ['one', [{ id: 'A', source: 'manual', key: 'TD-1', title: 'Fix it', createdAt: 1, updatedAt: 1, done: false }], 'Pick a ticket']
    ])('the page says nothing of a first ticket, nor of one to pick; then there is %s', async (_n, tickets, words) => {
      let answer: (tickets: Ticket[]) => void = () => undefined
      const main = await openWith(() => new Promise((resolve) => (answer = resolve)))
      expect(useUi.getState().settings).not.toBeNull()
      expect(heading(main)).toBeUndefined()
      await act(async () => answer(tickets))
      expect(heading(main)).toBe(words)
    })

    it('nor when it could not be read, which a note says', async () => {
      const main = await openWith(() => Promise.reject(new Error('The tickets could not be read')))
      expect(heading(main)).toBeUndefined()
      expect(document.querySelector('.toast')?.textContent).toContain('The tickets could not be read')
    })
  })

  it('first run is not shown once a ticket exists', async () => {
    setApi(createPreviewApi({ inboxDelayMs: 0 }))
    await act(async () => void render(<App />))
    await screen.findAllByText('TD-1')
    expect(screen.queryByRole('heading', { name: 'Welcome to Tallyho' })).toBeNull()
  })

  it('there is no terminal, whatever the layout is, and no question about meetings before there is a ticket', async () => {
    const api = await renderEmptyApp()
    await screen.findByRole('heading', { name: 'Welcome to Tallyho' })
    const terminal = (): HTMLElement => document.querySelector<HTMLElement>('section.drawer')!
    expect(terminal().hidden).toBe(true)
    await act(async () => void (await api.tickets.create({ title: 'Renew the certificate' }).then((t) => useUi.getState().upsertTicket(t))))
    expect(terminal().hidden).toBe(false)
  })

  it('without a repo a ticket by hand leads on to the page of that ticket, with Start', async () => {
    const api = await renderEmptyApp()
    fireEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'New ticket' }))
    expect(await screen.findByRole('dialog', { name: 'New ticket' })).toBeTruthy()
    await act(async () => {
      const t = await api.tickets.create({ title: 'Renew the certificate' })
      useUi.getState().upsertTicket(t)
      useUi.getState().select(t.id)
    })
    expect(within(screen.getByRole('main', { hidden: true })).getByRole('button', { name: 'Start', hidden: true })).toBeTruthy()
  })

  it('first run says whether git and Claude Code are there (more in setupCheck.test.tsx)', async () => {
    await renderEmptyApp()
    expect(await within(screen.getByRole('main')).findByText(/^Git and Claude Code [\d.]+ are ready\.$/)).toBeTruthy()
  })
})

describe('first run errors', () => {
  it('Add a repo shows an error when saving fails', async () => {
    const api = await renderEmptyApp()
    await screen.findByRole('heading', { name: 'Welcome to Tallyho' })
    vi.spyOn(api.settings, 'pickRepo').mockResolvedValue(REPO)
    vi.spyOn(api.settings, 'patch').mockRejectedValue(new Error('disk is full'))
    const firstRun = within(screen.getByRole('heading', { name: 'Welcome to Tallyho' }).closest('.first-run') as HTMLElement)
    fireEvent.click(firstRun.getByRole('button', { name: 'Add a repo' }))
    expect((await firstRun.findByRole('alert')).textContent).toContain('disk is full')
    expect(screen.getByRole('heading', { name: 'Welcome to Tallyho' })).toBeTruthy()
  })
})

describe('empty states', () => {
  it('EmptyState renders eyebrow, title, body and one action', () => {
    const onClick = vi.fn()
    render(<EmptyState eyebrow="01 ——— EMPTY" title="T" body="B" action={{ label: 'Do it', onClick }} />)
    expect(screen.getByText('EMPTY')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Do it' }))
    expect(onClick).toHaveBeenCalledTimes(1)
  })

  it('each empty list renders its one action', async () => {
    // Worktrees: no repos -> Add a repo; a repo with only main -> go to tickets.
    const api = createPreviewApi({ inboxDelayMs: 0, empty: true })
    setApi(api)
    const w = render(<WorktreesView />)
    expect(await screen.findByText('Add a repository in Settings first.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add a repo' })).toBeTruthy()
    w.unmount()

    const read = vi.fn().mockResolvedValue({ ...defaultSettings, repos: [{ path: REPO, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    const list = vi.fn().mockResolvedValue([
      { path: REPO, branch: 'main', head: 'a', isMain: true, locked: false, prunable: false, health: { dirty: false, unpushed: 0, hasUpstream: true } }
    ])
    setApi({ settings: { read }, worktrees: { list, leftBehind: async () => [] } } as unknown as TdApi)
    const w2 = render(<WorktreesView />)
    expect(await screen.findByText('No ticket worktrees yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Go to tickets' }))
    expect(useUi.getState().view).toBe('dashboard')
    w2.unmount()

    // Agents: no helpers -> open the terminal.
    setApi({ system: { openFile: vi.fn() } } as unknown as TdApi)
    useUi.setState({ terminalCollapsed: true, events: {}, status: {}, tickets: {}, running: null })
    const a = render(<AgentsTab ticketId="t" />)
    expect(screen.getByText('No helpers yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Open the terminal' }))
    expect(useUi.getState().terminalCollapsed).toBe(false)
    a.unmount()

    // Watcher: no runs -> run a check.
    const checkNow = vi.fn()
    setApi({ watcher: { checkNow, setEnabled: vi.fn() } } as unknown as TdApi)
    useUi.getState().setWatcher({ state: 'idle' })
    useUi.getState().setWatcherRuns([])
    render(<WatcherPanel />)
    expect(screen.getByText('No checks yet.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Run a check' }))
    expect(checkNow).toHaveBeenCalled()
  })
})
