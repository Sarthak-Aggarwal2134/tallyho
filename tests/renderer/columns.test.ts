import { beforeEach, describe, expect, it } from 'vitest'
import { defaultSettings } from '@shared/settings'
import { WATCHER_TICKET_ID, type Ticket } from '@shared/ticket'
import { selectColumns, selectFlipFace, selectFolded, selectFolderPage, selectHasColumn, selectOpenTicket, selectTerminalInSight, together, useUi } from '../../src/renderer/src/store'
import { columnEdges, columnRoom, minColumn } from '../../src/renderer/src/terminal/columns'

const start = useUi.getState()
const ticket = (id: string, more: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: id, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...more })
const ui = () => useUi.getState()
/** For JetBrains Mono at 13 px, the default. */
const COLUMN = 501
const shown = (): string[] => selectColumns(ui())

beforeEach(() => {
  localStorage.clear()
  useUi.setState({ ...start, room: 3, settings: defaultSettings }, true)
  ui().setTickets([ticket('A'), ticket('B'), ticket('C'), ticket('D'), ticket('N', { sessionId: undefined }), ticket(WATCHER_TICKET_ID)])
  ui().select('A')
})

describe('which columns there are', () => {
  it('one ticket is the page as it always was, and no column', () => expect(shown()).toEqual([]))

  it('"Open beside" puts a ticket to the right of the active one, which stays active', () => {
    ui().openBeside('B')
    expect([shown(), ui().selectedId]).toEqual([['A', 'B'], 'A'])
    ui().openBeside('C')
    expect(shown()).toEqual(['A', 'C', 'B'])
  })
  it('without a ticket on the page it opens there', () => {
    ui().select(null)
    ui().openBeside('B')
    expect([shown(), ui().selectedId]).toEqual([[], 'B'])
  })
  it('it can be put at a place', () => {
    ui().openBeside('B', 0)
    expect(shown()).toEqual(['B', 'A'])
  })
  it('a ticket is there once: opened again, its column becomes the active one, and none changes its place', () => {
    ui().openBeside('B')
    ui().openBeside('B')
    expect([shown(), ui().selectedId, ui().beside]).toEqual([['A', 'B'], 'B', ['A']])
    ui().openBeside('B')
    expect(shown()).toEqual(['A', 'B'])
  })
  it('a ticket that is opened takes the active column, or the one it has already', () => {
    ui().openBeside('B')
    ui().select('C')
    expect([shown(), ui().selectedId]).toEqual([['C', 'B'], 'C'])
    ui().showTerminal('B')
    expect([shown(), ui().selectedId]).toEqual([['C', 'B'], 'B'])
  })
  it('there are never more than fit: the one goes that was not active for the longest time', () => {
    for (const id of ['B', 'C']) ui().openBeside(id)
    ui().select('B')
    ui().openBeside('D')
    expect(shown()).toEqual(['A', 'B', 'D'])
    useUi.setState({ room: 2 })
    ui().openBeside('C')
    expect(shown()).toEqual(['B', 'C'])
    expect(ui().beside).toEqual(['C'])
  })
  it('four where there is room for four, and a fifth takes the place of one', () => {
    useUi.setState({ room: 4 })
    for (const id of ['B', 'C', 'D']) ui().openBeside(id)
    expect(shown()).toEqual(['A', 'D', 'C', 'B'])
    ui().openBeside('N')
    expect(shown()).toEqual(['A', 'N', 'D', 'C'])
  })
  it('in a window with room for one, "Open beside" opens the ticket', () => {
    useUi.setState({ room: 1 })
    ui().openBeside('B')
    expect([shown(), ui().selectedId, ui().beside]).toEqual([[], 'B', []])
  })
})

