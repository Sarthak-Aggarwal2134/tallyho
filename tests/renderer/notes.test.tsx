// The notes at the window's corner: when they are there, and how the keyboard gets out of one. What each of them says is in
// notices.test.tsx and starting.test.tsx.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deriveAgentTree } from '@shared/agents'
import type { TdApi, WatcherStatus } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { HelperDetail } from '../../src/renderer/src/dashboard/agents/HelperDetail'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import type { TeamsStatus } from '@shared/teamsStatus'
import { TOUR_VERSION } from '../../src/renderer/src/onboarding/tourSteps'
import { tourStore } from '../../src/renderer/src/onboarding/useTour'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { Toast } from '../../src/renderer/src/shell/Toast'
import { useUi } from '../../src/renderer/src/store'
import { openQuestion, questionStore } from '../../src/renderer/src/watcher/slackQuestion'
import { asks, SENT, slackLink, slackTicket, withThreads } from '../shared/slackTickets'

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
/** How often the window has been drawn: its status bar is drawn with it. */
const drawn = vi.hoisted(() => ({ count: 0 }))
vi.mock('../../src/renderer/src/shell/StatusBar', async (original) => {
  const { StatusBar } = await original<typeof import('../../src/renderer/src/shell/StatusBar')>()
  return {
    StatusBar: (props: Parameters<typeof StatusBar>[0]) => {
      drawn.count++
      return <StatusBar {...props} />
    }
  }
})

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: `Title ${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })
const LOST = 'tickets/B/ticket.json could not be read (EACCES), so nothing was changed in it. Its ticket is not shown.'
const LOST_TOO = 'tickets/C/ticket.json could not be read (EACCES), so nothing was changed in it. Its ticket is not shown.'

async function openApp(o: { tickets?: Ticket[]; notices?: string[]; watcher?: WatcherStatus; teams?: TeamsStatus }) {
  const preview = createPreviewApi({ inboxDelayMs: 0 })
  const heard = new Set<(id: string, m: string) => void>()
  let hearTeams: (s: TeamsStatus) => void = () => undefined
  setApi({
    ...preview,
    tickets: { ...preview.tickets, list: async () => o.tickets ?? [ticket('A')] },
    events: { ...preview.events, read: async () => [] },
    terminal: { ...preview.terminal, running: async () => [] },
    settings: {
      ...preview.settings,
      read: async () => ({ ...defaultSettings, repos: [{ path: '/work/app', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: TOUR_VERSION } }),
      notices: async () => o.notices ?? []
    },
    watcher: { ...preview.watcher, status: async () => o.watcher ?? { state: 'idle' } },
    teams: { ...preview.teams, status: async () => o.teams ?? { state: 'off' }, onStatus: (cb) => ((hearTeams = cb), () => undefined) },
    system: {
      ...preview.system,
      onNotice: (cb) => {
        heard.add(cb)
        return () => void heard.delete(cb)
      }
    }
  } as TdApi)
  await act(async () => void render(<App />))
  return { says: (text: string) => act(async () => heard.forEach((cb) => cb('', text))), teams: (s: TeamsStatus) => act(async () => hearTeams(s)) }
}

const note = (): HTMLElement | null => document.querySelector('.toast')
const said = (): string | undefined => note()?.querySelector('span')?.textContent ?? undefined
const inNote = (name: string): HTMLElement => within(note() as HTMLElement).getByRole('button', { name })
const press = (el: HTMLElement): Promise<void> => act(async () => void fireEvent.click(el))

beforeEach(() => {
  sessionStorage.clear()
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
  questionStore.setState({ open: false, byItself: false })
  tourStore.setState({ open: false, step: 0, autoStarted: false })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
})

describe('a note and a dialog', () => {
  // The question does not come by itself here.
  beforeEach(() => sessionStorage.setItem('td.slackAsked', '1'))
  type Case = [string, Parameters<typeof openApp>[0], RegExp]
  const older: WatcherStatus = { state: 'idle', asks: true, older: { days: 11, isNew: true } } as WatcherStatus
  const notes: Case[] = [
    ['what happened', { watcher: { state: 'idle', asks: true } }, /^Claude Code updated/],
    ['a file that could not be read', { notices: [LOST], watcher: { state: 'idle', asks: true } }, /^tickets\/B/],
    ['days that were not read', { watcher: older }, /11/]
  ]
  const dialogs: Array<[string, () => Promise<void>, () => Promise<void>]> = [
    ['a new ticket', () => press(screen.getByRole('button', { name: 'New ticket' })), async () => void (await act(async () => fireEvent.keyDown(document, { key: 'Escape' })))],
    [
      'the start of a ticket, deep in the page',
      async () => {
        act(() => useUi.getState().select('A'))
        await press(await screen.findByRole('button', { name: /^Start/ }))
      },
      async () => void (await act(async () => fireEvent.keyDown(document, { key: 'Escape' })))
    ],
    ['the question about Slack', async () => act(() => openQuestion()), async () => act(() => questionStore.setState({ open: false }))],
    ['the tour', async () => act(() => tourStore.setState({ open: true, step: 0 })), async () => press(screen.getByRole('button', { name: 'Skip' }))]
  ]
  it.each(notes.flatMap(([what, app, words]) => dialogs.map(([which, open, close]) => ({ what, app, words, which, open, close }))))(
    '$what waits while $which is open, and comes after it',
    async ({ what, app, words, open, close }) => {
      const main = await openApp(app)
      const tell = async (): Promise<void> => void (what === 'what happened' && (await main.says('Claude Code updated from 2.1.352 to 2.1.353.')))
      // One that is there already goes, and comes back.
      await tell()
      expect(said()).toMatch(words)
      await open()
      expect(screen.getAllByRole('dialog')).toHaveLength(1)
      expect(note()).toBeNull()
      await close()
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(said()).toMatch(words)
      // Nor is one that comes meanwhile lost: it is there after the one that waited already.
      if (what !== 'what happened') return
      await open()
      await main.says('Claude Code updated again.')
      expect(note()).toBeNull()
      await close()
      expect(said()).toMatch(words)
      await press(inNote('Dismiss'))
      expect(said()).toBe('Claude Code updated again.')
    }
  )
})

describe('Microsoft Teams stops', () => {
  beforeEach(() => sessionStorage.setItem('td.slackAsked', '1'))
  const STOPPED: TeamsStatus = { state: 'stopped', last: 'failed', message: 'Teams is not read any more after repeated failures: Teams answered: Maya Lind is away' }
  const WORDS = 'The checks of Microsoft Teams have stopped. The Watcher panel says why.'

  it('one note says so for each stop, without what the connector said, and leads to the panel', async () => {
    const main = await openApp({ teams: { state: 'idle' } })
    expect(note()).toBeNull()
    await main.teams(STOPPED)
    await main.teams({ ...STOPPED, message: 'The same stop, in other words' })
    expect(said()).toBe(WORDS)
    act(() => useUi.getState().setView('settings'))
    await press(inNote('Open Watcher'))
    expect(note()).toBeNull()
    expect(useUi.getState()).toMatchObject({ view: 'dashboard', selectedId: WATCHER_TICKET_ID, flipView: 'dashboard' })
    // Read again, and stopped again.
    await main.teams({ state: 'checking' })
    await main.teams({ state: 'idle', last: 'part' })
    expect(note()).toBeNull()
    await main.teams(STOPPED)
    expect(said()).toBe(WORDS)
  })

  it('it goes once Teams is read again, and is there also when the window came after the stop', async () => {
    const main = await openApp({ teams: STOPPED })
    expect(said()).toBe(WORDS)
    await main.teams({ state: 'idle' })
    expect(note()).toBeNull()
  })
})

describe('several notes', () => {
  beforeEach(() => sessionStorage.setItem('td.slackAsked', '1'))
  /** Every note that is there, one after the other. */
  const all = async (): Promise<Array<string | undefined>> => {
    const texts: Array<string | undefined> = []
    while (note()) {
      texts.push(said())
      await press(inNote('Dismiss'))
    }
    return texts
  }

  it('that came while the tour was open are all shown after it, the first one first', async () => {
    const main = await openApp({ notices: [LOST] })
    act(() => tourStore.setState({ open: true, step: 0 }))
    await main.says('One.')
    await main.says('Two.')
    await main.says('Three.')
    await press(screen.getByRole('button', { name: 'Skip' }))
    // What main says about files comes after what happened, as before.
    expect(await all()).toEqual(['One.', 'Two.', 'Three.', LOST])
  })

  it('one does not take the place of the one that is read', async () => {
    const main = await openApp({})
    await main.says('One.')
    const shown = note()
    await main.says('Two.')
    expect([said(), note()]).toEqual(['One.', shown])
  })

  it('the same words twice in a row are one note, and one again when they come after others or were dismissed', async () => {
    const main = await openApp({})
    for (const text of ['One.', 'One.', 'Two.', 'Two.', 'One.']) await main.says(text)
    expect(await all()).toEqual(['One.', 'Two.', 'One.'])
    await main.says('One.')
    expect(await all()).toEqual(['One.'])
  })

  it('a double click on Dismiss closes one of them and not the next, which nobody has read', async () => {
    const main = await openApp({})
    await main.says('One.')
    await main.says('Two.')
    await act(async () => void fireEvent.click(inNote('Dismiss'), { detail: 1 }))
    await act(async () => void fireEvent.click(inNote('Dismiss'), { detail: 2 }))
    expect(said()).toBe('Two.')
  })

  it('one about a start that failed goes when that is solved, also while it waits', async () => {
    const main = await openApp({ tickets: [ticket('A'), ticket('B')] })
    await main.says('One.')
    act(() => useUi.getState().setStartProblem('A', { message: 'No' }))
    act(() => useUi.getState().setStartProblem('B', { message: 'No' }))
    act(() => useUi.getState().setStartProblem('A', null))
    expect(await all()).toEqual(['One.', "B couldn't resume: No"])
  })

  it('at most twenty are kept: of the others the oldest that is no error goes, and never the one that is shown', async () => {
    const main = await openApp({ tickets: [ticket('A')] })
    await main.says('1')
    act(() => useUi.getState().setStartProblem('A', { message: 'No' }))
    for (let n = 2; n <= 21; n++) await main.says(String(n))
    expect(await all()).toEqual(['1', "A couldn't resume: No", ...Array.from({ length: 18 }, (_, i) => String(i + 4))])
  })
})

it('a dialog that comes and goes takes the note away and brings it back, and nothing else is drawn for that', async () => {
  sessionStorage.setItem('td.slackAsked', '1')
  await openApp({ notices: [LOST], watcher: { state: 'idle', asks: true } })
  const before = drawn.count
  act(() => openQuestion())
  expect([screen.getAllByRole('dialog').length, note()]).toEqual([1, null])
  act(() => questionStore.setState({ open: false }))
  expect([said(), drawn.count - before]).toEqual([LOST, 0])
})

describe('the way out of a note', () => {
  const start = (): HTMLElement => screen.getByRole('button', { name: 'New ticket' })
  /** As Tab and a mouse do it: the focus comes from somewhere. */
  const enter = (from: HTMLElement, to: HTMLElement): void => {
    act(() => from.focus())
    act(() => to.focus())
    expect(document.activeElement).toBe(to)
  }

  it.each(['Escape', 'Dismiss'])('%s closes it, and the focus goes back to where it was', async (way) => {
    await openApp({ notices: [LOST] })
    enter(start(), inNote('Open Settings'))
    // Within the note it has come from nowhere else.
    act(() => inNote('Dismiss').focus())
    await act(async () => void (way === 'Escape' ? fireEvent.keyDown(inNote('Dismiss'), { key: 'Escape' }) : fireEvent.click(inNote('Dismiss'))))
    expect(note()).toBeNull()
    expect(document.activeElement).toBe(start())
  })

  it.each([true, false])('from the other end of the page, where it comes from nowhere (by the keyboard: %s)', async (byKey) => {
    await openApp({ notices: [LOST] })
    const matches = Element.prototype.matches
    vi.spyOn(Element.prototype, 'matches').mockImplementation(function (this: Element, selector) {
      return selector === ':focus-visible' ? byKey : matches.call(this, selector)
    })
    act(() => start().focus())
    act(() => start().blur())
    act(() => inNote('Dismiss').focus())
    await press(inNote('Dismiss'))
    vi.restoreAllMocks()
    expect(document.activeElement).toBe(byKey ? start() : document.body)
  })

  it('Esc in it is for it alone: a helper card that is open stays', () => {
    const closed = vi.fn()
    const dismissed = vi.fn()
    render(
      <>
        <HelperDetail node={deriveAgentTree([])[0]!} events={[]} onClose={closed} placement="overlay" />
        <Toast text="One." urgent={false} onDismiss={dismissed} />
      </>
    )
    fireEvent.keyDown(inNote('Dismiss'), { key: 'Escape' })
    expect([dismissed.mock.calls.length, closed.mock.calls.length]).toEqual([1, 0])
    // Anywhere else on the page the key is for the card.
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect([dismissed.mock.calls.length, closed.mock.calls.length]).toEqual([1, 1])
  })

  describe.each<[string, () => void, () => void]>([
    ['the question about Slack', () => openQuestion(), () => questionStore.setState({ open: false })],
    ['the tour', () => tourStore.setState({ open: true, step: 0 }), () => tourStore.setState({ open: false })]
  ])('when %s opens by itself over it', (_which, open, close) => {
    beforeEach(() => sessionStorage.setItem('td.slackAsked', '1'))
    const app = { notices: [LOST], watcher: { state: 'idle', asks: true } } as const

    it('the focus goes back to where it was before the note, which is a new one by then', async () => {
      await openApp({ ...app, notices: [...app.notices] })
      enter(start(), inNote('Open Settings'))
      act(() => inNote('Dismiss').focus())
      act(open)
      expect([note(), screen.getByRole('dialog').contains(document.activeElement)]).toEqual([null, true])
      act(close)
      expect(said()).toBe(LOST)
      expect(document.activeElement).toBe(start())
    })

    it('also when it came into the note from nowhere', async () => {
      await openApp({ ...app, notices: [...app.notices] })
      act(() => start().focus())
      act(() => start().blur())
      act(() => inNote('Dismiss').focus())
      act(open)
      act(close)
      expect(document.activeElement).toBe(start())
    })
  })

  it('also when another note comes in its place', async () => {
    await openApp({ notices: [LOST, LOST_TOO] })
    enter(start(), inNote('Dismiss'))
    await act(async () => void fireEvent.keyDown(inNote('Dismiss'), { key: 'Escape' }))
    expect(said()).toBe(LOST_TOO)
    expect(document.activeElement).toBe(start())
  })

  it('Esc anywhere else leaves it: in a terminal the key is for Claude', async () => {
    await openApp({ notices: [LOST] })
    act(() => start().focus())
    fireEvent.keyDown(start(), { key: 'Escape' })
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(said()).toBe(LOST)
    // Nor does any other key close it.
    fireEvent.keyDown(inNote('Dismiss'), { key: 'a' })
    expect(said()).toBe(LOST)
  })
})

describe('the note about merged tickets', () => {
  const slack = (id: string, author: string, text: string, over: Partial<Ticket> = {}): Ticket => slackTicket([asks(author, text)], {}, { id, key: id, ...over })
  const REST = 'SLACK-2 and SLACK-3 into SLACK-1, SLACK-4 into PAY-412. The tickets folder from before is kept as tickets.bak-1.'
  const SHORT = 'Merged 3 duplicate Slack tickets into the ones they belong to. Nothing was deleted.'
  const tickets = [
    slack('SLACK-1', 'Jane Doe', 'can you check the refunds?'),
    slack('SLACK-2', 'Jane Doe', 'any news on the refunds?', { mergedInto: 'SLACK-1' }),
    slack('SLACK-3', 'Ann Poe', 'same here', { mergedInto: 'SLACK-1' }),
    slackTicket([asks('Eva Orr', 'who reviews PAY-412?')], { channelId: 'C0LINKED0', permalink: slackLink(SENT, 'C0LINKED0') }, { id: 'SLACK-4', key: 'SLACK-4', mergedInto: 'id-of-pay' }),
    // Merged in an earlier launch, so it is not in this note.
    slack('SLACK-5', 'Eva Orr', 'long ago', { mergedInto: 'SLACK-1' }),
    withThreads(ticket('id-of-pay', { source: 'jira', key: 'PAY-412', title: 'Refund retries' }), [asks('Eva Orr', 'who reviews PAY-412?')])
  ]
  const lines = (): string[] => [...(note()?.querySelectorAll('.toast-merged p') ?? [])].map((p) => p.textContent?.replace(/\s+/g, ' ').trim() ?? '')

  it('is short, and "Show which" unfolds keys and names; Settings has all of it', async () => {
    await openApp({ tickets, notices: [`${SHORT} ${REST}`] })
    expect(said()).toBe(SHORT)
    expect([note()?.textContent?.includes('SLACK-'), lines()]).toEqual([false, []])
    const more = inNote('Show which')
    expect(more.getAttribute('aria-expanded')).toBe('false')
    await press(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(lines()).toEqual([
      'SLACK-1 Jane Doe: can you check the refunds?',
      'with SLACK-2 Jane Doe: any news on the refunds?',
      'with SLACK-3 Ann Poe: same here',
      'PAY-412 Refund retries',
      'with SLACK-4 Eva Orr: who reviews PAY-412?'
    ])
    expect(document.getElementById(more.getAttribute('aria-controls') ?? '')?.querySelector('.toast-merged')).not.toBeNull()
    await press(more)
    expect(lines()).toEqual([])
    await press(inNote('Open Settings'))
    expect(within(await screen.findByRole('group', { name: 'Notices about your files' })).getByRole('status').textContent).toBe(`${SHORT} ${REST}`)
    expect(note()).toBeNull()
  })

  it('what is unfolded is no part of what is announced', async () => {
    await openApp({ tickets, notices: [`${SHORT} ${REST}`] })
    await press(inNote('Show which'))
    expect(within(note() as HTMLElement).getByRole('alert').textContent).toBe(SHORT)
  })

  it('without the tickets it speaks of there is nothing to unfold, and one with other words is shown whole', async () => {
    await openApp({ tickets: [ticket('A')], notices: [`${SHORT} ${REST}`] })
    expect([said(), within(note() as HTMLElement).queryByRole('button', { name: 'Show which' })]).toEqual([SHORT, null])
    cleanup()
    sessionStorage.clear()
    useUi.setState(useUi.getInitialState(), true)
    await openApp({ tickets, notices: ['Merged in some other way.'] })
    expect(said()).toBe('Merged in some other way.')
  })
})
