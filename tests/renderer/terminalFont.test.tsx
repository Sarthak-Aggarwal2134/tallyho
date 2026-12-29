// What a terminal is given of the fonts, and when its session hears of the size that comes of it.
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { codeFontStack } from '@shared/fonts'
import { defaultSettings, type Appearance } from '@shared/settings'
import type { Ticket } from '@shared/ticket'
import App from '../../src/renderer/src/App'
import { setApi } from '../../src/renderer/src/api'
import { createPreviewApi } from '../../src/renderer/src/preview/previewApi'
import { useUi } from '../../src/renderer/src/store'
import { applyInitialFonts } from '../../src/renderer/src/theme/fonts'
import { stubCanvas, stubFontFiles, unstubFontFiles } from './fakeFonts'
import { FakeTerminal } from './fakeXterm'
import { mouse } from './input'

vi.mock('@xterm/xterm', async () => ({ Terminal: (await import('./fakeXterm')).FakeTerminal }))
vi.mock('@xterm/addon-fit', async () => {
  const { FakeFit: Base } = await import('./fakeXterm')
  // As many characters as the font and the size leave room for.
  return {
    FitAddon: class extends Base {
      override fit(): void {
        if (!this.term?.el) return
        const { fontSize, fontFamily } = this.term.options as { fontSize: number; fontFamily: string }
        this.term.cols = Math.floor(this.term.el.clientWidth / (fontSize * (fontFamily.startsWith('Menlo') ? 0.602 : 0.6)))
        this.term.rows = Math.floor(this.term.el.clientHeight / (fontSize + 4))
      }
    }
  }
})
vi.mock('@xterm/xterm/css/xterm.css', () => ({}))

const initial = useUi.getState()
const make = (id: string): Ticket => ({ id, source: 'manual', key: `${id}-1`, title: `Ticket ${id}`, sessionId: `s-${id}`, createdAt: 1, updatedAt: 1, done: false })
const resize = vi.fn<(id: string, cols: number, rows: number) => void>()
const ui = () => useUi.getState()
const row = (id: string): HTMLElement => document.querySelector<HTMLElement>(`[data-row-id="${id}"] .ticket-main`)!
const terminal = (id: string): FakeTerminal => FakeTerminal.instances.find((t) => t.el?.dataset['ticket'] === id)!
const fontOf = (id: string): unknown[] => [terminal(id).options['fontFamily'], terminal(id).options['fontSize']]
const settle = (ms = 200): Promise<void> => act(async () => void vi.advanceTimersByTime(ms))

/** Each test takes fonts of its own: what was read of a file stays for the whole run, as it does in the window. */
async function open(appearance: Partial<Appearance>): Promise<void> {
  // As main.tsx does before the first render, with what the window had the last time.
  localStorage.setItem('td.fonts', JSON.stringify(appearance))
  applyInitialFonts()
  const base = createPreviewApi({ empty: true })
  setApi({
    ...base,
    tickets: { ...base.tickets, list: async () => ['A', 'B', 'C'].map(make) },
    events: { read: async () => [], onEvent: () => () => undefined },
    settings: {
      ...base.settings,
      read: async () => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, ...appearance }, repos: [{ path: '/r', jiraProjectKeys: [], branchTemplate: '{key}' }], onboarding: { tourSeen: 99 } }),
      notices: async () => []
    },
    terminal: { ...base.terminal, resize, scrollback: async () => ({ text: '', seq: 0 }), onData: () => () => undefined, running: async () => ['A', 'B', 'C'], onRunningChanged: () => () => undefined }
  })
  await act(async () => void render(<App />))
  await settle()
}
const pick = async (appearance: Partial<Appearance>): Promise<void> => {
  act(() => ui().setSettings({ ...ui().settings!, appearance: { ...ui().settings!.appearance, ...appearance } }))
  await settle()
}

beforeEach(() => {
  localStorage.clear()
  resize.mockClear()
  FakeTerminal.instances.length = 0
  // One character more fits in JetBrains Mono than in Menlo.
  FakeTerminal.width = () => 805
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1920 })
  window.matchMedia = ((media: string) => ({ matches: false, media, addEventListener: () => undefined, removeEventListener: () => undefined })) as unknown as typeof window.matchMedia
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame', 'Date'] })
  useUi.setState(initial, true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  unstubFontFiles()
})

