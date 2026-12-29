// A part of a ticket in a window of its own: it shows what the tab shows, follows the ticket, and calls only what it may.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdEvent } from '@shared/events'
import type { ChangeResult, OwnPage, OwnPageOut, TdApi } from '@shared/ipc'
import { MAX_KEPT_CHARS } from '@shared/sideChat'
import type { Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { resetSide, useSide } from '../../src/renderer/src/dashboard/why/sideStore'
import { pageFor } from '../../src/renderer/src/popout/pageFor'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { flushEvents, selectColumns, selectFlipFace, useUi } from '../../src/renderer/src/store'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => ({ FitAddon: (await import('./fakeXterm')).FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const initial = useUi.getState()
const ID = 'SHOP-214'
/** What the page may call, by the lists of gate.ts and what windowIpc.ts takes from any window. */
const FRAME = ['popouts.self', 'popouts.openPage', 'popouts.setOnTop', 'popouts.covered', 'popouts.rested']
const MAY_CHAT = [...FRAME, 'tickets.list', 'events.read', 'summary.read', 'side.read', 'side.ask', 'side.stop', 'side.renew', 'side.clear', 'side.take', 'side.keep', 'settings.read', 'themes.list', 'terminal.running', 'system.claudeInfo', 'popouts.bringBack']
/** `board.read` comes with src/main/board/. */
const MAY_BOARD = [...FRAME, 'tickets.list', 'events.read', 'summary.read', 'board.read', 'board.step', 'board.picture', 'board.copyPicture', 'diff.list', 'diff.file', 'testing.saw', 'testing.look', 'testing.read', 'settings.read', 'themes.list', 'terminal.running', 'system.openFile']
const MAY = [...FRAME, 'tickets.list', 'events.read', 'summary.read', 'graph.change', 'graph.impact', 'settings.read', 'themes.list', 'terminal.running', 'system.openFile']

let called: string[]
/** The same with what each was given. */
let calls: unknown[][]
let tellEvent: (id: string, e: TdEvent) => void
let tellTicket: (t: Ticket) => void
const NO_GRAPH: Partial<Extract<ChangeResult, { kind: 'ok' }>> = { graph: { kind: 'none' } }

/** `over`: another answer of main about the change. */
async function open(over?: (r: ChangeResult) => ChangeResult, page: OwnPage = 'graph', side?: string): Promise<void> {
  called = []
  calls = []
  const base = createPreviewApi({ inboxDelayMs: 0, popout: ID, page, speed: 50, ...(side !== undefined && { side }) })
  const { graph } = base
  const api = { ...base, graph: { ...graph, change: async (id: string) => (over ?? ((r) => r))(await graph.change(id)) } }
  // Each call of the page is written down, but not what it only listens to.
  const watched = Object.fromEntries(
    Object.entries(api).map(([area, methods]) => [
      area,
      Object.fromEntries(
        Object.entries(methods as Record<string, unknown>).map(([name, fn]) => [
          name,
          typeof fn !== 'function'
            ? fn
            : (...a: unknown[]) => {
                if (area === 'events' && name === 'onEvent') tellEvent = a[0] as typeof tellEvent
                if (area === 'tickets' && name === 'onChanged') tellTicket = a[0] as typeof tellTicket
                if (!name.startsWith('on')) {
                  called.push(`${area}.${name}`)
                  calls.push([`${area}.${name}`, ...a])
                }
                return (fn as (...a: unknown[]) => unknown)(...a)
              }
        ])
      )
    ])
  )
  setApi(watched as unknown as TdApi)
  const ui = await pageFor(<App />)
  await act(async () => void render(ui))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 50)))
}
const main = (): HTMLElement => screen.getByRole('main')
const buttons = (): HTMLButtonElement[] => [...main().querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
const times = (name: string): number => called.filter((c) => c === name).length

beforeEach(() => {
  localStorage.clear()
  useUi.setState(initial, true)
  resetSide()
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
})

describe('the graph in a window of its own', () => {
  it('has the ticket, the story, the way to every function, and no part of the app', async () => {
    await open()
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toContain(ID)
    // The board has a window of its own.
    expect(within(within(main()).getByRole('radiogroup', { name: 'What the graph shows' })).getAllByRole('radio').map((r) => r.textContent)).toEqual(['Story'])
    expect(screen.queryByRole('tablist')).toBeNull()
    expect(document.querySelector('.term-pane, .ticket-row, .xterm')).toBeNull()
    expect(main().querySelector('.change')).toBeTruthy()
  })

  it('calls nothing but what it may, whichever of its buttons is pressed', async () => {
    for (const over of [undefined, (r: ChangeResult): ChangeResult => (r.kind === 'ok' ? { ...r, ...NO_GRAPH } : r)]) {
      await open(over)
      for (const shows of ['Story', 'Every function']) {
        act(() => void fireEvent.click(within(main()).getByRole(shows === 'Story' ? 'radio' : 'button', { name: new RegExp(`^${shows}`) })))
        await act(async () => undefined)
        const names = buttons().map((b) => b.getAttribute('aria-label') ?? b.textContent)
        expect(names.length).toBeGreaterThan(3)
        // One after the other, as many are gone after the press on the one before.
        for (let i = 0; i < names.length; i++) {
          const b = buttons()[i]
          if (b && !/^(Story|Every function)/.test(b.textContent ?? '')) await act(async () => void fireEvent.click(b))
        }
      }
      expect([...new Set(called)].filter((c) => !MAY.includes(c))).toEqual([])
      cleanup()
      useUi.setState(initial, true)
    }
  })

  it('what is switched here is of this window alone', async () => {
    await open()
    await act(async () => void fireEvent.click(within(main()).getByRole('button', { name: 'Every function', pressed: false })))
    expect(within(main()).getByRole('button', { name: 'Every function', pressed: true })).toBeTruthy()
    expect(within(main()).getByRole('radiogroup', { name: 'Graph view' })).toBeTruthy()
    expect([useUi.getState().settings?.appearance.graphPage, times('settings.patch')]).toEqual(['board', 0])
    await act(async () => void fireEvent.click(within(main()).getByRole('button', { name: 'Every function', pressed: true })))
    expect(main().querySelector('.change')).toBeTruthy()
  })

  it('follows the ticket: it asks again after a turn of Claude', async () => {
    await open()
    const before = times('graph.change')
    await act(async () => {
      tellEvent(ID, { kind: 'turn-stop', at: Date.now(), sessionId: 's', backgroundTasks: [] })
      tellEvent('ANOTHER', { kind: 'turn-stop', at: Date.now(), sessionId: 's', backgroundTasks: [] })
      flushEvents()
    })
    expect(times('graph.change')).toBe(before + 1)
    act(() => tellTicket({ ...useUi.getState().tickets[ID]!, title: 'Another title', updatedAt: Date.now() + 5 }))
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toContain('Another title')
  })
})

describe('the chat about a change in a window of its own', () => {
  const wait = (ms: number): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, ms))))
  const chat = (side?: string): Promise<void> => open(undefined, 'side', side)
  const button = (name: string | RegExp): HTMLButtonElement => within(main()).getByRole<HTMLButtonElement>('button', { name })
  const click = (name: string | RegExp): Promise<void> => act(async () => void fireEvent.click(button(name)))
  const field = (): HTMLElement => within(main()).getByRole('textbox', { name: 'Your question' })
  const of = (name: string): unknown[][] => calls.filter(([c]) => c === name).map((c) => c.slice(1))

  it('is the same chat, with the keyboard in its field; the app has it closed, and here it is open', async () => {
    localStorage.setItem('td.whyChat', 'closed')
    resetSide()
    await chat('behind')
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toContain(ID)
    expect(within(main()).getByRole('region', { name: 'What was said' }).textContent).toContain('Walk me through it')
    expect(document.activeElement).toBe(field())
    expect(document.querySelector('.term-pane, .ticket-row, .xterm, [aria-label="Close the chat"], [aria-label="Open the chat in its own window"]')).toBeNull()
    expect(times('side.ask')).toBe(0)
  })

  it.each([undefined, 'behind', 'dear', 'waits', 'fails', 'refuses', 'no-folder', 'no-claude', 'old-claude', 'unreadable', 'no-conversation'])('calls nothing but what it may, whichever of its buttons is pressed (%s)', async (side) => {
    await chat(side)
    for (let round = 0; round < 3; round++) {
      const names = buttons().map((b) => b.getAttribute('aria-label') ?? b.textContent)
      expect(names.length).toBeGreaterThan(3)
      for (let i = 0; i < names.length; i++) {
        const b = buttons()[i]
        if (b) await act(async () => void fireEvent.click(b))
      }
      await wait(60)
    }
    expect([...new Set(called)].filter((c) => !MAY_CHAT.includes(c))).toEqual([])
  })

  it('hands nothing to the main session: it leads to the app, with the turn that has the words', async () => {
    await chat('behind')
    await click('Hand this to the main session in the app')
    expect([of('popouts.openPage'), times('side.handOver')]).toEqual([[['why', 'demo-2']], 0])
    // The second click of a double click leads there once.
    await act(async () => void fireEvent.click(button('Hand this to the main session in the app'), { detail: 2 }))
    expect(times('popouts.openPage')).toBe(1)
  })

  it('the second click of a double click that brought the window to the front presses nothing here', async () => {
    await chat('behind')
    for (const b of buttons()) await act(async () => void fireEvent.click(b, { detail: 2 }))
    expect([times('side.ask'), times('popouts.bringBack'), times('popouts.setOnTop'), times('side.renew')]).toEqual([0, 0, 0, 0])
  })

  it('starts and resumes nothing: where that is needed it leads to the app', async () => {
    await chat('no-folder')
    await act(async () => void fireEvent.click(document.querySelector('.talk-cannot button')!))
    expect(document.querySelector('.talk-cannot button')?.textContent).toBe('Open the page in the app')
    expect(of('popouts.openPage')).toEqual([['why']])
  })

  it('says of a text that is too long for main to keep that it goes with this window', async () => {
    await chat()
    const say = async (n: number): Promise<string | undefined> => {
      await act(async () => void fireEvent.change(field(), { target: { value: 'x'.repeat(n) } }))
      return within(main()).getByRole('alert').textContent ?? undefined
    }
    expect(await say(MAX_KEPT_CHARS)).toBe('20,000 characters. 4,000 are the most.')
    expect(await say(MAX_KEPT_CHARS + 1)).toBe('20,001 characters. 4,000 are the most. So much is lost when this window closes.')
  })

  it('goes back by its button, and main has what was half written at every moment', async () => {
    await chat()
    await act(async () => void fireEvent.change(field(), { target: { value: 'Half a thou' } }))
    expect(of('side.keep').at(-1)).toEqual([{ taken: 0, draft: { text: 'Half a thou' }, questions: [] }])
    await click('Bring it back into the app')
    expect(times('popouts.bringBack')).toBe(1)
  })
})

