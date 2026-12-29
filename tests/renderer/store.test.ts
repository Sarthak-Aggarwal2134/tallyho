import { beforeEach, describe, expect, it } from 'vitest'
import type { TdEvent } from '@shared/events'
import { defaultAppearance, defaultSettings, type Appearance, type Settings } from '@shared/settings'
import { deriveStatus } from '@shared/status'
import type { Ticket } from '@shared/ticket'
import { oneOfEachKind } from '../shared/fixture'
import { clampSideWidth, MIN_DRAWER, MIN_SIDE, nextNeedsYou, queueEvent, selectFlipFace, selectFolded, selectStatus, setStatusDeriver, useUi, waitingSince } from '../../src/renderer/src/store'

const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, sessionId: 's', text: 'hi', fromHelper: false })
const stop = (at: number): TdEvent => ({ kind: 'turn-stop', at, sessionId: 's', backgroundTasks: [] })
const perm = (at: number): TdEvent => ({ kind: 'permission-request', at, sessionId: 's' })

beforeEach(() => {
  setStatusDeriver(null)
  localStorage.clear()
  useUi.setState(useUi.getInitialState(), true)
})

describe('ui store', () => {
  it('appendEvent keeps events ordered by time even when they arrive late', () => {
    const { appendEvent } = useUi.getState()
    appendEvent('t', prompt(1))
    appendEvent('t', stop(3))
    appendEvent('t', perm(2))
    expect(useUi.getState().events['t']?.map((e) => e.at)).toEqual([1, 2, 3])
  })

  it('selectStatus follows deriveStatus', () => {
    const { appendEvent } = useUi.getState()
    expect(selectStatus(useUi.getState(), 't')).toBe('not-started')
    appendEvent('t', prompt(1))
    expect(selectStatus(useUi.getState(), 't')).toBe('working')
    appendEvent('t', stop(2))
    expect(selectStatus(useUi.getState(), 't')).toBe('your-turn')
    appendEvent('t', perm(3))
    expect(selectStatus(useUi.getState(), 't')).toBe('needs-you')
  })

  it('setEvents merges history with live events that arrived first, without duplicates', () => {
    const { appendEvent, setEvents } = useUi.getState()
    appendEvent('t', stop(2))
    setEvents('t', [prompt(1), stop(2)])
    expect(useUi.getState().events['t']?.map((e) => e.kind)).toEqual(['prompt', 'turn-stop'])
  })

  it('persists the tab and a clamped drawer height', () => {
    const { setTab, setDrawerHeight } = useUi.getState()
    setTab('graph')
    setDrawerHeight(10)
    expect(localStorage.getItem('td.tab')).toBe('graph')
    expect(useUi.getState().drawerHeight).toBe(MIN_DRAWER)
    setDrawerHeight(100000)
    expect(useUi.getState().drawerHeight).toBe(Math.floor(window.innerHeight * 0.8))
  })

  it('keeps a newer live ticket when an older list arrives', () => {
    const base = { id: 'a', source: 'manual' as const, key: 'TD-1', title: 'x', createdAt: 1, done: false }
    useUi.getState().upsertTicket({ ...base, updatedAt: 5, title: 'new' })
    useUi.getState().setTickets([{ ...base, updatedAt: 2 }])
    expect(useUi.getState().tickets['a']?.title).toBe('new')
  })

  it('keeps a ticket that was pushed before the list arrived, which does not have it yet', () => {
    const ticket = (id: string) => ({ id, source: 'slack' as const, key: id, title: id, createdAt: 1, updatedAt: 1, done: false })
    const ui = useUi.getState()
    ui.upsertTicket(ticket('new'))
    ui.setTickets([ticket('old')])
    expect(Object.keys(useUi.getState().tickets).sort()).toEqual(['new', 'old'])
  })

  describe('a ticket that went into another one', () => {
    const thread = { channel: '#x', author: 'Jane Doe', permalink: 'https://x.slack.com/archives/C0123ABCD/p1700000001000100', threadTs: '1700000001.000100', channelId: 'C0123ABCD' }
    const own: Ticket = { id: 'S', source: 'slack', key: 'SLACK-1', title: 'the export fails', slack: thread, createdAt: 1, updatedAt: 5, done: false }
    const jira: Ticket = { id: 'J', source: 'jira', key: 'ABC-1', title: 'Export', createdAt: 1, updatedAt: 1, done: false }
    const host: Ticket = { ...jira, linked: [thread], updatedAt: 5 }
    const gone: Ticket = { ...own, mergedInto: 'J' }
    const shown = (): string[] => Object.keys(useUi.getState().tickets).sort()

    it('leaves every list while the window is open, and the selection goes along', () => {
      const ui = useUi.getState()
      ui.setTickets([own, jira])
      ui.select('S')
      ui.upsertTicket(host)
      expect([shown(), useUi.getState().selectedId]).toEqual([['J', 'S'], 'S'])
      ui.upsertTicket(gone)
      expect([shown(), useUi.getState().selectedId]).toEqual([['J'], 'J'])
    })

    it('does not come back with a list that was read before the merge, whose end came first', () => {
      const ui = useUi.getState()
      ui.upsertTicket(host)
      ui.upsertTicket(gone)
      ui.setTickets([own, jira])
      expect(shown()).toEqual(['J'])
      expect(useUi.getState().tickets['J']?.linked).toHaveLength(1)
    })

    it('nor when the merge took the time of both, so that neither is newer than in that list', () => {
      const ui = useUi.getState()
      const same = { ...jira, updatedAt: 5 }
      ui.upsertTicket({ ...same, linked: [thread] })
      ui.upsertTicket(gone)
      ui.setTickets([own, same])
      expect(shown()).toEqual(['J'])
      expect(useUi.getState().tickets['J']?.linked).toHaveLength(1)
    })

    it('its id still leads to the other one, also after a reload, whose list has both', () => {
      const ui = useUi.getState()
      ui.setTickets([host, gone])
      expect(shown()).toEqual(['J'])
      ui.select('S')
      expect(useUi.getState().selectedId).toBe('J')
      ui.select(null)
      ui.showTerminal('S')
      expect(useUi.getState().selectedId).toBe('J')
      ui.select('unknown')
      expect(useUi.getState().selectedId).toBe('unknown')
    })

    it('a selection made before the list came goes along too', () => {
      const ui = useUi.getState()
      ui.select('S')
      ui.setTickets([host, gone])
      expect(useUi.getState().selectedId).toBe('J')
    })

    it('is a normal ticket while the other one is not there or does not have its thread, and when it gets its own back', () => {
      const ui = useUi.getState()
      ui.setTickets([gone])
      expect(shown()).toEqual(['S'])
      ui.upsertTicket(jira)
      expect(shown()).toEqual(['J', 'S'])
      ui.upsertTicket(host)
      expect(shown()).toEqual(['J'])
      ui.upsertTicket({ ...own, ownTicket: true, updatedAt: 9 })
      expect(shown()).toEqual(['J', 'S'])
    })

    it('is not counted among those that need you', () => {
      const ui = useUi.getState()
      ui.setTickets([host, gone])
      ui.appendEvent('S', perm(1))
      expect(nextNeedsYou(useUi.getState(), null)).toBeNull()
    })
  })

  it('recomputes status only for the ticket that received events', () => {
    const { appendEvent } = useUi.getState()
    appendEvent('a', prompt(1))
    appendEvent('b', prompt(1))
    const seen: number[] = []
    setStatusDeriver((events) => {
      seen.push(events.length)
      return deriveStatus(events)
    })
    appendEvent('a', stop(2))
    expect(seen).toEqual([2])
    expect(selectStatus(useUi.getState(), 'a')).toBe('your-turn')
    expect(selectStatus(useUi.getState(), 'b')).toBe('working')
  })

  it('applies a thousand queued events in one store update', async () => {
    let updates = 0
    const off = useUi.subscribe(() => updates++)
    for (let i = 1; i <= 1000; i++) queueEvent('t', prompt(i))
    await new Promise((r) => setTimeout(r, 100))
    off()
    expect(updates).toBe(1)
    expect(useUi.getState().events['t']).toHaveLength(1000)
  })

  it('shows a ticket with a session that is not running as ended, whatever its events say', () => {
    const t = { id: 't', source: 'manual' as const, key: 'TD-1', title: 'x', createdAt: 1, updatedAt: 1, done: false, sessionId: 'sid' }
    useUi.getState().upsertTicket(t)
    useUi.getState().appendEvent('t', stop(1))
    expect(selectStatus(useUi.getState(), 't')).toBe('your-turn') // running set not known yet
    useUi.getState().setRunning(['t'])
    expect(selectStatus(useUi.getState(), 't')).toBe('your-turn')
    useUi.getState().setRunning([])
    expect(selectStatus(useUi.getState(), 't')).toBe('ended')
  })
})

