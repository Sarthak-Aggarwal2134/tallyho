// Settings → Appearance: the two fonts and the size of the terminal's text.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { codeFontStack, textFontStack } from '@shared/fonts'
import type { TdApi } from '@shared/ipc'
import { defaultAppearance, defaultSettings, type Appearance } from '@shared/settings'
import { setApi } from '../../src/renderer/src/api'
import { AppearanceSection } from '../../src/renderer/src/settings/AppearanceSection'
import { useUi } from '../../src/renderer/src/store'
import { applyInitialFonts, useLiveFonts } from '../../src/renderer/src/theme/fonts'
import { stubCanvas } from './fakeFonts'
import { fakeSettings, patchesOf } from './settingsFake'

const root = document.documentElement
/** jsdom leaves the quotes out where a name can stand without them. */
const plain = (stack: string): string => stack.replaceAll(/["']/g, '')
const variables = (): string[] => ['--font-code', '--font-text'].map((name) => root.style.getPropertyValue(name))
/** The fonts of the Mac in these tests; `Gone` is on none. */
const MAC = { Menlo: 0.602, Monaco: 0.6, 'MesloLGS NF': 0.602, 'Avenir Next': { i: 0.2, W: 0.9, m: 0.8, other: 0.5 }, '.Hidden Mono': 0.6, "Ed's Mono": 0.6 }

function Page() {
  useLiveFonts()
  return <AppearanceSection />
}
async function open(appearance: Partial<Appearance> = {}) {
  const settings = fakeSettings({ ...defaultSettings, appearance: { ...defaultAppearance, ...appearance } })
  setApi({ settings, themes: { list: async () => [] } } as unknown as TdApi)
  useUi.setState({ settings: settings.saved() })
  await act(async () => void render(<Page />))
  return settings
}
const group = (name: string): HTMLElement => screen.getByRole('group', { name })
const radios = (name: string): string[] => within(group(name)).getAllByRole<HTMLInputElement>('radio').map((r) => `${r.value}${r.checked ? ' *' : ''}`)
const pick = (name: string, font: string): void => void fireEvent.click(within(group(name)).getByRole('radio', { name: font }))
const size = (): HTMLSelectElement => screen.getByRole('combobox', { name: 'Terminal text size' })
const more = (name: string): HTMLElement => within(group(name)).getByRole('button', { name: 'Other font on this Mac…' })
const undo = (): HTMLButtonElement => screen.getByRole('button', { name: 'Undo' })
function installed(families: string[] = Object.keys(MAC)) {
  const query = vi.fn(async () => families.flatMap((family) => [{ family }, { family }]))
  vi.stubGlobal('queryLocalFonts', query)
  return query
}

beforeEach(() => {
  localStorage.clear()
  useUi.setState(useUi.getInitialState(), true)
  stubCanvas(MAC)
})
afterEach(() => {
  cleanup()
  setApi(null)
  vi.unstubAllGlobals()
  root.removeAttribute('style')
})

describe('the fonts in Settings', () => {
  it('offers those that ship with the app, each with a line drawn in it, and the size', async () => {
    await open()
    expect(radios('Code font')).toEqual(['JetBrains Mono *', 'Geist Mono', 'Fira Code', 'Menlo'])
    expect(radios('Text font')).toEqual(['System *', 'Inter', 'Geist'])
    for (const [name, stack] of [['Code font', codeFontStack('Fira Code')], ['Text font', textFontStack('Inter')]] as const) {
      const samples = [...group(name).querySelectorAll<HTMLElement>('.font-sample')]
      expect(samples.every((s) => s.getAttribute('aria-hidden') === 'true')).toBe(true)
      expect(samples.map((s) => plain(s.style.fontFamily))).toContain(plain(stack))
    }
    expect([...size().options].map((o) => o.value)).toEqual(['11', '12', '13', '14', '15', '16', '17', '18'])
    expect(size().value).toBe('13')
    // The font of the system has no name that could be looked for, and is always there.
    expect(screen.queryByText(/Not installed/)).toBeNull()
  })
  it('a pick shows at once, is saved at once and names only itself', async () => {
    const settings = await open()
    pick('Code font', 'Fira Code')
    expect(variables()).toEqual([codeFontStack('Fira Code'), textFontStack('System')])
    pick('Text font', 'Geist')
    expect(variables()).toEqual([codeFontStack('Fira Code'), textFontStack('Geist')])
    fireEvent.change(size(), { target: { value: '15' } })
    expect(patchesOf(settings)).toEqual([{ appearance: { codeFont: 'Fira Code' } }, { appearance: { textFont: 'Geist' } }, { appearance: { terminalFontSize: 15 } }])
    const sample = size().closest('.font-size')!.querySelector<HTMLElement>('.font-sample')!
    expect([plain(sample.style.fontFamily), sample.style.fontSize]).toEqual([plain(codeFontStack('Fira Code')), '15px'])
  })
  it('Undo goes back through fonts, size and themes in one history', async () => {
    const settings = await open()
    pick('Code font', 'Menlo')
    fireEvent.click(screen.getByRole('radio', { name: 'Always dark' }))
    fireEvent.change(size(), { target: { value: '18' } })
    pick('Text font', 'Inter')
    for (const back of [{ textFont: 'System' }, { terminalFontSize: 13 }, { themeMode: 'system' }, { codeFont: 'JetBrains Mono' }]) {
      fireEvent.click(undo())
      expect(patchesOf(settings).at(-1)).toEqual({ appearance: back })
    }
    expect(undo().disabled).toBe(true)
    expect(variables()).toEqual([codeFontStack('JetBrains Mono'), textFontStack('System')])
  })
  it('one that could not be saved goes back and says so', async () => {
    const settings = await open()
    settings.patch.mockRejectedValueOnce(new Error('disk full'))
    pick('Code font', 'Fira Code')
    expect((await screen.findByRole('alert')).textContent).toBe('Your pick could not be saved: disk full')
    expect(variables()[0]).toBe(codeFontStack('JetBrains Mono'))
    expect(radios('Code font')[0]).toBe('JetBrains Mono *')
    expect(undo().disabled).toBe(true)
  })
  it('two in a row that could not be saved leave nothing to undo, and one before them stays', async () => {
    const settings = await open()
    pick('Text font', 'Inter')
    await act(async () => undefined)
    settings.patch.mockRejectedValueOnce(new Error('disk full')).mockRejectedValueOnce(new Error('disk full'))
    fireEvent.change(size(), { target: { value: '15' } })
    fireEvent.change(size(), { target: { value: '18' } })
    await waitFor(() => expect(size().value).toBe('13'))
    // The history follows the size a moment later, still before any click could come.
    await act(async () => undefined)
    fireEvent.click(undo())
    expect(patchesOf(settings).at(-1)).toEqual({ appearance: { textFont: 'System' } })
    expect(undo().disabled).toBe(true)
  })
  it('each field has its help for a screen reader, and a font that is gone says what is used', async () => {
    await open({ codeFont: 'Gone Mono' })
    const described = (el: HTMLElement): string => (el.getAttribute('aria-describedby') ?? '').split(' ').map((id) => document.getElementById(id)?.textContent).join(' ')
    expect(described(group('Code font'))).toBe('For the terminal, keys, times, labels and code.')
    expect(described(group('Text font'))).toBe('For everything else.')
    expect(described(within(group('Code font')).getByRole('radio', { name: 'Gone Mono (not installed)' }))).toBe('Not installed. Menlo is used.')
  })
})

describe('a font of this Mac', () => {
  it('is asked for only after a click; for code only those of equal widths, for text all', async () => {
    // `Signs Alone` has no letters: it would be drawn as if it were not there.
    const query = installed([...Object.keys(MAC), 'Signs Alone'])
    const settings = await open()
    expect(query).not.toHaveBeenCalled()
    act(() => more('Code font').focus())
    fireEvent.click(more('Code font'))
    const code = await within(group('Code font')).findByRole<HTMLSelectElement>('combobox', { name: 'Code fonts on this Mac' })
    // Not the hidden ones of the system, nor one whose name cannot be saved, nor those that stand above already.
    expect([...code.options].map((o) => o.text)).toEqual(['Choose a font', 'MesloLGS NF', 'Monaco'])
    // The list is there a moment before the focus moves to it.
    await waitFor(() => expect(document.activeElement).toBe(code))
    fireEvent.click(more('Text font'))
    const text = await within(group('Text font')).findByRole<HTMLSelectElement>('combobox', { name: 'Text fonts on this Mac' })
    expect([...text.options].map((o) => o.text)).toEqual(['Choose a font', 'Avenir Next', 'Menlo', 'MesloLGS NF', 'Monaco'])

    fireEvent.change(code, { target: { value: 'Monaco' } })
    expect(patchesOf(settings)).toEqual([{ appearance: { codeFont: 'Monaco' } }])
    expect(variables()[0]).toBe('"Monaco", Menlo, Consolas, monospace')
    expect(radios('Code font')).toEqual(['JetBrains Mono', 'Geist Mono', 'Fira Code', 'Menlo', 'Monaco *'])
    expect(within(group('Code font')).queryByText(/Not installed/)).toBeNull()
  })
  it('says why when the list cannot be had', async () => {
    const query = installed()
    query.mockRejectedValueOnce(new Error('Permission denied'))
    await open()
    fireEvent.click(more('Text font'))
    expect((await within(group('Text font')).findByRole('alert')).textContent).toBe('The fonts on this Mac could not be read: Permission denied')
    // And it can be tried again.
    fireEvent.click(more('Text font'))
    await within(group('Text font')).findByRole('combobox')
    expect(within(group('Text font')).queryByRole('alert')).toBeNull()
  })
  it('says so when there is none that fits', async () => {
    installed(['Avenir Next', 'Signs Alone'])
    await open()
    act(() => more('Code font').focus())
    fireEvent.click(more('Code font'))
    await waitFor(() => expect(document.activeElement?.textContent).toBe('No other font for this was found on this Mac.'))
  })
  it('that is gone stays chosen, and says what is used instead', async () => {
    const settings = await open({ codeFont: 'Gone Mono', textFont: 'Gone Sans' })
    expect(radios('Code font')).toEqual(['JetBrains Mono', 'Geist Mono', 'Fira Code', 'Menlo', 'Gone Mono *'])
    expect(within(group('Code font')).getByRole('radio', { name: 'Gone Mono (not installed)' })).toBeTruthy()
    expect(within(group('Code font')).getByText('Not installed. Menlo is used.')).toBeTruthy()
    expect(within(group('Text font')).getByText('Not installed. The font of the system is used.')).toBeTruthy()
    expect(patchesOf(settings)).toEqual([])
  })
})

describe('the fonts of the first frame', () => {
  it('are those of the last time, before the settings are read', async () => {
    await open({ codeFont: 'Fira Code', textFont: 'Inter' })
    cleanup()
    root.removeAttribute('style')
    applyInitialFonts()
    expect(variables()).toEqual([codeFontStack('Fira Code'), textFontStack('Inter')])
  })
  it('are the defaults when what was kept is damaged, and no CSS gets in', () => {
    for (const kept of ['{', '7', '{"codeFont":"x\\"; } body { display: none"}', 'null']) {
      localStorage.setItem('td.fonts', kept)
      applyInitialFonts()
      expect(variables(), kept).toEqual([codeFontStack('JetBrains Mono'), textFontStack('System')])
    }
  })
})