describe('the board in a window of its own', () => {
  it('is there alone, calls nothing but what it may, whichever of its buttons is pressed, and saves nothing', async () => {
    await open(undefined, 'board')
    expect(within(main()).getByRole('heading', { level: 1 }).textContent).toContain(ID)
    expect(within(main()).getByRole('article', { name: 'The board of this change' })).toBeTruthy()
    expect(within(main()).queryByRole('radiogroup', { name: 'What the graph shows' })).toBeNull()
    // In each of its views, also what is pressed in the picture, where the words are no buttons.
    const all = (): HTMLElement[] => within(main()).getAllByRole('button')
    let pressed = 0
    for (const view of [/^What changed/, /^How it connects/, /^All cases/]) {
      await act(async () => void fireEvent.click(screen.getByRole('radio', { name: view })))
      const n = all().length
      pressed += n
      for (let i = 0; i < n; i++) {
        const b = all()[i]
        if (b) await act(async () => void fireEvent.click(b))
        const close = screen.queryByRole('button', { name: 'Close' })
        if (close) await act(async () => void fireEvent.click(close))
      }
    }
    expect(pressed).toBeGreaterThan(20)
    expect([...new Set(called)].filter((c) => !MAY_BOARD.includes(c))).toEqual([])
    expect(times('board.read')).toBe(1)
  })
})

