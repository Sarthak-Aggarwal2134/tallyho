// The picture of a story: the same start, how it ended before, and how it ends now. All of it at once, and below it what can go wrong.
import { useCallback, useContext, useRef, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import type { BoardPlace, BoardStory, StoryBox, StoryChip, StoryEnd } from '@shared/board'
import { fileNameOf } from '@shared/changePicture'
import { plainText } from '@shared/sanitize'
import { Icon } from '../../../shell/Icon'
import { boxIn } from '../../change/sceneLines'
import { useMeasured } from '../useMeasured'
import { By, byOf, LaneName } from './By'
import { BarOf } from './Measure'
import { arrowsOf } from './storyLines'
import { chipsIn, headOf, partsOf, realOf, type BoxId } from './storyParts'
import { StoryLook } from './storyLook'

export const Sign = ({ how }: { how: 'good' | 'bad' | undefined }): JSX.Element | null => (how === undefined ? null : <Icon name={how === 'good' ? 'check' : 'x'} size={18} strokeWidth={2.6} className="tale-sign" />)

/** A part of the start. `isGone`: it is dropped here. */
export const Chip = ({ chip, isGone = false }: { chip: StoryChip; isGone?: boolean }): JSX.Element => (
  <span className={`tale-chip${isGone ? ' is-gone' : ''}`}>
    {isGone && <span className="sr-only">Dropped here: </span>}
    <bdi>{plainText(chip.text)}</bdi>
  </span>
)
/** In the start it has its name in the code beside it. */
function StartChip({ chip, at }: { chip: StoryChip; at: number }): JSX.Element {
  const { fit } = useContext(StoryLook)
  return (
    <span className="tale-chip">
      <bdi>{plainText(chip.text)}</bdi>
      {chip.real !== undefined && (
        <code dir="auto" data-fit={`real chip-${at}`} className={fit(`real chip-${at}`) ? 'is-in' : ''}>
          {plainText(chip.real)}
        </code>
      )}
    </span>
  )
}

/** A sentence with the words in it that matter most. */
export function Said({ text, words }: { text: string; words?: string | undefined }): JSX.Element {
  const [head, key, rest] = partsOf(plainText(text), words && plainText(words))
  return (
    <span dir="auto">
      {head}
      {key !== '' && <b>{key}</b>}
      {rest}
    </span>
  )
}

const placeText = ({ file, line }: BoardPlace): string | undefined => (file === undefined ? undefined : `${plainText(fileNameOf(file))}${line === undefined ? '' : `:${line}`}`)

/** Words that somebody marks to copy are no press. */
const isMarking = (): boolean => (window.getSelection()?.toString() ?? '') !== ''

/** What can be pressed is no `button`, as nobody could mark the words of one. */
export function Press({ id, className, order, children }: { id: BoxId; className: string; order: number; children: ReactNode }): JSX.Element {
  const { open, onOpen } = useContext(StoryLook)
  const onKey = (e: KeyboardEvent): void => {
    if ((e.key !== 'Enter' && e.key !== ' ') || e.target !== e.currentTarget) return
    e.preventDefault()
    if (!e.repeat) onOpen(id)
  }
  return (
    <div role="button" tabIndex={0} data-play={order} data-box={id} aria-pressed={open === id} className={`tale-press ${className}`} onKeyDown={onKey} onClick={() => isMarking() || onOpen(id)}>
      {children}
    </div>
  )
}

/** Below the sentence of a box: the second one, and the real thing. Without room for all of them each box has its own when it has the room. */
function More({ id, box, story, isPlace = false }: { id: BoxId; box: StoryBox; story: BoardStory; isPlace?: boolean }): JSX.Element {
  const { fit } = useContext(StoryLook)
  const real = realOf(story, id) ?? (isPlace ? placeText(box) : undefined)
  const its = (what: 'note' | 'real'): { className: string; 'data-fit': string } => ({ className: `tale-${what}${fit(`${what} ${id}`) ? ' is-in' : ''}`, 'data-fit': `${what} ${id}` })
  return (
    <>
      {box.note !== undefined && (
        <span {...its('note')} dir="auto">
          {plainText(box.note)}
        </span>
      )}
      {real !== undefined && (
        <code {...(isPlace ? { className: 'tale-real is-place' } : its('real'))} dir="auto">
          {plainText(real)}
        </code>
      )}
    </>
  )
}
function ChipsIn({ story, id }: { story: BoardStory; id: Exclude<BoxId, 'start'> }): JSX.Element | null {
  const chips = chipsIn(story, id)
  if (chips.length === 0) return null
  return (
    <span className="tale-chips">
      {chips.map(({ chip, isGone }) => (
        <Chip key={chip.text} chip={chip} isGone={isGone} />
      ))}
    </span>
  )
}

function End({ id, end, head, story, side, at }: { id: Exclude<BoxId, 'start'>; end: StoryEnd; head: string; story: BoardStory; side: 'before' | 'now'; at: number }): JSX.Element {
  return (
    <Press id={id} order={side === 'before' ? 3 : 5} className={`tale-box is-end${end.is ? ` is-${end.is}` : ''}`}>
      <span className="sr-only">{head}: </span>
      <span className="tale-text">
        <Sign how={end.is} />
        <span dir="auto">{plainText(end.text)}</span>
      </span>
      {at === 0 && <BarOf measure={story.measure} side={side} />}
      <ChipsIn story={story} id={id} />
      <More id={id} box={end} story={story} />
    </Press>
  )
}

/** Of a field with the boxes `start`, `before` and `now` in it, and their ends. */
export const measureFork = (el: HTMLElement): ReturnType<typeof arrowsOf> => {
  const at = (id: string): ReturnType<typeof boxIn> | undefined => {
    const box = el.querySelector<HTMLElement>(`[data-box="${id}"]`)
    return box ? boxIn(box, el) : undefined
  }
  const [start, now] = [at('start'), at('now')]
  // One below the other they need none.
  if (!start || !now || getComputedStyle(el.querySelector('.fork-lines')!).display === 'none') return []
  return arrowsOf({ start, now, before: at('before'), beforeEnd: at('before-0'), nowEnd: at('now-0') })
}

export const Arrows = ({ arrows }: { arrows: ReturnType<typeof arrowsOf> }): JSX.Element => (
  <svg className="fork-lines" aria-hidden="true">
    {arrows.map(({ id, d, tip }) => (
      <g key={id} className={id === 'now' ? 'is-changed' : undefined}>
        <path d={d} />
        <path d={tip} />
      </g>
    ))}
  </svg>
)

export function Fork({ story }: { story: BoardStory }): JSX.Element {
  const { fit } = useContext(StoryLook)
  const { start, before, now, columns, kind } = story
  const field = useRef<HTMLDivElement>(null)
  const arrows = useMeasured(
    field,
    useCallback((el: HTMLElement) => measureFork(el), []),
    []
  )
  const isNew = kind === 'new'
  const lane = (side: 'before' | 'now'): JSX.Element | null => {
    const box = side === 'before' ? before : now
    if (!box) return null
    const ends = columns.flatMap((c, i) => (c[side] ? [{ head: headOf(c), end: c[side], i }] : []))
    const large = `large ${side}`
    return (
      <section {...(ends.length > 0 && { 'data-fit': large })} className={`fork-lane is-${side}${ends.length > 0 && fit(large) ? ' is-in' : ''}`} aria-label={side === 'before' ? 'Before' : 'Now'}>
        <LaneName side={side} />
        <Press id={side} order={side === 'before' ? 2 : 4} className={`tale-box${side === 'now' ? ' is-changed' : ''}${side === 'before' && isNew ? ' is-missing' : ''}`}>
          {(box.who !== undefined || side === 'now') && (
            <span className="tale-who">
              <span dir="auto">{plainText(box.who ?? '')}</span>
              {side === 'now' && <span className="tale-changed">{box.who !== undefined && ' · '}{isNew ? 'new here' : 'changed here'}</span>}
              {side === 'now' && (
                <span className="tale-code" aria-hidden="true">
                  code ›
                </span>
              )}
            </span>
          )}
          <span className="tale-text">
            <Said text={box.text} words={box.key} />
          </span>
          <ChipsIn story={story} id={side} />
          <More id={side} box={box} story={story} isPlace={side === 'now'} />
        </Press>
        {ends.map(({ head, end, i }) => (
          <div key={i} className={`fork-end is-${i}`}>
            {/* Over the first lane that has it: the second stands right below. */}
            <span className="fork-who" aria-hidden="true">
              {head}
            </span>
            <End id={`${side}-${i}`} end={end} head={head} story={story} side={side} at={i} />
          </div>
        ))}
      </section>
    )
  }
  return (
    <div ref={field} className={`fork has-${columns.length}${isNew ? ' is-new' : ''}${before ? '' : ' has-no-before'}`}>
      <Arrows arrows={arrows} />
      <Press id="start" order={1} className="tale-box is-start">
        <span className="tale-text">
          <Said text={start.text} words={start.key} />
        </span>
        {start.chips.length > 0 && (
          <span className="tale-chips">
            {start.chips.map((c, i) => (
              <StartChip key={c.text} chip={c} at={i} />
            ))}
          </span>
        )}
        <More id="start" box={start} story={story} />
      </Press>
      {lane('before')}
      {lane('now')}
    </div>
  )
}

/** At the end of the page. What Claude did not say is not there. What can go wrong always is, and the others when they have room. */
export function Foot({ story: { risk, other, stays, know } }: { story: BoardStory }): JSX.Element | null {
  const { fit } = useContext(StoryLook)
  if (risk === undefined && other === undefined && stays === undefined && know === undefined) return null
  const its = (part: string): { className: string; 'data-fit': string } => ({ className: fit(`foot ${part}`) ? 'is-in' : '', 'data-fit': `foot ${part}` })
  return (
    <div className="tale-foot" data-play={7}>
      {risk !== undefined && (
        <section className="is-risk">
          <h3>
            <Icon name="triangle-alert" size={16} />
            What can go wrong
          </h3>
          {risk === 'none' ? (
            <p>Claude has looked, and found nothing.</p>
          ) : (
            <p dir="auto">
              {plainText(risk.text)}
              {risk.example !== undefined && (
                <>
                  {' '}
                  <Chip chip={{ text: risk.example }} />
                </>
              )}
              {risk.test === 'none' && <b> No test covers this.</b>}
            </p>
          )}
        </section>
      )}
      {other && (
        <section {...its('other')}>
          <h3 dir="auto">If {plainText(other.when)}</h3>
          <p dir="auto">{plainText(other.text)}</p>
        </section>
      )}
      {stays !== undefined && (
        <section {...its('stays')}>
          <h3>Stays the same</h3>
          <p dir="auto">{plainText(stays)}</p>
        </section>
      )}
      {know && (
        <section {...its('know')}>
          <h3>Know before you change it {know.by !== undefined && <By who={byOf(know.by)} />}</h3>
          <p dir="auto">{plainText(know.text)}</p>
        </section>
      )}
    </div>
  )
}
