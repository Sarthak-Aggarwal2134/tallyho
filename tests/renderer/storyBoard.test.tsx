// The story of a board in the Graph tab: one example with two endings, the code of a box that is opened, and beside Claude's words the facts that the
// app gets from git, from its own looks, and from GitHub after a press.
import type { JSX } from 'react'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { Board, BoardState, BoardStory, StepAt, StepCode } from '@shared/board'
import type { DiffList, ReadBody } from '@shared/diff'
import type { BoardSpot, TdApi } from '@shared/ipc'
import type { PullResult } from '@shared/pulls'
import type { OwnPull, Saw } from '@shared/saw'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { BoardTab } from '../../src/renderer/src/dashboard/board/BoardTab'
import { EXAMPLE_BOARD } from '../../src/renderer/src/dashboard/board/exampleBoard'
import { exampleStep } from '../../src/renderer/src/dashboard/board/exampleSteps'
import { STORY_ORDER } from '../../src/renderer/src/dashboard/board/story/StoryBoard'
import { useOpenPath } from '../../src/renderer/src/dashboard/changes/changesStore'
import { OnlyReads } from '../../src/renderer/src/popout/onlyReads'
import { OwnPageButton } from '../../src/renderer/src/popout/OwnPageButton'
import { partsOf } from '../../src/renderer/src/preview/demoBoard'
import { useUi } from '../../src/renderer/src/store'
import { clock, dayInFull } from '../../src/renderer/src/util/time'

const asPicture = vi.hoisted(() => vi.fn())
vi.mock('../../src/renderer/src/dashboard/board/story/picture', () => ({ copyAsPicture: asPicture }))

const NOW = 1_797_900_000_000
const ticket: Ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'Fix it', sessionId: 's', repoPath: '/r', worktreePath: '/r/wt', createdAt: 1, updatedAt: 1, done: false }
const TOLD = EXAMPLE_BOARD.services[0]!.story!
/** Not every change has a path: most of what is here is without one. */
const STORY: BoardStory = { ...TOLD }
delete STORY.path
const boardWith = (over: Partial<BoardStory> = {}, headline = EXAMPLE_BOARD.headline): Board => ({ ...EXAMPLE_BOARD, headline, services: [{ ...EXAMPLE_BOARD.services[0]!, story: { ...STORY, ...over } }] })

