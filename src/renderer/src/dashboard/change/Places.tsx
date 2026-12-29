import { useContext, useMemo, useRef, type JSX } from 'react'
import type { CheckedPlace } from '@shared/changePicture'
import { plainText } from '@shared/sanitize'
import { Icon } from '../../shell/Icon'
import { Some } from '../../shell/Some'
import { FileChip } from '../why/FileChip'
import { useArrival, useNewcomers } from './arrive'
import { EFFECT, Files, Fold, From, functionsText } from './parts'

/** So many places before "Show all". */
const FIRST_PLACES = 12

/** The same place says something else after a while: then it is still the same card. */
function named(places: readonly CheckedPlace[]): Array<{ key: string; place: CheckedPlace; at: number }> {
  const times = new Map<string, number>()
  return places.map((place, at) => {
    const name = `${place.place}\n${place.file ?? ''}`
    const n = times.get(name) ?? 0
    times.set(name, n + 1)
    return { key: `${name}\n${n}`, place, at }
  })
}

function Place({ place, at, isNew, isLit, isJoined }: { place: CheckedPlace; at: number; isNew: boolean; isLit: boolean; isJoined: boolean }): JSX.Element {
  const { base, onError } = useContext(Files)
  const card = useRef<HTMLLIElement>(null)
  useArrival(card, `${place.effect}\n${place.what}`, isNew)
  const { word, icon } = EFFECT[place.effect]
  const evidence = plainText(place.evidence ?? '')
  const from =
    place.cards.length > 0 ? <From paths={place.cards} /> : <span className="change-from">{place.isFromUnchanged ? `From ${plainText(place.from ?? '')}, which git does not list as changed` : 'From the change as a whole'}</span>
  return (
    <li ref={card} data-place={at} className={`place is-${place.effect}${isLit ? ' is-lit' : ''}${isJoined ? ' is-joined' : ''}`}>
      <span className={`effect is-${place.effect}`}>
        <Icon name={icon} size={15} strokeWidth={2} />
        {word}
      </span>
      <h3>{plainText(place.place)}</h3>
      <p className="place-what">{plainText(place.what)}</p>
      {/* Where a line says it, only for a screen reader. */}
      {from}
      {(evidence || place.file !== undefined || place.functions.length > 0) && (
        <Fold label={evidence ? 'How Claude knows' : 'Where it is'}>
          {evidence && <p className="card-why">{evidence}</p>}
          {place.file !== undefined && <FileChip link={{ kind: 'file', path: place.file, ...(place.line !== undefined && { line: place.line }) }} base={base} onError={onError} />}
          {place.functions.length > 0 && <p className="card-why">The code graph finds there: {functionsText(place.functions)}</p>}
        </Fold>
      )}
      {!evidence && <p className="card-none">Claude does not say how it knows.</p>}
    </li>
  )
}

/** The places that Claude looked at, those that need the user first. `isLit` and `joined` come from the scene above. */
export function Places({ checked, isLit = () => true, joined = 0, label = 'Checked by Claude' }: { checked: readonly CheckedPlace[] | null; isLit?: (at: number) => boolean; joined?: number; label?: string }): JSX.Element {
  const list = useMemo(() => named(checked ?? []), [checked])
  const isNew = useNewcomers(useMemo(() => list.map((p) => p.key), [list]))
  if (checked === null) return <p className="change-none">Claude has not looked yet at what this affects.</p>
  if (checked.length === 0) return <p className="change-none">Claude looked, and found nothing that this affects.</p>
  return (
    <Some list={list} first={FIRST_PLACES} className="places" label={label} more={`Show all ${list.length} places`}>
      {({ key, place, at }) => <Place key={key} place={place} at={at} isNew={isNew(key)} isLit={isLit(at)} isJoined={at < joined} />}
    </Some>
  )
}
