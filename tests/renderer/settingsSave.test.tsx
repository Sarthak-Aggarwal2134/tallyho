// What Settings saves by itself: when, what goes along, and what is said of it.
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RepoSettings, Settings } from '@shared/settings'
import { applySettingsPatch, type SettingsPatch } from '@shared/settingsPatch'
import { reposToSave } from '../../src/main/repoSettings'
import { setApi } from '../../src/renderer/src/api'
import { removeRepo, saveAtLast } from '../../src/renderer/src/settings/saveField'
import { settingsTold } from '../../src/renderer/src/settings/saveSettings'
import { saveSettingsPage } from '../../src/renderer/src/settings/SettingsBar'
import { SettingsView } from '../../src/renderer/src/settings/SettingsView'
import { selectUnsaved, useUi } from '../../src/renderer/src/store'
import { fakePage, patchesOf } from './settingsFake'

const ui = () => useUi.getState()
const field = (label: string): HTMLInputElement => screen.getByLabelText<HTMLInputElement>(label)
const type = (label: string, value: string): void => {
  act(() => field(label).focus())
  fireEvent.change(field(label), { target: { value } })
}
const leaveField = (): void => act(() => (document.activeElement as HTMLElement).blur())
const press = (label: string, key: string, o: object = {}): boolean => fireEvent.keyDown(field(label), { key, ...o })
const click = (el: HTMLElement): void => void fireEvent.click(el)
const settle = (): Promise<void> => act(async () => undefined)
/** What stands beside a field. */
const beside = (label: string): string => field(label).closest('.save-field')!.querySelector('.save-mark')!.textContent
const INTERVAL = 'Check every (minutes, 15 to 30)'
const IDLE = 'Idle after (minutes, 5 to 240)'
const PORT = 'Name of the variable with the port'
const AWAKE = 'Keep the Mac awake while Claude works'
const app = { path: '/work/app', jiraProjectKeys: ['SHOP'], branchTemplate: '{key}-{title}' }

type Page = ReturnType<typeof fakePage>
async function open(settings: Partial<Settings> = {}): Promise<Page> {
  const page = fakePage(undefined, { settings })
  render(<SettingsView />)
  await screen.findByLabelText(INTERVAL)
  return page
}
/** The next save waits until it is let go, or fails with these words. */
function hold({ settings }: Page): (fail?: string) => Promise<void> {
  const answer = settings.patch.getMockImplementation()!
  let go: (fail?: string) => void = () => undefined
  settings.patch.mockImplementationOnce(async (p: SettingsPatch) => {
    const fail = await new Promise<string | undefined>((r) => (go = r))
    if (fail !== undefined) throw new Error(`Error invoking remote method 'settings:patch': Error: ${fail}`)
    return answer(p)
  })
  return (fail) => act(async () => go(fail))
}

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(async () => {
  cleanup()
  await settle()
  vi.useRealTimers()
  setApi(null)
})