let list: Mock<() => Promise<DiffList>>
let file: Mock<(id: string, on: string, path: string, whole: boolean) => Promise<ReadBody>>
let saw: Mock<() => Promise<Saw>>
let pull: Mock<(id: string, typed: string | null) => Promise<PullResult>>
let read: Mock<() => Promise<BoardState>>
let step: Mock<(id: string, at: StepAt) => Promise<StepCode>>
let openPage: Mock
let openOwnPage: Mock
let subs: Array<(id: string, s: BoardState) => void>
const PULL: OwnPull = { name: 'acme/shop #12', state: 'open', head: 'b', readAt: NOW - 60_000, decision: 'waits', checks: { passed: 4, failed: 0, running: 0 } }
const pass = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const PLAIN = boardWith()
async function open(board: Board = PLAIN, isOwn = false): Promise<void> {
  read.mockResolvedValue({ kept: { drawnAt: NOW, drawn: { kind: 'board', board } }, isOld: false })
  render(
    <OnlyReads value={isOwn}>
      <BoardTab ticketId="t" />
    </OnlyReads>
  )
  await pass()
  await pass()
}
const box = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-box="${id}"]`)!
const words = (el: Element | null | undefined): string => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()
const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const press = async (el: HTMLElement): Promise<void> => {
  fireEvent.click(el)
  await pass()
}
const below = (): HTMLElement | null => screen.queryByRole('region', { name: /^The code of/ })

beforeEach(() => {
  vi.useFakeTimers()
  asPicture.mockReset()
  vi.setSystemTime(NOW)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
  subs = []
  list = vi.fn(async () => ({ kind: 'ok' as const, files: [{ path: 'src/jobs/export.ts', state: 'changed' as const, added: 9, removed: 3 }, { path: 'tests/lib/retry.test.ts', state: 'new' as const, added: 41, removed: 0 }] }))
  file = vi.fn(async (_id, _on, path) => ({
    is: 'lines' as const,
    hunks: path === 'src/jobs/export.ts' ? [{ oldStart: 40, oldLines: 2, newStart: 40, newLines: 3, head: '', lines: ['     try {', '-      await uploadChunk(chunk)', '+      await retry(() => uploadChunk(chunk), {', '+        onRetry'] }] : [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 16, head: '', lines: Array.from({ length: 16 }, (_, i) => (i % 8 === 0 ? `+it('${i}', () => {` : `+line ${i + 1}`)) }]
  }))
  saw = vi.fn(async () => ({ at: NOW, hasChange: true }))
  pull = vi.fn(async () => ({ ok: false, why: 'none', reason: 'x' }) as PullResult)
  read = vi.fn()
  step = vi.fn(async (_id, at) => exampleStep(TOLD.path!.steps[at.step]))
  openPage = vi.fn()
  openOwnPage = vi.fn(async () => undefined)
  setApi({
    board: { read, draw: vi.fn(), stop: vi.fn(), step, onChanged: (cb: (typeof subs)[number]) => (subs.push(cb), () => undefined) },
    summary: { read: async () => null },
    system: { openFile: vi.fn(async () => undefined) },
    popouts: { openPage, openOwnPage },
    diff: { list, file, pull },
    testing: { saw, look: async () => ({ at: NOW }), read: async () => ({ plan: null, ticks: [], findings: null }) }
  } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  useUi.setState({ tickets: { t: ticket }, selectedId: 't' })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the first view', () => {
  it('tells the same start, how it ended before, and how it ends now, in the order in which one reads it', async () => {
    await open()
    expect([...document.querySelectorAll<HTMLElement>('.fork [data-box]')].map((b) => [b.dataset['box'], b.tabIndex])).toEqual(['start', 'before', 'before-0', 'before-1', 'now', 'now-0', 'now-1'].map((id) => [id, 0]))
    expect(words(box('start'))).toMatch(/^The night job sends .* answers:.*Part 17, with 310 orders.*part-0017\.csv.*“Busy, try again later”.*503/)
    expect(words(box('before'))).toBe('Export serviceTakes “busy” for the end and gives upThe first “no” counts as the last one, and the parts behind it are not even tried.')
    // The alarm beside it has the same message, and more of it.
    expect(words(box('before-1'))).toContain('ALERT export failed')
    expect(box('before').querySelector('b')!.textContent).toBe('gives up')
    expect(words(box('now'))).toContain('changed here')
    expect(words(box('now'))).toContain('export.ts:41')
  })

  it('says how it ends by a sign and in words, and who sees it', async () => {
    await open()
    expect([box('before-0'), box('now-0')].map((b) => [b.querySelector('.tale-sign')!.getAttribute('data-icon'), words(b).slice(0, 60)])).toEqual([['x', 'The shop owner sees: Half of the night missingParts 17 to 40'], ['check', 'The shop owner sees: The whole nightPart 17, with 310 orders']])
  })

  it('has the part of the start again where it is kept, and crossed out where it is dropped', async () => {
    // An end has the part that is kept, so the box in the middle says only what it drops.
    await open(boardWith({ now: { text: 'Drops it', drops: [1], keeps: [0] } }))
    const chips = (id: string): Array<[string, boolean]> => [...box(id).querySelectorAll('.tale-chip')].map((c) => [words(c), c.classList.contains('is-gone')])
    expect([chips('now'), chips('now-0')]).toEqual([[['Dropped here: “Busy, try again later”', true]], [['Part 17, with 310 orders', false]]])
  })

  it('has below it what can go wrong, the other case and what stays, and a number only with where it is from', async () => {
    await open()
    expect([...document.querySelectorAll('.tale-foot h3')].map(words)).toEqual(['What can go wrong', 'If the storage stays down', 'Stays the same', 'Know before you change it'])
    expect(words(document.querySelector('.tale-size'))).toBe('Lost 7 nights in 8 weeks. In 6 of them the storage was back within two seconds. Claude, from the alarms of those weeks')
    expect(words(document.querySelector('.tale-last'))).toMatch(/^Story by Claude at \d\d:\d\d · code from git$/)
  })

  it('heads each end by who it is and what they do with it, as "sees" does not fit everybody', async () => {
    await open(boardWith({ columns: [{ who: 'The disk', verb: 'has', now: { text: 'Room again', note: 'Old folders no longer pile up.' } }, { who: 'Whoever asks', now: { text: 'An answer' } }] }))
    expect([...document.querySelectorAll('.is-now .fork-who')].map(words)).toEqual(['The disk has', 'Whoever asks sees'])
    expect(words(box('now-0'))).toBe('The disk has: Room againOld folders no longer pile up.')
  })

  it('has below the lanes, without a press, the places in the code, what goes in and out, the files and the tests', async () => {
    await open()
    const [way, values, where] = ['Through the code', 'What goes in and out', 'Where, and how it is tested'].map((name) => screen.getByRole('region', { name })) as [HTMLElement, HTMLElement, HTMLElement]
    expect(within(way).getAllByRole('button').map((b) => words(b).slice(0, 26))).toEqual(['Through the code · 3 place', 'export.ts:41 each part goe', 'export.ts:42 every new try', 'export.ts:48 after the fif'])
    expect(within(values).getAllByRole('row').map((r) => words(r))).toEqual(['WhatBeforeNow', 'To Night job resultfaileddone, 40 parts', 'To Night job took240240 to 271', 'From Storage status503, and that was the end503, then 200', 'To Alerts whenat the first failureonly after 5 tries'])
    expect(within(where).getAllByRole('listitem').map(words)).toEqual(['export.ts +9 −3', 'retry.test.ts +41', 'tests It goes on after two failed uploads', 'tests It gives up after five tries', 'tests It stops at once when the storage says “too many requests”'])
    // A press on a place opens the code there.
    await press(within(way).getAllByRole('button')[3]!)
    expect([box('now').getAttribute('aria-pressed'), words(below()!.querySelector('.tale-file h3'))]).toEqual(['true', expect.stringContaining('src/jobs/export.ts')])
  })

  it('has one sentence and no column for before when none of the values was there', async () => {
    const service = { ...EXAMPLE_BOARD.services[0]!, story: STORY, calledBy: [], calls: [], facts: [{ name: 'Smallest number', now: '2' }, { name: 'Largest number', now: '20' }, { name: 'Region', before: 'west', now: 'west' }] }
    await open({ ...EXAMPLE_BOARD, services: [service] })
    const values = screen.getByRole('region', { name: 'What is set' })
    expect(within(values).getAllByRole('row').map(words)).toEqual(['WhatNow', 'Smallest number2', 'Largest number20'])
    expect(words(values.querySelector('caption'))).toBe('None of these was there before.')
  })

  it('counts a file in which only a comment changed, and does not name it', async () => {
    list.mockResolvedValue({ kind: 'ok', files: [{ path: 'src/jobs/export.ts', state: 'changed', added: 9, removed: 3 }, { path: 'src/lib/time.ts', state: 'changed', added: 1, removed: 1 }] })
    file.mockImplementation(async (_id, _on, path) => ({ is: 'lines', hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, head: '', lines: path === 'src/lib/time.ts' ? ['-// old', '+// new'] : ['-a()', '+b()'] }] }))
    await open()
    expect(words(document.querySelector('.band-where li'))).toBe('export.ts +9 −3 and 1 comment')
  })

  it('fills no hole with words of its own', async () => {
    const { start, now, explains, tests } = STORY
    await open({ ...EXAMPLE_BOARD, services: [{ ...EXAMPLE_BOARD.services[0]!, story: { start, now, explains, tests, columns: [] } }] })
    expect(document.querySelectorAll('.fork [data-box]')).toHaveLength(2)
    expect(document.querySelector('.tale-foot, .tale-size')).toBeNull()
    cleanup()
    await open(boardWith({ risk: 'none' }))
    expect(words(document.querySelector('.is-risk'))).toBe('What can go wrongClaude has looked, and found nothing.')
  })

  it('of something new says in one plain box that it was not there', async () => {
    await open(boardWith({ kind: 'new', before: { text: 'Was not there. People copied it by hand.' }, columns: [{ who: 'The user', now: { text: 'A button', is: 'good' } }] }))
    expect(box('before').className).toContain('is-missing')
    expect(words(box('now'))).toContain('· new here')
    expect(document.querySelector('[data-box="before-0"]')).toBeNull()
  })

  it('of something faster shows both numbers on one scale and by whom, and without a measure that there is none', async () => {
    const columns = [{ who: 'The user', before: { text: 'A page' }, now: { text: 'The same page' } }]
    await open(boardWith({ kind: 'faster', columns, measure: { what: 'Time', unit: 's', before: 240, now: 60, how: 'five nights', by: 'Claude' } }))
    expect([...document.querySelectorAll<HTMLElement>('.tale-bar')].map((b) => b.style.inlineSize)).toEqual(['100%', '25%'])
    expect(words(document.querySelector('.tale-measured'))).toBe('Time, measured by Claude: five nights')
    cleanup()
    await open(boardWith({ kind: 'faster', columns, measure: 'none' }))
    expect(document.querySelector('.tale-bar')).toBeNull()
    expect(screen.getAllByText('not measured')).toHaveLength(2)
  })

  it('takes markup for words', async () => {
    await open(boardWith({ now: { text: '<img src=x>', real: '<b>x</b>' } }, '<i>x</i>'))
    expect(document.querySelector('.tale img, .tale i, .tale .tale-real b')).toBeNull()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('<i>x</i>')
  })
})

describe('what the app itself knows', () => {
  /** Without the views, which stand in the same line. */
  const state = (): string => [...document.querySelector('.tale-state')!.children].filter((el) => !el.matches('.tale-views')).map(words).join('')

  it('asks GitHub only after a press, once, and shows what it said', async () => {
    let answer!: (r: PullResult) => void
    pull.mockImplementation(() => new Promise((r) => (answer = r)))
    await open()
    await pass(60_000)
    expect(pull).not.toHaveBeenCalled()
    fireEvent.click(button('Look for its pull request'))
    fireEvent.click(button('Looking…'))
    expect(pull.mock.calls).toEqual([['t', null]])
    saw.mockResolvedValue({ at: NOW, hasChange: true, pull: PULL, isPullOfNow: true })
    await act(async () => answer({ ok: true, pull: {} } as unknown as PullResult))
    await pass()
    expect(state()).toBe(`Not merged yet · PR #12 needs a reviewas of ${clock(NOW - 60_000)}checks passed2 new tests2 files, +50 −3Look again`)
    // When GitHub was asked stands in the title of the chip, and beside it where there is room; whose story it is beside the lanes, also over the code.
    const when = /^GitHub said so at \d\d:\d\d$/
    expect(document.querySelector('.tale-pull')!.getAttribute('title')).toMatch(when)
    expect(words(document.querySelector('[data-fit="asof"]'))).toMatch(/^as of \d\d:\d\d$/)
    expect(words(document.querySelector('.tale-last'))).not.toContain('pull request')
    expect(words(document.querySelector('.fork-side.is-now, .is-now .fork-side'))).toBe('Now Claude')
    await press(box('now'))
    expect(document.querySelector('.tale-pull')!.getAttribute('title')).toMatch(when)
    expect(words(document.querySelector('.tale-row.is-now .fork-side'))).toBe('Now Claude')
  })

  it('says why GitHub could not be asked, and when there is none', async () => {
    pull.mockResolvedValueOnce({ ok: false, why: 'signed-out', reason: 'Sign in first.' })
    await open()
    await press(button('Look for its pull request'))
    expect(screen.getByRole('alert').textContent).toBe('Sign in first.')
    await press(button('Look for its pull request'))
    expect([screen.queryByRole('alert'), state()]).toEqual([null, 'No pull request yet2 new tests2 files, +50 −3Look again'])
  })

  it('counts the new tests of the change by git, however many Claude named', async () => {
    await open(boardWith({ tests: [] }))
    expect(state()).toContain('2 new tests')
    // All of the file, also a large one.
    expect(file.mock.calls.find((c) => c[2] === 'tests/lib/retry.test.ts')).toEqual(['t', 'ticket', 'tests/lib/retry.test.ts', true])
    cleanup()
    list.mockResolvedValue({ kind: 'ok', files: [{ path: 'src/jobs/export.ts', state: 'changed', added: 1, removed: 1 }] })
    await open()
    expect(state()).not.toContain('new test')
  })

  it('says no number of tests when it cannot be told: another language, a file that is too large, or too many', async () => {
    const test = (path: string): DiffList => ({ kind: 'ok', files: [{ path, state: 'new', added: 9, removed: 0 }, { path: 'tests/lib/retry.test.ts', state: 'new', added: 41, removed: 0 }] })
    list.mockResolvedValue(test('tests/run.lua'))
    await open()
    expect(state()).not.toContain('new test')
    cleanup()
    list.mockResolvedValue(test('tests/data.json'))
    await open()
    expect(state()).toContain('2 new tests')
    cleanup()
    list.mockResolvedValue(test('tests/large.test.ts'))
    file.mockImplementation(async (_id, _on, path) => (path === 'tests/large.test.ts' ? { is: 'too-large' } : { is: 'lines', hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 1, head: '', lines: ["+it('a', () => {})"] }] }))
    await open()
    expect(state()).not.toContain('new test')
  })

  it('says nothing of what it cannot read', async () => {
    for (const f of [list, saw]) f.mockRejectedValue(new Error('git'))
    await open()
    expect(state()).toBe('Look for its pull request')
  })

  /** Claude's next turn is over: the code can be another one, and a pull request can be there. */
  const turnEnds = async (): Promise<void> => {
    act(() => useUi.getState().appendEvent('t', { kind: 'turn-stop', at: NOW, sessionId: 's', backgroundTasks: [] }))
    await pass()
  }

  it('takes back what it said of the code before when it cannot be read again', async () => {
    saw.mockResolvedValue({ at: NOW, hasChange: true, pull: PULL, isPullOfNow: true })
    await open()
    expect(state()).toBe(`Not merged yet · PR #12 needs a reviewas of ${clock(NOW - 60_000)}checks passed2 new tests2 files, +50 −3Look again`)
    for (const f of [list, saw]) f.mockRejectedValue(new Error('git'))
    await turnEnds()
    expect([state(), document.querySelector('.band-where code')]).toEqual(['Look for its pull request', null])
  })

  it('counts the tests of the board that is there, and never those of the one before it', async () => {
    await open()
    expect(state()).toContain('2 new tests')
    list.mockResolvedValue({ kind: 'failed', reason: 'git' } as unknown as DiffList)
    act(() => subs.forEach((cb) => cb('t', { kept: { drawnAt: NOW + 5, drawn: { kind: 'board', board: boardWith({}, 'Another') } }, isOld: false })))
    await pass()
    expect([screen.getByRole('heading', { level: 2 }).textContent, state()]).toEqual(['Another', 'Look for its pull request'])
  })

  it('says that there is no pull request only until Claude has worked on', async () => {
    await open()
    await press(button('Look for its pull request'))
    expect(state()).toContain('No pull request yet')
    await turnEnds()
    expect(state()).toBe('2 new tests2 files, +50 −3Look for its pull request')
  })
})

