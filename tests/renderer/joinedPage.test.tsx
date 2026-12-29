// The page of a lead: the threads of all that are joined to it, each of its own ticket.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import { defaultSettings } from '@shared/settings'
import type { SlackRef, Ticket } from '@shared/ticket'
import { getApi, setApi } from '../../src/renderer/src/api'
import { SETTLES_MS as LINE_SETTLES_MS } from '../../src/renderer/src/meetings/useStrip'
import { Dashboard } from '../../src/renderer/src/dashboard/Dashboard'
import { fieldsOf, resetReplies, useReplies } from '../../src/renderer/src/dashboard/replyStore'
import { SETTLES_MS } from '../../src/renderer/src/dashboard/SlackReply'
import { GLOW_MS, noticeStore, receive } from '../../src/renderer/src/notices/noticeStore'
import { useUi } from '../../src/renderer/src/store'
import { resetDoneFolders, useDoneFolders } from '../../src/renderer/src/worktrees/doneFolders'
import { asks, directTicket, mine, MINUTE, SENT, slackLink, slackTicket, tsAt } from '../shared/slackTickets'
import { fakeMemory } from './memoryFake'
import { fakeSide } from './sideFake'

const LEAD: Ticket = { id: 'SHOP-1', source: 'jira', key: 'SHOP-1', title: 'Refunds fail', createdAt: 1, updatedAt: 1, done: false }
const payments = slackTicket([asks('Ann Poe', 'can you look?')], { readAt: SENT }, { id: 'slack-2', key: 'SLACK-2', url: slackLink(SENT), joinedTo: 'SHOP-1', createdAt: 2 })
const linked: SlackRef = { ...slackTicket([asks('Cleo Fox', 'and the invoices?')], { channel: '#invoices', channelId: 'C0INVOICE1', permalink: slackLink(SENT, 'C0INVOICE1') }).slack! }
const direct = directTicket([asks('Bob Loe', 'any news?', SENT + MINUTE)], { channel: 'Bob Loe' }, { id: 'dm-3', key: 'SLACK-3', joinedTo: 'SHOP-1', createdAt: 3, linked: [linked] })

const setTodo = vi.fn()
const sendReply = vi.fn()
const splitThread = vi.fn()
const openLink = vi.fn()
const separate = vi.fn()
const tell = vi.fn()
const undo = vi.fn()
const moves = vi.fn()

