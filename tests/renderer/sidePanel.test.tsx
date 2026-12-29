/// <reference types="node" />
// The chat beside Why / Impact: what it offers, what it says, and what a press does.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { DEAR_TOKENS, MAX_QUESTION_CHARS, type NoSide, type SideChat } from '@shared/sideChat'
import type { TicketSummary } from '@shared/summary'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { summaryAsks } from '../../src/renderer/src/dashboard/summaryAsk'
import { BESIDE_FROM, WhyImpactTab } from '../../src/renderer/src/dashboard/WhyImpactTab'
import { FIRST_QUESTIONS } from '../../src/renderer/src/dashboard/why/SidePanel'
import { resetSide, setChatsOut } from '../../src/renderer/src/dashboard/why/sideStore'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'
import { fakeSide, sideTurn } from './sideFake'

const AT = new Date(2026, 11, 27, 14, 32).getTime()
const ticket: Ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'x', sessionId: 's', repoPath: '/r', worktreePath: '/r/wt', createdAt: 1, updatedAt: 1, done: false }
const words: TicketSummary = { why: { short: 'Why.' }, what: { short: 'What.' }, sideEffects: { short: 'Side.' }, architecture: { short: 'Arch.' }, impact: { short: 'Impact.' }, ways: [{ name: 'Wait', gist: 'g', isTaken: true, weighed: 'working' }, { name: 'Use a queue', gist: 'g', isTaken: false, weighed: 'working' }], ideas: [{ name: 'Safe twice', kind: 'twice', what: 'w' }], updatedAt: AT }

