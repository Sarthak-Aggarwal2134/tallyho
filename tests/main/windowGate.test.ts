// Who holds a ticket's terminal, who hears its output, and what main refuses.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC, OWN_PAGES, type OwnPage } from '@shared/ipc'
import { ELSEWHERE, gated, NOT_ITS_FILE, whyRefused } from '../../src/main/windows/gate'
import { createWindows, type AppWindow, type Windows } from '../../src/main/windows/registry'

type Handler = (event: unknown, ...args: unknown[]) => unknown

interface Fake extends AppWindow {
  got: unknown[][]
  gone: boolean
  focused: boolean
  seen: boolean
}
const fakeWindow = (id: number): Fake => {
  const w: Fake = {
    id,
    got: [],
    gone: false,
    focused: false,
    seen: true,
    isDestroyed: () => w.gone,
    isFocused: () => w.focused,
    canBeSeen: () => w.seen,
    // As Electron's: a window that is gone throws.
    send: (...m) => {
      if (w.gone) throw new Error('Object has been destroyed')
      w.got.push(m)
    },
    show: () => undefined,
    onMinimize: () => undefined
  }
  return w
}
const on = (w: Fake, channel: string): unknown[][] => w.got.filter(([c]) => c === channel).map((m) => m.slice(1))

let windows: Windows
let app: Fake
let one: Fake
let two: Fake
beforeEach(() => {
  windows = createWindows()
  ;[app, one, two] = [fakeWindow(1), fakeWindow(2), fakeWindow(3)]
  windows.setApp(app)
  windows.give('A', one)
  windows.give('B', two)
})

describe('the output of a session', () => {
  it('goes to the window that holds the ticket, and to no other', () => {
    windows.output('A', 'a', 1)
    windows.output('B', 'b', 1)
    windows.output('C', 'c', 1)
    expect([app, one, two].map((w) => on(w, IPC.terminalOnData))).toEqual([[['C', 'c', 1]], [['A', 'a', 1]], [['B', 'b', 1]]])
  })

  it('goes to the app again once the ticket is back', () => {
    windows.takeBack('A')
    windows.output('A', 'a', 1)
    expect(on(app, IPC.terminalOnData)).toEqual([['A', 'a', 1]])
    expect(on(one, IPC.terminalOnData)).toEqual([])
  })

  it('tells the others only that it has begun, once for each session', () => {
    windows.running(['A'])
    windows.output('A', 'x', 1)
    windows.output('A', 'y', 2)
    expect([app, one, two].map((w) => on(w, IPC.terminalOnBegun))).toEqual([[['A']], [], [['A']]])
    // Another one of the same ticket.
    windows.running([])
    windows.running(['A'])
    windows.output('A', 'z', 3)
    expect(on(app, IPC.terminalOnBegun)).toEqual([['A'], ['A']])
  })

  it('that comes while the window is going is lost to nobody else, and breaks nothing', () => {
    one.gone = true
    expect(() => windows.output('A', 'x', 1)).not.toThrow()
    expect(on(app, IPC.terminalOnData)).toEqual([])
  })
})

