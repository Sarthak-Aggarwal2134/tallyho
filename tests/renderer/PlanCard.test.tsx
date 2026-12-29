import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { PlanCommentInput, PlanResult, TicketPlan } from '@shared/plans'
import { planParts } from '@shared/planSteps'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { Dashboard } from '../../src/renderer/src/dashboard/Dashboard'
import { byUser } from '../../src/renderer/src/terminal/openTerminal'
import { listenForPlans, resetPlans, showPlan } from '../../src/renderer/src/dashboard/planStore'
import { useUi } from '../../src/renderer/src/store'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { keyDown, keyUp } from './input'

const T: Ticket = { id: 't', source: 'manual', key: 'TD-7', title: 'Search the notes', sessionId: 's', createdAt: 1, updatedAt: 1, done: false }
const TEXT = 'The goal.\n\n## Steps\n1. **Write the script**\n   Ignores case. <img src=x onerror=alert(1)>\n2. **Write the test**\n   See [the page](https://example.com/x).\n\n## Open questions\n- Which folder?'
const plan = (over: Partial<TicketPlan> = {}): TicketPlan => ({ ticketId: 't', id: 'plan-1', version: 1, at: 1, text: TEXT, state: 'open', comments: [], ...over })

let now: TicketPlan
let tell: (p: TicketPlan) => void
let saved: PlanCommentInput[]
let answer: PlanResult
let approve: ReturnType<typeof vi.fn<TdApi['plans']['approve']>>
let sendBack: ReturnType<typeof vi.fn<TdApi['plans']['sendBack']>>
/** Main's side: it keeps the comments, and tells of each change before it answers. */
const change = (over: Partial<TicketPlan>): void => act(() => tell((now = { ...now, ...over })))
async function comment(_id: string, c: PlanCommentInput): Promise<PlanResult> {
  saved.push(c)
  if (!answer.ok) return answer
  const known = now.comments.find((x) => x.id === c.id)
  const title = planParts(now.text).steps.find((s) => s.n === c.step)?.title ?? ''
  const others = now.comments.filter((x) => x !== known)
  now = { ...now, comments: c.text.trim() === '' ? others : [...others, { ...(known ?? { id: c.id, planId: c.planId, version: now.version, step: c.step, title, at: 1 }), text: c.text }] }
  tell(now)
  return answer
}

async function show(p: TicketPlan = plan(), over: Partial<TdApi['plans']> = {}): Promise<void> {
  now = p
  const base = createPreviewApi({ inboxDelayMs: 0 })
  const plans: TdApi['plans'] = { ...base.plans, list: async () => [p], earlier: async () => (now.id === p.id ? [] : [p]), onChanged: (cb) => ((tell = cb), () => undefined), comment, approve, sendBack, ...over }
  const api = { ...base, plans }
  setApi(api)
  useUi.getState().setTickets([T])
  useUi.setState({ running: ['t'], selectedId: 't', tab: 'why' })
  listenForPlans(api)
  await act(async () => void render(<Dashboard />))
}
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name })
const press = async (name: string | RegExp, role = 'button'): Promise<void> => {
  const b = screen.getByRole(role, { name })
  act(() => b.focus())
  await act(async () => void fireEvent.click(b, { detail: 1 }))
}
const card = (): HTMLElement => screen.getByRole('region', { name: /plan, version/ })
const field = (): HTMLTextAreaElement => screen.getByRole('textbox')
const write = async (text: string): Promise<void> => act(async () => void fireEvent.change(field(), { target: { value: text } }))

beforeEach(() => {
  saved = []
  answer = { ok: true }
  approve = vi.fn<TdApi['plans']['approve']>(async () => (tell((now = { ...now, state: 'approving' })), { ok: true }))
  sendBack = vi.fn<TdApi['plans']['sendBack']>(async () => (tell((now = { ...now, state: 'sent', comments: now.comments.map((c) => ({ sentWith: now.id, ...c })) })), { ok: true }))
  useUi.setState(useUi.getInitialState(), true)
  resetPlans()
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.useRealTimers()
})

