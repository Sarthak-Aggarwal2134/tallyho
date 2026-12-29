// The list "In folders" as it is drawn. Where a ticket belongs is in folders.test.ts; here is what somebody sees of it, what the
// keyboard does, and that nothing which needs them goes out of sight.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AlertKind } from '@shared/alerts'
import type { TdEvent } from '@shared/events'
import type { Ticket } from '@shared/ticket'
import { listenForNotices, noticeStore, receive } from '../../src/renderer/src/notices/noticeStore'
import { PHONE_QUERY } from '../../src/renderer/src/shell/usePhone'
import { useUi } from '../../src/renderer/src/store'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { asks, mine, MINUTE, SENT, withThreads } from '../shared/slackTickets'
import { keyDown, keyUp, press } from './input'

const base = { sessionId: 's' }
const begins: TdEvent = { kind: 'prompt', at: 1, ...base, text: 'x', fromHelper: false }
const question: TdEvent = { kind: 'permission-request', at: 2, ...base }
const ends: TdEvent = { kind: 'turn-stop', at: 9, ...base, backgroundTasks: [] }

const EPIC = { key: 'SHOP-100', title: 'Faster checkout' }
/** The higher its number, the newer it is. */
const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Title ${n}`, parent: EPIC, sourceTime: { at: n * MINUTE, kind: 'assigned' }, createdAt: 1, updatedAt: 1, done: false, ...over })
const waiting = (n: number, over: Partial<Ticket> = {}): Ticket => withThreads(jira(n, over), [asks('Ann Poe', 'when?')])
const answered = (t: Ticket): Ticket => ({ ...t, linked: t.linked!.map((l) => ({ ...l, messages: [...l.messages!, mine('done', SENT + MINUTE)] })) })

function open(tickets: Ticket[], events: Record<string, TdEvent[]> = {}): void {
  const ui = useUi.getState()
  ui.setTickets(tickets)
  ui.setRunning(Object.keys(events))
  for (const [id, list] of Object.entries(events)) ui.setEvents(id, list)
  ui.setListView('folders')
  render(<TicketList onNew={() => undefined} />)
}
const heading = (name = /^Faster checkout/): HTMLElement => screen.getByRole('button', { name })
const nameOf = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ')
const rows = (el: ParentNode = document): string[] => [...el.querySelectorAll('[data-row-id]')].map((r) => (r as HTMLElement).dataset['rowId']!)
const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row-id="${id}"] .ticket-main`)!
const isOpen = (el: HTMLElement): boolean => el.getAttribute('aria-expanded') === 'true'
const choose = (id: string): void => act(() => useUi.getState().select(id))
const put = (t: Ticket): void => act(() => useUi.getState().upsertTicket(t))

beforeEach(() => {
  localStorage.clear()
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the two views', () => {
  it('the groups of today come first; one click changes to folders and back, and the choice is kept', () => {
    useUi.getState().setTickets([jira(1)])
    render(<TicketList onNew={() => undefined} />)
    expect(screen.getByRole('region', { name: 'Not running' })).toBeTruthy()
    expect(screen.getByRole('radio', { name: 'By status' }).getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('radio', { name: 'In folders' }))
    expect(screen.queryByRole('region', { name: 'Not running' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Faster checkout' })).toBeTruthy()
    expect(localStorage.getItem('td.listView')).toBe('folders')
    fireEvent.click(screen.getByRole('radio', { name: 'By status' }))
    expect(rows(screen.getByRole('region', { name: 'Not running' }))).toEqual(['SHOP-1'])
    expect(localStorage.getItem('td.listView')).toBe('status')
  })

  it('the switch has a word for each icon, of which the width of the list shows one, and keeps its names', () => {
    useUi.getState().setTickets([jira(1)])
    render(<TicketList onNew={() => undefined} />)
    const drawn = screen.getAllByRole('radio').map((b) => [b.getAttribute('aria-label'), b.title, b.querySelector('.icon') !== null, b.querySelector('.preset-word')?.textContent])
    expect(drawn).toEqual([
      ['By status', 'By status', true, 'Status'],
      ['In folders', 'In folders', true, 'Folders']
    ])
  })

  it('tickets without an epic stand below in the groups of today, and a list without any says so', () => {
    open([jira(1), jira(2, { parent: undefined }), jira(3, { parent: undefined, done: true })])
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Faster checkout', 'Not running', 'Done'])
    expect(screen.queryByText(/^No folders here/)).toBeNull()
    put(jira(1, { parent: undefined }))
    expect(screen.getByText(/^No folders here/)).toBeTruthy()
  })

  it('below 900 px the strip has no folders, so nothing is hidden in one there', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === PHONE_QUERY, addEventListener() {}, removeEventListener() {} }))
    open([jira(1), jira(2)])
    expect(rows()).toEqual(['SHOP-2', 'SHOP-1'])
    expect(document.querySelector('.is-folder, .needs-line, .preset-switch')).toBeNull()
  })

  it('the title of an epic is text and nothing else', () => {
    open([jira(1, { parent: { key: 'SHOP-100', title: '<img src=x onerror=alert(1)> **now**' } })])
    expect(heading(/^<img/).textContent).toContain('<img src=x onerror=alert(1)> **now**')
    expect(document.querySelector('.is-folder img')).toBeNull()
  })
})

