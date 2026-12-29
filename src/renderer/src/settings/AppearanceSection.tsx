// Settings → Appearance (spec §5.6 "Community themes", §6b items 1 and 4, Rulings P24 and P25): the theme mode, one theme
// per slot, "Keep the terminal dark", the fonts, and the user's theme files. Every pick is saved at once (useAppearancePicks), and
// each slot says plainly whether it is the one on screen.
import { useEffect, useState } from 'react'
import type { ThemeInfo } from '@shared/ipc'
import { plainText } from '@shared/sanitize'
import type { Theme } from '@shared/theme'
import { errorMessage, getApi } from '../api'
import { PresetSwitch } from '../dashboard/PresetSwitch'
import { useUi } from '../store'
import { loadThemes, type ThemeChoice } from '../theme/themeChoice'
import { useThemeMode } from '../theme/useThemeMode'
import { FontFields } from './FontFields'
import { useAppearancePicks } from './useAppearancePicks'

type Mode = ThemeChoice['themeMode']

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)
const YOUR_OS = isMac ? 'your Mac' : 'your system'

/** Beside a slot that is not on screen: when it is (Ruling P25). */
function idleLabel(type: Theme['type'], mode: Mode): string {
  return mode === 'system' ? `Used when ${YOUR_OS} is in ${type} mode` : `Not used while the theme mode is Always ${mode}`
}

/** After a pick in a slot that is not on screen: it is saved, and why it does not show yet. */
function savedNote(type: Theme['type'], mode: Mode, inUse: Theme['type']): string {
  return mode === 'system'
    ? `Saved. ${YOUR_OS} is in ${inUse} mode, so this shows when it switches to ${type}.`
    : `Saved. The theme mode is Always ${mode}, so this is not shown yet.`
}

const MODES: Array<{ id: Mode; label: string }> = [
  { id: 'system', label: 'Follow the system' },
  { id: 'light', label: 'Always light' },
  { id: 'dark', label: 'Always dark' }
]
const isMode = (id: string): id is Mode => MODES.some((m) => m.id === id)

/** A small picture of the theme: its backdrop, a panel with two lines of text, then the accent and the three status colours. */
function Swatch({ theme }: { theme: Theme }) {
  const c = theme.colors
  // Theme colours are checked hex values (main validated every user file), so they are safe as inline styles.
  return (
    <span className="theme-swatch" aria-hidden="true" style={{ background: c.backdrop }}>
      <span className="theme-swatch-panel" style={{ background: c.background, borderColor: c.border }}>
        <span className="theme-swatch-line" style={{ background: c.text }} />
        <span className="theme-swatch-line is-short" style={{ background: c.textMuted }} />
        <span className="theme-swatch-dots">
          {[c.accent, c.success, c.warning, c.info].map((color, i) => (
            <i key={i} style={{ background: color }} />
          ))}
        </span>
      </span>
    </span>
  )
}

function Warnings({ id, problems }: { id?: string; problems: readonly string[] }) {
  if (problems.length === 0) return null
  return (
    <span id={id} className="theme-warnings">
      {problems.map((p) => (
        <span key={p} className="theme-warning">
          {plainText(p)}
        </span>
      ))}
    </span>
  )
}

interface SlotProps {
  type: Theme['type']
  value: string
  themes: readonly Theme[]
  warnings: ReadonlyMap<string, string[]>
  /** This slot's theme is the one on screen. */
  inUse: boolean
  /** Beside the label when the slot is not in use. */
  idle: string
  /** After a pick here while the slot is not in use: the note shown with "Use it now". */
  saved: string | null
  onUseNow(): void
  onPick(id: string): void
}

