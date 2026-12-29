// "What people get" in the Changes tab: what is said before a press, while Claude reads and after it, and that nothing is spent, marked or typed without the user.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiffList } from '@shared/diff'
import type { TdApi } from '@shared/ipc'
import type { PeopleApi, PeopleState } from '@shared/people'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { ChangesTab } from '../../src/renderer/src/dashboard/changes/ChangesTab'
import { openPaths } from '../../src/renderer/src/dashboard/changes/changesStore'
import { peopleSeen } from '../../src/renderer/src/dashboard/changes/people/usePeople'
import { resetReviews } from '../../src/renderer/src/dashboard/changes/reviewStore'
import { createDemoPeople, DEMO_PEOPLE, type DemoPeople } from '../../src/renderer/src/preview/demoPeople'
import { demoHunks } from '../../src/renderer/src/preview/demoLines'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

const NOW = new Date(2026, 11, 29, 14, 27).getTime()
const ticket = { id: 't', source: 'jira', key: 'SHOP-1', title: 'x', createdAt: 0, updatedAt: 0, done: false, repoPath: '/r', worktreePath: '/r/wt' } as Ticket
const LINES = Array.from({ length: 60 }, (_, i) => `const line${i + 1} = ${i + 1}`)
let api: PeopleApi
let calls: { [K in 'follow' | 'again' | 'mark' | 'whose' | 'toClaude' | 'stop']: ReturnType<typeof vi.fn> }
let tell: (state: PeopleState) => void
let openFile: ReturnType<typeof vi.fn>

async function show(people: DemoPeople, over: Partial<PeopleApi> = {}, files = ['src/refunds/refund.ts']): Promise<void> {
  const demo = createDemoPeople({ people, now: () => NOW, speed: 1, isStory: () => true })
  calls = { follow: vi.fn(demo.follow), again: vi.fn(demo.again), mark: vi.fn(demo.mark), whose: vi.fn(demo.whose), toClaude: vi.fn(demo.toClaude), stop: vi.fn(demo.stop) }
  api = {
    ...demo,
    ...(calls as unknown as Partial<PeopleApi>),
    onChanged: (cb) => {
      tell = (state) => act(() => cb('t', state))
      return demo.onChanged((id, state) => act(() => cb(id, state)))
    },
    ...over
  }
  const body = { is: 'lines', hunks: demoHunks(LINES, LINES.map((l, i) => (i === 30 ? 'const other = 0' : l))), after: LINES, seal: 'a'.repeat(40) }
  setApi({
    people: api,
    diff: { list: async () => ({ kind: 'ok', files: files.map((path) => ({ path, state: 'changed', added: 1, removed: 1 })) }) as DiffList, file: async () => body, notes: async () => ({ ticketId: 't', comments: [], texts: {}, reviews: [] }), onNotes: () => () => undefined },
    settings: fakeSettings(),
    system: { openFile },
    terminal: { running: async () => ['t'] },
    sameFile: { look: async () => null, list: async () => [], onChanged: () => () => undefined }
  } as unknown as TdApi)
  render(<ChangesTab ticketId="t" />)
  await screen.findByRole('region', { name: 'What people get' })
}
const button = (name: string | RegExp): HTMLElement => screen.getByRole('button', { name })
const press = (name: string | RegExp): void => void fireEvent.click(button(name), { detail: 1 })
/** A press that costs counts only once its words have stood there for a moment (useSettled). */
const pressSettled = async (name: string | RegExp): Promise<void> => {
  press(name)
  const at = performance.now()
  const later = vi.spyOn(performance, 'now').mockReturnValue(at + 60_000)
  expect(calls.follow.mock.calls.length + calls.again.mock.calls.length).toBe(0)
  press(name)
  later.mockRestore()
}
const list = async (people: DemoPeople, over?: Partial<PeopleApi>, files?: string[]): Promise<void> => {
  await show(people, over, files)
  press('Open the list')
}
const row = (n: number): HTMLElement => screen.getAllByRole('listitem')[n - 1]!
const open = (n: number): HTMLElement => {
  fireEvent.click(within(within(row(n)).getByRole('heading')).getByRole('button'))
  return row(n)
}

beforeEach(() => {
  openFile = vi.fn().mockResolvedValue(undefined)
  resetReviews()
  peopleSeen.setState({ of: {} })
  openPaths.setState({ paths: {}, goal: null })
  useUi.setState(useUi.getInitialState(), true)
  useUi.setState({ tickets: { t: ticket }, running: ['t'] } as never)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.useRealTimers()
})