describe('a closed folder', () => {
  const list = [waiting(1), jira(2, base), jira(3, base), jira(4, base), jira(5), jira(6, { done: true }), jira(7, { done: true })]
  const events = { 'SHOP-2': [begins, question], 'SHOP-3': [begins], 'SHOP-4': [begins, ends] }

  it('keeps in sight each ticket that needs me, and its heading counts the rest', () => {
    open(list, events)
    expect(isOpen(heading())).toBe(false)
    expect(rows()).toEqual(['SHOP-2', 'SHOP-1'])
    expect(nameOf(heading())).toBe('Faster checkout, 3 more, 1 working, 1 your turn, 2 done, SHOP-100')
    fireEvent.click(heading())
    expect(rows()).toEqual(['SHOP-5', 'SHOP-4', 'SHOP-3', 'SHOP-2', 'SHOP-1'])
    expect(nameOf(heading())).toBe('Faster checkout, 5 open, 1 working, 1 your turn, SHOP-100')
    fireEvent.click(screen.getByRole('button', { name: 'Done 2' }))
    expect(rows()).toEqual(['SHOP-5', 'SHOP-4', 'SHOP-3', 'SHOP-2', 'SHOP-1', 'SHOP-7', 'SHOP-6'])
  })

  it('one that begins to ask, or in which somebody writes, comes in sight by itself', () => {
    open([jira(1), jira(2, base)], { 'SHOP-2': [begins] })
    expect(rows()).toEqual([])
    act(() => useUi.getState().appendEvents([['SHOP-2', question]]))
    expect(rows()).toEqual(['SHOP-2'])
    put({ ...waiting(1), todo: { at: 5 } })
    expect(rows()).toEqual(['SHOP-2', 'SHOP-1'])
  })

  it('a row that stays keeps its element when the folder is opened and closed', () => {
    open(list, events)
    const before = row('SHOP-2')
    fireEvent.click(heading())
    expect(row('SHOP-2')).toBe(before)
  })

  it('a subtask stands under its task and says so, and by itself when the task is out of sight', () => {
    open([jira(1), jira(9, { parent: { key: 'SHOP-1', title: 'Title 1' } }), { ...waiting(8), parent: { key: 'SHOP-1', title: 'Title 1' } }])
    expect(rows()).toEqual(['SHOP-8'])
    expect(document.querySelector('.is-under')).toBeNull()
    fireEvent.click(heading())
    expect(rows()).toEqual(['SHOP-1', 'SHOP-9', 'SHOP-8'])
    expect(document.querySelector('[data-row-id="SHOP-9"]')?.textContent).toContain('Under SHOP-1')
  })
})

