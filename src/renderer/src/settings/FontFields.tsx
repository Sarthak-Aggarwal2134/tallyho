// Settings → Appearance: the font for code, the font for all other text, and the size of the terminal's text. Each pick is saved at once,
// with the Undo of the themes (useAppearancePicks).
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CODE_FONTS, codeFontStack, MENLO, TERMINAL_FONT_SIZE, TEXT_FONTS, textFontStack } from '@shared/fonts'
import { errorMessage } from '../api'
import { installedFonts, isInstalled } from '../theme/fonts'
import type { AppearancePicks } from './useAppearancePicks'

const KINDS = {
  code: {
    legend: 'Code font',
    help: 'For the terminal, keys, times, labels and code.',
    offered: CODE_FONTS as readonly string[],
    stack: codeFontStack,
    sample: 'a != b => 0O 1lI',
    list: 'Code fonts on this Mac',
    instead: `${MENLO} is used.`
  },
  text: {
    legend: 'Text font',
    help: 'For everything else.',
    offered: TEXT_FONTS as readonly string[],
    stack: textFontStack,
    sample: 'Retry 12 payments',
    list: 'Text fonts on this Mac',
    instead: 'The font of the system is used.'
  }
} as const

const OTHER = 'Other font on this Mac…'

/** The fonts of this Mac: which ones there are is asked only once somebody wants to know. */
function InstalledFonts({ kind, value, onPick }: { kind: 'code' | 'text'; value: string; onPick(name: string): void }) {
  const { list, offered } = KINDS[kind]
  const [names, setNames] = useState<string[] | null>(null)
  const [isBusy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const selectRef = useRef<HTMLSelectElement>(null)
  const noneRef = useRef<HTMLParagraphElement>(null)
  const errorId = useId()

  async function ask(): Promise<void> {
    if (isBusy) return
    setBusy(true)
    setError(null)
    try {
      setNames((await installedFonts(kind)).filter((name) => !offered.includes(name)))
    } catch (err) {
      setError(`The fonts on this Mac could not be read: ${errorMessage(err)}`)
    } finally {
      setBusy(false)
    }
  }
  // The button that was pressed is gone, and what came stands for it.
  useEffect(() => {
    if (document.activeElement === document.body || document.activeElement === null) (selectRef.current ?? noneRef.current)?.focus()
  }, [names])

  if (names !== null && names.length === 0)
    return (
      <p ref={noneRef} className="muted small" tabIndex={-1}>
        No other font for this was found on this Mac.
      </p>
    )
  if (names !== null)
    return (
      <label className="field font-installed">
        <span>{list}</span>
        <select ref={selectRef} value={names.includes(value) ? value : ''} onChange={(e) => e.target.value !== '' && onPick(e.target.value)}>
          <option value="">Choose a font</option>
          {names.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
    )
  return (
    <div className="field-group">
      <button type="button" className="btn btn-small font-other" aria-disabled={isBusy} aria-describedby={error ? errorId : undefined} onClick={() => void ask()}>
        {OTHER}
      </button>
      {error && (
        <p id={errorId} className="inline-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

function FontField({ kind, value, onPick }: { kind: 'code' | 'text'; value: string; onPick(name: string): void }) {
  const { legend, help, offered, stack, sample, instead } = KINDS[kind]
  // Measured once for each name: the Mac does not lose a font while somebody looks.
  const isGone = useMemo(() => !isInstalled(value), [value])
  const names = offered.includes(value) ? offered : [...offered, value]
  const [helpId, goneId] = [useId(), useId()]
  return (
    <fieldset className="theme-slot" aria-describedby={helpId} data-tour={kind === 'code' ? 'fonts' : undefined}>
      <legend>{legend}</legend>
      <p id={helpId} className="muted small">
        {help}
      </p>
      <div className="theme-cards font-cards">
        {names.map((name) => {
          const gone = name === value && isGone
          return (
            <label key={name} className={`theme-card${name === value ? ' is-on' : ''}`}>
              <input type="radio" name={`font-${kind}`} value={name} checked={name === value} onChange={() => onPick(name)} aria-label={gone ? `${name} (not installed)` : name} aria-describedby={gone ? goneId : undefined} />
              <span className="theme-card-name">{name}</span>
              <span className="font-sample" aria-hidden="true" style={{ fontFamily: stack(name) }}>
                {sample}
              </span>
              {gone && (
                <span id={goneId} className="muted small">
                  Not installed. {instead}
                </span>
              )}
            </label>
          )
        })}
      </div>
      <InstalledFonts kind={kind} value={value} onPick={onPick} />
    </fieldset>
  )
}

const SIZES = Array.from({ length: TERMINAL_FONT_SIZE.max - TERMINAL_FONT_SIZE.min + 1 }, (_, i) => TERMINAL_FONT_SIZE.min + i)

export function FontFields({ picks: { choice, pick } }: { picks: AppearancePicks }) {
  return (
    <>
      <FontField kind="code" value={choice.codeFont} onPick={(codeFont) => pick({ codeFont })} />
      <FontField kind="text" value={choice.textFont} onPick={(textFont) => pick({ textFont })} />
      <div className="font-size">
        <label className="field">
          <span>Terminal text size</span>
          <select value={choice.terminalFontSize} onChange={(e) => pick({ terminalFontSize: Number(e.target.value) })}>
            {SIZES.map((size) => (
              <option key={size} value={size}>
                {size} px
              </option>
            ))}
          </select>
        </label>
        <span className="font-sample" aria-hidden="true" style={{ fontFamily: codeFontStack(choice.codeFont), fontSize: choice.terminalFontSize }}>
          {KINDS.code.sample}
        </span>
      </div>
    </>
  )
}
