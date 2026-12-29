import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { LIST_KEEPS_MS, NO_MOVES, NO_ROUTE, type JiraMove, type JiraMoveResult, type JiraMoves, type JiraRoute } from '@shared/jiraMoves'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { JiraStatus, onJiraNews, resetJiraStatus } from '../../src/renderer/src/dashboard/JiraStatus'
import { TicketHeader } from '../../src/renderer/src/dashboard/TicketHeader'
import { useUi } from '../../src/renderer/src/store'
import { TicketRow } from '../../src/renderer/src/tickets/TicketRow'

const ticket: Ticket = { id: 'PAY-7', source: 'jira', key: 'PAY-7', title: 'Refunds fail', url: 'https://team.atlassian.net/browse/PAY-7', sourceStatus: 'In Progress', createdAt: 1, updatedAt: 1, done: false }
const MOVES: JiraMove[] = [
  { id: '31', name: 'Ask for review', to: 'In Review', category: 'in-progress', needsFields: false },
  { id: '11', name: 'To Do', to: 'To Do', category: 'todo', needsFields: false },
  { id: '21', name: 'Send back', to: 'In Progress', category: 'in-progress', needsFields: false },
  { id: '22', name: 'Keep going', to: 'In Progress', category: 'in-progress', needsFields: false },
  { id: '41', name: 'Close', to: 'Done', category: 'done', needsFields: false },
  { id: '51', name: 'Reject', to: 'Rejected', category: 'done', needsFields: true }
]

const api = {
  route: vi.fn<(id: string) => Promise<JiraRoute>>(),
  moves: vi.fn<(id: string) => Promise<JiraMoves>>(),
  move: vi.fn<(id: string, moveId: string) => Promise<JiraMoveResult>>(),
  check: vi.fn<(id: string) => Promise<JiraMoveResult>>(),
  openLink: vi.fn<(url: string) => Promise<void>>(),
  markDone: vi.fn<(id: string) => Promise<Ticket>>()
}
const listed = (over: Partial<Extract<JiraMoves, { ok: true }>> = {}): JiraMoves => ({ ok: true, via: 'claude', current: 'In Progress', moves: MOVES, ...over })
const now = (sourceStatus: string): JiraMoveResult => ({ ok: true, ticket: { ...ticket, sourceStatus, updatedAt: 2 } })

/** The chip of whatever ticket the store has under that id, as the header shows it. */
function Shown({ id = 'PAY-7' }: { id?: string }) {
  const t = useUi((s) => s.tickets[id])
  return t ? <JiraStatus key={id} ticket={t} /> : null
}
const chip = (): HTMLButtonElement => screen.getByRole('button', { name: /^Jira status/ })
const menu = (): HTMLElement | null => screen.queryByRole('menu')
const items = (): HTMLElement[] => within(menu()!).getAllByRole('menuitem')
const item = (name: RegExp): HTMLElement => within(menu()!).getByRole('menuitem', { name })
const said = (): string | null => screen.getByRole('status').textContent
const press = (key: string, el: Element = document.activeElement!): boolean => fireEvent.keyDown(el, { key })
const show = async (t: Ticket = ticket): Promise<void> => {
  useUi.getState().setTickets([t])
  render(<Shown id={t.id} />)
  await act(async () => undefined)
}
/** As a person does: the browser moves the focus to a button that is clicked. */
const click = async (el: HTMLElement): Promise<void> => {
  el.focus()
  await act(async () => void fireEvent.click(el))
}
const open = async (): Promise<void> => {
  await click(chip())
  await waitFor(() => expect(menu()).toBeTruthy())
}
/** An answer that comes when the test says so. */
function later<T>(): { promise: Promise<T>; come: (value: T) => Promise<void> } {
  let resolvePromise: (value: T) => void = () => undefined
  const promise = new Promise<T>((r) => (resolvePromise = r))
  return { promise, come: (value) => act(async () => resolvePromise(value)) }
}

