// The top of Settings, which stays in sight: the title, and below it either the rule of what saves by itself, or what is not saved yet
// with "Save" and "Discard". Both take the same room, so that nothing on the page moves when the first letter is typed.
import { useEffect, useRef, useState } from 'react'
import { selectOpenEdits, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { SAVE_KEYS, SAVE_SHORTCUT } from '../shell/shortcuts'
import { FieldError } from './fields'
import { discardWaiting, forgetRefusal, saveWaiting, settleAll, WAITING } from './saveField'
import { toForm, validate, type SettingsForm } from './settingsForm'
import { errorAt, namesOf, placeId, waits, type Place } from './whatWaits'

/** More names than this open in a list. */
const MAX_NAMES = 3

interface Waiting {
  name: string
  /** Where a press on the name leads. */
  place: Place
  isWrong: boolean
}

/** What waits, by its names, those that cannot be saved as they are first. */
function waitingNow(edits: readonly Place[], form: SettingsForm): Waiting[] {
  const errors = validate(form)
  const isWrong = (p: Place): boolean => errorAt(errors, form, p) !== undefined
  const names = namesOf(edits.filter(waits), form).map(({ name, places }) => ({ name, place: places.find(isWrong) ?? places[0]!, isWrong: places.some(isWrong) }))
  return [...names.filter((n) => n.isWrong), ...names.filter((n) => !n.isWrong)]
}

function focusOn(place: Place): void {
  const at = [...document.querySelectorAll<HTMLElement>('.settings [data-place]')].find((el) => el.dataset['place'] === placeId(place))
  // A group, such as the tools: what is wrong in it, what is chosen, or its first.
  const inside = at?.matches('fieldset') ? ['[aria-invalid="true"]', 'input:checked', 'input', 'button'].map((s) => at.querySelector<HTMLElement>(s)).find((el) => el !== null) : at
  inside?.focus()
}

/** Opens Settings with the keyboard in one of its fields. */
export function openSettingsField(place: Place): void {
  useUi.getState().setView('settings')
  setTimeout(() => focusOn(place), 0)
}

let pressSave: (() => void) | null = null
/** ⌘S while Settings is open. */
export const saveSettingsPage = (): void => pressSave?.()

/** `onGo` puts the field on the page, where it is not always. */
export function SettingsTop({ onGo }: { onGo(place: Place): void }) {
  const settings = useUi((s) => s.settings)
  const draft = useUi((s) => s.settingsDraft)
  const refusal = useUi((s) => s.settingsSaid[WAITING])
  const ways = useUi((s) => s.settingsWays)
  const waiting = settings ? waitingNow(selectOpenEdits({ settings, settingsDraft: draft, settingsWays: ways }), draft ?? toForm(settings)) : []
  const hasSome = waiting.length > 0
  const wrong = waiting.find((w) => w.isWrong)
  const [isOpen, setOpen] = useState(false)
  const title = useRef<HTMLHeadingElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  /** Who had the keyboard before the bar, once a button of the bar was pressed that goes with it. */
  const before = useRef<Element | null>(null)
  const isHandedOn = useRef(false)

  const go = (place: Place): void => {
    setOpen(false)
    onGo(place)
    focusOn(place)
  }
  const save = (): void => {
    if (wrong) return go(wrong.place)
    void saveWaiting()
  }
  useEffect(() => {
    pressSave = () => {
      settleAll()
      save()
    }
    return () => void (pressSave = null)
  })
  useEffect(() => {
    if (hasSome) return
    setOpen(false)
    forgetRefusal()
    if (isHandedOn.current && document.activeElement === document.body) (before.current?.isConnected ? (before.current as HTMLElement) : title.current)?.focus({ preventScroll: true })
    isHandedOn.current = false
  }, [hasSome])

  const nameButton = ({ name, place, isWrong }: Waiting) => (
    <>
      <button type="button" className="settings-name" title={name} onClick={() => go(place)}>
        {name}
      </button>
      {isWrong && ' (not valid)'}
    </>
  )
  const shown = waiting.slice(0, MAX_NAMES)
  const others = waiting.slice(MAX_NAMES)
  return (
    <header className="settings-top" data-tour="settings-save">
      <h1 ref={title} className="dash-title" tabIndex={-1}>
        Settings
      </h1>
      {hasSome ? (
        <div
          className="settings-bar"
          role="region"
          aria-label="Not saved yet"
          onFocus={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget)) before.current = e.relatedTarget
          }}
          onBlur={(e) => {
            if (e.relatedTarget !== null && !e.currentTarget.contains(e.relatedTarget)) setOpen(false)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Escape' || !isOpen) return
            setOpen(false)
            more.current?.focus()
          }}
        >
          <p id="settings-names" className="settings-names">
            Not saved yet:{' '}
            {shown.map((w, i) => (
              <span key={w.name}>
                {i > 0 && ', '}
                {nameButton(w)}
              </span>
            ))}
            {others.length > 0 && (
              <>
                {' and '}
                <button ref={more} type="button" className="settings-name" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
                  {others.length} more
                </button>
              </>
            )}
          </p>
          <div className="settings-bar-actions">
            <button
              type="button"
              className="btn btn-primary btn-small"
              aria-disabled={wrong !== undefined}
              aria-describedby={wrong && 'settings-names'}
              aria-keyshortcuts={SAVE_KEYS}
              title={wrong ? `Not yet: ${wrong.name} is not valid` : `Save (${SAVE_SHORTCUT})`}
              onKeyDown={noRepeat}
              onClick={() => {
                isHandedOn.current = true
                save()
              }}
            >
              Save
            </button>
            <button
              type="button"
              className="btn btn-small"
              onKeyDown={noRepeat}
              onClick={() => {
                isHandedOn.current = true
                void discardWaiting()
              }}
            >
              Discard
            </button>
          </div>
          {isOpen && others.length > 0 && (
            <ul className="settings-others">
              {others.map((w) => (
                <li key={w.name}>{nameButton(w)}</li>
              ))}
            </ul>
          )}
          {refusal && !isOpen && (
            <div className="settings-refusal">
              <FieldError text={refusal.text} />
            </div>
          )}
        </div>
      ) : (
        <p className="settings-rule muted small">What changes how Claude works, or what runs on your Mac, waits for Save. Everything else saves by itself.</p>
      )}
    </header>
  )
}
