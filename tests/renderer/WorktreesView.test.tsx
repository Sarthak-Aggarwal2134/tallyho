import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { TdEvent } from '@shared/events'
import type { TdApi, WorktreeHealth, WorktreeInfo } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { useUi } from '../../src/renderer/src/store'
import { resetDoneFolders, useDoneFolders } from '../../src/renderer/src/worktrees/doneFolders'
import { resetRemovals } from '../../src/renderer/src/worktrees/removals'
import { WorktreesView } from '../../src/renderer/src/worktrees/WorktreesView'
import { asks, oldSlackTicket, slackTicket } from '../shared/slackTickets'

/** How often the helpers of a session were worked out. */
const trees = vi.hoisted(() => ({ count: 0 }))
vi.mock('@shared/agents', async (original) => {
  const real = await original<typeof import('@shared/agents')>()
  return { ...real, deriveAgentTree: (...args: Parameters<typeof real.deriveAgentTree>) => (trees.count++, real.deriveAgentTree(...args)) }
})

const REPO = '/work/app'
type Row = WorktreeInfo & { health: WorktreeHealth; ticketId?: string; isUsers?: true; ofDone?: true }

const wt = (name: string | null, health: Partial<WorktreeHealth>, extra: Partial<Row> = {}): Row => ({
  path: name === null ? REPO : `${REPO}/.claude/worktrees/${name}`,
  branch: name === null ? 'main' : name.toLowerCase(),
  head: 'abc1234',
  isMain: name === null,
  locked: false,
  prunable: false,
  health: { dirty: false, unpushed: 0, hasUpstream: true, ...health },
  ...extra
})

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({
  id,
  source: 'manual',
  key: id,
  title: `Title of ${id}`,
  createdAt: 1,
  updatedAt: 1,
  done: false,
  ...over
})

