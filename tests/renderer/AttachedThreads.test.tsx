import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { Profiler } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Refusal, TdApi } from '@shared/ipc'
import { threadIdOf } from '@shared/sameWork'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { withTodo } from '@shared/todo'
import { setApi } from '../../src/renderer/src/api'
import { Dashboard } from '../../src/renderer/src/dashboard/Dashboard'
import { GLOW_MS, noticeStore, receive } from '../../src/renderer/src/notices/noticeStore'
import { useUi, type Tab } from '../../src/renderer/src/store'
import { asks, directTicket, mine, MINUTE, SENT, slackLink, slackTicket, tsAt } from '../shared/slackTickets'
import { asks as asksInTeams, CHANNEL, teamsRef, tsOf } from '../shared/teams'
import { fakeSide } from './sideFake'
import { fakeMemory } from './memoryFake'

const attached = (channelId: string, channel: string, messages: SlackMessage[], over: Partial<SlackRef> = {}): SlackRef => ({
  ...slackTicket(messages).slack!,
  channel,
  channelId,
  permalink: slackLink(SENT, channelId),
  ...over
})
const answered = attached('C0AAAAAA1', '#exports', [asks('Bob Loe', 'is it slow?'), mine('fixed', SENT + MINUTE)])
const waiting = attached('C0BBBBBB2', '#payments', [asks('Jane Doe', 'can you look?')])
const late = attached('C0CCCCCC3', '#support', [asks('Ann Poe', 'four open cases')])
const JIRA: Ticket = { id: 'ABC-1', source: 'jira', key: 'ABC-1', title: 'The export fails', url: 'https://team.atlassian.net/browse/ABC-1', description: 'From Jira.', createdAt: 1, updatedAt: 1, done: false }
const jira = (linked: SlackRef[], over: Partial<Ticket> = {}): Ticket => ({ ...JIRA, ...(linked.length > 0 && { linked }), ...over })
const own = (slack: SlackRef): Ticket => ({ id: 'slack-12', source: 'slack', key: 'SLACK-12', title: 'x', slack, ownTicket: true, createdAt: 1, updatedAt: 1, done: false })

let openLink: ReturnType<typeof vi.fn>
let splitThread: ReturnType<typeof vi.fn>

const show = (t: Ticket, stored: Tab = 'agents'): void => {
  useUi.getState().setTickets([t])
  useUi.setState({ tab: stored, selectedId: t.id })
  render(<Dashboard />)
}
const area = (): HTMLElement => screen.getByRole('region', { name: /^(?:Slack|Teams) conversation$/ })
/** The part of one thread, by who and where. */
const part = (name: string): HTMLElement => within(area()).getByRole('region', { name })
const parts = (): Array<string | null> => within(area()).getAllByRole('heading').map((h) => h.textContent)
const button = (name: string, inside: HTMLElement = area()): HTMLButtonElement => within(inside).getByRole('button', { name })
/** What can be done with a thread, by the words or the name of each button. Only the bookmark that every message has is not one of these. */
const actions = (inside: HTMLElement): string[] =>
  within(inside).queryAllByRole('button').filter((b) => b.dataset.control !== 'todo').map((b) => b.textContent || b.getAttribute('aria-label') || 'a button without a name')
const settle = (): Promise<void> => act(async () => undefined)

