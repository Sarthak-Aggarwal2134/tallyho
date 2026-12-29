import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi, ThemeImportResult, ThemeInfo } from '@shared/ipc'
import { defaultAppearance, defaultSettings, type Appearance, type Settings } from '@shared/settings'
import type { Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import type { TicketSource } from '@shared/ticket'
import { previewPrompt } from '../../src/main/claude/prompts'
import { setApi } from '../../src/renderer/src/api'
import { SettingsView } from '../../src/renderer/src/settings/SettingsView'
import { useUi } from '../../src/renderer/src/store'
import { useTerminalTheme } from '../../src/renderer/src/terminal/terminalTheme'
import { useLiveTheme } from '../../src/renderer/src/theme/useLiveTheme'
import { fakeSettings, fakeSetup, patchesOf } from './settingsFake'

const root = document.documentElement

function builtin(id: string): Theme {
  const t = BUILTIN_THEMES.find((x) => x.id === id)
  if (!t) throw new Error(`no builtin ${id}`)
  return t
}

const info = (theme: Theme, problems: string[] = [], origin: ThemeInfo['origin'] = 'user'): ThemeInfo => ({
  id: theme.id,
  name: theme.name,
  type: theme.type,
  ...(theme.author !== undefined && { author: theme.author }),
  ...(theme.license !== undefined && { license: theme.license }),
  ...(theme.source !== undefined && { source: theme.source }),
  origin,
  ...(origin === 'user' && { file: `${theme.id}.json` }),
  problems,
  theme
})
const BUILTIN_INFOS = BUILTIN_THEMES.map((t) => info(t, [], 'builtin'))

const byUser = { author: 'Sam Doe', license: 'MIT' }
const paper: Theme = { ...builtin('light'), id: 'paper', name: 'Paper', ...byUser, source: 'https://example.com/paper' }
const ocean: Theme = { ...builtin('dark'), id: 'ocean', name: 'Ocean', ...byUser }
const dim: Theme = { ...builtin('dark'), id: 'dim', name: 'Dim', colors: { ...builtin('dark').colors, text: '#202020' } }
const broken: ThemeInfo = { id: 'broken.json', name: 'broken.json', origin: 'user', file: 'broken.json', problems: ['colors.accent: expected a hex colour'] }

/** A `prefers-color-scheme: dark` query fixed to one answer. */
function mockOs(dark: boolean): void {
  window.matchMedia = ((query: string) => ({
    matches: query === '(prefers-color-scheme: dark)' && dark,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  })) as unknown as typeof window.matchMedia
}

function fake(o: { appearance?: Partial<Appearance>; settings?: Partial<Settings>; user?: ThemeInfo[] } = {}) {
  const main = fakeSettings({ ...defaultSettings, ...o.settings, appearance: { ...defaultAppearance, ...o.appearance } })
  let user = o.user ?? []
  const settings = {
    ...main,
    pickRepo: vi.fn(async () => null),
    notices: vi.fn(async () => []),
    jira: { status: vi.fn(async () => ({ configured: false })), onStatus: vi.fn(() => () => undefined) }
  }
  const themes = {
    list: vi.fn(async (): Promise<ThemeInfo[]> => [...BUILTIN_INFOS, ...user]),
    import: vi.fn(async (): Promise<ThemeImportResult> => ({ ok: false, reason: 'No file chosen.', cancelled: true })),
    openFolder: vi.fn(async () => undefined)
  }
  const watcher = { setEnabled: vi.fn(async () => undefined) }
  const system = { claudeInfo: vi.fn(async () => ({ binary: null, version: null, caps: null })), networkList: vi.fn(async () => []) }
  const prompts = { preview: vi.fn(async (type: TicketSource) => previewPrompt(type, { perSession: false })), listPacks: vi.fn(async () => []), importPack: vi.fn() }
  setApi({ settings, themes, watcher, system, setup: fakeSetup(), prompts } as unknown as TdApi)
  return { settings, themes, setUser: (next: ThemeInfo[]) => void (user = next) }
}

/** The app's two theme readers: the page (useLiveTheme) and the terminal palette. */
function Probe() {
  useLiveTheme()
  const look = useTerminalTheme()
  return <div data-testid="terminal" data-theme={look.theme.id} />
}

const page = (): string | undefined => root.dataset['themeId']
const terminal = (): string | null => screen.getByTestId('terminal').getAttribute('data-theme')
const slot = (name: 'Light theme' | 'Dark theme'): Promise<HTMLElement> => screen.findByRole('group', { name })
const pick = (group: HTMLElement, name: string): void => void fireEvent.click(within(group).getByRole('radio', { name }))
const checkedIn = (group: HTMLElement): string | undefined =>
  within(group)
    .getAllByRole<HTMLInputElement>('radio')
    .find((r) => r.checked)?.value

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(() => {
  cleanup()
  setApi(null)
  Reflect.deleteProperty(window, 'matchMedia')
  root.removeAttribute('style')
  root.removeAttribute('data-theme-id')
  document.body.innerHTML = ''
})

const OS = '(your Mac|your system)'

describe('Settings → Appearance: picks save at once (Ruling P24)', () => {
  it('picking a theme saves it at once', async () => {
    mockOs(false)
    const { settings } = fake({ appearance: { themeMode: 'light' } })
    render(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    const light = await slot('Light theme')
    await waitFor(() => expect(page()).toBe('light'))
    // Changed elsewhere while Settings is open (the title bar's layout switch, a saved field): a pick keeps them.
    act(() => {
      const s = useUi.getState().settings
      if (!s) throw new Error('no settings in the store')
      const changed = { ...s, watcherIntervalMin: 25, appearance: { ...s.appearance, layout: 'flip' as const } }
      settings.set(changed)
      useUi.getState().setSettings(changed)
    })

    pick(light, 'GitHub Light')
    expect(page()).toBe('github-light')
    expect(terminal()).toBe('github-light')
    // Only the field the pick changed is sent.
    expect(patchesOf(settings)).toEqual([{ appearance: { themeLight: 'github-light' } }])
    await waitFor(() => expect(useUi.getState().settings).toEqual(settings.saved()))
    expect(settings.saved()).toMatchObject({
      watcherIntervalMin: 25,
      appearance: { ...defaultAppearance, layout: 'flip', themeMode: 'light', themeLight: 'github-light', themeDark: 'dark' }
    })

    // "Keep the terminal dark" saves at once too.
    fireEvent.click(screen.getByRole('checkbox', { name: 'Keep the terminal dark' }))
    expect(terminal()).toBe('dark')
    expect(page()).toBe('github-light')
    expect(patchesOf(settings)[1]).toEqual({ terminalKeepDark: true })
    await waitFor(() => expect(settings.saved()).toMatchObject({ terminalKeepDark: true, appearance: { themeLight: 'github-light', layout: 'flip' } }))
    // There is no unsaved appearance left to revert.
    expect(screen.queryByRole('button', { name: 'Revert' })).toBeNull()
  })

  it('theme mode saves at once', async () => {
    mockOs(false)
    const { settings } = fake({ appearance: { themeDark: 'thread' } })
    render(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    const mode = await screen.findByRole('radiogroup', { name: 'Theme mode' })
    await waitFor(() => expect(page()).toBe('light'))
    fireEvent.click(within(mode).getByRole('radio', { name: 'Always dark' }))
    expect(page()).toBe('thread')
    expect(terminal()).toBe('thread')
    expect(patchesOf(settings)).toEqual([{ appearance: { themeMode: 'dark' } }])
    await waitFor(() => expect(settings.saved().appearance).toMatchObject({ themeMode: 'dark', themeLight: 'light', themeDark: 'thread' }))
  })

  it('leaving Settings keeps the picked theme', async () => {
    mockOs(true)
    fake()
    const view = render(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    pick(await slot('Dark theme'), 'Dracula')
    expect(page()).toBe('dracula')
    view.rerender(<Probe />)
    expect(page()).toBe('dracula')
    expect(terminal()).toBe('dracula')
    expect(useUi.getState().settings?.appearance.themeDark).toBe('dracula')
    // The next visit shows it chosen.
    view.rerender(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    const dark = await slot('Dark theme')
    await waitFor(() => expect(checkedIn(dark)).toBe('dracula'))
  })

  it('Escape does not revert appearance', async () => {
    mockOs(true)
    fake()
    render(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    const dark = await slot('Dark theme')
    pick(dark, 'Nord')
    fireEvent.keyDown(document.body, { key: 'Escape' })
    fireEvent.keyDown(within(dark).getByRole('radio', { name: 'Nord' }), { key: 'Escape' })
    expect(page()).toBe('nord')
    expect(checkedIn(dark)).toBe('nord')
    expect(useUi.getState().settings?.appearance.themeDark).toBe('nord')
  })

  it('Undo restores and saves the previous appearance', async () => {
    mockOs(true)
    const { settings } = fake()
    render(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    const dark = await slot('Dark theme')
    const undo = screen.getByRole<HTMLButtonElement>('button', { name: 'Undo' })
    expect(undo.disabled).toBe(true)

    pick(dark, 'Nord')
    pick(dark, 'Dracula')
    expect(page()).toBe('dracula')
    expect(undo.disabled).toBe(false)

    // Back to the appearance saved before the most recent pick, and saved.
    fireEvent.click(undo)
    expect(page()).toBe('nord')
    expect(terminal()).toBe('nord')
    expect(checkedIn(dark)).toBe('nord')
    expect(patchesOf(settings)).toHaveLength(3)
    expect(patchesOf(settings)[2]).toEqual({ appearance: { themeDark: 'nord' } })

    // Again, to how Settings opened; then there is nothing left to undo.
    fireEvent.click(undo)
    expect(page()).toBe('dark')
    expect(patchesOf(settings)[3]).toEqual({ appearance: { themeDark: 'dark' } })
    expect(undo.disabled).toBe(true)
  })

  it('a save of the form does not change appearance', async () => {
    mockOs(true)
    const { settings } = fake()
    render(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    pick(await slot('Dark theme'), 'Dracula')
    const interval = screen.getByLabelText('Check every (minutes, 15 to 30)')
    fireEvent.change(interval, { target: { value: '25' } })
    fireEvent.blur(interval)
    await waitFor(() => expect(patchesOf(settings)).toHaveLength(2))
    // It sends only the field it changed, so the appearance saved by the pick stays.
    expect(patchesOf(settings)).toEqual([{ appearance: { themeDark: 'dracula' } }, { watcherIntervalMin: 25 }])
    expect(settings.saved()).toMatchObject({ watcherIntervalMin: 25, appearance: { themeMode: 'system', themeDark: 'dracula' } })
    expect(page()).toBe('dracula')
  })
})

describe('Settings → Appearance: theme pickers (spec §6b item 4)', () => {
  it('light slot lists only light themes', async () => {
    mockOs(false)
    fake({ user: [info(paper), info(ocean), broken] })
    render(<SettingsView />)
    const light = await slot('Light theme')
    const dark = await slot('Dark theme')
    const values = (group: HTMLElement): string[] => within(group).getAllByRole<HTMLInputElement>('radio').map((r) => r.value)
    const ids = (type: Theme['type']): string[] => BUILTIN_THEMES.filter((t) => t.type === type).map((t) => t.id)
    await waitFor(() => expect(values(light)).toEqual([...ids('light'), 'paper']))
    expect(values(dark)).toEqual([...ids('dark'), 'ocean'])
    // An invalid file is in neither picker.
    expect(values(light)).not.toContain('broken.json')
    expect(values(dark)).not.toContain('broken.json')
  })

  it('a user theme reaches the page and the terminal', async () => {
    mockOs(true)
    fake({ user: [info(ocean)] })
    render(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    const dark = await slot('Dark theme')
    await waitFor(() => expect(within(dark).getByRole('radio', { name: 'Ocean' })).toBeTruthy())
    pick(dark, 'Ocean')
    expect(page()).toBe('ocean')
    expect(terminal()).toBe('ocean')
    expect(root.style.getPropertyValue('--accent')).toBe(ocean.colors.accent)
  })

  it('a saved theme that is no longer there stays chosen, and the built-in for the mode is shown', async () => {
    mockOs(true)
    fake({ appearance: { themeDark: 'gone' } })
    render(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    const dark = await slot('Dark theme')
    await waitFor(() => expect(checkedIn(dark)).toBe('gone'))
    expect(within(dark).getByRole('radio', { name: 'gone (not found)' })).toBeTruthy()
    expect(page()).toBe('dark')
  })
})

describe('Settings → Appearance: theme files (spec §5.6 "Community themes")', () => {
  it('lists theme files with plain-text details, reasons for invalid files and warning chips', async () => {
    mockOs(true)
    fake({ user: [info(paper), info(dim, ['Low contrast']), broken] })
    render(<SettingsView />)
    const files = await screen.findByRole('list', { name: 'Theme files' })
    await waitFor(() => expect(within(files).getAllByRole('listitem')).toHaveLength(3))
    const row = (file: string): HTMLElement => within(files).getByText(file).closest('li') as HTMLElement
    expect(within(row('paper.json')).getByText('Paper')).toBeTruthy()
    expect(row('paper.json').textContent).toContain('Sam Doe')
    expect(row('paper.json').textContent).toContain('MIT')
    // The source is shown as text, never as a link.
    expect(row('paper.json').textContent).toContain('https://example.com/paper')
    expect(files.querySelector('a')).toBeNull()
    expect(within(row('dim.json')).getByText('Low contrast')).toBeTruthy()
    expect(within(row('broken.json')).getByText('colors.accent: expected a hex colour')).toBeTruthy()
    // A low-contrast theme can still be picked, and says why it may be hard to read.
    const dark = await slot('Dark theme')
    expect(within(dark).getByRole('radio', { name: 'Dim' })).toBeTruthy()
    expect(within(dark).getByText('Low contrast')).toBeTruthy()
  })

  it('shows "No theme files yet." without any', async () => {
    mockOs(true)
    fake()
    render(<SettingsView />)
    expect(await screen.findByText('No theme files yet.')).toBeTruthy()
  })

  it('Import theme… shows a refusal, imports and refreshes the list; a cancel says nothing', async () => {
    mockOs(true)
    const { themes, setUser } = fake()
    render(<SettingsView />)
    const importButton = await screen.findByRole('button', { name: 'Import theme…' })

    themes.import.mockResolvedValueOnce({ ok: false, reason: 'Same id as a built-in theme' })
    fireEvent.click(importButton)
    expect((await screen.findByRole('alert')).textContent).toBe('Same id as a built-in theme')

    themes.import.mockResolvedValueOnce({ ok: true, id: 'ocean' })
    setUser([info(ocean)])
    fireEvent.click(importButton)
    expect(await screen.findByText('Imported Ocean.')).toBeTruthy()
    const dark = await slot('Dark theme')
    expect(within(dark).getByRole('radio', { name: 'Ocean' })).toBeTruthy()
    // The app's own list of themes follows, so the page and the terminal can use it.
    expect(useUi.getState().themes.some((t) => t.id === 'ocean')).toBe(true)

    fireEvent.click(importButton)
    await waitFor(() => expect(themes.import).toHaveBeenCalledTimes(3))
    expect(screen.queryByText('Imported Ocean.')).toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('Open themes folder asks main to open it', async () => {
    mockOs(true)
    const { themes } = fake()
    render(<SettingsView />)
    fireEvent.click(await screen.findByRole('button', { name: 'Open themes folder' }))
    await waitFor(() => expect(themes.openFolder).toHaveBeenCalledTimes(1))
  })

  it('shows the note when the folder listing is capped', async () => {
    mockOs(true)
    const NOTE = 'Only the first 200 theme files are shown.'
    fake({ user: [info(ocean), { id: '(more files)', name: NOTE, origin: 'user', problems: [NOTE] }] })
    render(<SettingsView />)
    const files = await screen.findByRole('list', { name: 'Theme files' })
    expect(within(files).getAllByRole('listitem')).toHaveLength(1)
    expect(screen.getByText(NOTE)).toBeTruthy()
  })
})

describe('Settings → Appearance: the slot in use (Ruling P25)', () => {
  it('the slot in use shows In use now', async () => {
    // Follow the system on a light Mac, with Thread in the dark slot.
    mockOs(false)
    fake({ appearance: { themeLight: 'light', themeDark: 'thread' } })
    render(<SettingsView />)
    const light = await slot('Light theme')
    const dark = await slot('Dark theme')
    expect(within(light).getByText('In use now')).toBeTruthy()
    expect(within(dark).queryByText('In use now')).toBeNull()
    expect(within(dark).getByText(new RegExp(`^Used when ${OS} is in dark mode$`))).toBeTruthy()

    // With a fixed mode the labels follow the mode, not the OS.
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Theme mode' })).getByRole('radio', { name: 'Always dark' }))
    expect(within(dark).getByText('In use now')).toBeTruthy()
    expect(within(light).queryByText('In use now')).toBeNull()
    expect(within(light).getByText('Not used while the theme mode is Always dark')).toBeTruthy()
  })

  it('picking in the unused slot offers Use it now, which switches theme mode and applies the theme', async () => {
    mockOs(false)
    const { settings } = fake({ appearance: { themeDark: 'thread' } })
    render(
      <>
        <Probe />
        <SettingsView />
      </>
    )
    const dark = await slot('Dark theme')
    await waitFor(() => expect(page()).toBe('light'))
    expect(within(dark).queryByRole('button', { name: 'Use it now' })).toBeNull()

    // Saved at once, but the light Mac keeps the light slot on screen, and the note says so.
    pick(dark, 'Dracula')
    expect(patchesOf(settings)[0]).toEqual({ appearance: { themeDark: 'dracula' } })
    expect(page()).toBe('light')
    expect(within(dark).getByText(new RegExp(`^Saved\\. ${OS} is in light mode, so this shows when it switches to dark\\.$`))).toBeTruthy()

    fireEvent.click(within(dark).getByRole('button', { name: 'Use it now' }))
    expect(page()).toBe('dracula')
    expect(terminal()).toBe('dracula')
    expect(patchesOf(settings)[1]).toEqual({ appearance: { themeMode: 'dark' } })
    await waitFor(() => expect(settings.saved().appearance).toMatchObject({ themeMode: 'dark', themeDark: 'dracula' }))
    const mode = screen.getByRole('radiogroup', { name: 'Theme mode' })
    expect(within(mode).getByRole('radio', { name: 'Always dark' }).getAttribute('aria-checked')).toBe('true')
    expect(within(dark).getByText('In use now')).toBeTruthy()
    expect(within(dark).queryByRole('button', { name: 'Use it now' })).toBeNull()
  })

  it('a pick in the slot in use needs no Use it now', async () => {
    mockOs(true)
    fake()
    render(<SettingsView />)
    const dark = await slot('Dark theme')
    pick(dark, 'Nord')
    expect(within(dark).queryByRole('button', { name: 'Use it now' })).toBeNull()
    expect(screen.queryByText(/^Saved\. /)).toBeNull()
  })
})
