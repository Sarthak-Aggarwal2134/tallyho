// The first second of a window that comes to the front by itself: what is pressed then was meant for the one before it.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useRef, type JSX } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { TicketPlan } from '@shared/plans'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { getApi, setApi } from '../../src/renderer/src/api'
import { slackThreads } from '@shared/slackConversation'
import { JiraStatus, resetJiraStatus } from '../../src/renderer/src/dashboard/JiraStatus'
import { ReviewNote } from '../../src/renderer/src/dashboard/changes/ReviewDialog'
import { HeadLines } from '../../src/renderer/src/dashboard/HeadLines'
import { useMadeLines } from '../../src/renderer/src/dashboard/MadeNote'
import { PlanCard } from '../../src/renderer/src/dashboard/PlanCard'
import { replyAt, resetReplies, keepReply, askWay, setLooked } from '../../src/renderer/src/dashboard/replyStore'
import { SlackReply } from '../../src/renderer/src/dashboard/SlackReply'
import { FIRST_QUESTIONS, SidePanel } from '../../src/renderer/src/dashboard/why/SidePanel'
import { resetSide } from '../../src/renderer/src/dashboard/why/sideStore'
import { useSideChat } from '../../src/renderer/src/dashboard/why/useSideChat'
import { cameByItself, hasJustCome, noteArrival } from '../../src/renderer/src/popout/front'
import { pageFor } from '../../src/renderer/src/popout/pageFor'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { QuestionCard } from '../../src/renderer/src/questions/QuestionCard'
import { useUi } from '../../src/renderer/src/store'
import { StartProblemView } from '../../src/renderer/src/terminal/StartProblemView'
import { TicketActions } from '../../src/renderer/src/tickets/TicketActions'

const later = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
const arrive = (): void => act(() => noteArrival())
const click = async (name: string | RegExp): Promise<void> => act(async () => void fireEvent.click(screen.getByRole('button', { name }), { detail: 1 }))
const set = (over: (base: TdApi) => Partial<TdApi>): void => {
  const base = createPreviewApi({ empty: true })
  setApi({ ...base, ...over(base) })
}
beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  resetReplies()
})
afterEach(() => {
  cleanup()
  later(2000)
  vi.useRealTimers()
  setApi(null)
})

function SideHost(): JSX.Element {
  const [panel, field] = [useRef<HTMLElement>(null), useRef<HTMLTextAreaElement>(null)]
  return <SidePanel ticketId="j" side={useSideChat('j')} panel={panel} field={field} isBeside led={0} />
}

const MadeLines = ({ ticket }: { ticket: Ticket }) => <HeadLines lines={useMadeLines(ticket)} />

