// "Everybody's tasks" on the page of an epic (tickets/EpicTasks.tsx): Jira is asked by a press on its button alone, what that takes is said
// before, and what comes is a list to read, from which tickets can be made.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EpicAsked, EpicLook, EpicResult } from '@shared/epicTasks'
import type { OwnFolder } from '@shared/folders'
import type { OutsideHit, OutsideTicket, OutsideWay } from '@shared/outsideSearch'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { createOutsideSearch } from '../../src/main/search/outsideSearch'
import { setApi } from '../../src/renderer/src/api'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { outsideStore } from '../../src/renderer/src/search/outsideStore'
import { useUi } from '../../src/renderer/src/store'
import { askForTasks, epicStore } from '../../src/renderer/src/tickets/epicStore'
import { FolderPage } from '../../src/renderer/src/tickets/FolderPage'
import { keyDown, mouse } from './input'

const initial = useUi.getState()
const ui = () => useUi.getState()
const SITE = 'shop.atlassian.net'
const EPIC = 'SHOP-100'
const ticket = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Mine ${n}`, url: `https://${SITE}/browse/SHOP-${n}`, parent: { key: EPIC, title: 'Faster checkout' }, createdAt: 1, updatedAt: 1, done: false, ...over })
const task = (n: number, over: Partial<OutsideHit> = {}): OutsideHit => ({ id: `1-${n}`, source: 'jira', url: `https://${SITE}/browse/SHOP-${n}`, text: `Task ${n}`, where: `SHOP-${n}`, status: 'In Progress', owner: 'Tess Okoro', at: n, ...over })
const lookWith = (tasks: OutsideHit[], over: Partial<EpicLook> = {}): EpicLook => ({ at: new Date(2026, 11, 28, 14, 31).getTime(), site: SITE, tasks, unread: 0, hasMore: false, ...over })

const API: OutsideWay = { ok: true, via: 'api', site: SITE }
const CLAUDE: OutsideWay = { ok: true, via: 'claude', site: SITE }
let asked: EpicAsked
let answers: Array<(r: EpicResult) => void>
const epicLook = vi.fn<(key: string, again: boolean) => Promise<EpicAsked>>(async () => asked)
const askEpic = vi.fn<(key: string, via: 'api' | 'claude') => Promise<EpicResult>>(() => new Promise((resolve) => answers.push(resolve)))
const stop = vi.fn()
const makeTicket = vi.fn<(id: string) => Promise<OutsideTicket>>()
const openLink = vi.fn<(url: string) => Promise<void>>(async () => undefined)

async function open(way: OutsideWay = API, look: EpicLook | null = null, tickets: Ticket[] = [ticket(1)], folder = EPIC, own: OwnFolder[] = []): Promise<void> {
  asked = { way, look }
  const base = createPreviewApi({ empty: true })
  setApi({ ...base, search: { ...base.search, epicLook, askEpic, stop, makeTicket }, system: { ...base.system, openLink } })
  act(() => {
    ui().setTickets(tickets)
    ui().setOwnFolders(own)
    ui().openFolderPage(folder)
  })
  await act(async () => void render(<FolderPage onNew={() => undefined} />))
}
const part = (): HTMLElement => screen.getByRole('region', { name: "Everybody's tasks" })
const button = (name: string | RegExp): HTMLButtonElement => within(part()).getByRole('button', { name })
const press = (name: string | RegExp): void => mouse(button(name))
const answer = (r: EpicResult): Promise<void> => act(async () => answers.shift()!(r))
const rows = (): string[] => [...part().querySelectorAll<HTMLElement>('[data-page-row]')].map((r) => r.dataset['pageRow']!)
const row = (n: number): HTMLElement => part().querySelector<HTMLElement>(`[data-page-row="1-${n}"]`)!
const main = (n: number): HTMLElement => row(n).querySelector<HTMLElement>('.fpage-main')!

