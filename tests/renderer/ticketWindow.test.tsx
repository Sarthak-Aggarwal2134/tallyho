// The window with the whole ticket: its page above, its live terminal below. It is the page of the small window with another face.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppPart, Face, FaceNow, LeadsTo, StartProblem, TdApi, WindowSelf } from '@shared/ipc'
import type { TdEvent } from '@shared/events'
import type { KeptUnsent } from '@shared/sideChat'
import type { TicketMemory } from '@shared/memory'
import type { TicketPlan } from '@shared/plans'
import type { Pull, PullResult } from '@shared/pulls'
import { defaultSettings, type RepoSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { resetPlans } from '../../src/renderer/src/dashboard/planStore'
import { resetOthers } from '../../src/renderer/src/dashboard/allTickets'
import { resetReplies, useReplies } from '../../src/renderer/src/dashboard/replyStore'
import { resetReviews } from '../../src/renderer/src/dashboard/changes/reviewStore'
import { resetPulls } from '../../src/renderer/src/dashboard/changes/pullStore'
import { resetJiraStatus } from '../../src/renderer/src/dashboard/JiraStatus'
import { resetModelChoice } from '../../src/renderer/src/dashboard/ModelChoice'
import { resetMemory } from '../../src/renderer/src/memory/memoryStore'
import { resetSide, setDraft } from '../../src/renderer/src/dashboard/why/sideStore'
import { ownWindow } from '../../src/renderer/src/popout/ownWindow'
import { pageFor } from '../../src/renderer/src/popout/pageFor'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { isPhone } from '../../src/renderer/src/shell/usePhone'
import { useUi } from '../../src/renderer/src/store'
import { FakeTerminal } from './fakeXterm'
import { mouse, press } from './input'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const ts = '1766700010.000100'
const make = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })
const slack = (id: string, at = ts, over: Partial<Ticket> = {}): Ticket => make(id, { source: 'slack', sessionId: undefined, slack: { channel: 'support', author: 'Robin', channelId: 'C0EXAMPLE1', permalink: `https://example.slack.com/archives/C0EXAMPLE1/p${at.replace('.', '')}?thread_ts=${at}&cid=C0EXAMPLE1`, threadTs: at, readAt: 1, messages: [{ ts: at, author: 'Robin', text: 'Can you look?' }] }, ...over })

interface Told {
  ticket(t: Ticket): void
  running(ids: string[]): void
  data(id: string, d: string, seq: number): void
  event(id: string, e: TdEvent): void
  plan(p: TicketPlan): void
  notice(id: string, text: string): void
  rest(): void
  choose(): void
  face(now: FaceNow): void
  lead(id: string, to: LeadsTo): void
}
let main: Told
let write: ReturnType<typeof vi.fn<(id: string, d: string) => void>>
let openPage: ReturnType<typeof vi.fn<(part?: AppPart) => void>>
let setFace: ReturnType<typeof vi.fn<(face: Face) => Promise<FaceNow | undefined>>>
let changes: number
let keep: ReturnType<typeof vi.fn<(kept: KeptUnsent) => void>>
let bringBack: ReturnType<typeof vi.fn>
let order: string[]