describe('several at once, "Open beside each other"', () => {
  it('takes the place of what stood there, as many as fit, in their order; the first is the one at hand, and nobody is in its terminal', () => {
    ui().openBeside('B')
    useUi.setState({ edges: [0.4] })
    ui().openTogether(['D', 'C', 'B', 'N'])
    expect([shown(), ui().selectedId, ui().beside, ui().edges, ui().resting]).toEqual([['D', 'C', 'B'], 'D', ['C', 'B'], [], 'D'])
  })
  it('leads there from another page, and over the page that stood before the columns', () => {
    ui().openBeside('B')
    ui().setPageOpen(true)
    ui().openFolderPage('SHOP-100')
    ui().openTogether(['C', 'D'])
    expect([ui().view, ui().pageOpen, shown()]).toEqual(['dashboard', false, ['C', 'D']])
  })
  it('counts none that can be no column: the watcher, one in its own window, and the same one twice', () => {
    ui().setOut(['C'])
    ui().openTogether([WATCHER_TICKET_ID, 'B', 'C', 'B', 'D'])
    expect(shown()).toEqual(['B', 'D'])
  })
  it('with less than two of them, or no room for two, it changes nothing', () => {
    ui().openBeside('B')
    const before = ui()
    for (const ids of [[], ['C'], ['C', 'C']]) ui().openTogether(ids)
    expect(ui()).toBe(before)
    useUi.setState({ room: 1 })
    ui().openTogether(['C', 'D'])
    expect([ui().selectedId, ui().places]).toEqual(['A', ['A', 'B']])
  })
  it('says before which ones that would be, and which tickets lose their place, the one at hand first', () => {
    ui().setRunning(['A', 'C'])
    // The only one that is open has a place too.
    expect(together(ui(), ['C', 'D'], 3)).toEqual({ ids: ['C', 'D'], goes: ['A'], isAtWork: true })
    ui().openBeside('B')
    ui().openBeside('C')
    expect(together(ui(), ['D', 'N'], 3)).toEqual({ ids: ['D', 'N'], goes: ['A', 'C', 'B'], isAtWork: true })
    expect(together(ui(), ['A', 'D', 'C'], 3)).toEqual({ ids: ['A', 'D', 'C'], goes: ['B'], isAtWork: false })
    // Whether something runs is not known yet: then it may.
    useUi.setState({ running: null })
    expect(together(ui(), ['A', 'C'], 3)).toEqual({ ids: ['A', 'C'], goes: ['B'], isAtWork: true })
    // Less than two would change nothing, so nobody loses a place.
    expect(together(ui(), ['D'], 3)).toEqual({ ids: [], goes: [], isAtWork: false })
  })
  it('also those that wait: for a wider window, behind the watcher, or behind a ticket in its own window, which has a place too', () => {
    ui().setRunning(['A', 'B', 'C'])
    ui().openBeside('B')
    ui().openBeside('C')
    useUi.setState({ room: 2 })
    expect(together(ui(), ['D', 'N'], 2).goes).toEqual(['A', 'C', 'B'])
    ui().select(WATCHER_TICKET_ID)
    expect(together(ui(), ['D', 'N'], 2).goes).toEqual(['A', 'C', 'B'])
    ui().select('A')
    ui().setOut(['D'])
    ui().select('D')
    expect(together(ui(), ['A', 'N'], 2).goes).toEqual(['D', 'C', 'B'])
  })
  it('what it says is what then happens, in random worlds', () => {
    let seed = 5
    const next = (n: number): number => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n
    const all = ['A', 'B', 'C', 'D', 'N']
    const placesOf = (): string[] => [...new Set([ui().selectedId, ...ui().places])].filter((id): id is string => id !== null && id !== WATCHER_TICKET_ID)
    let lost = 0
    for (let i = 0; i < 2000; i++) {
      const id = all[next(5)]!
      ;[() => ui().select(id), () => ui().openBeside(id), () => ui().select(WATCHER_TICKET_ID), () => useUi.setState({ room: 1 + next(4) }), () => ui().setOut(next(2) ? [id] : []), () => ui().closeColumn(id)][next(6)]!()
      const wanted = all.filter(() => next(2) === 0)
      const before = placesOf()
      const { ids, goes } = together(ui(), wanted, ui().room)
      if (next(3) > 0) continue
      ui().openTogether(wanted)
      if (ids.length > 0) expect(ui().places).toEqual(ids)
      expect(goes.toSorted(), `${i}`).toEqual(before.filter((x) => !placesOf().includes(x)).toSorted())
      lost += goes.length
    }
    expect(lost).toBeGreaterThan(200)
  })
})

