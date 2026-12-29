// The line that offers the folders to somebody who has not found the switch: when it is there, that one answer is enough for good, and
// that it is in nobody's way.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Ticket } from '@shared/ticket'
import { setMeetings } from '../../src/renderer/src/meetings/meetingsStore'
import { SETTLES_MS } from '../../src/renderer/src/meetings/useStrip'
import { PHONE_QUERY } from '../../src/renderer/src/shell/usePhone'
import { useUi } from '../../src/renderer/src/store'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { closeQuestion, openQuestion, questionStore } from '../../src/renderer/src/watcher/slackQuestion'
import { asks, MINUTE, withThreads } from '../shared/slackTickets'
import { press } from './input'

const EPIC = { key: 'SHOP-100', title: 'Faster checkout' }
const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `SHOP-${n}`, source: 'jira', key: `SHOP-${n}`, title: `Title ${n}`, parent: EPIC, sourceTime: { at: n * MINUTE, kind: 'assigned' }, createdAt: 1, updatedAt: 1, done: false, ...over })
const LIST = [jira(1), jira(2), jira(3, { parent: { key: 'APP-40', title: 'Reliable uploads' } }), jira(4, { parent: undefined, source: 'manual' })]
const WORDS = '3 tickets belong to 2 epics.'

const line = (): string | null => document.querySelector('.folders-offer p')?.textContent ?? null
const rows = (): HTMLElement => document.querySelector<HTMLElement>('.ticket-groups')!
const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row-id="${id}"] .ticket-main`)!
const show = (): HTMLElement => screen.getByRole('button', { name: 'Show in folders' })
const cross = (): HTMLElement => screen.getByRole('button', { name: 'Put this line away' })
const view = (name: string): HTMLElement => screen.getByRole('radio', { name })
const put = (t: Ticket): void => act(() => useUi.getState().upsertTicket(t))
/** With the pointer, as `detail` says. */
const click = (el: HTMLElement, detail = 1): boolean => fireEvent.click(el, { detail })

function open(tickets = LIST): void {
  useUi.getState().setTickets(tickets)
  render(<TicketList onNew={() => undefined} />)
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  useUi.setState(useUi.getInitialState(), true)
  questionStore.setState(questionStore.getInitialState(), true)
  setMeetings({ from: 'off', meetings: [], calendars: [] })
})
afterEach(() => {
  cleanup()
  setMeetings(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('when the line is there', () => {
  it('by status, once two open tickets share an epic, and it goes with the last that do', () => {
    open([jira(1), LIST[2]!])
    expect(line()).toBeNull()
    put(jira(2))
    expect(line()).toBe(WORDS)
    put(jira(3, { parent: undefined, updatedAt: 2 }))
    expect(line()).toBe('2 tickets belong to 1 epic.')
    put(jira(2, { done: true, updatedAt: 2 }))
    expect(line()).toBeNull()
  })

  it('from the first ticket in a folder of my own, as after a new start of the window that forgot the view', () => {
    useUi.getState().setOwnFolders([{ id: 'own-1', name: 'Payments', madeAt: 1, conversations: [] }])
    open([jira(1), jira(4, { parent: undefined })])
    expect(line()).toBeNull()
    put(jira(4, { parent: undefined, inFolder: 'own-1' }))
    expect(line()).toBe('2 tickets belong to 2 folders.')
    put(jira(1, { parent: undefined }))
    expect(line()).toBe('1 ticket belongs to 1 folder.')
  })

  it('not under a filter that hides them', () => {
    open()
    click(screen.getByRole('button', { name: 'Manual' }))
    expect(line()).toBeNull()
    click(screen.getByRole('button', { name: 'Jira' }))
    expect(line()).toBe(WORDS)
  })

  it('not below 900 px', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === PHONE_QUERY, addEventListener() {}, removeEventListener() {} }))
    open()
    expect(line()).toBeNull()
  })

  it('not while the question about Slack stands there or is about to come', () => {
    act(() => useUi.getState().setWatcher({ state: 'off', asks: true }))
    open()
    expect(line()).toBeNull()
    act(() => {
      sessionStorage.setItem('td.slackAsked', '1')
      openQuestion()
    })
    expect(line()).toBeNull()
    act(closeQuestion)
    expect(line()).toBe(WORDS)
  })

  it('not while the question about the meetings stands there, nor before anybody knows whether it will', () => {
    setMeetings(null)
    open()
    expect(line()).toBeNull()
    act(() => setMeetings({ meetings: [], calendars: [] }))
    expect(line()).toBeNull()
    act(() => setMeetings({ from: 'mac', meetings: [], calendars: [] }))
    expect(line()).toBe(WORDS)
  })
})

describe('one answer is enough', () => {
  /** After a start of the app. */
  const isChosen = async (): Promise<boolean> => {
    vi.resetModules()
    return (await import('../../src/renderer/src/store')).useUi.getState().isViewChosen
  }

  it('its button shows the folders', async () => {
    open()
    expect(await isChosen()).toBe(false)
    click(show())
    expect(view('In folders').getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('region', { name: 'Faster checkout' })).toBeTruthy()
    click(view('By status'))
    expect(line()).toBeNull()
    expect(await isChosen()).toBe(true)
  })

  it('its cross leaves the list as it is', async () => {
    open()
    click(cross())
    expect(line()).toBeNull()
    expect(view('By status').getAttribute('aria-checked')).toBe('true')
    put(jira(5))
    expect(line()).toBeNull()
    expect(await isChosen()).toBe(true)
  })

  it('so is the switch, also in a version without this line', async () => {
    open()
    click(view('In folders'))
    click(view('By status'))
    expect(line()).toBeNull()
    expect(localStorage.getItem('td.listView')).toBe('status')
    expect(await isChosen()).toBe(true)
  })
})

describe('it is in nobody’s way', () => {
  it('a press leaves the keyboard where it is', () => {
    open()
    row('SHOP-1').focus()
    for (const el of [show(), cross()]) expect(fireEvent.mouseDown(el)).toBe(false)
    click(cross())
    expect(document.activeElement).toBe(row('SHOP-1'))
  })

  it.each([
    ['Show in folders', 'In folders'],
    ['Put this line away', 'By status']
  ])('"%s" by keyboard leads to the switch, where the same can be done again', (button, chosen) => {
    open()
    screen.getByRole('button', { name: button }).focus()
    press('Enter')
    expect(document.activeElement).toBe(view(chosen))
  })

  it('and so it does when it goes by itself', () => {
    open([jira(1), jira(2)])
    cross().focus()
    put(jira(2, { done: true, updatedAt: 2 }))
    expect(document.activeElement).toBe(view('By status'))
  })

  it('it does not come while the pointer is over the rows, which it would move', () => {
    open([jira(1)])
    fireEvent.pointerEnter(rows())
    put(jira(2))
    expect(line()).toBeNull()
    fireEvent.pointerLeave(rows())
    expect(line()).toBe('2 tickets belong to 1 epic.')
    // What was there already stays.
    fireEvent.pointerEnter(rows())
    put(jira(5))
    expect(line()).toBe('3 tickets belong to 1 epic.')
  })

  it('the second click of a double click opens no row that has come to its place, and the next press does', () => {
    vi.useFakeTimers()
    open()
    fireEvent.pointerEnter(cross())
    click(cross())
    // Nor does it get the keyboard, which is in a terminal.
    expect(fireEvent.mouseDown(row('SHOP-4'), { detail: 2 })).toBe(false)
    click(row('SHOP-4'), 2)
    click(row('SHOP-4'))
    expect(useUi.getState().selectedId).toBeNull()
    vi.advanceTimersByTime(SETTLES_MS)
    expect(fireEvent.mouseDown(row('SHOP-4'), { detail: 1 })).toBe(true)
    click(row('SHOP-4'))
    expect(useUi.getState().selectedId).toBe('SHOP-4')
  })

  it.each([
    ['a row', rows],
    ['its button', show]
  ])('nor does a press that was meant for %s before the line went by itself', (_, under) => {
    vi.useFakeTimers()
    open([jira(1), jira(2), withThreads(jira(4, { parent: undefined }), [asks('Ann Poe', 'when?')])])
    fireEvent.pointerEnter(under())
    put(jira(2, { parent: undefined, updatedAt: 2 }))
    expect(line()).toBeNull()
    click(row('SHOP-4'))
    expect(useUi.getState().selectedId).toBeNull()
    vi.advanceTimersByTime(SETTLES_MS)
    click(row('SHOP-4'))
    expect(useUi.getState().selectedId).toBe('SHOP-4')
  })

  it('after the switch or a pill the rows can be pressed at once', () => {
    open()
    click(screen.getByRole('button', { name: 'Manual' }))
    click(row('SHOP-4'))
    expect(useUi.getState().selectedId).toBe('SHOP-4')
  })
})
