import { createRoot } from 'react-dom/client'
import { createElement } from 'react'
import type { DiffProps } from 'react-diff-view'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { allNew, type DiffFile, type DiffList, type ReadBody } from '@shared/diff'
import type { TdApi } from '@shared/ipc'
import type { CommentInput, ReviewComment, ReviewNotes, ReviewPayload, ReviewRequest } from '@shared/review'
import type { Pull } from '@shared/pulls'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { ChangesTab } from '../../src/renderer/src/dashboard/changes/ChangesTab'
import { openPaths } from '../../src/renderer/src/dashboard/changes/changesStore'
import { chooseSource, readPull, resetPulls } from '../../src/renderer/src/dashboard/changes/pullStore'
import { beginDraft, inputOf, resetReviews } from '../../src/renderer/src/dashboard/changes/reviewStore'
import { demoHunks } from '../../src/renderer/src/preview/demoLines'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

/** How often the lines are drawn. */
const drawn = vi.hoisted(() => ({ times: 0 }))
vi.mock('react-diff-view', async (original) => {
  const real = await original<typeof import('react-diff-view')>()
  return {
    ...real,
    Diff: (props: DiffProps) => {
      drawn.times++
      return createElement(real.Diff, props)
    }
  }
})

const ticket = { id: 't', source: 'jira', key: 'SHOP-1', title: 'x', createdAt: 0, updatedAt: 0, done: false, repoPath: '/r', worktreePath: '/r/wt' } as Ticket
const file = (path: string, over: Partial<DiffFile> = {}): DiffFile => ({ path, state: 'changed', added: 1, removed: 1, ...over })
const BEFORE = Array.from({ length: 60 }, (_, i) => `const line${i + 1} = ${i + 1}`)
const AFTER = BEFORE.map((l, i) => (i === 9 ? 'const ten = 10' : i === 49 ? 'const fifty = 50' : l))
const lines = (over: Partial<Extract<ReadBody, { is: 'lines' }>> = {}): ReadBody => ({ is: 'lines', hunks: demoHunks(BEFORE, AFTER), after: AFTER, seal: 'a'.repeat(40), ...over })

let list: ReturnType<typeof vi.fn>
let read: ReturnType<typeof vi.fn>
let view: ReturnType<typeof vi.fn>
let openFile: ReturnType<typeof vi.fn>
let comment: ReturnType<typeof vi.fn>
let toClaude: ReturnType<typeof vi.fn>
let resume: ReturnType<typeof vi.fn>
let saved: ReviewComment[]
let pull: ReturnType<typeof vi.fn>
let text: ReturnType<typeof vi.fn>
let sendReview: ReturnType<typeof vi.fn>
let settle: ReturnType<typeof vi.fn>
let openLink: ReturnType<typeof vi.fn>
let reviews: ReviewNotes['reviews']
let after: ReturnType<typeof vi.fn>
let copy: ReturnType<typeof vi.fn>
const URL = 'https://github.com/demo/shop/pull/12'
const PULL: Pull = { on: URL, name: 'demo/shop #12', title: 'Show <b>the day</b>', body: 'Why it is needed', state: 'open', author: 'demo-user', base: 'main', head: 'day', commit: 'c'.repeat(40), files: [file('src/p.ts')] }
const OTHER: Pull = { ...PULL, on: 'https://github.com/demo/other/pull/77', name: 'demo/other #77', title: 'Other work', commit: 'd'.repeat(40), files: [file('src/q.ts')] }
let tell: (comments: ReviewComment[]) => void
beforeEach(() => {
  list = vi.fn().mockResolvedValue({ kind: 'ok', files: [file('src/a.ts'), file('src/jobs/b.ts', { state: 'new', removed: 0 }), file('src/z.ts')] } satisfies DiffList)
  read = vi.fn().mockResolvedValue(lines())
  view = vi.fn().mockResolvedValue({ ok: true })
  openFile = vi.fn().mockResolvedValue(undefined)
  pull = vi.fn().mockResolvedValue({ ok: true, pull: PULL })
  text = vi.fn().mockResolvedValue({ ok: true })
  sendReview = vi.fn().mockResolvedValue({ ok: true, state: 'COMMENTED' })
  settle = vi.fn().mockResolvedValue({ ok: true })
  openLink = vi.fn().mockResolvedValue(undefined)
  after = vi.fn().mockResolvedValue(AFTER)
  comment = vi.fn().mockResolvedValue({ ok: true })
  toClaude = vi.fn().mockResolvedValue({ ok: true })
  copy = vi.fn().mockResolvedValue({ ok: true })
  resume = vi.fn().mockResolvedValue(ticket)
  saved = []
  reviews = []
  tell = () => undefined
  const onNotes = (cb: (n: ReviewNotes) => void): (() => void) => {
    tell = (comments) => act(() => cb({ ticketId: 't', comments, texts: {}, reviews }))
    return () => undefined
  }
  setApi({ people: { read: async () => ({ now: null }), onChanged: () => () => undefined }, diff: { list, file: read, view, comment, toClaude, copy, again: vi.fn().mockResolvedValue({ ok: true }), pull, after, notes: async () => ({ ticketId: 't', comments: saved, texts: {}, reviews }), text, sendReview, settle, onNotes }, tickets: { resume }, system: { openFile, openLink }, settings: fakeSettings() } as unknown as TdApi)
  resetReviews()
  resetPulls()
  useUi.setState(useUi.getInitialState(), true)
  useUi.setState({ tickets: { t: ticket } })
  openPaths.setState({ paths: {} })
})
afterEach(() => {
  cleanup()
  setApi(null)
})
const open = async (): Promise<void> => {
  render(<ChangesTab ticketId="t" />)
  await screen.findByRole('region', { name: /^Lines of/ })
}
const rows = (): string[] => screen.getAllByRole('navigation', { name: 'Changed files' }).flatMap((nav) => within(nav).getAllByRole('button').map((b) => b.title))
const region = (): HTMLElement => screen.getByRole('region', { name: /^Lines of/ })
const current = (): string => within(screen.getByRole('navigation')).getAllByRole('button').find((b) => b.getAttribute('aria-current') === 'true')!.title

