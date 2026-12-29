import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { asThread } from '@shared/sameWork'
import { defaultSettings } from '@shared/settings'
import type { SlackMessage, Ticket } from '@shared/ticket'
import { withTodo } from '@shared/todo'
import { setApi } from '../../src/renderer/src/api'
import { SlackArea, SlackThread } from '../../src/renderer/src/dashboard/SlackThread'
import { foundStore } from '../../src/renderer/src/search/foundStore'
import { useUi } from '../../src/renderer/src/store'
import { asks, directTicket, mine, oldSlackTicket, SENT, slackTicket, textTicket, tsAt } from '../shared/slackTickets'

/** A moment on this Mac's clock. "Now" is the 23rd of December 2026, a Wednesday, at noon. */
const at = (day: number, hour: number, minute = 0): number => new Date(2026, 11, day, hour, minute).getTime()
const NOW = at(23, 12)
const says = (author: string, text: string, when: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: tsAt(when), author, text, ...over })
const clock = (when: number): string => new Date(when).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

let openLink: ReturnType<typeof vi.fn>
const show = (t: Ticket): HTMLElement => render(<SlackThread ticket={t} />).container
const messages = (): HTMLElement[] => within(screen.getAllByRole('list')[0]!).getAllByRole('listitem')
/** The message that says `text`, as an item of its list. */
const item = (text: string): HTMLElement => screen.getByText(text, { normalizer: (s) => s }).closest('li')!

/** What is heard of it: its words in their order. */
const read = (el: HTMLElement): string => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  openLink = vi.fn(async () => undefined)
  setApi({ system: { openLink } } as unknown as TdApi)
})
afterEach(() => {
  cleanup()
  setApi(null)
  useUi.setState(useUi.getInitialState(), true)
  vi.useRealTimers()
})