describe('what I open is never hidden', () => {
  it('its folder opens, wherever I opened it, and I can close it again over it', () => {
    open([jira(1), jira(2)])
    choose('SHOP-1')
    expect(rows()).toEqual(['SHOP-2', 'SHOP-1'])
    fireEvent.click(heading())
    put(jira(3))
    expect(rows()).toEqual([])
    // Opened once more, from the search or a banner.
    choose('SHOP-1')
    expect(rows()).toContain('SHOP-1')
  })

  it('it stays closed over a ticket that needs me for a while', () => {
    open([jira(1), waiting(2)])
    choose('SHOP-2')
    expect(isOpen(heading())).toBe(false)
    fireEvent.click(heading())
    fireEvent.click(heading())
    put(answered(waiting(2)))
    expect(rows()).toEqual([])
  })

  it('it opens when the open ticket would go out of sight, as after my answer', () => {
    open([jira(1), waiting(2)])
    choose('SHOP-2')
    expect(rows()).toEqual(['SHOP-2'])
    put(answered(waiting(2)))
    expect(rows()).toEqual(['SHOP-2', 'SHOP-1'])
  })

  it('a done one is shown too; the one that I mark done goes behind "Done"', () => {
    open([jira(1), jira(2, { done: true })])
    choose('SHOP-2')
    expect(rows()).toEqual(['SHOP-1', 'SHOP-2'])
    fireEvent.click(screen.getByRole('button', { name: 'Done 1' }))
    choose('SHOP-1')
    put(jira(3))
    put(jira(1, { done: true }))
    expect(rows()).toEqual(['SHOP-3'])
  })

  it('one that I open beside another is shown too, and so are those that stood beside each other the last time', () => {
    open([jira(1), jira(2, { parent: { key: 'APP-40', title: 'Reliable uploads' } }), jira(3, { parent: undefined })])
    act(() => useUi.setState({ room: 3 }))
    choose('SHOP-3')
    act(() => useUi.getState().openBeside('SHOP-1'))
    expect(useUi.getState().selectedId).toBe('SHOP-3')
    expect(rows()).toEqual(['SHOP-1', 'SHOP-3'])
    // Closed over that one, it stays closed when another comes beside it.
    fireEvent.click(heading())
    act(() => useUi.getState().openBeside('SHOP-2'))
    expect(rows()).toEqual(['SHOP-2', 'SHOP-3'])
    cleanup()
    act(() => useUi.setState({ openFolders: {} }))
    render(<TicketList onNew={() => undefined} />)
    expect(rows()).toEqual(['SHOP-2', 'SHOP-1', 'SHOP-3'])
  })

  it('and it is there after a change to folders, a done one too; a filter that comes and goes opens nothing', () => {
    useUi.getState().setTickets([jira(1), jira(2, { done: true }), jira(3, { parent: undefined, source: 'manual' }), jira(4, { parent: { key: 'APP-40' } })])
    render(<TicketList onNew={() => undefined} />)
    choose('SHOP-2')
    fireEvent.click(screen.getByRole('radio', { name: 'In folders' }))
    expect(rows()).toEqual(['SHOP-1', 'SHOP-2', 'SHOP-3'])
    choose('SHOP-1')
    fireEvent.click(heading())
    for (const pill of ['Manual', 'All']) fireEvent.click(screen.getByRole('button', { name: pill }))
    expect(rows()).toEqual(['SHOP-3'])
  })
})

describe('the line on top', () => {
  const line = (): string[] => [...document.querySelectorAll('.needs-line button')].map((b) => nameOf(b as HTMLElement).trim())

  it('counts all that needs me or waits in this list, with a session and in To do too, and goes away with the last', () => {
    const other = { parent: { key: 'APP-40', title: 'Reliable uploads' } }
    open([waiting(1, base), waiting(2, { todo: { at: 5 }, ...other }), waiting(3, { parent: undefined }), jira(4, { ...base, ...other }), jira(5, { ...base, source: 'manual' })], { 'SHOP-1': [begins], 'SHOP-4': [begins, question] })
    expect(line()).toEqual(['1 needs you', '3 waiting'])
    // Those of the filter alone.
    fireEvent.click(screen.getByRole('button', { name: 'Manual' }))
    expect(line()).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'All' }))
    for (const n of [1, 2, 3]) put(answered(useUi.getState().tickets[`SHOP-${n}`]!))
    expect(line()).toEqual(['1 needs you'])
    // The heading "Waiting on your reply" does not lead there a second time.
    expect(document.querySelector('.group-elsewhere')).toBeNull()
  })

  it('a click goes to the next one, in the order of the list, and round', () => {
    open([waiting(1), waiting(2, { parent: { key: 'APP-40' } }), waiting(3, { parent: undefined })])
    const button = screen.getByRole('button', { name: '3 waiting' })
    const visited = [0, 1, 2, 3].map(() => {
      fireEvent.click(button)
      return useUi.getState().selectedId
    })
    expect(visited).toEqual(['SHOP-2', 'SHOP-1', 'SHOP-3', 'SHOP-2'])
  })

  it('the keyboard is not dropped when its button goes', () => {
    open([waiting(1), jira(2, base)], { 'SHOP-2': [begins, question] })
    act(() => screen.getByRole('button', { name: '1 waiting' }).focus())
    put(answered(waiting(1)))
    expect(document.activeElement?.textContent).toContain('needs you')
    act(() => useUi.getState().appendEvents([['SHOP-2', ends]]))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'All' }))
  })
})

