// "From a Claude Code session" in New ticket, and what the window says of a ticket whose folder is the user's own.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { OpenSession, OpenSessions, TakeOverResult } from '@shared/newTicket'
import type { TakenOver, Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { TicketHeader } from '../../src/renderer/src/dashboard/TicketHeader'
import { TicketLines } from '../../src/renderer/src/dashboard/TicketLines'
import { ChangesTab } from '../../src/renderer/src/dashboard/changes/ChangesTab'
import { ChangeView } from '../../src/renderer/src/dashboard/change/ChangeView'
import { AllCode } from '../../src/renderer/src/dashboard/AllCode'
import { selectStatus, useUi } from '../../src/renderer/src/store'
import { problemInBar, problemNotice, StartProblemView } from '../../src/renderer/src/terminal/StartProblemView'
import { TerminalCover } from '../../src/renderer/src/terminal/TerminalCover'
import { NewTicketDialog } from '../../src/renderer/src/tickets/NewTicketDialog'
import { resetNewTicket } from '../../src/renderer/src/tickets/newTicketStore'
import { StartDialog } from '../../src/renderer/src/tickets/StartDialog'
import { fakeMemory } from './memoryFake'

const NOW = new Date(2026, 11, 28, 15, 0).getTime()
const [A, B, C] = ['1', '2', '3'].map((n) => `${n.repeat(8)}-2222-4222-8222-222222222222`) as [string, string, string]
const LIST: OpenSession[] = [
  { sessionId: A, name: 'faster checkout', folder: '/work/web-shop', since: NOW - 3_600_000, status: 'busy' },
  { sessionId: B, name: 'tidy the notes', folder: '/work/notes', since: NOW - 26 * 3_600_000, status: 'idle' },
  { sessionId: C, name: 'long job', folder: '/work/api', since: NOW - 60_000, isInBackground: true }
]
const SAYS = 'Still open in another terminal. Close it there, then press Resume.'
const taken = (over: Partial<Ticket> = {}): Ticket => ({
  id: 'x', source: 'manual', key: 'TD-9', title: 'faster checkout', repoPath: '/work/web-shop', worktreePath: '/work/web-shop', branch: 'main', startMode: 'taken-over', sessionId: A,
  takenOver: { at: NOW, folder: '/work/web-shop', place: 'main' }, createdAt: NOW, updatedAt: NOW, done: false, ...over
})

const sessions = vi.fn<() => Promise<OpenSessions>>()
const takeOver = vi.fn<(id: string) => Promise<TakeOverResult>>()
const put = vi.fn(async () => ({ ticket: { ...taken(), inFolder: 'own-1' }, folder: 'own-1', folders: [] }))
const resume = vi.fn<(id: string) => Promise<Ticket>>(async () => taken())
const onClose = vi.fn<() => void>()
const settle = (): Promise<void> => act(async () => undefined)

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  localStorage.clear()
  resetNewTicket()
  useUi.setState(useUi.getInitialState(), true)
  sessions.mockReset().mockResolvedValue({ ok: true, sessions: LIST, isWhole: true })
  takeOver.mockReset().mockResolvedValue({ ok: true, ticket: taken(), says: SAYS })
  resume.mockClear()
  onClose.mockClear()
  setApi({
    memory: fakeMemory(),
    folders: { put },
    newTicket: { sessions, takeOver, issueWay: async () => ({ ok: false, reason: 'No Jira.' }), noteWay: async () => ({ ok: false, reason: 'No Slack.' }) },
    tickets: { resume, portOpen: async () => false },
    settings: { read: async () => ({ repos: [] }), repoProblems: async () => ({}) },
    diff: { list: async () => ({ kind: 'empty', reason: 'no-worktree', why: '/work/notes is not a git repository.' }), notes: async () => ({ ticketId: 'x', comments: [], texts: {}, reviews: [] }), onNotes: () => () => undefined },
    graph: { change: async () => ({ kind: 'empty', reason: 'no-worktree', why: '/work/notes is not a git repository.' }), impact: async () => ({ kind: 'empty', reason: 'no-worktree', why: '/work/notes is not a git repository.' }), onBuilt: () => () => undefined },
    summary: { read: async () => null },
    system: { openLink: async () => undefined, onNotice: () => () => undefined },
    terminal: { prefillPending: async () => false }
  } as unknown as TdApi)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.useRealTimers()
})

