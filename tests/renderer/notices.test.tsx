// Notices over the whole window: which ticket they are about, and what main says about files it could not read. Then what glows and
// what keeps a dot when a ticket needs the person.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import type { AlertKind, Notice } from '@shared/alerts'
import type { TdEvent } from '@shared/events'
import type { StartProblem, TdApi, WatcherStatus } from '@shared/ipc'
import { defaultAppearance, defaultSettings, type Appearance } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { getApi, setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { coversPage, GLOW_MS, HIGHLIGHT_MS, listenForNotices, noticeStore, receive } from '../../src/renderer/src/notices/noticeStore'
import { TOUR_VERSION } from '../../src/renderer/src/onboarding/tourSteps'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { queueEvent, selectStatus, useUi } from '../../src/renderer/src/store'
import { applyJiraToStore } from '../../src/main/jira/applySync'
import { asks, mine, MINUTE, SENT, slackLink, slackTicket, tsAt, withThreads } from '../shared/slackTickets'

// xterm needs a real canvas; nothing here looks inside the terminal.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    options: Record<string, unknown> = {}
    attachCustomWheelEventHandler(): void {}
    buffer = { active: { type: 'normal' } }
    hasSelection(): boolean {
      return false
    }
    loadAddon(): void {}
    open(): void {}
    write(): void {}
    onData(): void {}
    onKey(): void {}
    focus(): void {}
    blur(): void {}
    dispose(): void {}
  }
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit(): void {} } }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: `Title ${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })

const LOST = 'tickets/B/ticket.json could not be read (EACCES), so nothing was changed in it. Its ticket is not shown.'
const LOST_TOO = 'tickets/C/ticket.json is damaged or from a newer version of the app, so nothing was changed in it. Its ticket is not shown.'
const SET_ASIDE = 'settings.json was not valid JSON, so it was set aside as settings.json.bak-1 and the defaults are used, with the watcher left off.'
const REPAIRED = 'idleThresholdMin in settings.json was not valid, so the default is used.'

/** Main as the window sees it: the preview API, with its tickets, its notices and what it sends in the test's hands. */
async function openApp(o: { tickets: Ticket[]; notices?: string[]; events?: Record<string, TdEvent[]>; running?: string[]; layout?: Appearance['layout'] }) {
  const preview = createPreviewApi({ inboxDelayMs: 0 })
  const main = { tickets: o.tickets, notices: o.notices ?? [] }
  const on = {
    notice: new Set<(id: string, m: string) => void>(),
    notices: new Set<(batch: Notice[], inFront: boolean) => void>(),
    ticket: new Set<(t: Ticket) => void>(),
    select: new Set<(id: string, opts?: { terminal?: boolean }) => void>(),
    event: new Set<(id: string, e: TdEvent) => void>(),
    failed: new Set<(id: string, p: StartProblem) => void>(),
    watcher: new Set<(s: WatcherStatus) => void>()
  }
  const sub =
    <T,>(set: Set<T>) =>
    (cb: T): (() => void) => {
      set.add(cb)
      return () => void set.delete(cb)
    }
  const list = vi.fn(async () => main.tickets)
  const read = vi.fn(async (id: string) => o.events?.[id] ?? [])
  setApi({
    ...preview,
    tickets: { ...preview.tickets, list, onStartFailed: sub(on.failed), onChanged: sub(on.ticket) },
    events: { ...preview.events, read, onEvent: sub(on.event) },
    terminal: { ...preview.terminal, running: async () => o.running ?? ['A', 'B'] },
    settings: {
      ...preview.settings,
      read: async () => ({ ...defaultSettings, repos: [{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: TOUR_VERSION }, appearance: { ...defaultAppearance, layout: o.layout ?? 'dashboard-first' } }),
      notices: async () => main.notices
    },
    watcher: { ...preview.watcher, status: async () => ({ state: 'idle' }), onStatus: sub(on.watcher) },
    system: { ...preview.system, onNotice: sub(on.notice), onNotices: sub(on.notices), onSelectTicket: sub(on.select) }
  } as TdApi)
  await act(async () => void render(<App />))
  return {
    list,
    read,
    /** What main has from now on. */
    has: (next: Partial<typeof main>): void => void Object.assign(main, next),
    notice: (id: string, m: string) => act(async () => on.notice.forEach((cb) => cb(id, m))),
    /** Main tells of these. */
    tells: (batch: Notice[], inFront = true): void => act(() => on.notices.forEach((cb) => cb(batch, inFront))),
    /** A click on a banner chooses this ticket. */
    chooses: (id: string, terminal = false): void => act(() => on.select.forEach((cb) => cb(id, { terminal }))),
    /** Main has written these tickets, one after the other. */
    changes: (...tickets: Ticket[]): void => act(() => tickets.forEach((t) => on.ticket.forEach((cb) => cb(t)))),
    /** A session's event, and right after it the notice it led to, as main sends them. */
    happens: (id: string, e: TdEvent, n: Notice): void =>
      act(() => {
        on.event.forEach((cb) => cb(id, e))
        on.notices.forEach((cb) => cb([n], true))
      }),
    startFailed: (id: string, p: StartProblem) => act(async () => on.failed.forEach((cb) => cb(id, p))),
    watcher: (s: WatcherStatus) => act(async () => on.watcher.forEach((cb) => cb(s))),
    focus: () => act(async () => void window.dispatchEvent(new Event('focus')))
  }
}

const toast = (): HTMLElement | null => document.querySelector('.toast')
const said = (): string | undefined => toast()?.querySelector('span')?.textContent ?? undefined
const press = (name: string): Promise<void> => act(async () => void fireEvent.click(within(toast() as HTMLElement).getByRole('button', { name })))

beforeEach(() => {
  sessionStorage.clear()
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
  Reflect.deleteProperty(window, 'matchMedia')
})

describe('a notice from main', () => {
  it('about a ticket starts with its key; one about the app is as it is', async () => {
    const main = await openApp({ tickets: [ticket('id-1', { key: 'ABC-1' }), ticket('id-2', { key: 'ABC-2' })] })
    await main.notice('id-1', "Couldn't prefill the ticket")
    expect(said()).toBe("ABC-1: Couldn't prefill the ticket")
    await main.notice('', 'Claude Code updated from 2.1.352 to 2.1.353.')
    await press('Dismiss')
    expect(said()).toBe('Claude Code updated from 2.1.352 to 2.1.353.')
  })
})

describe('a file that could not be read', () => {
  it('is said at launch, announced, with a way to Settings', async () => {
    await openApp({ tickets: [ticket('A')], notices: [REPAIRED, LOST] })
    expect(said()).toBe(LOST)
    expect(toast()?.querySelector('span')?.getAttribute('role')).toBe('alert')
    await press('Open Settings')
    expect(useUi.getState().view).toBe('settings')
    expect(toast()).toBeNull()
    // The keyboard is where the reason is, among the other notices.
    const notes = await screen.findByRole('group', { name: 'Notices about your files' })
    expect(within(notes).getAllByRole('status').map((n) => n.textContent)).toEqual([REPAIRED, LOST])
    await act(async () => new Promise((r) => setTimeout(r, 0)))
    expect(document.activeElement).toBe(notes)
  })

  it('is said once per sentence, however often the window gets the focus', async () => {
    const main = await openApp({ tickets: [ticket('A')], notices: [LOST] })
    await press('Dismiss')
    expect(toast()).toBeNull()
    await main.focus()
    expect(toast()).toBeNull()
    main.has({ notices: [LOST, LOST_TOO] })
    await main.focus()
    expect(said()).toBe(LOST_TOO)
    await press('Dismiss')
    main.has({ notices: [] })
    await main.focus()
    main.has({ notices: [LOST] })
    await main.focus()
    expect(toast()).toBeNull()
  })

  it('and not again after the window reloads (⌘R)', async () => {
    const reload = async (notices: string[]) => {
      cleanup()
      useUi.setState(useUi.getInitialState(), true)
      return openApp({ tickets: [ticket('A')], notices })
    }
    await openApp({ tickets: [ticket('A')], notices: [LOST, LOST_TOO] })
    await press('Dismiss')
    // The one that was not answered yet is still there.
    await reload([LOST, LOST_TOO])
    expect(said()).toBe(LOST_TOO)
    await press('Open Settings')
    await reload([LOST, LOST_TOO])
    expect(toast()).toBeNull()
  })

  it('works without that memory: with storage blocked, or with something else in it', async () => {
    const get = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    try {
      await openApp({ tickets: [ticket('A')], notices: [LOST] })
      await press('Dismiss')
      expect(toast()).toBeNull()
      cleanup()
      for (const odd of ['{oops', '7', '{"a":1}', '[1,null]']) {
        get.mockImplementation(() => odd)
        useUi.setState(useUi.getInitialState(), true)
        await openApp({ tickets: [ticket('A')], notices: [LOST] })
        expect(said()).toBe(LOST)
        cleanup()
      }
    } finally {
      get.mockRestore()
      set.mockRestore()
    }
  })

  it('does not say that a ticket is not shown while its row is there: that one may be out of date', async () => {
    const main = await openApp({ tickets: [ticket('A'), ticket('B')] })
    main.has({ tickets: [ticket('A')], notices: [LOST, LOST_TOO] })
    await main.focus()
    const stale = 'tickets/B/ticket.json could not be read (EACCES), so nothing was changed in it. It may be out of date.'
    expect(said()).toBe(stale)
    await press('Open Settings')
    const notes = await screen.findByRole('group', { name: 'Notices about your files' })
    // There is no C in the window.
    expect(within(notes).getAllByRole('status').map((n) => n.textContent)).toEqual([stale, LOST_TOO])
    // Still the same notice: it was shown, and its ticket is still asked for.
    await main.focus()
    expect(toast()).toBeNull()
    expect(main.list.mock.calls.length).toBeGreaterThan(2)
  })

  it('one after the other; Open Settings shows them all, so none is left', async () => {
    const main = await openApp({ tickets: [ticket('A')], notices: [LOST, LOST_TOO, SET_ASIDE] })
    expect(said()).toBe(LOST)
    await press('Dismiss')
    expect(said()).toBe(LOST_TOO)
    await press('Open Settings')
    expect(toast()).toBeNull()
    await main.focus()
    expect(toast()).toBeNull()
  })

  it('a value that was only repaired waits in Settings', async () => {
    const main = await openApp({ tickets: [ticket('A')], notices: [REPAIRED] })
    await main.focus()
    expect(toast()).toBeNull()
  })

  it('never covers another notice, and is not lost under one', async () => {
    const main = await openApp({ tickets: [ticket('A'), ticket('B')] })
    await main.startFailed('A', { message: 'Setup command failed', options: { mode: 'new-branch' } })
    main.has({ notices: [LOST_TOO] })
    await main.focus()
    expect(said()).toBe("A couldn't start: Setup command failed")
    await press('Dismiss')
    expect(said()).toBe(LOST_TOO)
    await main.startFailed('B', { message: 'No answer', options: { mode: 'new-branch' } })
    expect(said()).toBe("B couldn't start: No answer")
    await press('Dismiss')
    expect(said()).toBe(LOST_TOO)
  })

  it('is the reason when the watcher stops itself, which its panel does not give', async () => {
    const main = await openApp({ tickets: [ticket('A')] })
    await main.watcher({ state: 'checking' })
    expect(toast()).toBeNull()
    main.has({ notices: [SET_ASIDE] })
    await main.watcher({ state: 'off' })
    expect(said()).toBe(SET_ASIDE)
  })
})

describe('a ticket whose file could not be read for a moment', () => {
  const ask: TdEvent = { kind: 'permission-request', at: 1, sessionId: 's' }

  it('comes back when the window gets the focus, with its events, and the notice goes', async () => {
    const main = await openApp({ tickets: [ticket('A')], notices: [LOST], events: { B: [ask] } })
    expect(main.list).toHaveBeenCalledTimes(1)
    main.has({ tickets: [ticket('A'), ticket('B', { sessionId: 's' })], notices: [LOST] })
    // Main leaves the notice out once it has read the file for the list.
    main.list.mockImplementationOnce(async () => {
      main.has({ notices: [] })
      return [ticket('A'), ticket('B', { sessionId: 's' })]
    })
    await main.focus()
    expect(Object.keys(useUi.getState().tickets).sort()).toEqual(['A', 'B'])
    expect(selectStatus(useUi.getState(), 'B')).toBe('needs-you')
    expect(toast()).toBeNull()
    // The events of the others were read before.
    expect(main.read.mock.calls.map(([id]) => id)).toEqual(['A', 'B'])
  })

  it('is asked for only while there is such a notice', async () => {
    const main = await openApp({ tickets: [ticket('A')], notices: [SET_ASIDE, REPAIRED] })
    await main.focus()
    expect(main.list).toHaveBeenCalledTimes(1)
    main.has({ notices: [LOST] })
    await main.focus()
    expect(main.list).toHaveBeenCalledTimes(2)
  })
})

describe('tickets that were merged at launch', () => {
  const MERGED = 'Merged 1 duplicate Slack ticket into the one it belongs to. Nothing was deleted. B into A. The tickets folder from before is kept as tickets.bak-1.'

  it('are said once, without being asked, and are in no list, count or search', async () => {
    const app = await openApp({ tickets: [ticket('A'), ticket('B', { mergedInto: 'A' })], notices: [MERGED] })
    expect(said()).toBe('Merged 1 duplicate Slack ticket into the one it belongs to. Nothing was deleted.')
    await press('Dismiss')
    expect(toast()).toBeNull()
    await app.focus()
    expect(toast()).toBeNull()

    const list = screen.getByRole('complementary', { name: 'Tickets' })
    expect(within(list).getByText('Title A')).toBeTruthy()
    expect(within(list).queryByText('Title B')).toBeNull()
    expect([...list.querySelectorAll('.group-count')].map((e) => e.textContent)).toEqual(['1'])
    const search = screen.getByRole('combobox', { name: 'Search tickets' })
    fireEvent.focus(search)
    fireEvent.change(search, { target: { value: 'title' } })
    expect(screen.getAllByRole('option').filter((o) => o.querySelector('.search-key')).map((o) => o.textContent)).toEqual(['ATitle A'])
  })
})

const ROW = 50
const HEAD = 30

describe('what glows for a notice, and what keeps a dot', () => {
  const START = 1_800_000_000_000
  const prompt: TdEvent = { kind: 'prompt', at: 1, sessionId: 's', text: 'go', fromHelper: false }
  /** The call that a question was about is over: so it was answered. */
  const answer: TdEvent = { kind: 'tool-end', at: 1, sessionId: 's', toolUseId: 't', tool: 'Bash', ok: true }
  const question: TdEvent = { kind: 'permission-request', at: 2, sessionId: 's', tool: 'Bash' }
  const stop: TdEvent = { kind: 'turn-stop', at: 3, sessionId: 's', backgroundTasks: [] }
  const started = (id: string, over: Partial<Ticket> = {}): Ticket => ticket(id, { sessionId: 's', ...over })
  const waits = (id: string): Ticket => slackTicket([asks('Jane Doe', `ask ${id}`)], {}, { id, key: id, url: 'https://x.slack.com/archives/C0123ABCD' })
  const answered = (id: string): Ticket => slackTicket([asks('Ann Poe', `ask ${id}`), mine('done', SENT + MINUTE)], {}, { id, key: id })
  const of = (kind: AlertKind, ...ids: string[]): Notice[] => ids.map((ticketId) => ({ ticketId, kind }))
  const from = (name: string, ...ids: string[]): Notice[] => of('new', ...ids).map((n) => ({ ...n, from: name }))

  /** Where it is: a row's ticket, "# group" for a heading, or the part of the open ticket. */
  const placeOf = (el: Element): string => {
    const row = el.closest('[data-row-id]')?.getAttribute('data-row-id')
    const head = el.closest('[data-group-id]')?.getAttribute('data-group-id')
    if (row) return row
    if (head) return `# ${head}`
    if (el.closest('.side-title')) return 'Tickets'
    if (el.closest('.strip-news')) return 'strip'
    const parts = { 'term-frame': 'terminal', 't-chip': 'status', 'slack-area': 'conversation', 'group-toggle': 'thread', tab: 'tab', 'dash-source': 'link', 't-head-ring': 'header' }
    return Object.entries(parts).find(([name]) => el.classList.contains(name))?.[1] ?? el.className
  }
  const placesOf = (selector: string): string[] => [...document.querySelectorAll(selector)].map(placeOf)
  const glows = (): string[] => placesOf('.is-glowing')
  const dots = (): string[] => placesOf('.unread-dot')
  /** Of those that glow, the ones in the colour of a question. */
  const asking = (): string[] => placesOf('.is-glowing.is-needs-you')
  const redDots = (): string[] => placesOf('.unread-dot.is-needs-you')
  const said = (): string[] => [...(document.querySelector('.notice-voice')?.children ?? [])].map((el) => el.textContent ?? '')
  const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
  const focus = (): void => act(() => void window.dispatchEvent(new Event('focus')))
  const open = (id: string | null): void => act(() => useUi.getState().select(id))
  const media = (matches: (query: string) => boolean): void => {
    window.matchMedia = ((query: string) => ({ matches: matches(query), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  }
  let hasFocus = true

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    vi.setSystemTime(START)
    hasFocus = true
    vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus)
  })
  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('a row', () => {
    it('glows once and keeps its dot until I open the ticket', async () => {
      const main = await openApp({ tickets: [ticket('A'), ticket('B')] })
      main.tells(of('finished', 'A'))
      expect([glows(), dots()]).toEqual([['A'], ['A']])
      pass(GLOW_MS - 1)
      expect(glows()).toEqual(['A'])
      pass(1)
      expect([glows(), dots()]).toEqual([[], ['A']])
      pass(60 * MINUTE)
      open('B')
      expect(dots()).toEqual(['A'])
      open('A')
      expect(dots()).toEqual([])
    })

    it('the dot is spoken, and has the colour of what it is about, as the glow has', async () => {
      const main = await openApp({ tickets: [ticket('A'), ticket('B')] })
      main.tells([...of('needs-you', 'A'), ...of('new', 'B')])
      const row = (id: string): HTMLElement => document.querySelector(`[data-row-id="${id}"]`) as HTMLElement
      expect(within(row('A')).getByRole('img', { name: 'Unread' })).toBeTruthy()
      expect(row('A').querySelector('.ticket-main')?.contains(within(row('A')).getByRole('img', { name: 'Unread' }))).toBe(true)
      const needs = (id: string): boolean[] => [row(id), row(id).querySelector('.unread-dot') as Element].map((el) => el.classList.contains('is-needs-you'))
      expect([needs('A'), needs('B')]).toEqual([[true, true], [false, false]])
    })

    it('of a Jira ticket glows for a message in the thread that is attached to it', async () => {
      const main = await openApp({ tickets: [withThreads(ticket('A', { source: 'jira' }), [asks('Jane Doe', 'hi')]), ticket('B')] })
      main.tells(of('new', 'A'))
      expect([glows(), dots(), said()]).toEqual([['A'], ['A'], ['New message in A']])
    })

    it('glows again for another question while its dot is still there', async () => {
      const main = await openApp({ tickets: [ticket('A')] })
      main.tells(of('needs-you', 'A'))
      pass(10_000)
      expect([glows(), dots()]).toEqual([[], ['A']])
      main.tells(of('needs-you', 'A'))
      expect([glows(), dots()]).toEqual([['A'], ['A']])
    })

    it('is never started afresh nor cut off: a question that comes meanwhile glows after it, another finish does not', async () => {
      const main = await openApp({ tickets: [ticket('A')] })
      main.tells(of('finished', 'A'))
      pass(500)
      main.tells([{ ticketId: 'A', kind: 'finished', failed: true }])
      main.tells(of('needs-you', 'A'))
      expect([glows(), asking()]).toEqual([['A'], []])
      const takesTurns = (): boolean | undefined => document.querySelector('.is-glowing')?.classList.contains('is-again')
      const first = takesTurns()
      pass(GLOW_MS - 500 - 1)
      expect([glows(), asking(), takesTurns()]).toEqual([['A'], [], first])
      pass(1)
      expect([glows(), asking()]).toEqual([['A'], ['A']])
      // The class never went, and a browser starts an animation again only under another name.
      expect(takesTurns()).toBe(!first)
      pass(GLOW_MS - 1)
      expect(glows()).toEqual(['A'])
      pass(1)
      expect(glows()).toEqual([])
    })

    it('glows once more for an equal notice that comes when less than half of its glow is left, but not for each of them', async () => {
      const main = await openApp({ tickets: [ticket('A')] })
      main.tells(of('finished', 'A'))
      pass(GLOW_MS / 2)
      main.tells(of('new', 'A'))
      pass(GLOW_MS / 2)
      expect(glows()).toEqual([])
      main.tells(of('finished', 'A'))
      pass(GLOW_MS / 2 + 1)
      for (let n = 0; n < 3; n++) main.tells(of('new', 'A'))
      pass(GLOW_MS / 2 - 1)
      expect(glows()).toEqual(['A'])
      pass(GLOW_MS - 1)
      expect(glows()).toEqual(['A'])
      pass(1)
      expect(glows()).toEqual([])
    })

    it('does not glow a second time for a message that comes during the glow of a finish: they look the same', async () => {
      const main = await openApp({ tickets: [ticket('A')] })
      main.tells(of('finished', 'A'))
      pass(300)
      main.tells(of('new', 'A'))
      expect(said()).toEqual(['A: Claude finished', 'New message in A'])
      pass(GLOW_MS - 300)
      expect(glows()).toEqual([])
    })

    it('glows in the group the event behind the notice has put it in', async () => {
      const main = await openApp({ tickets: [started('A')], events: { A: [prompt] } })
      expect(screen.getByRole('region', { name: 'Working' }).querySelector('[data-row-id="A"]')).not.toBeNull()
      // Events wait for the next frame, and none has come.
      vi.stubGlobal('requestAnimationFrame', () => 0)
      main.happens('A', question, { ticketId: 'A', kind: 'needs-you' })
      expect(screen.getByRole('region', { name: 'Needs you' }).querySelector('.ticket-row.is-glowing')?.getAttribute('data-row-id')).toBe('A')
    })

    it('that changes group while it glows is another element, and its glow goes on from where it was', async () => {
      const main = await openApp({ tickets: [started('A')], events: { A: [prompt] } })
      const row = (): HTMLElement => document.querySelector('.ticket-row.is-glowing') as HTMLElement
      main.tells(of('finished', 'A'))
      const before = row()
      expect(before.style.getPropertyValue('--glow-delay')).toBe('0ms')
      pass(400)
      act(() => useUi.getState().setEvents('A', [prompt, stop]))
      expect(row()).not.toBe(before)
      expect(row().style.getPropertyValue('--glow-delay')).toBe('-400ms')
      // Drawn again, it does not jump.
      pass(300)
      act(() => useUi.getState().upsertTicket(started('A', { title: 'Another title' })))
      expect(row().style.getPropertyValue('--glow-delay')).toBe('-400ms')
      pass(GLOW_MS - 700)
      expect(glows()).toEqual([])
    })

    it('that another row passes goes on with its glow: put into the page anew, the browser would start it again', async () => {
      const at = (n: number): Partial<Ticket> => ({ sourceTime: { at: START - n * MINUTE, kind: 'created' } })
      const main = await openApp({ tickets: [started('A', at(1)), ticket('B', at(2)), ticket('C', at(3))], events: { A: [prompt] }, running: ['A'] })
      const row = (id: string): Element => document.querySelector(`[data-row-id="${id}"]`)!
      main.tells(of('finished', 'A', 'B'))
      pass(300)
      // A is another element from here on, which begins in the middle.
      act(() => useUi.getState().setRunning([]))
      expect((row('A') as HTMLElement).style.getPropertyValue('--glow-delay')).toBe('-300ms')
      const animation = (id: string, currentTime: number, delay: number) => ({ animationName: 'notice-glow', currentTime, effect: { target: row(id), getTiming: () => ({ delay }) } })
      const glide = { currentTime: 7, effect: { target: row('A'), getTiming: () => ({ delay: 0 }) } }
      pass(200)
      // C passes both. The browser has started A again; B's ring is only a frame behind.
      const [a, b] = [animation('A', 0, -300), animation('B', 490, 0)]
      const animations = vi.fn(() => [a, b, glide])
      Object.defineProperty(Element.prototype, 'getAnimations', { configurable: true, value: animations })
      try {
        act(() => useUi.getState().upsertTicket(ticket('C', at(0))))
        expect([...document.querySelectorAll('[data-row-id]')].map((el) => el.getAttribute('data-row-id'))).toEqual(['C', 'A', 'B'])
        expect([a.currentTime, b.currentTime, glide.currentTime]).toEqual([200, 490, 7])
        // Without a glow nothing is asked for.
        pass(6000)
        animations.mockClear()
        act(() => useUi.getState().upsertTicket(ticket('B', at(-1))))
        expect(animations).not.toHaveBeenCalled()
      } finally {
        Reflect.deleteProperty(Element.prototype, 'getAnimations')
      }
    })

    it('for a ticket the window does not have, nothing breaks', async () => {
      const main = await openApp({ tickets: [ticket('A')] })
      main.tells(of('new', 'gone'))
      main.tells(of('new', 'x1', 'x2', 'x3', 'x4'))
      expect([glows(), dots()]).toEqual([[], []])
    })
  })

  describe('a question of Claude never drowns', () => {
    const asksNow = (id: string): Ticket => started(id)
    const working = (...list: string[]): Record<string, TdEvent[]> => Object.fromEntries(list.map((id) => [id, [prompt]]))
    const ids = ['A', 'B', 'C', 'D', 'E', 'F']

    it('not in a crowd of finishes: it glows and is said by itself, at any time of it', async () => {
      const main = await openApp({ tickets: ids.map(asksNow), events: working(...ids), running: ids })
      main.tells(of('finished', 'A', 'B', 'C', 'D'))
      pass(2000)
      main.happens('A', question, { ticketId: 'A', kind: 'needs-you' })
      expect([asking(), said()]).toEqual([['A'], ['4 tickets need attention', 'A needs you']])
      pass(2500)
      main.happens('E', question, { ticketId: 'E', kind: 'needs-you' })
      expect([asking(), said().at(-1)]).toEqual([['E'], 'E needs you'])
      expect(redDots().sort()).toEqual(['A', 'E'])
    })

    it('nor in one of messages, which lasts longer', async () => {
      const main = await openApp({ tickets: [...ids.slice(1).map(waits), asksNow('A')], events: working('A'), running: ['A'] })
      main.tells(of('new', 'B', 'C', 'D', 'E'))
      pass(30_000)
      main.happens('A', question, { ticketId: 'A', kind: 'needs-you' })
      expect([asking(), said()]).toEqual([['A'], ['A needs you']])
    })

    it('more than three within 5 s are a crowd of their own', async () => {
      const main = await openApp({ tickets: ids.map(asksNow), events: working(...ids), running: ids })
      for (const id of ids.slice(0, 5)) main.happens(id, question, { ticketId: id, kind: 'needs-you' })
      expect(asking()).toEqual(['# needsYou', 'A', 'B', 'C'])
      pass(1000)
      expect(said()).toEqual(['A needs you', 'B needs you', 'C needs you', '5 tickets need you'])
      pass(6000)
      main.happens('F', question, { ticketId: 'F', kind: 'needs-you' })
      expect(asking()).toEqual(['F'])
    })

    it('a Slack message on the same ticket does not take its place while it is open', async () => {
      const slack = slackTicket([asks('Jane Doe', 'hi')], {}, { id: 'A', key: 'A', sessionId: 's' })
      const main = await openApp({ tickets: [slack], events: { A: [prompt] }, running: ['A'] })
      main.happens('A', question, { ticketId: 'A', kind: 'needs-you' })
      pass(3000)
      main.tells(from('Jane Doe', 'A'))
      // The message glows in its own colour; the dot is still the question's.
      expect([glows(), asking(), redDots()]).toEqual([['A'], [], ['A']])
      expect(said()).toEqual(['A needs you', 'New message from Jane Doe'])
      // Answered elsewhere: then the message is the news.
      act(() => useUi.getState().setEvents('A', [prompt, question, { ...answer, at: 9 }]))
      main.tells(of('new', 'A'))
      expect([dots(), redDots()]).toEqual([['A'], []])
    })

    it('of what came while I was away the latest of each thread is told, one after the other, and a question before them', async () => {
      const t = withThreads(started('A', { source: 'jira' }), [asks('Ann Poe', 'one')], [asks('Jane Doe', 'two', SENT + MINUTE)])
      const threads = t.linked!.map((ref) => ({ channelId: ref.channelId!, threadTs: ref.threadTs }))
      const main = await openApp({ tickets: [t], events: { A: [prompt, question] }, running: ['A'] })
      open('A')
      hasFocus = false
      const inThread = (n: number, from: string): Notice => ({ ticketId: 'A', kind: 'new', from, thread: threads[n]! })
      main.tells([inThread(0, 'Eva Orr')], false)
      main.tells([inThread(1, 'Jane Doe')], false)
      main.tells([inThread(0, 'Ann Poe')], false)
      main.tells(of('needs-you', 'A'), false)
      focus()
      expect(said()).toEqual(['A needs you', 'New message from Jane Doe', 'New message from Ann Poe'])
      const about = (): unknown => noticeStore.getState().about['A']
      expect([glows(), about()]).toEqual([['terminal'], { kind: 'needs-you', thread: undefined }])
      pass(GLOW_MS)
      expect(about()).toEqual({ kind: 'new', thread: threads[1] })
      pass(GLOW_MS)
      expect(about()).toEqual({ kind: 'new', thread: threads[0] })
      pass(GLOW_MS)
      expect(glows()).toEqual([])
    })

    it('and the end of a turn is told beside a message that came after it', async () => {
      const main = await openApp({ tickets: [ticket('A')] })
      hasFocus = false
      main.tells(of('finished', 'A'), false)
      main.tells(from('Jane Doe', 'A'), false)
      focus()
      expect([glows(), said()]).toEqual([['A'], ['A: Claude finished', 'New message from Jane Doe']])
    })

    it('nor while nobody looks: on coming back the question glows and is said, and the message after it', async () => {
      const slack = slackTicket([asks('Jane Doe', 'hi')], {}, { id: 'A', key: 'A', sessionId: 's' })
      const main = await openApp({ tickets: [slack], events: { A: [prompt, question] }, running: ['A'] })
      hasFocus = false
      main.tells(of('needs-you', 'A'), false)
      pass(MINUTE)
      main.tells(from('Ann Poe', 'A'), false)
      main.tells(from('Jane Doe', 'A'), false)
      expect(redDots()).toEqual(['A'])
      focus()
      expect([glows(), asking()]).toEqual([['A'], ['A']])
      expect(said()).toEqual(['A needs you', 'New message from Jane Doe'])
      pass(GLOW_MS)
      expect([glows(), asking(), redDots()]).toEqual([['A'], [], ['A']])
      pass(GLOW_MS)
      expect(glows()).toEqual([])
    })

    it('one that is over when I come back neither glows nor is said; what came after it does and is', async () => {
      const answered_: TdEvent = { ...answer, at: 9 }
      const slack = slackTicket([asks('Jane Doe', 'hi')], {}, { id: 'B', key: 'B', sessionId: 's' })
      const main = await openApp({ tickets: [asksNow('A'), slack, asksNow('C')], events: { A: [prompt, question], B: [prompt, question], C: [prompt, question] }, running: ['A', 'B', 'C'] })
      hasFocus = false
      main.tells(of('needs-you', 'A', 'B', 'C'), false)
      main.tells(from('Jane Doe', 'B'), false)
      act(() => {
        useUi.getState().setEvents('A', [prompt, question, answered_])
        useUi.getState().setEvents('B', [prompt, question, answered_])
      })
      focus()
      expect(glows().sort()).toEqual(['B', 'C'])
      expect(asking()).toEqual(['C'])
      expect(said()).toEqual(['New message from Jane Doe', 'C needs you'])
      // I have not looked at any of them yet.
      expect([dots().sort(), redDots()]).toEqual([['A', 'B', 'C'], ['C']])
      pass(6000)
      focus()
      expect(glows()).toEqual([])
    })

    it('also when its answer still waits for a frame, which a hidden window does not draw', async () => {
      const main = await openApp({ tickets: [asksNow('A'), asksNow('B')], events: { A: [prompt, question], B: [prompt, question] }, running: ['A', 'B'] })
      hasFocus = false
      main.tells(of('needs-you', 'A', 'B'), false)
      let draw: FrameRequestCallback = () => undefined
      vi.spyOn(window, 'requestAnimationFrame').mockImplementationOnce((frame) => {
        draw = frame
        return 0
      })
      act(() => queueEvent('A', { ...answer, at: 9 }))
      expect(selectStatus(useUi.getState(), 'A')).toBe('needs-you')
      focus()
      expect([glows(), said()]).toEqual([['B'], ['B needs you']])
      // The frame comes at last, so that the next event asks for one of its own.
      act(() => draw(0))
    })

    it('and the open ticket has no dot any more then, as I am looking at it', async () => {
      const main = await openApp({ tickets: [asksNow('A')], events: { A: [prompt, question] }, running: ['A'] })
      open('A')
      hasFocus = false
      main.tells(of('needs-you', 'A'), false)
      expect(dots()).toEqual(['A'])
      act(() => useUi.getState().setEvents('A', [prompt, question, { ...answer, at: 9 }]))
      focus()
      expect([glows(), dots(), said()]).toEqual([[], [], []])
    })

    it('its dot turns into the plain one when the question is over, however it ended, and stays until I open the ticket', async () => {
      const main = await openApp({ tickets: ['A', 'B', 'C'].map(asksNow), events: { A: [prompt, question], B: [prompt, question], C: [prompt, question] }, running: ['A', 'B', 'C'] })
      main.tells(of('needs-you', 'A', 'B', 'C'))
      pass(6000)
      expect(redDots()).toEqual(['A', 'B', 'C'])
      // Answered, or its session is gone.
      act(() => useUi.getState().appendEvents([['A', { ...answer, at: 9 }]]))
      expect([redDots().sort(), dots().sort()]).toEqual([['B', 'C'], ['A', 'B', 'C']])
      act(() => useUi.getState().setRunning(['A', 'C']))
      expect([redDots(), dots().sort()]).toEqual([['C'], ['A', 'B', 'C']])
      // Another event of a question that is still open changes nothing, and the next question has its colour again.
      act(() => useUi.getState().appendEvents([['C', { ...question, at: 10 }], ['A', { ...question, at: 11 }]]))
      main.tells(of('needs-you', 'A'))
      expect(redDots().sort()).toEqual(['A', 'C'])
      open('A')
      expect(dots().sort()).toEqual(['B', 'C'])
    })

    it('and so does the dot that stands for it at the top, although no row moves', async () => {
      const main = await openApp({ tickets: [asksNow('A'), waits('S')], events: { A: [prompt, question] }, running: ['A'] })
      fireEvent.click(screen.getByRole('button', { name: 'Slack' }))
      main.tells(of('needs-you', 'A'))
      expect(redDots()).toEqual(['Tickets'])
      act(() => useUi.getState().appendEvents([['A', { ...answer, at: 9 }]]))
      expect([redDots(), dots()]).toEqual([[], ['Tickets']])
    })

    it('those that are over do not count for a crowd either', async () => {
      const main = await openApp({ tickets: ids.map(asksNow), events: Object.fromEntries(ids.map((id) => [id, [prompt, question]])), running: ids })
      hasFocus = false
      main.tells(of('needs-you', ...ids.slice(0, 5)), false)
      act(() => ids.slice(0, 2).forEach((id) => useUi.getState().setEvents(id, [prompt, question, { ...answer, at: 9 }])))
      focus()
      expect(asking()).toEqual(['C', 'D', 'E'])
      expect(said()).toEqual(['C needs you', 'D needs you', 'E needs you'])
    })

    it('an error behind a question of a helper that is still open is told beside it', async () => {
      const main = await openApp({ tickets: [asksNow('A')], events: { A: [prompt, question] }, running: ['A'] })
      hasFocus = false
      main.tells(of('needs-you', 'A'), false)
      main.tells([{ ticketId: 'A', kind: 'finished', failed: true }], false)
      focus()
      expect([asking(), redDots(), said()]).toEqual([['A'], ['A'], ['A needs you', 'A: Claude stopped on an error']])
    })

    it('a heading that glows for a message glows for the question after it', async () => {
      const main = await openApp({ tickets: [answered('A'), answered('B')] })
      main.tells(of('new', 'A'))
      pass(300)
      main.tells(of('needs-you', 'B'))
      expect([glows(), asking(), redDots()]).toEqual([['# mentions'], [], ['# mentions']])
      pass(GLOW_MS - 300)
      expect(asking()).toEqual(['# mentions'])
      pass(GLOW_MS)
      expect(glows()).toEqual([])
    })
  })

  describe('the open ticket', () => {
    it.each<[AlertKind, string]>([
      ['needs-you', 'terminal'],
      ['finished', 'status'],
      ['new', 'conversation']
    ])('%s: its %s glows, with no dot and not its row', async (kind, part) => {
      const main = await openApp({ tickets: [waits('A'), ticket('B')] })
      open('A')
      main.tells(of(kind, 'A'))
      expect([glows(), dots()]).toEqual([[part], []])
      pass(GLOW_MS)
      expect([glows(), dots()]).toEqual([[], []])
    })

    describe('a new message glows where its conversation is', () => {
      const thread = (over: Partial<Ticket> = {}): Ticket => ({ ...waits('A'), ...over })
      const tab = (name: RegExp): void => void fireEvent.click(screen.getByRole('tab', { name }))

      it('before the start in the main area; behind another tab, on the tab that leads to it', async () => {
        const main = await openApp({ tickets: [thread()] })
        open('A')
        main.tells(of('new', 'A'))
        expect(glows()).toEqual(['conversation'])
        expect(document.querySelector('.tab-panel > .slack-area.is-glowing')).not.toBeNull()
        for (const name of [/Graph/, /Why/]) {
          pass(6000)
          tab(name)
          main.tells(of('new', 'A'))
          expect(glows()).toEqual(['tab'])
          expect(document.querySelector('.tab.is-glowing')?.textContent).toContain('Conversation')
        }
        // Opened while the tab glows, the conversation goes on from there.
        pass(300)
        tab(/Conversation/)
        expect(glows()).toEqual(['conversation'])
        expect((document.querySelector('.slack-area') as HTMLElement).style.getPropertyValue('--glow-delay')).toBe('-300ms')
        pass(6000)
        // The other kinds have places of their own, whatever tab is open.
        tab(/Graph/)
        main.tells(of('finished', 'A'))
        expect(glows()).toEqual(['status'])
      })

      // Whatever a ticket has to show, there is a place that glows.
      const url = 'https://jira.example.com/browse/A'
      const issue: Partial<Ticket> = { source: 'jira', url, description: 'What to do' }
      it.each<[string, Ticket, string]>([
        ['a Jira ticket', ticket('A', issue), 'link'],
        ['with a thread attached', withThreads(ticket('A', issue), [asks('Jane Doe', 'hi')]), 'conversation'],
        ['that runs', ticket('A', { ...issue, sessionId: 's' }), 'link'],
        ['that runs, with a thread', withThreads(ticket('A', { ...issue, sessionId: 's' }), [asks('Jane Doe', 'hi')]), 'thread'],
        ['with a link only', ticket('A', { ...issue, description: undefined }), 'link'],
        ['with a text only', ticket('A', { ...issue, url: undefined }), 'header'],
        ['with a text only, that runs', ticket('A', { ...issue, url: undefined, sessionId: 's' }), 'link'],
        ['without either', ticket('A', { source: 'jira', description: '' }), 'header'],
        ['one by hand', ticket('A'), 'header'],
        ['one by hand with a thread', withThreads(ticket('A'), [asks('Jane Doe', 'hi')]), 'conversation'],
        ['a Slack ticket', waits('A'), 'conversation'],
        ['one in To do', { ...waits('A'), todo: { at: 5 } }, 'conversation'],
        ['a Jira ticket in To do', { ...ticket('A', issue), todo: { at: 5 } }, 'link'],
        ['one from Slack without a message', slackTicket([], { messages: undefined }, { id: 'A', url, description: undefined }), 'conversation'],
        ['one that runs', { ...waits('A'), sessionId: 's' }, 'thread'],
        ['one that runs, of which nothing was saved', slackTicket([], { messages: undefined }, { id: 'A', title: '', sessionId: 's', description: undefined }), 'thread']
      ])('%s has a place that glows: %#', async (_name, t, place) => {
        const main = await openApp({ tickets: [t] })
        open('A')
        main.tells(of('new', 'A'))
        expect([glows(), dots()]).toEqual([[place], []])
        pass(GLOW_MS)
        expect(glows()).toEqual([])
        expect(document.querySelector('.t-head-ring')).toBeNull()
      })

      it('once it is started on the folded thread in the header, or on the open one', async () => {
        const main = await openApp({ tickets: [thread({ sessionId: 's' })], events: { A: [prompt] } })
        open('A')
        main.tells(of('new', 'A'))
        expect(glows()).toEqual(['thread'])
        expect(document.querySelector('.is-glowing')?.textContent).toBe('Slack thread (1)')
        pass(6000)
        main.tells(of('new', 'A'))
        pass(200)
        fireEvent.click(screen.getByRole('button', { name: 'Slack thread (1)' }))
        // It goes on where it was.
        expect(glows()).toEqual(['conversation'])
        expect((document.querySelector('.slack-area') as HTMLElement).style.getPropertyValue('--glow-delay')).toBe('-200ms')
        pass(6000)
        main.tells(of('new', 'A'))
        expect(glows()).toEqual(['conversation'])
        expect(document.querySelector('.t-head > .slack-area.is-glowing')).not.toBeNull()
      })
    })

    describe('while a dialog lies over it', () => {
      const dialog = (): HTMLElement | null => screen.queryByRole('dialog')
      const openDialog = (): void => {
        fireEvent.click(screen.getAllByRole('button', { name: 'New ticket' })[0]!)
        expect(dialog()).not.toBeNull()
      }
      const closeDialog = (): void => {
        fireEvent.keyDown(document, { key: 'Escape' })
        expect(dialog()).toBeNull()
      }

      it('a message waits, with a dot, and glows and is said once the dialog is gone', async () => {
        const main = await openApp({ tickets: [waits('A'), ticket('B')] })
        open('A')
        openDialog()
        main.tells(from('Jane Doe', 'A'))
        expect([glows(), dots(), said()]).toEqual([[], ['A'], []])
        pass(6000)
        // Another ticket is told as ever, and it lets nothing else through.
        main.tells(of('finished', 'B'))
        expect([glows(), dots().sort(), said()]).toEqual([['B'], ['A', 'B'], ['B: Claude finished']])
        pass(6000)
        focus()
        expect(glows()).toEqual([])
        closeDialog()
        expect([glows(), dots(), said()]).toEqual([['conversation'], ['B'], ['New message from Jane Doe']])
        pass(GLOW_MS)
        expect(glows()).toEqual([])
      })

      it('when I am away as the dialog goes, it waits for me', async () => {
        const main = await openApp({ tickets: [waits('A')] })
        open('A')
        openDialog()
        main.tells(from('Jane Doe', 'A'))
        hasFocus = false
        closeDialog()
        expect([glows(), dots()]).toEqual([[], ['A']])
        focus()
        expect([glows(), dots()]).toEqual([['conversation'], []])
      })

      it.each(['the dialog goes', 'I come back'])('a question that is over by then leaves no dot on it, once %s', async (how) => {
        const main = await openApp({ tickets: [started('A'), ticket('B')], events: { A: [prompt, question] }, running: ['A'] })
        open('A')
        if (how === 'the dialog goes') openDialog()
        else hasFocus = false
        main.tells(of('needs-you', 'A'), hasFocus)
        act(() => useUi.getState().appendEvents([['A', { ...answer, at: 9 }]]))
        // Something else comes meanwhile, and what is over does not wait any more.
        main.tells(of('finished', 'B'), hasFocus)
        expect(dots().sort()).toEqual(['A', 'B'])
        if (how === 'the dialog goes') closeDialog()
        else focus()
        expect(dots()).toEqual(['B'])
        expect(said()).not.toContain('A needs you')
      })

      it('nothing is shown any more once the window has stopped listening', () => {
        useUi.getState().setTickets([waits('A')])
        open('A')
        const stop = listenForNotices({ system: { onNotices: () => () => undefined } } as unknown as TdApi)
        const gone = coversPage()
        receive(from('Jane Doe', 'A'), { visible: true, selectedId: 'A', now: Date.now() })
        stop()
        gone()
        expect([noticeStore.getState().glowing, Object.keys(noticeStore.getState().held)]).toEqual([{}, ['A']])
      })

      it('without news nothing happens when it goes', async () => {
        await openApp({ tickets: [waits('A')] })
        open('A')
        openDialog()
        closeDialog()
        expect([glows(), dots(), said()]).toEqual([[], [], []])
      })
    })

    it('is told of a question also with its terminal folded, and on a phone', async () => {
      const main = await openApp({ tickets: [started('A')], events: { A: [prompt] } })
      open('A')
      act(() => useUi.getState().setTerminalCollapsed(true))
      main.tells(of('needs-you', 'A'))
      expect(document.querySelector('.drawer.is-collapsed > .term-frame.is-glowing')).not.toBeNull()
      cleanup()
      media((query) => query.includes('max-width: 899px'))
      const phone = await openApp({ tickets: [started('A')], events: { A: [prompt] } })
      open('A')
      phone.tells(of('needs-you', 'A'))
      expect(document.querySelector('.drawer > .drawer-header')).not.toBeNull()
      expect(document.querySelector('.drawer > .term-frame.is-glowing')).not.toBeNull()
    })

    it('two notices one right after the other glow one after the other, each at its part', async () => {
      const main = await openApp({ tickets: [waits('A')] })
      open('A')
      main.tells(of('finished', 'A'))
      pass(200)
      main.tells(of('new', 'A'))
      main.tells(of('needs-you', 'A'))
      expect(glows()).toEqual(['status'])
      pass(GLOW_MS - 200)
      expect(glows()).toEqual(['terminal'])
      pass(GLOW_MS)
      expect(glows()).toEqual(['conversation'])
      pass(GLOW_MS)
      expect(glows()).toEqual([])
    })

    it('below 900 px the terminal, open over the page, glows for what is behind it', async () => {
      media((query) => query.includes('max-width: 899px'))
      const main = await openApp({ tickets: [waits('A')] })
      open('A')
      main.tells(of('new', 'A'))
      expect(glows()).toEqual(['conversation'])
      pass(6000)
      act(() => useUi.getState().setPhoneTerminalOpen(true))
      main.tells(of('new', 'A'))
      expect(glows()).toEqual(['terminal'])
      pass(6000)
      main.tells(of('finished', 'A'))
      expect(glows()).toEqual(['terminal'])
    })

    it('in Flip the face that is seen glows: its hidden one could not be', async () => {
      const main = await openApp({ tickets: [waits('A')], layout: 'flip' })
      open('A')
      const glow = (kind: AlertKind): string[] => {
        main.tells(of(kind, 'A'))
        const at = glows()
        pass(6000)
        return at
      }
      expect([glow('needs-you'), glow('finished'), glow('new')]).toEqual([['status'], ['status'], ['conversation']])
      act(() => useUi.getState().setFlipView('terminal'))
      expect([glow('needs-you'), glow('finished'), glow('new')]).toEqual([['terminal'], ['terminal'], ['terminal']])
    })

    it('is not on screen behind Settings or Worktrees: its row glows and keeps the dot until I go back to it', async () => {
      const main = await openApp({ tickets: [ticket('A'), ticket('B')] })
      open('A')
      for (const view of ['settings', 'worktrees'] as const) {
        act(() => useUi.getState().setView(view))
        main.tells(of('needs-you', 'A'))
        expect([glows(), dots()]).toEqual([['A'], ['A']])
        pass(6000)
        expect(dots()).toEqual(['A'])
        act(() => useUi.getState().setView('dashboard'))
        expect([glows(), dots()]).toEqual([[], []])
      }
    })

    it('a click on another row, from Settings, opens that one: the ticket chosen before keeps its dot', async () => {
      const main = await openApp({ tickets: [ticket('A'), ticket('B')] })
      open('A')
      act(() => useUi.getState().setView('settings'))
      main.tells(of('finished', 'A'))
      fireEvent.click(document.querySelector('[data-row-id="B"] .ticket-main') as HTMLElement)
      expect(useUi.getState()).toMatchObject({ view: 'dashboard', selectedId: 'B' })
      expect(dots()).toEqual(['A'])
    })

    it('opened while its row glows, it glows on at the part that matters', async () => {
      const main = await openApp({ tickets: [started('A')], events: { A: [prompt] } })
      main.tells(of('needs-you', 'A'))
      pass(200)
      open('A')
      expect([glows(), dots()]).toEqual([['terminal'], []])
      expect((document.querySelector('.term-frame') as HTMLElement).style.getPropertyValue('--glow-delay')).toBe('-200ms')
      pass(GLOW_MS - 200)
      expect(glows()).toEqual([])
    })
  })

  describe('while nobody can see the window', () => {
    it('there is the dot at once, and the glow when it gets the focus, once', async () => {
      const main = await openApp({ tickets: [ticket('A')] })
      hasFocus = false
      main.tells(of('new', 'A'), false)
      pass(20 * MINUTE)
      expect([glows(), dots(), said()]).toEqual([[], ['A'], []])
      hasFocus = true
      focus()
      expect([glows(), dots(), said()]).toEqual([['A'], ['A'], ['New message in A']])
      pass(GLOW_MS)
      focus()
      expect([glows(), dots()]).toEqual([[], ['A']])
    })

    it('behind a locked screen the window keeps the focus: it waits until main says that it is in front', async () => {
      const main = await openApp({ tickets: [started('A')], events: { A: [prompt, question] } })
      main.tells(of('needs-you', 'A'), false)
      focus()
      expect([glows(), dots()]).toEqual([[], ['A']])
      main.tells([], true)
      expect(glows()).toEqual(['A'])
      pass(GLOW_MS)
      main.tells([], true)
      focus()
      expect(glows()).toEqual([])
    })

    it('and if main does not say so after the unlock, it glows when I come back to the window', async () => {
      const main = await openApp({ tickets: [started('A')], events: { A: [prompt, question] } })
      main.tells(of('needs-you', 'A'), false)
      act(() => void window.dispatchEvent(new Event('blur')))
      focus()
      expect(glows()).toEqual(['A'])
    })

    describe('what comes on screen is looked at after half a second there, and not by the time away', () => {
      const blur = (): void => {
        hasFocus = false
        act(() => void window.dispatchEvent(new Event('blur')))
      }
      const back = (): void => {
        hasFocus = true
        focus()
      }
      /** The open ticket A has news that nobody could see, beside B. */
      const away = async (): Promise<Awaited<ReturnType<typeof openApp>>> => {
        const main = await openApp({ tickets: [ticket('A'), ticket('B')] })
        open('A')
        hasFocus = false
        main.tells(of('finished', 'A'), false)
        expect(dots()).toEqual(['A'])
        return main
      }

      it('back for a moment, away again, and then a banner of another ticket', async () => {
        await away()
        back()
        expect(dots()).toEqual([])
        pass(100)
        blur()
        // Right then, as it may be seen beside another window.
        expect(dots()).toEqual(['A'])
        pass(2000)
        back()
        act(() => useUi.getState().select('B'))
        expect(dots()).toEqual(['A'])
      })

      it('many short visits are none', async () => {
        await away()
        for (let visit = 0; visit < 5; visit++) {
          back()
          pass(80)
          blur()
          pass(1000)
        }
        expect(dots()).toEqual(['A'])
      })

      it('a dialog that opens a moment after it, and another ticket chosen from there', async () => {
        await away()
        back()
        pass(100)
        let gone: (() => void) | undefined
        act(() => void (gone = coversPage()))
        onTestFinished(() => gone?.())
        expect(dots()).toEqual(['A'])
        pass(2000)
        act(() => useUi.getState().select('B'))
        act(() => {
          gone?.()
          gone = undefined
        })
        expect(dots()).toEqual(['A'])
      })

      it('the screen locked a moment after it: the window keeps the focus, and main tells', async () => {
        const main = await away()
        back()
        pass(100)
        main.tells([], false)
        expect(dots()).toEqual(['A'])
        pass(60 * MINUTE)
        focus()
        expect(dots()).toEqual(['A'])
        main.tells([], true)
        expect(dots()).toEqual([])
        act(() => useUi.getState().select('B'))
        expect(dots()).toEqual(['A'])
      })

      it('half a second there is enough, whatever comes then', async () => {
        const main = await away()
        back()
        pass(500)
        blur()
        back()
        main.tells([], false)
        main.tells([], true)
        act(() => coversPage()())
        act(() => useUi.getState().select('B'))
        expect(dots()).toEqual([])
      })

      it('it begins anew each time: 300 ms before a dialog and 300 ms after it are no half second', async () => {
        await away()
        back()
        pass(300)
        act(() => coversPage()())
        expect(dots()).toEqual([])
        pass(300)
        act(() => useUi.getState().select('B'))
        expect(dots()).toEqual(['A'])
      })

      it('a question that is over by then comes back as plain news', async () => {
        const main = await openApp({ tickets: [started('A'), ticket('B')], events: { A: [prompt, question] } })
        open('A')
        hasFocus = false
        main.tells(of('needs-you', 'A'), false)
        back()
        pass(100)
        act(() => useUi.getState().appendEvents([['A', { ...answer, at: question.at + 1 }]]))
        blur()
        expect(noticeStore.getState().unread).toEqual({ A: 'new' })
      })
    })

    it('what glows then is what is so then: the latest of each ticket, and the open ticket at its part', async () => {
      const main = await openApp({ tickets: [ticket('A'), ticket('B')] })
      open('B')
      hasFocus = false
      main.tells(of('needs-you', 'A'), false)
      pass(MINUTE)
      main.tells(of('finished', 'A'), false)
      main.tells(of('finished', 'B'), false)
      // It may be seen beside another window: nobody has looked at it yet.
      expect(dots().sort()).toEqual(['A', 'B'])
      focus()
      expect(glows().sort()).toEqual(['A', 'status'])
      expect(document.querySelector('.ticket-row.is-glowing')?.classList.contains('is-needs-you')).toBe(false)
      expect([dots(), said()]).toEqual([['A'], ['A: Claude finished', 'B: Claude finished']])
    })

    it('more than three tickets of a whole night are one moment: their heading glows once', async () => {
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D', 'E'].map(waits) })
      hasFocus = false
      for (const id of ['A', 'B', 'C', 'D', 'E']) {
        main.tells(of('new', id), false)
        pass(60 * MINUTE)
      }
      focus()
      expect(glows()).toEqual(['# waiting'])
      expect(dots().sort()).toEqual(['A', 'B', 'C', 'D', 'E'])
      pass(1000)
      expect(said()).toEqual(['5 tickets need attention'])
    })
  })

  describe('coming back by a click on a banner', () => {
    /** Both have a message; the one of B's banner is clicked while A is open. */
    const away = async (): Promise<Awaited<ReturnType<typeof openApp>>> => {
      const main = await openApp({ tickets: [waits('A'), waits('B')] })
      open('A')
      hasFocus = false
      main.tells([...from('Ann Poe', 'A'), ...from('Jane Doe', 'B')], false)
      return main
    }

    it('the choice comes first, then the focus: the one that was open keeps its dot, and glows in the list', async () => {
      const main = await away()
      main.chooses('B')
      expect(dots().sort()).toEqual(['A', 'B'])
      focus()
      expect([glows().sort(), dots()]).toEqual([['A', 'conversation'], ['A']])
      expect(said().sort()).toEqual(['New message from Ann Poe', 'New message from Jane Doe'])
      expect(useUi.getState().selectedId).toBe('B')
    })

    it('the focus comes a few milliseconds before the choice: it keeps it all the same', async () => {
      const main = await away()
      focus()
      expect([glows().sort(), dots()]).toEqual([['B', 'conversation'], ['B']])
      pass(8)
      main.chooses('B')
      expect([glows().sort(), dots()]).toEqual([['A', 'conversation'], ['A']])
      pass(GLOW_MS)
      expect([glows(), dots()]).toEqual([[], ['A']])
    })

    it.each([[499, ['A']], [500, []]])('after %i ms on screen it has%s been looked at', async (ms, left) => {
      const main = await away()
      focus()
      pass(ms)
      main.chooses('B')
      expect(dots()).toEqual(left)
    })

    it('opened again by hand it has been looked at, however soon', async () => {
      await away()
      focus()
      pass(10)
      open('B')
      expect(dots()).toEqual(['A'])
      pass(10)
      open('A')
      pass(10)
      open('B')
      expect(dots()).toEqual([])
    })

    it('what is told of it meanwhile, as I am away again, counts and not what was there before', async () => {
      const main = await openApp({ tickets: [started('A'), waits('B')], events: { A: [prompt, question] }, running: ['A'] })
      open('A')
      hasFocus = false
      main.tells(from('Ann Poe', 'A'), false)
      focus()
      hasFocus = false
      main.tells(of('needs-you', 'A'), false)
      main.chooses('B')
      expect(redDots()).toEqual(['A'])
    })

    it('Settings in front of it a moment later is the same as another ticket', async () => {
      await away()
      focus()
      pass(100)
      act(() => useUi.getState().setView('settings'))
      expect(dots()).toContain('A')
    })

    it("a question keeps its colour on the dot, unless it is over by then", async () => {
      const main = await openApp({ tickets: [started('A'), started('C'), waits('B')], events: { A: [prompt, question], C: [prompt, question] }, running: ['A', 'C'] })
      open('A')
      hasFocus = false
      main.tells(of('needs-you', 'A'), false)
      focus()
      pass(10)
      main.chooses('B')
      expect([dots(), redDots()]).toEqual([['A'], ['A']])
      open('C')
      main.tells(of('needs-you', 'C'))
      act(() => useUi.getState().appendEvents([['C', { ...answer, at: 9 }]]))
      pass(10)
      main.chooses('B')
      expect([dots().sort(), redDots()]).toEqual([['A', 'C'], ['A']])
    })

    it('for its terminal: the ticket is chosen, and its terminal is there', async () => {
      const main = await openApp({ tickets: [waits('A'), started('B')], events: { B: [prompt, question] }, running: ['B'] })
      open('A')
      act(() => useUi.getState().setTerminalCollapsed(true))
      hasFocus = false
      main.tells([...from('Ann Poe', 'A'), ...of('needs-you', 'B')], false)
      main.chooses('B', true)
      focus()
      expect([useUi.getState().selectedId, useUi.getState().terminalCollapsed]).toEqual(['B', false])
      expect([glows().sort(), dots()]).toEqual([['A', 'terminal'], ['A']])
    })
  })

  describe('more than three tickets within 5 s', () => {
    const ids = ['A', 'B', 'C', 'D', 'E', 'F']

    it('told together: no row glows, their heading does, once; every row has its dot', async () => {
      const main = await openApp({ tickets: ids.map((id) => ticket(id)) })
      main.tells(of('finished', 'A', 'B', 'C', 'D', 'E'))
      expect(glows()).toEqual(['# other'])
      expect(dots()).toEqual(['A', 'B', 'C', 'D', 'E'])
      pass(GLOW_MS)
      expect(glows()).toEqual([])
      // Still the same moment.
      pass(3000)
      main.tells(of('finished', 'F'))
      expect(glows()).toEqual([])
      expect(dots()).toHaveLength(6)
    })

    it('one by one: the first three glow to their end, no other row begins, and later one glows by itself again', async () => {
      const main = await openApp({ tickets: ids.map((id) => ticket(id)) })
      for (const id of ids.slice(0, 3)) main.tells(of('finished', id))
      expect(glows()).toEqual(['A', 'B', 'C'])
      pass(500)
      main.tells(of('finished', 'D'))
      expect(glows()).toEqual(['# other', 'A', 'B', 'C'])
      pass(GLOW_MS - 501)
      expect(glows()).toEqual(['# other', 'A', 'B', 'C'])
      pass(1)
      expect(glows()).toEqual(['# other'])
      pass(500)
      expect(glows()).toEqual([])
      pass(5000)
      main.tells(of('finished', 'E'))
      expect(glows()).toEqual(['E'])
      pass(6000)
      // And another crowd is another moment.
      main.tells(of('finished', 'A', 'B', 'C', 'D'))
      expect(glows()).toEqual(['# other'])
    })

    it('of Slack messages it is within 60 s: a check reports them one by one', async () => {
      const main = await openApp({ tickets: ids.map(waits) })
      for (const id of ids.slice(0, 3)) {
        main.tells(of('new', id))
        expect(glows()).toEqual([id])
        pass(19_000)
      }
      main.tells(of('new', 'D'))
      expect(glows()).toEqual(['# waiting'])
      pass(10_000)
      main.tells(of('new', 'E'))
      expect([glows(), dots()]).toEqual([[], ['A', 'B', 'C', 'D', 'E']])
      pass(60_000)
      main.tells(of('new', 'F'))
      expect(glows()).toEqual(['F'])
    })

    it('each kind is counted for itself: three finishes and three messages are no crowd', async () => {
      const main = await openApp({ tickets: ids.map((id) => ticket(id)) })
      main.tells([...of('finished', 'A', 'B', 'C'), ...of('new', 'D', 'E', 'F')])
      expect(glows()).toEqual(ids)
      main.tells(of('finished', 'D'))
      expect(glows()).toEqual(['# other', ...ids])
    })

    it('a second crowd that comes at once, as on coming back to the app, has a glow and a number of its own', async () => {
      const main = await openApp({ tickets: ids.map(waits) })
      main.tells(of('new', 'A', 'B', 'C', 'D'))
      // A hidden window's timers run late, or not at all while the Mac sleeps.
      vi.setSystemTime(START + 60 * MINUTE)
      hasFocus = false
      for (const id of ['C', 'D', 'E', 'F']) main.tells(of('new', id), false)
      focus()
      // A new glow, not the one of an hour ago that no timer has ended.
      expect(noticeStore.getState().groupGlow).toEqual({ waiting: START + 60 * MINUTE })
      pass(1000)
      expect(said().at(-1)).toBe('4 tickets need attention')
    })

    it('what waits for the end of a glow does not begin on a row once its kind is a crowd', async () => {
      const main = await openApp({ tickets: ids.map((id) => ticket(id)) })
      main.tells(of('needs-you', 'A'))
      main.tells(of('new', 'A', 'B', 'C'))
      pass(200)
      main.tells(of('new', 'D'))
      expect(glows()).toEqual(['# other', 'A', 'B', 'C'])
      pass(GLOW_MS)
      expect(glows()).toEqual([])
    })

    it('counts tickets, not notices', async () => {
      const main = await openApp({ tickets: ids.map(waits) })
      for (let n = 0; n < 5; n++) main.tells(of('new', 'A'))
      main.tells(of('new', 'B', 'C'))
      expect(glows()).toEqual(['A', 'B', 'C'])
    })

    it('each of their groups glows once, and so does the open ticket, at its part alone and without a dot', async () => {
      const main = await openApp({ tickets: [waits('A'), waits('B'), ticket('C'), ticket('D'), started('E', { url: 'https://example.atlassian.net/browse/E' })], events: { E: [prompt] }, running: ['E'] })
      open('E')
      main.tells(of('new', 'A', 'B', 'C', 'D', 'E'))
      // Nothing of a conversation is shown for one that is not from Slack: the line of its link.
      expect(glows().sort()).toEqual(['# other', '# waiting', 'link'])
      expect(dots()).toEqual(['A', 'B', 'C', 'D'])
    })

    it('a first sync of forty tickets is one glow', async () => {
      const many = Array.from({ length: 40 }, (_, n) => waits(`S-${n}`))
      const main = await openApp({ tickets: many })
      const seen = new Set<string>()
      /** Every line that ever came into the region, also one that says the same as another. */
      const spoken = new Set<Element>()
      let most = 0
      const look = (): void => {
        for (const g of glows()) seen.add(g)
        for (const line of document.querySelector('.notice-voice')?.children ?? []) spoken.add(line)
        most = Math.max(most, glows().length)
      }
      for (const { id } of many) {
        main.tells(from('Jane Doe', id))
        look()
        pass(300)
        look()
      }
      for (let s = 0; s < 70; s++) {
        pass(1000)
        look()
      }
      expect([...seen]).toEqual(['S-0', 'S-1', 'S-2', '# waiting'])
      expect(most).toBeLessThanOrEqual(4)
      expect(dots()).toHaveLength(40)
      // One by one until it is a crowd; then when it begins, and when it is over.
      const one = 'New message from Jane Doe'
      expect([...spoken].map((line) => line.textContent)).toEqual([one, one, one, '7 tickets need attention', '40 tickets need attention'])
    })
  })

  describe('a row that cannot be seen', () => {
    it('in a folded group: its heading glows and has the dot, until the group is opened', async () => {
      const main = await openApp({ tickets: [answered('A'), ticket('B')] })
      main.tells(of('new', 'A'))
      expect([glows(), dots()]).toEqual([['# mentions'], ['# mentions']])
      expect(screen.getByRole('button', { name: 'Other mentions 1 Unread' }).getAttribute('aria-expanded')).toBe('false')
      pass(GLOW_MS)
      expect([glows(), dots()]).toEqual([[], ['# mentions']])
      fireEvent.click(screen.getByRole('button', { name: /^Other mentions/ }))
      expect([glows(), dots()]).toEqual([[], ['A']])
      fireEvent.click(screen.getByRole('button', { name: /^Other mentions/ }))
      expect(dots()).toEqual(['# mentions'])
    })

    /** Rows and headings one under the other, in a list of 200 px that is scrolled by `scrolled`. */
    let scrolled = 0
    function rects(this: Element): DOMRect {
      if (this.classList.contains('ticket-groups')) return new DOMRect(0, 0, 232, 200)
      // As the browser reads it: with the transform that is on it.
      const moved = Number(/matrix\(1, 0, 0, 1, 0, (-?\d+)\)/.exec((this as HTMLElement).style.transform)?.[1] ?? 0)
      const items = [...document.querySelectorAll('[data-row-id], [data-group-id]')]
      const height = (el: Element): number => (el.hasAttribute('data-row-id') ? ROW : HEAD)
      const at = items.indexOf(this)
      return at < 0 ? new DOMRect() : new DOMRect(0, items.slice(0, at).reduce((sum, el) => sum + height(el), moved - scrolled), 232, height(this))
    }
    const scroll = (to: number): void => {
      scrolled = to
      act(() => void document.querySelector('.ticket-groups')?.dispatchEvent(new Event('scroll')))
    }

    it('scrolled out of the list: its heading, until the row is scrolled into sight', async () => {
      scrolled = 0
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rects)
      // The heading, and three rows and a bit of the fourth.
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ticket(id)) })
      main.tells(of('new', 'C'))
      expect([glows(), dots()]).toEqual([['C'], ['C']])
      pass(6000)
      main.tells(of('new', 'E'))
      // The dot stands on the row too, to be found there.
      expect([glows(), dots()]).toEqual([['# other'], ['# other', 'C', 'E']])
      pass(6000)
      scroll(60)
      expect(dots()).toEqual(['C', 'E'])
      // Past the heading as well.
      scroll(200)
      expect(dots()).toEqual(['Tickets', '# other', 'C', 'E'])
      open('C')
      open('E')
      expect(dots()).toEqual([])
    })

    it('in a hidden sidebar, beside the window, a row is where it is to be seen when somebody looks in', async () => {
      scrolled = 0
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const r = rects.call(this)
        return new DOMRect(r.x - 338, r.y, r.width, r.height)
      })
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ticket(id)) })
      main.tells(of('new', 'C'))
      expect([glows(), dots()]).toEqual([['C'], ['C']])
      // Below the end of the list it is still out of sight.
      main.tells(of('new', 'F'))
      expect(dots()).toEqual(['# other', 'C', 'F'])
    })

    describe('nor its heading', () => {
      const list = ['A', 'B', 'C', 'D', 'E', 'F']
      beforeEach(() => {
        scrolled = 0
        vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rects)
      })
      const top = (): string | null | undefined => document.querySelector('.side-title .unread-dot')?.getAttribute('aria-label')

      it('the Tickets heading glows and has the dot, in the colour of what it is', async () => {
        const main = await openApp({ tickets: list.map((id) => ticket(id)) })
        scroll(200)
        main.tells(of('needs-you', 'A'))
        expect([glows(), asking()]).toEqual([['Tickets'], ['Tickets']])
        // The heading of its group has one too, for when I scroll there.
        expect(dots()).toEqual(['Tickets', '# other', 'A'])
        expect(redDots()).toEqual(['Tickets', '# other', 'A'])
        expect(top()).toBe('1 new, out of sight')
        expect(document.querySelector('.side-title .unread-dot')?.getAttribute('title')).toBe('1 new, out of sight')
        expect(screen.getByRole('heading', { name: 'Tickets 1 new, out of sight' })).toBeTruthy()
        pass(GLOW_MS)
        main.tells(of('new', 'B'))
        expect([asking(), redDots()[0], top()]).toEqual([[], 'Tickets', '2 new, out of sight'])
        scroll(0)
        expect(dots()).toEqual(['A', 'B'])
        scroll(200)
        open('A')
        open('B')
        expect(dots()).toEqual([])
      })

      it('for a question that comes in the same moment as the end of a turn: both are seen, one after the other', async () => {
        const main = await openApp({ tickets: list.map((id) => ticket(id)) })
        scroll(200)
        main.tells(of('finished', 'A'))
        main.tells(of('needs-you', 'A'))
        expect([glows(), asking()]).toEqual([['Tickets'], []])
        pass(GLOW_MS)
        expect(asking()).toEqual(['Tickets'])
        pass(GLOW_MS)
        expect(glows()).toEqual([])
      })

      it('for a crowd of questions and one of messages that come together: first in the colour of the questions', async () => {
        const asking_ = list.slice(0, 4)
        const main = await openApp({ tickets: list.map((id) => started(id)), events: Object.fromEntries(list.map((id) => [id, asking_.includes(id) ? [prompt, question] : [prompt]])), running: list })
        scroll(400)
        hasFocus = false
        main.tells(of('needs-you', ...asking_), false)
        main.tells(of('new', ...asking_), false)
        focus()
        expect([glows(), asking()]).toEqual([['Tickets'], ['Tickets']])
        pass(GLOW_MS)
        expect([glows(), asking()]).toEqual([['Tickets'], []])
        pass(GLOW_MS)
        expect(glows()).toEqual([])
      })

      it('a second notice of a ticket is not swallowed by its first, which was shown there and is over', async () => {
        const main = await openApp({ tickets: list.map((id) => ticket(id)) })
        scroll(200)
        main.tells(of('finished', 'B'))
        pass(500)
        main.tells(of('finished', 'A'))
        main.tells(of('needs-you', 'C'))
        pass(700)
        expect([glows(), asking()]).toEqual([['Tickets'], ['Tickets']])
        main.tells(of('finished', 'A'))
        pass(GLOW_MS - 100)
        expect([glows(), asking()]).toEqual([['Tickets'], []])
        pass(GLOW_MS)
        expect(glows()).toEqual([])
      })

      it('a question does not wait for the first glow of its ticket, which plays nowhere any more', async () => {
        const main = await openApp({ tickets: list.map((id) => ticket(id)) })
        scroll(200)
        main.tells(of('finished', 'B'))
        pass(600)
        main.tells(of('finished', 'A'))
        pass(100)
        main.tells(of('needs-you', 'A'))
        pass(GLOW_MS - 700)
        expect([glows(), asking()]).toEqual([['Tickets'], ['Tickets']])
      })

      it('a ticket told of again once its row is in sight glows there', async () => {
        const main = await openApp({ tickets: list.map((id) => ticket(id)) })
        scroll(200)
        main.tells(of('finished', 'A'))
        expect(glows()).toEqual(['Tickets'])
        pass(400)
        scroll(0)
        main.tells(of('finished', 'A'))
        expect(glows()).toEqual(['Tickets', 'A'])
        pass(GLOW_MS - 1)
        expect(glows()).toEqual(['A'])
        pass(1)
        expect(glows()).toEqual([])
      })

      it('what comes to a glow that was scrolled away meanwhile glows where it can be seen: a crowd at its heading, a ticket on its row', async () => {
        const main = await openApp({ tickets: list.map((id) => ticket(id)) })
        scroll(150)
        // F and the heading cannot be seen; then only the heading can.
        main.tells(of('finished', 'A'))
        expect(glows()).toEqual(['Tickets'])
        pass(6000)
        scroll(0)
        main.tells(of('finished', 'F'))
        expect(glows()).toEqual(['# other'])
        pass(400)
        scroll(200)
        main.tells(of('finished', 'B', 'C', 'D', 'E'))
        expect(glows()).toEqual(['Tickets'])
        pass(GLOW_MS - 1)
        expect(glows()).toEqual(['Tickets'])
        pass(6000)
        scroll(0)
        main.tells(of('new', 'A'))
        expect(glows()).toEqual(['A'])
        pass(400)
        scroll(200)
        main.tells(of('new', 'A'))
        expect(glows()).toEqual(['Tickets'])
      })

      it('for a crowd too', async () => {
        const main = await openApp({ tickets: list.map((id) => ticket(id)) })
        scroll(230)
        main.tells(of('finished', 'A', 'B', 'C', 'D'))
        expect(glows()).toEqual(['Tickets'])
        pass(GLOW_MS)
        expect(glows()).toEqual([])
      })

      it('for a ticket that a filter hides, which the dot names', async () => {
        const repos = ['/work/web', '/work/api'].map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}' }))
        const main = await openApp({ tickets: [ticket('J', { source: 'jira', repoPath: '/work/web' }), waits('S'), ticket('M', { repoPath: '/work/api' })] })
        act(() => useUi.getState().setSettings({ ...useUi.getState().settings!, repos }))
        fireEvent.click(screen.getByRole('button', { name: 'Jira' }))
        main.tells(of('new', 'S'))
        expect([glows(), dots(), top()]).toEqual([['Tickets'], ['Tickets'], '1 new, hidden by the filter Jira'])
        main.tells(of('finished', 'M'))
        act(() => useUi.getState().setRepoFilter('/work/web/'))
        expect(top()).toBe('2 new, hidden by the filters Jira and web')
        fireEvent.click(screen.getByRole('button', { name: 'All' }))
        expect([dots(), top()]).toEqual([['Tickets', 'S'], '1 new, hidden by the filter web'])
        act(() => useUi.getState().setRepoFilter(null))
        expect(dots()).toEqual(['S', 'M'])
      })

      it('counts only tickets that are listed, and forgets one that no longer is', async () => {
        const main = await openApp({ tickets: list.map((id) => ticket(id)) })
        scroll(200)
        main.tells(of('new', 'gone', 'A', 'B'))
        expect(top()).toBe('2 new, out of sight')
        act(() => useUi.setState((s) => ({ tickets: Object.fromEntries(Object.entries(s.tickets).filter(([id]) => id !== 'A')) })))
        expect(top()).toBe('1 new, out of sight')
        expect(Object.keys(noticeStore.getState().unread)).not.toContain('A')
      })
    })

    it('below 900 px a heading that does not fold is not drawn: the edge of the strip stands in for it', async () => {
      media((query) => query.includes('max-width: 899px'))
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D'].map((id) => ticket(id)) })
      expect(document.querySelector('.tickets > .strip-news')).not.toBeNull()
      main.tells(of('finished', 'A', 'B', 'C', 'D'))
      // The rows are in sight and have their dots.
      expect([glows(), dots()]).toEqual([['strip'], ['A', 'B', 'C', 'D']])
      pass(6000)
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        return this.classList.contains('ticket-groups') ? new DOMRect(-5000, 0, 9000, 60) : new DOMRect(-4000, 0, 232, 60)
      })
      main.tells(of('needs-you', 'B'))
      expect([glows(), asking(), dots()[0]]).toEqual([['strip'], ['strip'], 'strip'])
      expect(document.querySelector('.strip-news .unread-dot')?.getAttribute('aria-label')).toBe('4 new, out of sight')
    })

    it('a row that the edge of the list cuts is seen as long as its first line is, where its dot stands', async () => {
      scrolled = 0
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rects)
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ticket(id)) })
      // D: its first 20 px, less than half of it.
      main.tells(of('new', 'D'))
      expect([glows(), dots()]).toEqual([['D'], ['D']])
      pass(6000)
      // A: all but its first 20 px, more than half of it.
      scroll(50)
      main.tells(of('new', 'A'))
      expect(glows()).toEqual(['Tickets'])
      expect(dots()).toEqual(['Tickets', '# other', 'A', 'D'])
      scroll(45)
      expect(dots()).toEqual(['A', 'D'])
    })

    it('a window that gets narrow while a dot is out of sight shows it at the strip: its heading is not drawn there', async () => {
      let isNarrow = false
      const listeners = new Set<() => void>()
      window.matchMedia = ((query: string) => ({
        get matches() {
          return isNarrow && query.includes('max-width: 899px')
        },
        media: query,
        addEventListener: (_: string, heard: () => void) => listeners.add(heard),
        removeEventListener: (_: string, heard: () => void) => listeners.delete(heard)
      })) as unknown as typeof window.matchMedia
      scrolled = 0
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rects)
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ticket(id)) })
      main.tells(of('new', 'F'))
      expect(dots()).toEqual(['# other', 'F'])
      isNarrow = true
      act(() => listeners.forEach((heard) => heard()))
      expect(dots()).toEqual(['strip', '# other', 'F'])
    })

    it('there a row is seen by the end where its dot is, not by its middle', async () => {
      media((query) => query.includes('max-width: 899px'))
      const main = await openApp({ tickets: ['A', 'B'].map((id) => ticket(id)) })
      let left = 0
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        return this.classList.contains('ticket-groups') ? new DOMRect(-5000, 0, 9000, 60) : new DOMRect(left, 0, 232, 60)
      })
      const width = window.innerWidth
      // The row's name and its middle are in sight, and the edge cuts off the dot.
      left = width - 180
      main.tells(of('new', 'A'))
      // Its heading has the dot as well, and is not drawn here.
      expect([glows(), dots()]).toEqual([['strip'], ['strip', '# other', 'A']])
      pass(6000)
      // Only its end is in sight, with the dot.
      left = -150
      main.tells(of('new', 'B'))
      expect([glows(), dots()]).toEqual([['B'], ['A', 'B']])
    })

    it('where it stands counts, not where a glide has it now', async () => {
      scrolled = 0
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rects)
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ticket(id)) })
      const row = (id: string): HTMLElement => document.querySelector(`[data-row-id="${id}"]`) as HTMLElement
      // B comes from below the list, and F goes there.
      row('B').style.transform = 'matrix(1, 0, 0, 1, 0, 400)'
      row('F').style.transform = 'matrix(1, 0, 0, 1, 0, -200)'
      main.tells(of('new', 'B'))
      expect([glows(), dots()]).toEqual([['B'], ['B']])
      open('B')
      pass(6000)
      main.tells(of('new', 'F'))
      expect([glows(), dots()]).toEqual([['# other'], ['# other', 'F']])
    })

    it('is of no matter for the open ticket: its part glows', async () => {
      scrolled = 0
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rects)
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ticket(id)) })
      open('F')
      main.tells(of('needs-you', 'F'))
      expect([glows(), dots()]).toEqual([['terminal'], []])
    })

    it('one that is scrolled away while it glows takes its glow along, also when another comes', async () => {
      scrolled = 0
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(rects)
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ticket(id)) })
      main.tells(of('new', 'A'))
      pass(300)
      scroll(150)
      main.tells(of('new', 'E'))
      expect(glows()).toEqual(['A', 'E'])
    })

    it('one heading glows once for several such rows at the same time', async () => {
      const main = await openApp({ tickets: [answered('A'), answered('B')] })
      main.tells(of('new', 'A'))
      const heading = document.querySelector('.group-label.is-glowing') as HTMLElement
      pass(300)
      main.tells(of('new', 'B'))
      expect(document.querySelector('.group-label.is-glowing')).toBe(heading)
      expect(heading.style.getPropertyValue('--glow-delay')).toBe('0ms')
      pass(GLOW_MS - 300)
      expect(glows()).toEqual([])
    })

    it('is measured when something may have moved, and not for every event of a session', async () => {
      const ids = Array.from({ length: 40 }, (_, n) => `T-${n}`)
      const main = await openApp({ tickets: ids.map((id) => started(id)), events: Object.fromEntries(ids.map((id) => [id, [prompt]])), running: ids })
      main.tells(of('new', ...ids))
      pass(6000)
      const rects_ = vi.spyOn(Element.prototype, 'getBoundingClientRect')
      const measured = (what: () => void): number => {
        rects_.mockClear()
        act(what)
        return rects_.mock.calls.length
      }
      // A session at work: a hundred tool calls, and nothing of the list changes.
      let calls = 0
      for (let n = 0; n < 50; n++) {
        calls += measured(() => useUi.getState().appendEvents([['T-1', { kind: 'tool-start', at: 10 + n, sessionId: 's', toolUseId: `u${n}`, tool: 'Read', input: {} }]]))
        calls += measured(() => useUi.getState().appendEvents([['T-1', { kind: 'tool-end', at: 10 + n, sessionId: 's', toolUseId: `u${n}`, tool: 'Read' }]]))
      }
      expect(calls).toBe(0)
      // Each of these can put a row somewhere else.
      expect(measured(() => useUi.getState().appendEvents([['T-1', { ...question, at: 99 }]]))).toBeGreaterThan(0)
      expect(measured(() => useUi.getState().upsertTicket(started('T-2', { title: 'Another title' })))).toBeGreaterThan(0)
      act(() => useUi.setState({ jira: { configured: true } }))
      expect(measured(() => useUi.getState().setSourceFilter('jira'))).toBeGreaterThan(0)
      expect(measured(() => useUi.getState().setSourceFilter('all'))).toBeGreaterThan(0)
      expect(measured(() => void document.querySelector('.ticket-groups')?.dispatchEvent(new Event('scroll')))).toBeGreaterThan(0)
      expect(measured(() => void window.dispatchEvent(new Event('resize')))).toBeGreaterThan(0)
      // One look reads the box of the list once, not for each row.
      expect(measured(() => void window.dispatchEvent(new Event('resize')))).toBeLessThanOrEqual(ids.length + 2)
    })

    it('is looked for again when a filter hides it in a folded group, where no row on screen changes', async () => {
      const main = await openApp({ tickets: [{ ...answered('A'), repoPath: '/work/web/' }, { ...answered('B'), repoPath: '/work/api/' }] })
      const repos = ['/work/web', '/work/api'].map((path) => ({ path, jiraProjectKeys: [], branchTemplate: '{key}' }))
      act(() => useUi.getState().setSettings({ ...useUi.getState().settings!, repos }))
      main.tells(of('new', 'A'))
      expect(dots()).toEqual(['# mentions'])
      act(() => useUi.getState().setRepoFilter('/work/api/'))
      expect(dots()).toEqual(['Tickets'])
      act(() => useUi.getState().setRepoFilter('/work/web/'))
      expect(dots()).toEqual(['# mentions'])
    })

    it('and when a note comes above the list and moves it down', async () => {
      const main = await openApp({ tickets: [ticket('J', { source: 'jira' })] })
      act(() => useUi.getState().setSourceFilter('jira'))
      act(() => useUi.setState((s) => ({ watcher: { ...s.watcher, lastJiraSyncAt: undefined } })))
      main.tells(of('new', 'J'))
      pass(6000)
      const rects_ = vi.spyOn(Element.prototype, 'getBoundingClientRect')
      act(() => useUi.setState((s) => ({ watcher: { ...s.watcher, lastJiraSyncAt: Date.now() } })))
      expect(document.querySelector('.filter-note')).not.toBeNull()
      expect(rects_.mock.calls.length).toBeGreaterThan(0)
    })

    it('a row whose dot is exactly at the edge is seen, however a glide rounds its place', async () => {
      let dot = 200.0004
      vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        if (this.classList.contains('ticket-groups')) return new DOMRect(0, 0, 232, 200)
        return this.hasAttribute('data-row-id') ? new DOMRect(0, dot - 17, 232, 60) : new DOMRect(0, 0, 232, 20)
      })
      const main = await openApp({ tickets: [ticket('A')] })
      main.tells(of('new', 'A'))
      expect([glows(), dots()]).toEqual([['A'], ['A']])
      dot = 201
      act(() => void document.querySelector('.ticket-groups')?.dispatchEvent(new Event('scroll')))
      expect(dots()).toEqual(['# other', 'A'])
    })

    it('nothing listens to the scrolling while nothing is unread', async () => {
      const add = vi.spyOn(window, 'addEventListener')
      const remove = vi.spyOn(window, 'removeEventListener')
      const count = (spy: typeof add | typeof remove): number => spy.mock.calls.filter(([type]) => type === 'scroll').length
      const main = await openApp({ tickets: [ticket('A')] })
      expect(count(add)).toBe(0)
      main.tells(of('new', 'A'))
      expect([count(add), count(remove)]).toEqual([1, 0])
      open('A')
      expect([count(add), count(remove)]).toEqual([1, 1])
    })
  })

  describe('a ticket in To do', () => {
    const tagged = (t: Ticket): Ticket => ({ ...t, todo: { at: 5 } })
    const inSection = (id: string): string | null | undefined => document.querySelector(`[data-row-id="${id}"]`)?.closest('section')?.getAttribute('aria-label')

    it('glows and has its dot in that section, also one that waits on my reply', async () => {
      const main = await openApp({ tickets: [tagged(waits('A')), waits('B')] })
      main.tells(from('Jane Doe', 'A'))
      expect([inSection('A'), glows(), dots()]).toEqual(['To do', ['A'], ['A']])
    })

    it('put there while it glows, its glow goes on there', async () => {
      const main = await openApp({ tickets: [waits('A'), waits('B')] })
      main.tells(from('Jane Doe', 'A'))
      pass(300)
      main.changes(tagged(waits('A')))
      expect([inSection('A'), glows(), dots()]).toEqual(['To do', ['A'], ['A']])
      expect(document.querySelector<HTMLElement>('.ticket-row.is-glowing')?.style.getPropertyValue('--glow-delay')).toBe('-300ms')
    })

    it('a crowd glows at its heading as at any other', async () => {
      const main = await openApp({ tickets: ['A', 'B', 'C'].map((id) => tagged(waits(id))).concat(waits('D')) })
      main.tells(from('Jane Doe', 'A', 'B', 'C', 'D'))
      expect(glows().sort()).toEqual(['# todo', '# waiting'])
    })
  })

  describe('a ticket that asks for nothing any more', () => {
    const jira = (id: string, ...threads: Parameters<typeof withThreads>[1][]): Ticket => withThreads(ticket(id, { source: 'jira' }), ...threads)
    const asked = [asks('Ann Poe', 'can you look?')]
    const replied = [...asked, mine('done', SENT + MINUTE)]
    const later = [asks('Eva Orr', 'and this?', SENT + 5 * MINUTE)]
    const unfold = (): void => act(() => useUi.setState({ mentionsOpen: true, doneOpen: true }))

    it.each<[string, Ticket, Ticket]>([
      ['a Slack ticket that was answered there', waits('A'), answered('A')],
      ['one in To do, which stays there', { ...waits('A'), todo: { at: 5 } }, { ...answered('A'), todo: { at: 5 } }],
      ['a to-do that is ticked', { ...waits('A'), todo: { at: 5 } }, { ...waits('A'), done: true }],
      ['a Slack ticket that is marked done', waits('A'), { ...waits('A'), done: true }],
      ['a Jira ticket whose thread was answered', jira('A', asked), jira('A', replied)],
      ['a ticket that never waited, marked done', ticket('A'), ticket('A', { done: true })]
    ])('%s has no dot, nor has the heading of a folded group', async (_what, before, after) => {
      const main = await openApp({ tickets: [before, ticket('B')] })
      main.tells(from('Jane Doe', 'A'))
      pass(GLOW_MS)
      expect(dots()).toEqual(['A'])
      main.changes(after)
      expect(dots()).toEqual([])
      unfold()
      expect([dots(), glows()]).toEqual([[], []])
    })

    it.each<[string, Ticket, Ticket, AlertKind]>([
      ['of two threads that wait one was answered', jira('A', asked, later), jira('A', replied, later), 'new'],
      ['it changed in some other way', waits('A'), { ...waits('A'), updatedAt: 9 }, 'new'],
      ['it never waited, and is not done', ticket('A'), ticket('A', { title: 'Another title' }), 'new'],
      ['it has a session, and its thread was answered', { ...waits('A'), sessionId: 's' }, { ...answered('A'), sessionId: 's' }, 'new'],
      ['it has a session that finished, and is marked done', started('A'), started('A', { done: true }), 'finished'],
      ['Claude finished in a session that is gone since, and it is marked done', ticket('A'), ticket('A', { done: true }), 'finished']
    ])('it stays when %s', async (_what, before, after, kind) => {
      const main = await openApp({ tickets: [before, ticket('B')] })
      main.tells(of(kind, 'A'))
      pass(GLOW_MS)
      main.changes(after)
      unfold()
      expect(dots()).toEqual(['A'])
    })

    describe.each<[string, Ticket]>([
      ['without a thread', jira('A')],
      ['with a thread that was answered', jira('A', replied)]
    ])('a Jira ticket %s that was opened again in Jira waits for nobody', (_which, a) => {
      it.each([
        ['before', true],
        ['after', false]
      ])('it has its dot until I open it, when main tells of it %s the change', async (_when, isFirst) => {
        const main = await openApp({ tickets: [{ ...a, done: true, jiraClosed: true }, ticket('B')] })
        const tell = (): void => main.tells([{ ticketId: 'A', kind: 'new', reopened: true }])
        if (isFirst) tell()
        main.changes({ ...a, updatedAt: 5 })
        if (!isFirst) tell()
        pass(GLOW_MS)
        expect(dots()).toEqual(['A'])
        // The next syncs have something else to say of it, and the window comes to the front.
        main.changes({ ...a, updatedAt: 6, sourceStatus: 'In Review' })
        main.changes({ ...a, updatedAt: 7, title: 'Another title' })
        focus()
        open('B')
        pass(GLOW_MS)
        expect(dots()).toEqual(['A'])
        open('A')
        pass(GLOW_MS)
        open('B')
        expect(dots()).toEqual([])
      })
    })

    it('a glow that plays goes on to its end; what waits for that does not come', async () => {
      const main = await openApp({ tickets: [{ ...jira('A', asked), todo: { at: 5 } }, ticket('B')] })
      main.tells(from('Ann Poe', 'A'))
      pass(700)
      main.tells(from('Ann Poe', 'A'))
      pass(100)
      main.changes({ ...jira('A', replied), todo: { at: 5 } })
      expect([glows(), dots()]).toEqual([['A'], []])
      pass(GLOW_MS - 800)
      expect(glows()).toEqual([])
      pass(GLOW_MS)
      expect(glows()).toEqual([])
    })

    it('what I could not see yet is neither shown nor said when I am back', async () => {
      const main = await openApp({ tickets: [waits('A'), waits('B')] })
      hasFocus = false
      main.tells(from('Jane Doe', 'A', 'B'), false)
      expect(dots()).toEqual(['A', 'B'])
      main.changes(answered('A'))
      hasFocus = true
      focus()
      expect([glows(), dots(), said()]).toEqual([['B'], ['B'], ['New message from Jane Doe']])
    })

    it('nor under a dialog, on the open ticket', async () => {
      const main = await openApp({ tickets: [waits('A')] })
      open('A')
      let gone: () => void = () => undefined
      act(() => void (gone = coversPage()))
      main.tells(from('Jane Doe', 'A'))
      expect(dots()).toEqual(['A'])
      main.changes({ ...waits('A'), done: true })
      act(() => gone())
      expect([glows(), dots(), said()]).toEqual([[], [], []])
    })

    it('ticked off a moment after I opened it, its dot does not come back as I go on', async () => {
      const main = await openApp({ tickets: [waits('A'), waits('B')] })
      hasFocus = false
      main.tells(from('Jane Doe', 'A'), false)
      open('A')
      hasFocus = true
      focus()
      expect(dots()).toEqual([])
      pass(300)
      main.changes({ ...waits('A'), done: true })
      open('B')
      unfold()
      expect(dots()).toEqual([])
    })

    describe('in a crowd', () => {
      const ids = ['A', 'B', 'C', 'D', 'E', 'F']

      it('it is not counted when the crowd is said, down to one, or to none at all', async () => {
        for (const [left, words] of [[3, ['3 tickets need attention']], [1, ['1 ticket needs attention']], [0, []]] as const) {
          const main = await openApp({ tickets: ids.map(waits) })
          main.tells(from('Jane Doe', ...ids.slice(0, 4)))
          pass(500)
          main.changes(...ids.slice(left, 4).map(answered))
          pass(500)
          expect(said()).toEqual(words)
          pass(60_000)
          expect(noticeStore.getState().crowds).toEqual({})
          cleanup()
          useUi.setState(useUi.getInitialState(), true)
          noticeStore.setState(noticeStore.getInitialState(), true)
        }
      })

      it('another that comes after it is said, though they are not more than before', async () => {
        const main = await openApp({ tickets: ids.map(waits) })
        main.tells(from('Jane Doe', ...ids.slice(0, 5)))
        pass(1000)
        expect(said()).toEqual(['5 tickets need attention'])
        main.changes(answered('A'))
        pass(6000)
        expect(said()).toEqual([])
        main.tells(from('Jane Doe', 'F'))
        pass(60_000)
        expect(said()).toEqual(['5 tickets need attention'])
      })

      it('nor does it make one: the third that is left glows on its row and is said by itself', async () => {
        const main = await openApp({ tickets: ids.map(waits) })
        main.tells(from('Jane Doe', 'A', 'B', 'C'))
        pass(6000)
        main.changes(answered('A'))
        main.tells(from('Eva Orr', 'D'))
        expect([glows(), said()]).toEqual([['D'], ['New message from Eva Orr']])
      })

      it('its session counts on in that of the finishes', async () => {
        const main = await openApp({ tickets: ids.map((id) => ticket(id)) })
        main.tells(of('finished', 'A', 'B', 'C', 'D'))
        main.changes(ticket('A', { done: true }))
        pass(1000)
        expect(said()).toEqual(['4 tickets need attention'])
      })
    })
  })

  describe('a ticket that goes into another one', () => {
    const inChannel = (id: string, who: string, n = 0, over: Partial<Ticket> = {}): Ticket => {
      const at = SENT + n * MINUTE
      const channelId = `C0${id}00000`
      return slackTicket([asks(who, `${who} asks`, at)], { channelId, channel: `#${id.toLowerCase()}`, permalink: slackLink(at, channelId) }, { id, key: id, ...over })
    }
    const S = inChannel('S', 'Jane Doe')
    const J = ticket('J', { source: 'jira', url: 'https://jira.example.com/browse/J' })
    const idOf = (t: Ticket): NonNullable<Notice['thread']> => ({ channelId: t.slack!.channelId!, threadTs: t.slack!.threadTs })
    /** Main tells of a message in the ticket's own thread. */
    const message = (t: Ticket, who = 'Jane Doe', ticketId = t.id): Notice => ({ ticketId, kind: 'new', from: who, thread: idOf(t) })
    /** What main sends of it: first the one that has the thread now, then the one that is hidden. */
    const merged = (from: Ticket, into: Ticket): [Ticket, Ticket] => [{ ...into, linked: [...(into.linked ?? []), from.slack!, ...(from.linked ?? [])] }, { ...from, mergedInto: into.id }]
    const merge = (main: Awaited<ReturnType<typeof openApp>>, from: Ticket, into: Ticket): void => {
      main.changes(...merged(from, into))
      expect([from.id in useUi.getState().merged, from.id in useUi.getState().tickets, into.id in useUi.getState().tickets]).toEqual([true, false, true])
    }
    const delays = (): string[] => [...document.querySelectorAll<HTMLElement>('.is-glowing')].map((el) => el.style.getPropertyValue('--glow-delay'))
    const quiet = (): void => {
      const s = noticeStore.getState()
      expect([s.glowing, s.groupGlow, s.next, s.handedOver, s.held]).toEqual([{}, {}, {}, {}, {}])
    }

    it('its dot goes with it, and nothing is said again', async () => {
      const main = await openApp({ tickets: [S, J] })
      main.tells([message(S)])
      pass(6000)
      expect([dots(), said()]).toEqual([['S'], []])
      merge(main, S, J)
      expect([glows(), dots(), said()]).toEqual([[], ['J'], []])
      open('J')
      expect(dots()).toEqual([])
      quiet()
    })

    it('its glow goes on there from where it is, and is over in time', async () => {
      const main = await openApp({ tickets: [S, J] })
      main.tells([message(S)])
      pass(300)
      merge(main, S, J)
      expect([glows(), dots(), delays()]).toEqual([['J'], ['J'], ['-300ms']])
      // Opened now, it goes on at the thread that asked.
      pass(200)
      open('J')
      expect([glows(), delays(), noticeStore.getState().about['J']?.thread]).toEqual([['conversation'], ['-500ms'], idOf(S)])
      pass(GLOW_MS - 501)
      expect(glows()).toEqual(['conversation'])
      pass(1)
      expect(glows()).toEqual([])
      quiet()
    })

    it('while nobody looks: on coming back it glows and is said, as if it had been told of the other one', async () => {
      const main = await openApp({ tickets: [S, J] })
      hasFocus = false
      main.tells([message(S)], false)
      merge(main, S, J)
      expect([glows(), dots(), said()]).toEqual([[], ['J'], []])
      focus()
      expect([glows(), dots(), said()]).toEqual([['J'], ['J'], ['New message from Jane Doe']])
      expect(noticeStore.getState().about['J']).toEqual({ kind: 'new', thread: idOf(S) })
      pass(6000)
      quiet()
    })

    describe('and has news of its own', () => {
      const K = inChannel('K', 'Ann Poe', 5)
      const started_ = started('J', { source: 'jira' })

      it('a question that is still open keeps the dot, and the message is said beside it', async () => {
        const main = await openApp({ tickets: [S, started_], events: { J: [prompt, question] }, running: ['J'] })
        hasFocus = false
        main.tells(of('needs-you', 'J'), false)
        main.tells([message(S)], false)
        merge(main, S, started_)
        focus()
        expect([redDots(), dots(), said()]).toEqual([['J'], ['J'], ['J needs you', 'New message from Jane Doe']])
        expect(asking()).toEqual(['J'])
        pass(GLOW_MS)
        expect([glows(), asking()]).toEqual([['J'], []])
        pass(GLOW_MS)
        quiet()
      })

      it('both threads are said and shown, each once', async () => {
        const home = merged(K, J)[0]
        const main = await openApp({ tickets: [S, home] })
        open('J')
        hasFocus = false
        main.tells([message(K, 'Ann Poe', 'J')], false)
        main.tells([message(S)], false)
        merge(main, S, home)
        focus()
        expect(said().sort()).toEqual(['New message from Ann Poe', 'New message from Jane Doe'])
        const threads = [noticeStore.getState().about['J']?.thread]
        pass(GLOW_MS)
        expect(glows()).toEqual(['conversation'])
        threads.push(noticeStore.getState().about['J']?.thread)
        expect(new Set(threads.map((x) => x?.channelId))).toEqual(new Set([idOf(K).channelId, idOf(S).channelId]))
        pass(GLOW_MS)
        expect([glows(), dots()]).toEqual([[], []])
        quiet()
      })

      it('the same thread is said once: main told of it again after the merge', async () => {
        const main = await openApp({ tickets: [S, J] })
        hasFocus = false
        main.tells([message(S)], false)
        merge(main, S, J)
        main.tells([message(S, 'Jane Doe', 'J')], false)
        focus()
        expect(said()).toEqual(['New message from Jane Doe'])
      })

      it('a glow of its own is not cut off, and the other one comes after it when little of it is left', async () => {
        const main = await openApp({ tickets: [S, J] })
        main.tells(of('finished', 'J'))
        pass(800)
        main.tells([message(S)])
        pass(100)
        merge(main, S, J)
        // Its row is another element by now, as it waits on my reply: its own glow goes on in there.
        expect([glows(), delays()]).toEqual([['J'], ['-900ms']])
        pass(GLOW_MS - 900 - 1)
        expect(noticeStore.getState().about['J']?.kind).toBe('finished')
        pass(1)
        expect([glows(), noticeStore.getState().about['J']?.kind]).toEqual([['J'], 'new'])
        pass(GLOW_MS)
        expect(glows()).toEqual([])
        quiet()
      })
    })

    describe('and is on screen', () => {
      it('the message is new to it: it glows there, without a dot, and is not said again', async () => {
        const main = await openApp({ tickets: [S, J] })
        open('J')
        main.tells([message(S)])
        pass(6000)
        expect(dots()).toEqual(['S'])
        merge(main, S, J)
        expect([glows(), delays(), dots(), said()]).toEqual([['conversation'], ['0ms'], [], []])
        expect(noticeStore.getState().about['J']?.thread).toEqual(idOf(S))
        pass(GLOW_MS)
        expect(glows()).toEqual([])
        quiet()
      })

      it('all of its glow, also when the row glowed a moment ago', async () => {
        const main = await openApp({ tickets: [S, J] })
        open('J')
        main.tells([message(S)])
        pass(1000)
        merge(main, S, J)
        expect([glows(), delays()]).toEqual([['conversation'], ['0ms']])
        pass(GLOW_MS - 1)
        expect(glows()).toEqual(['conversation'])
        pass(1)
        quiet()
      })

      it('while I am away it waits for me, with a dot until then', async () => {
        const main = await openApp({ tickets: [S, J] })
        open('J')
        main.tells([message(S)])
        pass(6000)
        hasFocus = false
        merge(main, S, J)
        expect([glows(), dots()]).toEqual([[], ['J']])
        focus()
        expect([glows(), dots(), said()]).toEqual([['conversation'], [], []])
      })

      it('behind Settings it has a dot, as any', async () => {
        const main = await openApp({ tickets: [S, J] })
        open('J')
        act(() => useUi.getState().setView('settings'))
        main.tells([message(S)])
        pass(6000)
        merge(main, S, J)
        expect([glows(), dots()]).toEqual([[], ['J']])
      })
    })

    it('a message that I have looked at is no news on the open ticket: only its glow goes on', async () => {
      const main = await openApp({ tickets: [S, J] })
      main.tells([message(S)])
      pass(200)
      open('S')
      pass(200)
      open('J')
      merge(main, S, J)
      expect([glows(), delays(), dots()]).toEqual([['conversation'], ['-400ms'], []])
      pass(GLOW_MS - 400)
      quiet()
    })

    it('one that was told in a crowd glows at its own thread when it comes to the open ticket', async () => {
      const others = ['A', 'B', 'C'].map((id) => inChannel(id, 'Ann Poe'))
      const main = await openApp({ tickets: [S, J, ...others] })
      open('J')
      main.tells([...others.map((t) => message(t, 'Ann Poe')), message(S)])
      expect(glows()).toEqual(['# waiting'])
      pass(6000)
      merge(main, S, J)
      expect([glows(), noticeStore.getState().about['J']?.thread]).toEqual([['conversation'], idOf(S)])
      expect(dots().sort()).toEqual(['A', 'B', 'C'])
    })

    it('a second message that waits for the end of the first glow comes after it there', async () => {
      const main = await openApp({ tickets: [S, J] })
      main.tells([message(S)])
      pass(800)
      main.tells([message(S)])
      merge(main, S, J)
      pass(GLOW_MS - 800)
      expect(glows()).toEqual(['J'])
      pass(GLOW_MS - 1)
      expect(glows()).toEqual(['J'])
      pass(1)
      quiet()
    })

    it('a merge within a crowd: its ticket still counts, as the one it went into', async () => {
      const [A, B, C] = ['A', 'B', 'C'].map((id) => inChannel(id, 'Ann Poe')) as [Ticket, Ticket, Ticket]
      const main = await openApp({ tickets: [S, J, A, B, C] })
      for (const t of [S, A, B]) main.tells([message(t)])
      merge(main, S, J)
      pass(6000)
      main.tells([message(C)])
      expect(glows()).toEqual(['# waiting'])
    })

    it('with its tag: the news stands in To do then, where the other one is now', async () => {
      const main = await openApp({ tickets: [{ ...S, todo: { at: 5 } }, J] })
      main.tells([message(S)])
      pass(300)
      merge(main, S, { ...J, todo: { at: 5 } })
      expect(document.querySelector('[data-row-id="J"]')?.closest('section')?.getAttribute('aria-label')).toBe('To do')
      expect([glows(), dots(), delays()]).toEqual([['J'], ['J'], ['-300ms']])
    })

    it('leaving it a moment after its news came on screen keeps the dot, also when the two became one in between', async () => {
      const main = await openApp({ tickets: [S, J, ticket('N')] })
      open('S')
      hasFocus = false
      main.tells([message(S)], false)
      focus()
      pass(100)
      merge(main, S, J)
      expect(dots()).toEqual([])
      pass(100)
      open('N')
      expect(dots()).toEqual(['J'])
    })

    it('a crowd counts it once, before and after: five tickets are five', async () => {
      const [A, B, C, D] = ['A', 'B', 'C', 'D'].map((id) => inChannel(id, 'Ann Poe')) as [Ticket, Ticket, Ticket, Ticket]
      const main = await openApp({ tickets: [S, J, A, B, C, D] })
      main.tells([S, A, B, C].map((t) => message(t)))
      pass(1000)
      expect(said()).toEqual(['4 tickets need attention'])
      merge(main, S, J)
      pass(6000)
      main.tells([message(D)])
      pass(60_000)
      expect(said()).toEqual(['5 tickets need attention'])
    })

    it('and two of a crowd that become one are not counted out loud again', async () => {
      const K = inChannel('K', 'Ann Poe', 5)
      const home = merged(K, J)[0]
      const others = ['A', 'B'].map((id) => inChannel(id, 'Ann Poe'))
      const main = await openApp({ tickets: [S, home, ...others] })
      main.tells([message(S), message(K, 'Ann Poe', 'J'), ...others.map((t) => message(t))])
      pass(1000)
      expect(said()).toEqual(['4 tickets need attention'])
      merge(main, S, home)
      pass(6000)
      expect(said()).toEqual([])
      // The crowd is over a minute after its last message.
      pass(60_000 - 7000)
      expect([noticeStore.getState().crowds, said()]).toEqual([{}, []])
    })

    it('before the crowd is said, it is said with the tickets that are left', async () => {
      const K = inChannel('K', 'Ann Poe', 5)
      const home = merged(K, J)[0]
      const others = ['A', 'B', 'C'].map((id) => inChannel(id, 'Ann Poe'))
      const main = await openApp({ tickets: [S, home, ...others] })
      main.tells([message(S), message(K, 'Ann Poe', 'J'), ...others.map((t) => message(t))])
      pass(500)
      merge(main, S, home)
      pass(500)
      expect(said()).toEqual(['4 tickets need attention'])
    })

    it('the open one, while nobody can see it: the other one has the dot until it is seen', async () => {
      const main = await openApp({ tickets: [S, J] })
      open('S')
      hasFocus = false
      main.tells([message(S)], false)
      merge(main, S, J)
      expect([useUi.getState().selectedId, dots(), glows()]).toEqual(['J', ['J'], []])
      focus()
      expect([glows(), dots(), said()]).toEqual([['conversation'], [], ['New message from Jane Doe']])
    })

    it('the same under a dialog, from which another ticket is made: the message has its row and its dot', async () => {
      const main = await openApp({ tickets: [S, J] })
      open('S')
      let gone: (() => void) | undefined = coversPage()
      onTestFinished(() => gone?.())
      main.tells([message(S)])
      merge(main, S, J)
      expect([useUi.getState().selectedId, dots(), glows()]).toEqual(['J', ['J'], []])
      act(() => {
        useUi.getState().upsertTicket(ticket('N'))
        useUi.getState().select('N')
      })
      act(() => {
        gone?.()
        gone = undefined
      })
      expect([glows(), dots(), said()]).toEqual([['J'], ['J'], ['New message from Jane Doe']])
      pass(6000)
      expect(dots()).toEqual(['J'])
    })

    it('the same thread told of both tickets, just before one goes into the other, is said once', async () => {
      const [home, hidden] = merged(S, J)
      const main = await openApp({ tickets: [S, home] })
      hasFocus = false
      main.tells([message(S, 'Jane Doe', 'J'), message(S)], false)
      main.changes(home, hidden)
      expect('S' in useUi.getState().merged).toBe(true)
      focus()
      expect(said()).toEqual(['New message from Jane Doe'])
    })

    describe('and stands out of sight', () => {
      /** Headings and rows one under the other, in a list of 200 px; J is the last of six. */
      const tickets = [S, ...['A', 'B', 'C', 'D', 'E'].map((id) => ticket(id, { createdAt: 9 })), J]
      const measure = (): void =>
        void vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
          if (this.classList.contains('ticket-groups')) return new DOMRect(0, 0, 232, 200)
          const items = [...document.querySelectorAll('[data-row-id], [data-group-id]')]
          const at = items.indexOf(this)
          const height = (el: Element): number => (el.hasAttribute('data-row-id') ? ROW : HEAD)
          if (this.getAttribute('data-row-id') === 'J') return new DOMRect(0, 900, 232, ROW)
          return at < 0 ? new DOMRect() : new DOMRect(0, items.slice(0, at).reduce((sum, el) => sum + height(el), 0), 232, height(this))
        })

      it('its heading takes the glow over, and that is over in time too', async () => {
        measure()
        const main = await openApp({ tickets })
        main.tells([message(S)])
        expect(glows()).toEqual(['S'])
        pass(300)
        merge(main, S, J)
        expect([glows(), dots()]).toEqual([['# waiting'], ['# waiting', 'J']])
        pass(GLOW_MS - 301)
        expect(glows()).toEqual(['# waiting'])
        pass(1)
        quiet()
      })

      it('also while its heading glows for news of its own', async () => {
        measure()
        const main = await openApp({ tickets })
        main.tells(of('finished', 'J'))
        expect(glows()).toEqual(['# other'])
        pass(300)
        main.tells([message(S)])
        pass(300)
        merge(main, S, J)
        expect(glows().length).toBeGreaterThan(0)
        pass(2 * GLOW_MS)
        quiet()
      })
    })

    it('the open ticket takes me along, and what glows there goes on', async () => {
      const main = await openApp({ tickets: [S, J] })
      open('S')
      main.tells([message(S)])
      pass(300)
      merge(main, S, J)
      expect(useUi.getState().selectedId).toBe('J')
      expect([glows(), delays(), dots()]).toEqual([['conversation'], ['-300ms'], []])
      pass(GLOW_MS)
      quiet()
    })

    it.each(['one after the other', 'all at once'])('over two merges its news end at the one that is shown: %s', async (how) => {
      const M = inChannel('M', 'Eva Orr', 3)
      const main = await openApp({ tickets: [S, M, J] })
      main.tells([message(S)])
      pass(300)
      const [m, s] = merged(S, M)
      const [j, gone] = merged(m, J)
      if (how === 'all at once') act(() => useUi.getState().setTickets([j, gone, s].map((t) => ({ ...t, updatedAt: t.updatedAt + 1 }))))
      else {
        main.changes(m, s)
        expect([glows(), dots()]).toEqual([['M'], ['M']])
        main.changes(j, gone)
      }
      expect(Object.keys(useUi.getState().merged).sort()).toEqual(['M', 'S'])
      expect([glows(), dots(), delays()]).toEqual([['J'], ['J'], ['-300ms']])
      pass(GLOW_MS)
      quiet()
    })

    it('one that is done, and stays so, gets nothing: what is answered there is no news', async () => {
      const done = { ...J, done: true }
      const main = await openApp({ tickets: [S, done] })
      main.tells([message(S)])
      pass(300)
      merge(main, S, done)
      expect(useUi.getState().tickets['J']?.done).toBe(true)
      expect([glows(), dots()]).toEqual([[], []])
      pass(GLOW_MS)
      quiet()
    })

    it('nor does one without a session where all is answered by then', async () => {
      const main = await openApp({ tickets: [S, J] })
      main.tells([message(S)])
      pass(300)
      const replied = { ...S, slack: { ...S.slack!, messages: [...S.slack!.messages!, mine('done', SENT + MINUTE)] } }
      merge(main, replied, J)
      expect([glows(), dots()]).toEqual([[], []])
      pass(GLOW_MS)
      quiet()
    })

    it('one with a session gets it all the same: its row says nothing else of that thread', async () => {
      const home = { ...J, sessionId: 's' }
      const main = await openApp({ tickets: [S, home] })
      main.tells([message(S)])
      const replied = { ...S, slack: { ...S.slack!, messages: [...S.slack!.messages!, mine('done', SENT + MINUTE)] } }
      merge(main, replied, home)
      expect(dots()).toEqual(['J'])
    })

    it('one that was done and is opened again by it gets its news like any other', async () => {
      const done = { ...J, done: true }
      const main = await openApp({ tickets: [S, done] })
      main.tells([message(S)])
      pass(300)
      const [home, hidden] = merged(S, done)
      main.changes({ ...home, done: false }, hidden)
      expect('S' in useUi.getState().merged).toBe(true)
      expect([glows(), dots(), delays()]).toEqual([['J'], ['J'], ['-300ms']])
    })

    it('a done ticket keeps the dot of what its session did, on its heading too', async () => {
      const main = await openApp({ tickets: [started('A', { done: true })] })
      main.tells(of('finished', 'A'))
      expect(dots()).toEqual(['# done'])
      act(() => useUi.getState().setDoneOpen(true))
      expect(dots()).toEqual(['A'])
    })

    it('a ticket that is gone and went nowhere takes its news with it', async () => {
      const main = await openApp({ tickets: [S, J] })
      main.tells([message(S)])
      act(() => useUi.setState(({ tickets }) => ({ tickets: { J: tickets['J']! } })))
      expect([glows(), dots()]).toEqual([[], []])
      pass(GLOW_MS)
      quiet()
    })

    it('what main tells of one that is hidden by then is told of the one that is shown', async () => {
      const main = await openApp({ tickets: [S, J] })
      merge(main, S, J)
      main.tells([message(S)])
      expect([glows(), dots(), said()]).toEqual([['J'], ['J'], ['New message from Jane Doe']])
    })

    it("by main's own sync: an issue that is new here takes in the thread that named it before", async () => {
      const link = slackLink(SENT)
      const told: Ticket = { id: 'slack-1', source: 'slack', key: 'SLACK-1', title: 'x', description: 'PAY-450 is blocked, can you look?', url: link, slack: { channel: '#pay', author: 'Jane Doe', permalink: link, threadTs: tsAt(SENT), channelId: 'C0123ABCD' }, sourceTime: { at: SENT, kind: 'sent' }, createdAt: 1, updatedAt: 1, done: false }
      const main = await openApp({ tickets: [told] })
      const saved = new Map([[told.id, told]])
      const store = {
        listAll: async () => [...saved.values()],
        get: async (id: string) => saved.get(id),
        upsert: async (t: Ticket) => void saved.set(t.id, t),
        update: async (id: string, fn: (t: Ticket) => Ticket) => {
          const next = fn(saved.get(id)!)
          saved.set(id, next)
          return next
        }
      }
      main.tells([message(told)])
      pass(300)
      const issue = { key: 'PAY-450', title: 'The export is blocked', status: 'To Do', statusCategory: 'todo' as const, url: 'https://team.atlassian.net/browse/PAY-450', updated: '2026-12-23T10:00:00.000Z' }
      const answer = await applyJiraToStore(store, { tickets: [issue] }, { now: () => START, onTicketChanged: (t) => main.changes(t) })
      expect(answer).toContain('1 new')
      expect([Object.keys(useUi.getState().tickets), Object.keys(useUi.getState().merged)]).toEqual([['PAY-450'], ['slack-1']])
      expect([glows(), dots(), delays()]).toEqual([['PAY-450'], ['PAY-450'], ['-300ms']])
      open('PAY-450')
      expect([glows(), dots(), noticeStore.getState().about['PAY-450']?.thread]).toEqual([['conversation'], [], { channelId: 'C0123ABCD', threadTs: tsAt(SENT) }])
      pass(GLOW_MS)
      quiet()
    })
  })

  describe('with reduce motion', () => {
    it('it is a steady highlight for 2 s', async () => {
      media((query) => query.includes('prefers-reduced-motion: reduce'))
      const main = await openApp({ tickets: [ticket('A'), answered('B'), ticket('C')] })
      open('C')
      main.tells([...of('new', 'A', 'B'), ...of('needs-you', 'C')])
      expect(glows()).toEqual([])
      expect(placesOf('.is-highlighted').sort()).toEqual(['# mentions', 'A', 'terminal'])
      pass(HIGHLIGHT_MS - 1)
      expect(placesOf('.is-highlighted')).toHaveLength(3)
      pass(1)
      expect(placesOf('.is-highlighted')).toEqual([])
      expect(dots()).toEqual(['A', '# mentions'])
    })
  })

  describe('for a screen reader', () => {
    it('one polite region says each notice by its key', async () => {
      const main = await openApp({ tickets: [ticket('a', { key: 'ABC-1' }), ticket('b', { key: 'ABC-2' }), ticket('c', { key: 'ABC-3' })] })
      const region = document.querySelector('.notice-voice')
      expect([region?.getAttribute('role'), region?.getAttribute('aria-live'), region?.classList.contains('sr-only')]).toEqual(['status', 'polite', true])
      // Each is read by itself when it comes, not the whole region again.
      expect(region?.getAttribute('aria-atomic')).toBe('false')
      main.tells(of('needs-you', 'a'))
      main.tells([{ ticketId: 'b', kind: 'finished', failed: true }])
      main.tells(of('new', 'c'))
      expect(said()).toEqual(['ABC-1 needs you', 'ABC-2: Claude stopped on an error', 'New message in ABC-3'])
      expect(region?.textContent).not.toContain('Claude finished')
      pass(6000)
      main.tells(of('finished', 'a'))
      expect(said()).toEqual(['ABC-1: Claude finished'])
      expect(document.querySelector('.notice-voice')).toBe(region)
    })

    it('the same words a second time are new words', async () => {
      const main = await openApp({ tickets: [ticket('A')] })
      main.tells(of('needs-you', 'A'))
      const first = document.querySelector('.notice-voice')?.lastElementChild
      main.tells(of('needs-you', 'A'))
      expect(said()).toEqual(['A needs you', 'A needs you'])
      expect(document.querySelector('.notice-voice')?.lastElementChild).not.toBe(first)
    })

    it('more than three are counted, with the open one: a second after the crowd began, and once more when it is over', async () => {
      const main = await openApp({ tickets: ['A', 'B', 'C', 'D', 'E', 'F'].map((id) => ticket(id)) })
      open('A')
      main.tells(of('finished', 'A', 'B', 'C', 'D'))
      pass(500)
      main.tells(of('finished', 'E'))
      pass(499)
      expect(said()).toEqual([])
      pass(1)
      expect(said()).toEqual(['5 tickets need attention'])
      pass(2000)
      main.tells(of('finished', 'F'))
      pass(3000)
      expect(said()).toEqual([])
      pass(1999)
      expect(said()).toEqual([])
      pass(1)
      expect(said()).toEqual(['6 tickets need attention'])
      pass(5000)
      // One is said by its key again, and the next crowd has its own number, once when it did not grow.
      main.tells(of('finished', 'F'))
      expect(said()).toEqual(['F: Claude finished'])
      pass(6000)
      main.tells(of('finished', 'B', 'C', 'D', 'E'))
      pass(1000)
      expect(said()).toEqual(['4 tickets need attention'])
      pass(5000)
      expect(said()).toEqual([])
    })

    it('a message says who wrote, as the banner does: a Slack ticket\'s key is on no row', async () => {
      const slack = slackTicket([asks('Jane Doe', 'hi')], {}, { id: 'A' })
      const main = await openApp({ tickets: [slack, slackTicket([asks('Jane Doe', 'hi')], {}, { id: 'B' }), ticket('C', { key: 'ABC-3' })] })
      main.tells([...from('Jane Doe', 'A'), { ticketId: 'B', kind: 'new', label: 'Direct message with Ann Poe' }, ...of('new', 'C')])
      // Main did not say who it was in B, but where, as on its banner.
      expect(said()).toEqual(['New message from Jane Doe', 'New direct message with Ann Poe', 'New message in ABC-3'])
    })

    it('the one who asks in an attached thread is named, not the one whose thread the ticket began with', async () => {
      const own = [asks('Ann Poe', 'first'), mine('done', SENT + MINUTE)]
      const later = [asks('Jane Doe', 'second', SENT + 9 * MINUTE)]
      const main = await openApp({ tickets: [withThreads(slackTicket(own, {}, { id: 'A' }), later), withThreads(ticket('B', { source: 'jira' }), own, later)] })
      main.tells(from('Jane Doe', 'A', 'B'))
      expect(said()).toEqual(['New message from Jane Doe', 'New message from Jane Doe'])
    })
  })

  it('receive alone keeps the books: what is unread, what glows, and what waits', () => {
    act(() => useUi.getState().setTickets([ticket('A'), ticket('B')]))
    receive(of('new', 'A'), { visible: false, selectedId: null, now: START })
    expect(noticeStore.getState()).toMatchObject({ unread: { A: 'new' }, glowing: {}, groupGlow: {} })
    receive(of('needs-you', 'B'), { visible: true, selectedId: 'B', now: START + 5 })
    expect(noticeStore.getState()).toMatchObject({ unread: { A: 'new' }, glowing: { A: START + 5, B: START + 5 }, groupGlow: {} })
    const before = noticeStore.getState()
    receive([], { visible: true, selectedId: null, now: START + 6 })
    expect(noticeStore.getState()).toBe(before)
  })

  it('the stylesheet: one play as long as the class stays, only ever by opacity, and steady with reduce motion', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/notices.css'), 'utf8')
    expect(/animation: notice-glow ([\d.]+)s/.exec(css)?.[1]).toBe(String(GLOW_MS / 1000))
    const [, calm] = css.split('@media (prefers-reduced-motion: no-preference)')
    expect(calm).toContain('.is-glowing::after')
    // The conversation scrolls: what lay in it would scroll away. Fixed, and held by its box from outside, the ring stays.
    expect(css).toMatch(/\.slack-area\.is-glowing::after,\s*\.slack-area\.is-highlighted::after {\s*position: fixed;\s*position-anchor: --slack-area;\s*inset: max\(anchor\(top\), anchor\(--main-area top\)\) anchor\(right\) max\(anchor\(bottom\), anchor\(--main-area bottom\)\) anchor\(left\);\s*}/)
    // Only where the browser knows how to hold it: a fixed ring that nothing holds would go round the whole window.
    const supported = /@supports \(top: anchor\(top\)\) \{\n([\s\S]*?)\n\}\n/.exec(css)
    expect(supported?.[1]).toContain('position-anchor: --slack-area')
    expect(css.replace(supported?.[0] ?? '', '').replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/anchor|position: fixed/)
    // Who and where stay on top while a thread scrolls: the ring goes over them, around one thread as around all.
    const slack = readFileSync(resolve(import.meta.dirname, '../../src/renderer/src/styles/slack.css'), 'utf8')
    const lifted = /((?:\.slack-[^{,]+,?\s*)+)\{\s*z-index: 2;\s*\}/.exec(slack)?.[1]?.split(',').map((x) => x.trim())
    expect(lifted?.sort()).toEqual(['.slack-area.is-glowing::after', '.slack-area.is-highlighted::after', '.slack-section.is-glowing::after', '.slack-section.is-highlighted::after'])
    // The dot at the strip's edge lies over a row, which is what a tap there is for.
    expect(css).not.toMatch(/pointer-events: auto/)
    // Two of the same, to take turns.
    const frames = (name: string): string | undefined => new RegExp(`@keyframes ${name} \\{([\\s\\S]*?)\\n\\}`).exec(css)?.[1]
    expect(frames('notice-glow')).toContain('opacity: 1;')
    expect(frames('notice-glow-again')).toBe(frames('notice-glow'))
    expect(calm).toMatch(/\.is-glowing\.is-again::after\s*{\s*animation-name: notice-glow-again;\s*}/)
    expect(css).toMatch(/\.is-highlighted::after\s*{\s*opacity: 1;\s*}/)
  })
})

