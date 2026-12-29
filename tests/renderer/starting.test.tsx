// Start and Resume from the press of the button to the session, in the whole window: every failure is said on screen.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { FolderLook, Restorable, RestoreResult } from '@shared/restore'
import { START_CANCELLED, type ClaudeInfo, type StartProblem, type TdApi } from '@shared/ipc'
import { defaultAppearance, defaultSettings, type Appearance, type Settings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { TOUR_VERSION } from '../../src/renderer/src/onboarding/tourSteps'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { nextNeedsYou, useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

// xterm needs a real canvas: a stub with xterm's own input element.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    options: Record<string, unknown> = {}
    input = document.createElement('textarea')
    attachCustomWheelEventHandler(): void {}
    buffer = { active: { type: 'normal' } }
    hasSelection(): boolean {
      return false
    }
    loadAddon(): void {}
    open(el: HTMLElement): void {
      const root = document.createElement('div')
      root.className = 'xterm'
      root.appendChild(this.input)
      el.appendChild(root)
    }
    write(): void {}
    onData(): void {}
    onKey(): void {}
    focus(): void {
      this.input.focus()
    }
    blur(): void {
      this.input.blur()
    }
    dispose(): void {}
  }
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit(): void {} } }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
vi.mock('../../src/renderer/src/diagram/DiagramCanvas', () => ({ DiagramCanvas: () => <div className="canvas-stub" /> }))

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: `Title ${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })
const settingsWith = (layout: Appearance['layout'] = 'dashboard-first'): Settings => ({
  ...defaultSettings,
  repos: [{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }],
  onboarding: { tourSeen: TOUR_VERSION },
  appearance: { ...defaultAppearance, layout }
})

/** One call the test answers by hand; asked again, it is a new one. */
function calls() {
  const all: Array<{ resolve(t: Ticket): void; reject(e: Error): void }> = []
  const last = () => {
    const c = all[all.length - 1]
    if (!c) throw new Error('not called')
    return c
  }
  return {
    fn: vi.fn<(id: string, o?: unknown) => Promise<Ticket>>(() => new Promise((resolve, reject) => void all.push({ resolve, reject }))),
    /** As Electron hands main's error over. */
    fail: (message: string, kind = 'Error') => act(async () => last().reject(new Error(`Error invoking remote method 'x': ${kind}: ${message}`))),
    answer: (t: Ticket) => act(async () => last().resolve(t))
  }
}

type Main = ReturnType<typeof fakeMain>
/** Main as the window sees it: the preview API with these tickets, and Start, Resume and what main sends in the test's hands. */
function fakeMain(o: { tickets: Ticket[]; running?: string[]; layout?: Appearance['layout']; claude?: Partial<ClaudeInfo> }) {
  const preview = createPreviewApi({ inboxDelayMs: 0 })
  const settings = fakeSettings(settingsWith(o.layout))
  const start = calls()
  const resume = calls()
  const lookAtFolder = vi.fn<(id: string) => Promise<FolderLook>>().mockRejectedValue(new Error('nobody knows'))
  const restores: Array<{ resolve(r: RestoreResult<Ticket>): void; reject(e: Error): void }> = []
  const restore = vi.fn<(id: string, seal: string) => Promise<RestoreResult<Ticket>>>(() => new Promise((resolve, reject) => void restores.push({ resolve, reject })))
  const on = {
    running: new Set<(ids: string[]) => void>(),
    data: new Set<(id: string, d: string, seq: number) => void>(),
    begun: new Set<(id: string) => void>(),
    failed: new Set<(id: string, p: StartProblem) => void>(),
    select: new Set<(id: string, opts?: { terminal?: boolean }) => void>(),
    notice: new Set<(id: string, m: string) => void>()
  }
  const sub =
    <T,>(set: Set<T>) =>
    (cb: T): (() => void) => {
      set.add(cb)
      return () => void set.delete(cb)
    }
  let claude: ClaudeInfo = { binary: '/bin/claude', version: '2.1.355', caps: null, ...o.claude }
  const claudeInfo = vi.fn<(recheck?: boolean) => Promise<ClaudeInfo>>(async () => claude)
  const api = {
    ...preview,
    tickets: { ...preview.tickets, list: async () => o.tickets, start: start.fn, resume: resume.fn, lookAtFolder, restore, onStartFailed: sub(on.failed) },
    events: { ...preview.events, read: async () => [] },
    terminal: {
      write: vi.fn(),
      resize: vi.fn(),
      scrollback: async () => ({ text: '', seq: 0 }),
      onData: sub(on.data),
      onBegun: sub(on.begun),
      running: async () => o.running ?? [],
      prefillPending: async () => false,
      onRunningChanged: sub(on.running)
    },
    settings: { ...preview.settings, read: settings.read, patch: settings.patch, notices: async () => [] },
    system: { ...preview.system, claudeInfo, onSelectTicket: sub(on.select), onNotice: sub(on.notice) }
  }
  setApi(api as unknown as TdApi)
  return {
    start,
    resume,
    lookAtFolder,
    restore: { fn: restore, answer: (r: RestoreResult<Ticket>) => act(async () => restores.at(-1)!.resolve(r)), fail: (m: string) => act(async () => restores.at(-1)!.reject(new Error(m))) },
    claudeInfo,
    claudeIs: (next: Partial<ClaudeInfo>): void => void (claude = { ...claude, problem: undefined, ...next }),
    running: (ids: string[]) => act(async () => on.running.forEach((cb) => cb(ids))),
    begun: (id: string) => act(async () => on.begun.forEach((cb) => cb(id))),
    output: (id: string, text: string) => act(async () => on.data.forEach((cb) => cb(id, text, 1))),
    startFailed: (id: string, p: StartProblem) => act(async () => on.failed.forEach((cb) => cb(id, p))),
    notice: (id: string, text: string) => act(async () => on.notice.forEach((cb) => cb(id, text))),
    alertClick: (id: string) => act(async () => on.select.forEach((cb) => cb(id, { terminal: true })))
  }
}

async function openApp(o: Parameters<typeof fakeMain>[0], select?: string): Promise<Main> {
  const main = fakeMain(o)
  await act(async () => void render(<App />))
  if (select !== undefined) await act(async () => useUi.getState().select(select))
  return main
}

const click = (el: HTMLElement): Promise<void> =>
  act(async () => {
    el.focus()
    fireEvent.click(el)
  })
const pressJ = (): void => act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
/** In the ticket header, not in the dialog. */
const header = () => within(document.querySelector('.dash-actions') as HTMLElement)
const dialog = () => within(screen.getByRole('dialog'))
const terminal = (): HTMLElement => screen.getByRole('region', { name: 'Terminal' })
const inTerminal = () => within(terminal())
const toast = (): HTMLElement | null => document.querySelector('.toast')
/** What a person can see and a screen reader announces: not in the face Flip hides, which is inert. */
const visibleAlerts = (): string =>
  screen
    .queryAllByRole('alert')
    .filter((el) => el.closest('[inert]') === null)
    .map((el) => el.textContent ?? '')
    .join('\n')

async function pressStart(): Promise<void> {
  await click(header().getByRole('button', { name: 'Start' }))
  await click(dialog().getByRole('button', { name: 'Start' }))
}
const pressResume = (): Promise<void> => click(header().getByRole('button', { name: 'Resume' }))

function narrowWindow(): void {
  window.matchMedia = ((query: string) => ({
    matches: query.includes('max-width: 899px'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  })) as unknown as typeof window.matchMedia
}

beforeEach(() => {
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
  useUi.setState(useUi.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'matchMedia')
})

const LAYOUTS: Array<Appearance['layout']> = ['dashboard-first', 'side-by-side', 'flip']
const GONE = 'The working folder is gone: /work/app/.claude/worktrees/A'

describe('a Start or Resume that fails says why, where the session would be', () => {
  it.each(LAYOUTS)('%s: a failed Start', async (layout) => {
    const main = await openApp({ tickets: [ticket('A')], layout }, 'A')
    await pressStart()
    // Nothing is left to cancel: the dialog is gone at once, and the start-up view covers the wait.
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(inTerminal().getByText('Starting Claude Code')).toBeTruthy()
    await main.start.fail('Setup command failed:\nnpm ci\nENOTFOUND registry')
    expect(visibleAlerts()).toContain("Couldn't start Claude Code")
    expect(visibleAlerts()).toContain('Setup command failed:\nnpm ci\nENOTFOUND registry')
    expect(terminal().closest('[inert]')).toBeNull()
    expect(inTerminal().queryByText('Starting Claude Code')).toBeNull()
    // It is on screen already.
    expect(toast()).toBeNull()
  })

  it.each(LAYOUTS)('%s: a failed Resume', async (layout) => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })], layout }, 'A')
    await pressResume()
    await main.resume.fail(GONE)
    expect(visibleAlerts()).toContain("Couldn't resume")
    expect(visibleAlerts()).toContain('The working folder is gone')
    expect(inTerminal().queryByText('Session not running')).toBeNull()
    expect(toast()).toBeNull()
  })

  it('the reason begins with its own words, not with the name of an error class', async () => {
    const main = await openApp({ tickets: [ticket('A')] }, 'A')
    await pressStart()
    await main.start.fail('That branch is checked out in your main folder.', 'WorkspaceError')
    expect(visibleAlerts()).toBe("Couldn't start Claude CodeThat branch is checked out in your main folder.")
  })

  it('Flip: after a failed Start the shortcut still switches back', async () => {
    const main = await openApp({ tickets: [ticket('A')], layout: 'flip' }, 'A')
    await pressStart()
    await main.start.fail('Setup command failed: npm ci')
    expect(useUi.getState().flipView).toBe('terminal')
    pressJ()
    expect(useUi.getState().flipView).toBe('dashboard')
  })

  it('folded, the bar says it in a line, and opens on the reason', async () => {
    const main = await openApp({ tickets: [ticket('A')] }, 'A')
    await pressStart()
    pressJ()
    expect(useUi.getState().terminalCollapsed).toBe(true)
    await main.start.fail('Setup command failed: npm ci')
    expect(visibleAlerts()).toContain("Couldn't start. Open to see why.")
    await click(inTerminal().getByRole('button', { name: 'Show terminal' }))
    expect(visibleAlerts()).toContain('Setup command failed: npm ci')
    expect(visibleAlerts()).not.toContain('Open to see why')
  })

  it('in a narrow window it shows at once, and a bar closed meanwhile says it, and opens on the reason', async () => {
    narrowWindow()
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    await main.resume.fail('Claude Code is not usable')
    expect(visibleAlerts()).toContain('Claude Code is not usable')
    await click(inTerminal().getByRole('button', { name: 'Try again' }))
    const bar = inTerminal().getByRole('button', { name: /Claude Code/ })
    await click(bar)
    await main.resume.fail(GONE)
    expect(bar.textContent).toContain("Couldn't resume. Open to see why.")
    expect(visibleAlerts()).toContain("Couldn't resume. Open to see why.")
    await click(bar)
    expect(bar.textContent).not.toContain('Open to see why')
    expect(inTerminal().getByText(GONE)).toBeTruthy()
  })

  it("one ticket's Resume error does not show on another ticket", async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' }), ticket('B', { sessionId: 's2' })] }, 'A')
    await click(inTerminal().getByRole('button', { name: 'Resume' }))
    await main.resume.fail('The working folder is gone: /work/a')
    expect(terminal().textContent).toContain('/work/a')
    await act(async () => useUi.getState().select('B'))
    expect(terminal().textContent).not.toContain('/work/a')
    // It waits there for A.
    await act(async () => useUi.getState().select('A'))
    expect(terminal().textContent).toContain('/work/a')
  })

  it('also when Claude Code ends at once, after the call was answered', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    await main.running(['A'])
    await main.resume.answer(ticket('A', { sessionId: 's', updatedAt: 2 }))
    await main.output('A', 'No conversation found')
    await main.startFailed('A', { message: 'No conversation found with session ID: s' })
    await main.running([])
    expect(visibleAlerts()).toContain("Couldn't resume")
    expect(visibleAlerts()).toContain('No conversation found with session ID: s')
  })
})

describe('a Resume whose folder is gone', () => {
  const SEAL = 'a'.repeat(64)
  const FOLDER: Restorable = { is: 'gone', seal: SEAL, way: 'listed', folder: '.claude/worktrees/A', branch: 'a-title', commit: { id: 'a1b2c3d', at: 1 }, staged: 2 }
  const started = ticket('A', { sessionId: 's', repoPath: '/work/app', worktreePath: '/work/app/.claude/worktrees/A', branch: 'a-title', startMode: 'new-branch' })
  const panel = (): string => inTerminal().getByRole('region', { name: 'Reason' }).textContent ?? ''
  const button = (name: string): HTMLButtonElement => inTerminal().getByRole('button', { name })
  const buttons = (): string[] => [...document.querySelectorAll('.term-problem-actions button')].map((b) => b.textContent ?? '')
  async function gone(folder: FolderLook, layout?: Appearance['layout']): Promise<Main> {
    const main = await openApp({ tickets: [started], ...(layout && { layout }) }, 'A')
    main.lookAtFolder.mockResolvedValue(folder)
    await pressResume()
    await main.resume.fail(GONE)
    return main
  }

  it.each(LAYOUTS)('%s: says what comes back, and makes nothing before the click', async (layout) => {
    const main = await gone(FOLDER, layout)
    expect(visibleAlerts()).toContain("This ticket's folder is gone: .claude/worktrees/A")
    expect(panel()).toContain('the branch a-title with its last commit')
    expect(buttons()).toEqual(['Restore and resume', 'Start again', 'Dismiss'])
    expect(main.restore.fn).not.toHaveBeenCalled()
    expect(main.start.fn).not.toHaveBeenCalled()
  })

  it('one that git was stopped in is looked at too, and nothing is offered but the way out', async () => {
    const main = await openApp({ tickets: [started] }, 'A')
    main.lookAtFolder.mockResolvedValue({ is: 'blocked', why: 'half-made', path: '/work/app/.claude/worktrees/A', commands: ["rm -r '/work/app/.claude/worktrees/A'"] })
    await pressResume()
    await main.resume.fail('The working folder is only half made: /work/app/.claude/worktrees/A')
    expect(panel()).toContain("rm -r '/work/app/.claude/worktrees/A'")
    expect(buttons()).toEqual(['Try again', 'Dismiss'])
  })

  it('one click makes it again and resumes, with what was shown; the start-up view covers it, and a session that comes up gets the keyboard as after Resume', async () => {
    const main = await gone(FOLDER)
    await click(button('Restore and resume'))
    expect(main.restore.fn.mock.calls).toEqual([['A', SEAL]])
    expect(inTerminal().getByText('Starting Claude Code')).toBeTruthy()
    expect(inTerminal().queryByRole('button', { name: 'Restore and resume' })).toBeNull()
    await main.running(['A'])
    await main.restore.answer({ ok: true, ticket: { ...started, updatedAt: 2 } })
    await main.output('A', 'hi')
    expect(visibleAlerts()).toBe('')
    expect(useUi.getState().tickets['A']?.updatedAt).toBe(2)
    expect(main.resume.fn).toHaveBeenCalledOnce()
    expect(document.activeElement?.closest('.xterm')).toBeTruthy()
  })

  it('shows the new facts when anything has changed, and the next click carries those', async () => {
    const main = await gone(FOLDER)
    await click(button('Restore and resume'))
    await main.restore.answer({ ok: false, folder: { ...FOLDER, seal: 'b'.repeat(64), way: 'branch', staged: 0, commit: { id: 'd4e5f6a', at: 1 }, lastSeen: { id: 'a1b2c3d', isIn: false } } })
    expect(panel()).toContain('The app last saw it at a1b2c3d. It is now at d4e5f6a, and a1b2c3d is not in it.')
    await click(button('Restore and resume'))
    expect(main.restore.fn).toHaveBeenLastCalledWith('A', 'b'.repeat(64))
  })

  it('a setup command that fails is said as for any Resume, and Try again resumes in the folder that is there', async () => {
    const main = await gone(FOLDER)
    await click(button('Restore and resume'))
    await main.restore.fail('Setup command failed:\nnpm ci')
    expect(visibleAlerts()).toBe("Couldn't resumeSetup command failed:\nnpm ci")
    await click(button('Try again'))
    expect(main.resume.fn).toHaveBeenCalledTimes(2)
    expect(main.restore.fn).toHaveBeenCalledOnce()
  })

  it('marked done while main looks, nothing is told; and marked done meanwhile a restore is no failure', async () => {
    const main = await openApp({ tickets: [started] }, 'A')
    let answer: (f: FolderLook) => void = () => undefined
    main.lookAtFolder.mockReturnValue(new Promise((r) => (answer = r)))
    await pressResume()
    await main.resume.fail(GONE)
    expect(inTerminal().getByText('Starting Claude Code')).toBeTruthy()
    await act(async () => useUi.getState().upsertTicket({ ...started, done: true }))
    await act(async () => answer(FOLDER))
    expect(visibleAlerts()).toBe('')
    expect(inTerminal().queryByText('Starting Claude Code')).toBeNull()
    main.lookAtFolder.mockResolvedValue(FOLDER)
    await act(async () => void click(inTerminal().getByRole('button', { name: 'Resume' })))
    await main.resume.fail(GONE)
    await click(button('Restore and resume'))
    await main.restore.fail(START_CANCELLED)
    expect(visibleAlerts()).toBe('')
  })

  it.each([
    ['on the branch it has', FOLDER, { mode: 'existing-branch', branch: 'a-title' }],
    ['on a new one, where that is gone', { is: 'blocked', why: 'no-commit', branch: 'a-title' } as FolderLook, { mode: 'new-branch', branch: 'a-title-a' }]
  ])('Start again begins a new conversation %s', async (_n, folder, asks) => {
    const main = await gone(folder)
    await click(button('Start again'))
    await click(dialog().getByRole('button', { name: 'Start' }))
    expect(main.start.fn).toHaveBeenCalledWith('A', { ...asks, repoPath: '/work/app' })
  })

  it('that is back by then is resumed as ever', async () => {
    const main = await gone({ is: 'there' })
    expect(panel()).toBe('The folder is there again, so nothing was made. Resume goes on in it.')
    expect(buttons()).toEqual(['Resume', 'Dismiss'])
    await click(button('Resume'))
    expect(main.resume.fn).toHaveBeenCalledTimes(2)
  })

  it('beside another ticket it stands in its own column', async () => {
    const main = await openApp({ tickets: [started, ticket('B', { sessionId: 's2' })] }, 'B')
    await act(async () => useUi.setState({ room: 3 } as never))
    await act(async () => useUi.getState().openBeside('A'))
    main.lookAtFolder.mockResolvedValue(FOLDER)
    const column = document.querySelector<HTMLElement>('.column[data-ticket="A"]')
    if (!column) throw new Error('no column')
    await click(within(column).getByRole('button', { name: 'Resume' }))
    await main.resume.fail(GONE)
    const now = document.querySelector<HTMLElement>('.column[data-ticket="A"]')!
    expect(within(now).getByRole('button', { name: 'Restore and resume' })).toBeTruthy()
    expect(document.querySelector('.column[data-ticket="B"] .term-problem')).toBeNull()
  })
})

describe('a failure that is out of sight is a notice with the ticket key', () => {
  it('another ticket is on screen: the first line of the reason', async () => {
    const main = await openApp({ tickets: [ticket('ABC-1'), ticket('ABC-2', { sessionId: 's' })] }, 'ABC-1')
    await pressStart()
    await act(async () => useUi.getState().select('ABC-2'))
    await main.start.fail('Setup command failed:\nnpm ci')
    expect(toast()?.querySelector('span')?.textContent).toBe("ABC-1 couldn't start: Setup command failed")
    expect(visibleAlerts()).toContain("ABC-1 couldn't start: Setup command failed")

    await pressResume()
    await act(async () => useUi.getState().select('ABC-1'))
    await main.resume.fail(GONE)
    // One after the other: nobody has dismissed the first.
    await click(within(toast()!).getByRole('button', { name: 'Dismiss' }))
    expect(toast()?.querySelector('span')?.textContent).toBe(`ABC-2 couldn't resume: ${GONE}`)
    // The other one's reason is still in its own terminal area.
    expect(terminal().textContent).toContain('npm ci')
  })

  it.each([
    ['its dashboard', () => pressJ()],
    ['Settings', () => void fireEvent.click(screen.getByRole('button', { name: 'Settings' }))]
  ])('Flip shows %s by then', async (_n, leave) => {
    const main = await openApp({ tickets: [ticket('A')], layout: 'flip' }, 'A')
    await pressStart()
    await act(async () => leave())
    expect(terminal().closest('[inert]')).not.toBeNull()
    await main.start.fail('Setup command failed: npm ci')
    expect(visibleAlerts()).toContain("A couldn't start: Setup command failed: npm ci")
  })
})

