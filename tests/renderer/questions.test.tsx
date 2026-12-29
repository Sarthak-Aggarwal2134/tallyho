// "Waiting for you": what stands there, in which order, and that only a press that was meant for a question answers it.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import type { HeldQuestion, QuestionResult } from '@shared/questions'
import { seenPieces } from '@shared/sanitize'
import type { Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { resetQuestions } from '../../src/renderer/src/questions/questionsStore'
import { flushEvents, queueEvent, useUi } from '../../src/renderer/src/store'
import { keyDown, keyUp, mouse, press } from './input'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

// Heard only here: it draws each text of a call.
vi.mock('@shared/sanitize', async (original) => {
  const real = await original<typeof import('@shared/sanitize')>()
  return { ...real, seenPieces: vi.fn(real.seenPieces) }
})

const ticket = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: id, title: `The work of ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false, ...over })
const s = { sessionId: 's' }
/** A call and the question about it. */
const asks = (at: number, callId: string, tool: string, input: Record<string, unknown>, helper?: string): TdEvent[] => {
  const by = helper === undefined ? {} : { agentId: helper, agentType: 'Explore' }
  return [{ kind: 'tool-start', at, ...s, toolUseId: callId, tool, input, ...by }, { kind: 'permission-request', at, ...s, tool, input, ...(helper !== undefined && { agentId: helper }) }]
}
const ends = (at: number, callId: string): TdEvent => ({ kind: 'tool-end', at, ...s, toolUseId: callId, tool: 'Bash', ok: true })
const heldOf = (question: string, input: Record<string, unknown>): HeldQuestion => ({ id: `held-${question}`, question, json: JSON.stringify(input) })

let allowOnce: ReturnType<typeof vi.fn<TdApi['questions']['allowOnce']>>
let sayNo: ReturnType<typeof vi.fn<TdApi['questions']['sayNo']>>
let result: QuestionResult
let tellHeld: (ticketId: string, held: HeldQuestion[]) => void

interface Session {
  ticket?: Partial<Ticket>
  events: TdEvent[]
  held?: HeldQuestion[]
}
async function show(sessions: Record<string, Session>, view: 'questions' | 'dashboard' = 'questions'): Promise<void> {
  const base = createPreviewApi({ inboxDelayMs: 0, empty: true })
  const settings = await base.settings.read()
  setApi({
    ...base,
    settings: { ...base.settings, read: async () => ({ ...settings, repos: [{ path: '/demo' }] }) as typeof settings },
    tickets: { ...base.tickets, list: async () => Object.entries(sessions).map(([id, x]) => ticket(id, x.ticket)) },
    events: { ...base.events, read: async (id) => sessions[id]!.events },
    terminal: { ...base.terminal, running: async () => Object.keys(sessions) },
    questions: { list: async () => Object.fromEntries(Object.entries(sessions).map(([id, x]) => [id, x.held ?? []])), onChanged: (cb) => ((tellHeld = cb), () => undefined), allowOnce, sayNo }
  })
  useUi.setState({ view })
  await act(async () => void render(<App />))
  await act(async () => vi.advanceTimersByTimeAsync(10))
}
const happen = (id: string, ...events: TdEvent[]): void =>
  act(() => {
    for (const e of events) queueEvent(id, e)
    flushEvents()
  })
const wait = async (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const page = (): HTMLElement => document.querySelector<HTMLElement>('.questions')!
const cards = (): HTMLElement[] => within(page()).queryAllByRole('article')
const cardOf = (id: string): HTMLElement => cards().find((c) => c.textContent.includes(`The work of ${id}`))!
const button = (id: string, name: string): HTMLButtonElement => within(cardOf(id)).getByRole('button', { name })
const click = async (el: Element, detail = 1): Promise<void> => act(async () => mouse(el, detail))
const LS = { command: 'ls' }
const one = (): Record<string, Session> => ({ A: { events: asks(100, 'a', 'Bash', LS), held: [heldOf('a@100', LS)] } })

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'requestAnimationFrame', 'cancelAnimationFrame'] })
  vi.setSystemTime(10 * 60_000)
  result = { ok: true }
  allowOnce = vi.fn<TdApi['questions']['allowOnce']>(async () => result)
  sayNo = vi.fn<TdApi['questions']['sayNo']>(async () => result)
  useUi.setState(useUi.getInitialState(), true)
  resetQuestions()
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the page', () => {
  it('is reached from the rail, below Tickets, whose button has the number of what is open', async () => {
    await show({ ...one(), B: { events: [...asks(50, 'b', 'Edit', { file_path: '/x' }), ...asks(60, 'h', 'Bash', LS, 'h1')] } }, 'dashboard')
    const rail = screen.getByRole('navigation', { name: 'Sections' })
    const place = within(rail).getByRole('button', { name: 'Waiting for you: 3 questions' })
    expect(within(rail).getAllByRole('button').indexOf(place)).toBe(1)
    expect(place.textContent).toBe('3')
    await click(place)
    expect(place.getAttribute('aria-current')).toBe('page')
    expect(cards()).toHaveLength(3)
    happen('A', ends(200, 'a'))
    expect(place.getAttribute('aria-label')).toBe('Waiting for you: 2 questions')
    happen('B', { kind: 'turn-stop', at: 300, ...s, backgroundTasks: [] })
    expect(within(rail).getByRole('button', { name: 'Waiting for you' }).textContent).toBe('')
  })

  it.each([
    [{ startMode: 'no-copy' }, 'This session works in your main folder, not in a copy.'],
    [{ startMode: 'taken-over', takenOver: { at: 1, folder: '/r', place: 'main' } }, 'This session works in your main folder, not in a copy.'],
    [{ startMode: 'taken-over', takenOver: { at: 1, folder: '/r', place: 'worktree' } }, 'This session works in your own folder, not in one that the app made.'],
    [{ startMode: 'new-branch' }, undefined]
  ] as Array<[Partial<Ticket>, string | undefined]>)('says where a yes counts when that is no folder of the app: %j', async (over, words) => {
    await show(one())
    act(() => useUi.getState().upsertTicket({ ...useUi.getState().tickets['A']!, ...over }))
    expect(cardOf('A').querySelector('.call-note')?.textContent).toBe(words)
  })

  it('has the oldest first, with who asks, what, and since when', async () => {
    await show({
      A: { events: asks(9 * 60_000, 'a', 'Bash', LS) },
      B: { events: [...asks(2 * 60_000, 'b', 'mcp__notes__add_page', { title: 'x' }, 'h1')] },
      C: { events: [{ kind: 'notification', at: 5 * 60_000, ...s, notificationType: 'permission_prompt' }] }
    })
    expect(cards().map((c) => [c.querySelector('h2')!.textContent, c.querySelector('.question-says')!.textContent, c.querySelector('time')!.textContent])).toEqual([
      ['B The work of B', 'The helper Explore wants to use notes: add page', '8 min ago'],
      ['C The work of C', 'Claude asks something', '5 min ago'],
      ['A The work of A', 'Claude wants to run a command', '1 min ago']
    ])
    expect(cardOf('C').textContent).toContain('Look in the terminal.')
    expect(cardOf('B').textContent).toContain('What a helper asks is answered in the terminal.')
    for (const id of ['A', 'B', 'C']) expect(within(cardOf(id)).queryByRole('button', { name: /Allow|No/ })).toBeNull()
  })

  it('leaves out what is over: a session that has ended, a ticket that is done', async () => {
    await show({ ...one(), B: { ticket: { done: true }, events: asks(50, 'b', 'Bash', LS) } })
    expect(cards()).toHaveLength(1)
    act(() => useUi.getState().setRunning(['B']))
    expect(cards()).toEqual([])
    expect(within(page()).getByRole('heading', { name: 'Nothing is waiting for you.' })).toBeTruthy()
    expect(page().textContent).toContain('auto mode few questions come')
  })

  it('shows the whole call as it came, and not what the log has kept of it', async () => {
    const whole = { command: `echo ${'x'.repeat(3000)} \u202Eend`, dangerouslyDisableSandbox: true }
    await show({ A: { events: asks(100, 'a', 'Bash', { command: `echo xx… [3010 characters, SHA-256 ${'a'.repeat(64)}]` }), held: [heldOf('a@100', whole)] } })
    const text = within(cardOf('A')).getByRole('region', { name: 'The command' })
    expect(text.textContent).toBe(`echo ${'x'.repeat(3000)} \u27E8U+202E\u27E9end`)
    expect(cardOf('A').textContent).toContain('dangerouslyDisableSandbox true')
    // Not held any more: what was read stays.
    act(() => tellHeld('A', []))
    expect(text.textContent).toContain('x'.repeat(3000))
  })

  it('says of a text that goes on below that it does, and how long it is', async () => {
    const [all, seen] = [vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(900), vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(320)]
    await show({ A: { events: asks(100, 'a', 'Bash', { command: 'x '.repeat(900) }) }, B: { events: asks(200, 'b', 'Bash', { command: 'x\n'.repeat(900) }) } })
    expect(cardOf('A').textContent).toContain('1,800 characters, scroll to read on')
    expect(cardOf('B').textContent).toContain('901 lines, scroll to read on')
    all.mockRestore()
    seen.mockRestore()
  })

  it('draws the text of others as text alone', async () => {
    await show({ A: { events: asks(100, 'a', 'mcp__a__b', { html: '<img src=x onerror=alert(1)>', link: 'https://example.com' }) } })
    expect(cardOf('A').querySelectorAll('img, a')).toHaveLength(0)
    expect(cardOf('A').textContent).toContain('<img src=x onerror=alert(1)>')
  })

  it('a change of a file has its old and new lines, each with a word for a screen reader', async () => {
    await show({ A: { events: asks(100, 'a', 'Edit', { file_path: 'src/a.ts', old_string: 'a\nb', new_string: 'a\nc' }) } })
    const lines = within(cardOf('A')).getByRole('region', { name: 'The lines' })
    expect([...lines.children].map((l) => l.textContent)).toEqual([' same a', '\u2212removed b', '+added c'])
  })

  it('a question of Claude shows its choices, and is answered in the terminal', async () => {
    const input = { questions: [{ question: 'Which one?', header: 'x', multiSelect: false, options: [{ label: 'The first', description: 'It is small.' }, { label: 'The second' }] }] }
    await show({ A: { events: asks(100, 'a', 'AskUserQuestion', input) } })
    expect(cardOf('A').textContent).toContain('Which one?The firstIt is small.The second')
    expect(within(cardOf('A')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Open the terminal'])
  })

  it('a plan leads to its tab', async () => {
    await show({ A: { events: asks(100, 'a', 'ExitPlanMode', {}) } })
    expect(cardOf('A').textContent).toContain('Claude has a plan ready')
    await click(button('A', 'Read the plan'))
    expect([useUi.getState().view, useUi.getState().selectedId, useUi.getState().tab]).toEqual(['dashboard', 'A', 'plan'])
  })

  it('"Open the terminal" goes to the ticket with the keyboard in its terminal', async () => {
    await show({ ...one(), B: { events: asks(50, 'b', 'Bash', LS) } })
    await click(button('B', 'Open the terminal'))
    await wait(200)
    expect([useUi.getState().view, useUi.getState().selectedId, useUi.getState().resting]).toEqual(['dashboard', 'B', null])
    expect(document.activeElement?.closest('.term-pane')?.getAttribute('data-ticket')).toBe('B')
  })
})

describe('an answer', () => {
  it('of yes names this one request, and the card says that it was sent until the log shows the end', async () => {
    await show(one())
    await wait(1000)
    await click(button('A', 'Allow once'))
    expect(allowOnce.mock.calls).toEqual([['A', 'held-a@100']])
    expect(cardOf('A').textContent).toContain('Sent: you allowed it once.')
    expect(within(cardOf('A')).getAllByRole('button').map((b) => b.textContent)).toEqual(['Open the terminal'])
    expect(document.activeElement).toBe(cardOf('A'))
    act(() => tellHeld('A', []))
    happen('A', { kind: 'question-answered', at: 200, ...s, question: 'a@100', said: 'yes' })
    expect(cardOf('A').textContent).toContain('Sent: you allowed it once.')
    expect(screen.getByRole('button', { name: 'Waiting for you' })).toBeTruthy()
    happen('A', ends(9000, 'a'))
    expect(cards()).toEqual([])
    // The keyboard is not lost with the card.
    await wait(0)
    expect(document.activeElement).toBe(page())
  })

  it('of no goes with the words, or without any', async () => {
    await show({ ...one(), B: { events: asks(200, 'b', 'Bash', LS), held: [heldOf('b@200', LS)] } })
    fireEvent.change(within(cardOf('A')).getByRole('textbox', { name: 'Tell Claude why' }), { target: { value: 'Not today.' } })
    await wait(1000)
    // Words that would not go along with a yes.
    expect(button('A', 'Allow once').getAttribute('aria-disabled')).toBe('true')
    await click(button('A', 'Allow once'))
    expect(allowOnce).not.toHaveBeenCalled()
    await click(button('A', 'No'))
    await wait(1000)
    await click(button('B', 'No'))
    expect(sayNo.mock.calls).toEqual([['A', 'held-a@100', 'Not today.'], ['B', 'held-b@200', '']])
    expect(cardOf('A').textContent).toContain('Sent: you said No. Claude Code has not confirmed it.')
  })

  it('is written beside the call without drawing that again', async () => {
    await show(one())
    vi.mocked(seenPieces).mockClear()
    for (const value of ['N', 'No', 'Not', 'Not t']) fireEvent.change(within(cardOf('A')).getByRole('textbox'), { target: { value } })
    expect(vi.mocked(seenPieces).mock.calls.filter(([text]) => text === 'ls')).toEqual([])
    expect(within(cardOf('A')).getByRole<HTMLTextAreaElement>('textbox').value).toBe('Not t')
  })

  it('that was refused is said, and the words stay', async () => {
    result = { ok: false, reason: 'This question is no longer open here.' }
    await show(one())
    fireEvent.change(within(cardOf('A')).getByRole('textbox'), { target: { value: 'Not today.' } })
    await wait(1000)
    await click(button('A', 'No'))
    expect(within(cardOf('A')).getByRole('alert').textContent).toBe('This question is no longer open here.')
    act(() => tellHeld('A', []))
    expect(cardOf('A').textContent).toContain('Not sent: Not today.')
    expect(cardOf('A').textContent).toContain('Answer it in the terminal.')
  })

  it('is not there for a call that is too long to show, but for No', async () => {
    await show({ A: { events: asks(100, 'a', 'Bash', LS), held: [{ id: 'held-a@100', question: 'a@100' }] } })
    expect(within(cardOf('A')).queryByRole('button', { name: 'Allow once' })).toBeNull()
    expect(cardOf('A').textContent).toContain('it can be allowed in the terminal only')
    await wait(1000)
    await click(button('A', 'No'))
    expect(sayNo).toHaveBeenCalledTimes(1)
  })

  it('goes to no request of another question, also one that is the same word for word', async () => {
    await show({ A: { events: asks(100, 'a', 'Bash', LS), held: [heldOf('b@200', LS)] } })
    expect(within(cardOf('A')).queryByRole('button', { name: 'Allow once' })).toBeNull()
  })
})

describe('a press that was meant for something else', () => {
  const isOff = (id: string): boolean => button(id, 'Allow once').getAttribute('aria-disabled') === 'true' && button(id, 'No').getAttribute('aria-disabled') === 'true'

  it('answers nothing in the first second of a card, nor when it began in it', async () => {
    await show(one())
    expect(isOff('A')).toBe(true)
    await click(button('A', 'Allow once'))
    await wait(980)
    act(() => void fireEvent.pointerDown(button('A', 'Allow once')))
    await wait(30)
    expect(isOff('A')).toBe(false)
    await act(async () => void fireEvent.click(button('A', 'Allow once'), { detail: 1 }))
    expect(allowOnce).not.toHaveBeenCalled()
    await click(button('A', 'Allow once'))
    expect(allowOnce).toHaveBeenCalledTimes(1)
  })

  it('answers nothing for a second after a card has moved: one before it went, or another came', async () => {
    await show({ ...one(), B: { events: asks(200, 'b', 'Bash', LS), held: [heldOf('b@200', LS)] } })
    await wait(1000)
    expect(isOff('B')).toBe(false)
    happen('A', ends(300, 'a'))
    expect(isOff('B')).toBe(true)
    await click(button('B', 'Allow once'))
    await wait(1000)
    happen('A', ...asks(400, 'c', 'Bash', LS))
    expect(isOff('B')).toBe(true)
    await click(button('B', 'No'))
    expect([allowOnce.mock.calls, sayNo.mock.calls]).toEqual([[], []])
  })

  it('answers nothing in the first second of its buttons, which can come after the card', async () => {
    await show({ A: { events: asks(100, 'a', 'Bash', LS) } })
    await wait(5000)
    act(() => tellHeld('A', [heldOf('a@100', LS)]))
    expect(isOff('A')).toBe(true)
  })

  describe('after its buttons have moved on the screen, whatever has moved them', () => {
    let top: number
    beforeEach(() => {
      top = 100
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ left: 10, top, width: 80, height: 30, right: 90, bottom: top + 30, x: 10, y: top, toJSON: () => ({}) }))
    })
    afterEach(() => vi.restoreAllMocks())

    it('counts the second anew: a strip came over the page, or the page was scrolled', async () => {
      await show(one())
      await wait(1100)
      expect(isOff('A')).toBe(false)
      top = 140
      await wait(200)
      expect(isOff('A')).toBe(true)
      await click(button('A', 'Allow once'))
      expect(allowOnce).not.toHaveBeenCalled()
      await wait(1100)
      expect(isOff('A')).toBe(false)
      await click(button('A', 'Allow once'))
      expect(allowOnce).toHaveBeenCalledTimes(1)
    })

    it('also for a press that comes before anybody has looked where they are', async () => {
      await show(one())
      await wait(1100)
      top = 140
      await click(button('A', 'Allow once'))
      top = 100
      await click(button('A', 'No'))
      expect([allowOnce.mock.calls, sayNo.mock.calls, isOff('A')]).toEqual([[], [], true])
    })
  })

  it('of a double click counts once, and its second half answers no card that has come there', async () => {
    let done: (r: QuestionResult) => void = () => undefined
    allowOnce.mockImplementation(() => new Promise((r) => (done = r)))
    await show(one())
    await wait(1000)
    const b = button('A', 'Allow once')
    await click(b)
    await click(b, 2)
    await click(b)
    expect(allowOnce).toHaveBeenCalledTimes(1)
    await act(async () => done({ ok: true }))
  })

  it('a key that is held down answers once, and none of the buttons gets the keyboard by itself', async () => {
    await show(one())
    expect(document.activeElement).toBe(document.body)
    await wait(1000)
    act(() => button('A', 'No').focus())
    await act(async () => {
      keyDown('Enter')
      for (let i = 0; i < 5; i++) keyDown('Enter', { repeat: true })
      keyUp('Enter')
    })
    expect(sayNo).toHaveBeenCalledTimes(1)
    happen('A', ends(300, 'a'), ...asks(400, 'c', 'Bash', LS))
    act(() => tellHeld('A', [heldOf('c@400', LS)]))
    await wait(2000)
    expect(document.activeElement?.tagName).not.toBe('BUTTON')
    await act(async () => press('Enter'))
    expect([allowOnce.mock.calls.length, sayNo.mock.calls.length]).toEqual([0, 1])
  })
})
