/// <reference types="node" />
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi } from '@shared/ipc'
import { PTY_INITIAL_SIZE } from '@shared/ptySize'
import { defaultAppearance, defaultSettings, type Appearance, type Settings } from '@shared/settings'
import { toXtermTheme, type Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import type { Ticket } from '@shared/ticket'
import { setApi } from '../../src/renderer/src/api'
import App from '../../src/renderer/src/App'
import { TOUR_VERSION } from '../../src/renderer/src/onboarding/tourSteps'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'
import { fakeSettings } from './settingsFake'

// xterm needs a real canvas: a stub that records every instance, what was written to it and where it was opened.
const xterm = vi.hoisted(() => {
  /**
   * jsdom has no layout, so the pane's box is what the layout CSS would give it, set per preset by the tests. A folded
   * drawer (its body is display: none) or another ticket's hidden pane has no box; Flip's hidden face keeps its box,
   * as `visibility: hidden` does.
   */
  const sizes: Record<string, { w: number; h: number }> = {
    'dashboard-first': { w: 1000, h: 300 },
    'side-by-side': { w: 480, h: 704 },
    flip: { w: 1104, h: 704 }
  }
  const measure = (el: HTMLElement): { w: number; h: number } => {
    if (el.style.display === 'none' || el.closest('.drawer.is-collapsed') !== null) return { w: 0, h: 0 }
    const layout = /\blayout-([\w-]+)/.exec(el.closest('.layout')?.className ?? '')?.[1]
    return (layout !== undefined && sizes[layout]) || { w: 0, h: 0 }
  }
  class FakeTerminal {
    cols: number
    rows: number
    options: Record<string, unknown>
    el: HTMLElement | null = null
    input: HTMLTextAreaElement | null = null
    written: string[] = []
    disposed = false
    focused = false
    /** What the user has selected in the terminal, as xterm keeps it on the instance. */
    selection = ''
    constructor(options: Record<string, unknown> = {}) {
      this.options = { ...options }
      // xterm's own default size when none is given.
      this.cols = typeof options['cols'] === 'number' ? options['cols'] : 80
      this.rows = typeof options['rows'] === 'number' ? options['rows'] : 24
      xterm.instances.push(this)
    }
    attachCustomWheelEventHandler(): void {}
    buffer = { active: { type: 'normal' } }
    hasSelection(): boolean {
      return false
    }
    loadAddon(addon: { activate?(t: FakeTerminal): void }): void {
      addon.activate?.(this)
    }
    open(el: HTMLElement): void {
      this.el = el
      const root = document.createElement('div')
      root.className = 'xterm'
      this.input = document.createElement('textarea')
      root.appendChild(this.input)
      el.appendChild(root)
      Object.defineProperty(el, 'clientWidth', { get: () => measure(el).w })
      Object.defineProperty(el, 'clientHeight', { get: () => measure(el).h })
    }
    write(data: string): void {
      this.written.push(data)
    }
    onData(): void {}
    onKey(): void {}
    getSelection(): string {
      return this.selection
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
  /** Fits the terminal to its pane's box: 8 × 16 px cells. A pane with no box is left as it is. */
  class FakeFit {
    term: FakeTerminal | null = null
    activate(t: FakeTerminal): void {
      this.term = t
    }
    fit(): void {
      if (!this.term?.el) return
      const { w, h } = measure(this.term.el)
      if (w === 0 || h === 0) return
      this.term.cols = Math.floor(w / 8)
      this.term.rows = Math.floor(h / 16)
    }
  }
  return { FakeTerminal, FakeFit, instances: [] as FakeTerminal[], sizes }
})
vi.mock('@xterm/xterm', () => ({ Terminal: xterm.FakeTerminal }))
vi.mock('@xterm/addon-fit', () => ({ FitAddon: xterm.FakeFit }))
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))
// No ELK or React Flow in jsdom: the dashboard's canvas is a plain box.
vi.mock('../../src/renderer/src/diagram/DiagramCanvas', () => ({ DiagramCanvas: () => <div className="canvas-stub" /> }))

/** Every ResizeObserver the app makes, so a test can say "the panel is now this wide". */
const observers = vi.hoisted(() => ({ all: [] as Array<{ cb: () => void; targets: Element[] }> }))
class FakeResizeObserver {
  entry: { cb: () => void; targets: Element[] }
  constructor(cb: () => void) {
    this.entry = { cb, targets: [] }
    observers.all.push(this.entry)
  }
  observe(el: Element): void {
    this.entry.targets.push(el)
  }
  unobserve(): void {}
  disconnect(): void {
    this.entry.targets = []
  }
}
const resizeAll = (): void => {
  for (const o of observers.all) if (o.targets.length > 0) o.cb()
}

const ticket: Ticket = { id: 'T-1', source: 'manual', key: 'T-1', title: 'Fix the login loop', sessionId: 's-1', createdAt: 1, updatedAt: 1, done: false }

// The tour counts as seen: it is tests/renderer/tour.test.tsx's, and would otherwise start over every layout here.
const settingsWith = (layout: Appearance['layout']): Settings => ({ ...defaultSettings, appearance: { ...defaultAppearance, layout }, onboarding: { tourSeen: TOUR_VERSION } })

function deferred<T>() {
  let resolve: (v: T) => void = () => undefined
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

/** The preview API with a terminal whose live output the test pushes, like main does, and one running ticket. */
function fakeApi(layout: Appearance['layout'], scrollback: Promise<{ text: string; seq: number }> = Promise.resolve({ text: '', seq: 0 })) {
  const preview = createPreviewApi({ inboxDelayMs: 60_000 })
  const listeners = new Set<(id: string, data: string, seq: number) => void>()
  const runningListeners = new Set<(ids: string[]) => void>()
  const main = fakeSettings(settingsWith(layout))
  const terminal = {
    write: vi.fn(),
    resize: vi.fn(),
    scrollback: vi.fn(() => scrollback),
    onData: (cb: (id: string, data: string, seq: number) => void) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    onBegun: () => () => undefined,
    running: async () => ['T-1'],
    prefillPending: async () => false,
    onRunningChanged: (cb: (ids: string[]) => void) => {
      runningListeners.add(cb)
      return () => runningListeners.delete(cb)
    }
  }
  const settings = { ...preview.settings, read: main.read, patch: main.patch }
  const tickets = { ...preview.tickets, list: async () => [ticket] }
  const events = { ...preview.events, read: async () => [] }
  setApi({ ...preview, terminal, settings, tickets, events } as unknown as TdApi)
  return {
    terminal,
    settings,
    listeners,
    emit(data: string, seq: number): void {
      for (const l of listeners) l('T-1', data, seq)
    },
    /** Main's running list changed (a process ended, or Resume spawned a new one). */
    running(ids: string[]): void {
      for (const l of runningListeners) l(ids)
    }
  }
}

function mockPhone(phone: boolean): void {
  window.matchMedia = ((query: string) => ({
    matches: phone && query.includes('max-width: 899px'),
    media: query,
    addEventListener: () => undefined,
    removeEventListener: () => undefined
  })) as unknown as typeof window.matchMedia
}

async function renderApp(layout: Appearance['layout'], scrollback?: Promise<{ text: string; seq: number }>): Promise<ReturnType<typeof fakeApi>> {
  const api = fakeApi(layout, scrollback)
  await act(async () => void render(<App />))
  await act(async () => useUi.getState().select('T-1'))
  return api
}

const root = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('.layout')
  if (!el) throw new Error('no layout')
  return el
}
const workspace = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('.workspace')
  if (!el) throw new Error('no workspace')
  return el
}
const slot = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('.term-slot')
  if (!el) throw new Error('no terminal slot')
  return el
}
const drawer = (): HTMLElement => screen.getByRole('region', { name: 'Terminal' })
const layoutSwitch = (): HTMLElement => screen.getByRole('radiogroup', { name: 'Layout' })
const pickLayout = async (name: 'Dashboard first' | 'Side by side' | 'Flip'): Promise<void> => {
  await act(async () => void fireEvent.click(within(layoutSwitch()).getByRole('radio', { name })))
}
const flipSwitch = (): HTMLElement | null => screen.queryByRole('radiogroup', { name: 'Show' })