describe('the files', () => {
  it('stand by folder, and the first that was not viewed is open', async () => {
    list.mockResolvedValue({ kind: 'ok', files: [file('src/a.ts', { viewed: 'yes' }), file('src/jobs/b.ts'), file('src/z.ts')] })
    await open()
    // Those of a folder together, as the arrows and "Next file" go.
    expect(rows()).toEqual(['src/a.ts', 'src/z.ts', 'src/jobs/b.ts'])
    expect(current()).toBe('src/z.ts')
    expect(screen.getByText('1 of 3 viewed')).toBeTruthy()
  })

  it('are read one at a time: only the lines of the open one are asked for', async () => {
    await open()
    expect(read.mock.calls).toEqual([['t', 'ticket', 'src/a.ts', false]])
    fireEvent.click(screen.getByRole('button', { name: 'Next file' }))
    await waitFor(() => expect(read).toHaveBeenLastCalledWith('t', 'ticket', 'src/z.ts', false))
    expect(screen.getByRole('heading', { name: 'src/z.ts' })).toBeTruthy()
  })

  it('a name with hidden characters shows them', async () => {
    list.mockResolvedValue({ kind: 'ok', files: [file('src/in\u202Evoice.ts')] })
    await open()
    expect(rows()).toEqual(['src/in⟨U+202E⟩voice.ts'])
    expect(screen.getByRole('heading').textContent).toBe('src/in⟨U+202E⟩voice.ts')
    cleanup()
    list.mockResolvedValue({ kind: 'ok', files: [file('src/a\nb.ts')] })
    await open()
    expect(rows()).toEqual(['src/a⟨U+000A⟩b.ts'])
    expect(screen.getByRole('heading').textContent).toBe('src/a⟨U+000A⟩b.ts')
  })

  it('without any, the tab says what will stand here', async () => {
    list.mockResolvedValue({ kind: 'ok', files: [], sameAs: 'main' })
    render(<ChangesTab ticketId="t" />)
    expect(await screen.findByText(/is the same as main/)).toBeTruthy()
    cleanup()
    list.mockResolvedValue({ kind: 'empty', reason: 'no-worktree' })
    render(<ChangesTab ticketId="t" />)
    expect(await screen.findByText('Nothing has begun here yet')).toBeTruthy()
  })
})

describe('the lines', () => {
  it('have a sign for a screen reader, and text of others is only text', async () => {
    read.mockResolvedValue(lines({ hunks: demoHunks(['<img src=x onerror=alert(1)>'], ['<b>two</b>\u200B']), after: ['<b>two</b>\u200B'] }))
    await open()
    expect(region().textContent).toContain('<img src=x onerror=alert(1)>')
    expect(region().textContent).toContain('<b>two</b>⟨U+200B⟩')
    expect(region().querySelector('img, b')).toBeNull()
    expect(within(region()).getByText('added')).toBeTruthy()
  })

  it('between the parts unfold, a few or all of them', async () => {
    await open()
    expect(region().textContent).not.toContain('line30 ')
    fireEvent.click(within(region()).getByRole('button', { name: 'Show 33 lines' }))
    expect(region().textContent).toContain('const line30 = 30')
    expect(within(region()).queryByRole('button', { name: 'Show 33 lines' })).toBeNull()
  })

  it('a large file waits for a press', async () => {
    read.mockResolvedValueOnce({ is: 'held', why: 'lines', count: 3400 })
    render(<ChangesTab ticketId="t" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Show them' }))
    await screen.findByRole('region', { name: /^Lines of/ })
    expect(read).toHaveBeenLastCalledWith('t', 'ticket', 'src/a.ts', true)
  })

  it.each<[ReadBody, RegExp]>([
    [{ is: 'binary', picture: 'PNG', bytes: 2048, bytesBefore: 1024 }, /A picture \(PNG\), 2 KB now and 1 KB before\./],
    [{ is: 'binary', bytes: 10 }, /No text: a file for a program, 10 bytes\./],
    [{ is: 'nothing', why: 'renamed' }, /Only its name/],
    [{ is: 'too-large' }, /too large to show/]
  ])('what has none says what it is: %o', async (body, words) => {
    read.mockResolvedValue(body)
    render(<ChangesTab ticketId="t" />)
    expect(await screen.findByText(words)).toBeTruthy()
  })

  it('a file with another name: its row leads to the lines of the new one', async () => {
    list.mockResolvedValue({ kind: 'ok', files: [file('new.ts', { state: 'new', was: 'old.ts' }), file('old.ts', { state: 'deleted', isNow: 'new.ts' })] })
    await open()
    expect(screen.getByText('was old.ts')).toBeTruthy()
    fireEvent.click(within(screen.getByRole('navigation')).getByTitle('old.ts'))
    await waitFor(() => expect(current()).toBe('old.ts'))
    expect(screen.getByRole('heading').textContent).toBe('new.ts')
  })

  it('stay as they are while they are read again, and when that fails', async () => {
    await open()
    fireEvent.click(within(region()).getByRole('button', { name: 'Show 33 lines' }))
    read.mockRejectedValue(new Error('git is gone'))
    const files = [file('src/a.ts', { added: 2 })]
    list.mockResolvedValue({ kind: 'ok', files })
    act(() => useUi.setState({ events: { t: [{ kind: 'turn-stop', at: 5 }] as never } }))
    expect((await screen.findByRole('alert')).textContent).toContain('git is gone')
    expect(region().textContent).toContain('const line30 = 30')
  })
})

describe('the end of a file without a line break', () => {
  const [one, two]: [string[], string[]] = [['a'], ['a', 'b']]
  it.each<[string, Partial<Extract<ReadBody, { is: 'lines' }>>, string]>([
    ['a new one never had it', { hunks: allNew(two), noEnd: 'new' }, 'No line break at the end of the file.'],
    ['a deleted one did not have it', { hunks: [{ oldStart: 1, oldLines: 1, newStart: 0, newLines: 0, head: '', lines: ['-a'] }], noEnd: 'old' }, 'There was no line break at the end of the file.'],
    ['a changed one has lost it', { hunks: demoHunks(one, two), noEnd: 'new' }, 'The line break at the end of the file is gone.'],
    ['or has it now', { hunks: demoHunks(one, two), noEnd: 'old' }, 'The file ends with a line break now.']
  ])('%s', async (_what, over, words) => {
    read.mockResolvedValue({ is: 'lines', hunks: [], ...over })
    await open()
    expect(screen.getByText(words)).toBeTruthy()
  })
})

describe('the tick "Viewed"', () => {
  it('goes to main with what was seen, shows at once, and goes back when it could not be saved', async () => {
    await open()
    const box = screen.getByRole<HTMLInputElement>('checkbox', { name: 'Viewed' })
    fireEvent.click(box)
    expect(box.checked).toBe(true)
    expect(screen.getByText('1 of 3 viewed')).toBeTruthy()
    expect(view).toHaveBeenCalledWith('t', 'ticket', 'src/a.ts', true, 'a'.repeat(40))
    // The file stays open: the user has only ticked it.
    expect(current()).toBe('src/a.ts')
    view.mockResolvedValue({ ok: false, reason: 'The disk is full.' })
    fireEvent.click(box)
    expect((await screen.findByRole('alert')).textContent).toBe('The disk is full.')
    expect(box.checked).toBe(true)
  })

  it('says of one whose lines have changed since', async () => {
    list.mockResolvedValue({ kind: 'ok', files: [file('src/a.ts', { viewed: 'older' })] })
    await open()
    expect(within(screen.getByRole('navigation')).getByText('changed since you ticked it')).toBeTruthy()
    expect(screen.getByRole<HTMLInputElement>('checkbox').checked).toBe(false)
  })
})

describe('the keyboard', () => {
  it('goes to the next file and change, and from line to line, which is said', async () => {
    await open()
    fireEvent.keyDown(region(), { key: 'n' })
    expect(region().textContent).toContain('Old line 10, removed: const line10 = 10')
    fireEvent.keyDown(region(), { key: 'n' })
    expect(region().textContent).toContain('Old line 50, removed: const line50 = 50')
    fireEvent.keyDown(region(), { key: 'ArrowDown' })
    expect(region().textContent).toContain('Line 50, added: const fifty = 50')
    fireEvent.keyDown(region(), { key: 'p' })
    expect(region().textContent).toContain('Old line 50, removed')
    fireEvent.keyDown(region(), { key: 'v' })
    expect(view).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(region(), { key: ']' })
    await waitFor(() => expect(current()).toBe('src/z.ts'))
    fireEvent.keyDown(region(), { key: ']', metaKey: true })
    expect(current()).toBe('src/z.ts')
  })

  it('a letter in a field is a letter', async () => {
    list.mockResolvedValue({ kind: 'ok', files: Array.from({ length: 14 }, (_, i) => file(`src/f${i}.ts`)) })
    await open()
    fireEvent.keyDown(screen.getByRole('searchbox', { name: 'Find a file' }), { key: 'v' })
    expect(view).not.toHaveBeenCalled()
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'f13' } })
    expect(rows()).toEqual(['src/f13.ts'])
  })
})