/** One slot's picker: only themes of the slot's type (§6b item 4). A saved id that is gone stays chosen, marked. */
function ThemeSlot({ type, value, themes, warnings, inUse, idle, saved, onUseNow, onPick }: SlotProps) {
  const legend = type === 'light' ? 'Light theme' : 'Dark theme'
  const options = themes.filter((t) => t.type === type)
  const missing = !options.some((t) => t.id === value)
  return (
    <fieldset className="theme-slot">
      <legend>{legend}</legend>
      <p className="theme-slot-state">{inUse ? <span className="theme-in-use">In use now</span> : <span className="muted small">{idle}</span>}</p>
      {saved !== null && (
        <p className="theme-slot-note small">
          <span>{saved}</span>
          <button type="button" className="btn btn-small" onClick={onUseNow}>
            Use it now
          </button>
        </p>
      )}
      <div className="theme-cards">
        {options.map((t) => {
          const problems = warnings.get(t.id) ?? []
          const warnId = `theme-warn-${type}-${t.id}`
          return (
            <label key={t.id} className={`theme-card${t.id === value ? ' is-on' : ''}`}>
              <input
                type="radio"
                name={`theme-${type}`}
                value={t.id}
                checked={t.id === value}
                onChange={() => onPick(t.id)}
                aria-label={plainText(t.name)}
                {...(problems.length > 0 && { 'aria-describedby': warnId })}
              />
              <Swatch theme={t} />
              <span className="theme-card-name">{plainText(t.name)}</span>
              <Warnings id={warnId} problems={problems} />
            </label>
          )
        })}
        {missing && (
          <label className="theme-card is-on is-missing">
            <input type="radio" name={`theme-${type}`} value={value} checked readOnly aria-label={`${value} (not found)`} />
            <span className="theme-card-name">{value}</span>
            <span className="muted small">Not found. The built-in {type} theme is used.</span>
          </label>
        )}
      </div>
    </fieldset>
  )
}

/** Type, author, licence and source, as plain text: these come from the file, so the source is never a link. */
function details(info: ThemeInfo): string {
  const parts = [
    info.type === undefined ? null : info.type === 'light' ? 'Light' : 'Dark',
    info.author ? `by ${plainText(info.author)}` : null,
    info.license ? plainText(info.license) : null,
    info.source ? plainText(info.source) : null
  ]
  return parts.filter((p): p is string => p !== null && p !== '').join(' · ')
}

function ThemeRow({ info }: { info: ThemeInfo }) {
  const file = info.file === undefined ? null : plainText(info.file)
  const line = details(info)
  return (
    <li className="theme-file">
      <div className="theme-file-head">
        {info.name !== info.file && <strong>{plainText(info.name)}</strong>}
        {file !== null && <code>{file}</code>}
      </div>
      {line !== '' && <p className="muted small theme-file-meta">{line}</p>}
      {/* With its theme, the problems are warnings that still let it load; without, the reason it does not. */}
      {info.theme ? (
        <Warnings problems={info.problems} />
      ) : (
        info.problems.map((p) => (
          <p key={p} className="inline-error theme-file-reason">
            {plainText(p)}
          </p>
        ))
      )}
    </li>
  )
}