describe('a box that is opened', () => {
  it('has the changed lines from git, what they do, what goes in and out, the tests and what can go wrong', async () => {
    await open()
    // The tests that Claude named, and whether only comments differ in a small file.
    expect(file.mock.calls.map((c) => c[2])).toEqual(['tests/lib/retry.test.ts', 'src/jobs/export.ts'])
    await press(box('now'))
    expect(file.mock.calls.at(-1)).toEqual(['t', 'ticket', 'src/jobs/export.ts', false])
    const its = below()!
    expect([...its.querySelectorAll('.tale-line')].map(words)).toEqual(['−Removed: await uploadChunk(chunk)', '41+Added: await retry(() => uploadChunk(chunk), {', '42+Added: onRetry'])
    expect([...its.querySelectorAll('h3')].map(words)).toEqual(['All 40 parts go through this one call Claude', 'Export service src/jobs/export.ts · changed', 'What it does Claude', 'What goes in and out Claude', 'Tests for this case Claude', 'Know before you change it Claude', 'What can go wrong Claude'])
    expect(words(its.querySelector('.tale-does'))).toContain('Line 41: each part goes through the new helper')
    expect(words(document.querySelector('.tale-count'))).toBe('2 files, +50 −3')
    // Everything but the lines, their numbers and their count is Claude's word, and says so.
    expect(its.querySelectorAll('h3 .tale-by')).toHaveLength(6)
    // Its sentence leads to the example: without it the sentence ends in the air.
    expect(words(its.querySelector('.tale-three'))).toMatch(/may not fit into that: 3 parts, 31 seconds each No test covers this\.$/)
    // Nobody knows of a single test whether it passed.
    expect(its.querySelector('.tale-three section:nth-child(2) [data-icon="check"]')).toBeNull()
  })

  it('stays in sight as words above it, and another one takes its place', async () => {
    await open()
    await press(box('now'))
    expect([...document.querySelectorAll('.tale-row')].map(words)).toEqual(['BeforeTakes “busy” for the end and gives up›The shop owner sees: Half of the night missing›The team sees: An alarm at 2 in the morning', 'Now ClaudeWaits a second and sends the part again›The shop owner sees: The whole night›The team sees: One line in the log'])
    await press(box('before'))
    expect(box('before').getAttribute('aria-pressed')).toBe('true')
    // Its own code is gone: the changed place tells of it.
    expect(words(below()!.querySelector('.tale-file h3'))).toContain('src/jobs/export.ts')
  })

  it('closes with Escape, by its button and by the same box, and the keyboard is back on it', async () => {
    await open()
    box('now-0').focus()
    fireEvent.keyDown(box('now-0'), { key: 'Enter' })
    await pass()
    expect(document.activeElement).toBe(box('now-0'))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect([below(), document.activeElement === box('now-0')]).toEqual([null, true])
    await press(box('now'))
    await press(button(/^Close/))
    expect([below(), document.activeElement === box('now')]).toEqual([null, true])
  })

  it('says in words why there are no lines, and shows none of Claude', async () => {
    for (const [body, says] of [[{ is: 'held', why: 'lines', count: 9000 }, /too large/], [{ is: 'binary' }, /no text/], [{ is: 'nothing', why: 'gone' }, /not among the changes/]] as Array<[ReadBody, RegExp]>) {
      file.mockResolvedValue(body)
      await open()
      await press(box('now'))
      expect(document.querySelector('.tale-no-code')!.textContent).toMatch(says)
      cleanup()
    }
    await open(boardWith({ now: { text: 'x', file: 'src/other.ts', line: 3 } }))
    await press(box('now'))
    expect(words(below())).toContain('This change has no line in that file.')
  })

  it('leads to the whole diff at that file', async () => {
    await open()
    await press(box('now'))
    await press(button('See the whole diff'))
    let at: string | undefined
    const Probe = (): null => ((at = useOpenPath('t', 'ticket')), null)
    render(<Probe />)
    expect([useUi.getState().tab, at]).toEqual(['changes', 'src/jobs/export.ts'])
  })

  it('holds back another board until it is closed', async () => {
    await open()
    await press(box('now'))
    act(() => subs.forEach((cb) => cb('t', { kept: { drawnAt: NOW + 5, drawn: { kind: 'board', board: boardWith({}, 'Another') } }, isOld: false })))
    expect([screen.getByRole('heading', { level: 2 }).textContent, button('Show it') !== null]).toEqual([EXAMPLE_BOARD.headline, true])
    fireEvent.keyDown(box('now'), { key: 'Escape' })
    await pass()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Another')
  })

  it('takes words that somebody marks to copy for no press', async () => {
    await open()
    const marked = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'busy' } as Selection)
    await press(box('now'))
    expect(below()).toBeNull()
    marked.mockRestore()
  })
})

