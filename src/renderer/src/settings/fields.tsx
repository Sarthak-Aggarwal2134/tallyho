// The fields of Settings that belong to the form. Each knows its place, and so whether it saves by itself or waits for "Save"
// (whatWaits.ts), and says beside itself which of the two has happened.
import { useId, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from 'react'
import { selectOpenEdits, useUi } from '../store'
import { settle, takeBack } from './saveField'
import { placeId, waits, type Place } from './whatWaits'

export function FieldError({ id, text }: { id?: string; text: string | undefined }) {
  return text ? (
    <span id={id} className="inline-error field-error" role="alert">
      {text}
    </span>
  ) : null
}

/** What is to be said at this place: whether it waits, that it was saved, and why it could not be. */
export function useSaid(place: Place): { isWaiting: boolean; isSaved: boolean; refusal: string | undefined } {
  const id = placeId(place)
  const said = useUi((s) => s.settingsSaid[id])
  const isWaiting = useUi((s) => waits(place) && selectOpenEdits(s).some((p) => placeId(p) === id))
  return { isWaiting, isSaved: said?.ok === true, refusal: said?.ok === false ? said.text : undefined }
}

/** Beside a field. Its room is always kept, or what is being typed in would move when it comes. The page says "Saved" to a screen reader (Heard). */
export function SaveMark({ id, isWaiting, isSaved }: { id?: string; isWaiting: boolean; isSaved: boolean }) {
  return (
    <span className="save-mark">
      {isWaiting && (
        <span id={id} className="not-saved">
          not saved
        </span>
      )}
      {!isWaiting && isSaved && 'Saved'}
    </span>
  )
}

/** Saves a text field that saves by itself when it is left or at Enter, and takes back what was typed at Esc. Nothing for one that waits. */
export function saveKeys(place: Place): Pick<InputHTMLAttributes<HTMLInputElement>, 'onBlur' | 'onKeyDown'> {
  if (waits(place)) return {}
  return {
    onBlur: () => settle(place),
    onKeyDown: (e: KeyboardEvent) => {
      // One that ends a word, as in Japanese, is the field's.
      if (e.nativeEvent.isComposing || e.repeat) return
      if (e.key === 'Enter') settle(place)
      if (e.key === 'Escape') takeBack(place)
    }
  }
}

const ids = (...of: Array<string | false | undefined>): string | undefined => of.filter(Boolean).join(' ') || undefined

interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  place: Place
  label: ReactNode
  value: string
  error?: string | undefined
  onText(text: string): void
}

export function TextField({ place, label, error, onText, ...input }: TextFieldProps) {
  const { refusal, ...mark } = useSaid(place)
  const [markId, errorId] = [useId(), useId()]
  const problem = error ?? refusal
  return (
    <div className="save-field">
      <label className="field">
        <span>{label}</span>
        <input
          spellCheck={false}
          autoComplete="off"
          {...input}
          data-place={placeId(place)}
          onChange={(e) => onText(e.target.value)}
          aria-invalid={error !== undefined}
          aria-describedby={ids(mark.isWaiting && markId, problem !== undefined && errorId)}
          {...saveKeys(place)}
        />
      </label>
      <SaveMark id={markId} {...mark} />
      <FieldError id={errorId} text={problem} />
    </div>
  )
}

/** A menu that saves with the choice. `children` say more about it, and are read with it. */
export function ChoiceField<T extends string>({ place, label, value, choices, onChoose, children }: { place: Place; label: string; value: T; choices: ReadonlyArray<readonly [T, string]>; onChoose(value: T): void; children?: ReactNode }) {
  const { refusal, ...mark } = useSaid(place)
  const [markId, moreId, errorId] = [useId(), useId(), useId()]
  return (
    <div className="save-field">
      <label className="field">
        <span>{label}</span>
        <select
          value={value}
          data-place={placeId(place)}
          onChange={(e) => {
            const chosen = choices.find(([choice]) => choice === e.target.value)
            if (!chosen) return
            onChoose(chosen[0])
            settle(place, true)
          }}
          aria-describedby={ids(children !== undefined && moreId, mark.isWaiting && markId, refusal !== undefined && errorId)}
        >
          {choices.map(([choice, words]) => (
            <option key={choice} value={choice}>
              {words}
            </option>
          ))}
        </select>
      </label>
      <SaveMark id={markId} {...mark} />
      {children !== undefined && (
        <span id={moreId} className="muted small">
          {children}
        </span>
      )}
      <FieldError id={errorId} text={refusal} />
    </div>
  )
}

/** A checkbox. `children` say more about it, and are read with it. */
export function CheckField({ place, label, checked, onCheck, children }: { place: Place; label: string; checked: boolean; onCheck(checked: boolean): void; children?: ReactNode }) {
  const { refusal, ...mark } = useSaid(place)
  const [markId, moreId, errorId] = [useId(), useId(), useId()]
  return (
    <div className="save-field">
      <label className="radio">
        <input
          type="checkbox"
          checked={checked}
          data-place={placeId(place)}
          onChange={(e) => {
            onCheck(e.target.checked)
            settle(place, true)
          }}
          aria-describedby={ids(children !== undefined && moreId, mark.isWaiting && markId, refusal !== undefined && errorId)}
        />
        <span>{label}</span>
      </label>
      <SaveMark id={markId} {...mark} />
      {children !== undefined && (
        <span id={moreId} className="muted small">
          {children}
        </span>
      )}
      <FieldError id={errorId} text={refusal} />
    </div>
  )
}
