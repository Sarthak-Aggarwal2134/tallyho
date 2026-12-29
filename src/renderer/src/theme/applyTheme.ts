import { deriveCssVars, type Theme } from '@shared/theme'

/**
 * Puts a theme on `root` (the document element by default): every CSS variable as an inline style, which wins over
 * the first-paint fallback in styles/tokens.css, plus `color-scheme` from the theme's type and `data-theme-id`.
 */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(deriveCssVars(theme))) root.style.setProperty(name, value)
  root.style.setProperty('color-scheme', theme.type)
  root.dataset['themeId'] = theme.id
}