describe('the way in New ticket', () => {
  const open = async (): Promise<void> => {
    render(<NewTicketDialog onClose={onClose} />)
    await settle()
  }
  const pick = async (): Promise<void> => {
    fireEvent.click(screen.getByRole('radio', { name: 'From a Claude Code session' }))
    await settle()
    vi.setSystemTime(Date.now() + 1000)
  }
  const rows = (): HTMLElement[] => within(screen.getByRole('list', { name: 'Sessions' })).getAllByRole('button')

  it('asks Claude Code only once it is picked, and again only by "Look again"', async () => {
    await open()
    expect(sessions).not.toHaveBeenCalled()
    await pick()
    expect(sessions).toHaveBeenCalledTimes(1)
    vi.setSystemTime(Date.now() + 600_000)
    act(() => void window.dispatchEvent(new Event('focus')))
    await settle()
    expect(sessions).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }))
    await settle()
    expect(sessions).toHaveBeenCalledTimes(2)
  })

  it('lists the name, the folder, since when, and whether it is at work; the fields for a new one are not there', async () => {
    await open()
    await pick()
    expect(rows().map((r) => r.textContent)).toEqual(['faster checkout/work/web-shopSince 14:00 · At work', 'tidy the notes/work/notesSince yesterday, 13:00 · At rest', 'long job/work/apiSince 14:59 · In the background'].map((t) => expect.stringMatching(new RegExp(t.replace(/[/.]/g, '.').replace('yesterday', '.*'), 'i')) as string))
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Create ticket' })).toBeNull()
    expect(screen.getByText(/A press makes a ticket/)).toBeTruthy()
  })

  it('a press makes the ticket, shows it, and says there what to do before a Resume', async () => {
    await open()
    await pick()
    fireEvent.click(rows()[0]!)
    await settle()
    expect(takeOver.mock.calls).toEqual([[A]])
    const s = useUi.getState()
    expect([s.selectedId, s.tickets['x']?.key, s.startProblem['x']]).toEqual(['x', 'TD-9', { message: SAYS }])
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('from the menu of a folder it goes in there, and "Leave it out of there" keeps the keyboard in the dialog', async () => {
    render(<NewTicketDialog folder={{ id: 'own-1', name: 'Payments' }} onClose={onClose} />)
    await settle()
    await pick()
    fireEvent.click(rows()[0]!)
    await settle()
    expect(put.mock.calls).toEqual([['x', { folder: 'own-1' }, false]])
    expect(onClose).toHaveBeenCalledTimes(1)
    cleanup()
    render(<NewTicketDialog folder={{ id: 'own-1', name: 'Payments' }} onClose={onClose} />)
    await settle()
    await pick()
    fireEvent.click(screen.getByRole('button', { name: 'Leave it out of there' }))
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'From a Claude Code session' }))
  })

  it('says nothing to do when it is over there already', async () => {
    takeOver.mockResolvedValue({ ok: true, ticket: taken() })
    await open()
    await pick()
    fireEvent.click(rows()[0]!)
    await settle()
    expect(useUi.getState().startProblem).toEqual({})
  })

  it('says before he closes one that Claude Code made in a worktree what can become of that, and nothing of it otherwise', async () => {
    const KEEP = /If Claude Code asks, keep the worktree\. It removes one without changes by itself\./
    await open()
    await pick()
    expect(screen.queryByText(KEEP)).toBeNull()
    sessions.mockResolvedValue({ ok: true, isWhole: true, sessions: [{ ...LIST[0]!, folder: '/work/web-shop/.claude/worktrees/brave-fox' }] })
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }))
    await settle()
    // Who made it cannot be read off its place: the app's own folders and those of the user can lie there too.
    expect(screen.getByText(KEEP).textContent).toBe('One of these works in .claude/worktrees, where Claude Code makes its own worktrees. If Claude Code asks, keep the worktree. It removes one without changes by itself.')
  })

  it('takes one press, and none in the moment in which the list comes under the pointer', async () => {
    let answer: (r: TakeOverResult) => void = () => undefined
    takeOver.mockImplementation(() => new Promise((r) => (answer = r)))
    await open()
    fireEvent.click(screen.getByRole('radio', { name: 'From a Claude Code session' }))
    await settle()
    fireEvent.click(rows()[0]!)
    expect(takeOver).not.toHaveBeenCalled()
    vi.setSystemTime(Date.now() + 1000)
    fireEvent.click(rows()[0]!)
    fireEvent.click(rows()[0]!)
    fireEvent.click(rows()[1]!)
    expect(takeOver).toHaveBeenCalledTimes(1)
    await act(async () => answer({ ok: false, reason: 'This session works in the folder of A. One folder has one session, so go on with that ticket.' }))
    expect(screen.getByRole('alert').textContent).toContain('works in the folder of A')
    expect(onClose).not.toHaveBeenCalled()
    fireEvent.click(rows()[1]!)
    expect(takeOver).toHaveBeenCalledTimes(2)
  })

  it('says why there is no list, that there is none, and that some are missing', async () => {
    sessions.mockResolvedValue({ ok: false, reason: 'It cannot list its sessions. Update Claude Code, then look again.' })
    await open()
    await pick()
    expect(screen.getByRole('alert').textContent).toBe('It cannot list its sessions. Update Claude Code, then look again.')
    sessions.mockResolvedValue({ ok: true, sessions: [], isWhole: true })
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }))
    await settle()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText('Claude Code knows of no session that has no ticket yet.')).toBeTruthy()
    sessions.mockResolvedValue({ ok: true, sessions: LIST, isWhole: false })
    fireEvent.click(screen.getByRole('button', { name: 'Look again' }))
    await settle()
    expect(screen.getByText('Claude Code lists some that this version of the app cannot read.')).toBeTruthy()
  })

  it('an answer that comes when another way is picked, or the dialog is closed, changes nothing', async () => {
    let answer: (r: OpenSessions) => void = () => undefined
    sessions.mockImplementation(() => new Promise((r) => (answer = r)))
    await open()
    fireEvent.click(screen.getByRole('radio', { name: 'From a Claude Code session' }))
    await settle()
    expect(screen.getByText('Asking Claude Code…')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'Only here' }))
    await act(async () => answer({ ok: true, sessions: LIST, isWhole: true }))
    expect(screen.queryByRole('list', { name: 'Sessions' })).toBeNull()
    expect(screen.getByRole('textbox', { name: 'Title' })).toBeTruthy()
  })
})

