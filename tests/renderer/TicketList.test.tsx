import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useLayoutEffect, useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import { defaultSettings } from '@shared/settings'
import type { TdApi } from '@shared/ipc'
import { isWaiting } from '@shared/slackThread'
import type { Ticket } from '@shared/ticket'
import { tickedOff, withTodo } from '@shared/todo'
import { setApi } from '../../src/renderer/src/api'
import { noticeStore, receive } from '../../src/renderer/src/notices/noticeStore'
import { PHONE_QUERY } from '../../src/renderer/src/shell/usePhone'
import { useUi } from '../../src/renderer/src/store'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { asks, directTicket, mine, MINUTE, oldSlackTicket, SENT, slackTicket, textTicket, tsAt, withThreads } from '../shared/slackTickets'

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({
  id,
  source: 'manual',
  key: id.toUpperCase(),
  title: `Title ${id}`,
  createdAt: 1,
  updatedAt: 1,
  done: false,
  ...over
})
const ev = (kind: 'prompt' | 'turn-stop' | 'permission-request' | 'session-end', at: number): TdEvent => {
  const b = { at, sessionId: 's' }
  switch (kind) {
    case 'prompt':
      return { kind, ...b, text: 'x', fromHelper: false }
    case 'turn-stop':
      return { kind, ...b, backgroundTasks: [] }
    case 'permission-request':
      return { kind, ...b }
    case 'session-end':
      return { kind, ...b }
  }
}

function seed(tickets: Ticket[], events: Record<string, TdEvent[]>): void {
  useUi.getState().setTickets(tickets)
  for (const [id, list] of Object.entries(events)) useUi.getState().setEvents(id, list)
}