function fake(rows: Row[], extra: Partial<TdApi['worktrees']> = {}, repos: string[] = [REPO]) {
  const api = {
    settings: {
      read: vi.fn().mockResolvedValue({ ...defaultSettings, repos: repos.map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}' })) })
    },
    worktrees: {
      list: vi.fn().mockResolvedValue(rows),
      leftBehind: vi.fn().mockResolvedValue([]),
      remove: vi.fn().mockResolvedValue({ ok: true }),
      adopt: vi.fn().mockImplementation(async (id: string, repo: string, path: string) => ticket(id, { repoPath: repo, worktreePath: path })),
      ...extra
    }
  }
  setApi(api as unknown as TdApi)
  return api
}

const rows = (): Row[] => [
  wt(null, {}),
  wt('SHOP-1', { dirty: true, changes: 2, unpushed: 3 }, { ticketId: 'SHOP-1' }),
  wt('spike', { hasUpstream: false, unpushed: null })
]

beforeEach(() => {
  resetRemovals()
  resetDoneFolders()
  useUi.setState(useUi.getInitialState(), true)
  useUi.getState().setTickets([
    ticket('SHOP-1', { worktreePath: `${REPO}/.claude/worktrees/SHOP-1`, repoPath: REPO }),
    ticket('FREE-1', { repoPath: REPO }),
    ticket('ANY-1'),
    ticket('OTHER-1', { repoPath: '/elsewhere' }),
    ticket('SLASH-1', { repoPath: `${REPO}/` }),
    ticket('DONE-1', { repoPath: REPO, done: true })
  ])
})
afterEach(() => {
  cleanup()
  setApi(null)
})

const rowOf = (text: string): HTMLElement => screen.getByText(text).closest('tr') as HTMLElement

describe('WorktreesView', () => {
  it('lists rows with relative paths, branch, ticket, status and health text', async () => {
    fake(rows())
    render(<WorktreesView />)
    expect(await screen.findByRole('heading', { name: /app/ })).toBeTruthy()
    expect(screen.getByText(REPO, { selector: '.wt-repo-path' })).toBeTruthy()
    const main = rowOf('main folder')
    expect(within(main).getByText('clean')).toBeTruthy()
    expect(within(main).queryByRole('button', { name: 'Remove' })).toBeNull()
    expect(within(main).queryByRole('button', { name: /Adopt/ })).toBeNull()

    const owned = rowOf('.claude/worktrees/SHOP-1')
    expect(within(owned).getByText('shop-1')).toBeTruthy()
    expect(within(owned).getByText('2 uncommitted changes')).toBeTruthy()
    expect(within(owned).getByText('3 unpushed')).toBeTruthy()
    expect(within(owned).getByRole('img', { name: /Status:/ })).toBeTruthy()
    expect(within(owned).queryByRole('button', { name: /Adopt/ })).toBeNull()

    const free = rowOf('.claude/worktrees/spike')
    expect(within(free).getByText('no upstream')).toBeTruthy()
    expect(within(free).getByRole('button', { name: 'Adopt…' })).toBeTruthy()
  })

  it('has the heading of a page, and says a state in the words and the shape that it has elsewhere', async () => {
    fake(rows())
    useUi.setState({ running: ['SHOP-1'], status: { 'SHOP-1': 'needs-you' } })
    useUi.getState().upsertTicket(ticket('SHOP-1', { worktreePath: `${REPO}/.claude/worktrees/SHOP-1`, repoPath: REPO, sessionId: 's' }))
    render(<WorktreesView />)
    await screen.findByText('main folder')
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Worktrees')
    expect(screen.getByRole('heading', { level: 1 }).className).toBe('dash-title')
    const badge = within(rowOf('.claude/worktrees/SHOP-1')).getByRole('img', { name: 'Status: Needs you' })
    expect(badge.className).toContain('badge-needs-you')
    act(() => useUi.setState({ status: { 'SHOP-1': 'working' } }))
    // Waited for: a row that has only just come may not listen to the store yet, and follows a moment later.
    expect(await within(rowOf('.claude/worktrees/SHOP-1')).findByRole('img', { name: 'Status: Working' })).toBeTruthy()
    // A diamond, as in the list: never told by its colour alone.
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/theme.css'), 'utf8')
    expect(/\.badge-needs-you \.badge-dot \{([^}]*)\}/.exec(css)?.[1]).toMatch(/border-radius: 1px;[\s\S]*rotate\(45deg\)/)
  })

  it.each<[string, string[], string]>([
    ['is "Done" once no session of it runs', [], 'Status: Done'],
    ['is in the state of its session while that still runs', ['SHOP-1'], 'Status: Your turn']
  ])('a done ticket %s', async (_what, running, name) => {
    fake(rows())
    useUi.setState({ running, status: { 'SHOP-1': 'your-turn' } })
    useUi.getState().upsertTicket(ticket('SHOP-1', { repoPath: REPO, sessionId: 's', done: true }))
    render(<WorktreesView />)
    await screen.findByText('main folder')
    expect(within(rowOf('.claude/worktrees/SHOP-1')).getByRole('img', { name: /^Status/ }).getAttribute('aria-label')).toBe(name)
  })

  it('works out the helpers of a row again only when its own events have changed', async () => {
    fake(rows())
    render(<WorktreesView />)
    await screen.findByText('main folder')
    const go = (at: number): TdEvent => ({ kind: 'prompt', at, sessionId: 's', text: 'go', fromHelper: false })
    act(() => useUi.getState().setEvents('SHOP-1', [go(1)]))
    trees.count = 0
    act(() => useUi.getState().setEvents('ANY-1', [go(1)]))
    act(() => useUi.getState().upsertTicket(ticket('FREE-1', { repoPath: REPO, title: 'Another title' })))
    act(() => useUi.getState().setKeepingAwake(true))
    expect(trees.count).toBe(0)
    act(() => useUi.getState().setEvents('SHOP-1', [go(1), go(2)]))
    // It failed once on a busy Mac, with a count of 0, and nobody knows why: then this says what the row showed.
    expect(trees.count, document.querySelector('table')?.textContent ?? document.body.innerHTML.slice(0, 500)).toBe(1)
  })

  it('opens the owning ticket on the dashboard', async () => {
    fake(rows())
    useUi.getState().setView('worktrees')
    render(<WorktreesView />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open ticket SHOP-1' }))
    expect(useUi.getState().selectedId).toBe('SHOP-1')
    expect(useUi.getState().view).toBe('dashboard')
  })

  it('asks before removing and does not call remove until confirmed', async () => {
    const api = fake(rows())
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(within(rowOf('.claude/worktrees/spike')).getByRole('button', { name: 'Remove' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Remove worktree .claude/worktrees/spike? The branch spike is kept.')
    expect(api.worktrees.remove).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(api.worktrees.remove).not.toHaveBeenCalled()

    fireEvent.click(within(rowOf('.claude/worktrees/spike')).getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.worktrees.remove).toHaveBeenCalledWith(REPO, `${REPO}/.claude/worktrees/spike`))
    await waitFor(() => expect(api.worktrees.list).toHaveBeenCalledTimes(2))
  })

  it('says in the dialog that ignored files are deleted too', async () => {
    fake(rows())
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(within(rowOf('.claude/worktrees/spike')).getByRole('button', { name: 'Remove' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('Files that git ignores in this folder, such as .env, are deleted too.')).toBeTruthy()
    expect(dialog.textContent).not.toContain('This folder is not there now.')
  })

  it('says that Resume can bring the folder back, where it can: not without a session, nor outside the app\'s own place', async () => {
    const outside = { path: '/work/elsewhere', branch: 'far' }
    fake([wt(null, {}), wt('SHOP-1', {}, { ticketId: 'RUN' }), wt('new', {}, { ticketId: 'NEW' }), wt('spike', {}), wt('far', {}, { ...outside, ticketId: 'FAR' })])
    useUi.getState().setTickets([ticket('RUN', { sessionId: 's' }), ticket('NEW'), ticket('FAR', { sessionId: 's' })])
    render(<WorktreesView />)
    await screen.findByText('main folder')
    for (const [path, says] of [['.claude/worktrees/SHOP-1', true], ['.claude/worktrees/new', false], ['.claude/worktrees/spike', false], ['/work/elsewhere', false]] as const) {
      fireEvent.click(within(rowOf(path)).getByRole('button', { name: 'Remove' }))
      const dialog = screen.getByRole('dialog')
      expect(dialog.textContent?.includes('You can bring the folder back later with Resume on its ticket.'), path).toBe(says)
      fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    }
  })

  it('says before the click that a rebase or a merge that is half done will not come back, and tells main that it did', async () => {
    const api = fake([wt(null, {}), wt('a', { halfDone: { what: 'rebase', branch: 'a-title' } }, { branch: null }), wt('b', { halfDone: { what: 'merge' } }), wt('c', {})])
    render(<WorktreesView />)
    await screen.findByText('main folder')
    expect(within(rowOf('.claude/worktrees/a')).getByText('rebase half done')).toBeTruthy()
    const says: Array<string | undefined> = []
    for (const name of ['a', 'b', 'c']) {
      fireEvent.click(within(rowOf(`.claude/worktrees/${name}`)).getByRole('button', { name: 'Remove' }))
      says.push([...screen.getByRole('dialog').querySelectorAll('p')].map((p) => p.textContent ?? '').find((t) => t.includes('half done')))
      if (name === 'a') expect(screen.getByRole('dialog').textContent).toContain('The branch a-title is kept.')
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: name === 'a' ? 'Cancel' : 'Remove' }))
      if (name !== 'a') await waitFor(() => expect(api.worktrees.list).toHaveBeenCalledTimes(name === 'b' ? 2 : 3))
    }
    expect(says).toEqual(['A rebase is half done in it. That will not come back: its branch a-title stays as it was before.', 'A merge is half done in it. That will not come back.', undefined])
    expect(vi.mocked(api.worktrees.remove).mock.calls).toEqual([[REPO, `${REPO}/.claude/worktrees/b`, 'merge'], [REPO, `${REPO}/.claude/worktrees/c`]])
  })

  it('names what a restore that was cut short left behind, and offers nothing for it', async () => {
    fake([wt(null, {}), wt('c', {})], { leftBehind: vi.fn().mockResolvedValue(['.claude/worktrees/.restoring-Ab12Cd']) })
    render(<WorktreesView />)
    const said = (await screen.findByText('.claude/worktrees/.restoring-Ab12Cd')).closest('p')
    expect(said?.textContent).toBe("The app was stopped while it made a ticket's folder again, and left .claude/worktrees/.restoring-Ab12Cd behind. In it are copies of files that git has. The app does not delete it: look inside, then delete it yourself.")
    expect(screen.getAllByRole('button', { name: 'Remove' })).toHaveLength(1)
  })

  it('does not offer a worktree whose folder is gone for adoption', async () => {
    fake([wt(null, {}), wt('gone', { unpushed: null, hasUpstream: false, missing: true }), wt('spike', {})])
    render(<WorktreesView />)
    await screen.findByText('main folder')
    expect(within(rowOf('.claude/worktrees/gone')).queryByRole('button', { name: 'Adopt…' })).toBeNull()
    expect(within(rowOf('.claude/worktrees/spike')).getByRole('button', { name: 'Adopt…' })).toBeTruthy()
  })

  it('shows "folder missing" for a worktree whose folder is gone, warns about a drive, and can still remove it', async () => {
    const api = fake([wt(null, {}), wt('gone', { unpushed: null, hasUpstream: false, missing: true })])
    render(<WorktreesView />)
    await screen.findByText('main folder')
    const row = rowOf('.claude/worktrees/gone')
    expect(within(row).getByText('folder missing')).toBeTruthy()
    expect(within(row).queryByText('no upstream')).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: 'Remove' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText('This folder is not there now. If it is on a drive, connect it first: what is staged in it would be lost.')).toBeTruthy()
    // The list may be old: a folder that came back since is deleted with its ignored files.
    expect(within(dialog).getByText('Files that git ignores in this folder, such as .env, are deleted too.')).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(api.worktrees.remove).toHaveBeenCalledWith(REPO, `${REPO}/.claude/worktrees/gone`))
  })

  describe('with a clean-up command', () => {
    const REMOVE = `${REPO}/.claude/worktrees/spike`
    const withCommand = (remove: TdApi['worktrees']['remove'], list = rows()) => {
      const api = fake(list, { remove })
      api.settings.read.mockResolvedValue({ ...defaultSettings, repos: [{ path: REPO, jiraProjectKeys: [], branchTemplate: '{key}', cleanupCommand: 'docker compose down' }] })
      return api
    }
    const press = async (name = 'spike'): Promise<HTMLElement> => {
      fireEvent.click(within(rowOf(`.claude/worktrees/${name}`)).getByRole('button', { name: 'Remove' }))
      return screen.getByRole('dialog')
    }

    it('says before that it runs, and at the row that it is running', async () => {
      let done: (r: { ok: true }) => void = () => undefined
      const api = withCommand(vi.fn(() => new Promise<{ ok: true }>((r) => (done = r))))
      render(<WorktreesView />)
      await screen.findByText('main folder')
      const dialog = await press()
      expect(dialog.textContent).toContain('Your clean-up command runs there first: docker compose down')
      fireEvent.click(within(dialog).getByRole('button', { name: 'Remove' }))
      const row = rowOf('.claude/worktrees/spike')
      expect(within(row).getByRole('status').textContent).toBe('Cleaning up and removing…')
      expect(within(row).queryByRole('button', { name: 'Remove' })).toBeNull()
      expect(within(row).queryByRole('button', { name: 'Adopt…' })).toBeNull()
      // It goes on without the page, and is still said when that is back.
      cleanup()
      render(<WorktreesView />)
      await screen.findByText('main folder')
      expect(within(rowOf('.claude/worktrees/spike')).getByRole('status')).toBeTruthy()
      await act(async () => done({ ok: true }))
      await waitFor(() => expect(within(rowOf('.claude/worktrees/spike')).queryByRole('status')).toBeNull())
      expect(api.worktrees.remove).toHaveBeenCalledTimes(1)
    })

    it('that failed asks whether the folder is to go all the same, with what it printed, and only the press says so', async () => {
      const remove = vi.fn().mockResolvedValueOnce({ ok: false, reason: 'your clean-up command failed', cleanup: 'no such database' }).mockResolvedValue({ ok: true })
      withCommand(remove)
      render(<WorktreesView />)
      await screen.findByText('main folder')
      fireEvent.click(within(await press()).getByRole('button', { name: 'Remove' }))
      const ask = await screen.findByRole('dialog', { name: 'The clean-up command failed' })
      expect(ask.textContent).toContain('no such database')
      expect(ask.textContent).toContain('If you remove the folder anyway, whatever the command should have deleted stays, such as a database or a container.')
      // This one has no ticket, and its repo no setup command.
      expect(ask.textContent).not.toContain('setup command')
      expect(remove.mock.calls).toEqual([[REPO, REMOVE]])
      fireEvent.click(within(ask).getByRole('button', { name: 'Remove anyway' }))
      await waitFor(() => expect(remove.mock.calls).toEqual([[REPO, REMOVE], [REPO, REMOVE, undefined, true]]))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    })

    it('that failed keeps the folder with the other button', async () => {
      const remove = vi.fn().mockResolvedValue({ ok: false, reason: 'your clean-up command failed', cleanup: '' })
      withCommand(remove)
      render(<WorktreesView />)
      await screen.findByText('main folder')
      fireEvent.click(within(await press()).getByRole('button', { name: 'Remove' }))
      const ask = await screen.findByRole('dialog', { name: 'The clean-up command failed' })
      expect(ask.textContent).toContain('It printed nothing.')
      fireEvent.click(within(ask).getByRole('button', { name: 'Keep the folder' }))
      expect(remove).toHaveBeenCalledTimes(1)
      expect(within(rowOf('.claude/worktrees/spike')).getByRole('alert').textContent).toBe('Not removed: your clean-up command failed')
    })

    it('that failed says that the folder is set up again when he keeps it, where a ticket and a setup command are there', async () => {
      const api = withCommand(vi.fn().mockResolvedValue({ ok: false, reason: 'your clean-up command failed. The next Resume runs the setup command again', cleanup: 'no' }))
      api.settings.read.mockResolvedValue({ ...defaultSettings, repos: [{ path: REPO, jiraProjectKeys: [], branchTemplate: '{key}', cleanupCommand: 'docker compose down', setupCommand: 'npm ci' }] })
      render(<WorktreesView />)
      await screen.findByText('main folder')
      fireEvent.click(within(await press('SHOP-1')).getByRole('button', { name: 'Remove' }))
      expect((await screen.findByRole('dialog', { name: 'The clean-up command failed' })).textContent).toContain('If you keep it, the next Resume runs your setup command again.')
    })

    it('is not named for a folder that is gone', async () => {
      withCommand(vi.fn(), [wt(null, {}), wt('gone', { missing: true, unpushed: null, hasUpstream: false })])
      render(<WorktreesView />)
      await screen.findByText('main folder')
      expect((await press('gone')).textContent).not.toContain('clean-up')
    })
  })

  it("shows the main process's refusal inline on that row only", async () => {
    fake(rows(), { remove: vi.fn().mockResolvedValue({ ok: false, reason: 'has uncommitted changes' }) })
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(within(rowOf('.claude/worktrees/SHOP-1')).getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Not removed: has uncommitted changes')
    expect(within(rowOf('.claude/worktrees/SHOP-1')).getByRole('alert')).toBe(alert)
    expect(within(rowOf('.claude/worktrees/spike')).queryByRole('alert')).toBeNull()
  })

  it("offers neither Remove nor Adopt for a folder of the user's own, and its ticket gets no other one", async () => {
    fake([wt(null, {}, { isUsers: true, ticketId: 'OWN-1' }), wt('brave-fox', {}, { isUsers: true, ticketId: 'OWN-1' }), wt('spike', {})])
    useUi.getState().setTickets([ticket('OWN-1', { repoPath: REPO, startMode: 'taken-over', worktreePath: `${REPO}/.claude/worktrees/gone`, sessionId: 's' }), ticket('FREE-1', { repoPath: REPO })])
    render(<WorktreesView />)
    await screen.findByText('main folder')
    const row = rowOf('.claude/worktrees/brave-fox')
    expect(within(row).queryAllByRole('button').map((b) => b.textContent)).toEqual(['OWN-1'])
    expect(within(row).getByText('your own folder')).toBeTruthy()
    expect(within(rowOf('main folder')).queryByText('your own folder')).toBeNull()
    fireEvent.click(within(rowOf('.claude/worktrees/spike')).getByRole('button', { name: 'Adopt…' }))
    const offered = Array.from((within(screen.getByRole('dialog')).getByLabelText('Ticket') as HTMLSelectElement).options).map((o) => o.value)
    expect(offered).toContain('FREE-1')
    expect(offered).not.toContain('OWN-1')
  })

  describe('the folders of done tickets', () => {
    const ofDone = (...ids: string[]): Row[] => [wt(null, {}), wt('SHOP-1', {}, { ticketId: 'SHOP-1' }), ...ids.map((id) => wt(id, {}, { ticketId: id, ofDone: true }))]
    const press = async (name: RegExp): Promise<void> => act(async () => void fireEvent.click(screen.getByRole('button', { name }), { detail: 1 }))
    beforeEach(() => useUi.getState().setTickets(['D-1', 'D-2', 'D-3'].map((id) => ticket(id, { done: true, worktreePath: `${REPO}/.claude/worktrees/${id}`, repoPath: REPO }))))

    it('without any there is no button, and nothing is measured', async () => {
      const roomOf = vi.fn()
      fake(ofDone(), { roomOf })
      render(<WorktreesView />)
      await screen.findByText('main folder')
      expect(screen.queryByRole('button', { name: /of done tickets/ })).toBeNull()
      expect(roomOf).not.toHaveBeenCalled()
    })

    it('are one button for all repos, which can be pressed before their room is known, measured one after the other', async () => {
      const waiting: Array<(room: number | null) => void> = []
      const roomOf = vi.fn(() => new Promise<number | null>((r) => void waiting.push(r)))
      fake(ofDone('D-1', 'D-2'), { roomOf })
      render(<WorktreesView />)
      expect((await screen.findByRole<HTMLButtonElement>('button', { name: 'Remove 2 folders of done tickets' })).disabled).toBe(false)
      expect(roomOf.mock.calls).toEqual([['D-1']])
      await act(async () => waiting[0]!(900_000_000))
      expect(roomOf.mock.calls).toEqual([['D-1'], ['D-2']])
      await act(async () => waiting[1]!(400_000_000))
      expect(screen.getByRole('button', { name: 'Remove 2 folders of done tickets (1.3 GB)' })).toBeTruthy()
    })

    it('one whose room cannot be told makes it "at least"', async () => {
      fake(ofDone('D-1', 'D-2'), { roomOf: vi.fn(async (id: string) => (id === 'D-1' ? null : 300_000_000)) })
      render(<WorktreesView />)
      expect(await screen.findByRole('button', { name: 'Remove 2 folders of done tickets (at least 300 MB)' })).toBeTruthy()
    })

    it('nothing more is measured once the page is left', async () => {
      let go: (room: number | null) => void = () => undefined
      const roomOf = vi.fn(() => new Promise<number | null>((r) => (go = r)))
      fake(ofDone('D-1', 'D-2'), { roomOf })
      const { unmount } = render(<WorktreesView />)
      await screen.findByRole('button', { name: /of done tickets/ })
      unmount()
      await act(async () => go(5))
      expect(roomOf).toHaveBeenCalledTimes(1)
    })

    it('go one after the other, each that stays has a line with its reason, and one line says what came of it', async () => {
      let list = ofDone('D-1', 'D-2', 'D-3')
      const going: Array<{ id: string; end(r: unknown): void }> = []
      const removeOfDone = vi.fn((id: string) => new Promise((end) => void going.push({ id, end })))
      const api = fake([], { roomOf: vi.fn(async () => null), removeOfDone, list: vi.fn(async () => list) } as unknown as Partial<TdApi['worktrees']>)
      render(<WorktreesView />)
      await screen.findByRole('button', { name: 'Remove 3 folders of done tickets' })
      await press(/^Remove 3 folders/)
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Removing 1 of 3…' }).disabled).toBe(true)
      expect(within(rowOf('.claude/worktrees/D-1')).getByRole('status').textContent).toContain('Removing')
      expect(going.map((g) => g.id)).toEqual(['D-1'])
      await act(async () => going[0]!.end({ ok: true }))
      await act(async () => going[1]!.end({ ok: false, reason: '2 files are not committed' }))
      list = list.filter((r) => r.ticketId !== 'D-1' && r.ticketId !== 'D-3')
      await act(async () => going[2]!.end({ ok: true }))
      await waitFor(() => expect(screen.queryByText('.claude/worktrees/D-3')).toBeNull())
      expect(screen.getByText('2 folders are removed, 1 folder stays. Its row says why.')).toBeTruthy()
      expect(within(rowOf('.claude/worktrees/D-2')).getByRole('alert').textContent).toBe('Not removed: 2 files are not committed')
      expect(api.worktrees.remove).not.toHaveBeenCalled()
      expect(screen.getByRole('button', { name: 'Remove 1 folder of done tickets' })).toBeTruthy()
    })

    it('names the clean-up command of the repo before the press, and main hears of that one', async () => {
      const removeOfDone = vi.fn(async () => ({ ok: true }))
      fake(ofDone('D-1'), { roomOf: vi.fn(async () => null), removeOfDone } as unknown as Partial<TdApi['worktrees']>).settings.read.mockResolvedValue({
        ...defaultSettings,
        repos: [{ path: REPO, jiraProjectKeys: [], branchTemplate: '{key}', cleanupCommand: ' docker compose down -v ' }]
      })
      render(<WorktreesView />)
      const button = await screen.findByRole('button', { name: 'Remove 1 folder of done tickets' })
      expect(document.getElementById(button.getAttribute('aria-describedby')!)!.textContent).toBe('Your clean-up command runs there first: docker compose down -v')
      await press(/^Remove 1 folder/)
      expect(removeOfDone.mock.calls).toEqual([['D-1', 'docker compose down -v']])
    })
    it('says nothing of a clean-up command where no repo of these has one', async () => {
      const removeOfDone = vi.fn(async () => ({ ok: true }))
      fake(ofDone('D-1'), { roomOf: vi.fn(async () => null), removeOfDone } as unknown as Partial<TdApi['worktrees']>)
      render(<WorktreesView />)
      await screen.findByRole('button', { name: 'Remove 1 folder of done tickets' })
      expect(screen.queryByText(/clean-up command/)).toBeNull()
      await press(/^Remove 1 folder/)
      expect(removeOfDone.mock.calls).toEqual([['D-1', undefined]])
    })

    it('one that failed in main is a line like the others, and the next ones go on', async () => {
      fake(ofDone('D-1', 'D-2'), { roomOf: vi.fn(async () => null), removeOfDone: vi.fn(async (id: string) => (id === 'D-1' ? Promise.reject(new Error('no disk')) : { ok: true })) } as unknown as Partial<TdApi['worktrees']>)
      render(<WorktreesView />)
      await screen.findByRole('button', { name: 'Remove 2 folders of done tickets' })
      await press(/^Remove 2 folders/)
      expect(await screen.findByText('1 folder is removed, 1 folder stays. Its row says why.')).toBeTruthy()
      expect(within(rowOf('.claude/worktrees/D-1')).getByRole('alert').textContent).toBe('Not removed: no disk')
    })

    it('one that goes while the page is open leaves the list, and nothing else reads it again', async () => {
      let list = ofDone('D-1', 'D-2')
      const api = fake([], { roomOf: vi.fn(async () => null), list: vi.fn(async () => list) } as unknown as Partial<TdApi['worktrees']>)
      render(<WorktreesView />)
      await screen.findByText('.claude/worktrees/D-1')
      act(() => useDoneFolders.setState({ 'D-1': { is: 'going' } }))
      expect(api.worktrees.list).toHaveBeenCalledTimes(1)
      list = list.filter((r) => r.ticketId !== 'D-1')
      act(() => useDoneFolders.setState({ 'D-1': { is: 'gone' } }))
      await waitFor(() => expect(screen.queryByText('.claude/worktrees/D-1')).toBeNull())
      expect(api.worktrees.list).toHaveBeenCalledTimes(2)
    })

    it('a folder that stayed after "Mark done" says why, where "Look" has led', async () => {
      fake(ofDone('D-1'), { roomOf: vi.fn(async () => null) })
      useDoneFolders.setState({ 'D-1': { is: 'stays', why: 'has 2 unpushed commits' } })
      render(<WorktreesView />)
      expect((await screen.findByText('Its folder stays: it has 2 unpushed commits.')).closest('tr')).toBe(rowOf('.claude/worktrees/D-1'))
    })
  })

  it('offers only tickets without a worktree from this repo (or no repo) when adopting', async () => {
    const api = fake(rows())
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(screen.getByRole('button', { name: 'Adopt…' }))
    const select = within(screen.getByRole('dialog')).getByLabelText('Ticket') as HTMLSelectElement
    const options = Array.from(select.options).map((o) => o.value)
    expect(options).toEqual(['', 'ANY-1', 'FREE-1', 'SLASH-1'])
    const adopt = screen.getByRole('button', { name: 'Adopt' }) as HTMLButtonElement
    expect(adopt.disabled).toBe(true)
    fireEvent.change(select, { target: { value: 'FREE-1' } })
    fireEvent.click(adopt)
    await waitFor(() => expect(api.worktrees.adopt).toHaveBeenCalledWith('FREE-1', REPO, `${REPO}/.claude/worktrees/spike`))
    await waitFor(() => expect(api.worktrees.list).toHaveBeenCalledTimes(2))
    expect(useUi.getState().tickets['FREE-1']?.worktreePath).toBe(`${REPO}/.claude/worktrees/spike`)
  })

  it('offers a ticket whose folder is gone too, and says what becomes of it; not one whose folder is there', async () => {
    const at = (name: string) => ({ repoPath: REPO, worktreePath: `${REPO}/.claude/worktrees/${name}`, sessionId: 's', startMode: 'new-branch' as const })
    fake([wt(null, {}, { ticketId: 'MAIN' }), wt('there', {}, { ticketId: 'THERE' }), wt('lost', { missing: true }, { ticketId: 'LOST' }), wt('spike', {})])
    useUi.getState().setTickets([
      ticket('THERE', at('there')),
      ticket('LOST', at('lost')),
      ticket('REMOVED', at('removed')),
      // Several can work in the main checkout, and its row names one.
      ticket('MAIN-2', { ...at('x'), worktreePath: REPO, startMode: 'no-copy' }),
      ticket('FREE')
    ])
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(screen.getByRole('button', { name: 'Adopt…' }))
    const select = screen.getByLabelText('Ticket') as HTMLSelectElement
    const offered = Array.from(select.options).map((o) => o.value)
    expect(['THERE', 'LOST', 'REMOVED', 'MAIN-2', 'FREE'].filter((id) => offered.includes(id))).toEqual(['LOST', 'REMOVED', 'FREE'])
    fireEvent.change(select, { target: { value: 'FREE' } })
    expect(screen.getByRole('dialog').textContent).not.toContain('had another folder')
    fireEvent.change(select, { target: { value: 'REMOVED' } })
    expect(screen.getByRole('dialog').textContent).toContain('REMOVED had another folder. After this, Resume cannot bring that one back, and Start begins a new conversation here.')
  })

  it('names a Slack ticket by who wrote and the message, short enough for a menu, and never by "@you in"', async () => {
    fake(rows())
    const jira = ticket('PAY-1', { source: 'jira', title: 'A long title '.repeat(20).trim() })
    useUi.getState().setTickets([slackTicket([asks('Jane Doe', `the refunds fail ${'again '.repeat(50)}`)]), oldSlackTicket(), jira])
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(screen.getByRole('button', { name: 'Adopt…' }))
    const options = Array.from((screen.getByLabelText('Ticket') as HTMLSelectElement).options).map((o) => o.text)
    expect(options).toContain('FREE-1: Title of FREE-1')
    expect(options).toContain(`PAY-1: ${jira.title}`)
    expect(options).toContain('SLACK-7: can you check why the refunds fail? It began after the last release.')
    const long = options.find((o) => o.startsWith('SLACK-1: ')) ?? ''
    expect(long).toMatch(/^SLACK-1: Jane Doe: the refunds fail again .*…$/)
    expect(long.length).toBeLessThanOrEqual('SLACK-1: '.length + 100)
  })

  it('never offers the hidden watcher ticket', async () => {
    fake(rows())
    useUi.getState().upsertTicket(ticket('watcher', { key: 'WATCHER', title: 'Watcher' }))
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(screen.getByRole('button', { name: 'Adopt…' }))
    const select = within(screen.getByRole('dialog')).getByLabelText('Ticket') as HTMLSelectElement
    expect(Array.from(select.options).map((o) => o.value)).not.toContain('watcher')
  })

  it('adopts a ticket that has no repo through the repo-aware signature', async () => {
    const api = fake(rows())
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(screen.getByRole('button', { name: 'Adopt…' }))
    fireEvent.change(screen.getByLabelText('Ticket'), { target: { value: 'ANY-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Adopt' }))
    await waitFor(() => expect(api.worktrees.adopt).toHaveBeenCalledWith('ANY-1', REPO, `${REPO}/.claude/worktrees/spike`))
    await waitFor(() => expect(useUi.getState().tickets['ANY-1']?.repoPath).toBe(REPO))
  })

  it('falls back to "uncommitted changes" when the count is unknown, and Refresh clears refusals', async () => {
    fake([wt(null, {}), wt('spike', { dirty: true })], { remove: vi.fn().mockResolvedValue({ ok: false, reason: 'nope' }) })
    render(<WorktreesView />)
    expect(await screen.findByText('uncommitted changes')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }))
    await screen.findByRole('alert')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('styles the confirm button as dangerous', async () => {
    fake(rows())
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(within(rowOf('.claude/worktrees/spike')).getByRole('button', { name: 'Remove' }))
    expect(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }).className).toContain('btn-danger')
  })

  it('shows an adopt rejection inside the dialog', async () => {
    fake(rows(), { adopt: vi.fn().mockRejectedValue(new Error("Error invoking remote method 'worktrees:adopt': Error: already belongs to SHOP-1")) })
    render(<WorktreesView />)
    await screen.findByText('main folder')
    fireEvent.click(screen.getByRole('button', { name: 'Adopt…' }))
    fireEvent.change(screen.getByLabelText('Ticket'), { target: { value: 'ANY-1' } })
    fireEvent.click(screen.getByRole('button', { name: 'Adopt' }))
    expect((await screen.findByRole('alert')).textContent).toBe('already belongs to SHOP-1')
  })

  it('Refresh re-lists and nothing polls', async () => {
    const api = fake(rows())
    render(<WorktreesView />)
    await screen.findByText('main folder')
    expect(api.worktrees.list).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(api.worktrees.list).toHaveBeenCalledTimes(2))
  })

  it('shows the empty states', async () => {
    fake([], {}, [])
    const first = render(<WorktreesView />)
    expect(await screen.findByText('Add a repository in Settings first.')).toBeTruthy()
    first.unmount()
    fake([wt(null, {})])
    render(<WorktreesView />)
    expect(await screen.findByText('No ticket worktrees yet.')).toBeTruthy()
  })

  it('"Add a repo" keeps its error on screen, until it is pressed again', async () => {
    const api = fake([wt(null, {})], {}, [])
    const pickRepo = vi.fn().mockResolvedValue(REPO)
    const patch = vi.fn().mockRejectedValue(new Error('The disk is full'))
    Object.assign(api.settings, { pickRepo, patch })
    render(<WorktreesView />)
    const add = await screen.findByRole('button', { name: 'Add a repo' })
    fireEvent.click(add)
    expect((await screen.findByRole('alert')).textContent).toBe('The disk is full')
    // Nothing takes it away once everything has settled.
    await act(async () => new Promise((r) => setTimeout(r, 20)))
    expect(screen.getByRole('alert').textContent).toBe('The disk is full')

    pickRepo.mockResolvedValue(null)
    fireEvent.click(add)
    await waitFor(() => expect(pickRepo).toHaveBeenCalledTimes(2))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('"Add a repo" shows the repo once it is saved', async () => {
    const api = fake([wt(null, {})], {}, [])
    const saved = { ...defaultSettings, repos: [{ path: REPO, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] }
    const patch = vi.fn(async () => {
      api.settings.read.mockResolvedValue(saved)
      return saved
    })
    Object.assign(api.settings, { pickRepo: vi.fn().mockResolvedValue(REPO), patch })
    render(<WorktreesView />)
    fireEvent.click(await screen.findByRole('button', { name: 'Add a repo' }))
    expect(await screen.findByText('main folder')).toBeTruthy()
  })

  it('reports a repo that cannot be listed without hiding the others', async () => {
    const list = vi.fn().mockImplementation(async (repo: string) => {
      if (repo === '/bad') throw new Error('Repository not allowed')
      return [wt(null, {})]
    })
    fake([], { list }, [REPO, '/bad'])
    render(<WorktreesView />)
    expect((await screen.findByRole('alert')).textContent).toBe('Repository not allowed')
    expect(screen.getByText('main folder')).toBeTruthy()
  })
})
