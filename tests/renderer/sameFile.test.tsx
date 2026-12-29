// Two tickets that change one file, as the window shows it: the line under the header, the signs in the list and in the tab Changes, and the way
// from a ticket's own window to the other one.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiffFile } from '@shared/diff'
import type { TdApi, WindowSelf } from '@shared/ipc'
import type { SameFile, SharedFile } from '@shared/sameFile'
import { defaultSettings } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { ownWindow } from '../../src/renderer/src/popout/ownWindow'
import { pageFor } from '../../src/renderer/src/popout/pageFor'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { resetSame } from '../../src/renderer/src/same/sameStore'
import { useUi } from '../../src/renderer/src/store'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const make = (id: string, over: Partial<Ticket> = {}): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, worktreePath: `/r/${id}`, repoPath: '/r', startMode: 'new-branch', createdAt: 1, updatedAt: 1, done: false, ...over })
const other = (id: string, ...files: SharedFile[]): SameFile['others'][number] => ({ ticketId: id, key: `${id}-1`, files })

let looked: string[]
let away: unknown[][]
let opened: unknown[][]
let main: { known(k: SameFile): void; ticket(t: Ticket): void }
async function open({ tickets = [make('A'), make('B'), make('C')], self, known = [], files = [], over = () => ({}) }: { tickets?: Ticket[]; self?: WindowSelf; known?: SameFile[]; files?: DiffFile[]; over?(base: TdApi): Partial<TdApi> } = {}): Promise<void> {
  const base = createPreviewApi({ empty: true })
  const hear = <T,>(): { on(cb: (x: T) => void): () => void; tell(x: T): void } => {
    const all = new Set<(x: T) => void>()
    return { on: (cb) => (all.add(cb), () => void all.delete(cb)), tell: (x) => act(() => all.forEach((f) => f(x))) }
  }
  const [k, t] = [hear<SameFile>(), hear<Ticket>()]
  main = { known: k.tell, ticket: t.tell }
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => tickets, onChanged: t.on },
    settings: { ...base.settings, read: async () => ({ ...defaultSettings, repos: [{ path: '/r' }], slackScope: 'all', onboarding: { tourSeen: 99 } }) as never },
    diff: { ...base.diff, list: async () => ({ kind: 'ok', files }), file: async () => ({ is: 'nothing', why: 'empty', seal: 'x' }) },
    sameFile: { look: (id) => void looked.push(id), list: async () => known, onChanged: k.on, putAway: async (id, shown) => void away.push([id, shown]), openOther: async (id, o) => void opened.push([id, o]) },
    popouts: { ...base.popouts, self: async () => self ?? { is: 'app' } },
    ...over(base)
  } as TdApi)
  const page = await pageFor(<App />)
  await act(async () => void render(page))
  await onScreen()
}
/** Main is asked once a ticket has been open for a moment. */
const onScreen = (): Promise<void> => act(async () => new Promise((r) => setTimeout(r, 330)))
const select = async (id: string): Promise<void> => act(async () => useUi.getState().select(id))
const line = (): HTMLElement | null => document.querySelector('.same-line')
const click = async (name: string | RegExp, within_: HTMLElement = document.body): Promise<void> => act(async () => void fireEvent.click(within(within_).getByRole('button', { name }), { detail: 1 }))

beforeEach(() => {
  useUi.setState(useUi.getInitialState(), true)
  resetSame()
  ;[looked, away, opened] = [[], [], []]
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  setApi(null)
  ownWindow.setState({ face: 'app' })
  vi.unstubAllGlobals()
})