describe('the path of the case', () => {
  const options = (): HTMLElement[] => within(screen.getByRole('listbox', { name: 'Path of this case' })).getAllByRole('option')
  const chosen = (): string => words(options().find((o) => o.getAttribute('aria-selected') === 'true')?.querySelector('.trail-name'))
  const head = (): string => words(below()!.querySelector('.tale-file h3'))
  const does = (): string => words(below()!.querySelector('.tale-does'))

  it('stands small below the lanes, in the order in which it runs, and says how far the case came', async () => {
    await open(EXAMPLE_BOARD)
    const way = screen.getByRole('region', { name: 'Through the code' })
    expect(within(way).getAllByRole('button').map(words)).toEqual([
      'Through the code · 7 steps ›',
      '1startNight night.ts:18 Before: ran. Now: ran.',
      '2runExport export.ts:34, changed Before: ran. Now: ran.',
      '+retry retry.ts:15, changed Before: was not there. Now: ran.',
      '4putObject put.js:61 Before: ran. Now: ran.',
      '5failFor errors.js:25 Before: stopped here. Now: ran.',
      '6finishNight night.ts:31 Before: not reached. Now: ran.'
    ])
    // What belongs to a library stands in its frame, with the installed version.
    expect(within(within(way).getByRole('group', { name: 'storage-client 4.2.0, a library' })).getAllByRole('button').map((b) => words(b).slice(0, 5))).toEqual(['4putO', '5fail'])
    expect(step).not.toHaveBeenCalled()
    await press(within(way).getAllByRole('button')[4]!)
    // There all seven of them stand, and the same one is chosen.
    expect([options().length, box('now').getAttribute('aria-pressed'), chosen(), step.mock.calls]).toEqual([7, 'true', 'putObject put.js:61', [['t', { drawnAt: NOW, service: 0, step: 4 }]]])
  })

  it('opens for each box on its own step: the one that changed, where it stopped, where it begins', async () => {
    await open(EXAMPLE_BOARD)
    await press(box('now'))
    expect(chosen()).toBe('runExport export.ts:34, changed')
    await press(box('before'))
    expect(chosen()).toBe('failFor errors.js:25')
    await press(box('before'))
    expect(below()).toBeNull()
    await press(box('start'))
    expect(chosen()).toBe('startNight night.ts:18')
  })

  it('is walked by the arrow keys, and stays where it is at its ends', async () => {
    await open(EXAMPLE_BOARD)
    await press(box('start'))
    const key = async (k: string): Promise<boolean> => {
      const isFree = fireEvent.keyDown(document.activeElement!, { key: k })
      await pass()
      return isFree
    }
    options()[0]!.focus()
    expect(options().map((o) => o.tabIndex)).toEqual([0, -1, -1, -1, -1, -1, -1])
    await key('ArrowDown')
    expect([chosen(), document.activeElement === options()[1]]).toEqual(['runExport export.ts:34, changed', true])
    await key('End')
    expect(chosen()).toBe('finishNight night.ts:31')
    // The page behind it does not move either.
    expect([await key('ArrowDown'), chosen()]).toEqual([false, 'finishNight night.ts:31'])
    await key('Home')
    await key('ArrowUp')
    expect(chosen()).toBe('startNight night.ts:18')
    await key('Escape')
    expect([below(), document.activeElement === box('start')]).toEqual([null, true])
  })

  it('shows of a changed step its lines in green and red, what they do, and what is another one now', async () => {
    await open(EXAMPLE_BOARD)
    await press(box('now'))
    expect(head()).toBe('runExport src/jobs/export.ts · changed')
    expect([...below()!.querySelectorAll('.tale-line')].map(words)).toEqual(['−Removed: await uploadChunk(chunk)', '41+Added: await retry(() => uploadChunk(chunk), {', '42+Added: onRetry'])
    expect(does()).toMatch(/^What it does Claude ?Line 41: each part.*Line 42:.*Line 48:.*Before: Stopped the whole night.*Now: Stops only when one part/)
    expect(does()).toContain('Used in 1 placestartNight night.ts:18Builds on 2 functions')
  })

  it('shows of a step in a library its code as it is, that it is not ours, and the lines that matter', async () => {
    await open(EXAMPLE_BOARD)
    await press(box('before'))
    expect(head()).toBe('failFor storage-client 4.2.0 · errors.js · not our code')
    const lines = [...below()!.querySelectorAll('.tale-line')]
    expect(lines.map((l) => [l.classList.contains('is-key'), words(l)]).slice(1, 4)).toEqual([[false, expect.stringMatching(/^26 ?const \{ status/)], [true, expect.stringMatching(/^27 ?›This matters: const error/)], [true, expect.stringMatching(/^28 ?›This matters: error\.status/)]])
    expect(does()).toContain('Before: The error went up through steps 4 and 3, and step 2 ended the night.')
    // Git has nothing on it, and nobody knows who else uses it.
    expect(file.mock.calls.map((c) => c[2])).not.toContain('storage-client/lib/errors.js')
    expect(does()).not.toContain('Used in')
    expect(screen.queryByRole('button', { name: 'See the whole diff' })).toBeNull()
  })

  it('says in words where the error was caught, what else is changed, and what the tests run', async () => {
    list.mockResolvedValue({ kind: 'ok', files: [{ path: 'src/jobs/export.ts', state: 'changed', added: 9, removed: 3 }, { path: 'tests/lib/retry.test.ts', state: 'new', added: 41, removed: 0 }, { path: 'src/lib/config.ts', state: 'changed', added: 2, removed: 1 }] })
    await open(EXAMPLE_BOARD)
    await press(box('now'))
    expect(words(below()!.querySelector('.trail-legend'))).toBe('stopped here, caught in step 2 not reached')
    expect(words(below()!.querySelector('.trail-off'))).toBe('Also changed: tests +41, config.ts +2 −1')
    expect(words(below()!.querySelector('.tale-three section:nth-child(2)'))).toMatch(/^What the tests run Claude ?From retry to failFor\. Only the storage itself is a stand-in\./)
  })

  it('says so when the function is not there any more, and shows a step as it is when the change has left its file', async () => {
    step.mockResolvedValue({ is: 'gone' })
    await open(EXAMPLE_BOARD)
    await press(box('before'))
    expect(words(below())).toContain('This function is not there any more.')
    cleanup()
    list.mockResolvedValue({ kind: 'ok', files: [] })
    step.mockImplementation(async (_id, at) => exampleStep(TOLD.path!.steps[at.step]))
    await open(EXAMPLE_BOARD)
    await press(box('now'))
    expect([head(), words(below()!.querySelector('.tale-line'))]).toEqual(['runExport src/jobs/export.ts · not changed', expect.stringContaining('export async function runExport')])
  })

  it('takes a name for words, and marks what of the own code runs inside of a library', async () => {
    const steps = TOLD.path!.steps.map((s, i) => (i === 5 ? { ...s, name: '<b>x</b>' } : i === 4 ? s : i === 3 ? { ...s, library: { name: '<i>kit</i>' } } : i === 6 ? { ...s, library: { name: '<i>kit</i>' } } : s))
    await open(boardWith({ path: { steps } }))
    const way = screen.getByRole('region', { name: 'Through the code' })
    expect(way.querySelector('b, .trail-library i')).toBeNull()
    expect(words(way)).toContain('<i>kit</i> · a library')
  })
})

it('a step of a board that another one waits behind is not told as gone from the code', async () => {
  step.mockResolvedValue({ is: 'unread' })
  await open(EXAMPLE_BOARD)
  await press(box('before'))
  expect(words(below())).toContain('Its code cannot be read now.')
  step.mockRejectedValue(new Error('x'))
  await press(document.querySelector<HTMLElement>('[data-step="0"]')!)
  expect(words(below())).toContain('Its code cannot be read now.')
})

it('a renamed test file has no new tests', async () => {
  list.mockResolvedValue({ kind: 'ok', files: [{ path: 'tests/new.test.ts', state: 'new', added: 9, removed: 0 }, { path: 'tests/old.test.ts', state: 'deleted', added: 0, removed: 9, isNow: 'tests/new.test.ts' }] })
  file.mockImplementation(async (_id, _on, path) => ({ is: 'lines', hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, head: '', lines: path === 'tests/new.test.ts' ? ["+it('a', () => {", "+it('b', () => {"] : ["-it('a', () => {"] }] }))
  await open()
  expect(file.mock.calls.map((c) => c[2])).not.toContain('tests/old.test.ts')
  expect(words(document.querySelector('.tale-state'))).toContain('2 new tests')
})