describe('the notice about a failure', () => {
  /** A's Start failed while B was on screen. */
  async function noticed(): Promise<Main> {
    const main = await openApp({ tickets: [ticket('A'), ticket('B')] }, 'A')
    await pressStart()
    await act(async () => useUi.getState().select('B'))
    await main.start.fail('Setup command failed: npm ci')
    expect(toast()?.textContent).toContain("A couldn't start")
    return main
  }

  it.each<[string, (main: Main) => Promise<void> | void]>([
    ['it is dismissed', () => click(inTerminal().getByRole('button', { name: 'Dismiss' }))],
    ['it is tried again', async () => {
      await click(inTerminal().getByRole('button', { name: 'Try again' }))
      await click(dialog().getByRole('button', { name: 'Start' }))
    }],
    ['its session comes up', (main) => main.running(['A'])]
  ])('goes away with the problem, when %s', async (_n, end) => {
    const main = await noticed()
    await act(async () => useUi.getState().select('A'))
    expect(toast()).not.toBeNull()
    await end(main)
    expect(toast()).toBeNull()
  })

  it('stays while the problem of another ticket goes, and one about something else stays anyway', async () => {
    const main = await noticed()
    await main.startFailed('B', { message: 'No' })
    await act(async () => useUi.getState().setStartProblem('B', null))
    expect(toast()?.textContent).toContain("A couldn't start")
    await main.notice('', 'Claude Code updated.')
    await act(async () => useUi.getState().setStartProblem('A', null))
    expect(toast()?.textContent).toContain('Claude Code updated.')
  })
})