beforeEach(() => {
  vi.clearAllMocks()
  answers = []
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 28, 15, 0) })
  useUi.setState(initial, true)
  epicStore.setState({}, true)
  outsideStore.setState(outsideStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('before anybody has asked', () => {
  it.each<[string, OutsideWay, string, string]>([
    ['with a token', API, 'Ask Jira', 'Takes a second or two, and none of your usage limit.'],
    ['through Claude Code', CLAUDE, 'Ask Jira, with some of your usage limit', 'Claude Code asks once, through your Jira connector. That takes about half a minute.']
  ])('%s: the button says what it takes, and nothing is asked by itself', async (_name, way, name, words) => {
    await open(way)
    expect(button(name).disabled).toBe(false)
    expect(part().textContent).toContain(`Tasks right under this epic in Jira, also those that others have, without their subtasks. ${words}`)
    expect(rows()).toEqual([])
    act(() => useUi.setState({ watcher: { ...ui().watcher, state: 'checking' } as never }))
    act(() => ui().upsertTicket(ticket(2)))
    await act(async () => undefined)
    expect(askEpic).not.toHaveBeenCalled()
  })

  it('a folder of my own has none, and asks not even whether it could be', async () => {
    await open(API, null, [ticket(1)], 'own-1', [{ id: 'own-1', name: 'Bugs', madeAt: 1, conversations: [] }])
    expect(screen.queryByRole('region', { name: "Everybody's tasks" })).toBeNull()
    expect(epicLook).not.toHaveBeenCalled()
  })

  it('when it cannot be asked it says why, and looks again without a cost', async () => {
    await open({ ok: false, reason: 'This Mac is offline. Try again when it is connected.' })
    expect(part().textContent).toContain('This Mac is offline.')
    expect(within(part()).queryByRole('button', { name: /^Ask/ })).toBeNull()
    asked = { way: API, look: null }
    // By itself it goes by what is known of Claude Code; for the press that is looked at anew.
    expect(epicLook.mock.calls).toEqual([[EPIC, false]])
    await act(async () => press('Look again'))
    expect(epicLook).toHaveBeenLastCalledWith(EPIC, true)
    expect(button('Ask Jira')).toBeTruthy()
    expect(askEpic).not.toHaveBeenCalled()
  })

  it('it hears of a check that began, a token that was saved and other settings', async () => {
    await open(CLAUDE)
    const before = epicLook.mock.calls.length
    asked = { way: { ok: false, reason: 'A check is running now. Ask when it is over.' }, look: null }
    await act(async () => useUi.setState({ watcher: { ...ui().watcher, state: 'checking' } as never }))
    expect(part().textContent).toContain('A check is running now. Ask when it is over.')
    asked = { way: API, look: null }
    await act(async () => useUi.setState({ jira: { configured: true } }))
    expect(button('Ask Jira')).toBeTruthy()
    expect(epicLook.mock.calls.length - before).toBe(2)
    // A search from the field on top runs, and is over.
    const search = { source: 'slack', typed: 'refund', startedAt: 1, scope: 'all' } as const
    asked = { way: { ok: false, reason: 'Another search is running.' }, look: null }
    await act(async () => outsideStore.setState({ last: search }))
    expect(part().textContent).toContain('Another search is running.')
    asked = { way: API, look: null }
    await act(async () => outsideStore.setState({ last: { ...search, result: { ok: true, hits: [], unread: 0 } } }))
    expect(button('Ask Jira')).toBeTruthy()
  })
})

describe('one press, one question', () => {
  it('a double click and a held key ask once; meanwhile it can be stopped, and says how long it is', async () => {
    await open(CLAUDE)
    const ask = button(/^Ask Jira/)
    act(() => ask.focus())
    fireEvent.click(ask)
    fireEvent.click(ask)
    expect(askEpic.mock.calls).toEqual([[EPIC, 'claude']])
    expect(part().textContent).toMatch(/Asking Jira, 0:00/)
    expect(within(part()).queryByRole('button', { name: /^Ask/ })).toBeNull()
    // The button that was pressed is gone, and the keyboard is on the one in its place.
    expect(document.activeElement).toBe(button('Stop'))
    // Nor does the second half of a double click, or a key that is still down, press that one.
    fireEvent.click(button('Stop'), { detail: 2 })
    expect(fireEvent.keyDown(button('Stop'), { key: 'Enter', repeat: true })).toBe(false)
    expect(stop).not.toHaveBeenCalled()
    press('Stop')
    expect(stop).toHaveBeenCalledTimes(1)
    await answer({ ok: false, reason: 'Stopped', isStopped: true })
    expect(within(part()).queryByRole('alert')).toBeNull()
    expect(document.activeElement).toBe(button(/^Ask Jira/))
  })

  it('two presses of the same moment are one question', async () => {
    await open()
    await act(async () => {
      void askForTasks(EPIC, 'api')
      void askForTasks(EPIC, 'api')
    })
    expect(askEpic).toHaveBeenCalledTimes(1)
  })

  it('when it takes another way by now nothing is asked, and the button says the new one', async () => {
    await open(API)
    press('Ask Jira')
    expect(askEpic.mock.calls).toEqual([[EPIC, 'api']])
    asked = { way: CLAUDE, look: null }
    const reason = 'Nothing was asked: it takes another way now. The button says what that takes.'
    await answer({ ok: false, reason, way: CLAUDE })
    expect(within(part()).getByRole('alert').textContent).toBe(reason)
    press('Ask Jira, with some of your usage limit')
    expect(askEpic).toHaveBeenLastCalledWith(EPIC, 'claude')
  })

  it('a press that asked nothing, as another question runs, is no failure: that is said for as long as it is so', async () => {
    await open(API)
    const RUNNING = { ok: false, reason: 'Another search is running.' } as const
    // One about another epic runs, and this page has not heard of it yet.
    act(() => epicStore.setState({ 'SHOP-200': { look: null, askedAt: 1 } }))
    await act(async () => undefined)
    press('Ask Jira')
    asked = { way: RUNNING, look: null }
    await answer({ ...RUNNING, way: RUNNING })
    expect(within(part()).queryByRole('alert')).toBeNull()
    expect(part().textContent).toContain('Another search is running.')
    // It is over: the page hears of it, and asks main how it stands.
    asked = { way: API, look: null }
    await act(async () => epicStore.setState({ 'SHOP-200': { look: null } }))
    expect(part().textContent).not.toContain('Another search is running.')
    expect(button('Ask Jira')).toBeTruthy()
  })

  it('while my own question runs, and at its end, the page never says that another one does', async () => {
    // Main's own service, which takes a while to read the tickets.
    const finds: Array<(texts: string[]) => void> = []
    const search = createOutsideSearch({
      settings: async () => ({ ...defaultSettings, watcherTools: ['mcp__claude_ai_Atlassian__searchJiraIssuesUsingJql'] }),
      state: async () => ({ tools: [] }),
      credentials: async () => null,
      tickets: async () => (await new Promise((r) => setTimeout(r, 15)), [ticket(1)]),
      isOnline: () => true,
      now: () => 1,
      claude: { problem: async () => undefined, find: () => new Promise((resolve) => finds.push(resolve)) },
      addFound: async () => undefined,
      applyJira: async () => undefined
    })
    await open()
    cleanup()
    epicStore.setState({}, true)
    const base = createPreviewApi({ empty: true })
    setApi({ ...base, search })
    const said: string[] = []
    const settle = (ms: number): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, ms))))
    await act(async () => void render(<FolderPage onNew={() => undefined} />))
    const watch = new MutationObserver(() => said.push(part().textContent))
    watch.observe(document.body, { subtree: true, childList: true, characterData: true })
    await settle(40)
    press(/^Ask Jira/)
    await settle(40)
    await act(async () => finds[0]!([JSON.stringify({ issues: [{ key: 'SHOP-7', fields: { summary: 'Task 7', status: { name: 'To Do' } } }], isLast: true })]))
    await settle(60)
    watch.disconnect()
    expect(rows()).toHaveLength(1)
    expect(said.length).toBeGreaterThan(2)
    expect(said.filter((text) => text.includes('Another search is running'))).toEqual([])
    expect(button(/^Ask again/)).toBeTruthy()
  })

  it('a key that is held down on it asks nothing', async () => {
    await open()
    act(() => button('Ask Jira').focus())
    expect(fireEvent.keyDown(button('Ask Jira'), { key: 'Enter', repeat: true })).toBe(false)
    expect(askEpic).not.toHaveBeenCalled()
  })

  it('a screen reader hears that it is asked and what came of it, and nothing of a list that was there already', async () => {
    await open(API, lookWith([task(7)]))
    const said = (): string => within(part()).getByRole('status').textContent
    expect(said()).toBe('')
    press('Ask again')
    expect(said()).toBe('Asking Jira')
    await answer({ ok: true, look: lookWith([task(7), task(8)], { at: Date.now() }) })
    expect(said()).toBe('2 tasks. Asked at 15:00.')
  })

  it('it goes on while I am elsewhere, and what came is there when I am back', async () => {
    await open()
    press('Ask Jira')
    cleanup()
    await answer({ ok: true, look: lookWith([task(7)]) })
    await act(async () => void render(<FolderPage onNew={() => undefined} />))
    expect(rows()).toEqual(['1-7'])
  })

  it('what went wrong is said in words, with the way to ask again, and what was found before stays', async () => {
    await open(API, lookWith([task(7)]))
    press('Ask again')
    await answer({ ok: false, reason: 'Jira rejected the token' })
    expect(within(part()).getByRole('alert').textContent).toBe('Jira rejected the token')
    expect(rows()).toEqual(['1-7'])
    press('Ask again')
    expect(within(part()).queryByRole('alert')).toBeNull()
    await answer({ ok: true, look: lookWith([task(8)], { at: Date.now() }) })
    expect(rows()).toEqual(['1-8'])
  })
})

