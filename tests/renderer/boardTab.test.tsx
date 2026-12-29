// The board in the Graph tab: its states, the one press that costs, the walk, the card of a line, and a board that comes while another is read.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { Board, BoardState, KeptBoard } from '@shared/board'
import type { AppPart, TdApi } from '@shared/ipc'
import type { TicketSummary } from '@shared/summary'
import type { Ticket } from '@shared/ticket'
import { useUi } from '../../src/renderer/src/store'
import { setApi } from '../../src/renderer/src/api'
import { BoardTab } from '../../src/renderer/src/dashboard/board/BoardTab'
import { EXAMPLE_BOARD } from '../../src/renderer/src/dashboard/board/exampleBoard'
import { partsOf } from '../../src/renderer/src/preview/demoBoard'
import { SETTLES_MS } from '../../src/renderer/src/meetings/useStrip'
import { OnlyReads } from '../../src/renderer/src/popout/onlyReads'

const NOW = 1_797_900_000_000
const ticket: Ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'Fix it', sessionId: 's', repoPath: '/r', worktreePath: '/r/wt', createdAt: 1, updatedAt: 1, done: false }
const field = { short: '' }
const summary: TicketSummary = {
  ...{ why: { short: 'Nights were lost' }, what: field, sideEffects: field, architecture: field, impact: field, updatedAt: NOW },
  ways: [{ name: 'A queue', gist: 'more to run', isTaken: false, weighed: 'working', pro: 'a', con: 'b' }, { name: 'Trying again', gist: 'x', isTaken: true, weighed: 'working', pro: 'a', con: 'b' }]
}
const kept = (board: Board, drawnAt = NOW): KeptBoard => ({ drawnAt, drawn: { kind: 'board', board } })
/** As a board was before there were stories: it opens on what it has. */
const PARTS: Board = { ...EXAMPLE_BOARD, services: EXAMPLE_BOARD.services.map(partsOf) }
const view = (name: RegExp): void => void fireEvent.click(screen.getByRole('radio', { name }))
const small = (headline: string): Board => ({
  headline,
  services: [{ name: 'Report', kind: 'service', before: [], now: [{ text: 'Writes it', file: 'src/a.ts', line: 7 }], facts: [], calledBy: [], calls: [{ name: 'Mail', kind: 'queue', in: [{ name: 'to', before: 'a', now: 'b' }], out: [], wrong: ['It waits'] }] }],
  cases: [{ when: 'It is late', before: 'x', now: 'y' }]
})

