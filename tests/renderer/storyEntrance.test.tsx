/// <reference types="node" />
// The ways to a story that is not there yet: asking Claude for it, and an example.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangedFile } from '@shared/changeImpact'
import type { TdEvent } from '@shared/events'
import { FOLDER_GONE, REFRESH_REFUSED, START_CANCELLED, type ChangeResult, type TdApi } from '@shared/ipc'
import { defaultAppearance, defaultSettings } from '@shared/settings'
import type { ChangeStory, TicketSummary } from '@shared/summary'
import { REFRESH_NOTICE, REFRESH_PROMPT, REFRESH_WITHOUT_COPY } from '@shared/summaryRequest'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { seenStories } from '../../src/renderer/src/dashboard/change/useStory'
import { ChangeView } from '../../src/renderer/src/dashboard/change/ChangeView'
import { summaryAsks } from '../../src/renderer/src/dashboard/summaryAsk'
import { WhyImpactTab } from '../../src/renderer/src/dashboard/WhyImpactTab'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'
import { fakeSide } from './sideFake'

const s = { sessionId: 's' }
const ticket: Ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'Fix it', sessionId: 's', repoPath: '/r', worktreePath: '/r/wt', startMode: 'new-branch', createdAt: 1, updatedAt: 1, done: false }
const file: ChangedFile = { path: 'src/a.ts', state: 'changed', added: 2, removed: 1 }
const answer = (files: ChangedFile[]): ChangeResult => ({ kind: 'ok', files, repo: '/r', graph: { kind: 'none' } })
const field = { short: '' }
const words = (over: Partial<TicketSummary> = {}): TicketSummary => ({ why: field, what: field, sideEffects: field, architecture: field, impact: field, updatedAt: 1, ...over })
const story: ChangeStory = { headline: 'Nothing is lost', scenes: [{ when: 'It fails once', steps: [{ side: 'after', kind: 'again', text: 'It tries again' }] }] }

const ASK = 'Ask Claude for the story'
const AGAIN = 'Ask again'
const WORKING = 'Claude is working. Once it has told the story, it plays here.'
const RESUME = 'Resume and ask Claude'
const QUEUED = 'Queued. It will be typed into the terminal when Claude Code is ready. Press Enter to send it.'

let change: ReturnType<typeof vi.fn>
let read: ReturnType<typeof vi.fn>
let requestRefresh: ReturnType<typeof vi.fn>
let resume: ReturnType<typeof vi.fn>
let prefillPending: ReturnType<typeof vi.fn>
let show: ReturnType<typeof vi.fn>
let listeners: Set<(id: string, text: string) => void>
beforeEach(() => {
  change = vi.fn().mockResolvedValue(answer([file]))
  read = vi.fn().mockResolvedValue(null)
  requestRefresh = vi.fn().mockResolvedValue(undefined)
  resume = vi.fn().mockResolvedValue({ ...ticket, updatedAt: 2 })
  prefillPending = vi.fn().mockResolvedValue(false)
  show = vi.fn()
  listeners = new Set()
  setApi({
    graph: { change },
    summary: { read, requestRefresh },
    tickets: { resume, lookAtFolder: vi.fn().mockRejectedValue(new Error('no')) },
    terminal: { prefillPending },
    popouts: { show },
    system: {
      openFile: vi.fn(),
      onNotice: (cb: (id: string, text: string) => void) => {
        listeners.add(cb)
        return () => void listeners.delete(cb)
      }
    },
    settings: fakeSettings(),
    side: fakeSide()
  } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  useUi.setState({ tickets: { t: ticket }, selectedId: 't', running: ['t'], tab: 'graph', terminalCollapsed: true })
  summaryAsks.setState({}, true)
  seenStories.clear()
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.restoreAllMocks()
})

const settle = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, 5))))
const open = async (): Promise<ReturnType<typeof render>> => {
  const view = render(<ChangeView ticketId="t" />)
  await settle()
  return view
}
const find = (name: string): HTMLButtonElement | null => screen.queryByRole<HTMLButtonElement>('button', { name })
const press = async (name: string): Promise<void> => {
  fireEvent.click(find(name)!)
  await settle()
}
const push = (e: TdEvent): void => act(() => useUi.getState().appendEvent('t', e))
/** The user has sent the request, or something else. */
const sent = (at: number, text = REFRESH_PROMPT): TdEvent => ({ kind: 'prompt', at, ...s, text, fromHelper: false })
const stopped = (): void => act(() => useUi.setState({ running: [] }))

