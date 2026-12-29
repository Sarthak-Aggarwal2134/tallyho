import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { TdApi } from '@shared/ipc'
import { IDEA_KINDS, type TicketSummary, type Way } from '@shared/summary'
import type { Ticket } from '@shared/ticket'
import type { ChangedFile, ChangeImpact } from '@shared/changeImpact'
import type { ChangeResult } from '@shared/ipc'
import { getApi, setApi } from '../../src/renderer/src/api'
import { WhyImpactTab } from '../../src/renderer/src/dashboard/WhyImpactTab'
import { defaultSettings } from '@shared/settings'
import { summaryAsks } from '../../src/renderer/src/dashboard/summaryAsk'
import { useUi } from '../../src/renderer/src/store'
import { resetSide } from '../../src/renderer/src/dashboard/why/sideStore'
import { fakeSettings } from './settingsFake'
import { fakeSide } from './sideFake'

const NOW = 1_700_000_000_000
const summary = (over: Partial<TicketSummary> = {}): TicketSummary => ({
  why: { short: 'Why short.', detail: 'Why detail\nsecond line <b>not html</b>', links: [{ kind: 'file', path: 'src/jobs/export.ts', line: 42 }] },
  what: { short: 'What short.', detail: 'What detail.' },
  sideEffects: { short: 'Side short.' },
  architecture: { short: 'Arch short.', detail: 'Arch detail.', links: [{ kind: 'file', path: '/abs/wt/src/lib/retry.ts' }] },
  impact: { short: 'Impact short.', detail: 'Impact detail.', links: [{ kind: 'file', path: '../outside.txt' }] },
  updatedAt: NOW - 4 * 60_000,
  ...over
})
const b = { sessionId: 's' }
const toolEnd = (at: number, tool: string): TdEvent => ({ kind: 'tool-end', at, ...b, toolUseId: `u${at}`, tool })

let read: ReturnType<typeof vi.fn>
let requestRefresh: ReturnType<typeof vi.fn>
let openFile: ReturnType<typeof vi.fn>
let change: ReturnType<typeof vi.fn>
let prefillPending: ReturnType<typeof vi.fn>
let noticeListeners: Array<(ticketId: string, message: string) => void>

beforeEach(() => {
  vi.useRealTimers()
  read = vi.fn().mockResolvedValue(summary())
  requestRefresh = vi.fn().mockResolvedValue(undefined)
  openFile = vi.fn().mockRejectedValue(new Error('nope'))
  change = vi.fn().mockResolvedValue({ kind: 'empty', reason: 'no-worktree' })
  prefillPending = vi.fn().mockResolvedValue(false)
  noticeListeners = []
  const onNotice = (cb: (id: string, m: string) => void): (() => void) => {
    noticeListeners.push(cb)
    return () => void (noticeListeners = noticeListeners.filter((l) => l !== cb))
  }
  setApi({ side: fakeSide(), settings: fakeSettings(), summary: { read, requestRefresh }, graph: { change }, system: { openFile, onNotice }, terminal: { prefillPending } } as unknown as TdApi)
  vi.spyOn(Date, 'now').mockReturnValue(NOW)
  localStorage.clear()
  resetSide()
  useUi.setState(useUi.getInitialState(), true)
  summaryAsks.setState({}, true)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.restoreAllMocks()
})

const card = (name: string): HTMLElement => screen.getByRole('region', { name })
const button = (name: string | RegExp, within_: HTMLElement = document.body): HTMLElement => within(within_).getByRole('button', { name })
/** What is to be read, without the chat beside it. */
const page = (): HTMLElement => document.querySelector<HTMLElement>('.why-read')!
const way = (over: Partial<Way> = {}): Way => ({ name: 'Wait, then try again', gist: 'Longer each time', isTaken: false, weighed: 'working', ...over })
const WAYS = [way({ name: 'Use a queue', con: 'Too much for one job.', rightWhen: 'With many jobs.' }), way({ isTaken: true, pro: 'It is small.', con: 'Slow nights.' }), way({ name: 'Run it again', weighed: 'afterwards' })]
const open = async (over: Partial<TicketSummary> | null = {}): Promise<void> => {
  read.mockResolvedValue(over && summary(over))
  render(<WhyImpactTab ticketId="t" />)
  await act(async () => undefined)
}

