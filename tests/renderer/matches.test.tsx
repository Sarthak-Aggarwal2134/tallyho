// Tickets that look like the same work, in the window: when the question may open over whatever somebody is doing, what a press does, the quiet line on a
// page, and Settings. What is asked about is main's to say; here the preview stands in for it.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import type { TdApi } from '@shared/ipc'
import type { MatchView } from '@shared/matches'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { resetMatches, useMatches } from '../../src/renderer/src/matches/matchStore'
import { tourStore } from '../../src/renderer/src/onboarding/useTour'
import { createPreviewApi, type PreviewOptions } from '../../src/renderer/src/preview/previewApi'
import { MatchesField } from '../../src/renderer/src/settings/MatchesField'
import { useUi } from '../../src/renderer/src/store'
import { resetJoined } from '../../src/renderer/src/tickets/joinTickets'
import { questionStore } from '../../src/renderer/src/watcher/slackQuestion'

// xterm needs a real canvas; nothing here looks inside the terminal.
vi.mock('@xterm/xterm', () => ({
  Terminal: class {
    cols = 80
    rows = 24
    options: Record<string, unknown> = {}
    attachCustomWheelEventHandler(): void {}
    buffer = { active: { type: 'normal' } }
    hasSelection(): boolean {
      return false
    }
    loadAddon(): void {}
    open(): void {}
    write(): void {}
    onData(): void {}
    onKey(): void {}
    focus(): void {}
    blur(): void {}
    dispose(): void {}
  }
}))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: class { fit(): void {} } }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const TITLE = 'These look like the same work'
let api: TdApi
let hasFocus = true
let asked: MockInstance<TdApi['matches']['asked']>
let apart: MockInstance<TdApi['matches']['keepApart']>
let join: MockInstance<TdApi['joined']['join']>
const question = (): HTMLElement | null => screen.queryByRole('dialog', { name: TITLE })
const later = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const press = (name: string | RegExp): Promise<void> => act(async () => void fireEvent.click(within(question()!).getByRole('button', { name })))
const group = (n: number): HTMLElement => within(question()!).getAllByRole('group')[n]!