let side: ReturnType<typeof fakeSide>
let api: Record<string, unknown>
let width: number
let claudeInfo: ReturnType<typeof vi.fn<TdApi['system']['claudeInfo']>>
async function open(initial: Partial<SideChat> = {}): Promise<void> {
  side = fakeSide(initial)
  setApi({ ...api, side } as unknown as TdApi)
  await show()
}
async function show(): Promise<void> {
  render(<WhyImpactTab ticketId="t" />)
  await settle()
}
const settle = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 5))))
const push = (over: Partial<SideChat>): void => act(() => side.push(over))
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole<HTMLButtonElement>('button', { name })
const has = (name: string | RegExp): boolean => screen.queryByRole('button', { name }) !== null
const press = async (name: string | RegExp): Promise<void> => {
  button(name).focus()
  fireEvent.click(button(name))
  await settle()
}
const field = (): HTMLTextAreaElement => screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Your question' })
const type = (text: string): void => {
  field().focus()
  fireEvent.change(field(), { target: { value: text } })
}
const enter = async (over: object = {}): Promise<boolean> => {
  const went = fireEvent.keyDown(field(), { key: 'Enter', ...over })
  fireEvent.keyUp(document.activeElement ?? document.body, { key: 'Enter' })
  await settle()
  return went
}
const asked = (): Array<{ text: string; about?: string }> => side.ask.mock.calls.map(([, q]) => q as { text: string; about?: string })
const log = (): HTMLElement => screen.getByRole('region', { name: 'What was said' })

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(AT + 60_000)
  vi.setSystemTime(AT + 60_000)
  width = 1200
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ width, height: 600, top: 0, bottom: 600, left: 0, right: width }) as DOMRect)
  claudeInfo = vi.fn(async () => ({ binary: '/bin/claude', version: '2.1.358', caps: null }))
  api = {
    settings: fakeSettings(),
    summary: { read: async () => words, requestRefresh: vi.fn() },
    system: { claudeInfo, openFile: vi.fn(), onNotice: () => () => undefined },
    terminal: { prefillPending: async () => false },
    popouts: { show: vi.fn(), openOwnPage: vi.fn(async () => ({ ok: true })), closeOwnPage: vi.fn() },
    tickets: { resume: vi.fn(async () => ticket), lookAtFolder: vi.fn().mockRejectedValue(new Error('no')) }
  }
  localStorage.clear()
  resetSide()
  summaryAsks.setState({}, true)
  useUi.setState(useUi.getInitialState(), true)
  useUi.setState({ tickets: { t: ticket }, selectedId: 't', running: ['t'], tab: 'why' })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a question', () => {
  it('begins with four that fit any change; a press asks, and the keyboard goes to the field', async () => {
    await open()
    expect(within(screen.getByRole('group', { name: 'Questions to begin with' })).getAllByRole('button').map((b) => b.textContent)).toEqual(FIRST_QUESTIONS.map((q) => q.words))
    await press('Walk me through it')
    expect(asked()).toMatchObject([{ text: 'Walk me through it' }])
    expect(document.activeElement).toBe(field())
    push({ turns: [sideTurn({ question: 'Walk me through it', state: 'waiting' })] })
    expect(has('What could go wrong?')).toBe(false)
  })

  it('"Check whether I understood it" is short on its button, and asks for one question', async () => {
    await open()
    await press('Check whether I understood it')
    expect(asked()).toMatchObject([{ text: 'Ask me one question to check whether I understood this change.' }])
  })

  it('goes with Enter, not with Shift, not while a word is composed, not when it is held down', async () => {
    await open()
    type('Why?')
    // Not prevented: the browser breaks the line.
    expect(await enter({ shiftKey: true })).toBe(true)
    await enter({ isComposing: true })
    await enter({ repeat: true })
    expect(side.ask).not.toHaveBeenCalled()
    expect(await enter()).toBe(false)
    expect(asked()).toMatchObject([{ text: 'Why?' }])
    expect(field().value).toBe('')
    expect(document.activeElement).toBe(field())
  })

  it('can be written while an answer comes, and waits for the end of it', async () => {
    await open({ turns: [sideTurn({ state: 'answering', answer: 'One' })] })
    type('And then?')
    await enter()
    expect(side.ask).not.toHaveBeenCalled()
    expect([field().value, button('Ask').getAttribute('aria-disabled'), button('Ask').title]).toEqual(['And then?', 'true', 'One question at a time'])
    push({ turns: [sideTurn({ answer: 'One two' })] })
    await enter()
    expect(asked()).toMatchObject([{ text: 'And then?' }])
  })

  it('that was not sent survives a change of tab', async () => {
    await open()
    type('Half a thou')
    cleanup()
    await show()
    expect(field().value).toBe('Half a thou')
  })

  it('that is too long says so and does not go', async () => {
    await open()
    // The hooks of the user run there too, so it claims no more than this.
    expect(document.querySelector('.talk-note')?.textContent).toBe('It reads and answers. Claude changes no file here.')
    type('x'.repeat(MAX_QUESTION_CHARS + 1))
    await enter()
    expect(side.ask).not.toHaveBeenCalled()
    expect(screen.getByRole('alert').textContent).toBe('4,001 characters. 4,000 are the most.')
  })

  it('that comes back between the two clicks of a double click on Ask does not go again with the second', async () => {
    await open()
    side.ask.mockResolvedValueOnce({ ok: false, reason: 'No.' })
    type('Why?')
    fireEvent.click(button('Ask'), { detail: 1 })
    await settle()
    expect(field().value).toBe('Why?')
    fireEvent.click(button('Ask'), { detail: 2 })
    await settle()
    expect([asked().length, field().value]).toEqual([1, 'Why?'])
  })

  it('that is on its way stands in the talk until main has it, and only once', async () => {
    await open()
    let take: (r: { ok: true }) => void = () => undefined
    side.ask.mockReturnValueOnce(new Promise((r) => (take = r)))
    type('Why a queue?')
    await enter()
    expect([field().value, button('Ask').getAttribute('aria-disabled')]).toEqual(['', 'true'])
    // Not for a moment only: the first questions would come and go under the pointer.
    expect(has('Walk me through it')).toBe(true)
    await waitFor(() => expect(log().textContent).toContain('Why a queue?'))
    expect(document.querySelector('.talk-doing')?.textContent).toBe('Getting ready')
    const { id } = side.ask.mock.calls[0]![1] as { id: string }
    push({ turns: [sideTurn({ id, question: 'Why a queue?', state: 'waiting' })] })
    expect(document.querySelectorAll('.talk-turn')).toHaveLength(1)
    take({ ok: true })
    await settle()
    expect(document.querySelectorAll('.talk-turn')).toHaveLength(1)
  })

  it('cannot go before what was said is read, and the field says so; it keeps the words', async () => {
    side = fakeSide()
    side.read.mockReturnValue(new Promise(() => undefined))
    setApi({ ...api, side } as unknown as TdApi)
    await show()
    type('Why?')
    await enter()
    await waitFor(() => expect(screen.getByText('It still reads what was said here. You can ask in a moment.')).toBeTruthy())
    expect([field().value, button('Ask').title]).toEqual(['Why?', 'It still reads what was said here. You can ask in a moment.'])
    cleanup()
    side.read.mockRejectedValue(new Error('disk'))
    await show()
    await waitFor(() => expect(button('Ask').title).toBe('What was said here could not be read. Press Retry, then ask.'))
    expect(screen.getByText('What was said here could not be read. Press Retry, then ask.')).toBeTruthy()
  })

  it('takes the part along that was noted for it; a button of the chat takes it from an empty field', async () => {
    await open({ turns: [sideTurn({ state: 'answering' })] })
    await press('Ask about this: Safe twice')
    expect(document.querySelector('.talk-chosen')?.textContent).toBe('About: Safe twice')
    push({ turns: [sideTurn({ answer: 'x', next: ['What next?'] })] })
    await press('What next?')
    expect(document.querySelector('.talk-chosen')).toBeNull()
  })

  it('that main refused stays, with the reason', async () => {
    await open()
    side.ask.mockResolvedValueOnce({ ok: false, reason: 'Claude Code did not start.' })
    type('Why?')
    await enter()
    expect([field().value, screen.getByRole('alert').textContent]).toEqual(['Why?', 'Claude Code did not start.'])
  })
})

describe('"Ask about this"', () => {
  it('stands at each part, asks a question that fits it at once, and leaves the keyboard where he reads', async () => {
    await open()
    fireEvent.click(button(/^Use a queue/))
    for (const name of ['Ask about this way: Use a queue', 'Ask about this: Safe twice', 'Ask about this: What it means for others']) await press(name)
    expect(asked()).toMatchObject([
      { text: 'Why not this way?', about: 'Use a queue' },
      { text: 'Explain this to me with an example.', about: 'Safe twice' },
      { text: 'What could go wrong here?', about: 'What it means for others' }
    ])
    expect(document.activeElement).toBe(button('Ask about this: What it means for others'))
  })

  it('beside words of his own it notes what they are about, which can be taken away', async () => {
    await open()
    type('Is that sure?')
    await press('Ask about this: Safe twice')
    expect(side.ask).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(field())
    expect(document.querySelector('.talk-chosen')?.textContent).toBe('About: Safe twice')
    await press('Not about this part')
    expect(document.querySelector('.talk-chosen')).toBeNull()
    await press('Ask about this: Safe twice')
    await enter()
    expect(asked()).toMatchObject([{ text: 'Is that sure?', about: 'Safe twice' }])
  })

  it('is gone while nothing can be asked', async () => {
    await open({ cannot: 'old-claude' })
    expect(has(/^Ask about this:/)).toBe(false)
  })
})

