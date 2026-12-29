// One situation: what somebody does, what is kept, sent back and shown, and where that holds. The app builds all of it from the fields of the row.
import { useId, useRef, type JSX, type ReactNode } from 'react'
import { LAYER_NAME, layersOf, MARKS, trueOf, trueWords, type LayerName, type Mark, type PeoplePlace, type PeopleRow, type Surface } from '@shared/people'
import { fileNameOf } from '@shared/changePicture'
import { plainText } from '@shared/sanitize'
import { noRepeat } from '../../../terminal/presses'
import { clock } from '../../../util/time'
import { useToTerminal } from '../useToTerminal'
import { facts, isOther, quotedWords, says } from './peopleWords'
import { atOf, type TicketPeople } from './usePeople'

const MARK_WORDS: Record<Mark, string> = { right: 'This is right', 'not so': 'Not so', 'not clear': 'Not clear' }
const YOU_SAID: Record<Mark, string> = { right: 'You said this is right', 'not so': 'You said this is not so', 'not clear': 'You said this is not clear' }

export interface RowProps {
  ticketId: string
  people: TicketPeople
  list: number
  row: PeopleRow
  surfaces: readonly Surface[]
  at: number
  /** Everything of it is there: its places, why, and the answers. */
  isOpen: boolean
  /** A later change touched a file that it was read from, or did not. Undefined: the code is the same, or nobody can tell. */
  isTouched?: boolean | undefined
  /** It was read from another code than that of now, whatever its files say. */
  isBefore?: boolean
  /** One of a list that is over: nothing of it can be pressed but its places. */
  isPast?: boolean
  onOpen(isOpen: boolean): void
  onPlace(place: PeoplePlace): void
}

function Line({ name, place, children, className }: { name: string; place?: ReactNode; children: ReactNode; className?: string }): JSX.Element {
  return (
    <div className={`people-line${className ? ` ${className}` : ''}`}>
      <dt>{name}</dt>
      <dd dir="auto">{children}</dd>
      {place && <dd className="people-at">{place}</dd>}
    </div>
  )
}

