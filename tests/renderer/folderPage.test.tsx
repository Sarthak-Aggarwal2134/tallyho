// The page of a folder in the whole window: the ways to it and back, what stands behind it, what it says, and that nothing on it runs git, starts
// Claude or asks Jira by itself.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { OwnFolder } from '@shared/folders'
import type { TestingNotes, TdApi } from '@shared/ipc'
import { defaultSettings, type Appearance } from '@shared/settings'
import type { TicketSummary } from '@shared/summary'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { createDemoFolders } from '../../src/renderer/src/preview/demoOwnFolders'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { SEND_KEYS } from '../../src/renderer/src/shell/shortcuts'
import { selectFlipFace, selectFolderPage, useUi } from '../../src/renderer/src/store'
import { FakeTerminal } from './fakeXterm'
import { keyDown, mouse, press } from './input'
import { asks, MINUTE, withThreads } from '../shared/slackTickets'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const initial = useUi.getState()
const EPIC = 'Faster checkout'
const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Title ${n}`, url: `https://shop.atlassian.net/browse/SHOP-${n}`, parent: { key: 'SHOP-100', title: EPIC }, sourceTime: { at: n * MINUTE, kind: 'assigned' }, createdAt: 1, updatedAt: 1, done: false, ...over })
const started = (n: number, over: Partial<Ticket> = {}): Ticket => jira(n, { sessionId: `s-SHOP-${n}`, ...over })
const alone = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })
const BUGS: OwnFolder = { id: 'own-1', name: 'Bugs', madeAt: 1, conversations: [] }
const said = (short: string): TicketSummary => ({ why: { short: 'w' }, what: { short }, sideEffects: { short: '' }, architecture: { short: '' }, impact: { short: '' }, updatedAt: 1 })
const plan = (command: string): TestingNotes => ({ plan: { steps: [{ name: 'Unit', command }], updatedAt: 1 } as unknown as TestingNotes['plan'], ticks: [], findings: null })

const ui = () => useUi.getState()
/** Every call of the window to main that goes beyond reading its own files, by name. */
const calls: string[] = []
const resize = vi.fn<(id: string, cols: number, rows: number) => void>()
const openLink = vi.fn<(url: string) => Promise<void>>(async () => undefined)
let running: (ids: string[]) => void = () => undefined
let tellOut: (out: string[], whole: string[]) => void = () => undefined

/** A part of the API whose calls are noted. */
const noted = <T extends object>(name: string, part: T): T =>
  new Proxy(part, {
    get: (of, key) => {
      const its = Reflect.get(of, key) as unknown
      return typeof its !== 'function' || String(key).startsWith('on') ? its : (...a: unknown[]) => (calls.push(`${name}.${String(key)}`), (its as (...a: unknown[]) => unknown)(...a))
    }
  })

interface World {
  tickets: Ticket[]
  own?: OwnFolder[]
  running?: string[]
  events?: Record<string, TdEvent[]>
  summaries?: Record<string, TicketSummary>
  notes?: Record<string, TestingNotes>
  appearance?: Partial<Appearance>
}
async function open({ tickets, own = [], running: alive = [], events = {}, summaries = {}, notes = {}, appearance = {} }: World): Promise<void> {
  const base = createPreviewApi({ empty: true })
  const now = new Map(tickets.map((t) => [t.id, t]))
  setApi({
    ...base,
    tickets: noted('tickets', { ...base.tickets, list: async () => [...tickets, alone(WATCHER_TICKET_ID, { sessionId: undefined })] }),
    events: { read: async (id) => events[id] ?? [], onEvent: () => () => undefined },
    settings: { ...base.settings, read: async () => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, ...appearance }, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: 99 } }), notices: async () => [] },
    summary: noted('summary', { ...base.summary, read: async (id) => summaries[id] ?? null }),
    testing: noted('testing', { ...base.testing, read: async (id) => notes[id] ?? { plan: null, ticks: [], findings: null } }),
    diff: noted('diff', base.diff),
    search: noted('search', base.search),
    folders: createDemoFolders({ first: own, ticket: (id) => ui().tickets[id] ?? now.get(id)!, save: (t) => (ui().upsertTicket(t), t), now: () => 1 }),
    popouts: { ...base.popouts, list: async () => ({ out: [], whole: [] }), onChanged: (cb) => ((tellOut = cb), () => undefined) },
    terminal: { ...base.terminal, write: () => undefined, resize, scrollback: async () => ({ text: '', seq: 0 }), onData: () => () => undefined, running: async () => alive, onRunningChanged: (cb) => ((running = cb), () => undefined), onDisk: () => false },
    system: { ...base.system, openLink }
  } satisfies TdApi)
  localStorage.setItem('td.listView', 'folders')
  useUi.setState({ listView: 'folders', isViewChosen: true })
  await act(async () => void render(<App />))
  await act(async () => void vi.advanceTimersByTime(20))
}
const flush = (): Promise<void> => act(async () => void vi.advanceTimersByTime(20))