describe('Why / Impact, the overview', () => {
  it('has what changed as its headline, then why, then what it means for others', async () => {
    await open()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('What short.')
    expect(within(page()).getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['The ways to solve it, and why this one', 'What helps to know', 'What it means for others'])
    expect(page().querySelector('.why-lead')?.textContent).toBe('Why short.')
    for (const [name, short] of [['Impact', 'Impact short.'], ['Side effects', 'Side short.'], ['Architecture', 'Arch short.']] as const) expect(within(card(name)).getByText(short)).toBeTruthy()
    expect(page().querySelector('.why-header')?.textContent).toBe('Ask about this change')
    expect(read).toHaveBeenCalledWith('t')
  })

  it('has a file and line once at the top, also when both why and what name it, however it is written', async () => {
    useUi.setState({ tickets: { t: { id: 't', source: 'manual', key: 'TD-1', title: 'x', worktreePath: '/abs/wt', createdAt: 1, updatedAt: 1, done: false } } })
    const file = (path: string, line?: number) => ({ kind: 'file' as const, path, ...(line !== undefined && { line }) })
    await open({ why: { short: 'W.', links: [file('src/a.ts', 4), file('src/b.ts')] }, what: { short: 'S.', links: [file('./src/a.ts', 4), file('/abs/wt/src/b.ts'), file('src/a.ts', 9), file('src/a.ts')] } })
    expect([...page().querySelectorAll('.why-top .chip')].map((c) => c.textContent)).toEqual(['src/a.ts:4', 'src/b.ts', 'src/a.ts:9', 'src/a.ts'])
  })

  it('says so for each text that Claude has not written', async () => {
    await open({ what: { short: '' }, why: { short: ' ' }, impact: { short: '  ' } })
    expect(within(page()).getAllByText("Claude hasn't written this yet")).toHaveLength(3)
    expect(within(card('Impact')).getByText("Claude hasn't written this yet")).toBeTruthy()
  })

  it('unfolds the whole reasoning of why and what, as plain text with its paragraphs', async () => {
    await open({ why: { short: 'S.', detail: 'First para.\n\nSecond <b>para</b>.' } })
    const toggle = button('Show the full reasoning')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    const text = document.getElementById(toggle.getAttribute('aria-controls')!)!
    expect(text.hidden).toBe(true)
    fireEvent.click(toggle)
    expect(text.hidden).toBe(false)
    expect([...text.querySelectorAll('p')].map((p) => p.textContent)).toEqual(['First para.\n\nSecond <b>para</b>.', 'What detail.'])
    expect(text.querySelector('b')).toBeNull()
    fireEvent.click(button('Hide the full reasoning'))
    expect(text.hidden).toBe(true)
  })

  it('shows the first paragraph of a detail, 240 characters at most, and the rest on a press; without more there is no button', async () => {
    await open({ impact: { short: 'I.', detail: `${'word '.repeat(80)}end` }, architecture: { short: 'A.', detail: 'One.\n\nTwo.' }, sideEffects: { short: 'S.', detail: 'Only this.' } })
    const caption = card('Impact').querySelector('.fact-detail')?.textContent ?? ''
    expect(Array.from(caption)).toHaveLength(240)
    expect(caption.endsWith('…')).toBe(true)
    expect(card('Architecture').querySelector('.fact-detail')?.textContent).toBe('One.')
    fireEvent.click(button('Show more: Architecture'))
    expect(card('Architecture').querySelector('.fact-detail')?.textContent).toBe('One.\n\nTwo.')
    expect(within(card('Side effects')).queryByRole('button')).toBeNull()
  })

  it('cleans untrusted model text: invisible and bidi characters, joined lines', async () => {
    await open({ why: { short: 'Fix\u200B the\u202E bug\rnow' }, ways: [way({ name: 'A\u202Eb\nc', gist: 'x\u200By' })], ideas: [{ name: 'I\u200Bd', kind: 'gate', what: 'w\u202Eh' }] })
    expect(screen.getByText('Fix the bug now')).toBeTruthy()
    for (const text of ['Ab c', 'xy', 'Id', 'wh']) expect(screen.getByText(text)).toBeTruthy()
  })

  it('keeps staleness and Refresh working', async () => {
    useUi.setState({ events: { t: [toolEnd(NOW - 60_000, 'Edit')] } })
    await open()
    expect(screen.getByText('Code changed since (1 edit)')).toBeTruthy()
    fireEvent.click(button('Refresh'))
    expect(requestRefresh).toHaveBeenCalledWith('t')
  })
})

