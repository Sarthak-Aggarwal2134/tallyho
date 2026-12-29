// A direct message of which the user wants to hear nothing more: from the menu of its row, by its id, and back again in Settings.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { LeftOutChats } from '../../src/renderer/src/settings/LeftOutChats'
import { useUi } from '../../src/renderer/src/store'
import { chatToLeaveOut } from '../../src/renderer/src/tickets/leaveOut'
import { fakeSettings } from './settingsFake'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const TS = '1700000001.000100'
const linkOf = (channel: string): string => `https://example.slack.com/archives/${channel}/p${TS.replace('.', '')}`
const slackTicket = (id: string, channelId: string, over: Partial<Ticket> = {}, author = 'Calendar App'): Ticket => ({
  id,
  source: 'slack',
  key: id,
  title: `${author}: Standup begins`,
  slack: { channel: channelId.startsWith('D') ? author : '#web-shop', author, permalink: linkOf(channelId), threadTs: TS, channelId, messages: [{ ts: TS, author, text: 'Standup begins', mentionsMe: true }] },
  createdAt: 1,
  updatedAt: 1,
  done: false,
  ...over
})
const LIST = [
  slackTicket('SLACK-1', 'D0EXAMPLE1'),
  slackTicket('SLACK-2', 'D0EXAMPLE1', { sessionId: 's' }),
  slackTicket('SLACK-3', 'D0EXAMPLE2', {}, 'Jane Doe'),
  slackTicket('SLACK-4', 'C0EXAMPLE1', {}, 'Jane Doe'),
  slackTicket('SLACK-5', 'D0EXAMPLE1', { todo: { at: 5 } })
]
let settings: ReturnType<typeof fakeSettings>
let markDone: ReturnType<typeof vi.fn<(id: string) => Promise<Ticket>>>

async function open(): Promise<void> {
  const base = createPreviewApi({ empty: true })
  settings = fakeSettings({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: 99 } })
  markDone = vi.fn(async (id: string) => ({ ...LIST.find((t) => t.id === id)!, done: true }))
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => LIST, markDone },
    events: { read: async () => [], onEvent: () => () => undefined },
    settings: { ...base.settings, read: settings.read, patch: settings.patch, notices: async () => [] },
    terminal: { ...base.terminal, running: async () => [] }
  })
  render(<App />)
  await act(async () => undefined)
}
const menuOf = (id: string): HTMLElement => {
  fireEvent.contextMenu(document.querySelector(`[data-row-id="${id}"] .ticket-main`)!)
  return screen.getByRole('menu')
}

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setApi(null)
})

describe('what can be left out', () => {
  const said = (n: number, author: string, over: object = {}): object => ({ ts: `170000000${n}.000100`, author, text: 'x', ...over })
  /** A direct message with this label, in which these have written. */
  const direct = (channel: string, ...messages: object[]): Ticket => ({ ...LIST[0]!, slack: { ...LIST[0]!.slack!, channel, author: 'Whoever', messages: messages as never } })
  const APP = { channelId: 'D0EXAMPLE1', name: 'Calendar App' }

  it.each<[string, Ticket, unknown]>([
    ['a direct message in which one author alone has written, by its id and with that name', LIST[0]!, APP],
    ['the same with messages of the user, who is not one of them', direct('Calendar App', said(1, 'Calendar App'), said(2, 'Sam Roe', { mine: true }), said(3, 'calendar app ')), APP],
    ['one that has no label of its own', direct('DM', said(1, 'Calendar App')), APP],
    // The conversation is with Ada, and an app wrote last: she would be silenced with it.
    ['not one in which two have written, whoever was the last', direct('DM', said(1, 'Ada Example'), said(2, 'Zoom')), undefined],
    ['nor one that is somebody else\'s by its label', direct('Ada Example', said(1, 'Zoom')), undefined],
    ['nor one in which nobody knows who wrote', direct('DM', said(1, 'Zoom'), said(2, '')), undefined],
    ['nor one with messages that the ticket does not have any more', { ...LIST[0]!, slack: { ...LIST[0]!.slack!, leftOut: ['1600000000.000100'] } }, undefined],
    ['not a thread in a channel', LIST[3]!, undefined],
    ['not one without a link', { ...LIST[0]!, slack: { ...LIST[0]!.slack!, permalink: '', channelId: undefined } }, undefined],
    ['not one of Microsoft Teams', { ...LIST[0]!, slack: { ...LIST[0]!.slack!, app: 'teams', permalink: '', channelId: '19:a_b@unq.gbl.spaces' } }, undefined],
    ['no ticket of another kind', { ...LIST[0]!, source: 'manual', slack: undefined }, undefined]
  ])('%s', (_n, ticket, chat) => expect(chatToLeaveOut(ticket, [ticket])).toEqual(chat))

  it('nor one where somebody else has written in another ticket of the same conversation, a done one too', () => {
    const other: Ticket = { ...direct('DM', said(1, 'Ada Example')), id: 'SLACK-9', done: true }
    expect(chatToLeaveOut(LIST[0]!, [LIST[0]!, other])).toBeUndefined()
    expect(chatToLeaveOut(LIST[0]!, LIST)).toEqual(APP)
  })
})

