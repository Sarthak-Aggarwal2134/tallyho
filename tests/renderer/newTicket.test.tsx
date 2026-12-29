// "New ticket" with its three places: what goes out by which press, that it is what stands on the screen, and that nothing typed is lost.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { JiraForm, JiraNewWay, NewIssueRequest, NewIssueResult, NoteRequest, NoteResult } from '@shared/newTicket'
import type { ReplyWay } from '@shared/slackReply'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { HeadLines } from '../../src/renderer/src/dashboard/HeadLines'
import { SETTLES_MS } from '../../src/renderer/src/meetings/useStrip'
import { useMadeLines } from '../../src/renderer/src/dashboard/MadeNote'
import { useUi } from '../../src/renderer/src/store'
import { NewTicketDialog } from '../../src/renderer/src/tickets/NewTicketDialog'
import { onNewTicketNews, resetNewTicket } from '../../src/renderer/src/tickets/newTicketStore'
import { keyDown, mouse } from './input'

const NOW = 1766700100_000
const SHOP = { site: 'example.atlassian.net', key: 'SHOP' }
const PAY = { ...SHOP, key: 'PAY' }
const ticket = (over: Partial<Ticket> = {}): Ticket => ({ id: 'made', source: 'manual', key: 'TD-1', title: 'Refund', createdAt: 1, updatedAt: 1, done: false, ...over })
const components = Array.from({ length: 220 }, (_x, i) => ({ id: String(100 + i), name: `Part ${i}` }))
const FORMS: Record<string, JiraForm> = {
  '3': { type: { id: '3', name: 'Task' }, fields: [{ id: 'components', name: 'Components', kind: 'many', options: components }], unknown: [], readAt: 7 },
  '1': { type: { id: '1', name: 'Bug' }, fields: [{ id: 'components', name: 'Components', kind: 'many', options: components.slice(0, 60) }, { id: 'v', name: 'Found-In Version', kind: 'one', options: [{ id: '200', name: '1.4.0' }] }], unknown: [], readAt: 8 },
  '7': { type: { id: '7', name: 'Story' }, fields: [], unknown: ['Sprint team'], readAt: 9 }
}

let jira: JiraNewWay
let slack: ReplyWay
let prepared: ReplyWay
let news: string[]
let onClose: ReturnType<typeof vi.fn<() => void>>
const create = vi.fn(async () => ticket())
const createIssue = vi.fn<(r: NewIssueRequest) => Promise<NewIssueResult>>()
const createWithNote = vi.fn<(r: NoteRequest) => Promise<NoteResult>>()
const issueTypes = vi.fn()
const issueForm = vi.fn()
const openLink = vi.fn(async () => undefined)
const put = vi.fn<TdApi['folders']['put']>()
const api = { lookForIssue: vi.fn(), takeIssue: vi.fn(), issueNotThere: vi.fn(), noteRead: vi.fn() }

const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name })
const place = (name: string): HTMLElement => screen.getByRole('radio', { name })
const field = (name: RegExp): HTMLInputElement => screen.getByRole('textbox', { name })
const type = (name: RegExp, value: string): void => void fireEvent.change(field(name), { target: { value } })
const settle = (): Promise<void> => act(async () => undefined)
/** Longer than a press may be meant for what stood there before. */
const later = (): void => void vi.setSystemTime(Date.now() + 1000)
const click = (el: HTMLElement): Promise<void> => act(async () => mouse(el))
const show = async (folder?: { id: string; name: string }): Promise<void> => {
  render(<NewTicketDialog {...(folder && { folder })} onClose={onClose} />)
  await settle()
  later()
}
const pick = async (name: string): Promise<void> => {
  await click(place(name))
  await settle()
  later()
}
/** Everything that a task needs. */
const fillTask = async (): Promise<void> => {
  await pick('Jira')
  type(/^Title/, 'Refund')
  type(/^Description/, 'Paid twice')
  await click(screen.getByRole('checkbox', { name: 'Part 2' }))
}
const ctrlEnter = (el: HTMLElement, over: object = {}): Promise<void> => act(async () => void fireEvent.keyDown(el, { key: 'Enter', ctrlKey: true, ...over }))
const REQUEST: NewIssueRequest = { project: SHOP, typeId: '3', readAt: 7, title: 'Refund', description: 'Paid twice', values: { components: ['102'] }, todo: false }

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  localStorage.clear()
  resetNewTicket()
  useUi.setState(useUi.getInitialState(), true)
  jira = { ok: true, via: 'claude', projects: [SHOP, PAY] }
  slack = { ok: true, how: 'draft' }
  prepared = slack
  news = []
  onClose = vi.fn(() => cleanup())
  for (const f of [create, openLink]) f.mockClear()
  createIssue.mockReset().mockResolvedValue({ ok: true, ticket: ticket({ source: 'jira', key: 'SHOP-12' }) })
  createWithNote.mockReset().mockResolvedValue({ ok: true, ticket: ticket() })
  issueTypes.mockReset().mockResolvedValue({ ok: true, types: Object.values(FORMS).map((f) => f.type).toSorted((a, b) => (a.id === '3' ? -1 : b.id === '3' ? 1 : 0)), readAt: 7 })
  issueForm.mockReset().mockImplementation(async (_p: unknown, id: string) => ({ ok: true, form: FORMS[id] }))
  put.mockReset().mockImplementation(async () => ({ ticket: ticket({ inFolder: 'own-1' }), folder: 'own-1', folders: [] }))
  setApi({
    tickets: { create },
    folders: { put },
    newTicket: { issueWay: async () => jira, noteWay: async () => slack, prepareNote: async () => prepared, issueTypes, issueForm, createIssue, createWithNote, ...api },
    system: { openLink }
  } as unknown as TdApi)
})
let off: () => void
beforeEach(() => void (off = onNewTicketNews((text) => news.push(text))))
afterEach(() => {
  off()
  cleanup()
  setApi(null)
  vi.useRealTimers()
})