describe('the line above the files', () => {
  it('says before the press what it is and what it costs, and only the press starts it', async () => {
    await show('none')
    const band = screen.getByRole('region', { name: 'What people get' })
    expect(band.textContent).toContain('for about twelve situations, what the people at the receiving end get. Read from the code, nothing is run.')
    expect(band.textContent).toContain('About two minutes. It uses some of your Claude limit.')
    expect(calls.follow).not.toHaveBeenCalled()
    button('Show what people get').focus()
    await pressSettled('Show what people get')
    await waitFor(() => expect(calls.follow).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Show what people get' })).toBeNull())
    expect(document.activeElement).toBe(button('Stop'))
  })
  it('shows no row while Claude reads, says so, and has a Stop', async () => {
    await show('running')
    const band = screen.getByRole('region', { name: 'What people get' })
    expect(band.textContent).toContain('Nothing is shown until every situation is followed. You can go on working.')
    expect(screen.queryByRole('listitem', { name: /refund/ })).toBeNull()
    press('Stop')
    await waitFor(() => expect(band.textContent).toContain('Stopped. Nothing of it is kept.'))
  })
  it.each([
    ['failed', /could not|not in the right form/, 'Try again'],
    ['cannot', /Too large to follow in one go/, null],
    ['unreadable', /cannot be read\. A new list goes beside it, and the old file stays/, 'Show what people get'],
    ['nothing', /Nobody at a receiving end would notice this change/, 'Open the list']
  ] as const)('says %s in its own words', async (state, words, name) => {
    await show(state)
    const band = screen.getByRole('region', { name: 'What people get' })
    expect(band.textContent).toMatch(words)
    expect(within(band).queryAllByRole('button').map((b) => b.textContent)).toEqual(name === null ? [] : [name])
  })
  it('is not there without a change and without a list', async () => {
    await show('none')
    cleanup()
    setApi({ ...({ people: api, diff: { list: async () => ({ kind: 'empty' }), notes: async () => ({ ticketId: 't', comments: [], texts: {}, reviews: [] }), onNotes: () => () => undefined }, settings: fakeSettings() } as unknown as TdApi) })
    render(<ChangesTab ticketId="t" />)
    await screen.findByText('Nothing has begun here yet')
    expect(screen.queryByRole('region', { name: 'What people get' })).toBeNull()
  })
})

describe('the list', () => {
  it('stands in the place of the lines, with the first three rows, and the way back gives the keyboard to its button', async () => {
    await list('list')
    expect(document.activeElement?.textContent).toBe('What people get')
    expect(screen.queryByRole('navigation', { name: 'Changed files' })).toBeNull()
    expect(screen.getByRole('region', { name: 'What people get' }).textContent).toContain('read from the code, nothing was run')
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
    expect(screen.getByText('Twelve situations say nothing about the ones nobody followed.')).toBeTruthy()
    press('Show 9 more situations')
    expect(screen.getAllByRole('listitem')).toHaveLength(12)
    press('Back to the lines')
    expect(await screen.findByRole('navigation', { name: 'Changed files' })).toBeTruthy()
    expect(document.activeElement).toBe(button('Open the list'))
    // As it was left.
    press('Open the list')
    expect(screen.getAllByRole('listitem')).toHaveLength(12)
  })
  it('says of a row where it holds before it is opened, and the rest once it is', async () => {
    await list('list')
    const first = row(1)
    expect(first.textContent).toContain('refund 55.00 € for a card that paid 40.00 €')
    expect(first.textContent).toContain('the service, whoever calls it')
    expect(first.textContent).not.toMatch(/not read|store\.ts|no longer compares/)
    expect(within(first).queryByRole('button', { name: 'Not so' })).toBeNull()
    open(1)
    expect(row(1).textContent).toContain('not read: it is in another repo')
    expect(row(1).textContent).toContain('no longer compares the amount')
    expect(within(row(1)).getByRole('button', { name: 'store.ts:88' })).toBeTruthy()
    expect(row(1).textContent).toContain('made by this change')
    expect(within(row(1)).getByRole('heading').querySelector('button')!.getAttribute('aria-expanded')).toBe('true')
    const demo = screen.getAllByRole('listitem').find((r) => r.textContent!.includes('two refunds'))!
    expect(demo.textContent).toContain("the test page only")
    expect(demo.textContent).toContain("The product's own page was not read.")
    expect(demo.textContent).toContain('by Refund test page')
  })
  it('has no word that would say all is well, in any state', async () => {
    for (const state of DEMO_PEOPLE) {
      await show(state)
      const way = screen.queryByRole('button', { name: 'Open the list' })
      if (way) fireEvent.click(way)
      expect(document.body.textContent, state).not.toMatch(/all clear|all good|no problems?|everything is|passed|looks fine/i)
      cleanup()
      peopleSeen.setState({ of: {} })
    }
  })
  it('shows a long text whole, and others\' words as text', async () => {
    const { now } = await createDemoPeople({ people: 'list', now: () => NOW, speed: 1, isStory: () => true }).read('t')
    const long = `<img src=x onerror=alert(1)> ${'a printed card, '.repeat(60)}`.trim()
    await list('list', { read: async () => ({ now: { ...now!, rows: [{ ...now!.rows[0]!, situation: long }] }, isOld: false }) })
    expect(within(row(1)).getByRole('heading').textContent).toBe(long)
    expect(document.querySelector('.people img')).toBeNull()
    expect(screen.getByText('One situation says nothing about the ones nobody followed.')).toBeTruthy()
  })
  it('names what Claude was not given', async () => {
    await list('gaps')
    expect(screen.getByText('Not followed: 2 changed files were not given to Claude, as there was no room: src/refunds/rules.generated.ts, tests/refunds/all.test.ts.')).toBeTruthy()
    expect(screen.getByText('Documents and lock files are left out: docs/refunds.md, package-lock.json.')).toBeTruthy()
    expect(screen.getByText('1 more was not clear enough to show.')).toBeTruthy()
  })
  it('opens a place in the lines of this change, and any other in the editor', async () => {
    await list('list')
    open(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: 'store.ts:88' }))
    expect(openFile).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('navigation', { name: 'Changed files' })).toBeNull()
    fireEvent.click(within(row(1)).getByRole('button', { name: 'refund.ts:31' }))
    expect(await screen.findByRole('navigation', { name: 'Changed files' })).toBeTruthy()
    await waitFor(() => expect(openPaths.getState().goal).toBeNull())
    expect(openFile).toHaveBeenCalledTimes(1)
  })
})