describe('what came', () => {
  it('title, status, key and who has it, with the time of the look; done ones are folded', async () => {
    await open(API, lookWith([task(9), task(8, { owner: null, status: 'To Do' }), task(7, { owner: undefined }), task(6, { status: 'Closed', noTicket: 'done' })]))
    expect(within(part()).getByText('4 tasks, 1 of them done. Asked at 14:31.')).toBeTruthy()
    expect(rows()).toEqual(['1-9', '1-8', '1-7'])
    expect(main(9).textContent).toMatch(/^Task 9 In Progress SHOP-9 Tess Okoro\s*$/)
    expect(main(8).textContent).toContain('Nobody has it')
    // Jira did not say it: that is not the same as nobody.
    expect(main(7).textContent).toMatch(/^Task 7 In Progress SHOP-7\s*$/)
    press('1 done')
    expect(rows()).toEqual(['1-9', '1-8', '1-7', '1-6'])
    expect(within(row(6)).queryByRole('button', { name: 'Make a ticket' })).toBeNull()
  })

  it.each<[string, EpicLook, string]>([
    ['one', lookWith([task(1)]), '1 task. Asked at 14:31.'],
    ['none', lookWith([]), 'Jira has no task right under this epic that you can see. Asked at 14:31.'],
    ['more than were read', lookWith([task(1), task(2)], { hasMore: true }), '2 tasks. Asked at 14:31. These changed last, and Jira can have more: “Open in Jira” shows all.'],
    ['a page that failed', lookWith([task(1), task(2)], { hasMore: true, cutBy: 'Jira asks for a pause. Try again in a minute.' }), '2 tasks. Asked at 14:31. These changed last, and Jira can have more: “Open in Jira” shows all. More could not be read: Jira asks for a pause. Try again in a minute.'],
    ['some that cannot be read', lookWith([task(1)], { unread: 2 }), '1 task. Asked at 14:31. 2 more could not be read.']
  ])('%s', async (_name, look, words) => {
    await open(API, look)
    expect(part().querySelector('.fpage-asked')!.textContent).toBe(words)
  })

  it('what others wrote is text', async () => {
    await open(API, lookWith([task(7, { text: '<img src=x onerror=alert(1)>', owner: '<b>Tess</b>', status: '<i>x</i>' })]))
    expect(part().querySelector('img, b, i')).toBeNull()
    expect(main(7).querySelector('.fpage-title')!.getAttribute('dir')).toBe('auto')
  })

  it('a row opens my ticket, or else the issue in Jira', async () => {
    await open(API, lookWith([task(7), task(1)]))
    expect(main(1).textContent).toContain('Your ticket')
    expect(within(row(1)).queryByRole('button', { name: 'Make a ticket' })).toBeNull()
    mouse(main(7))
    expect(openLink.mock.calls).toEqual([[`https://${SITE}/browse/SHOP-7`]])
    mouse(main(1))
    expect([ui().view, ui().selectedId]).toEqual(['dashboard', 'SHOP-1'])
  })

  it('my ticket without an address, and one that went into another ticket, are mine too', async () => {
    const home = ticket(3, { id: 'TD-3', source: 'manual', key: 'TD-3', url: undefined })
    await open(API, lookWith([task(1), task(2)]), [ticket(1, { url: undefined }), home, ticket(2, { mergedInto: 'TD-3' })])
    for (const n of [1, 2]) expect(within(row(n)).queryByRole('button', { name: 'Make a ticket' }), String(n)).toBeNull()
    mouse(main(2))
    expect(ui().selectedId).toBe('TD-3')
  })

  it('a ticket of another site with the same key is not mine here', async () => {
    await open(API, lookWith([task(1)]), [ticket(2), ticket(1, { url: 'https://other.atlassian.net/browse/SHOP-1', parent: undefined })])
    expect(within(row(1)).getByRole('button', { name: 'Make a ticket' })).toBeTruthy()
  })
})