let read: Mock<(id: string) => Promise<BoardState>>
let draw: Mock<(id: string) => Promise<BoardState>>
let stop: Mock<(id: string) => Promise<void>>
let openFile: Mock
let openPage: Mock<(part?: AppPart) => void>
let subs: Array<(id: string, s: BoardState) => void>
const tell = (state: BoardState, id = 't'): void => act(() => subs.forEach((cb) => cb(id, state)))
const pass = (ms = 0): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
/** Once "Draw" takes a press. */
async function open(state: BoardState, isOwn = false): Promise<ReturnType<typeof render>> {
  read.mockResolvedValue(state)
  const view = render(
    <OnlyReads value={isOwn}>
      <BoardTab ticketId="t" />
    </OnlyReads>
  )
  await pass()
  await pass(SETTLES_MS)
  return view
}
/** As a browser does it: Enter on the button that has the keyboard clicks it, with detail 0. */
async function enter(): Promise<void> {
  const el = document.activeElement!
  if (fireEvent.keyDown(el, { key: 'Enter' }) && el instanceof HTMLButtonElement) fireEvent.click(el, { detail: 0 })
  fireEvent.keyUp(el, { key: 'Enter' })
  await pass()
}
const button = (name: string | RegExp): HTMLButtonElement => screen.getByRole('button', { name })
const has = (name: string | RegExp): boolean => screen.queryByRole('button', { name }) !== null
const press = async (name: string | RegExp, detail = 1): Promise<void> => {
  fireEvent.click(button(name), { detail })
  await pass()
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined, removeEventListener: () => undefined }))
  subs = []
  read = vi.fn()
  draw = vi.fn(async () => ({ kept: null, run: { startedAt: NOW } }))
  stop = vi.fn(async () => undefined)
  openFile = vi.fn(async () => undefined)
  openPage = vi.fn()
  const onChanged = (cb: (typeof subs)[number]): (() => void) => {
    subs.push(cb)
    return () => void (subs = subs.filter((s) => s !== cb))
  }
  setApi({ board: { read, draw, stop, onChanged }, summary: { read: async () => summary }, system: { openFile }, popouts: { openPage } } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  useUi.setState({ tickets: { t: ticket }, selectedId: 't' })
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('without a board', () => {
  it('says what one is, and that drawing it uses some of the limit', async () => {
    await open({ kept: null })
    expect(screen.getByText(/^Claude can tell what this change does/)).toBeTruthy()
    expect(button('Draw the board')).toBeTruthy()
    expect(screen.getByText('It uses some of your Claude limit.')).toBeTruthy()
    expect(draw).not.toHaveBeenCalled()
  })

  it('draws once, however often the button is pressed, and gives the keyboard to Stop', async () => {
    let answer!: (s: BoardState) => void
    draw.mockImplementation(() => new Promise((r) => (answer = r)))
    await open({ kept: null })
    button('Draw the board').focus()
    fireEvent.click(button('Draw the board'), { detail: 1 })
    fireEvent.click(button('Starting…'), { detail: 2 })
    fireEvent.click(button('Starting…'), { detail: 1 })
    expect(draw.mock.calls).toEqual([['t']])
    await act(async () => answer({ kept: null, run: { startedAt: NOW, doing: 'Reads a.ts' } }))
    expect(document.activeElement).toBe(button('Stop'))
    expect(screen.getByText('Reads a.ts')).toBeTruthy()
    expect(has('Draw the board')).toBe(false)
  })

  it('a double click or a held Enter on what takes the place of a button does nothing', async () => {
    await open({ kept: null, run: { startedAt: NOW - 61_000 } })
    expect(document.querySelector('.board-doing')?.textContent).toMatch(/since \d\d:\d\d, 1:01$/)
    await press('Stop', 2)
    expect(stop).not.toHaveBeenCalled()
    expect(fireEvent.keyDown(button('Stop'), { key: 'Enter', repeat: true })).toBe(false)
    await press('Stop')
    expect(stop.mock.calls).toEqual([['t']])
  })

  it.each<[string, BoardState, RegExp, string | null]>([
    ['failed', { kept: null, failure: 'It took too long.' }, /It took too long/, 'Try again'],
    ['cannot', { kept: null, cannot: 'This Claude Code is too old.' }, /too old/, null],
    ['unreadable', { kept: null, isUnreadable: true }, /cannot be read.*the old file stays/, 'Draw it again'],
    ['unreadable and cannot', { kept: null, isUnreadable: true, cannot: 'It cannot be read: try again.' }, /cannot be read/, null],
    ['failed and cannot', { kept: null, failure: 'It took too long.', cannot: 'Nothing has changed.' }, /Nothing has changed/, null],
    ['nothing', { kept: { drawnAt: NOW, drawn: { kind: 'nothing', why: 'Only a test changed.' } }, isOld: false }, /Only a test changed/, null],
    ['nothing, and old', { kept: { drawnAt: NOW, drawn: { kind: 'nothing', why: 'Only a test changed.' } }, isOld: true }, /The code has changed since/, 'Draw it again']
  ])('%s: says so, and has the button only where it helps', async (_name, state, words, name) => {
    await open(state)
    expect(screen.getByText(words)).toBeTruthy()
    const all = screen.getAllByRole('button').map((b) => b.textContent)
    expect(all).toEqual(name === null ? ['See an example'] : [name, 'See an example'])
  })

  it('could not be read: says why, and reads again', async () => {
    read.mockRejectedValue(new Error('No such ticket'))
    render(<BoardTab ticketId="t" />)
    await pass()
    expect(screen.getByRole('alert').textContent).toContain('No such ticket')
    read.mockResolvedValue({ kept: kept(small('One')), isOld: false })
    await press('Retry')
    expect(screen.getByRole('heading', { name: 'One' })).toBeTruthy()
  })

  it('a press that main refuses says why and can be made again', async () => {
    draw.mockRejectedValue(new Error('No room for another one'))
    await open({ kept: null })
    await press('Draw the board')
    expect(screen.getByRole('alert').textContent).toBe('No room for another one')
    await pass(SETTLES_MS)
    await press('Draw the board')
    expect(draw).toHaveBeenCalledTimes(2)
  })

  it('has an example, which says so all the time, opens no file, and gives the keyboard back', async () => {
    await open({ kept: null })
    await press('See an example')
    // It is a story like that of a change, with the lines of its own.
    const example = screen.getByRole('article', { name: 'Example of a board' })
    for (const name of [/^All cases/, 'How it connects', 'What changed']) {
      fireEvent.click(within(example).getByRole('radio', { name }))
      expect(within(example).getByText('Example')).toBeTruthy()
      expect(within(example).getByText(/not from this ticket/)).toBeTruthy()
      for (const place of example.querySelectorAll('.board-place')) expect(place.tagName).toBe('SPAN')
    }
    fireEvent.click(example.querySelector('[data-box="now"]')!)
    await pass()
    expect([...example.querySelectorAll('.tale-line.is-added')].map((l) => l.textContent).join()).toContain('retry(')
    fireEvent.click(within(example).getByRole('button', { name: 'Close the example' }))
    expect(screen.queryByRole('article')).toBeNull()
    expect(document.activeElement).toBe(button('See an example'))
  })
})

describe('the end of a run', () => {
  const words = (): string | null | undefined => (document.activeElement?.matches('.board-told') ? document.activeElement.textContent : undefined)
  const running = (state: Partial<BoardState> = {}): BoardState => ({ kept: null, run: { startedAt: NOW }, ...state })
  beforeEach(() => stop.mockImplementation(async () => subs.forEach((cb) => cb('t', { kept: null }))))

  it('by Stop never leads to another one: the keyboard goes to the words, and Enter twice draws nothing', async () => {
    await open(running())
    button('Stop').focus()
    await enter()
    expect(words()).toMatch(/^The drawing was stopped\./)
    await enter()
    await pass(SETTLES_MS)
    await enter()
    expect([stop.mock.calls.length, draw.mock.calls.length]).toEqual([1, 0])
  })

  it.each([0, 1])('a press on what came in the place of Stop is none for a moment, by key or by mouse: detail %i', async (detail) => {
    await open(running())
    await press('Stop')
    button('Draw the board').focus()
    await pass(SETTLES_MS - 10)
    await press('Draw the board', detail)
    expect(draw).not.toHaveBeenCalled()
    await pass(10)
    await press('Draw the board', detail)
    expect(draw).toHaveBeenCalledTimes(1)
  })

  it('and so it is when the tab has just come', async () => {
    read.mockResolvedValue({ kept: null })
    render(<BoardTab ticketId="t" />)
    await pass()
    await press('Draw the board')
    expect(draw).not.toHaveBeenCalled()
  })

  it.each<[string, BoardState, RegExp]>([
    ['a failure', { kept: null, failure: 'It took too long.' }, /^It took too long/],
    ['a reason why it cannot be', { kept: null, cannot: 'Nothing has changed.' }, /^Nothing has changed/],
    ['Mark done elsewhere', { kept: null }, /^The drawing was stopped/]
  ])('by %s takes the keyboard from Stop to the words', async (_name, state, said) => {
    await open(running())
    button('Stop').focus()
    tell(state)
    expect(words()).toMatch(said)
  })

  it('over an old board takes it to the words too, and "Draw it again" waits', async () => {
    const old = { kept: kept(small('Old')), isOld: true }
    await open(running(old))
    button('Stop').focus()
    tell({ ...old, failure: 'It took too long.' })
    expect(words()).toMatch(/^It took too long.*The code has changed since/)
    await press('Try again')
    expect(draw).not.toHaveBeenCalled()
  })

  it('with a board takes the keyboard into the board, and with none that anybody would notice to the words on that', async () => {
    const view = await open(running())
    button('Stop').focus()
    tell({ kept: kept(small('New')), isOld: false })
    expect(document.activeElement).toBe(screen.getByRole('article'))
    expect(screen.queryByText(/was stopped/)).toBeNull()
    view.unmount()
    await open(running())
    button('Stop').focus()
    tell({ kept: { drawnAt: NOW, drawn: { kind: 'nothing', why: 'Only a test changed.' } }, isOld: false })
    expect(document.activeElement?.textContent).toMatch(/^Nobody would notice this change/)
  })

  it('takes the keyboard from nothing else', async () => {
    await open(running())
    button('See an example').focus()
    tell({ kept: null, failure: 'It took too long.' })
    expect(document.activeElement).toBe(button('See an example'))
  })
})

describe('what main tells', () => {
  it('counts more than an answer that was asked for before it, and only for this ticket', async () => {
    let answer!: (s: BoardState) => void
    read.mockImplementation(() => new Promise((r) => (answer = r)))
    render(<BoardTab ticketId="t" />)
    tell({ kept: kept(small('Told')), isOld: false })
    await act(async () => answer({ kept: null }))
    tell({ kept: kept(small('Of another')), isOld: false }, 'x')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Told')
  })

  it('is read again after a turn of Claude', async () => {
    await open({ kept: kept(small('One')), isOld: false })
    read.mockResolvedValue({ kept: kept(small('One')), isOld: true })
    act(() => useUi.getState().appendEvent('t', { kind: 'turn-stop', at: NOW, sessionId: 's', backgroundTasks: [] }))
    await pass()
    expect(read).toHaveBeenCalledTimes(2)
    expect(screen.getByText('The code has changed since.')).toBeTruthy()
  })
})

describe('an old board', () => {
  it('stays while another one is drawn, and that one takes its place', async () => {
    await open({ kept: kept(small('Old')), isOld: true })
    draw.mockResolvedValue({ kept: kept(small('Old')), isOld: true, run: { startedAt: NOW } })
    await press('Draw it again')
    expect(screen.getByText(/This one stays until then/)).toBeTruthy()
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Old')
    tell({ kept: kept(small('New'), NOW + 5), isOld: false })
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('New')
  })

  it('one that comes while a card is open waits until it is closed', async () => {
    await open({ kept: kept(small('Old')), isOld: true })
    button(/^Mail/).focus()
    await press(/^Mail/)
    tell({ kept: kept(small('New'), NOW + 5), isOld: false })
    expect(screen.getByRole('dialog', { name: 'Report and Mail' })).toBeTruthy()
    await press('Close')
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('New')
    expect(document.activeElement).toBe(screen.getByRole('article'))
  })

  it('one that comes by itself takes the keyboard from nothing else', async () => {
    await open({ kept: kept(small('Old')), isOld: true })
    const field = document.body.appendChild(document.createElement('input'))
    field.focus()
    tell({ kept: kept(small('New'), NOW + 5), isOld: false })
    expect([screen.getByRole('heading', { level: 2 }).textContent, document.activeElement]).toEqual(['New', field])
    field.remove()
  })

  it('of a change that was taken back says only that', async () => {
    await open({ kept: kept(small('One')), isOld: true, isTakenBack: true, cannot: 'The change is not there any more.' })
    expect(screen.getByText('The change is not there any more.')).toBeTruthy()
    expect([screen.queryByText(/The code has changed since/), has(/Draw/)]).toEqual([null, false])
  })

  it('that nobody can tell the age of says so', async () => {
    await open({ kept: kept(small('One')) })
    expect(screen.getByText(/cannot tell whether the code has changed/)).toBeTruthy()
    expect(has('Draw it again')).toBe(true)
  })

  it('of the present code has no button that costs', async () => {
    await open({ kept: kept(small('One')), isOld: false })
    expect(has(/Draw/)).toBe(false)
  })
})

describe('a board', () => {
  const show = (): Promise<unknown> => open({ kept: kept(PARTS), isOld: false })

  const line = (id: string): string => (document.querySelector(`[data-line="${id}"]`)?.textContent ?? '').replace(/\s+/g, ' ').trim()

  it('shows who calls it, what it does and what it calls, with the old value crossed out beside the new one', async () => {
    await show()
    expect(line('l0')).toMatch(/^Starts it.*Gets back: result done, 40 parts Before: failed/)
    expect(document.querySelector('[data-wire="l0-out"] s')!.textContent).toBe('failed')
    expect(document.querySelector('[data-wire="l0-out"]')!.className).toContain('is-changed')
    const steps = [...document.querySelectorAll('.wire-main li')].map((li) => (li.textContent ?? '').replace(/\s+/g, ' ').trim())
    expect(steps[2]).toMatch(/^\+New: Storage says/)
    // Where it went wrong before stands there too, crossed out.
    expect(steps.at(-1)).toMatch(/^Before: /)
    expect(document.querySelector('.wire-main li.is-failed s')).toBeTruthy()
  })

  it('has the settings that changed, and the call when that was another one', async () => {
    const [service] = PARTS.services
    const facts = [{ name: 'Runs', before: 'every night', now: 'every night' }, { name: 'Tries', now: 'at most 5' }, { name: 'Ends', before: 'at once', now: 'after 60 s' }, { name: 'Lock', before: 'export.lock' }]
    const calls = [{ ...service!.calls[1]!, how: 'put(part, tries)', howBefore: 'put(part)' }]
    await open({ kept: kept({ ...PARTS, services: [{ ...service!, facts, calls }] }), isOld: false })
    expect([...document.querySelectorAll('.wire-main dl > div')].map((f) => (f.textContent ?? '').replace(/\s+/g, ' ').trim())).toEqual(['Runsevery night', 'Triesat most 5', 'Endsafter 60 s Before: at once', 'LockNot there any more: export.lock'])
    expect(line('r0')).toContain('the call put(part, tries) Before: put(part)')
    fireEvent.click(document.querySelector('[data-line="r0"]')!)
    expect(screen.getByRole('dialog').textContent).toMatch(/The call.*Before.*put\(part\).*Now.*put\(part, tries\)/)
  })

  it('says of a case without a word on before that it was not told', async () => {
    await open({ kept: kept({ ...small('One'), cases: [{ when: 'It is late', now: 'A file is made' }] }), isOld: false })
    view(/^All cases/)
    expect(document.querySelector('[data-case="0"]')!.closest('tr')!.textContent).toBe('It is latenot toldA file is made')
  })

  it('says which situation the examples show', async () => {
    await show()
    expect(document.querySelector('.wire-about')?.textContent).toMatch(/^Shown here: the storage fails once, then works/)
  })

  it('has why and the ways not taken from the summary, and never the way that was taken', async () => {
    await show()
    view(/^All cases/)
    const under = document.querySelector('.tale-foot')!.textContent
    expect(under).toMatch(/Watch out.*Why.*Nights were lost.*Not chosen.*A queue: more to run/)
    expect(under).not.toContain('Trying again')
  })

  it('opens a place in the code in the editor, and nothing else with it', async () => {
    await show()
    fireEvent.click(within(document.querySelector<HTMLElement>('[data-line="r1"]')!).getByRole('button', { name: 'retry.ts:14' }))
    expect(openFile.mock.calls).toEqual([['/r/wt/src/lib/retry.ts', 14]])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('opens the card of a line from its values too, with the keyboard back on the line once it is closed', async () => {
    await show()
    fireEvent.click(document.querySelector('[data-wire="r1-in"]')!)
    const card = screen.getByRole('dialog', { name: 'Export service and Storage' })
    expect(card.textContent).toMatch(/What goes in.*What comes back.*When it goes wrong.*slow down.*In the code.*retry\.ts:14.*from a test/)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(document.activeElement).toBe(document.querySelector('[data-line="r1"] .wire-name'))
  })

  it('takes markup for words', async () => {
    await open({ kept: kept({ ...small('<img src=x onerror=alert(1)>'), watch: '<b>x</b>' }), isOld: false })
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('<img src=x onerror=alert(1)>')
    expect(document.querySelector('.tale img, .tale-foot p b')).toBeNull()
  })

  it('stands with no neighbour, no steps before and no situations', async () => {
    const [service] = small('One').services
    await open({ kept: kept({ headline: 'One', services: [{ ...service!, calls: [] }], cases: [] }), isOld: false })
    expect(document.querySelectorAll('.wire-lane')).toHaveLength(0)
    view(/^All cases/)
    expect(document.querySelector('.tale-view')!.textContent).toMatch(/^Claude named no case\./)
  })

  it('has a tab for each of several services, by the arrow keys too', async () => {
    const two = { ...small('Two'), services: [...small('x').services, { ...small('x').services[0]!, name: 'Letters' }] }
    await open({ kept: kept(two), isOld: false })
    const tabs = screen.getAllByRole('tab')
    expect(tabs.map((t) => [t.textContent, t.getAttribute('aria-selected'), t.tabIndex])).toEqual([['Report', 'true', 0], ['Letters', 'false', -1]])
    tabs[0]!.focus()
    fireEvent.keyDown(tabs[0]!, { key: 'ArrowRight' })
    expect(document.activeElement).toBe(tabs[1])
    expect(screen.getByRole('tabpanel', { name: 'Letters' })).toBeTruthy()
  })
})

describe('in a window of its own', () => {
  it('only reads: to draw leads to the board in the app, and there is no Stop', async () => {
    await open({ kept: null }, true)
    await press('Draw the board in the app')
    expect([openPage.mock.calls, draw.mock.calls]).toEqual([[['board']], []])
    tell({ kept: null, run: { startedAt: NOW } })
    expect(has('Stop')).toBe(false)
  })
})