describe('the user\'s word', () => {
  it('goes to main with the row as it is shown, can be taken back, and starts nothing', async () => {
    await list('list')
    open(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: 'Not so' }))
    await waitFor(() => expect(row(1).textContent).toContain('You said this is not so'))
    expect(calls.mark).toHaveBeenLastCalledWith('t', { list: NOW - 25 * 60_000, row: 1, readAt: NOW - 25 * 60_000 }, 'not so')
    expect(within(row(1)).getByRole('button', { name: 'Not so' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(row(1)).getByRole('button', { name: 'Not so' }))
    await waitFor(() => expect(calls.mark).toHaveBeenLastCalledWith('t', expect.anything(), null))
    expect(calls.follow).not.toHaveBeenCalled()
  })
  it('that a row is right folds it to one line, which stays in the list and can be opened', async () => {
    await list('marks')
    const right = screen.getAllByRole('listitem').find((r) => r.textContent!.includes('You said this is right'))!
    expect(right.querySelector('.people-body')!.hasAttribute('hidden')).toBe(true)
    fireEvent.click(within(within(right).getByRole('heading')).getByRole('button'))
    expect(right.querySelector('.people-body')!.hasAttribute('hidden')).toBe(false)
  })
  it('on a page is asked for once, and can be taken back', async () => {
    await list('question')
    const asked = screen.getByRole('group', { name: 'Whose page is it?' })
    expect(asked.textContent).toContain('Is Refund test page (demo/refund-page.tsx) the page your users see?')
    fireEvent.click(within(asked).getByRole('button', { name: 'No, a page for tests' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Whose page is it?' })).toBeNull())
    expect(calls.whose).toHaveBeenLastCalledWith('t', NOW - 25 * 60_000, 'Refund test page', 'tests')
    const said = screen.getAllByRole('listitem').find((r) => r.textContent!.includes('the test page only'))!
    fireEvent.click(within(said).getByRole('button', { name: 'Take it back' }))
    await waitFor(() => expect(calls.whose).toHaveBeenLastCalledWith('t', expect.anything(), 'Refund test page', null))
  })
  it('to Claude types one draft, and says that the user sends it', async () => {
    await list('list')
    open(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: 'Tell Claude' }), { detail: 1 })
    await waitFor(() => expect(row(1).textContent).toContain('It is in the terminal. Write there what you want instead, then press Enter.'))
    expect(calls.toClaude).toHaveBeenCalledTimes(1)
    expect(row(1).textContent).toMatch(/Told Claude, \d/)
  })
  it('to Claude that is refused says why', async () => {
    await list('list', { toClaude: async () => ({ ok: false, reason: 'Claude Code may have a question open.' }) })
    open(1)
    fireEvent.click(within(row(1)).getByRole('button', { name: 'Tell Claude' }), { detail: 1 })
    expect((await within(row(1)).findByRole('alert')).textContent).toBe('Claude Code may have a question open.')
  })
})

describe('after a change', () => {
  it('says how many rows it touched, marks them, and looks again at those only for a press', async () => {
    await list('old')
    const all = screen.getByRole('region', { name: 'What people get' })
    expect(all.textContent).toMatch(/The code has changed since .*\. 2 situations were read from files that changed, 10 were not\./)
    expect(row(1).textContent).toContain('Its code has changed, this may be old.')
    expect(row(3).textContent).not.toContain('may be old')
    expect(calls.again).not.toHaveBeenCalled()
    await pressSettled('Look again at these 2')
    await waitFor(() => expect(calls.again).toHaveBeenCalledWith('t', NOW - 25 * 60_000, false))
    await waitFor(() => expect(all.textContent).toContain('Claude looks again at 2 situations.'))
    // What was there stays meanwhile.
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })
  it('when none was touched says that each can be old all the same', async () => {
    await list('untouched')
    expect(screen.queryByRole('button', { name: /Look again/ })).toBeNull()
    expect(row(1).textContent).toMatch(/Read at .*, before the last change/)
    expect(screen.getByText(/0 situations were read from files that changed, 12 were not\./)).toBeTruthy()
  })
  it('says then and now under the name of the layer', async () => {
    await list('again')
    expect(row(1).textContent).toContain('then: the refund goes through, over 55.00 €')
    expect(row(1).textContent).toContain('now: the refusal “more than was paid”')
    // The example is of the same reading.
    expect(open(1).textContent).toContain('what comes out: “more than was paid”')
    expect(row(1).textContent).not.toContain('refund of 55.00 €, done')
    expect(screen.getByRole('region', { name: 'What people get' }).textContent).toMatch(/Looked again at 1 situation at /)
  })
  it('lets no row look fresh that was not looked at again, and offers a look at all of them', async () => {
    await list('again')
    const all = screen.getByRole('region', { name: 'What people get' })
    expect(all.textContent).toContain('not all of it of the code as it is now')
    expect(all.textContent).toMatch(/Looked again at 1 situation at .*\. 11 situations were read before the last change and can be old\./)
    expect(row(1).textContent).not.toContain('before the last change')
    expect(row(2).textContent).toMatch(/Read at .*, before the last change/)
    open(1)
    expect(row(1).textContent).not.toContain('can still be old')
    open(2)
    expect(row(2).textContent).toContain('None of the files it was read from has changed. This can still be old.')
    await pressSettled('Look at all 12 again')
    await waitFor(() => expect(calls.again).toHaveBeenCalledWith('t', NOW - 25 * 60_000, true))
    cleanup()
    peopleSeen.setState({ of: {} })
    // Beside the smaller one it says that it costs more.
    await list('old')
    expect(screen.getByRole('button', { name: 'Look again at these 2' }).className).toContain('btn-primary')
    expect(screen.getByRole('button', { name: 'Look at all 12 again' }).className).not.toContain('btn-primary')
    expect(screen.getByText('It uses more of your Claude limit.')).toBeTruthy()
  })
  it('says plainly when Claude was told and it comes out the same', async () => {
    await list('same')
    expect(row(1).textContent).toMatch(/Claude was told of this at .*, and at .* it was the same as before\./)
    expect(screen.getByRole('button', { name: 'Look again at this 1' })).toBeTruthy()
  })
  it('keeps the list before below, with its marks, and without a button that would change it', async () => {
    await list('earlier')
    const before = document.querySelector('.people-earlier') as HTMLElement
    expect(before.textContent).toContain('You said this is not so')
    const first = within(before).getAllByRole('listitem', { hidden: true })[0]!
    fireEvent.click(first.querySelector('h3 button')!)
    expect(within(first).queryByRole('button', { name: 'Not so', hidden: true })).toBeNull()
  })
  it('of a change that is gone offers nothing', async () => {
    await list('takenback')
    expect(screen.queryByRole('button', { name: /Look again|new list/ })).toBeNull()
    expect(screen.getByText(/is not there any more/)).toBeTruthy()
  })
  it('hears of a new state while it is open', async () => {
    await list('list')
    tell({ now: null, failure: 'Your Claude limit is reached: try again once it has renewed.' })
    expect(await screen.findByText('Your Claude limit is reached: try again once it has renewed.')).toBeTruthy()
  })
})