describe('SlackThread', () => {
  it('shows who wrote, when, and the text with its line breaks', () => {
    show(slackTicket([asks('Jane Doe', '<@U1|sam> the refunds fail.\n\nCan you look?', at(23, 9, 5))]))
    const [message] = messages()
    expect(message?.querySelector('.slack-who')?.textContent).toBe('Jane Doe')
    const time = message?.querySelector('time')
    expect(time?.textContent).toBe(clock(at(23, 9, 5)))
    expect(time?.dateTime).toBe(new Date(at(23, 9, 5)).toISOString())
    // The full date is one look away.
    expect(time?.title).toContain('2026')
    expect(time?.title).toContain(clock(at(23, 9, 5)))
    expect(message?.querySelector('.slack-text')?.textContent).toBe('@sam the refunds fail.\n\nCan you look?')
  })

  it('shows the look that the signs of Slack stand for, and no signs', () => {
    show(slackTicket([asks('Jane Doe', '*Today*-2030-01-02 _maybe_ ~never~ and *<https://a.test/x|the doc>*', at(23, 9, 5))]))
    const text = messages()[0]!.querySelector('.slack-text')!
    expect(text.textContent).toBe('Today-2030-01-02 maybe never and the doc')
    expect([...text.querySelectorAll('strong')].map((e) => e.textContent)).toEqual(['Today', 'the doc'])
    expect([text.querySelector('em')?.textContent, text.querySelector('s')?.textContent]).toEqual(['maybe', 'never'])
    fireEvent.click(within(text as HTMLElement).getByText('the doc'))
    expect(openLink).toHaveBeenCalledWith('https://a.test/x')
  })

  it('is a list with a name, in which each message is read as who, when, what', () => {
    show(slackTicket([says('Jane Doe', 'morning', at(23, 9)), asks('Jane Doe', 'can you look?', at(23, 9, 1)), mine('on it', at(23, 9, 30)), mine('done', at(23, 9, 31))]))
    expect(screen.getByRole('list', { name: 'Messages in #payments' })).toBeTruthy()
    expect(messages().map(read)).toEqual([`Today Jane Doe ${clock(at(23, 9))} morning`, `Jane Doe ${clock(at(23, 9, 1))} can you look?`, `You ${clock(at(23, 9, 30))} on it`, `You ${clock(at(23, 9, 31))} done`])
    // Seen, the last one has no name again; heard, it has.
    expect(item('done').querySelector('.slack-head')).toBeNull()
    expect(item('done').querySelector('.sr-only')?.textContent).toContain('You')
  })

  it('names a direct message after the one who writes in it', () => {
    show(directTicket([asks('Jane Doe', 'lunch?')]))
    expect(screen.getByRole('list', { name: 'Direct messages with Jane Doe' })).toBeTruthy()
  })

  it('says in words which message asks, while the ticket waits', () => {
    const t = slackTicket([asks('Jane Doe', 'first', at(23, 9)), asks('Bob Loe', 'second', at(23, 9, 1))])
    show(t)
    expect(item('second').textContent).toContain('Asked you')
    expect(screen.getAllByText('Asked you')).toHaveLength(1)
    cleanup()
    show({ ...t, done: true })
    expect(screen.queryByText('Asked you')).toBeNull()
  })

  it.each([
    [at(23, 9), 'Today'],
    [at(22, 9), 'Yesterday'],
    [at(20, 9), new Date(at(20, 9)).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })],
    [new Date(2025, 11, 22, 9).getTime(), new Date(2025, 11, 22, 9).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })]
  ])('names the day it begins with: %s', (when, day) => {
    const el = show(slackTicket([asks('Jane Doe', 'hi', when)]))
    expect(el.querySelector('.slack-divider')?.textContent).toBe(day)
  })

  it('a thread that was not read yet: its one message, and that the rest is to come, or that there is no more', () => {
    const [comes, only] = ['The rest of this thread arrives with one of the next checks', 'Only this message was saved']
    const notes = (): string[] => [comes, only].filter((x) => screen.queryByText(x) !== null)
    useUi.setState({ settings: { ...defaultSettings, slackScope: 'all' }, watcher: { state: 'idle' } })
    show(oldSlackTicket())
    expect(messages()).toHaveLength(1)
    expect(notes()).toEqual([comes])
    act(() => useUi.setState({ watcher: { state: 'off' } }))
    expect(notes()).toEqual([only])
    act(() => useUi.setState({ settings: { ...defaultSettings, slackScope: 'public' }, watcher: { state: 'idle' } }))
    expect(notes()).toEqual([only])
    cleanup()
    show(slackTicket([asks('Jane Doe', 'hi')], { readAt: SENT }))
    expect(notes()).toEqual([])
  })

  it('names nobody for certain when nobody is known', () => {
    show(oldSlackTicket())
    expect(document.querySelector('.slack-who')?.textContent).toBe('Someone')
  })

  it('is nothing for a ticket that is not from Slack', () => {
    expect(show({ ...oldSlackTicket(), source: 'jira', slack: undefined }).innerHTML).toBe('')
  })

  describe('everything is text', () => {
    it('what looks like HTML or Markdown stays as typed, in names too', () => {
      const html = '<img src=x onerror=alert(1)> **bold** [a](http://a.test)'
      const el = show(slackTicket([asks('<b>Jane</b>', html)]))
      expect(el.querySelector('.slack-text')?.textContent).toBe(html)
      expect(el.querySelector('.slack-who')?.textContent).toBe('<b>Jane</b>')
      expect(el.querySelector('img, b, strong, a')).toBeNull()
    })

    it('the marks of a message that was quoted as a whole are gone, and a real quote stays', () => {
      expect(show(oldSlackTicket()).querySelector('.slack-text')?.textContent).toBe('can you check why the refunds fail?\n\nIt began after the last release.')
      cleanup()
      expect(show(slackTicket([asks('Jane Doe', 'I saw\n> it fails')])).querySelector('.slack-text')?.textContent).toBe('I saw\n> it fails')
    })

    it('hidden characters are gone, and a right-to-left name cannot move what stands beside it', () => {
      const el = show(slackTicket([asks('\u202Eeod enaJ\u202C', 'pay\u200B this\u2066')]))
      expect(el.querySelector('.slack-who')?.textContent).toBe('eod enaJ')
      expect(el.querySelector('.slack-who')?.tagName).toBe('BDI')
      expect(el.querySelector('.slack-text')?.textContent).toBe('pay this')
      expect(el.querySelector('.slack-text')?.getAttribute('dir')).toBe('auto')
    })

    it('a name or code at its beginning does not decide which way a message runs', () => {
      const el = show(slackTicket([asks('Jane Doe', '<@U1|sam> `npm ci` \u05E9\u05DC\u05D5\u05DD')]))
      // `dir="auto"` leaves out what has a direction of its own.
      expect(el.querySelector('.slack-mention')?.tagName).toBe('BDI')
      expect(el.querySelector('code')?.getAttribute('dir')).toBe('ltr')
    })

    it('code of several lines is a block, and the line break after it is not one more line', () => {
      const el = show(slackTicket([asks('Jane Doe', 'run `ls` or\n```\nnpm ci\nnpm test\n```\nthen tell me')]))
      const [line, block] = el.querySelectorAll('code')
      expect([line?.textContent, line?.classList.contains('is-block')]).toEqual(['ls', false])
      expect([block?.textContent, block?.classList.contains('is-block')]).toEqual(['npm ci\nnpm test', true])
      expect(block?.nextSibling?.textContent).toBe('then tell me')
    })
  })

  describe('links', () => {
    const withLink = (raw: string): HTMLElement => {
      show(slackTicket([asks('Jane Doe', raw)]))
      return screen.getByRole('link')
    }

    it('a click asks main to open the address, and the page itself goes nowhere', () => {
      const link = withLink('see <https://a.test/x?y=1&amp;z=2|the doc>')
      expect(link.textContent).toBe('the doc')
      expect(link.title).toBe('https://a.test/x?y=1&z=2')
      for (const make of [createEvent.click, (el: HTMLElement) => createEvent('auxclick', el, { bubbles: true, cancelable: true, button: 1 })]) {
        const event = make(link)
        fireEvent(link, event)
        expect(event.defaultPrevented).toBe(true)
      }
      expect(openLink.mock.calls).toEqual([['https://a.test/x?y=1&z=2']])
    })

    it('a label that looks like another address has the real one beside it', () => {
      const link = withLink('<https://evil.test/login|good.test/login>')
      expect(link.textContent).toBe('good.test/login (evil.test)')
      expect(link.title).toBe('https://evil.test/login')
    })

    it('an address typed by itself is one, and the brackets around it are not', () => {
      const link = withLink('[the doc](https://a.test/x), please')
      expect([link.textContent, link.title]).toEqual(['https://a.test/x', 'https://a.test/x'])
      expect(link.closest('.slack-text')?.textContent).toBe('[the doc](https://a.test/x), please')
      fireEvent.click(link)
      expect(openLink).toHaveBeenCalledWith('https://a.test/x')
    })

    it.each(['<http://a.test/x|the doc>', '<javascript:alert(1)|the doc>', '<https://sam:pw@a.test/|the doc>'])('%s is plain text', (raw) => {
      const el = show(slackTicket([asks('Jane Doe', raw)]))
      expect(screen.queryByRole('link')).toBeNull()
      expect(el.querySelector('.slack-text')?.textContent).toMatch(/^the doc \(/)
    })

    it('when main refuses, the reason stands at that message, and goes with the next try', async () => {
      openLink.mockRejectedValueOnce(new Error("Error invoking remote method 'system:openLink': Error: not this one"))
      const link = withLink('<https://a.test/x|the doc>')
      fireEvent.click(link)
      const alert = await screen.findByRole('alert')
      expect(alert.textContent).toBe('not this one')
      expect(alert.closest('li')).toBe(link.closest('li'))
      fireEvent.click(link)
      await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    })
  })

  describe('threads in direct messages', () => {
    const root = at(22, 9)
    const reply = { threadTs: tsAt(root) }

    it('replies are a list of their own under their message, which says "in thread"', () => {
      show(directTicket([says('Jane Doe', 'the plan', root), says('Jane Doe', 'page 2?', at(22, 9, 9), reply), { ...mine('read it', at(23, 9)), ...reply }]))
      const thread = within(item('the plan')).getByRole('list', { name: 'in thread' })
      expect(within(thread).getAllByRole('listitem')).toHaveLength(2)
      expect(within(item('the plan')).getByText('in thread')).toBeTruthy()
      // Its own day, beside its time and not as a line across the conversation.
      expect(item('read it').querySelector('.slack-divider')).toBeNull()
      expect(item('read it').querySelector('time')?.textContent).toContain('23')
      expect(item('page 2?').querySelector('time')?.textContent).toBe(clock(at(22, 9, 9)))
    })

    it('one whose first message is not saved says "in a thread"', () => {
      show(directTicket([says('Jane Doe', 'page 2?', at(22, 9, 9), reply)]))
      expect(item('page 2?').querySelector('.slack-head')?.textContent).toContain('in a thread')
    })
  })

  it('texts without a time: the newest with its author, the older ones under "Earlier, without a time"', () => {
    show(textTicket([['Jane Doe', 'one'], ['Ann Poe', 'two'], ['Bob Loe', 'three']]))
    expect(messages().map((m) => m.querySelector('.slack-text')?.textContent)).toEqual(['three', 'two', 'one'])
    expect(item('three').querySelector('.slack-head')?.textContent).toContain('Bob Loe without a time')
    expect(item('three').textContent).toContain('Asked you')
    expect(read(item('two'))).toBe('Earlier, without a time two')
    expect(read(item('one'))).toBe('one')
    expect(document.querySelector('time')).toBeNull()
  })
})

