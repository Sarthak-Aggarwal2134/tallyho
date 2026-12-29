// The list of "What people get", in the place of the files and lines. Nothing in it is green, and nowhere stands that all is well: it is a sample.
import { useCallback, useEffect, useLayoutEffect, useRef, type JSX } from 'react'
import { toAsk, type PeoplePlace, type PeopleReading, type PeopleRow } from '@shared/people'
import { plainText } from '@shared/sanitize'
import { clock } from '../../../util/time'
import { CostButton, COSTS } from '../../RunButtons'
import { Running } from './PeopleBand'
import { PeopleRowCard } from './PeopleRowCard'
import { againWords, beforeWords, gaps, lookedWords, NOT_RUN, PEOPLE, sampleWords, situations, touchedWords } from './peopleWords'
import { keyOf, oldestOf, see, useSeen, type TicketPeople } from './usePeople'

/** So many stand there at first. */
const FIRST = 3

export function PeopleList({ ticketId, people, onBack, onPlace }: { ticketId: string; people: TicketPeople; onBack(): void; onPlace(place: PeoplePlace): void }): JSX.Element | null {
  const { state, isAsking, follow, again, stop, whose } = people
  const seen = useSeen(ticketId)
  const scroller = useRef<HTMLDivElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const top = useRef(seen.top)
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = top.current
    heading.current?.focus({ preventScroll: true })
  }, [])
  // Kept only when the list goes: with each step of it all rows would be drawn again.
  useEffect(() => () => see(ticketId, { top: top.current }), [ticketId])
  const onGone = useCallback(() => heading.current?.focus({ preventScroll: true }), [])
  const now = state?.now
  if (!state || !now) return null
  const { rows, readAt, look } = now
  const shown = seen.hasAll ? rows : rows.slice(0, FIRST)
  const more = rows.length - shown.length
  const asked = toAsk(now)
  const before = state.again?.before.length ?? 0
  const ask = state.again?.ask.length ?? 0
  const card = (list: PeopleReading, isPast: boolean) => (row: PeopleRow, i: number): JSX.Element => {
    const key = keyOf(list.readAt, row.id)
    const isOpen = seen.rows.includes(key)
    return (
      <PeopleRowCard
        key={key}
        ticketId={ticketId}
        people={people}
        list={list.readAt}
        row={row}
        surfaces={list.surfaces}
        at={i + 1}
        isOpen={isOpen}
        isTouched={isPast ? undefined : state.again ? state.again.touched.includes(row.id) : undefined}
        isBefore={!isPast && state.again?.before.includes(row.id) === true}
        isPast={isPast}
        onOpen={(next) => see(ticketId, { rows: next ? [...seen.rows, key] : seen.rows.filter((k) => k !== key) })}
        onPlace={onPlace}
      />
    )
  }
  return (
    <section className="people" aria-label={PEOPLE}>
      <div ref={scroller} className="people-scroll" onScroll={(e) => (top.current = e.currentTarget.scrollTop)}>
        <header className="people-top">
          <div>
            <h2 ref={heading} tabIndex={-1}>
              {PEOPLE}
            </h2>
            <span className="people-by">
              {NOT_RUN} · {clock(oldestOf(now))}
              {state.isOld === undefined ? ' · the app cannot tell whether the code has changed since' : state.isOld ? (before > 0 && before < rows.length ? ' · not all of it of the code as it is now' : ' · of the code as it was then') : ''}
            </span>
          </div>
          <button type="button" className="btn" onClick={onBack}>
            Back to the lines
          </button>
        </header>
        {now.nothing !== undefined ? (
          <div className="people-nothing">
            <p>
              <strong>Nobody at a receiving end would notice this change.</strong>
            </p>
            <p dir="auto">{plainText(now.nothing)}</p>
          </div>
        ) : (
          <p className="people-by">{situations(rows.length)} of this change. A row can be wrong: open its place before you act on it.</p>
        )}

        {state.run ? (
          <div className="people-note">
            <Running run={state.run} pressed={people.pressed} onStop={stop} onGone={onGone} />
          </div>
        ) : (
          <>
            {state.failure !== undefined && (
              <div className="people-note">
                <p className="inline-error small" role="alert">
                  {plainText(state.failure)}
                </p>
              </div>
            )}
            {state.isTakenBack ? (
              <div className="people-note">
                <p>{plainText(state.cannot ?? '')}</p>
              </div>
            ) : state.isOld && rows.length > 0 ? (
              <div className="people-note">
                <p>
                  The code has changed since {clock(oldestOf(now))}.{' '}
                  {state.again && (look && ask === 0 ? `${lookedWords(look)} ${beforeWords(before)}` : touchedWords(state.again.touched.length, rows.length))}
                </p>
                {state.cannot !== undefined ? (
                  <p className="people-by">{plainText(state.cannot)}</p>
                ) : (
                  state.again && (
                    <span className="people-presses">
                      {ask > 0 && ask < rows.length && (
                        <span className="people-press">
                          <CostButton label={againWords(ask)} isFirst isAsking={isAsking} onPress={() => again(readAt, false)} />
                          <span className="people-costs">{COSTS}</span>
                        </span>
                      )}
                      <span className="people-press">
                        <CostButton label={`Look at all ${rows.length} again`} isFirst={ask === rows.length} isAsking={isAsking} onPress={() => again(readAt, true)} />
                        <span className="people-costs">{ask > 0 && ask < rows.length ? 'It uses more of your Claude limit.' : COSTS}</span>
                      </span>
                    </span>
                  )
                )}
              </div>
            ) : (
              look && (
                <div className="people-note">
                  <p>The code has changed since {clock(readAt)}.</p>
                  <p className="people-by">{lookedWords(look)}</p>
                </div>
              )
            )}
          </>
        )}

        {asked && (
          <div className="people-note is-question" role="group" aria-label="Whose page is it?">
            <p dir="auto">
              Is <b>{plainText(asked.name)}</b>
              {asked.files.length > 0 && <> ({asked.files.map(plainText).join(', ')})</>} {asked.kind === 'page' ? 'the page your users see?' : 'part of what your users get?'}
            </p>
            <span className="people-press">
              <button type="button" className="btn btn-small" onClick={() => whose(readAt, asked.name, 'product')}>
                Yes
              </button>
              <button type="button" className="btn btn-small" onClick={() => whose(readAt, asked.name, 'tests')}>
                No, {asked.kind === 'page' ? 'a page for tests' : 'it is for tests'}
              </button>
            </span>
          </div>
        )}

        {rows.length > 0 && <ol className="people-rows">{shown.map(card(now, false))}</ol>}
        {rows.length > FIRST && (
          <button type="button" className="btn people-more" aria-expanded={seen.hasAll} onClick={() => see(ticketId, { hasAll: !seen.hasAll })}>
            {more > 0 ? `Show ${situations(more).replace(' ', ' more ')}` : 'Show the first 3 alone'}
          </button>
        )}

        <footer className="people-foot">
          {rows.length > 0 && <p>{sampleWords(rows.length)}</p>}
          {gaps(now).map((words) => (
            <p key={words}>{words}</p>
          ))}
          {!state.run && state.cannot === undefined && (
            <span className="people-press">
              <CostButton label="Make a new list" isFirst={false} isAsking={isAsking} onPress={follow} />
              <span className="people-costs">
                About two minutes. {COSTS}
                {rows.length > 0 && ' This list stays below the new one.'}
              </span>
            </span>
          )}
          {state.earlier && (
            <details className="people-earlier">
              <summary>
                The list before, read at {clock(state.earlier.readAt)}: {situations(state.earlier.rows.length)}
              </summary>
              <ol className="people-rows">{state.earlier.rows.map(card(state.earlier, true))}</ol>
            </details>
          )}
        </footer>
      </div>
    </section>
  )
}