describe('the gate', () => {
  let handlers: Map<string, Handler>
  const fn = vi.fn((_e: unknown, ...args: unknown[]) => args)
  const from = (w: { id: number } | undefined, channel: string, ...args: unknown[]): unknown => handlers.get(channel)!(w && { sender: w }, ...args)
  const listened = [IPC.terminalWrite, IPC.terminalResize, IPC.terminalLastScreen, IPC.searchStop]
  beforeEach(() => {
    fn.mockClear()
    handlers = new Map()
    const ipc = gated({ handle: (c, f) => void handlers.set(c, f), on: (c, f) => void handlers.set(c, f) }, windows, { isOwnFile: async (id, path) => path === id || path === `/${id}/a.ts` })
    for (const channel of Object.values(IPC)) {
      if ((listened as string[]).includes(channel)) ipc.on(channel, fn)
      else ipc.handle(channel, fn)
    }
  })

  it.each([IPC.terminalWrite, IPC.terminalResize, IPC.terminalLastScreen])('%s is taken from the window that holds the ticket alone', (channel) => {
    from(app, channel, 'A', 1)
    from(two, channel, 'A', 2)
    from({ id: 99 }, channel, 'A', 3)
    from(undefined, channel, 'A', 4)
    expect(fn).not.toHaveBeenCalled()
    from(one, channel, 'A', 5)
    from(app, channel, 'C', 6)
    expect(fn.mock.calls.map((c) => c.slice(1))).toEqual([['A', 5], ['C', 6]])
  })

  it.each([IPC.terminalPasteImage, IPC.terminalDropFiles])('%s too, and the others hear why', async (channel) => {
    for (const w of [app, two, { id: 99 }]) expect(await from(w, channel, 'A')).toEqual({ ok: false, reason: expect.any(String) as string })
    expect(fn).not.toHaveBeenCalled()
    await from(one, channel, 'A')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('the output so far is given to that window alone: asking for it can move the size of the session', async () => {
    await expect(from(app, IPC.terminalScrollback, 'A')).rejects.toThrow(ELSEWHERE)
    expect(await from(one, IPC.terminalScrollback, 'A')).toEqual(['A'])
  })

  it('is of today, not of when the page last heard: right after the way back the app may type, and the small window may not', () => {
    windows.takeBack('A')
    from(one, IPC.terminalWrite, 'A', 'x')
    expect(fn).not.toHaveBeenCalled()
    from(app, IPC.terminalWrite, 'A', 'x')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('takes nothing from a window that is closed', () => {
    one.gone = true
    from(one, IPC.terminalWrite, 'A', 'x')
    expect(fn).not.toHaveBeenCalled()
  })

  it('takes no key from a window that came to the front by itself, until its page has let go of the terminal', async () => {
    windows.rest(one)
    expect(on(one, IPC.popoutsOnRest)).toEqual([[expect.any(Number), false]])
    from(one, IPC.terminalWrite, 'A', 'x')
    expect(await from(one, IPC.terminalDropFiles, 'A', [])).toEqual({ ok: false, reason: ELSEWHERE })
    expect(fn).not.toHaveBeenCalled()
    // Its size is no key.
    from(one, IPC.terminalResize, 'A', 80, 24)
    windows.rested(one.id)
    from(one, IPC.terminalWrite, 'A', 'y')
    expect(fn.mock.calls.map((c) => c.slice(1))).toEqual([['A', 80, 24], ['A', 'y']])
  })

  it('takes the answer to an earlier "let go" for that one alone: the page has not heard of the later one yet', () => {
    windows.rest(one)
    windows.rest(one)
    const [[first], [second]] = on(one, IPC.popoutsOnRest) as [[number], [number]]
    windows.rested(one.id, first)
    from(one, IPC.terminalWrite, 'A', 'x')
    expect(fn).not.toHaveBeenCalled()
    windows.rested(one.id, second)
    from(one, IPC.terminalWrite, 'A', 'y')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('lets a small window do only what its page needs, and that for its own ticket', async () => {
    const allowed: string[] = []
    for (const channel of Object.values(IPC)) {
      if ((listened as string[]).includes(channel)) continue
      if (await Promise.resolve(from(one, channel, 'A')).then((r) => Array.isArray(r), () => false)) allowed.push(channel)
    }
    expect(allowed.toSorted()).toEqual(
      [IPC.ticketsList, IPC.ticketsStarting, IPC.ticketsResume, IPC.ticketsLookAtFolder, IPC.terminalScrollback, IPC.terminalRunning, IPC.terminalPasteImage, IPC.terminalDropFiles, IPC.eventsRead, IPC.plansList, IPC.settingsRead, IPC.themesList, IPC.systemClaudeInfo].toSorted()
    )
    for (const channel of [IPC.ticketsResume, IPC.ticketsLookAtFolder, IPC.eventsRead]) await expect(from(one, channel, 'B')).rejects.toThrow()
  })

  it('lets the window of the graph only read, and that of its own ticket', async () => {
    const page = fakeWindow(4)
    windows.addPage(page, 'graph', 'A')
    const allowed: string[] = []
    for (const channel of Object.values(IPC)) {
      if ((listened as string[]).includes(channel)) from(page, channel, 'A', 1)
      else if (await Promise.resolve(from(page, channel, 'A')).then((r) => Array.isArray(r), () => false)) allowed.push(channel)
    }
    expect(allowed.toSorted()).toEqual([IPC.ticketsList, IPC.eventsRead, IPC.summaryRead, IPC.graphChange, IPC.graphImpact, IPC.settingsRead, IPC.themesList, IPC.terminalRunning, IPC.systemOpenFile].toSorted())
    // Of the calls that have no answer none came through, such as a key.
    expect(fn).toHaveBeenCalledTimes(allowed.length)
    for (const channel of [IPC.eventsRead, IPC.summaryRead, IPC.graphChange, IPC.graphImpact]) await expect(from(page, channel, 'B')).rejects.toThrow('This is done in the main window.')
  })

  // The reading of the board itself comes with src/main/board/.
  it('lets the window of the board only read, and that of its own ticket', async () => {
    const page = fakeWindow(4)
    windows.addPage(page, 'board', 'A')
    for (const channel of [IPC.eventsRead, IPC.summaryRead]) {
      await from(page, channel, 'A')
      await expect(from(page, channel, 'B'), channel).rejects.toThrow('This is done in the main window.')
    }
    for (const channel of [IPC.ticketsList, IPC.settingsRead, IPC.themesList, IPC.terminalRunning]) await from(page, channel)
    for (const channel of [IPC.graphChange, IPC.ticketsStart, IPC.settingsPatch, IPC.summaryRequestRefresh, IPC.sideAsk]) await expect(from(page, channel, 'A'), channel).rejects.toThrow()
    fn.mockClear()
    await expect(from(page, IPC.systemOpenFile, '/B/a.ts')).rejects.toThrow(NOT_ITS_FILE)
    await from(page, IPC.systemOpenFile, '/A/a.ts', 3)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('lets the window of the chat read, ask, stop, renew and clear for its own ticket, and hand nothing to the main session', async () => {
    const page = fakeWindow(4)
    windows.addPage(page, 'side', 'A')
    const allowed: string[] = []
    for (const channel of Object.values(IPC)) {
      if ((listened as string[]).includes(channel)) from(page, channel, 'A', 1)
      else if (await Promise.resolve(from(page, channel, 'A')).then((r) => Array.isArray(r), () => false)) allowed.push(channel)
    }
    const own = [IPC.eventsRead, IPC.summaryRead, IPC.sideRead, IPC.sideAsk, IPC.sideStop, IPC.sideRenew, IPC.sideClear, IPC.sideTake]
    expect(allowed.toSorted()).toEqual([...own, IPC.ticketsList, IPC.settingsRead, IPC.themesList, IPC.terminalRunning, IPC.systemClaudeInfo].toSorted())
    expect(fn).toHaveBeenCalledTimes(allowed.length)
    for (const channel of own) await expect(from(page, channel, 'B'), channel).rejects.toThrow('This is done in the main window.')
    for (const channel of [IPC.sideHandOver, IPC.sideGive]) await expect(from(page, channel, 'A', 'x'), channel).rejects.toThrow('This is done in the main window.')
  })

  it('lets the window of the board read and hear, and not draw', async () => {
    const page = fakeWindow(4)
    windows.addPage(page, 'board' as OwnPage, 'A')
    const allowed: string[] = []
    for (const channel of Object.values(IPC)) {
      if ((listened as string[]).includes(channel)) from(page, channel, 'A', 1)
      else if (await Promise.resolve(from(page, channel, 'A')).then((r) => Array.isArray(r), () => false)) allowed.push(channel)
    }
    // The lines and files of its ticket from git, and what the app saw. Nothing there asks GitHub.
    const own = [IPC.eventsRead, IPC.summaryRead, IPC.boardRead, IPC.boardStep, IPC.boardPicture, IPC.boardCopyPicture, IPC.diffList, IPC.testingRead, IPC.testingLook, IPC.testingSaw]
    expect(allowed.toSorted()).toEqual([...own, IPC.ticketsList, IPC.settingsRead, IPC.themesList, IPC.terminalRunning, IPC.systemOpenFile].toSorted())
    expect(fn).toHaveBeenCalledTimes(allowed.length)
    for (const channel of own) await expect(from(page, channel, 'B'), channel).rejects.toThrow('This is done in the main window.')
    fn.mockClear()
    await from(page, IPC.diffFile, 'A', 'ticket', 'a.ts', false)
    expect(fn).toHaveBeenCalledTimes(1)
    // The lines of a pull request are not of this window.
    await expect(from(page, IPC.diffFile, 'A', 'https://github.com/a/b/pull/1', 'a.ts', false)).rejects.toThrow()
    await expect(from(page, IPC.diffPull, 'A', null)).rejects.toThrow('This is done in the main window.')
    windows.sendPart('board', 'A', IPC.boardOnChanged, 'A', { kept: null })
    windows.sendPart('board', 'B', IPC.boardOnChanged, 'B', { kept: null })
    expect([app, page, one].map((w) => on(w, IPC.boardOnChanged).length)).toEqual([2, 1, 0])
  })

  it('opens a file for the window of the graph only when it is of its own ticket', async () => {
    const page = fakeWindow(4)
    windows.addPage(page, 'graph', 'A')
    for (const path of ['/B/a.ts', undefined, { toString: () => '/A/a.ts' }]) await expect(from(page, IPC.systemOpenFile, path)).rejects.toThrow(NOT_ITS_FILE)
    expect(fn).not.toHaveBeenCalled()
    await from(page, IPC.systemOpenFile, '/A/a.ts', 3)
    // The app opens those of every ticket, as before.
    await from(app, IPC.systemOpenFile, '/B/a.ts')
    expect(fn.mock.calls.map((c) => c.slice(1))).toEqual([['/A/a.ts', 3], ['/B/a.ts']])
  })

  it('takes nothing from a kind of window that has no list yet', async () => {
    const page = fakeWindow(4)
    windows.addPage(page, 'sub-session' as OwnPage, 'A')
    for (const channel of Object.values(IPC)) {
      if ((listened as string[]).includes(channel)) from(page, channel, 'A', 1)
      else await Promise.resolve(from(page, channel, 'A')).catch((e: Error) => expect(e.message, channel).toBe('This is done in the main window.'))
    }
    expect(fn).not.toHaveBeenCalled()
  })

  it.each(OWN_PAGES)('a window that shows %s holds no ticket: neither its output nor its keys are there', async (kind) => {
    const page = fakeWindow(4)
    windows.addPage(page, kind, 'C')
    windows.output('C', 'x', 1)
    expect([on(app, IPC.terminalOnData), page.got, windows.out(), windows.holderOf('C')?.id]).toEqual([[['C', 'x', 1]], [], ['A', 'B'], app.id])
    from(page, IPC.terminalWrite, 'C', 'x')
    await expect(from(page, IPC.terminalScrollback, 'C')).rejects.toThrow()
    expect(fn).not.toHaveBeenCalled()
    windows.sendAll(IPC.settingsOnSaved, {})
    expect(page.got).toHaveLength(1)
    windows.removePage(page.id)
    await expect(from(page, IPC.ticketsList)).rejects.toThrow(ELSEWHERE)
  })

  it('what is said in a chat is told to the app and to the window of that very chat, and to no other', () => {
    const [chatA, chatB, graphA] = [fakeWindow(4), fakeWindow(5), fakeWindow(6)]
    windows.addPage(chatA, 'side', 'A')
    windows.addPage(chatB, 'side', 'B')
    windows.addPage(graphA, 'graph', 'A')
    windows.sendPart('side', 'A', IPC.sideOnWords, { ticketId: 'A' })
    expect([app, chatA, chatB, graphA, one, two].map((w) => on(w, IPC.sideOnWords).length)).toEqual([1, 1, 0, 0, 0, 0])
    chatA.gone = true
    expect(() => windows.sendPart('side', 'A', IPC.sideOnWords, {})).not.toThrow()
  })

  it('a window that is gone is nobody to tell something', () => {
    const page = fakeWindow(4)
    windows.addPage(page, 'side', 'A')
    expect([windows.page(4)?.id, windows.page(undefined)?.id, windows.page(9)]).toEqual([4, app.id, undefined])
    page.gone = app.gone = true
    expect([windows.page(4), windows.page(undefined)]).toEqual([undefined, undefined])
  })

  it('sends no answer to Slack from a small window, also not for its own ticket', async () => {
    const request = { place: { channelId: 'D0EXAMPLE1' }, text: 'x', how: 'send' }
    await expect(from(one, IPC.slackReplySend, 'A', request)).rejects.toThrow('This is done in the main window.')
    for (const channel of [IPC.slackReplyWay, IPC.slackReplyForget]) await expect(from(one, channel)).rejects.toThrow()
    await expect(from({ id: 99 }, IPC.slackReplySend, 'A', request)).rejects.toThrow()
    expect(fn).not.toHaveBeenCalled()
    await from(app, IPC.slackReplySend, 'A', request)
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('sends no review to GitHub and types no comment from a small window, also not for its own ticket', async () => {
    for (const channel of [IPC.diffSend, IPC.diffSettle, IPC.diffToClaude, IPC.diffComment, IPC.diffPull]) {
      await expect(from(one, channel, 'A', {}), channel).rejects.toThrow('This is done in the main window.')
      await expect(from({ id: 99 }, channel, 'A', {}), channel).rejects.toThrow()
    }
    expect(fn).not.toHaveBeenCalled()
    await from(app, IPC.diffSend, 'A', {})
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('answers no question from a small window, also not that of its own ticket, and shows none there', async () => {
    for (const channel of [IPC.questionsAllow, IPC.questionsSayNo, IPC.questionsList]) await expect(from(one, channel, 'A', 'q', '')).rejects.toThrow()
    expect(fn).not.toHaveBeenCalled()
    await from(app, IPC.questionsAllow, 'A', 'q')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('approves no plan from a small window, also not that of its own ticket', async () => {
    for (const channel of [IPC.plansApprove, IPC.plansSendBack, IPC.plansComment, IPC.plansToTerminal]) await expect(from(one, channel, 'A', 'p', 'ask')).rejects.toThrow()
    expect(fn).not.toHaveBeenCalled()
    await from(app, IPC.plansApprove, 'A', 'p', 'ask')
    expect(fn).toHaveBeenCalledTimes(1)
  })
})

// The table of the brief (window-ticket-channels.md): each call that this window may make stands here, and every other one is refused.
describe('the window with the whole ticket', () => {
  const OWN = [
    IPC.ticketsStart, IPC.ticketsResume, IPC.ticketsLookAtFolder, IPC.ticketsRestore, IPC.ticketsChoose, IPC.ticketsMarkDone, IPC.ticketsReopen, IPC.ticketsSetTodo,
    IPC.ticketsPortOpen, IPC.ticketsOpenPort,
    IPC.terminalScrollback, IPC.terminalPasteImage, IPC.terminalDropFiles, IPC.terminalPrefillPending,
    IPC.eventsRead, IPC.summaryRead, IPC.summaryRequestRefresh,
    IPC.plansEarlier, IPC.plansAsk, IPC.plansWhyNotAsk, IPC.plansComment, IPC.plansUnsend, IPC.plansApprove, IPC.plansSendBack, IPC.plansToTerminal,
    IPC.sideRead, IPC.sideAsk, IPC.sideStop, IPC.sideRenew, IPC.sideClear, IPC.sideHandOver, IPC.sideTake, IPC.sideGive,
    IPC.testingLook, IPC.testingRead, IPC.testingTick, IPC.testingAskRuns, IPC.testingAskPlan, IPC.testingSaw, IPC.testingCopyCommand,
    IPC.jiraRoute, IPC.jiraMoves, IPC.jiraMove, IPC.jiraCheck,
    IPC.slackReplySend,
    IPC.doneFolderRead, IPC.doneFolderAnswer, IPC.doneFolderUndo, IPC.doneFolderPutAway,
    IPC.newTicketNoteRead, IPC.newTicketLookForIssue, IPC.newTicketTakeIssue, IPC.newTicketIssueNotThere,
    IPC.graphImpact, IPC.graphChange,
    IPC.boardRead, IPC.boardDraw, IPC.boardStop, IPC.boardStep, IPC.boardPicture, IPC.boardCopyPicture,
    IPC.peopleRead, IPC.peopleFollow, IPC.peopleAgain, IPC.peopleStop, IPC.peopleMark, IPC.peopleWhose, IPC.peopleToClaude,
    IPC.diffList, IPC.diffFile, IPC.diffView, IPC.diffPull, IPC.diffAfter, IPC.diffNotes, IPC.diffComment, IPC.diffAgain, IPC.diffCopy, IPC.diffToClaude, IPC.diffText, IPC.diffSend, IPC.diffSettle,
    IPC.memoryRead, IPC.memoryCheckpoint,
    IPC.sameFilePutAway, IPC.sameFileOpenOther, IPC.joinedTell
  ]
  const ANY = [IPC.ticketsList, IPC.ticketsStarting, IPC.terminalRunning, IPC.plansList, IPC.slackReplyWay, IPC.slackReplyGoing, IPC.watcherStatus, IPC.settingsRead, IPC.settingsRepoProblems, IPC.settingsSessionPlugins, IPC.themesList, IPC.systemClaudeInfo]
  const LOOKED_UP = [IPC.slackReplyForget, IPC.worktreesList, IPC.systemOpenFile, IPC.systemOpenLink]
  const OWN_WITHOUT_ANSWER = [IPC.terminalWrite, IPC.terminalResize, IPC.terminalLastScreen, IPC.memoryLook, IPC.memorySeen, IPC.sameFileLook]
  const listened: string[] = [...OWN_WITHOUT_ANSWER, IPC.searchStop, IPC.watcherCheckNow, IPC.watcherOlderDays, IPC.teamsCheckNow, IPC.usageLook]
  const HERE = 'This is done in the main window.'

  let handlers: Map<string, Handler>
  const fn = vi.fn((_e: unknown, ...args: unknown[]) => args)
  const from = (w: { id: number }, channel: string, ...args: unknown[]): unknown => handlers.get(channel)!({ sender: w }, ...args)
  /** Whose a thing is, in the name of it. */
  const isOf = async (ticketId: string, what: unknown): Promise<boolean> => typeof what === 'string' && what.startsWith(`${ticketId}:`)
  beforeEach(() => {
    fn.mockClear()
    handlers = new Map()
    const ipc = gated({ handle: (c, f) => void handlers.set(c, f), on: (c, f) => void handlers.set(c, f) }, windows, { isOwnFile: isOf, isOwnLink: isOf, isOwnPlace: isOf, isOwnRepo: isOf, isOwnPull: isOf })
    for (const channel of Object.values(IPC)) {
      if (listened.includes(channel)) ipc.on(channel, fn)
      else ipc.handle(channel, fn)
    }
    windows.setFace('A', 'ticket')
  })
  const allowedFor = async (w: Fake, first: string): Promise<string[]> => {
    const allowed: string[] = []
    for (const channel of Object.values(IPC)) {
      fn.mockClear()
      // The second word is the lines of the ticket itself, where a call has any.
      await Promise.resolve(from(w, channel, first, channel === IPC.diffSend ? { on: 'ticket' } : 'ticket')).catch(() => undefined)
      if (fn.mock.calls.length > 0) allowed.push(channel)
    }
    return allowed.toSorted()
  }

  it('may do what its page needs, for its own ticket, and nothing else', async () => {
    expect(await allowedFor(one, 'A')).toEqual([...OWN, ...ANY, ...OWN_WITHOUT_ANSWER].toSorted())
  })

  it('may do none of it for another ticket, whatever its page says', async () => {
    expect(await allowedFor(one, 'B')).toEqual(ANY.toSorted())
    await expect(from(one, IPC.plansApprove, 'B', 'p', 'ask')).rejects.toThrow(HERE)
    await expect(from(one, IPC.plansApprove, undefined, 'p', 'ask')).rejects.toThrow(HERE)
    await expect(from(one, IPC.plansApprove, { toString: () => 'A' }, 'p', 'ask')).rejects.toThrow(HERE)
  })

  it('goes back to the few calls of the terminal alone when it shows only that', async () => {
    windows.setFace('A', 'terminal')
    for (const channel of [IPC.plansApprove, IPC.slackReplySend, IPC.diffSend, IPC.ticketsStart, IPC.sideAsk]) await expect(from(one, channel, 'A', 'x'), channel).rejects.toThrow(HERE)
    expect(await from(one, IPC.jiraMove, 'A', 'x')).toEqual({ ok: false, reason: HERE })
    expect(fn).not.toHaveBeenCalled()
    from(one, IPC.terminalWrite, 'A', 'x')
    expect(fn).toHaveBeenCalledTimes(1)
  })

  it('answers no question: that card is on the page about all sessions, in the app', async () => {
    for (const channel of [IPC.questionsList, IPC.questionsAllow, IPC.questionsSayNo]) await expect(from(one, channel, 'A', 'q', '')).rejects.toThrow(HERE)
    expect(fn).not.toHaveBeenCalled()
  })

  it.each(LOOKED_UP)('%s names no ticket, so main looks up whose it is', async (channel) => {
    for (const what of ['B:x', undefined, 'A', { toString: () => 'A:x' }]) await expect(from(one, channel, what)).rejects.toThrow()
    expect(fn).not.toHaveBeenCalled()
    await from(one, channel, 'A:x', 1)
    expect(fn.mock.calls.map((c) => c.slice(1))).toEqual([['A:x', 1]])
    // The app has all of them, as before.
    await from(app, channel, 'B:x')
    expect(fn).toHaveBeenCalledTimes(2)
  })

  it('reads and sends only for a pull request that this very ticket was given: main keeps those of all tickets together', async () => {
    for (const [channel, second] of [[IPC.diffFile, 'B:pull'], [IPC.diffAfter, 'B:pull'], [IPC.diffSend, { on: 'B:pull' }], [IPC.diffSend, undefined]] as const) await expect(from(one, channel, 'A', second), channel).rejects.toThrow()
    expect(fn).not.toHaveBeenCalled()
    // He sees one that was read before another: the words say what helps.
    for (const channel of [IPC.diffFile, IPC.diffAfter]) await expect(from(one, channel, 'A', 'A-old:pull'), channel).rejects.toThrow('Another pull request was read for this ticket since. Press "Read again" to go on with this one.')
    await from(one, IPC.diffFile, 'A', 'A:pull')
    await from(one, IPC.diffFile, 'A', 'ticket')
    await from(one, IPC.diffSend, 'A', { on: 'A:pull' })
    await from(app, IPC.diffSend, 'A', { on: 'B:pull' })
    expect(fn).toHaveBeenCalledTimes(4)
  })

  it('without somebody who can look it up nothing of that kind goes through', async () => {
    const bare = new Map<string, Handler>()
    const ipc = gated({ handle: (c, f) => void bare.set(c, f), on: () => undefined }, windows)
    for (const channel of [...LOOKED_UP, IPC.diffFile]) {
      ipc.handle(channel, fn)
      await expect(bare.get(channel)!({ sender: one }, channel === IPC.diffFile ? 'A' : 'A:x', 'A:pull'), channel).rejects.toThrow()
    }
    expect(fn).not.toHaveBeenCalled()
  })

  it('a press that approves or sends does not count between its coming to the front and the word of its page', async () => {
    const PRESSED = [IPC.plansApprove, IPC.plansSendBack, IPC.slackReplySend, IPC.diffSend]
    windows.rest(one)
    windows.rest(app)
    for (const channel of PRESSED) await expect(from(one, channel, 'A', { on: 'ticket' }), channel).rejects.toThrow('has just come to the front')
    for (const channel of [...PRESSED, IPC.questionsAllow, IPC.questionsSayNo]) await expect(from(app, channel, 'C', 'x'), channel).rejects.toThrow('has just come to the front')
    expect(fn).not.toHaveBeenCalled()
    // Reading and what is saved with each letter go on.
    await from(one, IPC.plansComment, 'A', {})
    windows.rested(one.id)
    windows.rested(app.id)
    for (const channel of PRESSED) await from(one, channel, 'A', { on: 'ticket' })
    await from(app, IPC.questionsAllow, 'C', 'x')
    expect(fn).toHaveBeenCalledTimes(PRESSED.length + 2)
  })

  it('what changes something outside, or ends something, does not count either from one that came to the front by itself', async () => {
    const ITS = [IPC.ticketsStart, IPC.ticketsResume, IPC.ticketsRestore, IPC.ticketsMarkDone, IPC.sideClear, IPC.boardDraw, IPC.peopleFollow, IPC.peopleAgain, IPC.newTicketTakeIssue, IPC.newTicketIssueNotThere, IPC.diffSettle, IPC.doneFolderAnswer]
    const APPS = [...ITS, IPC.worktreesRemove, IPC.worktreesRemoveOfDone, IPC.newTicketCreateIssue, IPC.newTicketWithNote]
    windows.rest(one, true)
    windows.rest(app, true)
    for (const channel of ITS) await expect(from(one, channel, 'A', 'x'), channel).rejects.toThrow('has just come to the front')
    for (const channel of APPS) await expect(from(app, channel, 'C', 'x'), channel).rejects.toThrow('has just come to the front')
    // The chip takes a throw for a change that may have gone through. This one has not.
    for (const w of [one, app]) expect(await from(w, IPC.jiraMove, 'A', '11')).toEqual({ ok: false, reason: 'This window has just come to the front. Look at it, then press again.' })
    expect(fn).not.toHaveBeenCalled()
    // His own press that comes before the page has answered takes nothing of that away.
    windows.rest(one)
    await expect(from(one, IPC.ticketsMarkDone, 'A')).rejects.toThrow('has just come to the front')
    for (const w of [one, app]) windows.rested(w.id)
    for (const channel of [...ITS, IPC.jiraMove]) await from(one, channel, 'A', 'x')
    for (const channel of [...APPS, IPC.jiraMove]) await from(app, channel, 'C', 'x')
    expect(fn).toHaveBeenCalledTimes(ITS.length + APPS.length + 2)
  })

  it('from one that his own press has brought to the front these count at once', async () => {
    windows.rest(one)
    windows.rest(app)
    const CALLS = [IPC.ticketsStart, IPC.ticketsResume, IPC.ticketsRestore, IPC.ticketsMarkDone, IPC.jiraMove]
    for (const channel of CALLS) {
      await from(one, channel, 'A', 'x')
      await from(app, channel, 'C', 'x')
    }
    expect(fn).toHaveBeenCalledTimes(CALLS.length * 2)
  })

  it('while it closes its last letters are still saved, for its own ticket, and nothing else is taken', async () => {
    windows.takeBack('A')
    for (const channel of [IPC.plansComment, IPC.diffComment, IPC.diffText, IPC.sideGive]) {
      await from(one, channel, 'A', 'x')
      await expect(from(one, channel, 'B', 'x')).rejects.toThrow(ELSEWHERE)
    }
    expect(fn).toHaveBeenCalledTimes(4)
    for (const channel of [IPC.plansApprove, IPC.plansSendBack, IPC.slackReplySend, IPC.diffSend, IPC.ticketsList, IPC.eventsRead]) await expect(from(one, channel, 'A', 'x'), channel).rejects.toThrow(ELSEWHERE)
    from(one, IPC.terminalWrite, 'A', 'x')
    windows.gone(one.id)
    await expect(from(one, IPC.plansComment, 'A', 'x')).rejects.toThrow(ELSEWHERE)
    expect(fn).toHaveBeenCalledTimes(4)
    // One with the terminal alone has nothing to save.
    windows.takeBack('B')
    await expect(from(two, IPC.plansComment, 'B', 'x')).rejects.toThrow(ELSEWHERE)
  })
})

describe('who shows the page of a ticket', () => {
  it('is the app, until all of the ticket is in a window of its own', () => {
    expect([windows.pageOf('A')?.id, windows.pageOf('C')?.id, windows.whole()]).toEqual([app.id, app.id, []])
    windows.setFace('A', 'ticket')
    expect([windows.pageOf('A')?.id, windows.pageOf('B')?.id, windows.whole(), windows.out()]).toEqual([one.id, app.id, ['A'], ['A', 'B']])
    expect([windows.whose(one.id), windows.whose(two.id)]).toEqual([{ is: 'small', ticketId: 'A', face: 'ticket' }, { is: 'small', ticketId: 'B', face: 'terminal' }])
    windows.takeBack('A')
    expect([windows.pageOf('A')?.id, windows.whole()]).toEqual([app.id, []])
  })

  it('what is said of a joined ticket goes to the window of its lead, which may answer for its folder and its note, and for no other ticket', () => {
    const windows = createWindows((id) => (id === 'J' ? 'A' : id))
    const [app, own] = [fakeWindow(1), fakeWindow(2)]
    windows.setApp(app)
    windows.give('A', own, 'ticket')
    windows.sendTicket('J', IPC.doneFolderOnChanged, 'J', { is: 'asks' })
    windows.sendTicket('B', IPC.doneFolderOnChanged, 'B', { is: 'asks' })
    expect([app, own].map((w) => on(w, IPC.doneFolderOnChanged).map((x) => x[0]))).toEqual([['J', 'B'], ['J']])
    for (const channel of [IPC.doneFolderAnswer, IPC.doneFolderUndo, IPC.doneFolderPutAway, IPC.newTicketNoteRead]) {
      expect([whyRefused(windows, channel, 2, 'A'), whyRefused(windows, channel, 2, 'J')], channel).toEqual([undefined, undefined])
      expect(whyRefused(windows, channel, 2, 'B'), channel).toMatch(/main window/)
    }
    expect(whyRefused(windows, IPC.ticketsMarkDone, 2, 'J')).toMatch(/main window/)
  })

  it('what is told of one ticket goes to the app and to the window with its page', () => {
    windows.setFace('A', 'ticket')
    // Where he has pressed, or looks for what is gone: on the page, in whichever window it is.
    windows.tellPage('A', 'Three are open')
    windows.tellPage('B', 'It broke')
    expect([on(one, IPC.systemOnNotice), on(app, IPC.systemOnNotice), on(two, IPC.systemOnNotice)]).toEqual([[['A', 'Three are open']], [['B', 'It broke']], []])
    windows.sendTicket('A', IPC.memoryOnChanged, 1)
    windows.sendTicket('B', IPC.memoryOnChanged, 2)
    expect([app, one, two].map((w) => on(w, IPC.memoryOnChanged))).toEqual([[[1], [2]], [[1]], []])
    one.gone = true
    expect(() => windows.sendTicket('A', IPC.memoryOnChanged, 3)).not.toThrow()
  })

  it('so do the words of its chat', () => {
    windows.setFace('A', 'ticket')
    windows.sendPart('side', 'A', IPC.sideOnWords, {})
    expect([app, one, two].map((w) => on(w, IPC.sideOnWords).length)).toEqual([1, 1, 0])
  })

  it('a Slack message is seen where the page is', () => {
    windows.setFace('A', 'ticket')
    app.seen = false
    expect([windows.isShown('A', 'new'), windows.isShown('B', 'new')]).toEqual([true, false])
    ;[app.seen, one.seen] = [true, false]
    expect([windows.isShown('A', 'new'), windows.isShown('B', 'new')]).toEqual([false, true])
  })
})

describe('who sees what', () => {
  it('a notice is told to each window, and whether it can be seen there', () => {
    app.seen = false
    one.focused = true
    windows.notices([{ ticketId: 'C', kind: 'needs-you' }], true)
    expect([app, one].map((w) => on(w, IPC.systemOnNotices)[0]![1])).toEqual([false, true])
    windows.notices([], false)
    expect([app, one].map((w) => on(w, IPC.systemOnNotices)[1]![1])).toEqual([false, false])
  })

  it('a ticket is shown to somebody when the window that has it can be seen', () => {
    app.seen = false
    expect([windows.isShown('A'), windows.isShown('C')]).toEqual([true, false])
    one.seen = false
    expect(windows.isShown('A')).toBe(false)
    // The one with the keyboard is in sight, whatever is said of what covers it.
    one.focused = true
    expect(windows.isShown('A')).toBe(true)
  })

  it('a Slack message of it is shown on the page, so the window that counts is the app\'s', () => {
    app.seen = false
    expect([windows.isShown('A', 'needs-you'), windows.isShown('A', 'new')]).toEqual([true, false])
    ;[app.seen, one.seen] = [true, false]
    expect([windows.isShown('A', 'needs-you'), windows.isShown('A', 'new')]).toEqual([false, true])
  })

  it('one that its page calls covered is not in sight, though Electron says that it is, until it has the keyboard or says otherwise', () => {
    windows.setCovered(app.id, true)
    windows.notices([], true)
    expect([windows.isShown('C'), windows.isShown('A'), on(app, IPC.systemOnNotices)[0]![1]]).toEqual([false, true, false])
    app.focused = true
    expect(windows.isShown('C')).toBe(true)
    app.focused = false
    windows.setCovered(app.id, false)
    expect(windows.isShown('C')).toBe(true)
  })
})

// Any order of out, back, closing and coming to the front, against a plain model of who holds what.
describe('random days', () => {
  it('a letter is taken from the one window that holds the ticket, and not before it was let go of', () => {
    let seed = 7
    const next = (n: number): number => (seed = (seed * 48271) % 2147483647) % n
    const taken: Array<{ page: number; ticketId: string }> = []
    let [refused, crossed] = [0, 0]
    for (let day = 0; day < 200; day++) {
      const w = createWindows()
      const main = fakeWindow(1)
      w.setApp(main)
      let last = 1
      const holds = new Map<string, Fake>()
      const every: Fake[] = [main]
      const rests = new Set<number>()
      const write = new Map<string, Handler>()
      gated({ handle: () => undefined, on: (c, f) => void write.set(c, f as Handler) }, w).on(IPC.terminalWrite, (e, id) => void taken.push({ page: (e as { sender: Fake }).sender.id, ticketId: id as string }))
      for (let step = 0; step < 60; step++) {
        const ticketId = 'ABCD'[next(4)]!
        const at = every[next(every.length)]!
        switch (next(5)) {
          case 0:
            if (holds.has(ticketId)) break
            every.push(fakeWindow(++last))
            holds.set(ticketId, every.at(-1)!)
            w.give(ticketId, every.at(-1)!)
            break
          case 1:
            if (next(2)) every.filter((x) => x === holds.get(ticketId)).forEach((x) => (x.gone = true))
            holds.delete(ticketId)
            w.takeBack(ticketId)
            break
          case 2:
            w.rest(at)
            if (!at.gone) rests.add(at.id)
            break
          case 3:
            w.rested(at.id)
            rests.delete(at.id)
            break
          default: {
            const before = taken.length
            write.get(IPC.terminalWrite)!({ sender: at }, ticketId, 'x')
            const may = !at.gone && (holds.get(ticketId) ?? main) === at && !rests.has(at.id)
            expect(taken.length - before, `day ${day}, step ${step}`).toBe(may ? 1 : 0)
            if (!may) refused++
            else if (at !== main) crossed++
          }
        }
      }
    }
    expect(refused).toBeGreaterThan(500)
    expect(crossed).toBeGreaterThan(50)
  })
})
