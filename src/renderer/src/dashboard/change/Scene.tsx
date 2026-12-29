import { useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type JSX, type ReactNode, type RefObject } from 'react'
import { fileNameOf } from '@shared/changePicture'
import { plainText } from '@shared/sanitize'
import type { Cue, ScenePicture, SceneStep } from '@shared/storyScene'
import { sourceOf } from '@shared/storyScene'
import type { StepKind } from '@shared/summary'
import { Icon, type IconName } from '../../shell/Icon'
import { boxIn, formOf, placeLine, reachable, stepLine, type StepBox } from './sceneLines'
import { litAt, travelTime, type PlayerState } from './storyPlayer'

const KIND: Record<StepKind, IconName> = {
  start: 'play',
  service: 'cloud',
  data: 'database',
  person: 'user',
  check: 'list-checks',
  wait: 'clock',
  again: 'rotate-cw',
  message: 'bell',
  stop: 'x',
  lost: 'trash-2',
  done: 'check',
  other: 'circle-dot'
}
const iconOf = ({ kind, outcome }: SceneStep): IconName => (kind === 'service' && outcome === 'bad' ? 'cloud-alert' : KIND[kind])
/** How it ends says more than on which side it is. */
const toneOf = ({ outcome, lane }: SceneStep): string => (outcome === 'bad' ? 'var(--danger)' : outcome === 'good' ? 'var(--success)' : lane === 'after' ? 'var(--tone-impacted)' : 'var(--text-muted)')
const PLACE_TONE = { unclear: 'var(--status-needs)', changes: 'var(--tone-impacted)', safe: 'var(--success)' } as const

/** A place that the scene leads to: its result, and the changed files it comes from. */
export interface LedTo {
  effect: keyof typeof PLACE_TONE
  files: readonly string[]
}

interface Lines {
  steps: Array<{ to: string; d: string }>
  places: string[]
}
const NO_LINES: Lines = { steps: [], places: [] }

/** The middle of the two rows of a fork is where the shared steps stand. */
function centreShared(list: HTMLElement, field: HTMLElement): void {
  const [before, after] = ['before-0', 'after-0'].map((id) => list.querySelector<HTMLElement>(`[data-step="${id}"] .scene-ball`))
  list.style.setProperty('--scene-shared-top', before && after ? `${(boxIn(after, field).top - boxIn(before, field).top) / 2}px` : '0px')
}

function measure(field: HTMLElement, list: HTMLElement, picture: ScenePicture, isLying: boolean, places: readonly LedTo[], max: number): Lines {
  if (isLying && picture.hasFork) centreShared(list, field)
  const boxes = new Map<string, StepBox>()
  for (const li of list.querySelectorAll<HTMLElement>('[data-step]')) {
    const ball = li.querySelector<HTMLElement>('.scene-ball')
    if (ball) boxes.set(li.dataset['step']!, { ball: boxIn(ball, field), whole: boxIn(li, field) })
  }
  const steps = picture.links.flatMap(({ from, to }) => {
    const [a, b] = [boxes.get(from), boxes.get(to)]
    return a && b ? [{ to, d: stepLine(a, b, isLying) }] : []
  })
  if (!isLying) return { steps, places: [] }
  const cards = [...field.querySelectorAll<HTMLElement>('[data-place]')].map((el) => boxIn(el, field))
  const floor = Math.max(...[...boxes.values()].map((b) => b.whole.top + b.whole.height))
  return {
    steps,
    places: places.slice(0, Math.min(max, reachable(cards))).flatMap((p, i) => {
      const [from, card] = [boxes.get(sourceOf(picture, p.files)), cards[i]]
      return from && card ? [placeLine(from, card, floor)] : []
    })
  }
}

const POINTS = 24
/**
 * The dot goes along a line in its time, at the moment `cue` of the film. It lies on a layer of its own, and nothing else is drawn anew
 * for it. When the line is measured anew on its way, it goes on from where it is.
 */
function useDot(dot: RefObject<HTMLElement | null>, cue: number | null, line: string | undefined, ms: number, isWaiting: boolean): void {
  const way = useRef<{ cue: number | null; animation?: Animation; at: Animation['currentTime'] } | null>(null)
  useLayoutEffect(() => {
    const el = dot.current
    if (!el || line === undefined || ms === 0 || typeof el.animate !== 'function') {
      way.current = null
      return
    }
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    path.setAttribute('d', line)
    if (typeof path.getTotalLength !== 'function') return
    const length = path.getTotalLength()
    const frames = Array.from({ length: POINTS + 1 }, (_, i) => {
      const { x, y } = path.getPointAtLength((length * i) / POINTS)
      return { transform: `translate(${x}px, ${y}px)`, opacity: i === 0 || i === POINTS ? 0.4 : 1 }
    })
    const animation = el.animate(frames, { duration: ms, easing: 'ease-in-out' })
    if (way.current?.cue === cue) animation.currentTime = way.current.at
    way.current = { cue, animation, at: 0 }
    return () => {
      way.current = { cue, at: animation.currentTime }
      animation.cancel()
    }
  }, [dot, cue, line, ms])
  useLayoutEffect(() => {
    if (isWaiting) way.current?.animation?.pause()
    else way.current?.animation?.play()
  }, [cue, line, ms, isWaiting])
}