describe('the page of such a ticket', () => {
  const show = (t: Ticket, running = false): void => {
    useUi.getState().setTickets([t])
    useUi.setState({ running: running ? ['x'] : [], selectedId: 'x' })
    render(
      <>
        <TicketHeader ticket={t} />
        <TicketLines ticket={t} />
      </>
    )
  }
  /** Below the title: what is so. */
  const line = (): string | undefined => document.querySelector('.taken-over')?.textContent ?? undefined
  /** Among the lines under the header: what the user is to do. */
  const asks = (): string | undefined => document.querySelector('.elsewhere-line')?.textContent ?? undefined
  const ASKS = 'Close this session in its terminal, then press Resume here.'

  it.each([
    ['main', 'In your main folder.'],
    ['worktree', 'In your own worktree.'],
    ['none', 'In a folder without a repo.']
  ] as const)('says where it works: %s', async (place, words) => {
    show(taken({ takenOver: { at: NOW, folder: '/work/web-shop', place } }))
    await settle()
    expect([line(), asks()]).toEqual([`${words} Taken over at 15:00.`, ASKS])
  })

  it('says that the tabs begin there, once it has been here', async () => {
    useUi.getState().setEvents('x', [{ kind: 'session-launched', at: NOW, sessionId: A, mode: 'resume' }])
    show(taken(), true)
    await settle()
    expect(line()).toBe('In your main folder. Taken over at 15:00. The tabs show only what came after. The whole conversation is in the terminal.')
    expect(asks()).toBeUndefined()
  })

  it('says of a worktree that Claude Code made what to do before he closes it, and of no other one', async () => {
    const folder = '/work/web-shop/.claude/worktrees/brave-fox'
    show(taken({ worktreePath: folder, takenOver: { at: NOW, folder, place: 'worktree' } }))
    await settle()
    expect(line()).toBe('In your own worktree. Taken over at 15:00.')
    expect(asks()).toBe(`${ASKS} If Claude Code asks, keep the worktree. It removes one without changes by itself.`)
  })

  it('goes without what a newer version has written in another way', async () => {
    show(taken({ takenOver: { at: 'tomorrow', folder: '/work/web-shop', place: 'submodule' } as unknown as TakenOver }))
    await settle()
    expect([line(), asks()]).toEqual(['In your own folder. Taken over.', ASKS])
  })

  it('says none of it once the ticket was started anew in a folder of the app', async () => {
    show(taken({ startMode: 'new-branch', worktreePath: '/work/web-shop/.claude/worktrees/TD-9' }))
    await settle()
    expect([line(), asks()]).toEqual([undefined, undefined])
  })

  it('has not ended when it was never here', () => {
    useUi.getState().setTickets([taken()])
    useUi.setState({ running: [] })
    expect(selectStatus(useUi.getState(), 'x')).toBe('not-started')
    useUi.getState().setEvents('x', [{ kind: 'session-launched', at: NOW, sessionId: A, mode: 'resume' }])
    expect(selectStatus(useUi.getState(), 'x')).toBe('ended')
  })

  it.each([
    ['the changes', () => <ChangesTab ticketId="x" />],
    ['what a change does', () => <ChangeView ticketId="x" />],
    ['all code', () => <AllCode ticketId="x" />]
  ])('without a repo %s say so in one sentence, and never that it has not begun', async (_what, tab) => {
    vi.useRealTimers()
    vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
    useUi.getState().setTickets([taken({ worktreePath: '/work/notes', repoPath: undefined })])
    useUi.setState({ selectedId: 'x' })
    render(tab())
    await waitFor(() => expect(screen.getByText('/work/notes is not a git repository.')).toBeTruthy())
    // There is no branch either.
    expect(screen.queryByRole('button', { name: /this ticket.s branch/ })).toBeNull()
    expect(document.body.textContent).not.toMatch(/hasn.t started|has begun|Start it/)
    vi.unstubAllGlobals()
  })
})