const group = (name: string): HTMLElement => screen.getByRole('region', { name })
const titles = (el: HTMLElement): string[] => within(el).queryAllByText(/^Title /).map((t) => t.textContent ?? '')

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('TicketList', () => {
  it('groups tickets as Needs you, Working, Your turn and Not running, with counts, and hides empty groups', () => {
    seed([ticket('a', { updatedAt: 4 }), ticket('b', { updatedAt: 3 }), ticket('c', { updatedAt: 2 }), ticket('d', { updatedAt: 1 })], {
      a: [ev('prompt', 1)],
      b: [ev('prompt', 1), ev('permission-request', 2)],
      c: [ev('prompt', 1), ev('turn-stop', 2)]
    })
    render(<TicketList onNew={() => undefined} />)
    const names = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))
    expect(names).toEqual(['Needs you', 'Working', 'Your turn', 'Not running'])
    expect(titles(group('Needs you'))).toEqual(['Title b'])
    expect(titles(group('Working'))).toEqual(['Title a'])
    expect(titles(group('Your turn'))).toEqual(['Title c'])
    expect(titles(group('Not running'))).toEqual(['Title d'])
    expect(within(group('Needs you')).getByText('1', { selector: '.group-count' })).toBeTruthy()
  })

  it("a group's number moves when it changes, not when it first shows", () => {
    seed([ticket('a'), ticket('b')], {})
    render(<TicketList onNew={() => undefined} />)
    const count = (name: string): Element | null => group(name).querySelector('.group-count')
    expect(count('Not running')?.className).toBe('group-count')

    act(() => useUi.getState().upsertTicket(ticket('c')))
    const third = count('Not running')
    expect(third?.textContent).toBe('3')
    expect(third?.classList.contains('is-new')).toBe(true)
    // Each change is a new element, so its animation starts again, also back to a number that was there before.
    act(() => useUi.getState().upsertTicket(ticket('c', { done: true })))
    expect(count('Not running')?.textContent).toBe('2')
    expect(count('Not running')?.classList.contains('is-new')).toBe(true)
    expect(count('Not running')).not.toBe(third)
    // Done has just appeared: its number was never another one.
    expect(count('Done')?.className).toBe('group-count')
    // Nothing changed, nothing moves again.
    const still = count('Not running')
    act(() => useUi.getState().upsertTicket(ticket('b', { title: 'Title b, renamed' })))
    expect(count('Not running')).toBe(still)
  })

  it('gives every row its status in words, not colour alone', () => {
    seed([ticket('a'), ticket('b'), ticket('c')], {
      a: [ev('prompt', 1)],
      b: [ev('prompt', 1), ev('permission-request', 2)],
      c: [ev('prompt', 1), ev('turn-stop', 2)]
    })
    render(<TicketList onNew={() => undefined} />)
    expect(screen.getByRole('img', { name: 'Status: Working' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Status: Needs you' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Status: Your turn' })).toBeTruthy()
  })

  it('puts a started ticket whose session is not running under Not running, as ended, even if its last event was turn-stop', () => {
    seed([ticket('a', { sessionId: 'sid' })], { a: [ev('prompt', 1), ev('turn-stop', 2)] })
    useUi.getState().setRunning([])
    render(<TicketList onNew={() => undefined} />)
    expect(within(group('Not running')).getByRole('img', { name: 'Status: Ended' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Your turn' })).toBeNull()
  })

  it('keeps Done collapsed until opened', () => {
    seed([ticket('a'), ticket('d', { done: true })], {})
    render(<TicketList onNew={() => undefined} />)
    const toggle = screen.getByRole('button', { name: /Done/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(toggle.textContent).toContain('1')
    expect(screen.queryByText('Title d')).toBeNull()
    fireEvent.click(toggle)
    expect(useUi.getState().doneOpen).toBe(true)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(within(group('Done')).getByText('Title d')).toBeTruthy()
  })

  it('filters by source with the pills', () => {
    seed([ticket('m'), ticket('j', { source: 'jira' }), ticket('s', { source: 'slack' })], {})
    render(<TicketList onNew={() => undefined} />)
    const pill = (name: string): HTMLElement => screen.getByRole('button', { name })
    expect(pill('All').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(pill('Jira'))
    expect(useUi.getState().sourceFilter).toBe('jira')
    expect(pill('Jira').getAttribute('aria-pressed')).toBe('true')
    expect(titles(group('Not running'))).toEqual(['Title j'])
    fireEvent.click(pill('Slack'))
    expect(screen.queryByRole('region', { name: 'Not running' })).toBeNull()
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Other mentions'])
    fireEvent.click(screen.getByRole('button', { name: /^Other mentions/ }))
    expect(titles(group('Other mentions'))).toEqual(['Title s'])
    fireEvent.click(pill('All'))
    expect(titles(group('Not running')).sort()).toEqual(['Title j', 'Title m'])
    expect(titles(group('Other mentions'))).toEqual(['Title s'])
  })

  it('filters by the chosen repo, keeping tickets that have none', () => {
    seed([ticket('a', { repoPath: '/r/one' }), ticket('b', { repoPath: '/r/two' }), ticket('c')], {})
    useUi.getState().setSettings({ ...defaultSettings, repos: [{ path: '/r/one', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
    useUi.getState().setRepoFilter('/r/one')
    render(<TicketList onNew={() => undefined} />)
    expect(titles(group('Not running')).sort()).toEqual(['Title a', 'Title c'])
  })

  it('ignores the filters below 900 px, where the tiles and pills are hidden', () => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width: 899px'),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined
    })) as unknown as typeof window.matchMedia
    try {
      seed([ticket('m'), ticket('j', { source: 'jira', repoPath: '/r/two' })], {})
      useUi.getState().setSettings({ ...defaultSettings, repos: [{ path: '/r/one', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] })
      useUi.getState().setRepoFilter('/r/one')
      useUi.getState().setSourceFilter('manual')
      render(<TicketList onNew={() => undefined} />)
      expect(titles(group('Not running')).sort()).toEqual(['Title j', 'Title m'])
    } finally {
      Reflect.deleteProperty(window, 'matchMedia')
    }
  })

  it('says so when nothing matches the filters', () => {
    seed([ticket('m')], {})
    // Slack is read, and has brought nothing yet.
    useUi.setState({ settings: { ...defaultSettings, slackScope: 'all' }, watcher: { state: 'idle', lastCheckAt: 1 } })
    useUi.getState().setSourceFilter('slack')
    render(<TicketList onNew={() => undefined} />)
    expect(screen.getByText('No tickets match.')).toBeTruthy()
  })

  it('New asks for the new-ticket dialog', () => {
    const onNew = vi.fn()
    render(<TicketList onNew={onNew} />)
    fireEvent.click(screen.getByRole('button', { name: 'New ticket' }))
    expect(onNew).toHaveBeenCalledOnce()
  })

  it('keeps the watcher ticket out of the list (it lives in the rail)', () => {
    seed([ticket('a'), ticket('watcher', { key: 'WATCHER', title: 'Watcher', sessionId: 's' })], {})
    render(<TicketList onNew={() => undefined} />)
    expect(screen.queryByText('WATCHER')).toBeNull()
    expect(screen.getByText('Title a')).toBeTruthy()
  })
})

describe('TicketList: Slack tickets that were not started', () => {
  const waits = slackTicket([asks('Jane Doe', 'Title waits')], {}, { id: 'waits' })
  const answered = (id = 'answered', at = SENT): Ticket => slackTicket([asks('Ann Poe', `Title ${id}`, at), mine('done, thanks', at + MINUTE)], {}, { id })
  const mentions = (): HTMLElement => screen.getByRole('button', { name: /^Other mentions/ })
  const rowsOf = (name: string): string[] => within(group(name)).queryAllByRole('listitem').map((row) => row.dataset.rowId ?? '')

  it('stand in the order of the groups: those that wait on my reply before what is not running, the others after it', () => {
    seed([ticket('n'), ticket('w'), ticket('y'), waits, ticket('o'), answered(), ticket('d', { done: true })], {
      n: [ev('prompt', 1), ev('permission-request', 2)],
      w: [ev('prompt', 1)],
      y: [ev('prompt', 1), ev('turn-stop', 2)]
    })
    render(<TicketList onNew={() => undefined} />)
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Needs you', 'Working', 'Your turn', 'Waiting on your reply', 'Not running', 'Other mentions', 'Done'])
    expect(rowsOf('Waiting on your reply')).toEqual(['waits'])
    expect(rowsOf('Not running')).toEqual(['o'])
  })

  it('the other mentions start folded, with their number, and stay as I leave them', () => {
    seed([answered('a'), answered('b')], {})
    const { unmount } = render(<TicketList onNew={() => undefined} />)
    expect(mentions().getAttribute('aria-expanded')).toBe('false')
    expect(mentions().textContent).toBe('Other mentions 2')
    expect(rowsOf('Other mentions')).toEqual([])
    fireEvent.click(mentions())
    expect(mentions().getAttribute('aria-expanded')).toBe('true')
    expect(rowsOf('Other mentions')).toEqual(['a', 'b'])
    // Settings and back, or a phone layout and back.
    unmount()
    render(<TicketList onNew={() => undefined} />)
    expect(rowsOf('Other mentions')).toEqual(['a', 'b'])
    fireEvent.click(mentions())
    expect(rowsOf('Other mentions')).toEqual([])
    // Done has a fold of its own.
    expect(useUi.getState().doneOpen).toBe(false)
  })

  it('they open by themselves for the chosen ticket, once: I can fold them again', () => {
    seed([answered('a'), answered('b'), waits], {})
    render(<TicketList onNew={() => undefined} />)
    act(() => useUi.getState().select('waits'))
    expect(rowsOf('Other mentions')).toEqual([])
    act(() => useUi.getState().select('b'))
    expect(rowsOf('Other mentions')).toEqual(['a', 'b'])
    fireEvent.click(mentions())
    act(() => useUi.getState().upsertTicket(answered('c')))
    expect(rowsOf('Other mentions')).toEqual([])
    act(() => useUi.getState().select('a'))
    expect(rowsOf('Other mentions')).toHaveLength(3)
  })

  it('they open when the chosen ticket comes in among them, as after my reply in Slack', () => {
    seed([waits, answered()], {})
    useUi.getState().select('waits')
    render(<TicketList onNew={() => undefined} />)
    expect(rowsOf('Other mentions')).toEqual([])
    act(() => useUi.getState().upsertTicket({ ...waits, slack: { ...waits.slack!, messages: [...waits.slack!.messages!, mine('on it', SENT + MINUTE)] } }))
    expect(rowsOf('Other mentions')).toContain('waits')
    expect(document.querySelector('.ticket-row.is-selected')?.getAttribute('data-row-id')).toBe('waits')
  })
})

describe('TicketList: the order', () => {
  const at = (n: number): Pick<Ticket, 'sourceTime'> => ({ sourceTime: { at: n * MINUTE, kind: 'assigned' } })
  const order = (): string[] => screen.getAllByRole('listitem').map((row) => row.dataset.rowId ?? '')

  it('is that of the messages and issues, newest first, in every group', () => {
    const three = (prefix: string, over: Partial<Ticket> = {}): Ticket[] => [1, 3, 2].map((n) => ticket(`${prefix}${n}`, { ...at(n), updatedAt: 9 - n, ...over }))
    seed([...three('a'), ...three('d', { done: true }), ...three('w')], { w1: [ev('prompt', 1)], w2: [ev('prompt', 1)], w3: [ev('prompt', 1)] })
    useUi.getState().setDoneOpen(true)
    render(<TicketList onNew={() => undefined} />)
    expect(order()).toEqual(['w3', 'w2', 'w1', 'a3', 'a2', 'a1', 'd3', 'd2', 'd1'])
  })

  it('in every group the ages only ever grow downwards, whatever the tickets went through', () => {
    // Asks, answers, texts without a time, and tickets from before, with times that contradict each other.
    const minutes = (el: Element | null): number => {
      const [, n = '0', unit = 'm'] = /^(\d+)([mhd])$/.exec(el?.textContent ?? '') ?? []
      return Number(n) * { m: 1, h: 60, d: 1440 }[unit]!
    }
    const now = Date.now()
    let x = 11
    const rnd = (n: number): number => ((x = (x * 48271) % 2147483647), x % n)
    const list = Array.from({ length: 60 }, (_, n): Ticket => {
      const at = now - rnd(5000) * MINUTE
      const over = { id: `t${n}`, createdAt: now - rnd(5000) * MINUTE, updatedAt: now - rnd(5000) * MINUTE, done: rnd(5) === 0, sourceTime: { at: now - rnd(5000) * MINUTE, kind: 'sent' as const }, ...(rnd(4) === 0 && { todo: { at: now - rnd(5000) * MINUTE } }) }
      const kind = rnd(4)
      if (kind === 0) return ticket(`t${n}`, over)
      if (kind === 1) return slackTicket([asks('Jane Doe', 'a', at), mine('b', at + rnd(500) * MINUTE)], {}, over)
      if (kind === 2) return textTicket([['Jane Doe', 'a']], { textAt: at }, over)
      return slackTicket([asks('Jane Doe', 'a', at)], {}, over)
    })
    seed(list, {})
    useUi.setState({ mentionsOpen: true, doneOpen: true })
    render(<TicketList onNew={() => undefined} />)
    let rows = 0
    for (const section of screen.getAllByRole('region')) {
      const ages = [...section.querySelectorAll('.row-age')].map(minutes)
      rows += ages.length
      expect(ages, section.getAttribute('aria-label') ?? '').toEqual([...ages].sort((a, b) => a - b))
    }
    expect(rows).toBe(60)
    expect(within(group('To do')).getAllByRole('listitem').length).toBeGreaterThan(5)
  })

  it('does not change by a sync, by a Start, or by another status in the same group', () => {
    const list = ['a', 'b', 'c'].map((id, i) => ticket(id, { source: 'jira', ...at(9 - i) }))
    seed(list, { a: [ev('prompt', 1)], b: [ev('prompt', 1)], c: [ev('prompt', 1)] })
    render(<TicketList onNew={() => undefined} />)
    expect(order()).toEqual(['a', 'b', 'c'])
    act(() => useUi.getState().upsertTicket({ ...list[2]!, title: 'Title c, renamed in Jira', sourceStatus: 'In Review', updatedAt: Date.now() }))
    act(() => useUi.getState().upsertTicket({ ...list[1]!, sessionId: 's', updatedAt: Date.now() }))
    act(() => useUi.getState().setEvents('c', [ev('prompt', 1), { kind: 'turn-stop', at: 2, sessionId: 's', backgroundTasks: [{ id: 'h', type: 'subagent', status: 'running' }] }]))
    expect(within(group('Working')).getAllByRole('img', { name: 'Status: Working' }).filter((dot) => dot.classList.contains('dot-helpers-running'))).toHaveLength(1)
    expect(order()).toEqual(['a', 'b', 'c'])
  })
})

describe('TicketList: the ages', () => {
  it('all go on at the same moment, by one timer however many rows there are', () => {
    vi.useFakeTimers()
    try {
      const timers = vi.spyOn(window, 'setInterval')
      const now = Date.now()
      seed(Array.from({ length: 20 }, (_, n) => ticket(`t${n}`, { createdAt: now - 59 * MINUTE })), {})
      render(<TicketList onNew={() => undefined} />)
      const ages = (): string[] => [...new Set([...document.querySelectorAll('.row-age')].map((el) => el.textContent ?? ''))]
      expect([timers.mock.calls.length, ages()]).toEqual([1, ['59m']])
      act(() => void vi.advanceTimersByTime(MINUTE))
      expect(ages()).toEqual(['1h'])
    } finally {
      vi.useRealTimers()
      vi.restoreAllMocks()
    }
  })
})

describe('TicketList: the keyboard', () => {
  const button = (id: string): HTMLElement => document.querySelector(`[data-row-id="${id}"] button`) as HTMLElement
  const waits = slackTicket([asks('Jane Doe', 'Title waits')], {}, { id: 'waits' })
  const reply = { ...waits, slack: { ...waits.slack!, messages: [...waits.slack!.messages!, mine('on it', SENT + MINUTE)] } }

  it('stays on a row that goes to another group', () => {
    seed([ticket('a'), ticket('b')], { a: [ev('prompt', 1)], b: [ev('prompt', 1)] })
    render(<TicketList onNew={() => undefined} />)
    const before = button('b')
    before.focus()
    act(() => useUi.getState().setEvents('b', [ev('prompt', 1), ev('permission-request', 2)]))
    expect(group('Needs you').contains(button('b'))).toBe(true)
    expect(button('b')).not.toBe(before)
    expect(document.activeElement).toBe(button('b'))
    // And while rows around it come and go.
    act(() => useUi.getState().upsertTicket(ticket('c', { sourceTime: { at: 5, kind: 'created' } })))
    expect(document.activeElement).toBe(button('b'))
  })

  it('goes to the heading when the row is folded away with its new group', () => {
    seed([waits, ticket('a')], {})
    render(<TicketList onNew={() => undefined} />)
    button('waits').focus()
    act(() => useUi.getState().upsertTicket(reply))
    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Other mentions/ }))
  })

  it('stays on the chosen row, whose new group opens for it', async () => {
    seed([waits, ticket('a')], {})
    useUi.getState().select('waits')
    render(<TicketList onNew={() => undefined} />)
    button('waits').focus()
    act(() => useUi.getState().upsertTicket(reply))
    expect(document.activeElement).toBe(button('waits'))
    // Only then: a group that I open later does not take it.
    act(() => useUi.getState().upsertTicket(waits))
    act(() => useUi.getState().select('a'))
    button('waits').focus()
    act(() => useUi.getState().setMentionsOpen(false))
    act(() => useUi.getState().upsertTicket(reply))
    const heading = screen.getByRole('button', { name: /^Other mentions/ })
    expect(document.activeElement).toBe(heading)
    // A click is a moment of its own.
    await Promise.resolve()
    fireEvent.click(heading)
    expect(document.activeElement).toBe(heading)
  })

  it('is left where it is when it was not on that row, or went elsewhere', () => {
    seed([waits, ticket('a')], {})
    render(
      <>
        <TicketList onNew={() => undefined} />
        <input aria-label="elsewhere" />
      </>
    )
    act(() => useUi.getState().upsertTicket(reply))
    expect(document.activeElement).toBe(document.body)
    act(() => useUi.getState().upsertTicket(waits))
    screen.getByLabelText('elsewhere').focus()
    act(() => useUi.getState().upsertTicket(reply))
    expect(document.activeElement).toBe(screen.getByLabelText('elsewhere'))
  })

  it('is not taken back from what takes it at that very moment, as a dialog does', () => {
    const Taker = (): React.JSX.Element | null => {
      const gone = useUi((s) => !isWaiting(s.tickets['waits']!))
      const ref = useRef<HTMLInputElement>(null)
      useLayoutEffect(() => {
        if (gone) ref.current?.focus()
      }, [gone])
      return <input ref={ref} aria-label="taker" />
    }
    seed([waits, ticket('a')], {})
    render(
      <>
        <Taker />
        <TicketList onNew={() => undefined} />
      </>
    )
    button('waits').focus()
    act(() => useUi.getState().upsertTicket(reply))
    expect(document.activeElement).toBe(screen.getByLabelText('taker'))
  })
})

describe('TicketList: one stop for the keyboard', () => {
  const main = (id: string): HTMLElement => document.querySelector(`[data-row-id="${id}"] .ticket-main`) as HTMLElement
  const own = (id: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(`[data-row-id="${id}"] button`)]
  /** The rows that Tab stops at, and whether it goes on to all of their buttons and to none of any other row. */
  const stops = (): string[] => {
    const rows = [...document.querySelectorAll<HTMLElement>('[data-row-id]')].map((row) => row.dataset['rowId']!)
    for (const id of rows) expect(new Set(own(id).map((b) => b.tabIndex)).size, id).toBe(1)
    return rows.filter((id) => main(id).tabIndex === 0)
  }
  const at = (): string | undefined => {
    const row = document.activeElement?.closest<HTMLElement>('[data-row-id]')
    return row && document.activeElement?.classList.contains('ticket-main') ? row.dataset['rowId'] : undefined
  }
  const press = (key: string, more: KeyboardEventInit = {}): boolean => fireEvent.keyDown(document.activeElement!, { key, ...more })
  const list = [ticket('w'), ticket('a', { createdAt: 3 }), ticket('b', { createdAt: 2 }), ticket('t', { todo: { at: 1 } }), ticket('d', { done: true })]
  const show = (tickets: Ticket[] = list): void => {
    seed(tickets, { w: [ev('prompt', 1)] })
    render(<TicketList onNew={() => undefined} />)
  }

  it('is the first row, then the chosen one, then the one that had the focus last', () => {
    show()
    expect(stops()).toEqual(['w'])
    act(() => useUi.getState().select('b'))
    expect(stops()).toEqual(['b'])
    act(() => main('a').focus())
    expect(stops()).toEqual(['a'])
    // I come back to it, though another one is chosen, until I choose again.
    act(() => main('a').blur())
    expect(stops()).toEqual(['a'])
    act(() => useUi.getState().select('w'))
    expect(stops()).toEqual(['w'])
  })

  it('there is one whatever becomes of its row: a filter, a folded group, a ticket that is gone', () => {
    show([...list, ticket('j', { source: 'jira' })])
    act(() => useUi.setState({ doneOpen: true }))
    act(() => main('d').focus())
    expect(stops()).toEqual(['d'])
    act(() => useUi.getState().setDoneOpen(false))
    expect(stops()).toEqual(['w'])
    act(() => main('a').focus())
    act(() => useUi.getState().setSourceFilter('jira'))
    expect(stops()).toEqual(['j'])
    act(() => useUi.getState().setSourceFilter('all'))
    act(() => useUi.setState(({ tickets }) => ({ tickets: Object.fromEntries(Object.entries(tickets).filter(([id]) => id !== 'a')) })))
    expect(stops()).toHaveLength(1)
  })

  it('goes along with its row into another group', () => {
    show()
    act(() => main('b').focus())
    act(() => useUi.getState().upsertTicket({ ...list[2]!, todo: { at: 2 } }))
    expect([at(), stops()]).toEqual(['b', ['b']])
  })

  it('the arrows, Home and End go through all rows in sight, over the headings, and choose nothing', () => {
    show()
    act(() => main('w').focus())
    const way = (key: string): string | undefined => {
      // The page does not scroll for it.
      expect(press(key), key).toBe(false)
      return at()
    }
    expect([way('ArrowDown'), way('ArrowDown'), way('ArrowDown'), way('ArrowDown')]).toEqual(['t', 'a', 'b', 'b'])
    expect([way('ArrowUp'), way('Home'), way('ArrowUp'), way('End')]).toEqual(['a', 'w', 'w', 'b'])
    expect([stops(), useUi.getState().selectedId]).toEqual([['b'], null])
    act(() => useUi.setState({ doneOpen: true }))
    expect(way('End')).toBe('d')
  })

  it("from a row's own button they go on from its row", () => {
    show()
    act(() => own('t')[1]!.focus())
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Mark done')
    press('ArrowDown')
    expect(at()).toBe('a')
  })

  it.each<[string, KeyboardEventInit]>([
    ['ArrowDown', { metaKey: true }],
    ['ArrowDown', { altKey: true }],
    ['End', { shiftKey: true }],
    ['Home', { ctrlKey: true }],
    ['ArrowRight', { metaKey: true }],
    ['ArrowLeft', {}],
    ['a', {}]
  ])('%s with %o is not for the list', (key, more) => {
    show()
    act(() => main('t').focus())
    expect(press(key, more)).toBe(true)
    expect(at()).toBe('t')
  })

  it('nor are the keys in the line that adds a to-do, or on a heading', () => {
    show()
    for (const el of [screen.getByRole('textbox', { name: 'Add a to-do' }), screen.getByRole('button', { name: /^Done/ })]) {
      act(() => el.focus())
      for (const key of ['ArrowDown', 'Home', 'End']) expect(press(key), key).toBe(true)
      expect(document.activeElement).toBe(el)
    }
  })

  it('below 900 px, where the rows stand side by side, the arrows to the sides go through them too', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === PHONE_QUERY, addEventListener() {}, removeEventListener() {} }))
    try {
      show()
      act(() => main('w').focus())
      press('ArrowRight')
      expect(at()).toBe('t')
      press('ArrowLeft')
      expect(at()).toBe('w')
      press('ArrowDown')
      expect(at()).toBe('t')
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it("each row's buttons are described by the row, as it says who and what", () => {
    const jane = slackTicket([asks('Jane Doe', 'can you look?')], {}, { id: 's', todo: { at: 1 } })
    show([jane, ticket('j', { source: 'jira', key: 'PAY-412', title: 'Refund retries' })])
    const described = (id: string): string[] => own(id).slice(1).map((b) => `${b.getAttribute('aria-label')}: ${(b.getAttribute('aria-describedby') ?? '').split(' ').map((x) => document.getElementById(x)?.textContent).join(' ')}`)
    expect(described('s')).toEqual(['Mark done: Jane Doe in #payments can you look?', 'Remove from To do: Jane Doe in #payments can you look?'])
    expect(described('j')).toEqual(['Add to To do: PAY-412 Refund retries'])
    expect(screen.getByRole('button', { name: 'Add to To do', description: 'PAY-412 Refund retries' })).toBeTruthy()
  })
})

describe('TicketList: To do', () => {
  const DAY = 1440 * MINUTE
  const NOW = SENT + 10 * DAY
  const [FIRST, SECOND] = [tsAt(SENT), tsAt(SENT + 2 * MINUTE)] as [string, string]
  const thread = (over: Partial<Ticket> = {}): Ticket =>
    slackTicket([asks('Jane Doe', 'where is <https://a.test/x|the runbook>?'), mine('here', SENT + MINUTE), asks('Bob Loe', 'and the dashboard?', SENT + 2 * MINUTE)], {}, { id: 's', ...over })
  const rowOf = (id: string): HTMLElement => document.querySelector(`[data-row-id="${id}"]`) as HTMLElement
  const text = (id: string, selector: string): string | null | undefined => rowOf(id).querySelector(selector)?.textContent
  let setTodo: ReturnType<typeof vi.fn>
  let markDone: ReturnType<typeof vi.fn>
  /** The tickets as main has them: what it answers is what the rules make of them. */
  const show = (...tickets: Ticket[]): void => {
    seed(tickets, {})
    render(<TicketList onNew={() => undefined} />)
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: NOW })
    const get = (id: string): Ticket => useUi.getState().tickets[id]!
    setTodo = vi.fn(async (id: string, on: boolean, ts?: string) => withTodo(get(id), on, NOW, ts))
    markDone = vi.fn(async (id: string) => ({ ...tickedOff(get(id)), done: true }))
    setApi({ tickets: { setTodo, markDone } } as unknown as TdApi)
  })
  afterEach(() => vi.useRealTimers())

  it('stands after "Waiting on your reply", with its number; a ticket is in one of the two', () => {
    show(ticket('m'), thread({ id: 'w' }), thread({ id: 's', todo: { at: NOW - DAY } }), ticket('t', { todo: { at: NOW - MINUTE } }), ticket('d', { done: true }))
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual(['Waiting on your reply', 'To do', 'Not running', 'Done'])
    expect(within(group('To do')).getAllByRole('listitem').map((row) => row.dataset.rowId)).toEqual(['t', 's'])
    expect(within(group('To do')).getByText('2', { selector: '.group-count' })).toBeTruthy()
    expect(within(group('Waiting on your reply')).getAllByRole('listitem')).toHaveLength(1)
  })

  it('is not there without a to-do', () => {
    show(ticket('m'), ticket('d', { done: true, ticked: { at: 5 } }))
    expect(screen.queryByRole('region', { name: 'To do' })).toBeNull()
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('a row shows the tagged message, who wrote it, and how old the tag is', () => {
    show(thread({ todo: { at: NOW - 2 * DAY, messages: [FIRST] } }))
    expect([text('s', '.row-key'), text('s', '.ticket-title'), text('s', '.row-age')]).toEqual(['Jane Doe', 'where is the runbook?', '2d'])
    expect(rowOf('s').querySelector('.row-age')?.getAttribute('title')).toMatch(/^Tagged 2 days ago · \d+ \w+, \d\d:\d\d$/)
  })

  it('two tagged messages are one row, which says how many, and where', () => {
    show(thread({ todo: { at: NOW - DAY, messages: [FIRST, SECOND] } }))
    expect(within(group('To do')).getAllByRole('listitem')).toHaveLength(1)
    expect([text('s', '.row-key'), text('s', '.ticket-title')]).toEqual(['#payments', '2 messages'])
  })

  it('of a Jira ticket the message of an attached thread, beside its key', () => {
    show(ticket('j', { source: 'jira', key: 'PAY-412', linked: [thread().slack!], todo: { at: NOW, messages: [FIRST] } }))
    expect([text('j', '.row-key'), text('j', '.ticket-title')]).toEqual(['PAY-412', 'where is the runbook?'])
  })

  it('says with the bubble that somebody waits for a reply, in words too, whichever thread it is', () => {
    const answered = slackTicket([asks('Jane Doe', 'x'), mine('y', SENT + MINUTE)], {}, { id: 'a', todo: { at: NOW } })
    const waits = [asks('Ann Poe', 'four open cases')]
    show(thread({ todo: { at: NOW } }), thread({ id: 'w' }), answered, withThreads({ ...answered, id: 'b' }, waits), withThreads(ticket('j', { source: 'jira', todo: { at: NOW } }), waits))
    const signs = screen.getAllByRole('img', { name: 'Waiting on your reply in Slack' })
    expect(signs.map((el) => el.closest('li')?.dataset.rowId).sort()).toEqual(['b', 'j', 's', 'w'])
    expect(document.querySelectorAll('.is-waiting')).toHaveLength(4)
  })

  it('of several threads the tagged message is shown, whichever it is from', () => {
    const later = SENT + 5 * MINUTE
    const jira = withThreads(ticket('j', { source: 'jira', key: 'PAY-412' }), [asks('Jane Doe', 'can you look?')], [asks('Ann Poe', 'four open cases', later)])
    show({ ...jira, todo: { at: NOW, messages: [tsAt(later)] } }, { ...withThreads(thread(), [asks('Ann Poe', 'four open cases', later)]), todo: { at: NOW, messages: [tsAt(later)] } })
    expect([text('j', '.row-key'), text('j', '.ticket-title')]).toEqual(['PAY-412', 'four open cases'])
    expect([text('s', '.row-key'), text('s', '.ticket-title')]).toEqual(['Ann Poe', 'four open cases'])
  })

  it('a ticket with a session stays in its group, looks as it did, and has the mark', () => {
    show(thread({ sessionId: 'x', todo: { at: NOW - DAY, messages: [FIRST] } }), thread({ id: 'plain', sessionId: 'x' }))
    expect(screen.queryByRole('region', { name: 'To do' })).toBeNull()
    expect([text('s', '.ticket-title'), text('s', '.row-age')]).toEqual([text('plain', '.ticket-title'), text('plain', '.row-age')])
    expect(within(rowOf('s').querySelector('.ticket-main') as HTMLElement).getByRole('img', { name: 'To do' })).toBeTruthy()
    expect(within(rowOf('plain')).queryByRole('img', { name: 'To do' })).toBeNull()
  })

  describe('its button on a row', () => {
    const tag = (id: string): HTMLElement => within(rowOf(id)).getByRole('button', { name: /To do$/ })

    it('puts a ticket there and takes it out again, and says what it does', async () => {
      show(ticket('m'), ticket('n'))
      expect(tag('m').getAttribute('aria-label')).toBe('Add to To do')
      expect(tag('m').title).toBe('Add to To do')
      await act(async () => fireEvent.click(tag('m')))
      expect(setTodo).toHaveBeenLastCalledWith('m', true)
      expect(within(group('To do')).getByText('Title m')).toBeTruthy()
      expect(tag('m').getAttribute('aria-label')).toBe('Remove from To do')
      // It does not open the ticket.
      expect(useUi.getState().selectedId).toBeNull()
      await act(async () => fireEvent.click(tag('m')))
      expect(setTodo).toHaveBeenLastCalledWith('m', false)
      expect(titles(group('Not running'))).toEqual(['Title m', 'Title n'])
    })

    it('of a thread with tagged messages it takes them all out', async () => {
      show(thread({ todo: { at: NOW, messages: [FIRST, SECOND] } }))
      await act(async () => fireEvent.click(tag('s')))
      expect(setTodo).toHaveBeenLastCalledWith('s', false)
      expect(rowOf('s').closest('section')?.getAttribute('aria-label')).toBe('Waiting on your reply')
    })

    it('on a done ticket opens it again: a tick can be undone', async () => {
      useUi.getState().setDoneOpen(true)
      show(ticket('d', { done: true, ticked: { at: NOW - DAY } }))
      expect(tag('d').getAttribute('aria-label')).toBe('Add to To do')
      await act(async () => fireEvent.click(tag('d')))
      expect(within(group('To do')).getByText('Title d')).toBeTruthy()
      expect(text('d', '.row-age')).toBe('1d')
    })

    it('is a stop for the keyboard after its row, and keeps the focus when the row goes to another group', async () => {
      show(ticket('m'), ticket('n'))
      const [row, button] = within(rowOf('m')).getAllByRole('button')
      expect(row?.className).toBe('ticket-main')
      expect(button).toBe(tag('m'))
      expect(tag('m').tabIndex).toBe(0)
      tag('m').focus()
      await act(async () => fireEvent.click(tag('m')))
      expect(document.activeElement).toBe(tag('m'))
      expect(document.activeElement).not.toBe(button)
    })

    it('is heard: what happened is said, once', async () => {
      show(ticket('m'))
      await act(async () => fireEvent.click(tag('m')))
      expect(noticeStore.getState().said.map((line) => line.text)).toEqual(['Added to To do'])
      await act(async () => fireEvent.click(tag('m')))
      expect(noticeStore.getState().said.at(-1)?.text).toBe('Removed from To do')
    })

    it('says on the row why it could not', async () => {
      setTodo.mockRejectedValueOnce(new Error('tickets/m/ticket.json is damaged'))
      show(ticket('m'))
      await act(async () => fireEvent.click(tag('m')))
      expect(within(rowOf('m')).getByRole('alert').textContent).toBe('tickets/m/ticket.json is damaged')
      await act(async () => fireEvent.click(tag('m')))
      expect(within(group('To do')).queryByRole('alert')).toBeNull()
    })
  })

  describe.each([['', false], [', with Reduce motion', true]])('a double click%s', (_name, reduced) => {
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({ matches: reduced && query.includes('reduced-motion: reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
    })
    afterEach(() => void Reflect.deleteProperty(window, 'matchMedia'))
    /** Where the pointer is: at the button that stands first in this group, whichever row that is. */
    const firstIn = (name: string, button: RegExp): HTMLElement => within(group(name)).getAllByRole('button', { name: button })[0]!
    const press = (name: string, button: RegExp, detail: number): Promise<void> => act(async () => void fireEvent.click(firstIn(name, button), { detail }))
    const inTodo = (...at: number[]): Ticket[] => at.map((n) => ticket(`t${n}`, { todo: { at: NOW - n * DAY } }))

    it('on a tick does not tick the next row, which stands there by then', async () => {
      show(...inTodo(1, 2, 3))
      await press('To do', /^Mark done$/, 1)
      expect(rowOf('t2').contains(firstIn('To do', /^Mark done$/))).toBe(true)
      await press('To do', /^Mark done$/, 2)
      expect(markDone).toHaveBeenCalledExactlyOnceWith('t1')
      // The next one that is meant works.
      await press('To do', /^Mark done$/, 1)
      expect(markDone).toHaveBeenLastCalledWith('t2')
    })

    it('on a bookmark does not change the tag of the next row, in To do or in another group', async () => {
      show(...inTodo(1, 2), thread({ id: 'w1' }), thread({ id: 'w2', createdAt: 1 }))
      await press('To do', /To do$/, 1)
      await press('To do', /To do$/, 2)
      expect(setTodo).toHaveBeenCalledExactlyOnceWith('t1', false)
      const first = firstIn('Waiting on your reply', /To do$/).closest('li')?.dataset.rowId
      await press('Waiting on your reply', /To do$/, 1)
      expect(rowOf(first!).closest('section')?.getAttribute('aria-label')).toBe('To do')
      await press('Waiting on your reply', /To do$/, 2)
      expect(setTodo).toHaveBeenCalledTimes(2)
      expect(within(group('Waiting on your reply')).getAllByRole('listitem')).toHaveLength(1)
    })

    it('and Enter twice, a click without a count, takes a ticket out and puts it back', async () => {
      show(...inTodo(1, 2))
      const [button] = within(rowOf('t1')).getAllByRole('button', { name: /To do$/ })
      button!.focus()
      for (const on of [false, true]) {
        await act(async () => void fireEvent.click(document.activeElement!, { detail: 0 }))
        expect(setTodo).toHaveBeenLastCalledWith('t1', on)
      }
    })
  })

  describe('the tick', () => {
    const tick = (id: string): HTMLElement | null => within(rowOf(id)).queryByRole('button', { name: 'Mark done' })

    it('is only on the rows in To do, and marks the ticket done', async () => {
      show(ticket('m', { todo: { at: NOW } }), ticket('n'), ticket('o', { sessionId: 'x', todo: { at: NOW } }))
      expect([tick('n'), tick('o')]).toEqual([null, null])
      await act(async () => fireEvent.click(tick('m')!))
      expect(markDone).toHaveBeenCalledExactlyOnceWith('m')
      expect(screen.queryByRole('region', { name: 'To do' })).toBeNull()
      expect(screen.getByRole('button', { name: /^Done/ }).textContent).toBe('Done 1')
      expect(noticeStore.getState().said.map((line) => line.text)).toContain('Marked done')
    })

    it('leaves the keyboard at the heading of Done, where the ticket is', async () => {
      show(ticket('m', { todo: { at: NOW } }), ticket('n'))
      tick('m')!.focus()
      await act(async () => fireEvent.click(tick('m')!))
      expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Done/ }))
    })
  })

  describe('news', () => {
    const tell = (): void => act(() => receive([{ ticketId: 's', kind: 'new' }], { visible: true, selectedId: null, now: NOW }))

    it('a new message glows on the row and leaves a dot, and the ticket stays in To do', () => {
      show(thread({ todo: { at: NOW - DAY, messages: [FIRST] } }))
      const next = { ...thread({ todo: { at: NOW - DAY, messages: [FIRST] } }) }
      next.slack = { ...next.slack!, messages: [...next.slack!.messages!, asks('Bob Loe', 'anyone?', SENT + 5 * MINUTE)] }
      act(() => useUi.getState().upsertTicket(next))
      tell()
      expect(rowOf('s').closest('section')?.getAttribute('aria-label')).toBe('To do')
      expect(within(rowOf('s')).getByRole('img', { name: 'Unread' })).toBeTruthy()
      expect(text('s', '.ticket-title')).toBe('where is the runbook?')
      // The mark, the dot and the age stand in this order: below 900 px the dot is looked for from the end.
      const order = [...rowOf('s').querySelectorAll('.row-mark, .unread-dot, .row-age')].map((el) => el.className)
      expect(order).toEqual(['row-mark', 'unread-dot', 'row-age'])
    })
  })
})