describe('what changes something outside or ends something', () => {
  const jiraTicket: Ticket = { id: 'j', source: 'jira', key: 'ABC-1', title: 'The export', url: 'https://demo.atlassian.net/browse/ABC-1', sourceStatus: 'In Progress', sessionId: 's', worktreePath: '/w', createdAt: 1, updatedAt: 1, done: false }
  const calls = { start: vi.fn(), resume: vi.fn(), restore: vi.fn(), markDone: vi.fn(), move: vi.fn() }
  let rest: (isByItself: boolean) => void
  const press = async (el: Element): Promise<void> => act(async () => void fireEvent.click(el, { detail: 0 }))
  const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
  /** How each of them is pressed, once its button is there. */
  const WAYS: Array<[keyof typeof calls, () => Promise<Ticket>, () => Promise<void>]> = [
    ['start', async () => ({ ...jiraTicket, sessionId: undefined }), async () => void (await act(async () => void fireEvent.submit(screen.getByRole('dialog').querySelector('form')!)))],
    ['resume', async () => jiraTicket, () => press(button('Resume'))],
    ['restore', async () => jiraTicket, () => press(button('Restore and resume'))],
    ['markDone', async () => jiraTicket, () => press(button('Mark done'))],
    ['move', async () => jiraTicket, () => press(screen.getByRole('menuitem', { name: /Done/ }))]
  ]
  async function show(what: keyof typeof calls, ticket: Ticket): Promise<void> {
    for (const fn of Object.values(calls)) fn.mockReset().mockImplementation(async () => new Promise(() => undefined))
    set((base) => ({
      popouts: { ...base.popouts, self: async () => ({ is: 'app' }), onRest: (cb) => ((rest = (isByItself) => act(() => cb(1, isByItself))), () => undefined), rested: () => undefined },
      tickets: { ...base.tickets, start: calls.start, resume: calls.resume, restore: calls.restore, markDone: calls.markDone },
      settings: { ...base.settings, read: async () => ({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }] }), repoProblems: async () => ({}) },
      jira: { ...base.jira, route: async () => ({ ok: true, via: 'api' }), move: calls.move, moves: async () => ({ ok: true, via: 'api', current: 'In Progress', moves: [{ id: '41', name: 'Done', to: 'Done', category: 'done' }] }) as never }
    }))
    useUi.setState(useUi.getInitialState(), true)
    useUi.getState().setTickets([ticket])
    useUi.getState().setRunning([])
    useUi.getState().select(ticket.id)
    resetJiraStatus()
    resetSide()
    const folder = { is: 'gone', seal: 'a'.repeat(64), way: 'branch', folder: '/w', branch: 'b', commit: { id: 'abc', at: 1, title: 'c' }, staged: 0 } as never
    await pageFor(<p>The app</p>)
    await act(async () => void render(what === 'restore' ? <StartProblemView ticket={ticket} problem={{ message: 'gone', folder }} /> : <><TicketActions ticket={ticket} className="" /><JiraStatus ticket={ticket} /></>))
    if (what === 'start') await press(button('Start'))
    if (what === 'move') {
      button(/^Jira status/).focus()
      await press(button(/^Jira status/))
    }
    later(600)
  }

  it.each(WAYS)('%s works at once as the first press: in the app that is in front, that his click or ⌘Tab has brought there, or a banner or a way to it', async (what, ticket, how) => {
    const inFront = (): void => undefined
    // A click on the window and ⌘Tab: main has no part in it, and the page hears that it has the focus.
    const byHim = (): void => act(() => {
      window.dispatchEvent(new Event('blur'))
      window.dispatchEvent(new Event('focus'))
    })
    // Main has the page let go of its terminal, and says that he has pressed for it.
    const byBanner = (): void => (byHim(), rest(false))
    for (const comes of [inFront, byHim, byBanner]) {
      await show(what, await ticket())
      comes()
      await how()
      expect(calls[what], comes.name).toHaveBeenCalledTimes(1)
      cleanup()
    }
  })

  it.each(WAYS)('%s waits for a second in a window that has come to the front by itself, as another one closed', async (what, ticket, how) => {
    await show(what, await ticket())
    rest(true)
    // An open menu is gone by then.
    if (what === 'move') expect(screen.queryByRole('menu')).toBeNull()
    else await how()
    later(999)
    if (what !== 'move') await how()
    expect(calls[what]).not.toHaveBeenCalled()
    later(1)
    if (what === 'move') {
      button(/^Jira status/).focus()
      await press(button(/^Jira status/))
    }
    later(600)
    await how()
    expect(calls[what]).toHaveBeenCalledTimes(1)
  })

  it.each([
    [
      'a question of a button in a chat about the change',
      FIRST_QUESTIONS[0]!.words,
      (called: () => void) => ({ side: { ask: async () => (called(), { ok: false, reason: 'x' }), read: async (ticketId: string) => ({ ticketId, turns: [], toRead: { tokens: 5000, isCold: false } }) } }),
      () => <SideHost />
    ],
    ['which issue a ticket is', 'It is ABC-9', (called: () => void) => ({ newTicket: { takeIssue: async () => (called(), { ok: false, reason: 'x' }) } }), () => <MadeLines ticket={{ ...jiraTicket, source: 'manual', jiraNew: { site: 'demo.atlassian.net', key: 'ABC', title: 't', at: 1, maybe: ['ABC-9'] } as never }} />],
    ['that a review is not there', 'It is not there', (called: () => void) => ({ diff: { settle: async () => (called(), { ok: false, reason: 'x' }) } }), () => <ReviewNote ticketId="j" mark={{ on: 'https://github.com/demo/shop/pull/12', at: 1, event: 'comment', isOpen: true } as never} name="demo/shop #12" />]
  ] as Array<[string, string, (called: () => void) => Record<string, object>, () => JSX.Element]>)('%s waits for a second then too, and not after his own press', async (_what, name, over, page) => {
    await show('markDone', jiraTicket)
    cleanup()
    const called = vi.fn()
    const base = getApi()
    const parts = over(called)
    setApi({ ...base, ...Object.fromEntries(Object.entries(parts).map(([key, part]) => [key, { ...base[key as keyof TdApi], ...part }])) } as TdApi)
    await act(async () => void render(page()))
    later(600)
    rest(true)
    await press(button(name))
    later(999)
    await press(button(name))
    expect(called).not.toHaveBeenCalled()
    later(1)
    rest(false)
    await press(button(name))
    expect(called).toHaveBeenCalledTimes(1)
  })

  it('that an answer is not in Slack waits too, on the page alone: the app takes such a mark off by itself as well', async () => {
    await show('markDone', jiraTicket)
    cleanup()
    const ts = '1766700010.000100'
    const place = { channelId: 'C0EXAMPLE1', threadTs: ts }
    const forget = vi.fn(async () => undefined)
    const base = getApi()
    setApi({ ...base, slackReply: { ...base.slackReply, forget, way: async () => ({ ok: true, how: 'send' }) } })
    const ticket: Ticket = { id: 't', source: 'slack', key: 'T-1', title: 't', createdAt: 1, updatedAt: 1, done: false, slack: { channel: 'support', author: 'Robin', channelId: 'C0EXAMPLE1', permalink: `https://example.slack.com/archives/C0EXAMPLE1/p1766700010000100?thread_ts=${ts}&cid=C0EXAMPLE1`, threadTs: ts, readAt: 1, messages: [{ ts, author: 'Robin', text: 'Hello' }] }, replies: [{ ...place, at: 1, after: ts, how: 'send', text: 'On it', isOpen: true }] }
    act(() => useUi.getState().setTickets([ticket]))
    setLooked(`C0EXAMPLE1/${ts}`)
    const [thread] = slackThreads(ticket)
    await act(async () => void render(<SlackReply thread={thread!} at={replyAt(thread!)!} />))
    rest(true)
    await press(button('It is not there'))
    expect(forget).not.toHaveBeenCalled()
    later(1000)
    await press(button('It is not there'))
    expect(forget).toHaveBeenCalledTimes(1)
  })

  it('a press on an entry of the menu that comes before the menu is gone changes nothing', async () => {
    await show('move', jiraTicket)
    const entry = screen.getByRole('menuitem', { name: /Done/ })
    await act(async () => {
      noteArrival(true)
      fireEvent.click(entry, { detail: 0 })
    })
    expect(calls.move).not.toHaveBeenCalled()
  })

  it('to stop Claude Code and mark done waits too, and its question stays', async () => {
    await show('markDone', jiraTicket)
    act(() => useUi.getState().setRunning(['j']))
    await press(button('Mark done'))
    rest(true)
    await press(button('Stop and mark done'))
    expect([calls.markDone.mock.calls.length, screen.queryByRole('dialog') !== null]).toEqual([0, true])
    later(1000)
    await press(button('Stop and mark done'))
    expect(calls.markDone).toHaveBeenCalledTimes(1)
  })

  it('a timer that sleeps with a hidden page holds nothing back once he is there', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    noteArrival(true)
    expect([hasJustCome(), cameByItself()]).toEqual([true, true])
    vi.setSystemTime(Date.now() + 6000)
    expect([hasJustCome(), cameByItself()]).toEqual([false, false])
    vi.useFakeTimers()
    noteArrival()
  })
})