describe('a Resume that has to wait', () => {
  const view = (message: string): void => void render(<StartProblemView ticket={taken()} problem={{ message }} />)
  it.each([SAYS, 'Still running in the background of Claude Code. Stop it there, then press Resume.', 'Nobody can tell whether this conversation is still open in another terminal. x If you have closed it there, press Resume again.'])('is no failure, and its button is called as the words say: %s', (message) => {
    view(message)
    expect(document.querySelector('.term-problem-title')!.textContent).toBe('Not resumed yet')
    fireEvent.click(screen.getByRole('button', { name: 'Resume' }))
    expect(resume).toHaveBeenCalledWith('x')
    expect(problemInBar({ message })).toBe('Not resumed yet. Open to see why.')
    expect(problemNotice('TD-9', { message })).toBe(`TD-9: ${message}`)
  })
  it('a key that is held down, or the second half of a double click, is no answer to what has just been said', () => {
    view(SAYS)
    const button = screen.getByRole('button', { name: 'Resume' })
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false)
    fireEvent.click(button, { detail: 2 })
    expect(resume).not.toHaveBeenCalled()
    fireEvent.click(button, { detail: 1 })
    expect(resume).toHaveBeenCalledTimes(1)
  })
  it('nor is one on Resume in the header, which is there again under the pointer in that moment', async () => {
    useUi.getState().setTickets([taken()])
    useUi.setState({ running: [], selectedId: 'x' })
    render(<TicketHeader ticket={taken()} />)
    await settle()
    const button = screen.getByRole('button', { name: 'Resume' })
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false)
    fireEvent.click(button, { detail: 2 })
    expect(resume).not.toHaveBeenCalled()
    fireEvent.click(button, { detail: 1 })
    await settle()
    expect(resume).toHaveBeenCalledTimes(1)
  })
  it('nor on the one that lies over the terminal of a session that is over', () => {
    useUi.setState({ running: [] })
    render(<TerminalCover ticket={taken()} />)
    const button = screen.getByRole('button', { name: 'Resume' })
    expect(fireEvent.keyDown(button, { key: 'Enter', repeat: true })).toBe(false)
    fireEvent.click(button, { detail: 2 })
    expect(resume).not.toHaveBeenCalled()
    fireEvent.click(button, { detail: 1 })
    expect(resume).toHaveBeenCalledTimes(1)
  })
  it('another failure is one as before', () => {
    view('No disk')
    expect(document.querySelector('.term-problem-title')!.textContent).toBe("Couldn't resume")
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})

describe('starting it anew', () => {
  it('begins with a new branch, never with the one that is open in his own folder', async () => {
    vi.useRealTimers()
    render(<StartDialog ticket={taken({ takenOver: { at: NOW, folder: '/work/web-shop', place: 'main' } })} onClose={onClose} />)
    await settle()
    expect((screen.getByRole('radio', { name: /^New branch/ }) as HTMLInputElement).checked).toBe(true)
    expect(screen.getByLabelText<HTMLInputElement>('Branch name').value).toBe('td-9-faster-checkout')
  })
})