async function open(options: PreviewOptions = {}, change: (view: MatchView) => MatchView = (v) => v): Promise<void> {
  api = createPreviewApi({ inboxDelayMs: 0, matches: true, ...options })
  const { view, onChanged } = api.matches
  api.matches.onChanged = (cb) => onChanged((v) => cb(change(v)))
  api.matches.view = async () => change(await view())
  asked = vi.spyOn(api.matches, 'asked')
  apart = vi.spyOn(api.matches, 'keepApart')
  join = vi.spyOn(api.joined, 'join')
  setApi(api)
  await act(async () => void render(<App />))
  await later(10)
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  useUi.setState(useUi.getInitialState(), true)
  resetMatches()
  resetJoined()
  tourStore.setState({ open: false, step: 0, autoStarted: false })
  questionStore.setState({ open: false })
  sessionStorage.clear()
  hasFocus = true
  vi.spyOn(document, 'hasFocus').mockImplementation(() => hasFocus)
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the question', () => {
  it('has all that is new, each group with why and who would lead, and main hears at once that it was asked', async () => {
    await open()
    expect(within(group(0)).getAllByRole('checkbox')).toHaveLength(3)
    expect(group(0).textContent).toContain('Why: all name SHOP-236')
    expect(group(0).textContent).toContain('SHOP-236 leads, as it is the one from Jira.')
    expect(group(1).textContent).toContain('Claude: both about refund mails that come a day late')
    expect(within(group(1)).queryAllByRole('checkbox')).toHaveLength(0)
    expect(asked).toHaveBeenCalledExactlyOnceWith([['SHOP-236', 'demo-joined-408', 'demo-joined-410'], ['demo-match-late', 'demo-match-mail']])
    // The keyboard is on no answer.
    expect(document.activeElement).toBe(question())
  })

  it('"Join" joins those that are ticked with one call, and keeps apart what was left out', async () => {
    await open()
    await later(1100)
    await act(async () => void fireEvent.click(within(group(0)).getByRole('checkbox', { name: /SLACK-410/ })))
    await press('Join: SHOP-236 and SLACK-408')
    await later(10)
    expect(join).toHaveBeenCalledExactlyOnceWith('SHOP-236', 'demo-joined-408', 'SHOP-236', [])
    expect(apart).toHaveBeenCalledExactlyOnceWith([['demo-joined-410', 'SHOP-236']])
    expect(question()!.textContent).toContain('SLACK-408 is joined to SHOP-236.')
    await press(/^Keep apart: SHOP-251/)
    await later(10)
    expect(apart).toHaveBeenLastCalledWith([['demo-match-late', 'demo-match-mail']])
    expect(question()).toBeNull()
  })

  it('three with one press', async () => {
    await open()
    await later(1100)
    await press(/^Join: SHOP-236, SLACK-408/)
    await later(10)
    expect(join).toHaveBeenCalledExactlyOnceWith('SHOP-236', 'demo-joined-408', 'SHOP-236', ['demo-joined-410'])
    expect(apart).not.toHaveBeenCalled()
  })

  it('two answers on their way, the second one saved first: both count, and it closes once', async () => {
    await open()
    await later(1100)
    const ends: Array<() => void> = []
    apart.mockImplementation(() => new Promise<void>((r) => ends.push(r)))
    await press(/^Keep apart: SHOP-236/)
    await press(/^Keep apart: SHOP-251/)
    await act(async () => ends[1]!())
    expect(within(question()!).queryByRole('button', { name: /^Join: SHOP-251/ })).toBeNull()
    await act(async () => ends[0]!())
    await later(10)
    expect(question()).toBeNull()
  })

  it('the keyboard goes to the words of an answer, and Escape still closes', async () => {
    await open()
    await later(1100)
    within(question()!).getByRole('button', { name: /^Keep apart: SHOP-236/ }).focus()
    await press(/^Keep apart: SHOP-236/)
    await later(10)
    expect(document.activeElement!.textContent).toMatch(/^Kept apart\./)
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    await later(10)
    expect(question()).toBeNull()
  })

  it('what was left out can be ticked again when another one of the group is done meanwhile', async () => {
    await open()
    await later(1100)
    const box = (): HTMLElement => within(group(0)).getByRole('checkbox', { name: /SLACK-410/ })
    await act(async () => void fireEvent.click(box()))
    await act(async () => useUi.getState().upsertTicket({ ...useUi.getState().tickets['demo-joined-408']!, done: true }))
    await act(async () => void fireEvent.click(box()))
    await press('Join: SHOP-236 and SLACK-410')
    await later(10)
    expect(join).toHaveBeenCalledExactlyOnceWith('SHOP-236', 'demo-joined-410', 'SHOP-236', [])
  })

  it('says when what was left out could not be noted, and stays until that is read', async () => {
    await open()
    await later(1100)
    await press(/^Keep apart: SHOP-251/)
    apart.mockRejectedValue(new Error('The disk is full.'))
    await act(async () => void fireEvent.click(within(group(0)).getByRole('checkbox', { name: /SLACK-410/ })))
    await press('Join: SHOP-236 and SLACK-408')
    await later(10)
    expect(question()!.textContent).toContain('SLACK-408 is joined to SHOP-236.')
    expect(within(question()!).getByRole('alert').textContent).toBe('SLACK-410 is not kept apart for good. That could not be saved: The disk is full.')
    await press('Close')
    expect(question()).toBeNull()
  })

  it('a join that failed half way says so, also when what it left joined has no row of its own', async () => {
    await open()
    await later(1100)
    const words = 'A file could not be written. SLACK-408 and SLACK-410 are still joined to SHOP-236. “Undo” takes that back.'
    join.mockImplementation(async () => {
      for (const id of ['demo-joined-408', 'demo-joined-410']) useUi.getState().upsertTicket({ ...useUi.getState().tickets[id]!, joinedTo: 'SHOP-236' })
      return { refused: words, still: { lead: 'SHOP-236', n: 1, ids: ['demo-joined-408', 'demo-joined-410'] } }
    })
    await press(/^Join: SHOP-236, SLACK-408/)
    await later(10)
    expect(within(question()!).getByRole('alert').textContent).toBe(words)
  })

  it('a press in its first second, meant for something else, does nothing', async () => {
    await open()
    await press(/^Join: SHOP-236/)
    expect(join).not.toHaveBeenCalled()
    fireEvent.keyDown(question()!, { key: 'Escape' })
    expect(question()).not.toBeNull()
  })

  it('Escape is "Later": nothing is joined or kept apart, and it does not come again', async () => {
    await open()
    await later(1100)
    fireEvent.keyDown(question()!, { key: 'Escape' })
    await later(60_000)
    expect(question()).toBeNull()
    expect([join.mock.calls.length, apart.mock.calls.length, asked.mock.calls.length]).toEqual([0, 0, 1])
  })

  it('a day later what is new comes in another one, and not before, also when main did not hear of the first', async () => {
    await open({}, (v) => ({ ...v, mayAskAt: 0, question: [{ ids: ['demo-match-late', 'demo-match-mail'], among: ['demo-match-late', 'demo-match-mail'], why: 'both name X', by: 'rule' }] }))
    await later(1100)
    fireEvent.keyDown(question()!, { key: 'Escape' })
    await later(23 * 60 * 60_000)
    expect([question(), asked.mock.calls.length]).toEqual([null, 1])
    await later(61 * 60_000)
    expect(question()).not.toBeNull()
  }, 60_000)

  it('not before main says, not behind another window, not while somebody types or Claude asks something', async () => {
    await open({}, (v) => ({ ...v, mayAskAt: Date.now() + 60_000 }))
    await later(50_000)
    expect(question()).toBeNull()
    hasFocus = false
    await later(20_000)
    expect(question()).toBeNull()
    fireEvent.keyDown(window, { key: 'a' })
    hasFocus = true
    await later(2000)
    expect(question()).toBeNull()
    await later(3000)
    expect(question()).not.toBeNull()
  })

  it('not while Claude waits for an answer, and not before the one about Slack', async () => {
    await open({ questions: 'kinds' })
    await later(5000)
    expect(question()).toBeNull()
    cleanup()
    resetMatches()
    await open({ asks: true })
    await later(5000)
    expect(question()).toBeNull()
  })

  it('never when nobody can note that it was asked', async () => {
    await open({}, (v) => ({ ...v, mayAskAt: null }))
    await later(5000)
    expect(question()).toBeNull()
  })

  it('shows three groups at most, and says how many more there are', async () => {
    await open({}, (v) => ({ ...v, question: [...v.question, ...v.question.map((g) => ({ ...g, ids: g.ids.toReversed() })), v.question[0]!] }))
    expect(within(question()!).getAllByRole('group')).toHaveLength(3)
    expect(question()!.textContent).toContain('2 more look like that')
    expect(asked.mock.calls[0]![0]).toHaveLength(5)
  })
})