describe('the font of a terminal', () => {
  it('is given only when its file has been read, and the session hears of one size, that of this font', async () => {
    const files = stubFontFiles()
    await open({ codeFont: 'JetBrains Mono' })
    mouse(row('A'))
    await settle()
    expect(fontOf('A')).toEqual(['Menlo, Consolas, monospace', 13])
    expect(resize).not.toHaveBeenCalled()
    // Plain and bold, upright and slanted: Claude Code writes in all of them.
    expect(new Set(files.asked)).toEqual(new Set(['400', '700', 'italic 400', 'italic 700'].map((face) => `${face} 13px "JetBrains Mono"`)))
    await act(() => files.settle('JetBrains Mono', true))
    await settle()
    expect(fontOf('A')).toEqual([codeFontStack('JetBrains Mono'), 13])
    expect(resize.mock.calls).toEqual([['A', Math.floor(805 / 7.8), 17]])
  })
  it('is Menlo when the file cannot be read, and the terminal works as ever', async () => {
    const files = stubFontFiles()
    await open({ codeFont: 'Geist Mono' })
    mouse(row('A'))
    await act(() => files.settle('Geist Mono', false))
    await settle()
    expect(fontOf('A')).toEqual(['Menlo, Consolas, monospace', 13])
    expect(resize.mock.calls).toEqual([['A', Math.floor(805 / (13 * 0.602)), 17]])
  })
  it('is Menlo when the reading of a file never ends, and one that comes later changes nothing', async () => {
    const files = stubFontFiles()
    await open({ codeFont: 'Inter' })
    mouse(row('A'))
    await settle(4_000)
    expect(resize).not.toHaveBeenCalled()
    await settle(2_000)
    await settle()
    expect(fontOf('A')).toEqual(['Menlo, Consolas, monospace', 13])
    expect(resize.mock.calls).toEqual([['A', Math.floor(805 / (13 * 0.602)), 17]])
    await act(() => files.settle('Inter', true))
    await settle()
    expect(resize).toHaveBeenCalledTimes(1)
  })
  it('a pick reaches every open terminal at once, also those out of sight, and each session hears of its new size once, when it is seen', async () => {
    await open({ codeFont: 'Menlo' })
    for (const id of ['B', 'A']) mouse(row(id))
    await settle()
    resize.mockClear()
    await pick({ codeFont: 'MesloLGS NF', terminalFontSize: 18 })
    expect([fontOf('A'), fontOf('B')]).toEqual([1, 2].map(() => ['"MesloLGS NF", Menlo, Consolas, monospace', 18]))
    expect(resize.mock.calls).toEqual([['A', Math.floor(805 / 10.8), 13]])
    mouse(row('B'))
    await settle()
    expect(resize.mock.calls.slice(1)).toEqual([['B', Math.floor(805 / 10.8), 13]])
  })
  it('a folded terminal has it too, and its session hears of the size when it opens', async () => {
    await open({ codeFont: 'Menlo' })
    mouse(row('A'))
    act(() => ui().setTerminalCollapsed(true))
    await settle()
    resize.mockClear()
    await pick({ terminalFontSize: 11 })
    expect(fontOf('A')).toEqual(['Menlo, Consolas, monospace', 11])
    expect(resize).not.toHaveBeenCalled()
    act(() => ui().setTerminalCollapsed(false))
    await settle()
    expect(resize).toHaveBeenCalledTimes(1)
  })
  it('while the file of a new font is being read the terminals keep the one they have', async () => {
    await open({ codeFont: 'Menlo' })
    mouse(row('A'))
    await settle()
    const files = stubFontFiles()
    resize.mockClear()
    await pick({ codeFont: 'Fira Code' })
    expect(fontOf('A')).toEqual(['Menlo, Consolas, monospace', 13])
    await act(() => files.settle('Fira Code', true))
    await settle()
    expect(fontOf('A')).toEqual([codeFontStack('Fira Code'), 13])
    expect(resize).toHaveBeenCalledTimes(1)
  })
})

describe('the columns and the font', () => {
  it('a column keeps room for 60 characters: a larger text leaves room for fewer columns, and a smaller one brings them back', async () => {
    stubCanvas({ Menlo: 0.602 })
    await open({ codeFont: 'Menlo' })
    mouse(row('A'))
    for (const id of ['B', 'C']) fireEvent.click(row(id), { altKey: true })
    await settle()
    expect(document.querySelectorAll('.column')).toHaveLength(3)
    resize.mockClear()
    await pick({ terminalFontSize: 18 })
    // 60 characters of 10.84 px and what stands beside them: 683 px, and the list keeps its 220.
    expect(ui().minColumn).toBe(683)
    expect(document.querySelectorAll('.column')).toHaveLength(2)
    await pick({ terminalFontSize: 11 })
    expect(ui().minColumn).toBe(430)
    expect(document.querySelectorAll('.column')).toHaveLength(3)
  })
  it('each session on screen hears of the new size once', async () => {
    await open({ codeFont: 'Menlo' })
    mouse(row('A'))
    fireEvent.click(row('B'), { altKey: true })
    await settle()
    resize.mockClear()
    await pick({ terminalFontSize: 14 })
    expect(resize.mock.calls.map(([id]) => id).sort()).toEqual(['A', 'B'])
  })
})