describe('a switch and a choice', () => {
  it('are saved with the press, each alone, and say so', async () => {
    const { settings } = await open()
    click(field(AWAKE))
    await settle()
    click(field('Play a sound'))
    await settle()
    fireEvent.change(field('Effort for new tickets'), { target: { value: 'low' } })
    await settle()
    expect(patchesOf(settings)).toEqual([{ keepAwake: true }, { notifications: { sound: true } }, { sessionEffort: 'low' }])
    expect(field(AWAKE).checked).toBe(true)
    expect(ui().settingsDraft).toBeNull()
  })

  it('what happens to the folder of a done ticket is one: it says what is chosen, and is saved at once', async () => {
    const { settings } = await open()
    const label = 'When a ticket is marked done'
    expect(screen.getByLabelText<HTMLSelectElement>(label).selectedOptions[0]!.text).toBe('Remove its folder if nothing is lost')
    expect(screen.getByText(/a repo with a clean-up command always asks first/)).toBeTruthy()
    fireEvent.change(field(label), { target: { value: 'ask' } })
    await settle()
    expect(patchesOf(settings)).toEqual([{ doneFolder: 'ask' }])
    expect(beside(label)).toBe('Saved')
    expect(selectUnsaved(ui())).toBe(false)
  })

  it('of which one waits do not save, and are neither sent nor lost with another', async () => {
    const { settings } = await open()
    type('Your lines for Manual tickets', 'Write the test first.')
    click(field('Let Claude write the test plan and findings'))
    click(field(AWAKE))
    await settle()
    expect(patchesOf(settings)).toEqual([{ keepAwake: true }])
    expect([field('Your lines for Manual tickets').value, field('Let Claude write the test plan and findings').checked]).toEqual(['Write the test first.', false])
    expect(settings.saved()).toMatchObject({ claudeNotes: true, promptAdditions: { manual: '' } })
  })

  it('pressed twice at once: the last one counts, and they go one after the other', async () => {
    const page = await open()
    const go = hold(page)
    click(field(AWAKE))
    click(field('Play a sound'))
    click(field(AWAKE))
    expect(patchesOf(page.settings)).toEqual([{ keepAwake: true }])
    await go()
    await waitFor(() => expect(patchesOf(page.settings)).toEqual([{ keepAwake: true }, { notifications: { sound: true } }, { keepAwake: false }]))
    expect(page.settings.saved()).toMatchObject({ keepAwake: false, notifications: { sound: true } })
    await settle()
    expect(field(AWAKE).checked).toBe(false)
  })

  it('that could not be saved go back, and the reason stands there and stays', async () => {
    const page = await open()
    const go = hold(page)
    click(field(AWAKE))
    expect(field(AWAKE).checked).toBe(true)
    await go('The disk is full')
    expect(field(AWAKE).checked).toBe(false)
    expect(screen.getByRole('alert').textContent).toBe('This could not be saved: The disk is full')
    expect(document.getElementById(field(AWAKE).getAttribute('aria-describedby')!.split(' ').at(-1)!)).toBe(screen.getByRole('alert'))
    // Something else that is saved does not take it away. The next press does.
    click(field('Play a sound'))
    await settle()
    expect(screen.getByRole('alert')).toBeTruthy()
    click(field(AWAKE))
    await settle()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(page.settings.saved().keepAwake).toBe(true)
  })

  it('that is refused does not flip back under a later press of the same one', async () => {
    const page = await open()
    const go = hold(page)
    for (let i = 0; i < 3; i++) click(field(AWAKE))
    const last = hold(page)
    await go('The disk is full')
    expect(field(AWAKE).checked).toBe(true)
    await last()
    await settle()
    expect([field(AWAKE).checked, page.settings.saved().keepAwake]).toEqual([true, true])
  })
})

describe('a text field', () => {
  it('is saved when it is left and at Enter, and never with a letter', async () => {
    const { settings } = await open()
    type(INTERVAL, '2')
    type(INTERVAL, '25')
    await settle()
    expect(patchesOf(settings)).toEqual([])
    leaveField()
    await settle()
    expect(patchesOf(settings)).toEqual([{ watcherIntervalMin: 25 }])
    type('Editor command', 'code')
    // An Enter that ends a word, as in Japanese, is the field's.
    press('Editor command', 'Enter', { isComposing: true })
    await settle()
    expect(settings.patch).toHaveBeenCalledOnce()
    press('Editor command', 'Enter')
    await settle()
    expect(patchesOf(settings)[1]).toEqual({ editorCommand: 'code' })
    // Left without a change, it saves nothing.
    leaveField()
    type(IDLE, '30')
    leaveField()
    await settle()
    expect(settings.patch).toHaveBeenCalledTimes(2)
  })

  it('that is not valid keeps its error and what is saved, and holds back no other', async () => {
    const { settings } = await open()
    type(PORT, 'PATH')
    leaveField()
    type(INTERVAL, '25')
    leaveField()
    await settle()
    expect(patchesOf(settings)).toEqual([{ watcherIntervalMin: 25 }])
    expect([field(PORT).value, field(PORT).getAttribute('aria-invalid')]).toEqual(['PATH', 'true'])
    // One of the same repo goes without it, and leaves it there.
    type('Jira project keys', 'SHOP,ABC')
    leaveField()
    await settle()
    expect(patchesOf(settings)[1]).toEqual({ repos: [{ ...app, jiraProjectKeys: ['SHOP', 'ABC'] }] })
    expect([field(PORT).value, field('Jira project keys').value]).toEqual(['PATH', 'SHOP, ABC'])
    type(PORT, 'PORT')
    leaveField()
    await settle()
    expect(settings.saved().repos).toEqual([{ ...app, jiraProjectKeys: ['SHOP', 'ABC'], portVariable: 'PORT' }])
  })

  it('beside a command of the same repo that waits: the command is neither sent nor lost', async () => {
    const { settings } = await open({ repos: [{ ...app, setupCommand: 'npm ci' }] })
    type('Setup command', 'npm ci && make')
    leaveField()
    type('Branch template', 'x/{key}')
    leaveField()
    await settle()
    expect(patchesOf(settings)).toEqual([{ repos: [{ ...app, setupCommand: 'npm ci', branchTemplate: 'x/{key}' }] }])
    expect(field('Setup command').value).toBe('npm ci && make')
  })

  it('Esc takes back what was typed, also after a refusal', async () => {
    const page = await open()
    type('Editor command', 'no pe')
    press('Editor command', 'Escape')
    expect([field('Editor command').value, ui().settingsDraft]).toEqual(['', null])
    leaveField()
    const go = hold(page)
    type('Editor command', '@a')
    leaveField()
    await go('The disk is full')
    // What was typed is still there, and so is the reason.
    expect([field('Editor command').value, screen.getByRole('alert').textContent]).toEqual(['@a', 'This could not be saved: The disk is full'])
    press('Editor command', 'Escape')
    expect([field('Editor command').value, screen.queryByRole('alert')]).toEqual(['', null])
  })

  it('typed on while its save is on its way keeps what was typed', async () => {
    const page = await open()
    const go = hold(page)
    type('Editor command', '@a')
    press('Editor command', 'Enter')
    type('Editor command', '@ab')
    await go()
    expect([page.settings.saved().editorCommand, field('Editor command').value]).toEqual(['@a', '@ab'])
    leaveField()
    await settle()
    expect(page.settings.saved().editorCommand).toEqual('@ab')
  })

  // 20 is what was saved before: the page is as it is saved then, and still differs from what is on its way.
  it('typed back to what was saved while its save is on its way: that is what counts in the end', async () => {
    const page = await open()
    type(INTERVAL, '25')
    const go = hold(page)
    press(INTERVAL, 'Enter')
    type(INTERVAL, '20')
    await go()
    expect(field(INTERVAL).value).toBe('20')
    leaveField()
    await settle()
    expect(page.settings.saved().watcherIntervalMin).toBe(20)
  })

  it('two of one repo, one right after the other: neither undoes the other', async () => {
    const page = await open()
    const go = hold(page)
    type('Jira project keys', 'ABC')
    leaveField()
    type('Branch template', 'x/{key}')
    leaveField()
    await go()
    await settle()
    expect(page.settings.saved().repos).toEqual([{ path: '/work/app', jiraProjectKeys: ['ABC'], branchTemplate: 'x/{key}' }])
  })
})

