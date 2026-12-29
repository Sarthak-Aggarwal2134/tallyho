// "How it connects": who starts the part that changed, whom it asks, writes to and counts in, and on each arrow what goes there, with the old value crossed
// out beside the new one. All of it at once; a press on a line has the rest of it. The accent marks what is different now.
import { useCallback, useContext, useEffect, useRef, useState, type JSX, type MouseEvent } from 'react'
import { hasChanged, type BoardService } from '@shared/board'
import { plainText } from '@shared/sanitize'
import { Icon } from '../../../shell/Icon'
import { boxIn } from '../../change/sceneLines'
import { EMPTY } from '../boardView'
import { KindIcon } from '../kinds'
import { LineDialog } from '../LineDialog'
import { Place } from '../Place'
import { useMeasured } from '../useMeasured'
import { StoryLook } from './storyLook'
import { wireLines, wiresOf, type Way, type Wire, type WireRow } from './wires'

/** What takes the room, one after the other. What is another one now always stands there, by one value for each arrow. */
export const CONNECTS_ORDER = ['step', 'value', 'about', 'does', 'fact', 'calm', 'what', 'at', 'asof', 'last'] as const
/** So many values stand on an arrow at most. The press has all of them. */
const MOST_ROWS = 3

/** What it is now, and what it was, crossed out. */
export const Changed = ({ now, was, fails, isChanged }: Pick<WireRow, 'now' | 'was' | 'fails' | 'isChanged'>): JSX.Element => (
  <>
    {now !== undefined && (
      <span className={isChanged ? 'is-now' : undefined} dir="auto">
        {now}
      </span>
    )}
    {was !== undefined && (
      <>
        <span className="sr-only">{now === undefined ? 'Not there any more: ' : ' Before: '}</span>{' '}
        <span className={`wire-was${fails ? ' is-bad' : ''}`}>
          {fails && <Icon name="x" size={12} strokeWidth={3} />}
          <s dir="auto">{was}</s>
        </span>
      </>
    )}
  </>
)

function Note({ way: { id, way, isChanged, rows }, isCaller }: { way: Way; isCaller: boolean }): JSX.Element | null {
  const { fit } = useContext(StoryLook)
  if (rows.length === 0) return null
  const shown = rows.slice(0, MOST_ROWS).map((r, i) => ({ r, part: i === 0 ? undefined : `${r.isChanged ? 'value' : 'calm'} ${id}-${i}` }))
  const more = rows.length - shown.filter(({ part }) => part === undefined || fit(part)).length
  const isCalm = !rows[0]!.isChanged
  return (
    <div data-wire={id} {...(isCalm && { 'data-fit': `calm ${id}` })} className={`wire-note${isChanged ? ' is-changed' : ''}${isCalm && fit(`calm ${id}`) ? ' is-in' : ''}`}>
      <span className="sr-only">{way === 'in' ? 'Goes in: ' : isCaller ? 'Gets back: ' : 'Comes back: '}</span>
      {shown.map(({ r, part }, i) => (
        <span key={i} className={`wire-row${part !== undefined && fit(part) ? ' is-in' : ''}`} {...(part !== undefined && { 'data-fit': part })}>
          <code dir="auto">{r.name}</code>{' '}
          <span className="wire-value">
            <Changed {...r} />
          </span>{' '}
        </span>
      ))}
      {/* The style shows it when one of them has no room: that is measured too. */}
      {rows.length > 1 && <span className={`wire-more${rows.length > MOST_ROWS ? ' is-in' : ''}`}>{more > 0 && `${more} more`}</span>}
    </div>
  )
}