const heading = (key = 'SHOP-100'): HTMLElement => document.querySelector<HTMLElement>(`[data-group-id="folder:${key}"] .group-toggle`)!
const toPage = (name = EPIC): HTMLElement => screen.getByRole('button', { name: `Open the page of ${name}` })
const page = (): HTMLElement => screen.getByRole('region', { name: /^Folder / })
const noPage = (): boolean => document.querySelector('.folder-page') === null
const rows = (): string[] => [...page().querySelectorAll<HTMLElement>('[data-page-row]')].map((r) => r.dataset['pageRow']!)
const pageRow = (id: string): HTMLElement => page().querySelector<HTMLElement>(`[data-page-row="${id}"]`)!
const main = (id: string): HTMLElement => pageRow(id).querySelector<HTMLElement>('.fpage-main')!
const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row-id="${id}"] .ticket-main`)!
const pane = (id: string): HTMLElement | null => document.querySelector<HTMLElement>(`.term-pane[data-ticket="${id}"]`)
const event = (id: string, kind: 'permission-request' | 'prompt' | 'turn-stop', at = 5): TdEvent => ({ kind, at, sessionId: `s-${id}`, ...(kind === 'permission-request' && { tool: 'Bash', input: { command: 'ls' } }) }) as unknown as TdEvent

beforeEach(() => {
  localStorage.clear()
  vi.clearAllMocks()
  calls.length = 0
  FakeTerminal.instances.length = 0
  FakeTerminal.width = () => 800
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 })
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] })
  useUi.setState(initial, true)
  noticeStore.setState(noticeStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the ways to the page', () => {
  it('the small button on the heading, which folds nothing; the page has the keyboard', async () => {
    await open({ tickets: [jira(1), jira(2)] })
    mouse(toPage())
    expect(selectFolderPage(ui())).toBe('SHOP-100')
    expect(document.activeElement).toBe(page())
    expect(heading().getAttribute('aria-expanded')).toBe('false')
    expect(within(page()).getByRole('heading', { level: 1 }).textContent).toBe(EPIC)
    // The heading says whose page is open.
    expect(document.querySelector('[data-group-id="folder:SHOP-100"]')!.classList).toContain('is-open-page')
    expect(toPage().getAttribute('aria-current')).toBe('page')
  })

  it('Enter on the heading with ⌘, which is Ctrl elsewhere, opens it, once, and folds nothing', async () => {
    const keys = { ctrlKey: true }
    await open({ tickets: [jira(1)] })
    act(() => heading().focus())
    expect(heading().getAttribute('aria-keyshortcuts')).toBeTruthy()
    expect(fireEvent.keyDown(heading(), { key: 'Enter', ...keys })).toBe(false)
    expect([selectFolderPage(ui()), heading().getAttribute('aria-expanded')]).toEqual(['SHOP-100', 'false'])
    act(() => ui().closeFolderPage())
    // Held down it opens nothing again, and without that key it only folds.
    fireEvent.keyDown(heading(), { key: 'Enter', repeat: true, ...keys })
    expect(noPage()).toBe(true)
    act(() => heading().focus())
    keyDown('Enter')
    expect([noPage(), heading().getAttribute('aria-expanded')]).toEqual([true, 'true'])
  })

  it.each([['an epic', 'SHOP-100', EPIC], ['a folder of mine', 'own-1', 'Bugs']])('"Open its page" in the menu of %s', async (_name, key, name) => {
    await open({ tickets: [jira(1)], own: [BUGS] })
    fireEvent.contextMenu(heading(key))
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: new RegExp(`^Open its page.*${SEND_KEYS.replace('+', '\\+')}`) }))
    expect(selectFolderPage(ui())).toBe(key)
    expect(page().getAttribute('aria-label')).toBe(`Folder ${name}`)
    expect(document.activeElement).toBe(page())
  })

  it('from one page to the next', async () => {
    await open({ tickets: [jira(1)], own: [BUGS] })
    mouse(toPage())
    mouse(toPage('Bugs'))
    expect(page().getAttribute('aria-label')).toBe('Folder Bugs')
    expect(document.activeElement).toBe(page())
  })

  it('a sidebar that lies over the page goes, also from one page to the next', async () => {
    await open({ tickets: [jira(1)], own: [BUGS] })
    for (const name of [EPIC, 'Bugs']) {
      act(() => {
        ui().setSidebarHidden(true)
        ui().setSidebarPeek(true)
      })
      mouse(toPage(name))
      expect([ui().sidebarPeek, page().getAttribute('aria-label')]).toEqual([false, `Folder ${name}`])
      expect(document.activeElement).toBe(page())
    }
  })
})

describe('the way back', () => {
  it('Escape: the tickets stand there as before, with the same terminals, and the keyboard is on the heading', async () => {
    await open({ tickets: [alone('A'), alone('B'), jira(1)], running: ['A', 'B'] })
    mouse(row('A'))
    act(() => ui().openBeside('B'))
    await flush()
    const [terminals, before] = [[pane('A'), pane('B')], { ...ui() }]
    resize.mockClear()
    mouse(toPage())
    await flush()
    expect(document.querySelectorAll('.column')).toHaveLength(0)
    press('Escape')
    await flush()
    expect(noPage()).toBe(true)
    expect(document.activeElement).toBe(heading())
    for (const k of ['selectedId', 'beside', 'places', 'edges', 'pageOpen', 'flipView', 'terminalCollapsed', 'openedEmpty', 'resting', 'choices'] as const) expect(ui()[k], k).toBe(before[k])
    expect([pane('A'), pane('B')]).toEqual(terminals)
    expect(FakeTerminal.instances).toHaveLength(2)
    // One size on the way there and one on the way back, at most.
    for (const id of ['A', 'B']) expect(resize.mock.calls.filter(([x]) => x === id).length, id).toBeLessThanOrEqual(2)
  })

  it('the cross does the same, and with a hidden sidebar the keyboard goes to its button', async () => {
    await open({ tickets: [jira(1)] })
    mouse(toPage())
    mouse(within(page()).getByRole('button', { name: 'Back to the tickets' }))
    expect([noPage(), document.activeElement]).toEqual([true, heading()])
    act(() => {
      ui().setSidebarHidden(true)
      ui().openFolderPage('SHOP-100')
    })
    act(() => page().focus())
    press('Escape')
    expect(noPage()).toBe(true)
    expect(document.activeElement).toBe(document.querySelector('.sidebar-toggle'))
  })

  it('a row of the list, a row of the page, and "Tickets" in the rail', async () => {
    await open({ tickets: [alone('A'), jira(1)] })
    mouse(toPage())
    expect(screen.getByRole('button', { name: 'Tickets' }).getAttribute('aria-current')).toBe('page')
    mouse(row('A'))
    expect([noPage(), ui().selectedId]).toEqual([true, 'A'])
    mouse(toPage())
    mouse(main('SHOP-1'))
    expect([noPage(), ui().selectedId]).toEqual([true, 'SHOP-1'])
    // Its row in the list has the keyboard: the one on the page is gone.
    expect(document.activeElement).toBe(row('SHOP-1'))
    mouse(toPage())
    mouse(screen.getByRole('button', { name: 'Tickets' }))
    expect(noPage()).toBe(true)
  })

  it('a ticket with a session that is opened here has the keyboard in its terminal, as from the list', async () => {
    await open({ tickets: [started(1)], running: ['SHOP-1'] })
    mouse(toPage())
    mouse(main('SHOP-1'))
    expect(document.activeElement).toBe(pane('SHOP-1')!.querySelector('textarea'))
  })

  it('an Escape that is for something else closes nothing: in a terminal, a field, a menu or a dialog', async () => {
    await open({ tickets: [alone('A'), jira(1)], running: ['A'] })
    mouse(row('A'))
    mouse(toPage())
    act(() => pane('A')!.querySelector('textarea')!.focus())
    press('Escape')
    expect(noPage()).toBe(false)
    act(() => document.querySelector<HTMLInputElement>('.titlebar input')!.focus())
    press('Escape')
    expect(noPage()).toBe(false)
    fireEvent.contextMenu(heading())
    press('Escape')
    expect([noPage(), screen.queryByRole('menu')]).toEqual([false, null])
    mouse(within(page()).getByRole('button', { name: 'New ticket' }))
    await flush()
    press('Escape')
    expect([noPage(), screen.queryByRole('dialog')]).toEqual([false, null])
    act(() => page().focus())
    press('Escape')
    expect(noPage()).toBe(true)
  })

  it('a session that comes up below the page takes the keyboard from nobody who is on it', async () => {
    await open({ tickets: [alone('A'), jira(1)], running: [] })
    mouse(row('A'))
    mouse(toPage())
    act(() => running(['A']))
    await flush()
    expect(document.activeElement).toBe(page())
  })

  it('the folded terminal below the page says whose it is, as the page is about others', async () => {
    await open({ tickets: [alone('A'), jira(1)], running: ['A'] })
    mouse(row('A'))
    act(() => ui().setTerminalCollapsed(true))
    const key = (): string | undefined => document.querySelector('.term-bar .term-key')?.textContent ?? undefined
    expect(key()).toBeUndefined()
    mouse(toPage())
    expect(key()).toBe('A')
  })

  it('keys go on into the terminal below the page while tickets change, one asks and other sessions start', async () => {
    await open({ tickets: [alone('A'), started(1), started(2), started(3)], running: ['A'] })
    mouse(row('A'))
    mouse(toPage())
    const field = pane('A')!.querySelector('textarea')!
    act(() => field.focus())
    for (const n of [1, 2, 3]) {
      act(() => {
        ui().upsertTicket({ ...ui().tickets[`SHOP-${n}`]!, done: n === 2, ...(n === 3 && { parent: undefined }) })
        ui().appendEvent(`SHOP-${n}`, event(`SHOP-${n}`, 'permission-request'))
        running(['A', `SHOP-${n}`])
      })
      await flush()
      expect(document.activeElement, String(n)).toBe(field)
    }
    expect(noPage()).toBe(false)
  })

  it('in Flip the face of the terminal is there again after the page, with the same terminal, and ⌘J does nothing on the page', async () => {
    await open({ tickets: [alone('A'), jira(1)], running: ['A'], appearance: { layout: 'flip' } })
    mouse(row('A'))
    act(() => ui().showTerminal('A'))
    const its = pane('A')
    mouse(toPage())
    fireEvent.keyDown(page(), { key: 'j', code: 'KeyJ', ctrlKey: true })
    expect(noPage()).toBe(false)
    press('Escape')
    await flush()
    expect([noPage(), selectFlipFace(ui()), pane('A')]).toEqual([true, 'terminal', its])
  })

  it('an ended session that is at hand keeps its terminal behind the page, however long that is', async () => {
    await open({ tickets: [alone('A'), jira(1)], running: ['A'] })
    mouse(row('A'))
    const its = pane('A')
    mouse(toPage())
    act(() => running([]))
    await act(async () => void vi.advanceTimersByTime(10 * MINUTE))
    expect(pane('A')).toBe(its)
  })

  it('⌘⇧N goes on to the ticket that needs me', async () => {
    await open({ tickets: [alone('A'), started(1)], running: ['SHOP-1'], events: { 'SHOP-1': [event('SHOP-1', 'permission-request')] } })
    mouse(toPage())
    fireEvent.keyDown(page(), { key: 'N', code: 'KeyN', ctrlKey: true, shiftKey: true })
    expect([noPage(), ui().selectedId]).toEqual([true, 'SHOP-1'])
  })
})

describe('what the page says', () => {
  it('its name, its key, the way to Jira, one line, and the tickets, those that need me first', async () => {
    await open({
      tickets: [jira(1), started(2), withThreads(jira(3), [asks('Jane Doe', 'where are we?')]), started(4), jira(5, { done: true })],
      running: ['SHOP-2', 'SHOP-4'],
      events: { 'SHOP-2': [event('SHOP-2', 'prompt')], 'SHOP-4': [event('SHOP-4', 'permission-request')] },
      summaries: { 'SHOP-2': said('The postcode stays now. It was lost before.') }
    })
    mouse(toPage())
    await flush()
    expect(within(page()).getByText('1 needs you, 1 waiting on your reply, 1 working, 1 more open, 1 done')).toBeTruthy()
    expect(rows()).toEqual(['SHOP-4', 'SHOP-3', 'SHOP-2', 'SHOP-1'])
    expect(main('SHOP-4').textContent).toContain('Needs you')
    expect(main('SHOP-3').textContent).toContain('Waiting on your reply')
    expect(main('SHOP-2').textContent).toMatch(/Title 2.*Working.*SHOP-2.*The postcode stays now\.(?! It)/)
    expect(main('SHOP-2').querySelector('.fpage-said')!.getAttribute('title')).toBe('The postcode stays now.')
    // Nothing to say is no place that stands empty.
    expect(main('SHOP-1').querySelector('.fpage-said')).toBeNull()
    expect(main('SHOP-1').querySelector('.test-node')).toBeNull()
    for (const id of rows()) expect(pageRow(id).textContent.split(id), id).toHaveLength(2)
    expect(page().textContent.split('SHOP-100')).toHaveLength(2)
    fireEvent.click(within(page()).getByRole('button', { name: 'Open in Jira' }))
    expect(openLink).toHaveBeenCalledWith('https://shop.atlassian.net/browse/SHOP-100')
  })

  it('done ones are folded under the others', async () => {
    await open({ tickets: [jira(1), jira(2, { done: true }), jira(3, { done: true })] })
    mouse(toPage())
    const fold = within(page()).getByRole('button', { name: '2 done' })
    expect([rows(), fold.getAttribute('aria-expanded')]).toEqual([['SHOP-1'], 'false'])
    mouse(fold)
    expect([rows(), fold.getAttribute('aria-expanded')]).toEqual([['SHOP-1', 'SHOP-3', 'SHOP-2'], 'true'])
  })

  it('the epic is a ticket of mine: its key stands on top and not a second time in its row', async () => {
    await open({ tickets: [jira(1), jira(100, { parent: undefined, title: EPIC })] })
    mouse(toPage())
    expect(page().textContent.split('SHOP-100')).toHaveLength(2)
    expect(main('SHOP-100').textContent).toContain('the epic itself')
  })

  it('an epic without a name that is known has its key as the name, and not twice', async () => {
    await open({ tickets: [jira(1, { parent: { key: 'SHOP-100' } })] })
    mouse(toPage('SHOP-100'))
    expect(within(page()).getByRole('heading', { level: 1 }).textContent).toBe('SHOP-100')
    expect(page().textContent.split('SHOP-100')).toHaveLength(2)
  })

  it('a folder of mine has no key and no way to Jira; an empty one says how something gets in', async () => {
    await open({ tickets: [jira(1)], own: [BUGS] })
    mouse(toPage('Bugs'))
    expect(within(page()).queryByRole('button', { name: 'Open in Jira' })).toBeNull()
    expect(within(page()).getByText(/^Nothing is in it yet/)).toBeTruthy()
    expect(within(page()).queryByRole('button', { name: /beside each other/ })).toBeNull()
  })

  it('what others wrote is text, and turns nothing around', async () => {
    await open({ tickets: [jira(1, { title: '<img src=x onerror=alert(1)> \u202eevil', parent: { key: 'SHOP-100', title: '<b>x</b>' } })], summaries: {} })
    mouse(document.querySelector<HTMLElement>('.folder-to-page')!)
    expect(page().querySelector('img, b')).toBeNull()
    expect(within(page()).getByRole('heading', { level: 1 }).textContent).toBe('<b>x</b>')
    expect(main('SHOP-1').querySelector('.fpage-title')!.getAttribute('dir')).toBe('auto')
  })

  it('it changes with the tickets, and a new summary is read when Claude has written it', async () => {
    const summaries = { 'SHOP-1': said('First.') }
    await open({ tickets: [started(1)], running: ['SHOP-1'], summaries })
    mouse(toPage())
    await flush()
    expect(main('SHOP-1').textContent).toContain('First.')
    summaries['SHOP-1'] = said('Second.')
    act(() => ui().appendEvent('SHOP-1', { kind: 'summary-updated', at: 9, sessionId: 's' } as unknown as TdEvent))
    await flush()
    expect(main('SHOP-1').textContent).toContain('Second.')
    act(() => ui().upsertTicket({ ...ui().tickets['SHOP-1']!, done: true }))
    expect(rows()).toEqual([])
    // An epic with nothing open is no folder in the list; the page that is open stays.
    expect([heading(), within(page()).getByText('1 done', { selector: '.fpage-now' })]).toEqual([null, expect.anything()])
  })
})

describe('the tests of a ticket as a small ring', () => {
  const run = (ok: boolean): TdEvent[] =>
    [
      { kind: 'session-launched', at: 1, sessionId: 's', version: '2.1.358' },
      { kind: 'tool-start', at: 2, sessionId: 's', tool: 'Bash', toolUseId: 'u1', input: { command: 'npx vitest run' } },
      { kind: 'code-seen', at: 2, sessionId: 's', toolUseId: 'u1', when: 'start', tree: 't1', dir: '' },
      { kind: 'tool-end', at: 3, sessionId: 's', tool: 'Bash', toolUseId: 'u1', ok, end: 'whole', counts: { passed: 3, failed: ok ? 0 : 1 } },
      { kind: 'code-seen', at: 3, sessionId: 's', toolUseId: 'u1', when: 'end', tree: 't1', dir: '' }
    ] as unknown as TdEvent[]

  it('red where a run failed, and never green or "looking" where only a look at the code could say it', async () => {
    await open({ tickets: [started(1), started(2)], running: ['SHOP-1', 'SHOP-2'], events: { 'SHOP-1': run(false), 'SHOP-2': run(true) }, notes: { 'SHOP-1': plan('npx vitest run'), 'SHOP-2': plan('npx vitest run') } })
    mouse(toPage())
    await flush()
    const ring = (id: string): [string | undefined, string | null] => {
      const el = main(id).querySelector('.fpage-tests')!
      return [el.querySelector('.test-node')?.className, el.getAttribute('title')]
    }
    expect(ring('SHOP-1')).toEqual([expect.stringContaining('is-failed'), 'Tests 0 of 1, 1 failed'])
    expect(ring('SHOP-2')).toEqual([expect.stringContaining('is-looking'), 'Tests: open the ticket to see whether they passed on the code as it is now'])
    expect(calls).not.toContain('testing.look')
  })

  it('nothing for a ticket whose runs are all from before the app kept results: they are a question to nobody', async () => {
    const before = run(true).filter((e) => e.kind !== 'code-seen').map((e) => (e.kind === 'tool-end' ? { kind: e.kind, at: e.at, sessionId: e.sessionId, tool: e.tool, toolUseId: e.toolUseId, ok: true } : e)) as TdEvent[]
    await open({ tickets: [started(1), started(2)], running: ['SHOP-1', 'SHOP-2'], events: { 'SHOP-1': before, 'SHOP-2': run(false) } })
    mouse(toPage())
    await flush()
    expect(main('SHOP-1').querySelector('.fpage-tests')).toBeNull()
    // Without a plan it counts the tests alone, as the header of a column does.
    expect(main('SHOP-2').querySelector('.fpage-tests')?.getAttribute('title')).toBe('Tests 0 passed, 1 failed')
  })
})

describe('without a press', () => {
  it('sixty tickets run no git, start no Claude and ask nobody: the page reads only the files of the app', async () => {
    const list = Array.from({ length: 60 }, (_, n) => started(n + 1, n % 4 === 0 ? { done: true } : {}))
    await open({ tickets: list, running: list.map((t) => t.id) })
    calls.length = 0
    mouse(toPage())
    await flush()
    await act(async () => void vi.advanceTimersByTime(MINUTE))
    expect(rows()).toHaveLength(45)
    // `search.epicLook` says what the app has in memory. What asks Jira has another name.
    expect(new Set(calls)).toEqual(new Set(['summary.read', 'testing.read', 'search.epicLook']))
  })
})

describe('by keyboard', () => {
  it('the rows are one stop, and the arrows go from one to the next', async () => {
    await open({ tickets: [jira(1), jira(2), jira(3), jira(4, { done: true })] })
    mouse(toPage())
    mouse(within(page()).getByRole('button', { name: '1 done' }))
    expect([...page().querySelectorAll('.fpage-main')].filter((el) => (el as HTMLElement).tabIndex === 0)).toEqual([main('SHOP-3')])
    act(() => main('SHOP-3').focus())
    for (const [key, id] of [['ArrowDown', 'SHOP-2'], ['End', 'SHOP-4'], ['ArrowUp', 'SHOP-1'], ['Home', 'SHOP-3'], ['ArrowUp', 'SHOP-3']] as const) {
      keyDown(key)
      expect(document.activeElement, `${key} to ${id}`).toBe(main(id))
    }
    press('Enter')
    expect([noPage(), ui().selectedId]).toEqual([true, 'SHOP-3'])
  })

  it.each([['Enter', true], ['click', false]])('⌥%s on a row opens it beside, and the keyboard is on its row in the list, or on its column', async (_name, isKey) => {
    const beside = (id: string): void => {
      act(() => main(id).focus())
      if (isKey) press('Enter', { altKey: true })
      else mouse(main(id), 1, { altKey: true })
    }
    await open({ tickets: [alone('A'), started(1), started(2)], running: ['A'] })
    mouse(row('A'))
    mouse(toPage())
    beside('SHOP-1')
    await flush()
    expect(ui().places).toEqual(['A', 'SHOP-1'])
    expect(document.activeElement).toBe(row('SHOP-1'))
    // With a hidden sidebar no row can be seen.
    act(() => {
      ui().setSidebarHidden(true)
      ui().openFolderPage('SHOP-100')
    })
    beside('SHOP-2')
    await flush()
    expect(ui().places).toEqual(['A', 'SHOP-2', 'SHOP-1'])
    expect(document.activeElement).toBe(document.querySelector('.column[data-ticket="SHOP-2"]'))
  })

  it('a row that goes while it has the keyboard leaves that on the page', async () => {
    await open({ tickets: [jira(1), jira(2)] })
    mouse(toPage())
    act(() => main('SHOP-2').focus())
    act(() => ui().upsertTicket({ ...ui().tickets['SHOP-2']!, parent: undefined }))
    expect(document.activeElement).toBe(page())
  })
})

describe('"Open beside each other"', () => {
  const list = [started(1), started(2), started(3), started(4)]
  const several = (): HTMLElement => within(page()).getByRole('button', { name: 'Open beside each other' })
  const box = (id: string): HTMLInputElement => pageRow(id).querySelector<HTMLInputElement>('input[type="checkbox"]')!
  const says = (): string => page().querySelector('.fpage-marks [role="status"]')!.textContent

  it('marks the rows, says how many fit, and puts the marked ones into columns in the order of the page', async () => {
    await open({ tickets: list, running: [] })
    mouse(toPage())
    expect(page().querySelector('input[type="checkbox"]')).toBeNull()
    mouse(several())
    expect(document.activeElement).toBe(box('SHOP-4'))
    expect(says()).toBe('Mark two or more. 3 fit in this window.')
    expect((within(page()).getByRole('button', { name: 'Open' }) as HTMLButtonElement).disabled).toBe(true)
    // One alone cannot stand beside another.
    fireEvent.click(box('SHOP-1'))
    expect(says()).toBe('Mark two or more. 3 fit in this window.')
    expect((within(page()).getByRole('button', { name: 'Open' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(box('SHOP-4'))
    expect(says()).toBe('3 fit in this window.')
    mouse(within(page()).getByRole('button', { name: 'Open 2 beside each other' }))
    expect(noPage()).toBe(true)
    expect([...document.querySelectorAll<HTMLElement>('.column')].map((el) => el.dataset['ticket'])).toEqual(['SHOP-4', 'SHOP-1'])
    // The keyboard is on the first column, and in no terminal.
    expect(document.activeElement).toBe(document.querySelector('.column.is-active'))
  })

  it('more than fit: the first ones open, and it says so', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1300 })
    await open({ tickets: list })
    mouse(toPage())
    mouse(several())
    for (const id of ['SHOP-1', 'SHOP-2', 'SHOP-3']) fireEvent.click(box(id))
    expect(says()).toBe('2 fit in this window, so the first 2 of your 3 open.')
    mouse(within(page()).getByRole('button', { name: 'Open 2 beside each other' }))
    expect(ui().places).toEqual(['SHOP-3', 'SHOP-2'])
  })

  it('says which tickets lose their place by it, and that a session goes on', async () => {
    await open({ tickets: [alone('A'), alone('B'), ...list], running: ['A', 'B', 'SHOP-1'] })
    mouse(row('A'))
    mouse(toPage())
    mouse(several())
    for (const id of ['SHOP-1', 'SHOP-2']) fireEvent.click(box(id))
    expect(says()).toBe('3 fit in this window. A loses its place here. What runs in it goes on.')
    act(() => ui().openBeside('B'))
    act(() => ui().openFolderPage('SHOP-100'))
    mouse(several())
    for (const id of ['SHOP-1', 'SHOP-2']) fireEvent.click(box(id))
    expect(says()).toBe('3 fit in this window. A and B lose their places here. What runs in them goes on.')
    act(() => running([]))
    expect(says()).toBe('3 fit in this window. A and B lose their places here.')
  })

  it('also of columns that wait behind the watcher or another page', async () => {
    await open({ tickets: [alone('A'), alone('B'), ...list], running: ['A', 'B'] })
    mouse(row('A'))
    act(() => ui().openBeside('B'))
    act(() => ui().select(WATCHER_TICKET_ID))
    mouse(toPage())
    mouse(several())
    for (const id of ['SHOP-1', 'SHOP-2']) fireEvent.click(box(id))
    expect(says()).toContain('A and B lose their places here.')
    mouse(within(page()).getByRole('button', { name: 'Open 2 beside each other' }))
    expect(ui().places).toEqual(['SHOP-2', 'SHOP-1'])
  })

  it('a marked one that goes into its own window is named, and counts no more', async () => {
    await open({ tickets: list })
    mouse(toPage())
    mouse(several())
    act(() => useUi.setState({ room: 2 }))
    for (const id of ['SHOP-1', 'SHOP-2', 'SHOP-3']) fireEvent.click(box(id))
    expect(says()).toBe('2 fit in this window, so the first 2 of your 3 open.')
    act(() => tellOut(['SHOP-3'], []))
    expect(says()).toBe('2 fit in this window. SHOP-3 is in its own window.')
    expect(page().querySelectorAll('input:checked')).toHaveLength(2)
    act(() => tellOut(['SHOP-3', 'SHOP-2'], []))
    expect(says()).toBe('Mark two or more. 2 fit in this window. SHOP-3 and SHOP-2 are in their own windows.')
  })

  it('Escape takes back the marks first, wherever the keyboard is on the page, and then closes the page', async () => {
    await open({ tickets: list })
    mouse(toPage())
    for (const from of [() => box('SHOP-1'), () => page()]) {
      mouse(several())
      fireEvent.click(box('SHOP-1'))
      act(() => from().focus())
      press('Escape')
      expect([noPage(), page().querySelector('input[type="checkbox"]')]).toEqual([false, null])
    }
    act(() => page().focus())
    press('Escape')
    expect(noPage()).toBe(true)
  })

  it('one in its own window cannot be marked, and says why; "Cancel" and a window that is too narrow', async () => {
    await open({ tickets: list })
    act(() => tellOut(['SHOP-2'], []))
    mouse(toPage())
    mouse(several())
    expect([box('SHOP-2').disabled, pageRow('SHOP-2').textContent]).toEqual([true, expect.stringContaining('In its own window')])
    fireEvent.click(box('SHOP-1'))
    mouse(within(page()).getByRole('button', { name: 'Cancel' }))
    expect(page().querySelector('input[type="checkbox"]')).toBeNull()
    expect(document.activeElement).toBe(several())
    act(() => useUi.setState({ room: 1 }))
    expect([(several() as HTMLButtonElement).disabled, several().title]).toEqual([true, 'Needs a wider window'])
  })

  it('a mark goes with its ticket', async () => {
    await open({ tickets: list })
    mouse(toPage())
    mouse(several())
    for (const id of ['SHOP-1', 'SHOP-2', 'SHOP-3']) fireEvent.click(box(id))
    act(() => ui().upsertTicket({ ...ui().tickets['SHOP-3']!, done: true }))
    mouse(within(page()).getByRole('button', { name: 'Open 2 beside each other' }))
    expect(ui().places).toEqual(['SHOP-2', 'SHOP-1'])
  })
})

describe('what happens to the folder meanwhile', () => {
  it('"New ticket" begins in it, and the new ticket opens', async () => {
    await open({ tickets: [jira(1)], own: [BUGS] })
    mouse(toPage('Bugs'))
    mouse(within(page()).getByRole('button', { name: 'New ticket' }))
    await flush()
    const dialog = screen.getByRole('dialog', { name: 'New ticket' })
    expect(dialog.textContent).toContain('Bugs')
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Title/ }), { target: { value: 'A new one' } })
    await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: 'Create ticket' })))
    await flush()
    const made = Object.values(ui().tickets).find((t) => t.title === 'A new one')!
    expect([made.inFolder, ui().selectedId, noPage()]).toEqual(['own-1', made.id, true])
  })

  it('deleted while its page is open: that says so and leads back, and with "Undo" it is all there again', async () => {
    await open({ tickets: [jira(1, { inFolder: 'own-1' })], own: [BUGS] })
    mouse(toPage('Bugs'))
    fireEvent.contextMenu(heading('own-1'))
    await act(async () => void fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /^Delete folder/ })))
    expect(document.querySelector('.folder-page')!.textContent).toContain('This folder is not there any more')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Undo/ })))
    await flush()
    expect(rows()).toEqual(['SHOP-1'])
    act(() => ui().setOwnFolders([]))
    mouse(within(document.querySelector<HTMLElement>('.folder-page')!).getByRole('button', { name: 'Back to the tickets' }))
    expect(noPage()).toBe(true)
  })
})

describe('below 900 px', () => {
  it('there is no way to a page, as there are no folders; one that is open stays, without columns', async () => {
    await open({ tickets: [started(1), started(2)] })
    mouse(toPage())
    window.matchMedia = ((media: string) => ({ matches: /max-width/.test(media), media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
    cleanup()
    await act(async () => void render(<App />))
    await flush()
    expect(document.querySelector('.layout')!.classList).toContain('is-phone')
    expect(document.querySelector('.folder-to-page')).toBeNull()
    expect(rows()).toEqual(['SHOP-2', 'SHOP-1'])
    expect(within(page()).queryByRole('button', { name: 'Open beside each other' })).toBeNull()
    press('Escape')
    expect(noPage()).toBe(true)
  })
})