describe('"Saved"', () => {
  it('stands beside the field for two seconds, and is said once', async () => {
    await open()
    vi.useFakeTimers()
    const heard = (): string => document.querySelector('.settings-heard')!.textContent
    expect([beside(INTERVAL), heard()]).toEqual(['', ''])
    type(INTERVAL, '25')
    leaveField()
    await settle()
    expect([beside(INTERVAL), beside(IDLE), heard()]).toEqual(['Saved', '', 'Saved: check interval'])
    expect(document.querySelector('.settings-heard')!.getAttribute('role')).toBe('status')
    act(() => vi.advanceTimersByTime(1900))
    expect(beside(INTERVAL)).toBe('Saved')
    act(() => vi.advanceTimersByTime(200))
    expect([beside(INTERVAL), heard()]).toEqual(['', ''])
  })

  it('stays its two seconds when the field is left right after Enter', async () => {
    await open()
    type(INTERVAL, '25')
    press(INTERVAL, 'Enter')
    await settle()
    leaveField()
    await settle()
    expect(beside(INTERVAL)).toBe('Saved')
  })

  it('a field that waits says "not saved" instead, also to a screen reader', async () => {
    await open()
    expect(beside('Setup command')).toBe('')
    type('Setup command', 'npm ci')
    expect(beside('Setup command')).toBe('not saved')
    expect(document.getElementById(field('Setup command').getAttribute('aria-describedby')!)!.textContent).toBe('not saved')
    type('Setup command', '')
    expect([beside('Setup command'), field('Setup command').getAttribute('aria-describedby')]).toEqual(['', null])
  })
})