beforeEach(() => {
  xterm.instances.length = 0
  observers.all.length = 0
  localStorage.clear()
  vi.stubGlobal('ResizeObserver', FakeResizeObserver)
  useUi.setState(useUi.getInitialState(), true)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'matchMedia')
})

describe('layout presets (spec §5.2, §6b item 7)', () => {
  it('each layout renders', async () => {
    // Dashboard first: the dashboard, then the terminal inset under it at the saved height, resized by its top edge.
    await renderApp('dashboard-first')
    expect(root().classList.contains('layout-dashboard-first')).toBe(true)
    expect(within(layoutSwitch()).getByRole('radio', { name: 'Dashboard first' }).getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('main').parentElement).toBe(workspace())
    expect(slot().parentElement).toBe(workspace())
    expect(drawer().parentElement).toBe(slot())
    expect(drawer().style.height).toMatch(/^\d+px$/)
    expect(screen.getByRole('separator', { name: 'Resize terminal' })).toBeTruthy()
    expect(screen.queryByRole('separator', { name: 'Resize terminal column' })).toBeNull()
    expect(flipSwitch()).toBeNull()
    cleanup()

    // Side by side: ticket list | Claude Code | dashboard, with a column divider and no height of its own.
    await renderApp('side-by-side')
    expect(root().classList.contains('layout-side-by-side')).toBe(true)
    expect(within(layoutSwitch()).getByRole('radio', { name: 'Side by side' }).getAttribute('aria-checked')).toBe('true')
    expect(drawer().style.height).toBe('')
    expect(slot().style.width).toMatch(/^\d+px$/)
    const divider = screen.getByRole('separator', { name: 'Resize terminal column' })
    expect(divider.getAttribute('aria-orientation')).toBe('vertical')
    expect(screen.queryByRole('separator', { name: 'Resize terminal' })).toBeNull()
    expect(flipSwitch()).toBeNull()
    cleanup()

    // Flip: one main area, the dashboard or Claude Code, picked by a segmented control.
    await renderApp('flip')
    expect(root().classList.contains('layout-flip')).toBe(true)
    expect(root().classList.contains('flip-dashboard')).toBe(true)
    const show = flipSwitch()
    if (!show) throw new Error('no Flip switch')
    expect(within(show).getByRole('radio', { name: 'Dashboard' }).getAttribute('aria-checked')).toBe('true')
    expect(drawer().style.height).toBe('')
    expect(screen.queryByRole('separator', { name: /terminal/ })).toBeNull()
    await act(async () => void fireEvent.click(within(show).getByRole('radio', { name: 'Claude Code' })))
    expect(root().classList.contains('flip-terminal')).toBe(true)
    expect(root().classList.contains('flip-dashboard')).toBe(false)
    expect(within(show).getByRole('radio', { name: 'Claude Code' }).getAttribute('aria-checked')).toBe('true')
    // Both faces stay in the document; CSS shows one.
    expect(screen.getByRole('main')).toBeTruthy()
    expect(drawer().isConnected).toBe(true)
  })

  it('switching layouts keeps the same xterm instance and selection', async () => {
    const api = await renderApp('dashboard-first')
    act(() => useUi.getState().setTab('graph'))
    expect(xterm.instances).toHaveLength(1)
    const term = xterm.instances[0]
    if (!term) throw new Error('no terminal')
    term.selection = 'npm test -- webhook'
    const pane = term.el
    const section = drawer()
    const host = slot()
    const main = screen.getByRole('main')
    const panel = workspace()
    const removed: Node[] = []
    const watch = new MutationObserver((records) => records.forEach((r) => removed.push(...r.removedNodes)))
    watch.observe(panel, { childList: true, subtree: true })

    for (const name of ['Side by side', 'Flip', 'Dashboard first', 'Flip', 'Side by side'] as const) {
      await pickLayout(name)
      // One terminal, never re-created or moved: the same pane, drawer, slot and panel.
      expect(xterm.instances).toHaveLength(1)
      expect(term.disposed).toBe(false)
      expect(term.el).toBe(pane)
      expect(pane?.isConnected).toBe(true)
      expect(drawer()).toBe(section)
      expect(slot()).toBe(host)
      expect(host.parentElement).toBe(panel)
      expect(screen.getByRole('main')).toBe(main)
      expect(main.parentElement).toBe(panel)
      expect(term.getSelection()).toBe('npm test -- webhook')
      // The same ticket and tab stay selected.
      expect(useUi.getState().selectedId).toBe('T-1')
      expect(useUi.getState().tab).toBe('graph')
      expect(document.querySelector('.ticket-row.is-selected')?.textContent).toContain('Fix the login loop')
    }
    removed.push(...watch.takeRecords().flatMap((r) => [...r.removedNodes]))
    watch.disconnect()
    for (const node of [pane, section, host, main]) expect(removed.some((n) => n === node || (node !== null && n.contains(node)))).toBe(false)
    // Each pick was saved, like the other preset switchers.
    expect(api.settings.patch.mock.calls.map(([p]) => p)).toEqual(
      (['side-by-side', 'flip', 'dashboard-first', 'flip', 'side-by-side'] as const).map((layout) => ({ appearance: { layout } }))
    )
    expect(api.terminal.scrollback).toHaveBeenCalledTimes(1)
  })

  it('switching layout while data streams: no lost or duplicated chunks', async () => {
    const snapshot = deferred<{ text: string; seq: number }>()
    const api = await renderApp('dashboard-first', snapshot.promise)
    const chunk = (seq: number): string => `<${seq}>`
    const sent: number[] = []
    const emit = (seq: number): void => {
      sent.push(seq)
      act(() => api.emit(chunk(seq), seq))
    }
    // Live output arrives before the scrollback snapshot, which already holds 1-3.
    emit(2)
    emit(3)
    emit(4)
    await act(async () => snapshot.resolve({ text: '<1><2><3>', seq: 3 }))
    emit(5)
    await pickLayout('Side by side')
    emit(6)
    await pickLayout('Flip')
    // The dashboard face: the terminal is out of sight but keeps taking output.
    expect(root().classList.contains('flip-dashboard')).toBe(true)
    emit(7)
    emit(8)
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(root().classList.contains('flip-terminal')).toBe(true)
    emit(9)
    await pickLayout('Dashboard first')
    emit(10)
    await pickLayout('Side by side')
    emit(11)

    expect(sent).toEqual([2, 3, 4, 5, 6, 7, 8, 9, 10, 11])
    expect(xterm.instances).toHaveLength(1)
    const expected = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(chunk).join('')
    expect(xterm.instances[0]?.written.join('')).toBe(expected)
    // One subscription to live output and one snapshot, whatever the layout did.
    expect(api.listeners.size).toBe(1)
    expect(api.terminal.scrollback).toHaveBeenCalledTimes(1)
  })

  it('phone width always stacked', async () => {
    for (const layout of ['dashboard-first', 'side-by-side', 'flip'] as const) {
      mockPhone(true)
      useUi.setState(useUi.getInitialState(), true)
      await renderApp(layout)
      expect(root().classList.contains('is-phone')).toBe(true)
      expect([...root().classList].filter((c) => c.startsWith('layout-') || c.startsWith('flip-'))).toEqual([])
      // The v1 stack: the strip, the dashboard, then the terminal's own bar; no switchers, no divider.
      expect(screen.queryByRole('radiogroup', { name: 'Layout' })).toBeNull()
      expect(flipSwitch()).toBeNull()
      expect(screen.queryByRole('separator')).toBeNull()
      expect(screen.getByRole('button', { name: /Claude Code/ }).getAttribute('aria-expanded')).toBe('false')
      expect(slot().style.width).toBe('')
      expect(screen.getByRole('main').parentElement).toBe(workspace())
      // ⌘J belongs to the phone's own bar there: nothing flips or folds.
      act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
      expect(useUi.getState().terminalCollapsed).toBe(false)
      expect(useUi.getState().flipView).toBe('dashboard')
      cleanup()
    }

    // jsdom applies no media queries, so this pins the CSS: every layout grid sits in a desktop-only block, and the phone block knows none of them.
    const css = readFileSync(resolve(process.cwd(), 'src/renderer/src/styles/shell.css'), 'utf8')
    const desktopBlocks = desktopOnly(css)
    expect(desktopBlocks.join('\n')).toMatch(/\.layout-dashboard-first \.workspace\s*{[^}]*display: grid/)
    expect(desktopBlocks.join('\n')).toMatch(/\.layout-side-by-side \.workspace\s*{[^}]*display: grid/)
    expect(desktopBlocks.join('\n')).toMatch(/\.layout-flip \.workspace\s*{[^}]*display: grid/)
    const outside = desktopBlocks.reduce((rest, block) => rest.replace(block, ''), css)
    expect(outside).not.toMatch(/\.layout-|\.flip-|\.term-folded/)
  })

  it('side-by-side divider clamps and persists', async () => {
    await renderApp('side-by-side')
    // The panel holding both columns is 1000 px wide: the terminal column may be 320 to 700 px.
    let panelWidth = 1000
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const width = this.classList.contains('workspace') ? panelWidth : 0
      return { x: 0, y: 0, left: 0, top: 0, right: width, bottom: 600, width, height: 600, toJSON: () => ({}) } as DOMRect
    })
    act(resizeAll)
    const divider = screen.getByRole('separator', { name: 'Resize terminal column' })
    expect(divider.getAttribute('aria-valuemin')).toBe('320')
    expect(divider.getAttribute('aria-valuemax')).toBe('700')

    // Dragged past either end, it stops at the end. Pressed a little beside the line it does not jump there.
    const from = Number.parseInt(slot().style.width)
    fireEvent.pointerDown(divider, { pointerId: 1, buttons: 1, clientX: from + 5 })
    act(() => void fireEvent.pointerMove(divider, { pointerId: 1, buttons: 1, clientX: from + 5 }))
    expect(slot().style.width).toBe(`${from}px`)
    act(() => void fireEvent.pointerMove(divider, { pointerId: 1, buttons: 1, clientX: 950 }))
    expect(slot().style.width).toBe('700px')
    expect(divider.getAttribute('aria-valuenow')).toBe('700')
    expect(localStorage.getItem('td.sideWidth')).toBe('700')
    act(() => void fireEvent.pointerMove(divider, { pointerId: 1, buttons: 1, clientX: 100 }))
    expect(slot().style.width).toBe('320px')
    expect(localStorage.getItem('td.sideWidth')).toBe('320')

    // The keyboard moves it 16 px at a time, within the same bounds.
    act(() => void fireEvent.keyDown(divider, { key: 'ArrowRight' }))
    expect(slot().style.width).toBe('336px')
    act(() => void fireEvent.keyDown(divider, { key: 'ArrowLeft' }))
    act(() => void fireEvent.keyDown(divider, { key: 'ArrowLeft' }))
    expect(slot().style.width).toBe('320px')
    act(() => void fireEvent.pointerMove(divider, { pointerId: 1, buttons: 1, clientX: 645 }))
    expect(localStorage.getItem('td.sideWidth')).toBe('640')

    // A narrower window shows it narrower, without forgetting the width the user chose.
    panelWidth = 800
    act(resizeAll)
    expect(slot().style.width).toBe('560px')
    expect(localStorage.getItem('td.sideWidth')).toBe('640')

    // Dashboard first ignores it; the drawer keeps its own height.
    await pickLayout('Dashboard first')
    expect(slot().style.width).toBe('')
    expect(drawer().style.height).toMatch(/^\d+px$/)

    // The next start reads it back.
    vi.resetModules()
    const fresh = await import('../../src/renderer/src/store')
    expect(fresh.useUi.getState().sideWidth).toBe(640)
  })
})