describe('where', () => {
  it('opens on "Only here" with the keyboard in the title, also after one that went to Jira, and reads nothing by itself', async () => {
    await show()
    expect(place('Only here').getAttribute('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(field(/^Title/))
    await fillTask()
    await click(button(/^Create in Jira/))
    expect(onClose).toHaveBeenCalledOnce()
    issueTypes.mockClear()
    await show()
    expect(place('Only here').getAttribute('aria-checked')).toBe('true')
    expect([field(/^Title/).value, issueTypes.mock.calls]).toEqual(['', []])
  })

  it('a way that is not there is grey, says why, and cannot be chosen', async () => {
    jira = { ok: false, reason: 'No connector.' }
    slack = { ok: false, reason: 'Slack only reads.' }
    await show()
    expect(screen.getByText('Jira: No connector.')).toBeTruthy()
    expect(screen.getByText('Slack, to myself: Slack only reads.')).toBeTruthy()
    for (const name of ['Jira', 'Slack, to myself']) {
      expect(place(name).getAttribute('aria-disabled')).toBe('true')
      await click(place(name))
    }
    expect(button('Create ticket')).toBeTruthy()
  })

  it('Slack that could not be asked just now says why and stays: nothing typed is lost, and the next press asks again', async () => {
    prepared = { ok: false, reason: 'The Slack connector did not load in time. Try again.' }
    await show()
    type(/^Title/, 'Refund')
    await pick('Slack, to myself')
    expect(screen.getByRole('alert').textContent).toBe('The Slack connector did not load in time. Try again.')
    expect(place('Slack, to myself').getAttribute('aria-disabled')).toBeNull()
    await click(button(/^Create and put a draft into Slack/))
    expect(createWithNote).toHaveBeenCalledOnce()
  })

  it('Slack that turns out to have no way at all is grey, and he can go on elsewhere with what he typed', async () => {
    await show()
    type(/^Title/, 'Refund')
    slack = prepared = { ok: false, reason: 'Your Slack connector only reads.' }
    await pick('Slack, to myself')
    expect([screen.getByText('Slack, to myself: Your Slack connector only reads.'), screen.queryByRole('alert')]).toEqual([expect.anything(), null])
    await click(button(/^Create and put/))
    await pick('Only here')
    expect(field(/^Title/).value).toBe('Refund')
    expect(createWithNote).not.toHaveBeenCalled()
  })

  it('the button says what will happen', async () => {
    await show()
    expect(button('Create ticket')).toBeTruthy()
    await pick('Jira')
    expect(button(/^Create in Jira/)).toBeTruthy()
    await pick('Slack, to myself')
    expect(button(/^Create and put a draft into Slack/)).toBeTruthy()
    prepared = { ok: true, how: 'send' }
    await pick('Slack, to myself')
    expect(button(/^Create and send it to me/)).toBeTruthy()
  })
})

describe('what goes out, and by which press', () => {
  it('only here Enter creates, as ever', async () => {
    await show()
    type(/^Title/, ' Refund ')
    await act(async () => void fireEvent.submit(document.querySelector('form')!))
    expect(create).toHaveBeenCalledExactlyOnceWith({ title: 'Refund' })
    expect([useUi.getState().selectedId, onClose.mock.calls.length]).toEqual(['made', 1])
  })

  it('for Jira and Slack Enter in a field does nothing, whatever stands there', async () => {
    await show()
    await fillTask()
    await act(async () => void fireEvent.submit(document.querySelector('form')!))
    await act(async () => void fireEvent.keyDown(field(/^Title/), { key: 'Enter' }))
    await act(async () => void fireEvent.keyDown(field(/^Search Components/), { key: 'Enter' }))
    await pick('Slack, to myself')
    await act(async () => void fireEvent.submit(document.querySelector('form')!))
    expect([create, createIssue, createWithNote].map((f) => f.mock.calls.length)).toEqual([0, 0, 0])
  })

  it('the click sends exactly what stands there, once, however often it is pressed', async () => {
    createIssue.mockImplementation(() => new Promise(() => undefined))
    await show()
    await fillTask()
    const it_ = button(/^Create in Jira/)
    await click(it_)
    await click(it_)
    await ctrlEnter(field(/^Title/))
    expect(createIssue.mock.calls).toEqual([[REQUEST]])
    expect(it_.textContent).toContain('Creating in Jira…')
    expect(field(/^Title/).readOnly).toBe(true)
  })

  it('the key sends it too, from a field, but not while a word is put together, held down, or from another button', async () => {
    await show()
    await fillTask()
    await ctrlEnter(field(/^Title/), { isComposing: true })
    await ctrlEnter(field(/^Title/), { repeat: true })
    await ctrlEnter(field(/^Title/), { shiftKey: true })
    await ctrlEnter(button('Cancel'))
    expect(createIssue).not.toHaveBeenCalled()
    await ctrlEnter(field(/^Description/))
    expect(createIssue.mock.calls).toEqual([[REQUEST]])
  })

  it('a press right after the button, the project or the type changed does nothing', async () => {
    await show()
    await fillTask()
    await click(place('Slack, to myself'))
    await click(button(/^Create and put/))
    expect(createWithNote).not.toHaveBeenCalled()
    later()
    await click(button(/^Create and put/))
    expect(createWithNote.mock.calls).toEqual([[{ title: 'Refund', description: 'Paid twice', todo: true, how: 'draft' }]])
  })

  it('nor does one while something is missing, and it says what', async () => {
    await show()
    await pick('Jira')
    type(/^Title/, 'Refund')
    expect(screen.getByText('Components: Jira wants this.')).toBeTruthy()
    await click(button(/^Create in Jira/))
    expect(createIssue).not.toHaveBeenCalled()
    expect(button(/^Create in Jira/).getAttribute('aria-disabled')).toBe('true')
  })

  it('the line beside the grey button says what is missing first, also while nothing is written or read', async () => {
    let answer: (r: unknown) => void = () => undefined
    issueForm.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    await show()
    await pick('Jira')
    const line = (): string => {
      const it_ = button(/^Create in Jira/)
      expect(it_.getAttribute('aria-disabled')).toBe('true')
      return document.getElementById(it_.getAttribute('aria-describedby')!)!.textContent
    }
    expect(line()).toBe('Write a title first.')
    type(/^Title/, 'Refund')
    expect(line()).toBe('What Jira wants is still being read.')
    await act(async () => answer({ ok: true, form: FORMS['3'] }))
    expect(line()).toBe('Components: Jira wants this.')
    type(/^Title/, 'x'.repeat(256))
    expect(line()).toBe('The title has 256 characters. Jira takes 255 at most.')
  })

  it('To do is a choice beside the button there: ticked for Slack and not for Jira', async () => {
    await show()
    await fillTask()
    const box = (): HTMLInputElement => screen.getByRole('checkbox', { name: 'Add to To do' })
    expect([box().checked, screen.queryByRole('button', { name: 'Add to To do' })]).toEqual([false, null])
    await click(box())
    later()
    await click(button(/^Create in Jira/))
    expect(createIssue.mock.calls[0]![0].todo).toBe(true)
  })
})

describe('what Jira wants', () => {
  it('is read when Jira is picked, and one can write meanwhile', async () => {
    let answer: (r: unknown) => void = () => undefined
    issueForm.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    await show()
    await pick('Jira')
    expect(screen.getByText(/^Reading what Jira wants, through your Claude Code/)).toBeTruthy()
    type(/^Title/, 'Refund')
    expect(button(/^Create in Jira/).getAttribute('aria-disabled')).toBe('true')
    await act(async () => answer({ ok: true, form: FORMS['3'] }))
    expect([field(/^Title/).value, screen.getByRole('group', { name: 'Components' })]).toEqual(['Refund', expect.anything()])
  })

  it('of over 200 options one is found by a word, Enter takes it, and what is chosen stays in sight', async () => {
    await show()
    await pick('Jira')
    const group = screen.getByRole('group', { name: 'Components' })
    expect(within(group).getAllByRole('checkbox')).toHaveLength(50)
    expect(screen.getByText('50 of 220 are shown. Search for the others.')).toBeTruthy()
    const search = field(/^Search Components/)
    fireEvent.change(search, { target: { value: 'part 217' } })
    act(() => search.focus())
    await act(async () => keyDown('Enter'))
    expect([search.value, button('Remove Part 217')]).toEqual(['', expect.anything()])
    fireEvent.change(search, { target: { value: 'nothing' } })
    expect(screen.getByText('Nothing in Components has these words.')).toBeTruthy()
    await click(button('Remove Part 217'))
    expect(screen.queryByRole('button', { name: 'Remove Part 217' })).toBeNull()
  })

  it('another type keeps what it has too, and drops what it does not have', async () => {
    await show()
    await fillTask()
    fireEvent.change(field(/^Search Components/), { target: { value: 'part 200' } })
    await click(screen.getByRole('checkbox', { name: 'Part 200' }))
    await act(async () => void fireEvent.change(screen.getByRole('combobox', { name: 'Type' }), { target: { value: '1' } }))
    later()
    expect(button('Remove Part 2')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove Part 200' })).toBeNull()
    fireEvent.change(screen.getByRole('combobox', { name: 'Found-In Version' }), { target: { value: '200' } })
    await click(button(/^Create in Jira/))
    expect(createIssue.mock.calls).toEqual([[{ ...REQUEST, typeId: '1', readAt: 8, values: { components: ['102'], v: '200' } }]])
  })

  it('a field that the app cannot fill in is named, and there is no button that would fail', async () => {
    await show()
    await pick('Jira')
    type(/^Title/, 'Refund')
    await act(async () => void fireEvent.change(screen.getByRole('combobox', { name: 'Type' }), { target: { value: '7' } }))
    expect(screen.getByText(/^Jira also wants Sprint team, which the app cannot fill in/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Create in Jira/ })).toBeNull()
    later()
    await ctrlEnter(field(/^Title/))
    await click(button('Open in Jira'))
    expect(openLink).toHaveBeenCalledExactlyOnceWith('https://example.atlassian.net/browse/SHOP')
    expect(createIssue).not.toHaveBeenCalled()
  })

  it('what was chosen the last time for a project and a type is offered again', async () => {
    await show()
    await fillTask()
    await click(button(/^Create in Jira/))
    resetNewTicket()
    await show()
    await pick('Jira')
    expect(button('Remove Part 2')).toBeTruthy()
    // It stands on the screen, and still needs a title and a press.
    expect(createIssue).toHaveBeenCalledOnce()
  })

  it('and offered each time, not only the first time after a start of the app', async () => {
    await show()
    await pick('Jira')
    type(/^Title/, 'Refund')
    await act(async () => void fireEvent.change(screen.getByRole('combobox', { name: 'Type' }), { target: { value: '1' } }))
    await click(screen.getByRole('checkbox', { name: 'Part 2' }))
    fireEvent.change(screen.getByRole('combobox', { name: 'Found-In Version' }), { target: { value: '200' } })
    later()
    await click(button(/^Create in Jira/))
    for (let n = 0; n < 2; n++) {
      await show()
      await pick('Jira')
      expect([screen.getByRole<HTMLSelectElement>('combobox', { name: 'Type' }).value, screen.getByRole<HTMLSelectElement>('combobox', { name: 'Found-In Version' }).value]).toEqual(['1', '200'])
      expect(button('Remove Part 2')).toBeTruthy()
      await click(button('Cancel'))
    }
    // All of it was read already.
    expect([issueTypes.mock.calls.length, issueForm.mock.calls.length]).toEqual([1, 2])
  })

  it('one that cannot be read says why, and "Read again" reads anew', async () => {
    issueForm.mockResolvedValueOnce({ ok: false, reason: 'Signed out.' })
    await show()
    await pick('Jira')
    expect(screen.getByRole('alert').textContent).toBe('Signed out.')
    await click(button('Read again'))
    await settle()
    expect(issueForm).toHaveBeenLastCalledWith(SHOP, '3', true)
    expect(screen.getByRole('group', { name: 'Components' })).toBeTruthy()
  })
})

describe('nothing goes out before all that Jira wants stands on the screen', () => {
  /** As after a start of the app: a bug was made the last time, and each answer comes when the test says so. */
  type Answer = (r: unknown) => Promise<void>
  let types: Answer[]
  let forms: Record<string, Answer[]>
  const TYPES = { ok: true, types: [FORMS['3']!.type, FORMS['1']!.type], readAt: 7 }
  const waiting = (into: Answer[]): Promise<unknown> => new Promise((resolve) => into.push((r) => act(async () => resolve(r))))
  beforeEach(async () => {
    localStorage.setItem('td.newIssue', JSON.stringify({ project: SHOP, typeId: { 'example.atlassian.net SHOP': '1' }, values: { 'example.atlassian.net SHOP 1': { components: ['102'], v: '200' } } }))
    types = []
    forms = {}
    issueTypes.mockImplementation(() => waiting(types))
    issueForm.mockImplementation((_p: unknown, id: string) => waiting((forms[id] ??= [])))
    await show()
    await pick('Jira')
    type(/^Title/, 'Refund')
  })
  const isOff = async (): Promise<void> => {
    later()
    await click(button(/^Create in Jira/))
    await ctrlEnter(field(/^Title/))
    expect([createIssue.mock.calls, button(/^Create in Jira/).getAttribute('aria-disabled')]).toEqual([[], 'true'])
  }
  const BUG = { ...REQUEST, description: '', typeId: '1', readAt: 8, values: { components: ['102'], v: '200' } }

  it('the fields come first: they wait for the types', async () => {
    await forms['1']![0]!({ ok: true, form: FORMS['1'] })
    await isOff()
    expect(screen.queryByRole('group', { name: 'Components' })).toBeNull()
    await types[0]!(TYPES)
    later()
    await click(button(/^Create in Jira/))
    expect(createIssue.mock.calls).toEqual([[BUG]])
  })

  it('the types come first: they wait for the fields', async () => {
    await types[0]!(TYPES)
    await isOff()
    await forms['1']![0]!({ ok: true, form: FORMS['1'] })
    later()
    await click(button(/^Create in Jira/))
    expect(createIssue.mock.calls).toEqual([[BUG]])
  })

  it('a type that Jira does not have any more: the first one is read, and nothing goes before its fields are there', async () => {
    await forms['1']![0]!({ ok: true, form: FORMS['1'] })
    await types[0]!({ ...TYPES, types: [FORMS['3']!.type] })
    await isOff()
    await forms['3']![0]!({ ok: true, form: FORMS['3'] })
    later()
    expect(button('Remove Part 2')).toBeTruthy()
    await click(button(/^Create in Jira/))
    expect(createIssue.mock.calls).toEqual([[{ ...BUG, typeId: '3', readAt: 7, values: { components: ['102'] } }]])
  })

  it.each([
    ['the types', async () => (await forms['1']![0]!({ ok: true, form: FORMS['1'] }), types[0]!({ ok: false, reason: 'Signed out.' }))],
    ['the types, before the fields', async () => (await types[0]!({ ok: false, reason: 'Signed out.' }), forms['1']![0]!({ ok: true, form: FORMS['1'] }))],
    ['the fields', async () => (await types[0]!(TYPES), forms['1']![0]!({ ok: false, reason: 'Signed out.' }))],
    ['the fields, before the types', async () => (await forms['1']![0]!({ ok: false, reason: 'Signed out.' }), types[0]!(TYPES))]
  ])('%s cannot be read: nothing goes, no field stands there, and it says why', async (_name, answer) => {
    await answer()
    await isOff()
    expect([screen.getByRole('alert').textContent, screen.queryByRole('group', { name: 'Components' })]).toEqual(['Signed out.', null])
    expect(screen.getByText(/^What Jira wants was not read/)).toBeTruthy()
  })

  it('a type that has another name than its fields were read for is read again first', async () => {
    await types[0]!({ ...TYPES, types: [FORMS['3']!.type, { id: '1', name: 'Defect' }] })
    await forms['1']![0]!({ ok: true, form: FORMS['1'] })
    await isOff()
    expect(screen.getByText(/^What Jira wants was not read/)).toBeTruthy()
  })

  it.each([
    ['the types come last', ['fields', 'types']],
    ['the fields come last', ['types', 'fields']]
  ])('"Read again" reads each once, and nothing goes meanwhile: %s', async (_name, order) => {
    await types[0]!(TYPES)
    await forms['1']![0]!({ ok: true, form: FORMS['1'] })
    await click(button('Read again'))
    for (const what of order) {
      await isOff()
      await (what === 'types' ? types[1]!(TYPES) : forms['1']![1]!({ ok: true, form: { ...FORMS['1'], readAt: 20 } }))
    }
    later()
    expect([issueTypes.mock.calls.length, issueForm.mock.calls.length]).toEqual([2, 2])
    await click(button(/^Create in Jira/))
    expect(createIssue.mock.calls).toEqual([[{ ...BUG, readAt: 20 }]])
  })
})

describe('what comes of it', () => {
  it('a refusal stands in the dialog, with everything still in it', async () => {
    createIssue.mockResolvedValueOnce({ ok: false, reason: 'Jira did not take it: Components.' })
    await show()
    await fillTask()
    await click(button(/^Create in Jira/))
    expect(screen.getByRole('alert').textContent).toBe('Jira did not take it: Components.')
    expect([field(/^Title/).value, field(/^Description/).value, onClose.mock.calls.length, Object.keys(useUi.getState().tickets)]).toEqual(['Refund', 'Paid twice', 0, []])
    expect(button('Remove Part 2')).toBeTruthy()
    await click(button(/^Create in Jira/))
    expect(createIssue.mock.calls).toEqual([[REQUEST], [REQUEST]])
  })

  it('after a refusal that is not sure it says that the app looks in Jira first, for that title and for ten minutes, also when closed meanwhile', async () => {
    createIssue.mockResolvedValueOnce({ ok: false, reason: 'Jira did not take it: The sprint is closed.', looksUntil: Date.now() + 600_000 })
    await show()
    await fillTask()
    await click(button(/^Create in Jira/))
    const words = (): Element | null => screen.queryByText(/^The app looks in Jira first/)
    expect(words()).toBeTruthy()
    type(/^Title/, 'Another')
    expect(words()).toBeNull()
    await click(button('Cancel'))
    await show()
    await fillTask()
    expect(words()).toBeTruthy()
    let answer: (r: NewIssueResult) => void = () => undefined
    createIssue.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    later()
    await click(button(/^Create in Jira/))
    expect(screen.getByText(/^Looking in Jira first/)).toBeTruthy()
    await act(async () => answer({ ok: false, reason: 'No.' }))
    vi.setSystemTime(Date.now() + 600_000)
    type(/^Title/, ' Refund')
    expect(words()).toBeNull()
  })

  it('one that Jira may have made opens its ticket, which asks', async () => {
    createIssue.mockResolvedValueOnce({ ok: false, reason: 'Jira may have made it.', ticket: ticket({ jiraNew: { ...SHOP, title: 'Refund', at: 1, isOpen: true } }) })
    await show()
    await fillTask()
    await click(button(/^Create in Jira/))
    expect([useUi.getState().selectedId, onClose.mock.calls.length]).toEqual(['made', 1])
  })

  it('closed meanwhile: a refusal is told, and "New ticket" opens with everything in it once more', async () => {
    let answer: (r: NewIssueResult) => void = () => undefined
    createIssue.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    await show()
    await fillTask()
    await click(button(/^Create in Jira/))
    await click(button('Close'))
    await act(async () => answer({ ok: false, reason: 'Jira did not take it: No.' }))
    expect(news).toEqual(['Jira did not take it: No. What you filled in is still in "New ticket".'])
    await show()
    expect([place('Jira').getAttribute('aria-checked'), field(/^Title/).value, screen.getByRole('alert').textContent]).toEqual(['true', 'Refund', 'Jira did not take it: No.'])
    await click(button('Cancel'))
    await show()
    expect([place('Only here').getAttribute('aria-checked'), field(/^Title/).value]).toEqual(['true', ''])
  })

  it('closed meanwhile: one that was made is told, and takes nobody away from where he is', async () => {
    let answer: (r: NewIssueResult) => void = () => undefined
    createIssue.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    await show()
    await fillTask()
    await click(button(/^Create in Jira/))
    await click(button('Close'))
    await act(async () => answer({ ok: true, ticket: ticket({ source: 'jira', key: 'SHOP-12' }) }))
    expect([news, useUi.getState().selectedId]).toEqual([['SHOP-12 was created in Jira.'], null])
    expect(useUi.getState().tickets['made']).toBeTruthy()
  })

  it.each<[string, NewIssueResult]>([
    ['made', { ok: true, ticket: ticket({ source: 'jira', key: 'SHOP-12' }) }],
    ['in doubt', { ok: false, reason: 'Jira may have made it.', ticket: ticket({ jiraNew: { ...SHOP, title: 'Refund', at: 1, isOpen: true } }) }]
  ])('closed meanwhile and opened again: one that is %s ends that dialog too, and its ticket opens', async (_name, result) => {
    let answer: (r: NewIssueResult) => void = () => undefined
    createIssue.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
    await show()
    await fillTask()
    await click(button(/^Create in Jira/))
    await click(button('Close'))
    onClose.mockClear()
    await show()
    expect([field(/^Title/).value, button(/^Creating in Jira/)]).toEqual(['Refund', expect.anything()])
    await act(async () => answer(result))
    expect([useUi.getState().selectedId, onClose.mock.calls.length, news]).toEqual(['made', 1, []])
    await show()
    expect(field(/^Title/).value).toBe('')
  })

  it('a connector that can send after all changes the button, and nothing is made before the next press', async () => {
    createWithNote.mockResolvedValueOnce({ ok: false, reason: 'The button says something else now.', how: 'send' })
    await show()
    type(/^Title/, 'Refund')
    await pick('Slack, to myself')
    await click(button(/^Create and put/))
    await click(button(/^Create and send it to me/))
    expect(createWithNote).toHaveBeenCalledOnce()
    later()
    await click(button(/^Create and send it to me/))
    expect(createWithNote.mock.calls[1]![0].how).toBe('send')
  })
})

describe('the page of the ticket afterwards', () => {
  const Lines = ({ ticket: t }: { ticket: Ticket }) => {
    const made = useMadeLines(t)
    // Something more urgent than the note, and less than a question about the issue.
    return <HeadLines lines={[...made, t.todo ? { id: 'memory', kind: 'memory', words: 'Another line' } : undefined]} />
  }
  const Shown = () => {
    const t = useUi((s) => s.tickets['made'])
    return t ? <Lines ticket={t} /> : null
  }
  const news = (over: Partial<Ticket>): void => act(() => useUi.getState().upsertTicket(ticket(over)))
  const showPage = (over: Partial<Ticket>): void => {
    useUi.getState().setTickets([ticket(over)])
    render(<Shown />)
  }
  const settled = (): Promise<unknown> => act(async () => new Promise((r) => setTimeout(r, SETTLES_MS + 20)))
  const note = { at: 1, how: 'draft' as const, text: 'x' }

  it('says of the note that it waits, may be there or did not go, until he has read it', async () => {
    api.noteRead.mockResolvedValue(ticket({ note: { ...note, isRead: true } }))
    showPage({ note: { ...note, url: 'https://example.slack.com/archives/D0EXAMPLE5' } })
    expect(screen.getByRole('status').textContent).toContain('waits in Slack as a draft')
    await click(button('Open in Slack'))
    expect(openLink).toHaveBeenLastCalledWith('https://example.slack.com/archives/D0EXAMPLE5')
    act(() => useUi.getState().upsertTicket(ticket({ note: { ...note, isOpen: true } })))
    expect(screen.getByRole('status').textContent).toContain('may be in Slack already')
    act(() => useUi.getState().upsertTicket(ticket({ note: { ...note, failed: 'A draft to yourself already waits.' } })))
    expect(screen.getByRole('status').textContent).toContain('did not go to Slack. A draft to yourself already waits.')
    // It says something else now, and that has to stand there for a moment.
    await settled()
    await click(button('Put this line away'))
    expect(screen.queryByRole('status')).toBeNull()
    expect(createWithNote).not.toHaveBeenCalled()
  })

  it('asks about an issue that Jira may have made: it looks again, names what it may be, and creates nothing', async () => {
    const mark = { ...SHOP, title: 'Refund', at: 1, isOpen: true as const }
    showPage({ jiraNew: mark })
    expect(screen.getByRole('status').textContent).toMatch(/Jira's search can lag behind: wait a minute, and press "Look again"/)
    api.lookForIssue.mockResolvedValue({ ok: false, reason: 'Jira has more than one that it may be.', ticket: ticket({ jiraNew: { ...mark, maybe: ['SHOP-12', 'SHOP-13'] } }) })
    await click(button('Look again'))
    expect(api.lookForIssue).toHaveBeenCalledExactlyOnceWith('made')
    // What stands there now is something else, and takes no press for a moment.
    await click(button('It is SHOP-13'))
    expect(api.takeIssue).not.toHaveBeenCalled()
    await settled()
    api.takeIssue.mockResolvedValue({ ok: true, ticket: ticket({ source: 'jira', key: 'SHOP-13' }) })
    await click(button('Open SHOP-12'))
    expect(openLink).toHaveBeenLastCalledWith('https://example.atlassian.net/browse/SHOP-12')
    await click(button('It is SHOP-13'))
    expect(api.takeIssue).toHaveBeenCalledExactlyOnceWith('made', 'SHOP-13')
    expect(screen.queryByRole('status')).toBeNull()
    expect(createIssue).not.toHaveBeenCalled()
  })

  it('says that nothing went to Jira when the app was closed before, until he has read it', async () => {
    showPage({ jiraNew: { ...SHOP, title: 'Refund', at: 1, failed: 'The app was closed before anything went there.' } })
    expect(screen.getByRole('status').textContent).toContain('No issue was made in Jira. The app was closed before anything went there.')
    expect(screen.queryByRole('button', { name: 'Look again' })).toBeNull()
    api.issueNotThere.mockResolvedValue({ ok: true, ticket: ticket() })
    await click(button('Put this line away'))
    expect(api.issueNotThere).toHaveBeenLastCalledWith('made')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('what went wrong with the note stays with it when a more urgent line takes its place', async () => {
    openLink.mockRejectedValueOnce(new Error('No browser'))
    showPage({ note: { ...note, url: 'https://example.slack.com/archives/D0EXAMPLE5' } })
    await click(button('Open in Slack'))
    expect(screen.getByRole('alert').textContent).toBe('No browser')
    // With the keyboard on it, it would stay in sight.
    act(() => (document.activeElement as HTMLElement).blur())
    news({ todo: { at: 1 }, note: { ...note, url: 'https://example.slack.com/archives/D0EXAMPLE5' } })
    expect(document.querySelector('.head-line')!.textContent).toContain('Another line')
    expect(screen.queryByRole('alert')).toBeNull()
    await click(button(/^1 more line/))
    expect(screen.getByRole('alert').textContent).toBe('No browser')
  })

  it('a look for the issue that is on its way is not begun twice when another line comes meanwhile', async () => {
    const jiraNew = { ...SHOP, title: 'Refund', at: 1, isOpen: true as const }
    let answer: (r: { ok: false; reason: string }) => void = () => undefined
    api.lookForIssue.mockImplementation(() => new Promise((r) => (answer = r)))
    showPage({ jiraNew })
    await click(button('Look again'))
    news({ jiraNew, todo: { at: 1 } })
    await click(button('Looking in Jira…'))
    expect(api.lookForIssue).toHaveBeenCalledOnce()
    await act(async () => answer({ ok: false, reason: 'Jira did not answer.' }))
    expect(screen.getByRole('alert').textContent).toBe('Jira did not answer.')
  })

  it('"It is not there" ends the question', async () => {
    showPage({ jiraNew: { ...SHOP, title: 'Refund', at: 1, isOpen: true } })
    api.issueNotThere.mockResolvedValue({ ok: true, ticket: ticket({ jiraNew: { ...SHOP, title: 'Refund', at: 1 } }) })
    await click(button('It is not there'))
    expect(screen.queryByRole('status')).toBeNull()
  })
})

describe('opened from a folder', () => {
  const PAYMENTS = { id: 'own-1', name: 'Payments' }

  it.each([
    ['only here', async () => (type(/^Title/, 'Refund'), click(button('Create ticket')))],
    ['for later', async () => (type(/^Title/, 'Refund'), click(button('Add to To do')))],
    ['in Jira', async () => (await fillTask(), click(button(/^Create in Jira/)))],
    ['with a note in Slack', async () => (type(/^Title/, 'Refund'), await pick('Slack, to myself'), click(button(/^Create and put/)))]
  ] as Array<[string, () => Promise<void>]>)('says so, and the new one is put there: %s', async (_name, make) => {
    await show(PAYMENTS)
    expect(screen.getByText('It goes into Payments.')).toBeTruthy()
    await make()
    expect(put.mock.calls).toEqual([['made', { folder: 'own-1' }, false]])
    expect(onClose).toHaveBeenCalledOnce()
    expect(useUi.getState().tickets['made']).toMatchObject({ inFolder: 'own-1' })
    // The next one begins without it.
    await show()
    expect(screen.queryByText(/^It goes into/)).toBeNull()
  })

  it('says that Jira hears nothing of it, or somebody would take it for the epic there', async () => {
    await show({ id: 'SHOP-100', name: 'Faster checkout' })
    expect(screen.getByText('It goes into Faster checkout.')).toBeTruthy()
    await pick('Jira')
    expect(screen.getByText('It goes into Faster checkout, in this app alone. Jira hears nothing of it.')).toBeTruthy()
  })

  it('can be left out of there, and then the keyboard is in the title', async () => {
    await show(PAYMENTS)
    await click(button('Leave it out of there'))
    expect([screen.queryByText(/^It goes into/), document.activeElement]).toEqual([null, field(/^Title/)])
    type(/^Title/, 'Refund')
    await click(button('Create ticket'))
    expect(put).not.toHaveBeenCalled()
  })

  it('the ticket is there also when the folder is gone by then, and that is said', async () => {
    put.mockResolvedValue({ refused: 'That folder is not there any more.' })
    await show(PAYMENTS)
    type(/^Title/, 'Refund')
    await click(button('Create ticket'))
    expect(onClose).toHaveBeenCalledOnce()
    expect(useUi.getState().selectedId).toBe('made')
    expect(news).toEqual(['TD-1 was created, but it is not in Payments: That folder is not there any more.'])
  })

  it('one that Jira refused keeps what was typed, and its folder', async () => {
    createIssue.mockResolvedValue({ ok: false, reason: 'Jira says no.' })
    await show(PAYMENTS)
    await fillTask()
    await click(button(/^Create in Jira/))
    expect([screen.getByRole('alert').textContent, screen.getByText(/^It goes into Payments/)]).toEqual(['Jira says no.', expect.anything()])
    expect(put).not.toHaveBeenCalled()
  })
})