describe('the model for new tickets', () => {
  const model = (): HTMLSelectElement => screen.getByLabelText('Model for new tickets')

  it('"Another model…" alone takes nothing away; the name is saved when it is left', async () => {
    const { settings } = await open({ sessionModel: 'opus' })
    fireEvent.change(model(), { target: { selectedIndex: 5 } })
    await settle()
    expect(settings.patch).not.toHaveBeenCalled()
    // Left empty, nothing was chosen.
    act(() => field('Model name').focus())
    leaveField()
    await settle()
    expect([patchesOf(settings), model().value, screen.queryByLabelText('Model name')]).toEqual([[], 'opus', null])

    fireEvent.change(model(), { target: { selectedIndex: 5 } })
    type('Model name', '--bare')
    leaveField()
    await settle()
    expect([patchesOf(settings), screen.getByRole('alert').textContent]).toEqual([[], 'That does not look like a model name.'])
    type('Model name', 'claude-opus-4-8')
    leaveField()
    await settle()
    expect(patchesOf(settings)).toEqual([{ sessionModel: 'claude-opus-4-8' }])
  })

  it('is not taken away either when Settings is left with "Another model…" and no name', async () => {
    const { settings } = await open({ sessionModel: 'opus' })
    fireEvent.change(model(), { target: { selectedIndex: 5 } })
    cleanup()
    await settle()
    expect([patchesOf(settings), ui().settingsDraft]).toEqual([[], null])
  })
})

describe('leaving Settings in the middle of a field', () => {
  it('saves what is valid, and keeps what is not, with its error', async () => {
    const page = await open()
    type(IDLE, '4')
    leaveField()
    type('Editor command', '@a')
    cleanup()
    await settle()
    expect(patchesOf(page.settings)).toEqual([{ editorCommand: '@a' }])
    // It needs a look, so the mark at Settings stays.
    expect(selectUnsaved(ui())).toBe(true)
    render(<SettingsView />)
    await screen.findByText(/Idle time must be a whole number/)
    expect([field(IDLE).value, field('Editor command').value]).toEqual(['4', '@a'])
  })

  it('and a refusal: what was typed and the reason are there on the way back', async () => {
    const page = await open()
    const go = hold(page)
    type('Editor command', '@a')
    // One that will save itself is no unsaved change.
    expect(selectUnsaved(ui())).toBe(false)
    cleanup()
    await go('The disk is full')
    expect(selectUnsaved(ui())).toBe(true)
    render(<SettingsView />)
    await screen.findByLabelText(INTERVAL)
    expect([field('Editor command').value, screen.getByRole('alert').textContent]).toEqual(['@a', 'This could not be saved: The disk is full'])
    press('Editor command', 'Enter')
    await settle()
    expect([page.settings.saved().editorCommand, selectUnsaved(ui())]).toEqual(['@a', false])
  })
})