describe('closing', () => {
  it('an active column hands on to the one that was active before, but that one did not ask for the keyboard', () => {
    for (const id of ['B', 'C']) ui().openBeside(id)
    ui().select('B')
    ui().select('C')
    ui().closeColumn('C')
    expect([shown(), ui().selectedId, ui().resting]).toEqual([['A', 'B'], 'B', 'B'])
  })
  it('another column just goes', () => {
    ui().openBeside('B')
    ui().closeColumn('B')
    expect([shown(), ui().selectedId, ui().beside, ui().resting]).toEqual([[], 'A', [], null])
  })
  it('a ticket that was opened by hand asks for the keyboard again', () => {
    ui().openBeside('B')
    ui().closeColumn('A')
    ui().select('B')
    expect(ui().resting).toBeNull()
  })
})

describe('the room', () => {
  it('in a narrower window the active one stands alone, and the others come back with the room', () => {
    for (const id of ['B', 'C']) ui().openBeside(id)
    useUi.setState({ room: 1 })
    expect(shown()).toEqual([])
    useUi.setState({ room: 2 })
    expect(shown()).toEqual(['A', 'C'])
    // One of the two that are shown becomes active: the same two stay.
    ui().select('C')
    expect(shown()).toEqual(['A', 'C'])
    useUi.setState({ room: 3 })
    expect(shown()).toEqual(['A', 'C', 'B'])
  })
  it('has at least 60 characters of the terminal, in its font and size', () => {
    // JetBrains Mono at 11, 13 and 18 px, Fira Code at 13.
    expect([6.6, 7.8, 10.8, 8].map(minColumn)).toEqual([429, 501, 681, 513])
    // What xterm leaves of it for the text holds them, also where its rounding to whole pixels makes a character wider.
    for (const char of [6.6, 7.8, 7.8262, 8, 10.8]) for (const cols of [60, 81, 119]) expect(Math.floor((minColumn(char) - 32) / (Math.round(char * cols) / cols))).toBeGreaterThanOrEqual(60)
  })
  it('goes by the width that a column needs beside the list at its narrowest', () => {
    expect([899, 1275, 1276, 1440, 1776, 1777, 1920, 2277, 2278, 4000].map((width) => columnRoom(width, COLUMN))).toEqual([1, 1, 2, 2, 2, 3, 3, 3, 4, 4])
    // At 11 and 18 px.
    expect([1990, 2997, 2998].map((width, i) => columnRoom(width, i === 0 ? 429 : 681))).toEqual([4, 3, 4])
  })
  it('the list leaves the columns the room they need', () => {
    ui().setListWidth(500, 1440)
    expect(ui().listWidth).toBe(500)
    ui().openBeside('B')
    ui().setListWidth(500, 1440)
    expect(ui().listWidth).toBe(1440 - 54 - 2 * COLUMN)
  })
  it('the edges between them: equal at first, as they were dragged, and never too narrow for one', () => {
    expect(columnEdges(2, [], 1200, COLUMN)).toEqual([600])
    expect(columnEdges(3, [], 1800, COLUMN)).toEqual([600, 1200])
    expect(columnEdges(2, [0.45], 1200, COLUMN)).toEqual([540])
    expect(columnEdges(2, [0.1], 1200, COLUMN)).toEqual([COLUMN])
    expect(columnEdges(3, [0.8, 0.9], 1800, COLUMN)).toEqual([1800 - 2 * COLUMN, 1800 - COLUMN])
    expect(columnEdges(4, [], 2400, COLUMN)).toEqual([600, 1200, 1800])
    expect(columnEdges(4, [0.1, 0.15, 0.9], 2400, COLUMN)).toEqual([COLUMN, 2 * COLUMN, 2400 - COLUMN])
    // Of another number of columns: not of these.
    expect(columnEdges(3, [0.45], 1800, COLUMN)).toEqual([600, 1200])
  })
  it('an edge that is dragged is kept as a share, and all of them can be made equal again', () => {
    ui().openBeside('B')
    ui().setColumnEdge(0, 540, 1200)
    expect(ui().edges).toEqual([0.45])
    ui().resetColumnEdges()
    expect(ui().edges).toEqual([])
  })
  it('widths that were dragged are those of these columns: with one more or one less they are equal again', () => {
    for (const change of [() => ui().openBeside('C'), () => ui().closeColumn('B')]) {
      ui().openBeside('B')
      ui().setColumnEdge(0, 540, 1200)
      ui().select('A')
      expect(ui().edges).toEqual([0.45])
      change()
      expect(ui().edges).toEqual([])
      ui().closeColumn('C')
    }
  })
})