it('new files are one column, whatever the switch says', async () => {
  read.mockResolvedValue(lines({ hunks: allNew(['a', 'b']), after: ['a', 'b'] }))
  list.mockResolvedValue({ kind: 'ok', files: [file('n.ts', { state: 'new' })] })
  await open()
  expect(region().querySelector('.diff-split')).toBeNull()
})

describe('a comment on lines', () => {
  const gutter = (key: string): HTMLElement => region().querySelector<HTMLElement>(`.diff-gutter[data-change-key="${key}"]`)!
  const at = (over: Partial<ReviewComment> = {}): ReviewComment => ({ id: 'c1', on: 'ticket', path: 'src/a.ts', side: 'new', start: 50, end: 50, lines: ['const fifty = 50'], before: 'const line49 = 49', behind: 'const line51 = 51', text: 'Why?', at: 1, ...over })
  const press = (key: string, to = key): void => {
    fireEvent.mouseDown(gutter(key), { button: 0 })
    if (to !== key) fireEvent.mouseOver(gutter(to))
    fireEvent.mouseUp(window)
  }
  const last = (): CommentInput => comment.mock.calls.at(-1)![1] as CommentInput

  it('begins with a press on a number, and is saved with each letter with the words of its line', async () => {
    await open()
    press('I10')
    const field = screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Your comment on line 10' })
    expect(document.activeElement).toBe(field)
    expect(comment).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: 'W' } })
    fireEvent.change(field, { target: { value: 'Why?' } })
    expect(comment.mock.calls.map((c) => (c[1] as CommentInput).text)).toEqual(['W', 'Why?'])
    expect(last()).toMatchObject({ on: 'ticket', path: 'src/a.ts', side: 'new', start: 10, end: 10, lines: ['const ten = 10'], before: 'const line9 = 9', behind: 'const line11 = 11' })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
    expect(document.activeElement).toBe(region())
  })

  it('is written without the lines being drawn again, whatever main tells of it meanwhile', async () => {
    saved = [at()]
    await open()
    press('I10')
    const field = screen.getByRole<HTMLTextAreaElement>('textbox')
    fireEvent.change(field, { target: { value: 'W' } })
    const written = (text: string): ReviewComment => ({ ...last(), text, at: 2 })
    tell([at(), written('W')])
    drawn.times = 0
    for (const text of ['Wh', 'Why', 'Why?']) {
      fireEvent.change(field, { target: { value: text } })
      tell([at(), written(text)])
      expect(field.value).toBe(text)
    }
    await act(async () => undefined)
    expect(drawn.times).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.getAllByText('Why?')).toHaveLength(2))
    // One more or one less is drawn.
    tell([at()])
    await waitFor(() => expect(screen.getAllByText('Why?')).toHaveLength(1))
  })

  it('with a drag is on several, also upwards; a removed line is of the old side', async () => {
    await open()
    press('N12', 'I10')
    fireEvent.change(screen.getByRole('textbox', { name: 'Your comment on lines 10 to 12' }), { target: { value: 'a' } })
    expect(last()).toMatchObject({ side: 'new', start: 10, end: 12, lines: ['const ten = 10', 'const line11 = 11', 'const line12 = 12'] })
    press('D50')
    fireEvent.change(screen.getByRole('textbox', { name: 'Your comment on old line 50' }), { target: { value: 'b' } })
    expect(last()).toMatchObject({ side: 'old', start: 50, lines: ['const line50 = 50'] })
  })

  it('is not lost when the press comes right as the lines appear, before anything else has run', async () => {
    // As in the app and not as in a test: what a component does after it was drawn comes a moment later.
    const env = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    env.IS_REACT_ACT_ENVIRONMENT = false
    const box = document.body.appendChild(document.createElement('div'))
    const root = createRoot(box)
    try {
      await new Promise<void>((resolve) => {
        const seen = new MutationObserver(() => {
          if (!box.querySelector('[data-change-key="I10"]')) return
          seen.disconnect()
          gutter('N12').dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
          resolve()
        })
        seen.observe(box, { childList: true, subtree: true })
        root.render(<ChangesTab ticketId="t" />)
      })
      await new Promise((resolve) => setTimeout(resolve, 50))
      gutter('I10').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      await new Promise((resolve) => setTimeout(resolve, 50))
      window.dispatchEvent(new MouseEvent('mouseup'))
      expect(await screen.findByRole('textbox', { name: 'Your comment on lines 10 to 12' })).toBeTruthy()
    } finally {
      root.unmount()
      box.remove()
      env.IS_REACT_ACT_ENVIRONMENT = true
    }
  })

  it('with a drag into the next part ends where its own part does: nobody saw the lines between', async () => {
    await open()
    press('I10', 'I50')
    fireEvent.change(screen.getByRole('textbox', { name: 'Your comment on lines 10 to 13' }), { target: { value: 'a' } })
    expect(last()).toMatchObject({ start: 10, end: 13, lines: ['const ten = 10', 'const line11 = 11', 'const line12 = 12', 'const line13 = 13'], behind: 'const line14 = 14' })
    press('I50', 'I10')
    expect(screen.getByRole('textbox', { name: 'Your comment on lines 47 to 50' })).toBeTruthy()
    // By keyboard too. The line before a comment is shown with it, so its part begins at 46.
    region().focus()
    for (const key of ['n', 'n', 'ArrowDown']) fireEvent.keyDown(region(), { key })
    for (let i = 0; i < 6; i++) fireEvent.keyDown(region(), { key: 'ArrowUp', shiftKey: true })
    expect(region().textContent).toContain('5 lines marked')
  })

  it('works by keyboard: Enter on the line, more lines with Shift, ⌘Enter when it is done', async () => {
    await open()
    region().focus()
    fireEvent.keyDown(region(), { key: 'n' })
    fireEvent.keyDown(region(), { key: 'ArrowDown' })
    fireEvent.keyDown(region(), { key: 'ArrowDown', shiftKey: true })
    expect(region().textContent).toContain('2 lines marked')
    fireEvent.keyDown(region(), { key: 'Enter' })
    const field = screen.getByRole('textbox', { name: 'Your comment on lines 10 to 11' })
    fireEvent.change(field, { target: { value: 'n' } })
    // A letter in the field moves nothing.
    fireEvent.keyDown(field, { key: 'v' })
    expect(view).not.toHaveBeenCalled()
    fireEvent.keyDown(field, { key: 'Escape' })
    await waitFor(() => expect(document.activeElement).toBe(region()))
  })

  it('that cannot be saved stays in its field with the reason, also while another file is open', async () => {
    await open()
    comment.mockResolvedValue({ ok: false, reason: 'The disk is full.' })
    press('I10')
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Why?' } })
    expect((await screen.findByRole('alert')).textContent).toBe('The disk is full.')
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(comment).toHaveBeenCalledTimes(2))
    fireEvent.click(screen.getByRole('button', { name: 'Next file' }))
    await screen.findByRole('heading', { name: 'src/z.ts' })
    await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull())
    fireEvent.click(within(screen.getByRole('navigation')).getByTitle('src/a.ts'))
    expect((await screen.findByRole<HTMLTextAreaElement>('textbox')).value).toBe('Why?')
  })

  it('goes along with its lines, also where they are hidden, and says so when they are gone', async () => {
    saved = [at({ start: 28, end: 28, lines: ['const line30 = 30'], before: 'const line29 = 29', behind: 'const line31 = 31', text: 'Moved' }), at({ id: 'c2', lines: ['const was = 50'], text: 'Gone' })]
    await open()
    const card = (text: string): HTMLElement => screen.getByText(text).closest<HTMLElement>('.line-comment')!
    // Its line was hidden between the parts: it is shown with it.
    await waitFor(() => expect(region().textContent).toContain('const line30 = 30'))
    expect(card('Moved').closest('tr')?.previousElementSibling?.textContent).toContain('const line30 = 30')
    expect(card('Gone').textContent).toContain('The lines have changed. This was line 50:const was = 50')
    expect(within(screen.getByRole('navigation')).getByTitle('src/a.ts').textContent).toContain('2comments')
  })

  const lost = (): HTMLElement => screen.getByRole('region', { name: 'On lines that are no longer here' })

  it('on a file that is no longer among the changes stands above the files, to be read, copied and removed', async () => {
    saved = [at({ path: 'src/undone.ts' }), at({ id: 'c2', text: 'Still here' })]
    await open()
    await waitFor(() => expect(lost().textContent).toContain('src/undone.ts, line 50'))
    expect(lost().textContent).toContain('const fifty = 50')
    expect(lost().textContent).toContain('Why?')
    expect(lost().textContent).not.toContain('Still here')
    expect(rows()).not.toContain('src/undone.ts')
    fireEvent.click(within(lost()).getByRole('button', { name: /^Copy/ }))
    await waitFor(() => expect(copy).toHaveBeenCalledWith('t', 'c1'))
    expect(await within(lost()).findByText('Copied')).toBeTruthy()
    fireEvent.click(within(lost()).getByRole('button', { name: /^Remove/ }))
    await waitFor(() => expect(last()).toMatchObject({ id: 'c1', text: '' }))
  })

  it('stays with a file that has another name now, also while it is being written', async () => {
    saved = [at({ path: 'src/old.ts' })]
    list.mockResolvedValue({ kind: 'ok', files: [file('src/new.ts', { state: 'new', was: 'src/old.ts' }), file('src/old.ts', { state: 'deleted', isNow: 'src/new.ts' })] })
    beginDraft('t', { ...inputOf(at({ id: 'c2', path: 'src/old.ts', start: 10, end: 10, lines: ['const ten = 10'] })), text: 'Half a w' })
    await open()
    expect((await screen.findByText('Why?')).closest('tr')?.previousElementSibling?.textContent).toContain('const fifty = 50')
    expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: 'Your comment on line 10' }).value).toBe('Half a w')
    expect(within(screen.getByRole('navigation')).getByTitle('src/new.ts').textContent).toContain('1comment')
    expect(screen.queryByRole('region', { name: 'On lines that are no longer here' })).toBeNull()
  })

  it.each<[string, DiffList]>([
    ['without a folder', { kind: 'empty', reason: 'no-worktree' }],
    ['without a changed file', { kind: 'ok', files: [], sameAs: 'main' }]
  ])('is still there %s, and can go to Claude; the tab does not open on a pull request over it', async (_what, none) => {
    saved = [at()]
    list.mockResolvedValue(none)
    useUi.setState({ tickets: { t: { ...ticket, sessionId: 's', title: `Look at ${URL}` } }, running: ['t'] } as never)
    render(<ChangesTab ticketId="t" />)
    expect((await screen.findByText('Why?')).closest('section')).toBe(lost())
    expect(screen.getByRole('button', { name: 'Put it into Claude’s terminal' })).toBeTruthy()
    expect(pull).not.toHaveBeenCalled()
  })

  it('is there too when the changes cannot be read', async () => {
    saved = [at()]
    list.mockRejectedValue(new Error('git is gone'))
    render(<ChangesTab ticketId="t" />)
    expect((await screen.findByText('Why?')).closest('section')?.getAttribute('aria-label')).toBe('Your comments')
  })

  it('goes into the terminal with a press, and with a Resume before it when none runs', async () => {
    saved = [at()]
    useUi.setState({ tickets: { t: { ...ticket, sessionId: 's' } }, running: ['t'] } as never)
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Put it into Claude’s terminal' }))
    await waitFor(() => expect(toClaude).toHaveBeenCalledWith('t', 'ticket'))
    expect(resume).not.toHaveBeenCalled()
    tell([at({ toClaudeAt: Date.now() })])
    expect(await screen.findByText(/Press Enter there to send them/)).toBeTruthy()
    expect(screen.getByText(/^Put into the terminal/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Claude’s terminal/ })).toBeNull()
  })

  it('after a Resume that failed nothing is typed; after one that worked it is', async () => {
    saved = [at()]
    useUi.setState({ tickets: { t: { ...ticket, sessionId: 's' } }, running: [] } as never)
    resume.mockRejectedValueOnce(new Error('no'))
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Resume and ask Claude' }))
    await waitFor(() => expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Resume and ask Claude' }).disabled).toBe(false))
    expect(resume).toHaveBeenCalledTimes(1)
    expect(toClaude).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Resume and ask Claude' }))
    await waitFor(() => expect(toClaude).toHaveBeenCalledTimes(1))
  })

  it('the keyboard stays with whoever writes a comment by then: the next Enter would send the draft', async () => {
    saved = [at()]
    const showTerminal = vi.fn()
    useUi.setState({ tickets: { t: { ...ticket, sessionId: 's' } }, running: ['t'], selectedId: 't', showTerminal } as never)
    let end: (r: unknown) => void = () => undefined
    toClaude.mockReturnValueOnce(new Promise((r) => (end = r)))
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /Claude’s terminal/ }))
    press('I10')
    const field = screen.getByRole('textbox')
    expect(document.activeElement).toBe(field)
    await act(async () => end({ ok: true }))
    expect(document.activeElement).toBe(field)
    expect(showTerminal).not.toHaveBeenCalled()
  })

  it('a refusal is said, and the comment stays open', async () => {
    saved = [at()]
    useUi.setState({ tickets: { t: { ...ticket, sessionId: 's' } }, running: ['t'] } as never)
    toClaude.mockResolvedValue({ ok: false, reason: 'Claude Code may have a question open.' })
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /Claude’s terminal/ }))
    expect((await screen.findByRole('alert')).textContent).toBe('Claude Code may have a question open.')
    expect(screen.getByRole('button', { name: /Claude’s terminal/ })).toBeTruthy()
  })
})

