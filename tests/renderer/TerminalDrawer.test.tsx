import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import { MAX_IMAGE_BYTES, MAX_PASTED_IMAGES, MAX_TERMINAL_WRITE, PASTE_REFUSED, type PasteResult, type TdApi } from '@shared/ipc'
import { PTY_INITIAL_SIZE } from '@shared/ptySize'
import { defaultAppearance, defaultSettings, type Appearance, type Settings } from '@shared/settings'
import { toXtermTheme, type Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import { useUi } from '../../src/renderer/src/store'
import { latestActivityLine } from '../../src/renderer/src/terminal/latestActivity'
import { openTerminal } from '../../src/renderer/src/terminal/openTerminal'
import { StartingView } from '../../src/renderer/src/terminal/StartingView'
import { TerminalDrawer } from '../../src/renderer/src/terminal/TerminalDrawer'
import { StartDialog } from '../../src/renderer/src/tickets/StartDialog'
import { TicketActions } from '../../src/renderer/src/tickets/TicketActions'
import { TicketList } from '../../src/renderer/src/tickets/TicketList'
import { asks, withThreads } from '../shared/slackTickets'

// xterm needs a real canvas; a stub that records every instance, its options and the element it was opened in.
const xterm = vi.hoisted(() => {
  class FakeTerminal {
    cols: number
    rows: number
    options: Record<string, unknown>
    el: HTMLElement | null = null
    input: HTMLTextAreaElement | null = null
    disposed = false
    focused = false
    /** What the person types or pastes, as xterm hands it over. */
    send: (d: string) => void = () => undefined
    constructor(options: Record<string, unknown> = {}) {
      this.options = { ...options }
      // xterm's own default size when none is given.
      this.cols = typeof options['cols'] === 'number' ? options['cols'] : 80
      this.rows = typeof options['rows'] === 'number' ? options['rows'] : 24
      xterm.instances.push(this)
    }
    attachCustomWheelEventHandler(): void {}
    loadAddon(addon: { activate?(t: FakeTerminal): void }): void {
      addon.activate?.(this)
    }
    /** As xterm does for a program with bracketed paste on. */
    paste(text: string): void {
      this.send(`\x1b[200~${text}\x1b[201~`)
    }
    /**
     * Like xterm, puts its own `.xterm` element (with the input textarea) inside the pane. jsdom has no layout, so the
     * pane reports a size only while it would be on screen: not folded away and not display none.
     */
    open(el: HTMLElement): void {
      this.el = el
      const root = document.createElement('div')
      root.className = 'xterm'
      this.input = document.createElement('textarea')
      root.appendChild(this.input)
      el.appendChild(root)
      // xterm's own listeners: nothing further out hears of a paste.
      for (const target of [this.input, root]) {
        target.addEventListener('paste', (e) => {
          e.stopPropagation()
          const data = (e as ClipboardEvent).clipboardData
          if (data) this.paste(data.getData('text/plain'))
        })
      }
      const shown = (): boolean => el.style.display !== 'none' && el.closest('.drawer.is-collapsed') === null
      Object.defineProperty(el, 'clientWidth', { get: () => (shown() ? 800 : 0) })
      Object.defineProperty(el, 'clientHeight', { get: () => (shown() ? 300 : 0) })
    }
    write(_d?: string, done?: () => void): void {
      done?.()
    }
    buffer = { active: { type: 'normal' } }
    hasSelection(): boolean {
      return false
    }
    onKey(): void {}
    onData(cb: (d: string) => void): void {
      this.send = cb
    }
    focus(): void {
      this.focused = true
      this.input?.focus()
    }
    blur(): void {
      this.focused = false
      this.input?.blur()
    }
    dispose(): void {
      this.disposed = true
    }
  }
  /** Fitting the 800×300 pane gives 100×30. */
  class FakeFit {
    term: FakeTerminal | null = null
    activate(t: FakeTerminal): void {
      this.term = t
    }
    fit(): void {
      if (!this.term) return
      this.term.cols = 100
      this.term.rows = 30
    }
  }
  return { FakeTerminal, FakeFit, instances: [] as FakeTerminal[] }
})
vi.mock('@xterm/xterm', () => ({ Terminal: xterm.FakeTerminal }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: xterm.FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const ticket: Ticket = { id: 'T-1', source: 'manual', key: 'T-1', title: 't', sessionId: 's', createdAt: 1, updatedAt: 1, done: false }
const ticket2: Ticket = { ...ticket, id: 'T-2', key: 'T-2', sessionId: 's2' }

function builtin(id: string): Theme {
  const t = BUILTIN_THEMES.find((x) => x.id === id)
  if (!t) throw new Error(`no builtin ${id}`)
  return t
}

const ev = { sessionId: 's' }
const prompt = (at: number): TdEvent => ({ kind: 'prompt', at, ...ev, text: 'go', fromHelper: false })
const toolStart = (at: number, tool: string, input: Record<string, unknown>, agentId?: string): TdEvent => ({
  kind: 'tool-start',
  at,
  ...ev,
  toolUseId: `u${at}`,
  tool,
  input,
  ...(agentId ? { agentId, agentType: 'general-purpose' } : {})
})
const turnStop = (at: number): TdEvent => ({ kind: 'turn-stop', at, ...ev, backgroundTasks: [] })

function mockMatchMedia(matches: boolean): void {
  window.matchMedia = ((query: string) => ({
    matches,
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  })) as unknown as typeof window.matchMedia
}

/** Each media query on its own switch, like the OS: dark mode, reduced motion and a narrow window. */
function mockMedia(initial: { dark?: boolean; reduce?: boolean; compact?: boolean } = {}) {
  const state = { dark: false, reduce: false, compact: false, ...initial }
  const listeners = new Map<string, Set<() => void>>()
  const valueOf = (query: string): boolean =>
    query.includes('prefers-color-scheme: dark') ? state.dark : query.includes('prefers-reduced-motion') ? state.reduce : query.includes('max-width') ? state.compact : false
  window.matchMedia = ((query: string) => ({
    get matches() {
      return valueOf(query)
    },
    media: query,
    addEventListener: (_t: string, l: () => void) => {
      if (!listeners.has(query)) listeners.set(query, new Set())
      listeners.get(query)?.add(l)
    },
    removeEventListener: (_t: string, l: () => void) => listeners.get(query)?.delete(l)
  })) as unknown as typeof window.matchMedia
  return {
    set(next: Partial<typeof state>): void {
      Object.assign(state, next)
      for (const set of listeners.values()) for (const l of set) l()
    }
  }
}

/** A promise the test settles by hand, like a start that waits on a worktree and a setup command. */
function deferred<T>() {
  let resolve: (v: T) => void = () => undefined
  let reject: (e: Error) => void = () => undefined
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

/** A fake API whose live output the test can push, like main does, and whose Start and Resume the test settles. */
function fakeTerminalApi(scrollbackText = '') {
  const listeners = new Set<(id: string, data: string, seq: number) => void>()
  const api = {
    write: vi.fn(),
    resize: vi.fn(),
    pasteImage: vi.fn<TdApi['terminal']['pasteImage']>().mockResolvedValue({ ok: true }),
    dropFiles: vi.fn<TdApi['terminal']['dropFiles']>().mockResolvedValue({ ok: true }),
    // As the preload: a real array only. The files of these tests are on disk when their name says so.
    onDisk: vi.fn<TdApi['terminal']['onDisk']>((files) => Array.isArray(files) && files.length > 0 && files.every((f) => f.name.startsWith('finder-'))),
    scrollback: vi.fn().mockResolvedValue({ text: scrollbackText, seq: 0 }),
    onData: (cb: (id: string, data: string, seq: number) => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    }
  }
  const start = deferred<Ticket>()
  const resume = deferred<Ticket>()
  const tickets = { start: vi.fn(() => start.promise), resume: vi.fn(() => resume.promise) }
  const settings = { read: vi.fn().mockResolvedValue({ ...defaultSettings, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}-{title}' }] }) }
  setApi({ terminal: api, tickets, settings } as unknown as TdApi)
  return {
    api,
    start,
    resume,
    emit(id: string, data: string, seq: number): void {
      for (const l of listeners) l(id, data, seq)
    }
  }
}

const settingsWith = (appearance: Partial<Appearance>, over: Partial<Settings> = {}): Settings => ({
  ...defaultSettings,
  ...over,
  appearance: { ...defaultAppearance, ...appearance }
})

const region = (): HTMLElement => screen.getByRole('region', { name: 'Terminal' })

beforeEach(() => {
  xterm.instances.length = 0
  vi.stubGlobal('ResizeObserver', class { observe(): void {} disconnect(): void {} })
  fakeTerminalApi()
  useUi.setState(useUi.getInitialState(), true)
  useUi.setState({ tickets: { 'T-1': ticket }, selectedId: 'T-1', running: ['T-1'] })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  setApi(null)
  vi.unstubAllGlobals()
  Reflect.deleteProperty(window, 'matchMedia')
})

const xtermInput = (): HTMLTextAreaElement => {
  const input = document.querySelector<HTMLTextAreaElement>('.xterm textarea')
  if (!input) throw new Error('no xterm input')
  return input
}
const notStarted: Ticket = { id: 'T-1', source: 'manual', key: 'T-1', title: 't', repoPath: '/r', createdAt: 1, updatedAt: 1, done: false }
const timerText = (): string | null => screen.getByRole('timer').textContent

describe('TerminalDrawer on a narrow screen', () => {
  it('shows the key and the state in a bar, and toggles open and closed', async () => {
    mockMatchMedia(true)
    useUi.setState({ status: { 'T-1': 'working' } })
    await act(async () => void render(<TerminalDrawer />))
    const bar = screen.getByRole('button', { name: /Claude Code/ })
    expect(bar.textContent).toContain('T-1')
    // In the words of the chip, as the wide one has them.
    expect([...bar.querySelectorAll('.muted')].map((x) => x.textContent)).toEqual(['T-1', 'Working'])
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    const drawer = screen.getByRole('region', { name: 'Terminal' })
    expect(drawer.classList.contains('is-expanded')).toBe(false)

    fireEvent.click(bar)
    expect(bar.getAttribute('aria-expanded')).toBe('true')
    expect(drawer.classList.contains('is-expanded')).toBe(true)

    fireEvent.click(bar)
    expect(bar.getAttribute('aria-expanded')).toBe('false')
    expect(drawer.classList.contains('is-expanded')).toBe(false)
  })

  it('says that a session has ended', async () => {
    mockMatchMedia(true)
    useUi.setState({ running: [] })
    await act(async () => void render(<TerminalDrawer />))
    expect(screen.getByRole('button', { name: /Claude Code/ }).textContent).toContain('Ended')
  })

  it('has no toggle button on a wide screen', async () => {
    mockMatchMedia(false)
    await act(async () => void render(<TerminalDrawer />))
    expect(screen.queryByRole('button', { name: /Claude Code/ })).toBeNull()
  })

  it('stays the stacked phone bar when the terminal is collapsed on the desktop', async () => {
    mockMedia({ compact: true })
    useUi.setState({ terminalCollapsed: true })
    await act(async () => void render(<TerminalDrawer />))
    expect(screen.getByRole('button', { name: /Claude Code/ })).toBeTruthy()
    expect(region().classList.contains('is-collapsed')).toBe(false)
    expect(screen.queryByRole('button', { name: 'Show terminal' })).toBeNull()
  })
})

describe('showTerminal in a narrow window', () => {
  it('opens the bar, for an alert, ⌘⇧N, Start and Resume, and the person can close it again', async () => {
    mockMatchMedia(true)
    useUi.setState({ selectedId: null })
    await act(async () => void render(<TerminalDrawer />))
    expect(region().classList.contains('is-expanded')).toBe(false)
    act(() => useUi.getState().showTerminal('T-1'))
    expect(region().classList.contains('is-expanded')).toBe(true)
    const bar = screen.getByRole('button', { name: /Claude Code/ })
    expect(bar.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(bar)
    expect(region().classList.contains('is-expanded')).toBe(false)
  })

  it.each(['settings', 'worktrees'] as const)('going to %s closes it, so that the page is not behind it', async (view) => {
    mockMatchMedia(true)
    await act(async () => void render(<TerminalDrawer />))
    act(() => useUi.getState().showTerminal('T-1'))
    act(() => useUi.getState().setView(view))
    expect(region().classList.contains('is-expanded')).toBe(false)
    // Back at the tickets it stays as it is.
    act(() => useUi.getState().setPhoneTerminalOpen(true))
    act(() => useUi.getState().setView('dashboard'))
    expect(region().classList.contains('is-expanded')).toBe(true)
  })

  it('in a wide one it leaves the bar closed for when the window gets narrow', async () => {
    const media = mockMedia()
    await act(async () => void render(<TerminalDrawer />))
    act(() => useUi.getState().showTerminal('T-1'))
    act(() => media.set({ compact: true }))
    expect(screen.getByRole('button', { name: /Claude Code/ }).getAttribute('aria-expanded')).toBe('false')
  })
})

describe('Attach in a narrow window', () => {
  it('stands beside the bar while the terminal is open over the page', async () => {
    mockMatchMedia(true)
    fakeTerminalApi()
    await act(async () => void render(<TerminalDrawer />))
    expect(screen.queryByRole('button', { name: 'Attach' })).toBeNull()
    act(() => useUi.getState().showTerminal('T-1'))
    expect(screen.getByRole('button', { name: 'Attach' }).closest('.drawer-toggle')).toBeNull()
  })
})

describe('a long paste', () => {
  const written = (api: { write: { mock: { calls: unknown[][] } } }): string[] => api.write.mock.calls.map(([, d]) => d as string)

  it('reaches Claude Code whole, in pieces that main accepts, with a key typed right after it at the end', async () => {
    const { api } = fakeTerminalApi()
    await act(async () => void render(<TerminalDrawer />))
    // The 😀 sits right on the first cut.
    const log = `\x1b[200~${'x'.repeat(MAX_TERMINAL_WRITE - 7)}😀${'y'.repeat(100_000)}\x1b[201~`
    act(() => {
      xterm.instances[0]?.send(log)
      xterm.instances[0]?.send('k')
    })
    const pieces = written(api)
    expect(pieces.join('')).toBe(`${log}k`)
    expect(pieces.every((p) => p.length <= MAX_TERMINAL_WRITE && !/\p{Surrogate}/u.test(p))).toBe(true)
    expect(pieces).toHaveLength(4)
    expect(api.write.mock.calls.every(([id]) => id === 'T-1')).toBe(true)
  })

  it('an ordinary key stays one write', async () => {
    const { api } = fakeTerminalApi()
    await act(async () => void render(<TerminalDrawer />))
    act(() => xterm.instances[0]?.send('a'))
    expect(written(api)).toEqual(['a'])
  })
})

describe('images and files into Claude Code', () => {
  let api: ReturnType<typeof fakeTerminalApi>['api']
  beforeEach(async () => {
    api = fakeTerminalApi().api
    await act(async () => void render(<TerminalDrawer />))
  })

  const image = (byte: number, type = 'image/png'): File => new File([new Uint8Array([byte])], 'image.png', { type })
  /** Files as an event has them: a list, but no array. */
  const fileList = (files: File[]) => ({ ...files, length: files.length, [Symbol.iterator]: () => files[Symbol.iterator]() })
  /** What ⌘V finds on the clipboard. */
  const clipboard = (o: { text?: string; html?: string; files?: File[] }) => ({
    getData: (type: string) => (type === 'text/plain' ? (o.text ?? '') : type === 'text/html' ? (o.html ?? '') : ''),
    files: fileList(o.files ?? []),
    types: [...(o.text === undefined ? [] : ['text/plain']), ...(o.html === undefined ? [] : ['text/html']), ...(o.files ? ['Files'] : [])]
  })
  const settle = (): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r))))
  /** False when the event was taken: xterm and the browser then leave it alone. */
  const pasteNow = (o: Parameters<typeof clipboard>[0]): boolean => fireEvent.paste(xtermInput(), { clipboardData: clipboard(o) })
  const bracketed = (text: string): string => `\x1b[200~${text}\x1b[201~`
  const written = (): string[] => api.write.mock.calls.map(([, d]) => d as string)
  const line = (): string => document.querySelector('.term-note')?.textContent ?? 'no line'
  const DROP_HERE = 'Drop to add to Claude Code'

  describe('⌘V', () => {
    it('with an image and no text sends the image, and xterm pastes nothing', async () => {
      expect(pasteNow({ files: [image(7)] })).toBe(false)
      await settle()
      expect(api.pasteImage.mock.calls).toEqual([['T-1', new Uint8Array([7])]])
      expect(written()).toEqual([])
      expect(line()).toBe('')
    })

    it('with a picture copied from a web page, which has only markup beside it, sends the image', async () => {
      pasteNow({ html: '<img src="https://example.com/a.png">', files: [image(7)] })
      await settle()
      expect(api.pasteImage).toHaveBeenCalledOnce()
      expect(written()).toEqual([])
    })

    it('with any text pastes the text, as always, whatever comes with it', async () => {
      expect(pasteNow({ text: 'a cell', html: '<b>a cell</b>', files: [image(7)] })).toBe(true)
      await settle()
      expect(written()).toEqual([bracketed('a cell')])
      expect(api.pasteImage).not.toHaveBeenCalled()
    })

    it('with several images sends them all at once', async () => {
      pasteNow({ files: [image(1), image(2, 'image/jpeg')] })
      await settle()
      expect(api.pasteImage.mock.calls).toEqual([['T-1', new Uint8Array([1]), new Uint8Array([2])]])
    })

    it('with files copied in Finder pastes them as dropped ones, not their names, which are there as text', async () => {
      const files = [new File(['x'], 'finder-a.png', { type: 'image/png' }), new File(['x'], 'finder-b.pdf', { type: 'application/pdf' })]
      expect(pasteNow({ text: 'finder-a.png\rfinder-b.pdf', files })).toBe(false)
      await settle()
      expect(api.dropFiles.mock.calls).toEqual([['T-1', files]])
      expect(api.pasteImage).not.toHaveBeenCalled()
      expect(written()).toEqual([])
    })

    it('pastes nothing in their place when main refuses them', async () => {
      api.dropFiles.mockResolvedValueOnce({ ok: false, reason: PASTE_REFUSED.noPath })
      pasteNow({ text: 'finder-a.png', files: [new File(['x'], 'finder-a.png', { type: 'image/png' })] })
      await settle()
      expect(line()).toBe('That file has no path on this Mac')
      expect(written()).toEqual([])
    })

    it('with one file that is not on disk keeps to the rule for text', async () => {
      expect(pasteNow({ text: 'a cell', files: [new File(['x'], 'finder-a.png', { type: 'image/png' }), image(1)] })).toBe(true)
      expect(written()).toEqual([bracketed('a cell')])
      expect(api.dropFiles).not.toHaveBeenCalled()
      // Nothing to ask about without files.
      api.onDisk.mockClear()
      pasteNow({ text: 'plain' })
      expect(api.onDisk).not.toHaveBeenCalled()
    })

    it('with an image sends it also when it cannot be asked whether it is on disk', async () => {
      api.onDisk.mockImplementation(() => {
        throw new Error('An object could not be cloned.')
      })
      expect(pasteNow({ files: [image(7)] })).toBe(false)
      await settle()
      expect(api.pasteImage.mock.calls).toEqual([['T-1', new Uint8Array([7])]])
      expect(pasteNow({ text: 'a cell', files: [image(7)] })).toBe(true)
      expect(written()).toEqual([bracketed('a cell')])
    })

    it('with a file that is no image is left to xterm', async () => {
      pasteNow({ files: [new File(['x'], 'a.pdf', { type: 'application/pdf' })] })
      await settle()
      expect(api.pasteImage).not.toHaveBeenCalled()
      expect(line()).toBe('')
    })

    it('several times keeps the order while an image is being saved, and holds no typed key back', async () => {
      const first = deferred<PasteResult>()
      api.pasteImage.mockImplementationOnce(() => first.promise)
      pasteNow({ files: [image(1)] })
      await settle()
      expect(pasteNow({ text: 'then this' })).toBe(false)
      pasteNow({ files: [image(2)] })
      pasteNow({ text: 'and this' })
      act(() => xterm.instances[0]?.send('k'))
      await settle()
      expect(written()).toEqual(['k'])
      expect(api.pasteImage).toHaveBeenCalledTimes(1)

      const second = deferred<PasteResult>()
      api.pasteImage.mockImplementationOnce(() => second.promise)
      first.resolve({ ok: true })
      await settle()
      expect(written()).toEqual(['k', bracketed('then this')])
      expect(api.pasteImage.mock.calls[1]).toEqual(['T-1', new Uint8Array([2])])
      second.resolve({ ok: true })
      await settle()
      expect(written()).toEqual(['k', bracketed('then this'), bracketed('and this')])
      // Nothing is on its way any more: xterm has the next one again.
      expect(pasteNow({ text: 'last' })).toBe(true)
      expect(written().at(-1)).toBe(bracketed('last'))
    })

    it('goes to the terminal it was made in, also after going to another ticket', async () => {
      const first = deferred<PasteResult>()
      api.pasteImage.mockImplementationOnce(() => first.promise)
      pasteNow({ files: [image(1)] })
      pasteNow({ text: 'mine' })
      await act(async () => useUi.setState((s) => ({ tickets: { ...s.tickets, 'T-2': ticket2 }, running: ['T-1', 'T-2'], selectedId: 'T-2' })))
      first.resolve({ ok: true })
      await settle()
      expect(api.write.mock.calls).toEqual([['T-1', bracketed('mine')]])
    })

    it('one that fails does not hold up the ones behind it', async () => {
      api.pasteImage.mockRejectedValueOnce(new Error("Error invoking remote method 'terminal:pasteImage': Error: It broke"))
      pasteNow({ files: [image(1)] })
      pasteNow({ text: 'next' })
      await settle()
      expect(line()).toBe('It broke')
      expect(written()).toEqual([bracketed('next')])
    })

    it('leaves it to main to refuse, and reads no more than main needs for that', async () => {
      const large = image(1)
      const all = vi.spyOn(large, 'arrayBuffer')
      const part = vi.spyOn(large, 'slice')
      api.pasteImage.mockResolvedValue({ ok: false, reason: PASTE_REFUSED.tooLarge })
      pasteNow({ files: [large] })
      await settle()
      expect(line()).toBe('That image is over 20 MB')
      expect(part.mock.calls).toEqual([[0, MAX_IMAGE_BYTES + 1]])
      expect(all).not.toHaveBeenCalled()
      pasteNow({ files: Array.from({ length: 30 }, (_, i) => image(i)) })
      await settle()
      expect(api.pasteImage.mock.calls[1]).toHaveLength(1 + MAX_PASTED_IMAGES + 1)
    })

    it('while the trust question waits says so, and the text behind it does not answer the question', async () => {
      const first = deferred<PasteResult>()
      api.pasteImage.mockImplementationOnce(() => first.promise)
      pasteNow({ files: [image(1)] })
      pasteNow({ text: '1' })
      first.resolve({ ok: false, reason: PASTE_REFUSED.trustQuestion })
      await settle()
      expect(line()).toBe('Answer the trust question first')
      expect(written()).toEqual([])
      // It held back only what was already on its way.
      pasteNow({ text: 'later' })
      expect(written()).toEqual([bracketed('later')])
    })

    it('text behind the trust question stays out also when the next image fails for another reason', async () => {
      api.pasteImage.mockResolvedValueOnce({ ok: false, reason: PASTE_REFUSED.trustQuestion })
      api.pasteImage.mockResolvedValueOnce({ ok: false, reason: PASTE_REFUSED.tooLarge })
      api.pasteImage.mockRejectedValueOnce(new Error('It broke'))
      for (const n of [1, 2, 3]) pasteNow({ files: [image(n)] })
      pasteNow({ text: '1' })
      await settle()
      expect(api.pasteImage).toHaveBeenCalledTimes(3)
      expect(written()).toEqual([])
    })

    it('and goes in again behind an image that did', async () => {
      api.pasteImage.mockResolvedValueOnce({ ok: false, reason: PASTE_REFUSED.trustQuestion })
      for (const n of [1, 2]) pasteNow({ files: [image(n)] })
      pasteNow({ text: 'then this' })
      await settle()
      expect(written()).toEqual([bracketed('then this')])
    })

    it.each<[string, PasteResult, string[]]>([
      ['the image waited for it', { ok: false, reason: PASTE_REFUSED.notRunning }, ['T-1']],
      ['the image went in just before', { ok: true }, []]
    ])('says that text was lost when the session ended meanwhile: %s', async (_how, result, running) => {
      const first = deferred<PasteResult>()
      api.pasteImage.mockImplementationOnce(() => first.promise)
      pasteNow({ files: [image(1)] })
      pasteNow({ text: 'mine' })
      act(() => useUi.setState({ running }))
      first.resolve(result)
      await settle()
      expect(line()).toBe('The session ended before your text was pasted')
      expect(written()).toEqual([])
    })

    it('text for a session that has already ended is as lost as ever, without a claim about it', async () => {
      const first = deferred<PasteResult>()
      api.pasteImage.mockImplementationOnce(() => first.promise)
      act(() => useUi.setState({ running: [] }))
      pasteNow({ files: [image(1)] })
      expect(pasteNow({ text: 'mine' })).toBe(true)
      first.resolve({ ok: false, reason: PASTE_REFUSED.notRunning })
      await settle()
      expect(line()).toBe('Start the session first')
      expect(written()).toEqual([])
    })

    it('leaves Ctrl+V to Claude Code', async () => {
      expect(fireEvent.keyDown(xtermInput(), { key: 'v', code: 'KeyV', ctrlKey: true })).toBe(true)
      await settle()
      expect(api.pasteImage).not.toHaveBeenCalled()
    })
  })

  describe('Attach', () => {
    const button = (): HTMLButtonElement => screen.getByRole('button', { name: 'Attach' }) as HTMLButtonElement
    const picker = (): HTMLInputElement | null => document.querySelector<HTMLInputElement>('input[type="file"]')
    /** A press, and the Mac's window that comes of it. */
    const press = (): HTMLInputElement => {
      button().focus()
      fireEvent.click(button())
      return picker()!
    }
    const choose = (input: HTMLInputElement, files: File[]): void => {
      Object.defineProperty(input, 'files', { configurable: true, value: fileList(files) })
      fireEvent.change(input)
    }
    const file = (name: string): File => new File(['x'], name)

    it('says the other two ways, and opens a window for several files', () => {
      const opened = vi.spyOn(HTMLInputElement.prototype, 'click')
      expect(button().title).toMatch(/^Attach images or files\. You can also paste \((⌘V|Ctrl V)\) or drop them here\.$/)
      const input = press()
      expect(input.multiple).toBe(true)
      expect(input.hidden).toBe(true)
      expect(opened).toHaveBeenCalledOnce()
      opened.mockRestore()
    })

    it('sends the chosen files the way of a drop, and then the keyboard is in the terminal', async () => {
      const files = [file('a.txt'), file('b.png')]
      choose(press(), files)
      expect(document.activeElement).toBe(xtermInput())
      await settle()
      expect(api.dropFiles.mock.calls).toEqual([['T-1', files]])
      expect(written()).toEqual([])
      expect(picker()).toBeNull()
    })

    it('takes the same file twice in a row', async () => {
      const files = [file('a')]
      choose(press(), files)
      choose(press(), files)
      await settle()
      expect(api.dropFiles.mock.calls).toEqual([['T-1', files], ['T-1', files]])
    })

    it('says a refusal where a drop says it', async () => {
      api.dropFiles.mockResolvedValueOnce({ ok: false, reason: PASTE_REFUSED.tooManyFiles })
      choose(press(), [file('a')])
      await settle()
      expect(line()).toBe('Drop at most 50 files at a time')
    })

    it('changes nothing when the window is closed without a file', async () => {
      const input = press()
      fireEvent(input, new Event('cancel'))
      choose(press(), [])
      await settle()
      expect(api.dropFiles).not.toHaveBeenCalled()
      expect(document.activeElement).toBe(button())
      expect(picker()).toBeNull()
    })

    it('keeps its place among the pastes', async () => {
      const first = deferred<PasteResult>()
      api.pasteImage.mockImplementationOnce(() => first.promise)
      pasteNow({ files: [image(1)] })
      choose(press(), [file('a')])
      pasteNow({ text: 'about both' })
      await settle()
      expect(api.dropFiles).not.toHaveBeenCalled()
      first.resolve({ ok: true })
      await settle()
      expect(api.dropFiles).toHaveBeenCalledOnce()
      expect(written()).toEqual([bracketed('about both')])
    })

    it('gives the files to the ticket whose button was pressed, also with another one at hand by then', async () => {
      const input = press()
      const search = document.createElement('input')
      document.body.append(search)
      await act(async () => useUi.setState((s) => ({ tickets: { ...s.tickets, 'T-2': ticket2 }, running: ['T-1', 'T-2'], selectedId: 'T-2' })))
      search.focus()
      choose(input, [file('a')])
      await settle()
      expect(api.dropFiles.mock.calls.map(([id]) => id)).toEqual(['T-1'])
      expect(document.activeElement).toBe(search)
      search.remove()
    })

    it('is disabled without a session that can take files, and says why', async () => {
      await act(async () => useUi.setState({ running: [] }))
      expect(button().disabled).toBe(true)
      expect(button().title).toBe('Start the session first')
    })

    it('opens one window for a double click and for a held key', () => {
      const opened = vi.spyOn(HTMLInputElement.prototype, 'click')
      fireEvent.click(button(), { detail: 2 })
      expect(fireEvent.keyDown(button(), { key: 'Enter', repeat: true })).toBe(false)
      expect(opened).not.toHaveBeenCalled()
      opened.mockRestore()
    })
  })

  describe('a drop', () => {
    const file = (name: string): File => new File(['x'], name)
    /** A drag of files, or with `types` of something else. */
    const drag = (files: File[], types = ['Files']) => ({ files: fileList(files), types, dropEffect: 'move' })
    const terminal = (): HTMLElement => xtermInput()
    const shownHint = (): boolean => screen.queryByText(DROP_HERE) !== null

    it('on the terminal goes to the ticket on screen, and the page stays where it is', async () => {
      const files = [file('a.txt'), file('b')]
      const data = drag(files)
      expect(fireEvent.dragOver(terminal(), { dataTransfer: data })).toBe(false)
      expect(data.dropEffect).toBe('copy')
      expect(shownHint()).toBe(true)
      expect(fireEvent.drop(terminal(), { dataTransfer: data })).toBe(false)
      await settle()
      expect(api.dropFiles.mock.calls).toEqual([['T-1', files]])
      expect(shownHint()).toBe(false)
      expect(written()).toEqual([])
      expect(line()).toBe('')
    })

    it('gives the terminal the keyboard at once, so that the person can type on', () => {
      const search = document.createElement('input')
      document.body.append(search)
      search.focus()
      api.dropFiles.mockReturnValue(new Promise(() => undefined))
      fireEvent.drop(terminal(), { dataTransfer: drag([file('a')]) })
      expect(document.activeElement).toBe(xtermInput())
      search.focus()
      act(() => useUi.setState({ running: [] }))
      fireEvent.drop(terminal(), { dataTransfer: drag([file('a')]) })
      expect(document.activeElement).toBe(search)
      fireEvent.drop(document.body, { dataTransfer: drag([file('a')]) })
      expect(document.activeElement).toBe(search)
      search.remove()
    })

    it('keeps its place among the pastes', async () => {
      const first = deferred<PasteResult>()
      api.dropFiles.mockImplementationOnce(() => first.promise)
      fireEvent.drop(terminal(), { dataTransfer: drag([file('a')]) })
      expect(pasteNow({ text: 'about that file' })).toBe(false)
      await settle()
      expect(written()).toEqual([])
      first.resolve({ ok: true })
      await settle()
      expect(written()).toEqual([bracketed('about that file')])
    })

    it('anywhere else does nothing, and never opens the file', async () => {
      for (const place of [document.body, region(), screen.getByRole('button', { name: 'Hide terminal' })]) {
        const data = drag([file('a')])
        expect(fireEvent.dragOver(place, { dataTransfer: data })).toBe(false)
        expect(data.dropEffect).toBe('none')
        expect(shownHint()).toBe(false)
        expect(fireEvent.drop(place, { dataTransfer: data })).toBe(false)
      }
      await settle()
      expect(api.dropFiles).not.toHaveBeenCalled()
    })

    it('on the folded bar, or on a terminal behind the dashboard in Flip, does nothing', async () => {
      await act(async () => useUi.setState({ terminalCollapsed: true }))
      const bar = document.querySelector('.term-bar')
      if (!bar) throw new Error('no bar')
      for (const place of [bar, terminal()]) {
        fireEvent.dragOver(place, { dataTransfer: drag([file('a')]) })
        expect(shownHint()).toBe(false)
        expect(fireEvent.drop(place, { dataTransfer: drag([file('a')]) })).toBe(false)
      }
      await act(async () => useUi.setState({ terminalCollapsed: false, settings: settingsWith({ layout: 'flip' }), flipView: 'dashboard' }))
      expect(fireEvent.drop(terminal(), { dataTransfer: drag([file('a')]) })).toBe(false)
      await settle()
      expect(api.dropFiles).not.toHaveBeenCalled()
      expect(useUi.getState().terminalCollapsed).toBe(false)
    })

    it('in a narrow window counts only while the terminal is open', async () => {
      cleanup()
      mockMatchMedia(true)
      await act(async () => void render(<TerminalDrawer />))
      const bar = screen.getByRole('button', { name: /Claude Code/ })
      for (const place of [bar, terminal()]) expect(fireEvent.drop(place, { dataTransfer: drag([file('a')]) })).toBe(false)
      await settle()
      expect(api.dropFiles).not.toHaveBeenCalled()
      fireEvent.click(bar)
      fireEvent.drop(terminal(), { dataTransfer: drag([file('a')]) })
      await settle()
      expect(api.dropFiles).toHaveBeenCalledOnce()
    })

    it('leaves a dragged text selection alone', async () => {
      const data = drag([], ['text/plain', 'text/html'])
      expect(fireEvent.dragOver(terminal(), { dataTransfer: data })).toBe(true)
      expect(shownHint()).toBe(false)
      expect(data.dropEffect).toBe('move')
      expect(fireEvent.drop(terminal(), { dataTransfer: data })).toBe(true)
      await settle()
      expect(api.dropFiles).not.toHaveBeenCalled()
    })

    it('that goes elsewhere takes the highlight away: to another place, or out of the window', () => {
      const leave = (to: Element | null): void => {
        const e = createEvent.dragLeave(terminal())
        Object.defineProperty(e, 'relatedTarget', { value: to })
        fireEvent(terminal(), e)
      }
      fireEvent.dragOver(terminal(), { dataTransfer: drag([file('a')]) })
      // From one part of the terminal to another. Chromium tells the new place first.
      fireEvent.dragEnter(document.querySelector('.term-host') ?? document.body, { dataTransfer: drag([file('a')]) })
      leave(document.querySelector('.term-host'))
      expect(shownHint()).toBe(true)
      // The first event over a new place is a dragenter alone.
      fireEvent.dragEnter(document.body, { dataTransfer: drag([file('a')]) })
      leave(document.body)
      expect(shownHint()).toBe(false)
      fireEvent.dragOver(terminal(), { dataTransfer: drag([file('a')]) })
      expect(shownHint()).toBe(true)
      leave(null)
      expect(shownHint()).toBe(false)
    })

    it('that is cancelled takes the highlight away, also when no event says so', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      const pass = (ms: number): Promise<void> => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
      // Chromium repeats dragover while the pointer rests.
      for (let i = 0; i < 6; i++) {
        fireEvent.dragOver(terminal(), { dataTransfer: drag([file('a')]) })
        await pass(500)
        expect(shownHint()).toBe(true)
      }
      await pass(500)
      expect(shownHint()).toBe(false)
    })

    it('with no session promises nothing, and says why', async () => {
      act(() => useUi.setState({ running: [] }))
      api.dropFiles.mockResolvedValue({ ok: false, reason: PASTE_REFUSED.notRunning })
      fireEvent.dragOver(terminal(), { dataTransfer: drag([file('a')]) })
      expect(shownHint()).toBe(false)
      fireEvent.drop(terminal(), { dataTransfer: drag([file('a')]) })
      await settle()
      expect(line()).toBe('Start the session first')
      expect(written()).toEqual([])
    })

    it('of something that holds no file after all is main’s to refuse too', async () => {
      api.dropFiles.mockResolvedValue({ ok: false, reason: PASTE_REFUSED.noPath })
      fireEvent.drop(terminal(), { dataTransfer: drag([]) })
      await settle()
      expect(api.dropFiles.mock.calls).toEqual([['T-1', []]])
      expect(line()).toBe('That file has no path on this Mac')
    })

    it('with no ticket, or on the watcher, has nowhere to go', async () => {
      act(() => useUi.setState({ selectedId: null }))
      const body = document.querySelector('.drawer-body')
      if (!body) throw new Error('no body')
      expect(fireEvent.drop(body, { dataTransfer: drag([file('a')]) })).toBe(false)
      act(() => useUi.setState((s) => ({ selectedId: 'watcher', tickets: { ...s.tickets, watcher: { ...ticket, id: 'watcher' } } })))
      expect(fireEvent.drop(body, { dataTransfer: drag([file('a')]) })).toBe(false)
      await settle()
      expect(api.dropFiles).not.toHaveBeenCalled()
    })
  })

  describe('the message line', () => {
    const refuse = async (reason: string): Promise<void> => {
      api.pasteImage.mockResolvedValueOnce({ ok: false, reason })
      pasteNow({ files: [image(1)] })
      await act(async () => void (await vi.advanceTimersByTimeAsync(0)))
    }
    beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }))

    it('is there from the start, so that a screen reader hears it, politely; it goes after a few seconds', async () => {
      const region = document.querySelector('.term-note')
      expect(region?.getAttribute('aria-live')).toBe('polite')
      expect(line()).toBe('')
      await refuse('One')
      expect(document.querySelector('.term-note')).toBe(region)
      expect(line()).toBe('One')
      const said = region?.firstElementChild
      await act(async () => void (await vi.advanceTimersByTimeAsync(4000)))
      // The same again is a new message: it is announced again and has its own time.
      await refuse('One')
      expect(line()).toBe('One')
      expect(region?.firstElementChild).not.toBe(said)
      await act(async () => void (await vi.advanceTimersByTimeAsync(4000)))
      expect(line()).toBe('One')
      await act(async () => void (await vi.advanceTimersByTimeAsync(1000)))
      expect(line()).toBe('')
    })

    it('belongs to its ticket, and waits until that one is on screen', async () => {
      const answer = deferred<PasteResult>()
      api.pasteImage.mockImplementationOnce(() => answer.promise)
      pasteNow({ files: [image(1)] })
      await act(async () => useUi.setState((s) => ({ tickets: { ...s.tickets, 'T-2': ticket2 }, running: ['T-1', 'T-2'], selectedId: 'T-2' })))
      answer.resolve({ ok: false, reason: PASTE_REFUSED.notReady })
      await act(async () => void (await vi.advanceTimersByTimeAsync(20_000)))
      expect(line()).toBe('')
      await act(async () => useUi.setState({ selectedId: 'T-1' }))
      expect(line()).toBe("Claude Code isn't ready for a paste yet")
      await act(async () => void (await vi.advanceTimersByTimeAsync(5000)))
      expect(line()).toBe('')
    })
  })

  it('looks: theme colours only, and movement only when motion is allowed', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/terminal.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    const MOTION = /@media \(prefers-reduced-motion: no-preference\)\s*\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g
    const moving = (css.match(MOTION) ?? []).join()
    const rules = [...css.replace(MOTION, '').matchAll(/([^{}]*\.term-(?:drop|note)[^{}]*)\{([^{}]*)\}/g)].map((m) => m[2] ?? '')
    expect(rules.length).toBeGreaterThanOrEqual(2)
    expect(rules.join()).not.toMatch(/\b(transition|animation)\s*:/)
    expect(rules.join()).not.toMatch(/#[0-9a-f]{3,8}\b|\b(rgba?|hsla?|oklch)\(|(?<![\w-])(white|black)(?![\w-])/i)
    expect(rules.join()).toContain('var(--accent)')
    expect(moving).toMatch(/\.term-drop/)
  })
})

