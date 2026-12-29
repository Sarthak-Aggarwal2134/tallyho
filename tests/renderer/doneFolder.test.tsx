// What the window says of the folder of a ticket that was marked done: at the ticket, for those that are not on screen, and in a window of its own.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DoneFolder } from '@shared/doneFolder'
import type { AppPart, TdApi, WindowSelf } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { ownWindow } from '../../src/renderer/src/popout/ownWindow'
import { pageFor } from '../../src/renderer/src/popout/pageFor'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'
import { resetDoneFolders } from '../../src/renderer/src/worktrees/doneFolders'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const make = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: true, ...over })
const undo = vi.fn<(id: string) => Promise<Ticket>>()
const answer = vi.fn<(id: string, isYes: boolean) => Promise<void>>()
const putAway = vi.fn<(id: string) => Promise<void>>()
const openPage = vi.fn<(part?: AppPart) => void>()
let tell: (id: string, state: DoneFolder | null) => void
async function open({ known = {}, self, whole = [] }: { known?: Record<string, DoneFolder>; self?: WindowSelf; whole?: string[] } = {}): Promise<void> {
  const base = createPreviewApi({ empty: true })
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => ['A', 'B', 'C', 'D'].map((id) => make(id)) },
    settings: { ...base.settings, read: async () => ({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], slackScope: 'all', onboarding: { tourSeen: 99 } }) },
    doneFolder: {
      list: async () => Object.entries(known).map(([ticketId, state]) => ({ ticketId, state })),
      read: async (id) => (known[id] ? [{ ticketId: id, state: known[id] }] : []),
      onChanged: (cb) => {
        tell = (id, state) => act(() => cb(id, state))
        return () => undefined
      },
      undo,
      answer,
      putAway
    },
    popouts: { ...base.popouts, self: async () => self ?? { is: 'app' }, list: async () => ({ out: whole, whole }), openPage }
  } as TdApi)
  const page = await pageFor(<App />)
  await act(async () => void render(page))
  await act(async () => undefined)
}
const select = async (id: string): Promise<void> => act(async () => useUi.getState().select(id))
const line = (): HTMLElement | null => document.querySelector('.done-folder-line')
const note = (): HTMLElement | null => document.querySelector('.toast')
const click = async (name: string, at: HTMLElement): Promise<void> => act(async () => void fireEvent.click(within(at).getByRole('button', { name }), { detail: 1 }))

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  resetDoneFolders()
  undo.mockReset().mockImplementation(async (id) => make(id, { done: false }))
  answer.mockReset().mockResolvedValue(undefined)
  putAway.mockReset().mockResolvedValue(undefined)
  openPage.mockReset()
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  setApi(null)
  ownWindow.setState({ face: 'app' })
  vi.unstubAllGlobals()
})

describe('the line at the ticket', () => {
  it('says each step, and Undo is there from the first to the last', async () => {
    await open()
    await select('A')
    expect(line()).toBeNull()
    for (const [is, words] of [['waits', 'Done. Its folder is removed in 10 seconds, the branch stays.'], ['going', 'Done. Its folder is being removed, the branch stays.'], ['gone', 'Done. Its folder is removed, the branch stays.']] as const) {
      tell('A', { is })
      expect(within(line()!).getByRole('status').textContent).toBe(words)
      expect(within(line()!).getByRole('button', { name: 'Undo' })).toBeTruthy()
    }
    await click('Undo', line()!)
    expect(undo).toHaveBeenCalledWith('A')
    expect(useUi.getState().tickets['A']!.done).toBe(false)
    tell('A', { is: 'comes-back' })
    expect(line()!.textContent).toContain('Open again. Its folder is being put back.')
    expect(within(line()!).queryByRole('button')).toBeNull()
    tell('A', null)
    expect(line()).toBeNull()
  })
  it('says before the press what does not come back, once the folder is gone', async () => {
    await open({ known: { A: { is: 'gone' } } })
    await select('A')
    const button = within(line()!).getByRole('button', { name: 'Undo' })
    expect(document.getElementById(button.getAttribute('aria-describedby')!)!.textContent).toContain('node_modules')
    expect(button.title).toContain('node_modules')
  })
  it('names what does not come back while there is still time, also in the note for all', async () => {
    await open({ known: { A: { is: 'waits', without: ['.env', 'node_modules'] } } })
    await select('A')
    expect(line()!.textContent).toContain('the branch stays. Undo brings it back without .env and node_modules.')
    tell('B', { is: 'asks', without: ['node_modules'], runs: 'docker compose down -v' })
    expect(note()!.textContent).toContain('Your clean-up command “docker compose down -v” runs there first. The branch stays. Undo brings it back without node_modules.')
    tell('C', { is: 'waits', without: ['data'] })
    expect(note()!.textContent).toContain('The branches stay. Undo brings them back without node_modules and data.')
  })
  it('of one that stays says why, and Look leads to Worktrees, which says it too', async () => {
    await open({ known: { A: { is: 'stays', why: '2 files are not committed' } } })
    await select('A')
    expect(line()!.textContent).toContain('Done. Its folder stays: 2 files are not committed.')
    await click('Look', line()!)
    expect(useUi.getState().view).toBe('worktrees')
  })
  it('asks in the same place: a yes removes, a no keeps, and the cross keeps it too', async () => {
    await open({ known: { A: { is: 'asks' } } })
    await select('A')
    await click('Remove', line()!)
    await click('Keep it', line()!)
    expect(answer.mock.calls).toEqual([['A', true], ['A', false]])
    await click('Put this line away', line()!)
    expect(putAway).toHaveBeenCalledWith('A')
  })
  it('cannot be put away while something is still to come', async () => {
    await open({ known: { A: { is: 'waits' } } })
    await select('A')
    expect(within(line()!).queryByRole('button', { name: 'Put this line away' })).toBeNull()
    tell('A', { is: 'gone' })
    await click('Put this line away', line()!)
    expect(putAway).toHaveBeenCalledWith('A')
  })
  it('says why an Undo did not go, and stays', async () => {
    undo.mockRejectedValue(new Error('A-1 is part of B-1 now.'))
    await open({ known: { A: { is: 'gone' } } })
    await select('A')
    await click('Undo', line()!)
    expect(within(line()!).getByRole('alert').textContent).toBe('A-1 is part of B-1 now.')
  })
  it('hands the keyboard on when its button goes with the press', async () => {
    await open({ known: { A: { is: 'waits' } } })
    await select('A')
    const button = within(line()!).getByRole('button', { name: 'Undo' })
    act(() => button.focus())
    await act(async () => void fireEvent.click(button, { detail: 0 }))
    tell('A', null)
    expect(document.activeElement?.getAttribute('role')).toBe('tab')
  })
})

