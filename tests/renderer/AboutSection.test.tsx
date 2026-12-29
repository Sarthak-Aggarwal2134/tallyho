import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Capabilities, ClaudeInfo, NetworkEntry, TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { detectCapabilities } from '../../src/main/claude/capabilities'
import { setApi } from '../../src/renderer/src/api'
import { AboutSection } from '../../src/renderer/src/settings/AboutSection'
import { useUi } from '../../src/renderer/src/store'
import { setUsage } from '../../src/renderer/src/usage/usageStore'
import { fakeSettings, fakeSetup } from './settingsFake'

const withCap: Capabilities = detectCapabilities('2.1.353')
const without: Capabilities = detectCapabilities('2.1.352')
const infoFor = (caps: Capabilities, extra: Partial<ClaudeInfo> = {}): ClaudeInfo => ({ binary: '/bin/claude', version: caps.version, caps, ...extra })

function fake(list: NetworkEntry[] = []) {
  let entries = list
  const networkList = vi.fn(async () => entries)
  const settings = fakeSettings()
  setApi({ system: { networkList, claudeInfo: async () => infoFor(withCap) }, setup: fakeSetup(), settings } as unknown as TdApi)
  return { networkList, patch: settings.patch, setEntries: (next: NetworkEntry[]) => void (entries = next) }
}

const section = (): HTMLElement => screen.getByRole('region', { name: 'About' })
const option = (name: string): HTMLInputElement => screen.getByRole('radio', { name }) as HTMLInputElement

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  useUi.getState().setSettings(defaultSettings)
})
afterEach(() => {
  cleanup()
  setApi(null)
  setUsage([])
})

describe('Settings → About (spec §5.10)', () => {
  it('lists what the app itself connects to (nothing by default), and always says Claude Code talks to Anthropic', async () => {
    const api = fake()
    render(<AboutSection info={infoFor(withCap)} />)
    expect(await within(section()).findByText('Nothing. With your settings now, the app itself makes no network connections.')).toBeTruthy()
    expect(within(section()).getByText(/^Claude Code talks to Anthropic, .* the beginning of each open ticket, to find those about the same work\.$/)).toBeTruthy()
    expect(within(section()).getByText(/^Claude Code talks to Anthropic, as in the terminal\./)).toBeTruthy()
    expect(within(section()).getByText(/no telemetry/i)).toBeTruthy()
    expect(within(section()).getByText(/^The app changes one thing outside this computer: the status of a Jira issue, when you pick a new one/)).toBeTruthy()

    // A Jira token saved on the same page: the list is read again.
    api.setEntries([{ host: 'acme.atlassian.net', why: 'Direct Jira sync with your API token: reads your tickets and their descriptions. To ask when each was assigned to you, it sends their keys to this site, your own Jira. It changes the status of an issue there only when you pick one, and creates an issue only when you press "Create in Jira". When you search all of Jira, it sends the words of that search. When you ask for all tasks under an epic, it sends the key of that epic.' }])
    act(() => useUi.getState().setJira({ configured: true, site: 'https://acme.atlassian.net', email: 'me@acme.test' }))
    expect(await within(section()).findByText('acme.atlassian.net')).toBeTruthy()
    expect(within(section()).queryByText(/^Nothing\./)).toBeNull()
    expect(api.networkList).toHaveBeenCalledTimes(2)
    // The Anthropic line is beside the list, never an entry in it.
    expect(within(section()).getByText(/^Claude Code talks to Anthropic/)).toBeTruthy()
  })

  it('reads the list again when Codex turns up on this Mac', async () => {
    setUsage([{ provider: 'codex', isThere: false, windows: [] }])
    const api = fake()
    render(<AboutSection info={infoFor(withCap)} />)
    await within(section()).findByText(/^Nothing\./)
    api.setEntries([{ host: 'Codex', why: 'Codex asks its own service for your limits.' }])
    act(() => setUsage([{ provider: 'codex', isThere: true, windows: [] }]))
    expect(await within(section()).findByText('Codex asks its own service for your limits.')).toBeTruthy()
    expect(within(section()).queryByText(/^Nothing\./)).toBeNull()
  })

  it('shows the attribution choice next to the network list and saves it at once', async () => {
    const api = fake()
    render(<AboutSection info={infoFor(withCap)} />)
    expect(option('Follow my Claude Code setting').checked).toBe(true)
    expect(option('Off for ticket sessions').disabled).toBe(false)
    fireEvent.click(option('Off for ticket sessions'))
    // Only its own field.
    expect(api.patch).toHaveBeenCalledOnce()
    expect(api.patch.mock.calls[0]?.[0]).toEqual({ attribution: 'off' })
    expect(useUi.getState().settings?.attribution).toBe('off')
    expect(option('Off for ticket sessions').checked).toBe(true)
    expect(screen.getByText(/Applies to ticket sessions started or resumed after a change\./)).toBeTruthy()
    // What can still win over it, plainly.
    expect(screen.getByText(/managed settings/)).toBeTruthy()
    await waitFor(() => expect(api.networkList).toHaveBeenCalled())
  })

  it('About explains the manual route when the capability is missing', async () => {
    const api = fake()
    render(<AboutSection info={infoFor(without)} />)
    expect(option('Follow my Claude Code setting').disabled).toBe(true)
    expect(option('Off for ticket sessions').disabled).toBe(true)
    expect(screen.getByText(/Claude Code 2\.1\.352 can.t take this setting for each session\./)).toBeTruthy()
    // The docs' form for a file older versions also read (all three parts off); `false` makes them skip the whole file.
    expect(screen.getByText('"attribution": { "commit": "", "pr": "", "sessionUrl": false }')).toBeTruthy()
    expect(screen.getByText('~/.claude/settings.json')).toBeTruthy()
    fireEvent.click(option('Off for ticket sessions'))
    expect(api.patch).not.toHaveBeenCalled()

    // No Claude Code at all: the same route.
    cleanup()
    render(<AboutSection info={{ binary: null, version: null, caps: null, problem: 'Claude Code is not installed' }} />)
    expect(screen.getByText(/Your Claude Code can.t take this setting for each session\./)).toBeTruthy()
    await waitFor(() => expect(api.networkList).toHaveBeenCalled())
  })

  it('shows a Claude Code update once it is seen, and that the app never updates or restarts during sessions', async () => {
    fake()
    render(<AboutSection info={infoFor(withCap, { versionChange: 'Claude Code updated from 2.1.352 to 2.1.353' })} />)
    expect(screen.getByText('Claude Code updated from 2.1.352 to 2.1.353.')).toBeTruthy()
    expect(screen.getByText(/never updates Claude Code for you, and never restarts while a ticket session is running/)).toBeTruthy()
    await waitFor(() => expect(screen.getByText(/^Nothing\./)).toBeTruthy())
  })
})