describe('by keyboard alone', () => {
  const at = (): string => {
    const el = document.activeElement as HTMLElement
    return el.closest<HTMLElement>('[data-row-id]')?.dataset['rowId'] ?? nameOf(el).split(',')[0]!
  }
  const go = (...keys: string[]): string[] => keys.map((key) => (press(key), at()))

  it('the arrows go over headings and rows; → opens a folder, ← closes it, and from a row goes to its heading', () => {
    open([jira(1), jira(2), jira(3, { parent: { key: 'APP-40', title: 'Reliable uploads' } }), jira(4, { parent: undefined }), jira(0, { done: true })])
    // One stop for Tab, which is there also when no row is.
    const stops = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.ticket-groups :is([data-stop-id], .ticket-main)[tabindex="0"]')]
    expect(stops()).toHaveLength(1)
    // From a heading Tab goes on to its own button, as it does from a row to those of the row, and to no other.
    expect([...document.querySelectorAll<HTMLElement>('.ticket-groups [tabindex="0"]')].map((el) => el.className.split(' ')[0])).toEqual(['group-toggle', 'folder-to-page'])
    act(() => document.querySelector<HTMLElement>('.ticket-groups [tabindex="0"]')!.focus())
    expect(at()).toBe('Reliable uploads')
    expect(go('ArrowDown', 'ArrowDown', 'ArrowUp')).toEqual(['Faster checkout', 'SHOP-4', 'Faster checkout'])
    expect(go('ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown')).toEqual(['Faster checkout', 'SHOP-2', 'SHOP-1', 'Done 1'])
    expect(isOpen(heading())).toBe(true)
    expect(go('ArrowRight', 'ArrowDown', 'ArrowLeft')).toEqual(['Done 1', 'SHOP-0', 'Done 1'])
    // Closed, it leads on to the folder.
    expect(go('ArrowLeft', 'ArrowLeft', 'ArrowLeft')).toEqual(['Done 1', 'Faster checkout', 'Faster checkout'])
    expect(isOpen(heading())).toBe(false)
    expect(go('Enter')).toEqual(['Faster checkout'])
    expect(isOpen(heading())).toBe(true)
    expect(go('End', 'Home')).toEqual(['SHOP-4', 'Reliable uploads'])
    // Where I was is where Tab comes back to.
    expect(stops().map((el) => nameOf(el).split(',')[0])).toEqual(['Reliable uploads'])
    // The arrows go on from that button too.
    act(() => document.querySelector<HTMLElement>('.folder-to-page[tabindex="0"]')!.focus())
    expect(go('ArrowDown')).toEqual(['Faster checkout'])
    expect(useUi.getState().selectedId).toBeNull()
  })

  it('a row that goes out of sight leaves the keyboard on its folder, and a folder that goes on another stop', () => {
    open([waiting(1), jira(2, { parent: undefined })])
    act(() => row('SHOP-1').focus())
    put(answered(waiting(1)))
    expect(document.activeElement).toBe(heading())
    put(jira(1, { done: true }))
    expect(at()).toBe('SHOP-2')
  })
})

