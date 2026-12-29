// The line of "What people get" above the files of a change: what it is, what it costs, how it goes, and the way to the list.
import { useCallback, useEffect, useRef, type JSX, type ReactNode, type RefObject } from 'react'
import type { PeopleState } from '@shared/people'
import { plainText } from '@shared/sanitize'
import { clock } from '../../../util/time'
import { CostButton, COSTS, StopButton } from '../../RunButtons'
import { TurnClock } from '../../TurnClock'
import { PEOPLE, situations, WHAT_FOR } from './peopleWords'
import { oldestOf, type TicketPeople } from './usePeople'

/** While Claude reads. The rows do not come in one by one: half a list would read as a whole one. */
export function Running({ run, pressed, title, onStop, onGone }: { run: NonNullable<PeopleState['run']>; pressed: RefObject<boolean>; title?: string; onStop(): void; onGone(): void }): JSX.Element {
  const doing = plainText(run.doing ?? '')
  const told = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!pressed.current) return
    pressed.current = false
    if (document.activeElement === document.body) told.current?.parentElement?.querySelector<HTMLElement>('[data-does="stop"]')?.focus({ preventScroll: true })
  }, [pressed])
  return (
    <>
      <div ref={told} className="people-told">
        {title !== undefined && <strong className="people-title">{title}</strong>}
        <p role="status">{run.again === undefined ? 'Claude is reading the change.' : `Claude looks again at ${situations(run.again)}.`}</p>
        <p className="people-doing">
          <span className="live-dot" aria-hidden="true" />
          <TurnClock since={run.startedAt} />
          {doing !== '' && <span dir="auto">{doing}</span>}
          <span>{run.again === undefined ? 'Nothing is shown until every situation is followed.' : 'What stands here stays until then.'} You can go on working.</span>
        </p>
      </div>
      <StopButton onPress={onStop} onGone={onGone} />
    </>
  )
}

export function PeopleBand({ people, onOpen }: { people: TicketPeople; onOpen(): void }): JSX.Element | null {
  const { state, error, isAsking, follow, stop, retry } = people
  const band = useRef<HTMLElement>(null)
  const onGone = useCallback(() => void requestAnimationFrame(() => band.current?.querySelector('button')?.focus({ preventScroll: true })), [])
  if (state === null && error === null) return null
  const press = (label: string, isFirst = false): JSX.Element => (
    <span className="people-press">
      <CostButton label={label} isFirst={isFirst} isAsking={isAsking} onPress={follow} />
      <span className="people-costs">About two minutes. {COSTS}</span>
    </span>
  )
  const { now, run, failure, cannot, isOld, isUnreadable } = state ?? { now: null }
  const lines: ReactNode[] = []
  let button: ReactNode = null
  if (error !== null) {
    lines.push(<p key="error" className="inline-error small" role="alert">{plainText(error)}</p>)
    button = <button type="button" className="btn btn-small" onClick={retry}>Read it again</button>
  } else if (now !== null) {
    lines.push(
      <p key="there">
        {now.nothing === undefined ? `${situations(now.rows.length)}.` : 'Nobody at a receiving end would notice this change.'} <span className="people-by">Read at {clock(oldestOf(now))}.{isOld ? ' The code has changed since.' : ''}</span>
      </p>
    )
    button = <button type="button" className="btn btn-small" data-does="open" onClick={onOpen}>Open the list</button>
  } else if (isUnreadable && cannot === undefined) lines.push(<p key="unreadable">What was kept for this ticket cannot be read. A new list goes beside it, and the old file stays.</p>)
  else if (cannot === undefined && failure === undefined) lines.push(<p key="what">{WHAT_FOR}</p>)
  if (failure !== undefined) lines.push(<p key="failure" className="inline-error small" role="alert">{plainText(failure)}</p>)
  if (cannot !== undefined && now === null) lines.push(<p key="cannot">{plainText(cannot)}</p>)
  if (now === null && error === null && cannot === undefined) button = press(failure === undefined ? `Show ${PEOPLE.toLowerCase()}` : 'Try again', failure === undefined)
  return (
    <section ref={band} className="people-band" aria-label={PEOPLE}>
      {run ? (
        <>
          <Running run={run} pressed={people.pressed} title={PEOPLE} onStop={stop} onGone={onGone} />
          {now !== null && button}
        </>
      ) : (
        <>
          <div className="people-told">
            <strong className="people-title">{PEOPLE}</strong>
            {lines}
          </div>
          {button}
        </>
      )}
    </section>
  )
}