describe('a plan that waits', () => {
  it('is said under the header and does not open by itself; the line leads to the tab Plan, and no button there gets the keyboard', async () => {
    await show()
    expect(screen.getByText('Claude has a plan for you: 2 steps')).toBeTruthy()
    expect(screen.queryByRole('region', { name: /plan, version/ })).toBeNull()
    await press('Read it')
    expect(screen.getByRole('tab', { selected: true }).textContent).toMatch(/^02 Plan/)
    expect(within(card()).getByRole('heading', { level: 2 }).textContent).toBe('Claude’s plan, version 1')
    expect(document.activeElement).toBe(card())
    // It says all that the line did.
    expect(document.querySelector('.plan-line')).toBeNull()
    await press(/Why/, 'tab')
    expect(screen.getByText('Claude has a plan for you: 2 steps')).toBeTruthy()
  })

  it('the first version of another plan does not take the place of the one that is being read', async () => {
    await show()
    await press('Read it')
    change({ state: 'approved' })
    act(() => card().focus())
    await act(async () => tell((now = plan({ id: 'plan-9', text: '1. Other\n2. More' }))))
    expect(card().textContent).toContain('Write the script')
    expect(card().textContent).toContain('It can only be read.')
    expect(within(card()).queryAllByRole('button')).toEqual([])
    expect(document.activeElement).toBe(button('Read it'))
    await press('Read it')
    expect(card().textContent).toContain('Other')
    expect(button('Approve, ask before each edit').disabled).toBe(true)
  })

  it('when its line is behind one that failed, the keyboard goes to the tab, and not to a button that is out of sight', async () => {
    await show()
    act(() => useUi.getState().upsertTicket({ ...T, updatedAt: 2, note: { at: 1, how: 'draft', text: 'x', failed: 'You are not signed in.' } }))
    act(() => showPlan('t'))
    act(() => card().focus())
    await act(async () => useUi.setState({ tab: 'why' }))
    expect(screen.queryByRole('button', { name: 'Read it' })).toBeNull()
    expect(document.activeElement?.className).toContain('tab')
  })

  it('a held Enter opens it and does no more', async () => {
    await show()
    act(() => button('Read it').focus())
    keyDown('Enter')
    for (let i = 0; i < 3; i++) keyDown('Enter', { repeat: true })
    keyUp('Enter')
    expect(card()).toBeTruthy()
  })

  it('is text: no HTML of it runs, there is no picture, and an address is no link', async () => {
    await show()
    await press('Read it')
    expect(card().textContent).toContain('<img src=x onerror=alert(1)>')
    expect(card().textContent).toContain('[the page](https://example.com/x)')
    expect(card().querySelectorAll('img, a, script, iframe')).toHaveLength(0)
    for (const words of ['The goal.', 'Open questions', 'Which folder?']) expect(card().textContent).toContain(words)
  })

  // jsdom has no widths: that nothing is out of sight is looked at in the preview, at 420 px.
  it('a block of code and a table are wrapped: what stands far to the right would be approved unseen', () => {
    const css = readFileSync(join(import.meta.dirname, '../../src/renderer/src/styles/plan.css'), 'utf8')
    const pre = [...css.matchAll(/^\.plan-body pre \{([^}]*)\}/gm)].map((m) => m[1]).join()
    expect(pre).toMatch(/white-space: pre-wrap;/)
    expect(pre).toMatch(/overflow-wrap: anywhere;/)
    expect(pre).not.toMatch(/overflow(-x)?:/)
  })

  it('without steps it is shown whole, with one place for a comment', async () => {
    await show(plan({ text: 'Rename the flag.' }))
    expect(screen.getByText('Claude has a plan for you')).toBeTruthy()
    await press('Read it')
    expect(screen.getAllByRole('button', { name: /^Comment/ }).map((b) => b.getAttribute('aria-label'))).toEqual(['Comment on the whole plan'])
  })

  it('says that its end is missing, and that characters were taken out', async () => {
    await show(plan({ isCut: true, hadHidden: true }))
    await press('Read it')
    expect(card().textContent).toContain('its end is missing')
    expect(card().textContent).toContain('hidden characters')
  })
})