describe('from one to the next', () => {
  it('goes left and right, and not round', () => {
    for (const id of ['B', 'C']) ui().openBeside(id)
    const seen = ([1, 1, 1, -1, -1, -1] as const).map((step) => {
      ui().nextColumn(step)
      return ui().selectedId
    })
    expect(seen).toEqual(['C', 'B', 'B', 'C', 'A', 'A'])
  })
})

describe('pages', () => {
  it('"Open the page" shows the page of the active one, and back the columns', () => {
    ui().openBeside('B')
    ui().setPageOpen(true)
    expect([shown(), ui().selectedId, ui().beside]).toEqual([[], 'A', ['B']])
    ui().setPageOpen(false)
    expect(shown()).toEqual(['A', 'B'])
  })
  it('the watcher opens as a page and never takes a column', () => {
    ui().openBeside('B')
    ui().select(WATCHER_TICKET_ID)
    expect([shown(), ui().places]).toEqual([[], ['A', 'B']])
    ui().setPageOpen(false)
    expect([shown(), ui().selectedId]).toEqual([['A', 'B'], 'A'])
    ui().openBeside(WATCHER_TICKET_ID)
    expect(shown()).toEqual([])
    // A ticket that is opened from there takes the column that was the active one.
    ui().select('C')
    expect(shown()).toEqual(['C', 'B'])
  })
  it('Settings stands in the place of the columns', () => {
    ui().openBeside('B')
    ui().setView('settings')
    expect(shown()).toEqual([])
    ui().openBeside('C')
    expect([shown(), ui().view]).toEqual([['A', 'C', 'B'], 'dashboard'])
  })
})

describe('the page of a folder', () => {
  it('stands in the place of the page or the columns, and leaves everything behind it as it is', () => {
    ui().openBeside('B')
    useUi.setState({ edges: [0.4], pageTurned: true, flipView: 'terminal', phoneTerminalOpen: true, terminalCollapsed: false })
    const before = ui()
    ui().openFolderPage('SHOP-100')
    expect([ui().view, selectFolderPage(ui()), shown(), selectOpenTicket(ui())]).toEqual(['folder', 'SHOP-100', [], null])
    ui().closeFolderPage()
    expect([ui().view, selectFolderPage(ui())]).toEqual(['dashboard', null])
    // Nothing else has changed: whose page it was says nothing any more.
    expect({ ...ui(), folderPage: before.folderPage }).toEqual(before)
    expect(shown()).toEqual(['A', 'B'])
  })
  it('in Flip it has the face of the page, whatever the user wants for the ticket, and that is there again after it', () => {
    useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, layout: 'flip' } }, running: ['A'], flipView: 'terminal' })
    expect(selectFlipFace(ui())).toBe('terminal')
    ui().openFolderPage('own-1')
    expect([selectFlipFace(ui()), selectTerminalInSight(ui(), 'A', false)]).toEqual(['dashboard', false])
    ui().closeFolderPage()
    expect(selectFlipFace(ui())).toBe('terminal')
  })
  it('goes when a ticket is opened and when another page is, and only it is closed by its own way back', () => {
    ui().openFolderPage('own-1')
    ui().showTerminal('B')
    expect([ui().view, ui().selectedId, selectFolderPage(ui())]).toEqual(['dashboard', 'B', null])
    ui().openFolderPage('own-1')
    ui().setView('settings')
    ui().closeFolderPage()
    expect([ui().view, selectFolderPage(ui())]).toEqual(['settings', null])
  })
})

