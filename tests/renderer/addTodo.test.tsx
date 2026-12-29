// Where a to-do comes from: the line in the section, the New ticket window for the first one, and the header of a ticket.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import type { NewTicketInput, Ticket } from '@shared/ticket'
import { withTodo } from '@shared/todo'
import { setApi } from '../../src/renderer/src/api'
import { TicketHeader } from '../../src/renderer/src/dashboard/TicketHeader'
import { noticeStore } from '../../src/renderer/src/notices/noticeStore'
import { useUi } from '../../src/renderer/src/store'
import { NewTicketDialog } from '../../src/renderer/src/tickets/NewTicketDialog'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { fakeMemory } from './memoryFake'

const NOW = 1_700_000_000_000
const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id.toUpperCase(), title: `Title ${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })
const TODO = { todo: { at: NOW - 60_000 } }

let addTodo: ReturnType<typeof vi.fn<(text: string) => Promise<Ticket>>>
let create: ReturnType<typeof vi.fn<(i: NewTicketInput) => Promise<Ticket>>>
let setTodo: ReturnType<typeof vi.fn>

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
  let n = 0
  addTodo = vi.fn(async (text) => ticket(`new${++n}`, { title: text, todo: { at: NOW + n } }))
  create = vi.fn(async (i) => ticket('made', { title: i.title, ...(i.todo && { todo: { at: NOW } }) }))
  setTodo = vi.fn(async (id: string, on: boolean, ts?: string) => withTodo(useUi.getState().tickets[id]!, on, NOW, ts))
  setApi({ memory: fakeMemory(), tickets: { addTodo, create, setTodo } } as unknown as TdApi)
})
afterEach(() => {
  cleanup()
  setApi(null)
})

const line = (): HTMLInputElement => screen.getByRole('textbox', { name: 'Add a to-do' })
const enter = (text: string): Promise<void> =>
  act(async () => {
    fireEvent.change(line(), { target: { value: text } })
    fireEvent.keyDown(line(), { key: 'Enter' })
  })
const inTodo = (): string[] => within(screen.getByRole('region', { name: 'To do' })).getAllByRole('listitem').map((row) => row.querySelector('.ticket-title')?.textContent ?? '')

describe('"Add a to-do…"', () => {
  const show = (...tickets: Ticket[]): void => {
    useUi.getState().setTickets(tickets)
    render(<TicketList onNew={() => undefined} />)
  }

  it('stands at the top of the section, above its rows', () => {
    show(ticket('a', TODO), ticket('b'))
    expect(line().placeholder).toBe('Add a to-do…')
    const section = screen.getByRole('region', { name: 'To do' })
    expect(section.contains(line())).toBe(true)
    expect(line().compareDocumentPosition(within(section).getByRole('list')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('Enter saves it, clears the line and keeps the focus, for the next one; the ticket is not opened', async () => {
    show(ticket('a', TODO))
    line().focus()
    const field = line()
    await enter('  Call the vet ')
    expect(addTodo).toHaveBeenCalledExactlyOnceWith('Call the vet')
    expect([line().value, document.activeElement]).toEqual(['', field])
    await enter('Water the plants')
    expect(inTodo()).toEqual(['Water the plants', 'Call the vet', 'Title a'])
    expect(useUi.getState().selectedId).toBeNull()
    expect(noticeStore.getState().said.map((s) => s.text)).toEqual(['Added to To do', 'Added to To do'])
  })

  it('an empty line does nothing, nor does the Enter that ends a word of Japanese', async () => {
    show(ticket('a', TODO))
    await enter('   ')
    await act(async () => {
      fireEvent.change(line(), { target: { value: 'にほん' } })
      fireEvent.keyDown(line(), { key: 'Enter', isComposing: true })
    })
    expect(addTodo).not.toHaveBeenCalled()
    expect(line().value).toBe('にほん')
  })

  it('a long text goes to main in full', async () => {
    show(ticket('a', TODO))
    const long = 'word '.repeat(100).trim()
    await enter(long)
    expect(addTodo).toHaveBeenCalledWith(long)
  })

  it('one that could not be saved is in the line again, with the reason; what is typed meanwhile stays', async () => {
    show(ticket('a', TODO))
    addTodo.mockRejectedValueOnce(new Error('The disk is full'))
    await enter('Call the vet')
    expect(line().value).toBe('Call the vet')
    expect(line().getAttribute('aria-invalid')).toBe('true')
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toBe('The disk is full')
    expect(line().getAttribute('aria-describedby')).toBe(alert.id)

    let fail: (e: Error) => void = () => undefined
    addTodo.mockImplementationOnce(() => new Promise((_ok, no) => (fail = no)))
    await enter('Call the vet')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.change(line(), { target: { value: 'Water' } })
    await act(async () => fail(new Error('The disk is full')))
    expect(line().value).toBe('Water')
    expect(screen.getByRole('alert').textContent).toBe('“Call the vet” was not added. The disk is full')
  })

  it('a refused one that is cleared by hand takes its message along', async () => {
    show(ticket('a', TODO))
    addTodo.mockRejectedValueOnce(new Error('The disk is full'))
    await enter('Call the vet')
    fireEvent.change(line(), { target: { value: 'Call the' } })
    expect(screen.getByRole('alert').textContent).toBe('The disk is full')
    fireEvent.change(line(), { target: { value: '' } })
    expect(screen.queryByRole('alert')).toBeNull()
  })

  describe('several that could not be saved', () => {
    const fails: Array<(e: Error) => void> = []
    const alerts = (): Array<string | null> => screen.queryAllByRole('alert').map((el) => el.textContent)
    const button = (name: string): HTMLElement => screen.getAllByRole('button', { name })[0]!
    const press = (name: string, detail = 1): Promise<void> => act(async () => void fireEvent.click(button(name), { detail }))
    beforeEach(async () => {
      fails.length = 0
      addTodo.mockImplementation(() => new Promise((_ok, no) => void fails.push(no)))
      show(ticket('a', TODO))
      for (const text of ['one', 'two', 'three']) await enter(text)
      for (const fail of fails) await act(async () => fail(new Error('The disk is full')))
      addTodo.mockReset()
      addTodo.mockImplementation(async (text) => ticket(`new-${text}`, { title: text, todo: { at: NOW } }))
    })

    it('are all there: the first in the line, the others below it', () => {
      expect(line().value).toBe('one')
      expect(alerts()).toEqual(['The disk is full', '“two” was not added. The disk is full', '“three” was not added. The disk is full'])
    })

    it('each can be tried again, without what is in the line, and the keyboard goes on there', async () => {
      await press('Try again')
      expect(addTodo).toHaveBeenCalledExactlyOnceWith('two')
      expect(document.activeElement).toBe(line())
      expect([line().value, alerts()]).toEqual(['one', ['The disk is full', '“three” was not added. The disk is full']])
      // The next one stands under the pointer by now.
      await press('Try again', 2)
      await press('Dismiss', 2)
      expect(addTodo).toHaveBeenCalledOnce()
      expect(alerts()).toHaveLength(2)
    })

    it('or dropped; and Enter sends the one in the line and leaves the others', async () => {
      await press('Dismiss')
      expect([addTodo.mock.calls.length, alerts()]).toEqual([0, ['The disk is full', '“three” was not added. The disk is full']])
      fireEvent.keyDown(line(), { key: 'Enter' })
      await act(async () => undefined)
      expect(addTodo).toHaveBeenCalledExactlyOnceWith('one')
      expect([line().value, alerts()]).toEqual(['', ['“three” was not added. The disk is full']])
    })
  })

  it('a long one is short in its message, and whole in the line and when it is tried again', async () => {
    show(ticket('a', TODO))
    const long = 'word '.repeat(1000).trim()
    addTodo.mockRejectedValueOnce(new Error('The disk is full'))
    await enter(long)
    expect(line().value).toBe(long)
    expect(screen.getByRole('alert').textContent).toBe('The disk is full')

    let fail: (e: Error) => void = () => undefined
    addTodo.mockImplementationOnce(() => new Promise((_ok, no) => (fail = no)))
    await enter(long)
    fireEvent.change(line(), { target: { value: 'Water' } })
    await act(async () => fail(new Error('The disk is full')))
    const said = screen.getByRole('alert').textContent ?? ''
    expect(said.length).toBeLessThan(110)
    expect(said).toMatch(/^“word word .*…” was not added\. The disk is full$/)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Try again' })))
    expect(addTodo).toHaveBeenLastCalledWith(long)
  })

  it('a half-typed line keeps the section when the last to-do goes, and is there again after a filter', async () => {
    show(ticket('a', TODO))
    fireEvent.change(line(), { target: { value: 'Call the' } })
    const field = line()
    act(() => useUi.getState().upsertTicket(ticket('a', { done: true, updatedAt: 2 })))
    expect(line()).toBe(field)
    expect(field.value).toBe('Call the')
    const section = screen.getByRole('region', { name: 'To do' })
    expect(within(section).queryByRole('list')).toBeNull()
    act(() => useUi.setState({ settings: { ...defaultSettings, slackScope: 'all' }, watcher: { state: 'idle', lastCheckAt: 1 } }))
    act(() => useUi.getState().setSourceFilter('slack'))
    expect(screen.queryByRole('region', { name: 'To do' })).toBeNull()
    act(() => useUi.getState().setSourceFilter('all'))
    expect(line().value).toBe('Call the')
    fireEvent.change(line(), { target: { value: '' } })
    expect(screen.queryByRole('region', { name: 'To do' })).toBeNull()
  })

  it('nor does the section go under the keyboard: not with Enter, and not when the line is cleared to begin anew', async () => {
    show(ticket('a', TODO))
    const field = line()
    act(() => field.focus())
    fireEvent.change(field, { target: { value: 'Call the vet' } })
    act(() => useUi.getState().upsertTicket(ticket('a', { done: true, updatedAt: 2 })))
    let save: (t: Ticket) => void = () => undefined
    addTodo.mockImplementationOnce(() => new Promise((ok) => (save = ok)))
    await enter('Call the vet')
    // It is being saved: nothing is in the line, and no to-do is there yet.
    expect([line(), document.activeElement, line().value]).toEqual([field, field, ''])
    await act(async () => save(ticket('b', { title: 'Call the vet', todo: { at: NOW } })))
    expect([line(), document.activeElement, inTodo()]).toEqual([field, field, ['Call the vet']])

    act(() => useUi.getState().upsertTicket(ticket('b', { done: true, updatedAt: 2 })))
    expect(document.activeElement).toBe(field)
    await act(async () => {
      field.blur()
      await new Promise((ok) => setTimeout(ok))
    })
    expect(screen.queryByRole('region', { name: 'To do' })).toBeNull()
  })

  describe('with no to-do left, the section goes once a press is over: the rows below it move up only then', () => {
    const isThere = (): boolean => screen.queryByRole('region', { name: 'To do' }) !== null
    beforeEach(() => {
      vi.useFakeTimers()
      show(ticket('a', TODO), ticket('b'))
      act(() => line().focus())
      act(() => useUi.getState().upsertTicket(ticket('a', { done: true, updatedAt: 2 })))
    })
    afterEach(() => vi.useRealTimers())

    it.each(['pointerup', 'pointercancel'])('of a pointer, with %s', (end) => {
      const row = document.querySelector<HTMLElement>('[data-row-id="b"] .ticket-main')!
      fireEvent.pointerDown(row)
      act(() => row.focus())
      expect(isThere()).toBe(true)
      fireEvent(window, new Event(end))
      // The click comes right after it, in the same moment.
      expect(isThere()).toBe(true)
      fireEvent.click(row)
      expect(useUi.getState().selectedId).toBe('b')
      act(() => vi.advanceTimersByTime(10))
      expect(isThere()).toBe(false)
    })
    it('not when the press ends in the line again', () => {
      const field = line()
      fireEvent.pointerDown(field.closest('label')!)
      act(() => field.blur())
      fireEvent(window, new Event('pointerup'))
      act(() => field.focus())
      act(() => vi.advanceTimersByTime(10))
      expect([isThere(), document.activeElement]).toEqual([true, field])
    })
    it('and at once when the keyboard goes on', () => {
      fireEvent.pointerDown(window)
      fireEvent(window, new Event('pointerup'))
      act(() => document.querySelector<HTMLElement>('[data-row-id="b"] .ticket-main')!.focus())
      act(() => vi.advanceTimersByTime(0))
      expect(isThere()).toBe(false)
    })
  })

  it('one that is refused after the section has gone brings it back', async () => {
    show(ticket('a', TODO))
    let fail: (e: Error) => void = () => undefined
    addTodo.mockImplementationOnce(() => new Promise((_ok, no) => (fail = no)))
    await enter('Call the vet')
    act(() => useUi.getState().upsertTicket(ticket('a', { done: true, updatedAt: 2 })))
    expect(screen.queryByRole('region', { name: 'To do' })).toBeNull()
    await act(async () => fail(new Error('The disk is full')))
    expect(line().value).toBe('Call the vet')
  })

  it('is not there under a filter that would hide what it adds', () => {
    show(ticket('a', { source: 'slack', ...TODO }), ticket('b', { source: 'jira', ...TODO }), ticket('c', TODO))
    for (const [filter, isThere] of [['slack', false], ['jira', false], ['manual', true], ['all', true]] as const) {
      act(() => useUi.getState().setSourceFilter(filter))
      expect(screen.getByRole('region', { name: 'To do' })).toBeTruthy()
      expect(screen.queryByRole('textbox') !== null, filter).toBe(isThere)
    }
  })
})

describe('the New ticket window', () => {
  const button = (name: string): HTMLButtonElement => screen.getByRole('button', { name })
  const type = (label: RegExp, value: string): void => void fireEvent.change(screen.getByLabelText(label), { target: { value } })

  it('adds the first to-do, with all its fields, and opens it as any new ticket', async () => {
    const onClose = vi.fn()
    render(<NewTicketDialog onClose={onClose} />)
    expect([button('Add to To do').disabled, button('Create ticket').disabled]).toEqual([true, true])
    type(/^Title/, ' Read the design ')
    type(/^Description/, 'section 11')
    await act(async () => fireEvent.click(button('Add to To do')))
    expect(create).toHaveBeenCalledExactlyOnceWith({ title: 'Read the design', description: 'section 11', todo: true })
    expect(useUi.getState().tickets['made']?.todo).toBeTruthy()
    expect(useUi.getState().selectedId).toBe('made')
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('Enter still makes a ticket that is not in To do', async () => {
    render(<NewTicketDialog onClose={() => undefined} />)
    type(/^Title/, 'Now')
    // What Enter in a field presses: the first button that submits.
    expect(document.querySelector('form')?.querySelector<HTMLButtonElement>('button[type="submit"]')?.textContent).toBe('Create ticket')
    await act(async () => fireEvent.submit(document.querySelector('form')!))
    expect(create).toHaveBeenCalledExactlyOnceWith({ title: 'Now' })
  })
})

describe('the header of a ticket', () => {
  const show = (t: Ticket): void => {
    useUi.getState().setTickets([t])
    const Header = (): React.JSX.Element => <TicketHeader ticket={useUi((s) => s.tickets[t.id])!} />
    render(<Header />)
  }
  const tag = (): HTMLElement => screen.getByRole('button', { name: /To do$/ })

  it('has the button with its word, for a ticket with or without a session, and for a done one', async () => {
    for (const [id, over] of [['a', {}], ['b', { sessionId: 'x' }], ['c', { done: true }]] as const) {
      show(ticket(id, over))
      expect([tag().getAttribute('aria-label'), tag().textContent]).toEqual(['Add to To do', 'To do'])
      await act(async () => fireEvent.click(tag()))
      expect(setTodo).toHaveBeenLastCalledWith(id, true)
      expect(tag().getAttribute('aria-label')).toBe('Remove from To do')
      expect(useUi.getState().tickets[id]?.done).toBe(false)
      cleanup()
    }
  })

  it('says beside it why it could not', async () => {
    setTodo.mockRejectedValueOnce(new Error('SLACK-1 is part of ABC-1 now.'))
    show(ticket('a'))
    await act(async () => fireEvent.click(tag()))
    expect(screen.getByRole('alert').textContent).toBe('SLACK-1 is part of ABC-1 now.')
  })
})
