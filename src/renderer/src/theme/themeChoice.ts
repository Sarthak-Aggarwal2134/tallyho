// The one source of the app's theme (Task 7 carry-over): the store's saved settings, picked from the store's theme
// list. The page (useLiveTheme) and the terminal both read here. Settings → Appearance saves each pick at once
// (Ruling P24), so there is no unsaved preview to lay over them.
import { useMemo } from 'react'
import type { ThemeInfo } from '@shared/ipc'
import { defaultAppearance, type Appearance, type Settings } from '@shared/settings'
import { BUILTIN_THEMES } from '@shared/themes/builtins'
import { getApi } from '../api'
import { useUi } from '../store'

/** The settings that decide the theme: the mode, one theme per slot, and "Keep the terminal dark". */
export type ThemeChoice = Pick<Appearance, 'themeMode' | 'themeLight' | 'themeDark'> & { terminalKeepDark: boolean }

const BUILTIN_IDS = new Set(BUILTIN_THEMES.map((t) => t.id))

const saved = (s: { settings: Settings | null }): Appearance => s.settings?.appearance ?? defaultAppearance

/** The saved theme choice, or the defaults until settings arrive. */
export function useThemeChoice(): ThemeChoice {
  const themeMode = useUi((s) => saved(s).themeMode)
  const themeLight = useUi((s) => saved(s).themeLight)
  const themeDark = useUi((s) => saved(s).themeDark)
  const terminalKeepDark = useUi((s) => s.settings?.terminalKeepDark ?? false)
  return useMemo(() => ({ themeMode, themeLight, themeDark, terminalKeepDark }), [themeMode, themeLight, themeDark, terminalKeepDark])
}

/** The choice as a full Appearance, for pickActiveTheme. */
export const appearanceOf = (c: Pick<ThemeChoice, 'themeMode' | 'themeLight' | 'themeDark'>): Appearance => ({
  ...defaultAppearance,
  themeMode: c.themeMode,
  themeLight: c.themeLight,
  themeDark: c.themeDark
})

/**
 * Asks main for the theme list. The user themes that load join the built-ins in the store (the built-ins are always
 * there, whatever comes back). Resolves with the whole list, invalid files included, for Settings to show.
 */
export async function loadThemes(): Promise<ThemeInfo[]> {
  // Inside the chain, so an API without `themes` (some test fakes) is a rejection, not a throw.
  const infos = await Promise.resolve().then(() => getApi().themes.list())
  const user = infos.flatMap((i) => (i.origin === 'user' && i.theme && !BUILTIN_IDS.has(i.theme.id) ? [i.theme] : []))
  useUi.getState().setThemes([...BUILTIN_THEMES, ...user])
  return infos
}