/** As a new window: what one has already wins over a list. */
const fresh = (): void => {
  cleanup()
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  openLink = vi.fn(async () => undefined)
  splitThread = vi.fn(async () => own(waiting))
  setApi({
    memory: fakeMemory(),
    tickets: { splitThread },
    side: fakeSide(),
    summary: { read: async () => null, requestRefresh: async () => undefined },
    terminal: { prefillPending: async () => false },
    system: { openLink, onNotice: () => () => undefined }
  } as unknown as TdApi)
  fresh()
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('a Jira ticket with attached threads, not started', () => {
  it('shows the thread under the first tab, with who and where, and begins with it', () => {
    show(jira([waiting]))
    expect(screen.getByRole('tab', { name: /Conversation/ }).getAttribute('aria-selected')).toBe('true')
    expect(screen.getByRole('tabpanel').contains(area())).toBe(true)
    expect(parts()).toEqual(['Jane Doe in #payments'])
    expect(within(part('Jane Doe in #payments')).getByText('can you look?')).toBeTruthy()
    expect(within(part('Jane Doe in #payments')).getByText('Asked you')).toBeTruthy()
    // Nothing of helpers: there are none before a session has run.
    expect(area().textContent).toMatch(/^Jane Doe in #payments/)
    expect(screen.queryByText(/No helpers yet/)).toBeNull()
    // The diagram, which has nothing to show, and its switch make room.
    expect(document.querySelector('.agents-tab')).toBeNull()
    expect(screen.queryByRole('radiogroup', { name: 'Agents view' })).toBeNull()
    expect(area().textContent).not.toContain('From Jira.')
  })

  it('several stand one under the other, the waiting ones first, each with its own mark', () => {
    show(jira([answered, waiting, late]))
    expect(parts()).toEqual(['Jane Doe in #payments', 'Ann Poe in #support', 'Bob Loe in #exports'])
    expect(within(part('Bob Loe in #exports')).queryByText('Asked you')).toBeNull()
    expect(within(area()).getAllByText('Asked you')).toHaveLength(2)
    expect(within(area()).getAllByRole('list').map((l) => l.getAttribute('aria-label'))).toEqual(['Messages in #payments', 'Messages in #support', 'Messages in #exports'])
  })

  it('without one, and without a description, there are the helpers', () => {
    show(jira([], { description: undefined }))
    expect(screen.queryByRole('region', { name: 'Slack conversation' })).toBeNull()
    expect(document.querySelector('.agents-tab')).toBeTruthy()
    expect(screen.getByRole('radiogroup', { name: 'Agents view' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Slack thread/ })).toBeNull()
  })

  it.each([['one waits', waiting], ['none does', answered]])('opens on it when %s, though Why was the last tab: there is nothing else to see yet', (_name, ref) => {
    show(jira([ref]), 'why')
    expect(screen.getByRole('tab', { name: /Conversation/ }).getAttribute('aria-selected')).toBe('true')
    expect(parts()).toHaveLength(1)
  })

  it('one that is attached while the ticket is open appears there', () => {
    show(jira([]))
    act(() => useUi.getState().upsertTicket(jira([waiting], { updatedAt: 2 })))
    expect(parts()).toEqual(['Jane Doe in #payments'])
  })

  describe('while someone reads, each keeps its place', () => {
    const inBoth = (ref: SlackRef): SlackRef => ({ ...ref, messages: [...ref.messages!, mine('done', SENT + 5 * MINUTE)] })
    const change = (linked: SlackRef[], updatedAt = 2): void => act(() => useUi.getState().upsertTicket(jira(linked, { updatedAt })))
    const scroll = (): void =>
      act(() => {
        area().scrollTop = 50
        fireEvent.scroll(area())
      })

    it('one that is answered, or asks again, moves nowhere: the mark alone says who waits', () => {
      show(jira([answered, waiting, late]))
      const before = ['Jane Doe in #payments', 'Ann Poe in #support', 'Bob Loe in #exports']
      expect(parts()).toEqual(before)
      change([{ ...answered, messages: [...answered.messages!, asks('Bob Loe', 'again?', SENT + 9 * MINUTE)] }, inBoth(waiting), late])
      expect(parts()).toEqual(before)
      expect(before.map((name) => within(part(name)).queryByText('Asked you') !== null)).toEqual([false, true, true])
    })

    it('one that leaves and comes back stands where it stood', () => {
      show(jira([waiting, late]))
      change([late])
      expect(parts()).toEqual(['Ann Poe in #support'])
      change([late, waiting], 3)
      expect(parts()).toEqual(['Jane Doe in #payments', 'Ann Poe in #support'])
    })

    it('a new one comes in front when it waits and nobody has scrolled, else at the end', () => {
      show(jira([answered]))
      change([answered, waiting])
      expect(parts()).toEqual(['Jane Doe in #payments', 'Bob Loe in #exports'])
      scroll()
      change([answered, waiting, late], 3)
      expect(parts()).toEqual(['Jane Doe in #payments', 'Bob Loe in #exports', 'Ann Poe in #support'])
      fresh()
      show(jira([waiting]))
      change([waiting, answered])
      expect(parts()).toEqual(['Jane Doe in #payments', 'Bob Loe in #exports'])
    })

    it('opened again, the ones that wait come first', () => {
      show(jira([waiting, late]))
      change([inBoth(waiting), late])
      expect(parts()).toEqual(['Jane Doe in #payments', 'Ann Poe in #support'])
      act(() => useUi.getState().select(null))
      act(() => useUi.getState().select('ABC-1'))
      expect(parts()).toEqual(['Ann Poe in #support', 'Jane Doe in #payments'])
    })
  })

  it('when its last thread leaves in another way, the tab is as it was without one, and so is the header', () => {
    show(jira([waiting]))
    act(() => useUi.getState().upsertTicket(jira([], { updatedAt: 2 })))
    expect(screen.queryByRole('region', { name: 'Slack conversation' })).toBeNull()
    expect(screen.getByRole('region', { name: 'Description' }).textContent).toContain('From Jira.')
    fresh()
    show(jira([waiting], { sessionId: 's' }))
    fireEvent.click(screen.getByRole('button', { name: 'Slack thread (1)' }))
    act(() => useUi.getState().upsertTicket(jira([], { sessionId: 's', updatedAt: 2 })))
    expect(screen.queryByRole('region', { name: 'Slack conversation' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Slack thread/ })).toBeNull()
    // The next one is folded, as any that comes.
    act(() => useUi.getState().upsertTicket(jira([late], { sessionId: 's', updatedAt: 3 })))
    expect(screen.getByRole('button', { name: 'Slack thread (1)' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('region', { name: 'Slack conversation' })).toBeNull()
  })

  it('a click on the tab that is open changes nothing for a ticket whose threads are not there', () => {
    // Started while it was read: the first tab stays, and Why is still what the next ticket opens on.
    show(jira([waiting]), 'why')
    act(() => useUi.getState().upsertTicket(jira([waiting], { sessionId: 's', updatedAt: 2 })))
    const first = screen.getByRole('tab', { name: /Agents/ })
    expect(first.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(first)
    expect(useUi.getState().tab).toBe('why')
  })

  it('each opens its own thread in Slack, and says so when that fails', async () => {
    show(jira([answered, waiting]))
    fireEvent.click(button('Open in Slack', part('Bob Loe in #exports')))
    expect(openLink).toHaveBeenLastCalledWith(answered.permalink)
    openLink.mockRejectedValueOnce(new Error('no browser'))
    fireEvent.click(button('Open in Slack', part('Jane Doe in #payments')))
    const alert = await within(part('Jane Doe in #payments')).findByRole('alert')
    expect(alert.textContent).toBe('no browser')
    // Under the buttons, which stay where they were.
    expect(alert.parentElement?.className).toBe('slack-source')
  })

  it('offers only what can be done: without a usable link or a known channel there is no button', () => {
    show(jira([{ ...waiting, permalink: 'nothing' }, { ...answered, channelId: undefined }]))
    expect(actions(part('Jane Doe in #payments'))).toEqual(['Show as its own ticket'])
    expect(actions(part('Bob Loe in #exports'))).toEqual(['Open in Slack'])
  })

  it('who and where are text, whatever they look like', () => {
    show(jira([attached('C0AAAAAA1', '#<b>x</b>', [asks('<img src=x>', 'hi')])]))
    expect(parts()).toEqual(['<img src=x> in #<b>x</b>'])
    expect(area().querySelector('img, b')).toBeNull()
  })
})

describe('a message for later', () => {
  const ops = attached('C0DDDDDD4', '#ops', [asks('Eva Lund', 'who has the keys?', SENT + 3 * MINUTE), mine('I do', SENT + 4 * MINUTE)])
  let setTodo: ReturnType<typeof vi.fn>
  beforeEach(() => {
    setTodo = vi.fn(async (id: string, on: boolean, ts?: string) => withTodo(useUi.getState().tickets[id]!, on, 9, ts))
    setApi({ memory: fakeMemory(), tickets: { setTodo }, summary: { read: async () => null }, terminal: { prefillPending: async () => false }, system: { onNotice: () => () => undefined } } as unknown as TdApi)
  })

  it.each<[string, Partial<Ticket>]>([
    ['before the start', {}],
    ['in the header of a started ticket', { sessionId: 's' }]
  ])('can be tagged in each thread, %s: the tag is of the ticket, and only that message has the mark', async (_name, over) => {
    show(jira([waiting, ops], over))
    if (over.sessionId) fireEvent.click(screen.getByRole('button', { name: '2 Slack threads' }))
    const inPart = (name: string): HTMLElement[] => within(part(name)).getAllByRole('button', { name: /To do$/ })
    const marks = (): Array<string | null> => [...inPart('Jane Doe in #payments'), ...inPart('Eva Lund in #ops')].map((b) => b.getAttribute('aria-label')!.split(' ')[0]!)
    await act(async () => fireEvent.click(inPart('Eva Lund in #ops')[0]!))
    expect(setTodo).toHaveBeenCalledExactlyOnceWith('ABC-1', true, tsAt(SENT + 3 * MINUTE))
    expect(marks()).toEqual(['Add', 'Remove', 'Add'])
    await act(async () => fireEvent.click(inPart('Jane Doe in #payments')[0]!))
    expect(useUi.getState().tickets['ABC-1']?.todo?.messages).toEqual([tsAt(SENT + 3 * MINUTE), tsAt(SENT)])
    expect(marks()).toEqual(['Remove', 'Remove', 'Add'])
  })
})

describe('started', () => {
  const session = { sessionId: 's' }

  it.each<[string, SlackRef[]]>([
    ['Slack thread (2)', [answered]],
    ['2 Slack threads', [answered, waiting]]
  ])('folded in the header as "%s"', (label, linked) => {
    show(jira(linked, session))
    expect(document.querySelector('.agents-tab')).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Slack conversation' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: label }))
    expect(document.querySelector('.t-head')!.contains(area())).toBe(true)
    expect(parts()).toHaveLength(linked.length)
    expect(area().textContent).not.toContain('No helpers yet')
    // The text of Jira is where it was.
    expect(screen.getByText('Jira description (written by others)')).toBeTruthy()
  })
})

describe('a ticket from Slack with a message that was posted twice', () => {
  const post = slackTicket([asks('Jane Doe', 'please review')], {}, { id: 'slack-1' })

  it('has its own thread and the other one, each with its place; only the other one can go', () => {
    show({ ...post, linked: [answered] })
    expect(screen.getByRole('tab', { name: /Conversation/ })).toBeTruthy()
    expect(parts()).toEqual(['Jane Doe in #payments', 'Bob Loe in #exports'])
    expect(actions(part('Jane Doe in #payments'))).toEqual([])
    expect(actions(part('Bob Loe in #exports'))).toHaveLength(2)
    expect(area().textContent).not.toContain('No helpers yet')
  })

  it('alone it has no heading, as before', () => {
    show(post)
    expect(within(area()).queryByRole('heading')).toBeNull()
    expect(actions(area())).toEqual([])
  })
})

describe('"Show as its own ticket"', () => {
  /** As main does it: the window hears of both tickets, and then the call is answered. */
  const splits = (rest: Ticket, its = own(waiting)): void => {
    splitThread.mockImplementation(async () => {
      act(() => {
        useUi.getState().upsertTicket(its)
        useUi.getState().upsertTicket(rest)
      })
      return its
    })
  }
  const NOTE = 'This thread is SLACK-12 now.'
  const GONE = 'That thread is not in this ticket any more.'

  it.each<[string, Partial<Ticket>]>([
    ['before the start', {}],
    ['in the header of a started ticket', { sessionId: 's' }]
  ])('%s: it asks nothing, and says what happened in the same place, also when that was the only thread', async (_name, over) => {
    splits(jira([], { ...over, updatedAt: 2 }))
    show(jira([waiting], over))
    if (over.sessionId) fireEvent.click(screen.getByRole('button', { name: 'Slack thread (1)' }))
    const press = button('Show as its own ticket')
    press.focus()
    fireEvent.click(press)
    await settle()
    expect(splitThread.mock.calls).toEqual([['ABC-1', 'C0BBBBBB2', waiting.threadTs]])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(within(area()).getByText(NOTE).closest('[role="status"]')).toBeTruthy()
    expect(within(area()).queryByText('can you look?')).toBeNull()
    // The button that had the keyboard is gone.
    const open = button('Open SLACK-12')
    expect(document.activeElement).toBe(open)
    fireEvent.click(open)
    expect(useUi.getState().selectedId).toBe('slack-12')
    expect(document.querySelector('h1')?.textContent).toBe('Jane Doe in #payments')
  })

  it('a thread of a channel in Teams too, by the id that it has there', async () => {
    show(jira([teamsRef('channel', [asksInTeams(1, 'can you look?')])]))
    fireEvent.click(button('Show as its own ticket'))
    await settle()
    expect(splitThread.mock.calls).toEqual([['ABC-1', CHANNEL, tsOf(1)]])
  })

  it('among others it stands where the thread stood', async () => {
    splits(jira([answered, waiting], { updatedAt: 2 }), own(late))
    show(jira([answered, waiting, late]))
    fireEvent.click(button('Show as its own ticket', part('Ann Poe in #support')))
    await settle()
    expect(area().textContent).toMatch(/can you look\?.*This thread is SLACK-12 now\..*is it slow\?/s)
    expect(parts()).toEqual(['Jane Doe in #payments', 'Bob Loe in #exports'])
  })

  it('folds away with the thread it was about, and is gone when the ticket is opened again', async () => {
    splits(jira([], { sessionId: 's', updatedAt: 2 }))
    show(jira([waiting], { sessionId: 's' }))
    fireEvent.click(screen.getByRole('button', { name: 'Slack thread (1)' }))
    fireEvent.click(button('Show as its own ticket'))
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Slack threads' }))
    expect(screen.queryByText(NOTE)).toBeNull()
    expect(screen.queryByRole('button', { name: /Slack thread/ })).toBeNull()
    fresh()
    splits(jira([], { updatedAt: 2 }))
    show(jira([waiting]))
    fireEvent.click(button('Show as its own ticket'))
    await settle()
    act(() => useUi.getState().select('slack-12'))
    act(() => useUi.getState().select('ABC-1'))
    expect(screen.queryByText(NOTE)).toBeNull()
    expect(screen.getByRole('region', { name: 'Description' })).toBeTruthy()
  })

  it('once another tab was chosen, the first one is as it is without a thread', async () => {
    splits(jira([], { updatedAt: 2 }))
    show(jira([waiting]))
    fireEvent.click(button('Show as its own ticket'))
    await settle()
    fireEvent.click(screen.getByRole('tab', { name: /Why/ }))
    fireEvent.click(screen.getByRole('tab', { name: /Description/ }))
    expect(screen.getByRole('region', { name: 'Description' })).toBeTruthy()
    expect(screen.queryByText(NOTE)).toBeNull()
    // Also when it is the first one itself, which is open already.
    fresh()
    show(jira([waiting]))
    fireEvent.click(button('Show as its own ticket'))
    await settle()
    expect(screen.getByText(NOTE)).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /Conversation/ }))
    expect(screen.getByRole('region', { name: 'Description' })).toBeTruthy()
  })

  it('once the ticket is started, a click on the open first tab does not make it the remembered one', async () => {
    splits(jira([late], { updatedAt: 2 }))
    show(jira([waiting, late]), 'why')
    fireEvent.click(button('Show as its own ticket', part('Jane Doe in #payments')))
    await settle()
    act(() => useUi.getState().upsertTicket(jira([late], { sessionId: 's', updatedAt: 3 })))
    const first = screen.getByRole('tab', { name: /Agents/ })
    expect(first.getAttribute('aria-selected')).toBe('true')
    fireEvent.click(first)
    expect(useUi.getState().tab).toBe('why')
  })

  it('in the header of a started ticket, folding it ends what was said of the last one', async () => {
    splits(jira([], { sessionId: 's', updatedAt: 2 }))
    show(jira([waiting], { sessionId: 's' }))
    fireEvent.click(screen.getByRole('button', { name: 'Slack thread (1)' }))
    fireEvent.click(button('Show as its own ticket'))
    await settle()
    expect(within(area()).getByText(NOTE)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Slack threads' }))
    expect(screen.queryByRole('button', { name: /Slack thread/ })).toBeNull()
  })

  it.each<[string, () => Refusal, string]>([
    ['the app refuses it for that', () => ({ refused: GONE }), GONE],
    ['a write fails', () => { throw new Error("Error invoking remote method 'tickets:splitThread': Error: The disk is full") }, 'This did not finish. The disk is full']
  ])('says so where the thread stood, when it has just left and %s', async (_name, answer, text) => {
    const gone = (rest: Ticket) => async (): Promise<Refusal> => {
      act(() => useUi.getState().upsertTicket(rest))
      // Nobody knows yet what became of it.
      expect(screen.queryByText(/own ticket now|did not finish|any more/)).toBeNull()
      return answer()
    }
    splitThread.mockImplementation(gone(jira([answered, waiting], { updatedAt: 2 })))
    show(jira([answered, waiting, late]))
    button('Show as its own ticket', part('Ann Poe in #support')).focus()
    fireEvent.click(button('Show as its own ticket', part('Ann Poe in #support')))
    expect((await screen.findByRole('alert')).textContent).toBe(text)
    // Its button went with it: the keyboard goes on from here, a moment after the words are there.
    await waitFor(() => expect(document.activeElement).toBe(area()))
    expect(area().textContent!.replace(text, '|')).toMatch(/can you look\?.*\|.*is it slow\?/s)
    // Also when it was the last one, and in a direct message.
    fresh()
    splitThread.mockImplementation(gone(jira([], { updatedAt: 2 })))
    show(jira([waiting]))
    fireEvent.click(button('Show as its own ticket'))
    expect((await within(area()).findByRole('alert')).textContent).toBe(text)
    fresh()
    const talk = (messages: SlackMessage[], updatedAt = 1): Ticket => directTicket(messages, {}, { id: 'talk', updatedAt })
    const [plan, lunch] = [asks('Jane Doe', 'the plan'), asks('Jane Doe', 'lunch?', SENT + 2 * MINUTE)]
    splitThread.mockImplementation(gone(talk([lunch], SENT + 1)))
    show(talk([plan, { ...asks('Jane Doe', 'page 2?', SENT + MINUTE), threadTs: tsAt(SENT) }, lunch]))
    fireEvent.click(button('Show as its own ticket'))
    expect((await within(area()).findByRole('alert')).textContent).toBe(text)
    expect(area().textContent!.replace(text, '|')).toMatch(/\|.*lunch\?/s)
  })

  it('a refusal stands alone: trying again would not help', async () => {
    const refused = 'This thread has more messages than one ticket keeps. A part of it is in SLACK-12.'
    splitThread.mockResolvedValueOnce({ refused })
    show(jira([waiting]))
    fireEvent.click(button('Show as its own ticket'))
    expect((await screen.findByRole('alert')).textContent).toBe(refused)
    // The thread is where it was, and so is its button.
    expect(within(part('Jane Doe in #payments')).getByText('can you look?')).toBeTruthy()
    expect(button('Show as its own ticket').getAttribute('aria-disabled')).toBeNull()
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  describe('and in whatever order the answer and the change of the ticket come, the words show, stay, and have the keyboard at once', () => {
    const [plan, page, lunch] = [asks('Jane Doe', 'the plan'), { ...asks('Jane Doe', 'page 2?', SENT + MINUTE), threadTs: tsAt(SENT) }, asks('Jane Doe', 'lunch?', SENT + 2 * MINUTE)]
    const tickets: Array<[string, Ticket, Ticket]> = [
      ['one of several', jira([waiting, late]), jira([late], { updatedAt: 2 })],
      ['the last one', jira([waiting]), jira([], { updatedAt: 2 })],
      ['one of a direct message', directTicket([plan, page, lunch], {}, { id: 'talk', updatedAt: 1 }), directTicket([lunch], {}, { id: 'talk', updatedAt: SENT + 1 })]
    ]
    const orders: Array<[string, (change: () => void, answer: () => void) => Promise<void>]> = [
      ['the change first', async (change, answer) => (act(change), act(async () => answer()))],
      ['the answer first', async (change, answer) => (await act(async () => answer()), act(change))],
      ['both at once', (change, answer) => act(async () => (answer(), change()))]
    ]
    const GONE = 'That thread is not in this ticket any more.'
    const answers = [
      ['a refusal', GONE],
      ['a failure', 'This did not finish. EACCES']
    ] as const
    const all = answers.flatMap(([how, words]) => tickets.flatMap(([what, before, after]) => orders.map(([when, run]) => [how, what, when, words, before, after, run] as const)))
    it.each(all)('%s, %s, %s', async (how, _what, _when, words, before, after, run) => {
      let answer = (): void => undefined
      splitThread.mockImplementation(() => new Promise((resolve, reject) => (answer = () => (how === 'a refusal' ? resolve({ refused: GONE }) : reject(new Error('EACCES'))))))
      // The page at the end of each drawing, before anything that React leaves for later: a busy Mac may be that late. `isLeft`: the
      // words stand where the thread was, and no more under its button.
      const drawn: Array<{ words?: string | null; isLeft: boolean; focus: Element | null }> = []
      useUi.getState().setTickets([before])
      useUi.setState({ tab: 'agents', selectedId: before.id })
      render(
        <Profiler id="all" onRender={() => void drawn.push({ words: document.querySelector('[role=alert]')?.textContent, isLeft: document.querySelector('.slack-note[role=alert]') !== null, focus: document.activeElement })}>
          <Dashboard />
        </Profiler>
      )
      const [first] = within(area()).getAllByRole('button', { name: 'Show as its own ticket' })
      first!.focus()
      fireEvent.click(first!)
      await run(() => useUi.getState().upsertTicket(after), () => answer())
      const said = drawn.slice(drawn.findIndex((d) => d.words))
      expect(said.at(-1)).toMatchObject({ words, isLeft: true })
      expect(said.filter((d) => !d.words)).toEqual([])
      expect(said.filter((d) => d.isLeft).map((d) => d.focus === area())).not.toContain(false)
    })
  })

  it('says plainly when it did not work, and the thread stays; the next try takes the words away', async () => {
    splitThread.mockRejectedValueOnce(new Error("Error invoking remote method 'tickets:splitThread': Error: EACCES: permission denied"))
    show(jira([waiting]))
    fireEvent.click(button('Show as its own ticket'))
    const alert = await screen.findByRole('alert')
    // The thread may have its ticket by now, and be here too: only the end is missing.
    expect(alert.textContent).toBe('This did not finish. Try again. EACCES: permission denied')
    // Under the buttons, which stay where they were.
    expect(alert.closest('.slack-actions')).toBeNull()
    expect(alert.parentElement?.className).toBe('slack-source')
    expect(within(part('Jane Doe in #payments')).getByText('can you look?')).toBeTruthy()
    let answer: (t: Ticket) => void = () => undefined
    splitThread.mockImplementation(() => new Promise<Ticket>((resolve) => (answer = resolve)))
    button('Show as its own ticket').focus()
    fireEvent.click(button('Show as its own ticket'))
    expect(screen.queryByRole('alert')).toBeNull()
    // Once is enough. The keyboard stays on it.
    expect(button('Show as its own ticket').getAttribute('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button('Show as its own ticket'))
    fireEvent.click(button('Show as its own ticket'))
    expect(splitThread).toHaveBeenCalledTimes(2)
    await act(async () => answer(own(waiting)))
  })

  describe('at a thread inside a direct message', () => {
    const inThread = { threadTs: tsAt(SENT) }
    const plan = asks('Jane Doe', 'the plan')
    const reply = { ...asks('Jane Doe', 'page 2?', SENT + MINUTE), ...inThread }
    const lunch = asks('Jane Doe', 'lunch?', SENT + 2 * MINUTE)
    const talk = (messages: SlackMessage[], over: Partial<Ticket> = {}): Ticket => directTicket(messages, {}, { id: 'talk', ...over })

    it('stands beside "in thread", and what happened stands where the thread was', async () => {
      const first = asks('Jane Doe', 'hello', SENT - MINUTE)
      splits(talk([first, lunch], { updatedAt: 2 }))
      show(talk([first, plan, reply, lunch]))
      const press = button('Show as its own ticket')
      expect(press.closest('.slack-replies')?.textContent).toContain('in thread')
      press.focus()
      fireEvent.click(press)
      await settle()
      expect(splitThread.mock.calls).toEqual([['talk', 'D0123ABCD', tsAt(SENT)]])
      expect(area().textContent).toMatch(/hello.*This thread is SLACK-12 now\..*lunch\?/s)
      expect(area().textContent).not.toContain('page 2?')
      expect(document.activeElement).toBe(button('Open SLACK-12'))
      fireEvent.click(button('Open SLACK-12'))
      expect(useUi.getState().selectedId).toBe('slack-12')
    })

    it('stands beside "in a thread" when its first message is not saved', () => {
      show(talk([reply, lunch]))
      expect(button('Show as its own ticket').closest('.slack-head')?.textContent).toContain('in a thread')
    })

    it('is not offered when the thread is all there is, nor in a thread of a channel', () => {
      show(talk([plan, reply]))
      expect(actions(area())).toEqual([])
      fresh()
      show(slackTicket([plan, reply, lunch]))
      expect(actions(area())).toEqual([])
    })

    it('says plainly when it did not work', async () => {
      splitThread.mockRejectedValueOnce(new Error('The disk is full'))
      show(talk([plan, reply, lunch]))
      fireEvent.click(button('Show as its own ticket'))
      expect((await screen.findByRole('alert')).textContent).toBe('This did not finish. Try again. The disk is full')
    })
  })
})

describe('where a new message glows', () => {
  /** Main tells of a message on the open ticket, in this thread; without one it does not say where. */
  const glow = (ref?: SlackRef, ticketId = 'ABC-1'): void =>
    act(() => receive([{ ticketId, kind: 'new', ...(ref && { thread: threadIdOf(ref)! }) }], { visible: true, selectedId: useUi.getState().selectedId, now: Date.now() }))
  const glowing = (): Array<string | null> => [...document.querySelectorAll('.is-glowing')].map((el) => (el.matches('.slack-section') ? el.querySelector('h2')!.textContent : el.matches('.slack-area') ? 'area' : el.textContent))
  /** jsdom has no layout: where the parts stand, in an area of 200 px, and in a main area that ends at `mainBottom`. */
  const at = (tops: Record<string, number>, mainBottom = 1000): void => {
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      if (this.matches('.main')) return { top: 0, bottom: mainBottom, height: mainBottom } as DOMRect
      const top = this.matches('.slack-section') ? tops[this.querySelector('h2')!.textContent!]! : 0
      return { top, bottom: top + (this.matches('.slack-area') ? 200 : 150), height: 150 } as DOMRect
    })
  }

  it('at the one thread, the whole of it', () => {
    show(jira([waiting]))
    glow()
    expect(glowing()).toEqual(['area'])
  })

  it('at the first that waits, when there are several and the notice does not say which', () => {
    at({ 'Jane Doe in #payments': 0, 'Bob Loe in #exports': 150 })
    show(jira([answered, waiting]))
    glow()
    expect(glowing()).toEqual(['Jane Doe in #payments'])
  })

  it('at the one that asked last, when several wait, and wherever it stands', () => {
    const newer = attached('C0CCCCCC3', '#support', [asks('Ann Poe', 'and now?', SENT + MINUTE)])
    at({ 'Jane Doe in #payments': 0, 'Ann Poe in #support': 100 })
    show(jira([waiting, newer]))
    expect(parts()).toEqual(['Jane Doe in #payments', 'Ann Poe in #support'])
    glow()
    expect(glowing()).toEqual(['Ann Poe in #support'])
  })

  describe('the notice says which thread it is about', () => {
    const [older, newer] = [waiting, attached('C0CCCCCC3', '#support', [asks('Ann Poe', 'and now?', SENT + MINUTE)])]
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
      at({ 'Jane Doe in #payments': 0, 'Ann Poe in #support': 100, 'Bob Loe in #exports': 150 })
    })
    afterEach(() => {
      vi.useRealTimers()
    })
    const pass = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))

    it('that one glows, whichever asked last or waits', () => {
      show(jira([answered, older, newer]))
      for (const [ref, name] of [[older, 'Jane Doe in #payments'], [newer, 'Ann Poe in #support'], [answered, 'Bob Loe in #exports']] as const) {
        glow(ref)
        expect(glowing()).toEqual([name])
        pass(GLOW_MS)
        expect(glowing()).toEqual([])
      }
    })

    it('also when it is the own thread of a ticket from Slack', () => {
      const slack = slackTicket([asks('Eva Orr', 'which branch?')], {}, { id: 'slack-1', linked: [newer] })
      at({ 'Eva Orr in #payments': 0, 'Ann Poe in #support': 100 })
      show(slack)
      glow(slack.slack, 'slack-1')
      expect(glowing()).toEqual(['Eva Orr in #payments'])
    })

    it('two threads one right after the other glow one after the other, and neither is cut off', () => {
      show(jira([older, newer]))
      glow(older)
      pass(200)
      glow(newer)
      // The same thread again is said by the glow that waits.
      glow(newer)
      expect(glowing()).toEqual(['Jane Doe in #payments'])
      pass(GLOW_MS - 201)
      expect(glowing()).toEqual(['Jane Doe in #payments'])
      pass(1)
      expect(glowing()).toEqual(['Ann Poe in #support'])
      expect(document.querySelector<HTMLElement>('.slack-section.is-glowing')?.style.getPropertyValue('--glow-delay')).toBe('0ms')
      pass(GLOW_MS)
      expect(glowing()).toEqual([])
    })

    it('opened while its row glows, that thread goes on with it', () => {
      show(jira([older, newer]))
      act(() => useUi.getState().select(null))
      glow(older)
      pass(300)
      act(() => useUi.getState().select('ABC-1'))
      expect(glowing()).toEqual(['Jane Doe in #payments'])
      expect(document.querySelector<HTMLElement>('.slack-section.is-glowing')?.style.getPropertyValue('--glow-delay')).toBe('-300ms')
    })

    it('when the ticket does not have it, or not any more, all of them glow together: another one alone would be the wrong one', () => {
      show(jira([older, newer]))
      glow(answered)
      expect(glowing()).toEqual(['area'])
    })

    it.each([
      ['3 px', 63, 'area'],
      ['24 px', 84, 'Jane Doe in #payments']
    ])('in a low window, where the main area scrolls as well, only what is in sight there counts: %s', (_name, bottom, place) => {
      at({ 'Jane Doe in #payments': 60, 'Ann Poe in #support': 0 }, bottom)
      useUi.getState().setTickets([jira([older, newer])])
      useUi.setState({ tab: 'agents', selectedId: 'ABC-1' })
      render(
        <main className="main">
          <Dashboard />
        </main>
      )
      glow(older)
      expect(glowing()).toEqual([place])
    })

    it.each([
      ['its last 23 px', -127, 'area'],
      ['its last 24 px', -126, 'Jane Doe in #payments'],
      ['its first 24 px', 176, 'Jane Doe in #payments'],
      ['its first 23 px', 177, 'area']
    ])('in sight is as much of it as the line that says who and where: %s', (_name, top, place) => {
      at({ 'Jane Doe in #payments': top, 'Ann Poe in #support': 0 })
      show(jira([older, newer]))
      glow(older)
      expect(glowing()).toEqual([place])
    })

    it('when it is scrolled out of sight all of them glow, and folded away their line does', () => {
      at({ 'Jane Doe in #payments': -400, 'Ann Poe in #support': 0 })
      show(jira([older, newer]))
      glow(older)
      expect(glowing()).toEqual(['area'])
      fresh()
      show(jira([older, newer], { sessionId: 's' }))
      glow(older)
      expect(glowing()).toEqual(['2 Slack threads'])
    })
  })

  it('around all of them when that one is scrolled out of sight', () => {
    at({ 'Jane Doe in #payments': -400, 'Bob Loe in #exports': 0 })
    show(jira([answered, waiting]))
    glow()
    expect(glowing()).toEqual(['area'])
  })

  it('on the tab that leads there, and on the folded threads of a started ticket', () => {
    show(jira([answered]))
    fireEvent.click(screen.getByRole('tab', { name: /Why/ }))
    glow()
    expect(glowing()).toEqual(['01 Conversation'])
    fresh()
    show(jira([answered, waiting], { sessionId: 's' }))
    glow()
    expect(glowing()).toEqual(['2 Slack threads'])
  })

  it('without a thread on the line of its link, as before', () => {
    show(jira([]))
    glow()
    expect(document.querySelector('.dash-source.is-glowing')).toBeTruthy()
  })
})