describe('Mark done during a start', () => {
  it.each(['A', 'B'])('is no failure: with %s on screen, only the start-up view ends', async (onScreen) => {
    const main = await openApp({ tickets: [ticket('A'), ticket('B')] }, 'A')
    await pressStart()
    await act(async () => useUi.getState().select(onScreen))
    await main.start.fail(START_CANCELLED)
    await act(async () => useUi.getState().select('A'))
    expect(visibleAlerts()).toBe('')
    expect(toast()).toBeNull()
    expect(inTerminal().queryByText('Starting Claude Code')).toBeNull()
    expect(inTerminal().getByText('Start this ticket to open Claude Code here.')).toBeTruthy()
  })
})

describe('after a failure', () => {
  it.each(LAYOUTS)('%s: Try again after a Start opens the dialog with the same choices', async (layout) => {
    const main = await openApp({ tickets: [ticket('A')], layout }, 'A')
    await click(header().getByRole('button', { name: 'Start' }))
    await click(dialog().getByRole('radio', { name: /Existing branch or PR/ }))
    fireEvent.change(dialog().getByLabelText(/Branch name or PR branch/), { target: { value: 'feature/x' } })
    await click(dialog().getByRole('button', { name: 'Start' }))
    const asked = main.start.fn.mock.calls[0]
    expect(asked).toEqual(['A', { mode: 'existing-branch', branch: 'feature/x', repoPath: '/work/app' }])
    await main.start.fail('Branch feature/x not found locally or on origin')

    await click(inTerminal().getByRole('button', { name: 'Try again' }))
    // In reach: neither in a hidden face nor painted in the terminal's own theme.
    expect(screen.getByRole('dialog').closest('[inert], .drawer')).toBeNull()
    await click(dialog().getByRole('button', { name: 'Start' }))
    expect(main.start.fn.mock.calls[1]).toEqual(asked)
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(visibleAlerts()).toBe('')
    expect(inTerminal().getByText('Starting Claude Code')).toBeTruthy()
  })

  it('Try again after a Resume resumes again', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    await main.resume.fail('Claude Code is not installed')
    await click(inTerminal().getByRole('button', { name: 'Try again' }))
    expect(main.resume.fn).toHaveBeenCalledTimes(2)
    expect(visibleAlerts()).toBe('')
    expect(inTerminal().getByText('Starting Claude Code')).toBeTruthy()
  })

  it('a working folder that is gone has Start again, which opens the dialog on the branch the ticket works on', async () => {
    const worked = ticket('A', { sessionId: 's', repoPath: '/work/app', worktreePath: '/work/app/.claude/worktrees/A', branch: 'a-mine', startMode: 'new-branch' })
    const main = await openApp({ tickets: [worked] }, 'A')
    await pressResume()
    await main.resume.fail(GONE)
    expect(inTerminal().queryByRole('button', { name: 'Try again' })).toBeNull()
    await click(inTerminal().getByRole('button', { name: 'Start again' }))
    await click(dialog().getByRole('button', { name: 'Start' }))
    expect(main.start.fn).toHaveBeenCalledWith('A', { mode: 'existing-branch', branch: 'a-mine', repoPath: '/work/app' })
  })

  it.each([
    ['in a worktree', { worktreePath: '/work/app/.claude/worktrees/A', branch: 'a-mine', startMode: 'new-branch' }, { mode: 'existing-branch', branch: 'a-mine' }],
    ['without a repo copy', { worktreePath: '/work/app', branch: 'main', startMode: 'no-copy', permissionMode: 'plan' }, { mode: 'no-copy' }]
  ] as const)('a conversation that Claude Code no longer has: Start again beside Try again, for a ticket %s', async (_n, works, asks) => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's', repoPath: '/work/app', ...works })] }, 'A')
    await pressResume()
    await main.startFailed('A', { message: 'No conversation found with session ID: s' })
    expect(inTerminal().getByRole('button', { name: 'Try again' })).toBeTruthy()
    await click(inTerminal().getByRole('button', { name: 'Start again' }))
    expect(dialog().getByText("This starts a new conversation. The old one stays in Claude Code's history.")).toBeTruthy()
    await click(dialog().getByRole('button', { name: 'Start' }))
    expect(main.start.fn).toHaveBeenCalledWith('A', { ...asks, repoPath: '/work/app' })
  })

  it('Start again is not offered for a reason that trying again can solve', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    await main.resume.fail('Claude Code is not installed')
    expect(inTerminal().queryByRole('button', { name: 'Start again' })).toBeNull()
  })

  it('the reason is a region of its own name, which the keyboard reaches and scrolls', async () => {
    const main = await openApp({ tickets: [ticket('A')] }, 'A')
    await pressStart()
    await main.start.fail('Setup command failed: npm ci')
    const reason = inTerminal().getByRole('region', { name: 'Reason' })
    expect(reason.textContent).toBe('Setup command failed: npm ci')
    expect(reason.tabIndex).toBe(0)
  })

  it('Dismiss puts back what was there before', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    await main.resume.fail('Claude Code is not installed')
    await click(inTerminal().getByRole('button', { name: 'Dismiss' }))
    expect(visibleAlerts()).toBe('')
    expect(inTerminal().getByText('Session not running')).toBeTruthy()
  })

  it('a session that comes up takes its place', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    await main.resume.fail('Session already running')
    await main.running(['A'])
    expect(visibleAlerts()).toBe('')
  })
})

