// Settings → Appearance picks (Ruling P24): each one, a theme, a font or a size, saves at once, as the preset switchers do, naming only
// the fields it changes (saveSettings), so the layout and every other field stay as they are. Undo steps back through this visit's
// picks, saving each step; the history goes when Settings closes.
import { useMemo, useRef, useState } from 'react'
import type { Settings } from '@shared/settings'
import { same, type SettingsPatch } from '@shared/settingsPatch'
import { errorMessage } from '../api'
import { useUi } from '../store'
import { useFontChoice, type FontChoice } from '../theme/fonts'
import { useThemeChoice, type ThemeChoice } from '../theme/themeChoice'
import { saveSettings } from './saveSettings'

/** All that is picked here. Undo has one history for it. */
export type AppearanceChoice = ThemeChoice & FontChoice

/** The choice saved in `s`. */
const choiceOf = ({ appearance: a, terminalKeepDark }: Settings): AppearanceChoice => ({
  themeMode: a.themeMode,
  themeLight: a.themeLight,
  themeDark: a.themeDark,
  codeFont: a.codeFont,
  textFont: a.textFont,
  terminalFontSize: a.terminalFontSize,
  terminalKeepDark
})

/** The fields of `next` that differ from `from`, as a settings patch. */
function choicePatch(from: AppearanceChoice, next: AppearanceChoice): SettingsPatch {
  const { terminalKeepDark, ...appearance } = next
  const changed = Object.entries(appearance).filter(([key, value]) => value !== from[key as keyof AppearanceChoice])
  return {
    ...(changed.length > 0 && { appearance: Object.fromEntries(changed) as SettingsPatch['appearance'] }),
    ...(terminalKeepDark !== from.terminalKeepDark && { terminalKeepDark })
  }
}

export interface AppearancePicks {
  /** The saved choice now. */
  choice: AppearanceChoice
  /** Saves the change at once; a pick that changes nothing does nothing. */
  pick(patch: Partial<AppearanceChoice>): void
  /** Saves the choice from before the most recent pick. */
  undo(): void
  canUndo: boolean
  /** Why the last save failed, in plain words; null after a save that worked. */
  error: string | null
}

export function useAppearancePicks(): AppearancePicks {
  const theme = useThemeChoice()
  const fonts = useFontChoice()
  const choice = useMemo(() => ({ ...theme, ...fonts }), [theme, fonts])
  /** The choice before each pick this visit, oldest first. */
  const [history, setHistory] = useState<Array<{ id: number; before: AppearanceChoice }>>([])
  const lastId = useRef(0)
  const [error, setError] = useState<string | null>(null)

  /** Shown at once (the page and the terminal follow), then saved by main. Returns the choice it replaced. */
  function save(next: AppearanceChoice, rollback: (before: AppearanceChoice) => void): AppearanceChoice | null {
    const current = useUi.getState().settings
    if (!current) return null
    const before = choiceOf(current)
    if (same(before, next)) return null
    setError(null)
    saveSettings(choicePatch(before, next)).catch((err: unknown) => {
      // saveSettings has put back what this pick changed, unless a later pick replaced it; the history follows.
      rollback(before)
      setError(`Your pick could not be saved: ${errorMessage(err)}`)
    })
    return before
  }

  function pick(patch: Partial<AppearanceChoice>): void {
    const current = useUi.getState().settings
    if (!current) return
    const id = ++lastId.current
    // It never was: a pick made after it goes back to what was there before this one.
    const forget = (h: typeof history): typeof history => {
      const at = h.findIndex((e) => e.id === id)
      return at < 0 ? h : h.map((e, i) => (i === at + 1 ? { ...e, before: h[at]!.before } : e)).toSpliced(at, 1)
    }
    const before = save({ ...choiceOf(current), ...patch }, () => setHistory(forget))
    if (before) setHistory((h) => [...h, { id, before }])
  }

  function undo(): void {
    const previous = history.at(-1)
    if (!previous) return
    setHistory((h) => h.slice(0, -1))
    save(previous.before, (shown) => {
      const latest = useUi.getState().settings
      if (latest && same(choiceOf(latest), shown)) setHistory((h) => [...h, previous])
    })
  }

  return { choice, pick, undo, canUndo: history.length > 0, error }
}