describe('a pull request', () => {
  const show = async (): Promise<void> => {
    chooseSource('t', 'pull')
    render(<ChangesTab ticketId="t" />)
    await screen.findByRole('region', { name: 'Lines of src/p.ts' })
  }

  it("of the ticket's branch is read when it is chosen, once, and stands there with what it says of itself", async () => {
    await show()
    // `true`: nobody has pressed anything for it.
    expect(pull.mock.calls).toEqual([['t', null, true]])
    expect(screen.getByRole('heading', { name: 'Show <b>the day</b>' })).toBeTruthy()
    expect(screen.getByText('by demo-user')).toBeTruthy()
    expect(read).toHaveBeenLastCalledWith('t', URL, 'src/p.ts', false)
    fireEvent.click(screen.getByRole('button', { name: /Description/ }))
    expect(screen.getByRole('region', { name: 'Description' }).textContent).toBe('Why it is needed')
    // Its files are not on this Mac.
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull()
    cleanup()
    render(<ChangesTab ticketId="t" />)
    await screen.findByRole('region', { name: 'Lines of src/p.ts' })
    expect(pull).toHaveBeenCalledTimes(1)
  })

  it('that the ticket names opens by itself, when the ticket has no work of its own', async () => {
    useUi.setState({ tickets: { t: { ...ticket, title: `Look at ${URL} please` } } })
    list.mockResolvedValue({ kind: 'ok', files: [], sameAs: 'main' })
    render(<ChangesTab ticketId="t" />)
    await screen.findByRole('region', { name: 'Lines of src/p.ts' })
    expect(pull.mock.calls).toEqual([['t', URL, true]])
    cleanup()
    // With work of its own that is what the tab is for.
    resetPulls()
    list.mockResolvedValue({ kind: 'ok', files: [file('src/a.ts')] })
    await open()
    expect(pull).toHaveBeenCalledTimes(1)
  })

  it("is that of the ticket's branch when the ticket has work of its own, whatever others it names", async () => {
    useUi.setState({ tickets: { t: { ...ticket, description: `Like ${OTHER.on} but for us` } } })
    await show()
    expect(pull.mock.calls).toEqual([['t', null, true]])
    expect(screen.queryByRole('textbox', { name: /^Link or number/ })).toBeNull()
  })

  it('is not asked for before it is known whether the ticket has work of its own', async () => {
    useUi.setState({ tickets: { t: { ...ticket, title: `Look at ${URL} please` } } })
    let end: (l: DiffList) => void = () => undefined
    list.mockReturnValue(new Promise((r) => (end = r)))
    chooseSource('t', 'pull')
    render(<ChangesTab ticketId="t" />)
    await act(async () => undefined)
    expect(pull).not.toHaveBeenCalled()
    await act(async () => end({ kind: 'ok', files: [], sameAs: 'main' }))
    expect(pull.mock.calls).toEqual([['t', URL, true]])
  })

  it('on a server that gh is not signed in to waits for a press, by its name with its server', async () => {
    const own = 'https://github.example.com/web/shop/pull/12'
    useUi.setState({ tickets: { t: { ...ticket, title: `Look at ${own} please` } } })
    list.mockResolvedValue({ kind: 'ok', files: [], sameAs: 'main' })
    pull.mockResolvedValue({ ok: false, why: 'waits', reason: 'This ticket names web/shop #12 on github.example.com. Press its name to read it.' })
    render(<ChangesTab ticketId="t" />)
    expect((await screen.findByText(/^This ticket names/)).className).not.toContain('refusal')
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'web/shop #12 on github.example.com' }))
    await waitFor(() => expect(pull).toHaveBeenLastCalledWith('t', own))
  })

  it('can be read before anything has begun: nothing is asked by itself, and a link is read', async () => {
    useUi.setState({ tickets: { t: { ...ticket, worktreePath: undefined, repoPath: undefined } as unknown as Ticket } })
    list.mockResolvedValue({ kind: 'empty', reason: 'no-worktree' })
    render(<ChangesTab ticketId="t" />)
    const field = await screen.findByRole('textbox', { name: 'Link or number of a pull request' })
    expect(pull).not.toHaveBeenCalled()
    fireEvent.change(field, { target: { value: ` ${URL} ` } })
    fireEvent.click(screen.getByRole('button', { name: 'Read it' }))
    await screen.findByRole('region', { name: 'Lines of src/p.ts' })
    expect(pull.mock.calls).toEqual([['t', URL]])
  })

  it('a refusal says why; one that was read stays there when another cannot be', async () => {
    pull.mockResolvedValueOnce({ ok: false, why: 'signed-out', reason: 'gh is not signed in to GitHub.' })
    chooseSource('t', 'pull')
    render(<ChangesTab ticketId="t" />)
    expect((await screen.findByRole('alert')).textContent).toBe('gh is not signed in to GitHub.')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByRole('region', { name: 'Lines of src/p.ts' })
    pull.mockResolvedValueOnce({ ok: false, why: 'other', reason: 'GitHub cannot be reached.' })
    fireEvent.click(screen.getByRole('button', { name: 'Read again' }))
    expect((await screen.findByRole('alert')).textContent).toBe('GitHub cannot be reached.')
    expect(screen.getByRole('region', { name: 'Lines of src/p.ts' })).toBeTruthy()
  })

  it('the rest of a file is asked for when something is unfolded, and not before', async () => {
    read.mockResolvedValue({ is: 'lines', hunks: demoHunks(BEFORE, AFTER), seal: 'a'.repeat(40) })
    await show()
    expect(after).not.toHaveBeenCalled()
    fireEvent.click(within(region()).getByRole('button', { name: 'Show 33 lines' }))
    await waitFor(() => expect(region().textContent).toContain('const line30 = 30'))
    expect(after.mock.calls).toEqual([['t', URL, 'src/p.ts']])
  })

  it('read after another one takes its place, with nothing left of the one before', async () => {
    const warned = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    await show()
    for (const next of [OTHER, PULL]) {
      pull.mockResolvedValue({ ok: true, pull: next })
      if (!screen.queryByRole('textbox', { name: /^Link or number/ })) fireEvent.click(screen.getByRole('button', { name: 'Another one' }))
      fireEvent.change(screen.getByRole('textbox', { name: /^Link or number/ }), { target: { value: next.on } })
      fireEvent.click(screen.getByRole('button', { name: 'Read it' }))
      await screen.findByRole('heading', { name: next.title })
      await screen.findByRole('region', { name: `Lines of ${next.files[0]!.path}` })
      expect(document.querySelectorAll('.pull-head')).toHaveLength(1)
      expect(document.querySelectorAll('.changes-body')).toHaveLength(1)
    }
    expect(warned.mock.calls.map((c) => String(c[0])).filter((words) => words.includes('same key'))).toEqual([])
    warned.mockRestore()
  })

  it('hidden characters in its title and its description are shown', async () => {
    pull.mockResolvedValue({ ok: true, pull: { ...PULL, title: 'Safe\u202E change', body: 'Nothing\u200B here' } })
    await show()
    expect(screen.getByRole('heading', { name: 'Safe⟨U+202E⟩ change' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Description/ }))
    expect(screen.getByRole('region', { name: 'Description' }).textContent).toBe('Nothing⟨U+200B⟩ here')
  })

  it('a comment on a line between the parts brings the whole file, and never says that the line has changed', async () => {
    saved = [{ id: 'c1', on: URL, path: 'src/p.ts', side: 'new', start: 30, end: 30, lines: ['const line30 = 30'], text: 'Between', at: 1 }]
    read.mockResolvedValue({ is: 'lines', hunks: demoHunks(BEFORE, AFTER), seal: 'a'.repeat(40) })
    let end: (lines: string[]) => void = () => undefined
    after.mockReturnValue(new Promise((r) => (end = r)))
    await show()
    expect((await screen.findByText('Between')).closest('.line-comment')?.textContent).toContain('Not among the lines that are shown: line 30.')
    await act(async () => end(AFTER))
    expect(screen.getByText('Between').closest('tr')?.previousElementSibling?.textContent).toContain('const line30 = 30')
    expect(document.body.textContent).not.toContain('have changed')
    expect(after).toHaveBeenCalledTimes(1)
  })

  it('a comment on a file that it no longer changes stands above its files, and one on a renamed file with that', async () => {
    const c = (id: string, path: string, text: string): ReviewComment => ({ id, on: URL, path, side: 'new', start: 50, end: 50, lines: ['const fifty = 50'], text, at: 1 })
    saved = [c('c1', 'src/undone.ts', 'Undone'), c('c2', 'src/was.ts', 'On the old name')]
    pull.mockResolvedValue({ ok: true, pull: { ...PULL, files: [file('src/p.ts', { was: 'src/was.ts' })] } })
    await show()
    expect((await screen.findByText('Undone')).closest('section')?.getAttribute('aria-label')).toBe('On lines that are no longer here')
    expect((await screen.findByText('On the old name')).closest('tr')?.previousElementSibling?.textContent).toContain('const fifty = 50')
    cleanup()
    resetPulls()
    pull.mockResolvedValue({ ok: true, pull: { ...PULL, files: [] } })
    chooseSource('t', 'pull')
    render(<ChangesTab ticketId="t" />)
    expect(await screen.findByText('Undone')).toBeTruthy()
  })

  it('its comments are kept apart from those of the ticket', async () => {
    saved = [{ id: 'c1', on: 'ticket', path: 'src/p.ts', side: 'new', start: 50, end: 50, lines: ['const fifty = 50'], text: 'Of the ticket', at: 1 }]
    await show()
    expect(screen.queryByText('Of the ticket')).toBeNull()
    fireEvent.mouseDown(region().querySelector('.diff-gutter[data-change-key="I10"]')!, { button: 0 })
    fireEvent.mouseUp(window)
    fireEvent.change(screen.getByRole('textbox', { name: 'Your comment on line 10' }), { target: { value: 'x' } })
    expect((comment.mock.calls.at(-1)![1] as CommentInput).on).toBe(URL)
  })
})