describe('SlackArea, where the conversation scrolls', () => {
  let height = 200
  let resized: () => void
  const watched: Element[] = []
  const LINE = 100
  const many = (n: number, waiting: number | null): Ticket =>
    slackTicket(Array.from({ length: n }, (_, i) => (i === waiting ? asks('Jane Doe', `m${i}`, at(22, 9, i)) : says('Bob Loe', `m${i}`, at(22, 9, i)))), waiting === null ? { permalink: '' } : {}, waiting === null ? { done: true } : {})

  /** jsdom has no layout: every message is LINE high, and the area shows `height` of them. */
  beforeEach(() => {
    height = 200
    vi.stubGlobal('ResizeObserver', class {
      constructor(changed: () => void) {
        resized = changed
      }
      observe(el: Element): void {
        watched.push(el)
      }
      disconnect(): void {
        watched.length = 0
      }
    })
    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockImplementation(() => height)
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
      return this.querySelectorAll('.slack-message').length * LINE
    })
    const tops = new WeakMap<Element, number>()
    vi.spyOn(Element.prototype, 'scrollTop', 'get').mockImplementation(function (this: Element) {
      return tops.get(this) ?? 0
    })
    vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function (this: Element, top: number) {
      tops.set(this, Math.max(0, Math.min(top, this.scrollHeight - this.clientHeight)))
    })
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const area = this.closest('.slack-area')
      const i = area && this !== area ? [...area.querySelectorAll('.slack-message')].indexOf(this) : 0
      return { top: 50 + (area && this !== area ? i * LINE - area.scrollTop : 0), height: LINE } as DOMRect
    })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  const area = (): HTMLElement => screen.getByRole('region', { name: 'Slack conversation' })
  /** Whether message `i` is in the part that shows. */
  const isInView = (i: number): boolean => i * LINE >= area().scrollTop && (i + 1) * LINE <= area().scrollTop + height

  it('can be reached with Tab', () => {
    render(<SlackArea ticket={many(3, 1)} />)
    expect(area().tabIndex).toBe(0)
  })

  it.each([0, 7, 14, 29])('opens on the ask that waits, message %i of 30', (waiting) => {
    render(<SlackArea ticket={many(30, waiting)} />)
    expect(isInView(waiting)).toBe(true)
  })

  /** The same thread, attached to a Jira ticket: who and where stand above it. */
  const attached = (n: number, waiting: number): Ticket => ({ id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'x', createdAt: 1, updatedAt: 1, done: false, linked: [many(n, waiting).slack!] })

  it('with something above the thread it stays at the beginning when the ask can be seen from there', () => {
    height = 600
    render(<SlackArea ticket={attached(30, 4)} />)
    expect([area().scrollTop, isInView(4)]).toEqual([0, true])
    cleanup()
    // A conversation alone brings its ask to the top.
    render(<SlackArea ticket={many(30, 4)} />)
    expect(area().scrollTop).toBeGreaterThan(300)
  })

  it('opens on the message that a search has found, and stays there when the room changes or news come', () => {
    foundStore.setState({ found: { ticketId: 'slack-1', thread: 'own', entry: tsAt(at(22, 9, 3)), since: NOW } })
    const { rerender } = render(<SlackArea ticket={many(30, 25)} />)
    expect([isInView(3), isInView(25)]).toEqual([true, false])
    height = 150
    act(() => resized())
    rerender(<SlackArea ticket={many(31, 26)} />)
    expect([isInView(3), isInView(26)]).toEqual([true, false])
    foundStore.setState({ found: null })
  })

  it('stays where it is once a button in it was pressed', () => {
    const { rerender } = render(<SlackArea ticket={attached(30, 10)} />)
    const before = area().scrollTop
    fireEvent.click(screen.getByRole('button', { name: 'Open in Slack' }))
    rerender(<SlackArea ticket={attached(30, 25)} />)
    act(() => resized())
    expect(area().scrollTop).toBe(before)
  })

  it('opens on the latest message when nothing waits', () => {
    render(<SlackArea ticket={many(30, null)} />)
    expect(isInView(29)).toBe(true)
  })

  it('goes on to a new ask, and keeps it in view when the terminal opens or folds below', () => {
    const { rerender } = render(<SlackArea ticket={many(20, 10)} />)
    rerender(<SlackArea ticket={many(30, 25)} />)
    expect(isInView(25)).toBe(true)
    for (const next of [2900, 110, 600]) {
      height = next
      // The browser itself moves what would stand past the end.
      area().scrollTop = area().scrollTop
      act(() => resized())
      expect(isInView(25), `${next} px`).toBe(true)
    }
  })

  /** What the browser does when someone scrolls: it moves, and says so. */
  const scrollTo = (top: number): void =>
    act(() => {
      area().scrollTop = top
      fireEvent.scroll(area())
    })

  it.each<[string, () => void]>([
    ['a click on a message', () => fireEvent.pointerDown(area().querySelector('li')!)],
    ['Tab', () => area().focus()],
    ['a turn of the wheel that moves nothing', () => fireEvent.wheel(area())],
    ['the word of the browser that it has moved it there', () => fireEvent.scroll(area())]
  ])('%s changes nothing: older messages that arrive do not push the ask away', (_name, act_) => {
    const { rerender } = render(<SlackArea ticket={many(12, 10)} />)
    act(act_)
    rerender(<SlackArea ticket={many(30, 28)} />)
    expect(isInView(28)).toBe(true)
  })

  it('never moves from under someone who has scrolled', () => {
    const { rerender } = render(<SlackArea ticket={many(30, 10)} />)
    scrollTo(300)
    rerender(<SlackArea ticket={many(30, 28)} />)
    act(() => resized())
    expect(area().scrollTop).toBe(300)
  })

  it('is told when its content grows too, as by the reason why a link did not open: the next scroll is someone\u2019s', () => {
    render(<SlackArea ticket={many(30, 25)} />)
    expect(watched).toEqual([area(), area().querySelector('.slack-thread')])
  })

  it('what the browser moves by itself, as the room changes, is not someone who scrolls', () => {
    render(<SlackArea ticket={many(30, 25)} />)
    height = 2900
    // It holds to the end that there is now, and says so before the new size is told.
    scrollTo(100)
    height = 200
    act(() => resized())
    expect(isInView(25)).toBe(true)
  })
})

