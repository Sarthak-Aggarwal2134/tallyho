// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { defaultSettings, type Settings } from '@shared/settings'
import type { SessionPluginsView } from '@shared/sessionLoads'
import type { TdApi } from '@shared/ipc'
import { setApi } from '../../src/renderer/src/api'
import { SessionLoadsField } from '../../src/renderer/src/settings/SessionLoadsField'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings, patchesOf } from './settingsFake'

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(() => {
  cleanup()
  setApi(null)
})

async function open(view: SessionPluginsView, over: Partial<Settings> = {}) {
  const settings = { ...defaultSettings, ...over }
  const fake = fakeSettings(settings)
  fake.sessionPlugins.mockResolvedValue(view)
  setApi({ settings: fake } as unknown as TdApi)
  useUi.setState({ settings })
  render(<SessionLoadsField />)
  await waitFor(() => expect(screen.queryByText('Looking at your Claude Code…')).toBeNull())
  return fake
}
const switchOf = (name: string | RegExp) => screen.getByRole('switch', { name }) as HTMLButtonElement
const view: SessionPluginsView = { plugins: [{ id: 'lint@team' }, { id: 'notes@team' }, { id: 'guard@work', ofOrganisation: true }] }

describe('Settings → What a ticket session loads', () => {
  it('has all on at first, says what goes with each, and saves what is turned off', async () => {
    const fake = await open(view)
    for (const name of ['Connectors of claude.ai', 'lint', 'notes']) expect(switchOf(name).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByText(/Claude cannot read or write in Slack, Jira, Drive and others in a ticket’s session, unless a plugin has its own way there/)).toBeTruthy()
    expect(screen.getByText(/fewer tokens at each start/)).toBeTruthy()
    fireEvent.click(switchOf('Connectors of claude.ai'))
    fireEvent.click(switchOf('notes'))
    await waitFor(() => expect(patchesOf(fake)).toEqual([{ sessionConnectorsOff: true }, { sessionPluginsOff: ['notes@team'] }]))
    expect(switchOf('notes').getAttribute('aria-checked')).toBe('false')
  })

  it('gives no switch for a plugin of the organisation, and keeps one that is gone without naming it', async () => {
    const fake = await open(view, { sessionPluginsOff: ['gone@old', 'lint@team'] })
    expect(screen.queryByRole('switch', { name: 'guard' })).toBeNull()
    expect(screen.getByText('Turned on by your organisation.')).toBeTruthy()
    expect(screen.queryByText(/gone/)).toBeNull()
    fireEvent.click(switchOf('lint'))
    await waitFor(() => expect(patchesOf(fake)).toEqual([{ sessionPluginsOff: ['gone@old'] }]))
  })

  it('lists no plugin when the settings of Claude Code cannot be read, and the connectors can still be turned on again', async () => {
    const fake = await open({ plugins: [], unreadable: true }, { sessionConnectorsOff: true, sessionPluginsOff: ['notes@team'] })
    expect(screen.getByText('Your Claude Code settings file cannot be read, so your plugins cannot be listed. What you turned off stays off.')).toBeTruthy()
    expect(screen.getAllByRole('switch')).toHaveLength(1)
    fireEvent.click(switchOf('Connectors of claude.ai'))
    await waitFor(() => expect(patchesOf(fake)).toEqual([{ sessionConnectorsOff: false }]))
  })

  it('has no switch for a Claude Code that is too old', async () => {
    await open({ plugins: [], tooOld: true })
    expect(screen.queryByRole('switch')).toBeNull()
    expect(screen.getByText('Your Claude Code is too old to choose this: ticket sessions load everything.')).toBeTruthy()
  })
})