describe('an answer', () => {
  const working = sideTurn({ id: 'a', state: 'waiting', about: 'Safe twice', doing: 'Reading retry.ts' })

  it('comes word by word as plain text, with what it is looking at, and can be stopped', async () => {
    await open({ turns: [working] })
    expect(document.querySelector('.talk-about')?.textContent).toBe('Safe twice')
    expect(document.querySelector('.talk-doing')?.textContent).toBe('Reading retry.ts')
    act(() => side.words('a', 'First **bold** and `code`.\n\n1. One\n2. <b>Two</b> [link](https://example.com) and `half'))
    const answer = document.querySelector<HTMLElement>('.talk-answer')!
    expect([answer.querySelector('strong')?.textContent, answer.querySelector('code')?.textContent, answer.querySelectorAll('.plan-item').length]).toEqual(['bold', 'code', 2])
    expect(answer.textContent).toContain('<b>Two</b> [link](https://example.com) and `half')
    expect(answer.querySelector('b, a')).toBeNull()
    await press('Stop')
    expect(side.stop).toHaveBeenCalledWith('t')
    expect(document.activeElement).toBe(field())
  })

  it('shows a block of code without the name of its language, and leaves out nothing else', async () => {
    await open({ turns: [sideTurn({ answer: 'Look:\n\n```ts\nconst a = 1\n```\n\n```see here\nb\n```\n\n```\nplain\n```' })] })
    expect([...document.querySelectorAll('.talk-answer pre')].map((p) => p.textContent)).toEqual(['const a = 1', 'see here\nb', 'plain'])
    // While it is being written.
    push({ turns: [sideTurn({ answer: 'Look:\n\n```ts', state: 'answering' })] })
    expect(document.querySelector('.talk-answer')?.textContent).toBe('Look:')
    expect(document.querySelector('.talk-answer pre')).toBeNull()
  })

  it('that ends by itself hands the keyboard from Stop to the field', async () => {
    await open({ turns: [working] })
    act(() => button('Stop').focus())
    push({ turns: [sideTurn({ id: 'a', answer: 'Done.' })] })
    expect(document.activeElement).toBe(field())
  })

  it('that ends while he looks at another app does so too: the window tells of a blur then, and Stop still has the keyboard', async () => {
    await open({ turns: [working] })
    act(() => button('Stop').focus())
    fireEvent.focusOut(button('Stop'))
    expect(document.activeElement).toBe(button('Stop'))
    push({ turns: [sideTurn({ id: 'a', answer: 'Done.' })] })
    expect(document.activeElement).toBe(field())
  })

  it('is told to a screen reader once, when it is whole, and an old one never', async () => {
    await open({ turns: [sideTurn({ id: 'old', answer: 'From before.' })] })
    const voice = (): string | null | undefined => document.querySelector('.talk-middle > [role=status]')?.textContent
    expect(voice()).toBe('')
    const old = sideTurn({ id: 'old', answer: 'From before.' })
    push({ turns: [old, working] })
    act(() => side.words('a', 'One'))
    act(() => side.words('a', 'One two'))
    expect(voice()).toBe('')
    expect(log().closest('[aria-live]') ?? log().querySelector('[aria-live]')).toBeNull()
    push({ turns: [old, sideTurn({ id: 'a', answer: 'One **two**.' })] })
    expect(voice()).toBe('One **two**.')
  })

  it('that failed or was stopped keeps its words, says so, and can be asked for again', async () => {
    await open({ turns: [sideTurn({ question: 'Why?', about: 'Impact', answer: 'Half', state: 'failed', why: 'The connection was lost.' })] })
    expect(log().textContent).toContain('Half')
    expect(log().textContent).toContain('The connection was lost.')
    await press('Ask it again')
    expect(asked()).toMatchObject([{ text: 'Why?', about: 'Impact' }])
    push({ turns: [sideTurn({ answer: 'Half', state: 'stopped' })] })
    expect(log().textContent).toContain('Stopped here.')
  })

  it('offers what he could answer or ask next, under the last one alone', async () => {
    await open({ turns: [sideTurn({ id: 'a', answer: 'x', next: ['Old next'] }), sideTurn({ id: 'b', answer: 'Does it arrive?', choices: ['Yes', 'No'], next: ['Something else'] })] })
    expect(has('Old next')).toBe(false)
    await press('No')
    expect(asked()).toMatchObject([{ text: 'No' }])
    expect(document.activeElement).toBe(field())
  })
})