const show = (...tickets: Ticket[]): void => {
  useUi.getState().setTickets(tickets)
  useUi.setState({ selectedId: 'SHOP-1' })
  render(<Dashboard />)
}
const area = (): HTMLElement => screen.getByRole('region', { name: 'Slack conversation' })
const part = (name: string): HTMLElement => within(area()).getByRole('region', { name })
const button = (name: string | RegExp, inside: HTMLElement): HTMLElement => within(inside).getByRole('button', { name })
const settle = (): Promise<void> => act(async () => undefined)

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  for (const [fn, answer] of [[setTodo, payments], [sendReply, { ok: true, how: 'send' }], [splitThread, payments], [openLink, undefined], [separate, payments], [tell, { ok: true }], [undo, LEAD], [moves, { ok: true, moves: [], current: '' }]] as const) fn.mockReset().mockResolvedValue(answer)
  setApi({
    memory: fakeMemory(),
    tickets: { setTodo, splitThread },
    slackReply: { way: async () => ({ ok: true, how: 'send' }), sendReply, forget: async () => undefined },
    joined: { separate, tell },
    doneFolder: { undo },
    settings: { read: async () => defaultSettings, repoProblems: async () => ({}) },
    plans: { whyNotAsk: async () => null },
    jira: { route: async () => ({ ok: true, via: 'api' }), moves },
    side: fakeSide(),
    summary: { read: async () => null, requestRefresh: async () => undefined },
    terminal: { prefillPending: async () => false },
    system: { openLink, onNotice: () => () => undefined }
  } as unknown as TdApi)
  localStorage.clear()
  resetReplies()
  resetDoneFolders()
  useUi.setState(useUi.getInitialState(), true)
  noticeStore.setState(noticeStore.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the header of a lead', () => {
  const head = (): HTMLElement => screen.getByRole('region', { name: 'Joined to SHOP-1' })
  const manual: Ticket = { id: 'td-9', source: 'manual', key: 'TD-9', title: 'Look at the export', description: 'My own words', createdAt: 9, updatedAt: 9, done: false, joinedTo: 'SHOP-1' }
  const other: Ticket = { ...LEAD, id: 'SHOP-7', key: 'SHOP-7', title: 'Invoices', url: 'https://x.atlassian.net/browse/SHOP-7', sourceStatus: 'In Progress', description: 'From Jira', createdAt: 7, joinedTo: 'SHOP-1' }

  it('names the others, each with where it is from, its key, and the way there', async () => {
    show(LEAD, payments, other, manual)
    const items = within(head()).getAllByRole('listitem')
    expect(items.map((x) => [within(x).getAllByRole('img')[0]!.getAttribute('aria-label'), x.querySelector('.other-key')!.textContent])).toEqual([['Slack', 'SLACK-2'], ['Jira', 'SHOP-7'], ['Your own', 'TD-9']])
    expect(items.map((x) => x.querySelector('.other-text')!.textContent)).toEqual(['Ann Poe in #payments', 'Invoices', 'Look at the export'])
    fireEvent.click(button('Open SLACK-2 in Slack', items[0]!))
    fireEvent.click(button('Open SHOP-7 in Jira', items[1]!))
    await settle()
    expect(openLink.mock.calls).toEqual([[payments.slack!.permalink], [other.url]])
    // One of the user's own came from nowhere else.
    expect(within(items[2]!).getAllByRole('button').map((b) => b.textContent)).toEqual(['Separate'])
  })

  it('has "Separate" at each, and says why when that does not work', async () => {
    show(LEAD, payments, manual)
    separate.mockResolvedValue({ refused: 'SLACK-2 is joined to no other ticket.' })
    fireEvent.click(button('Separate SLACK-2', head()))
    await settle()
    expect(within(head()).getByRole('alert').textContent).toBe('SLACK-2 is joined to no other ticket.')
    const back = { ...payments }
    delete back.joinedTo
    separate.mockResolvedValue(back)
    fireEvent.click(button('Separate SLACK-2', head()))
    await settle()
    expect(Object.keys(useUi.getState().tickets).sort()).toEqual(['SHOP-1', 'slack-2'])
    expect(within(head()).getAllByRole('listitem')).toHaveLength(1)
  })

  it('two of Jira have each their own status, and a change goes to the one that was picked', async () => {
    show({ ...LEAD, sourceStatus: 'To Do' }, other)
    await settle()
    expect(screen.getAllByRole('button', { name: /^Jira status:/ }).map((b) => b.getAttribute('aria-label')!.split('.')[0])).toEqual(['Jira status: To Do', 'Jira status: In Progress'])
    fireEvent.click(within(head()).getByRole('button', { name: /^Jira status: In Progress/ }))
    await settle()
    expect(moves).toHaveBeenCalledWith('SHOP-7')
  })

  it('has what a joined ticket says of itself, folded, and whose words that are', () => {
    show(LEAD, other, manual)
    expect([...head().querySelectorAll('summary')].map((x) => x.textContent)).toEqual(['SHOP-7: Jira description (written by others)', 'TD-9: Description'])
    expect(head().textContent).toContain('My own words')
  })

  it('the Start window says whose texts go along', () => {
    act(() => useUi.setState({ settings: defaultSettings }))
    show(LEAD, payments, manual)
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(within(screen.getByRole('dialog', { name: 'Start SHOP-1' })).getByText('Claude gets the texts of SLACK-2 and TD-9 too, which are joined to it.')).toBeTruthy()
  })

  it('there is none for a ticket by itself, but the way to join it', () => {
    show(LEAD, slackTicket([asks('Ann Poe', 'x')], {}, { id: 'slack-8', key: 'SLACK-8' }))
    expect(screen.queryByRole('region', { name: /^Joined to/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Join SHOP-1 with another ticket' }))
    expect(within(screen.getByRole('dialog', { name: 'Join with …' })).getAllByRole('option')).toHaveLength(1)
  })
})

describe('a ticket that is kept side by side with this one', () => {
  const S = '11111111-1111-4111-8111-111111111111'
  const lead: Ticket = { ...LEAD, sessionId: S, besides: ['slack-9'] }
  const other: Ticket = { ...payments, id: 'slack-9', key: 'SLACK-9', joinedTo: undefined, sessionId: '22222222-2222-4222-8222-222222222222', besides: ['SHOP-1'] }
  const line = (): HTMLElement | null => document.querySelector('.beside-slack-9-line')
  const besides = vi.fn()
  const tellBeside = vi.fn()
  const notBeside = vi.fn()
  /** A line that has just changed takes no press. */
  const rests = (): Promise<void> => act(() => new Promise<void>((r) => setTimeout(r, LINE_SETTLES_MS + 20)))
  beforeEach(() => {
    besides.mockReset().mockResolvedValue([{ ticketId: 'slack-9', news: ['all'] }])
    tellBeside.mockReset().mockResolvedValue({ ok: false, reason: 'Claude Code waits for an answer in the terminal.' })
    notBeside.mockReset().mockResolvedValue({ ok: true })
    setApi({ ...getApi(), joined: { separate, tell, besides, tellBeside, notBeside } } as unknown as TdApi)
  })

  it('is one line with its state and the way there, and what is new in it goes to Claude by a press alone', async () => {
    show(lead, other)
    act(() => useUi.getState().setRunning(['SHOP-1', 'slack-9']))
    await settle()
    expect(within(line()!).getByRole('status').textContent).toBe('SLACK-9 goes on beside this ticket: Not started. Claude here does not know what it has done.')
    expect(tellBeside).not.toHaveBeenCalled()
    await rests()
    fireEvent.click(button('Tell Claude of SLACK-9', line()!))
    await settle()
    expect(tellBeside.mock.calls).toEqual([['SHOP-1', 'slack-9']])
    expect(line()!.textContent).toContain('Claude Code waits for an answer in the terminal.')
    // Main has noted it, and tells the window of the ticket: nothing is new any more.
    besides.mockResolvedValue([{ ticketId: 'slack-9', news: [] }])
    act(() => useUi.getState().upsertTicket({ ...lead, toldBesides: { 'slack-9': { sessionId: S, at: 5 } } }))
    await settle()
    expect(within(line()!).getByRole('status').textContent).toBe('SLACK-9 goes on beside this ticket: Not started.')
    expect(within(line()!).queryByRole('button', { name: /^Tell Claude/ })).toBeNull()
    // The other one has a new commit: main is asked again, and not for anything that says nothing new.
    const asked = besides.mock.calls.length
    act(() => useUi.getState().upsertTicket({ ...other, updatedAt: 99 }))
    await settle()
    expect(besides).toHaveBeenCalledTimes(asked)
    besides.mockResolvedValue([{ ticketId: 'slack-9', news: ['commits', 'page'] }])
    act(() => useUi.getState().upsertTicket({ ...other, lastSeen: { commit: 'c'.repeat(40) } }))
    await settle()
    expect(line()!.textContent).toContain('It has new commits and its page has changed.')
    await rests()
    fireEvent.click(button('Show SLACK-9', line()!))
    expect(useUi.getState().selectedId).toBe('slack-9')
  })

  it('"No longer together" takes the line away on both pages, and in one row it says nothing', async () => {
    show(lead, other)
    await settle()
    await rests()
    fireEvent.click(button('No longer together with SLACK-9', line()!))
    await settle()
    expect(notBeside.mock.calls).toEqual([['SHOP-1', 'slack-9']])
    act(() => useUi.getState().upsertTicket({ ...lead, besides: undefined }))
    // As long as one of the two files says it, both are together.
    expect(line()).not.toBeNull()
    act(() => useUi.getState().upsertTicket({ ...other, joinedTo: 'SHOP-1' }))
    expect(line()).toBeNull()
  })
})

describe('whether Claude knows', () => {
  const S = '11111111-1111-4111-8111-111111111111'
  const started: Ticket = { ...LEAD, sessionId: S }
  const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, sessionId: S, text: 'x', fromHelper: false })
  const line = (): HTMLElement | null => document.querySelector('.joined-line')
  const run = (...ids: string[]): void => act(() => useUi.getState().setRunning(ids))

  it('says that it does not, with "Tell Claude", until it was typed; what is then to be done; and nothing once that is sent', async () => {
    show(started, payments, direct)
    act(() => useUi.getState().setEvents('SHOP-1', [prompt(5)]))
    run('SHOP-1')
    expect(within(line()!).getByRole('status').textContent).toBe('Claude does not know yet that SLACK-2 and SLACK-3 belong to this ticket.')
    fireEvent.click(button('Tell Claude', line()!))
    await settle()
    expect(tell.mock.calls).toEqual([['SHOP-1']])
    // Main notes it with each, and tells the window.
    for (const t of [payments, direct]) act(() => useUi.getState().upsertTicket({ ...t, toldIn: { sessionId: S, at: 10 } }))
    expect(within(line()!).getByRole('status').textContent).toBe("SLACK-2 and SLACK-3 stand in Claude's prompt, not sent. Press Enter there to send them.")
    expect(within(line()!).queryByRole('button', { name: 'Tell Claude' })).toBeNull()
    act(() => useUi.getState().appendEvent('SHOP-1', prompt(20)))
    expect(line()).toBeNull()
  })

  it('why it could not be typed stands there, and it can be tried again', async () => {
    show(started, payments)
    run('SHOP-1')
    tell.mockResolvedValue({ ok: false, reason: 'Claude Code waits for an answer in the terminal. Give it first, then press “Tell Claude”.' })
    fireEvent.click(button('Tell Claude', line()!))
    await settle()
    expect(within(line()!).getByRole('alert').textContent).toContain('waits for an answer')
    expect((button('Tell Claude', line()!) as HTMLButtonElement).disabled).toBe(false)
  })

  it('without a running session the way there is Resume', () => {
    show(started, payments)
    run()
    expect(within(line()!).getByRole('status').textContent).toBe('Claude does not know yet that SLACK-2 belongs to this ticket. Press Resume first.')
    expect((button('Tell Claude', line()!) as HTMLButtonElement).disabled).toBe(true)
  })

  it('of one that is not started, and of a done one, nothing is said: its Start gives the texts of all', () => {
    show(LEAD, payments)
    expect(line()).toBeNull()
    act(() => useUi.getState().upsertTicket({ ...started, done: true, updatedAt: 2 }))
    act(() => useUi.getState().upsertTicket({ ...payments, done: true }))
    expect(line()).toBeNull()
  })

  it('the first message has them, so nothing is said of a draft while that waits', () => {
    show(started, { ...payments, toldIn: { sessionId: S, at: 10 } })
    run('SHOP-1')
    expect(line()).toBeNull()
    // Never sent, and the process is gone.
    run()
    expect(within(line()!).getByRole('status').textContent).toContain('does not know yet')
  })

  it('after /clear, which is another conversation, it does not know any more', () => {
    show({ ...started, sessionId: '22222222-2222-4222-8222-222222222222' }, { ...payments, toldIn: { sessionId: S, at: 10 } })
    act(() => useUi.getState().setEvents('SHOP-1', [prompt(20)]))
    run('SHOP-1')
    expect(within(line()!).getByRole('status').textContent).toContain('does not know yet')
  })

  it('"Separate" asks where Claude has read of it, as it goes on knowing that', async () => {
    show(started, { ...payments, toldIn: { sessionId: S, at: 10 } })
    act(() => useUi.getState().setEvents('SHOP-1', [prompt(20)]))
    run('SHOP-1')
    fireEvent.click(screen.getByRole('button', { name: 'Separate SLACK-2' }))
    const dialog = screen.getByRole('dialog', { name: 'Separate SLACK-2?' })
    expect(dialog.textContent).toContain('Claude in SHOP-1 still knows what it was told of it.')
    expect(separate).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Separate' }))
    await settle()
    expect(separate).toHaveBeenCalledWith('slack-2')
  })
})

