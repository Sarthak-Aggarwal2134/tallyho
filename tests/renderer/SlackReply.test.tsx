// The field under a Slack conversation: when something goes out and when not, what stands beside it, and that nothing typed is lost.
import { act, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { ReplyMark, ReplyPlace, ReplyRequest, ReplyResult, ReplyWay } from '@shared/slackReply'
import type { SlackMessage, SlackRef, Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { resetReplies, useReplies } from '../../src/renderer/src/dashboard/replyStore'
import { SlackArea } from '../../src/renderer/src/dashboard/SlackThread'
import { useUi } from '../../src/renderer/src/store'
import { keyDown, mouse } from './input'

const ts = (n: number): string => `17667000${String(n).padStart(2, '0')}.000100`
const link = (channel: string, at: number, thread?: number): string => `https://example.slack.com/archives/${channel}/p${ts(at).replace('.', '')}${thread === undefined ? '' : `?thread_ts=${ts(thread)}&cid=${channel}`}`
const by = (at: number, over: Partial<SlackMessage> = {}): SlackMessage => ({ ts: ts(at), author: 'Robin', text: `m${at}`, ...over })
const support: SlackRef = { channel: 'support', author: 'Robin', channelId: 'C0EXAMPLE1', permalink: link('C0EXAMPLE1', 12, 10), threadTs: ts(10), readAt: 1, messages: [by(10), by(12, { threadTs: ts(10), mentionsMe: true })] }
const exports_: SlackRef = { ...support, channel: 'exports', channelId: 'C0EXAMPLE2', permalink: link('C0EXAMPLE2', 12, 10) }
const robin: SlackRef = { ...support, channel: 'Robin', channelId: 'D0EXAMPLE1', permalink: link('D0EXAMPLE1', 12), threadTs: ts(12), messages: [by(12)] }
const ticket = (id: string, over: Partial<Ticket>): Ticket => ({ id, source: 'slack', key: id, title: 't', createdAt: 1, updatedAt: 1, done: false, ...over })
const chan = ticket('chan', { slack: support })
const dm = ticket('dm', { slack: robin })
const HERE: ReplyPlace = { channelId: 'C0EXAMPLE1', threadTs: ts(10) }

let way: ReplyWay
const sendReply = vi.fn<(id: string, r: ReplyRequest) => Promise<ReplyResult>>()
const forget = vi.fn<(place: ReplyPlace) => Promise<void>>()
const openLink = vi.fn<(url: string) => Promise<void>>()

function Shown({ id }: { id: string }) {
  const t = useUi((s) => s.tickets[id])
  return t ? <SlackArea key={id} ticket={t} /> : null
}
const field = (): HTMLTextAreaElement => screen.getByRole('textbox')
const button = (name: RegExp | string): HTMLButtonElement => screen.getByRole('button', { name })
const put = (): HTMLButtonElement => button(/^(Send|Put it|Sending|Putting)/)
const type = (text: string): void => void fireEvent.change(field(), { target: { value: text } })
const settle = (): Promise<void> => act(async () => undefined)
/** Longer than a press may be meant for what stood there before. */
const later = (): void => void vi.setSystemTime(Date.now() + 1000)
const show = async (id: string, ...tickets: Ticket[]): Promise<void> => {
  useUi.getState().setTickets(tickets)
  render(<Shown id={id} />)
  await settle()
  later()
}
const change = (t: Ticket): Promise<void> => act(async () => useUi.getState().upsertTicket(t))
const click = (el: HTMLElement): Promise<void> => act(async () => mouse(el))
const ctrlEnter = (over: object = {}): Promise<void> => act(async () => void fireEvent.keyDown(field(), { key: 'Enter', ctrlKey: true, ...over }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: 1766700100_000 })
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  localStorage.clear()
  resetReplies()
  useUi.setState(useUi.getInitialState(), true)
  way = { ok: true, how: 'send' }
  sendReply.mockReset().mockImplementation(async (id, r) => ({ ok: true, how: r.how, ticket: useUi.getState().tickets[id]! }))
  forget.mockReset().mockResolvedValue(undefined)
  openLink.mockReset().mockResolvedValue(undefined)
  setApi({ slackReply: { way: async () => way, sendReply, forget }, system: { openLink } } as unknown as TdApi)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('where it goes', () => {
  it('is said above the field: a thread in a channel, or direct messages and with whom', async () => {
    await show('chan', chan, dm)
    expect(screen.getByLabelText('Answer in the thread in #support, as you')).toBe(field())
    cleanup()
    await show('dm', chan, dm)
    expect(screen.getByLabelText('Answer in your direct messages with Robin, as you')).toBe(field())
  })

  it.each<[string, Partial<Ticket>]>([
    ['nobody knows how the thread began', { slack: { ...support, permalink: link('C0EXAMPLE1', 12), readAt: undefined } }],
    ['it is from Teams', { slack: { ...support, app: 'teams', channelId: '19:abc@thread.v2', permalink: 'https://teams.microsoft.com/l/message/19%3Aabc%40thread.v2/1766700012000?context=%7B%22contextType%22%3A%22chat%22%7D' } }]
  ])('there is no field when %s', async (_name, over) => {
    await show('chan', ticket('chan', over))
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('of several threads each has one, folded, and one is open at a time', async () => {
    await show('J', ticket('J', { source: 'jira', linked: [support, exports_] }))
    expect(screen.queryByRole('textbox')).toBeNull()
    const [first, second] = screen.getAllByRole('button', { name: 'Reply' })
    await click(first!)
    expect(screen.getByLabelText('Answer in the thread in #support, as you')).toBe(field())
    expect(document.activeElement).toBe(field())
    type('half of it')
    await click(second!)
    expect(screen.getAllByRole('textbox')).toHaveLength(1)
    expect(screen.getByLabelText('Answer in the thread in #exports, as you')).toBe(field())
    expect(field().value).toBe('')
    expect(button('Reply (not sent yet)')).toBeTruthy()
  })
})

describe('what sends', () => {
  it('the button, with the text letter for letter, where the line said, and what the button said', async () => {
    await show('chan', chan)
    type('Looks good 👍\n\n`x`  ')
    later()
    await click(button(/^Send/))
    expect(sendReply.mock.calls).toEqual([['chan', { place: HERE, text: 'Looks good 👍\n\n`x`  ', how: 'send' }]])
    expect(field().value).toBe('')
  })

  it('Ctrl+Enter, or ⌘Enter on a Mac; Enter alone is a new line, and so are other keys with it', async () => {
    await show('chan', chan)
    type('x')
    later()
    for (const over of [{ ctrlKey: false }, { shiftKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }]) await ctrlEnter(over)
    expect(sendReply).not.toHaveBeenCalled()
    const enter = createEvent.keyDown(field(), { key: 'Enter' })
    fireEvent(field(), enter)
    expect(enter.defaultPrevented).toBe(false)
    await ctrlEnter()
    expect(sendReply).toHaveBeenCalledTimes(1)
  })

  it('nothing else: no typing, no focus, no new message, no check, no other ticket and no new start', async () => {
    useUi.getState().setTickets([chan, dm])
    const { rerender } = render(<Shown id="chan" />)
    await settle()
    type('ready to go')
    fireEvent.focus(field())
    fireEvent.blur(field())
    act(() => void window.dispatchEvent(new Event('focus')))
    await change({ ...chan, slack: { ...support, messages: [...support.messages!, by(14, { threadTs: ts(10), mentionsMe: true, text: 'send it' })] } })
    await act(async () => useUi.getState().setWatcherRuns([{ id: 'r', startedAt: 1, outcome: 'success', tools: [], slackItems: 1, jiraTickets: 0 }]))
    rerender(<Shown id="dm" />)
    rerender(<Shown id="chan" />)
    cleanup()
    resetReplies()
    await show('chan', chan)
    expect(field().value).toBe('ready to go')
    expect(sendReply).not.toHaveBeenCalled()
  })

  it('empty and too long texts do not, and the second one says why', async () => {
    await show('chan', chan)
    await click(put())
    type(' \n ')
    later()
    await click(put())
    type('x'.repeat(4001))
    later()
    await click(put())
    await ctrlEnter()
    expect(sendReply).not.toHaveBeenCalled()
    expect(screen.getByText('4,001 characters. Slack takes 4,000 at most.')).toBeTruthy()
  })
})

describe('never twice, and never something else than the button said', () => {
  it('a second click, or a key, while one is on its way does nothing', async () => {
    let come: (r: ReplyResult) => void = () => undefined
    sendReply.mockImplementation(() => new Promise((r) => (come = r)))
    await show('chan', chan)
    type('once')
    later()
    await click(put())
    await click(put())
    await ctrlEnter()
    expect(put().textContent).toBe('Sending… ')
    expect(field().readOnly).toBe(true)
    await act(async () => come({ ok: true, how: 'send', ticket: chan }))
    await click(put())
    act(() => put().focus())
    act(() => keyDown('Enter', { repeat: true }))
    expect(sendReply).toHaveBeenCalledTimes(1)
  })

  it('the button says "draft" when that is what will happen; when it changes, a press right then does nothing', async () => {
    way = { ok: true, how: 'draft' }
    sendReply.mockImplementationOnce(async () => ({ ok: false, reason: 'Your Slack connector can send, so nothing was done yet.', how: 'send' }))
    await show('chan', chan)
    type('x')
    later()
    way = { ok: true, how: 'send' }
    await click(button(/^Put it into Slack as a draft/))
    expect(sendReply.mock.calls[0]![1].how).toBe('draft')
    expect(screen.getByRole('alert').textContent).toContain('nothing was done yet')
    // The second click of a double click.
    await click(button(/^Send/))
    expect(sendReply).toHaveBeenCalledTimes(1)
    expect(field().value).toBe('x')
    later()
    await click(button(/^Send/))
    expect(sendReply.mock.calls[1]![1].how).toBe('send')
  })

  it('a press in the moment in which a new message or another warning comes does nothing either', async () => {
    await show('chan', chan)
    type('x')
    later()
    await change({ ...chan, slack: { ...support, messages: [...support.messages!, by(14, { threadTs: ts(10) })] } })
    expect(screen.getByText('1 new message since you began to write.')).toBeTruthy()
    await click(put())
    expect(sendReply).not.toHaveBeenCalled()
    later()
    await click(put())
    expect(sendReply).toHaveBeenCalledTimes(1)
  })

  it('without a way it says why, and the text can be written', async () => {
    way = { ok: false, reason: 'Claude Code is not installed.' }
    await show('chan', chan)
    type('x')
    later()
    await click(put())
    expect(screen.getByText('Claude Code is not installed.')).toBeTruthy()
    expect(sendReply).not.toHaveBeenCalled()
  })
})

describe('what stands beside it', () => {
  it('words that call everybody, before he sends', async () => {
    await show('chan', chan)
    type('@here please look')
    expect(screen.getByText('@here calls everybody in #support.')).toBeTruthy()
  })

  it('in direct messages the place stays where he began, though the next message is in another thread', async () => {
    await show('dm', dm)
    type('for the conversation')
    await change({ ...dm, slack: { ...robin, messages: [by(10), by(12), by(14, { threadTs: ts(10) })] } })
    expect(screen.getByLabelText('Answer in the conversation itself with Robin, as you')).toBe(field())
    later()
    await click(put())
    expect(sendReply.mock.calls[0]![1].place).toEqual({ channelId: 'D0EXAMPLE1' })
    // The next one begins where the last message is.
    expect(screen.getByLabelText('Answer in the thread "m10" with Robin, as you')).toBe(field())
  })
})

describe('two threads in the same direct messages', () => {
  const A: ReplyPlace = { channelId: 'D0EXAMPLE1', threadTs: ts(10) }
  const B: ReplyPlace = { channelId: 'D0EXAMPLE1', threadTs: ts(20) }
  const withA: SlackMessage[] = [by(10, { text: 'Shall I rename the bucket?' }), by(11, { threadTs: ts(10), text: 'Is that fine?' })]
  const withB: SlackMessage[] = [...withA, by(20, { text: 'The old backups are still there' }), by(21, { threadTs: ts(20), text: 'shall I delete them?' })]
  const of = (messages: SlackMessage[]): Ticket => ({ ...dm, slack: { ...robin, messages } })
  const inA = 'Answer in the thread "Shall I rename the bucket?" with Robin, as you'
  const inB = 'Answer in the thread "The old backups are still there" with Robin, as you'
  const choice = (): HTMLSelectElement => screen.getByRole('combobox', { name: 'Where your answer goes' })
  const pick = (place: ReplyPlace): void => void fireEvent.change(choice(), { target: { value: place.threadTs === undefined ? place.channelId : `${place.channelId}/${place.threadTs}` } })
  const last = (): ReplyPlace => sendReply.mock.calls.at(-1)![1].place

  it('the line names the thread, and what he began stays with it: a question from another one is named beside the button', async () => {
    await show('dm', of(withA))
    expect(screen.getByLabelText(inA)).toBe(field())
    type('yes, delete it')
    await change(of(withB))
    expect(screen.getByLabelText(inA)).toBe(field())
    expect(screen.getByText('New in the thread "The old backups are still there": this answer does not go there.')).toBeTruthy()
    // It came in the moment of the press.
    await click(put())
    expect(sendReply).not.toHaveBeenCalled()
    later()
    await click(put())
    expect(last()).toEqual(A)
    expect(screen.getByLabelText(inB)).toBe(field())
  })

  it('he can choose the other thread, or the conversation itself; each has a text of its own', async () => {
    await show('dm', of(withB))
    expect(screen.getByLabelText(inB)).toBe(field())
    expect(within(choice()).getAllByRole('option').map((o) => o.textContent)).toEqual(['the conversation itself', 'the thread "The old backups are still there"', 'the thread "Shall I rename the bucket?"'])
    type('for the backups')
    pick(A)
    expect(screen.getByLabelText(inA)).toBe(field())
    expect(field().value).toBe('')
    expect(within(choice()).getByRole('option', { name: 'the thread "The old backups are still there" (not sent yet)' })).toBeTruthy()
    type('for the bucket')
    await click(put())
    expect(sendReply).not.toHaveBeenCalled()
    later()
    await click(put())
    expect([last(), sendReply.mock.calls[0]![1].text]).toEqual([A, 'for the bucket'])
    expect([screen.getByLabelText(inB), field().value]).toEqual([field(), 'for the backups'])
    pick({ channelId: 'D0EXAMPLE1' })
    type('for all of it')
    later()
    await click(put())
    expect([last(), sendReply.mock.calls[1]![1].text]).toEqual([{ channelId: 'D0EXAMPLE1' }, 'for all of it'])
  })

  it('an empty field that has the keyboard stays where it was, also when he has taken his text out again; once he has left it, it goes to the latest question', async () => {
    await show('dm', of(withA))
    act(() => field().focus())
    await change(of(withB))
    expect(screen.getByLabelText(inA)).toBe(field())
    type('no')
    type('')
    expect(screen.getByLabelText(inA)).toBe(field())
    expect(screen.getByText(/^New in the thread "The old backups/)).toBeTruthy()
    act(() => field().blur())
    expect(screen.getByLabelText(inB)).toBe(field())
    // What he has chosen himself stays.
    pick(A)
    act(() => field().focus())
    act(() => field().blur())
    expect(screen.getByLabelText(inA)).toBe(field())
  })

  it('after a new start each text is at its thread again, also one that an older version kept for the whole conversation', async () => {
    localStorage.setItem('td.replies', JSON.stringify({ D0EXAMPLE1: { text: 'for the bucket', since: ts(11), place: A } }))
    resetReplies()
    await show('dm', of(withB))
    expect([screen.getByLabelText(inA), field().value]).toEqual([field(), 'for the bucket'])
    pick(B)
    expect(field().value).toBe('')
  })

  it('while one is on its way he cannot choose, and one that may have gone through holds the whole conversation', async () => {
    let come: (r: ReplyResult) => void = () => undefined
    sendReply.mockImplementation(() => new Promise((r) => (come = r)))
    await show('dm', of(withB))
    pick(A)
    type('for the bucket')
    later()
    await click(put())
    expect(choice().disabled).toBe(true)
    const unsure: Ticket = { ...of(withB), replies: [{ ...A, at: 1766700100_000, after: ts(21), how: 'send', text: 'for the bucket', isOpen: true }] }
    // Main has saved the mark before it sends.
    await change(unsure)
    expect(screen.queryByText(/may have gone through/)).toBeNull()
    await act(async () => come({ ok: false, isUnsure: true, reason: 'x', ticket: unsure }))
    pick(B)
    type('for the backups')
    later()
    await click(put())
    expect(sendReply).toHaveBeenCalledTimes(1)
    await click(button('Open in Slack'))
    await click(button('It is there'))
    expect(forget).toHaveBeenCalledWith(A)
    // The text of the one that is there is done with, and no other.
    expect(field().value).toBe('for the backups')
    pick(A)
    expect(field().value).toBe('')
  })

  it('what was for a thread that is nowhere any more is shown, with a warning, and goes where the line says then; one that has a ticket of its own by now has it there', async () => {
    await show('dm', of(withB))
    pick(A)
    type('for the bucket')
    const rest = of(withB.slice(2))
    const own = ticket('own', { slack: { ...robin, messages: withA }, ownThread: ts(10) })
    await change(own)
    await change(rest)
    expect([screen.getByLabelText(inB), field().value]).toEqual([field(), ''])
    cleanup()
    useUi.setState(useUi.getInitialState(), true)
    await show('own', own, rest)
    expect([screen.getByLabelText(inA), field().value]).toEqual([field(), 'for the bucket'])
    cleanup()
    useUi.setState(useUi.getInitialState(), true)
    await show('dm', rest)
    expect(field().value).toBe('for the bucket')
    expect(screen.getByText('What you wrote was for a thread that is not here any more. Look where it goes now.')).toBeTruthy()
    await click(put())
    expect(last()).toEqual(B)
    expect(field().value).toBe('')
    expect(useReplies.getState().kept).toEqual({})
  })
})

describe('a text is never lost', () => {
  it.each([['of a ticket from Slack', chan], ['of a ticket from Jira', ticket('chan', { source: 'jira', linked: [support] })]])('a second thread that comes while he types leaves the field as it is, with the keyboard, and so does one that leaves (%s)', async (_name, t) => {
    await show('chan', t)
    const it = field()
    act(() => it.focus())
    type('for support')
    it.setSelectionRange(3, 5)
    const both = { ...t, linked: [...(t.linked ?? []), exports_] }
    for (const next of [both, t, both]) {
      await change(next)
      expect(field()).toBe(it)
      expect(document.activeElement).toBe(it)
      expect([it.value, it.selectionStart, it.selectionEnd]).toEqual(['for support', 3, 5])
      // It stands below both, so the line says which of them it is for: they can be in the same channel.
      expect(screen.getByLabelText(`Answer in the thread ${next === both ? '"m10" ' : ''}in #support, as you`)).toBe(it)
    }
    // It is the one open field, and can be folded; the other thread has its own.
    expect(screen.getAllByRole('button', { name: 'Fold the answer' })).toHaveLength(1)
    await click(button('Reply'))
    expect(screen.getByLabelText('Answer in the thread in #exports, as you')).toBe(field())
    await click(button('Reply (not sent yet)'))
    expect(field().value).toBe('for support')
    await click(button('Fold the answer'))
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  it('nor does it go when the other thread leaves while he types under one of the two', async () => {
    const both = ticket('J', { source: 'jira', linked: [support, exports_] })
    await show('J', both)
    await click(screen.getAllByRole('button', { name: 'Reply' })[1]!)
    const it = field()
    type('for exports')
    await change({ ...both, linked: [exports_] })
    expect(field()).toBe(it)
    expect(document.activeElement).toBe(it)
    await click(button('Fold the answer'))
    // Alone it is never folded.
    expect(field().value).toBe('for exports')
  })

  it('it is kept for each thread, over other tickets and a new start, also when another ticket has the thread by then', async () => {
    useUi.getState().setTickets([chan, dm])
    const { rerender } = render(<Shown id="chan" />)
    await settle()
    type('for support')
    rerender(<Shown id="dm" />)
    expect(field().value).toBe('')
    type('for Robin')
    rerender(<Shown id="chan" />)
    expect(field().value).toBe('for support')
    cleanup()
    useReplies.setState({ kept: {} })
    resetReplies()
    await show('J', ticket('J', { source: 'jira', linked: [support] }))
    expect(field().value).toBe('for support')
    type('')
    resetReplies()
    expect(Object.keys(useReplies.getState().kept)).toEqual(['D0EXAMPLE1'])
  })

  it.each<[string, () => Promise<ReplyResult>, string]>([
    ['a refusal', async () => ({ ok: false, reason: 'A draft already waits in this conversation.' }), 'A draft already waits in this conversation.'],
    ['main that does not answer', async () => Promise.reject(new Error('gone')), 'gone']
  ])('it stays after %s', async (_name, answer, reason) => {
    sendReply.mockImplementation(answer)
    await show('chan', chan)
    type('keep me')
    later()
    await click(put())
    expect(field().value).toBe('keep me')
    expect(screen.getByRole('alert').textContent).toBe(reason)
    expect(JSON.parse(localStorage.getItem('td.replies')!)).toMatchObject({ [`C0EXAMPLE1/${ts(10)}`]: { text: 'keep me' } })
  })

  it('what is damaged in the storage is left out', () => {
    localStorage.setItem('td.replies', JSON.stringify({ a: null, b: { text: 'x', since: '', place: { channelId: '../x' } }, c: { text: 'y', since: '1', place: HERE } }))
    resetReplies()
    expect(Object.keys(useReplies.getState().kept)).toEqual([`C0EXAMPLE1/${ts(10)}`])
    localStorage.setItem('td.replies', '{')
    resetReplies()
    expect(useReplies.getState().kept).toEqual({})
  })
})

describe('what became of it', () => {
  const mark = (over: Partial<ReplyMark> = {}): ReplyMark => ({ ...HERE, at: 1766700013_000, after: ts(12), how: 'send', text: 'On it', isOpen: true, ...over })

  it('after a draft: that it waits in Slack, and how to send it there', async () => {
    way = { ok: true, how: 'draft' }
    const drafted = { ...chan, replies: [mark({ how: 'draft', isOpen: undefined })] }
    sendReply.mockResolvedValue({ ok: true, how: 'draft', ticket: drafted })
    await show('chan', chan)
    type('On it')
    later()
    await click(put())
    expect(screen.getByText('The draft waits in Slack. Press Enter there to send it.')).toBeTruthy()
    expect(field().value).toBe('')
    await click(button('Open in Slack'))
    expect(openLink).toHaveBeenCalledWith(support.permalink)
    // He sent it there, and a check has seen it.
    await change({ ...drafted, slack: { ...support, messages: [...support.messages!, by(20, { mine: true, text: 'On it!', threadTs: ts(10) })] } })
    expect(screen.queryByText(/The draft waits/)).toBeNull()
  })

  it('one that may have gone through holds everything until he has looked, also after a new start', async () => {
    sendReply.mockResolvedValue({ ok: false, isUnsure: true, reason: 'It may have gone through. Look in Slack.', ticket: { ...chan, replies: [mark()] } })
    await show('chan', chan)
    type('On it')
    later()
    await click(put())
    cleanup()
    resetReplies()
    render(<Shown id="chan" />)
    await settle()
    later()
    await click(put())
    await ctrlEnter()
    expect(sendReply).toHaveBeenCalledTimes(1)
    const note = screen.getByText('Your answer may have gone through. Look in Slack before you send it again.').parentElement!
    expect(within(note).getAllByRole('button').map((b) => b.textContent)).toEqual(['Open in Slack'])
    await click(button('Open in Slack'))
    await click(button('It is not there'))
    expect(forget).toHaveBeenCalledWith(HERE)
    expect(field().value).toBe('On it')
    await change(chan)
    later()
    await click(put())
    expect(sendReply).toHaveBeenCalledTimes(2)
  })

  it.each([['before', true], ['while it was on its way', false]])('a ticket that has gone into another one has the note on that one, with its two buttons (%s)', async (_name, isBefore) => {
    const hidden = { ...chan, mergedInto: 'J', replies: [mark()] }
    const jira = ticket('J', { source: 'jira', linked: [support] })
    if (isBefore) await show('J', jira, hidden)
    else {
      sendReply.mockImplementation(async () => {
        await change(hidden)
        return { ok: false, isUnsure: true, reason: 'It may have gone through. Look in Slack.', ticket: hidden }
      })
      await show('J', jira)
    }
    type('On it')
    later()
    await click(put())
    later()
    if (!isBefore) await click(put())
    expect(sendReply).toHaveBeenCalledTimes(isBefore ? 0 : 1)
    expect(screen.getByText('Your answer may have gone through. Look in Slack before you send it again.')).toBeTruthy()
    expect(put().getAttribute('aria-disabled')).toBe('true')
    // The first is that of the thread's heading.
    await click(screen.getAllByRole('button', { name: 'Open in Slack' }).at(-1)!)
    expect([button('It is there'), button('It is not there')]).toHaveLength(2)
    await click(button('It is there'))
    expect(forget).toHaveBeenCalledWith(HERE)
    await waitFor(() => expect(field().value).toBe(''))
  })

  it('when it is there the text goes, and nothing is sent', async () => {
    await show('chan', { ...chan, replies: [mark()] })
    type('On it')
    await click(button('Open in Slack'))
    await click(button('It is there'))
    await waitFor(() => expect(field().value).toBe(''))
    expect(forget).toHaveBeenCalledWith(HERE)
    expect(sendReply).not.toHaveBeenCalled()
  })

  it('that text is the one that he typed, though it was evened out before it went', async () => {
    const typed = 'Re\u0301sume\u0301\u00A0is there'
    const marked = { ...chan, replies: [mark({ text: 'R\u00E9sum\u00E9 is there' })] }
    await show('chan', marked)
    type(typed)
    expect(field().value).toBe(typed)
    await click(button('Open in Slack'))
    await click(button('It is there'))
    await waitFor(() => expect(field().value).toBe(''))
    type(typed)
    await change({ ...marked, slack: { ...support, messages: [...support.messages!, by(20, { mine: true, text: 'R\u00E9sum\u00E9 is there', threadTs: ts(10) })] } })
    await waitFor(() => expect(field().value).toBe(''))
  })

  it('a check that has seen it in the thread answers the question by itself, and takes no other text away', async () => {
    const there: SlackRef = { ...support, messages: [...support.messages!, by(20, { mine: true, text: 'on it', threadTs: ts(10) })] }
    await show('chan', { ...chan, replies: [mark()] })
    type('On it')
    await change({ ...chan, replies: [mark()], slack: there })
    await waitFor(() => expect(field().value).toBe(''))
    expect(forget).toHaveBeenCalledWith(HERE)
    cleanup()
    resetReplies()
    useUi.setState(useUi.getInitialState(), true)
    await show('chan', { ...chan, replies: [mark()] })
    type('Something else')
    await change({ ...chan, replies: [mark()], slack: there })
    await settle()
    expect(field().value).toBe('Something else')
  })
})
