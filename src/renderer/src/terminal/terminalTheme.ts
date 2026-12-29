import type { ITheme } from '@xterm/xterm'
import { useMemo } from 'react'
import type { Appearance } from '@shared/settings'
import { pickActiveTheme, toXtermTheme, type Theme } from '@shared/theme'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { useUi } from '../store'
import { appearanceOf, useThemeChoice } from '../theme/themeChoice'
import { useThemeMode } from '../theme/useThemeMode'

export interface TerminalLook {
  /** The theme the terminal is painted in: the active one, or its paired dark theme under "Keep the terminal dark". */
  theme: Theme
  xterm: ITheme
}

/**
 * The terminal's palette for the app's active theme (spec §6b item 1): a light theme gives a light terminal. With
 * "Keep the terminal dark" a light theme uses the dark theme the app itself would show in dark mode, falling back to
 * Dark.
 */
export function terminalTheme(appearance: Appearance, osDark: boolean, keepDark: boolean, themes: readonly Theme[] = BUILTIN_THEMES): TerminalLook {
  const active = pickActiveTheme(appearance, osDark, themes)
  const pairedDark = keepDark ? pickActiveTheme({ ...appearance, themeMode: 'dark' }, true, themes) : undefined
  // The same choice toXtermTheme makes.
  const theme = active.type === 'light' && pairedDark?.type === 'dark' ? pairedDark : active
  return { theme, xterm: toXtermTheme(active, { keepDark: pairedDark }) }
}

/**
 * The terminal's look, live: the same choice as the page (the saved appearance, Settings' preview over it and the
 * user's theme files), plus "Keep the terminal dark" and the OS switching modes.
 */
export function useTerminalTheme(): TerminalLook {
  const { themeMode, themeLight, themeDark, terminalKeepDark } = useThemeChoice()
  const themes = useUi((s) => s.themes)
  const osDark = useThemeMode()
  // Keyed on the theme fields only, so a layout or view-preset change does not repaint every terminal.
  return useMemo(
    () => terminalTheme(appearanceOf({ themeMode, themeLight, themeDark }), osDark, terminalKeepDark, themes),
    [themeMode, themeLight, themeDark, osDark, terminalKeepDark, themes]
  )
}
