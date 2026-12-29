import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { StartOptions, TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { ownWindow } from '../../src/renderer/src/popout/ownWindow'
import { useUi } from '../../src/renderer/src/store'
import { StartDialog } from '../../src/renderer/src/tickets/StartDialog'
import { asks, dayOf, directTicket, mine, MINUTE, oldSlackTicket, SENT, slackTicket, withThreads } from '../shared/slackTickets'
import { fakeSettings, patchesOf } from './settingsFake'

const ticket: Ticket = { id: 'a', source: 'manual', key: 'TD-1', title: 'Fix the login bug', createdAt: 1, updatedAt: 1, done: false }

function fake(start = vi.fn()) {
  const api = {
    settings: {
      read: vi.fn().mockResolvedValue({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] }),
      pickRepo: vi.fn().mockResolvedValue(null)
    },
    tickets: { start },
    branches: { forms: vi.fn().mockResolvedValue({}), onChanged: vi.fn(() => () => undefined) }
  }
  setApi(api as unknown as TdApi)
  return api
}

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('StartDialog', () => {
  it('prefills the branch, shows the trust note and starts with the chosen options', async () => {
    const start = vi.fn().mockResolvedValue({ ...ticket, sessionId: 's' })
    fake(start)
    render(<StartDialog ticket={ticket} onClose={() => undefined} />)
    expect(screen.getByText('Claude Code may ask whether to trust this folder. Answer it in the terminal.')).toBeTruthy()
    expect((screen.getByLabelText('Branch name') as HTMLInputElement).value).toBe('td-1-fix-the-login-bug')
    await waitFor(() => expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('/r'))
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(start).toHaveBeenCalledWith('a', { mode: 'new-branch', repoPath: '/r', branch: 'td-1-fix-the-login-bug' }))
  })

  it('requires a branch for an existing branch; it closes at once, and a start that fails is kept with its choices', async () => {
    fake(vi.fn().mockRejectedValue(new Error('Repository not allowed')))
    const onClose = vi.fn()
    render(<StartDialog ticket={ticket} onClose={onClose} />)
    await waitFor(() => expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('/r'))
    fireEvent.click(screen.getByLabelText(/Existing branch or PR/))
    const start = screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement
    expect(start.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText(/Branch name or PR branch/), { target: { value: 'feature/x' } })
    expect(start.disabled).toBe(false)
    fireEvent.click(start)
    expect(onClose).toHaveBeenCalledOnce()
    await waitFor(() =>
      expect(useUi.getState().startProblem['a']).toEqual({ message: 'Repository not allowed', options: { mode: 'existing-branch', repoPath: '/r', branch: 'feature/x' } })
    )
  })

  it('disables Start until a repository is chosen', async () => {
    const api = fake()
    api.settings.read.mockResolvedValue({ ...defaultSettings, repos: [] })
    render(<StartDialog ticket={ticket} onClose={() => undefined} />)
    await waitFor(() => expect(api.settings.read).toHaveBeenCalled())
    expect((screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('without a Claude Code that can be used', () => {
  it('nothing starts, and its words lead to the check in Settings; from a window of its own to the app', () => {
    const openPage = vi.fn()
    setApi({ ...fake(), popouts: { openPage } } as unknown as TdApi)
    useUi.setState({ claudeProblem: 'Claude Code is not installed' })
    const onClose = vi.fn()
    render(<StartDialog ticket={ticket} onClose={onClose} />)
    expect((screen.getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByRole('alert').textContent).toContain('Claude Code is not installed.')
    fireEvent.click(screen.getByRole('button', { name: 'See what is missing' }))
    expect([onClose.mock.calls.length, useUi.getState().view]).toEqual([1, 'settings'])

    useUi.setState({ view: 'dashboard' })
    ownWindow.setState({ face: 'ticket' })
    fireEvent.click(screen.getByRole('button', { name: 'See what is missing' }))
    ownWindow.setState({ face: 'app' })
    expect([openPage.mock.calls, useUi.getState().view]).toEqual([[['settings']], 'dashboard'])
  })
})

describe('a start with a plan', () => {
  const box = (): HTMLInputElement | null => screen.queryByRole('checkbox', { name: /Start with a plan/ })
  const open = async (t: Ticket, options?: StartOptions): Promise<ReturnType<typeof vi.fn>> => {
    const start = vi.fn().mockResolvedValue({ ...t, sessionId: 's' })
    fake(start)
    render(<StartDialog ticket={t} options={options} onClose={() => undefined} />)
    await waitFor(() => expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('/r'))
    return start
  }
  const asked = async (start: ReturnType<typeof vi.fn>): Promise<unknown> => {
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(start).toHaveBeenCalled())
    return (start.mock.calls[0]?.[1] as StartOptions).plan
  }

  it('can be chosen for any ticket, and is off until then', async () => {
    const start = await open(ticket)
    expect(box()?.checked).toBe(false)
    fireEvent.click(box()!)
    expect(await asked(start)).toBe(true)
  })

  it('is kept when a start that failed is tried again', async () => {
    const start = await open(ticket, { mode: 'new-branch', repoPath: '/r', plan: true })
    expect(await asked(start)).toBe(true)
  })

  it('without a copy of the repo there is nothing to choose, as that is in plan mode anyway', async () => {
    const start = await open(ticket, { mode: 'new-branch', repoPath: '/r', plan: true })
    fireEvent.click(screen.getByLabelText(/No repo copy/))
    expect(box()).toBeNull()
    expect(await asked(start)).toBeUndefined()
  })

  it('a ticket that always starts so says that', async () => {
    await open({ ...ticket, permissionMode: 'plan' })
    expect([box()?.checked, box()?.disabled]).toEqual([true, true])
    expect(screen.getByText(/A ticket from a message always starts this way/)).toBeTruthy()
  })
})

describe('StartDialog: terminal shows at once (P20)', () => {
  it('shows the terminal on submit, before the start call returns', async () => {
    fake(vi.fn().mockReturnValue(new Promise(() => undefined)))
    useUi.getState().setTerminalCollapsed(true)
    render(<StartDialog ticket={ticket} onClose={() => undefined} />)
    await waitFor(() => expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('/r'))
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    await waitFor(() => expect(useUi.getState().terminalCollapsed).toBe(false))
    expect(useUi.getState().selectedId).toBe('a')
  })
})

describe('StartDialog: no repo copy (I8)', () => {
  it('says that no repo copy runs in the main checkout in plan mode', async () => {
    fake()
    render(<StartDialog ticket={ticket} onClose={() => undefined} />)
    expect(screen.getByText('Run Claude in your main folder, with no worktree. It runs in plan mode: it proposes changes and asks before making them.')).toBeTruthy()
  })
})

describe('StartDialog: Jira project keys pick the repo (M17)', () => {
  const repos = [
    { path: '/first', jiraProjectKeys: ['ABC'], branchTemplate: '{key}-{title}' },
    { path: '/payments', jiraProjectKeys: ['PAY', 'shop'], branchTemplate: '{key}-{title}' }
  ]
  const jiraTicket: Ticket = { ...ticket, id: 'j', source: 'jira', key: 'SHOP-123' }

  it('pre-selects the repo whose project keys hold the key prefix, ignoring case', async () => {
    const api = fake()
    api.settings.read.mockResolvedValue({ ...defaultSettings, repos })
    render(<StartDialog ticket={jiraTicket} onClose={() => undefined} />)
    await waitFor(() => expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('/payments'))
  })

  it('falls back to the first repo when no keys match, and never overrides the ticket repo', async () => {
    const api = fake()
    api.settings.read.mockResolvedValue({ ...defaultSettings, repos })
    render(<StartDialog ticket={{ ...jiraTicket, key: 'ZZZ-1' }} onClose={() => undefined} />)
    await waitFor(() => expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('/first'))
    cleanup()
    render(<StartDialog ticket={{ ...jiraTicket, repoPath: '/first' }} onClose={() => undefined} />)
    await waitFor(() => expect(api.settings.read).toHaveBeenCalledTimes(2))
    expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('/first')
  })
})

describe('StartDialog: what it opens on', () => {
  const adopted: Ticket = { ...ticket, repoPath: '/r', worktreePath: '/work/spike', branch: 'spike', startMode: 'existing-branch' }
  const started = async (el: Parameters<typeof render>[0]): Promise<unknown> => {
    const start = vi.fn().mockReturnValue(new Promise(() => undefined))
    fake(start)
    await act(async () => void render(el))
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    return start.mock.calls[0]?.[1]
  }

  it('an adopted worktree: Existing branch, with its branch', async () => {
    expect(await started(<StartDialog ticket={adopted} onClose={() => undefined} />)).toEqual({ mode: 'existing-branch', branch: 'spike', repoPath: '/r' })
  })

  it('New branch still proposes a name of its own for an adopted ticket', async () => {
    fake()
    await act(async () => void render(<StartDialog ticket={adopted} onClose={() => undefined} />))
    fireEvent.click(screen.getByLabelText(/New branch/))
    expect((screen.getByLabelText('Branch name') as HTMLInputElement).value).toBe('td-1-fix-the-login-bug')
  })

  it('a ticket that worked without a repo copy: the same again, never its main branch', async () => {
    const plan: Ticket = { ...ticket, repoPath: '/r', worktreePath: '/r', branch: 'main', startMode: 'no-copy' }
    expect(await started(<StartDialog ticket={plan} onClose={() => undefined} />)).toEqual({ mode: 'no-copy', repoPath: '/r' })
  })

  it('the choices of a start that failed, whatever the ticket says', async () => {
    const options = { mode: 'new-branch' as const, branch: 'my-own-name', repoPath: '/elsewhere' }
    expect(await started(<StartDialog ticket={adopted} options={options} onClose={() => undefined} />)).toEqual(options)
  })
})

describe('StartDialog: the repository', () => {
  const select = (): HTMLSelectElement => screen.getByLabelText('Repository') as HTMLSelectElement
  const shown = (): string | undefined => select().options[select().selectedIndex]?.text

  it("the ticket's own repo is in the list, also when Settings does not have it: it starts in the repo it shows", async () => {
    const start = vi.fn().mockReturnValue(new Promise(() => undefined))
    fake(start)
    await act(async () => void render(<StartDialog ticket={{ ...ticket, repoPath: '/work/old-app' }} onClose={() => undefined} />))
    expect(shown()).toBe('/work/old-app')
    expect([...select().options].map((o) => o.text)).toEqual(['/r', '/work/old-app', 'Add repo…'])
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(start.mock.calls[0]?.[1]).toMatchObject({ repoPath: '/work/old-app' })
  })

  it('one that differs only by a trailing slash is not listed twice', async () => {
    fake()
    await act(async () => void render(<StartDialog ticket={{ ...ticket, repoPath: '/r/' }} onClose={() => undefined} />))
    expect([...select().options].map((o) => o.text)).toEqual(['/r', 'Add repo…'])
    expect(shown()).toBe('/r')
  })

  describe('a saved folder in which nothing can start', () => {
    const DESK = '/Users/me/Desktop'
    const why = `${DESK} is not a git repository. Pick the folder of one repository.`
    const withDesk = (problems: () => Promise<Record<string, string>>) => {
      const api = fake()
      const row = (path: string) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}' })
      api.settings.read.mockResolvedValue({ ...defaultSettings, repos: [row(DESK), row('/work/app')] })
      Object.assign(api.settings, { repoProblems: vi.fn(problems) })
      return api
    }
    const start = (): HTMLButtonElement => screen.getByRole('button', { name: 'Start' })

    it('is not the first choice and cannot be chosen', async () => {
      withDesk(async () => ({ [DESK]: why }))
      await act(async () => void render(<StartDialog ticket={ticket} onClose={() => undefined} />))
      expect(shown()).toBe('/work/app')
      expect([...select().options].map((o) => [o.text, o.disabled])).toEqual([[`${DESK} (cannot be used)`, true], ['/work/app', false], ['Add repo…', false]])
      expect(start().disabled).toBe(false)
    })

    it('a start that failed there is tried again in the one that works', async () => {
      withDesk(async () => ({ [DESK]: why }))
      await act(async () => void render(<StartDialog ticket={ticket} options={{ mode: 'new-branch', repoPath: DESK }} onClose={() => undefined} />))
      expect(shown()).toBe('/work/app')
    })

    it("the ticket's own repo is never changed for another one: it says why it cannot start", async () => {
      withDesk(async () => ({ [DESK]: why }))
      await act(async () => void render(<StartDialog ticket={{ ...ticket, repoPath: DESK }} onClose={() => undefined} />))
      expect(select().value).toBe(DESK)
      expect(screen.getByRole('alert').textContent).toBe(why)
      expect(start().disabled).toBe(true)
      fireEvent.change(select(), { target: { value: '/work/app' } })
      expect(screen.queryByRole('alert')).toBeNull()
      expect(start().disabled).toBe(false)
    })

    it('when that cannot be found out, all can be chosen as before', async () => {
      withDesk(async () => Promise.reject(new Error('no')))
      await act(async () => void render(<StartDialog ticket={ticket} onClose={() => undefined} />))
      expect(shown()).toBe(DESK)
      expect(start().disabled).toBe(false)
    })
  })

  /** Settings without repos, a folder dialog that gives `picked`, and main's save. */
  function withPicker(picked: string | null) {
    const settings = fakeSettings()
    const start = vi.fn().mockReturnValue(new Promise(() => undefined))
    setApi({ settings: { ...settings, pickRepo: vi.fn(async () => picked) }, tickets: { start } } as unknown as TdApi)
    return { settings, start }
  }
  const addRepo = (): Promise<void> => act(async () => void fireEvent.change(select(), { target: { value: '__add__' } }))

  it('"Add repo…" adds it to Settings and starts there, under the path main saved', async () => {
    const { settings, start } = withPicker('/link/app')
    // Main makes the path real.
    settings.patch.mockImplementationOnce(async () => ({ ...defaultSettings, repos: [{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] }))
    await act(async () => void render(<StartDialog ticket={ticket} onClose={() => undefined} />))
    await addRepo()
    expect(patchesOf(settings).flatMap((p) => p.repos ?? []).map((r) => r.path)).toEqual(['/link/app'])
    expect(shown()).toBe('/work/app')
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(start.mock.calls[0]?.[1]).toMatchObject({ repoPath: '/work/app' })
  })

  it('"Add repo…" with a repo that settings.json names by a link starts in that one, not in the last of the list', async () => {
    const { settings } = withPicker('/work/a')
    const row = (path: string) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}' })
    settings.set({ ...defaultSettings, repos: [row('/link/a'), row('/work/b')] })
    // Main makes the paths real, and one folder is one repo.
    settings.patch.mockImplementationOnce(async () => ({ ...defaultSettings, repos: [row('/work/a'), row('/work/b')] }))
    await act(async () => void render(<StartDialog ticket={ticket} onClose={() => undefined} />))
    await addRepo()
    expect(shown()).toBe('/work/a')
  })

  it('"Add repo…" with a repo Settings already has picks that one, and saves nothing', async () => {
    const { settings } = withPicker('/work/b')
    settings.set({ ...defaultSettings, repos: ['/work/a', '/work/b'].map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}' })) })
    await act(async () => void render(<StartDialog ticket={ticket} onClose={() => undefined} />))
    expect(shown()).toBe('/work/a')
    await addRepo()
    expect(shown()).toBe('/work/b')
    expect(settings.patch).not.toHaveBeenCalled()
  })

  it('a repo that cannot be saved is not chosen, and the dialog says why; a cancelled pick changes nothing', async () => {
    const { settings } = withPicker('/work/app')
    settings.patch.mockRejectedValue(new Error('The disk is full'))
    await act(async () => void render(<StartDialog ticket={{ ...ticket, repoPath: '/r' }} onClose={() => undefined} />))
    await addRepo()
    expect(screen.getByRole('alert').textContent).toBe('The disk is full')
    expect(shown()).toBe('/r')
    cleanup()
    withPicker(null)
    await act(async () => void render(<StartDialog ticket={{ ...ticket, repoPath: '/r' }} onClose={() => undefined} />))
    await addRepo()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(shown()).toBe('/r')
  })
})

describe('StartDialog: a ticket that already had a conversation', () => {
  const NOTE = "This starts a new conversation. The old one stays in Claude Code's history."

  it('is told that a new one begins', async () => {
    fake()
    await act(async () => void render(<StartDialog ticket={{ ...ticket, sessionId: 's' }} onClose={() => undefined} />))
    expect(screen.getByText(NOTE)).toBeTruthy()
  })

  it('a first Start is not', async () => {
    fake()
    await act(async () => void render(<StartDialog ticket={ticket} onClose={() => undefined} />))
    expect(screen.queryByText(NOTE)).toBeNull()
  })
})

describe('StartDialog: a Slack ticket', () => {
  const branch = (): HTMLInputElement => screen.getByLabelText('Branch name') as HTMLInputElement
  const open = async (t: Ticket): Promise<ReturnType<typeof vi.fn>> => {
    const start = vi.fn().mockReturnValue(new Promise(() => undefined))
    fake(start)
    await act(async () => void render(<StartDialog ticket={t} onClose={() => undefined} />))
    return start
  }

  const NAME = `slack-1-${dayOf(SENT)}`
  const HINT = 'The suggested name holds nothing of the message: others can see a pushed branch.'

  it('shows who wrote and the message, in at most two lines, and names the branch after the ticket and its day, and says why', async () => {
    await open(slackTicket([asks('Jane Doe', '> the refunds\n> fail')]))
    const shown = screen.getByText('Jane Doe: the refunds fail')
    expect(shown.classList.contains('two-lines')).toBe(true)
    expect(shown.getAttribute('title')).toBe('Jane Doe: the refunds fail')
    expect(branch().value).toBe(NAME)
    expect(screen.getByText(HINT).id).toBe(branch().getAttribute('aria-describedby'))
  })

  it('a direct message is not in the name either, whatever the template says', async () => {
    const dm = directTicket([asks('Kim Lowe', 'between us, the ACME contract ends in March')])
    for (const [branchTemplate, name] of [['{key}-{title}', NAME], ['feat/{title}', `feat-${NAME}`], ['{title}/{key}', `${dayOf(SENT)}-slack-1`]] as const) {
      const start = vi.fn().mockReturnValue(new Promise(() => undefined))
      fake(start).settings.read.mockResolvedValue({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate }] })
      await act(async () => void render(<StartDialog ticket={dm} onClose={() => undefined} />))
      expect(branch().value).toBe(name)
      fireEvent.click(screen.getByRole('button', { name: 'Start' }))
      expect(start.mock.calls[0]?.[1]).toEqual({ mode: 'new-branch', repoPath: '/r', branch: name })
      cleanup()
    }
  })

  it('has the same name again after a new message on another day', async () => {
    const later = SENT + 3 * 24 * 60 * MINUTE
    await open(slackTicket([asks('Jane Doe', 'the refunds fail'), asks('Jane Doe', 'and now the invoices', later)], {}, { title: 'Jane Doe: and now the invoices', sourceTime: { at: later, kind: 'sent' }, updatedAt: later }))
    expect(screen.getByText('Jane Doe: and now the invoices')).toBeTruthy()
    expect(branch().value).toBe(NAME)
  })

  it('what I type is taken as it is', async () => {
    const start = await open(slackTicket([asks('Jane Doe', 'the refunds fail')]))
    fireEvent.change(branch(), { target: { value: 'fix/Refunds' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(start.mock.calls[0]?.[1]).toMatchObject({ mode: 'new-branch', branch: 'fix/Refunds' })
  })

  describe('that has a branch', () => {
    const OLD = 'slack-1-the-refunds-fail'
    const OLD_HINT = 'This name may hold words of the message: others can see a pushed branch.'
    const works = (over: Partial<Ticket> = {}): Ticket =>
      slackTicket([asks('Jane Doe', 'the refunds fail')], {}, { repoPath: '/r', worktreePath: '/r/.claude/worktrees/SLACK-1', branch: OLD, startMode: 'new-branch', sessionId: 's', ...over })
    /** What main says of the ticket's worktree: real paths, so /r may be a link. */
    const row = (over: object = {}) => ({ path: '/real/r/.claude/worktrees/SLACK-1', branch: OLD, ticketId: 'slack-1', ownFolder: true, health: { dirty: false, unpushed: 0, hasUpstream: true }, ...over })
    const ELSEWHERE = { ownFolder: undefined }
    const shows = async (t: Ticket, list: () => Promise<unknown[]>): Promise<ReturnType<typeof vi.fn>> => {
      const api = fake()
      const asked = vi.fn((repo: string) => (repo === '/r' ? list() : Promise.resolve([])))
      Object.assign(api, { worktrees: { list: asked } })
      api.settings.read.mockResolvedValue({ ...defaultSettings, repos: ['/r', '/other'].map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}' })) })
      await act(async () => void render(<StartDialog ticket={t} onClose={() => undefined} />))
      return asked
    }
    const existing = (): HTMLInputElement => screen.getByLabelText(/Branch name or PR branch/) as HTMLInputElement
    const hints = (): string[] => [HINT, OLD_HINT].filter((x) => screen.queryByText(x) !== null)

    it('keeps it while its folder is there, in either mode, and says that the name may hold the message; it goes to no other repo', async () => {
      await shows(works({ worktreePath: '/link/r/.claude/worktrees/SLACK-1' }), async () => [row()])
      expect([existing().value, ...hints()]).toEqual([OLD, OLD_HINT])
      expect(screen.getByText(OLD_HINT).id).toBe(existing().getAttribute('aria-describedby'))
      fireEvent.click(screen.getByLabelText(/New branch/))
      expect([branch().value, ...hints()]).toEqual([OLD, OLD_HINT])
      // Nothing is said of a name that is typed.
      fireEvent.change(branch(), { target: { value: 'refunds' } })
      expect(hints()).toEqual([])
      fireEvent.change(branch(), { target: { value: '' } })
      expect(hints()).toEqual([OLD_HINT])
      cleanup()
      await shows(works(), async () => [row()])
      fireEvent.click(screen.getByLabelText(/New branch/))
      await act(async () => void fireEvent.change(screen.getByLabelText('Repository'), { target: { value: '/other' } }))
      expect([branch().value, ...hints()]).toEqual([NAME, HINT])
    })

    it.each([
      ['git still lists it', [row({ health: { dirty: false, unpushed: null, hasUpstream: false, missing: true } })]],
      ['git does not', []]
    ])('gets the new name once its folder is gone: %s', async (_, rows) => {
      await shows(works(), async () => rows)
      expect([existing().value, ...hints()]).toEqual([OLD, OLD_HINT])
      fireEvent.click(screen.getByLabelText(/New branch/))
      expect([branch().value, ...hints()]).toEqual([NAME, HINT])
    })

    it.each([
      ['the repo', '/real/r/.claude/worktrees/SLACK-1'],
      ['its .claude/worktrees', '/disk/SLACK-1']
    ])('keeps it also when %s is a link: main says which folder is its own', async (_, path) => {
      await shows(works({ worktreePath: path }), async () => [row({ path })])
      fireEvent.click(screen.getByLabelText(/New branch/))
      expect([branch().value, ...hints()]).toEqual([OLD, OLD_HINT])
      cleanup()
      // One that was adopted may have a path that ends the same.
      await shows(works({ worktreePath: path }), async () => [row({ path, ...ELSEWHERE })])
      fireEvent.click(screen.getByLabelText(/New branch/))
      expect([branch().value, ...hints()]).toEqual([NAME, HINT])
    })

    it.each(['/r/.claude/worktrees/SLACK-1', '/real/r/.claude/worktrees/SLACK-1', '/disk/SLACK-1'])('says so too while main has not answered, or cannot: %s', async (worktreePath) => {
      for (const list of [() => new Promise<never>(() => undefined), () => Promise.reject(new Error('Repository not allowed'))]) {
        await shows(works({ worktreePath }), list)
        fireEvent.click(screen.getByLabelText(/New branch/))
        expect([branch().value, ...hints()]).toEqual([OLD, OLD_HINT])
        expect(screen.queryByRole('alert')).toBeNull()
        cleanup()
      }
    })

    it('one that works in a worktree elsewhere, or in the main checkout, gets a new name for a new branch', async () => {
      await shows(works({ worktreePath: '/work/spike', branch: 'spike', startMode: 'existing-branch' }), async () => [row({ path: '/work/spike', branch: 'spike', ...ELSEWHERE })])
      expect(existing().value).toBe('spike')
      fireEvent.click(screen.getByLabelText(/New branch/))
      expect([branch().value, ...hints()]).toEqual([NAME, HINT])
      cleanup()
      await shows(works({ worktreePath: '/r', branch: 'main', startMode: 'no-copy' }), async () => [row({ path: '/r', branch: 'main', ...ELSEWHERE })])
      expect(hints()).toEqual([])
      fireEvent.click(screen.getByLabelText(/New branch/))
      expect([branch().value, ...hints()]).toEqual([NAME, HINT])
    })

    it('a name that the app would give today holds nothing of it', async () => {
      await shows(works({ branch: NAME }), async () => [row({ branch: NAME })])
      expect([existing().value, ...hints()]).toEqual([NAME])
      fireEvent.click(screen.getByLabelText(/New branch/))
      expect([branch().value, ...hints()]).toEqual([NAME, HINT])
    })

    it('main is not asked for a ticket from Jira, whose branch has its title', async () => {
      const asked = await shows({ ...works(), source: 'jira', key: 'ABC-1', worktreePath: '/r/.claude/worktrees/ABC-1', branch: 'mine' }, async () => [])
      expect([existing().value, ...hints()]).toEqual(['mine'])
      expect(asked).not.toHaveBeenCalled()
    })
  })

  it('a ticket from before: "@you in" is neither in the window nor in the branch', async () => {
    await open(oldSlackTicket())
    expect(screen.getByText('can you check why the refunds fail? It began after the last release.')).toBeTruthy()
    expect(branch().value).toBe(`slack-7-${dayOf(oldSlackTicket().createdAt)}`)
    expect(document.body.innerHTML).not.toMatch(/you[ -]in/)
  })

  it('a field that was emptied starts with the suggestion', async () => {
    const start = await open(oldSlackTicket())
    fireEvent.change(branch(), { target: { value: ' ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(start.mock.calls[0]?.[1]).toMatchObject({ mode: 'new-branch', branch: `slack-7-${dayOf(oldSlackTicket().createdAt)}` })
  })

  it('after my own answer it still shows what was asked', async () => {
    await open(slackTicket([asks('Jane Doe', 'You: in or out?'), mine('on it', SENT + MINUTE)]))
    expect(screen.getByText('Jane Doe: You: in or out?')).toBeTruthy()
    expect(screen.queryByText(/on it/)).toBeNull()
  })

  it('a ticket of my own shows its title as before, and has it in its branch; so has one from Jira with a thread attached', async () => {
    await open(ticket)
    expect(screen.getByText('Fix the login bug').className).toBe('muted small')
    expect(branch().value).toBe('td-1-fix-the-login-bug')
    expect(branch().hasAttribute('aria-describedby')).toBe(false)
    cleanup()
    await open(withThreads({ ...ticket, source: 'jira', key: 'ABC-1' }, [asks('Jane Doe', 'between us: ABC-1 is late')]))
    expect(branch().value).toBe('abc-1-fix-the-login-bug')
    expect(screen.queryByText(HINT)).toBeNull()
  })
})

describe('StartDialog: the model and the effort', () => {
  const model = (): HTMLSelectElement => screen.getByLabelText('Model')
  const effort = (): HTMLSelectElement => screen.getByLabelText('Effort')
  const start = (): HTMLButtonElement => screen.getByRole('button', { name: 'Start' })
  const pick = (el: HTMLElement, value: string): boolean => fireEvent.change(el, { target: { value } })
  const optionsOf = (el: HTMLSelectElement): string[] => [...el.options].map((o) => o.textContent)

  async function open(over: Partial<Ticket> = {}, options?: StartOptions) {
    const call = vi.fn().mockResolvedValue({ ...ticket, sessionId: 's' })
    fake(call)
    render(<StartDialog ticket={{ ...ticket, repoPath: '/r', ...over }} {...(options && { options })} onClose={() => undefined} />)
    await waitFor(() => expect(start().disabled).toBe(false))
    return async (): Promise<StartOptions> => {
      fireEvent.click(start())
      await waitFor(() => expect(call).toHaveBeenCalled())
      return (call.mock.lastCall as [string, StartOptions])[1]
    }
  }

  it("begin with Claude Code's own choice, which sends neither", async () => {
    const send = await open()
    expect(optionsOf(model())).toEqual(["Claude Code's own choice", 'Opus', 'Sonnet', 'Haiku', 'Fable', 'Another model…'])
    expect(optionsOf(effort())).toEqual(["Claude Code's own choice", 'low', 'medium', 'high', 'xhigh', 'max'])
    expect([model().value, effort().value]).toEqual(['', ''])
    expect(Object.keys(await send())).toEqual(['mode', 'repoPath', 'branch'])
  })

  it('go along with the start', async () => {
    const send = await open()
    pick(model(), 'sonnet')
    pick(effort(), 'xhigh')
    expect(await send()).toMatchObject({ mode: 'new-branch', model: 'sonnet', effort: 'xhigh' })
  })

  it('take a name that is typed in, and none that could be read as a flag', async () => {
    const send = await open()
    fireEvent.change(model(), { target: { selectedIndex: 5 } })
    const name = screen.getByLabelText<HTMLInputElement>('Model name')
    expect(name.required).toBe(true)
    pick(name, '--bare')
    expect(screen.getByRole('alert').textContent).toBe('That does not look like a model name.')
    expect(name.getAttribute('aria-invalid')).toBe('true')
    expect(start().disabled).toBe(true)
    // On the way to a longer name it is one of the menu for a moment: the field stays.
    pick(name, 'opus')
    expect(screen.getByLabelText('Model name')).toBe(name)
    pick(name, ' opus-next ')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(await send()).toMatchObject({ model: 'opus-next' })
  })

  it('begin with the default of Settings, for a ticket that was never started', async () => {
    useUi.setState({ settings: { ...defaultSettings, sessionModel: 'claude-opus-4-8', sessionEffort: 'low' } })
    const send = await open()
    expect(screen.getByLabelText<HTMLInputElement>('Model name').value).toBe('claude-opus-4-8')
    pick(model(), '')
    expect(screen.queryByLabelText('Model name')).toBeNull()
    const sent = await send()
    expect(sent).toMatchObject({ effort: 'low' })
    expect('model' in sent).toBe(false)
  })

  it('begin with what a started ticket has, also when that is no choice, and with what a failed start was asked', async () => {
    useUi.setState({ settings: { ...defaultSettings, sessionModel: 'haiku', sessionEffort: 'low' } })
    await open({ sessionId: 's', model: 'fable' })
    expect([model().value, effort().value]).toEqual(['fable', ''])
    cleanup()
    await open({}, { mode: 'new-branch', effort: 'max' })
    expect([model().value, effort().value]).toEqual(['', 'max'])
  })
})

describe('StartDialog: the name in the form of the team', () => {
  const jira: Ticket = { ...ticket, source: 'jira', key: 'SHOP-241', title: 'Fix login' }
  const found = { match: 7, of: 10, form: { key: 'first' as const, folders: [], upper: true, keyJoin: '-' as const, wordJoin: '-' as const, title: true } }
  const LINE = 'As your team does it: 7 in 10 branches here begin with the Jira key.'
  const field = (): HTMLInputElement => screen.getByLabelText('Branch name') as HTMLInputElement

  it('suggests it when it comes, says why, and leaves what the user typed', async () => {
    const start = vi.fn().mockResolvedValue({ ...jira, sessionId: 's' })
    const api = fake(start)
    let arrive: (all: object) => void = () => undefined
    api.branches.forms.mockReturnValue(new Promise((resolve) => (arrive = resolve)))
    render(<StartDialog ticket={jira} onClose={() => undefined} />)
    await waitFor(() => expect(api.branches.forms).toHaveBeenLastCalledWith(['/r']))
    expect(field().value).toBe('shop-241-fix-login')
    expect(screen.queryByText(LINE)).toBeNull()
    arrive({ '/r': found })
    await waitFor(() => expect(field().value).toBe('SHOP-241-fix-login'))
    expect(screen.getByText(LINE)).toBeTruthy()
    expect(field().getAttribute('aria-describedby')).toBe(screen.getByText(LINE).id)
    fireEvent.change(field(), { target: { value: 'mine' } })
    expect(screen.queryByText(LINE)).toBeNull()
    expect(field().value).toBe('mine')
  })

  it('keeps the user’s own template, and says nothing of the team then', async () => {
    const api = fake()
    api.settings.read.mockResolvedValue({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}-{title}', ownTemplate: true }] })
    api.branches.forms.mockResolvedValue({ '/r': found })
    render(<StartDialog ticket={jira} onClose={() => undefined} />)
    await waitFor(() => expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('/r'))
    expect(field().value).toBe('shop-241-fix-login')
    expect(screen.queryByText(LINE)).toBeNull()
  })
})

describe('what the session starts without', () => {
  const view = { plugins: [{ id: 'notes@team' }] }
  const withOff = (over: object) => {
    const api = fake()
    ;(api.settings as Record<string, unknown>)['sessionPlugins'] = vi.fn().mockResolvedValue(view)
    useUi.setState({ settings: { ...defaultSettings, ...over } })
    return api
  }

  it('says it in one line, whose "Change" leads to the settings', async () => {
    withOff({ sessionConnectorsOff: true, sessionPluginsOff: ['notes@team'] })
    const onClose = vi.fn()
    render(<StartDialog ticket={ticket} onClose={onClose} />)
    await waitFor(() => expect(screen.getByText('Starts without the connectors and 1 plugin.')).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Change what a ticket session loads' }))
    expect(onClose).toHaveBeenCalledOnce()
    expect(useUi.getState().view).toBe('settings')
  })

  it('says nothing when all is on, and asks for nothing', () => {
    const api = withOff({})
    render(<StartDialog ticket={ticket} onClose={() => undefined} />)
    expect(screen.queryByText(/Starts without/)).toBeNull()
    expect((api.settings as unknown as { sessionPlugins: unknown }).sessionPlugins).not.toHaveBeenCalled()
  })
})
