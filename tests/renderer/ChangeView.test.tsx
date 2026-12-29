import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChangedFile, ChangeImpact, Dependant } from '@shared/changeImpact'
import type { TdEvent } from '@shared/events'
import type { ChangeResult, TdApi } from '@shared/ipc'
import type { AffectedPlace, TicketSummary } from '@shared/summary'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { MAKING_MS } from '../../src/renderer/src/dashboard/useChange'
import { ChangeView } from '../../src/renderer/src/dashboard/change/ChangeView'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

const NOW = 1_797_900_000_000
const s = { sessionId: 's' }
const ticket: Ticket = { id: 't', source: 'manual', key: 'TD-1', title: 'Fix it', sessionId: 's', repoPath: '/r', worktreePath: '/r/wt', createdAt: 1, updatedAt: 1, done: false }

const file = (path: string, over: Partial<ChangedFile> = {}): ChangedFile => ({ path, state: 'changed', added: 2, removed: 1, ...over })
const uses = (path: string, from = ['src/a.ts'], over: Partial<Dependant> = {}): Dependant => ({ path, functions: [{ name: 'run()', line: 7 }], from, ...over })
const answer = (files: ChangedFile[], impact: Partial<ChangeImpact> = {}, over: Partial<Extract<ChangeResult, { kind: 'ok' }>> = {}): ChangeResult => ({
  kind: 'ok',
  files,
  repo: '/r',
  graph: { kind: 'ok', impact: { unknown: [], unsure: [], direct: [], partly: [], among: [], further: [], ...impact } },
  ...over
})
const field = { short: '' }
const words = (over: Partial<TicketSummary> = {}): TicketSummary => ({ why: field, what: field, sideEffects: field, architecture: field, impact: field, updatedAt: NOW, ...over })
const place = (name: string, over: Partial<AffectedPlace> = {}): AffectedPlace => ({ place: name, effect: 'changes', what: `${name} differs`, evidence: 'a test', ...over })

let change: ReturnType<typeof vi.fn>
let read: ReturnType<typeof vi.fn>
let openFile: ReturnType<typeof vi.fn>
beforeEach(() => {
  change = vi.fn().mockResolvedValue(answer([file('src/a.ts')]))
  read = vi.fn().mockResolvedValue(null)
  openFile = vi.fn().mockResolvedValue(undefined)
  setApi({ graph: { change }, summary: { read }, system: { openFile }, settings: fakeSettings() } as unknown as TdApi)
  useUi.setState(useUi.getInitialState(), true)
  useUi.setState({ tickets: { t: ticket } })
})
afterEach(() => {
  cleanup()
  setApi(null)
})

const open = async (): Promise<void> => {
  render(<ChangeView ticketId="t" />)
  await screen.findByRole('heading', { name: /The code behind it/ })
}
const list = (name: string): HTMLElement => screen.getByRole('list', { name })
const push = (e: TdEvent): void => act(() => useUi.setState((st) => ({ events: { t: [...(st.events['t'] ?? []), e] } })))