beforeEach(() => {
  api.route.mockReset().mockResolvedValue({ ok: true, via: 'claude' })
  // As main does: the ticket has taken over the status that comes with the list.
  api.moves.mockReset().mockImplementation(async (id) => listed({ current: useUi.getState().tickets[id]?.sourceStatus || 'Unknown' }))
  api.move.mockReset().mockResolvedValue(now('In Review'))
  api.check.mockReset().mockResolvedValue(now('In Review'))
  api.openLink.mockReset().mockResolvedValue(undefined)
  api.markDone.mockReset().mockImplementation(async (id) => ({ ...useUi.getState().tickets[id]!, done: true }))
  setApi({ jira: { route: api.route, moves: api.moves, move: api.move, check: api.check }, system: { openLink: api.openLink }, tickets: { markDone: api.markDone }, terminal: { prefillPending: async () => false } } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  resetJiraStatus()
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.useRealTimers()
  document.head.innerHTML = ''
})

const open_ = open

describe('the chip', () => {
  it('says what Jira says, with its name before it, and asks Jira nothing by itself', async () => {
    await show()
    expect(chip().textContent).toBe('JiraIn Progress')
    expect(chip().getAttribute('aria-label')).toBe('Jira status: In Progress. Change it')
    expect(chip().getAttribute('aria-haspopup')).toBe('menu')
    expect(chip().getAttribute('aria-expanded')).toBe('false')
    expect(api.route).toHaveBeenCalledWith('PAY-7')
    expect(api.moves).not.toHaveBeenCalled()
    expect(api.move).not.toHaveBeenCalled()
  })

  it('is in the header of a Jira ticket beside its own status, and of no other ticket', async () => {
    const { rerender } = render(<TicketHeader ticket={ticket} />)
    await act(async () => undefined)
    expect(screen.getByRole('img', { name: 'Status: Not started' })).toBeTruthy()
    expect(chip()).toBeTruthy()
    for (const source of ['slack', 'manual'] as const) {
      rerender(<TicketHeader ticket={{ ...ticket, id: source, source }} />)
      expect(screen.queryByRole('button', { name: /^Jira status/ })).toBeNull()
    }
    expect(api.route).toHaveBeenCalledTimes(1)
  })

  it('shows a name from Jira as text', async () => {
    await show({ ...ticket, sourceStatus: '<b>Bold</b>' })
    expect(chip().querySelector('b')).toBeNull()
    expect(chip().textContent).toContain('<b>Bold</b>')
  })

  it('without a status it says so', async () => {
    await show({ ...ticket, sourceStatus: undefined })
    expect(chip().getAttribute('aria-label')).toBe('Jira status: Unknown. Change it')
  })
})

describe('grey', () => {
  // In braces: vitest calls a function that is given back when the test is over.
  beforeEach(() => void api.route.mockResolvedValue({ ok: false, reason: NO_ROUTE }))

  it('has the reason as its tooltip and in its spoken name, and can still be reached', async () => {
    await show()
    expect(chip().getAttribute('aria-disabled')).toBe('true')
    expect(chip().disabled).toBe(false)
    expect(chip().title).toBe(NO_ROUTE)
    expect(chip().getAttribute('aria-label')).toBe(`Jira status: In Progress. It can't be changed here. ${NO_ROUTE}`)
    expect(chip().className).toContain('is-off')
    expect(chip().hasAttribute('aria-haspopup')).toBe(false)
  })

  it('a click says the reason where everybody can read it, and asks Jira nothing', async () => {
    await show()
    await click(chip())
    expect(said()).toBe(NO_ROUTE)
    // It says what to do, and is no failure.
    const note = screen.getByRole('status').closest('.jira-note')!
    expect([note.classList.contains('sr-only'), note.classList.contains('is-problem')]).toEqual([false, false])
    expect(menu()).toBeNull()
    expect(api.moves).not.toHaveBeenCalled()
  })

  it('goes away once there is a way: a saved token, a new check, the network, or the window in front again', async () => {
    await show()
    const ways: Array<() => void> = [
      () => useUi.getState().setJira({ configured: true, site: 'https://team.atlassian.net' }),
      () => useUi.getState().setWatcherRuns([{ id: 'r', startedAt: 1, outcome: 'success', tools: [], slackItems: 0, jiraTickets: 0 }]),
      () => void window.dispatchEvent(new Event('online')),
      () => void window.dispatchEvent(new Event('focus'))
    ]
    for (const way of ways) {
      const before = api.route.mock.calls.length
      await act(async () => way())
      expect(api.route.mock.calls.length).toBe(before + 1)
    }
    api.route.mockResolvedValue({ ok: true, via: 'api' })
    await act(async () => void window.dispatchEvent(new Event('focus')))
    expect(chip().hasAttribute('aria-disabled')).toBe(false)
  })

  it('looks again on a click: what was missing may be there now', async () => {
    await show()
    api.route.mockResolvedValue({ ok: true, via: 'claude' })
    await click(chip())
    await waitFor(() => expect(menu()).toBeTruthy())
  })

  it('an app that does not answer is a reason too', async () => {
    api.route.mockRejectedValue(new Error('No handler registered'))
    await show()
    expect(chip().getAttribute('aria-disabled')).toBe('true')
    expect(chip().title).toContain('No handler registered')
  })
})

describe('asking for the list', () => {
  it('says whom it asks, does so once, and opens the list', async () => {
    const answer = later<JiraMoves>()
    api.moves.mockReturnValue(answer.promise)
    await show()
    await click(chip())
    expect(chip().textContent).toBe('JiraAsking…')
    // On the chip it is short, as the chip stays as wide as its status makes it. What is spoken and the tooltip have all of it.
    expect(said()).toBe('Asking Claude Code…')
    expect(chip().title).toBe('In Progress. Asking Claude Code…')
    expect(chip().getAttribute('aria-busy')).toBe('true')
    await click(chip())
    expect(api.moves).toHaveBeenCalledTimes(1)
    await answer.come(listed())
    expect(menu()).toBeTruthy()
    expect(chip().getAttribute('aria-expanded')).toBe('true')
    expect(chip().textContent).toBe('JiraIn Progress')
  })

  it('the chip stays as wide as it was: its status and its arrow keep their room under the short word', async () => {
    const answer = later<JiraMoves>()
    api.moves.mockReturnValue(answer.promise)
    await show()
    const arrow = (): Element | null => chip().querySelector('[data-icon="chevron-down"]')
    const holds = (): string | undefined => chip().querySelector<HTMLElement>('.jira-now')?.dataset['holds']
    expect([holds(), arrow() !== null]).toEqual([undefined, true])
    await click(chip())
    expect([holds(), arrow() !== null]).toEqual(['In Progress', true])
    // The list waits for the person, who is somewhere else by now.
    act(() => chip().blur())
    await answer.come(listed())
    expect([chip().textContent, holds(), arrow() !== null]).toEqual(['JiraChoose', 'In Progress', true])
    await click(chip())
    expect([chip().textContent, holds(), arrow() !== null]).toEqual(['JiraIn Progress', undefined, true])
  })

  it('with a token it asks Jira', async () => {
    api.route.mockResolvedValue({ ok: true, via: 'api' })
    api.moves.mockReturnValue(new Promise(() => undefined))
    await show()
    await click(chip())
    expect(chip().textContent).toBe('JiraAsking…')
  })

  it('a list that cannot be had leaves the status, turns the chip grey and says why; a click asks again', async () => {
    api.moves.mockResolvedValueOnce({ ok: false, reason: NO_MOVES })
    await show()
    await click(chip())
    expect(said()).toBe(NO_MOVES)
    expect(chip().textContent).toBe('JiraIn Progress')
    expect(chip().className).toContain('is-off')
    expect(chip().title).toBe(NO_MOVES)
    await click(chip())
    await waitFor(() => expect(menu()).toBeTruthy())
    expect(said()).not.toBe(NO_MOVES)
    expect(chip().className).not.toContain('is-off')
  })

  it('a call that breaks is a reason too', async () => {
    api.moves.mockRejectedValue(new Error("Error invoking remote method 'jira:moves': Error: gone"))
    await show()
    await click(chip())
    expect(said()).toBe('gone')
  })

  describe('while the person has gone on to something else', () => {
    it('no list opens over what they do: the chip says that it is there, and a click opens it at once', async () => {
      const answer = later<JiraMoves>()
      api.moves.mockReturnValue(answer.promise)
      await show()
      const other = document.body.appendChild(document.createElement('input'))
      await click(chip())
      other.focus()
      await answer.come(listed())
      expect(menu()).toBeNull()
      expect(document.activeElement).toBe(other)
      expect(chip().textContent).toBe('JiraChoose')
      expect(said()).toBe("Jira's status changes are here. Choose one.")
      await click(chip())
      expect(menu()).toBeTruthy()
      expect(api.moves).toHaveBeenCalledTimes(1)
      other.remove()
    })

    it('to another ticket: that one has its own chip, and the first is as it was left', async () => {
      const answer = later<JiraMoves>()
      api.moves.mockReturnValue(answer.promise)
      const other = { ...ticket, id: 'PAY-8', key: 'PAY-8', sourceStatus: 'Blocked' }
      useUi.getState().setTickets([ticket, other])
      const { rerender } = render(<Shown />)
      await act(async () => undefined)
      await click(chip())
      rerender(<Shown id="PAY-8" />)
      await act(async () => undefined)
      expect(chip().textContent).toBe('JiraBlocked')
      await answer.come(listed())
      expect(menu()).toBeNull()
      rerender(<Shown />)
      await act(async () => undefined)
      expect(chip().textContent).toBe('JiraChoose')
    })
  })

  it('a list of Claude Code is kept for a while; one of Jira is asked for each time', async () => {
    vi.useFakeTimers({ now: 1_000_000, toFake: ['Date'] })
    await show()
    await open()
    press('Escape')
    await open()
    expect(api.moves).toHaveBeenCalledTimes(1)
    press('Escape')
    vi.setSystemTime(1_000_000 + LIST_KEEPS_MS)
    await open()
    expect(api.moves).toHaveBeenCalledTimes(2)
    press('Escape')
    api.moves.mockResolvedValue(listed({ via: 'api' }))
    vi.setSystemTime(1_000_000 + 2 * LIST_KEEPS_MS)
    await open()
    press('Escape')
    await open()
    expect(api.moves).toHaveBeenCalledTimes(4)
  })

  it('"Choose a status" goes back to the status when the list is no longer good', async () => {
    vi.useFakeTimers({ now: 1_000_000 })
    const answer = later<JiraMoves>()
    api.moves.mockReturnValue(answer.promise)
    await show()
    await click(chip())
    chip().blur()
    await answer.come(listed())
    expect(chip().textContent).toBe('JiraChoose')
    await act(async () => void vi.advanceTimersByTime(LIST_KEEPS_MS - 1))
    expect(chip().textContent).toBe('JiraChoose')
    await act(async () => void vi.advanceTimersByTime(1))
    expect(chip().textContent).toBe('JiraIn Progress')
    expect(said()).toBe('')
  })

  it('is asked for again when the status has changed since', async () => {
    await show()
    await open()
    press('Escape')
    act(() => useUi.getState().upsertTicket({ ...ticket, sourceStatus: 'Blocked' }))
    await open()
    expect(api.moves).toHaveBeenCalledTimes(2)
  })
})

describe('the list', () => {
  it('has the status each change leads to, and its own name when that is another word', async () => {
    await show()
    await open()
    expect(items().map((i) => [...i.querySelectorAll('.jira-to, .jira-name')].map((e) => e.textContent))).toEqual([
      ['In Review', 'Ask for review'],
      ['To Do'],
      ['In Progress', 'Send back'],
      ['In Progress', 'Keep going'],
      ['Done', 'Close'],
      ['Rejected', 'Reject']
    ])
    expect(menu()!.getAttribute('aria-label')).toBe('Change the status of PAY-7 in Jira')
    expect(item(/Rejected.*Needs more details/)).toBeTruthy()
  })

  it('takes the focus itself, and not its first change: an Enter that was on its way changes nothing', async () => {
    await show()
    await open()
    expect(document.activeElement).toBe(menu())
    press('Enter')
    press(' ')
    expect(api.move).not.toHaveBeenCalled()
  })

  it('goes up and down with the arrows, round the ends, and to them with Home and End', async () => {
    await show()
    await open()
    const at = (): number => items().indexOf(document.activeElement as HTMLElement)
    const steps: Array<[string, number]> = [['ArrowDown', 0], ['ArrowDown', 1], ['ArrowUp', 0], ['ArrowUp', 5], ['ArrowDown', 0], ['End', 5], ['Home', 0]]
    for (const [key, i] of steps) {
      press(key)
      expect(at(), key).toBe(i)
    }
    press('Escape')
    await open()
    press('ArrowUp')
    expect(at()).toBe(5)
  })

  it.each([['Escape', () => press('Escape')], ['Tab', () => press('Tab')], ['a click beside it', () => fireEvent.mouseDown(document.body)], ['a shortcut, such as ⌘J, which turns the page', () => fireEvent.keyDown(document.activeElement!, { key: 'j', metaKey: true })], ['the chip', () => fireEvent.click(chip())], ['another size of the window', () => window.dispatchEvent(new Event('resize'))]])('closes with %s, and nothing was changed', async (_name, close) => {
    await show()
    await open()
    act(() => void close())
    expect(menu()).toBeNull()
    expect(api.move).not.toHaveBeenCalled()
  })

  it("stays open for the keys of a screen reader: VoiceOver's are Control and Option", async () => {
    await show()
    await open()
    fireEvent.keyDown(menu()!, { key: 'Control', ctrlKey: true })
    fireEvent.keyDown(menu()!, { key: 'Alt', ctrlKey: true, altKey: true })
    fireEvent.keyDown(menu()!, { key: 'Meta', metaKey: true })
    expect(menu()).toBeTruthy()
  })

  it('closes when the ticket gets another status under it: what it lists was allowed from the old one', async () => {
    await show()
    await open()
    press('ArrowDown')
    await act(async () => useUi.getState().upsertTicket({ ...ticket, sourceStatus: 'Blocked', updatedAt: 3 }))
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(chip())
    expect(said()).toBe('The status changed to Blocked. Choose again.')
    expect(api.move).not.toHaveBeenCalled()
    // Something else about the ticket leaves it open.
    await open()
    await act(async () => useUi.getState().upsertTicket({ ...ticket, sourceStatus: 'Blocked', title: 'Renamed', updatedAt: 4 }))
    expect(menu()).toBeTruthy()
  })

  it('stands below its chip again when the header changes, and a click that was on its way then picks nothing', async () => {
    const observed: Element[] = []
    let changed: () => void = () => undefined
    vi.stubGlobal('ResizeObserver', class {
      constructor(cb: () => void) { changed = cb }
      observe(el: Element): void { observed.push(el) }
      disconnect(): void { observed.length = 0 }
    })
    let clock = 5000
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    useUi.getState().setTickets([ticket])
    render(<TicketHeader ticket={ticket} />)
    await act(async () => undefined)
    await open()
    expect(observed).toContain(document.querySelector('.t-head'))
    const top = menu()!.style.top
    clock += 1000
    // Nothing moved: a click counts.
    changed()
    vi.spyOn(chip(), 'getBoundingClientRect').mockReturnValue({ left: 40, top: 200, bottom: 224, right: 140, width: 100, height: 24, x: 40, y: 200, toJSON: () => ({}) })
    changed()
    expect(menu()!.style.top).toBe('228px')
    expect(menu()!.style.top).not.toBe(top)
    expect(menu()!.style.left).toBe('40px')
    expect(menu()!.style.bottom).toBe('')
    fireEvent.click(item(/In Review/), { detail: 1 })
    expect(api.move).not.toHaveBeenCalled()
    clock += 500
    await act(async () => void fireEvent.click(item(/In Review/), { detail: 1 }))
    expect(api.move).toHaveBeenCalledTimes(1)
    expect(observed).toEqual([])
    spy.mockRestore()
    vi.unstubAllGlobals()
  })

  it('Esc gives the focus back to the chip', async () => {
    await show()
    await open()
    press('ArrowDown')
    press('Escape')
    expect(document.activeElement).toBe(chip())
  })

  it('a click that was on its way when the list opened picks nothing', async () => {
    let clock = 5000
    const spy = vi.spyOn(performance, 'now').mockImplementation(() => clock)
    await show()
    await open()
    clock += 200
    fireEvent.click(item(/In Review/), { detail: 1 })
    expect(api.move).not.toHaveBeenCalled()
    expect(menu()).toBeTruthy()
    clock += 400
    await act(async () => void fireEvent.click(item(/In Review/), { detail: 1 }))
    expect(api.move).toHaveBeenCalledWith('PAY-7', '31')
    spy.mockRestore()
  })
})

describe('picking a change', () => {
  it('sends that one, once, says so, and then shows what Jira says', async () => {
    const answer = later<JiraMoveResult>()
    api.move.mockReturnValue(answer.promise)
    await show()
    await open()
    await act(async () => void fireEvent.click(item(/In Review/)))
    expect(api.move.mock.calls).toEqual([['PAY-7', '31']])
    expect(menu()).toBeNull()
    expect(document.activeElement).toBe(chip())
    expect(chip().textContent).toBe('JiraMoving…')
    expect(said()).toBe('Moving to In Review…')
    // A second click does nothing meanwhile.
    await click(chip())
    expect(menu()).toBeNull()
    expect(api.moves).toHaveBeenCalledTimes(1)
    await answer.come(now('In Review'))
    expect(chip().textContent).toBe('JiraIn Review')
    expect(said()).toBe('Jira says In Review now.')
    expect(useUi.getState().tickets['PAY-7']!.sourceStatus).toBe('In Review')
    expect(api.move).toHaveBeenCalledTimes(1)
  })

  it('of two that lead to the same status sends the one that was picked', async () => {
    await show()
    await open()
    await act(async () => void fireEvent.click(item(/Keep going/)))
    expect(api.move).toHaveBeenCalledWith('PAY-7', '22')
  })

  it('shows another status than the one asked for, when Jira says so', async () => {
    api.move.mockResolvedValue(now('Triage'))
    await show()
    await open()
    await act(async () => void fireEvent.click(item(/In Review/)))
    expect(chip().textContent).toBe('JiraTriage')
    expect(said()).toBe('Jira says Triage now.')
    expect(screen.getByRole('status').closest('.jira-note')!.classList.contains('sr-only')).toBe(false)
  })

  it('that failed leaves the old status, with the reason to read, until it is dismissed', async () => {
    api.move.mockResolvedValue({ ok: false, reason: 'Jira refused the change: <b>no</b>' })
    await show()
    await open()
    await act(async () => void fireEvent.click(item(/In Review/)))
    expect(chip().textContent).toBe('JiraIn Progress')
    expect(said()).toBe('Jira refused the change: <b>no</b>')
    expect(screen.getByRole('status').closest('.jira-note')!.className).toBe('jira-note is-problem')
    await click(screen.getByRole('button', { name: 'Dismiss' }))
    expect(said()).toBe('')
    expect(document.activeElement).toBe(chip())
  })

  it('that broke on the way may have been made', async () => {
    api.move.mockRejectedValue(new Error('gone'))
    await show()
    await open()
    await act(async () => void fireEvent.click(item(/In Review/)))
    expect(said()).toBe('The change may have gone through. Look in Jira.')
  })

  it('needs a new list for the next one', async () => {
    await show()
    await open()
    await act(async () => void fireEvent.click(item(/In Review/)))
    await open()
    expect(api.moves).toHaveBeenCalledTimes(2)
  })

  it('that may need more details says so, and is made all the same: when Jira refuses it, the way there is offered', async () => {
    api.moves.mockResolvedValue(listed({ moves: [{ id: '41', name: 'Close', to: 'Done', category: 'done', needsFields: false, mayNeedFields: true }] }))
    api.move.mockResolvedValue({ ok: false, reason: 'Jira needs more details for this change: Resolution is required.', opensJira: true })
    await show()
    await open()
    expect(item(/^Done · Close\. May need more details$/).textContent).toBe('DoneCloseMay need more details')
    await act(async () => void fireEvent.click(items()[0]!))
    expect(api.move).toHaveBeenCalledWith('PAY-7', '41')
    expect(api.openLink).not.toHaveBeenCalled()
    await click(screen.getByRole('button', { name: 'Open in Jira' }))
    expect(api.openLink).toHaveBeenCalledWith(ticket.url)
  })

  it('that needs more details opens the issue, and sends nothing', async () => {
    await show()
    await open()
    await act(async () => void fireEvent.click(item(/Needs more details/)))
    expect(api.openLink).toHaveBeenCalledWith('https://team.atlassian.net/browse/PAY-7')
    expect(api.move).not.toHaveBeenCalled()
    expect(menu()).toBeNull()
  })

  it('goes on while another ticket is shown, and its end waits there', async () => {
    const answer = later<JiraMoveResult>()
    api.move.mockReturnValue(answer.promise)
    useUi.getState().setTickets([ticket, { ...ticket, id: 'PAY-8', key: 'PAY-8' }])
    const { rerender } = render(<Shown />)
    await act(async () => undefined)
    await open()
    await act(async () => void fireEvent.click(item(/In Review/)))
    rerender(<Shown id="PAY-8" />)
    await act(async () => undefined)
    expect(chip().textContent).toBe('JiraIn Progress')
    rerender(<Shown />)
    await act(async () => undefined)
    expect(chip().textContent).toBe('JiraMoving…')
    rerender(<Shown id="PAY-8" />)
    await answer.come({ ok: false, reason: 'Jira refused the change' })
    expect(said()).toBe('')
    rerender(<Shown />)
    await act(async () => undefined)
    expect(said()).toBe('Jira refused the change')
  })
})

describe('what is said after a change', () => {
  const pick = async (result: JiraMoveResult, name = /In Review/): Promise<void> => {
    api.move.mockResolvedValue(result)
    await show()
    await open()
    await act(async () => void fireEvent.click(item(name)))
  }
  const note = (): string => screen.getByRole('status').closest('.jira-note')!.className
  const inJira = (): HTMLElement | null => screen.queryByRole('button', { name: 'Open in Jira' })

  it('has "Open in Jira" where the rest is to be seen or done there, and nowhere else', async () => {
    await pick({ ok: false, reason: 'Jira needs more details for this change: Resolution is required.', opensJira: true })
    expect(said()).toBe('Jira needs more details for this change: Resolution is required.')
    await click(inJira()!)
    expect(api.openLink).toHaveBeenCalledWith('https://team.atlassian.net/browse/PAY-7')
    // It stays to be read, until it is dismissed.
    expect(said()).toContain('Resolution is required')
    cleanup()
    resetJiraStatus()
    await pick({ ok: false, reason: 'Jira refused the change: no' })
    expect(inJira()).toBeNull()
  })

  it('has what else came back beside what Jira says, and does not call it a failure', async () => {
    await pick({ ...(now('In Review') as Extract<JiraMoveResult, { ok: true }>), said: 'The connector answered: timed out' })
    expect(said()).toBe('Jira says In Review now. The connector answered: timed out')
    expect(note()).toBe('jira-note')
    expect(chip().textContent).toBe('JiraIn Review')
  })

  describe('while another ticket or another page is open', () => {
    const other = { ...ticket, id: 'TD-1', key: 'TD-1', source: 'manual' as const }
    const leave = async (start: () => Promise<void>, end: () => Promise<void>): Promise<string[]> => {
      const news: string[] = []
      const off = onJiraNews((text) => news.push(text))
      useUi.getState().setTickets([ticket, other])
      const { rerender } = render(<Shown />)
      await act(async () => undefined)
      await start()
      rerender(<Shown id="TD-1" />)
      await end()
      rerender(<Shown />)
      await act(async () => undefined)
      off()
      return news
    }

    it('a failure is said once, with the key, and waits on its own ticket', async () => {
      const answer = later<JiraMoveResult>()
      api.move.mockReturnValue(answer.promise)
      const news = await leave(
        async () => {
          await open()
          await act(async () => void fireEvent.click(item(/In Review/)))
        },
        () => answer.come({ ok: false, reason: 'Jira refused the change: no' })
      )
      expect(news).toEqual(['PAY-7: Jira refused the change: no'])
      expect(said()).toBe('Jira refused the change: no')
    })

    it('so is a list that could not be had, but no change that went well', async () => {
      const list = later<JiraMoves>()
      api.moves.mockReturnValueOnce(list.promise)
      expect(await leave(() => click(chip()), () => list.come({ ok: false, reason: 'Claude Code did not answer in time. Try again.' }))).toEqual(['PAY-7: Claude Code did not answer in time. Try again.'])
      cleanup()
      resetJiraStatus()
      const answer = later<JiraMoveResult>()
      api.move.mockReturnValue(answer.promise)
      const news = await leave(
        async () => {
          await open()
          await act(async () => void fireEvent.click(item(/In Review/)))
        },
        () => answer.come(now('In Review'))
      )
      expect(news).toEqual([])
    })
  })

  it('behind the terminal in Flip a failure is said for the whole window too: the ticket is open, and nobody sees it', async () => {
    const news: string[] = []
    const off = onJiraNews((text) => news.push(text))
    const answer = later<JiraMoveResult>()
    api.move.mockReturnValue(answer.promise)
    useUi.getState().setTickets([ticket])
    const page = (inert: boolean) => <main inert={inert}><Shown /></main>
    const { rerender } = render(page(false))
    await act(async () => undefined)
    await open()
    await act(async () => void fireEvent.click(item(/In Review/)))
    rerender(page(true))
    await answer.come({ ok: false, reason: 'Jira refused the change: no' })
    expect(news).toEqual(['PAY-7: Jira refused the change: no'])
    off()
  })

  it('on its own ticket a failure is said there alone', async () => {
    const news = vi.fn()
    const off = onJiraNews(news)
    await pick({ ok: false, reason: 'Jira refused the change: no' })
    expect(news).not.toHaveBeenCalled()
    off()
  })
})

describe('a change whose end nobody saw', () => {
  const open = { at: 1, from: ['In Progress'], isOpen: true as const }
  const marked: Ticket = { ...ticket, jiraChange: open }
  const known = { ...ticket, sourceStatus: 'In Review', updatedAt: 2, jiraChange: { at: 2, from: ['In Progress'] } }

  it('the issue is read again before anything is said of its status', async () => {
    const answer = later<JiraMoveResult>()
    api.check.mockReturnValue(answer.promise)
    await show(marked)
    // Short, as a sync can bring a status meanwhile: beside "Done" the chip has room for 51 px (measured in Chrome), and "Checking…" takes 60.
    expect(chip().textContent).toBe('JiraWait…')
    expect(chip().getAttribute('aria-label')).toBe('Jira status: Not known. Checking Jira…')
    expect([chip().title, said()]).toEqual(['Not known. Checking Jira…', 'Checking Jira…'])
    expect(document.body.textContent).not.toContain('In Progress')
    expect(api.check.mock.calls).toEqual([['PAY-7']])
    await answer.come({ ok: true, ticket: known })
    expect(chip().textContent).toBe('JiraIn Review')
    expect(said()).toBe('Jira says In Review now.')
  })

  it('that cannot be read stays unknown, with the reason; it is not asked again by itself, but with a click', async () => {
    api.check.mockResolvedValue({ ok: false, reason: 'This Mac is offline. Try again when it is connected.' })
    await show(marked)
    expect(chip().textContent).toBe('JiraNot known')
    expect(chip().getAttribute('aria-label')).toBe('Jira status: Not known. The app did not see the end of the last change. Look again')
    expect(said()).toBe('The app did not see the end of the last change. This Mac is offline. Try again when it is connected.')
    expect(screen.getByRole('button', { name: 'Open in Jira' })).toBeTruthy()
    cleanup()
    render(<Shown />)
    await act(async () => undefined)
    expect(api.check).toHaveBeenCalledTimes(1)
    api.moves.mockImplementation(async () => {
      useUi.getState().upsertTicket(known)
      return listed({ current: 'In Review' })
    })
    await open_()
    expect(chip().textContent).toBe('JiraIn Review')
  })

  it('that another window has sent and that still runs: the chip waits for its end, and says that alone', async () => {
    const answer = later<JiraMoveResult>()
    api.check.mockImplementation(() => answer.promise)
    await show(marked)
    expect(said()).toBe('Checking Jira…')
    // Jira has refused it: nobody is in doubt of anything.
    await act(async () => useUi.getState().upsertTicket({ ...ticket, updatedAt: 9 }))
    await answer.come({ ok: false, reason: 'Jira refused the change.', opensJira: true })
    expect([chip().textContent, said()]).toEqual(['JiraIn Progress', 'Jira refused the change.'])
  })

  it('whose end is known later says no more that it is not', async () => {
    api.check.mockResolvedValue({ ok: false, reason: 'This Mac is offline. Try again when it is connected.' })
    await show(marked)
    expect(said()).toContain('did not see the end')
    await act(async () => useUi.getState().upsertTicket(known))
    expect([chip().textContent, said()]).toEqual(['JiraIn Review', 'Jira says In Review now.'])
  })

  it('is looked at once in each window, and a later change of the ticket is another one', async () => {
    api.check.mockResolvedValue({ ok: false, reason: 'This Mac is offline. Try again when it is connected.' })
    await show(marked)
    cleanup()
    await show(marked)
    expect(api.check).toHaveBeenCalledTimes(1)
    await act(async () => useUi.getState().upsertTicket({ ...marked, updatedAt: 12, jiraChange: { ...marked.jiraChange!, at: 99 } }))
    expect(api.check).toHaveBeenCalledTimes(2)
  })

  it('that the app gave up on stays unknown and says so, with one question to main and no more', async () => {
    api.check.mockResolvedValue({ ok: false, reason: 'The app could not find out: look in Jira.', opensJira: true })
    await show({ ...ticket, jiraChange: { at: 1, from: ['In Progress'], isLost: true } })
    expect(chip().textContent).toBe('JiraNot known')
    expect(said()).toBe('The app did not see the end of the last change. The app could not find out: look in Jira.')
    expect(screen.getByRole('button', { name: 'Open in Jira' })).toBeTruthy()
    expect(api.check).toHaveBeenCalledTimes(1)
    // A list of a sync knows it again.
    await act(async () => useUi.getState().upsertTicket({ ...ticket, updatedAt: 9 }))
    expect(chip().textContent).toBe('JiraIn Progress')
  })

  it('while the change still runs is no doubt', async () => {
    api.move.mockImplementation(async () => {
      useUi.getState().upsertTicket(marked)
      return new Promise(() => undefined)
    })
    await show()
    await open_()
    await act(async () => void fireEvent.click(item(/In Review/)))
    expect(chip().textContent).toBe('JiraMoving…')
    expect(api.check).not.toHaveBeenCalled()
  })

  it('that ended in this window without a status is unknown, and is not asked for again at once', async () => {
    api.move.mockImplementation(async () => {
      useUi.getState().upsertTicket(marked)
      return { ok: false, reason: 'The change may have gone through. Look in Jira.', opensJira: true }
    })
    await show()
    await open_()
    await act(async () => void fireEvent.click(item(/In Review/)))
    expect(chip().textContent).toBe('JiraNot known')
    expect(said()).toBe('The change may have gone through. Look in Jira.')
    expect(api.check).not.toHaveBeenCalled()
  })
})

describe('the row says the same as the chip, and the line above the title leaves it to the chip', () => {
  function Page() {
    const t = useUi((s) => s.tickets['PAY-7'])!
    return (
      <>
        <ul>
          <TicketRow ticket={t} now={Date.now()} />
        </ul>
        <TicketHeader ticket={t} />
      </>
    )
  }
  const row = (): string | null => document.querySelector('.row-jira')?.textContent ?? null
  const line = (): string | null => document.querySelector('.t-eyebrow-rest')!.textContent
  const page = async (t: Ticket): Promise<void> => {
    useUi.getState().setTickets([t])
    render(<Page />)
    await act(async () => undefined)
  }

  it('a confirmed change shows there at once, and until then what Jira said last', async () => {
    const answer = later<JiraMoveResult>()
    api.move.mockImplementation((id) => {
      // As main does: the mark is told before anything is sent.
      useUi.getState().upsertTicket({ ...useUi.getState().tickets[id]!, jiraChange: { at: 1, from: ['In Progress'], isOpen: true } })
      return answer.promise
    })
    await page(ticket)
    await open()
    await act(async () => void fireEvent.click(item(/In Review/)))
    expect([row(), line()]).toEqual(['In Progress', 'Jira'])
    await answer.come(now('In Review'))
    expect([row(), line(), chip().textContent]).toEqual(['In Review', 'Jira', 'JiraIn Review'])
  })

  it.each([['isOpen'], ['isLost']])('neither says anything while nobody knows (%s)', async (flag) => {
    api.check.mockResolvedValue({ ok: false, reason: 'no' })
    await page({ ...ticket, jiraChange: { at: 1, from: ['In Progress'], [flag]: true } })
    expect([row(), line(), chip().textContent]).toEqual([null, 'Jira', 'JiraNot known'])
    expect(document.body.textContent).not.toContain('In Progress')
  })
})

describe('"Mark done here too"', () => {
  const offer = (): HTMLElement | null => screen.queryByRole('button', { name: 'Mark done here too' })
  const close = async (status = 'Done'): Promise<void> => {
    api.move.mockResolvedValue(now(status))
    await open()
    await act(async () => void fireEvent.click(item(/Done/)))
  }

  it('is offered after a move to a done status, and done only by a click', async () => {
    await show()
    await close()
    expect(said()).toBe('Jira says Done now.')
    expect(offer()).toBeTruthy()
    expect(api.markDone).not.toHaveBeenCalled()
    await click(offer()!)
    expect(api.markDone).toHaveBeenCalledWith('PAY-7')
    expect(offer()).toBeNull()
    expect(useUi.getState().tickets['PAY-7']!.done).toBe(true)
  })

  it('is not offered when Jira says something else, after another move, or for a ticket that is done', async () => {
    await show()
    await close('In Review')
    expect(offer()).toBeNull()
    cleanup()
    resetJiraStatus()
    await show({ ...ticket, id: 'PAY-9', done: true })
    api.move.mockResolvedValue({ ok: true, ticket: { ...ticket, id: 'PAY-9', done: true, sourceStatus: 'Done' } })
    await open()
    await act(async () => void fireEvent.click(item(/Done/)))
    expect(said()).toBe('Jira says Done now.')
    expect(offer()).toBeNull()
  })

  it('asks first when it would stop a running session (M9)', async () => {
    useUi.setState({ running: ['PAY-7'] })
    await show({ ...ticket, sessionId: 's' })
    await close()
    await click(offer()!)
    const dialog = await screen.findByRole('dialog', { name: 'Stop Claude Code and mark done?' })
    expect(api.markDone).not.toHaveBeenCalled()
    await click(within(dialog).getByRole('button', { name: 'Stop and mark done' }))
    expect(api.markDone).toHaveBeenCalledWith('PAY-7')
  })
})

describe('how it looks', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/jira.css'), 'utf8')

  it('has only colours of the theme', () => {
    expect(css.replace(/\/\*[\s\S]*?\*\//g, '')).not.toMatch(/#[0-9a-f]{3,8}\b|\brgba?\(|\bhsla?\(|:\s*(white|black|red|green)\b/i)
  })

  it('a long name is cut, on the chip and in the list, and the whole of it is in the tooltip', async () => {
    const style = document.createElement('style')
    style.textContent = css
    document.head.append(style)
    const long = 'Waiting for the other team '.repeat(8).trim()
    api.moves.mockResolvedValue(listed({ current: long, moves: [{ ...MOVES[0]!, to: long }] }))
    await show({ ...ticket, sourceStatus: long })
    const label = chip().querySelector('.jira-now')!
    expect([getComputedStyle(label).textOverflow, getComputedStyle(label).overflow]).toEqual(['ellipsis', 'hidden'])
    expect(chip().title).toContain(long)
    await open()
    expect(getComputedStyle(menu()!.querySelector('.jira-to')!).overflowWrap).toBe('anywhere')
  })
})
