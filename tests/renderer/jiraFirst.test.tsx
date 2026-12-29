// "Create a Jira ticket first": what is read and when, what goes out and by which press, and what stands there after each answer. With the app's own
// place for the dialog beside the page that opened it, as the page goes with its row.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BranchFound } from '@shared/branchForm'
import type { IssueForResult, TdApi } from '@shared/ipc'
import type { IssueFor, JiraForm, NewIssueRequest } from '@shared/newTicket'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { getApi, setApi } from '../../src/renderer/src/api'
import { ownWindow } from '../../src/renderer/src/popout/ownWindow'
import { useUi } from '../../src/renderer/src/store'
import { CreateJiraButton, JiraFirstDialogs } from '../../src/renderer/src/tickets/JiraFirstDialogs'
import { openJiraFlow, resetJiraFirst } from '../../src/renderer/src/tickets/jiraFlow'
import { resetJoined, useJoins } from '../../src/renderer/src/tickets/joinTickets'
import { onNewTicketNews } from '../../src/renderer/src/tickets/newTicketStore'
import { TicketActions } from '../../src/renderer/src/tickets/TicketActions'
import { asks, slackLink, slackTicket, SENT } from '../shared/slackTickets'

const NOW = Date.parse('2026-12-29T10:00:00Z')
const SITE = 'example.atlassian.net'
const LINK = slackLink(SENT, 'C0CHAN02')
const FORM: JiraForm = { type: { id: '3', name: 'Task' }, fields: [], unknown: [], readAt: 7 }
const slack = (over: Partial<Ticket> = {}): Ticket => slackTicket([asks('Ann Poe', 'Can you look at the refunds?')], { channelId: 'C0CHAN02', permalink: LINK }, { id: 'slack-2', key: 'SLACK-2', permissionMode: 'plan', ...over })
const jira = (n: number, over: Partial<Ticket> = {}): Ticket => ({ id: `id-${n}`, source: 'jira', key: `SHOP-${n}`, title: 'Refund of printed cards', url: `https://${SITE}/browse/SHOP-${n}`, createdAt: n, updatedAt: n, done: false, ...over })
const doubt = (over: object = {}): Ticket => ({ id: 'my-5', source: 'manual', key: 'MY-5', title: 'Refund', createdAt: 5, updatedAt: 5, done: false, jiraNew: { site: SITE, key: 'SHOP', title: 'Refund', at: 5, isOpen: true, for: 'slack-2', ...over } })

let end: (r: IssueForResult) => Promise<void>
const waitsForMain = (): Promise<IssueForResult> => new Promise((resolve) => (end = (r) => act(async () => resolve(r))))
const createIssueFor = vi.fn<(r: NewIssueRequest, it: IssueFor) => Promise<IssueForResult>>(waitsForMain)
const lookForIssueFor = vi.fn<(it: IssueFor) => Promise<IssueForResult>>(waitsForMain)
const [issueWay, issueTypes, issueForm, start, openLink] = [vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn(async () => undefined)]
let news: string[]
let off: () => void

/** What main tells of the two before it answers. */
const nowJoined = (lead: Ticket, other: Ticket): void => act(() => {
  useUi.getState().upsertTicket(lead)
  useUi.getState().upsertTicket({ ...other, joinedTo: lead.id })
})
const click = (el: HTMLElement): Promise<void> => act(async () => void fireEvent.click(el))
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name })
const tick = (): HTMLInputElement => screen.getByRole('checkbox', { name: /^Create a Jira ticket first/ })
const field = (name: RegExp): HTMLInputElement => screen.getByRole('textbox', { name })
const later = (ms = 600): void => void vi.setSystemTime(Date.now() + ms)
/** The page of whatever ticket has the row, with its Start and its dialogs, as in the app. */
function Page() {
  const row = useUi((s) => s.tickets['slack-2'] ?? s.tickets['id-241'])
  return (
    <>
      {row && <TicketActions key={row.id} ticket={row} className="x" />}
      {row && <CreateJiraButton ticket={row} />}
      <JiraFirstDialogs />
    </>
  )
}