describe('the line on a page', () => {
  const line = (): HTMLElement | null => document.querySelector('.match-line')
  async function page(id: string): Promise<void> {
    await open({}, (v) => ({ ...v, question: [] }))
    await act(async () => useUi.getState().select(id))
    await later(10)
  }
  it('says the same and opens the question, whose first press counts', async () => {
    await page('demo-match-template')
    expect(line()!.textContent).toContain('Maybe the same work as SHOP-251. Claude: both about the mails after a refund.')
    await act(async () => void fireEvent.click(within(line()!).getByRole('button', { name: 'Join … SHOP-251' })))
    expect(asked).not.toHaveBeenCalled()
    // Never on "Keep apart", which is for good.
    expect(document.activeElement!.getAttribute('aria-label')).toMatch(/^Join: SHOP-2/)
    await press(/^Join: SHOP-2/)
    await later(10)
    expect(join).toHaveBeenCalledOnce()
    expect(question()).toBeNull()
  })
  it('"Keep apart" takes it away on both pages', async () => {
    await page('demo-match-template')
    await act(async () => void fireEvent.click(within(line()!).getByRole('button', { name: 'Keep apart from SHOP-251' })))
    await later(10)
    expect(apart).toHaveBeenCalledExactlyOnceWith([['demo-match-template', 'demo-match-late']])
    expect(line()).toBeNull()
  })
})