describe('terminal collapse (spec §5.0 "Terminal")', () => {
  const settings = (layout: Appearance['layout']): Settings => ({ ...defaultSettings, appearance: { ...defaultAppearance, layout } })

  it('toggles and sets the collapsed bar', () => {
    expect(useUi.getState().terminalCollapsed).toBe(false)
    useUi.getState().toggleTerminalCollapsed()
    expect(useUi.getState().terminalCollapsed).toBe(true)
    useUi.getState().setTerminalCollapsed(false)
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it('folds on the Why tab in Dashboard first, and opens again on leaving it', () => {
    const ui = (): ReturnType<typeof useUi.getState> => useUi.getState()
    ui().setTab('agents')
    ui().setTab('why')
    expect(ui().terminalCollapsed).toBe(true)
    ui().setTab('testing')
    expect(ui().terminalCollapsed).toBe(false)
  })

  describe('and on Graph while it shows the board or the story', () => {
    const ui = (): ReturnType<typeof useUi.getState> => useUi.getState()
    const shows = (graphPage: Appearance['graphPage'], layout: Appearance['layout'] = 'dashboard-first'): void =>
      ui().setSettings({ ...defaultSettings, appearance: { ...defaultAppearance, layout, graphPage } })
    beforeEach(() => ui().setTab('agents'))

    it('with the same way back', () => {
      ui().setTab('graph')
      expect(ui()).toMatchObject({ terminalCollapsed: true, foldedByTab: true })
      ui().setTab('why')
      expect(ui()).toMatchObject({ terminalCollapsed: true, foldedByTab: true })
      ui().setTab('agents')
      expect(ui().terminalCollapsed).toBe(false)
    })

    it('and leaves it as the user wants it, also on the way to Why', () => {
      ui().setTab('graph')
      ui().toggleTerminalCollapsed()
      expect(ui().terminalCollapsed).toBe(false)
      ui().setTab('why')
      expect(ui().terminalCollapsed).toBe(false)
      ui().setTab('agents')
      ui().setTerminalCollapsed(true)
      ui().setTab('graph')
      ui().setTab('agents')
      expect(ui().terminalCollapsed).toBe(true)
    })

    it('but not for every function, and the switch between them folds and opens like a tab', () => {
      shows('functions')
      ui().setTab('graph')
      expect(ui().terminalCollapsed).toBe(false)
      for (const page of ['board', 'story'] as const) {
        shows(page)
        expect(ui()).toMatchObject({ terminalCollapsed: true, foldedByTab: true })
      }
      shows('functions')
      expect(ui()).toMatchObject({ terminalCollapsed: false, foldedByTab: false })
    })

    it('nor in the other layouts', () => {
      shows('board', 'side-by-side')
      ui().setTab('graph')
      expect(ui().terminalCollapsed).toBe(false)
    })
  })

  it('leaves the choice alone once the user toggles it on the Why tab, or had folded it already', () => {
    const ui = (): ReturnType<typeof useUi.getState> => useUi.getState()
    ui().setTab('agents')
    ui().setTab('why')
    ui().toggleTerminalCollapsed() // opened by hand on Why
    ui().setTab('agents')
    expect(ui().terminalCollapsed).toBe(false)
    ui().setTab('why')
    expect(ui().terminalCollapsed).toBe(true)
    ui().toggleTerminalCollapsed()
    ui().toggleTerminalCollapsed() // folded again by hand: it stays folded
    ui().setTab('agents')
    expect(ui().terminalCollapsed).toBe(true)
    ui().setTab('why')
    ui().setTab('graph')
    expect(ui().terminalCollapsed).toBe(true)
  })

  it('does not fold on the Why tab in the other layouts', () => {
    useUi.getState().setSettings(settings('side-by-side'))
    useUi.getState().setTab('agents')
    useUi.getState().setTab('why')
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it('a saved layout other than Dashboard first undoes the Why fold the app started with', () => {
    // Started on Why before the saved layout was known: folded as Dashboard first would be.
    useUi.setState({ tab: 'why', terminalCollapsed: true, foldedByTab: true })
    useUi.getState().setSettings(settings('side-by-side'))
    expect(useUi.getState().terminalCollapsed).toBe(false)
    expect(useUi.getState().foldedByTab).toBe(false)
    // Back to Dashboard first on the Why tab: folded again, and opened again on leaving the tab.
    useUi.getState().setSettings(settings('dashboard-first'))
    expect(useUi.getState().terminalCollapsed).toBe(true)
    useUi.getState().setTab('agents')
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it('a layout switch leaves a fold the user made alone', () => {
    useUi.getState().setSettings(settings('dashboard-first'))
    useUi.getState().setTerminalCollapsed(true)
    useUi.getState().setSettings(settings('side-by-side'))
    expect(useUi.getState().terminalCollapsed).toBe(true)
    // Saving something else (a theme) is not a layout switch.
    useUi.getState().setTab('why')
    useUi.getState().setTerminalCollapsed(false)
    useUi.getState().setSettings({ ...settings('side-by-side'), terminalKeepDark: true })
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })
})

describe('layouts in the store (spec §5.2)', () => {
  it('Flip starts on the dashboard; toggleFlipView switches faces', () => {
    expect(useUi.getState().flipView).toBe('dashboard')
    useUi.getState().toggleFlipView()
    expect(useUi.getState().flipView).toBe('terminal')
    useUi.getState().toggleFlipView()
    expect(useUi.getState().flipView).toBe('dashboard')
  })

  it('Settings and Worktrees show the dashboard face, and the face toggle never leaves them', () => {
    useUi.getState().setFlipView('terminal')
    useUi.getState().setView('settings')
    expect(useUi.getState().flipView).toBe('dashboard')
    // Leaving Settings would drop its unsaved edits: the toggle (⌘J) does nothing outside the tickets view.
    useUi.getState().toggleFlipView()
    expect(useUi.getState().view).toBe('settings')
    expect(useUi.getState().flipView).toBe('dashboard')
    useUi.getState().setView('worktrees')
    useUi.getState().toggleFlipView()
    expect(useUi.getState().view).toBe('worktrees')
    expect(useUi.getState().flipView).toBe('dashboard')
    // The terminal face itself only ever shows in the tickets view.
    useUi.getState().setFlipView('terminal')
    expect(useUi.getState().view).toBe('dashboard')
  })

  it('showTerminal opens the fold, or the terminal face in Flip', () => {
    useUi.getState().setTerminalCollapsed(true)
    useUi.getState().showTerminal()
    expect(useUi.getState().terminalCollapsed).toBe(false)
    useUi.getState().setSettings({ ...defaultSettings, appearance: { ...defaultAppearance, layout: 'flip' } })
    useUi.getState().showTerminal()
    expect(useUi.getState().flipView).toBe('terminal')
  })

  it('clamps the Side by side column between 320 px and 70 % of the panel, and persists it', () => {
    expect(MIN_SIDE).toBe(320)
    expect(clampSideWidth(100, 1000)).toBe(320)
    expect(clampSideWidth(900, 1000)).toBe(700)
    expect(clampSideWidth(512.4, 1000)).toBe(512)
    // A panel too narrow for both bounds keeps the minimum.
    expect(clampSideWidth(500, 400)).toBe(320)
    useUi.getState().setSideWidth(900, 1000)
    expect(useUi.getState().sideWidth).toBe(700)
    expect(localStorage.getItem('td.sideWidth')).toBe('700')
  })
})

describe('the start-up mark (review I3)', () => {
  it('is set on Start or Resume and cleared by hand, when the process goes away, or when the session ends', () => {
    const ui = (): ReturnType<typeof useUi.getState> => useUi.getState()
    ui().markStarting('t')
    expect(ui().startingSince['t']).toBeTypeOf('number')
    ui().clearStarting('t')
    expect(ui().startingSince['t']).toBeUndefined()

    // A process that started and then exited before writing anything.
    ui().setRunning([])
    ui().markStarting('t')
    ui().setRunning(['t'])
    expect(ui().startingSince['t']).toBeTypeOf('number')
    ui().setRunning([])
    expect(ui().startingSince['t']).toBeUndefined()

    ui().markStarting('t')
    ui().appendEvent('t', { kind: 'session-end', at: 1, sessionId: 's', reason: 'other' })
    expect(ui().startingSince['t']).toBeUndefined()
  })

  it('clearing a ticket that is not starting changes nothing', () => {
    const before = useUi.getState().startingSince
    useUi.getState().clearStarting('nope')
    expect(useUi.getState().startingSince).toBe(before)
  })
})

describe('why a Start or Resume failed', () => {
  const ui = (): ReturnType<typeof useUi.getState> => useUi.getState()

  it('is kept per ticket, ends the start-up view, and goes when it is dismissed or tried again', () => {
    ui().markStarting('a')
    ui().markStarting('b')
    ui().setStartProblem('a', { message: 'No', options: { mode: 'no-copy' } })
    ui().setStartProblem('b', { message: 'Gone' })
    expect(ui().startProblem).toEqual({ a: { message: 'No', options: { mode: 'no-copy' } }, b: { message: 'Gone' } })
    expect(ui().startingSince).toEqual({})

    ui().setStartProblem('a', null)
    expect(ui().startProblem).toEqual({ b: { message: 'Gone' } })
    ui().markStarting('b')
    expect(ui().startProblem).toEqual({})
    expect(ui().startingSince['b']).toBeTypeOf('number')
  })

  it('goes when its session comes up, and not because another one does or its own is gone', () => {
    ui().setRunning(['a'])
    ui().setStartProblem('a', { message: 'No' })
    ui().setRunning(['a', 'b'])
    ui().setRunning(['b'])
    expect(ui().startProblem).toEqual({ a: { message: 'No' } })
    ui().setRunning(['a', 'b'])
    expect(ui().startProblem).toEqual({})
  })
})

describe('showTerminal(ticketId) (Ruling P20) and the next ticket that needs you', () => {
  const layoutSettings = (layout: Appearance['layout']): Settings => ({ ...defaultSettings, appearance: { ...defaultAppearance, layout } })
  const ticket = (id: string, updatedAt: number, done = false) => ({ id, source: 'manual' as const, key: id.toUpperCase(), title: id, createdAt: 1, updatedAt, done })

  it('selects the ticket and unfolds the terminal in Dashboard first and Side by side', () => {
    for (const layout of ['dashboard-first', 'side-by-side'] as const) {
      useUi.setState(useUi.getInitialState(), true)
      useUi.getState().setSettings(layoutSettings(layout))
      useUi.getState().setTerminalCollapsed(true)
      useUi.getState().setView('settings')
      useUi.getState().showTerminal('t1')
      expect(useUi.getState().selectedId).toBe('t1')
      expect(useUi.getState().terminalCollapsed).toBe(false)
      expect(useUi.getState().view).toBe('dashboard')
    }
  })

  it('switches to the Claude Code face in Flip', () => {
    useUi.getState().setSettings(layoutSettings('flip'))
    useUi.getState().showTerminal('t1')
    expect(useUi.getState().flipView).toBe('terminal')
    expect(useUi.getState().selectedId).toBe('t1')
  })

  it('with no ticket it only opens the terminal', () => {
    useUi.getState().select('keep')
    useUi.getState().setTerminalCollapsed(true)
    useUi.getState().showTerminal()
    expect(useUi.getState().selectedId).toBe('keep')
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it('nextNeedsYou goes round the needs-you tickets, leaving out done ones and the watcher', () => {
    const ui = useUi.getState()
    ui.setTickets([ticket('a', 1), ticket('b', 2), ticket('c', 3, true), ticket('d', 4), ticket('watcher', 5)])
    for (const id of ['a', 'b', 'c', 'd', 'watcher']) ui.appendEvent(id, perm(1))
    ui.appendEvent('d', stop(2))
    expect(nextNeedsYou(useUi.getState(), null)).toBe('a')
    expect(nextNeedsYou(useUi.getState(), 'a')).toBe('b')
    expect(nextNeedsYou(useUi.getState(), 'b')).toBe('a')
    expect(nextNeedsYou(useUi.getState(), 'zzz')).toBe('a')
    ui.appendEvent('a', stop(3))
    ui.appendEvent('b', stop(3))
    expect(nextNeedsYou(useUi.getState(), 'a')).toBeNull()
  })

  it('goes to the ticket whose question has waited longest, whenever the ticket itself last changed', () => {
    const ui = useUi.getState()
    ui.setTickets([ticket('a', 1), ticket('b', 5), ticket('c', 3)])
    ui.appendEvent('b', perm(10))
    ui.appendEvent('c', perm(30))
    ui.appendEvent('a', perm(60))
    expect(nextNeedsYou(useUi.getState(), null)).toBe('b')
    expect(nextNeedsYou(useUi.getState(), 'b')).toBe('c')
    expect(nextNeedsYou(useUi.getState(), 'c')).toBe('a')
    expect(nextNeedsYou(useUi.getState(), 'a')).toBe('b')
    // b was answered and has asked again: the others have waited longer by now.
    ui.appendEvent('b', stop(70))
    ui.appendEvent('b', perm(80))
    expect(nextNeedsYou(useUi.getState(), null)).toBe('c')
  })
})

describe('waitingSince', () => {
  const s = { sessionId: 's' }
  const asks = (at: number, tool?: string, agentId?: string): TdEvent => ({ kind: 'permission-request', at, ...s, ...(tool && { tool }), ...(agentId && { agentId }) })
  const start = (at: number, id: string, tool: string, agentId?: string): TdEvent => ({ kind: 'tool-start', at, ...s, toolUseId: id, tool, input: {}, ...(agentId && { agentId, agentType: 'general-purpose' }) })
  const end = (at: number, id: string, tool: string, agentId?: string): TdEvent => ({ kind: 'tool-end', at, ...s, toolUseId: id, tool, ...(agentId && { agentId, agentType: 'general-purpose' }) })
  const reminder = (at: number): TdEvent => ({ kind: 'notification', at, ...s, notificationType: 'permission_prompt' })

  it.each(Object.values(oneOfEachKind).map((e) => [e.kind, e] as const))('knows whether a %s event asks something, as the status does', (_kind, e) => {
    expect(waitingSince([e])).toBe(deriveStatus([e]) === 'needs-you' ? e.at : undefined)
  })

  it.each<[string, number | undefined, TdEvent[]]>([
    ['nothing was asked', undefined, [prompt(1), start(2, 'u', 'Read'), end(3, 'u', 'Read')]],
    ['the question is answered', undefined, [prompt(1), start(2, 'u', 'Bash'), asks(3, 'Bash'), end(9, 'u', 'Bash')]],
    ['one is open, with a reminder and other work after it', 3, [prompt(1), start(2, 'u', 'Bash'), asks(3, 'Bash'), reminder(9), start(10, 'h', 'Read', 'h1')]],
    ['one is open, and a message was sent meanwhile', 3, [prompt(1), start(2, 'u', 'Bash'), asks(3, 'Bash'), prompt(9)]],
    ['the first was answered, and it has asked again', 8, [prompt(1), start(2, 'u', 'Bash'), asks(3, 'Bash'), end(6, 'u', 'Bash'), start(7, 'v', 'Edit'), asks(8, 'Edit')]],
    ['two helpers asked, and both wait', 4, [prompt(1), start(2, 'u', 'Bash', 'h1'), start(3, 'v', 'Bash', 'h2'), asks(4, 'Bash', 'h1'), asks(5, 'Bash', 'h2')]],
    ['two helpers asked, and the first was answered', 5, [prompt(1), start(2, 'u', 'Bash', 'h1'), start(3, 'v', 'Bash', 'h2'), asks(4, 'Bash', 'h1'), asks(5, 'Bash', 'h2'), end(6, 'u', 'Bash', 'h1')]],
    ['a notification is the only sign of it', 5, [prompt(1), reminder(5), reminder(65)]],
    ['an MCP server asks', 4, [prompt(1), { kind: 'elicitation', at: 4, ...s }]]
  ])('%s', (_n, since, events) => {
    expect(waitingSince(events)).toBe(since)
  })
})

describe('the terminal of a ticket without a session', () => {
  const layoutSettings = (layout: Appearance['layout']): Settings => ({ ...defaultSettings, appearance: { ...defaultAppearance, layout } })
  const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: id, createdAt: 1, updatedAt: 1, done: false, ...over })
  const ui = (): ReturnType<typeof useUi.getState> => useUi.getState()
  const open = (layout: Appearance['layout'] = 'dashboard-first'): void => {
    ui().setTab('agents')
    ui().setSettings(layoutSettings(layout))
    ui().setTickets([ticket('new'), ticket('other'), ticket('at-work', { sessionId: 's' })])
    ui().setRunning(['at-work'])
    ui().select('new')
  }

  it('is folded, and that of one with a session stays as the user left it', () => {
    open()
    expect(selectFolded(ui())).toBe(true)
    ui().select('at-work')
    expect(selectFolded(ui())).toBe(false)
    ui().toggleTerminalCollapsed()
    expect(selectFolded(ui())).toBe(true)
    ui().toggleTerminalCollapsed()
    ui().select('new')
    expect(selectFolded(ui())).toBe(true)
  })

  it.each<[string, () => void]>([
    ['the bar', () => ui().setTerminalCollapsed(false)],
    ['the shortcut', () => ui().toggleTerminalCollapsed()],
    ['"Open the terminal"', () => ui().showTerminal()]
  ])('opened by hand with %s it stays open, for this ticket alone, until it is folded by hand', (_name, press) => {
    open()
    press()
    expect(selectFolded(ui())).toBe(false)
    ui().select('other')
    expect(selectFolded(ui())).toBe(true)
    ui().select('new')
    expect(selectFolded(ui())).toBe(false)
    ui().toggleTerminalCollapsed()
    expect(selectFolded(ui())).toBe(true)
    // None of it is what the user wants of a session's terminal.
    expect(ui().terminalCollapsed).toBe(false)
  })

  it('opens for a start, stays for the reason when that fails, and folds again when that is dismissed', () => {
    open()
    ui().markStarting('new')
    expect(selectFolded(ui())).toBe(false)
    ui().setStartProblem('new', { message: 'no' })
    expect(selectFolded(ui())).toBe(false)
    ui().setStartProblem('new', null)
    expect(selectFolded(ui())).toBe(true)
    // A first start runs before main has answered with its session.
    ui().setRunning(['new'])
    expect(selectFolded(ui())).toBe(false)
  })

  it('"Why / Impact" folds that of a session, and not one that was opened by hand here, wherever the tab was chosen', () => {
    open()
    ui().toggleTerminalCollapsed()
    ui().select('at-work')
    ui().setTab('why')
    expect(selectFolded(ui())).toBe(true)
    // This one opens on what it says, though Why is still the last tab.
    ui().select('new')
    expect(selectFolded(ui())).toBe(false)
    ui().toggleTerminalCollapsed()
    ui().toggleTerminalCollapsed()
    ui().select('at-work')
    expect(selectFolded(ui())).toBe(true)
    ui().setTab('agents')
    expect(selectFolded(ui())).toBe(false)
  })

  it('in Flip the page is shown, though the terminal was on the ticket before', () => {
    open('flip')
    ui().select('at-work')
    ui().setFlipView('terminal')
    ui().select('new')
    expect(selectFlipFace(ui())).toBe('dashboard')
    ui().select('at-work')
    expect(selectFlipFace(ui())).toBe('terminal')
    ui().select('new')
    ui().toggleFlipView()
    expect(selectFlipFace(ui())).toBe('terminal')
    ui().select('other')
    expect(selectFlipFace(ui())).toBe('dashboard')
    ui().select('new')
    ui().toggleFlipView()
    expect(selectFlipFace(ui())).toBe('dashboard')
    // Settings stand in the place of the page, never behind the terminal.
    ui().toggleFlipView()
    ui().setView('settings')
    expect(selectFlipFace(ui())).toBe('dashboard')
  })

  it('keeps the height and the width that the user has set', () => {
    open()
    ui().setDrawerHeight(333)
    ui().setSideWidth(444, 1000)
    ui().toggleTerminalCollapsed()
    ui().toggleTerminalCollapsed()
    ui().select('at-work')
    expect([ui().drawerHeight, ui().sideWidth]).toEqual([333, 444])
  })
})