describe('the menu and the card of a row in a folder', () => {
  it('a right click opens the menu there too, open or closed, and among the done ones', () => {
    open([jira(1), waiting(2), jira(3, { done: true })])
    fireEvent.contextMenu(row('SHOP-2'))
    expect(screen.getByRole('menu', { name: 'SHOP-2' })).toBeTruthy()
    press('Escape')
    fireEvent.click(heading())
    fireEvent.contextMenu(row('SHOP-1'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open' }))
    expect(useUi.getState().selectedId).toBe('SHOP-1')
    fireEvent.click(heading(/^Done/))
    fireEvent.contextMenu(row('SHOP-3'))
    expect(screen.getByRole('menu', { name: 'SHOP-3' })).toBeTruthy()
  })
  it('a menu whose row is folded away closes, and the keyboard stays in the list', () => {
    open([waiting(2)])
    fireEvent.contextMenu(row('SHOP-2'))
    put(answered(waiting(2)))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).not.toBe(document.body)
  })
  it('a card whose row has gone gives the keyboard to the stop of the list, also when that is a heading', () => {
    vi.stubGlobal('innerWidth', 1400)
    open([waiting(2), jira(1)])
    act(() => row('SHOP-2').focus())
    press('ArrowRight')
    const card = document.querySelector<HTMLElement>('.ticket-card')
    expect(card?.contains(document.activeElement)).toBe(true)
    put(answered(waiting(2)))
    expect(rows()).toEqual([])
    press('Escape')
    expect(document.querySelector('.ticket-card')).toBeNull()
    expect(document.activeElement).toBe(heading())
  })
  it('Enter that is held on a heading folds it once', () => {
    open([jira(1)])
    act(() => heading().focus())
    keyDown('Enter')
    for (let i = 0; i < 3; i++) keyDown('Enter', { repeat: true })
    keyUp('Enter')
    expect(isOpen(heading())).toBe(true)
  })
})

describe('news in a folder', () => {
  /** The list is 300 px high, and all that is drawn is in it. */
  const inOne = (): void => void vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => new DOMRect(0, 10, 200, 20))
  const tell = (kind: AlertKind, ...ids: string[]): void => act(() => receive(ids.map((ticketId) => ({ ticketId, kind })), { visible: true, selectedId: null, now: Date.now() }))
  const stop: Array<() => void> = []
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    inOne()
    stop.push(listenForNotices({ system: { onNotices: () => () => undefined } } as never))
  })
  afterEach(() => stop.splice(0).forEach((off) => off()))
  const label = (id: string): Element => document.querySelector(`[data-group-id="${id}"]`)!
  const has = (el: Element): { dot: boolean; glows: boolean } => ({ dot: el.querySelector('.unread-dot') !== null, glows: el.classList.contains('is-glowing') })

  it('Claude has finished: the heading of the closed folder glows and has the dot; opened, the row has it', () => {
    open([jira(1, base), jira(2)], { 'SHOP-1': [begins, ends] })
    tell('finished', 'SHOP-1')
    expect(has(label('folder:SHOP-100'))).toEqual({ dot: true, glows: true })
    fireEvent.click(heading())
    expect(has(label('folder:SHOP-100')).dot).toBe(false)
    expect(row('SHOP-1').querySelector('.unread-dot')).not.toBeNull()
  })

  it('Claude asks: the row in the closed folder says it itself', () => {
    open([jira(1, base), jira(2)], { 'SHOP-1': [begins, question] })
    tell('needs-you', 'SHOP-1')
    expect(document.querySelector('[data-row-id="SHOP-1"]')?.classList.contains('is-glowing')).toBe(true)
    expect(has(label('folder:SHOP-100'))).toEqual({ dot: false, glows: false })
  })

  it('of a done ticket: at the folder while that is closed, and at its "Done" once it is open', () => {
    open([jira(1), jira(2, { done: true })])
    tell('new', 'SHOP-2')
    expect(has(label('folder:SHOP-100')).dot).toBe(true)
    fireEvent.click(heading())
    expect(has(label('folder:SHOP-100')).dot).toBe(false)
    expect(has(label('folder-done:SHOP-100')).dot).toBe(true)
  })

  it('a crowd lets the headings glow that are drawn: of the folders, not of the groups', () => {
    const ids = [1, 2, 3, 4]
    open(ids.map((n) => jira(n, { ...base, ...(n > 2 && { parent: { key: 'APP-40', title: 'Reliable uploads' } }) })), Object.fromEntries(ids.map((n) => [`SHOP-${n}`, [begins, ends]])))
    tell('finished', ...ids.map((n) => `SHOP-${n}`))
    expect([has(label('folder:SHOP-100')).glows, has(label('folder:APP-40')).glows]).toEqual([true, true])
    expect(document.querySelector('.side-title')?.classList.contains('is-glowing')).toBe(false)
  })

  it('a new parent is no news: the ticket moves without a dot', () => {
    open([jira(1), jira(2)])
    put(jira(1, { parent: { key: 'APP-40', title: 'Reliable uploads' } }))
    expect(within(screen.getByRole('region', { name: 'Reliable uploads' })).getByRole('button', { name: /^Reliable uploads/ }).textContent).toContain('1 open')
    expect(document.querySelector('.unread-dot, .is-glowing')).toBeNull()
  })
})