describe('where the reader is in it', () => {
  /** jsdom has no layout: a log of 200 px that shows the end of 1,000. */
  const place = (height: number): { top: () => number; scrollTo(n: number): void } => {
    let top = 0
    Object.defineProperties(log(), {
      scrollHeight: { configurable: true, get: () => height },
      clientHeight: { configurable: true, get: () => 200 },
      scrollTop: { configurable: true, get: () => top, set: (n: number) => (top = Math.min(n, height - 200)) }
    })
    return {
      top: () => top,
      scrollTo: (n) => {
        top = n
        fireEvent.scroll(log())
      }
    }
  }

  it('goes along with the words, stays where he scrolled to, and goes to a new question', async () => {
    await open({ turns: [sideTurn({ id: 'a', state: 'waiting' })] })
    const at = place(1000)
    act(() => side.words('a', 'One'))
    expect(at.top()).toBe(800)
    at.scrollTo(300)
    act(() => side.words('a', 'One two'))
    expect(at.top()).toBe(300)
    await press('To the newest words')
    expect(at.top()).toBe(800)
    at.scrollTo(300)
    push({ turns: [sideTurn({ id: 'a', answer: 'One two' })] })
    expect([at.top(), has('To the newest words')]).toEqual([300, false])
    push({ turns: [sideTurn({ id: 'a', answer: 'One two' }), sideTurn({ id: 'b', state: 'waiting' })] })
    expect(at.top()).toBe(800)
  })

  it('words that come before the browser has told of his scrolling do not pull him back', async () => {
    await open({ turns: [sideTurn({ id: 'a', state: 'waiting' })] })
    place(1000)
    act(() => side.words('a', 'One'))
    log().scrollTop = 500
    act(() => side.words('a', 'One two'))
    expect(log().scrollTop).toBe(500)
    expect(has('To the newest words')).toBe(true)
  })

  it('does not move when the answer ends', async () => {
    await open({ turns: [sideTurn({ id: 'a', state: 'waiting' })] })
    const at = place(1000)
    act(() => side.words('a', 'One'))
    place(1100)
    log().scrollTop = 800
    push({ turns: [sideTurn({ id: 'a', answer: 'One.', next: ['More'] })] })
    expect(log().scrollTop).toBe(800)
    expect(at.top()).toBe(800)
    // What it does stands in the room that the buttons take then.
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/talk.css'), 'utf8')
    expect(css).toMatch(/\.talk-slot\.is-last \{\s*min-height: \d+px/)
  })
})

describe('what goes by itself while the keyboard is in it', () => {
  const working = sideTurn({ id: 'a', state: 'waiting' })
  const panel = (): HTMLElement => screen.getByRole('complementary', { name: 'Ask about this change' })

  it('"To the newest words", when the answer ends: the talk has it then', async () => {
    await open({ turns: [working] })
    Object.defineProperties(log(), { scrollHeight: { configurable: true, value: 1000 }, clientHeight: { configurable: true, value: 200 } })
    log().scrollTop = 100
    fireEvent.scroll(log())
    act(() => button('To the newest words').focus())
    push({ turns: [sideTurn({ id: 'a', answer: 'Done.' })] })
    expect(has('To the newest words')).toBe(false)
    expect(document.activeElement).toBe(log())
  })

  it('"Bring it up to date", when the side session ends by itself, and Stop, when nothing can be asked any more', async () => {
    await open({ turns: [sideTurn()], knowsUntil: AT, isBehind: true })
    act(() => button('Bring it up to date').focus())
    push({ knowsUntil: undefined, isBehind: undefined })
    expect(document.activeElement).toBe(field())
    push({ turns: [working] })
    act(() => button('Stop').focus())
    push({ turns: [sideTurn({ id: 'a', state: 'stopped' })], cannot: 'no-folder' })
    expect(document.activeElement).toBe(panel())
  })

  it('the field, when nothing can be asked any more: the chat has it, not a button that starts something, and the words stay', async () => {
    await open()
    type('Half a thou')
    useUi.setState({ running: [] })
    push({ cannot: 'no-conversation' })
    expect(document.activeElement).toBe(panel())
    push({ cannot: undefined })
    expect(field().value).toBe('Half a thou')
  })

  it('"Ask about this", when nothing can be asked any more: the chat, or the button that opens it', async () => {
    await open()
    act(() => button('Ask about this: Safe twice').focus())
    push({ cannot: 'no-folder' })
    expect(document.activeElement).toBe(panel())
    push({ cannot: undefined })
    await press('Close the chat')
    act(() => button('Ask about this: Safe twice').focus())
    push({ cannot: 'no-folder' })
    expect(document.activeElement).toBe(button('Ask about this change'))
  })
})

describe('what the main session could be told', () => {
  const turn = sideTurn({ id: 'a', answer: 'x', forMain: 'Raise the limit.\nAdd a test.' })

  it('is shown before it goes, then he hears where it stands and that he sends it', async () => {
    await open({ turns: [turn] })
    const shown = (): boolean => screen.getByText(/Raise the limit\./).closest('[hidden]') === null
    expect(shown()).toBe(false)
    await press('Hand this to the main session')
    expect(shown()).toBe(true)
    expect(side.handOver).not.toHaveBeenCalled()
    await press('Put them there')
    expect(side.handOver).toHaveBeenCalledWith('t', 'a')
    push({ turns: [{ ...turn, handedAt: AT }] })
    expect(screen.getByText("The words stand in the main session's prompt since 14:32. Press Enter there to send them.")).toBeTruthy()
    expect(document.activeElement).toBe(button('Hand it over again'))
    await press('Go to the terminal')
    expect(useUi.getState().terminalCollapsed).toBe(false)
    act(() => useUi.setState({ out: ['t'] }))
    expect(screen.getByText(/Press Enter in its own window to send them\.$/)).toBeTruthy()
  })

  describe('its card opens below the edge of the talk', () => {
    const scrolled: Array<{ el: Element; how: unknown }> = []
    /** The talk shows 100 to 500, and the button that was pressed stands at `at`. */
    const place = (at: number): void => {
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
        const [top, height] = this.classList.contains('talk-log') ? [100, 400] : this.closest('.for-main') ? [at, 30] : [0, 600]
        return { width, height, top, bottom: top + height, left: 0, right: width } as DOMRect
      })
    }
    beforeEach(() => {
      scrolled.length = 0
      HTMLElement.prototype.scrollIntoView = function (how) {
        scrolled.push({ el: this, how })
      }
      place(450)
    })
    afterEach(() => void delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView)

    it('and comes into sight, while the keyboard stays on the button', async () => {
      await open({ turns: [turn] })
      expect(scrolled).toEqual([])
      await press('Hand this to the main session')
      expect(scrolled).toEqual([{ el: document.querySelector('.for-main-card'), how: { behavior: expect.any(String) as string, block: 'nearest' } }])
      expect(document.activeElement).toBe(button('Hand this to the main session'))
      // Closed there is nothing to bring.
      await press('Hand this to the main session')
      expect(scrolled).toHaveLength(1)
    })

    it.each([['he is still there', 450, 2], ['he has scrolled elsewhere meanwhile', -200, 1]])('and so does the reason why the words did not go, when %s', async (_name, at, times) => {
      await open({ turns: [turn] })
      let answer: (r: { ok: false; reason: string }) => void = () => undefined
      side.handOver.mockImplementationOnce(() => new Promise((resolve) => void (answer = resolve)))
      await press('Hand this to the main session')
      await press('Put them there')
      place(at)
      await act(async () => answer({ ok: false, reason: 'There may be text.' }))
      expect(screen.getByRole('alert').textContent).toBe('There may be text.')
      expect(scrolled).toHaveLength(times)
    })
  })

  it.each<[string, () => void]>([
    ['his next prompt there', () => useUi.getState().appendEvent('t', { kind: 'prompt', at: AT + 10, sessionId: 's', text: 'Something else', fromHelper: false })],
    ['the end of its session', () => useUi.getState().appendEvent('t', { kind: 'session-end', at: AT + 10, sessionId: 's', reason: 'other' })],
    ['a conversation that began anew', () => useUi.getState().appendEvent('t', { kind: 'session-launched', at: AT + 10, sessionId: 's2', mode: 'clear' })],
    ['a session that does not run', () => useUi.setState({ running: [] })]
  ])('says no more that the words wait there after %s, and leads nowhere then', async (_name, happens) => {
    await open({ turns: [{ ...turn, handedAt: AT }] })
    // Before the hand-over, or of a helper: they say nothing of it.
    act(() => useUi.getState().appendEvent('t', { kind: 'prompt', at: AT - 10, sessionId: 's', text: 'Before', fromHelper: false }))
    act(() => useUi.getState().appendEvent('t', { kind: 'prompt', at: AT + 5, sessionId: 's', text: 'x', fromHelper: true }))
    expect(screen.getByText(/^The words stand in the main session's prompt since 14:32\./)).toBeTruthy()
    act(() => button('Go to the terminal').focus())
    act(happens)
    expect(screen.getByText('Handed over at 14:32.')).toBeTruthy()
    expect([screen.queryByText(/Press Enter/), has('Go to the terminal'), has('Hand it over again')]).toEqual([null, false, true])
    expect(document.activeElement).toBe(button('Hand it over again'))
  })

  it('names the day when it was another one', async () => {
    await open({ turns: [{ ...turn, handedAt: AT - 86_400_000 }] })
    expect(screen.getByText("The words stand in the main session's prompt since 26 Dec, 14:32. Press Enter there to send them.")).toBeTruthy()
    act(() => useUi.setState({ running: [] }))
    expect(screen.getByText('Handed over on 26 Dec, 14:32.')).toBeTruthy()
  })

  it('stays when it was refused, with the reason', async () => {
    await open({ turns: [turn] })
    side.handOver.mockResolvedValueOnce({ ok: false, reason: 'Claude waits for an answer.' })
    await press('Hand this to the main session')
    await press('Put them there')
    expect(screen.getByRole('alert').textContent).toBe('Claude waits for an answer.')
    await press('Not now')
    expect(document.activeElement).toBe(button('Hand this to the main session'))
  })
})

describe('what it knows', () => {
  const says = (): string => document.querySelector('.talk-branch')!.textContent!

  it('says that the main one goes on only while it works, and only then its dot is alive', async () => {
    const isLive = (): boolean => document.querySelector('.talk-branch .is-main')!.classList.contains('is-live')
    useUi.setState({ status: { t: 'your-turn' } })
    await open()
    expect([says(), isLive()]).toEqual(['Your first question branches off the main session, with all that it knows.', false])
    act(() => useUi.setState({ status: { t: 'working' } }))
    expect([says(), isLive()]).toEqual(['Your first question branches off the main session, with all that it knows. The main one goes on by itself.', true])
    act(() => useUi.setState({ running: [] }))
    expect(isLive()).toBe(false)
  })

  it('is said before the first question and after it, with a way on when the main session went on', async () => {
    await open()
    expect(says()).toBe('Your first question branches off the main session, with all that it knows.')
    push({ turns: [sideTurn({ answer: 'x' })], knowsUntil: AT })
    expect(says()).toBe('It knows what the main session knew at 14:32.')
    push({ isBehind: true })
    expect(says()).toBe('It knows what the main session knew at 14:32. That one went on since. Bring it up to date')
    await press('Bring it up to date')
    expect(side.renew).toHaveBeenCalledWith('t')
    push({ isBehind: undefined, knowsUntil: undefined })
    expect(says()).toBe('Your next question branches off the main session anew, with all that it knows by then.')
    push({ knowsUntil: AT - 3 * 86_400_000 })
    expect(says()).toBe('It knows what the main session knew on 24 Dec, 14:32.')
  })

  it('is read again when the main session had another turn, was started or ended', async () => {
    await open()
    expect(side.read).toHaveBeenCalledTimes(1)
    act(() => useUi.getState().appendEvent('t', { kind: 'turn-stop', at: 1, sessionId: 's', backgroundTasks: [] }))
    act(() => useUi.setState({ running: [] }))
    await settle()
    expect(side.read).toHaveBeenCalledTimes(3)
    expect(side.ask).not.toHaveBeenCalled()
  })

  it('goes with Clear, which asks once', async () => {
    await open({ turns: [sideTurn({ answer: 'x' })] })
    await press('Clear')
    expect(side.clear).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(button('Keep it'))
    await press('Keep it')
    expect(document.activeElement).toBe(button('Clear'))
    await press('Clear')
    await press('Take it away')
    expect(side.clear).toHaveBeenCalledWith('t')
    push({ turns: [] })
    expect(has('Clear')).toBe(false)
    expect(document.activeElement).toBe(field())
  })
})

describe('a dear first question', () => {
  const YES = 'Read it and answer'
  /** Until the card takes a press. */
  const stood = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 540))))
  const isThere = (): boolean => screen.queryByRole('group', { name: 'Before it answers' }) !== null
  /** As a mouse does it. */
  const click = async (name: string, detail = 1): Promise<void> => {
    for (const kind of ['mouseDown', 'mouseUp', 'click'] as const) fireEvent[kind](button(name), { detail })
    await settle()
  }

  it('is answered by no press that was meant for what stood there before: not in the first half second, not by the second click of a double click', async () => {
    await open({ toRead: { tokens: 355_210, isCold: true } })
    await press('Why this way and not another?')
    expect(button(YES).getAttribute('aria-disabled')).toBe('true')
    await click(YES, 2)
    await click(YES)
    await click('Not now')
    // Begun too early, and let go when the card would take one.
    fireEvent.mouseDown(button(YES), { detail: 1 })
    await stood()
    fireEvent.mouseUp(button(YES), { detail: 1 })
    fireEvent.click(button(YES), { detail: 1 })
    await click(YES, 2)
    expect([side.ask.mock.calls.length, isThere(), button(YES).getAttribute('aria-disabled')]).toEqual([0, true, 'false'])
    await click(YES)
    expect(asked()).toMatchObject([{ text: 'Why this way and not another?' }])
  })

  it('nor by a key that is still down from before, or that repeats', async () => {
    await open({ toRead: { tokens: 355_210, isCold: true } })
    type('Why?')
    await enter()
    fireEvent.keyDown(field(), { key: ' ' })
    await stood()
    act(() => button(YES).focus())
    expect(fireEvent.keyDown(button(YES), { key: 'Enter', repeat: true })).toBe(false)
    // The space bar went down in the field, and its end presses the button that has the keyboard by then.
    fireEvent.keyDown(button(YES), { key: ' ', repeat: true })
    fireEvent.keyUp(button(YES), { key: ' ' })
    fireEvent.click(button(YES), { detail: 0 })
    await settle()
    expect(side.ask).not.toHaveBeenCalled()
    fireEvent.keyDown(button(YES), { key: 'Enter' })
    fireEvent.click(button(YES), { detail: 0 })
    await settle()
    expect(asked()).toMatchObject([{ text: 'Why?' }])
  })

  it('has its half second anew when another question takes the card', async () => {
    await open({ toRead: { tokens: 355_210, isCold: true } })
    await press('Walk me through it')
    await stood()
    await press('What could go wrong?')
    await click(YES)
    expect(side.ask).not.toHaveBeenCalled()
    await stood()
    // A screen reader presses without a mouse and without a key.
    fireEvent.click(button(YES), { detail: 0 })
    await settle()
    expect(asked()).toMatchObject([{ text: 'What could go wrong?' }])
  })

  it('the second click of a double click asks nothing else either', async () => {
    await open({ toRead: { tokens: 355_210, isCold: true } })
    await click('Walk me through it')
    await click('What could go wrong?', 2)
    fireEvent.click(button('Ask about this: Safe twice'), { detail: 2 })
    await settle()
    expect(screen.getByRole('group', { name: 'Before it answers' }).textContent).toContain('Walk me through it')
    expect(document.querySelector('.talk-chosen')).toBeNull()
  })

  it('that costs nobody knows what says so, without a number', async () => {
    await open({ toRead: undefined })
    await press('Walk me through it')
    const card = screen.getByRole('group', { name: 'Before it answers' })
    expect(card.textContent).toContain('The app could not see how much that is. It can be a lot.')
    expect(card.textContent).not.toMatch(/\d/)
  })

  it('says what has to be read and that Resume costs the same, with no sum of money, and asks', async () => {
    await open({ toRead: { tokens: 355_210, isCold: true } })
    type('Why not a queue?')
    await enter()
    expect(side.ask).not.toHaveBeenCalled()
    const card = screen.getByRole('group', { name: 'Before it answers' })
    expect(card.textContent).toContain('about 355,000 tokens')
    expect(card.textContent).toContain('Resume costs the same')
    expect(card.textContent).toContain('Why not a queue?')
    expect(card.textContent).not.toMatch(/[$€]|dollar|cent\b/i)
    // The next Enter says nothing: he has not looked at the card yet.
    await enter()
    expect(side.ask).not.toHaveBeenCalled()
    expect(field().value).toBe('')
    await stood()
    await press('Not now')
    expect([field().value, screen.queryByRole('group', { name: 'Before it answers' })]).toEqual(['Why not a queue?', null])
    await enter()
    await stood()
    await press('Read it and answer')
    expect(asked()).toMatchObject([{ text: 'Why not a queue?' }])
    expect([field().value, screen.queryByRole('group', { name: 'Before it answers' })]).toEqual(['', null])
  })

  it('keeps its two buttons in sight on a page too low for the card, and has the room of the head there', () => {
    // jsdom has no layout: measured in Chrome at 1280x600 with the terminal open.
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/talk.css'), 'utf8')
    expect(css).toMatch(/\.talk-held > \.for-main-ways \{\s*position: sticky/)
    expect(css).toMatch(/\.is-low \.talk:has\(\.talk-held\) \.talk-head \{\s*display: none/)
  })

  it('is no question when it is cheap', async () => {
    await open({ toRead: { tokens: DEAR_TOKENS * 4, isCold: false } })
    await press('What could go wrong?')
    expect(side.ask).toHaveBeenCalledTimes(1)
  })
})