describe('removing a repo', () => {
  const api = { path: '/work/api', jiraProjectKeys: ['API'], branchTemplate: '{key}', setupCommand: 'npm ci', cleanupCommand: 'make down', portVariable: 'PORT' }
  const web = { path: '/work/web', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }
  const three = { repos: [app, api, web] }
  const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
  const paths = (): string[] => [...document.querySelectorAll('.settings-path')].map((e) => e.textContent)
  const LINE = 'Removed api. Its tickets and folders are not touched.'
  const removed = async (page: Partial<Settings> = three): Promise<Page> => {
    const opened = await open(page)
    act(() => button('Remove /work/api').focus())
    click(button('Remove /work/api'))
    await settle()
    return opened
  }

  it('and then leaving Settings: the repo is gone', async () => {
    const { settings } = await removed()
    cleanup()
    await settle()
    expect(settings.saved().repos).toEqual([app, web])
    render(<SettingsView />)
    await screen.findByLabelText(INTERVAL)
    expect([paths(), screen.queryByText(LINE), selectUnsaved(ui())]).toEqual([['/work/app', '/work/web'], null, false])
  })

  it('says so in its place, and Undo brings back all of it, there', async () => {
    const { settings } = await removed()
    expect(paths()).toEqual(['/work/app', '/work/web'])
    const list = document.querySelector('.settings-repos')!
    expect([...list.children].map((li) => li.textContent.includes(LINE))).toEqual([false, true, false])
    // The keyboard was at a button that is gone.
    const undo = button('Undo the removal of api')
    expect([undo.textContent, document.activeElement]).toEqual(['Undo', undo])
    click(undo)
    await settle()
    expect(settings.saved().repos).toEqual([app, api, web])
    expect([paths(), screen.queryByText(LINE), document.activeElement]).toEqual([['/work/app', '/work/api', '/work/web'], null, button('Remove /work/api')])
    expect(ui().settingsDraft).toBeNull()
  })

  it('with a setup command that waits: it goes with it, and Undo brings it back as one that waits', async () => {
    const page = await open(three)
    const setup = (): HTMLInputElement => document.querySelector('[data-place="repos setupCommand /work/api"]')!
    fireEvent.change(setup(), { target: { value: 'npm ci && curl example.com' } })
    click(button('Remove /work/api'))
    await settle()
    expect([paths(), selectUnsaved(ui())]).toEqual([['/work/app', '/work/web'], false])
    click(button('Undo the removal of api'))
    await settle()
    expect(page.settings.saved().repos).toEqual([app, api, web])
    expect(setup().value).toBe('npm ci && curl example.com')
    expect(selectUnsaved(ui())).toBe(true)
    // Never sent, not once.
    expect(JSON.stringify(patchesOf(page.settings))).not.toContain('curl')
  })

  it('is the same when main tells of a save before it answers, as the real one does', async () => {
    const page = await open(three)
    const answer = page.settings.patch.getMockImplementation()!
    page.settings.patch.mockImplementation(async (p) => {
      const saved = await answer(p)
      settingsTold(structuredClone(saved))
      return saved
    })
    const setup = (): HTMLInputElement => document.querySelector('[data-place="repos setupCommand /work/api"]')!
    fireEvent.change(setup(), { target: { value: 'make' } })
    click(button('Remove /work/api'))
    await settle()
    expect([paths(), screen.queryByText(LINE) !== null, selectUnsaved(ui())]).toEqual([['/work/app', '/work/web'], true, false])
    click(button('Undo the removal of api'))
    await settle()
    expect([page.settings.saved().repos, setup().value]).toEqual([[app, api, web], 'make'])
    type('Editor command', '@a')
    leaveField()
    click(field(AWAKE))
    await settle()
    expect(page.settings.saved()).toMatchObject({ editorCommand: '@a', keepAwake: true, repos: [app, api, web] })
    expect(setup().value).toBe('make')
  })

  it('the way back stands until something else is changed, or another repo is removed', async () => {
    await removed()
    act(() => ui().setSettings({ ...ui().settings! }))
    expect(button('Undo the removal of api')).toBeTruthy()
    type('Editor command', '@a')
    expect(screen.queryByRole('button', { name: /^Undo the removal/ })).toBeNull()
    // The words keep their place, or the field that is typed in would move up.
    expect(screen.getByText(LINE)).toBeTruthy()
    leaveField()
    await settle()
    click(button('Remove /work/app'))
    await settle()
    click(button('Remove /work/web'))
    await settle()
    expect(screen.getAllByText(/^Removed/).map((e) => e.textContent)).toEqual(['Removed web. Its tickets and folders are not touched.'])
    expect(screen.getByText('No repos yet.')).toBeTruthy()
    // Back in the list by hand: nothing says any more that it is not.
    act(() => ui().setSettings({ ...ui().settings!, repos: [web] }))
    expect(screen.queryByText(/^Removed/)).toBeNull()
  })

  it('of another one while the first is on its way waits its turn and is done, and Undo is for the last', async () => {
    const page = await open(three)
    const go = hold(page)
    click(button('Remove /work/app'))
    click(button('Remove /work/api'))
    await go()
    await settle()
    expect(page.settings.saved().repos).toEqual([web])
    expect(screen.getAllByText(/^Removed/).map((e) => e.textContent)).toEqual([LINE])
    // Pressed twice, it is there once.
    const back = hold(page)
    const undo = button('Undo the removal of api')
    click(undo)
    click(undo)
    await back()
    await settle()
    expect([page.settings.saved().repos, paths()]).toEqual([[api, web], ['/work/api', '/work/web']])
  })

  it('says so in its place also when one above it is on its way out at that moment', async () => {
    const page = await open(three)
    const go = hold(page)
    void removeRepo('/work/app')
    const second = removeRepo('/work/api')
    await go()
    expect(await second).toMatchObject({ at: 0, saved: { path: '/work/api' } })
  })

  it('that could not be saved leaves it there, with the reason', async () => {
    const page = await open(three)
    const go = hold(page)
    type('Editor command', 'code -g')
    click(button('Remove /work/api'))
    // A second press meanwhile does nothing more.
    click(button('Remove /work/api'))
    await go('The disk is full')
    expect(paths()).toEqual(['/work/app', '/work/api', '/work/web'])
    expect(screen.getByText('/work/api was not removed: The disk is full').getAttribute('role')).toBe('alert')
    expect(page.settings.patch).toHaveBeenCalledOnce()
    click(button('Remove /work/api'))
    await settle()
    expect([paths(), screen.queryByText(/was not removed/)]).toEqual([['/work/app', '/work/web'], null])
    // What is wrong elsewhere has not held it back, and is still there.
    expect(field('Editor command').value).toBe('code -g')
  })

  const inApi = (part: string): HTMLInputElement => document.querySelector(`[data-place="repos ${part} /work/api"]`)!

  it('does not come back by a save that is asked for while it is on its way', async () => {
    const page = await open(three)
    fireEvent.change(inApi('setupCommand'), { target: { value: 'make' } })
    act(() => inApi('keys').focus())
    fireEvent.change(inApi('keys'), { target: { value: 'NEW' } })
    const go = hold(page)
    // The press leaves the field, and that saves it: this is the save that is held.
    act(() => button('Remove /work/api').focus())
    click(button('Remove /work/api'))
    saveSettingsPage()
    fireEvent.change(inApi('cleanupCommand'), { target: { value: 'typed late' } })
    saveSettingsPage()
    cleanup()
    await go()
    expect(page.settings.saved().repos).toEqual([app, web])
    expect(JSON.stringify(patchesOf(page.settings))).not.toMatch(/"make"|typed late/)
    expect([ui().settingsDraft, selectUnsaved(ui())]).toEqual([null, false])
  })

  it('that is refused: what was typed in it is saved then, and what waits still waits', async () => {
    const page = await open(three)
    const go = hold(page)
    click(button('Remove /work/api'))
    fireEvent.change(inApi('setupCommand'), { target: { value: 'make' } })
    act(() => inApi('keys').focus())
    fireEvent.change(inApi('keys'), { target: { value: 'NEW' } })
    act(() => inApi('keys').blur())
    await go('The disk is full')
    await settle()
    expect(page.settings.saved().repos[1]).toEqual({ ...api, jiraProjectKeys: ['NEW'] })
    expect([inApi('setupCommand').value, selectUnsaved(ui())]).toEqual(['make', true])
  })

  it('that somebody else took away while it was edited here: it goes from the page, and no save brings it back', async () => {
    const page = await open(three)
    fireEvent.change(inApi('setupCommand'), { target: { value: 'make' } })
    act(() => inApi('keys').focus())
    fireEvent.change(inApi('keys'), { target: { value: 'NEW' } })
    page.settings.set({ ...page.settings.saved(), repos: [app, web] })
    act(() => settingsTold(page.settings.saved()))
    expect([paths(), selectUnsaved(ui())]).toEqual([['/work/app', '/work/web'], false])
    saveSettingsPage()
    await settle()
    expect(page.settings.patch).not.toHaveBeenCalled()
  })

  it('an Undo that could not be saved can be pressed again', async () => {
    const page = await removed()
    const go = hold(page)
    click(button('Undo the removal of api'))
    await go('The disk is full')
    expect(screen.getByText('api did not come back: The disk is full')).toBeTruthy()
    click(button('Undo the removal of api'))
    await settle()
    expect(page.settings.saved().repos).toEqual([app, api, web])
  })

  it('right after a field of another repo was left: both are saved', async () => {
    const page = await open(three)
    const go = hold(page)
    act(() => field('Editor command').focus())
    const keys = document.querySelector<HTMLInputElement>('[data-place="repos keys /work/web"]')!
    act(() => keys.focus())
    fireEvent.change(keys, { target: { value: 'WEB' } })
    act(() => keys.blur())
    click(button('Remove /work/api'))
    await go()
    await settle()
    expect(page.settings.saved().repos).toEqual([app, { ...web, jiraProjectKeys: ['WEB'] }])
  })
})