export function AppearanceSection() {
  const themes = useUi((s) => s.themes)
  const osDark = useThemeMode()
  const picks = useAppearancePicks()
  const { choice } = picks
  /** The slot picked in last, for its "Use it now" while it is not on screen; a mode pick or Undo clears it. */
  const [pickedIn, setPickedIn] = useState<Theme['type'] | null>(null)
  /** The last list from main, invalid files included; null until it arrives. */
  const [infos, setInfos] = useState<ThemeInfo[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  // Every visit lists the folder again, so files added or edited by hand show up.
  useEffect(() => {
    let live = true
    loadThemes()
      .then((list) => live && setInfos(list))
      .catch((err: unknown) => live && setResult({ ok: false, text: errorMessage(err) }))
    return () => {
      live = false
    }
  }, [])

  async function importTheme(): Promise<void> {
    setBusy(true)
    setResult(null)
    try {
      const r = await getApi().themes.import()
      if (r.ok) {
        const list = await loadThemes()
        setInfos(list)
        const name = list.find((i) => i.origin === 'user' && i.theme?.id === r.id)?.name ?? r.id
        setResult({ ok: true, text: `Imported ${plainText(name)}.` })
      } else if (!r.cancelled) {
        setResult({ ok: false, text: plainText(r.reason) })
      }
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) })
    } finally {
      setBusy(false)
    }
  }

  async function openFolder(): Promise<void> {
    setResult(null)
    try {
      await getApi().themes.openFolder()
    } catch (err) {
      setResult({ ok: false, text: errorMessage(err) })
    }
  }

  const inUse: Theme['type'] = choice.themeMode === 'system' ? (osDark ? 'dark' : 'light') : choice.themeMode
  const pickTheme = (type: Theme['type'], id: string): void => {
    picks.pick(type === 'light' ? { themeLight: id } : { themeDark: id })
    setPickedIn(type)
  }
  const pickMode = (mode: Mode): void => {
    picks.pick({ themeMode: mode })
    setPickedIn(null)
  }
  const slot = (type: Theme['type']) => ({
    type,
    value: type === 'light' ? choice.themeLight : choice.themeDark,
    themes,
    inUse: type === inUse,
    idle: idleLabel(type, choice.themeMode),
    saved: pickedIn === type && type !== inUse ? savedNote(type, choice.themeMode, inUse) : null,
    // The theme mode that shows this slot: Always light or Always dark.
    onUseNow: () => pickMode(type),
    onPick: (id: string) => pickTheme(type, id)
  })
  // Every user entry names its file, except the closing note when the folder held more files than are listed.
  const user = (infos ?? []).filter((i) => i.origin === 'user' && i.file !== undefined)
  const notes = (infos ?? []).filter((i) => i.origin === 'user' && i.file === undefined)
  const builtins = (infos ?? []).filter((i) => i.origin === 'builtin')
  const warnings = new Map(user.flatMap((i) => (i.theme && i.problems.length > 0 ? [[i.theme.id, i.problems] as const] : [])))

  return (
    <section className="settings-section" aria-labelledby="settings-appearance">
      <h2 id="settings-appearance">Appearance</h2>
      <div className="appearance-bar">
        <div className="appearance-head">
        <p className="muted small">Each pick is saved at once.</p>
        <button
          type="button"
          className="btn btn-small"
          disabled={!picks.canUndo}
          onClick={() => {
            picks.undo()
            setPickedIn(null)
          }}
          title="Back to the appearance before your last pick"
        >
          Undo
        </button>
      </div>
        {picks.error && (
          <p className="inline-error" role="alert">
            {picks.error}
          </p>
        )}
      </div>
      <div className="form settings-form">
        <div className="theme-mode" data-tour="themes">
          <span className="muted small">Theme mode</span>
          <PresetSwitch label="Theme mode" value={choice.themeMode} options={MODES} onChange={(id) => isMode(id) && pickMode(id)} />
        </div>
        <ThemeSlot {...slot('light')} warnings={warnings} />
        <ThemeSlot {...slot('dark')} warnings={warnings} />
        <div className="field-group">
          <label className="radio">
            <input type="checkbox" checked={choice.terminalKeepDark} onChange={(e) => picks.pick({ terminalKeepDark: e.target.checked })} />
            <span>Keep the terminal dark</span>
          </label>
          <span className="muted small">With a light theme, the terminal uses your dark theme&apos;s colours.</span>
        </div>
        <FontFields picks={picks} />

        <h3 id="settings-theme-files" className="theme-files-title">
          Theme files
        </h3>
        <p className="muted small">
          A theme is a JSON file of colours, at most 64 KB. Imported files are copied into the app&apos;s themes folder and checked again each time they load.
        </p>
        <div className="settings-actions">
          <button type="button" className="btn" disabled={busy} onClick={() => void importTheme()}>
            Import theme…
          </button>
          <button type="button" className="btn" onClick={() => void openFolder()}>
            Open themes folder
          </button>
        </div>
        {result && (
          <p className={result.ok ? 'settings-ok' : 'inline-error'} role={result.ok ? 'status' : 'alert'}>
            {result.text}
          </p>
        )}
        {infos !== null &&
          (user.length === 0 ? (
            <p className="muted small">No theme files yet.</p>
          ) : (
            <ul className="theme-files" aria-labelledby="settings-theme-files">
              {user.map((i) => (
                <ThemeRow key={i.file ?? i.id} info={i} />
              ))}
            </ul>
          ))}
        {notes.map((n) => (
          <p key={n.id} className="muted small">
            {plainText(n.name)}
          </p>
        ))}
        {builtins.length > 0 && (
          <details className="theme-builtins">
            <summary>Built-in themes ({builtins.length})</summary>
            <ul className="theme-files" aria-label="Built-in themes">
              {builtins.map((i) => (
                <ThemeRow key={i.id} info={i} />
              ))}
            </ul>
          </details>
        )}
      </div>
    </section>
  )
}