async function show(ticket = slack()): Promise<void> {
  act(() => useUi.getState().setTickets([ticket, jira(1)]))
  render(<Page />)
  await click(button('Start'))
}
/** The tick, and a title: half a second later all could go. */
async function fill(title = 'Refund of printed cards'): Promise<void> {
  await click(tick())
  fireEvent.change(field(/^Title/), { target: { value: title } })
  later()
}
const dialog = (): string => screen.getByRole('dialog').getAttribute('aria-label')!

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  localStorage.clear()
  resetJiraFirst()
  resetJoined()
  useUi.setState(useUi.getInitialState(), true)
  news = []
  off = onNewTicketNews((text) => news.push(text))
  for (const f of [createIssueFor, lookForIssueFor, openLink]) f.mockClear()
  issueWay.mockReset().mockResolvedValue({ ok: true, via: 'claude', projects: [{ site: SITE, key: 'SHOP' }, { site: SITE, key: 'PAY' }] })
  issueTypes.mockReset().mockResolvedValue({ ok: true, types: [FORM.type], readAt: 7 })
  issueForm.mockReset().mockResolvedValue({ ok: true, form: FORM })
  start.mockReset().mockImplementation(async (id: string) => useUi.getState().tickets[id])
  setApi({
    settings: { read: async () => ({ ...defaultSettings, repos: [{ path: '/demo/app', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }, { path: '/demo/shop', jiraProjectKeys: ['SHOP'], branchTemplate: '{key}-{title}' }] }), repoProblems: async () => ({}) },
    tickets: { start },
    newTicket: { issueWay, issueTypes, issueForm, createIssueFor, lookForIssueFor },
    system: { openLink }
  } as unknown as TdApi)
})
afterEach(() => {
  off()
  cleanup()
  setApi(null)
  ownWindow.setState({ face: 'app' })
  vi.useRealTimers()
})

describe('the tick', () => {
  it('is never set by itself, and nothing is asked before it is: then the project that most tickets have, whatever was chosen last', async () => {
    localStorage.setItem('td.newIssue', JSON.stringify({ project: { site: SITE, key: 'PAY' }, typeId: {}, values: {} }))
    await show()
    expect([tick().checked, issueWay.mock.calls.length, issueTypes.mock.calls.length]).toEqual([false, 0, 0])
    await click(tick())
    expect((screen.getByLabelText('Project') as HTMLSelectElement).value).toBe(`${SITE} SHOP`)
    expect([field(/^Title/).value, field(/^Description/).value]).toEqual(['', `From Slack: ${LINK}`])
    expect(screen.getByText('Others can read it in Jira.')).toBeTruthy()
    // The rest is one line, with the repo of that project.
    expect(screen.queryByLabelText('Repository')).toBeNull()
    expect(screen.getByText(/^Then: new branch by the key, with a plan first, in \/demo\/shop\./)).toBeTruthy()
    await click(button('Change how Claude starts'))
    expect((screen.getByLabelText('Repository') as HTMLSelectElement).value).toBe('/demo/shop')
    expect(screen.queryByLabelText('Branch name')).toBeNull()
  })

  it('is not there for one that has a Jira ticket in its row, for somebody without Jira, nor in a window of its own', async () => {
    act(() => useUi.getState().setTickets([slack({ joinedTo: 'id-1' }), jira(1), slack({ id: 'x', key: 'SLACK-9' })]))
    render(<CreateJiraButton ticket={useUi.getState().tickets['id-1']!} />)
    expect(screen.queryByRole('button')).toBeNull()
    cleanup()
    for (const [face, others] of [['app', []], ['ticket', [jira(1)]]] as const) {
      useUi.setState(useUi.getInitialState(), true)
      ownWindow.setState({ face })
      act(() => useUi.getState().setTickets([slack(), ...others]))
      render(<Page />)
      await click(button('Start'))
      expect([screen.queryByRole('checkbox', { name: /Jira/ }), screen.queryByRole('button', { name: /Jira/ })]).toEqual([null, null])
      cleanup()
    }
  })

  it('a branch that gets its name from the key has nothing below it that is said of a name, also where the team has a form', async () => {
    const found: BranchFound = { form: { key: 'first', folders: [], upper: true, keyJoin: '-', wordJoin: '-', title: true }, match: 36, of: 40 }
    setApi({ ...getApi(), branches: { forms: async () => ({ '/demo/shop': found, '/demo/app': found }), onChanged: () => () => undefined } } as unknown as TdApi)
    await show({ id: 'slack-2', source: 'manual', key: 'MY-2', title: 'Refund', createdAt: 1, updatedAt: 1, done: false })
    await click(tick())
    await click(button('Change how Claude starts'))
    expect(screen.getByText('The new branch gets its name from the key, once Jira has made the ticket.')).toBeTruthy()
    expect(screen.queryByText(/^As your team does it/)).toBeNull()
    await click(tick())
    expect(screen.getByText(/^As your team does it/)).toBeTruthy()
  })

  it('"Put the message in" adds it in quotes with who wrote it, once', async () => {
    await show()
    await click(tick())
    await click(button('Put the message in'))
    expect(field(/^Description/).value).toBe(`From Slack: ${LINK}\n\nAnn Poe wrote:\n> Can you look at the refunds?`)
    await click(button('The message is in'))
    expect(field(/^Description/).value.match(/Ann Poe/g)).toHaveLength(1)
  })
})