describe('a change of a Jira status that failed out of sight', () => {
  it('is said once, politely, with the key of its ticket, while another one is open', async () => {
    const jira = ticket('PAY-7', { source: 'jira', url: 'https://team.atlassian.net/browse/PAY-7', sourceStatus: 'In Progress' })
    await openApp({ tickets: [jira, ticket('A')] })
    let answer: (r: { ok: false; reason: string }) => void = () => undefined
    const api = getApi()
    setApi({
      ...api,
      jira: {
        ...api.jira,
        route: async () => ({ ok: true, via: 'api' }),
        moves: async () => ({ ok: true, via: 'api', current: 'In Progress', moves: [{ id: '31', name: 'Go', to: 'In Review', needsFields: false }] }),
        move: () => new Promise((r) => (answer = r))
      }
    })
    await act(async () => useUi.getState().select('PAY-7'))
    const chip = screen.getByRole('button', { name: /^Jira status/ })
    chip.focus()
    await act(async () => void fireEvent.click(chip))
    await act(async () => void fireEvent.click(await screen.findByRole('menuitem', { name: /In Review/ })))
    await act(async () => useUi.getState().select('A'))
    await act(async () => answer({ ok: false, reason: 'Jira refused the change: no' }))
    const toast = document.querySelector('.toast')!
    expect(toast.querySelector('span')?.getAttribute('role')).toBe('status')
    expect(within(toast as HTMLElement).getByText('PAY-7: Jira refused the change: no')).toBeTruthy()
    await act(async () => void fireEvent.click(within(toast as HTMLElement).getByRole('button', { name: 'Dismiss' })))
    await act(async () => useUi.getState().select('PAY-7'))
    expect(document.querySelector('.toast')).toBeNull()
    expect(screen.getByText('Jira refused the change: no')).toBeTruthy()
  })
})