describe('"Make a ticket"', () => {
  it('makes one, once; its row is mine then, and has the keyboard', async () => {
    await open(API, lookWith([task(7), task(8)]))
    let made: (r: OutsideTicket) => void = () => undefined
    makeTicket.mockImplementation(() => new Promise((resolve) => (made = resolve)))
    const make = within(row(7)).getByRole('button', { name: 'Make a ticket' })
    act(() => make.focus())
    fireEvent.click(make)
    fireEvent.click(make)
    expect(makeTicket.mock.calls).toEqual([['1-7']])
    await act(async () => {
      ui().upsertTicket(ticket(7))
      made({ ok: true, ticketId: 'SHOP-7' })
    })
    expect(main(7).textContent).toContain('Your ticket')
    expect(document.activeElement).toBe(main(7))
    // It stands among mine too.
    expect(within(screen.getByRole('region', { name: 'Your tickets' })).getByText('Mine 7')).toBeTruthy()
  })

  it('what keeps it from being made is said at its row', async () => {
    await open(API, lookWith([task(7)]))
    makeTicket.mockResolvedValue({ ok: false, reason: 'You have a ticket SHOP-7 of another Jira site, and the app keeps one of each key.' })
    await act(async () => mouse(within(row(7)).getByRole('button', { name: 'Make a ticket' })))
    expect(within(row(7)).getByRole('alert').textContent).toMatch(/^You have a ticket/)
  })
})

describe('by keyboard', () => {
  it('the rows are one stop, the arrows go on from the button of a row too, and Tab leads from a row to its own button', async () => {
    await open(API, lookWith([task(9), task(8), task(1)]))
    expect([...part().querySelectorAll<HTMLElement>('[data-page-row] button')].filter((b) => b.tabIndex === 0)).toEqual([main(9), within(row(9)).getByRole('button', { name: 'Make a ticket' })])
    act(() => main(9).focus())
    keyDown('ArrowDown')
    expect(document.activeElement).toBe(main(8))
    act(() => within(row(8)).getByRole('button', { name: 'Make a ticket' }).focus())
    keyDown('ArrowDown')
    expect(document.activeElement).toBe(main(1))
    keyDown('Home')
    expect(document.activeElement).toBe(main(9))
  })
})
