// The tab Plan: there before Claude has done anything, with the latest plan once there is one, and those before it to read again.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import { ASK_PLAN_PROMPT, PLAN_NOTICE, TEXT_IN_PROMPT } from '@shared/planRequest'
import type { TicketPlan } from '@shared/plans'
import type { Ticket } from '@shared/ticket'
import { getApi, setApi } from '../../src/renderer/src/api'
import { Dashboard } from '../../src/renderer/src/dashboard/Dashboard'
import { planAsker } from '../../src/renderer/src/dashboard/planAsk'
import { listenForPlans, resetPlans, showPlan } from '../../src/renderer/src/dashboard/planStore'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'
import { clockOrDate } from '../../src/renderer/src/util/time'

const NEW: Ticket = { id: 't', source: 'manual', key: 'TD-7', title: 'Search the notes', description: 'By a word.', createdAt: 1, updatedAt: 1, done: false }
const STARTED: Ticket = { ...NEW, sessionId: 's' }
const plan = (over: Partial<TicketPlan> = {}): TicketPlan => ({ ticketId: 't', id: 'p3', version: 3, at: 3, text: '1. Third\n2. More', state: 'open', comments: [], ...over })
const EARLIER = [
  plan({ id: 'p1', version: 1, text: '1. First\n2. More', state: 'sent', comments: [{ id: 'c', planId: 'p1', version: 1, step: 1, title: 'First', text: 'Smaller.', at: 1, sentWith: 'p1' }] }),
  plan({ id: 'p2', version: 2, text: '1. Second\n2. More', state: 'closed' })
]

let tell: (p: TicketPlan) => void
async function show(ticket: Ticket, plans: TicketPlan[] = [], over: Partial<TdApi['plans']> = {}, tickets: Partial<TdApi['tickets']> = {}): Promise<void> {
  const base = createPreviewApi({ inboxDelayMs: 0 })
  const api: TdApi = { ...base, tickets: { ...base.tickets, ...tickets }, plans: { ...base.plans, list: async () => plans, onChanged: (cb) => ((tell = cb), () => undefined), earlier: async () => [], ...over } }
  setApi(api)
  useUi.getState().setTickets([ticket])
  useUi.setState({ running: [], selectedId: 't', ...(ticket.sessionId !== undefined && { tab: 'testing' }) })
  listenForPlans(api)
  await act(async () => void render(<Dashboard />))
}
const tab = (): HTMLElement => screen.getByRole('tab', { name: /Plan/ })
const card = (): HTMLElement => screen.getByRole('region', { name: /plan, version/ })

beforeEach(() => {
  localStorage.clear()
  useUi.setState(useUi.getInitialState(), true)
  resetPlans()
  planAsker.asks.setState({}, true)
})
afterEach(() => {
  cleanup()
  setApi(null)
})

