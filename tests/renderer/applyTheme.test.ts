import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { TdApi, ThemeInfo } from '@shared/ipc'
import { defaultSettings, type Settings } from '@shared/settings'
import { deriveCssVars, type Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { setApi } from '../../src/renderer/src/api'
import { useUi } from '../../src/renderer/src/store'
import { applyTheme } from '../../src/renderer/src/theme/applyTheme'
import { applyInitialTheme, useLiveTheme } from '../../src/renderer/src/theme/useLiveTheme'
import { useThemeMode } from '../../src/renderer/src/theme/useThemeMode'

function builtin(id: string): Theme {
  const t = BUILTIN_THEMES.find((x) => x.id === id)
  if (!t) throw new Error(`no builtin ${id}`)
  return t
}
const light = builtin('light')
const dark = builtin('dark')
const thread = builtin('thread')
const root = document.documentElement

/** A `prefers-color-scheme: dark` query the test can flip, like the OS switching modes. */
function mockOs(dark: boolean) {
  const listeners = new Set<() => void>()
  let matches = dark
  window.matchMedia = ((query: string) => ({
    get matches() {
      return query === '(prefers-color-scheme: dark)' && matches
    },
    media: query,
    addEventListener: (_type: string, l: () => void) => listeners.add(l),
    removeEventListener: (_type: string, l: () => void) => listeners.delete(l)
  })) as unknown as typeof window.matchMedia
  return {
    listeners,
    flip(next: boolean): void {
      matches = next
      for (const l of listeners) l()
    }
  }
}

function fakeSettings(read: () => Promise<Settings>) {
  const settings = { read: vi.fn(read) }
  setApi({ settings } as unknown as TdApi)
  return settings
}

const appliedVars = (el: HTMLElement): Record<string, string> =>
  Object.fromEntries(Object.keys(deriveCssVars(dark)).map((k) => [k, el.style.getPropertyValue(k)]))

beforeEach(() => useUi.setState(useUi.getInitialState(), true))
afterEach(() => {
  cleanup()
  setApi(null)
  Reflect.deleteProperty(window, 'matchMedia')
  root.removeAttribute('style')
  root.removeAttribute('data-theme-id')
})

describe('applyTheme', () => {
  it('sets vars and color-scheme, and names the theme on the root', () => {
    applyTheme(light)
    expect(appliedVars(root)).toEqual(deriveCssVars(light))
    expect(root.style.getPropertyValue('color-scheme')).toBe('light')
    expect(root.dataset['themeId']).toBe('light')
  })

  it('switching themes replaces every value', () => {
    applyTheme(thread)
    applyTheme(dark)
    expect(appliedVars(root)).toEqual(deriveCssVars(dark))
    expect(root.style.getPropertyValue('color-scheme')).toBe('dark')
    expect(root.dataset['themeId']).toBe('dark')
  })

  it('can theme another element', () => {
    const el = document.createElement('div')
    applyTheme(thread, el)
    expect(el.style.getPropertyValue('--accent')).toBe(thread.colors.accent)
    expect(root.style.getPropertyValue('--accent')).toBe('')
  })
})

describe('applyInitialTheme (before the first render)', () => {
  it('uses the default appearance and the OS mode', () => {
    mockOs(true)
    expect(applyInitialTheme().id).toBe('dark')
    expect(root.dataset['themeId']).toBe('dark')
    mockOs(false)
    expect(applyInitialTheme().id).toBe('light')
    expect(root.style.getPropertyValue('--bg')).toBe(deriveCssVars(light)['--bg'])
  })

  it('falls back to light when the browser has no matchMedia', () => {
    expect(applyInitialTheme().id).toBe('light')
  })
})

describe('useThemeMode', () => {
  it('is false without matchMedia', () => {
    expect(renderHook(() => useThemeMode()).result.current).toBe(false)
  })

  it('follows the OS and stops listening on unmount', () => {
    const os = mockOs(false)
    const { result, unmount } = renderHook(() => useThemeMode())
    expect(result.current).toBe(false)
    act(() => os.flip(true))
    expect(result.current).toBe(true)
    unmount()
    expect(os.listeners.size).toBe(0)
  })
})

describe('useLiveTheme', () => {
  it('OS flip re-applies without reload', async () => {
    const os = mockOs(false)
    fakeSettings(async () => defaultSettings)
    renderHook(() => useLiveTheme())
    await waitFor(() => expect(root.dataset['themeId']).toBe('light'))
    expect(root.style.getPropertyValue('--bg')).toBe(deriveCssVars(light)['--bg'])
    act(() => os.flip(true))
    expect(root.style.getPropertyValue('--bg')).toBe(deriveCssVars(dark)['--bg'])
    expect(root.style.getPropertyValue('color-scheme')).toBe('dark')
    act(() => os.flip(false))
    expect(root.style.getPropertyValue('--bg')).toBe(deriveCssVars(light)['--bg'])
  })

  it('switches to the saved appearance once settings load', async () => {
    mockOs(false)
    const settings = fakeSettings(async () => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, themeMode: 'dark', themeDark: 'thread' } }))
    const { result } = renderHook(() => useLiveTheme())
    await waitFor(() => expect(root.dataset['themeId']).toBe('thread'))
    expect(result.current.id).toBe('thread')
    expect(settings.read).toHaveBeenCalledTimes(1)
  })

  it('reads the store: settings saved there apply without another read', async () => {
    mockOs(false)
    fakeSettings(async () => defaultSettings)
    renderHook(() => useLiveTheme())
    await waitFor(() => expect(root.dataset['themeId']).toBe('light'))
    // Saved elsewhere (a Settings → Appearance pick, a switcher): the page follows without another read.
    act(() => useUi.getState().setSettings({ ...defaultSettings, appearance: { ...defaultSettings.appearance, themeLight: 'github-light' } }))
    expect(root.dataset['themeId']).toBe('github-light')
    act(() => useUi.getState().setSettings({ ...defaultSettings, appearance: { ...defaultSettings.appearance, themeMode: 'dark', themeDark: 'nord' } }))
    expect(root.dataset['themeId']).toBe('nord')
  })

  it('loads the user theme files and uses one the settings name', async () => {
    mockOs(true)
    const ocean: Theme = { ...dark, id: 'ocean', name: 'Ocean', colors: { ...dark.colors, accent: '#ff8800' } }
    const user: ThemeInfo = { id: 'ocean', name: 'Ocean', type: 'dark', origin: 'user', file: 'ocean.json', problems: [], theme: ocean }
    const broken: ThemeInfo = { id: 'x.json', name: 'x.json', origin: 'user', file: 'x.json', problems: ['The theme file is not valid JSON.'] }
    const themes = { list: vi.fn(async () => [user, broken]) }
    const settings = { read: vi.fn(async () => ({ ...defaultSettings, appearance: { ...defaultSettings.appearance, themeDark: 'ocean' } })) }
    setApi({ settings, themes } as unknown as TdApi)
    renderHook(() => useLiveTheme())
    await waitFor(() => expect(root.dataset['themeId']).toBe('ocean'))
    expect(root.style.getPropertyValue('--accent')).toBe('#ff8800')
    // Built-ins are always there, whatever main sends; invalid files never reach the list.
    expect(useUi.getState().themes.map((t) => t.id)).toEqual([...BUILTIN_THEMES.map((t) => t.id), 'ocean'])
    expect(themes.list).toHaveBeenCalledTimes(1)
  })

  it('keeps following the OS when settings cannot be read', async () => {
    const os = mockOs(true)
    const settings = fakeSettings(async () => {
      throw new Error('no main process')
    })
    renderHook(() => useLiveTheme())
    await waitFor(() => expect(settings.read).toHaveBeenCalled())
    expect(root.dataset['themeId']).toBe('dark')
    act(() => os.flip(false))
    expect(root.dataset['themeId']).toBe('light')
  })
})