describe('in the app, led there by the chat\'s window to hand its words over', () => {
  const OTHER = 'SHOP-198'
  const wait = (ms: number): Promise<void> => act(async () => void (await new Promise((r) => setTimeout(r, ms))))
  async function start(): Promise<{ lead(part?: 'why' | 'graph' | 'board'): Promise<void>; card(): HTMLElement | null; put(): Promise<void>; handOver: ReturnType<typeof vi.fn> }> {
    const base = createPreviewApi({ inboxDelayMs: 0, side: 'behind' })
    let select: Parameters<TdApi['system']['onSelectTicket']>[0] = () => undefined
    const handOver = vi.fn(base.side.handOver)
    setApi({ ...base, side: { ...base.side, handOver }, system: { ...base.system, onSelectTicket: (cb) => ((select = cb), () => undefined) } })
    await act(async () => void render(<App />))
    await screen.findAllByText(ID)
    await act(async () => useUi.getState().select(ID))
    act(() => useUi.getState().setTab('why'))
    await act(async () => void fireEvent.click(await screen.findByRole('button', { name: 'Open the chat in its own window' })))
    return {
      lead: (part = 'why') => act(async () => select(ID, part === 'why' ? { part, turn: 'demo-2' } : { part })),
      card: () => document.querySelector<HTMLElement>('.talk-out .for-main-card'),
      put: () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Put them there' }))),
      handOver
    }
  }

  it.each(['why', 'graph'] as const)('with tickets side by side the page opens over the columns, at the tab %s', async (part) => {
    const { lead, card } = await start()
    act(() => useUi.getState().setRoom(4))
    act(() => useUi.getState().openBeside(OTHER))
    expect(selectColumns(useUi.getState())).toHaveLength(2)
    await lead(part)
    expect([selectColumns(useUi.getState()), useUi.getState().tab, useUi.getState().selectedId]).toEqual([[], part, ID])
    if (part === 'graph') return
    expect([card()?.hidden, card()?.closest('[inert]')]).toEqual([false, null])
    expect(document.activeElement?.className).toContain('talk-out')
    // The columns are still there behind it.
    act(() => useUi.getState().setPageOpen(false))
    expect(selectColumns(useUi.getState())).toHaveLength(2)
  })

  it.each([['graph', 'board', 'story'], ['graph', 'functions', 'functions'], ['board', 'story', 'board']] as const)('for the %s it shows that, also when the tab had the %s', async (part, was, is) => {
    const { lead } = await start()
    act(() => useUi.setState({ settings: { ...useUi.getState().settings!, appearance: { ...useUi.getState().settings!.appearance, graphPage: was } } }))
    await lead(part)
    expect([useUi.getState().tab, useUi.getState().settings?.appearance.graphPage]).toEqual(['graph', is])
  })

  it('where the page and the terminal share one place it turns to the page', async () => {
    const { lead } = await start()
    act(() => useUi.setState({ settings: { ...useUi.getState().settings!, appearance: { ...useUi.getState().settings!.appearance, layout: 'flip' } } }))
    act(() => useUi.getState().setFlipView('terminal'))
    expect(selectFlipFace(useUi.getState())).toBe('terminal')
    await lead()
    expect(selectFlipFace(useUi.getState())).toBe('dashboard')
    // In a narrow window the open terminal lies over the page.
    act(() => useUi.getState().setPhoneTerminalOpen(true))
    await lead()
    expect(useUi.getState().phoneTerminalOpen).toBe(false)
  })

  it.each(['Not now', 'Put them there'])('a second press there opens the card again after "%s"', async (name) => {
    const { lead, card } = await start()
    await lead()
    await wait(550)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name })))
    expect(card()?.hidden).toBe(true)
    await lead()
    expect(card()?.hidden).toBe(false)
  })

  it('each lead begins the half second anew, also while the card still stands', async () => {
    const { lead, put, handOver } = await start()
    await lead()
    await wait(550)
    await lead()
    await put()
    expect(handOver).not.toHaveBeenCalled()
    await wait(550)
    await put()
    expect(handOver).toHaveBeenCalledTimes(1)
  })

  it('it takes the keyboard once for each press there, and not when its page is drawn anew', async () => {
    const { lead, card } = await start()
    await lead()
    const place = document.activeElement
    expect(place?.className).toContain('talk-out')
    for (const name of [/Testing/, /Why/]) {
      const tab = screen.getAllByRole('tab').find((x) => name.test(x.textContent ?? ''))!
      act(() => tab.focus())
      await act(async () => void fireEvent.click(tab))
      expect(document.activeElement).toBe(tab)
    }
    // The words still stand there.
    expect(card()?.hidden).toBe(false)
    await lead()
    expect(document.activeElement?.className).toContain('talk-out')
  })
})