describe('a review for GitHub', () => {
  const on = (over: Partial<ReviewComment> = {}): ReviewComment => ({ id: 'c1', on: URL, path: 'src/p.ts', side: 'new', start: 50, end: 50, lines: ['const fifty = 50'], before: 'const line49 = 49', behind: 'const line51 = 51', text: 'Why fifty?', at: 1, ...over })
  let clock: number
  beforeEach(() => {
    clock = 10_000
    vi.spyOn(performance, 'now').mockImplementation(() => clock)
    read.mockResolvedValue({ is: 'lines', hunks: demoHunks(BEFORE, AFTER), seal: 'a'.repeat(40) })
  })
  afterEach(() => vi.restoreAllMocks())
  const show = async (): Promise<void> => {
    chooseSource('t', 'pull')
    render(<ChangesTab ticketId="t" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Send your review…' }))
    await screen.findByRole('dialog', { name: 'Your review of demo/shop #12' })
    clock += 1000
  }
  const dialog = (): HTMLElement => screen.getByRole('dialog')
  const button = (name: string): HTMLButtonElement => within(dialog()).getByRole<HTMLButtonElement>('button', { name })
  const sent = (): { request: ReviewRequest; payload: ReviewPayload } => {
    const request = sendReview.mock.calls.at(-1)![1] as ReviewRequest
    return { request, payload: JSON.parse(request.shown) as ReviewPayload }
  }

  it('shows what goes and where, and one press sends just that', async () => {
    saved = [on(), on({ id: 'c2', text: 'For Claude', toClaudeAt: 5 }), on({ id: 'c3', start: 30, end: 30, lines: ['const line30 = 30'], before: 'const line29 = 29', text: 'Between' })]
    await show()
    expect(dialog().textContent).toContain('const fifty = 50')
    expect(dialog().textContent).toContain('src/p.ts, line 50')
    expect(dialog().textContent).toContain('One review with 2 comments goes to demo/shop #12.')
    expect(dialog().textContent).toContain('You gave this one to Claude.')
    expect(dialog().textContent).toContain('GitHub takes no comment on this line, so it goes into the text above')
    expect(sendReview).not.toHaveBeenCalled()
    fireEvent.change(within(dialog()).getByRole('textbox'), { target: { value: 'Nearly there.' } })
    expect(text).toHaveBeenCalledWith('t', URL, 'Nearly there.')
    await act(async () => void fireEvent.click(button('Send your review'), { detail: 1 }))
    expect(sendReview).toHaveBeenCalledTimes(1)
    const { request, payload } = sent()
    expect(request).toMatchObject({ on: URL, event: 'COMMENT', comments: ['c1', 'c3'] })
    expect(payload).toEqual({
      commit_id: PULL.commit, event: 'COMMENT', body: 'Nearly there.\n\n`src/p.ts, line 30`: Between',
      comments: [{ path: 'src/p.ts', body: 'Why fifty?', line: 50, side: 'RIGHT' }]
    })
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('one whose lines have changed says so, with their words, and goes only when the user ticks it', async () => {
    saved = [on(), on({ id: 'c3', start: 20, end: 20, lines: ['const was = 20'], text: 'Lost line' })]
    await show()
    const box = within(dialog()).getByRole<HTMLInputElement>('checkbox', { name: /Lost line/ })
    expect(box.checked).toBe(false)
    expect(box.closest('label')!.textContent).toContain('The lines have changed')
    expect(box.closest('label')!.textContent).toContain('const was = 20')
    await act(async () => void fireEvent.click(button('Send your review'), { detail: 1 }))
    expect(sent().request.comments).toEqual(['c1'])
    expect(sent().payload.body).toBe('')
    cleanup()
    await show()
    fireEvent.click(within(dialog()).getByRole('checkbox', { name: /Lost line/ }))
    await act(async () => void fireEvent.click(button('Send your review'), { detail: 1 }))
    expect(sent().payload.body).toBe('`src/p.ts, line 20` (the lines have changed since): Lost line')
  })

  it('one that went along with its lines says where it was, and one that nobody can look up does not go by itself', async () => {
    saved = [on({ start: 45, end: 45, text: 'Moved' })]
    await show()
    expect(dialog().textContent).toContain('src/p.ts, line 50')
    expect(dialog().textContent).toContain('You wrote it at line 45.')
    cleanup()
    after.mockResolvedValue(null)
    await show()
    const box = within(dialog()).getByRole<HTMLInputElement>('checkbox', { name: /Moved/ })
    expect(box.checked).toBe(false)
    expect(box.closest('label')!.textContent).not.toContain('have changed')
    expect(box.closest('label')!.textContent).toContain('GitHub does not give the whole file')
  })

  it('a comment on an unfolded line is never sent for another line with the same words', async () => {
    const was = BEFORE.map((l, i) => (i === 11 || i === 29 ? '  return null' : l))
    const now = was.map((l, i) => (i === 9 ? 'const ten = 10' : l))
    read.mockResolvedValue({ is: 'lines', hunks: demoHunks(was, now) })
    after.mockResolvedValue(now)
    saved = [on({ start: 30, end: 30, lines: ['  return null'], before: 'const line29 = 29', behind: 'const line31 = 31', text: 'About line 30' })]
    await show()
    expect(dialog().textContent).toContain('src/p.ts, line 30')
    await act(async () => void fireEvent.click(button('Send your review'), { detail: 1 }))
    expect(sent().payload).toMatchObject({ body: '`src/p.ts, line 30`: About line 30', comments: [] })
    expect(screen.getByText('About line 30').closest('tr')?.previousElementSibling?.textContent).toContain('return null')
    expect(region().querySelector('[data-change-key="N30"]')).toBeTruthy()
  })

  it('a double click, a held key, or a press right after the button changed sends nothing more', async () => {
    saved = [on()]
    await show()
    fireEvent.click(within(dialog()).getByRole('radio', { name: /^Approve/ }))
    fireEvent.click(button('Send and approve'), { detail: 1 })
    expect(sendReview).not.toHaveBeenCalled()
    clock += 1000
    let end: (r: unknown) => void = () => undefined
    sendReview.mockReturnValue(new Promise((r) => (end = r)))
    fireEvent.click(button('Send and approve'), { detail: 2 })
    expect(sendReview).not.toHaveBeenCalled()
    expect(fireEvent.keyDown(button('Send and approve'), { key: 'Enter', repeat: true })).toBe(false)
    await act(async () => void fireEvent.click(button('Send and approve'), { detail: 1 }))
    fireEvent.click(button('Sending…'), { detail: 1 })
    expect(sendReview).toHaveBeenCalledTimes(1)
    // Nothing says "approved" while GitHub has not.
    expect(document.body.textContent).not.toMatch(/approved/i)
    await act(async () => end({ ok: true, state: 'APPROVED' }))
  })

  it('a refusal stays with everything that was written; when the pull request has moved on it can be read again', async () => {
    saved = [on()]
    await show()
    sendReview.mockResolvedValueOnce({ ok: false, reason: 'GitHub does not let you review this pull request.' })
    await act(async () => void fireEvent.click(button('Send your review'), { detail: 1 }))
    expect(within(dialog()).getByRole('alert').textContent).toBe('GitHub does not let you review this pull request.')
    sendReview.mockResolvedValueOnce({ ok: false, hasMoved: true, reason: 'It has changed since you read it.' })
    await act(async () => void fireEvent.click(button('Send your review'), { detail: 1 }))
    expect(button('Send your review').disabled).toBe(true)
    await act(async () => void fireEvent.click(button('Read it again')))
    expect(pull).toHaveBeenLastCalledWith('t', URL)
    expect(screen.getByText('Why fifty?')).toBeTruthy()
  })

  describe('goes to the pull request and the commit that its window was opened for', () => {
    /** Its window is open, with "Approve" chosen, and a reading that began before is answered with `next` only now. */
    const answered = async (next: Pull): Promise<void> => {
      await show()
      fireEvent.click(within(dialog()).getByRole('radio', { name: /^Approve/ }))
      fireEvent.change(within(dialog()).getByRole('textbox'), { target: { value: 'For shop #1' } })
      clock += 1000
      pull.mockResolvedValue({ ok: true, pull: next })
      await act(() => readPull('t', next.on))
      expect(screen.getByRole('heading', { name: next.title })).toBeTruthy()
    }

    it.each<[string, Pull, RegExp]>([
      ['another pull request', OTHER, /demo\/other #77 was read meanwhile/],
      ['another commit of it', { ...PULL, title: 'Show the day, again', commit: 'e'.repeat(40) }, /has another commit/]
    ])('%s that is read meanwhile changes nothing in it, is said there, and nothing is sent', async (_what, next, words) => {
      saved = [on()]
      await answered(next)
      expect(dialog().getAttribute('aria-label')).toBe('Your review of demo/shop #12')
      expect(within(dialog()).getByRole('alert').textContent).toMatch(words)
      expect(dialog().textContent).toContain('src/p.ts, line 50')
      expect(button('Send and approve').disabled).toBe(true)
      await act(async () => void fireEvent.click(button('Send and approve'), { detail: 1 }))
      expect(sendReview).not.toHaveBeenCalled()
      // What was typed for the one stays with the one.
      fireEvent.change(within(dialog()).getByRole('textbox'), { target: { value: 'For shop #12' } })
      expect(text.mock.calls.map((c) => c[1] as string)).toEqual([URL, URL])
    })

    it('the press names both, and one that comes between the press and the sending holds it back', async () => {
      saved = [on()]
      await show()
      await act(async () => void fireEvent.click(button('Send your review'), { detail: 1 }))
      expect(sent().request).toMatchObject({ on: URL, commit: PULL.commit })
      cleanup()
      sendReview.mockClear()
      await show()
      let isSaved: (r: unknown) => void = () => undefined
      text.mockReturnValue(new Promise((r) => (isSaved = r)))
      fireEvent.change(within(dialog()).getByRole('textbox'), { target: { value: 'Fine.' } })
      fireEvent.click(button('Send your review'), { detail: 1 })
      pull.mockResolvedValue({ ok: true, pull: { ...PULL, commit: 'e'.repeat(40) } })
      await act(() => readPull('t', URL))
      await act(async () => isSaved({ ok: true }))
      expect(sendReview).not.toHaveBeenCalled()
      expect(within(dialog()).getByRole('alert').textContent).toMatch(/has another commit/)
    })

    it('is not opened while one is being read, nor when one came while its lines were asked for', async () => {
      chooseSource('t', 'pull')
      render(<ChangesTab ticketId="t" />)
      const opener = await screen.findByRole<HTMLButtonElement>('button', { name: 'Send your review…' })
      let end: (r: unknown) => void = () => undefined
      pull.mockReturnValue(new Promise((r) => (end = r)))
      fireEvent.click(screen.getByRole('button', { name: 'Read again' }))
      expect(opener.disabled).toBe(true)
      await act(async () => end({ ok: true, pull: PULL }))
      expect(opener.disabled).toBe(false)

      tell([on()])
      let found: (b: ReadBody) => void = () => undefined
      read.mockReturnValueOnce(new Promise((r) => (found = r)))
      fireEvent.click(opener)
      pull.mockResolvedValue({ ok: true, pull: { ...PULL, commit: 'e'.repeat(40) } })
      await act(() => readPull('t', URL))
      await act(async () => found({ is: 'lines', hunks: demoHunks(BEFORE, AFTER) }))
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(screen.getByRole('alert').textContent).toContain('read again meanwhile')
    })
  })

  it('to a server of a company names that server, in its title and before the press', async () => {
    const name = 'web/shop #12 on github.example.com'
    pull.mockResolvedValue({ ok: true, pull: { ...PULL, on: 'https://github.example.com/web/shop/pull/12', name } })
    chooseSource('t', 'pull')
    render(<ChangesTab ticketId="t" />)
    fireEvent.click(await screen.findByRole('button', { name: 'Send your review…' }))
    expect((await screen.findByRole('dialog', { name: `Your review of ${name}` })).textContent).toContain(`goes to ${name}.`)
  })

  it('without a word there is nothing to send, and a request for changes needs a text', async () => {
    await show()
    expect(button('Send your review').disabled).toBe(true)
    fireEvent.click(within(dialog()).getByRole('radio', { name: /^Request changes/ }))
    expect(dialog().textContent).toContain('GitHub wants a text with a request for changes.')
    fireEvent.click(within(dialog()).getByRole('radio', { name: /^Approve/ }))
    expect(button('Send and approve').disabled).toBe(false)
  })

  it('what nobody saw arrive asks the user to look, and no other one goes meanwhile', async () => {
    saved = [on()]
    reviews = [{ id: 'm', on: URL, at: 1, event: 'COMMENT', comments: ['c1'], isOpen: true }]
    chooseSource('t', 'pull')
    render(<ChangesTab ticketId="t" />)
    expect((await screen.findByRole('alert')).textContent).toContain('nobody knows whether it arrived')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Send your review…' }).disabled).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Look on GitHub' }))
    expect(openLink).toHaveBeenCalledWith(URL)
    fireEvent.click(screen.getByRole('button', { name: 'It is not there' }))
    expect(settle).toHaveBeenCalledWith('t', URL, false)
    expect(sendReview).not.toHaveBeenCalled()
  })

  it('says what GitHub has said of it', async () => {
    reviews = [{ id: 'm', on: URL, at: 1, event: 'APPROVE', comments: [], state: 'APPROVED' }]
    chooseSource('t', 'pull')
    render(<ChangesTab ticketId="t" />)
    expect(await screen.findByText(/^GitHub has your review from .*: approved\.$/)).toBeTruthy()
  })
})