describe('SlackThread: a message to look at later', () => {
  let setTodo: ReturnType<typeof vi.fn>
  /** As its parents show it: with what the store has of the ticket. */
  const Shown = ({ id }: { id: string }): React.JSX.Element => <SlackThread ticket={useUi((s) => s.tickets[id])!} />
  const open = (t: Ticket): void => {
    useUi.getState().setTickets([t])
    render(<Shown id={t.id} />)
  }
  const tag = (text: string): HTMLElement => within(item(text)).getAllByRole('button', { name: /To do$/ })[0]!
  const names = (): Array<string | null> => screen.getAllByRole('button', { name: /To do$/ }).map((b) => b.getAttribute('aria-label'))
  const thread = (over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Jane Doe', 'first', at(23, 9)), says('Bob Loe', 'second', at(23, 9, 1)), mine('third', at(23, 9, 2))], {}, over)

  beforeEach(() => {
    useUi.setState(useUi.getInitialState(), true)
    setTodo = vi.fn(async (id: string, on: boolean, ts?: string) => withTodo(useUi.getState().tickets[id]!, on, NOW, ts))
    setApi({ system: { openLink }, tickets: { setTodo } } as unknown as TdApi)
  })

  it('each message has a button for itself, my own too, and it says what it does', async () => {
    open(thread())
    expect(names()).toEqual(['Add to To do', 'Add to To do', 'Add to To do'])
    await act(async () => fireEvent.click(tag('second')))
    expect(setTodo).toHaveBeenCalledExactlyOnceWith('slack-1', true, tsAt(at(23, 9, 1)))
    expect(names()).toEqual(['Add to To do', 'Remove from To do', 'Add to To do'])
    await act(async () => fireEvent.click(tag('third')))
    expect(useUi.getState().tickets['slack-1']?.todo?.messages).toEqual([tsAt(at(23, 9, 1)), tsAt(at(23, 9, 2))])
    await act(async () => fireEvent.click(tag('second')))
    await act(async () => fireEvent.click(tag('third')))
    expect(setTodo).toHaveBeenLastCalledWith('slack-1', false, tsAt(at(23, 9, 2)))
    expect(useUi.getState().tickets['slack-1']).not.toHaveProperty('todo')
  })

  it('it is reached with the keyboard after the links of its message, and keeps the focus', async () => {
    open(slackTicket([asks('Jane Doe', 'see <https://a.test/x|the log>', at(23, 9)), says('Bob Loe', 'second', at(23, 9, 1))]))
    const stops = [...document.querySelectorAll<HTMLElement>('a, button')]
    expect(stops.map((el) => el.getAttribute('aria-label') ?? el.textContent)).toEqual(['the log', 'Add to To do', 'Add to To do'])
    expect(stops.every((el) => el.tabIndex === 0)).toBe(true)
    tag('second').focus()
    await act(async () => fireEvent.click(tag('second')))
    expect(document.activeElement).toBe(tag('second'))
    expect(tag('second').getAttribute('aria-label')).toBe('Remove from To do')
  })

  it('it adds no words to what is read of a message', () => {
    show(thread({ todo: { at: 1, messages: [tsAt(at(23, 9, 1))] } }))
    expect(read(item('second'))).toBe(`Bob Loe ${clock(at(23, 9, 1))} second`)
    // Its mark is there all the time, and not only under the pointer (styles/todo.css).
    expect(item('second').querySelector('.slack-todo.is-tagged')).not.toBeNull()
    expect(item('first').querySelector('.slack-todo.is-tagged')).toBeNull()
  })

  it('a tag on the whole ticket is none of a message', () => {
    show(thread({ todo: { at: 1 } }))
    expect(names()).toEqual(['Add to To do', 'Add to To do', 'Add to To do'])
  })

  it('the one message of a thread that was not read yet has the time that its link names', async () => {
    open(oldSlackTicket())
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Add to To do' })))
    expect(setTodo).toHaveBeenCalledExactlyOnceWith('slack-old', true, tsAt(SENT))
    expect(names()).toEqual(['Remove from To do'])
  })

  it('texts without a time have no button: nothing tells one from another', () => {
    show(textTicket([['Jane Doe', 'one'], ['Bob Loe', 'two']]))
    expect(screen.queryByRole('button', { name: /To do$/ })).toBeNull()
  })

  it('a reply in a thread of a direct message has its own', async () => {
    const root = tsAt(at(23, 9))
    open(directTicket([asks('Jane Doe', 'the plan', at(23, 9)), says('Jane Doe', 'in the thread', at(23, 10), { threadTs: root })]))
    await act(async () => fireEvent.click(tag('in the thread')))
    expect(setTodo).toHaveBeenCalledExactlyOnceWith('slack-1', true, tsAt(at(23, 10)))
  })

  it('of a thread that is attached to another ticket, the tag is that ticket’s', async () => {
    const host: Ticket = { id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'Refunds', linked: [thread().slack!], createdAt: 1, updatedAt: 1, done: false }
    useUi.getState().setTickets([host])
    show(asThread(host, host.linked![0]!))
    await act(async () => fireEvent.click(tag('first')))
    expect(setTodo).toHaveBeenCalledExactlyOnceWith('ABC-1', true, tsAt(at(23, 9)))
    expect(useUi.getState().tickets['ABC-1']?.todo?.messages).toEqual([tsAt(at(23, 9))])
  })

  it('says at the message why it could not', async () => {
    setTodo.mockRejectedValueOnce(new Error('That message is not in this ticket any more.'))
    open(thread())
    await act(async () => fireEvent.click(tag('second')))
    expect(within(item('second')).getByRole('alert').textContent).toBe('That message is not in this ticket any more.')
  })
})