describe('when nothing can be asked', () => {
  const said = (): string => document.querySelector('.talk-cannot > p')!.textContent!
  it.each<[NoSide, RegExp, string]>([
    ['no-folder', /folder is gone/, 'See how to restore it'],
    ['no-claude', /could not be found, or not be asked for its version/, 'Look again'],
    ['unreadable', /^What was said here cannot be read\. The file is kept as it is\.$/, 'Look again'],
    ['old-claude', /too old.*claude update/, 'Look again']
  ])('%s: says why and what to do, keeps what was said, and has no field', async (cannot, why, way) => {
    await open({ cannot, turns: [sideTurn({ answer: 'From before.', next: ['More'] })] })
    expect(said()).toMatch(why)
    expect(log().textContent).toContain('From before.')
    expect([screen.queryByRole('textbox', { name: 'Your question' }), has('More'), has(way)]).toEqual([null, false, true])
  })

  it('says whether Claude Code is not there, or is there and gave no version', async () => {
    claudeInfo.mockResolvedValue({ binary: null, version: null, caps: null, problem: 'x' })
    await open({ cannot: 'no-claude' })
    expect(said()).toBe('Claude Code was not found on this Mac. Install it, then look again.')
    // What main knows already: opening the page starts nothing.
    expect(claudeInfo).toHaveBeenCalledWith()
    claudeInfo.mockResolvedValue({ binary: '/bin/claude', version: null, caps: null, problem: 'x' })
    await press('Look again')
    expect(said()).toBe('Claude Code could not be asked for its version. Look again.')
    expect(useUi.getState().claudeProblem).toBe('x')
  })

  it('"Look again" has Claude Code asked anew, not what main has kept of it, says when it is still so, and keeps the keyboard', async () => {
    await open({ cannot: 'old-claude' })
    const order: string[] = []
    claudeInfo.mockImplementation(async (anew) => {
      order.push(`claude ${anew}`)
      return { binary: '/bin/claude', version: '2.1.100', caps: null }
    })
    side.read.mockImplementation(async () => {
      order.push('chat')
      return { ticketId: 't', turns: [], cannot: 'old-claude' }
    })
    button('Look again').focus()
    fireEvent.click(button('Look again'))
    expect(document.querySelector('.talk-look')?.textContent).toBe('Looking.')
    await settle()
    expect(order).toEqual(['claude true', 'chat'])
    expect(document.querySelector('.talk-look')?.textContent).toBe('Looked again at 14:33. It is still so.')
    expect(document.activeElement).toBe(button('Look again'))
    side.turnsOut({ cannot: undefined })
    side.read.mockImplementation(async () => ({ ticketId: 't', turns: [] }))
    await press('Look again')
    expect(field()).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('complementary', { name: 'Ask about this change' }))
  })

  it('looks again when he comes back to the window', async () => {
    await open({ cannot: 'old-claude' })
    side.read.mockResolvedValue({ ticketId: 't', turns: [] })
    fireEvent(window, new Event('focus'))
    await settle()
    expect(claudeInfo).toHaveBeenCalledWith(true)
    expect(field()).toBeTruthy()
  })

  it('a chat that main cannot read is left as it is: nothing is asked, no words of his go', async () => {
    await open()
    type('Half a thou')
    push({ cannot: 'unreadable' })
    expect([screen.queryByRole('textbox', { name: 'Your question' }), has(/^Ask about this:/)]).toEqual([null, false])
    push({ cannot: undefined })
    expect(field().value).toBe('Half a thou')
  })

  it('a missing folder leads to what became of it, in the terminal', async () => {
    useUi.setState({ running: [] })
    await open({ cannot: 'no-folder' })
    await press('See how to restore it')
    expect(useUi.getState().startProblem['t']).toBeTruthy()
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it('without a conversation it offers what brings one: Start, Resume, or the terminal', async () => {
    useUi.setState({ tickets: { t: { ...ticket, sessionId: undefined } as Ticket }, running: [] })
    await open({ cannot: 'no-conversation' })
    expect([said(), has('Start'), has('Walk me through it')]).toEqual([expect.stringMatching(/has not been started/), true, false])
    act(() => useUi.setState({ tickets: { t: ticket } }))
    await settle()
    expect(said()).toMatch(/Nothing has been said/)
    await press('Resume')
    expect((api['tickets'] as { resume: unknown }).resume).toHaveBeenCalled()
    act(() => useUi.setState({ running: ['t'], startingSince: {} }))
    await settle()
    expect(has('Go to the terminal')).toBe(true)
  })

  it('says when what was said could not be read, with a way to try again', async () => {
    side = fakeSide()
    side.read.mockRejectedValueOnce(new Error('disk'))
    setApi({ ...api, side } as unknown as TdApi)
    await show()
    expect(screen.getByRole('alert').textContent).toContain("Couldn't read what was said here: disk")
    await press('Retry')
    expect(document.activeElement).toBe(screen.getByRole('complementary', { name: 'Ask about this change' }))
    expect(has('Walk me through it')).toBe(true)
  })
})

describe('its room', () => {
  const root = (): Element => document.querySelector('.why-tab')!

  it('is beside the page from 900 px of the page itself, else below with a button that leads there', async () => {
    width = BESIDE_FROM
    await open()
    expect(root().classList.contains('is-beside')).toBe(true)
    expect(has('Ask about this change')).toBe(false)
    cleanup()
    width = BESIDE_FROM - 1
    const scrolled = vi.fn()
    Element.prototype.scrollIntoView = scrolled
    await show()
    expect(root().classList.contains('is-beside')).toBe(false)
    await press('Ask about this change')
    expect(scrolled.mock.instances[0]).toBe(screen.getByRole('complementary', { name: 'Ask about this change' }))
    expect(document.activeElement).toBe(field())
    // From a part of the page too, as the answer would be out of sight.
    await press('Ask about this: Safe twice')
    expect(scrolled).toHaveBeenCalledTimes(2)
    expect(document.activeElement).toBe(field())
  })

  it('below the page it stays in sight while something above it grows, if the keyboard is in it and it was in sight', async () => {
    const watching = new Set<() => void>()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          this.cb = cb
        }
        cb: () => void
        observe = (): void => void watching.add(this.cb)
        disconnect = (): void => void watching.delete(this.cb)
      }
    )
    width = 600
    // The page ends at 600 px, and so does the chat.
    let bottom = 590
    const panel = (): HTMLElement => screen.getByRole('complementary', { name: 'Ask about this change' })
    vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (this: HTMLElement) {
      return { width, height: 600, top: 0, left: 0, right: width, bottom: this.classList.contains('talk') ? bottom : 600 } as DOMRect
    })
    const scrolled = vi.fn(() => (bottom = 590))
    Element.prototype.scrollIntoView = scrolled
    const grows = (by: number): void => {
      bottom += by
      act(() => watching.forEach((cb) => cb()))
    }
    const moved = (to: number): void => {
      bottom = to
      fireEvent(document.documentElement, new Event('scrollend'))
    }
    await open()
    grows(48)
    // He reads the page.
    expect(scrolled).not.toHaveBeenCalled()
    moved(638)
    await press('Ask about this change')
    expect(scrolled).toHaveBeenCalledTimes(1)
    grows(48)
    expect(scrolled).toHaveBeenCalledTimes(2)
    expect(scrolled.mock.instances[1]).toBe(panel())
    // Scrolled away by hand, with the keyboard still in the field.
    moved(900)
    grows(48)
    expect(scrolled).toHaveBeenCalledTimes(2)
    vi.unstubAllGlobals()
  })

  it('can be closed and stays closed, also on the next ticket, until it is opened', async () => {
    await open()
    await press('Close the chat')
    expect(screen.queryByRole('complementary')).toBeNull()
    expect(document.activeElement).toBe(button('Ask about this change'))
    cleanup()
    await show()
    expect(screen.queryByRole('complementary')).toBeNull()
    await press('Ask about this change')
    expect(document.activeElement).toBe(field())
    await press('Close the chat')
    await press('Ask about this: Safe twice')
    expect(asked()).toHaveLength(1)
    await waitFor(() => expect(document.activeElement).toBe(field()))
  })

  it('what is hidden is out of sight, though its rule sets a display', () => {
    for (const [file, names] of [['why.css', ['way-body', 'why-reasoning']], ['talk.css', ['for-main-card']]] as const) {
      const css = readFileSync(resolve(process.cwd(), `src/renderer/src/styles/${file}`), 'utf8')
      for (const name of names) expect(css, name).toMatch(new RegExp(`\\.${name}\\[hidden\\] \\{\\s*display: none`))
    }
  })
})

