import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { JiraStatus } from '@shared/jira'
import { DEFAULT_WATCHER_TOOLS, defaultSettings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import { SettingsView } from '../../src/renderer/src/settings/SettingsView'
import { TitleBar } from '../../src/renderer/src/shell/TitleBar'
import { selectUnsaved, useUi } from '../../src/renderer/src/store'
import { caps, fakePage as fake, patchesOf } from './settingsFake'

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(() => {
  cleanup()
  setApi(null)
})

const type = (label: string, value: string): void => void fireEvent.change(screen.getByLabelText(label), { target: { value } })

describe('Settings: Jira section', () => {
  it('explains the option and uses a password field for the token', async () => {
    fake()
    render(<SettingsView />)
    expect(await screen.findByText(/^Optional\. Without a token, Jira tickets come in with the watcher's checks, through your Claude Code Jira connector\./)).toBeTruthy()
    expect((screen.getByLabelText('API token') as HTMLInputElement).type).toBe('password')
    expect(await screen.findByText('No token saved.')).toBeTruthy()
  })

  it('keeps Save off until all three fields are filled, then saves and clears the token field', async () => {
    const { jira } = fake()
    render(<SettingsView />)
    const save = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    type('Jira site', 'https://team.atlassian.net')
    type('Email', 'me@example.com')
    expect(save.disabled).toBe(true)
    type('API token', 'tok-SECRET')
    expect(save.disabled).toBe(false)
    fireEvent.click(save)
    await waitFor(() => expect(jira.save).toHaveBeenCalledWith({ site: 'https://team.atlassian.net', email: 'me@example.com', token: 'tok-SECRET' }))
    expect(await screen.findByText('Token saved.')).toBeTruthy()
    expect((screen.getByLabelText('API token') as HTMLInputElement).value).toBe('')
    expect(await screen.findByText(/Connected as me@example\.com on team\.atlassian\.net, not synced yet\./)).toBeTruthy()
  })

  it('shows the saved site and email but never fills the token', async () => {
    fake({ configured: true, site: 'https://team.atlassian.net', email: 'me@example.com', lastSyncAt: Date.now() - 4 * 60_000 })
    render(<SettingsView />)
    await waitFor(() => expect((screen.getByLabelText('Jira site') as HTMLInputElement).value).toBe('https://team.atlassian.net'))
    expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('me@example.com')
    expect((screen.getByLabelText('API token') as HTMLInputElement).value).toBe('')
    expect(screen.getByText(/last synced 4 min ago via API/)).toBeTruthy()
  })

  it('says beside the last sync that some issues could not be read, and what follows from it', async () => {
    const status = { configured: true, site: 'https://t.atlassian.net', email: 'a@b.test', lastSyncAt: Date.now() - 4 * 60_000 }
    fake({ ...status, unreadable: 1 })
    render(<SettingsView />)
    const line = await screen.findByText(/1 issue could not be read, so missing tickets are not marked\./)
    expect(line.textContent).toBe('Connected as a@b.test on t.atlassian.net, last synced 4 min ago via API. 1 issue could not be read, so missing tickets are not marked.')
    act(() => useUi.getState().setJira({ ...status, unreadable: 2 }))
    expect(line.textContent).toContain('2 issues could not be read, so missing tickets are not marked.')
    act(() => useUi.getState().setJira(status))
    expect(line.textContent).not.toContain('could not be read')
  })

  it('shows the last sync error', async () => {
    fake({ configured: true, site: 'https://t.atlassian.net', email: 'a@b.test', error: 'Jira rejected the token' })
    render(<SettingsView />)
    expect((await screen.findByRole('alert')).textContent).toBe('Last sync failed: Jira rejected the token')
  })

  it('Test connection, Sync now and Remove token call the API and show the result', async () => {
    const { jira } = fake({ configured: true, site: 'https://t.atlassian.net', email: 'a@b.test' })
    render(<SettingsView />)
    await waitFor(() => expect((screen.getByRole('button', { name: 'Test connection' }) as HTMLButtonElement).disabled).toBe(false))
    fireEvent.click(screen.getByRole('button', { name: 'Test connection' }))
    expect(await screen.findByText('Connected as Sam Doe')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Sync now' }))
    expect(await screen.findByText('Synced 3 Jira tickets')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Remove token' }))
    expect(await screen.findByText('Token removed.')).toBeTruthy()
    expect(jira.clear).toHaveBeenCalled()
    expect(await screen.findByText('No token saved.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Test connection' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('checks the form first and shows a plain sentence, never zod JSON, for a bad site', async () => {
    const { jira } = fake()
    render(<SettingsView />)
    type('Jira site', 'http://team.example.com')
    type('Email', 'me@example.com')
    type('API token', 'x')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toBe('Use your Jira address, like https://yourteam.atlassian.net')
    expect(jira.save).not.toHaveBeenCalled()
  })

  it('says the direct sync keeps running while the watcher is paused', () => {
    fake()
    render(<SettingsView />)
    expect(screen.getByText('Direct sync keeps running when the watcher is paused.')).toBeTruthy()
  })

  it('shows a refusal from Save as a plain message', async () => {
    const { jira } = fake()
    jira.save.mockRejectedValueOnce(new Error("Error invoking remote method 'settings:jira:save': Error: Secure storage isn't available on this system"))
    render(<SettingsView />)
    type('Jira site', 'https://team.atlassian.net')
    type('Email', 'me@example.com')
    type('API token', 'x')
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect((await screen.findByRole('alert')).textContent).toBe("Secure storage isn't available on this system")
  })
})

/** The bar at the top, there only while something waits (settingsBar.test.tsx). */
const inBar = (name: 'Save' | 'Discard'): HTMLElement => within(screen.getByRole('region', { name: 'Not saved yet' })).getByRole('button', { name })
const isSaveOff = (): boolean => inBar('Save').getAttribute('aria-disabled') === 'true'
/** Types into a field that saves by itself, and leaves it (settingsSave.test.tsx). */
const fill = (label: string, value: string): void => {
  type(label, value)
  fireEvent.blur(screen.getByLabelText(label))
}
const settle = (): Promise<void> => act(async () => undefined)
const loaded = async (): Promise<void> => void (await screen.findByLabelText('Check every (minutes, 15 to 30)'))
const interval = (): HTMLInputElement => screen.getByLabelText('Check every (minutes, 15 to 30)') as HTMLInputElement

describe('Settings: Claude Code panel', () => {
  it('shows the version, the binary and a Verified badge, with every feature on', async () => {
    fake()
    render(<SettingsView />)
    expect(await screen.findByText('2.1.352')).toBeTruthy()
    expect(screen.getByText('/usr/local/bin/claude')).toBeTruthy()
    expect(screen.getByText('Verified')).toBeTruthy()
    expect(screen.queryByText(/Needs-you alerts/)).toBeNull()
  })

  it('says Update Claude Code when the version is below the floor', async () => {
    fake(undefined, { info: { binary: '/b/claude', version: '2.1.100', caps: { ...caps, version: '2.1.100', supported: false, verified: false }, problem: 'Update Claude Code to 2.1.259 or newer' } })
    render(<SettingsView />)
    expect(await screen.findByText(/Update Claude Code to 2\.1\.259 or newer\. Starting tickets/)).toBeTruthy()
  })

  it('shows an Untested version badge and what each missing feature costs', async () => {
    fake(undefined, { info: { binary: '/b/claude', version: '2.1.300', caps: { ...caps, version: '2.1.300', verified: false, permissionRequestHook: false, permissionModeDontAsk: false } } })
    render(<SettingsView />)
    expect(await screen.findByText('Untested version')).toBeTruthy()
    // Only fallbacks that exist are described (M1).
    expect(screen.getByText(/Needs you shows only when Claude Code sends its permission notification/)).toBeTruthy()
    expect(screen.getByText(/The watcher does not run: update Claude Code/)).toBeTruthy()
    expect(screen.getByText('This version has not been tested with the app. If something misbehaves, update Claude Code (2.1.352 is the tested version).')).toBeTruthy()
    expect(screen.queryByText(/turns that feature off|arrive ~6 s late/)).toBeNull()
  })

  it('says that an older Claude Code does not report failed commands either', async () => {
    fake(undefined, { info: { binary: '/b/claude', version: '2.1.300', caps: { ...caps, version: '2.1.300', extendedHookEvents: false } } })
    render(<SettingsView />)
    expect(await screen.findByText(/After Esc or an API error the status can stay on working until your next prompt, failed commands are not reported, and MCP questions do not show as needs you/)).toBeTruthy()
  })

  it('says what the Jira project keys do (M1, M17)', async () => {
    fake()
    render(<SettingsView />)
    expect(await screen.findByText('The git repositories you start tickets in. Starting a ticket picks the repo whose Jira project keys match the ticket key (SHOP-123 → SHOP).')).toBeTruthy()
  })

  it('shows the problem when Claude Code is not installed', async () => {
    fake(undefined, { info: { binary: null, version: null, caps: null, problem: 'Claude Code is not installed' } })
    render(<SettingsView />)
    expect(await screen.findByText('Claude Code is not installed')).toBeTruthy()
    expect(screen.getByText('not found')).toBeTruthy()
  })

  it('Re-check asks main to look again', async () => {
    const api = fake()
    render(<SettingsView />)
    await screen.findByText('2.1.352')
    fireEvent.click(screen.getByRole('button', { name: 'Re-check' }))
    await waitFor(() => expect(api.system.claudeInfo).toHaveBeenLastCalledWith(true))
  })

  it('rejects a binary override that is not a full path', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    type('Binary override (full path)', 'claude')
    expect(screen.getByText('Use the full path, starting with /.')).toBeTruthy()
    expect(isSaveOff()).toBe(true)
    type('Binary override (full path)', '/opt/claude')
    const [asked, looked] = [api.system.claudeInfo.mock.calls.length, api.setup.look.mock.calls.length]
    fireEvent.click(inBar('Save'))
    await settle()
    // What is found may be another one now: for the section about Claude Code, and for the check under About.
    expect(api.settings.saved().claudeBinary).toBe('/opt/claude')
    expect(api.system.claudeInfo.mock.calls.length).toBeGreaterThan(asked)
    expect(api.setup.look.mock.calls.length).toBe(looked + 1)
  })
})

describe('Settings: the model and effort for new tickets', () => {
  const model = (): HTMLSelectElement => screen.getByLabelText('Model for new tickets')
  const effort = (): HTMLSelectElement => screen.getByLabelText('Effort for new tickets')

  it("begin with Claude Code's own choice, are saved with the pick, and can be taken back", async () => {
    const { settings } = fake()
    render(<SettingsView />)
    await screen.findByLabelText('Model for new tickets')
    expect([model().value, effort().value]).toEqual(['', ''])
    fireEvent.change(model(), { target: { value: 'sonnet' } })
    fireEvent.change(effort(), { target: { value: 'low' } })
    await waitFor(() => expect(patchesOf(settings)).toEqual([{ sessionModel: 'sonnet' }, { sessionEffort: 'low' }]))
    await waitFor(() => expect(useUi.getState().settingsDraft).toBeNull())
    fireEvent.change(model(), { target: { value: '' } })
    await waitFor(() => expect(patchesOf(settings)[2]).toEqual({ sessionModel: null }))
  })

  it('a name that is none is not saved, and Esc brings back what was there', async () => {
    const { settings } = fake({ configured: false }, { settings: { sessionModel: 'opus' } })
    render(<SettingsView />)
    await screen.findByLabelText('Model for new tickets')
    fireEvent.change(model(), { target: { selectedIndex: 5 } })
    fill('Model name', '--bare')
    expect(screen.getByRole('alert').textContent).toBe('That does not look like a model name.')
    await settle()
    expect(patchesOf(settings)).toEqual([])
    fireEvent.keyDown(screen.getByLabelText('Model name'), { key: 'Escape' })
    expect(model().value).toBe('opus')
    expect(screen.queryByLabelText('Model name')).toBeNull()
  })
})

describe('Settings: Watcher', () => {
  it('saves an interval from 15 to 30 and idle minutes from 5 to 240, and no other', async () => {
    const { settings } = fake()
    render(<SettingsView />)
    await loaded()
    const IDLE = 'Idle after (minutes, 5 to 240)'
    for (const value of ['10', '31']) fill('Check every (minutes, 15 to 30)', value)
    expect(screen.getByText(/Check interval must be a whole number from 15 to 30 minutes/)).toBeTruthy()
    for (const value of ['4', '241']) fill(IDLE, value)
    expect(screen.getByText(/Idle time must be a whole number from 5 to 240/)).toBeTruthy()
    await settle()
    expect(settings.patch).not.toHaveBeenCalled()
    fill('Check every (minutes, 15 to 30)', '15')
    fill(IDLE, '240')
    await settle()
    expect(patchesOf(settings)).toEqual([{ watcherIntervalMin: 15 }, { idleThresholdMin: 240 }])
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('lists the default tools, says that the report tools are added, and flags entries that are not MCP tools', async () => {
    fake()
    render(<SettingsView />)
    await loaded()
    DEFAULT_WATCHER_TOOLS.forEach((t, i) => expect((screen.getByLabelText(`Watcher tool ${i + 1}`) as HTMLInputElement).value).toBe(t))
    expect(screen.getByText(/The app adds its own report tools/)).toBeTruthy()
    // Under the list, as nothing in it says so.
    const lookup = screen.getByText('The app also allows the Jira site lookup that the Jira search needs. It only reads.')
    expect(screen.getByLabelText('Watcher tool 3').compareDocumentPosition(lookup) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    type('Watcher tool 1', 'Bash')
    expect(screen.getByText(/Use an MCP tool name like mcp__server__tool/)).toBeTruthy()
    expect(isSaveOff()).toBe(true)
    type('Watcher tool 1', '--allowedTools')
    expect(isSaveOff()).toBe(true)
  })

  it('adds, removes and resets tools', async () => {
    fake()
    render(<SettingsView />)
    await loaded()
    fireEvent.click(screen.getByRole('button', { name: 'Add tool' }))
    type('Watcher tool 4', 'mcp__x__read')
    fireEvent.click(screen.getByRole('button', { name: 'Remove watcher tool 1' }))
    expect((screen.getByLabelText('Watcher tool 1') as HTMLInputElement).value).toBe(DEFAULT_WATCHER_TOOLS[1])
    expect(screen.getByLabelText('Watcher tool 3')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }))
    expect(screen.queryByLabelText('Watcher tool 4')).toBeNull()
    expect((screen.getByLabelText('Watcher tool 1') as HTMLInputElement).value).toBe(DEFAULT_WATCHER_TOOLS[0])
  })
})

describe('Settings: the headings', () => {
  it('has the heading of a page, as large as on the others, and below it one for each part', async () => {
    fake()
    render(<SettingsView />)
    await loaded()
    const [page, ...more] = screen.getAllByRole('heading', { level: 1 })
    expect([page?.textContent, page?.className, more.length]).toEqual(['Settings', 'dash-title', 0])
    const parts = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    for (const part of ['General', 'Repos', 'Watcher', 'Jira', 'Appearance', 'Notifications', 'Prompts', 'About']) expect(parts).toContain(part)
  })
})

describe('Settings: Repos and Editor', () => {
  it('lists repos with a live branch preview that follows the template', async () => {
    fake()
    render(<SettingsView />)
    await loaded()
    expect(screen.getByText('/work/app')).toBeTruthy()
    expect(screen.getByTestId('branch-preview').textContent).toBe('Branch preview: shop-123-fix-the-retry-loop')
    type('Branch template', 'feature/{key}/{title}')
    expect(screen.getByTestId('branch-preview').textContent).toBe('Branch preview: feature-shop-123-fix-the-retry-loop')
  })

  it('shows the form that was found in the repo, and lets the user take their own instead', async () => {
    const form = { key: 'first' as const, folders: [], upper: true, keyJoin: '-' as const, wordJoin: '-' as const, title: true }
    const { settings } = fake(undefined, { branches: { '/work/app': { match: 7, of: 10, form } } })
    render(<SettingsView />)
    await loaded()
    const found = await screen.findByTestId('branch-found')
    expect(found.textContent).toBe('Found in this repo: SHOP-123-fix-the-retry-loop. 7 in 10 branches here begin with the Jira key.')
    expect(screen.queryByTestId('branch-preview')).toBeNull()
    fireEvent.click(screen.getByLabelText('Use my own: {key}-{title}'))
    expect(screen.getByTestId('branch-preview').textContent).toBe('Branch preview: shop-123-fix-the-retry-loop')
    expect(screen.getByTestId('branch-found').textContent).toContain('Your template goes before it.')
    await waitFor(() => expect(patchesOf(settings).at(-1)).toMatchObject({ repos: [{ path: '/work/app', ownTemplate: true }] }))
    fireEvent.click(screen.getByLabelText('Use my own: {key}-{title}'))
    await waitFor(() => expect(patchesOf(settings)).toHaveLength(2))
    expect((await settings.read()).repos[0]).not.toHaveProperty('ownTemplate')
    type('Branch template', 'work/{key}')
    expect(screen.queryByLabelText('Use my own: {key}-{title}')).toBeNull()
  })

  it('shows the form of a repo without project keys too, with an invented key', async () => {
    const form = { key: 'first' as const, folders: [], upper: true, keyJoin: '-' as const, wordJoin: '-' as const, title: true }
    fake(undefined, { settings: { repos: [{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] }, branches: { '/work/app': { match: 7, of: 10, form } } })
    render(<SettingsView />)
    await loaded()
    expect((await screen.findByTestId('branch-found')).textContent).toContain('ABC-123-fix-the-retry-loop')
  })

  it('keeps the preview of the template for numbered issues, as no ticket here has such a number', async () => {
    const form = { key: 'number' as const, folders: [], upper: false, keyJoin: '-' as const, wordJoin: '-' as const, title: true }
    fake(undefined, { branches: { '/work/app': { match: 7, of: 10, form } } })
    render(<SettingsView />)
    await loaded()
    expect((await screen.findByTestId('branch-found')).textContent).toContain('It is used for a ticket that has such a number.')
    expect(screen.getByTestId('branch-preview').textContent).toBe('Branch preview: shop-123-fix-the-retry-loop')
    expect(screen.queryByLabelText('Use my own: {key}-{title}')).toBeNull()
  })

  it('says once what the branch of a Slack ticket has in place of the title, and why', async () => {
    const LINE = 'In its branch name, a Slack ticket has the day in place of the title: others can see a pushed branch.'
    const repos = ['/work/app', '/work/api'].map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}-{title}' }))
    fake(undefined, { settings: { repos } })
    render(<SettingsView />)
    await loaded()
    expect(screen.getAllByText(LINE)).toHaveLength(1)
    for (const path of ['/work/app', '/work/api']) {
      fireEvent.click(screen.getByRole('button', { name: `Remove ${path}` }))
      await settle()
    }
    expect(screen.queryByText(LINE)).toBeNull()
  })

  it('with Teams on, that is said of a ticket from Teams too', async () => {
    fake(undefined, { settings: { repos: [{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }], teamsEnabled: true } })
    render(<SettingsView />)
    await loaded()
    expect(screen.getByText('In its branch name, a ticket from Slack or Teams has the day in place of the title: others can see a pushed branch.')).toBeTruthy()
  })

  it('says at a repo that nothing can start there', async () => {
    const api = fake()
    Object.assign(api.settings, { repoProblems: vi.fn(async () => ({ '/work/app': '/work/app is not a git repository. Pick the folder of one repository.' })) })
    render(<SettingsView />)
    await loaded()
    expect(await screen.findByText('No ticket can start here: /work/app is not a git repository. Pick the folder of one repository.')).toBeTruthy()
  })

  it('adds a picked repo once, and removes a repo', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    fireEvent.click(screen.getByRole('button', { name: 'Add repo…' }))
    expect(await screen.findByText('/work/other')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add repo…' }))
    await waitFor(() => expect(api.settings.pickRepo).toHaveBeenCalledTimes(2))
    expect(screen.getAllByText('/work/other')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Remove /work/app' }))
    await waitFor(() => expect(screen.queryByText('/work/app')).toBeNull())
  })

  it('wants the editor command without arguments', async () => {
    const { settings } = fake()
    render(<SettingsView />)
    await loaded()
    fill('Editor command', 'code -g')
    expect(screen.getByText('Give just the program name or its full path, without arguments.')).toBeTruthy()
    fill('Editor command', '/Applications/Visual Studio Code.app/bin/code')
    await settle()
    expect(patchesOf(settings)).toEqual([{ editorCommand: '/Applications/Visual Studio Code.app/bin/code' }])
  })
})

describe('Settings: Save', () => {
  it('has the name of the variable with the port and the clean-up command at each repo, and saves the name only when it is another one', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    const port = screen.getByLabelText<HTMLInputElement>('Name of the variable with the port')
    expect([port.value, screen.getByLabelText<HTMLInputElement>('Clean-up command').value]).toEqual(['TD_PORT', ''])
    type('Clean-up command', ' docker compose down ')
    fireEvent.click(inBar('Save'))
    await settle()
    expect(patchesOf(api.settings).at(-1)!.repos).toEqual([{ path: '/work/app', jiraProjectKeys: expect.any(Array), cleanupCommand: 'docker compose down', branchTemplate: '{key}-{title}' }])
    fill('Name of the variable with the port', 'PORT')
    await waitFor(() => expect(patchesOf(api.settings).at(-1)!.repos![0]).toMatchObject({ portVariable: 'PORT', cleanupCommand: 'docker compose down' }))
    // Empty is the usual one.
    fill('Name of the variable with the port', '')
    await waitFor(() => expect(patchesOf(api.settings).at(-1)!.repos![0]!.portVariable).toBeUndefined())
  })

  it('saves nothing while the name of the variable cannot be used, and says why at the field', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    type('Name of the variable with the port', 'PATH')
    const field = screen.getByLabelText<HTMLInputElement>('Name of the variable with the port')
    expect(field.getAttribute('aria-invalid')).toBe('true')
    expect(document.getElementById(field.getAttribute('aria-describedby')!)!.textContent).toBe('PATH already has a use of its own. Take another name, such as TD_PORT.')
    fireEvent.blur(field)
    await settle()
    expect(patchesOf(api.settings)).toEqual([])
  })

  it('the watcher switch saves at once through the watcher, and Save never touches it (Ruling P28)', async () => {
    const api = fake()
    useUi.getState().setWatcher({ state: 'idle' })
    render(<SettingsView />)
    await loaded()
    expect(screen.queryByLabelText('Watcher enabled')).toBeNull()
    const sw = screen.getByRole('switch', { name: 'Watch Slack and Jira' })
    fireEvent.click(sw)
    await waitFor(() => expect(api.watcher.setEnabled).toHaveBeenCalledWith(false))
    expect(api.settings.patch).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).toBeNull()
    type('Setup command', 'npm ci')
    fireEvent.click(inBar('Save'))
    await waitFor(() => expect(api.settings.patch).toHaveBeenCalledOnce())
    expect(api.watcher.setEnabled).toHaveBeenCalledOnce()
  })

  it('keeps a layout switched in the title bar while Settings was open (Task 10 m2)', async () => {
    const api = fake()
    useUi.getState().setSettings(await api.settings.read())
    render(
      <>
        <TitleBar phone={false} onNew={() => undefined} />
        <SettingsView />
      </>
    )
    await loaded()
    // Switched (and saved) from the title bar after Settings read its copy; then a field edited.
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Layout' })).getByRole('radio', { name: 'Side by side' }))
    await waitFor(() => expect(api.settings.patch).toHaveBeenCalledTimes(1))
    fill('Editor command', '@a')
    await settle()
    // The save names only the field that changed, so the layout saved meanwhile stays.
    expect(patchesOf(api.settings)).toEqual([{ appearance: { layout: 'side-by-side' } }, { editorCommand: '@a' }])
    expect(api.settings.saved()).toMatchObject({ editorCommand: '@a', appearance: { layout: 'side-by-side' } })
    expect(useUi.getState().settings?.appearance.layout).toBe('side-by-side')
  })

})

describe('Settings: General', () => {
  const awake = (): HTMLInputElement => screen.getByRole('checkbox', { name: 'Keep the Mac awake while Claude works' }) as HTMLInputElement

  it('keeps the Mac awake only when asked to, and says what that costs', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    const general = screen.getByRole('region', { name: 'General' })
    expect(general.contains(awake())).toBe(true)
    expect(awake().checked).toBe(false)
    expect(document.getElementById(awake().getAttribute('aria-describedby') ?? '')?.textContent).toBe('Uses more battery. Closing the lid still puts the Mac to sleep.')
    fireEvent.click(awake())
    expect(awake().checked).toBe(true)
    await settle()
    expect(patchesOf(api.settings)).toEqual([{ keepAwake: true }])
  })

  it('lets Claude write the test plan at first, says that this uses the limit, and can be turned off', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    const box = screen.getByRole('checkbox', { name: 'Let Claude write the test plan and findings' }) as HTMLInputElement
    expect(box.checked).toBe(true)
    expect(document.getElementById(box.getAttribute('aria-describedby') ?? '')?.textContent).toContain('Uses some of your Claude limit')
    fireEvent.click(box)
    expect(api.settings.patch).not.toHaveBeenCalled()
    fireEvent.click(inBar('Save'))
    await settle()
    expect(patchesOf(api.settings)).toEqual([{ claudeNotes: false }])
  })

  it('the code index can be turned off, and one line says what it does', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    const box = screen.getByRole('checkbox', { name: 'Let Claude ask the code index' }) as HTMLInputElement
    expect(box.checked).toBe(true)
    expect(document.getElementById(box.getAttribute('aria-describedby') ?? '')?.textContent).toContain('on this Mac')
    fireEvent.click(box)
    fireEvent.click(inBar('Save'))
    await settle()
    expect(patchesOf(api.settings)).toEqual([{ codeTool: false }])
  })

  it('an unsaved choice stays on top of what main changes meanwhile, and Discard takes it back', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    const notes = (): boolean => screen.getByRole<HTMLInputElement>('checkbox', { name: 'Let Claude write the test plan and findings' }).checked
    fireEvent.click(screen.getByRole('checkbox', { name: 'Let Claude write the test plan and findings' }))
    act(() => useUi.getState().setSettings({ ...api.settings.saved(), watcherIntervalMin: 25 }))
    expect([notes(), interval().value]).toEqual([false, '25'])
    fireEvent.click(inBar('Discard'))
    await settle()
    expect(notes()).toBe(true)
  })
})

describe('Settings: edits that wait', () => {
  const setup = (): string[] => screen.getAllByLabelText<HTMLInputElement>('Setup command').map((e) => e.value)

  it('come back when Settings is opened again, to be saved', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    type('Setup command', 'npm ci')
    cleanup()
    await settle()
    expect(api.settings.patch).not.toHaveBeenCalled()
    render(<SettingsView />)
    await loaded()
    expect(setup()).toEqual(['npm ci'])
    fireEvent.click(inBar('Save'))
    await settle()
    expect(api.settings.saved().repos[0]?.setupCommand).toBe('npm ci')
    expect(useUi.getState().settingsDraft).toBeNull()
  })

  it('a change that main made meanwhile is shown, and saving does not undo it', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    type('Setup command', 'npm ci')
    cleanup()
    // From Worktrees, or by hand in settings.json.
    const before = api.settings.saved()
    api.settings.set({ ...before, watcherIntervalMin: 25, repos: [...before.repos, { path: '/work/new', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    render(<SettingsView />)
    await waitFor(() => expect(interval().value).toBe('25'))
    expect(screen.getByText('/work/new')).toBeTruthy()
    expect(setup()).toEqual(['npm ci', ''])
    fireEvent.click(inBar('Save'))
    await settle()
    expect(api.settings.saved()).toMatchObject({ watcherIntervalMin: 25, repos: [{ path: '/work/app', setupCommand: 'npm ci' }, { path: '/work/new' }] })
  })

  it('stay with a pick in Appearance, and are not sent with it', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    type('Setup command', 'npm ci')
    fireEvent.click(screen.getByLabelText('Keep the terminal dark'))
    await waitFor(() => expect(patchesOf(api.settings)).toEqual([{ terminalKeepDark: !defaultSettings.terminalKeepDark }]))
    expect(setup()).toEqual(['npm ci'])
    expect(inBar('Save')).toBeTruthy()
  })
})

describe('Settings: what is typed in the Jira form', () => {
  const value = (label: string): string => (screen.getByLabelText(label) as HTMLInputElement).value
  const AGAIN = 'Paste the token again: it is not kept.'
  const discard = (): HTMLButtonElement => screen.getByRole('button', { name: 'Discard' }) as HTMLButtonElement
  const unsaved = (): boolean => selectUnsaved(useUi.getState())
  const saved: JiraStatus = { configured: true, site: 'https://team.atlassian.net', email: 'me@example.com' }
  async function open(): Promise<void> {
    cleanup()
    render(<SettingsView />)
    await loaded()
  }

  it('stays when Settings is left, except the token, which has to be pasted again', async () => {
    const { jira } = fake()
    await open()
    expect(unsaved()).toBe(false)
    type('Jira site', 'https://team.atlassian.net/')
    type('Email', 'me@example.com')
    type('API token', 'tok-SECRET')
    expect(unsaved()).toBe(true)
    // Nothing has gone yet.
    expect(screen.queryByText(AGAIN)).toBeNull()
    expect(JSON.stringify(useUi.getState())).not.toContain('tok-SECRET')

    await open()
    expect([value('Jira site'), value('Email'), value('API token')]).toEqual(['https://team.atlassian.net/', 'me@example.com', ''])
    expect(screen.getByLabelText('API token').getAttribute('aria-describedby')).toBe(screen.getByText(AGAIN).id)
    type('API token', 'tok-SECRET')
    expect(screen.queryByText(AGAIN)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText('Token saved.')
    expect(jira.save).toHaveBeenCalledWith({ site: 'https://team.atlassian.net', email: 'me@example.com', token: 'tok-SECRET' })
    // Main saved the site without its slash: that is no edit.
    expect(unsaved()).toBe(false)
    expect(value('Jira site')).toBe('https://team.atlassian.net')
    expect(screen.queryByText(AGAIN)).toBeNull()
    await open()
    expect(screen.queryByText(AGAIN)).toBeNull()
  })

  it('is only the field that was edited, over what is saved, and none once it is as saved again', async () => {
    fake(saved)
    render(<SettingsView />)
    // Before main has said what is saved.
    type('Jira site', 'https://other.atlassian.net')
    await waitFor(() => expect(value('Email')).toBe('me@example.com'))
    expect(value('Jira site')).toBe('https://other.atlassian.net')
    // A sync in the background changes nothing here.
    act(() => useUi.getState().setJira({ ...saved, lastSyncAt: 5 }))
    expect(value('Jira site')).toBe('https://other.atlassian.net')
    expect(unsaved()).toBe(true)
    type('Jira site', 'https://team.atlassian.net')
    expect(unsaved()).toBe(false)
    // An empty field is an edit too.
    type('Email', '')
    expect(value('Email')).toBe('')
    expect(unsaved()).toBe(true)
  })

  it('goes with its Discard, the token too, and back to what is saved', async () => {
    fake(saved)
    await open()
    await waitFor(() => expect(value('Email')).toBe('me@example.com'))
    expect(discard().disabled).toBe(true)
    type('Email', 'you@example.com')
    type('API token', 'tok-SECRET')
    fireEvent.click(discard())
    expect([value('Jira site'), value('Email'), value('API token')]).toEqual(['https://team.atlassian.net', 'me@example.com', ''])
    expect(unsaved()).toBe(false)
    expect(discard().disabled).toBe(true)
  })

  it('goes with Remove token', async () => {
    fake(saved)
    await open()
    await waitFor(() => expect(value('Email')).toBe('me@example.com'))
    type('Email', 'you@example.com')
    fireEvent.click(screen.getByRole('button', { name: 'Remove token' }))
    await screen.findByText('Token removed.')
    expect([value('Jira site'), value('Email')]).toEqual(['', ''])
    expect(unsaved()).toBe(false)
  })

  it('stays when its save fails, and when it is typed while a save is on its way', async () => {
    const { jira } = fake()
    await open()
    type('Jira site', 'https://team.atlassian.net')
    type('Email', 'me@example.com')
    type('API token', 'x')
    jira.save.mockRejectedValueOnce(new Error("Secure storage isn't available on this system"))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await screen.findByText("Secure storage isn't available on this system")
    expect(unsaved()).toBe(true)

    let finish: () => void = () => undefined
    const save = jira.save.getMockImplementation()!
    jira.save.mockImplementationOnce(async (c) => {
      await new Promise<void>((r) => (finish = r))
      return save(c)
    })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    type('Email', 'later@example.com')
    await act(async () => finish())
    await screen.findByText('Token saved.')
    expect([value('Jira site'), value('Email')]).toEqual(['https://team.atlassian.net', 'later@example.com'])
    expect(useUi.getState().jiraDraft).toEqual({ email: 'later@example.com' })
  })

  it('can be discarded also when the settings cannot be read', async () => {
    const api = fake()
    api.settings.read.mockRejectedValue(new Error('settings.json could not be read (EACCES), so nothing was changed in it.'))
    render(<SettingsView />)
    await screen.findByRole('alert')
    expect(discard().disabled).toBe(true)
    type('Email', 'me@example.com')
    fireEvent.click(discard())
    expect(value('Email')).toBe('')
    expect(unsaved()).toBe(false)
  })
})

describe('Settings: Jira search (JQL)', () => {
  const jql = (): HTMLInputElement => screen.getByLabelText('Jira search (JQL)') as HTMLInputElement

  it('shows the saved JQL with its help line and the default', async () => {
    fake(undefined, { settings: { jiraJql: 'project = X' } })
    render(<SettingsView />)
    await loaded()
    expect(jql().value).toBe('project = X')
    expect(screen.getByText('Which tickets show up, whether the watcher or the direct sync reads them.')).toBeTruthy()
    expect(screen.getByText(`Default: ${defaultSettings.jiraJql}`)).toBeTruthy()
  })

  it('rejects empty and over-long JQL, and Reset puts the default back', async () => {
    fake(undefined, { settings: { jiraJql: 'project = X' } })
    render(<SettingsView />)
    await loaded()
    type('Jira search (JQL)', '   ')
    expect(screen.getByText('Enter a JQL query.')).toBeTruthy()
    expect(isSaveOff()).toBe(true)
    type('Jira search (JQL)', 'x'.repeat(1001))
    expect(screen.getByText('The JQL query can be at most 1000 characters.')).toBeTruthy()
    expect(isSaveOff()).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Reset JQL' }))
    expect(jql().value).toBe(defaultSettings.jiraJql)
    expect(isSaveOff()).toBe(false)
  })

  it('saves an edited JQL', async () => {
    const api = fake()
    render(<SettingsView />)
    await loaded()
    type('Jira search (JQL)', 'project = SHOP ORDER BY updated DESC')
    fireEvent.click(inBar('Save'))
    await settle()
    expect(patchesOf(api.settings)).toEqual([{ jiraJql: 'project = SHOP ORDER BY updated DESC' }])
  })
})

describe('Settings: notes about settings.json', () => {
  it('shows what was removed from a hand-edited file', async () => {
    fake(undefined, { notices: ['Removed 2 invalid watcher tool names from settings.json.'] })
    render(<SettingsView />)
    expect(await screen.findByText('Removed 2 invalid watcher tool names from settings.json.')).toBeTruthy()
  })
  it('shows them too when the settings cannot be read', async () => {
    const api = fake(undefined, { notices: ['The app started with the watcher off.'] })
    api.settings.read.mockRejectedValue(new Error('settings.json could not be read (EACCES), so nothing was changed in it.'))
    render(<SettingsView />)
    expect(await screen.findByText('The app started with the watcher off.')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toBe('settings.json could not be read (EACCES), so nothing was changed in it.')
  })
  it('shows nothing when the file was clean', async () => {
    fake()
    render(<SettingsView />)
    await loaded()
    expect(screen.queryByText(/Removed .* invalid/)).toBeNull()
  })
})