describe('TicketList: how Jira is read', () => {
  beforeEach(() => seed([ticket('m'), ticket('j', { source: 'jira', key: 'PAY-1' })], {}))
  const chooseJira = (): void => {
    fireEvent.click(screen.getByRole('button', { name: 'Jira' }))
  }

  it('says "Synced N min ago via API" under the pills while Jira is chosen', () => {
    useUi.getState().setJira({ configured: true, site: 'https://t.atlassian.net', email: 'a@b.test', lastSyncAt: Date.now() - 4 * 60_000 })
    render(<TicketList onNew={() => undefined} />)
    expect(screen.queryByText('Synced 4 min ago via API')).toBeNull()
    chooseJira()
    expect(screen.getByText('Synced 4 min ago via API')).toBeTruthy()
  })

  it('is there without a pill for somebody who has Jira alone', () => {
    useUi.setState({ tickets: {} })
    useUi.getState().setJira({ configured: true, site: 'https://t.atlassian.net', email: 'a@b.test', error: 'Jira rejected the token' })
    render(<TicketList onNew={() => undefined} />)
    expect(screen.queryByRole('group', { name: 'Source' })).toBeNull()
    expect(screen.getByText('Sync failed: Jira rejected the token')).toBeTruthy()
  })

  it('says "via Claude Code" from the watcher check when no token is set, and nothing before the first check', () => {
    const { unmount } = render(<TicketList onNew={() => undefined} />)
    chooseJira()
    expect(screen.queryByText(/Synced/)).toBeNull()
    unmount()
    // Slack is signed out since yesterday, or was never read: the Jira list has a time of its own.
    useUi.getState().setWatcher({ state: 'idle', lastJiraSyncAt: Date.now() - 4 * 60_000, lastCheckAt: Date.now() - 24 * 60 * 60_000 })
    const again = render(<TicketList onNew={() => undefined} />)
    expect(screen.getByText('Synced 4 min ago via Claude Code')).toBeTruthy()
    again.unmount()
    useUi.getState().setWatcher({ state: 'idle', lastCheckAt: Date.now() - 4 * 60_000 })
    render(<TicketList onNew={() => undefined} />)
    expect(screen.queryByText(/Synced/)).toBeNull()
  })

  it('says so while issues could not be read, but not over a failed sync', () => {
    const status = { configured: true, site: 'https://t.atlassian.net', email: 'a@b.test', lastSyncAt: Date.now() - 4 * 60_000, unreadable: 1 }
    useUi.getState().setJira(status)
    render(<TicketList onNew={() => undefined} />)
    chooseJira()
    const note = (): string | null | undefined => document.querySelector('.filter-note')?.textContent
    expect(note()).toBe('Synced 4 min ago via API. 1 issue could not be read, so missing tickets are not marked.')
    act(() => useUi.getState().setJira({ ...status, error: 'Jira rejected the token' }))
    expect(note()).toBe('Sync failed: Jira rejected the token')
  })

  it('shows a failed API sync', () => {
    useUi.getState().setJira({ configured: true, site: 'https://t.atlassian.net', email: 'a@b.test', error: 'Jira rejected the token' })
    render(<TicketList onNew={() => undefined} />)
    chooseJira()
    expect(screen.getByText('Sync failed: Jira rejected the token')).toBeTruthy()
  })
})