describe('asking for the story while the session runs', () => {
  it.each([null, words(), words({ affected: [] })])('types the request as Refresh does, says so, and opens the terminal', async (summary) => {
    read.mockResolvedValue(summary)
    await open()
    expect(find(RESUME)).toBeNull()
    await press(ASK)
    expect(requestRefresh.mock.calls).toEqual([['t']])
    expect(resume).not.toHaveBeenCalled()
    const note = screen.getByText(QUEUED)
    // The next key is the Enter that sends it, and the button is gone.
    expect(document.activeElement).toBe(note)
    expect(find(ASK)).toBeNull()
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it('leads into the terminal, or to the window that it is in', async () => {
    useUi.setState({ out: ['t'] })
    await open()
    await press(ASK)
    expect(screen.getByText(/Press Enter in its own window to send it\.$/)).toBeTruthy()
    await press('Show its window')
    expect(show).toHaveBeenCalledWith('t')
    act(() => useUi.setState({ out: [] }))
    act(() => useUi.getState().setTerminalCollapsed(true))
    await press('Go to the terminal')
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it('leaves the page of Flip in sight, where the words are', async () => {
    useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultAppearance, layout: 'flip' } }, flipView: 'dashboard' })
    await open()
    await press(ASK)
    expect(useUi.getState().flipView).toBe('dashboard')
    await press('Go to the terminal')
    expect(useUi.getState().flipView).toBe('terminal')
  })

  it('waits while something else is to be typed, and while the session starts', async () => {
    prefillPending.mockResolvedValue(true)
    await open()
    expect(find(ASK)!.disabled).toBe(true)
    cleanup()
    prefillPending.mockResolvedValue(false)
    useUi.setState({ startingSince: { t: 1 } })
    await open()
    expect(find(ASK)!.disabled).toBe(true)
  })

  it('asks once, however often it is pressed', async () => {
    await open()
    const button = find(ASK)!
    fireEvent.click(button)
    fireEvent.click(button)
    await settle()
    expect(requestRefresh).toHaveBeenCalledTimes(1)
  })

  it('says when the request could not be handed over, and can be pressed again', async () => {
    requestRefresh.mockRejectedValueOnce(new Error("Error invoking remote method 'summary:requestRefresh': Error: Session not running"))
    await open()
    await press(ASK)
    expect(screen.getByRole('alert').textContent).toBe("Couldn't ask Claude: Session not running")
    await press(ASK)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByText(QUEUED)).toBeTruthy()
  })

  it('that it failed goes with the session, and does not stand beside the button for a Resume', async () => {
    requestRefresh.mockRejectedValueOnce(new Error('Session not running'))
    await open()
    await press(ASK)
    expect(screen.getByRole('alert')).toBeTruthy()
    stopped()
    expect(find(RESUME)).not.toBeNull()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('takes its words back when the app gave up typing, for this ticket alone, also when nobody looked', async () => {
    const view = await open()
    await press(ASK)
    act(() => listeners.forEach((cb) => cb('other', REFRESH_NOTICE.notTyped)))
    // Nor another word about this one, as that the request of the Testing tab was not typed: this one stands in the prompt.
    act(() => listeners.forEach((cb) => cb('t', "Couldn't type the request to run what is left. Ask for it again once Claude Code is ready.")))
    expect(screen.getByText(QUEUED)).toBeTruthy()
    view.unmount()
    act(() => listeners.forEach((cb) => cb('t', REFRESH_NOTICE.notTyped)))
    await open()
    expect(screen.queryByText(QUEUED)).toBeNull()
    expect(find(ASK)).not.toBeNull()
  })

  it('keeps its words while another tab is open, and has others once the user has sent it, until the turn is over', async () => {
    const view = await open()
    const at = Date.now() + 1000
    await press(ASK)
    view.unmount()
    await open()
    expect(screen.getByText(QUEUED)).toBeTruthy()
    // The turn before it ends, and a helper has a prompt: neither is the user's Enter.
    push({ kind: 'turn-stop', at, ...s, backgroundTasks: [] })
    push({ kind: 'prompt', at: at + 1, ...s, text: 'go', fromHelper: true })
    expect(screen.getByText(QUEUED)).toBeTruthy()
    push(sent(at + 2))
    expect(screen.queryByText(QUEUED)).toBeNull()
    expect(screen.getByText(WORKING)).toBeTruthy()
    expect([find(ASK), find(AGAIN)]).toEqual([null, null])
    push({ kind: 'interrupt', at: at + 3, ...s })
    expect(find(ASK)).not.toBeNull()
  })

  it('another prompt changes nothing, as the request may still stand there, or be lost: "Ask again" is the way on', async () => {
    await open()
    await press(ASK)
    const at = Date.now() + 1000
    push(sent(at, 'fix the typo'))
    push({ kind: 'turn-stop', at: at + 1, ...s, backgroundTasks: [] })
    expect(screen.getByText(QUEUED)).toBeTruthy()
    act(() => useUi.getState().setTerminalCollapsed(true))
    await press(AGAIN)
    expect(requestRefresh).toHaveBeenCalledTimes(2)
    expect(document.activeElement).toBe(screen.getByText(QUEUED))
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it.each([
    ['with words of the user around it', `First this.\n${REFRESH_PROMPT} Thank you.`],
    ['the one without a copy of the repo', REFRESH_WITHOUT_COPY],
    ['with other line ends', REFRESH_PROMPT.replace('then send', 'then\nsend')]
  ])('knows the request in the prompt that was sent: %s', async (_name, text) => {
    await open()
    await press(ASK)
    push(sent(Date.now() + 1000, text))
    expect(screen.getByText(WORKING)).toBeTruthy()
  })

  it('also when it is the first prompt after /clear, which goes on in another conversation', async () => {
    await open()
    await press(ASK)
    const at = Date.now() + 1000
    push({ kind: 'session-end', at, ...s, reason: 'clear' })
    push({ kind: 'session-launched', at: at + 1, sessionId: 's2', mode: 'clear' })
    push(sent(at + 2))
    expect(screen.getByText(WORKING)).toBeTruthy()
  })

  it('cannot be asked again while the app has still to type the first one', async () => {
    await open()
    prefillPending.mockResolvedValue(true)
    await press(ASK)
    expect([find(AGAIN)!.disabled, find(AGAIN)!.title]).toEqual([true, 'Waiting for the terminal to accept the earlier paste'])
    prefillPending.mockResolvedValue(false)
    await waitFor(() => expect(find(AGAIN)!.disabled).toBe(false), { timeout: 3000 })
  })

  it('sent while Claude was at work on something else, it is not over with that turn', async () => {
    const at = Date.now() + 1000
    const end = (n: number): void => push({ kind: 'turn-stop', at: at + n, ...s, backgroundTasks: [] })
    push(sent(5, 'fix the typo'))
    await open()
    await press(ASK)
    push(sent(at))
    expect(screen.getByText(WORKING)).toBeTruthy()
    end(1)
    // Claude may have taken it into that turn, or begin with it now: nobody can tell yet.
    expect(find(ASK)).toBeNull()
    expect(screen.getByText('Claude has the request. Once it has told the story, it plays here.')).toBeTruthy()
    expect(find(AGAIN)).not.toBeNull()
    push({ kind: 'tool-start', at: at + 2, ...s, toolUseId: 'u', tool: 'Skill', input: {} })
    expect(screen.getByText(WORKING)).toBeTruthy()
    end(3)
    expect(find(ASK)).not.toBeNull()
  })

  it('says why when Claude waits for an answer, and drops that once a turn is over', async () => {
    requestRefresh.mockRejectedValueOnce(new Error(`Error invoking remote method 'summary:requestRefresh': Error: ${REFRESH_REFUSED.question}`))
    await open()
    await press(ASK)
    expect(screen.getByRole('alert').textContent).toBe("Couldn't ask Claude: Claude Code may have a question open. Answer it in the terminal first, then ask again.")
    push({ kind: 'turn-stop', at: Date.now() + 1000, ...s, backgroundTasks: [] })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('one request, whoever asked: the button here and Refresh in Why / Impact', () => {
  const both = async (): Promise<{ graph: HTMLElement; why: HTMLElement }> => {
    const [graph, why] = [render(<ChangeView ticketId="t" />).container, render(<WhyImpactTab ticketId="t" />).container]
    await settle()
    return { graph, why }
  }
  const inside = (el: HTMLElement, name: string): HTMLButtonElement | null => within(el).queryByRole<HTMLButtonElement>('button', { name })
  const click = async (el: HTMLElement, name: string): Promise<void> => {
    fireEvent.click(inside(el, name)!)
    await settle()
  }

  // Of an old summary there, with nothing missing in it.
  beforeEach(() => {
    useUi.setState({ events: { t: [{ kind: 'tool-end', at: 5, ...s, toolUseId: 'u', tool: 'Edit' }] } })
    read.mockResolvedValue(words({ ways: [], ideas: [] }))
  })

  it.each(['Refresh', ASK])('after %s neither of them types the sentence once more, and both say what became of it', async (first) => {
    const { graph, why } = await both()
    await click(first === ASK ? graph : why, first)
    for (const el of [graph, why]) {
      expect(within(el).getByText(QUEUED)).toBeTruthy()
      expect([inside(el, ASK), inside(el, 'Refresh')]).toEqual([null, null])
      expect(inside(el, AGAIN)).not.toBeNull()
    }
    expect(requestRefresh).toHaveBeenCalledTimes(1)
    const at = Date.now() + 1000
    push(sent(at))
    expect(within(graph).getByText(WORKING)).toBeTruthy()
    expect(within(why).getByText('Claude is working. Once it has written the summary, it stands here.')).toBeTruthy()
    push({ kind: 'turn-stop', at: at + 1, ...s, backgroundTasks: [] })
    expect(inside(graph, ASK)).not.toBeNull()
    expect(inside(why, 'Refresh')).not.toBeNull()
  })

  it('a refusal stands in both, and a second try from either takes it away', async () => {
    requestRefresh.mockRejectedValueOnce(new Error(REFRESH_REFUSED.question))
    const { graph, why } = await both()
    await click(why, 'Refresh')
    expect(within(why).getByRole('alert').textContent).toBe(REFRESH_REFUSED.question)
    expect(within(graph).getByRole('alert').textContent).toBe(`Couldn't ask Claude: ${REFRESH_REFUSED.question}`)
    await click(graph, ASK)
    expect(screen.queryByRole('alert')).toBeNull()
    expect(within(why).getByText(QUEUED)).toBeTruthy()
  })

  it('that Refresh found no session is said there alone: here the button resumes one', async () => {
    useUi.setState({ running: [] })
    requestRefresh.mockRejectedValue(new Error('Session not running'))
    const { graph, why } = await both()
    await click(why, 'Refresh')
    expect(within(why).getByRole('alert').textContent).toBe('Session not running. Resume it first.')
    expect(within(graph).queryByRole('alert')).toBeNull()
    expect(resume).not.toHaveBeenCalled()
  })

  it('"Ask again" is in Why / Impact too', async () => {
    const { why } = await both()
    await click(why, 'Refresh')
    await click(why, AGAIN)
    expect(requestRefresh).toHaveBeenCalledTimes(2)
  })

  it('a window that was loaded again claims nothing of a request that it does not know', async () => {
    const { graph, why } = await both()
    await click(why, 'Refresh')
    act(() => summaryAsks.setState({}, true))
    expect(screen.queryByText(QUEUED)).toBeNull()
    push(sent(Date.now() + 1000))
    expect(screen.queryByText(WORKING)).toBeNull()
    expect([inside(graph, ASK), inside(why, 'Refresh')]).not.toContain(null)
  })
})

describe('asking for the story when no session runs', () => {
  beforeEach(() => useUi.setState({ running: [] }))

  it('resumes as Resume does, and only then types the request', async () => {
    let up: (t: Ticket) => void = () => undefined
    resume.mockReturnValue(new Promise((r) => (up = r)))
    await open()
    expect(find(ASK)).toBeNull()
    await press(RESUME)
    expect(resume.mock.calls).toEqual([['t']])
    expect(requestRefresh).not.toHaveBeenCalled()
    expect('t' in useUi.getState().startingSince).toBe(true)
    expect(screen.getByText('Resuming. The request is typed into the terminal once Claude Code is ready, and you send it.')).toBeTruthy()
    expect(find(RESUME)).toBeNull()
    act(() => useUi.setState({ running: ['t'] }))
    await act(async () => up(ticket))
    await settle()
    expect(requestRefresh.mock.calls).toEqual([['t']])
    expect(screen.getByText(QUEUED)).toBeTruthy()
  })

  it.each([[`${FOLDER_GONE}: /r/wt`], ['Setup command failed:\nno'], [START_CANCELLED]])('leaves nothing behind when that fails: %s', async (why) => {
    resume.mockRejectedValue(new Error(why))
    await open()
    await press(RESUME)
    expect(requestRefresh).not.toHaveBeenCalled()
    expect(summaryAsks.getState()).toEqual({})
    expect(find(RESUME)!.disabled).toBe(false)
    expect(useUi.getState().startProblem['t']?.message).toBe(why === START_CANCELLED ? undefined : why)
    // A session that comes up later, as by Restore, gets no request.
    act(() => useUi.setState({ running: ['t'] }))
    await settle()
    expect(requestRefresh).not.toHaveBeenCalled()
  })

  it('takes its words back when Claude Code ends right after it, also when a new conversation is there at once', async () => {
    await open()
    act(() => useUi.setState({ running: ['t'] }))
    stopped()
    await press(RESUME)
    expect(screen.queryByText(QUEUED)).toBeNull()
    act(() => useUi.setState({ running: ['t'] }))
    expect(screen.getByText(QUEUED)).toBeTruthy()
    push({ kind: 'session-end', at: Date.now() + 5, ...s, reason: 'process-exit' })
    push({ kind: 'session-launched', at: Date.now() + 6, sessionId: 's2', mode: 'new' })
    expect(screen.queryByText(QUEUED)).toBeNull()
    expect(find(ASK)).not.toBeNull()
  })

  describe.each(['Flip', 'a narrow window'])('in %s, where the terminal would hide the page', (where) => {
    const isPage = (): boolean => (where === 'Flip' ? useUi.getState().flipView === 'dashboard' : !useUi.getState().phoneTerminalOpen)
    beforeEach(() => {
      if (where === 'Flip') useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultAppearance, layout: 'flip' } }, flipView: 'dashboard' })
      else window.matchMedia = ((media: string) => ({ matches: media === '(max-width: 899px)', media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
    })
    afterEach(() => void Reflect.deleteProperty(window, 'matchMedia'))

    it('the page stays with its words, and a button leads there', async () => {
      await open()
      let up: (t: Ticket) => void = () => undefined
      resume.mockReturnValue(new Promise((r) => (up = r)))
      await press(RESUME)
      expect(isPage()).toBe(true)
      act(() => useUi.setState({ running: ['t'] }))
      await act(async () => up(ticket))
      await settle()
      expect(isPage()).toBe(true)
      expect(screen.getByText(QUEUED)).toBeTruthy()
      await press('Go to the terminal')
      expect(isPage()).toBe(false)
    })

    it('when the Resume fails, the reason comes into sight, as it stands there', async () => {
      resume.mockRejectedValue(new Error('Setup command failed:\nno'))
      await open()
      await press(RESUME)
      expect(isPage()).toBe(false)
      expect(useUi.getState().startProblem['t']?.message).toContain('Setup command failed')
    })

    it('but not to somebody who looks at another ticket by then', async () => {
      let fail: (e: Error) => void = () => undefined
      resume.mockReturnValue(new Promise((_r, no) => (fail = no)))
      await open()
      await press(RESUME)
      act(() => useUi.setState({ tickets: { t: ticket, o: { ...ticket, id: 'o' } }, selectedId: 'o' }))
      await act(async () => fail(new Error('no')))
      await settle()
      expect([useUi.getState().selectedId, isPage()]).toEqual(['o', true])
    })
  })

  it('says that nothing was typed when Claude Code had kept no conversation, and the button is back', async () => {
    await open()
    act(() => useUi.setState({ running: ['t'] }))
    stopped()
    await press(RESUME)
    act(() => useUi.setState({ running: ['t'] }))
    push({ kind: 'session-end', at: Date.now(), ...s, reason: 'process-exit' })
    push({ kind: 'session-launched', at: Date.now(), sessionId: 's2', mode: 'new' })
    act(() => listeners.forEach((cb) => cb('t', REFRESH_NOTICE.noConversation)))
    expect(screen.getByRole('alert').textContent).toBe(`Couldn't ask Claude: ${REFRESH_NOTICE.noConversation}`)
    expect(find(ASK)!.disabled).toBe(false)
    await press(ASK)
    expect(screen.getByText(QUEUED)).toBeTruthy()
  })

  it('the same when it was asked for between the two', async () => {
    requestRefresh.mockRejectedValueOnce(new Error(REFRESH_REFUSED.notReady))
    await open()
    act(() => useUi.setState({ running: ['t'] }))
    stopped()
    await press(RESUME)
    act(() => useUi.setState({ running: ['t'] }))
    push({ kind: 'session-launched', at: Date.now() + 5, sessionId: 's2', mode: 'new' })
    expect(screen.getByRole('alert').textContent).toBe(`Couldn't ask Claude: ${REFRESH_REFUSED.notReady}`)
    expect(find(ASK)).not.toBeNull()
  })

  it('cannot be pressed while Claude Code is not usable, with the reason', async () => {
    useUi.setState({ claudeProblem: 'Claude Code is not installed' })
    await open()
    expect([find(RESUME)!.disabled, find(RESUME)!.title]).toEqual([true, 'Claude Code is not installed'])
  })

  it('or while it starts already', async () => {
    useUi.setState({ startingSince: { t: 1 } })
    await open()
    expect(find(RESUME)!.disabled).toBe(true)
  })
})

describe('no button to ask', () => {
  const none = (): void => expect([find(ASK), find(RESUME)]).toEqual([null, null])
  it.each([true, false])('for a ticket that never started, one without a copy of the repo, and when nothing changed (running: %s)', async (isRunning) => {
    useUi.setState({ running: isRunning ? ['t'] : [] })
    useUi.setState({ tickets: { t: { ...ticket, startMode: 'no-copy' } } })
    await open()
    expect(screen.getByText(/Claude has not told the story/)).toBeTruthy()
    none()
    cleanup()
    useUi.setState({ tickets: { t: ticket } })
    change.mockResolvedValue(answer([]))
    // Merged by now: what Claude checked stays on the page.
    read.mockResolvedValue(words({ affected: [{ place: 'Checkout', effect: 'safe', what: 'Same' }] }))
    await open()
    expect(screen.getByRole('heading', { name: 'Checkout' })).toBeTruthy()
    none()
    cleanup()
    change.mockResolvedValue({ kind: 'empty', reason: 'no-worktree' })
    useUi.setState({ tickets: { t: { ...ticket, sessionId: undefined, worktreePath: undefined } }, running: [] })
    await open()
    none()
  })

  it('when there is a story, when Claude says that nobody would notice, and when nobody knows', async () => {
    for (const told of [story, { ...story, scenes: [] }]) {
      read.mockResolvedValue(words({ story: told }))
      await open()
      none()
      cleanup()
    }
    read.mockRejectedValue(new Error('no'))
    await open()
    none()
    cleanup()
    read.mockResolvedValue(words({ affected: [] }))
    change.mockReturnValue(new Promise(() => undefined))
    await open()
    none()
  })
})

describe('the example', () => {
  const example = (): HTMLElement | null => screen.queryByRole('region', { name: 'Example of a story' })
  const mark = (): Element | null => document.querySelector('.story-stays .story-example')

  it('plays at once and each time that it is opened, in the film of the tab, and one press closes it', async () => {
    await open()
    expect(example()).toBeNull()
    for (const close of ['toggle', 'film']) {
      const toggle = find('See an example')!
      toggle.focus()
      fireEvent.click(toggle)
      expect(document.querySelector('.scene.is-playing')).not.toBeNull()
      expect(toggle.getAttribute('aria-expanded')).toBe('true')
      const [inEntrance, inFilm] = screen.getAllByRole('button', { name: 'Close the example' })
      expect(inEntrance).toBe(toggle)
      const pressed = close === 'toggle' ? toggle : inFilm!
      pressed.focus()
      fireEvent.click(pressed)
      expect(example()).toBeNull()
      expect(document.activeElement).toBe(toggle)
    }
  })

  it('says all the time that it is one, also at rest, and never that Claude told it', async () => {
    await open()
    await press('See an example')
    expect(mark()?.textContent).toBe('Example')
    expect(within(example()!).getByText('Invented, not from this ticket')).toBeTruthy()
    fireEvent.click(within(example()!).getByRole('button', { name: 'Stop' }))
    expect(document.querySelector('.scene.is-playing')).toBeNull()
    expect(mark()?.textContent).toBe('Example')
    expect(example()!.textContent).not.toMatch(/Told by Claude/)
    expect(within(example()!).getByRole('list', { name: 'Places of the example' })).toBeTruthy()
    // What stays in sight of a film does so only while it plays; that of the example always.
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/change.css'), 'utf8')
    expect(css).toMatch(/\.story\.is-example \.story-stays \{[^}]*position: sticky/)
  })

  it('its headline is inside it too, and says so itself to somebody who goes by headings', async () => {
    await open()
    await press('See an example')
    const headline = screen.getByRole('heading', { name: 'Example: One failed upload no longer loses a night of data' })
    expect(example()!.contains(headline)).toBe(true)
  })

  it('touches nothing of the ticket: its headline, its places and its numbers stay, and no file can be opened from it', async () => {
    read.mockResolvedValue(words({ what: { short: 'It retries' }, affected: [{ place: 'My page', effect: 'changes', what: 'Differs' }] }))
    await open()
    const [head, places] = [document.querySelector('.change-head')!.textContent, screen.getByRole('list', { name: 'Checked by Claude' }).textContent]
    await press('See an example')
    expect(document.querySelector('.change-head')!.textContent).toBe(head)
    expect(screen.getByRole('list', { name: 'Checked by Claude' }).textContent).toBe(places)
    for (const b of within(example()!).getAllByRole('button', { name: 'How Claude knows' })) fireEvent.click(b)
    expect(example()!.querySelector('.chip, .file-open')).toBeNull()
    expect([...seenStories].every((id) => id === 'example')).toBe(true)
    expect(requestRefresh).not.toHaveBeenCalled()
  })

  it('goes when Claude tells the story, which is offered as the first one of the ticket', async () => {
    await open()
    await press('See an example')
    read.mockResolvedValue(words({ story }))
    push({ kind: 'summary-updated', at: 5, ...s })
    await settle()
    expect(example()).toBeNull()
    expect(screen.getByRole('region', { name: 'The story of the change' }).textContent).toContain('Told by Claude')
    expect(find('Claude has told the story, play it')).not.toBeNull()
  })

  it('is there without a session too, and not where a story is told', async () => {
    useUi.setState({ running: [], tickets: { t: { ...ticket, startMode: 'no-copy' } } })
    await open()
    expect(find('See an example')).not.toBeNull()
    cleanup()
    read.mockResolvedValue(words({ story }))
    await open()
    expect(find('See an example')).toBeNull()
  })
})