describe('while it is in a window of its own', () => {
  const popouts = (): Record<'openOwnPage' | 'closeOwnPage', ReturnType<typeof vi.fn>> => api['popouts'] as never
  const isOut = async (out: boolean): Promise<void> => {
    act(() => setChatsOut(out ? ['t'] : []))
    await settle()
  }

  it('a button in its head opens that, once for a double click', async () => {
    await open()
    await press('Open the chat in its own window')
    fireEvent.click(button('Open the chat in its own window'), { detail: 2 })
    expect(popouts().openOwnPage.mock.calls).toEqual([['t', 'side']])
  })

  it('its place says where it is, and leads there; nothing can be asked here', async () => {
    await open()
    button('Open the chat in its own window').focus()
    await isOut(true)
    const place = screen.getByRole('complementary', { name: 'Ask about this change' })
    expect(place.textContent).toContain('This chat is in its own window.')
    expect(document.activeElement).toBe(place)
    expect(screen.queryByRole('textbox')).toBeNull()
    push({ turns: [sideTurn({ state: 'answering' })] })
    expect(place.textContent).toContain('It is answering there.')
    await press('Show the window')
    expect(popouts().openOwnPage).toHaveBeenLastCalledWith('t', 'side')
  })

  it('"Bring it back" does so, and the keyboard is in the field with what was typed there', async () => {
    await open()
    await isOut(true)
    await press('Bring it back')
    expect(popouts().closeOwnPage.mock.calls).toEqual([['t', 'side']])
    side.waits({ text: 'Half a thou' })
    await isOut(false)
    expect([field().value, document.activeElement]).toEqual(['Half a thou', field()])
  })

  it('on a low page, as over an open terminal, the words for the main session and their buttons need little room', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/talk.css'), 'utf8')
    // How that looks no test can know; this only holds that the rule is there. Pictures: docs/architecture/why-impact.md.
    expect(css).toMatch(/\.is-low \.talk-out\.is-led > :not\(\.talk-out-hand\)/)
  })

  it('that comes back by itself takes the keyboard from nobody', async () => {
    await open()
    await isOut(true)
    const elsewhere = button('Ask about this: Safe twice')
    elsewhere.focus()
    await isOut(false)
    expect(document.activeElement).toBe(elsewhere)
  })

  it('"Ask about this" on the page goes there, and asks nothing here', async () => {
    await open()
    await isOut(true)
    await press('Ask about this: Safe twice')
    expect(side.give.mock.calls).toMatchObject([['t', { text: '', about: 'Safe twice', question: expect.any(String) }]])
    expect(side.ask).not.toHaveBeenCalled()
  })

  it('a narrow page has the way there at its top, and one whose chat was closed says where it is too', async () => {
    width = BESIDE_FROM - 1
    await open()
    await press('Close the chat')
    await isOut(true)
    await press('Show the window of the chat')
    expect(popouts().openOwnPage).toHaveBeenCalledTimes(1)
    expect(has('Bring it back')).toBe(true)
  })
})