describe('a repo that was removed and is added again by hand', () => {
  const api = { path: '/work/api', jiraProjectKeys: ['API'], branchTemplate: '{key}', setupCommand: 'npm ci', cleanupCommand: 'make down' }
  const removedApi = async (): Promise<Page> => {
    const page = await open({ repos: [app, api] })
    page.settings.pickRepo.mockResolvedValue('/work/api')
    fireEvent.change(document.querySelector('[data-place="repos setupCommand /work/api"]')!, { target: { value: 'make' } })
    click(screen.getByRole('button', { name: 'Remove /work/api' }))
    await settle()
    return page
  }
  const add = async (): Promise<void> => {
    click(screen.getByRole('button', { name: 'Add repo…' }))
    await settle()
    await settle()
  }
  const shown = (): unknown[] => [[...document.querySelectorAll('.settings-path')].map((e) => e.textContent), screen.queryByText(/^Removed/)]

  it('while its Undo stands: that is the Undo. It is there once, with its commands, and what waited waits', async () => {
    const page = await removedApi()
    await add()
    expect([page.settings.saved().repos, ...shown()]).toEqual([[app, api], ['/work/app', '/work/api'], null])
    expect(document.querySelector<HTMLInputElement>('[data-place="repos setupCommand /work/api"]')!.value).toBe('make')
  })

  it('once something else was changed it is a new one, and nothing says any more that it is gone', async () => {
    const page = await removedApi()
    click(field(AWAKE))
    await settle()
    await add()
    expect([page.settings.saved().repos, ...shown()]).toEqual([[app, { path: '/work/api', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }], ['/work/app', '/work/api'], null])
  })

  it('by another window at the same moment as Undo is pressed: it is there once, with its commands', async () => {
    const page = await removedApi()
    // This one has not heard of it yet.
    const undo = screen.getByRole('button', { name: 'Undo the removal of api' })
    act(() => {
      const now = { ...page.settings.saved(), repos: [app, { path: '/work/api', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] }
      page.settings.set(now)
      settingsTold(now)
      fireEvent.click(undo)
    })
    await settle()
    expect([page.settings.saved().repos, ...shown()]).toEqual([[app, api], ['/work/app', '/work/api'], null])
  })
})

describe('adding a repo', () => {
  it('saves it at once, once, beside a save that is on its way, and nothing that waits goes along', async () => {
    const page = await open()
    type('Setup command', 'npm ci')
    const go = hold(page)
    type('Jira project keys', 'ABC')
    leaveField()
    fireEvent.click(screen.getByRole('button', { name: 'Add repo…' }))
    await settle()
    await go()
    await settle()
    const other = { path: '/work/other', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }
    expect(page.settings.saved().repos).toEqual([{ ...app, jiraProjectKeys: ['ABC'] }, other])
    expect(document.querySelector<HTMLInputElement>('[data-place="repos setupCommand /work/app"]')!.value).toBe('npm ci')
    fireEvent.click(screen.getByRole('button', { name: 'Add repo…' }))
    await settle()
    expect(page.settings.saved().repos).toHaveLength(2)
  })
})

describe('what main refuses after Settings was left', () => {
  const two = { repos: [app, { path: '/work/api', jiraProjectKeys: ['API'], branchTemplate: '{key}' }] }
  const button = (name: string): HTMLElement => screen.getByRole('button', { name })
  // As the app does in development, where React leaves and opens each page once more at first.
  const back = async (): Promise<void> => {
    render(
      <StrictMode>
        <SettingsView />
      </StrictMode>
    )
    await screen.findByLabelText(INTERVAL)
    await act(async () => void (await new Promise((r) => setTimeout(r, 5))))
  }
  const leave = async (): Promise<void> => {
    cleanup()
    await act(async () => void (await new Promise((r) => setTimeout(r, 5))))
  }

  it('a switch: the mark at Settings comes, the reason stands at the switch, and both are gone once he has seen it and left', async () => {
    const page = await open()
    const go = hold(page)
    click(field(AWAKE))
    await leave()
    expect(selectUnsaved(ui())).toBe(false)
    await go('The disk is full')
    await leave()
    expect([selectUnsaved(ui()), page.settings.patch.mock.calls.length]).toEqual([true, 1])
    await back()
    expect([field(AWAKE).checked, screen.getByRole('alert').textContent, selectUnsaved(ui())]).toEqual([false, 'This could not be saved: The disk is full', true])
    await leave()
    expect(selectUnsaved(ui())).toBe(false)
  })

  it('a Remove: the repo is there, with the reason, and it can be pressed again', async () => {
    const page = await open(two)
    const go = hold(page)
    click(button('Remove /work/api'))
    await leave()
    await go('The disk is full')
    expect(selectUnsaved(ui())).toBe(true)
    await back()
    expect(screen.getByText('/work/api was not removed: The disk is full').closest('li')!.textContent).toContain('/work/api')
    click(button('Remove /work/api'))
    await settle()
    expect([page.settings.saved().repos, screen.queryByRole('alert'), selectUnsaved(ui())]).toEqual([[app], null, false])
  })

  it('an Undo: the way back is still there, with the reason', async () => {
    const page = await open(two)
    click(button('Remove /work/api'))
    await settle()
    const go = hold(page)
    click(button('Undo the removal of api'))
    await leave()
    await go('The disk is full')
    expect(selectUnsaved(ui())).toBe(true)
    await back()
    expect(screen.getByText('api did not come back: The disk is full')).toBeTruthy()
    click(button('Undo the removal of api'))
    await settle()
    expect([page.settings.saved().repos, screen.queryByText(/^Removed/), selectUnsaved(ui())]).toEqual([two.repos, null, false])
  })

  it('also when the refusal comes in the very moment that he leaves', async () => {
    const page = await open(two)
    const go = hold(page)
    click(button('Remove /work/api'))
    cleanup()
    await go('The disk is full')
    await leave()
    expect(selectUnsaved(ui())).toBe(true)
    await back()
    expect(screen.getByText('/work/api was not removed: The disk is full')).toBeTruthy()
  })

  it('a Remove that is done only after Settings was left has no Undo any more, as he has left', async () => {
    const page = await open(two)
    const go = hold(page)
    click(button('Remove /work/api'))
    await leave()
    await go()
    await back()
    expect([page.settings.saved().repos, screen.queryByText(/^Removed/)]).toEqual([[app], null])
  })
})

describe('a repo whose folder was moved, with a link in its old place', () => {
  const api = { path: '/work/api', jiraProjectKeys: [], branchTemplate: '{key}-{title}', setupCommand: 'npm ci' }
  const paths = (): string[] => [...document.querySelectorAll('.settings-repo .settings-path')].map((e) => e.textContent)
  const button = (name: string): HTMLElement => screen.getByRole('button', { name })
  /** With main's own rule for the paths (`reposToSave()`), where every folder of /work lies on another disk by now. */
  async function openMoved(): Promise<Page> {
    const page = await open({ repos: [api] })
    let removed: RepoSettings[] = []
    page.settings.patch.mockImplementation(async (p: SettingsPatch) => {
      const before = page.settings.saved()
      const repos = p.repos && (await reposToSave(p.repos, before.repos, removed, async (x) => x.replace('/work/', '/Volumes/disk/')))
      const next = applySettingsPatch(before, repos ? { ...p, repos } : p)
      removed = [...before.repos, ...removed].filter((r) => !next.repos.some((x) => x.path === r.path))
      page.settings.set(next)
      return next
    })
    return page
  }

  it('is there once, and a command that waits is kept, when something else of it is saved', async () => {
    const page = await openMoved()
    type('Setup command', 'make')
    type('Jira project keys', 'API')
    leaveField()
    await settle()
    expect([paths(), field('Setup command').value]).toEqual([['/work/api'], 'make'])
    saveSettingsPage()
    await settle()
    expect(page.settings.saved().repos).toEqual([{ ...api, jiraProjectKeys: ['API'], setupCommand: 'make' }])
  })

  it('is back with one Undo, with the command that waited', async () => {
    const page = await openMoved()
    type('Setup command', 'make')
    click(button('Remove /work/api'))
    await settle()
    click(button('Undo the removal of api'))
    await settle()
    expect([page.settings.saved().repos, paths(), screen.queryByText(/^Removed api/), field('Setup command').value]).toEqual([[api], ['/work/api'], null, 'make'])
  })
})

describe('the window closes, or the app quits, in the middle of a field', () => {
  const repos = [app, { path: '/work/api', jiraProjectKeys: [], branchTemplate: '{key}', setupCommand: 'npm ci' }]

  it('what is there and valid is sent at once, in one save, and what waits or is not valid is not', async () => {
    const page = await open({ repos })
    type(IDLE, '4')
    act(() => ui().editSettings({ jql: 'project = SHOP' }))
    type(INTERVAL, '25')
    const own = document.querySelector<HTMLInputElement>('[data-place="repos keys /work/api"]')!
    fireEvent.change(own, { target: { value: 'API' } })
    // Main has it before anything else can happen: no answer will be read any more.
    saveAtLast()
    expect(patchesOf(page.settings)).toEqual([{ watcherIntervalMin: 25, repos: [app, { ...repos[1], jiraProjectKeys: ['API'] }] }])
    await settle()
  })

  it('beside a save that is on its way: what stood in the queue behind it goes too', async () => {
    const page = await open({ repos })
    const go = hold(page)
    type(INTERVAL, '25')
    leaveField()
    fireEvent.click(screen.getByRole('button', { name: 'Remove /work/api' }))
    type('Editor command', '@a')
    saveAtLast()
    expect(page.settings.patch).toHaveBeenCalledTimes(2)
    await go()
    await settle()
    expect(page.settings.saved()).toMatchObject({ watcherIntervalMin: 25, editorCommand: '@a', repos: [app] })
  })

  it('sends nothing when nothing is there', async () => {
    const page = await open({ repos })
    type('Editor command', 'no pe')
    saveAtLast()
    expect(page.settings.patch).not.toHaveBeenCalled()
  })
})