describe('in the app', () => {
  it('the chat goes out by the button in its head and comes back; the words for the main session are handed over here, by a press here', async () => {
    const base = createPreviewApi({ inboxDelayMs: 0, side: 'behind' })
    let lead: Parameters<TdApi['system']['onSelectTicket']>[0] = () => undefined
    const handOver = vi.fn(base.side.handOver)
    setApi({ ...base, side: { ...base.side, handOver }, system: { ...base.system, onSelectTicket: (cb) => ((lead = cb), () => undefined) } })
    await act(async () => void render(<App />))
    await screen.findAllByText(ID)
    await act(async () => useUi.getState().select(ID))
    act(() => useUi.getState().setTab('why'))
    const out: OwnPageOut[] = [{ ticketId: ID, page: 'side' }]
    await act(async () => void fireEvent.click(await screen.findByRole('button', { name: 'Open the chat in its own window' })))
    expect(await base.popouts.ownPages()).toEqual(out)
    expect([screen.queryByRole('textbox', { name: 'Your question' }), useSide.getState().out]).toEqual([null, [ID]])
    // The user has gone elsewhere, and presses in the chat's window.
    act(() => useUi.getState().setTab('testing'))
    await act(async () => lead(ID, { part: 'why', turn: 'demo-2' }))
    const place = screen.getByRole('complementary', { name: 'Ask about this change' })
    expect([within(place).getByText(/Raise the time limit/).tagName, document.activeElement]).toEqual(['BLOCKQUOTE', place])
    // It came by itself, under a pointer that was on its way elsewhere.
    const put = within(place).getByRole('button', { name: 'Put them there' })
    await act(async () => void fireEvent.click(put))
    expect(handOver).not.toHaveBeenCalled()
    await act(async () => void (await new Promise((r) => setTimeout(r, 550))))
    await act(async () => void fireEvent.click(put))
    expect(handOver.mock.calls).toEqual([[ID, 'demo-2']])
    expect(place.textContent).toMatch(/The words stand in the main session's prompt|Handed over/)
    await act(async () => void fireEvent.click(within(place).getByRole('button', { name: 'Bring it back' })))
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Your question' }))
  })

  it('the tab Graph has the button for it, and a press asks main for that ticket', async () => {
    const base = createPreviewApi({ inboxDelayMs: 0 })
    const openOwnPage = vi.fn<TdApi['popouts']['openOwnPage']>(async () => ({ ok: true }))
    setApi({ ...base, popouts: { ...base.popouts, openOwnPage } })
    await act(async () => void render(<App />))
    await screen.findAllByText(ID)
    await act(async () => useUi.getState().select(ID))
    act(() => useUi.getState().setTab('graph'))
    // What is on screen: the board first.
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Open the board in its own window' })))
    await act(async () => void fireEvent.click(screen.getByRole('radio', { name: /^Story/ })))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Open the graph in its own window' })))
    expect(openOwnPage.mock.calls).toEqual([[ID, 'board', undefined], [ID, 'graph', undefined]])
    act(() => useUi.getState().setTab('testing'))
    expect(screen.queryByRole('button', { name: /^Open the (board|graph) in its own window/ })).toBeNull()
  })
})