describe('TicketList: what Jira says about a ticket', () => {
  const rowOf = (id: string): HTMLElement => document.querySelector(`[data-row-id="${id}"]`) as HTMLElement

  // Nothing marks these two done by itself: they are shown for the person to act on.
  it.each(['In Review', 'Done in Jira'])('"%s" stands beside its key, and is spoken', (sourceStatus) => {
    seed([ticket('j', { source: 'jira', key: 'PAY-412', sourceStatus })], {})
    render(<TicketList onNew={() => undefined} />)
    const shown = within(rowOf('j')).getByText(sourceStatus)
    expect(shown.previousElementSibling?.textContent).toBe('PAY-412')
    expect(shown.getAttribute('title')).toBe(`Jira: ${sourceStatus}`)
    expect(rowOf('j').querySelector('.ticket-main')?.textContent).toContain(sourceStatus)
    expect(shown.closest('[aria-hidden]')).toBeNull()
  })

  it('"Not listed" is short for one that is not in my open list: the whole of it is spoken, and in the tooltip', () => {
    seed([ticket('j', { source: 'jira', key: 'PAY-412', sourceStatus: 'Not in your open Jira list' })], {})
    render(<TicketList onNew={() => undefined} />)
    const shown = within(rowOf('j')).getByText('Not listed')
    expect(shown.getAttribute('title')).toBe('Jira: Not in your open Jira list')
    expect(within(rowOf('j')).getByRole('button', { name: /PAY-412\s*Not in your open Jira list\s*\w+\s*Title j$/ })).toBeTruthy()
    expect(within(rowOf('j')).queryByRole('button', { name: /Not listed/ })).toBeNull()
  })

  it('is only on the rows of Jira', () => {
    seed([ticket('j', { source: 'jira' }), ticket('m', { sourceStatus: 'To Do' }), slackTicket([asks('Jane Doe', 'hi')], {}, { sourceStatus: 'To Do' })], {})
    render(<TicketList onNew={() => undefined} />)
    expect(document.querySelector('.row-jira')).toBeNull()
  })
})