it('a place on the path that the board does not have is the one of the box, and a row takes the keyboard', async () => {
  read.mockResolvedValue({ kept: { drawnAt: NOW, drawn: { kind: 'board', board: EXAMPLE_BOARD } }, isOld: false })
  render(<BoardTab ticketId="t" spot={{ view: 'changed', service: 0, box: 'now', step: 99 }} />)
  await pass()
  await pass()
  expect(document.querySelectorAll('[data-step][tabindex="0"]')).toHaveLength(1)
})

describe('a path that the app is not sure of', () => {
  const way = (): HTMLElement => screen.getByRole('region', { name: 'Through the code' })
  const LOST = 'The path is left out: the app could not find the change on it.'

  it('says of a step that may have changed neither that it did nor that it did not, and leads to the whole diff', async () => {
    const steps = TOLD.path!.steps.map((s) => (s.isChanged ? s : { ...s, isUnsure: true as const }))
    const at = steps.findIndex((s) => s.isUnsure && !s.library)
    list.mockResolvedValue({ kind: 'ok', files: [{ path: steps[at]!.file, state: 'changed', added: 1, removed: 0 }] })
    await open(boardWith({ path: { ...TOLD.path!, steps } }))
    await press(box('now'))
    await press(document.querySelector<HTMLElement>(`[data-step="${at}"]`)!)
    expect(words(below()!.querySelector('.tale-file h3'))).toBe(`${steps[at]!.name} ${steps[at]!.file}`)
    expect(within(below()!).getByRole('button', { name: 'See the whole diff' })).toBeTruthy()
  })

  it('is told when it is left out, with the changed places in its stead', async () => {
    await open(boardWith({ isPathLost: true }))
    expect(within(way()).getAllByRole('button').map(words)[0]).toBe('Through the code · 3 places ›')
    expect(words(way())).toContain(LOST)
    await press(box('now'))
    expect(words(below()!.querySelector('.tale-file'))).toContain(LOST)
    cleanup()
    await open(boardWith({ isPathLost: true, explains: [] }))
    expect(words(way())).toBe(`Through the code · no path ›${LOST}`)
    cleanup()
    await open()
    expect(words(document.body)).not.toContain(LOST)
  })
})