describe('TerminalDrawer for the watcher (R21)', () => {
  it('has no terminal and no Resume, even if an old hidden watcher ticket with a session is in the store', async () => {
    mockMatchMedia(false)
    const scrollback = vi.fn().mockResolvedValue({ text: '', seq: 0 })
    setApi({ terminal: { write: vi.fn(), resize: vi.fn(), scrollback, onData: () => () => undefined } } as unknown as TdApi)
    useUi.setState({
      tickets: { watcher: { id: 'watcher', source: 'manual', key: 'WATCHER', title: 'Watcher', sessionId: 'old', createdAt: 1, updatedAt: 1, done: false } },
      selectedId: 'watcher',
      running: []
    })
    await act(async () => void render(<TerminalDrawer />))
    expect(screen.getByText(/^The watcher has no terminal\. Its checks are listed above\.$/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull()
    expect(scrollback).not.toHaveBeenCalled()
    // The drawer shrinks so the run log has room; the saved height is left alone.
    expect(screen.getByRole('region', { name: 'Terminal' }).style.height).toBe('120px')
    expect(useUi.getState().drawerHeight).toBeGreaterThan(120)
  })
})

describe('TerminalDrawer palette (spec §5.6 "Terminals", §6b item 1)', () => {
  it('theme change updates options.theme on the existing Terminal instance (same object)', async () => {
    const os = mockMedia({ dark: false })
    useUi.setState({ tickets: { 'T-1': ticket, 'T-2': ticket2 }, running: ['T-1', 'T-2'], settings: settingsWith({ themeMode: 'system' }) })
    await act(async () => void render(<TerminalDrawer />))
    await act(async () => useUi.getState().select('T-2'))
    expect(xterm.instances).toHaveLength(2)
    const [first, second] = xterm.instances
    // Light themes get a light terminal, with the theme's full 16-colour palette (Task 2 review M6).
    const light = toXtermTheme(builtin('light'))
    expect(first?.options['theme']).toEqual(light)
    expect(second?.options['theme']).toEqual(light)
    const before = first?.options['theme']

    act(() => os.set({ dark: true }))
    // The same two terminals, never re-created: each gets a new theme object, which is what makes xterm repaint.
    expect(xterm.instances).toHaveLength(2)
    expect(xterm.instances[0]).toBe(first)
    expect(first?.disposed).toBe(false)
    expect(first?.options['theme']).toEqual(toXtermTheme(builtin('dark')))
    expect(second?.options['theme']).toEqual(toXtermTheme(builtin('dark')))
    expect(first?.options['theme']).not.toBe(before)
    // The frame around the terminal is painted from the same palette.
    expect(region().style.getPropertyValue('--terminal-bg')).toBe(toXtermTheme(builtin('dark')).background)
  })

  it('keepDark uses the dark palette under a light theme', async () => {
    mockMedia({ dark: false })
    // The paired dark theme is the one the app shows in dark mode (Task 2 review M7): here Thread, not Dark.
    useUi.setState({ settings: settingsWith({ themeMode: 'light', themeDark: 'thread' }, { terminalKeepDark: true }) })
    await act(async () => void render(<TerminalDrawer />))
    const term = xterm.instances[0]
    const thread = toXtermTheme(builtin('thread'))
    expect(term?.options['theme']).toEqual(thread)
    expect(term?.options['theme']).toEqual(toXtermTheme(builtin('light'), { keepDark: builtin('thread') }))
    expect(region().style.getPropertyValue('--terminal-bg')).toBe(thread.background)
    // The frame follows the terminal, not the page: Light's ink accent would vanish on a dark terminal.
    expect(region().style.getPropertyValue('--accent')).toBe(builtin('thread').colors.accent)

    // A paired id that does not exist falls back to Dark.
    act(() => useUi.getState().setSettings(settingsWith({ themeMode: 'light', themeDark: 'gone' }, { terminalKeepDark: true })))
    expect(term?.options['theme']).toEqual(toXtermTheme(builtin('dark')))

    // Turning the toggle off gives the light terminal back, on the same instance.
    act(() => useUi.getState().setSettings(settingsWith({ themeMode: 'light', themeDark: 'thread' }, { terminalKeepDark: false })))
    expect(xterm.instances).toHaveLength(1)
    expect(term?.options['theme']).toEqual(toXtermTheme(builtin('light')))
  })
})

describe('TerminalDrawer frame (spec §5.0 "Terminal")', () => {
  it('collapse keeps the xterm instance mounted and shows the latest activity', async () => {
    mockMedia()
    useUi.getState().setEvents('T-1', [prompt(1), toolStart(2, 'Read', { file_path: 'sdk/v5/events.ts' }), toolStart(3, 'Edit', { file_path: 'src/payments/webhook.ts' })])
    await act(async () => void render(<TerminalDrawer />))
    const term = xterm.instances[0]
    const pane = term?.el
    expect(pane?.isConnected).toBe(true)
    expect(screen.getByText('Claude Code')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Hide terminal' }))
    expect(useUi.getState().terminalCollapsed).toBe(true)
    expect(region().classList.contains('is-collapsed')).toBe(true)
    expect(region().style.height).toBe('40px')
    expect(screen.getByText('Working · Edit src/payments/webhook.ts')).toBeTruthy()
    // Still the one terminal, still in the document, and not focused while hidden.
    expect(xterm.instances).toHaveLength(1)
    expect(term?.disposed).toBe(false)
    expect(pane?.isConnected).toBe(true)
    expect(term?.focused).toBe(false)

    fireEvent.click(screen.getByRole('button', { name: 'Show terminal' }))
    expect(region().classList.contains('is-collapsed')).toBe(false)
    expect(xterm.instances).toHaveLength(1)
    expect(term?.el).toBe(pane)
    expect(pane?.isConnected).toBe(true)
    expect(term?.focused).toBe(true)
  })

  it('sweep visible only while working; absent under reduced motion', async () => {
    const media = mockMedia({ reduce: false })
    useUi.getState().setEvents('T-1', [prompt(1)])
    const { container } = await act(async () => render(<TerminalDrawer />))
    const sweep = (): Element | null => container.querySelector('.term-sweep')
    expect(sweep()).not.toBeNull()

    act(() => useUi.getState().appendEvent('T-1', turnStop(2)))
    expect(sweep()).toBeNull()

    // Helpers still running count as working.
    act(() => useUi.getState().appendEvent('T-1', { kind: 'turn-stop', at: 3, ...ev, backgroundTasks: [{ id: 'h1', type: 'subagent', status: 'running' }] }))
    expect(sweep()).not.toBeNull()

    // The collapsed bar sweeps too.
    act(() => useUi.getState().setTerminalCollapsed(true))
    expect(sweep()).not.toBeNull()

    act(() => media.set({ reduce: true }))
    expect(sweep()).toBeNull()
    act(() => useUi.getState().setTerminalCollapsed(false))
    expect(sweep()).toBeNull()

    // A session whose process is gone never sweeps, whatever its last event says.
    act(() => media.set({ reduce: false }))
    act(() => useUi.getState().appendEvent('T-1', prompt(4)))
    expect(sweep()).not.toBeNull()
    act(() => useUi.getState().setRunning([]))
    expect(sweep()).toBeNull()
  })

  it('does not show the start-up view for a session that was already running', async () => {
    mockMedia()
    await act(async () => void render(<TerminalDrawer />))
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
  })
})

describe('size (review I1)', () => {
  it("a terminal created while folded starts at the pty's spawn size", async () => {
    mockMedia()
    const pty = fakeTerminalApi()
    useUi.setState({ terminalCollapsed: true })
    await act(async () => void render(<TerminalDrawer />))
    const term = xterm.instances[0]
    // Not xterm's 80×24: Claude Code draws for the size main spawned the pty at, folded or not.
    expect(term?.options['cols']).toBe(PTY_INITIAL_SIZE.cols)
    expect(term?.options['rows']).toBe(PTY_INITIAL_SIZE.rows)
    expect(pty.api.resize).not.toHaveBeenCalled()

    // Unfolded, it fits the pane and tells the pty.
    fireEvent.click(screen.getByRole('button', { name: 'Show terminal' }))
    expect(pty.api.resize).toHaveBeenCalledWith('T-1', 100, 30)
  })
})

describe('focus on fold and unfold (review I2)', () => {
  it('user fold moves focus to Show terminal', async () => {
    mockMedia()
    await act(async () => void render(<TerminalDrawer />))
    const hide = screen.getByRole('button', { name: 'Hide terminal' })
    hide.focus()
    fireEvent.click(hide)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show terminal' }))

    // ⌘J from inside the terminal lands there too.
    fireEvent.click(screen.getByRole('button', { name: 'Show terminal' }))
    expect(document.activeElement).toBe(xtermInput())
    act(() => void fireEvent.keyDown(xtermInput(), { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(true)
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show terminal' }))
  })

  it('user unfold focuses the terminal', async () => {
    mockMedia()
    useUi.setState({ terminalCollapsed: true })
    await act(async () => void render(<TerminalDrawer />))
    const show = screen.getByRole('button', { name: 'Show terminal' })
    show.focus()
    fireEvent.click(show)
    expect(document.activeElement).toBe(xtermInput())
    expect(xterm.instances[0]?.focused).toBe(true)

    // And with ⌘J from elsewhere on the page.
    act(() => void fireEvent.keyDown(xtermInput(), { key: 'j', code: 'KeyJ', metaKey: true }))
    const other = document.createElement('button')
    document.body.appendChild(other)
    other.focus()
    act(() => void fireEvent.keyDown(other, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(document.activeElement).toBe(xtermInput())
    other.remove()
  })

  it('"Open the terminal" in the Agents tab puts the keyboard in it, for its own button goes (W6)', async () => {
    useUi.setState({ terminalCollapsed: true })
    await act(async () => void render(<><button type="button" onClick={openTerminal}>elsewhere</button><TerminalDrawer /></>))
    screen.getByRole('button', { name: 'elsewhere' }).focus()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'elsewhere' })))
    expect(xterm.instances[0]?.focused).toBe(true)
  })

  it('without a session to type in, the button that hides it has the keyboard', async () => {
    useUi.setState({ terminalCollapsed: true, running: [], tickets: { 'T-1': { ...ticket, sessionId: undefined } } })
    await act(async () => void render(<TerminalDrawer />))
    fireEvent.click(within(region()).getByRole('button', { name: 'Show terminal' }))
    expect(document.activeElement).toBe(within(region()).getByRole('button', { name: 'Hide terminal' }))
  })

  it('auto-fold on the Why tab leaves focus where it was', async () => {
    mockMedia()
    await act(async () => void render(<TerminalDrawer />))
    const tab = document.createElement('button')
    document.body.appendChild(tab)
    act(() => useUi.getState().setTab('agents'))
    tab.focus()
    act(() => useUi.getState().setTab('why'))
    expect(region().classList.contains('is-collapsed')).toBe(true)
    expect(document.activeElement).toBe(tab)
    // Leaving Why unfolds it, still without taking focus into the live session.
    act(() => useUi.getState().setTab('agents'))
    expect(region().classList.contains('is-collapsed')).toBe(false)
    expect(document.activeElement).toBe(tab)
    expect(xterm.instances[0]?.focused).toBe(false)
    tab.remove()
  })
})

describe('who has the keyboard', () => {
  const two = { tickets: { 'T-1': ticket, 'T-2': ticket2 }, running: ['T-1', 'T-2'] }

  it.each(['input', 'textarea', 'select'])('a session that comes up leaves it in the %s the person is using', async (tag) => {
    mockMedia()
    useUi.setState({ tickets: { 'T-1': notStarted }, running: ['T-1'] })
    await act(async () => void render(<TerminalDrawer />))
    const field = document.createElement(tag)
    document.body.appendChild(field)
    field.focus()
    await act(async () => useUi.getState().upsertTicket(ticket))
    expect(xterm.instances).toHaveLength(1)
    expect(document.activeElement).toBe(field)
    field.remove()
  })

  it('a session that comes up leaves it on a button: the next Enter is meant for that', async () => {
    mockMedia()
    useUi.setState({ tickets: { 'T-1': notStarted }, running: ['T-1'] })
    await act(async () => void render(<TerminalDrawer />))
    const button = document.createElement('button')
    document.body.appendChild(button)
    button.focus()
    await act(async () => useUi.getState().upsertTicket(ticket))
    expect(document.activeElement).toBe(button)
    button.remove()
  })

  it("going from one ticket's terminal to another takes it along", async () => {
    mockMedia()
    useUi.setState(two)
    await act(async () => void render(<TerminalDrawer />))
    expect(document.activeElement).toBe(xterm.instances[0]?.input)
    await act(async () => useUi.getState().select('T-2'))
    expect(document.activeElement).toBe(xterm.instances[1]?.input)
    await act(async () => useUi.getState().select('T-1'))
    expect(document.activeElement).toBe(xterm.instances[0]?.input)
  })

  describe('with the list of tickets beside it', () => {
    /** Enter, where the focus is: a button is pressed, and a terminal gets it typed. */
    async function pressEnter(): Promise<void> {
      const at = document.activeElement as HTMLElement
      await act(async () => (at instanceof HTMLButtonElement ? at.click() : xterm.instances.find((t) => t.input === at)?.send('\r')))
    }
    async function openBoth(): Promise<ReturnType<typeof fakeTerminalApi>> {
      mockMedia()
      const pty = fakeTerminalApi()
      const waits = (t: Ticket): Ticket => withThreads(t, [asks('Jane Doe', 'any news?')])
      useUi.setState({ jira: { configured: true }, tickets: { 'T-1': waits(ticket), 'T-2': waits(ticket2), 'T-3': { ...ticket, id: 'T-3', key: 'T-3', sessionId: 's3' } }, running: ['T-1', 'T-2', 'T-3'], selectedId: 'T-3' })
      await act(async () =>
        void render(
          <>
            <TicketList onNew={() => undefined} />
            <TerminalDrawer />
          </>
        )
      )
      return pty
    }

    it('choosing from the count of those that wait leaves it there: the next Enter goes on to the next ticket, not into a session', async () => {
      const pty = await openBoth()
      const count = screen.getByRole('button', { name: /^2 more in tickets you have started/ })
      count.focus()
      const chosen: Array<string | null> = []
      for (let n = 0; n < 3; n++) {
        await pressEnter()
        chosen.push(useUi.getState().selectedId)
        expect(document.activeElement).toBe(count)
      }
      expect(new Set(chosen.slice(0, 2))).toEqual(new Set(['T-1', 'T-2']))
      expect(chosen[2]).toBe(chosen[0])
      expect(pty.api.write).not.toHaveBeenCalled()
      // The process of the chosen one comes back meanwhile: that does not take it either.
      await act(async () => useUi.getState().setRunning(['T-3']))
      await act(async () => useUi.getState().setRunning(['T-1', 'T-2', 'T-3']))
      expect(document.activeElement).toBe(count)
    })

    describe('when nothing is left to count', () => {
      const answer = (t: Ticket): Ticket => ({ ...t, linked: undefined })
      const onCount = (): HTMLElement => screen.getByRole('button', { name: /^2 more in tickets you have started/ })
      const onRow = (id: string): boolean => document.activeElement === document.querySelector(`[data-row-id="${id}"] button`)

      it('it goes to the row of the chosen ticket, and Enter there types nothing either', async () => {
        const pty = await openBoth()
        onCount().focus()
        await pressEnter()
        const chosen = useUi.getState().selectedId!
        await act(async () => {
          useUi.getState().upsertTicket(answer(ticket))
          useUi.getState().upsertTicket(answer(ticket2))
        })
        expect(document.querySelector('.group-elsewhere')).toBeNull()
        expect(onRow(chosen)).toBe(true)
        await pressEnter()
        expect([useUi.getState().selectedId, onRow(chosen)]).toEqual([chosen, true])
        expect(pty.api.write).not.toHaveBeenCalled()
      })

      it('also when a filter takes them away, and the chosen one stays', async () => {
        await openBoth()
        onCount().focus()
        await act(async () => useUi.getState().upsertTicket({ ...ticket, id: 'T-3', key: 'T-3', sessionId: 's3', source: 'jira' }))
        await act(async () => useUi.getState().setSourceFilter('jira'))
        expect(document.querySelector('.group-elsewhere')).toBeNull()
        expect(onRow('T-3')).toBe(true)
      })

      it.each([['another one is chosen', 'T-3'], ['none is', null]])('without such a row it goes to the filter that is on, over the list: %s', async (_name, id) => {
        await openBoth()
        await act(async () => useUi.getState().select(id))
        onCount().focus()
        await act(async () => useUi.getState().setSourceFilter('jira'))
        expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Jira' }))
      })

      it('not when it is somewhere else', async () => {
        await openBoth()
        const other = screen.getByRole('button', { name: 'New ticket' })
        other.focus()
        await act(async () => useUi.getState().setSourceFilter('jira'))
        expect(document.activeElement).toBe(other)
      })
    })

    it('choosing a row takes it into the session, as before', async () => {
      await openBoth()
      const row = document.querySelector<HTMLElement>('[data-row-id="T-2"] button')!
      row.focus()
      await pressEnter()
      expect(document.activeElement?.closest('.xterm')).not.toBeNull()
    })
  })
})

describe('start-up view from the moment Start is pressed (review I3)', () => {
  /** The drawer with the ticket's Start dialog open over it, as from the dashboard header. */
  async function renderStart(): Promise<ReturnType<typeof fakeTerminalApi>> {
    mockMedia()
    const pty = fakeTerminalApi()
    useUi.setState({ tickets: { 'T-1': notStarted }, running: [] })
    await act(async () =>
      void render(
        <>
          <TerminalDrawer />
          <StartDialog ticket={notStarted} onClose={() => undefined} />
        </>
      )
    )
    return pty
  }

  it('StartingView appears after start and disappears on first data', async () => {
    const pty = await renderStart()
    expect(screen.getByText('Start this ticket to open Claude Code here.')).toBeTruthy()
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Start' })))
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
    await act(async () => {
      useUi.getState().setRunning(['T-1'])
      pty.start.resolve(ticket)
    })
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
    act(() => pty.emit('T-1', 'Welcome to Claude Code', 1))
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
    expect(xterm.instances).toHaveLength(1)
  })

  it('start-up view shows immediately on Start and counts up through setup', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    // On a whole second: the counter ticks with the wall clock's seconds, like every other running duration.
    vi.setSystemTime(new Date('2026-12-21T10:00:00.000Z'))
    const pty = await renderStart()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Start' })))
    // The worktree and the setup command are still running in main: no session, no process yet.
    expect(pty.api.scrollback).not.toHaveBeenCalled()
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
    expect(screen.queryByText('Start this ticket to open Claude Code here.')).toBeNull()
    expect(timerText()).toBe('0s')
    act(() => void vi.advanceTimersByTime(3_000))
    expect(timerText()).toBe('3s')
    act(() => void vi.advanceTimersByTime(60_000))
    expect(timerText()).toBe('63s')
  })

  it('it clears on first data', async () => {
    const pty = await renderStart()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Start' })))
    // Main attaches the pty and Claude Code writes before the start call has returned the ticket.
    act(() => useUi.getState().setRunning(['T-1']))
    act(() => pty.emit('T-1', 'Welcome', 1))
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
    expect(useUi.getState().startingSince['T-1']).toBeUndefined()
    // The process is up, so the drawer does not say "Start this ticket" while the ticket catches up.
    expect(screen.queryByText('Start this ticket to open Claude Code here.')).toBeNull()
    await act(async () => pty.start.resolve(ticket))
    expect(xterm.instances).toHaveLength(1)
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
  })

  it('it clears on a start error', async () => {
    const pty = await renderStart()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Start' })))
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
    await act(async () => pty.start.reject(new Error('Setup command failed')))
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
    expect(useUi.getState().startingSince['T-1']).toBeUndefined()
    // The reason takes the place of the start-up view.
    expect(screen.queryByText('Start this ticket to open Claude Code here.')).toBeNull()
    expect(within(region()).getByRole('alert').textContent).toBe("Couldn't start Claude CodeSetup command failed")
  })

  it('Resume behaves the same', async () => {
    mockMedia()
    const pty = fakeTerminalApi('old output')
    useUi.setState({ running: [] })
    await act(async () => void render(<TerminalDrawer />))
    expect(screen.getByText('Session not running')).toBeTruthy()

    // From the drawer's own Resume: shown at once, over the old output, in place of the overlay.
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Resume' })))
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
    expect(screen.queryByText('Session not running')).toBeNull()
    await act(async () => {
      useUi.getState().setRunning(['T-1'])
      pty.resume.resolve(ticket)
    })
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
    act(() => pty.emit('T-1', 'resumed', 5))
    expect(screen.queryByText('Starting Claude Code')).toBeNull()
  })

  it('Resume from the header records the start, and a failed resume clears it', async () => {
    mockMedia()
    const pty = fakeTerminalApi('old output')
    useUi.setState({ running: [] })
    render(<TicketActions ticket={ticket} className="dash-actions" />)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Resume' })))
    expect(useUi.getState().startingSince['T-1']).toBeTypeOf('number')
    await act(async () => pty.resume.reject(new Error('No such session')))
    expect(useUi.getState().startingSince['T-1']).toBeUndefined()
    // Said in the ticket's terminal area, not here: Flip hides the header while the terminal shows.
    expect(useUi.getState().startProblem['T-1']).toEqual({ message: 'No such session' })
    expect(screen.queryByRole('alert')).toBeNull()
  })
})

describe('⌘J (ruling P3)', () => {
  const press = (target: Element, init: KeyboardEventInit): void => {
    fireEvent.keyDown(target, { key: 'j', code: 'KeyJ', ...init })
  }

  it('works on a non-Latin keyboard: it goes by the key, not the letter it types (Task 7 m7)', async () => {
    mockMedia()
    await act(async () => void render(<TerminalDrawer />))
    // A Russian layout: the J key types "о".
    act(() => press(document.body, { key: 'о', metaKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(true)
  })

  it('follows the printed letter on Dvorak, so ⌘H (Hide) is left alone', async () => {
    mockMedia()
    await act(async () => void render(<TerminalDrawer />))
    // Dvorak: the J position types "h"; the key labelled J sits on QWERTY's C.
    act(() => press(document.body, { key: 'h', code: 'KeyJ', metaKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(false)
    act(() => press(document.body, { key: 'j', code: 'KeyC', metaKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(true)
  })

  it('⌘J or Ctrl+J outside the terminal toggles the collapsed bar', async () => {
    mockMedia()
    await act(async () => void render(<TerminalDrawer />))
    act(() => press(document.body, { metaKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(true)
    act(() => press(document.body, { ctrlKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it('leaves Ctrl+J inside the terminal to Claude Code (newline), but ⌘J still works there', async () => {
    mockMedia()
    await act(async () => void render(<TerminalDrawer />))
    const input = document.querySelector('.xterm textarea')
    if (!input) throw new Error('no xterm input')
    act(() => press(input, { ctrlKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(false)
    act(() => press(input, { metaKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(true)
  })

  it('switches faces instead of folding in the Flip layout (Task 11), and does nothing while a dialog is open', async () => {
    mockMedia()
    useUi.setState({ settings: settingsWith({ layout: 'flip' }) })
    await act(async () => void render(<TerminalDrawer />))
    act(() => press(document.body, { metaKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(false)
    expect(useUi.getState().flipView).toBe('terminal')

    act(() => useUi.getState().setSettings(settingsWith({ layout: 'dashboard-first' })))
    const dialog = document.createElement('div')
    dialog.setAttribute('aria-modal', 'true')
    document.body.appendChild(dialog)
    act(() => press(document.body, { metaKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(false)
    dialog.remove()
  })
})

describe('the words for a state', () => {
  const works: TdEvent[] = [prompt(1), toolStart(2, 'Agent', { description: 'look around', subagent_type: 'Explore' }), { kind: 'tool-end', at: 3, ...ev, toolUseId: 'u2', tool: 'Agent', launchedAgentId: 'h1' }, toolStart(4, 'Grep', { pattern: 'x' }, 'h1')]

  it("are those of the chip in the ticket's header, open and folded", async () => {
    useUi.setState({ events: { 'T-1': works }, status: { 'T-1': 'helpers-running' } })
    await act(async () => void render(<TerminalDrawer />))
    expect(region().querySelector('.term-live')?.textContent).toBe('Working · 1 helper')
    act(() => useUi.setState({ status: { 'T-1': 'your-turn' }, events: { 'T-1': [prompt(1)] } }))
    expect(region().querySelector('.term-live')?.textContent).toBe('Your turn')
    act(() => useUi.setState({ events: { 'T-1': works }, status: { 'T-1': 'helpers-running' }, terminalCollapsed: true }))
    expect(region().querySelector('.term-activity')?.textContent).toMatch(/^Working · 1 helper · /)
    act(() => useUi.setState({ events: {}, status: { 'T-1': 'needs-you' } }))
    expect(region().querySelector('.term-activity')?.textContent).toBe('Needs you')
  })

  describe.each<[string, Partial<Ticket>]>([
    ['that was never started', { sessionId: undefined }],
    ['whose session has ended', {}]
  ])('of a done ticket %s', (_which, over) => {
    // Before main has said what runs, too.
    it.each([[[]], [null]])('are "Done", open, folded and with what was done last (running: %j)', async (running) => {
      useUi.setState({ tickets: { 'T-1': { ...ticket, ...over, done: true } }, running })
      // That of one without a session is folded until it is opened.
      useUi.getState().setTerminalCollapsed(false)
      await act(async () => void render(<TerminalDrawer />))
      expect(region().querySelector('.term-live')?.textContent).toBe('Done')
      act(() => useUi.getState().setTerminalCollapsed(true))
      expect(region().querySelector('.term-activity')?.textContent).toBe('Done')
      act(() => useUi.setState({ events: { 'T-1': [prompt(1), toolStart(2, 'Grep', { pattern: 'x' })] } }))
      expect(region().querySelector('.term-activity')?.textContent).toMatch(/^Done · /)
    })
  })

  it('of a done ticket are "Done" in the bar of a narrow window', async () => {
    mockMatchMedia(true)
    useUi.setState({ tickets: { 'T-1': { ...ticket, done: true } }, running: [] })
    await act(async () => void render(<TerminalDrawer />))
    expect([...screen.getByRole('button', { name: /Claude Code/ }).querySelectorAll('.muted')].map((x) => x.textContent)).toEqual(['T-1', 'Done'])
  })

  it('of a done ticket whose session still runs are those of the session', async () => {
    useUi.setState({ tickets: { 'T-1': { ...ticket, done: true } }, events: { 'T-1': works }, status: { 'T-1': 'helpers-running' } })
    await act(async () => void render(<TerminalDrawer />))
    expect(region().querySelector('.term-live')?.textContent).toBe('Working · 1 helper')
    act(() => useUi.setState({ terminalCollapsed: true }))
    expect(region().querySelector('.term-activity')?.textContent).toMatch(/^Working · 1 helper · /)
  })
})

describe('latestActivityLine', () => {
  it('is the status word and the newest tool call, from describeActivity', () => {
    expect(latestActivityLine([prompt(1), toolStart(2, 'Read', { file_path: 'a.ts' }), toolStart(3, 'Edit', { file_path: 'src/payments/webhook.ts' })])).toBe(
      'Working · Edit src/payments/webhook.ts'
    )
  })

  it('counts helpers, skips plumbing calls, and is null before any tool call', () => {
    expect(latestActivityLine([prompt(1)])).toBeNull()
    expect(latestActivityLine([prompt(1), toolStart(2, 'Bash', { command: 'npm test' }, 'h1'), toolStart(3, 'ToolSearch', { query: 'x' })])).toBe('Working · Bash npm test')
  })

  it('takes the status it is given, and keeps to one line', () => {
    const events = [prompt(1), toolStart(2, 'Bash', { command: 'git status\n  && npm test' }), turnStop(3)]
    expect(latestActivityLine(events)).toBe('Your turn · Bash git status && npm test')
    expect(latestActivityLine(events, 'ended')).toBe('Ended · Bash git status && npm test')
  })
})

describe('StartingView', () => {
  it('counts whole seconds since the start, in a mono counter', () => {
    render(<StartingView since={Date.now() - 3_400} />)
    expect(screen.getByText('Starting Claude Code')).toBeTruthy()
    expect(screen.getByRole('timer').textContent).toBe('3s')
  })
})