export function PeopleRowCard({ ticketId, people, list, row, surfaces, at, isOpen, isTouched, isBefore = false, isPast = false, onOpen, onPlace }: RowProps): JSX.Element {
  const id = useId()
  const card = useRef<HTMLLIElement>(null)
  const of = trueOf(row, surfaces)
  const { text, note } = trueWords(of)
  const isRight = row.mark?.is === 'right'
  const order = layersOf(row)
  // What was not read, and why, is of the whole row.
  const lines = isOpen ? order : order.filter((l) => row[l].is === 'read' || isOther(row[l], row.then?.[l]))
  const example = [row.example.in, row.example.out].map((t) => plainText(t ?? ''))
  const line = (l: LayerName): JSX.Element => {
    const its = row[l]
    const then = row.then?.[l]
    const surface = its.is === 'read' && its.surface !== undefined ? plainText(its.surface) : ''
    const place = isOpen && its.is === 'read' ? its.place ? <PlaceButton place={its.place} onPlace={onPlace} /> : <span>place not found</span> : undefined
    return (
      <Line key={l} name={LAYER_NAME[l]} place={place} {...(its.is !== 'read' && { className: 'is-unread' })}>
        {isOther(its, then) && (
          <span className="people-then">
            <span className="people-when">then:</span> {says(then!)}
          </span>
        )}
        <span className={isOther(its, then) ? 'people-now' : undefined}>
          {isOther(its, then) && <span className="people-when">now: </span>}
          {says(its)}
          {surface !== '' && <span className="people-by">, by {surface}</span>}
        </span>
      </Line>
    )
  }
  const state = [
    ...(row.toldAt === undefined ? [] : [`Told Claude, ${clock(row.toldAt)}`]),
    ...(row.mark ? [YOU_SAID[row.mark.is]] : []),
    ...(isBefore ? [`Read at ${clock(row.readAt)}, before the last change`] : [])
  ]
  const isFolded = isRight && !isOpen
  return (
    <li ref={card} className={`people-row${isFolded ? ' is-right' : ''}${isOpen ? ' is-open' : ''}`}>
      <div className="people-head">
        <span className="people-number" aria-hidden="true">
          {at}
        </span>
        <h3>
          <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => onOpen(!isOpen)}>
            <span dir="auto">{plainText(row.situation)}</span>
          </button>
        </h3>
        {state.length > 0 && (
          <span className="people-state" title={row.toldAt === undefined ? undefined : 'It was put into the terminal then. The app cannot see whether you sent it.'}>
            {state.join(' · ')}
          </span>
        )}
      </div>
      <div id={id} className="people-body" hidden={isFolded}>
        <dl>
          {example[0] !== '' && (
            <Line name="For example">
              {example[0]}
              {isOpen && example[1] !== '' && <span className="people-out">what comes out: {example[1]}</span>}
            </Line>
          )}
          {lines.map(line)}
          {isOpen && row.why !== undefined && <Line name="Why">{plainText(row.why)}</Line>}
          <Line name="True of" className="is-true">
            <span className={`people-true${of.is === 'tests' || of.is === 'unknown' ? ' is-narrow' : ''}`}>{text}</span>
            {(note !== undefined || of.is !== 'service') && (
              <span className="people-by">
                {note}
                {of.is !== 'service' && of.isSaid && (
                  <>
                    {note !== undefined && ' '}You said whose it is.{' '}
                    {!isPast && (
                      <button type="button" className="people-link" onClick={() => people.whose(list, of.surface ?? '', null)}>
                        Take it back
                      </button>
                    )}
                  </>
                )}
              </span>
            )}
          </Line>
        </dl>
        {row.terms.length > 0 && (
          <p className="people-terms">
            {row.terms.map(({ word, means }) => (
              <span key={word}>
                <b>{plainText(word)}</b>: {plainText(means)}
              </span>
            ))}
          </p>
        )}
        {isTouched === true && <p className="people-old">Its code has changed, this may be old.</p>}
        {isTouched === false && isBefore && isOpen && <p className="people-fact">None of the files it was read from has changed. This can still be old.</p>}
        {row.isSame && (
          <p className={row.toldAt === undefined ? 'people-fact' : 'people-old'}>
            {row.toldAt === undefined ? `Looked again at ${clock(row.readAt)}: the same as before, Claude says.` : `Claude was told of this at ${clock(row.toldAt)}, and at ${clock(row.readAt)} it was the same as before.`}
          </p>
        )}
        {isOpen && (
          <>
            {quotedWords(row).map((words) => (
              <p key={words} className="people-fact">
                {words}
              </p>
            ))}
            <p className="people-fact">{facts(row).join(' · ')}</p>
          </>
        )}
        {isOpen && !isPast && <Answers ticketId={ticketId} people={people} list={list} row={row} card={card} />}
      </div>
    </li>
  )
}

function PlaceButton({ place, onPlace }: { place: PeoplePlace; onPlace(place: PeoplePlace): void }): JSX.Element {
  const whole = plainText(place.file)
  const line = place.line === undefined ? '' : `:${place.line}`
  return (
    <button type="button" className="people-place" title={`Open ${whole}${line}`} onClick={() => onPlace(place)}>
      {plainText(fileNameOf(place.file))}
      {line}
    </button>
  )
}

function Answers({ ticketId, people, list, row, card }: Pick<RowProps, 'ticketId' | 'people' | 'list' | 'row'> & { card: React.RefObject<HTMLLIElement | null> }): JSX.Element {
  const at = atOf(list, row)
  const { press, isBusy, said, canAsk, isRunning, isStarting } = useToTerminal(ticketId, card, () => people.toClaude(at), 'It is in the terminal. Write there what you want instead, then press Enter.')
  return (
    <div className="people-answers">
      <div role="group" aria-label="Your word on this situation">
        {MARKS.map((m) => (
          <button key={m} type="button" className="btn btn-small" aria-pressed={row.mark?.is === m} onClick={() => people.mark(at, row.mark?.is === m ? null : m)}>
            {MARK_WORDS[m]}
          </button>
        ))}
      </div>
      <p role={said?.ok === false ? 'alert' : 'status'} className={said?.ok === false ? 'inline-error small' : undefined}>
        {said ? said.words : canAsk ? '' : 'Start the ticket to tell Claude.'}
      </p>
      {canAsk && (
        <button type="button" className={`btn btn-small${row.toldAt === undefined ? ' btn-primary' : ''}`} disabled={isBusy || isStarting} onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && press()}>
          {isBusy ? 'One moment…' : isRunning ? 'Tell Claude' : 'Resume and tell Claude'}
        </button>
      )}
    </div>
  )
}