describe('the views', () => {
  it('are three, and a board of before the stories opens on what it has and says how to get one', async () => {
    await open({ ...EXAMPLE_BOARD, services: EXAMPLE_BOARD.services.map(partsOf) })
    const chosen = (): string | null | undefined => screen.getAllByRole('radio').find((r) => r.closest('.tale-views') && r.getAttribute('aria-checked') === 'true')?.textContent
    expect(chosen()).toBe('How it connects')
    expect(screen.getByRole('region', { name: 'Export service' })).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: 'What changed' }))
    expect(screen.getByText(/Draw it again to see it/)).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: `All cases · ${EXAMPLE_BOARD.cases.length}` }))
    expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(EXAMPLE_BOARD.cases.length + 3)
  })
})

describe('all cases', () => {
  const CASES: Board['cases'] = [
    { when: 'fails once', before: 'The night is lost', now: 'The part is sent again', was: 'bad', is: 'good', note: 'Nobody has to start it by hand.', often: '31', test: { file: 'tests/lib/retry.test.ts', line: 15 } },
    { when: 'answers at once', before: 'The part is saved' },
    { when: 'is slow all night', before: 'The night is lost', now: 'It ends after an hour', isRisk: true, test: 'none' }
  ]
  const all = async (over: Partial<Board> = {}): Promise<void> => {
    await open({ ...boardWith(), casesOf: 'The storage', oftenIn: 'in May', cases: CASES, ...over })
    fireEvent.click(screen.getByRole('radio', { name: `All cases · ${CASES.length}` }))
  }
  const rows = (): string[] => within(screen.getByRole('table')).getAllByRole('row').map(words)

  it('have before and now, what follows, how often where a number is known, and whether a test covers it', async () => {
    await all()
    expect(rows()).toEqual([
      'When the storage …BeforeNowin MayTest',
      'Different now',
      'fails oncetold in “What changed”The night is lostThe part is sent againNobody has to start it by hand.31retry.test.ts:15',
      'Can go wrong now',
      'is slow all nightThe night is lostIt ends after an hournot knownnone',
      'The same as before',
      'answers at onceThe part is savedthe same'
    ])
    expect([...document.querySelectorAll('.cases .case-end')].map((e) => e.querySelector('.tale-sign')?.getAttribute('data-icon'))).toEqual(['x', 'check', undefined, undefined, undefined])
  })

  it('have a place in the code of which only the name of the file gives way, in its middle, and a sign right before its words', async () => {
    await all()
    const place = document.querySelector('.cases .board-place')!
    expect([...place.children].map((x) => [x.className, x.textContent])).toEqual([['place-head', 'retry.t'], ['', 'est.ts:15']])
    expect(place.getAttribute('title')).toBe('Open tests/lib/retry.test.ts')
    expect([...button('is slow all night').parentElement!.children].map((x) => x.getAttribute('data-icon') ?? x.tagName)).toEqual(['triangle-alert', 'BUTTON'])
  })

  it('have no column of which nothing is known', async () => {
    await all({ cases: CASES.map(({ when, before, now }) => ({ when, ...(before !== undefined && { before }), ...(now !== undefined && { now }) })) })
    expect(rows()[0]).toBe('When the storage …BeforeNow')
  })

  it('tell one of them as the first view does, and lead back to it', async () => {
    await all()
    await press(button('is slow all night'))
    expect(words(box('start'))).toBe('When the storage is slow all night')
    expect([words(box('before')), words(box('now'))]).toEqual(['The night is lost', 'It ends after an hourNo test covers this.'])
    expect(document.activeElement).toBe(button('‹ All cases'))
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(document.activeElement).toBe(button('is slow all night'))
    // Words that somebody marks to copy are no press.
    vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'lost' } as Selection)
    await press(screen.getAllByText('The night is lost')[0]!)
    vi.restoreAllMocks()
    expect(rows()).toHaveLength(7)
  })

  it('lead to the first view for the one that it tells', async () => {
    await open()
    fireEvent.click(screen.getByRole('radio', { name: /^All cases/ }))
    const [told] = screen.getAllByText('told in “What changed”').map((x) => x.closest('tr')!)
    await press(within(told!).getAllByRole('button')[0]!)
    expect(box('before-0')).toBeTruthy()
  })
})

