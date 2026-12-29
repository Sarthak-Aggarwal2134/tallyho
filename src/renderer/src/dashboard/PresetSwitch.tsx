import { createContext, useContext, type ReactNode } from 'react'
import { saveSettings } from '../settings/saveSettings'
import { Icon, type IconName } from '../shell/Icon'
import { useUi } from '../store'
import { defaultAppearance, type Appearance } from '@shared/settings'

export interface PresetOption {
  id: string
  label: string
  /** Drawn before the label. With `iconsOnly` it stands in for the label, which becomes the name and the tooltip. */
  icon?: IconName
  /** With `iconsOnly`: the word that takes the place of the icon where the styles find the room for it, or else is not drawn. */
  word?: string
  /** What stands behind the label: a mark, with its words for a screen reader. */
  mark?: ReactNode
}

/** A small segmented control for a preset: a tab's view, the window's layout, Flip's face. */
export function PresetSwitch({
  value,
  options,
  onChange,
  label = 'View',
  iconsOnly = false,
  id,
  tour
}: {
  value: string
  options: PresetOption[]
  onChange(id: string): void
  label?: string
  iconsOnly?: boolean
  id?: string
  /** The onboarding tour's anchor (`data-tour`), for the switches it points at. */
  tour?: string
}) {
  return (
    <div id={id} className={`preset-switch${iconsOnly ? ' is-icons' : ''}`} role="radiogroup" aria-label={label} data-tour={tour}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={value === o.id}
          className={`preset-opt${value === o.id ? ' is-on' : ''}`}
          onClick={() => onChange(o.id)}
          {...(iconsOnly && { 'aria-label': o.label, title: o.label })}
        >
          {o.icon && <Icon name={o.icon} />}
          {!iconsOnly && o.label}
          {iconsOnly && o.word && <span className="preset-word">{o.word}</span>}
          {o.mark}
        </button>
      ))}
    </div>
  )
}

/** For a window of its own: what is chosen there is of that window alone, and saved nowhere. */
export const OwnPresets = createContext<{ own: Partial<Appearance>; set(next: Partial<Appearance>): void } | null>(null)

type PresetKey = 'layout' | 'agentsView' | 'graphPage' | 'graphView' | 'whyView' | 'diffView'

/**
 * A layout or tab view preset. Choosing one saves it at once (shown first, then saved by main), so it is remembered. A
 * failed save puts back this preset only (saveSettings).
 */
export function usePresetSetting<K extends PresetKey>(key: K): [Appearance[K], (value: Appearance[K]) => void] {
  const saved = useUi((s) => s.settings?.appearance[key]) ?? defaultAppearance[key]
  const presets = useContext(OwnPresets)
  if (presets) return [presets.own[key] ?? saved, (next) => presets.set({ [key]: next })]
  const value = saved
  const set = (next: Appearance[K]): void => {
    const current = useUi.getState().settings
    if (!current || current.appearance[key] === next) return
    const appearance: Partial<Appearance> = { [key]: next }
    saveSettings({ appearance }).catch(() => undefined)
  }
  return [value, set]
}