describe('TicketList: a Slack thread that is attached to a ticket', () => {
  // One time for all: with a millisecond between two tickets the later one would stand first.
  const now = Date.now()
  const asksMe = [asks('Jane Doe', 'can you check why the refunds fail?')]
  const answered = [...asksMe, mine('done, thanks', SENT + MINUTE)]
  const issue = (id: string, over: Partial<Ticket> = {}): Ticket =>
    ticket(id, { source: 'jira', key: `PAY-${id}`, sourceStatus: 'In Review', sourceTime: { at: now - 3 * 24 * 60 * MINUTE, kind: 'assigned' }, ...over })
  const rowOf = (id: string): HTMLElement => document.querySelector(`[data-row-id="${id}"]`) as HTMLElement
  const rowsOf = (name: string): string[] => within(group(name)).queryAllByRole('listitem').map((row) => row.dataset.rowId ?? '')
  const mark = (id: string): Array<string | null | undefined> => {
    const el = rowOf(id).querySelector('.row-thread') ?? rowOf(id).querySelector('.row-source.is-slack')
    return [el?.getAttribute('aria-label'), el?.getAttribute('title'), el?.classList.contains('is-waiting') ? 'filled' : 'plain']
  }
  const WAITS = 'Waiting on your reply in Slack'
  const show = (tickets: Ticket[], events: Record<string, TdEvent[]> = {}): void => {
    seed(tickets, events)
    render(<TicketList onNew={() => undefined} />)
  }

  it('the row keeps its own title and its Jira time, and stands by that time; only the mark and the group speak of the thread', () => {
    const waits = (id: string, at: number): Ticket => slackTicket([asks('Ann Poe', `Title ${id}`, at)], {}, { id })
    show([withThreads(issue('1'), asksMe), waits('newer', now - 24 * 60 * MINUTE), waits('older', now - 9 * 24 * 60 * MINUTE)])
    expect(rowsOf('Waiting on your reply')).toEqual(['newer', '1', 'older'])
    const row = rowOf('1')
    expect([row.querySelector('.ticket-title')?.textContent, row.querySelector('.row-key')?.textContent, row.querySelector('.row-age')?.textContent]).toEqual(['Title 1', 'PAY-1', '3d'])
    expect(row.querySelector('.row-age')?.getAttribute('title')).toMatch(/^Assigned 3 days ago/)
    expect(row.textContent).not.toMatch(/Jane|refunds/)
  })

  it('without a session it waits on my reply until each of its threads is answered', () => {
    show([withThreads(issue('1'), answered, asksMe), withThreads(issue('2'), answered), issue('3')])
    expect(rowsOf('Waiting on your reply')).toEqual(['1'])
    expect(rowsOf('Not running')).toEqual(['2', '3'])
    expect([mark('1'), mark('2'), mark('3')]).toEqual([[WAITS, WAITS, 'filled'], ['Slack thread', 'Slack thread', 'plain'], [undefined, undefined, 'plain']])
    act(() => useUi.getState().upsertTicket(withThreads(issue('1'), answered, answered)))
    expect(screen.queryByRole('region', { name: 'Waiting on your reply' })).toBeNull()
    expect(mark('1')).toEqual(['2 Slack threads', '2 Slack threads', 'plain'])
  })

  it('the mark is spoken with the row, after its title', () => {
    show([withThreads(issue('1'), asksMe)])
    expect(within(rowOf('1')).getByRole('button', { name: new RegExp(`Title 1\\s*${WAITS}$`) })).toBeTruthy()
  })

  it('with a session it stays in its group, and the mark says that the thread waits', () => {
    const list = [withThreads(issue('1', { sessionId: 's' }), asksMe), withThreads(issue('2', { sessionId: 's' }), asksMe), withThreads(issue('3', { sessionId: 's' }), asksMe)]
    show(list, { 1: [ev('prompt', 1)], 2: [ev('prompt', 1), ev('permission-request', 2)], 3: [ev('prompt', 1), ev('session-end', 2)] })
    expect([rowsOf('Working'), rowsOf('Needs you'), rowsOf('Not running')]).toEqual([['1'], ['2'], ['3']])
    for (const id of ['1', '2', '3']) expect(mark(id)).toEqual([WAITS, WAITS, 'filled'])
  })

  describe('a filled bubble says that a thread waits, and is on every ticket of which one does', () => {
    const cases = (['slack', 'jira', 'manual'] as const).flatMap((source) =>
      (source === 'slack' ? ['answered', 'waits'] : ['none']).flatMap((own) =>
        ['none', 'answered', 'waits'].flatMap((attached) =>
          [false, true].flatMap((session) => [false, true].flatMap((done) => [false, true].map((tagged) => ({ source, own, attached, session, done, tagged }))))
        )
      )
    )
    it.each(cases)('$source, its own $own, attached $attached, session $session, done $done, tagged $tagged', ({ source, own, attached, session, done, tagged }) => {
      const over: Partial<Ticket> = { id: 'x', done, ...(session && { sessionId: 's' }), ...(tagged && { todo: { at: now } }) }
      const base = source === 'slack' ? slackTicket(own === 'waits' ? asksMe : answered, {}, over) : ticket('x', { source, ...over })
      const t = attached === 'none' ? base : withThreads(base, attached === 'waits' ? asksMe : answered)
      useUi.setState({ doneOpen: true, mentionsOpen: true })
      show([t], session ? { x: [ev('prompt', 1)] } : {})
      const waits = !done && (own === 'waits' || attached === 'waits')
      const inTodo = tagged && !session && !done
      const inGroup = waits && !session && !inTodo
      expect(rowOf('x').closest('section')?.getAttribute('aria-label') === 'Waiting on your reply').toBe(inGroup)
      expect(rowOf('x').closest('section')?.getAttribute('aria-label') === 'To do').toBe(inTodo)
      // One sign, one meaning, in whichever group the row stands: below 900 px no heading says it.
      expect(rowOf('x').querySelectorAll('.is-waiting')).toHaveLength(waits ? 1 : 0)
      if (waits) expect(mark('x')).toEqual([WAITS, WAITS, 'filled'])
      // Every one that waits is counted at the heading: as a row of the group, or at its bubble. Not one in To do: I said "later",
      // and the words there are about tickets that I have started.
      const heading = document.querySelector('[data-group-id="waiting"]')
      expect([heading?.querySelector('.group-count')?.textContent, heading?.querySelector('.group-elsewhere')?.textContent]).toEqual(waits && !inTodo ? [inGroup ? '1' : '0', inGroup ? undefined : '1'] : [undefined, undefined])
    })
  })

  it('a ticket that is done waits for nothing', () => {
    useUi.setState({ doneOpen: true })
    show([withThreads(issue('1', { done: true }), asksMe)])
    expect([rowsOf('Done'), mark('1')]).toEqual([['1'], ['Slack thread', 'Slack thread', 'plain']])
  })

  describe('one that a session keeps elsewhere is counted where I look for it', () => {
    const heading = (): HTMLElement => within(group('Waiting on your reply')).getByRole('heading')
    /** The rows here, and those elsewhere. */
    const numbers = (): Array<string | null | undefined> => ['.group-count', '.group-elsewhere'].map((part) => heading().querySelector(part)?.textContent)
    const ONE = '1 more in a ticket you have started. Show it.'
    const chosen = (): string | null => useUi.getState().selectedId
    const at = (days: number): Partial<Ticket> => ({ sourceTime: { at: now - days * 24 * 60 * MINUTE, kind: 'assigned' } })
    const running = (id: string, days: number): Ticket => withThreads(issue(id, { sessionId: 's', ...at(days) }), asksMe)

    it('beside the number of rows here, at the sign that its row has; a click on that chooses it, whatever is in front', () => {
      show([withThreads(issue('1'), asksMe), withThreads(issue('5'), asksMe), running('2', 1)], { 2: [ev('prompt', 1)] })
      expect(numbers()).toEqual(['2', '1'])
      expect(rowsOf('Waiting on your reply')).toEqual(['1', '5'])
      useUi.getState().setView('settings')
      const count = screen.getByRole('button', { name: ONE })
      expect([count.getAttribute('title'), count.querySelector('.icon')?.getAttribute('data-icon')]).toEqual([ONE, 'message-circle'])
      fireEvent.click(count)
      expect([useUi.getState().view, chosen()]).toEqual(['dashboard', '2'])
    })

    it('also when the group has no row of its own; and nothing of it is there once it is answered', () => {
      show([running('2', 1), issue('3')], { 2: [ev('prompt', 1)] })
      expect(numbers()).toEqual(['0', '1'])
      expect(within(group('Waiting on your reply')).queryByRole('list')).toBeNull()
      act(() => useUi.getState().upsertTicket(withThreads(issue('2', { sessionId: 's' }), answered)))
      expect(screen.queryByRole('region', { name: 'Waiting on your reply' })).toBeNull()
    })

    it('of several the clicks choose one after the other, in the order of the list', () => {
      show([running('2', 5), running('3', 1), running('4', 3)], { 2: [ev('prompt', 1)], 3: [ev('prompt', 1)] })
      const count = screen.getByRole('button', { name: '3 more in tickets you have started. Show the next.' })
      const seen = [1, 2, 3, 4].map(() => {
        fireEvent.click(count)
        return chosen()
      })
      expect(seen).toEqual(['3', '4', '2', '3'])
    })

    it('brings its row into sight again when it is chosen already', () => {
      show([running('2', 1)], { 2: [ev('prompt', 1)] })
      const count = screen.getByRole('button', { name: ONE })
      fireEvent.click(count)
      const scrolled: Array<string | null> = []
      Element.prototype.scrollIntoView = function (this: Element) {
        scrolled.push(this.getAttribute('data-row-id'))
      }
      try {
        fireEvent.click(count)
        expect(scrolled).toEqual(['2'])
      } finally {
        Reflect.deleteProperty(Element.prototype, 'scrollIntoView')
      }
    })

    it('goes by the filters, as the rows do', () => {
      show([running('2', 1), ticket('m')], { 2: [ev('prompt', 1)] })
      fireEvent.click(screen.getByRole('button', { name: 'Manual' }))
      expect(screen.queryByRole('region', { name: 'Waiting on your reply' })).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: 'Slack' }))
      expect(numbers()).toEqual(['0', '1'])
      expect(rowsOf('Working')).toEqual(['2'])
    })

    it('below 900 px, where no such heading is drawn, there is no empty group, and the mark is on its row', () => {
      const before = window.matchMedia
      window.matchMedia = ((query: string) => ({ matches: query.includes('max-width: 899px'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
      try {
        show([running('2', 1)], { 2: [ev('prompt', 1)] })
        expect(screen.queryByRole('region', { name: 'Waiting on your reply' })).toBeNull()
        expect(mark('2')).toEqual([WAITS, WAITS, 'filled'])
      } finally {
        window.matchMedia = before
      }
    })
  })
})

describe('TicketList: a Slack row is a preview of the message', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(SENT + 120 * MINUTE)
  })
  afterEach(() => {
    vi.useRealTimers()
    document.head.innerHTML = ''
  })

  /** The rows of these tickets, as they stand in the list with no group folded. */
  function rows(...tickets: Ticket[]): HTMLElement[] {
    seed(tickets, {})
    useUi.getState().setMentionsOpen(true)
    render(<TicketList onNew={() => undefined} />)
    return screen.getAllByRole('listitem')
  }
  const text = (row: HTMLElement, selector: string): string | null | undefined => row.querySelector(selector)?.textContent

  it('has who wrote and how old the message is, then the message; where it was is in the tooltip and is spoken', () => {
    const [row] = rows(slackTicket([asks('Jane Doe', '> <@U1|sam> can you\n> check the refunds?')], {}, { updatedAt: SENT + 119 * MINUTE })) as [HTMLElement]
    const author = within(row).getByText('Jane Doe')
    expect(author.getAttribute('title')).toBe('Jane Doe in #payments')
    expect(text(row, '.row-age')).toBe('2h')
    const message = within(row).getByText('@sam can you check the refunds?')
    // All of it is on the card beside the list.
    expect(message.hasAttribute('title')).toBe(false)
    expect(within(row).getByRole('button', { name: /^Status: Not started\s*Waiting on your reply in Slack\s*Jane Doe in #payments\s*2h\s*@sam can you check the refunds\?$/ })).toBeTruthy()
    // Not to be seen anywhere: neither the key, nor the channel.
    const seen = [...row.querySelectorAll('.row-meta > *:not(.sr-only), .ticket-title')].map((el) => el.textContent)
    expect(seen.join(' ')).not.toMatch(/payments|SLACK-1/)
  })

  it('has a chat bubble that is spoken as Slack, or as waiting there, and no hash', () => {
    const answered = slackTicket([asks('Jane Doe', 'hi'), mine('hello', SENT + MINUTE)], {}, { id: 'answered' })
    useUi.setState({ mentionsOpen: true })
    rows(slackTicket([asks('Jane Doe', 'hi')]), answered)
    for (const name of ['Slack', 'Waiting on your reply in Slack']) {
      const row = screen.getByRole('img', { name }).closest('li')
      expect(row?.querySelector('.row-source [data-icon="message-circle"]')).not.toBeNull()
      expect(row?.querySelector('[data-icon="hash"]')).toBeNull()
    }
  })

  it('a ticket from before shows its channel in the place of the name, and never "@you in"', () => {
    const [row] = rows(oldSlackTicket()) as [HTMLElement]
    expect(within(row).getByText('#payments', { selector: '.row-key' }).getAttribute('title')).toBe('Message in #payments')
    expect(within(row).getByText('can you check why the refunds fail? It began after the last release.')).toBeTruthy()
    // Nothing says when this message was written but the ticket's own time.
    expect(text(row, '.row-age')).toBe('2h')
    expect(row.outerHTML).not.toContain('@you in')
  })

  it('without an open ask it shows the latest message and its age, also when that is mine', () => {
    const [row] = rows(directTicket([asks('Jane Doe', 'can you look?'), mine('on it', SENT + 60 * MINUTE)])) as [HTMLElement]
    expect(text(row, '.ticket-title')).toBe('You: on it')
    expect(text(row, '.row-key')).toBe('Jane Doe')
    expect(row.querySelector('.row-key')?.getAttribute('title')).toBe('Direct message with Jane Doe')
    expect(text(row, '.sr-only')).toBe('Direct message with Jane Doe')
    expect(text(row, '.row-age')).toBe('1h')
    // Of the message that is shown, as the age is.
    expect(row.querySelector('.row-age')?.getAttribute('title')).toMatch(/^Sent 1 hour ago · /)
  })

  it('of several texts without a time it shows the newest, who wrote that, and when it came', () => {
    const [row] = rows(textTicket([['Jane Doe', 'can you look?'], ['Bob Loe', 'and the export job?']], { textAt: SENT + 90 * MINUTE })) as [HTMLElement]
    expect([text(row, '.row-key'), text(row, '.ticket-title'), text(row, '.row-age')]).toEqual(['Bob Loe', 'and the export job?', '30m'])
    expect(row.textContent).not.toMatch(/Jane|can you look/)
  })

  it('the order is that of the times the rows show, also when that is of my own message', () => {
    const answered = slackTicket([asks('Jane Doe', 'an older ask'), mine('on it', SENT + 90 * MINUTE)], {}, { id: 'older' })
    const later = slackTicket([asks('Ann Poe', 'a later ask', SENT + 60 * MINUTE), mine('done', SENT + 61 * MINUTE)], {}, { id: 'later' })
    const shown = rows(answered, later)
    expect(shown.map((row) => row.dataset.rowId)).toEqual(['older', 'later'])
    expect(shown.map((row) => text(row, '.row-age'))).toEqual(['30m', '59m'])
  })

  it('cuts the message after two lines; in a narrow window, which has no card, the tooltip has at most 300 characters of it', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query === PHONE_QUERY, addEventListener() {}, removeEventListener() {} }))
    const css = document.createElement('style')
    css.textContent = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/shell.css'), 'utf8')
    document.head.append(css)
    const [row] = rows(slackTicket([asks('Jane Doe', 'word '.repeat(200))])) as [HTMLElement]
    const message = row.querySelector('.ticket-title') as HTMLElement
    expect(message.classList.contains('two-lines')).toBe(true)
    expect(getComputedStyle(message).overflow).toBe('hidden')
    expect(getComputedStyle(message).whiteSpace).toBe('normal')
    expect(css.textContent).toMatch(/\.two-lines\s*{[^}]*-webkit-line-clamp: 2;/)
    const tooltip = message.getAttribute('title') ?? ''
    expect(tooltip.endsWith('word…')).toBe(true)
    expect(Array.from(tooltip).length).toBeLessThanOrEqual(300)
    vi.unstubAllGlobals()
  })

  it('shows what looks like HTML as the text it is', () => {
    const html = '<img src=x onerror=alert(1)>'
    const [row] = rows(slackTicket([asks('<b>Jane</b>', html)])) as [HTMLElement]
    expect(within(row).getByText(html)).toBeTruthy()
    expect(within(row).getByText('<b>Jane</b>')).toBeTruthy()
    expect(row.querySelector('img, b')).toBeNull()
  })

  it('has a tile in the colour of where it is from, and the pills have the same: Slack, Teams, Jira and my own', () => {
    const all = rows(slackTicket([asks('Ann Poe', 'hello')], {}, { id: 's' }), ticket('j', { source: 'jira', key: 'PAY-1' }), ticket('m', {}))
    expect(all.map((row) => row.querySelector('.row-source')!.className.replace(' is-waiting', '')).sort()).toEqual(['row-source is-jira', 'row-source is-manual', 'row-source is-slack'])
    // The key says it of the other two, so nobody hears it twice.
    expect(all.map((row) => row.querySelector('.row-source')!.getAttribute('aria-hidden')).filter(Boolean)).toHaveLength(2)
    const pills = within(screen.getByRole('group', { name: 'Source' })).getAllByRole('button')
    expect(pills.map((p) => [p.textContent, p.querySelector('.pill-from')?.className])).toEqual([['All', undefined], ['Slack', 'pill-from is-slack'], ['Jira', 'pill-from is-jira'], ['Manual', 'pill-from is-manual']])
  })

  it('leaves the rows of Jira and of my own tickets as they are', () => {
    const updatedAt = SENT + 116 * MINUTE
    const [jira, manual] = rows(ticket('j', { source: 'jira', key: 'PAY-412', updatedAt, sourceTime: { at: SENT, kind: 'assigned' } }), ticket('m', { createdAt: SENT - 60 * MINUTE, updatedAt })) as [HTMLElement, HTMLElement]
    for (const [row, key, title, icon] of [[jira, 'PAY-412', 'Title j', 'diamond'], [manual, 'M', 'Title m', 'pencil']] as const) {
      expect(text(row, '.row-key')).toBe(key)
      expect(row.querySelector('.row-key')?.getAttribute('title')).toBe(key)
      expect(text(row, '.ticket-title')).toBe(title)
      expect(row.querySelector('.ticket-title')?.className).toBe('ticket-title')
      expect(row.querySelector('.row-source .icon')?.getAttribute('data-icon')).toBe(icon)
      expect(row.querySelector('.sr-only')).toBeNull()
    }
    // How long I have had them, not when the app last saved them.
    expect(text(jira, '.row-age')).toBe('2h')
    expect(text(manual, '.row-age')).toBe('3h')
    expect(jira.querySelector('.row-age')?.getAttribute('title')).toMatch(/^Assigned 2 hours ago · /)
    expect(manual.querySelector('.row-age')?.getAttribute('title')).toMatch(/^Created 3 hours ago · /)
  })

  it('an answered direct message without a name for a label has the name of who wrote', () => {
    const [row] = rows(directTicket([asks('Jane Doe', 'can you look?'), mine('on it', SENT + MINUTE)], { channel: 'D0123ABCD' })) as [HTMLElement]
    expect([text(row, '.row-key'), text(row, '.ticket-title'), text(row, '.sr-only')]).toEqual(['Jane Doe', 'You: on it', 'Direct message with Jane Doe'])
  })
})