describe('the line under the header', () => {
  it('names the other ticket and the file, and says of the lines what main could tell', async () => {
    await open()
    await select('A')
    expect(line()).toBeNull()
    for (const [lines, words] of [['same', 'B-1 also changes src/cart/total.ts, on the same lines.'], ['other', 'B-1 also changes src/cart/total.ts, on other lines.'], [undefined, 'B-1 also changes src/cart/total.ts.']] as const) {
      main.known({ ticketId: 'A', others: [other('B', { path: 'src/cart/total.ts', ...(lines && { lines }) })] })
      expect(within(line()!).getByRole('status').textContent).toBe(words)
    }
    main.known({ ticketId: 'A', others: [] })
    expect(line()).toBeNull()
  })

  it('is of the ticket at hand alone', async () => {
    await open({ known: [{ ticketId: 'B', others: [other('A', { path: 'x' })] }] })
    await select('A')
    expect(line()).toBeNull()
    await select('B')
    expect(line()?.textContent).toContain('A-1 also changes x.')
  })

  it('counts the others, and opens a list of all of them by ticket', async () => {
    await open()
    await act(async () => useUi.getState().setRoom(3))
    await select('A')
    main.known({ ticketId: 'A', others: [other('B', { path: 'a', lines: 'same' }, { path: 'b', lines: 'other' }, { path: 'c' })] })
    const more = screen.getByRole('button', { name: 'and 2 more files' })
    expect(more.getAttribute('aria-expanded')).toBe('false')
    await click('and 2 more files')
    expect(more.getAttribute('aria-expanded')).toBe('true')
    expect([...document.querySelectorAll('.same-list li li')].map((el) => el.textContent)).toEqual(['a, on the same lines', 'c', 'b, on other lines'])
    main.known({ ticketId: 'A', others: [other('B', { path: 'a', lines: 'same' }), other('C', { path: 'a', lines: 'other' }, { path: 'z' })] })
    expect(screen.getByRole('button', { name: 'and 1 more file and 1 more ticket' })).toBeTruthy()
    // Each of them can be opened from there.
    await click('Open C-1 beside')
    expect(useUi.getState().places).toEqual(['A', 'C'])
  })

  it('opens the other ticket beside this one where there is room, and else just opens it', async () => {
    await open()
    await act(async () => useUi.getState().setRoom(3))
    await select('A')
    main.known({ ticketId: 'A', others: [other('B', { path: 'a' })] })
    await click('Open it beside')
    expect(useUi.getState().places).toEqual(['A', 'B'])
    await act(async () => useUi.getState().closeColumn('B'))
    await act(async () => useUi.getState().setRoom(1))
    await select('A')
    await click('Open it')
    expect(useUi.getState().selectedId).toBe('B')
  })

  it('is put away with what stood in it, and stays while something of it is new', async () => {
    await open()
    await select('A')
    main.known({ ticketId: 'A', others: [other('B', { path: 'a', lines: 'same' }, { path: 'b' })] })
    await click('Put this line away')
    expect(away).toEqual([['A', [{ ticketId: 'B', path: 'a', lines: 'same' }, { ticketId: 'B', path: 'b' }]]])
    main.known({ ticketId: 'A', others: [other('B', { path: 'a', lines: 'same', isAway: true }, { path: 'b', isAway: true })] })
    expect(line()).toBeNull()
    main.known({ ticketId: 'A', others: [other('B', { path: 'c' }, { path: 'a', lines: 'same', isAway: true }, { path: 'b', isAway: true })] })
    expect(line()?.textContent).toContain('B-1 also changes c.')
  })

  it('says why when it could not be put away', async () => {
    await open({ over: (base) => ({ sameFile: { ...base.sameFile, look: () => undefined, list: async () => [{ ticketId: 'A', others: [other('B', { path: 'a' })] }], putAway: async () => Promise.reject(new Error('disk full')) } }) })
    await select('A')
    await click('Put this line away')
    expect(within(line()!).getByRole('alert').textContent).toBe('That could not be saved.')
  })

  it('shows what a name of a file hides, and nothing of it is read as HTML', async () => {
    await open()
    await select('A')
    main.known({ ticketId: 'A', others: [other('B', { path: 'a\nb<b>x</b>.ts' })] })
    expect(line()!.querySelector('code')!.textContent).toBe('a⟨U+000A⟩b<b>x</b>.ts')
  })
})

describe('what could not be saved', () => {
  it('is said of that file, and not of the next one that stands there', async () => {
    await open({ known: [{ ticketId: 'A', others: [other('B', { path: 'src/a.ts', lines: 'same' })] }], over: (base) => ({ sameFile: { ...base.sameFile, look: () => undefined, list: async () => [{ ticketId: 'A', others: [other('B', { path: 'src/a.ts', lines: 'same' })] }], onChanged: (cb) => ((tell = cb), () => undefined), putAway: async () => Promise.reject(new Error('no')) } }) })
    await select('A')
    await click('Put this line away')
    expect(line()!.textContent).toContain('That could not be saved.')
    act(() => tell({ ticketId: 'A', others: [] }))
    act(() => tell({ ticketId: 'A', others: [other('C', { path: 'src/z.ts', lines: 'other' })] }))
    expect(line()!.textContent).toContain('src/z.ts')
    expect(line()!.textContent).not.toContain('That could not be saved.')
  })
  let tell: (known: SameFile) => void
})