describe('a comment', () => {
  it('is saved with each letter, stands under its step, and can be changed and removed, all with the keyboard', async () => {
    await show()
    await press('Read it')
    await press('Comment on step 1')
    expect(document.activeElement).toBe(field())
    expect(field().getAttribute('aria-label')).toBe('Your comment on step 1')
    await write('match')
    await write('match parts')
    expect(saved.map((c) => [c.planId, c.step, c.text])).toEqual([['plan-1', 1, 'match'], ['plan-1', 1, 'match parts']])
    expect(new Set(saved.map((c) => c.id)).size).toBe(1)
    await press('Done')
    expect(document.activeElement).toBe(button('Edit your comment on step 1'))
    expect(card().querySelector('[data-place="1"] .plan-comment')?.textContent).toContain('You: match parts')
    await press('Edit your comment on step 1')
    expect(field().value).toBe('match parts')
    await press('Done')
    await press('Remove your comment on step 1')
    expect(document.activeElement).toBe(button('Comment on step 1'))
    expect(now.comments).toEqual([])
  })

  it('that cannot be saved stays in its field, with the reason', async () => {
    await show()
    await press('Read it')
    await press('Comment on the whole plan')
    answer = { ok: false, reason: 'Your comment could not be saved.' }
    await write('keep me')
    await press('Done')
    expect(field().value).toBe('keep me')
    expect(screen.getByRole('alert').textContent).toBe('Your comment could not be saved.')
  })

  it('whose removal cannot be saved: the card says so', async () => {
    await show()
    await press('Read it')
    await press('Comment on step 1')
    await write('x')
    await press('Done')
    answer = { ok: false, reason: 'Your comment could not be saved.' }
    await press('Remove your comment on step 1')
    expect(screen.getByRole('alert').textContent).toBe('Your comment could not be saved.')
  })

  it('stays when the plan is closed, and the line says that it is not sent', async () => {
    await show()
    await press('Read it')
    await press('Comment on step 2')
    await write('two')
    change({ state: 'closed' })
    expect(field().value).toBe('two')
    expect(within(card()).getByRole('status').textContent).toBe('This plan is no longer open. Your comment is not sent.')
    await press(/Why/, 'tab')
    expect(screen.getByText("Claude's plan is no longer open. Your comment is not sent.")).toBeTruthy()
  })

  it('on an earlier version stands at the step with the same title, and says where it was written', async () => {
    await show()
    await press('Read it')
    await press('Comment on step 2')
    await write('two')
    change({ id: 'plan-2', version: 2, text: '## Steps\n1. **New**\n2. **Write the script**\n3. **Write the test**' })
    const at = card().querySelector('[data-place="3"]')!
    expect(at.textContent).toContain('You: two')
    expect(at.textContent).toContain('Written on version 1, "Write the test". Not sent.')
    // The field that had the keyboard is gone with the old card. Nothing that answers has it now.
    expect(document.activeElement).toBe(card())
  })
})