describe('a ticket that went into another one', () => {
  const into = (id: string, home: string): void => ui().upsertTicket(ticket(id, { mergedInto: home, updatedAt: 2, sessionId: undefined }))
  it('its column shows that one', () => {
    ui().openBeside('B')
    into('B', 'C')
    expect([shown(), ui().selectedId, ui().resting]).toEqual([['A', 'C'], 'A', null])
  })
  it('or closes, when that one is there already', () => {
    for (const id of ['B', 'C']) ui().openBeside(id)
    into('B', 'A')
    expect([shown(), ui().selectedId]).toEqual([['A', 'C'], 'A'])
  })
  it('of the active one, the other becomes active by itself', () => {
    ui().openBeside('B')
    into('A', 'B')
    expect([shown(), ui().selectedId, ui().resting]).toEqual([[], 'B', 'B'])
  })
})

describe('what else has to know', () => {
  it('the terminal is open in a column, whatever the layout and the fold are, and these stay as they were', () => {
    for (const layout of ['dashboard-first', 'side-by-side', 'flip'] as const) {
      useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, layout } }, terminalCollapsed: true, flipView: 'dashboard', beside: ['B'], places: ['A', 'B'] })
      expect([selectFolded(ui()), selectFlipFace(ui()), selectHasColumn(ui())]).toEqual([false, 'terminal', false])
      ui().showTerminal('B')
      expect([ui().terminalCollapsed, ui().flipView]).toEqual([true, 'dashboard'])
      expect(['A', 'B', 'C'].map((id) => selectTerminalInSight(ui(), id, false))).toEqual([true, true, false])
      ui().select('A')
    }
  })
  it('only the active one counts as the open ticket', () => {
    ui().openBeside('B')
    expect(selectOpenTicket(ui())).toBe('A')
  })
})

describe('after a restart', () => {
  const restart = (list = [ticket('A'), ticket('B'), ticket('C')]): void => {
    useUi.setState({ ...start, room: 3 }, true)
    ui().setTickets(list)
  }
  it('they are there again, with their widths, and none asks for the keyboard', () => {
    for (const id of ['B', 'C']) ui().openBeside(id)
    ui().select('C')
    ui().setColumnEdge(0, 540, 1800)
    restart()
    expect([shown(), ui().selectedId, ui().resting, ui().edges.length]).toEqual([['A', 'C', 'B'], 'C', 'C', 2])
  })
  it('four of them in a narrower window: the active one is there with those that were active last, and the rest with the room again', () => {
    useUi.setState({ room: 4 })
    for (const id of ['B', 'C', 'D']) ui().openBeside(id)
    ui().select('B')
    ui().setColumnEdge(0, 700, 2400)
    const saved = localStorage.getItem('td.columns')
    restart([ticket('A'), ticket('B'), ticket('C'), ticket('D')])
    const at = (room: number): unknown[] => (useUi.setState({ room }), [shown(), ui().selectedId])
    expect([3, 2, 1, 4].map(at)).toEqual([[['A', 'D', 'B'], 'B'], [['A', 'B'], 'B'], [[], 'B'], [['A', 'D', 'C', 'B'], 'B']])
    expect([localStorage.getItem('td.columns'), ui().edges.length]).toEqual([saved, 3])
  })
  it('without one that is gone or went into another', () => {
    for (const id of ['B', 'C']) ui().openBeside(id)
    restart([ticket('A'), ticket('C', { mergedInto: 'A', sessionId: undefined })])
    expect([shown(), ui().selectedId, ui().beside]).toEqual([[], null, []])
  })
  it('one ticket alone is not opened by itself', () => {
    ui().openBeside('B')
    ui().closeColumn('B')
    restart()
    expect(ui().selectedId).toBeNull()
  })
  it('what somebody opened meanwhile stays, and what cannot be read is nothing', () => {
    ui().openBeside('B')
    const saved = localStorage.getItem('td.columns')
    useUi.setState({ ...start, room: 3, selectedId: 'C' }, true)
    ui().setTickets([ticket('A'), ticket('B'), ticket('C')])
    expect([ui().selectedId, shown()]).toEqual(['C', []])
    for (const bad of ['', '{', '[]', '{"places":3}', '{"places":["A","X"],"selectedId":"X"}', '{"places":[1,null,"A"],"selectedId":"A"}']) {
      localStorage.setItem('td.columns', bad)
      restart()
      expect([bad, shown(), ui().selectedId]).toEqual([bad, [], null])
    }
    expect(saved).toContain('"A"')
  })
})