describe('the first second in front', () => {
  it('approves and sends back no plan, and Approve says so by being off', async () => {
    const [approve, sendBack] = [vi.fn(async () => ({ ok: true }) as const), vi.fn(async () => ({ ok: true }) as const)]
    set((base) => ({ plans: { ...base.plans, approve, sendBack } }))
    const plan: TicketPlan = { ticketId: 't', id: 'p', version: 1, at: 1, text: '1. One\n2. Two', state: 'open', comments: [] }
    const { rerender } = render(<PlanCard plan={plan} />)
    later(1000)
    const ask = (): HTMLButtonElement => screen.getByRole('button', { name: /ask before each edit/ })
    expect(ask().disabled).toBe(false)
    arrive()
    expect(ask().disabled).toBe(true)
    await click(/ask before each edit/)
    later(999)
    await click(/ask before each edit/)
    expect(approve).not.toHaveBeenCalled()
    later(1)
    await click(/ask before each edit/)
    expect(approve).toHaveBeenCalledTimes(1)
    rerender(<PlanCard plan={{ ...plan, comments: [{ id: 'c', planId: 'p', version: 1, step: 1, title: 'One', text: 'No', at: 1 }] }} />)
    arrive()
    await click('Send 1 comment')
    expect(sendBack).not.toHaveBeenCalled()
    later(1000)
    await click('Send 1 comment')
    expect(sendBack).toHaveBeenCalledTimes(1)
  })

  it('sends no answer to Slack, by the button or the keys', async () => {
    const sendReply = vi.fn(async () => ({ ok: false, reason: 'no' }) as const)
    set((base) => ({ slackReply: { ...base.slackReply, sendReply, way: async () => ({ ok: true, how: 'send' }) } }))
    const ts = '1766700010.000100'
    const ticket: Ticket = { id: 't', source: 'slack', key: 'T-1', title: 't', createdAt: 1, updatedAt: 1, done: false, slack: { channel: 'support', author: 'Robin', channelId: 'C0EXAMPLE1', permalink: `https://example.slack.com/archives/C0EXAMPLE1/p1766700010000100?thread_ts=${ts}&cid=C0EXAMPLE1`, threadTs: ts, readAt: 1, messages: [{ ts, author: 'Robin', text: 'Hello' }] } }
    useUi.getState().setTickets([ticket])
    const [thread] = slackThreads(ticket)
    const at = replyAt(thread!)!
    keepReply(`C0EXAMPLE1/${ts}`, { text: 'On it', place: at.place, since: ts })
    await act(async () => void render(<SlackReply thread={thread!} at={at} />))
    await act(askWay)
    later(1000)
    arrive()
    later(600)
    await click(/^Send/)
    await act(async () => void fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Enter', metaKey: true, ctrlKey: true }))
    expect(sendReply).not.toHaveBeenCalled()
    later(400)
    await click(/^Send/)
    expect(sendReply).toHaveBeenCalledTimes(1)
  })

  it('allows no call', async () => {
    const allowOnce = vi.fn(async () => ({ ok: true }) as const)
    set((base) => ({ questions: { ...base.questions, allowOnce } }))
    const ticket: Ticket = { id: 't', source: 'manual', key: 'T-1', title: 't', sessionId: 's', createdAt: 1, updatedAt: 1, done: false }
    const waiting = { ticket, q: { id: 'q', asker: 'main', tool: 'Bash', input: { command: 'ls' }, since: 1 }, held: { id: 'h', question: 'q', json: '{"command":"ls"}' } } as unknown as Parameters<typeof QuestionCard>[0]['waiting']
    render(<QuestionCard waiting={waiting} now={1} arrangement="a" />)
    later(1000)
    arrive()
    later(900)
    await click('Allow once')
    expect(allowOnce).not.toHaveBeenCalled()
    later(100)
    await click('Allow once')
    expect(allowOnce).toHaveBeenCalledTimes(1)
  })

  it('begins before main hears that nobody is in a terminal, as from then on it takes presses from this window again', async () => {
    let rest = (): void => undefined
    const seen: boolean[] = []
    set((base) => ({ popouts: { ...base.popouts, self: async () => ({ is: 'app' }), onRest: (cb) => ((rest = () => cb(1, false)), () => undefined), rested: () => void seen.push(hasJustCome()) } }))
    await pageFor(<p>The app</p>)
    expect(hasJustCome()).toBe(false)
    act(() => rest())
    expect(seen).toEqual([true])
  })
})