describe('before there is a plan', () => {
  it.each([['not started', NEW], ['started', STARTED]])('a ticket that is %s has the tab beside the first one, and it says what a plan is good for', async (_name, ticket) => {
    await show(ticket)
    expect(screen.getAllByRole('tab')[1]).toBe(tab())
    act(() => void fireEvent.click(tab()))
    expect(tab().getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel').textContent).toMatch(/You comment on a step and send it back, or approve the plan/)
  })
})

describe('the ways to one', () => {
  const tabPanel = (): HTMLElement => screen.getByRole('tabpanel')
  const press = async (name: string | RegExp): Promise<void> => act(async () => void fireEvent.click(within(tabPanel()).getByRole('button', { name })))
  const names = (): (string | null)[] => within(tabPanel()).getAllByRole('button').map((b) => b.textContent)
  const openTab = (): Promise<void> => act(async () => void fireEvent.click(tab()))
  const prompt = (text: string): void => act(() => useUi.getState().setEvents('t', [{ kind: 'prompt', at: Date.now() + 5, sessionId: 's', text, fromHelper: false }]))

  it('a ticket that is not started is started with one: the Start window opens with that chosen, and main is told', async () => {
    const start = vi.fn<TdApi['tickets']['start']>(async () => STARTED)
    await show(NEW, [], {}, { start })
    await openTab()
    expect(names()).toEqual(['Start with a plan', 'See an example'])
    await press('Start with a plan')
    const dialog = screen.getByRole('dialog', { name: 'Start TD-7' })
    expect(within(dialog).getByRole('checkbox', { name: /Start with a plan/ })).toHaveProperty('checked', true)
    await act(async () => void fireEvent.click(within(dialog).getByRole('button', { name: 'Start' })))
    expect(start.mock.calls[0]?.[1]).toMatchObject({ mode: 'new-branch', plan: true })
  })

  it('one that runs is asked: the request is typed and not sent, and the tab says so until it was', async () => {
    const ask = vi.fn<TdApi['plans']['ask']>(async () => undefined)
    await show(STARTED, [], { ask })
    act(() => useUi.setState({ running: ['t'] }))
    await openTab()
    await press('Ask Claude for a plan')
    expect(ask.mock.calls).toEqual([['t']])
    expect(tabPanel().textContent).toContain('Press Enter to send it.')
    expect(names()).toEqual(['Go to the terminal', 'Ask again', 'See an example'])
    prompt(ASK_PLAN_PROMPT)
    expect(tabPanel().textContent).toContain('Claude is working. Once it has a plan, it stands here.')
    await act(async () => tell(plan()))
    expect(card().textContent).toContain('Third')
  })

  it('a refusal of main is said, and the button stays', async () => {
    await show(STARTED, [], { ask: async () => Promise.reject(new Error('Claude Code may have a question open.')) })
    act(() => useUi.setState({ running: ['t'] }))
    await openTab()
    await press('Ask Claude for a plan')
    expect(within(tabPanel()).getByRole('alert').textContent).toContain('Claude Code may have a question open.')
    expect(names()).toContain('Ask Claude for a plan')
  })

  it('asked again while the first one may still stand there, the tab says why it was not typed, and still knows of the first', async () => {
    let refuses = false
    await show(STARTED, [], { ask: async () => (refuses ? Promise.reject(new Error(TEXT_IN_PROMPT)) : undefined) })
    act(() => useUi.setState({ running: ['t'] }))
    await openTab()
    await press('Ask Claude for a plan')
    refuses = true
    await press('Ask again')
    expect(within(tabPanel()).getByRole('alert').textContent).toContain(TEXT_IN_PROMPT)
    expect(tabPanel().textContent).toContain('Press Enter to send it.')
    prompt(ASK_PLAN_PROMPT)
    expect(within(tabPanel()).queryByRole('alert')).toBeNull()
    expect(tabPanel().textContent).toContain('Claude is working. Once it has a plan, it stands here.')
  })

  it('sent behind other words it was no command: nothing is said to be on its way, and Claude can be asked again', async () => {
    await show(STARTED, [], { ask: async () => undefined })
    act(() => useUi.setState({ running: ['t'] }))
    await openTab()
    await press('Ask Claude for a plan')
    prompt(`look at @src/a.ts ${ASK_PLAN_PROMPT}`)
    expect(names()).toEqual(['Ask Claude for a plan', 'See an example'])
  })

  it('given up as text had come into the prompt, it is not said to wait any more', async () => {
    let say: (id: string, text: string) => void = () => undefined
    await show(STARTED, [], { ask: async () => undefined })
    getApi().system.onNotice = (cb) => ((say = cb), () => undefined)
    act(() => useUi.setState({ running: ['t'] }))
    await openTab()
    await press('Ask Claude for a plan')
    act(() => say('t', PLAN_NOTICE.textInPrompt))
    expect(within(tabPanel()).getByRole('alert').textContent).toContain(TEXT_IN_PROMPT)
    expect(names()).toContain('Ask Claude for a plan')
  })

  it('where the app would hear of no plan the button is off and says why, for each kind of ticket', async () => {
    const why = 'The app hears of plans from Claude Code 2.1.356 on. Update it first.'
    for (const [ticket, running, name] of [[NEW, [], 'Start with a plan'], [STARTED, ['t'], 'Ask Claude for a plan'], [{ ...STARTED, worktreePath: '/r/w' }, [], 'Resume and ask Claude']] as const) {
      await show(ticket, [], { whyNotAsk: async () => why })
      await act(async () => useUi.setState({ running: [...running] }))
      await openTab()
      expect(within(tabPanel()).getByRole<HTMLButtonElement>('button', { name }).disabled, name).toBe(true)
      expect(within(tabPanel()).getByText(why)).toBeTruthy()
      cleanup()
      useUi.setState(useUi.getInitialState(), true)
    }
  })

  it('one that does not run is resumed first', async () => {
    const order: string[] = []
    const resume: TdApi['tickets']['resume'] = async () => (order.push('resume'), useUi.setState({ running: ['t'] }), STARTED)
    await show({ ...STARTED, worktreePath: '/r/w' }, [], { ask: async () => void order.push('ask') }, { resume })
    await openTab()
    await press('Resume and ask Claude')
    expect(order).toEqual(['resume', 'ask'])
  })

  describe('a session that was started in plan mode', () => {
    const LAUNCH: Extract<TdEvent, { kind: 'session-launched' }> = { kind: 'session-launched', at: 1, sessionId: 's', mode: 'new', inPlanMode: true }
    const SENT: Extract<TdEvent, { kind: 'prompt' }> = { kind: 'prompt', at: 2, sessionId: 's', text: 'go', fromHelper: false }
    const OVER: TdEvent = { kind: 'turn-stop', at: 3, sessionId: 's', backgroundTasks: [] }
    const SEND = /Send the ticket in the terminal/
    const WORKS = /Claude is working on the ticket\. Once it has a plan/
    const hear = (...events: TdEvent[]): void => act(() => useUi.getState().setEvents('t', events))
    async function runs(events: TdEvent[], over: Partial<Ticket> = {}, plans: Partial<TdApi['plans']> = {}): Promise<void> {
      await show({ ...STARTED, worktreePath: '/r/w', plansFirst: true, ...over }, [], plans)
      hear(...events)
      act(() => useUi.setState({ running: ['t'] }))
      await openTab()
    }

    it('is not asked for one until its first turn ended without, and the tab says where it is', async () => {
      await runs([LAUNCH])
      expect(tabPanel().textContent).toMatch(SEND)
      expect(names()).toEqual(['See an example'])
      hear(LAUNCH, SENT)
      expect(tabPanel().textContent).not.toMatch(SEND)
      expect(tabPanel().textContent).toMatch(WORKS)
      expect(names()).toEqual(['See an example'])
      hear(LAUNCH, SENT, OVER)
      expect(tabPanel().textContent).not.toMatch(WORKS)
      expect(names()).toEqual(['Ask Claude for a plan', 'See an example'])
    })

    it.each<[string, TdEvent[], Partial<Ticket>?]>([
      ['resumed in the first turn: that process has no such mode', [LAUNCH, SENT, { kind: 'session-launched', at: 4, sessionId: 's', mode: 'resume' }]],
      ['resumed in plan mode, with the ticket sent long ago', [LAUNCH, SENT, { ...LAUNCH, at: 4, mode: 'resume' }], { permissionMode: 'plan' }],
      ['in a new conversation after /clear', [LAUNCH, SENT, OVER, { kind: 'session-launched', at: 4, sessionId: 's2', mode: 'clear' }, { ...SENT, at: 5, sessionId: 's2' }], { sessionId: 's2' }],
      ['started by a version that did not note it', [{ kind: 'session-launched', at: 1, sessionId: 's', mode: 'new' }]]
    ])('says nothing of it when %s', async (_name, events, over) => {
      await runs(events, over)
      expect(tabPanel().textContent).not.toMatch(/plan mode/)
      expect(names()).toEqual(['Ask Claude for a plan', 'See an example'])
    })

    it('promises none where the app would hear of none', async () => {
      await runs([LAUNCH], {}, { whyNotAsk: async () => 'Update it first.' })
      expect(tabPanel().textContent).not.toMatch(SEND)
      expect(tabPanel().textContent).toContain('Update it first.')
    })

    it('while it is only on its way, nothing is said of a plan: nobody may have asked for one', async () => {
      await show(NEW)
      act(() => useUi.getState().markStarting('t'))
      await openTab()
      expect(tabPanel().textContent).toContain('Claude Code is starting.')
      expect(tabPanel().textContent).not.toMatch(/plan mode|begins with a plan/)
      expect(names()).toEqual(['See an example'])
    })
  })

  it('the example says that it is one, has two comments, and nothing in it can be pressed', async () => {
    await show(NEW)
    await openTab()
    await press('See an example')
    const example = screen.getByRole('region', { name: 'An example' })
    expect(example.textContent).toContain('Invented, with two comments.')
    expect(within(example).getAllByText('You said:')).toHaveLength(2)
    expect(example.querySelectorAll('button, textarea, a, input')).toHaveLength(0)
    // Its steps agree with each other.
    expect(example.textContent).toContain('one line for each order: date, number, total.')
    expect(example.textContent).toContain('three columns: date, number and total.')
    await press('Close the example')
    expect(screen.queryByRole('region', { name: 'An example' })).toBeNull()
  })

  it('a plan that is over leaves the way to a new one; one that waits does not', async () => {
    await show(STARTED, [plan()])
    act(() => useUi.setState({ running: ['t'] }))
    await openTab()
    expect(names()).not.toContain('Ask Claude for a new plan')
    act(() => tell(plan({ state: 'closed' })))
    expect(names()).toContain('Ask Claude for a new plan')
  })
})

describe('with one', () => {
  it('that waits, the tab has a mark with words; it goes once the plan is answered', async () => {
    await show(STARTED, [plan()])
    expect(tab().textContent).toBe('02 Plan, one waits for you')
    expect(tab().querySelector('.dot-needs-you')).toBeTruthy()
    act(() => tell(plan({ state: 'approved' })))
    expect(tab().textContent).toBe('02 Plan')
  })

  it('that was approved, it is still there to read', async () => {
    await show(STARTED, [plan({ state: 'approved' })])
    expect(document.querySelector('.plan-line')).toBeNull()
    act(() => void fireEvent.click(tab()))
    expect(within(card()).getByRole('status').textContent).toBe('Approved.')
    expect(card().textContent).toContain('Third')
  })

  it('a press for it leads there, also from a page that stays on its first tab, and once', async () => {
    await show(NEW, [plan()])
    act(() => useUi.setState({ tab: 'graph' }))
    expect(screen.getByRole('tab', { selected: true }).textContent).toBe('01 Description')
    act(() => showPlan('t'))
    expect(tab().getAttribute('aria-selected')).toBe('true')
    expect(card()).toBeTruthy()
  })

  it('and the page opens there when it was not on screen: a press in another window', async () => {
    showPlan('t')
    await show(NEW, [plan()])
    expect(tab().getAttribute('aria-selected')).toBe('true')
  })
})

describe('the versions before', () => {
  /** When all plans here were made, as the menu says it. */
  const AT = clockOrDate(3, Date.now())
  const pick = (): HTMLSelectElement => screen.getByRole('combobox', { name: 'Which plan is shown' })
  const choose = (id: string): void => act(() => void fireEvent.change(pick(), { target: { value: id } }))
  async function open(over: Partial<TdApi['plans']> = {}): Promise<void> {
    await show(STARTED, [plan()], { earlier: async () => EARLIER, ...over })
    await act(async () => void fireEvent.click(tab()))
  }

  it('can be chosen beside the tabs, and have no button that answers', async () => {
    const approve = vi.fn<TdApi['plans']['approve']>()
    await open({ approve })
    expect([...pick().options].map((o) => o.textContent)).toEqual([`Version 1, ${AT}, sent back`, `Version 2, ${AT}, not answered`, `Version 3, ${AT}, the latest`])
    expect(card().textContent).toContain('Third')
    choose('p1')
    expect(within(card()).getByRole('heading', { level: 2 }).textContent).toBe('Claude\u2019s plan, version 1')
    expect(card().querySelector('[data-place="1"]')?.textContent).toContain('You said: Smaller.')
    expect(within(card()).queryAllByRole('button')).toEqual([])
    // The latest one still waits, and the line leads back to it.
    expect(screen.getByText('Claude has a plan for you: 2 steps')).toBeTruthy()
    choose('')
    expect(card().textContent).toContain('Third')
  })

  it('a changed version leaves the old one on screen that the user has chosen, and the tab begins with the latest the next time', async () => {
    await open()
    choose('p1')
    await act(async () => tell(plan({ id: 'p4', version: 4, text: '1. Fourth\n2. More' })))
    expect(card().textContent).toContain('First')
    act(() => void fireEvent.click(screen.getByRole('tab', { name: /Testing/ })))
    await act(async () => void fireEvent.click(tab()))
    expect(card().textContent).toContain('Fourth')
  })

  it('that main cannot read are those that this window has seen', async () => {
    await open({ earlier: async () => Promise.reject(new Error('EACCES')) })
    expect(screen.queryByRole('combobox', { name: 'Which plan is shown' })).toBeNull()
    await act(async () => tell(plan({ id: 'p4', version: 4 })))
    expect([...pick().options].map((o) => o.textContent)).toEqual([`Version 3, ${AT}, not answered`, `Version 4, ${AT}, the latest`])
  })

  it('of several plans are told apart by their time: the count begins anew after an approval', async () => {
    const [ten, eleven] = [new Date().setHours(10, 5, 0, 0), new Date().setHours(11, 30, 0, 0)]
    await open({ earlier: async () => [plan({ id: 'a', version: 1, state: 'approved', at: ten }), plan({ id: 'b', version: 1, state: 'approved', at: eleven })] })
    expect([...pick().options].slice(0, 2).map((o) => o.textContent)).toEqual(['Version 1, 10:05, approved', 'Version 1, 11:30, approved'])
    choose('b')
    expect(card().textContent).toContain('An earlier plan from 11:30, approved. It can only be read.')
  })

  it('a comment that was never sent does not read as said, until it is sent with a later version', async () => {
    const comment = { id: 'c', planId: 'p2', version: 2, step: 1, title: 'Second', text: 'Never sent.', at: 1 }
    let now: { sentWith?: string } = {}
    await open({ earlier: async () => [plan({ id: 'p2', version: 2, state: 'not-taken', comments: [{ ...comment, ...now }] })] })
    choose('p2')
    const step = (): string => card().querySelector('[data-place="1"]')?.textContent ?? ''
    expect(step()).toContain('You: Never sent.Not sent.')
    expect(step()).not.toContain('You said:')
    now = { sentWith: 'p3' }
    await act(async () => tell(plan({ state: 'sent' })))
    expect(step()).toContain('You said: Never sent.')
    expect(step()).not.toContain('Not sent.')
  })

  it('the one that he reads stays when main keeps it no longer, until he leaves the tab', async () => {
    let kept = EARLIER
    await open({ earlier: async () => kept })
    choose('p1')
    kept = [EARLIER[1]!, plan({ state: 'closed' })]
    await act(async () => tell(plan({ id: 'p4', version: 4, text: '1. Fourth\n2. More' })))
    expect(card().textContent).toContain('First')
    expect(pick().value).toBe('p1')
    act(() => void fireEvent.click(screen.getByRole('tab', { name: /Testing/ })))
    await act(async () => void fireEvent.click(tab()))
    expect(card().textContent).toContain('Fourth')
    expect([...pick().options].map((o) => o.value)).toEqual(['p2', 'p3', ''])
  })
})
