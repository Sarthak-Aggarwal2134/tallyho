import type { ThemeInfo } from '../ipc'
import type { Theme } from '../theme'
import { BUILTIN_THEMES } from './builtins'

/** A theme's entry in the theme list. `loads` decides whether the theme data comes with it (spec §5.7). */
export function themeInfo(theme: Theme, origin: ThemeInfo['origin'], problems: string[], o: { file?: string; loads: boolean }): ThemeInfo {
  return {
    id: theme.id,
    name: theme.name,
    type: theme.type,
    ...(theme.author !== undefined && { author: theme.author }),
    ...(theme.license !== undefined && { license: theme.license }),
    ...(theme.source !== undefined && { source: theme.source }),
    origin,
    ...(o.file !== undefined && { file: o.file }),
    problems,
    ...(o.loads && { theme })
  }
}

/** The built-ins as list entries: what the app lists without a themes folder, and all the preview lists. */
export function builtinThemeInfos(): ThemeInfo[] {
  return BUILTIN_THEMES.map((t) => themeInfo(t, 'builtin', [], { loads: true }))
}
