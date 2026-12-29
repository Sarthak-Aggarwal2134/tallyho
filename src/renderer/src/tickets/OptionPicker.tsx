import { useId, useMemo, useState, type KeyboardEvent } from 'react'
import type { JiraOption } from '@shared/newTicket'

/** Up to so many a list shows; the rest is found by a word. */
const MAX_SHOWN = 50
/** From so many on there is a field to search in. */
const SEARCH_FROM = 9

/**
 * Some of many: a real field of Jira's had over 200. What is chosen stands above the list, whatever is searched for. Enter in the field
 * takes the first one that is found, and never sends anything.
 */
export function OptionPicker({ name, options, chosen, isDisabled, onChange }: { name: string; options: readonly JiraOption[]; chosen: readonly string[]; isDisabled: boolean; onChange(ids: string[]): void }) {
  const [query, setQuery] = useState('')
  const countId = useId()
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return options.filter((o) => words.every((w) => o.name.toLowerCase().includes(w)))
  }, [options, query])
  const shown = found.slice(0, MAX_SHOWN)
  const toggle = (id: string): void => onChange(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])

  function onKeyDown(e: KeyboardEvent): void {
    // With ⌘ it is the key of the dialog.
    if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.metaKey || e.ctrlKey) return
    e.preventDefault()
    const [first] = found
    if (e.repeat || query.trim() === '' || !first) return
    if (!chosen.includes(first.id)) toggle(first.id)
    setQuery('')
  }

  return (
    <fieldset className="field option-picker" disabled={isDisabled}>
      <legend>{name}</legend>
      {chosen.length > 0 && (
        <ul className="option-chosen" aria-label={`${name}: chosen`}>
          {chosen.map((id) => {
            const label = options.find((o) => o.id === id)?.name ?? id
            return (
              <li key={id}>
                <button type="button" className="option-chip" aria-label={`Remove ${label}`} title={`Remove ${label}`} onClick={() => toggle(id)}>
                  {label}
                  <span aria-hidden="true">×</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      {options.length >= SEARCH_FROM && (
        <input type="text" autoComplete="off" aria-label={`Search ${name}`} aria-describedby={countId} placeholder={`Search ${options.length}…`} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKeyDown} />
      )}
      <div className="option-list">
        {shown.map((o) => (
          <label key={o.id} className="option">
            <input type="checkbox" checked={chosen.includes(o.id)} onChange={() => toggle(o.id)} />
            <span>{o.name}</span>
          </label>
        ))}
      </div>
      <span id={countId} className="option-count" role="status">
        {found.length === 0 ? `Nothing in ${name} has these words.` : found.length > shown.length ? `${shown.length} of ${found.length} are shown. Search for the others.` : ''}
      </span>
    </fieldset>
  )
}