describe('Flip: ⌘/Ctrl+J and the faces (ruling P3)', () => {
  it('⌘J switches between Claude Code and the dashboard, and never folds the terminal', async () => {
    await renderApp('flip')
    const term = xterm.instances[0]
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(useUi.getState().flipView).toBe('terminal')
    expect(useUi.getState().terminalCollapsed).toBe(false)
    // Shown by the user: focus goes into the terminal.
    expect(term?.focused).toBe(true)
    // Ctrl+J inside the terminal is Claude Code's newline; ⌘J still switches.
    const input = document.querySelector('.xterm textarea')
    if (!input) throw new Error('no xterm input')
    act(() => void fireEvent.keyDown(input, { key: 'j', code: 'KeyJ', ctrlKey: true }))
    expect(useUi.getState().flipView).toBe('terminal')
    act(() => void fireEvent.keyDown(input, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(useUi.getState().flipView).toBe('dashboard')
    expect(useUi.getState().terminalCollapsed).toBe(false)
    // Hidden by the user: the terminal lets go of focus, which lands on the switch, not the page.
    expect(term?.focused).toBe(false)
    expect(document.activeElement).toBe(within(flipSwitch() as HTMLElement).getByRole('radio', { name: 'Dashboard' }))
    // Outside the terminal Ctrl+J works too.
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', ctrlKey: true }))
    expect(useUi.getState().flipView).toBe('terminal')
  })

  it("the terminal frame's hide and the Agents tab's Open the terminal switch faces", async () => {
    await renderApp('flip')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Open the terminal' })))
    expect(useUi.getState().flipView).toBe('terminal')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Hide terminal' })))
    expect(useUi.getState().flipView).toBe('dashboard')
    expect(useUi.getState().terminalCollapsed).toBe(false)
  })

  it("the hidden face is inert, so nothing in it (React Flow's own visible nodes included) takes a click or focus", async () => {
    await renderApp('flip')
    // The dashboard face: the terminal's slot is inert, the dashboard is not.
    expect(slot().hasAttribute('inert')).toBe(true)
    expect(screen.getByRole('main').hasAttribute('inert')).toBe(false)
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(slot().hasAttribute('inert')).toBe(false)
    expect(screen.getByRole('main').hasAttribute('inert')).toBe(true)
    // The switch itself is never inert, and the other layouts have no inert face at all.
    expect(flipSwitch()?.closest('[inert]')).toBeNull()
    await pickLayout('Side by side')
    expect(document.querySelector('[inert]')).toBeNull()
    await pickLayout('Dashboard first')
    expect(document.querySelector('[inert]')).toBeNull()
  })

  it('going to Settings or Worktrees shows them, not the terminal, without the switch', async () => {
    await renderApp('flip')
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(root().classList.contains('flip-terminal')).toBe(true)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Settings' })))
    expect(useUi.getState().view).toBe('settings')
    expect(root().classList.contains('flip-dashboard')).toBe(true)
    // Only the tickets view has two faces; a click on the switch there would leave Settings.
    expect(flipSwitch()).toBeNull()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Worktrees' })))
    expect(useUi.getState().view).toBe('worktrees')
    expect(flipSwitch()).toBeNull()
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(useUi.getState().view).toBe('worktrees')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Tickets' })))
    expect(flipSwitch()).not.toBeNull()
    expect(root().classList.contains('flip-dashboard')).toBe(true)
  })

  it('the Watcher button shows the watcher, whose checks are on the dashboard face', async () => {
    await renderApp('flip')
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(root().classList.contains('flip-terminal')).toBe(true)
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Watcher' })))
    expect(root().classList.contains('flip-dashboard')).toBe(true)
    expect(screen.getByRole('heading', { name: 'Recent checks' }).closest('[inert]')).toBeNull()
  })

  it('in Flip, ⌘J in Settings does nothing and keeps unsaved edits', async () => {
    await renderApp('flip')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Settings' })))
    const handles = (await screen.findByLabelText('Editor command')) as HTMLInputElement
    fireEvent.change(handles, { target: { value: '@sam, @lee' } })
    // ⌘J from the page and from the field being edited, and Ctrl+J outside the terminal.
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    act(() => void fireEvent.keyDown(handles, { key: 'j', code: 'KeyJ', metaKey: true }))
    act(() => void fireEvent.keyDown(handles, { key: 'j', code: 'KeyJ', ctrlKey: true }))
    expect(useUi.getState().view).toBe('settings')
    expect(useUi.getState().flipView).toBe('dashboard')
    expect(root().classList.contains('flip-dashboard')).toBe(true)
    // Still the same Settings page, with the edit not yet saved.
    expect(screen.getByLabelText('Editor command')).toBe(handles)
    expect(handles.value).toBe('@sam, @lee')
  })
})

describe('Side by side: folding (⌘J)', () => {
  it('folds the terminal to its bar under the dashboard, and the column comes back on opening', async () => {
    await renderApp('side-by-side')
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(useUi.getState().terminalCollapsed).toBe(true)
    expect(root().classList.contains('term-folded')).toBe(true)
    expect(drawer().classList.contains('is-collapsed')).toBe(true)
    expect(drawer().style.height).toBe('40px')
    expect(screen.queryByRole('separator', { name: 'Resize terminal column' })).toBeNull()
    expect(slot().style.width).toBe('')
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(root().classList.contains('term-folded')).toBe(false)
    expect(drawer().style.height).toBe('')
    expect(screen.getByRole('separator', { name: 'Resize terminal column' })).toBeTruthy()
  })
})

function builtin(id: string): Theme {
  const t = BUILTIN_THEMES.find((x) => x.id === id)
  if (!t) throw new Error(`no builtin ${id}`)
  return t
}

describe('switching theme while data streams (Review Focus 1, theme half)', () => {
  it('switching theme or layout while data streams: same instance, no lost or duplicated chunks', async () => {
    const snapshot = deferred<{ text: string; seq: number }>()
    const api = await renderApp('dashboard-first', snapshot.promise)
    const term = xterm.instances[0]
    if (!term) throw new Error('no terminal')
    const chunk = (seq: number): string => `<${seq}>`
    const emit = (seq: number): void => act(() => api.emit(chunk(seq), seq))
    const palettes: unknown[] = []
    /** A saved theme change through the store, as a Settings → Appearance pick makes it (Ruling P24). */
    const retheme = (a: Partial<Appearance>, terminalKeepDark = false): void =>
      act(() => {
        const s = useUi.getState().settings
        if (!s) throw new Error('no settings')
        useUi.getState().setSettings({ ...s, terminalKeepDark, appearance: { ...s.appearance, ...a } })
      })
    /** The terminal repainted in place: the same instance, a new theme object (xterm compares by reference). */
    const repainted = (expected: object): void => {
      expect(xterm.instances).toHaveLength(1)
      expect(xterm.instances[0]).toBe(term)
      expect(term.disposed).toBe(false)
      expect(term.options['theme']).toEqual(expected)
      expect(palettes).not.toContain(term.options['theme'])
      palettes.push(term.options['theme'])
    }

    // Live output before the scrollback snapshot (which holds 1-3), with a theme change in between.
    emit(2)
    emit(3)
    retheme({ themeMode: 'dark', themeDark: 'dark' })
    repainted(toXtermTheme(builtin('dark')))
    emit(4)
    await act(async () => snapshot.resolve({ text: '<1><2><3>', seq: 3 }))
    emit(5)
    // Dark → Light → Thread, a layout switch among them.
    retheme({ themeMode: 'light', themeLight: 'light' })
    repainted(toXtermTheme(builtin('light')))
    emit(6)
    await pickLayout('Side by side')
    emit(7)
    retheme({ themeMode: 'dark', themeDark: 'thread' })
    repainted(toXtermTheme(builtin('thread')))
    emit(8)
    // "Keep the terminal dark" on and off under Light: the paired dark theme (Thread), then Light again.
    retheme({ themeMode: 'light', themeLight: 'light', themeDark: 'thread' }, true)
    repainted(toXtermTheme(builtin('light'), { keepDark: builtin('thread') }))
    emit(9)
    retheme({ themeMode: 'light', themeLight: 'light', themeDark: 'thread' }, false)
    repainted(toXtermTheme(builtin('light')))
    emit(10)
    // A Settings → Appearance pick ("Use it now" to Dark), then Undo back to Light: both save at once (Ruling P24).
    retheme({ themeMode: 'dark', themeLight: 'light', themeDark: 'dark' })
    repainted(toXtermTheme(builtin('dark')))
    emit(11)
    retheme({ themeMode: 'light', themeLight: 'light', themeDark: 'thread' })
    repainted(toXtermTheme(builtin('light')))
    emit(12)
    // Flip's dashboard face hides the terminal; a theme change there still repaints it, and output keeps coming.
    await pickLayout('Flip')
    emit(13)
    retheme({ themeMode: 'dark', themeDark: 'thread' })
    repainted(toXtermTheme(builtin('thread')))
    emit(14)
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    emit(15)

    expect(term.written.join('')).toBe(Array.from({ length: 15 }, (_, i) => chunk(i + 1)).join(''))
    expect(api.listeners.size).toBe(1)
    expect(api.terminal.scrollback).toHaveBeenCalledTimes(1)
  })
})

describe('refit and pty size per layout (spec §5.2; review I2)', () => {
  // The refit waits for a frame; here the frame comes at once.
  beforeEach(() => {
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0)
      return 0
    })
    vi.stubGlobal('cancelAnimationFrame', () => undefined)
  })
  const sent = (api: ReturnType<typeof fakeApi>): string[] => api.terminal.resize.mock.calls.map(([id, cols, rows]) => `${String(id)} ${String(cols)}x${String(rows)}`)

  it('a layout switch refits the terminal and sends the pty each new size once', async () => {
    const api = await renderApp('dashboard-first')
    // Shown in Dashboard first: fitted to the inset (1000 × 300 px).
    expect(sent(api)).toEqual(['T-1 125x18'])
    // The grid change resizes the terminal's box, which the ResizeObserver reports; a repeat at the same size sends nothing.
    await pickLayout('Side by side')
    act(resizeAll)
    act(resizeAll)
    expect(sent(api)).toEqual(['T-1 125x18', 'T-1 60x44'])
    // Flip opens on the dashboard face: the terminal is out of sight and not fitted, however its box changes.
    await pickLayout('Flip')
    act(resizeAll)
    act(() => void fireEvent(window, new Event('resize')))
    expect(sent(api)).toEqual(['T-1 125x18', 'T-1 60x44'])
    // Shown (⌘J): fitted to the face, once.
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    act(resizeAll)
    expect(sent(api)).toEqual(['T-1 125x18', 'T-1 60x44', 'T-1 138x44'])
    await pickLayout('Dashboard first')
    act(resizeAll)
    expect(sent(api)).toEqual(['T-1 125x18', 'T-1 60x44', 'T-1 138x44', 'T-1 125x18'])
    expect(xterm.instances).toHaveLength(1)
  })

  it('a resumed session reports its real size after attach, in Side by side', async () => {
    const api = await renderApp('side-by-side')
    act(resizeAll)
    expect(sent(api)).toEqual(['T-1 60x44'])
    // The session ends (/exit, a crash); Resume spawns a new pty at PTY_INITIAL_SIZE (120x32) for the same terminal.
    act(() => api.running([]))
    act(() => api.running(['T-1']))
    act(resizeAll)
    // The new pty is told the column's real size, once.
    expect(sent(api)).toEqual(['T-1 60x44', 'T-1 60x44'])

    // Resumed while folded: nothing is sent until the terminal is shown, then the real size, even though it is unchanged.
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    act(() => api.running([]))
    act(() => api.running(['T-1']))
    act(resizeAll)
    expect(sent(api)).toEqual(['T-1 60x44', 'T-1 60x44'])
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    act(resizeAll)
    expect(sent(api)).toEqual(['T-1 60x44', 'T-1 60x44', 'T-1 60x44'])
  })

  it('a folded or flipped-away terminal sends no resize and keeps PTY_INITIAL_SIZE until it is shown', async () => {
    // Created on Flip's dashboard face.
    let api = await renderApp('flip')
    let term = xterm.instances[0]
    expect(root().classList.contains('flip-dashboard')).toBe(true)
    act(resizeAll)
    act(() => void fireEvent(window, new Event('resize')))
    expect(api.terminal.resize).not.toHaveBeenCalled()
    expect([term?.cols, term?.rows]).toEqual([PTY_INITIAL_SIZE.cols, PTY_INITIAL_SIZE.rows])
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    expect(sent(api)).toEqual(['T-1 138x44'])
    cleanup()

    // Created folded in Side by side: the bar under the dashboard, no box.
    xterm.instances.length = 0
    useUi.setState(useUi.getInitialState(), true)
    useUi.setState({ terminalCollapsed: true })
    api = await renderApp('side-by-side')
    term = xterm.instances[0]
    expect(root().classList.contains('term-folded')).toBe(true)
    act(resizeAll)
    act(() => void fireEvent(window, new Event('resize')))
    expect(api.terminal.resize).not.toHaveBeenCalled()
    expect([term?.cols, term?.rows]).toEqual([PTY_INITIAL_SIZE.cols, PTY_INITIAL_SIZE.rows])
    // Opened: the column again, fitted once.
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    act(resizeAll)
    expect(sent(api)).toEqual(['T-1 60x44'])
    // Folded again while the window changes size: nothing is sent until it opens at the new size.
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    xterm.sizes['side-by-side'] = { w: 640, h: 704 }
    act(resizeAll)
    expect(sent(api)).toEqual(['T-1 60x44'])
    act(() => void fireEvent.keyDown(document.body, { key: 'j', code: 'KeyJ', metaKey: true }))
    act(resizeAll)
    expect(sent(api)).toEqual(['T-1 60x44', 'T-1 80x44'])
    xterm.sizes['side-by-side'] = { w: 480, h: 704 }
  })

  it.each([['dashboard-first', '125x18'], ['side-by-side', '60x44']] as const)('%s: a look at a ticket without a session folds the terminal, and tells the session nothing', async (layout, size) => {
    const api = await renderApp(layout)
    await act(async () => useUi.getState().upsertTicket({ ...ticket, id: 'N-1', key: 'N-1', sessionId: undefined }))
    act(resizeAll)
    expect(sent(api)).toEqual([`T-1 ${size}`])
    const [term] = xterm.instances
    for (const [id, folded] of [['N-1', true], ['T-1', false], ['N-1', true], ['T-1', false]] as const) {
      await act(async () => useUi.getState().select(id))
      act(resizeAll)
      expect(drawer().classList.contains('is-collapsed')).toBe(folded)
      expect(root().classList.contains('term-folded')).toBe(folded && layout === 'side-by-side')
    }
    expect(sent(api)).toEqual([`T-1 ${size}`])
    expect(xterm.instances).toEqual([term])
    expect(term?.disposed).toBe(false)
  })
})

/** The bodies of every `@media (min-width: 900px)` block, braces matched. */
function desktopOnly(css: string): string[] {
  const blocks: string[] = []
  const marker = '@media (min-width: 900px)'
  let from = css.indexOf(marker)
  while (from !== -1) {
    let depth = 0
    let i = css.indexOf('{', from)
    const start = from
    for (; i < css.length; i++) {
      if (css[i] === '{') depth++
      else if (css[i] === '}' && --depth === 0) break
    }
    blocks.push(css.slice(start, i + 1))
    from = css.indexOf(marker, i)
  }
  return blocks
}