async function open({ ticket = make('A'), running = ['A'], self = { is: 'small', ticketId: 'A', face: 'ticket', isChosen: false, isOnTop: false }, over = () => ({}), meanwhile = () => undefined }: { /** Between main's answer and the first drawing. */ meanwhile?: () => void; ticket?: Ticket; running?: string[]; self?: WindowSelf; over?(base: TdApi): Partial<TdApi> } = {}): Promise<void> {
  const base = createPreviewApi({ empty: true })
  const told = {} as Record<string, unknown>
  const take = (name: keyof Told) => (cb: unknown): (() => void) => {
    const all = (told[`${name} all`] ??= new Set()) as Set<(...a: unknown[]) => void>
    all.add(cb as () => void)
    told[name] = (...a: unknown[]) => act(() => all.forEach((f) => f(...a)))
    return () => void all.delete(cb as () => void)
  }
  main = told as unknown as Told
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => [ticket, make('B')], onChanged: take('ticket') },
    events: { read: async () => [], onEvent: take('event') },
    settings: { ...base.settings, read: async () => defaultSettings },
    terminal: { ...base.terminal, write, scrollback: async () => ({ text: '', seq: 0 }), onData: take('data'), running: async () => running, onRunningChanged: take('running') },
    plans: { ...base.plans, onChanged: take('plan'), list: async () => [] },
    side: { ...base.side, keep, take: async () => [], read: async (ticketId) => ({ ticketId, turns: [], toRead: { tokens: 5000, isCold: false } }) },
    popouts: { ...base.popouts, self: async () => self, onChoose: take('choose'), onRest: take('rest'), onFace: take('face'), openPage, setFace, bringBack },
    system: { ...base.system, onNotice: take('notice'), onSelectTicket: take('lead') },
    ...over(base)
  } as TdApi)
  const page = await pageFor(<p>The app itself</p>)
  meanwhile()
  await act(async () => void render(page))
  await act(async () => void vi.advanceTimersByTime(1200))
}
const terminals = (): FakeTerminal[] => FakeTerminal.instances.filter((t) => !t.disposed)
const field = (): HTMLTextAreaElement => document.querySelector<HTMLTextAreaElement>('.own-host textarea')!
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name })
const click = async (el: Element): Promise<void> => act(async () => void fireEvent.click(el, { detail: 1 }))
const plan = (over: Partial<TicketPlan> = {}): TicketPlan => ({ ticketId: 'A', id: 'p', version: 1, at: 1, text: '1. One\n2. Two', state: 'open', comments: [], ...over })
const storage = { ...Object.fromEntries((['getItem', 'setItem', 'removeItem', 'clear'] as const).map((k) => [k, Object.getOwnPropertyDescriptor(Storage.prototype, k)!])) }

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  FakeTerminal.instances.length = 0
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  useUi.setState(useUi.getInitialState(), true)
  ownWindow.setState({ face: 'app' })
  resetPlans()
  resetSide()
  resetReplies()
  resetReviews()
  resetOthers()
  resetPulls()
  resetMemory()
  resetJiraStatus()
  resetModelChoice()
  order = []
  write = vi.fn()
  openPage = vi.fn()
  bringBack = vi.fn()
  changes = 0
  setFace = vi.fn(async (face: Face) => (order.push(`face ${face}`), { face, n: ++changes }))
  keep = vi.fn((k: KeptUnsent) => void order.push(`keep ${k.draft?.text ?? ''}|${k.page?.replies.map((r) => r.text).join() ?? '-'}`))
})
afterEach(() => {
  cleanup()
  Object.defineProperties(Storage.prototype, storage)
  ownWindow.setState({ face: 'app' })
  setApi(null)
  vi.useRealTimers()
})

