import { useEffect, useLayoutEffect, useMemo } from 'react'
import { defaultAppearance } from '@shared/settings'
import { pickActiveTheme, type Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { getApi } from '../api'
import { useUi } from '../store'
import { applyTheme } from './applyTheme'
import { appearanceOf, loadThemes, useThemeChoice } from './themeChoice'
import { prefersDark, useThemeMode } from './useThemeMode'

/** Before the first render: the default appearance and the OS mode. The saved appearance arrives later over IPC. */
export function applyInitialTheme(): Theme {
  const theme = pickActiveTheme(defaultAppearance, prefersDark(), BUILTIN_THEMES)
  applyTheme(theme)
  return theme
}

/**
 * Keeps the document's theme live from the store: the saved appearance, Settings' preview over it, the user's theme
 * files, and the OS switching light and dark. Mounted above the app (and the dev pages), so it loads what it needs.
 */
export function useLiveTheme(): Theme {
  const osDark = useThemeMode()
  const { themeMode, themeLight, themeDark } = useThemeChoice()
  const themes = useUi((s) => s.themes)

  useEffect(() => {
    let live = true
    getApi()
      .settings.read()
      // The app may have stored newer settings first (a switch saved meanwhile).
      .then((s) => live && useUi.getState().settings === null && useUi.getState().setSettings(s))
      // Without settings the defaults stay, still following the OS.
      .catch(() => undefined)
    // Without the list the built-ins stay.
    loadThemes().catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  const theme = useMemo(
    () => pickActiveTheme(appearanceOf({ themeMode, themeLight, themeDark }), osDark, themes),
    [themeMode, themeLight, themeDark, osDark, themes]
  )
  useLayoutEffect(() => applyTheme(theme), [theme])
  return theme
}