describe('the note for tickets that are not on screen', () => {
  it('names the one that it is about, and goes when that ticket is opened', async () => {
    await open()
    await select('B')
    tell('A', { is: 'waits' })
    expect(note()!.textContent).toContain('A-1 is done. Its folder is removed in 10 seconds, the branch stays.')
    await click('Undo', note()!)
    expect(undo).toHaveBeenCalledWith('A')
    tell('A', { is: 'gone' })
    await select('A')
    expect(note()).toBeNull()
    expect(line()).not.toBeNull()
  })
  it('does not say again what stood on the page of the ticket, only what became of it otherwise', async () => {
    await open()
    await select('A')
    tell('A', { is: 'waits' })
    await select('B')
    expect(note()).toBeNull()
    tell('A', { is: 'gone' })
    expect(note()).toBeNull()
    tell('A', { is: 'stays', why: 'node still runs in it' })
    expect(note()!.textContent).toContain('node still runs in it')
  })
  it('is one line for all, with Undo for all and the way to those that stay', async () => {
    await open()
    await select('D')
    tell('A', { is: 'gone' })
    tell('B', { is: 'waits' })
    tell('C', { is: 'stays', why: 'x' })
    expect(within(note()!).getByRole('status').textContent).toBe('3 tickets are done. 1 folder goes in a moment, 1 folder is removed, 1 folder stays. The branches stay.')
    await click('Undo all', note()!)
    expect(undo.mock.calls).toEqual([['A'], ['B']])
    await click('Look', note()!)
    expect(useUi.getState().view).toBe('worktrees')
  })
  it('asks once for all', async () => {
    await open()
    await select('D')
    tell('A', { is: 'asks' })
    tell('B', { is: 'asks' })
    await click('Remove them', note()!)
    expect(answer.mock.calls).toEqual([['A', true], ['B', true]])
  })
  it('that was dismissed comes back only with something else to say, and the line at the ticket stays', async () => {
    await open()
    await select('B')
    tell('A', { is: 'waits' })
    await click('Dismiss', note()!)
    expect(note()).toBeNull()
    tell('A', { is: 'gone' })
    expect(note()).toBeNull()
    expect(putAway).not.toHaveBeenCalled()
    tell('A', { is: 'stays', why: 'node still runs in it' })
    expect(note()!.textContent).toContain('node still runs in it')
    // Marked done once more, it is about something new.
    await click('Dismiss', note()!)
    tell('A', null)
    tell('A', { is: 'waits' })
    expect(note()).not.toBeNull()
  })
  it('leaves out one whose own window says it', async () => {
    await open({ whole: ['A'] })
    await select('B')
    tell('A', { is: 'gone' })
    expect(note()).toBeNull()
  })
  it('says nothing of one that stays in Worktrees, whose rows do, and goes on with the others', async () => {
    await open()
    tell('A', { is: 'stays', why: 'x' })
    act(() => useUi.getState().setView('worktrees'))
    expect(note()).toBeNull()
    tell('B', { is: 'waits' })
    expect(note()!.textContent).toContain('B-1 is done.')
  })
  it('is there while the page of the ticket is covered, as in Settings', async () => {
    await open()
    await select('A')
    act(() => useUi.getState().setView('settings'))
    tell('A', { is: 'waits' })
    expect(note()!.textContent).toContain('A-1 is done.')
  })
})

describe('the window of the ticket', () => {
  it('has the line from its first moment, and leads to Worktrees in the app', async () => {
    await open({ self: { is: 'small', ticketId: 'A', face: 'ticket', isChosen: false, isOnTop: false }, known: { A: { is: 'stays', why: '1 file is not committed' }, B: { is: 'gone' } } })
    expect(line()!.textContent).toContain('1 file is not committed')
    await click('Look', line()!)
    expect(openPage).toHaveBeenCalledWith('worktrees')
    expect(screen.queryByText(/B-1 is done/)).toBeNull()
  })
})