function Line({ wire: { id, neighbour: n, verb, ways }, isCaller, order, isExample, onOpen }: { wire: Wire; isCaller: boolean; order: number; isExample: boolean; onOpen(): void }): JSX.Element {
  const { fit } = useContext(StoryLook)
  const press = (e: MouseEvent<HTMLDivElement>): void => {
    if (e.target instanceof Element && e.target.closest('.board-place')) return
    // Words that somebody marks to copy are no press.
    if (e.target instanceof Element && e.target.closest('button') === null && window.getSelection()?.toString()) return
    // The keyboard comes back to it once the card is closed.
    e.currentTarget.querySelector<HTMLElement>('.wire-name')?.focus({ preventScroll: true })
    onOpen()
  }
  const part = (kind: string): { 'data-fit': string; className: string } => ({ 'data-fit': `${kind} ${id}`, className: `wire-${kind}${fit(`${kind} ${id}`) ? ' is-in' : ''}` })
  return (
    <div className={`wire ${isCaller ? 'is-left' : 'is-right'}${n.mark === 'gone' ? ' is-gone' : ''}`} data-line={id} data-ways={ways.map((w) => w.way).join(' ')} data-play={order} onClick={press}>
      <div className={`wire-card${n.mark === undefined ? '' : ' is-changed'}`}>
        <span className="wire-verb">
          {verb}
          {n.mark !== undefined && <b> · {n.mark === 'new' ? 'new' : 'not any more'}</b>}
        </span>
        <button type="button" className="wire-name" aria-haspopup="dialog">
          <KindIcon kind={n.kind} />
          <span dir="auto">{plainText(n.name)}</span>
          <span className="sr-only">, all of this line</span>
        </button>
        {n.does !== undefined && (
          <span {...part('what')} dir="auto">
            {plainText(n.does)}
          </span>
        )}
        {n.sample === 'made-up' && <span className="wire-made">Values made up</span>}
        {n.file !== undefined && (
          <span {...part('at')}>
            <Place {...n} isExample={isExample} isCut />
          </span>
        )}
      </div>
      <div className="wire-notes">
        {ways.map((w) => (
          <Note key={w.id} way={w} isCaller={isCaller} />
        ))}
      </div>
    </div>
  )
}

/** The part that changed, with its steps as they are now, and where it went wrong before. */
function Main({ service: s, isExample }: { service: BoardService; isExample: boolean }): JSX.Element {
  const { fit } = useContext(StoryLook)
  const part = (its: string, more = ''): { 'data-fit': string; className: string } => ({ 'data-fit': its, className: `${more}${fit(its) ? ' is-in' : ''}`.trim() })
  const failed = s.before.filter((x) => x.mark === 'fails')
  const facts = s.facts.filter((f) => f.before !== undefined || f.now !== undefined)
  return (
    <section className="wire-main" data-play={2} aria-label={plainText(s.name)}>
      <span className="wire-verb">Changed here</span>
      <h3 dir="auto">{plainText(s.name)}</h3>
      {s.does !== undefined && (
        <p {...part('does main', 'wire-does')} dir="auto">
          {plainText(s.does)}
        </p>
      )}
      <ol aria-label="What it does, step by step">
        {s.now.map((step, i) => {
          const isNew = step.mark === 'new'
          return (
            <li key={i} {...(isNew ? { className: 'is-new' } : part(`step ${i}`))}>
              <span className="wire-number" aria-hidden="true">
                {isNew ? '+' : i + 1}
              </span>
              <span>
                {isNew && <span className="sr-only">New: </span>}
                <span dir="auto">{plainText(step.text)}</span>{' '}
                {step.file !== undefined && (
                  <span {...part(`at step-${i}`, 'wire-at')}>
                    <Place {...step} isExample={isExample} isCut />
                  </span>
                )}
              </span>
            </li>
          )
        })}
        {failed.map((step, i) => (
          <li key={`failed ${i}`} className="is-failed">
            <span className="wire-number is-bad">
              <Icon name="x" size={13} strokeWidth={3} />
            </span>
            <span>
              Before: <s dir="auto">{plainText(step.text)}</s>
            </span>
          </li>
        ))}
        {s.now.length === 0 && failed.length === 0 && <li className="tale-quiet">No steps are told.</li>}
      </ol>
      {facts.length > 0 && (
        <dl>
          {facts.map((f, i) => {
            const isChanged = hasChanged(f)
            const text = (v: string | undefined): string | undefined => (v === undefined ? undefined : plainText(v) || EMPTY)
            const [now, was] = [text(f.now), isChanged ? text(f.before) : undefined]
            return (
              <div key={i} {...part(`${isChanged ? 'fact' : 'calm'} main-${i}`)}>
                <dt dir="auto">{plainText(f.name)}</dt>
                <dd>
                  <Changed {...(now !== undefined && { now })} {...(was !== undefined && { was })} {...(f.fails && { fails: true })} {...(isChanged && { isChanged: true })} />
                </dd>
              </div>
            )
          })}
        </dl>
      )}
    </section>
  )
}