describe('the two presses', () => {
  it('the first sends what stands there and starts nothing; then it is the Start dialog of the issue, with a branch by its key', async () => {
    await show()
    await fill()
    await click(button(/^Create in Jira/))
    expect(createIssueFor.mock.calls).toEqual([[{ project: { site: SITE, key: 'SHOP' }, typeId: '3', readAt: 7, title: 'Refund of printed cards', description: `From Slack: ${LINK}`, values: {}, todo: false }, { ticketId: 'slack-2' }]])
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(button(/^Creating in Jira/).getAttribute('aria-busy')).toBe('true')
    await click(button(/^Creating in Jira/))
    expect(createIssueFor).toHaveBeenCalledOnce()
    const made = jira(241, { madeFor: 'slack-2' })
    nowJoined(made, slack())
    // The page is that of the issue by now, and the dialog is still there.
    await end({ ok: true, ticket: made, joined: { lead: made.id, n: 1 } })
    expect(dialog()).toBe('Start SHOP-241')
    expect(screen.getByText(/SHOP-241 is in Jira, and joined with SLACK-2\./)).toBeTruthy()
    expect((screen.getByLabelText('Branch name') as HTMLInputElement).value).toBe('shop-241-refund-of-printed-cards')
    expect(useJoins.getState().last).toMatchObject({ n: 1, words: 'SLACK-2 is joined to SHOP-241.' })
    // The second half of a double click is no Start.
    await click(within('Start'))
    expect(start).not.toHaveBeenCalled()
    later()
    await click(within('Start'))
    expect(start).toHaveBeenCalledExactlyOnceWith(made.id, { mode: 'new-branch', repoPath: '/demo/shop', branch: 'shop-241-refund-of-printed-cards', plan: true })
  })
  const within = (name: string): HTMLButtonElement => [...screen.getByRole('dialog').querySelectorAll('button')].find((b) => b.textContent!.trim() === name)!

  it('Enter in a field sends nothing and starts nothing, ⌘Enter creates; nothing goes right after the tick or without a title', async () => {
    await show()
    await click(tick())
    fireEvent.submit(field(/^Title/).form!)
    await click(button(/^Create in Jira/))
    later()
    await click(button(/^Create in Jira/))
    expect(screen.getByText('Write a title first.')).toBeTruthy()
    fireEvent.change(field(/^Title/), { target: { value: 'Refund' } })
    fireEvent.submit(field(/^Title/).form!)
    const keys = { ctrlKey: true }
    fireEvent.keyDown(field(/^Title/), { key: 'Enter', ...keys, repeat: true })
    expect([createIssueFor.mock.calls.length, start.mock.calls.length]).toEqual([0, 0])
    await act(async () => void fireEvent.keyDown(field(/^Title/), { key: 'Enter', ...keys }))
    expect([createIssueFor.mock.calls.length, start.mock.calls.length]).toEqual([1, 0])
  })

  it('closed in between nothing is lost, nothing opens by itself, and the app says what came of it', async () => {
    await show()
    await fill()
    await click(button(/^Create in Jira/))
    await click(button('Close'))
    const made = jira(241, { madeFor: 'slack-2' })
    nowJoined(made, slack())
    await end({ ok: true, ticket: made, joined: { lead: made.id, n: 1 } })
    expect([screen.queryByRole('dialog'), news]).toEqual([null, ['SHOP-241 is in Jira, and joined with SLACK-2.']])
  })

  it('a ticket that has a folder already leads, and the dialog says so before the press', async () => {
    const own = slack({ worktreePath: '/x/SLACK-2', branch: 'slack-2-old', repoPath: '/demo/app' })
    await show(own)
    await fill()
    expect(screen.getByText(/SLACK-2 leads, as it has a folder already\. Its branch keeps its name\. Nothing goes to Jira before you press\./)).toBeTruthy()
    await click(button(/^Create in Jira/))
    expect(createIssueFor.mock.calls[0]![1]).toEqual({ ticketId: 'slack-2', leads: 'slack-2' })
    const made = jira(241)
    nowJoined(own, made)
    await end({ ok: true, ticket: made, joined: { lead: 'slack-2', n: 1 } })
    expect(dialog()).toBe('Start SLACK-2')
  })
})

