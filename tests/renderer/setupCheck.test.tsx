// What the first screen says of git, Claude Code and the sign-in, and that the app only copies what helps.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ClaudeInfo, TdApi } from '@shared/ipc'
import type { SetupCheck, SetupCommand } from '@shared/setupCheck'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { forgetSetup } from '../../src/renderer/src/onboarding/setupStore'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const ALL: SetupCheck = { isMac: true, git: 'found', claude: { is: 'found', version: '2.1.358' }, signedIn: 'yes' }
const NOTHING: SetupCheck = { isMac: true, git: 'missing', claude: { is: 'missing' }, signedIn: 'later' }
const infoOf = ({ claude }: SetupCheck): ClaudeInfo =>
  claude.is === 'found'
    ? { binary: '/bin/claude', version: claude.version, caps: null }
    : claude.is === 'old'
      ? { binary: '/bin/claude', version: claude.version, caps: null, problem: `Update Claude Code to ${claude.needs} or newer` }
      : { binary: null, version: null, caps: null, problem: 'Claude Code is not installed' }

let now: SetupCheck
let look: ReturnType<typeof vi.fn<(again?: boolean) => Promise<SetupCheck>>>
let copy: ReturnType<typeof vi.fn<(command: SetupCommand) => Promise<void>>>
let claudeInfo: ReturnType<typeof vi.fn<(recheck?: boolean) => Promise<ClaudeInfo>>>