const measure = (field: HTMLElement): ReturnType<typeof wireLines> => {
  const main = field.querySelector<HTMLElement>('.wire-main')
  // One below the other they need none.
  if (!main || getComputedStyle(field.querySelector('.wire-lines')!).display === 'none') return []
  const spots = [...field.querySelectorAll<HTMLElement>('[data-line]')].flatMap((line) => {
    const [id, isLeft] = [line.dataset['line']!, line.classList.contains('is-left')]
    const card = boxIn(line.querySelector<HTMLElement>('.wire-card')!, field)
    const its = (line.dataset['ways'] ?? '').split(' ').map((way) => {
      const el = field.querySelector<HTMLElement>(`[data-wire="${id}-${way}"]`)
      const note = el ? boxIn(el, field) : null
      return { id: `${id}-${way}`, side: isLeft ? ('left' as const) : ('right' as const), to: (way === 'in') === isLeft ? ('main' as const) : ('peer' as const), card, note: note && note.width > 0 ? note : null }
    })
    // One whose values have no room would lie under the values of the other.
    return its.some((s) => s.note) ? its.filter((s) => s.note) : its
  })
  return wireLines(boxIn(main, field), spots)
}

export function Connects({ service, isExample, onInUse }: { service: BoardService; isExample: boolean; /** Somebody reads the card of a line. */ onInUse(isInUse: boolean): void }): JSX.Element {
  const { fit } = useContext(StoryLook)
  const field = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState<{ wire: Wire; isCaller: boolean } | null>(null)
  const { callers, calls } = wiresOf(service)
  const lines = useMeasured(field, useCallback((el: HTMLElement) => measure(el), []), [])
  const changed = new Set([...callers, ...calls].flatMap((w) => w.ways.filter((x) => x.isChanged).map((x) => x.id)))
  const isOpen = open !== null
  useEffect(() => {
    onInUse(isOpen)
    return () => onInUse(false)
  }, [isOpen, onInUse])
  const lane = (wires: Wire[], isCaller: boolean): JSX.Element | null =>
    wires.length === 0 ? null : (
      <div className="wire-lane" role="group" aria-label={isCaller ? 'Who calls it' : 'What it calls'}>
        {wires.map((w, i) => (
          <Line key={w.id} wire={w} isCaller={isCaller} order={isCaller ? 1 : 3 + i} isExample={isExample} onOpen={() => setOpen({ wire: w, isCaller })} />
        ))}
      </div>
    )
  return (
    <>
      <p data-fit="about" className={`wire-about${fit('about') ? ' is-in' : ''}`}>
        {service.situation !== undefined && (
          <span>
            Shown here: <span dir="auto">{plainText(service.situation)}</span>
          </span>
        )}
        <span className="wire-legend">
          <i aria-hidden="true" /> different now
        </span>
      </p>
      <div ref={field} className={`wires${callers.length === 0 ? ' has-no-left' : ''}${calls.length === 0 ? ' has-no-right' : ''}`}>
        <svg className="wire-lines" aria-hidden="true">
          {lines.map(({ id, d, tip }) => (
            <g key={id} className={changed.has(id) ? 'is-changed' : undefined}>
              <path d={d} />
              <path d={tip} />
            </g>
          ))}
        </svg>
        {lane(callers, true)}
        <Main service={service} isExample={isExample} />
        {lane(calls, false)}
      </div>
      {open && <LineDialog neighbour={open.wire.neighbour} service={service.name} isCaller={open.isCaller} isExample={isExample} onClose={() => setOpen(null)} />}
    </>
  )
}