describe('the room', () => {
  /** `each`: how high a part of a kind is. What always stands there takes 100. */
  const px: { height: number; each: Record<string, number> } = { height: 420, each: {} }
  beforeEach(() => {
    Object.assign(px, { height: 420, each: {} })
    const isShown = (el: Element): boolean => el.classList.contains('is-in')
    const says = (view: Element): number => (view.querySelector('.tale-says > :not([hidden])') ? 30 : 0)
    const high = (view: Element): number => 100 + says(view) + [...view.querySelectorAll('[data-fit]')].reduce((n, el) => n + (isShown(el) ? (px.each[el.getAttribute('data-fit')!.split(' ')[0]!] ?? 0) : 0), 0)
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get(this: HTMLElement) { return this.classList.contains('tale') ? px.height : this.classList.contains('tale-says') ? says(this.parentElement!) : 0 } })
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get(this: HTMLElement) { return this.classList.contains('tale-in') ? high(this) : 0 } })
  })
  afterEach(() => {
    for (const key of ['clientHeight', 'scrollHeight']) Reflect.deleteProperty(HTMLElement.prototype, key)
  })
  const without = (): string[] => [...new Set([...document.querySelectorAll('[data-fit]:not(.is-in)')].map((el) => el.getAttribute('data-fit')!.split(' ')[0]!))]

  it('is given part by part: first the words of the lanes, then the foot, then the band, then larger words for the ends, and at last the last line', async () => {
    expect(STORY_ORDER).toEqual(['more', 'note', 'real', 'foot', 'band', 'short', 'values', 'where', 'way', 'large', 'asof', 'last'])
    px.each = { note: 10, real: 10, foot: 10, band: 20, short: 100, values: 100, where: 60, large: 5, last: 10 }
    // 100, and 7 notes, 5 real things and 3 parts of the foot of 10 each, and the headings: 270 before the first part of the band.
    for (const [height, out] of [
      [550, []],
      [549, ['last']],
      [534, ['large', 'last']],
      [490, ['where']],
      [390, ['values', 'where']],
      [290, ['short', 'values', 'where']],
      [274, ['short', 'values', 'where', 'large', 'last']],
      [269, ['band', 'short', 'values', 'where', 'last']]
    ] as const) {
      px.height = height
      await open()
      expect([height, without().toSorted()]).toEqual([height, out.toSorted()])
      // The two lanes, their ends and what can go wrong are always there.
      expect(document.querySelectorAll('.fork [data-box]')).toHaveLength(7)
      expect(document.querySelectorAll('.fork-lane.is-in')).toHaveLength(out.some((x) => x === 'large') ? 0 : 2)
      expect(document.querySelector('.is-risk')).toBeTruthy()
      cleanup()
    }
  })

  it('that a lane does not have for larger words leaves the lane as it was, and Play lights it as ever', async () => {
    px.each = { large: 900 }
    await open()
    expect([without(), document.querySelectorAll('.fork-lane [data-box]').length]).toEqual([['large'], 6])
    const seen = new Set<string>()
    await press(button('Play'))
    for (let i = 0; i < 80; i++) {
      for (const p of document.querySelectorAll<HTMLElement>('[data-lit]')) seen.add(p.dataset['box'] ?? '')
      await pass(500)
    }
    expect([...seen]).toEqual(expect.arrayContaining(['before', 'before-0', 'now', 'now-1']))
  })

  it('is measured anew when a line about the board comes or goes: it takes of the same room', async () => {
    px.each = { band: 20, values: 100 }
    px.height = 220
    await open()
    expect(without()).toEqual([])
    const tell = (state: Partial<BoardState>): Promise<void> => act(async () => subs.forEach((s) => s('t', { kept: { drawnAt: NOW, drawn: { kind: 'board', board: PLAIN } }, ...state })))
    await tell({ isOld: true })
    expect(without()).toEqual(['values'])
    await tell({ isOld: false })
    expect(without()).toEqual([])
  })

  it('that is too little for the path has four steps of it before anything else of the band, and says how many there are', async () => {
    const way = (): HTMLElement => screen.getByRole('region', { name: 'Through the code' })
    const steps = (): string[] => within(way()).getAllByRole('button').slice(1).map((b) => words(b).slice(0, 9))
    px.each = { short: 90, way: 60, values: 100 }
    for (const [height, out, shown] of [
      [350, [], ['1startNig', '2runExpor', '+retry re', '4putObjec', '5failFor ', '6finishNi']],
      [349, ['way'], ['1startNig', '+retry re', '5failFor ', '6finishNi']],
      [190, ['way', 'values'], ['1startNig', '+retry re', '5failFor ', '6finishNi']]
    ] as const) {
      px.height = height
      await open(EXAMPLE_BOARD)
      expect([height, without(), steps()]).toEqual([height, out, shown])
      cleanup()
    }
    await open(EXAMPLE_BOARD)
    expect(words(way().querySelector('.is-brief'))).toMatch(/1startNight .*1 more \+retry .*2 more 5failFor .*6finishNight/)
    expect(words(way().querySelector('h3'))).toBe('Through the code · 7 steps ›')
  })

  it('that a part of the band does not get leaves its heading, which says how much there is and leads to it', async () => {
    px.each = { values: 600, short: 600, where: 600 }
    px.height = 600
    await open()
    const band = document.querySelector<HTMLElement>('.tale-band')!
    expect([...band.querySelectorAll('h3')].map(words)).toEqual(['Through the code · 3 places ›', 'What goes in and out · 4 values ›', 'Where, and how it is tested · 2 files, 3 tests ›'])
    await press(within(band).getByRole('button', { name: /^What goes in and out/ }))
    expect([below() !== null, box('now').getAttribute('aria-pressed')]).toEqual([true, 'true'])
  })

  it('lower than 560 px opens the board in a window of its own for the code of a box, and from there on below it', async () => {
    px.height = 559
    await open()
    expect(screen.queryByRole('button', { name: 'Copy as picture' })).toBeNull()
    await press(box('now'))
    expect([openOwnPage.mock.calls, below()]).toEqual([[['t', 'board', { view: 'changed', service: 0, box: 'now' }]], null])
    cleanup()
    px.height = 560
    await open()
    await press(box('now'))
    expect(below()).toBeTruthy()
  })
})

it('the button for its own window knows where somebody is on the board', async () => {
  await open(EXAMPLE_BOARD)
  render(<OwnPageButton ticketId="t" page="board" />)
  const at = async (): Promise<unknown> => (await press(button('Open the board in its own window')), openOwnPage.mock.lastCall![2])
  expect(await at()).toEqual({ view: 'changed', service: 0 })
  await press(box('before'))
  fireEvent.keyDown(screen.getAllByRole('option').find((o) => o.tabIndex === 0)!, { key: 'ArrowUp' })
  await pass()
  expect(await at()).toEqual({ view: 'changed', service: 0, box: 'before', step: 4 })
  fireEvent.keyDown(box('before'), { key: 'Escape' })
  fireEvent.click(screen.getByRole('radio', { name: 'How it connects' }))
  await pass()
  expect(await at()).toEqual({ view: 'connects', service: 0 })
})