describe('Jira does not do it', () => {
  it('refused: its reason, all stays, and with the tick taken out "Start" is that of today', async () => {
    await show()
    await fill()
    await click(button(/^Create in Jira/))
    await end({ ok: false, reason: 'Jira did not take it: Summary is too short.' })
    expect(screen.getByRole('alert').textContent).toBe('Jira did not take it: Summary is too short.')
    expect(field(/^Title/).value).toBe('Refund of printed cards')
    later()
    await click(tick())
    later()
    expect((screen.getByLabelText('Branch name') as HTMLInputElement).value).toMatch(/^slack-2/)
    await click([...screen.getByRole('dialog').querySelectorAll('button')].at(-1)!)
    expect(start.mock.calls[0]![0]).toBe('slack-2')
  })

  it('refused while it was closed: the app says so, and the dialog still has all of it', async () => {
    await show()
    await fill()
    await click(button(/^Create in Jira/))
    await click(button('Close'))
    // Opened again meanwhile it says so, and the tick is not set by itself.
    await click(button('Start'))
    expect([tick().checked, tick().disabled]).toEqual([false, false])
    expect(screen.getByText('Jira is still asked for it. The tick shows how far that is.')).toBeTruthy()
    await click(button('Cancel'))
    await end({ ok: false, reason: 'Jira did not take it: No.' })
    expect(news).toEqual(['Jira did not take it: No. What you filled in is still in the dialog of SLACK-2.'])
    await click(button('Start'))
    expect(tick().checked).toBe(false)
    await click(tick())
    expect(field(/^Title/).value).toBe('Refund of printed cards')
  })

  it('no answer: "Look again", or "Start without it" with what stands there; opened again it does not offer a second one', async () => {
    await show()
    await fill()
    await click(button(/^Create in Jira/))
    act(() => useUi.getState().upsertTicket(doubt()))
    await end({ ok: false, reason: 'Jira may have made it. No answer.', ticket: doubt() })
    expect(screen.getByText('Jira has not answered. The ticket may be there.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /^Create in Jira/ })).toBeNull()
    expect(document.activeElement).toBe(button('Look again'))
    // It stands where the press was, half a second ago.
    await click(button('Start without it'))
    await click(button('Look again'))
    expect([start.mock.calls, lookForIssueFor.mock.calls]).toEqual([[], []])
    expect(screen.getByText(/^Without it: new branch slack-2\S*, with a plan first, in \/demo\/shop\./)).toBeTruthy()
    later()
    await click(button('Look again'))
    expect(lookForIssueFor.mock.calls).toEqual([[{ ticketId: 'slack-2' }]])
    await end({ ok: false, reason: 'The app does not find it.', ticket: doubt() })
    expect(screen.getByText('The app does not find it.')).toBeTruthy()
    later()
    await click(button('Start without it'))
    expect(start.mock.calls).toEqual([['slack-2', { mode: 'new-branch', repoPath: '/demo/shop', branch: expect.stringMatching(/^slack-2/) }]])
    expect(createIssueFor).toHaveBeenCalledOnce()
  })

  it('it may be one that was there before: the page of the ticket that waits asks', async () => {
    await show()
    act(() => useUi.getState().upsertTicket(doubt({ maybe: ['SHOP-9'] })))
    expect(screen.getByText('Jira has not answered, and the ticket may be there: MY-5 waits for it.')).toBeTruthy()
    await click(tick())
    expect(screen.getByText('Jira has SHOP-9 with this title. Say on the page of MY-5 whether it is that one.')).toBeTruthy()
    expect(issueWay).not.toHaveBeenCalled()
    later()
    await click(button('Open MY-5'))
    expect(useUi.getState().selectedId).toBe('my-5')
  })

  it('it is there and not joined, as another press came between: that is said, and "Join" makes no second one', async () => {
    await show()
    await fill()
    await click(button(/^Create in Jira/))
    const made = jira(241, { madeFor: 'slack-2' })
    act(() => {
      useUi.getState().upsertTicket(made)
      useUi.getState().upsertTicket(slack({ sessionId: 's' }))
    })
    await end({ ok: true, ticket: made, joined: { refused: 'SLACK-2 leads, as it has the session. That is new.' } })
    expect(screen.getByText(/SHOP-241 is in Jira, and not joined with SLACK-2\./)).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('SLACK-2 leads')
    later()
    await click(button('Join'))
    expect(lookForIssueFor.mock.calls).toEqual([[{ ticketId: 'slack-2', leads: 'slack-2' }]])
    expect(createIssueFor).toHaveBeenCalledOnce()
  })

  it('a field that the app cannot fill in: Jira itself', async () => {
    issueForm.mockResolvedValue({ ok: true, form: { ...FORM, unknown: ['Sprint goal'] } })
    await show()
    await fill()
    await click(button('Open in Jira'))
    expect([openLink.mock.calls, createIssueFor.mock.calls]).toEqual([[[`https://${SITE}/browse/SHOP`]], []])
  })
})

describe('on the page', () => {
  it('makes the issue alone: a session goes on leading, that is said before, and nothing asks to start', async () => {
    const begun = slack({ sessionId: 's', worktreePath: '/x', branch: 'slack-2' })
    act(() => useUi.getState().setTickets([begun, jira(1)]))
    render(<Page />)
    await click(button('Create a Jira ticket for SLACK-2'))
    expect(dialog()).toBe('Create a Jira ticket')
    expect(screen.getByText(/^The two become one row\. SLACK-2 leads, as it has the session\. Its branch keeps its name\. Claude hears of the key only by a text/)).toBeTruthy()
    fireEvent.change(field(/^Title/), { target: { value: 'Refund' } })
    later()
    await click(button(/^Create in Jira/))
    const made = jira(241)
    nowJoined(begun, made)
    await end({ ok: true, ticket: made, joined: { lead: 'slack-2', n: 1 } })
    expect([screen.queryByRole('dialog'), useUi.getState().selectedId, start.mock.calls]).toEqual([null, 'slack-2', []])
    expect(screen.queryByRole('button', { name: /^Create a Jira ticket/ })).toBeNull()
  })

  it('two tickets have each their own form', async () => {
    act(() => useUi.getState().setTickets([slack(), slack({ id: 'slack-3', key: 'SLACK-3' }), jira(1)]))
    render(<JiraFirstDialogs />)
    await act(async () => openJiraFlow({ ticketId: 'slack-2', is: 'page' }))
    fireEvent.change(field(/^Title/), { target: { value: 'Mine' } })
    await act(async () => openJiraFlow({ ticketId: 'slack-3', is: 'page' }))
    expect(field(/^Title/).value).toBe('')
  })
})

describe('the branches of the repo and the keys that the thread names', () => {
  const found: BranchFound = { form: { key: 'first', folders: [], upper: true, keyJoin: '-', wordJoin: '-', title: true }, match: 7, of: 10 }
  const HINT = '7 in 10 branches here begin with the Jira key.'
  const join = vi.fn()
  const names = (text: string): Ticket => slack({ slack: { ...slack().slack!, messages: [asks('Ann Poe', text)] } })
  const branchName = (): string => (screen.getByLabelText('Branch name') as HTMLInputElement).value
  const withApi = (over: object = {}): void => setApi({ ...getApi(), branches: { forms: async () => ({ '/demo/shop': found, '/demo/app': found }), onChanged: () => () => undefined }, joined: { join, look: vi.fn(async () => []) }, ...over } as unknown as TdApi)
  /** With the repos and their forms read, and the window settled. */
  async function open(ticket: Ticket, others: Ticket[] = []): Promise<void> {
    act(() => useUi.getState().setTickets([ticket, jira(1), ...others]))
    render(<Page />)
    await click(button('Start'))
    later()
  }
  beforeEach(() => {
    join.mockReset().mockResolvedValue({ lead: 'id-198', n: 1 })
    withApi()
  })

  it('says below the tick how branches begin here, only while the tick is out, and ticks nothing', async () => {
    await open(slack())
    expect(screen.getByText(HINT)).toBeTruthy()
    expect(tick().checked).toBe(false)
    expect(tick().getAttribute('aria-describedby')).toBe(screen.getByText(HINT).id)
    await click(tick())
    expect(screen.queryByText(HINT)).toBeNull()
  })

  it('says nothing of it where names have no key, and does not say it twice for a ticket whose name has the form', async () => {
    withApi({ branches: { forms: async () => ({ '/demo/shop': { ...found, form: { ...found.form, key: 'none' } }, '/demo/app': { ...found, form: { ...found.form, key: 'none' } } }), onChanged: () => () => undefined } })
    await open(slack())
    expect(screen.queryByText(/branches here/i)).toBeNull()
    cleanup()
    withApi()
    useUi.setState(useUi.getInitialState(), true)
    await show({ id: 'slack-2', source: 'manual', key: 'MY-2', title: 'Refund', createdAt: 1, updatedAt: 1, done: false })
    expect(screen.getAllByText(/7 in 10 branches here/)).toHaveLength(1)
  })

  it('"Use SHOP-198" joins the two, says before who leads, and goes on as the Start window of that one', async () => {
    const lead = jira(198)
    let answer: (r: object) => void
    join.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    await open(names('See SHOP-198, please'), [lead])
    expect(screen.getByText('The thread names SHOP-198.')).toBeTruthy()
    const use = button('Use SHOP-198')
    expect([use.type, use.getAttribute('aria-describedby') !== null]).toEqual(['button', true])
    expect(screen.getByText(/SHOP-198 leads, as it is the one from Jira\./)).toBeTruthy()
    // A key that is held down was pressed for something else.
    expect(fireEvent.keyDown(use, { key: 'Enter', repeat: true })).toBe(false)
    expect(join).not.toHaveBeenCalled()
    await click(use)
    expect(join).toHaveBeenCalledExactlyOnceWith('slack-2', 'id-198', 'id-198', [])
    nowJoined(lead, names('See SHOP-198, please'))
    await act(async () => answer({ lead: 'id-198', n: 1 }))
    expect(dialog()).toBe('Start SHOP-198')
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(screen.getByText(/SLACK-2 is joined with SHOP-198\./)).toBeTruthy()
    expect(tick).toThrow()
    expect(start).not.toHaveBeenCalled()
    expect(useJoins.getState().last).toMatchObject({ words: 'SLACK-2 is joined to SHOP-198.' })
  })

  it('a row that would change its folder is said beside the button, and the press joins all the same', async () => {
    useUi.setState({ ownFolders: [{ id: 'f1', name: 'Checkout', madeAt: 1, conversations: [] }] })
    await open(names('SHOP-198'), [jira(198, { inFolder: 'f1' })])
    expect(screen.getByText(/The row stands in the folder Checkout from then on\./)).toBeTruthy()
    await click(button('Use SHOP-198'))
    expect(join).toHaveBeenCalledOnce()
  })

  it('a join that is refused says why and leaves the window', async () => {
    join.mockResolvedValue({ refused: 'It is gone.' })
    await open(names('SHOP-198'), [jira(198)])
    await click(button('Use SHOP-198'))
    expect(screen.getByRole('alert').textContent).toBe('It is gone.')
    expect(dialog()).toBe('Start SLACK-2')
  })

  it('where Claude has worked, the press opens "Join with …" with that ticket chosen, and joins nothing', async () => {
    await open(names('SHOP-198'), [jira(198, { sessionId: 'abc', worktreePath: '/w' })])
    await click(button('Use SHOP-198'))
    expect(join).not.toHaveBeenCalled()
    expect(dialog()).toBe('Join with …')
    expect(screen.getByRole('option', { selected: true }).textContent).toContain('SHOP-198')
    expect(screen.getByTestId('who-leads').textContent).toContain('SHOP-198 leads')
    later()
    await click(button('Join'))
    expect(join).toHaveBeenCalledOnce()
    // Its session goes on: its page, and no window that would begin a new conversation.
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('for one that the app does not have, or that is done, only the branch takes the key, and the window says so before', async () => {
    await open(names('SHOP-7 is done, see SHOP-300'), [jira(7, { done: true })])
    expect(screen.getByText('The thread names SHOP-300.')).toBeTruthy()
    expect(screen.getByText('The branch gets SHOP-300. The two are not joined.')).toBeTruthy()
    expect(screen.getByText('SHOP-7 is done. The branch gets SHOP-7. The two are not joined.')).toBeTruthy()
    await click(button('Use SHOP-300'))
    expect(branchName()).toMatch(/^SHOP-300-\d{4}-\d\d-\d\d$/)
    expect(button('Use SHOP-300').getAttribute('aria-pressed')).toBe('true')
    expect([join.mock.calls.length, createIssueFor.mock.calls.length, start.mock.calls.length]).toEqual([0, 0, 0])
    // A second press gives the suggestion back.
    await click(button('Use SHOP-300'))
    expect(branchName()).toMatch(/^slack-2-/)
    // Without a new branch there is no name to give it to.
    await click(screen.getByRole('radio', { name: /^No repo copy/ }))
    expect(screen.queryByRole('button', { name: /^Use SHOP/ })).toBeNull()
  })

  it('a ticket made here gets the key in the form of the team, and the newest three keys have a button', async () => {
    await open({ id: 'slack-2', source: 'manual', key: 'TD-2', title: 'Refund cards', createdAt: 1, updatedAt: 1, done: false, slack: names('SHOP-5 SHOP-6 SHOP-7 SHOP-8').slack! })
    expect(screen.getAllByRole('button', { name: /^Use / }).map((b) => b.textContent)).toEqual(['Use SHOP-5', 'Use SHOP-6', 'Use SHOP-7'])
    await click(button('Use SHOP-6'))
    expect(branchName()).toBe('SHOP-6-refund-cards')
  })
})