describe('Claude has worked in two of them', () => {
  it('"Keep both" answers the question: nothing is joined, and each has the other beside it', async () => {
    await open({ matches: true, joined: 'both' }, (v) => ({ ...v, question: [{ ids: ['SHOP-236', 'demo-joined-412'], why: 'both name SHOP-236', by: 'rule', among: ['SHOP-236', 'demo-joined-412'] }] }))
    const keep = vi.spyOn(api.joined, 'keepBoth')
    await later(1100)
    await press(/^Keep both: /)
    await later(10)
    expect([keep.mock.calls, join.mock.calls]).toEqual([[[['SHOP-236', 'demo-joined-412']]], []])
    expect(question()).toBeNull()
  })
  it('a press before it is clear who can go on says why nothing was joined', async () => {
    await open({ matches: true, joined: 'both' }, (v) => ({ ...v, question: [{ ids: ['SHOP-236', 'demo-joined-412'], why: 'both name SHOP-236', by: 'rule', among: ['SHOP-236', 'demo-joined-412'] }] }))
    vi.spyOn(api.joined, 'look').mockImplementation(async (ids) => ids.map((ticketId) => ({ ticketId, folder: 'own', files: 0, commits: 0, unpushed: 0, ...(ticketId !== 'SHOP-236' && { busy: ['works'] as const }) })))
    await later(1100)
    await act(async () => useUi.getState().setRunning(['SHOP-236']))
    await later(10)
    fireEvent.click(within(question()!).getByRole('radio', { name: /SHOP-236/ }))
    await press(/^Join: /)
    await later(10)
    expect(join).not.toHaveBeenCalled()
    expect(within(question()!).getByRole('alert').textContent).toBe('Answer first who goes on, and what becomes of a session that is at work.')
  })
  it('the question says who goes on, whose session is paused, and joins with that', async () => {
    await open({ matches: true, joined: 'both' }, (v) => ({ ...v, question: [{ ids: ['SHOP-236', 'demo-joined-412'], why: 'both name SHOP-236', by: 'rule', among: ['SHOP-236', 'demo-joined-412'] }] }))
    const its = within(question()!)
    const radio = (name: RegExp): HTMLInputElement => its.getByRole('radio', { name })
    // It has opened by itself just now: a press was meant for something else.
    fireEvent.click(radio(/SLACK-412/))
    expect(radio(/SHOP-236/).checked).toBe(true)
    await later(1100)
    fireEvent.click(radio(/SLACK-412/))
    expect(question()!.textContent).toContain('SHOP-236 hands over what it knows, and its session is paused.')
    await press(/^Join: /)
    await later(10)
    expect(join).toHaveBeenCalledExactlyOnceWith('SHOP-236', 'demo-joined-412', 'demo-joined-412', [], { pauses: ['SHOP-236'], endsNow: [] })
  })
})

describe('Settings', () => {
  it('a switch that says what is sent and what it uses, and "Look now"', async () => {
    api = createPreviewApi({ inboxDelayMs: 0, matches: true })
    setApi(api)
    const look = vi.spyOn(api.matches, 'lookNow')
    useUi.setState({ settings: await api.settings.read() })
    useMatches.setState({ view: { ...(await api.matches.view()), look: { problem: 'Your Claude limit is reached.' } } })
    render(<MatchesField />)
    const sw = screen.getByRole('switch', { name: 'Look for tickets about the same work', checked: true })
    expect(document.getElementById(sw.getAttribute('aria-describedby')!)!.textContent).toMatch(/by itself at most once an hour.*first 700 characters .* Haiku.*Of Slack and Teams only what you let a check read now.*Claude limit/)
    expect(screen.getByRole('status').textContent).toBe('Your Claude limit is reached. Claude has not looked yet.')
    look.mockResolvedValue({ refused: 'This Mac is offline.' })
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Look now' })))
    expect(screen.getByRole('status').textContent).toContain('This Mac is offline.')
    await act(async () => void fireEvent.click(sw))
    expect((await api.settings.read()).findMatches).toBe(false)
  })
})