describe('from the menu of a row', () => {
  it('saves the conversation, brings its tickets that nobody has begun to Done, and says where it can be taken back', async () => {
    await open()
    const entry = within(menuOf('SLACK-1')).getByRole('menuitem', { name: /^Leave out messages from Calendar App/ })
    // Each one that goes, one in To do as well; the started one stays.
    expect(entry.textContent).toContain('SLACK-1 and SLACK-5 go to Done.')
    fireEvent.click(entry)
    await act(async () => undefined)
    expect(settings.saved().leftOutChats).toEqual([{ channelId: 'D0EXAMPLE1', name: 'Calendar App' }])
    // That is no word about a folder.
    expect(markDone.mock.calls).toEqual([['SLACK-1', true], ['SLACK-5', true]])
    expect(document.querySelector('.toast')?.textContent).toContain('Messages from Calendar App are left out from now on. Settings, Watcher has the list.')
  })

  it('a thread in a channel does not offer it, and a conversation that is left out neither', async () => {
    await open()
    expect(within(menuOf('SLACK-4')).queryByRole('menuitem', { name: /Leave out/ })).toBeNull()
    act(() => useUi.getState().setSettings({ ...useUi.getState().settings!, leftOutChats: [{ channelId: 'D0EXAMPLE1', name: 'x' }] }))
    expect(within(menuOf('SLACK-1')).queryByRole('menuitem', { name: /Leave out/ })).toBeNull()
  })

  it('when it could not be saved the ticket stays, and the window says why', async () => {
    await open()
    settings.patch.mockRejectedValueOnce(new Error('The disk is full'))
    fireEvent.click(within(menuOf('SLACK-1')).getByRole('menuitem', { name: /Leave out/ }))
    await act(async () => undefined)
    expect(markDone).not.toHaveBeenCalled()
    expect(document.querySelector('.toast')?.textContent).toContain('Messages from Calendar App are not left out: The disk is full')
  })
})

describe('the list in Settings', () => {
  it('names each one, and takes it back at once', async () => {
    settings = fakeSettings({ ...defaultSettings, leftOutChats: [{ channelId: 'D0EXAMPLE1', name: 'Calendar App' }, { channelId: 'D0EXAMPLE2', name: 'Jane Doe' }] })
    const base = createPreviewApi({ empty: true })
    setApi({ ...base, settings: { ...base.settings, patch: settings.patch } })
    useUi.getState().setSettings(settings.saved())
    render(<LeftOutChats />)
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Calendar AppTake back', 'Jane DoeTake back'])
    fireEvent.click(screen.getByRole('button', { name: 'Take back Calendar App' }))
    await act(async () => undefined)
    expect(settings.saved().leftOutChats).toEqual([{ channelId: 'D0EXAMPLE2', name: 'Jane Doe' }])
    // The button is gone: the keyboard is not lost with it.
    expect(document.activeElement?.closest('fieldset')).toBeTruthy()
  })

  it('says how one gets there while it is empty', () => {
    useUi.getState().setSettings(defaultSettings)
    render(<LeftOutChats />)
    expect(screen.getByText(/right click/i)).toBeTruthy()
  })
})