describe('what is there', () => {
  it('the header with its buttons, all tabs, and the terminal below, in the page\'s own colours', async () => {
    await open()
    expect(screen.getAllByRole('heading', { level: 1 }).map((h) => h.textContent)).toEqual(['Ticket A'])
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.replace(/^\d+ /, ''))).toEqual(['Agents', 'Plan', 'Exploration', 'Graph', 'Changes', 'Testing', 'Why / Impact'])
    expect(button('Mark done')).toBeTruthy()
    expect([terminals().length, document.querySelector('.own-window')?.getAttribute('style')]).toEqual([1, null])
    expect(screen.getByRole('separator', { name: 'Resize terminal' })).toBeTruthy()
    // It is not taken out of itself, nor folded.
    expect(screen.queryByRole('button', { name: /in its own window$/ })?.getAttribute('aria-label') ?? null).not.toBe('Open A-1 in its own window')
    expect(screen.queryByRole('button', { name: 'Hide terminal' })).toBeNull()
  })

  it('a ticket without a session has the page for itself, with its text and Start; its terminal comes with the session', async () => {
    let answer: (t: Ticket) => void = () => undefined
    const start = vi.fn(() => new Promise<Ticket>((resolve) => void (answer = resolve)))
    await open({ ticket: make('A', { sessionId: undefined, description: 'Two orders at once.' }), running: [], over: (base) => ({ tickets: { ...base.tickets, list: async () => [make('A', { sessionId: undefined, description: 'Two orders at once.' })], onChanged: () => () => undefined, start } }) })
    expect([terminals().length, screen.queryByRole('separator')]).toEqual([0, null])
    expect(screen.getByRole('tab', { name: /Description/ })).toBeTruthy()
    // Nothing that could be shown alone.
    expect(screen.queryByRole('button', { name: 'Terminal only' })).toBeNull()
    await click(button('Start'))
    await act(async () => void vi.advanceTimersByTime(50))
    await act(async () => void fireEvent.submit(screen.getByRole('dialog').querySelector('form')!))
    expect(start).toHaveBeenCalledWith('A', expect.objectContaining({ mode: 'new-branch' }))
    // It is there before the session is, which asks its terminal questions at once.
    expect([terminals().length, document.querySelector('.own-part')?.textContent]).toEqual([1, expect.stringContaining('Starting Claude Code')])
    await act(async () => answer(make('A', { updatedAt: 2 })))
    main.running(['A'])
    main.data('A', 'hello', 1)
    expect(document.querySelector('.own-part')?.textContent).not.toContain('Starting Claude Code')
    act(() => void vi.advanceTimersByTime(100))
    press('x')
    expect(write).toHaveBeenCalledWith('A', 'x')
  })

  it('offers no terminal where there is none, nor one that stands right below', async () => {
    await open({ ticket: make('A', { sessionId: undefined }), running: [] })
    expect([screen.getByText('No helpers yet.') !== null, screen.queryByRole('button', { name: 'Open the terminal' })]).toEqual([true, null])
    cleanup()
    await open()
    act(() => useUi.getState().setTerminalCollapsed(true))
    expect(screen.queryByRole('button', { name: 'Open the terminal' })).toBeNull()
  })

  it('Start is there again once Claude Code is, which is installed somewhere else', async () => {
    let problem: string | undefined = 'Claude Code was not found.'
    const claudeInfo = vi.fn(async () => ({ binary: null, version: null, caps: null, ...(problem !== undefined && { problem }) }))
    const ticket = make('A', { sessionId: undefined })
    await open({ ticket, running: [], over: (base) => ({ system: { ...base.system, claudeInfo } }) })
    expect(button('Start').disabled).toBe(true)
    problem = undefined
    await act(async () => void window.dispatchEvent(new Event('focus')))
    expect([button('Start').disabled, claudeInfo.mock.calls.at(-1)]).toEqual([false, [true]])
    await act(async () => void window.dispatchEvent(new Event('focus')))
    expect(claudeInfo).toHaveBeenCalledTimes(2)
  })

  it('of a session that has ended it offers Resume and shows no terminal: its last screen is in the app', async () => {
    const resume = vi.fn(() => new Promise<Ticket>(() => undefined))
    await open({ running: [], over: (base) => ({ tickets: { ...base.tickets, list: async () => [make('A')], onChanged: () => () => undefined, resume } }) })
    expect(terminals()).toHaveLength(0)
    const rest = document.querySelector<HTMLElement>('.own-rest')!
    expect(rest.textContent).toContain('Session not running')
    await click(within(rest).getByRole('button', { name: 'Resume' }))
    expect(resume).toHaveBeenCalledWith('A')
    expect(terminals()).toHaveLength(1)
  })

  it('one that ends here keeps its terminal, with Resume over it', async () => {
    await open()
    const [term] = terminals()
    main.running([])
    expect([terminals()[0] === term, document.querySelector('.own-part .drawer-overlay')?.textContent]).toEqual([true, expect.stringContaining('Session not running')])
  })

  it('why a start failed is said here with all that can be done, as the page is here', async () => {
    await open()
    main.running([])
    act(() => useUi.getState().setStartProblem('A', { message: 'The working folder is gone: /x', folder: { is: 'gone', seal: 'a'.repeat(64), way: 'branch', folder: '/x', branch: 'b', commit: { id: 'abc', at: 1, title: 'c' }, staged: 0 } as never }))
    expect(document.querySelector('.own-part')?.textContent).toContain('Restore and resume')
  })

  it('its layout is its own at every width', async () => {
    window.matchMedia = ((media: string) => ({ matches: true, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as never
    await open()
    expect(isPhone()).toBe(false)
    act(() => useUi.getState().setSettings({ ...defaultSettings, appearance: { ...defaultSettings.appearance, layout: 'flip' } }))
    await click(screen.getByRole('tab', { name: /Why/ }))
    expect([terminals().length, useUi.getState().terminalCollapsed]).toEqual([1, false])
    delete (window as { matchMedia?: unknown }).matchMedia
  })
})

describe('a ticket that leads others', () => {
  const its = slack('J', ts, { key: 'SLACK-8', joinedTo: 'A' })
  const readIt: Ticket = { ...its, slack: { ...its.slack!, readAt: 1 } }
  const sendReply = vi.fn<TdApi['slackReply']['sendReply']>(async () => ({ ok: true, how: 'send', ticket: readIt }))
  const setTodo = vi.fn(async () => readIt)
  const withOthers = (...others: Ticket[]) => (base: ReturnType<typeof createPreviewApi>): Partial<TdApi> => ({
    tickets: { ...base.tickets, setTodo, list: async () => [make('A', { sessionId: undefined }), make('B'), ...others], onChanged: (cb) => ((tell = cb), () => undefined) },
    slackReply: { ...base.slackReply, way: async () => ({ ok: true, how: 'send' }), sendReply }
  })
  let tell: (t: Ticket) => void

  it('has them in its header and their threads on its page, and goes along with each change', async () => {
    await open({ ticket: make('A', { sessionId: undefined }), running: [], over: withOthers(readIt) })
    expect(within(screen.getByRole('region', { name: 'Joined to A-1' })).getByText('SLACK-8')).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Slack conversation' })).toBeTruthy()
    act(() => tell(slack('K', ts, { key: 'SLACK-9', joinedTo: 'A' })))
    expect(within(screen.getByRole('region', { name: 'Joined to A-1' })).getAllByRole('listitem')).toHaveLength(2)
    act(() => tell(slack('K', ts, { key: 'SLACK-9' })))
    act(() => tell({ ...readIt, joinedTo: undefined }))
    expect(screen.queryByRole('region', { name: 'Joined to A-1' })).toBeNull()
    expect([Object.keys(useUi.getState().tickets), useUi.getState().merged]).toEqual([['A'], {}])
  })

  it('an answer and a tag there name this ticket, as main takes no other from here', async () => {
    await open({ ticket: make('A', { sessionId: undefined }), running: [], over: withOthers(readIt) })
    const area = screen.getByRole('region', { name: 'Slack conversation' })
    await click(within(area).getAllByRole('button', { name: 'Add to To do' })[0]!)
    expect(setTodo).toHaveBeenCalledWith('A', true, ts)
    fireEvent.change([...document.querySelectorAll('textarea')].find((x) => !x.closest('.own-host'))!, { target: { value: 'On it' } })
    // No press counts right after the field has changed.
    const later = Date.now() + 10_000
    const clock = vi.spyOn(Date, 'now').mockReturnValue(later)
    await click(button(/^Send/))
    clock.mockRestore()
    expect(sendReply).toHaveBeenCalledWith('A', expect.objectContaining({ text: 'On it' }))
  })

  it('"Separate" and joining lead to the app', async () => {
    await open({ ticket: make('A', { sessionId: undefined }), running: [], over: withOthers(readIt) })
    await click(button('Separate SLACK-8'))
    expect(openPage).toHaveBeenCalledWith('thread')
    expect(screen.queryByRole('button', { name: /^Join A-1/ })).toBeNull()
  })
})

describe('the keyboard', () => {
  it('nobody is in the terminal when the window opens, and a click there leads into it', async () => {
    await open()
    press('x')
    expect(write).not.toHaveBeenCalled()
    mouse(document.querySelector<HTMLElement>('.own-host .xterm')!)
    press('y')
    expect(write.mock.calls).toEqual([['A', 'y']])
    main.rest()
    press('z')
    expect(write).toHaveBeenCalledTimes(1)
    // "Open the terminal" in the app.
    main.choose()
    press('w')
    expect(write.mock.calls.at(-1)).toEqual(['A', 'w'])
  })

  it('what is typed on the page never goes into the session', async () => {
    await open()
    mouse(document.querySelector<HTMLElement>('.own-host .xterm')!)
    await click(screen.getByRole('tab', { name: /Why/ }))
    const talk = screen.getByRole<HTMLTextAreaElement>('textbox', { name: /question/i })
    act(() => talk.focus())
    press('x')
    main.running([])
    main.running(['A'])
    expect([write.mock.calls.length, document.activeElement === talk]).toEqual([0, true])
  })

  it('"Go to the terminal" on the page leads into the one below', async () => {
    await open()
    act(() => useUi.setState({ tab: 'why' }))
    const { openTerminal } = await import('../../src/renderer/src/terminal/openTerminal')
    act(() => openTerminal())
    expect(document.activeElement).toBe(field())
  })
})

describe('the two faces', () => {
  it('"Terminal only" gives the last words first, leaves none here, and the terminal stays the very same one', async () => {
    await open({ ticket: slack('A', ts, { sessionId: 's-A' }) })
    const [term] = terminals()
    act(() => setDraft('A', { text: 'Why?' }))
    act(() => useReplies.setState({ kept: { k: { text: 'Dear all', place: { channelId: 'C0EXAMPLE1', threadTs: ts }, since: '' } } }))
    order.length = 0
    await click(button('Terminal only'))
    expect(order).toEqual(['keep Why?|Dear all', 'face terminal'])
    expect([useReplies.getState().kept, terminals(), screen.queryAllByRole('tab')]).toEqual([{}, [term], []])
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('A-1Ticket A')
    // And back.
    await click(button('Show the whole ticket'))
    expect([setFace.mock.calls.map(([f]) => f), terminals(), screen.getAllByRole('tab').length]).toEqual([['terminal', 'ticket'], [term], 7])
    // From then on main has each letter again.
    order.length = 0
    await act(async () => setDraft('A', { text: 'And' }))
    expect(order).toEqual(['keep And|'])
  })

  it('a press in the app makes the small one grow, and an answer of main that differs has the last word', async () => {
    await open({ self: { is: 'small', ticketId: 'A', face: 'terminal', isChosen: true, isOnTop: false } })
    expect(screen.queryAllByRole('tab')).toHaveLength(0)
    main.face({ face: 'ticket', n: 1 })
    expect(screen.getAllByRole('tab')).toHaveLength(7)
    expect(setFace).not.toHaveBeenCalled()
    setFace.mockResolvedValue({ face: 'ticket', n: 2 })
    await click(button('Terminal only'))
    expect(screen.getAllByRole('tab')).toHaveLength(7)
  })

  it('an answer that is older than what main has told since changes nothing', async () => {
    await open()
    let answer: (now: FaceNow) => void = () => undefined
    setFace.mockImplementation(() => new Promise((resolve) => void (answer = resolve)))
    await click(button('Terminal only'))
    // The app has made it grow again right behind that press.
    main.face({ face: 'ticket', n: 2 })
    await act(async () => answer({ face: 'terminal', n: 1 }))
    expect(screen.getAllByRole('tab')).toHaveLength(7)
  })

  it('while main has not answered a press here, what it tells of a change before that press shows nothing: words typed there would be nowhere', async () => {
    await open({ self: { is: 'small', ticketId: 'A', face: 'terminal', isChosen: true, isOnTop: false } })
    await click(button('Show the whole ticket'))
    let answer: (now: FaceNow) => void = () => undefined
    setFace.mockImplementation(() => new Promise((resolve) => void (answer = resolve)))
    await click(button('Terminal only'))
    main.face({ face: 'ticket', n: 2 })
    expect(screen.queryAllByRole('tab')).toHaveLength(0)
    await act(async () => answer({ face: 'terminal', n: 3 }))
    expect(screen.queryAllByRole('tab')).toHaveLength(0)
  })

  it('a press in the app that comes while the page is still being drawn is not lost', async () => {
    await open({ self: { is: 'small', ticketId: 'A', face: 'terminal', isChosen: true, isOnTop: false }, meanwhile: () => main.face({ face: 'ticket', n: 1 }) })
    expect(screen.getAllByRole('tab')).toHaveLength(7)
  })

  it('nothing is approved in the first second after a change', async () => {
    const approve = vi.fn(async () => ({ ok: true }) as const)
    await open({ self: { is: 'small', ticketId: 'A', face: 'terminal', isChosen: true, isOnTop: false }, over: (base) => ({ plans: { ...base.plans, list: async () => [plan()], approve } }) })
    act(() => useUi.setState({ tab: 'plan' }))
    await click(button('Show the whole ticket'))
    await click(button(/ask before each edit/))
    expect(approve).not.toHaveBeenCalled()
    act(() => void vi.advanceTimersByTime(1000))
    await click(button(/ask before each edit/))
    expect(approve).toHaveBeenCalledWith('A', 'p', 'ask')
  })

  it('main hears that all of the ticket is here before the page asks for anything of it, or it would refuse that', async () => {
    await open({ self: { is: 'small', ticketId: 'A', face: 'terminal', isChosen: true, isOnTop: false }, over: (base) => ({ summary: { ...base.summary, read: async () => (order.push('summary'), null) } }) })
    act(() => useUi.setState({ tab: 'why' }))
    await click(button('Show the whole ticket'))
    expect(order[0]).toBe('face ticket')
    expect(order).toContain('summary')
  })

  it('nobody is in the terminal by it, also when a session comes up later', async () => {
    await open()
    mouse(document.querySelector<HTMLElement>('.own-host .xterm')!)
    await click(button('Terminal only'))
    main.running([])
    act(() => (document.activeElement as HTMLElement).blur())
    main.running(['A'])
    press('x')
    expect(write).not.toHaveBeenCalled()
  })

  it('the second click of a double click changes nothing back', async () => {
    await open()
    await click(button('Terminal only'))
    await act(async () => void fireEvent.click(button('Show the whole ticket'), { detail: 2 }))
    expect(setFace).toHaveBeenCalledTimes(1)
  })
})

describe('a start that began in another window', () => {
  const t = make('A', { sessionId: undefined })
  let starting: (id: string, since: number | null) => void
  let failed: (id: string, problem: StartProblem) => void
  const show = (all: Record<string, number> = {}): Promise<void> =>
    open({ ticket: t, running: [], over: (base) => ({ tickets: { ...base.tickets, list: async () => [t], starting: async () => all, onStarting: (cb) => ((starting = (...a) => act(() => cb(...a))), () => undefined), onStartFailed: (cb) => ((failed = (...a) => act(() => cb(...a))), () => undefined) } }) })
  const part = (): string => document.querySelector('.own-part')?.textContent ?? 'none'

  it('is on its way here too when the page comes, and Start is off', async () => {
    await show({ A: Date.now() })
    expect([part(), button('Start').disabled]).toEqual([expect.stringContaining('Starting Claude Code'), true])
    failed('A', { message: 'Setup command failed', options: { mode: 'no-copy' } })
    expect([part(), button('Start').disabled]).toEqual([expect.stringContaining('Setup command failed'), false])
  })

  it('is told while the page is here, and that he has ended it', async () => {
    await show()
    starting('B', Date.now())
    expect(part()).toBe('none')
    starting('A', Date.now())
    expect(part()).toContain('Starting Claude Code')
    starting('A', null)
    expect([part(), button('Start').disabled]).toEqual(['none', false])
  })
})

describe('all of the ticket again, after the terminal alone', () => {
  const URL = 'https://github.com/demo/shop/pull/12'
  const pullAt = (on: string): Pull => ({ on, name: `demo/shop #${on.split('/').at(-1)}`, title: `Pull ${on.split('/').at(-1)}`, body: '', state: 'open', author: 'demo-user', base: 'main', head: 'day', commit: 'c'.repeat(40), files: [] })
  const again = async (): Promise<void> => {
    await click(button('Terminal only'))
    await click(button('Show the whole ticket'))
    await act(async () => void vi.advanceTimersByTime(50))
  }

  it("Claude's memory is read anew, as main has told this window nothing of it meanwhile", async () => {
    const memoryOf = (tokens: number, checkpoints: string[] = []): TicketMemory => ({ ticketId: 'A', reading: { is: 'known', tokens, of: 200_000, by: 'usual' }, checkpoints: checkpoints.map((id) => ({ id, at: 1, isRead: false })) }) as unknown as TicketMemory
    let now = memoryOf(20_000)
    await open({ over: (base) => ({ memory: { ...base.memory, read: async () => now, look: vi.fn(), onChanged: () => () => undefined } }) })
    const meter = (): string => document.querySelector('.memory-meter')?.textContent ?? 'none'
    expect(meter()).toContain('10%')
    now = memoryOf(150_000)
    await again()
    expect(meter()).toContain('75%')
  })

  it('a pull request is read anew, the one that he looked at', async () => {
    const pull = vi.fn(async (_id: string, typed: string | null): Promise<PullResult> => ({ ok: true, pull: pullAt(typed ?? URL) }))
    await open({ over: (base) => ({ diff: { ...base.diff, pull, list: async () => ({ kind: 'empty', reason: 'no-worktree' }) as never } }) })
    await click(screen.getByRole('tab', { name: /Changes/ }))
    await click(screen.getByRole('radio', { name: 'Pull request' }))
    act(() => void fireEvent.change(screen.getByLabelText('Link or number of a pull request'), { target: { value: 'https://github.com/demo/shop/pull/77' } }))
    await click(button('Read it'))
    expect(screen.getByRole('heading', { name: 'Pull 77' })).toBeTruthy()
    pull.mockClear()
    await again()
    expect(screen.getByRole('heading', { name: 'Pull 77' })).toBeTruthy()
    expect(pull.mock.calls.map((c) => c.slice(0, 2))).toEqual([['A', 'https://github.com/demo/shop/pull/77']])
  })

  it('one whose answer comes after the page has gone is not shown later', async () => {
    let answer: (r: PullResult) => void = () => undefined
    const pull = vi.fn((): Promise<PullResult> => new Promise((resolve) => void (answer = resolve)))
    await open({ over: (base) => ({ diff: { ...base.diff, pull, list: async () => ({ kind: 'empty', reason: 'no-worktree' }) as never } }) })
    await click(screen.getByRole('tab', { name: /Changes/ }))
    await click(screen.getByRole('radio', { name: 'Pull request' }))
    act(() => void fireEvent.change(screen.getByLabelText('Link or number of a pull request'), { target: { value: URL } }))
    await click(button('Read it'))
    const old = answer
    await again()
    await act(async () => old({ ok: true, pull: pullAt(URL) }))
    expect(screen.queryByRole('heading', { name: 'Pull 12' })).toBeNull()
  })

  it('what was said of a press on the model there is said no more', async () => {
    const choose = vi.fn(async () => ({ ok: false, reason: 'That could not be saved.' }) as const)
    await open({ over: (base) => ({ tickets: { ...base.tickets, list: async () => [make('A')], onChanged: () => () => undefined, choose: choose as never } }) })
    await click(button(/^Model/))
    await act(async () => void vi.advanceTimersByTime(500))
    await click(screen.getAllByRole('menuitemradio').at(1)!)
    expect(document.querySelector('.own-page')?.textContent).toContain('That could not be saved.')
    await again()
    expect([...document.querySelectorAll('.own-page')].map((x) => x.textContent?.includes('That could not be saved.'))).toEqual([false])
  })
})

describe('what main tells', () => {
  it('leads to the plan, a tab, or the messages', async () => {
    await open({ over: (base) => ({ plans: { ...base.plans, list: async () => [plan()] } }) })
    const tab = (): string | undefined => screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent?.replace(/^\d+ /, '')
    main.lead('A', { part: 'plan' })
    expect(tab()).toMatch(/^Plan/)
    main.lead('A', { part: 'why' })
    expect(tab()).toMatch(/^Why/)
    main.lead('B', { part: 'graph' })
    expect(tab()).toMatch(/^Why/)
    main.lead('A', { part: 'board' })
    expect([tab(), screen.getByRole('radio', { name: 'Board' }).getAttribute('aria-checked')]).toEqual(['Graph', 'true'])
    main.lead('A', { part: 'graph' })
    expect(screen.getByRole('radio', { name: 'Story' }).getAttribute('aria-checked')).toBe('true')
  })

  it('a press that came before the page was there is done then', async () => {
    await open({ self: { is: 'small', ticketId: 'A', face: 'ticket', isChosen: false, isOnTop: false, to: { part: 'plan' } }, over: (base) => ({ plans: { ...base.plans, list: async () => [plan()] } }) })
    expect(screen.getByRole('region', { name: /plan, version/ })).toBeTruthy()
  })

  it('what is said of this ticket stands in a corner, and of another one it does not', async () => {
    await open()
    main.notice('B', 'Not mine.')
    main.notice('A', 'The request was not typed.')
    expect([screen.queryByText('Not mine.'), screen.getByText('The request was not typed.')]).toEqual([null, expect.anything()])
    await click(button('Dismiss'))
    expect(screen.queryByText('The request was not typed.')).toBeNull()
  })

  it('that it is back: the button and the words of a ticket that is gone', async () => {
    await open()
    await click(button('Bring it back into the app'))
    expect(bringBack).toHaveBeenCalledWith('A')
  })
})

describe('what is kept', () => {
  it('writes nothing into the storage that it shares with the app, and reads there what it has done itself', async () => {
    const kept = { 'td.tab': 'plan', 'td.drawerHeight': '300', 'td.replies': '{"C0EXAMPLE1/1.000001":{"text":"of the app","since":"","place":{"channelId":"C0EXAMPLE1","threadTs":"1766700010.000100"}}}', 'td.whyChat': 'closed' }
    for (const [key, value] of Object.entries(kept)) localStorage.setItem(key, value)
    const raw = (): Record<string, string> => Object.fromEntries(Object.keys(kept).map((key) => [key, storage.getItem!.value.call(localStorage, key) as string]))
    resetReplies()
    await open({ ticket: slack('A') })
    // What the app keeps for its own field is the app's.
    expect(useReplies.getState().kept).toEqual({})
    await click(screen.getByRole('tab', { name: /Graph/ }))
    act(() => useUi.getState().setDrawerHeight(200))
    localStorage.setItem('td.tab', 'why')
    localStorage.removeItem('td.whyChat')
    expect([localStorage.getItem('td.tab'), localStorage.getItem('td.whyChat'), localStorage.getItem('td.drawerHeight')]).toEqual(['why', null, '200'])
    expect(raw()).toEqual(kept)
  })

  it('a switch on a tab is this window\'s, and is there again after the terminal was shown alone', async () => {
    const patch = vi.fn(async () => defaultSettings)
    await open({ over: (base) => ({ settings: { ...base.settings, read: async () => defaultSettings, patch } }) })
    await click(screen.getByRole('radio', { name: 'Timeline' }))
    await click(button('Terminal only'))
    await click(button('Show the whole ticket'))
    expect(screen.getByRole('radio', { name: 'Timeline' }).getAttribute('aria-checked')).toBe('true')
    expect(patch).not.toHaveBeenCalled()
  })
})

describe('an answer in Slack', () => {
  it('is held back by a mark that stands on another ticket with the same conversation, and the text of that other one is not offered', async () => {
    const mark = { channelId: 'C0EXAMPLE1', threadTs: ts, at: 1, after: ts, how: 'send' as const, text: 'On it', isOpen: true as const }
    await open({ ticket: slack('A'), running: [], over: (base) => ({ tickets: { ...base.tickets, list: async () => [slack('A'), make('M', { mergedInto: 'B', replies: [mark] }), make('B')], onChanged: () => () => undefined } }) })
    expect(document.querySelector('.reply-mark')?.textContent).toContain('Your answer may have gone through.')
    // The store has this ticket alone, so that no key can be for another one.
    expect(Object.keys(useUi.getState().tickets)).toEqual(['A'])
  })
})

describe('what is about other tickets or the app', () => {
  it('a repo that he adds in the app meanwhile is in the Start window, which keeps what he had chosen', async () => {
    const t = make('A', { sessionId: undefined })
    const repo = (path: string): RepoSettings => ({ path, jiraProjectKeys: [], branchTemplate: '{key}' })
    let settings = { ...defaultSettings, repos: [repo('/one'), repo('/two')] }
    let saved: (s: typeof settings) => void = () => undefined
    await open({ ticket: t, running: [], over: (base) => ({ tickets: { ...base.tickets, list: async () => [t] }, settings: { ...base.settings, read: async () => settings, repoProblems: async () => ({}), onSaved: (cb) => ((saved = (s) => act(() => cb(s))), () => undefined) } }) })
    await click(button('Start'))
    const select = (): HTMLSelectElement => screen.getByLabelText('Repository')
    act(() => void fireEvent.change(select(), { target: { value: '/two' } }))
    settings = { ...settings, repos: [...settings.repos, repo('/three')] }
    saved(settings)
    await act(async () => undefined)
    expect([[...select().options].map((o) => o.textContent), select().value]).toEqual([['/one', '/two', '/three', 'Add repo in the app…'], '/two'])
  })

  it('leads there: another repo, and a thread that is to get a ticket of its own', async () => {
    const attached = { channel: 'team', author: 'Kim', channelId: 'C0EXAMPLE2', permalink: 'https://example.slack.com/archives/C0EXAMPLE2/p1766700020000100?thread_ts=1766700020.000100&cid=C0EXAMPLE2', threadTs: '1766700020.000100', readAt: 1, messages: [{ ts: '1766700020.000100', author: 'Kim', text: 'Same thing' }] }
    const splitThread = vi.fn()
    const pickRepo = vi.fn()
    const ticket = slack('A', ts, { linked: [attached] } as Partial<Ticket>)
    await open({ ticket, running: [], over: (base) => ({ tickets: { ...base.tickets, list: async () => [ticket], onChanged: () => () => undefined, splitThread }, settings: { ...base.settings, read: async () => ({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }] }), pickRepo } }) })
    await click(screen.getAllByRole('button', { name: 'Show as its own ticket' })[0]!)
    expect([openPage.mock.calls, splitThread.mock.calls.length]).toEqual([[['thread']], 0])
    await click(button('Start'))
    await act(async () => void vi.advanceTimersByTime(50))
    await act(async () => void fireEvent.change(screen.getByRole('combobox', { name: 'Repository' }), { target: { value: '__add__' } }))
    expect([openPage.mock.calls.at(-1), pickRepo.mock.calls.length]).toEqual([['settings'], 0])
  })
})