/** The app as somebody has it who has just downloaded it; `hasTickets`: later. */
async function open(check: SetupCheck, o: { hasTickets?: boolean } = {}): Promise<TdApi> {
  now = check
  look = vi.fn(async () => now)
  copy = vi.fn(async () => undefined)
  claudeInfo = vi.fn(async () => infoOf(now))
  const base = createPreviewApi({ inboxDelayMs: 0, empty: !o.hasTickets })
  const api: TdApi = { ...base, system: { ...base.system, claudeInfo }, setup: { look, copy } }
  setApi(api)
  await act(async () => void render(<App />))
  return api
}
const main = () => within(screen.getByRole('main'))
const needs = () => within(main().getByRole('group', { name: 'What the app needs' }))
const lines = (): string[] => needs().getAllByRole('listitem').map((li) => li.textContent ?? '')
const press = (el: HTMLElement): Promise<void> => act(async () => (el.focus(), void fireEvent.click(el)))
const comeBack = (): Promise<void> => act(async () => void fireEvent.focus(window))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance'] })
  useUi.setState(useUi.getInitialState(), true)
  forgetSetup()
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the welcome', () => {
  it('has one quiet line when all of it is there', async () => {
    await open(ALL)
    expect(main().getByText('Git and Claude Code 2.1.358 are ready.')).toBeTruthy()
    expect(main().queryByRole('group', { name: 'What the app needs' })).toBeNull()
    expect(main().queryByRole('button', { name: /Copy|Check again/ })).toBeNull()
  })

  // The window does not lay anything out here: what stands where is looked at in the preview.
  it('keeps the picture unseen while it looks, shows it when all is there, and gives its place to the list when something is missing', async () => {
    await open(ALL)
    expect(document.querySelector('.welcome-picture')?.className).not.toContain('is-looking')
    cleanup()
    forgetSetup()
    await open(NOTHING)
    expect(document.querySelector('.welcome-picture')).toBeNull()
    cleanup()
    forgetSetup()
    const api = createPreviewApi({ inboxDelayMs: 0, empty: true })
    setApi({ ...api, setup: { look: () => new Promise(() => undefined), copy: async () => undefined } })
    await act(async () => void render(<App />))
    expect(document.querySelector('.welcome-picture')?.className).toContain('is-looking')
  })

  it('says of each of the three how it is, in words and with a sign, and has the one command that helps', async () => {
    await open(NOTHING)
    const [git, claude, signedIn] = lines()
    expect(git).toMatch(/^✗\s*Git\s*not installed/)
    expect(git).toContain('xcode-select --install')
    expect(git).toContain("Apple's own installer opens.")
    expect(claude).toMatch(/^✗\s*Claude Code\s*not installed/)
    expect(claude).toContain('curl -fsSL https://claude.ai/install.sh | bash')
    expect(claude).toContain('Paste it in Terminal.')
    expect(signedIn).toMatch(/^–\s*Signed in\s*checked once Claude Code is there$/)
    // The signs are for the eye: the words beside them say it.
    expect(needs().getAllByText('✗').every((el) => el.getAttribute('aria-hidden') === 'true')).toBe(true)
  })

  it.each<[string, Partial<SetupCheck>, number, RegExp, SetupCommand | undefined]>([
    ['an old Claude Code', { claude: { is: 'old', version: '2.1.100', needs: '2.1.259' }, signedIn: 'later' }, 1, /too old \(2\.1\.100\).*claude update.*The app needs 2\.1\.259 or newer/, 'update'],
    ['one that does not say its version', { claude: { is: 'unreadable' }, signedIn: 'later' }, 1, /found, but it does not say its version/, undefined],
    ['nobody signed in', { signedIn: 'no' }, 2, /Signed in\s*not yet.*claude auth login.*API key or another provider/, 'signIn'],
    ['a sign-in that could not be checked', { signedIn: 'unknown' }, 2, /could not be checked.*You can go on/, undefined],
    ['git that could not be looked for', { git: 'unknown' }, 0, /could not be checked.*You can go on/, undefined],
    ['git missing on Linux', { isMac: false, git: 'missing' }, 0, /not installed.*with your system's package manager/, undefined]
  ])('%s', async (_n, over, at, words, command) => {
    await open({ ...ALL, ...over })
    const line = needs().getAllByRole('listitem')[at]!
    expect(line.textContent?.replaceAll('\n', ' ')).toMatch(words)
    const button = within(line).queryByRole('button', { name: /^Copy/ })
    expect(button === null).toBe(command === undefined)
    if (button) await press(button)
    expect(copy.mock.calls).toEqual(command ? [[command]] : [])
    // The others are said to be there.
    expect(needs().getAllByText('✓').length).toBe(at === 1 ? 1 : 2)
  })

  it('on Linux it says "a terminal"', async () => {
    await open({ ...NOTHING, isMac: false })
    expect(lines()[1]).toContain('Paste it in a terminal.')
  })

  it('a press on Copy copies, says so, and does nothing else; the two buttons have names of their own', async () => {
    await open(NOTHING)
    await press(needs().getByRole('button', { name: 'Copy install command for Git' }))
    expect(copy.mock.calls).toEqual([['git']])
    expect(needs().getByRole('status').textContent).toBe('Copied. Paste it in Terminal, then come back.')
    await press(needs().getByRole('button', { name: 'Copy install command for Claude Code' }))
    expect(copy.mock.calls).toEqual([['git'], ['install']])
    expect(look).toHaveBeenCalledTimes(1)
  })

  it('one that could not be copied is said, and can be marked by hand', async () => {
    await open(NOTHING)
    copy.mockRejectedValue(new Error('no clipboard'))
    await press(needs().getByRole('button', { name: 'Copy install command for Git' }))
    expect(needs().getByRole('alert').textContent).toBe('It could not be copied. Mark the command and copy it yourself.')
  })

  it('"Check again" looks anew, and Start is free once Claude Code is there', async () => {
    await open(NOTHING)
    expect(useUi.getState().claudeProblem).toBe('Claude Code is not installed')
    now = { ...ALL, signedIn: 'no' }
    await press(needs().getByRole('button', { name: 'Check again' }))
    expect(look.mock.lastCall).toEqual([true])
    expect(lines()[1]).toMatch(/Claude Code\s*found, version 2\.1\.358/)
    expect(useUi.getState().claudeProblem).toBeNull()
    // The bar at the bottom knows it too.
    expect(screen.getByText('Claude Code 2.1.358')).toBeTruthy()
    expect(screen.queryByText(/Starting tickets is turned off/)).toBeNull()
  })

  it('the keyboard is not lost when the button goes, as all of it is there', async () => {
    await open({ ...ALL, signedIn: 'no' })
    now = ALL
    await press(needs().getByRole('button', { name: 'Check again' }))
    expect(document.activeElement?.textContent).toBe('Git and Claude Code 2.1.358 are ready.')
  })

  it('a look that fails says so, and can be tried again', async () => {
    await open(NOTHING)
    look.mockRejectedValueOnce(new Error('x'))
    await press(needs().getByRole('button', { name: 'Check again' }))
    expect(needs().getByRole('alert').textContent).toBe('The app could not look. Try again.')
    await press(needs().getByRole('button', { name: 'Check again' }))
    expect(needs().queryByRole('alert')).toBeNull()
  })

  it('"It is somewhere else" leads to the field in Settings that has its path', async () => {
    await open(NOTHING)
    await press(needs().getByRole('button', { name: 'It is somewhere else' }))
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('textbox', { name: /Binary override/ })))
  })

  it('what is missing holds up neither a repo nor a ticket, and stands on the page once', async () => {
    await open(NOTHING)
    for (const name of ['Add a repo', 'New ticket']) expect((main().getByRole('button', { name }) as HTMLButtonElement).disabled).toBe(false)
    // The check is on this page: nothing has to lead to it, or say it once more.
    expect(screen.queryByText(/Starting tickets is turned off/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'See what is missing' })).toBeNull()
  })
})