describe('what changed', () => {
  it('has a card for each file of git, with what became of it and what Claude says; why and the side effect open', async () => {
    change.mockResolvedValue(answer([file('src/a.ts', { uncommitted: true }), file('src/lib/new.ts', { state: 'new', added: 58, removed: 0 }), file('old.ts', { state: 'deleted' })], { unknown: ['src/lib/new.ts'] }))
    read.mockResolvedValue(words({ changes: [{ file: '/r/wt/src/lib/new.ts', what: 'A new helper', why: 'One hiccup lost a night', sideEffects: 'Slower failures' }] }))
    await open()
    await screen.findByText('A new helper')
    const cards = [...list('Changed files').children] as HTMLElement[]
    expect(cards.map((c) => c.getAttribute('data-card'))).toEqual(['src/lib/new.ts', 'src/a.ts', 'old.ts'])
    expect(cards[0]!.textContent).toMatch(/^new\.tssrc\/libA new helper.*New\+58 −058 lines added, 0 removed$/)
    expect(within(cards[0]!).getByText('Not in the code graph')).toBeTruthy()
    expect(cards[1]!.textContent).toContain('Claude has not described this file yet.')
    expect(within(cards[1]!).getByText('Not committed yet')).toBeTruthy()
    const more = within(cards[0]!).getByRole('button', { name: 'Why and side effect' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('One hiccup lost a night')).toBeNull()
    fireEvent.click(more)
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect(document.getElementById(more.getAttribute('aria-controls')!)?.textContent).toContain('One hiccup lost a night')
    expect(cards[0]!.textContent).toContain('Slower failures')
    fireEvent.click(within(cards[0]!).getByRole('button', { name: 'new.ts' }))
    expect(openFile).toHaveBeenCalledWith('/r/wt/src/lib/new.ts', undefined)
    // What is gone cannot be opened.
    expect(within(cards[2]!).queryByRole('button', { name: 'old.ts' })).toBeNull()
  })

  it('puts many files without words into folders, counted, and says what git does not list', async () => {
    change.mockResolvedValue(answer([file('src/a.ts'), ...Array.from({ length: 400 }, (_, i) => file(`p${i % 20}/f${i}.ts`))]))
    read.mockResolvedValue(words({ changes: [{ file: 'src/a.ts', what: 'Described' }, { file: 'src/undone.ts', what: 'Was undone' }] }))
    await open()
    await screen.findByText('Described')
    expect(screen.getByRole('heading', { name: 'The code behind it 401 files' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: '400 more files that Claude has not described yet' })).toBeTruthy()
    expect(list('Changed folders').children).toHaveLength(10)
    fireEvent.click(screen.getByRole('button', { name: 'Show all 20 folders' }))
    expect(list('Changed folders').children).toHaveLength(20)
    fireEvent.click(screen.getByRole('button', { name: 'p3 20 files' }))
    expect(list('Files in p3').children).toHaveLength(20)
    fireEvent.click(screen.getByRole('button', { name: 'Claude described 1 file that git does not list as changed' }))
    expect(screen.getByText('Was undone')).toBeTruthy()
  })

  it('takes the text of Claude as text', async () => {
    read.mockResolvedValue(words({ changes: [{ file: 'src/a.ts', what: '<b>bold</b>\u202E' }], affected: [place('<img src=x>')] }))
    await open()
    expect(await screen.findByText('<b>bold</b>')).toBeTruthy()
    expect(screen.getByRole('heading', { name: '<img src=x>' })).toBeTruthy()
    expect(document.querySelector('.change img')).toBeNull()
  })
})

describe('what it affects', () => {
  it('has what Claude checked first, what needs the user on top, each with its result in words and where it comes from', async () => {
    read.mockResolvedValue(
      words({
        affected: [
          place('Checkout', { effect: 'safe', from: 'src/a.ts', file: 'web/x.ts', line: 4 }),
          place('Export', { evidence: undefined }),
          place('Webhooks', { effect: 'unclear', from: 'src/other.ts' })
        ]
      })
    )
    change.mockResolvedValue(answer([file('src/a.ts')], { direct: [uses('web/x.ts'), uses('web/y.ts')] }))
    await open()
    await screen.findByRole('heading', { name: 'Webhooks' })
    const cards = [...list('Checked by Claude').children] as HTMLElement[]
    expect(cards.map((c) => c.textContent)).toEqual([
      expect.stringMatching(/^Not clear yetWebhooks.*From src\/other\.ts, which git does not list as changed/),
      expect.stringMatching(/^ChangesExport.*From the change as a whole.*Claude does not say how it knows\./),
      expect.stringMatching(/^SafeCheckout.*From a\.ts/)
    ])
    fireEvent.click(within(cards[2]!).getByRole('button', { name: 'How Claude knows' }))
    expect(cards[2]!.textContent).toContain('a test')
    expect(cards[2]!.textContent).toContain('The code graph finds there: run()')
    // web/x.ts is said already.
    fireEvent.click(screen.getByRole('button', { name: 'web 1 file' }))
    expect(within(list('Files in web')).getAllByRole('button').map((b) => b.textContent)).toEqual(['y.ts'])
  })

  it('tells "nobody looked" from "nothing found"', async () => {
    await open()
    expect(screen.getByText('Claude has not looked yet at what this affects.')).toBeTruthy()
    cleanup()
    read.mockResolvedValue(words({ affected: [] }))
    await open()
    expect(await screen.findByText('Claude looked, and found nothing that this affects.')).toBeTruthy()
  })

  it('has what the graph found by folder, with tests and what is uncertain apart, and opens a file at its function', async () => {
    change.mockResolvedValue(
      answer([file('src/a.ts')], {
        direct: [uses('api/1.ts'), uses('api/2.ts'), uses('web/1.ts', ['src/a.ts'], { functions: [] }), uses('tests/1.ts', ['src/a.ts'], { isTest: true })],
        partly: [uses('admin/1.ts')]
      })
    )
    await open()
    expect([...list('Found in the code, not checked').children].map((c) => c.textContent)).toEqual(['api 2 files', 'web 1 file'])
    fireEvent.click(screen.getByRole('button', { name: 'web 1 file' }))
    expect(list('Files in web').textContent).toContain('imports it')
    fireEvent.click(screen.getByRole('button', { name: 'Tests 1 file' }))
    fireEvent.click(within(list('Tests that rely on it')).getByRole('button', { name: '1.ts' }))
    expect(openFile).toHaveBeenCalledWith('/r/wt/tests/1.ts', 7)
    // What is not certain is there to the eye, with its number, and never said to be fine.
    expect(screen.getByRole('heading', { name: 'May be affected 1 file' })).toBeTruthy()
    expect(list('May be affected').textContent).toBe('admin 1 file')
    expect(document.querySelector('.change')?.textContent).not.toMatch(/perhaps/i)
  })

  it('shows a thousand files a few at a time, and counts them all', async () => {
    change.mockResolvedValue(answer([file('src/a.ts')], { direct: Array.from({ length: 1000 }, (_, i) => uses(`p${i % 4}/f${i}.ts`)) }))
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'p0 250 files' }))
    expect(list('Files in p0').children).toHaveLength(25)
    fireEvent.click(screen.getByRole('button', { name: 'Show all 250' }))
    expect(list('Files in p0').children).toHaveLength(250)
  })

  it('counts the files one step further, and shows them when asked, without those that Claude named', async () => {
    change.mockResolvedValue(answer([file('src/a.ts')], { further: [uses('far/1.ts'), uses('far/2.ts'), uses('far/3.ts')] }))
    read.mockResolvedValue(words({ affected: [place('Far', { file: 'far/3.ts' })] }))
    await open()
    expect(await screen.findByText(/2 files lie one step further\./)).toBeTruthy()
    const before = change.mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Show them' }))
    expect(screen.getByRole('list', { name: 'One step further' }).textContent).toBe('far 2 files')
    expect(change.mock.calls.length).toBe(before)
    fireEvent.click(screen.getByRole('button', { name: 'Hide them' }))
    expect(screen.queryByRole('list', { name: 'One step further' })).toBeNull()
  })

  describe('and when the graph found nothing', () => {
    const says = async (files: ChangedFile[], impact: Partial<ChangeImpact> = {}): Promise<string | undefined> => {
      change.mockResolvedValue(answer(files, impact))
      await open()
      return document.querySelector('[aria-labelledby="change-found"] > .change-none')?.textContent ?? undefined
    }

    it('says so only when it knows all that changed', async () => {
      expect(await says([file('src/a.ts')])).toBe('Nothing in the code graph relies on this.')
    })

    it.each<[Partial<ChangeImpact>, string]>([
      [{ unknown: ['src/a.ts'] }, 'The code graph cannot say who relies on this: it does not know a.ts.'],
      [{ unsure: ['src/a.ts'] }, 'The code graph cannot say who relies on this: it cannot place what changed in a.ts.'],
      [{ unknown: ['src/a.ts', 'b.ts', 'c.ts', 'd.ts'], unsure: ['e.ts'] }, 'The code graph cannot say who relies on this: it does not know a.ts, b.ts, c.ts and 1 more, and it cannot place what changed in e.ts.'],
      [{ unknown: ['src/a.ts'], direct: [uses('web/x.ts')] }, 'There may be more, as the code graph cannot see all of this: it does not know a.ts.']
    ])('and else why it cannot say (%#)', async (impact, expected) => {
      expect(await says(['src/a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts'].map((path) => file(path)), impact)).toBe(expected)
      expect(screen.queryByText(/Nothing/)).toBeNull()
    })
  })
})

