import { useId, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { EFFORTS, isEffort, modelError, modelLabel, MODELS, OWN_CHOICE, type Effort } from '@shared/modelChoice'

/** As a form holds it: '' for Claude Code's own choice, and a model's name as it is typed. */
export interface ModelForm {
  model: string
  effort: Effort | ''
}

/** No model's name: it does not begin with a letter or digit. */
const OTHER = '__other__'

interface Props {
  value: ModelForm
  /** `isTyping` while the name of a model is not finished: from "Another model…" on, which gives an empty one. */
  onChange(patch: Partial<ModelForm>, isTyping: boolean): void
  /** Follows both labels. */
  of?: string
  /** What stands beside the two menus. */
  beside?: Record<'model' | 'effort', ReactNode>
  /** More for the field with the name of a model. */
  nameKeys?: Pick<InputHTMLAttributes<HTMLInputElement>, 'onBlur' | 'onKeyDown'>
}

/** The model and the effort for Claude Code, in the Start window and in Settings. */
export function ModelFields({ value, onChange, of = '', beside, nameKeys }: Props) {
  /** What was last typed into the field for another name. It stays for a name that the menu has too, on the way to a longer one. */
  const [typed, setTyped] = useState<string | null>(null)
  const errorId = useId()
  const isListed = value.model === '' || (MODELS as readonly string[]).includes(value.model)
  const isTyped = !isListed || typed === value.model
  const error = modelError(value.model)
  const type = (model: string): void => {
    setTyped(model)
    onChange({ model }, true)
  }
  return (
    <div className="model-fields">
      <div className="save-field">
        <label className="field">
          <span>{`Model${of}`}</span>
          <select
            value={isTyped ? OTHER : value.model}
            onChange={(e) => {
              if (e.target.value === OTHER) return type('')
              setTyped(null)
              onChange({ model: e.target.value }, false)
            }}
          >
            <option value="">{OWN_CHOICE}</option>
            {MODELS.map((m) => (
              <option key={m} value={m}>
                {modelLabel(m)}
              </option>
            ))}
            <option value={OTHER}>Another model…</option>
          </select>
        </label>
        {beside?.model}
      </div>
      <div className="save-field">
        <label className="field">
          <span>{`Effort${of}`}</span>
          <select value={value.effort} onChange={(e) => onChange({ effort: isEffort(e.target.value) ? e.target.value : '' }, false)}>
            <option value="">{OWN_CHOICE}</option>
            {EFFORTS.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>
        {beside?.effort}
      </div>
      {isTyped && (
        <label className="field model-name">
          <span>Model name</span>
          <input value={value.model} required onChange={(e) => type(e.target.value)} placeholder="claude-opus-5-6" spellCheck={false} autoComplete="off" aria-invalid={error !== undefined} aria-describedby={error && errorId} {...nameKeys} />
        </label>
      )}
      {error && (
        <span id={errorId} className="inline-error field-error" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}