describe('the ways to solve it', () => {
  const heads = (): HTMLElement[] => within(card('The ways to solve it, and why this one')).getAllByRole('button').filter((b) => b.classList.contains('way-head'))
  const isOpen = (): boolean[] => heads().map((h) => h.getAttribute('aria-expanded') === 'true')

  it('stand as roads from the situation, the one that was taken first and open, one open at a time', async () => {
    await open({ ways: WAYS, story: { headline: 'h', scenes: [{ when: 'Storage fails once', steps: [] }] } })
    expect(document.querySelector('.ways-from')?.textContent).toBe('Storage fails once')
    expect(heads().map((h) => h.querySelector('.way-name')?.textContent)).toEqual(['Wait, then try again', 'Use a queue', 'Run it again'])
    expect(isOpen()).toEqual([true, false, false])
    fireEvent.click(heads()[1]!)
    expect(isOpen()).toEqual([false, true, false])
    expect(screen.getByText('Too much for one job.').closest('[hidden]')).toBeNull()
    expect(screen.getByText('It is small.').closest('[hidden]')).not.toBeNull()
    fireEvent.click(heads()[1]!)
    expect(isOpen()).toEqual([false, false, false])
  })

  it('say in words which was taken, and which was weighed while working or thought of afterwards', async () => {
    await open({ ways: WAYS })
    expect(heads().map((h) => h.querySelector('.way-weighed')?.textContent)).toEqual(['Taken', 'Weighed while working', 'Thought of afterwards'])
    const terms = [...document.querySelectorAll('.way-body')].map((b) => [...b.querySelectorAll('dt')].map((d) => d.textContent))
    expect(terms).toEqual([['What spoke for it', 'What it costs'], ['Why not', 'When it would be the right one'], ['How sure']])
    expect(screen.getByText(/It played no part in the decision/)).toBeTruthy()
    expect(document.querySelector('.ways-from')?.textContent).toBe('The problem')
  })

  it('never says of the taken one that it was thought of afterwards, as a session that is asked later marks all of them so', async () => {
    await open({ ways: [way({ isTaken: true, weighed: 'afterwards' }), way({ name: 'Use a queue', weighed: 'afterwards', pro: ' ' })] })
    expect(heads().map((h) => h.querySelector('.way-weighed')?.textContent)).toEqual(['Taken', 'Thought of afterwards'])
    expect([...document.querySelectorAll('.way')].map((w) => w.classList.contains('is-late'))).toEqual([false, true])
    // No heading without a text: neither for one that is missing nor for one that is empty.
    expect([...document.querySelectorAll('.way-body dt')].map((d) => d.textContent)).toEqual(['How sure'])
    expect(screen.getByText('Claude gave no more reasons for this one.')).toBeTruthy()
  })

  it('claim nothing that Claude did not say: none taken, only the taken one, or an empty list', async () => {
    const title = (): string | null | undefined => page().querySelector('.why-part > h3')?.textContent
    await open({ ways: [WAYS[0]!, WAYS[2]!], ideas: [] })
    expect(screen.getByText('Claude marked none of them as the one that it took.')).toBeTruthy()
    expect([screen.queryByText('Taken'), screen.queryByText('Why not'), title()]).toEqual([null, null, 'The ways to solve it'])
    expect(screen.getByText('What spoke against it')).toBeTruthy()
    cleanup()
    await open({ ways: [WAYS[1]!] })
    expect(screen.getByText('Taken')).toBeTruthy()
    expect(document.querySelector('.ways-from')).toBeNull()
    expect(document.querySelector('.ways.is-alone')).not.toBeNull()
    expect(screen.getByText('Claude named no other real way.')).toBeTruthy()
    cleanup()
    // Not the same as a missing one, which has the button.
    await open({ ways: [], ideas: [] })
    expect([screen.getByText('Claude named no other real way.').tagName, title()]).toEqual(['P', 'The ways to solve it'])
    expect(screen.getByText('Claude says that nothing here needs explaining.')).toBeTruthy()
    expect(within(page()).queryByRole('button', { name: /Ask Claude/ })).toBeNull()
  })

  it('that are older than the last edit say so, and offer the request where Refresh is not there already', async () => {
    useUi.setState({ running: ['t'], events: { t: [toolEnd(NOW - 60 * 60_000, 'Edit')] } })
    await open({ ways: WAYS, waysAt: NOW - 2 * 60 * 60_000, ideas: [{ name: 'Idea', kind: 'twice', what: 'w' }], ideasAt: NOW - 1 })
    expect(screen.getAllByText('Claude wrote this before the last edit of the code.')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
    fireEvent.click(button('Ask Claude for it again'))
    await screen.findByText(/^Queued\./)
    expect(requestRefresh).toHaveBeenCalledTimes(1)
    cleanup()
    useUi.setState({ events: { t: [toolEnd(NOW - 1000, 'Edit')] } })
    summaryAsks.setState({}, true)
    await open({ ways: WAYS, waysAt: NOW - 60_000 * 5 })
    expect(screen.getByText('Claude wrote this before the last edit of the code.')).toBeTruthy()
    expect([screen.queryByRole('button', { name: 'Ask Claude for it again' }), screen.queryByRole('button', { name: 'Refresh' })?.tagName]).toEqual([null, 'BUTTON'])
  })
})

describe('what helps to know', () => {
  it('has a drawing for every kind, two sentences, the file, and one step deeper on a press', async () => {
    openFile.mockResolvedValue(undefined)
    await open({ ideas: IDEA_KINDS.map((kind) => ({ name: `About ${kind}`, kind, what: 'Two sentences.', ...(kind === 'twice' && { deeper: 'It is called idempotent.', file: '/abs/a.ts', line: 3 }) })) })
    expect([...document.querySelectorAll('.idea-picture')].map((p) => [p.getAttribute('data-kind'), p.childElementCount > 0])).toEqual(IDEA_KINDS.map((k) => [k, true]))
    expect(screen.queryByText('It is called idempotent.')).toBeNull()
    fireEvent.click(button('Go one step deeper'))
    expect(screen.getByText('It is called idempotent.')).toBeTruthy()
    fireEvent.click(button('/abs/a.ts:3'))
    expect(openFile).toHaveBeenCalledWith('/abs/a.ts', 3)
  })
})

describe('the line over the ways', () => {
  it('says the same whether a way was ruled out or only thought of afterwards', async () => {
    await open({ ways: WAYS })
    expect(screen.getByText('Press a way to see what speaks for it, and what against it.')).toBeTruthy()
    cleanup()
    await open({ ways: WAYS.map((w) => ({ ...w, isTaken: false })) })
    expect(screen.getByText('Press a way to see what speaks for it, and what against it.')).toBeTruthy()
  })
})

describe('a part that Claude has not written', () => {
  const started = (over: Partial<Ticket> = {}): Ticket => ({ id: 't', source: 'manual', key: 'TD-1', title: 'x', sessionId: 's', createdAt: 1, updatedAt: 1, done: false, worktreePath: '/abs/wt', ...over })
  beforeEach(() => useUi.setState({ tickets: { t: started() }, selectedId: 't', running: ['t'] }))

  it('says what belongs there with a button that asks for it, once for all of them', async () => {
    await open()
    expect(within(page()).getByText(/Here stand the other ways to solve it/)).toBeTruthy()
    expect(within(page()).getByText(/Here stand the ideas behind the change/)).toBeTruthy()
    const asks = within(page()).getAllByRole('button', { name: 'Ask Claude for it' })
    expect(asks).toHaveLength(2)
    fireEvent.click(asks[1]!)
    await screen.findByText(/^Queued\./)
    expect(requestRefresh).toHaveBeenCalledTimes(1)
    // What became of it stands once, and the other part points there.
    expect(screen.getAllByText(/^Queued\./)).toHaveLength(1)
    expect(screen.getByText('It is part of the request above.')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByText(/^Queued\./))
    expect(within(page()).queryByRole('button', { name: 'Ask Claude for it' })).toBeNull()
  })

  it('resumes first when no session runs, and has no button for a ticket that never started', async () => {
    useUi.setState({ running: [] })
    await open()
    expect(within(page()).getAllByRole('button', { name: 'Resume and ask Claude' })).toHaveLength(2)
    cleanup()
    useUi.setState({ tickets: { t: { ...started(), sessionId: undefined } as Ticket } })
    await open()
    expect(within(page()).getByText(/Here stand the other ways to solve it/)).toBeTruthy()
    expect(within(page()).queryByRole('button', { name: /ask Claude/i })).toBeNull()
  })

  it('says at the top that the session is being resumed, when the parts point there', async () => {
    useUi.setState({ running: [], events: { t: [toolEnd(NOW, 'Edit')] } })
    const resume = vi.fn(() => new Promise(() => undefined))
    setApi({ ...getApi(), tickets: { resume } } as unknown as TdApi)
    await open({ ideas: [] })
    expect(screen.getByText('Code changed since (1 edit)')).toBeTruthy()
    fireEvent.click(button('Resume and ask Claude', page()))
    await act(async () => undefined)
    expect(resume).toHaveBeenCalled()
    expect(screen.getByText('It is part of the request above.')).toBeTruthy()
    expect(document.querySelector('.why-header')?.textContent).toContain('Resuming. The request is typed into the terminal once Claude Code is ready, and you send it.')
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
  })

  it('a refusal is told once', async () => {
    requestRefresh.mockRejectedValue(new Error('Claude Code may have a question open.'))
    await open()
    fireEvent.click(within(page()).getAllByRole('button', { name: 'Ask Claude for it' })[0]!)
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't ask Claude: Claude Code may have a question open.")
  })
})

describe('WhyImpactTab change by change', () => {
  const byChange = (): void => {
    useUi.setState({ settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, whyView: 'by-change' } } })
    openFile.mockResolvedValue(undefined)
    useUi.setState({ tickets: { t: { id: 't', source: 'manual', key: 'TD-1', title: 'x', createdAt: 1, updatedAt: 1, done: false, worktreePath: '/abs/wt' } } })
  }
  const withChanges = (): void => {
    read.mockResolvedValue(
      summary({
        changes: [
          { file: 'src/a.ts', what: 'Moved to the v5 client', why: 'v4 is retired', sideEffects: 'Retries now log' },
          { file: 'src/b.ts', what: 'Renamed a helper' }
        ]
      })
    )
  }

  it('by-change lists file chips; empty state offers the overview', async () => {
    byChange()
    withChanges()
    const { unmount } = render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Moved to the v5 client')
    expect(screen.getByText('v4 is retired')).toBeTruthy()
    expect(screen.getByText('Retries now log')).toBeTruthy()
    // The strip above the rows: why, impact and the side effects.
    const strip = screen.getByRole('region', { name: 'Summary' })
    expect(within(strip).getByText('Why short.')).toBeTruthy()
    expect(within(strip).getByText('Impact short.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'src/a.ts' }))
    expect(openFile).toHaveBeenCalledWith('/abs/wt/src/a.ts', undefined)
    expect(screen.getByRole('button', { name: 'src/b.ts' })).toBeTruthy()
    unmount()

    read.mockResolvedValue(summary())
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText("Claude hasn't listed per-file changes yet")
    fireEvent.click(screen.getByRole('button', { name: 'Show the overview' }))
    expect(useUi.getState().settings?.appearance.whyView).toBe('cards')
    expect(await screen.findByRole('heading', { name: 'What short.' })).toBeTruthy()
  })

  it('keeps Refresh and the stale notice in this view too, and cleans the text', async () => {
    byChange()
    read.mockResolvedValue(summary({ changes: [{ file: 'src/a.ts', what: 'Did\u200B it\rnow' }] }))
    useUi.setState({ events: { t: [toolEnd(NOW - 60_000, 'Edit')] } })
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Did it now')
    await screen.findByText('Code changed since (1 edit)')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(requestRefresh).toHaveBeenCalledWith('t')
  })
})

describe('change by change, with the files of git', () => {
  const file = (path: string, over: Partial<ChangedFile> = {}): ChangedFile => ({ path, state: 'changed', added: 2, removed: 1, ...over })
  const rows = (name: string): HTMLElement[] => within(screen.getByRole('list', { name })).getAllByRole('listitem').filter((li) => li.className === 'bc-row')
  const DESCRIBED = 'Files that Claude described'
  const OTHERS = 'Files that Claude has not described yet'
  beforeEach(() => {
    useUi.setState({
      settings: { ...defaultSettings, appearance: { ...defaultSettings.appearance, whyView: 'by-change' } },
      tickets: { t: { id: 't', source: 'manual', key: 'TD-1', title: 'x', createdAt: 1, updatedAt: 1, done: false, worktreePath: '/abs/wt' } }
    })
    openFile.mockResolvedValue(undefined)
  })
  const answer = (files: ChangedFile[], over: Partial<ChangeImpact> = {}): ChangeResult => ({
    kind: 'ok',
    files,
    repo: '/abs',
    graph: { kind: 'ok', impact: { unknown: [], unsure: [], direct: [], partly: [], among: [], further: [], ...over } }
  })

  it('also lists the files that Claude did not describe, and under each file what it affects', async () => {
    read.mockResolvedValue(summary({ changes: [{ file: './src/a.ts', what: 'Moved' }, { file: 'src/gone.ts', what: 'Undone since' }], affected: [{ place: 'Nightly export', effect: 'changes', what: 'w', from: 'src/a.ts' }] }))
    change.mockResolvedValue(answer([file('src/a.ts'), file('src/new.ts', { state: 'new' }), file('src/old.ts', { state: 'deleted' })], { direct: [{ path: 'web/x.ts', functions: [{ name: 'x()', line: 4 }], from: ['src/new.ts'] }] }))
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByRole('list', { name: OTHERS })
    const [a, gone] = rows(DESCRIBED)
    expect(within(a!).getByRole('list', { name: 'Affects' }).textContent).toBe('Nightly export Changes')
    expect(gone!.textContent).toContain('Git does not list it as changed')
    const [fresh, old] = rows(OTHERS)
    expect(fresh!.textContent).toContain('Claude has not described this file yet.')
    fireEvent.click(within(fresh!).getByRole('button', { name: '1 file found in the code, not checked' }))
    fireEvent.click(within(fresh!).getByRole('button', { name: 'x.ts' }))
    expect(openFile).toHaveBeenCalledWith('/abs/wt/web/x.ts', 4)
    // What is gone cannot be opened.
    expect(within(old!).queryByRole('button')).toBeNull()
  })

  it('names what may be affected, and what the graph cannot say, under each file', async () => {
    change.mockResolvedValue(answer([file('src/a.ts'), file('src/b.ts'), file('src/new.ts')], { partly: [{ path: 'web/y.ts', functions: [], from: ['src/a.ts'] }], unsure: ['src/b.ts'], unknown: ['src/new.ts'] }))
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByRole('list', { name: OTHERS })
    const [a, b, fresh] = rows(OTHERS)
    fireEvent.click(within(a!).getByRole('button', { name: '1 file may be affected' }))
    expect(within(a!).getByRole('list', { name: 'May be affected' }).textContent).toContain('y.ts')
    expect(b!.textContent).toContain('The code graph cannot place what changed here')
    expect(fresh!.textContent).toContain('Not in the code graph')
    expect(a!.textContent).not.toMatch(/Not in the code graph|cannot place/)
  })

  it('says while git is still read, and when it or the graph cannot be, that the list is not whole', async () => {
    read.mockResolvedValue(summary({ changes: [{ file: 'src/a.ts', what: 'Moved' }] }))
    let fail: (e: Error) => void = () => undefined
    change.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Moved')
    expect(screen.getByText(/Reading the change… Until then only the files that Claude described stand here\./)).toBeTruthy()
    await act(async () => fail(new Error('git is busy')))
    expect(screen.getByRole('alert').textContent).toContain("Couldn't read the change: git is busy. Only the files that Claude described stand here.")
    change.mockResolvedValue({ ...answer([file('src/a.ts')]), graph: { kind: 'unreadable', message: 'it is cut off' } } as ChangeResult)
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText(/The code graph could not be read, so only what Claude names is said to be affected: it is cut off/)).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it("opens the ticket's own file for a path of Claude in the main folder", async () => {
    read.mockResolvedValue(summary({ changes: [{ file: '/abs/src/a.ts', what: 'Moved' }, { file: '/abs/src/undone.ts', what: 'Undone' }] }))
    change.mockResolvedValue(answer([file('src/a.ts')]))
    render(<WhyImpactTab ticketId="t" />)
    fireEvent.click(await screen.findByRole('button', { name: 'src/a.ts' }))
    fireEvent.click(await screen.findByRole('button', { name: 'src/undone.ts' }))
    expect(openFile.mock.calls).toEqual([['/abs/wt/src/a.ts', undefined], ['/abs/wt/src/undone.ts', undefined]])
  })

  it('has the files of git also when Claude listed none', async () => {
    change.mockResolvedValue(answer([file('src/new.ts')]))
    render(<WhyImpactTab ticketId="t" />)
    expect(await screen.findByRole('button', { name: 'src/new.ts' })).toBeTruthy()
    expect(screen.queryByText("Claude hasn't listed per-file changes yet")).toBeNull()
  })

  it('marks nothing once all of it is merged, and keeps the words when git cannot be read', async () => {
    read.mockResolvedValue(summary({ changes: [{ file: 'src/a.ts', what: 'Moved' }] }))
    change.mockResolvedValue({ kind: 'ok', files: [], sameAs: 'main', repo: '/abs', graph: { kind: 'none' } })
    const { unmount } = render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Moved')
    expect(screen.queryByText('Git does not list it as changed')).toBeNull()
    unmount()
    change.mockRejectedValue(new Error('git'))
    render(<WhyImpactTab ticketId="t" />)
    expect(await screen.findByText('Moved')).toBeTruthy()
  })

  it('asks git only in this view', async () => {
    useUi.setState({ settings: defaultSettings })
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Why short.')
    expect(change).not.toHaveBeenCalled()
  })
})

describe('WhyImpactTab chips (I9)', () => {
  const withTicket = (over: Partial<Ticket> = {}): void =>
    useUi.setState({ tickets: { t: { id: 't', source: 'manual', key: 'TD-1', title: 'x', createdAt: 1, updatedAt: 1, done: false, worktreePath: '/abs/wt', ...over } } })
  const openChip = async (chip: string): Promise<void> => {
    await screen.findByText('Why short.')
    fireEvent.click(screen.getByRole('button', { name: chip }))
  }

  it("opens a repo-relative path in the ticket's worktree, with its line", async () => {
    openFile.mockResolvedValue(undefined)
    withTicket()
    render(<WhyImpactTab ticketId="t" />)
    await openChip('src/jobs/export.ts:42')
    expect(openFile).toHaveBeenCalledWith('/abs/wt/src/jobs/export.ts', 42)
    await act(async () => undefined)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('opens an absolute path as it is, and a no-copy ticket resolves in its repo', async () => {
    openFile.mockResolvedValue(undefined)
    withTicket({ worktreePath: undefined, repoPath: '/abs/repo' })
    render(<WhyImpactTab ticketId="t" />)
    await openChip('/abs/wt/src/lib/retry.ts')
    expect(openFile).toHaveBeenCalledWith('/abs/wt/src/lib/retry.ts', undefined)
    fireEvent.click(screen.getByRole('button', { name: 'src/jobs/export.ts:42' }))
    expect(openFile).toHaveBeenLastCalledWith('/abs/repo/src/jobs/export.ts', 42)
  })

  it("shows main's refusal: a ../ path is resolved, then refused outside the worktree", async () => {
    openFile.mockRejectedValue(new Error('Not allowed'))
    withTicket()
    render(<WhyImpactTab ticketId="t" />)
    await openChip('../outside.txt')
    expect(openFile).toHaveBeenCalledWith('/abs/wt/../outside.txt', undefined)
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't open ../outside.txt: Not allowed")
  })

  it('says so when a relative path has no folder to open it in', async () => {
    withTicket({ worktreePath: undefined })
    render(<WhyImpactTab ticketId="t" />)
    await openChip('src/jobs/export.ts:42')
    expect(openFile).not.toHaveBeenCalled()
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't open src/jobs/export.ts: start the ticket first, so it has a folder")
  })
})

describe('WhyImpactTab staleness and refresh', () => {
  it('is fresh when no code changed after the summary', async () => {
    useUi.setState({ events: { t: [toolEnd(NOW - 10 * 60_000, 'Edit'), toolEnd(NOW - 1000, 'Read')] } })
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Why short.')
    expect(screen.queryByText(/Code changed since/)).toBeNull()
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull()
  })

  it('is stale after edits: counts them and Refresh requests a new summary', async () => {
    useUi.setState({ events: { t: [toolEnd(NOW - 60_000, 'Edit'), toolEnd(NOW - 30_000, 'Write'), toolEnd(NOW - 20_000, 'Bash')] } })
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Code changed since (2 edits)')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(requestRefresh).toHaveBeenCalledWith('t')
  })

  it('shows the refresh error inline', async () => {
    requestRefresh.mockRejectedValue(new Error("Error invoking remote method 'summary:requestRefresh': Error: Session not running"))
    useUi.setState({ events: { t: [toolEnd(NOW - 60_000, 'Edit')] } })
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Code changed since (1 edit)')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect((await screen.findByRole('alert')).textContent).toBe('Session not running. Resume it first.')
  })

  it('re-reads when a summary-updated event arrives for the ticket', async () => {
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Why short.')
    read.mockResolvedValue(summary({ why: { short: 'Fresh why.' }, updatedAt: NOW }))
    act(() => useUi.getState().appendEvent('t', { kind: 'summary-updated', at: NOW, ...b }))
    await screen.findByText('Fresh why.')
    expect(read).toHaveBeenCalledTimes(2)
  })
})

describe('WhyImpactTab refresh details', () => {
  const stale = (): void => useUi.setState({ running: ['t'], events: { t: [toolEnd(NOW - 60_000, 'Edit')] } })

  it('disables Refresh while a prefill is pending, so it cannot replace the ticket message', async () => {
    prefillPending.mockResolvedValue(true)
    stale()
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Code changed since (1 edit)')
    await waitFor(() => expect((screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement).disabled).toBe(true))
    prefillPending.mockResolvedValue(false)
    await waitFor(() => expect((screen.getByRole('button', { name: 'Refresh' }) as HTMLButtonElement).disabled).toBe(false), { timeout: 3000 })
  })

  const QUEUED = 'Queued. It will be typed into the terminal when Claude Code is ready. Press Enter to send it.'
  afterEach(() => useUi.setState({ out: [] }))

  it('says the request is queued, not pasted, and that Enter sends it (M16)', async () => {
    stale()
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Code changed since (1 edit)')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByText(QUEUED)
    // The Enter is another window's then.
    act(() => useUi.setState({ out: ['t'] }))
    await screen.findByText(/Press Enter in its own window to send it\.$/)
  })

  it('drops the queued note when the app gives up typing it, and only for this ticket (M16)', async () => {
    stale()
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Code changed since (1 edit)')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByText(QUEUED)
    act(() => noticeListeners.forEach((cb) => cb('other', "Couldn't type into Claude Code. Type your request in the terminal.")))
    expect(screen.getByText(QUEUED)).toBeTruthy()
    act(() => noticeListeners.forEach((cb) => cb('t', "Couldn't type into Claude Code. Type your request in the terminal.")))
    await waitFor(() => expect(screen.queryByText(QUEUED)).toBeNull())
  })

  it('clears the refresh error when the running state changes or a new summary arrives', async () => {
    requestRefresh.mockRejectedValue(new Error('Session not running'))
    stale()
    render(<WhyImpactTab ticketId="t" />)
    await screen.findByText('Code changed since (1 edit)')
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByRole('alert')
    act(() => useUi.setState({ running: [] }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await screen.findByRole('alert')
    read.mockResolvedValue(summary({ updatedAt: NOW }))
    act(() => useUi.getState().appendEvent('t', { kind: 'summary-updated', at: NOW + 1, ...b }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })
})

describe('WhyImpactTab loading', () => {
  it('a failed read shows an error with Retry, not the empty-state copy', async () => {
    read.mockRejectedValueOnce(new Error('disk'))
    render(<WhyImpactTab ticketId="t" />)
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load the summary")
    expect(screen.queryByText(/hasn't written about/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    await screen.findByText('Why short.')
  })

  it('keeps the newer summary when an older read resolves last', async () => {
    let resolveOld: (s: TicketSummary) => void = () => undefined
    read.mockReset()
    read.mockImplementationOnce(() => new Promise<TicketSummary>((r) => (resolveOld = r)))
    read.mockResolvedValueOnce(summary({ why: { short: 'Newer why.' } }))
    render(<WhyImpactTab ticketId="t" />)
    act(() => useUi.getState().appendEvent('t', { kind: 'summary-updated', at: NOW, ...b }))
    await screen.findByText('Newer why.')
    await act(async () => resolveOld(summary({ why: { short: 'Older why.' } })))
    expect(screen.getByText('Newer why.')).toBeTruthy()
    expect(screen.queryByText('Older why.')).toBeNull()
  })
})

describe('WhyImpactTab without a summary', () => {
  const TITLE = "Claude hasn't written about this change yet"
  beforeEach(() => useUi.setState({ tickets: { t: { id: 't', source: 'manual', key: 'TD-1', title: 'x', sessionId: 's', createdAt: 1, updatedAt: 1, done: false } }, selectedId: 't' }))

  it('says what will stand there, with the request for it, and the chat is there all the same', async () => {
    useUi.setState({ running: ['t'] })
    await open(null)
    expect(screen.getByRole('heading', { name: TITLE })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Walk me through it' })).toBeTruthy()
    fireEvent.click(button('Ask Claude for it'))
    await waitFor(() => expect(requestRefresh).toHaveBeenCalledWith('t'))
  })

  it('offers a Resume when no session runs, and nothing to a ticket that never started', async () => {
    useUi.setState({ running: [] })
    await open(null)
    expect(button('Resume and ask Claude')).toBeTruthy()
    cleanup()
    useUi.setState({ tickets: {} })
    await open(null)
    expect(screen.getByRole('heading', { name: TITLE })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /ask Claude/i })).toBeNull()
  })

  it('has the chat also while it is read, and when that failed', async () => {
    read.mockReturnValue(new Promise(() => undefined))
    render(<WhyImpactTab ticketId="t" />)
    expect(await screen.findByRole('button', { name: 'Walk me through it' })).toBeTruthy()
    cleanup()
    read.mockRejectedValue(new Error('disk'))
    render(<WhyImpactTab ticketId="t" />)
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load the summary")
    expect(await screen.findByRole('button', { name: 'Walk me through it' })).toBeTruthy()
  })
})