describe('while a session starts or runs', () => {
  it('a second Start is not offered', async () => {
    const main = await openApp({ tickets: [ticket('A')] }, 'A')
    await pressStart()
    const button = header().getByRole('button', { name: 'Start' }) as HTMLButtonElement
    expect(button.disabled).toBe(true)
    await click(button)
    expect(screen.queryByRole('dialog')).toBeNull()
    // The process is up and has written, but main has not answered with the ticket yet.
    await main.running(['A'])
    await main.output('A', 'Welcome')
    expect(header().queryByRole('button', { name: 'Start' })).toBeNull()
  })

  it('a second Resume is not offered', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    expect((header().getByRole('button', { name: 'Resume' }) as HTMLButtonElement).disabled).toBe(true)
    expect(inTerminal().queryByRole('button', { name: 'Resume' })).toBeNull()
    expect(main.resume.fn).toHaveBeenCalledOnce()
  })

  it('a session coming up does not take the keyboard from an open dialog', async () => {
    const main = await openApp({ tickets: [ticket('A')] }, 'A')
    await pressStart()
    await click(screen.getByRole('button', { name: 'New ticket' }))
    const title = screen.getByLabelText('Title')
    expect(document.activeElement).toBe(title)
    await main.running(['A'])
    await main.start.answer(ticket('A', { sessionId: 's', updatedAt: 2 }))
    expect(document.activeElement).toBe(title)
  })

  it('nor does a click on an alert, behind an open dialog', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' }), ticket('B')], running: ['A'] }, 'B')
    await click(screen.getByRole('button', { name: 'New ticket' }))
    // On a button of the dialog, so it is not the text field that keeps it.
    const cancel = dialog().getByRole('button', { name: 'Cancel' })
    await act(async () => cancel.focus())
    await main.alertClick('A')
    expect(useUi.getState().selectedId).toBe('A')
    expect(document.activeElement).toBe(cancel)
  })

  it('a ticket opened from the search still gets it', async () => {
    await openApp({ tickets: [ticket('A', { sessionId: 's' }), ticket('B')], running: ['A'] }, 'B')
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    await act(async () => search.focus())
    fireEvent.change(search, { target: { value: 'Title A' } })
    await act(async () => void fireEvent.keyDown(search, { key: 'Enter' }))
    expect(useUi.getState().selectedId).toBe('A')
    expect(document.activeElement?.closest('.xterm')).toBeTruthy()
  })

  const works = (): boolean => document.activeElement?.closest('.xterm') != null

  it.each([
    ['Try again', 'Claude Code is not installed'],
    ['Start again', GONE]
  ])('after %s on a ticket that already has a terminal, that terminal takes it', async (name, reason) => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    await main.resume.fail(reason)
    await click(inTerminal().getByRole('button', { name }))
    if (name === 'Start again') {
      fireEvent.change(dialog().getByLabelText('Branch name'), { target: { value: 'x' } })
      await click(dialog().getByRole('button', { name: 'Start' }))
    }
    expect(works()).toBe(false)
    await main.running(['A'])
    expect(works()).toBe(true)
  })

  it('but not from a dialog, nor for a ticket or a terminal that is not on screen', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' }), ticket('B', { sessionId: 's2' })] }, 'A')
    await pressResume()
    await click(screen.getByRole('button', { name: 'New ticket' }))
    const cancel = dialog().getByRole('button', { name: 'Cancel' })
    await act(async () => cancel.focus())
    await main.running(['A'])
    expect(document.activeElement).toBe(cancel)
    await click(cancel)

    const row = document.querySelector('.ticket-main') as HTMLElement
    await act(async () => row.focus())
    await main.running(['A', 'B'])
    expect(document.activeElement).toBe(row)

    await main.running([])
    await act(async () => useUi.getState().setTerminalCollapsed(true))
    await act(async () => row.focus())
    await main.running(['A'])
    expect(document.activeElement).toBe(row)
  })

  it('a problem that covers the terminal takes it back out, so its buttons are the next Tab', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    await main.running(['A'])
    expect(works()).toBe(true)
    await main.startFailed('A', { message: 'No conversation found with session ID: s' })
    expect(document.activeElement).toBe(inTerminal().getByRole('region', { name: 'Reason' }))
  })

  it('so does opening the folded bar, and choosing a ticket with a terminal; one without leaves it on its row', async () => {
    const reason = (): HTMLElement => inTerminal().getByRole('region', { name: 'Reason' })
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's', updatedAt: 3 }), ticket('B', { updatedAt: 2 }), ticket('C')] }, 'C')
    await main.startFailed('A', { message: 'Why A' })
    await main.startFailed('B', { message: 'Why B', options: { mode: 'new-branch' } })
    const [rowA, rowB] = [...document.querySelectorAll<HTMLElement>('.ticket-main')]
    await click(rowB!)
    expect(reason().textContent).toBe('Why B')
    expect(document.activeElement).toBe(rowB)
    await click(rowA!)
    expect(reason().textContent).toBe('Why A')
    expect(document.activeElement).toBe(reason())

    await click(rowB!)
    pressJ()
    expect(document.activeElement).toBe(inTerminal().getByRole('button', { name: 'Show terminal' }))
    pressJ()
    expect(document.activeElement).toBe(reason())
  })

  it('and leaves it anywhere else', async () => {
    const main = await openApp({ tickets: [ticket('A', { sessionId: 's' })] }, 'A')
    await pressResume()
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    await act(async () => search.focus())
    await main.startFailed('A', { message: 'No' })
    expect(document.activeElement).toBe(search)
  })

  it('with nothing else in use, the terminal takes it', async () => {
    const main = await openApp({ tickets: [ticket('A')] }, 'A')
    await pressStart()
    await main.running(['A'])
    await main.start.answer(ticket('A', { sessionId: 's', updatedAt: 2 }))
    expect(document.activeElement?.closest('.xterm')).toBeTruthy()
  })
})