describe('the folder of a done one of them', () => {
  const line = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-line="done-folder-of-${id}"]`)!

  it('has its line on the page of the lead, by its key, and "Undo" there takes back the press', async () => {
    show({ ...LEAD, done: true }, { ...payments, done: true })
    act(() => useDoneFolders.setState({ 'slack-2': { is: 'waits' } }))
    expect(within(line('slack-2')).getByRole('status').textContent).toContain('SLACK-2')
    fireEvent.click(button('Undo', line('slack-2')))
    await settle()
    expect(undo).toHaveBeenCalledWith('slack-2')
  })

  it('has one for each that has something to say, and what went wrong at one stands there alone', async () => {
    undo.mockRejectedValue(new Error('SLACK-2 is still done.'))
    // The one that goes in seconds first, then the question, then what only says something.
    show({ ...LEAD, done: true }, { ...payments, done: true }, { ...direct, done: true })
    act(() => useDoneFolders.setState({ 'SHOP-1': { is: 'gone' }, 'slack-2': { is: 'waits' }, 'dm-3': { is: 'asks', runs: 'drop-db' } }))
    expect([...document.querySelectorAll('.done-folder-line, [data-line^="done-folder-of-"]')].map((x) => x.querySelector('[role="status"]')!.textContent)).toEqual([expect.stringContaining('SLACK-2'), expect.stringMatching(/SLACK-3.*drop-db/), expect.stringMatching(/^Done\./)])
    fireEvent.click(button('Undo', line('slack-2')))
    await settle()
    expect([line('slack-2').textContent!.includes('is still done'), line('dm-3').textContent!.includes('is still done')]).toEqual([true, false])
  })
})

describe('the file of the lead was deleted while the app runs', () => {
  it.each([['Mark done', /^Mark done/], ['To do', /To do$/]])('"%s" says so, and those that were joined to it have their own rows at once', async (_name, button) => {
    const gone = vi.fn().mockRejectedValue(new Error("Error invoking remote method 'x': Error: Unknown ticket: SHOP-1"))
    Object.assign(getApi().tickets, { markDone: gone, setTodo: gone })
    show(LEAD, payments, direct)
    fireEvent.click(screen.getAllByRole('button', { name: button })[0]!)
    await settle()
    expect([gone.mock.calls.length, Object.keys(useUi.getState().tickets).sort()]).toEqual([1, ['dm-3', 'slack-2']])
    expect(noticeStore.getState().said.map((x) => x.text)).toEqual(['SHOP-1 is not there any more: its file is gone.'])
  })

  it('any other failure takes no row away', async () => {
    Object.assign(getApi().tickets, { markDone: vi.fn().mockRejectedValue(new Error('Unknown ticket: SHOP-11')) })
    show(LEAD, payments)
    fireEvent.click(screen.getByRole('button', { name: 'Mark done' }))
    await settle()
    expect(Object.keys(useUi.getState().tickets)).toEqual(['SHOP-1'])
  })
})

describe('"Mark done here too", after its issue went to Done', () => {
  async function finish(...tickets: Ticket[]): Promise<string[]> {
    const lead = { ...LEAD, url: 'https://x.atlassian.net/browse/SHOP-1', sourceStatus: 'In Progress' }
    moves.mockResolvedValue({ ok: true, via: 'api', current: 'In Progress', moves: [{ id: '31', name: 'Finish', to: 'Done', category: 'done', needsFields: false }] })
    Object.assign(getApi().jira, { move: async () => ({ ok: true, ticket: { ...lead, sourceStatus: 'Done' } }) })
    show(lead, ...tickets)
    await settle()
    const chip = screen.getByRole('button', { name: /^Jira status: In Progress/ })
    chip.focus()
    await act(async () => void fireEvent.click(chip))
    await act(async () => void (await new Promise((r) => setTimeout(r, 600))))
    fireEvent.click(screen.getByRole('menuitem', { name: /Done/ }))
    await settle()
    return screen.queryAllByRole('button', { name: /^Mark done here too/ }).map((b) => b.textContent!)
  }

  it('names the others of the row and what is open there, as the press is for all of them', async () => {
    const answered = slackTicket([asks('Ann Poe', 'x'), mine('y', SENT + MINUTE)], { channelId: 'C0CHAN04', permalink: slackLink(SENT, 'C0CHAN04'), readAt: SENT }, { id: 'slack-4', key: 'SLACK-4', joinedTo: 'SHOP-1', createdAt: 4 })
    expect(await finish(payments, direct, answered)).toEqual(['Mark done here too, with SLACK-2 (1 open question), SLACK-3 (2 open questions) and SLACK-4'])
  })

  it('says no more than before when nothing else of the row is open', async () => {
    expect(await finish({ ...payments, done: true })).toEqual(['Mark done here too'])
  })
})

describe('a note of a joined ticket of one\'s own that may have gone out', () => {
  const own: Ticket = { id: 'td-9', source: 'manual', key: 'TD-9', title: 'Look at the export', createdAt: 9, updatedAt: 9, done: false, joinedTo: 'SHOP-1', note: { at: 5, how: 'send', text: 'x', isOpen: true } }

  it('is said on the page of the lead, by its key, and put away for that ticket', async () => {
    const noteRead = vi.fn(async () => ({ ...own, note: { ...own.note!, isRead: true as const } }))
    Object.assign(getApi(), { newTicket: { noteRead } })
    show(LEAD, payments, own)
    const line = document.querySelector<HTMLElement>('.other-note-line')!
    expect(line.textContent).toContain('TD-9: Your note may be in Slack already')
    fireEvent.click(button(/away/i, line))
    await settle()
    expect([noteRead.mock.calls, document.querySelector('.other-note-line')]).toEqual([[['td-9']], null])
  })
})

describe('the conversation of a lead', () => {
  it('has the threads of all, each with who and where, also when there is only one', () => {
    show(LEAD, payments)
    expect(within(area()).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Ann Poe in #payments'])
    act(() => useUi.getState().upsertTicket(direct))
    expect(within(area()).getAllByRole('heading').map((h) => h.textContent)).toEqual(['Direct message from Bob Loe', 'Cleo Fox in #invoices', 'Ann Poe in #payments'])
  })

  it('leads from each to where it came from', async () => {
    show(LEAD, payments, direct)
    fireEvent.click(button('Open in Slack', part('Ann Poe in #payments')))
    await settle()
    expect(openLink).toHaveBeenCalledWith(payments.slack!.permalink)
  })

  it('only a thread that is attached to one of them can have a ticket of its own, and leaves that one', async () => {
    show(LEAD, payments, direct)
    expect(within(part('Ann Poe in #payments')).queryByRole('button', { name: 'Show as its own ticket' })).toBeNull()
    fireEvent.click(button('Show as its own ticket', part('Cleo Fox in #invoices')))
    await settle()
    expect(splitThread).toHaveBeenCalledWith('dm-3', 'C0INVOICE1', tsAt(SENT))
  })

  it('an answer and a tag go to the ticket that has the message', async () => {
    vi.useFakeTimers()
    show(LEAD, payments, direct)
    await settle()
    const its = part('Ann Poe in #payments')
    fireEvent.click(button('Add to To do', its))
    expect(setTodo).toHaveBeenCalledWith('slack-2', true, tsAt(SENT))
    fireEvent.click(button('Reply', its))
    await settle()
    fireEvent.change(within(its).getByRole('textbox'), { target: { value: 'On it' } })
    act(() => vi.advanceTimersByTime(SETTLES_MS + 1))
    fireEvent.click(button(/^Send/, its))
    await settle()
    expect(sendReply).toHaveBeenCalledWith('slack-2', { place: { channelId: 'C0123ABCD', threadTs: tsAt(SENT) }, text: 'On it', how: 'send' })
  })

  it('what was written for a direct message before it was joined stays in its field, and is no answer of a thread that is gone', async () => {
    const place = { channelId: 'D0123ABCD' }
    const kept = { 'D0123ABCD': { text: 'Soon', place, since: tsAt(SENT) } }
    useReplies.setState({ kept })
    const other = directTicket([asks('Bob Loe', 'and this?', SENT + 9 * MINUTE)], { channel: 'Bob Loe' }, { id: 'dm-9', key: 'SLACK-9', ownThread: tsAt(SENT + 9 * MINUTE) })
    show(LEAD, direct, other)
    const rows = Object.values(useUi.getState().tickets)
    expect(fieldsOf(place, rows).map((t) => t.id)).toEqual(['SHOP-1'])
    fireEvent.click(button('Reply (not sent yet)', part('Direct message from Bob Loe')))
    await settle()
    expect((within(part('Direct message from Bob Loe')).getByRole('textbox') as HTMLTextAreaElement).value).toBe('Soon')
  })

  it('the thread that a notice is about glows, also one of a joined ticket', () => {
    show(LEAD, { ...payments, slack: { ...payments.slack!, messages: [...payments.slack!.messages!, mine('done', SENT + MINUTE)] } }, direct)
    act(() => receive([{ ticketId: 'dm-3', kind: 'new', thread: { channelId: 'C0INVOICE1', threadTs: tsAt(SENT) } }], { visible: true, selectedId: 'SHOP-1', now: Date.now() }))
    expect(part('Cleo Fox in #invoices').dataset['news']).toBe('true')
    expect(GLOW_MS).toBeGreaterThan(0)
  })
})