describe('coming back to the window', () => {
  it('looks anew while something is missing, at most once in five seconds', async () => {
    await open(NOTHING)
    vi.advanceTimersByTime(4_000)
    await comeBack()
    expect(look).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(2_000)
    await comeBack()
    await comeBack()
    expect(look.mock.calls).toEqual([[false], [true]])
    // It is the one look: nobody asks for Claude Code beside it.
    expect(claudeInfo.mock.calls.filter(([again]) => again)).toEqual([])
    now = ALL
    vi.advanceTimersByTime(6_000)
    await comeBack()
    expect(main().getByText('Git and Claude Code 2.1.358 are ready.')).toBeTruthy()
    vi.advanceTimersByTime(60_000)
    await comeBack()
    expect(look).toHaveBeenCalledTimes(3)
  })

  it('does not for a sign-in that could not be checked: nothing is known to be missing', async () => {
    await open({ ...ALL, signedIn: 'unknown' })
    vi.advanceTimersByTime(60_000)
    await comeBack()
    expect(look).toHaveBeenCalledTimes(1)
  })

  it('and two at once are one look', async () => {
    await open(NOTHING)
    let answer: (s: SetupCheck) => void = () => undefined
    look.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    vi.advanceTimersByTime(6_000)
    await comeBack()
    const button = needs().getByRole('button', { name: 'Checking…' })
    await press(button)
    expect(look).toHaveBeenCalledTimes(2)
    // Its place keeps the keyboard meanwhile.
    expect(document.activeElement).toBe(button)
    await act(async () => answer(NOTHING))
    expect(needs().getByRole('button', { name: 'Check again' })).toBe(button)
  })
})

describe('later, with tickets', () => {
  it('Settings has the same three lines under About, and the line that says why nothing starts leads there', async () => {
    await open(NOTHING, { hasTickets: true })
    // Nobody looks before somebody wants to see it.
    expect(look).not.toHaveBeenCalled()
    const banner = screen.getAllByRole('alert').find((el) => el.textContent?.includes('Starting tickets is turned off'))!
    expect(banner.textContent).toContain('Claude Code is not installed. Starting tickets is turned off until this is fixed.')
    await press(within(banner).getByRole('button', { name: 'See what is missing' }))
    expect(useUi.getState().view).toBe('settings')
    const about = within(await screen.findByRole('region', { name: 'About' }))
    const group = await about.findByRole('group', { name: 'What the app needs' })
    await waitFor(() => expect(document.activeElement).toBe(about.getByRole('heading', { name: 'What the app needs' })))
    expect(within(group).getAllByRole('listitem')).toHaveLength(3)
  })

  it('without the check on the page the app looks for Claude Code by itself, as before', async () => {
    await open({ ...ALL, claude: { is: 'missing' }, signedIn: 'later' }, { hasTickets: true })
    await comeBack()
    expect(claudeInfo.mock.lastCall).toEqual([true])
    expect(look).not.toHaveBeenCalled()
  })

  it('what a look there finds is said in the section about Claude Code too', async () => {
    await open(NOTHING, { hasTickets: true })
    await act(async () => useUi.getState().setView('settings'))
    const section = within(await screen.findByRole('region', { name: 'Claude Code' }))
    expect(await section.findByText('Version unknown')).toBeTruthy()
    now = ALL
    await press(within(await screen.findByRole('group', { name: 'What the app needs' })).getByRole('button', { name: 'Check again' }))
    expect(await section.findByText('2.1.358')).toBeTruthy()
  })

  it('a look there is not made again each time that Settings is opened', async () => {
    await open(ALL, { hasTickets: true })
    const go = (view: 'settings' | 'dashboard'): Promise<void> => act(async () => useUi.getState().setView(view))
    await go('settings')
    await waitFor(() => expect(look).toHaveBeenCalledTimes(1))
    expect(screen.getByText('Git and Claude Code 2.1.358 are ready.')).toBeTruthy()
    await go('dashboard')
    await go('settings')
    expect(look).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(61_000)
    await go('dashboard')
    await go('settings')
    expect(look).toHaveBeenCalledTimes(2)
  })
})
