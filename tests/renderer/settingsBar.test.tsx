// The bar at the top of Settings: what is not saved yet, "Save" and "Discard".
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_WATCHER_TOOLS, defaultSettings, type Settings } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import { SettingsView } from '../../src/renderer/src/settings/SettingsView'
import { handleAppKey } from '../../src/renderer/src/shell/appKeys'
import { SidebarButton } from '../../src/renderer/src/shell/SidebarButton'
import { selectUnsaved, useUi } from '../../src/renderer/src/store'
import { fakePage, patchesOf } from './settingsFake'

const ui = () => useUi.getState()
const field = (label: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(label)
const type = (label: string, value: string): void => {
  act(() => field(label).focus())
  fireEvent.change(field(label), { target: { value } })
}
const click = (el: HTMLElement): void => {
  act(() => el.focus())
  fireEvent.click(el)
}
const settle = (): Promise<void> => act(async () => undefined)
const bar = (): HTMLElement | null => screen.queryByRole('region', { name: 'Not saved yet' })
const inBar = (name: string | RegExp): HTMLElement => within(bar()!).getByRole('button', { name })
const words = (): string => bar()!.querySelector('.settings-names')!.textContent
const INTERVAL = 'Check every (minutes, 15 to 30)'
const RULE = 'What changes how Claude works, or what runs on your Mac, waits for Save. Everything else saves by itself.'
const web = (name: string) => ({ path: `/work/${name}`, jiraProjectKeys: [], branchTemplate: '{key}-{title}' })
const setupOf = (name: string): HTMLInputElement => document.querySelector(`[data-place="repos setupCommand /work/${name}"]`)!

async function open(settings: Partial<Settings> = {}) {
  const page = fakePage(undefined, { settings })
  ui().setView('settings')
  render(<SettingsView />)
  await screen.findByLabelText(INTERVAL)
  await screen.findByText(/^Exact text for a Manual ticket/)
  return page
}

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(async () => {
  cleanup()
  await settle()
  setApi(null)
})

describe('the bar', () => {
  it('is there only while something waits, in the place of the one line that says the rule', async () => {
    await open()
    expect([bar(), screen.getByText(RULE).closest('.settings-top')?.querySelector('h1')?.textContent]).toEqual([null, 'Settings'])
    // What saves by itself brings none.
    type(INTERVAL, '3')
    expect(bar()).toBeNull()
    type('Setup command', 'npm ci')
    expect([words(), screen.queryByText(RULE)]).toEqual(['Not saved yet: setup command of app', null])
    type('Your lines for Manual tickets', 'Be short.')
    expect(words()).toBe('Not saved yet: setup command of app, Prompts')
    type('Setup command', '')
    type('Your lines for Manual tickets', '')
    expect(bar()).toBeNull()
    expect(screen.queryByRole('button', { name: /Save settings|Discard changes/ })).toBeNull()
  })

  it('"Save" sends all that waits and nothing else, says so, and what is wrong elsewhere does not hold it back', async () => {
    const { settings } = await open()
    type('Name of the variable with the port', 'PATH')
    type('Editor command', '@typed')
    act(() => ui().editSettings({ jql: 'project = SHOP' }))
    fireEvent.change(field('Setup command'), { target: { value: 'npm ci' } })
    fireEvent.click(field('Readable output for ticket sessions'))
    fireEvent.click(inBar('Save'))
    await settle()
    expect(patchesOf(settings)).toEqual([{ repos: [{ path: '/work/app', jiraProjectKeys: ['SHOP'], setupCommand: 'npm ci', branchTemplate: '{key}-{title}' }], jiraJql: 'project = SHOP', readableStyle: false }])
    expect(bar()).toBeNull()
    expect([field('Name of the variable with the port').value, field('Editor command').value]).toEqual(['PATH', '@typed'])
    expect(document.querySelector('.settings-heard')!.textContent).toBe('Saved: setup command of app, Jira search, Prompts')
    expect(field('Setup command').closest('.save-field')!.querySelector('.save-mark')!.textContent).toBe('Saved')
  })

  it('"Discard" takes back all that waits and nothing else', async () => {
    const { settings } = await open({ jiraJql: 'project = X' })
    type(INTERVAL, '3')
    type('Setup command', 'npm ci')
    type('Jira search (JQL)', '')
    click(screen.getByRole('button', { name: 'Remove watcher tool 1' }))
    click(inBar('Discard'))
    await settle()
    expect([field('Setup command').value, field('Jira search (JQL)').value, field('Watcher tool 1').value, field(INTERVAL).value]).toEqual(['', 'project = X', DEFAULT_WATCHER_TOOLS[0], '3'])
    expect([bar(), document.querySelector('.settings-heard')!.textContent]).toEqual([null, 'Discarded: setup command of app, watcher tools, Jira search'])
    expect(settings.patch).not.toHaveBeenCalled()
  })

  it('a save that main refuses: the reason stands in the bar and stays, and so does what was typed', async () => {
    const { settings } = await open()
    settings.patch.mockRejectedValueOnce(new Error("Error invoking remote method 'settings:patch': Error: The prompt pack changed since it was shown."))
    type('Your lines for Manual tickets', 'Be short.')
    fireEvent.click(inBar('Save'))
    await settle()
    const reason = within(bar()!).getByRole('alert')
    expect(reason.textContent).toBe('This could not be saved: The prompt pack changed since it was shown.')
    type('Your lines for Manual tickets', 'Be very short.')
    expect(within(bar()!).getByRole('alert')).toBe(reason)
    cleanup()
    render(<SettingsView />)
    await screen.findByLabelText(INTERVAL)
    expect([field('Your lines for Manual tickets').value, within(bar()!).getByRole('alert').textContent]).toEqual(['Be very short.', reason.textContent])
    fireEvent.click(inBar('Save'))
    await settle()
    expect([bar(), settings.saved().promptAdditions.manual]).toEqual([null, 'Be very short.'])
    type('Setup command', 'x')
    expect(within(bar()!).queryByRole('alert')).toBeNull()
  })

  it('what is typed while it saves stays, and waits', async () => {
    const { settings } = await open()
    let go = (): void => undefined
    const answer = settings.patch.getMockImplementation()!
    settings.patch.mockImplementationOnce(async (p) => {
      await new Promise<void>((r) => (go = r))
      return answer(p)
    })
    type('Setup command', 'npm ci')
    fireEvent.click(inBar('Save'))
    type('Setup command', 'npm ci && make')
    await act(async () => go())
    expect([settings.saved().repos[0]?.setupCommand, field('Setup command').value, words()]).toEqual(['npm ci', 'npm ci && make', 'Not saved yet: setup command of app'])
  })

  it('a command that is taken back while it saves stays taken back, waits, and can be saved at once', async () => {
    const { settings } = await open()
    const answers: Array<() => void> = []
    const answer = settings.patch.getMockImplementation()!
    settings.patch.mockImplementation(async (p) => {
      await new Promise<void>((r) => answers.push(r))
      return answer(p)
    })
    type('Setup command', 'rm -rf build')
    fireEvent.click(inBar('Save'))
    type('Setup command', '')
    // As it is saved now, and not as it will be: it is still named, and Save is no empty press.
    expect(words()).toBe('Not saved yet: setup command of app')
    await act(async () => answers.shift()!())
    expect([field('Setup command').value, words()]).toEqual(['', 'Not saved yet: setup command of app'])
    fireEvent.click(inBar('Save'))
    await act(async () => answers.shift()!())
    expect([settings.saved().repos[0]?.setupCommand, bar()]).toEqual([undefined, null])
  })

  it('the keyboard goes back to where it was, once the button that was pressed is gone', async () => {
    await open()
    type('Setup command', 'npm ci')
    click(inBar('Save'))
    await waitFor(() => expect(bar()).toBeNull())
    expect(document.activeElement).toBe(field('Setup command'))
    // From nowhere it goes to the title.
    act(() => field('Setup command').blur())
    fireEvent.click(field('Readable output for ticket sessions'))
    click(inBar('Discard'))
    await settle()
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Settings' }))
  })
})

describe('the names in the bar', () => {
  it('each go to their field, also to the lines of a ticket type that is not on the page', async () => {
    await open()
    type('Setup command', 'npm ci')
    act(() => ui().editSettings({ promptAdditions: { ...defaultSettings.promptAdditions, slack: 'Be short.' }, tools: [] }))
    fireEvent.click(inBar('setup command of app'))
    expect(document.activeElement).toBe(field('Setup command'))
    fireEvent.click(inBar('Prompts'))
    expect(document.activeElement).toBe(field('Your lines for Slack tickets'))
    // No tool is left to go to.
    fireEvent.click(inBar('watcher tools'))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add tool' }))
  })

  it('one that is not valid comes first and says so, Save is off, and pressing it goes there', async () => {
    const { settings } = await open()
    type('Setup command', 'npm ci')
    act(() => ui().editSettings({ tools: [...DEFAULT_WATCHER_TOOLS, 'Bash'], promptAdditions: { ...defaultSettings.promptAdditions, jira: 'x'.repeat(2001), manual: 'fine' } }))
    expect(words()).toBe('Not saved yet: watcher tools (not valid), Prompts (not valid), setup command of app')
    const save = inBar('Save')
    expect([save.getAttribute('aria-disabled'), document.getElementById(save.getAttribute('aria-describedby')!)?.textContent]).toEqual(['true', words()])
    fireEvent.click(save)
    await settle()
    expect([settings.patch.mock.calls.length, document.activeElement]).toEqual([0, field(`Watcher tool ${DEFAULT_WATCHER_TOOLS.length + 1}`)])
    // The type that is wrong, and not the first that was changed.
    fireEvent.click(inBar(/^Prompts/))
    expect(document.activeElement).toBe(field('Your lines for Jira tickets'))
    act(() => ui().editSettings({ tools: DEFAULT_WATCHER_TOOLS, promptAdditions: defaultSettings.promptAdditions }))
    expect(inBar('Save').getAttribute('aria-disabled')).toBe('false')
  })

  it('are three at most, and the others open below', async () => {
    const names = ['a', 'b', 'c', 'd', 'e']
    await open({ repos: names.map(web) })
    for (const n of names) fireEvent.change(setupOf(n), { target: { value: 'x' } })
    expect(words()).toBe('Not saved yet: setup command of a, setup command of b, setup command of c and 2 more')
    const more = inBar('2 more')
    expect(more.getAttribute('aria-expanded')).toBe('false')
    click(more)
    const list = within(bar()!).getByRole('list')
    expect(within(list).getAllByRole('button').map((b) => b.textContent)).toEqual(['setup command of d', 'setup command of e'])
    fireEvent.keyDown(list, { key: 'Escape' })
    expect([within(bar()!).queryByRole('list'), document.activeElement]).toEqual([null, more])
    click(more)
    fireEvent.click(inBar('setup command of e'))
    expect([document.activeElement, within(bar()!).queryByRole('list')]).toEqual([setupOf('e'), null])
    // It goes too when the keyboard goes elsewhere.
    click(more)
    act(() => field('Editor command').focus())
    expect(within(bar()!).queryByRole('list')).toBeNull()
  })
})

describe('⌘S in Settings', () => {
  const command = (target: Element, more: object = {}): boolean => {
    const e = new KeyboardEvent('keydown', { key: 's', code: 'KeyS', metaKey: true, bubbles: true, cancelable: true, ...more })
    const hear = (x: KeyboardEvent): void => void handleAppKey(x, true, () => undefined)
    window.addEventListener('keydown', hear, true)
    act(() => void target.dispatchEvent(e))
    window.removeEventListener('keydown', hear, true)
    return e.defaultPrevented
  }

  it('saves what waits and the field at hand, from everywhere, and leaves the sidebar and the keyboard alone', async () => {
    const { settings } = await open()
    fireEvent.change(field('Setup command'), { target: { value: 'npm ci' } })
    type('Editor command', '@a')
    expect(command(field('Editor command'))).toBe(true)
    await settle()
    expect(settings.saved()).toMatchObject({ editorCommand: '@a', repos: [{ setupCommand: 'npm ci' }] })
    expect([ui().sidebarHidden, bar(), document.activeElement]).toEqual([false, null, field('Editor command')])
    // Nothing to save: it is no other key then.
    expect(command(document.body)).toBe(true)
    await settle()
    expect([ui().sidebarHidden, settings.patch.mock.calls.length]).toEqual([false, 2])
  })

  it('from the terminal below Settings: it saves, and the session hears nothing of it', async () => {
    const { settings } = await open()
    fireEvent.change(field('Setup command'), { target: { value: 'npm ci' } })
    const pane = document.body.appendChild(document.createElement('div'))
    pane.className = 'term-pane'
    pane.dataset['ticket'] = 't1'
    const terminal = pane.appendChild(document.createElement('textarea'))
    const heard = vi.fn()
    terminal.addEventListener('keydown', heard)
    act(() => terminal.focus())
    expect(command(terminal)).toBe(true)
    await settle()
    expect([settings.saved().repos[0]?.setupCommand, heard.mock.calls.length, document.activeElement, ui().sidebarHidden]).toEqual(['npm ci', 0, terminal, false])
    pane.remove()
  })

  it('goes to what is not valid instead', async () => {
    const { settings } = await open()
    type('Jira search (JQL)', '')
    act(() => field(INTERVAL).focus())
    command(field(INTERVAL))
    await settle()
    expect([document.activeElement, settings.patch.mock.calls.length]).toEqual([field('Jira search (JQL)'), 0])
  })

  it('does it once when it is held, and nothing under a dialog', async () => {
    const { settings } = await open()
    type('Setup command', 'npm ci')
    command(document.body, { repeat: true })
    const dialog = document.body.appendChild(document.createElement('div'))
    dialog.setAttribute('aria-modal', 'true')
    command(document.body)
    dialog.remove()
    await settle()
    expect(settings.patch).not.toHaveBeenCalled()
  })

  it('hides the sidebar everywhere else, and only there its button names the key', async () => {
    await open()
    cleanup()
    render(<SidebarButton />)
    const button = screen.getByRole('button', { name: 'Hide sidebar' })
    expect([button.title, button.getAttribute('aria-keyshortcuts')]).toEqual(['Hide sidebar', null])
    act(() => ui().setView('worktrees'))
    expect([button.title.startsWith('Hide sidebar ('), button.getAttribute('aria-keyshortcuts')]).toEqual([true, expect.any(String)])
    command(document.body)
    expect(ui().sidebarHidden).toBe(true)
  })
})

describe('the Jira form', () => {
  it('is not in the bar, and has a Discard of its own', async () => {
    await open()
    const discard = screen.getByRole<HTMLButtonElement>('button', { name: 'Discard' })
    expect(discard.disabled).toBe(true)
    type('Email', 'you@example.com')
    type('API token', 'tok')
    expect([bar(), selectUnsaved(ui()), discard.disabled]).toEqual([null, true, false])
    click(discard)
    expect([field('Email').value, field('API token').value, selectUnsaved(ui())]).toEqual(['', '', false])
  })
})