/** Dotted until the story has come this way. */
const Line = ({ d, tone, isLit, className }: { d: string; tone: string | undefined; isLit: boolean; className?: string }): JSX.Element => (
  <g style={{ '--scene-tone': tone } as CSSProperties} className={`${className ?? ''}${isLit ? ' is-lit' : ''}`}>
    <path d={d} className="is-dotted" />
    <path d={d} className="is-colour" />
  </g>
)

/**
 * The picture of one situation, and below it the places (`children`) that its lines lead to. At rest all of it is there; while it
 * plays, what has not come yet is fainter.
 */
export function Scene({
  picture,
  cues,
  state,
  places,
  maxJoined,
  isLow,
  children
}: {
  picture: ScenePicture
  cues: readonly Cue[]
  state: PlayerState
  places: readonly LedTo[]
  maxJoined: number
  /** The page is low: before and now have to fit into it. */
  isLow: boolean
  children(isLit: (place: number) => boolean, joined: number): ReactNode
}): JSX.Element {
  const field = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLOListElement>(null)
  const dot = useRef<HTMLSpanElement>(null)
  const [width, setWidth] = useState(0)
  const [lines, setLines] = useState(NO_LINES)
  const form = formOf(width, picture.columns, isLow)
  const isLying = form !== 'standing'
  // Words that come in anew are the same words most of the time.
  const placesKey = JSON.stringify(places)

  useLayoutEffect(() => {
    const [el, steps] = [field.current, list.current]
    if (!el || !steps) return
    const look = (): void => {
      setWidth(el.clientWidth)
      const next = measure(el, steps, picture, isLying, JSON.parse(placesKey) as LedTo[], maxJoined)
      setLines((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
    }
    look()
    if (typeof ResizeObserver !== 'function') return
    // A card that opens, a longer word and a font that has come change the height, a divider the width.
    const observer = new ResizeObserver(look)
    observer.observe(el)
    observer.observe(steps)
    return () => observer.disconnect()
  }, [picture, form, isLying, placesKey, maxJoined])

  const lit = useMemo(() => litAt(cues, state), [cues, state])
  const cue = state.cue === null ? undefined : cues[state.cue]
  const isOver = cue === undefined || cue.part !== 'before'
  const byId = new Map(picture.steps.map((s) => [s.id, s]))
  const line = !state.isTravelling || !cue ? undefined : cue.step !== undefined ? lines.steps.find((l) => l.to === cue.step)?.d : cue.place !== undefined ? lines.places[cue.place] : undefined
  useDot(dot, state.cue, line, cue && state.isTravelling ? travelTime(cue) : 0, state.isWaiting)

  const isStepLit = (id: string): boolean => lit === null || lit.steps.has(id)
  const isPast = (id: string): boolean => isOver && byId.get(id)?.lane === 'before'
  const goal = cue?.step === undefined ? undefined : byId.get(cue.step)
  const tone = goal ? toneOf(goal) : cue?.place !== undefined && places[cue.place] ? PLACE_TONE[places[cue.place]!.effect] : undefined

  return (
    <div ref={field} className={`scene${isLying ? ' is-lying' : ' is-standing'}${form === 'small' ? ' is-small' : ''}${picture.hasFork ? ' has-fork' : ''}${cue ? ` is-playing plays-${cue.part}` : ''}`} style={{ '--scene-columns': picture.columns } as CSSProperties}>
      <svg className="scene-lines" aria-hidden="true">
        {lines.steps.map(({ to, d }) => {
          // Just after another situation was chosen, the lines are those of the one before.
          const step = byId.get(to)
          return step && <Line key={to} d={d} tone={toneOf(step)} isLit={isStepLit(to) || (cue?.step === to && state.isTravelling)} {...(isPast(to) && { className: 'is-past' })} />
        })}
        {lines.places.map((d, i) => (
          <Line key={i} d={d} tone={places[i] ? PLACE_TONE[places[i].effect] : undefined} isLit={lit === null || lit.hasPlace(i) || cue?.place === i} className="is-place" />
        ))}
      </svg>
      <ol ref={list} className="scene-steps" aria-label={`Step by step: ${picture.when}`}>
        {picture.steps.map((s) => (
          <li
            key={s.id}
            data-step={s.id}
            className={`scene-step in-${s.lane}${isStepLit(s.id) ? ' is-lit' : ''}${isPast(s.id) ? ' is-past' : ''}${cue?.step === s.id && !state.isTravelling ? ' is-now' : ''}${s.outcome ? ` is-${s.outcome}` : ''}`}
            style={{ '--scene-tone': toneOf(s), '--scene-at': s.column + 1 } as CSSProperties}
          >
            <span className="scene-spot">
              <span className="scene-ball">
                <Icon name={iconOf(s)} size={26} strokeWidth={1.9} />
              </span>
              {picture.hasFork && (s.id === 'before-0' || s.id === 'after-0') && (
                <span className={`scene-lane${s.column === 0 ? ' is-above' : ''}`} aria-hidden="true">
                  {s.lane === 'before' ? 'Before' : 'Now'}
                </span>
              )}
            </span>
            <span className="scene-text">
              {s.lane !== 'both' && <span className="sr-only">{s.lane === 'before' ? 'Before: ' : 'Now: '}</span>}
              {s.text}
            </span>
            {s.lane === 'after' && s.file !== undefined && <span className="scene-file">New in {plainText(fileNameOf(s.file))}</span>}
          </li>
        ))}
      </ol>
      {children((i) => lit === null || lit.hasPlace(i), lines.places.length)}
      <span ref={dot} className="scene-dot" style={{ '--scene-tone': tone } as CSSProperties} aria-hidden="true" />
    </div>
  )
}