describe('when main is asked to look', () => {
  /** A session that the user had begun himself. */
  const taken = (id: string, place: 'main' | 'worktree' | 'none'): Ticket => make(id, { startMode: 'taken-over', takenOver: { at: 1, folder: `/w/${id}`, place } })

  it('when a ticket is opened that is at work in a folder, and when that begins or comes back', async () => {
    await open({ tickets: [make('A'), make('B', { worktreePath: undefined as never }), make('C', { done: true }), make('D', { startMode: 'no-copy' }), taken('M', 'main'), taken('N', 'none'), taken('W', 'worktree')] })
    // The app may have opened one by itself.
    looked = []
    for (const id of ['B', 'C', 'D', 'M', 'N', 'A', 'W']) {
      await select(id)
      await onScreen()
    }
    expect(looked).toEqual(['A', 'W'])
    looked = ['A']
    await select('B')
    main.ticket(make('B', { updatedAt: 2 }))
    await onScreen()
    expect(looked).toEqual(['A', 'B'])
    main.ticket(make('B', { updatedAt: 3 }))
    await onScreen()
    expect(looked).toEqual(['A', 'B'])
    main.ticket(make('B', { updatedAt: 4, done: true }))
    main.ticket(make('B', { updatedAt: 5 }))
    await onScreen()
    expect(looked).toEqual(['A', 'B', 'B'])
  })

  it('of the tickets that somebody only steps through only for the one where he stays', async () => {
    const ids = Array.from({ length: 12 }, (_, i) => `T${i}`)
    await open({ tickets: ids.map((id) => make(id)) })
    looked = []
    for (const id of ids) await select(id)
    await onScreen()
    expect(looked).toEqual(['T11'])
  })
})

describe('the signs', () => {
  it('stand on both rows of the list, also of a line that was put away', async () => {
    await open({
      known: [
        { ticketId: 'A', others: [other('B', { path: 'x', isAway: true }), other('C', { path: 'y' })] },
        { ticketId: 'B', others: [other('A', { path: 'x' })] }
      ]
    })
    const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row-id="${id}"]`)!
    expect(within(row('A')).getByRole('img', { name: 'Changes a file that B-1 and C-1 change too' })).toBeTruthy()
    expect(within(row('B')).getByRole('img', { name: 'Changes a file that A-1 changes too' })).toBeTruthy()
    expect(row('C').querySelector('.row-same')).toBeNull()
  })

  it('stand at the file in the tab Changes, with the same words', async () => {
    const files: DiffFile[] = [{ path: 'src/a.ts', state: 'changed', added: 1, removed: 1 }, { path: 'src/b.ts', state: 'changed', added: 1, removed: 1 }]
    await open({ files, known: [{ ticketId: 'A', others: [other('B', { path: 'src/a.ts', lines: 'same' }), other('C', { path: 'src/a.ts' })] }] })
    await select('A')
    await act(async () => useUi.getState().setTab('changes'))
    await act(async () => undefined)
    const [a, b] = [...document.querySelectorAll<HTMLElement>('.changes-file')]
    expect(a!.textContent).toContain('B-1 also changes it, on the same lines. C-1 also changes it.')
    expect(b!.textContent).not.toContain('also changes')
    expect(document.querySelector('.changes-title')!.textContent).toContain('B-1 also changes it, on the same lines. C-1 also changes it.')
  })
})

describe('in the window with the whole ticket', () => {
  const self: WindowSelf = { is: 'small', ticketId: 'A', face: 'ticket', isChosen: false, isOnTop: false }
  it('the line is there too, main is asked, and "Open it" leads to the app', async () => {
    await open({ self })
    expect(looked).toEqual(['A'])
    main.known({ ticketId: 'A', others: [other('B', { path: 'a', lines: 'same' })] })
    expect(within(line()!).getByRole('status').textContent).toBe('B-1 also changes a, on the same lines.')
    await click('Open it in the app')
    expect(opened).toEqual([['A', 'B']])
  })

  it('what it knew is forgotten when it shows the terminal alone, and asked for anew after it', async () => {
    const { showFace } = await import('../../src/renderer/src/popout/face')
    await open({ self })
    main.known({ ticketId: 'A', others: [other('B', { path: 'a' })] })
    await act(async () => showFace('terminal'))
    await act(async () => showFace('ticket'))
    expect(line()).toBeNull()
    await onScreen()
    expect(looked).toEqual(['A', 'A'])
  })
})