describe('a done ticket that is resumed', () => {
  it('comes back into the open list', async () => {
    const done = ticket('A', { sessionId: 's', done: true })
    const main = await openApp({ tickets: [done] }, 'A')
    await pressResume()
    await main.running(['A'])
    await main.resume.answer({ ...done, done: false, updatedAt: 2 })
    const ask: TdEvent = { kind: 'permission-request', at: 3, sessionId: 's', tool: 'Bash' }
    await act(async () => useUi.getState().appendEvent('A', ask))
    expect(document.querySelectorAll('.ticket-row')).toHaveLength(1)
    expect(nextNeedsYou(useUi.getState(), null)).toBe('A')
  })
})

describe('Claude Code that is reported as missing', () => {
  const missing = { binary: null, version: null, problem: 'Claude Code is not installed' }
  const focusWindow = (): Promise<void> => act(async () => void fireEvent.focus(window))

  it('is looked for again when the window gets the focus, until it is there', async () => {
    const main = await openApp({ tickets: [ticket('A')], claude: missing }, 'A')
    expect(visibleAlerts()).toContain('Claude Code is not installed')
    await focusWindow()
    expect(main.claudeInfo).toHaveBeenCalledTimes(2)
    // Not main's cached answer.
    expect(main.claudeInfo).toHaveBeenLastCalledWith(true)
    expect(visibleAlerts()).toContain('Claude Code is not installed')

    main.claudeIs({ binary: '/bin/claude', version: '2.1.355' })
    await focusWindow()
    expect(visibleAlerts()).toBe('')
    expect(screen.getByText('Claude Code 2.1.355')).toBeTruthy()
    expect((header().getByRole('button', { name: 'Start' }) as HTMLButtonElement).disabled).toBe(false)
    await focusWindow()
    expect(main.claudeInfo).toHaveBeenCalledTimes(3)
  })

  it('is not asked for while it is there', async () => {
    const main = await openApp({ tickets: [ticket('A')] }, 'A')
    await focusWindow()
    expect(main.claudeInfo).toHaveBeenCalledOnce()
  })
})