describe('answering', () => {
  const ASK = 'Approve, ask before each edit'
  const EDIT = 'Approve, edit without asking'
  /** The plan stands there for a moment before it can be approved. */
  const waitMs = (ms: number): void => act(() => void vi.advanceTimersByTime(ms))
  const open = async (p?: TicketPlan): Promise<void> => {
    await show(p)
    await press('Read it')
    waitMs(1000)
  }
  beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))

  it.each([[ASK, 'ask'], [EDIT, 'edit']] as const)('"%s" approves the plan on screen, and the keyboard goes to the card and into no terminal', async (name, how) => {
    await open()
    await press(name)
    expect(approve.mock.calls).toEqual([['t', 'plan-1', how]])
    expect(within(card()).getByRole('status').textContent).toBe('Your approval is on its way to Claude Code.')
    expect(screen.queryByRole('button', { name: /^(Approve|Send)/ })).toBeNull()
    expect(document.activeElement).toBe(card())
    change({ state: 'approved' })
    expect(within(card()).getByRole('status').textContent).toBe('Approved.')
  })

  it('a plan that has just come cannot be approved: the click was on its way to what stood there before', async () => {
    await open()
    expect(button(ASK).disabled).toBe(false)
    change({ id: 'plan-2', version: 2, text: '1. Delete all\n2. Done' })
    expect([button(ASK).disabled, button(EDIT).disabled]).toEqual([true, true])
    await press(ASK)
    waitMs(900)
    await press(EDIT)
    expect(approve).not.toHaveBeenCalled()
    waitMs(100)
    await press(EDIT)
    expect(approve.mock.calls).toEqual([['t', 'plan-2', 'edit']])
  })

  it('the later clicks of a double click answer nothing', async () => {
    await open()
    await act(async () => void fireEvent.click(button(ASK), { detail: 2 }))
    expect(approve).not.toHaveBeenCalled()
  })

  it('a key that is still down when the button gets the keyboard answers nothing', async () => {
    await open()
    act(() => button(ASK).focus())
    keyDown('Enter', { repeat: true })
    expect(approve).not.toHaveBeenCalled()
    await act(async () => keyDown('Enter'))
    expect(approve).toHaveBeenCalledTimes(1)
  })

  it('when a new plan takes the place of one whose button has the keyboard, no button that answers has it, and a held Enter does nothing', async () => {
    await open()
    act(() => button(EDIT).focus())
    change({ id: 'plan-2', version: 2 })
    waitMs(1000)
    expect(document.activeElement).toBe(card())
    keyDown('Enter', { repeat: true })
    keyDown('Enter')
    expect(approve).not.toHaveBeenCalled()
  })

  it('while a comment is not sent, both are off and it says why, also while it is being written or could not be saved', async () => {
    await open()
    await press('Comment on step 1')
    expect(button(ASK).disabled).toBe(false)
    answer = { ok: false, reason: 'Your comment could not be saved.' }
    await write('no')
    expect([button(ASK).disabled, button(EDIT).disabled, button('Send 1 comment').disabled]).toEqual([true, true, true])
    expect(screen.getByText('Send or remove your comment first.')).toBeTruthy()
    answer = { ok: true }
    await write('no, wait')
    expect([button(ASK).disabled, button('Send 1 comment').disabled]).toEqual([true, false])
    await write('')
    expect(button(ASK).disabled).toBe(false)
  })

  it('sends the comments of this plan with one click, and they stand beside the next version', async () => {
    await open()
    await press('Comment on step 1')
    await write('match parts')
    await press('Done')
    await press('Send 1 comment')
    expect(sendBack.mock.calls).toEqual([['t', 'plan-1']])
    // Whatever the ticket's status says until Claude goes on.
    expect(within(card()).getByText('Sent. Claude is changing the plan.')).toBeTruthy()
    expect(document.activeElement).toBe(card())
    change({ id: 'plan-2', version: 2, state: 'open' })
    expect(card().querySelector('[data-place="1"]')?.textContent).toContain('You said: match parts')
    waitMs(1000)
    expect(button(ASK).disabled).toBe(false)
    expect(button('Send comments').disabled).toBe(true)
  })

  it('asks before it sends a comment that was written on an older version, and the button names it', async () => {
    const old = { id: 'c', planId: 'plan-1', version: 1, step: 2, title: 'Write the test', text: 'no', at: 1 }
    await open(plan({ id: 'plan-2', version: 2, text: '1. **Look**\n2. **Deploy**', comments: [old] }))
    expect(card().textContent).toContain('Written on version 1, "Write the test". Not sent.')
    const [first, sure] = ['Send 1 comment from version 1', 'Yes, send 1 comment from version 1']
    await press(first)
    expect(sendBack).not.toHaveBeenCalled()
    expect(screen.getByText('1 comment was written on version 1. Does it still fit this plan?')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull()
    // The keyboard is where it was: neither a held Enter nor the second click of a double click is the answer.
    expect(document.activeElement).toBe(button(sure))
    keyDown('Enter', { repeat: true })
    await act(async () => void fireEvent.click(button(sure), { detail: 2 }))
    expect(sendBack).not.toHaveBeenCalled()
    await press('Not yet')
    expect(document.activeElement).toBe(button(first))
    expect([button(ASK).disabled, button(EDIT).disabled]).toEqual([true, true])
    // A comment of this version beside it: the button says how many are older.
    await press('Comment on step 1')
    await write('new')
    await press('Done')
    await press('Send 2 comments, 1 from version 1')
    expect(sendBack).not.toHaveBeenCalled()
    await press('Yes, send 2 comments, 1 from version 1')
    expect(sendBack.mock.calls).toEqual([['t', 'plan-2']])
  })

  it('asks again when a comment of an older version has changed since', async () => {
    const old = { id: 'c', planId: 'plan-1', version: 1, step: 2, title: 'Write the test', text: 'no', at: 1 }
    await open(plan({ id: 'plan-3', version: 3, comments: [old] }))
    await press('Send 1 comment from version 1')
    change({ comments: [old, { ...old, id: 'd', planId: 'plan-2', version: 2 }] })
    expect(screen.queryByText(/Does it still fit/)).toBeNull()
    await press('Send 2 comments from versions 1 and 2')
    expect(sendBack).not.toHaveBeenCalled()
    expect(screen.getByText('2 comments were written on versions 1 and 2. Do they still fit this plan?')).toBeTruthy()
  })

  it('"You said" can be sent again, as Claude may never have heard it', async () => {
    const said = { id: 'c', planId: 'plan-1', version: 1, step: 1, title: 'Write the script', text: 'no rm', at: 1, sentWith: 'plan-1' }
    const unsend = vi.fn<TdApi['plans']['unsend']>(async () => (tell((now = { ...now, comments: [{ ...said, sentWith: undefined }] })), { ok: true }))
    await show(plan({ id: 'plan-2', version: 2, comments: [said] }), { unsend })
    await press('Read it')
    waitMs(1000)
    expect(button(ASK).disabled).toBe(false)
    await press('Send your comment on step 1 again')
    expect(unsend.mock.calls).toEqual([['t', 'c']])
    expect(card().textContent).toContain('You: no rm')
    expect(document.activeElement).toBe(button('Edit your comment on step 1'))
    expect(button(ASK).disabled).toBe(true)
    expect(button('Send 1 comment from version 1').disabled).toBe(false)
    // While it is on its way there is nothing to send again.
    change({ state: 'sent', comments: [{ ...said, sentWith: 'plan-2' }] })
    expect(screen.queryByRole('button', { name: /again$/ })).toBeNull()
  })

  it('what main says of comments that it sent stands on the card', async () => {
    sendBack.mockImplementation(async () => (tell((now = { ...now, state: 'sent' })), { ok: true, note: 'They may be about older words.' }))
    await open()
    await press('Comment on step 1')
    await write('x')
    await press('Send 1 comment')
    expect(screen.getByText('They may be about older words.').getAttribute('role')).toBe('status')
  })

  it('a refusal is said, and nothing is lost', async () => {
    approve.mockResolvedValue({ ok: false, reason: 'This plan is no longer open. Look in the terminal.' })
    await open()
    await press(ASK)
    expect(screen.getByRole('alert').textContent).toBe('This plan is no longer open. Look in the terminal.')
  })

  it.each([[{ noCopy: true }, 'main folder'], [{ isCut: true }, 'not see all']])('a plan that is %j can be sent back here, and approved in the terminal only', async (over, why) => {
    await open(plan(over))
    expect(screen.queryByRole('button', { name: /^Approve/ })).toBeNull()
    expect(card().textContent).toContain(why)
    expect(button('Send comments')).toBeTruthy()
  })

  it('a plan that is closed has no buttons that answer', async () => {
    await open(plan({ state: 'open' }))
    change({ state: 'closed' })
    expect(screen.queryByRole('button', { name: /^(Approve|Send)/ })).toBeNull()
    expect(within(card()).getByRole('status').textContent).toBe('This plan is no longer open.')
  })
})