it('a window of its own begins where the press led to, and goes where the next one leads', async () => {
  read.mockResolvedValue({ kept: { drawnAt: NOW, drawn: { kind: 'board', board: EXAMPLE_BOARD } }, isOld: false })
  const page = (spot: BoardSpot): JSX.Element => (
    <OnlyReads value>
      <BoardTab ticketId="t" spot={spot} />
    </OnlyReads>
  )
  const { rerender } = render(page({ view: 'changed', service: 0, box: 'now', step: 5 }))
  await pass()
  await pass()
  expect(box('now').getAttribute('aria-pressed')).toBe('true')
  expect(words(screen.getAllByRole('option').find((o) => o.getAttribute('aria-selected') === 'true'))).toContain('failFor')
  rerender(page({ view: 'cases', service: 0 }))
  await pass()
  expect(screen.getByRole('table')).toBeTruthy()
  rerender(page({ view: 'changed', service: 7, box: 'before-1' }))
  await pass()
  // A part that this board does not have is none to go to.
  expect(box('before-1').getAttribute('aria-pressed')).toBe('true')
})

it('in a window of its own asks nobody: the look at the pull request leads to the app, and the code opens there too', async () => {
  await open(EXAMPLE_BOARD, true)
  await press(button('Look for its pull request'))
  expect([openPage.mock.calls, pull.mock.calls]).toEqual([[['board']], []])
  await press(box('now'))
  expect(below()).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'See the whole diff' })).toBeNull()
})

describe('larger', () => {
  const tale = (): HTMLElement => screen.getByRole('article')
  const size = (): string => document.querySelector<HTMLElement>('.tale-in')!.style.transform
  const key = (k: string): boolean => fireEvent.keyDown(tale(), { key: k, metaKey: true, ctrlKey: true })

  it('it grows by the keys and by a pinch, up to twice its size, and only then has the way back', async () => {
    await open()
    expect([size(), screen.queryByRole('group', { name: 'Size of the board' })]).toEqual(['', null])
    // The key is the board's then, and not the menu's.
    expect(key('=')).toBe(false)
    expect([size(), tale().classList.contains('is-zoomed')]).toEqual(['scale(1.25)', true])
    for (let i = 0; i < 9; i++) key('+')
    expect(size()).toBe('scale(2)')
    fireEvent.click(button('Fit'))
    fireEvent.wheel(tale(), { deltaY: -20, ctrlKey: true })
    expect(size()).toMatch(/^scale\(1\.22/)
    fireEvent.wheel(tale(), { deltaY: -20 })
    expect(size()).toMatch(/^scale\(1\.22/)
    fireEvent.keyDown(tale(), { key: 'Escape' })
    expect(size()).toBe('')
    expect(key('a')).toBe(true)
  })

  it('the keys are stopped at every size, and only while the keyboard is in the board', async () => {
    await open()
    expect(['=', '+', '-', '0'].map(key)).toEqual([false, false, false, false])
    expect(size()).toBe('')
    expect(['-', '0'].map(key)).toEqual([false, false])
    expect(fireEvent.keyDown(document.body, { key: '=', metaKey: true, ctrlKey: true })).toBe(true)
    expect(size()).toBe('')
  })

  it('it is moved by a drag that begins on the ground, and not by one on words', async () => {
    await open()
    key('+')
    await pass(20)
    const drag = (from: Element): number => {
      tale().scrollLeft = 50
      fireEvent.pointerDown(from, { button: 0, clientX: 100, clientY: 0 })
      fireEvent.pointerMove(window, { clientX: 70, clientY: 0 })
      fireEvent.pointerUp(window)
      fireEvent.pointerMove(window, { clientX: 0, clientY: 0 })
      return tale().scrollLeft
    }
    expect([drag(document.querySelector('.fork')!), drag(box('now'))]).toEqual([80, 50])
  })
})

describe('Copy as picture', () => {
  const copy = (): HTMLElement => button(/^(Copy as picture|Copied)$/)
  it('has the key of the ticket and the day, says for a moment that it is done, and is in every view and beside the code of a box', async () => {
    asPicture.mockResolvedValue(true)
    await open()
    for (const name of [/^All cases/, 'How it connects', 'What changed']) {
      fireEvent.click(screen.getByRole('radio', { name }))
      expect(copy()).toBeTruthy()
    }
    await press(box('now'))
    await press(copy())
    expect(asPicture.mock.calls).toEqual([['t', screen.getByRole('article', { name: 'The board of this change' }), { key: 'TD-1', title: 'Fix it', day: `drawn ${dayInFull(NOW)}` }]])
    expect(words(copy())).toBe('Copied')
    await pass(1700)
    expect(words(copy())).toBe('Copy as picture')
  })

  it('that did not work says so, and what to do', async () => {
    asPicture.mockResolvedValue(false)
    await open()
    await press(copy())
    expect([words(screen.getByRole('alert')), words(copy())]).toEqual(['The picture could not be copied. Try again, with the whole board in sight.', 'Copy as picture'])
    await pass(6100)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('without a ticket that the window knows copies nothing, as nobody would see whose board it is', async () => {
    await open()
    act(() => useUi.setState({ tickets: {} }))
    await press(copy())
    expect([screen.getByRole('alert').textContent, asPicture.mock.calls]).toEqual([expect.stringMatching(/could not be copied/), []])
  })

  it('is not there for the example, which is about nobody’s ticket', async () => {
    read.mockResolvedValue({ kept: null })
    render(<BoardTab ticketId="t" />)
    await pass()
    await press(button('See an example'))
    expect(screen.getByRole('article', { name: 'Example of a board' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Copy as picture' })).toBeNull()
  })
})

describe('Play', () => {
  const lit = (): string[] => [...document.querySelectorAll<HTMLElement>('[data-lit]')].map((p) => p.dataset['box'] ?? p.className.split(' ')[0]!)
  it('lights the parts of a view one after the other, and ends by itself, by its button and with another view', async () => {
    await open()
    await press(button('Play'))
    const seen = [lit().join()]
    for (let i = 0; i < 60 && lit().length > 0; i++) {
      await pass(1000)
      if (lit().join() !== seen.at(-1)) seen.push(lit().join())
    }
    expect(seen).toEqual(['start', 'before', 'before-0,before-1', 'now', 'now-0,now-1', 'tale-band', 'tale-foot', ''])
    await press(button('Play'))
    await press(button('Stop'))
    expect(lit()).toEqual([])
    await press(button('Play'))
    fireEvent.click(screen.getByRole('radio', { name: 'How it connects' }))
    await pass()
    expect([lit(), button('Play')]).toEqual([[], expect.anything()])
  })

  it('is not there for somebody who wants less motion', async () => {
    vi.stubGlobal('matchMedia', (media: string) => ({ matches: media.includes('reduce'), addEventListener: () => undefined, removeEventListener: () => undefined }))
    await open()
    expect(screen.queryByRole('button', { name: 'Play' })).toBeNull()
  })
})