describe('a ticket without a session has the page for itself', () => {
  const SESSION = { sessionId: 's' }
  const isFolded = (): boolean => terminal().classList.contains('is-collapsed')
  const input = (): Element | null => document.querySelector('.xterm textarea')

  it.each(['dashboard-first', 'side-by-side'] as const)('%s: the terminal is a bar that says how to open it; Start opens it', async (layout) => {
    const main = await openApp({ tickets: [ticket('A'), ticket('B', SESSION)], running: ['B'], layout }, 'A')
    expect(isFolded()).toBe(true)
    expect(screen.queryByRole('separator', { name: /terminal/ })).toBeNull()
    expect(inTerminal().getByRole('button', { name: 'Show terminal' }).textContent).toMatch(/(⌘|Ctrl )J open/)
    expect(document.querySelector('.term-folded') !== null).toBe(layout === 'side-by-side')
    await pressStart()
    expect(isFolded()).toBe(false)
    expect(inTerminal().getByText('Starting Claude Code')).toBeTruthy()
    await main.running(['A', 'B'])
    await main.start.answer(ticket('A', SESSION))
    expect(isFolded()).toBe(false)
    expect(document.activeElement).toBe(input())
  })

  it('a session that is there at once, with the terminal that opens for it, gets the keyboard too', async () => {
    await openApp({ tickets: [ticket('A')] }, 'A')
    // In one go, as in the demo: the terminal opens and has its session before anything of it is drawn.
    act(() => {
      useUi.getState().markStarting('A')
      useUi.getState().showTerminal('A')
      useUi.getState().setRunning(['A'])
      useUi.getState().upsertTicket(ticket('A', SESSION))
    })
    expect(isFolded()).toBe(false)
    expect(document.activeElement).toBe(input())
  })

  it('Flip: it shows the page, though the terminal of the ticket before was open', async () => {
    await openApp({ tickets: [ticket('A'), ticket('B', SESSION)], running: ['B'], layout: 'flip' }, 'B')
    pressJ()
    expect(document.querySelector('.flip-terminal')).toBeTruthy()
    await act(async () => useUi.getState().select('A'))
    expect(document.querySelector('.flip-dashboard')).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'Dashboard' }).getAttribute('aria-checked')).toBe('true')
    expect(document.querySelector('.term-slot')?.hasAttribute('inert')).toBe(true)
    expect(document.querySelector('main')?.hasAttribute('inert')).toBe(false)
    // By hand it opens, and "Hide terminal" brings the page back.
    pressJ()
    expect(document.querySelector('.flip-terminal')).toBeTruthy()
    await click(inTerminal().getByRole('button', { name: 'Hide terminal' }))
    expect(document.querySelector('.flip-dashboard')).toBeTruthy()
  })

  it('it folds by itself without taking the keyboard, and the next session gets it as before', async () => {
    await openApp({ tickets: [ticket('A'), ticket('B', SESSION)], running: ['B'] }, 'B')
    const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row-id="${id}"] .ticket-main`)!
    await click(row('A'))
    expect(isFolded()).toBe(true)
    expect(document.activeElement).toBe(row('A'))
    await click(row('B'))
    expect(isFolded()).toBe(false)
    expect(document.activeElement).toBe(input())
  })

  it('a failed start folds with its reason, and the keyboard goes to the button that opens it', async () => {
    const main = await openApp({ tickets: [ticket('A')] }, 'A')
    await pressStart()
    await main.start.fail('Setup command failed')
    expect(isFolded()).toBe(false)
    await click(inTerminal().getByRole('button', { name: 'Dismiss' }))
    expect(isFolded()).toBe(true)
    expect(document.activeElement).toBe(inTerminal().getByRole('button', { name: 'Show terminal' }))
  })

  it('a terminal that was opened by hand stays open when a reason is dismissed, and nothing takes the keyboard later', async () => {
    const main = await openApp({ tickets: [ticket('A'), ticket('B', SESSION)], running: ['B'] }, 'A')
    pressJ()
    expect(isFolded()).toBe(false)
    await pressStart()
    await main.start.fail('Setup command failed')
    await click(inTerminal().getByRole('button', { name: 'Dismiss' }))
    expect(isFolded()).toBe(false)
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    act(() => search.focus())
    await act(async () => useUi.getState().select('B'))
    expect(document.activeElement).toBe(search)
  })
})