describe('the way out through the terminal', () => {
  const written = { id: 'c', planId: 'plan-1', version: 1, step: 1, title: 'Write the script', text: 'x', at: 1 }
  const PUT = 'Put your comment into the terminal'

  it('stands on a plan that is closed with a comment that is not sent, and the keyboard goes along', async () => {
    const toTerminal = vi.fn<TdApi['plans']['toTerminal']>(async () => (tell((now = { ...now, isTyped: true, comments: [{ ...written, sentWith: 'plan-1' }] })), { ok: true }))
    await show(plan({ comments: [written] }), { toTerminal })
    act(() => useUi.setState({ terminalCollapsed: true }))
    byUser.current = false
    await press('Read it')
    expect(screen.queryByRole('button', { name: PUT })).toBeNull()
    change({ state: 'closed' })
    await press(PUT)
    expect(toTerminal.mock.calls).toEqual([['t', 'plan-1']])
    expect(byUser.current).toEqual({ ticketId: 't' })
    expect(within(card()).getByRole('status').textContent).toBe('Your comments are in the terminal. Press Enter there to send them.')
    expect(screen.queryByRole('button', { name: PUT })).toBeNull()
  })

  it('a refusal is said on the card, and the keyboard stays there', async () => {
    await show(plan({ comments: [written], state: 'closed' }), { toTerminal: async () => ({ ok: false, reason: 'Resume the session first. Your comments stay here.' }) })
    byUser.current = false
    await press('Read it')
    await press(PUT)
    expect(screen.getByRole('alert').textContent).toBe('Resume the session first. Your comments stay here.')
    expect(byUser.current).toBe(false)
  })

  it('comments that Claude made no new plan of can go there too', async () => {
    await show(plan({ state: 'unanswered', comments: [{ ...written, sentWith: 'plan-1' }] }))
    expect(screen.getByText('Claude has ended its turn without a new plan.')).toBeTruthy()
    await press('Read it')
    expect(button(PUT)).toBeTruthy()
  })
})