describe('without a graph', () => {
  it('shows the change and the words of Claude all the same, with one line that says that no language is known, and no button', async () => {
    change.mockResolvedValue(answer([file('src/a.ts')], {}, { graph: { kind: 'none' } }))
    read.mockResolvedValue(words({ affected: [place('Checkout')] }))
    await open()
    await screen.findByRole('heading', { name: 'Checkout' })
    expect(screen.queryByRole('heading', { name: 'Found in the code, not checked' })).toBeNull()
    expect(screen.getByText('The app knows no language in this repository, so only what Claude names stands here.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Build|Refresh graph/ })).toBeNull()
  })

  it('says why the code cannot be read', async () => {
    change.mockResolvedValue(answer([file('src/a.ts')], {}, { graph: { kind: 'unreadable', message: 'The code index stopped.' } }))
    await open()
    expect(screen.getByText('The code graph could not be read: The code index stopped.')).toBeTruthy()
  })

  it('while the code is read for the first time, has the files with one quiet line, and asks again until the finds are there', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
      // Each answer of main is one of its own.
      change.mockImplementation(async () => answer([file('src/a.ts')], {}, { graph: { kind: 'making' } }))
      await open()
      const line = 'Reading the code. What relies on the change comes when that is done.'
      expect(screen.getByText(line)).toBeTruthy()
      expect(list('Changed files').textContent).toContain('a.ts')
      await act(() => vi.advanceTimersByTimeAsync(MAKING_MS))
      expect(change).toHaveBeenCalledTimes(2)
      change.mockResolvedValue(answer([file('src/a.ts')], { direct: [uses('web/x.ts')] }))
      await act(() => vi.advanceTimersByTimeAsync(MAKING_MS))
      expect(screen.queryByText(line)).toBeNull()
      expect(screen.getByRole('heading', { name: 'Found in the code, not checked' })).toBeTruthy()
      await act(() => vi.advanceTimersByTimeAsync(MAKING_MS * 3))
      expect(change).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('says when lines are matched roughly', async () => {
    change.mockResolvedValue(answer([file('src/a.ts')], {}, { graph: { kind: 'ok', approximate: true, impact: { unknown: [], unsure: [], direct: [], partly: [], among: [], further: [] } } }))
    await open()
    expect(screen.getByText('Some lines are matched roughly, so some finds may be missing or wrong.')).toBeTruthy()
  })
})

describe('with nothing to show', () => {
  it.each([
    [{ kind: 'empty', reason: 'no-worktree' }, "This ticket hasn't started"],
    [{ kind: 'ok', files: [], repo: '/r', graph: { kind: 'none' } }, 'Nothing changed yet'],
    [{ kind: 'ok', files: [], sameAs: 'develop', repo: '/r', graph: { kind: 'none' } }, 'Everything here is already in develop.']
  ] as Array<[ChangeResult, string]>)('says which case it is', async (r, title) => {
    change.mockResolvedValue(r)
    render(<ChangeView ticketId="t" />)
    expect(await screen.findByRole('heading', { name: title })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: /The code behind it/ })).toBeNull()
  })

  it('keeps what Claude checked when all of it is merged', async () => {
    change.mockResolvedValue(answer([], {}, { sameAs: 'main' }))
    read.mockResolvedValue(words({ affected: [place('Checkout')] }))
    render(<ChangeView ticketId="t" />)
    expect(await screen.findByRole('heading', { name: 'Checkout' })).toBeTruthy()
  })
})

describe('it keeps up', () => {
  it('reads again when a turn ends, when Claude has written and when the ticket gets its folder', async () => {
    await open()
    const calls = (): number => change.mock.calls.length
    let n = calls()
    push({ kind: 'turn-stop', at: NOW, ...s, backgroundTasks: [] })
    await waitFor(() => expect(calls()).toBe(++n))
    push({ kind: 'prompt', at: NOW, ...s, text: 'go', fromHelper: false })
    expect(calls()).toBe(n)
    push({ kind: 'summary-updated', at: NOW, ...s })
    await waitFor(() => expect(calls()).toBe(++n))
    expect(read).toHaveBeenCalledTimes(2)
    act(() => useUi.setState({ tickets: { t: { ...ticket, worktreePath: '/r/other' } } }))
    await waitFor(() => expect(calls()).toBe(++n))
  })

  it('keeps the last picture, and what is open in it, while it reads and when that fails', async () => {
    read.mockResolvedValue(words({ changes: [{ file: 'src/a.ts', what: 'w', why: 'the reason' }] }))
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Why' }))
    let fail: (e: Error) => void = () => undefined
    change.mockReturnValue(new Promise((_, reject) => (fail = reject)))
    push({ kind: 'turn-stop', at: NOW, ...s, backgroundTasks: [] })
    expect(screen.getByText('the reason')).toBeTruthy()
    await act(async () => fail(new Error('git is busy')))
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't read the change again: git is busy Retry")
    expect(screen.getByText('the reason')).toBeTruthy()
  })

  /** Each reading, to be answered by hand. */
  const byHand = (): Array<(r: ChangeResult) => void> => {
    const answers: Array<(r: ChangeResult) => void> = []
    change.mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
    return answers
  }
  const turn = (): void => push({ kind: 'turn-stop', at: NOW, ...s, backgroundTasks: [] })

  it('reads one at a time, shows each answer that is the newest there is, and asks once more for all that came meanwhile', async () => {
    const answers = byHand()
    render(<ChangeView ticketId="t" />)
    await act(async () => undefined)
    for (let i = 0; i < 5; i++) turn()
    expect(change).toHaveBeenCalledTimes(1)
    await act(async () => answers[0]!(answer([file('src/first.ts')])))
    expect(await screen.findByRole('button', { name: 'first.ts' })).toBeTruthy()
    expect(change).toHaveBeenCalledTimes(2)
    await act(async () => answers[1]!(answer([file('src/second.ts')])))
    expect(screen.getByRole('button', { name: 'second.ts' })).toBeTruthy()
    expect(change).toHaveBeenCalledTimes(2)
  })

  it('takes no answer of the folder that the ticket had before', async () => {
    const answers = byHand()
    render(<ChangeView ticketId="t" />)
    await act(async () => undefined)
    act(() => useUi.setState({ tickets: { t: { ...ticket, worktreePath: '/r/other' } } }))
    expect(change).toHaveBeenCalledTimes(2)
    await act(async () => answers[1]!(answer([file('src/new.ts')])))
    await act(async () => answers[0]!(answer([file('src/late.ts')])))
    expect(screen.getByRole('button', { name: 'new.ts' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'late.ts' })).toBeNull()
  })

  it('shows what Claude said at once, and git in its place once it has answered', async () => {
    const answers = byHand()
    read.mockResolvedValue(words({ affected: [place('Checkout', { from: 'src/a.ts' })], story: { headline: 'Nothing is lost', scenes: [{ when: 'It fails', steps: [{ side: 'after', kind: 'again', text: 'It tries again' }] }] } }))
    render(<ChangeView ticketId="t" />)
    expect(await screen.findByRole('heading', { name: 'Nothing is lost' })).toBeTruthy()
    expect(document.querySelectorAll('.scene-step')).toHaveLength(1)
    expect(list('Checked by Claude').textContent).toContain('From a.ts')
    expect(document.querySelector('.change')?.textContent).not.toMatch(/does not list as changed|0 files/)
    expect(screen.getByText('1 place checked')).toBeTruthy()
    expect(screen.getByText('Reading the change…').getAttribute('aria-busy')).toBe('true')
    await act(async () => answers[0]!(answer([file('src/a.ts')])))
    expect(screen.queryByText('Reading the change…')).toBeNull()
    expect(screen.getByText('1 file changed · 1 place checked')).toBeTruthy()
  })

  it('shows them also when git cannot be read, with the reason', async () => {
    change.mockRejectedValue(new Error('no git here'))
    read.mockResolvedValue(words({ affected: [place('Checkout')] }))
    render(<ChangeView ticketId="t" />)
    expect(await screen.findByRole('heading', { name: 'Checkout' })).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toMatch(/^Couldn't read the change: no git here/)
  })

  describe('with a clock', () => {
    beforeEach(() => {
      vi.useFakeTimers()
      vi.setSystemTime(NOW)
    })
    afterEach(() => vi.useRealTimers())
    const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
    const edit = (path: string, id: string): void => {
      push({ kind: 'tool-start', at: Date.now(), ...s, toolUseId: id, tool: 'Edit', input: { file_path: `/r/wt/${path}` } })
      push({ kind: 'tool-end', at: Date.now(), ...s, toolUseId: id, tool: 'Edit', ok: true })
    }

    it('says that it reads again only when that takes longer than a moment', async () => {
      const answers = byHand()
      render(<ChangeView ticketId="t" />)
      await pass(1)
      await act(async () => answers[0]!(answer([file('src/a.ts')])))
      const says = (): boolean => screen.queryByText(/Reading again/) !== null
      turn()
      await pass(300)
      expect(says()).toBe(false)
      await pass(200)
      expect(says()).toBe(true)
      expect(screen.getByText(/the numbers are from before/)).toBeTruthy()
      await act(async () => answers[1]!(answer([file('src/a.ts')])))
      expect(says()).toBe(false)
      expect(vi.getTimerCount()).toBe(0)
    })

    it('gathers the edits of a moment, and asks for each of the same file too', async () => {
      render(<ChangeView ticketId="t" />)
      await pass(1)
      const before = change.mock.calls.length
      for (let i = 0; i < 10; i++) edit(`src/${i}.ts`, `u${i}`)
      await pass(500)
      expect(change.mock.calls.length).toBe(before)
      await pass(200)
      expect(change.mock.calls.length).toBe(before + 1)
      change.mockResolvedValue(answer([file('src/1.ts', { added: 501 })]))
      edit('src/1.ts', 'again')
      await pass(700)
      expect(change.mock.calls.length).toBe(before + 2)
      expect(document.querySelector('.is-added')?.textContent).toBe('+501')
    })

    it('stays with one reading at a time while Claude edits on, and shows what it has', async () => {
      change.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve(answer([file('src/a.ts')])), 8000)))
      render(<ChangeView ticketId="t" />)
      for (let i = 0; i < 24; i++) {
        edit(`src/${i}.ts`, `u${i}`)
        await pass(5000)
        if (i === 2) expect(screen.getByRole('button', { name: 'a.ts' })).toBeTruthy()
      }
      expect(change.mock.calls.length).toBeLessThanOrEqual(16)
    })
  })

  it('says when code changed after Claude wrote, and leads to the way to ask again', async () => {
    read.mockResolvedValue(words())
    await open()
    push({ kind: 'tool-end', at: NOW + 1, ...s, toolUseId: 'u', tool: 'Edit' })
    expect(await screen.findByText('Code changed since Claude wrote this (1 edit)')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Refresh it in Why / Impact' }))
    expect(useUi.getState().tab).toBe('why')
  })

  it('says why the first read failed, and tries again', async () => {
    change.mockRejectedValueOnce(new Error('no git here'))
    render(<ChangeView ticketId="t" />)
    expect((await screen.findByRole('alert')).textContent).toContain('no git here')
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('button', { name: 'a.ts' })).toBeTruthy()
  })

  it('shows the change also when what Claude wrote cannot be read, and says nothing of what it does not know', async () => {
    read.mockRejectedValue(new Error('x'))
    await open()
    expect((await screen.findByRole('alert')).textContent).toContain("Couldn't load what Claude wrote.")
    expect(screen.getByRole('button', { name: 'a.ts' })).toBeTruthy()
    expect(document.querySelector('.change')?.textContent).not.toMatch(/has not told|has not looked/)
    // What comes after a try is what was there all along.
    read.mockResolvedValue(words({ story: { headline: 'Nothing is lost', scenes: [{ when: 'It fails', steps: [{ side: 'after', kind: 'again', text: 'It tries again' }] }] } }))
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { name: 'Nothing is lost' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /play it/ })).toBeNull()
  })

  it('says when a file could not be opened', async () => {
    openFile.mockRejectedValue(new Error('no editor'))
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'a.ts' }))
    expect((await screen.findByRole('alert')).textContent).toBe("Couldn't open src/a.ts: no editor")
  })
})
