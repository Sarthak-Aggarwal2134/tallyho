// The board of a change as one page that never scrolls: what is better now, how it stands, and below it one of three views. The first one tells one
// example with its two endings, and opens the code of a box.
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import type { Board, BoardStory } from '@shared/board'
import type { BoardSpot } from '@shared/ipc'
import { plainText } from '@shared/sanitize'
import type { TestsNow } from '@shared/testing/judge'
import { noRepeat } from '../../../terminal/presses'
import { atTime, clockOrDate } from '../../../util/time'
import { REDUCED_MOTION_QUERY, useMediaQuery } from '../../../util/useMediaQuery'
import { shownCase } from '../boardView'
import type { BoardWords } from '../words'
import { ServiceTabs } from '../ServiceTabs'
import { plural } from '../../change/parts'
import { AllCases, CASES_ORDER, OneCase } from './AllCases'
import { Band, Lines } from './Band'
import { Below } from './Below'
import { LaneName } from './By'
import { Connects, CONNECTS_ORDER } from './Connects'
import { Foot, Fork, Said, Sign } from './Fork'
import { MeasuredBy } from './Measure'
import { useStoryFacts, type StoryFacts, type StorySource } from './source'
import { StoryLook, type LookAt } from './storyLook'
import { headOf, stateOf, type BoxId } from './storyParts'
import { useFit, useSize } from './useFit'
import { usePlay } from './usePlay'
import { MOST_ZOOM, useZoom } from './useZoom'

export type StoryView = 'changed' | 'connects' | 'cases'

/**
 * What takes the room that there is, one after the other: the second half of the sentence with the number; the second sentences and the real things in the
 * lanes; the foot; the headings of the band, and then its parts: four steps of the path, the values, files and tests, and more of the path; larger words at
 * the ends of a lane; when GitHub was asked; the last line. The two lanes, their ends and what can go wrong always stand there: when even they have no room the letters are smaller, and then a sentence ends behind its second line.
 */
export const STORY_ORDER = ['more', 'note', 'real', 'foot', 'band', 'short', 'values', 'where', 'way', 'large', 'asof', 'last'] as const
const ORDERS = { changed: STORY_ORDER, connects: CONNECTS_ORDER, cases: CASES_ORDER } as const
/** A page this low, as above a terminal, has the views beside the headline, and no room for the code below a box: that opens in a window of its own. */
const LOW_BELOW = 560

/** So long the button says that it is done, and the page that it is not. */
const [COPIED_MS, FAILED_MS] = [1600, 6000]

interface Props {
  board: Board
  /** Which of its services. */
  at: number
  onAt(at: number): void
  source: StorySource
  tests: TestsNow['is']
  /** How many turns of Claude are over: after each the code can be another one. */
  turns: number
  drawnAt?: number
  isExample?: boolean
  view: StoryView
  onView(view: StoryView): void
  /** What there is to say about the drawing. */
  notice?: ReactNode
  /** What the ticket's summary says of the change. */
  words?: BoardWords
  /** What stands at the end of the headline. */
  buttons?: ReactNode
  /** Puts what is seen of it on the clipboard as a picture. False: it is not there. */
  onCopy?: ((board: HTMLElement) => Promise<boolean>) | undefined
  onDiff?: ((path: string) => void) | undefined
  /** Where it begins, and where it goes with each new one. */
  spot?: BoardSpot | undefined
  /** Where somebody is on it now. */
  onSpot?(spot: BoardSpot): void
  onOwnWindow?: ((spot: BoardSpot) => void) | undefined
  /** Where GitHub is not asked from here: the way to where it is. */
  onLookElsewhere?: (() => void) | undefined
  /** Somebody reads a box, so another board must not take the place of this one now. */
  onInUse?(isInUse: boolean): void
  /** It goes, and the keyboard was in it. */
  onGone?(): void
}

const NO_WORDS: BoardWords = { ways: [] }
const VIEWS: Array<[StoryView, string]> = [
  ['changed', 'What changed'],
  ['connects', 'How it connects'],
  ['cases', 'All cases']
]

function State({ facts, fit, onElsewhere, isExample, children }: { facts: StoryFacts; fit(part: string): boolean; onElsewhere?: (() => void) | undefined; isExample: boolean; children?: ReactNode }): JSX.Element | null {
  const { chip, items } = stateOf(facts.known)
  const press = isExample ? undefined : (facts.look ?? onElsewhere)
  const { size } = facts
  const asOf = facts.pullAt === undefined ? undefined : clockOrDate(facts.pullAt, Date.now())
  if (chip === undefined && items.length === 0 && !size && !press && !children) return null
  return (
    <div className="tale-state">
      {chip !== undefined && (
        <span className="tale-pull" title={asOf && `GitHub said so at ${asOf}`}>
          {chip}
        </span>
      )}
      {chip !== undefined && asOf !== undefined && (
        <span data-fit="asof" className={`tale-asof${fit('asof') ? ' is-in' : ''}`}>
          as of {asOf}
        </span>
      )}
      {(items.length > 0 || size) && (
        <ul>
          {items.map((i) => (
            <li key={i.text} className={i.sign && `is-${i.sign}`}>
              <Sign how={i.sign} />
              {i.text}
            </li>
          ))}
          {size && (
            <li className="tale-count">
              <span>
                {plural(size.files, 'file')}
                {size.added + size.removed > 0 && ','}
                <Lines added={size.added} removed={size.removed} />
              </span>
            </li>
          )}
        </ul>
      )}
      {press && (
        <button type="button" className="tale-look" aria-disabled={facts.isLooking} title={facts.look ? 'Asks GitHub, with your own gh' : 'Opens the board in the app'} onKeyDown={noRepeat} onClick={() => !facts.isLooking && press()}>
          {facts.isLooking ? 'Looking…' : chip === undefined ? 'Look for its pull request' : 'Look again'}
        </button>
      )}
      {facts.problem !== undefined && (
        <span className="tale-problem" role="alert" title={facts.problem}>
          {facts.problem}
        </span>
      )}
      {children}
    </div>
  )
}

function LaneBox({ id, how, open, onOpen, children }: { id: BoxId; how?: 'good' | 'bad' | undefined; open: BoxId; onOpen(id: BoxId): void; children: ReactNode }): JSX.Element {
  return (
    <button type="button" data-box={id} aria-pressed={open === id} className={`tale-row-box${how ? ` is-${how}` : ''}`} onClick={() => onOpen(id)}>
      {children}
    </button>
  )
}
/** The two lanes as lines of words, over the code. */
function Lanes({ story, open, onOpen }: { story: BoardStory; open: BoxId; onOpen(id: BoxId): void }): JSX.Element {
  return (
    <div className="tale-rows">
      {(['before', 'now'] as const).map((side) => {
        const box = story[side]
        if (!box) return null
        return (
          <div key={side} className={`tale-row is-${side}`}>
            <LaneName side={side} />
            <LaneBox id={side} open={open} onOpen={onOpen}>
              <Said text={box.text} words={box.key} />
            </LaneBox>
            {story.columns.map((c, i) => {
              const end = c[side]
              return (
                end && (
                  <span key={i} className="tale-row-end">
                    <span className="tale-on" aria-hidden="true">
                      ›
                    </span>
                    <LaneBox id={`${side}-${i}`} how={end.is} open={open} onOpen={onOpen}>
                      <span className="sr-only">{headOf(c)}: </span>
                      <Sign how={end.is} />
                      <span dir="auto">{plainText(end.text)}</span>
                    </LaneBox>
                  </span>
                )
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

interface Chosen {
  box: BoxId
  lookAt?: LookAt | undefined
}
/** Main has looked that it is the name of a box. */
const chosenAt = (spot: BoardSpot | undefined): Chosen | null => (spot?.box === undefined ? null : { box: spot.box as BoxId, ...(spot.step !== undefined && { lookAt: { step: spot.step } }) })
const spotAt = (view: StoryView, service: number, its: Chosen | null): BoardSpot => ({ view, service, ...(its && { box: its.box, ...(its.lookAt && 'step' in its.lookAt && { step: its.lookAt.step }) }) })

export function StoryBoard({ board, at, onAt, source, tests, turns, drawnAt, isExample = false, view, onView, notice, words = NO_WORDS, buttons, spot, onSpot, onCopy, onDiff, onOwnWindow, onLookElsewhere, onInUse, onGone }: Props): JSX.Element {
  const room = useRef<HTMLElement>(null)
  const inside = useRef<HTMLDivElement>(null)
  const id = useId()
  const service = board.services[at] ?? board.services[0]!
  const { story } = service
  const [chosen, setChosen] = useState<Chosen | null>(() => chosenAt(spot))
  const [lastSpot, setLastSpot] = useState(spot)
  if (spot !== lastSpot) {
    setLastSpot(spot)
    setChosen(chosenAt(spot))
  }
  const facts = useStoryFacts(source, story, tests, turns)
  const { height } = useSize(room)
  // What is said above the views comes and goes, and takes of their room.
  const says = useRef<HTMLDivElement>(null)
  const [saysHigh, setSaysHigh] = useState(0)
  useLayoutEffect(() => setSaysHigh(says.current?.clientHeight ?? 0))
  const isLow = height > 0 && height < LOW_BELOW
  const goesOut = isLow ? onOwnWindow : undefined
  const told = view === 'changed' ? story : undefined
  // It was opened while there was room for it.
  const its = told && !goesOut ? chosen : null
  const open = its?.box ?? null
  /** Which of the cases is told by itself. */
  const [oneCase, setOneCase] = useState<number | null>(null)
  const one = view === 'cases' && oneCase !== null ? board.cases[oneCase] : undefined
  const [readsLine, setReadsLine] = useState(false)
  // What is not in the words of the board, and can make a line longer.
  const files = facts.files?.map((f) => f.path).join()
  const found = useFit(room, inside, ORDERS[view], `${at}|${view}|${open !== null}|${one ? oneCase : ''}|${JSON.stringify(words)}|${drawnAt}|${JSON.stringify(facts.known)}|${facts.isLooking}|${facts.problem}|${files}|${facts.onlyComments?.size}|${saysHigh}`)
  const fit = useCallback((part: string): boolean => found === undefined || found.shown.has(part), [found])

  const [copying, setCopying] = useState<'no' | 'now' | 'done' | 'failed'>('no')
  const copy = (): void => {
    if (!onCopy || !room.current || copying === 'now') return
    setCopying('now')
    void onCopy(room.current).then((is) => setCopying(is ? 'done' : 'failed'))
  }
  useEffect(() => {
    if (copying !== 'done' && copying !== 'failed') return
    const timer = setTimeout(() => setCopying('no'), copying === 'done' ? COPIED_MS : FAILED_MS)
    return () => clearTimeout(timer)
  }, [copying])

  const { zoom, by, reset, onKey: onZoomKey, onPointerDown } = useZoom(room)
  const isStill = useMediaQuery(REDUCED_MOTION_QUERY)
  const play = usePlay(room, `${at}|${view}|${open ?? ''}|${one ? oneCase : ''}`)
  useEffect(() => onSpot?.(spotAt(view, at, its)), [onSpot, view, at, its])
  const isInUse = open !== null || one !== undefined || readsLine
  useEffect(() => {
    onInUse?.(isInUse)
    return () => onInUse?.(false)
  }, [isInUse, onInUse])
  useLayoutEffect(() => {
    const el = room.current
    return () => {
      if (el?.contains(document.activeElement)) onGone?.()
    }
  }, [onGone])

  /** Where the keyboard goes once the other half is there or gone. */
  const goal = useRef<BoxId | null>(null)
  const onOpen = useCallback(
    (box: BoxId, lookAt?: LookAt): void => {
      if (goesOut) return goesOut(spotAt(view, at, { box, lookAt }))
      goal.current = box
      setChosen((was) => (was?.box === box && !lookAt ? null : { box, lookAt }))
    },
    [goesOut, view, at]
  )
  const close = (): void => {
    goal.current = chosen?.box ?? null
    setChosen(null)
  }
  useEffect(() => {
    const box = goal.current
    if (box === null) return
    goal.current = null
    room.current?.querySelector<HTMLElement>(`[data-box="${box}"]`)?.focus({ preventScroll: true })
  }, [open])
  /** Where the keyboard goes once the cases are back. */
  const caseGoal = useRef<number | null>(null)
  const closeCase = useCallback((): void => {
    caseGoal.current = oneCase
    setOneCase(null)
  }, [oneCase])
  useEffect(() => {
    if (oneCase !== null || caseGoal.current === null) return
    room.current?.querySelector<HTMLElement>(`[data-case="${caseGoal.current}"]`)?.focus({ preventScroll: true })
    caseGoal.current = null
  }, [oneCase])
  const tellCase = shownCase(board.cases, service.situation)
  const onCase = (which: number): void => (which === tellCase && story ? onView('changed') : setOneCase(which))
  const onKey = (e: KeyboardEvent): void => {
    if (onZoomKey(e) || e.key !== 'Escape' || e.defaultPrevented || (open === null && !one && !play.isPlaying && zoom === 1)) return
    e.preventDefault()
    // One step each.
    if (play.isPlaying) play.stop()
    else if (one) closeCase()
    else if (open !== null) close()
    else reset()
  }

  const views = (
    <div className="tale-views" role="radiogroup" aria-label="What the board shows">
      {VIEWS.map(([is, label]) => (
        <button key={is} type="button" role="radio" aria-checked={view === is} onClick={() => (setOneCase(null), onView(is))}>
          {label}
          {is === 'cases' && board.cases.length > 0 && ` · ${board.cases.length}`}
        </button>
      ))}
    </div>
  )
  const look = useMemo(() => ({ open, onOpen, fit }), [open, onOpen, fit])
  const size = told && open === null ? told.size : undefined

  return (
    <div className="tale-frame">
    <article ref={room} tabIndex={-1} onPointerDown={onPointerDown} className={`tale${isExample ? ' is-example' : ''}${zoom > 1 ? ' is-zoomed' : ''}${play.isPlaying ? ' is-playing' : ''}`} aria-label={isExample ? 'Example of a board' : 'The board of this change'} onKeyDown={onKey}>
      <div ref={inside} style={zoom > 1 ? { transform: `scale(${zoom})` } : undefined} className={['tale-in', open !== null ? 'is-open' : (found?.tight ?? '')].join(' ').trim()}>
        <header className="tale-head">
          <div className="tale-top">
            <h2 dir="auto">{plainText(board.headline)}</h2>
            {isLow && views}
            {/* A page this low is a part of the board at most, and has no room for it. */}
            {onCopy && !isLow && (
              <button type="button" className="btn btn-small tale-copy" title="What you see, with the ticket's key and the day" onKeyDown={noRepeat} onClick={copy}>
                <span role="status">{copying === 'done' ? 'Copied' : 'Copy as picture'}</span>
              </button>
            )}
            {open === null && !isStill && (
              <button type="button" className="btn btn-small tale-play" title="Lights up one part after the other" onKeyDown={noRepeat} onClick={play.toggle}>
                {play.isPlaying ? 'Stop' : 'Play'}
              </button>
            )}
            {buttons}
          </div>
          <div className="tale-facts">
            {size && (
              <p className="tale-size">
                <Said text={size.text} words={size.key} /> {size.more !== undefined && <span data-fit="more" className={fit('more') ? 'is-in' : ''}><Said text={size.more} words={size.moreKey} /></span>}{' '}
                <span className="tale-from">Claude, from {plainText(size.from)}</span>
              </p>
            )}
            <State facts={facts} fit={fit} onElsewhere={onLookElsewhere} isExample={isExample}>
              {!isLow && open === null && views}
            </State>
          </div>
          {open === null && board.services.length > 1 && <ServiceTabs id={id} services={board.services} at={at} onAt={onAt} />}
        </header>
        <div ref={says} className="tale-says">
          {notice}
          {copying === 'failed' && (
            <p className="why-error" role="alert">
              The picture could not be copied. Try again, with the whole board in sight.
            </p>
          )}
        </div>
        {open === null && (
          <StoryLook.Provider value={look}>
            <div className={`tale-view is-${view}`} id={`${id}-flow`} {...(board.services.length > 1 && { role: 'tabpanel', 'aria-labelledby': `${id}-tab-${at}` })}>
              {view === 'connects' ? (
                <Connects key={at} service={service} isExample={isExample} onInUse={setReadsLine} />
              ) : view === 'cases' ? (
                one ? <OneCase board={board} its={one} isExample={isExample} onBack={closeCase} /> : <AllCases board={board} told={story ? tellCase : null} words={words} isExample={isExample} onOpen={onCase} />
              ) : told ? (
                <>
                  <Fork story={told} />
                  <MeasuredBy measure={told.measure} />
                  <Band story={told} service={service} facts={facts} />
                  <Foot story={told} />
                </>
              ) : (
                <p className="tale-none">This board was drawn before boards told a story. Draw it again to see it.</p>
              )}
            </div>
          </StoryLook.Provider>
        )}
        {told && open !== null && (
          <>
            <Lanes story={told} open={open} onOpen={onOpen} />
            <Below id={open} lookAt={its?.lookAt} onLookAt={(lookAt) => setChosen({ box: open, lookAt })} story={told} service={service} at={at} source={source} facts={facts} turns={turns} isExample={isExample} onClose={close} onDiff={onDiff} />
          </>
        )}
        {open === null && (
          <footer data-fit="last" className={`tale-last${fit('last') ? ' is-in' : ''}`}>
            {isExample
              ? 'An example with invented data, not from this ticket'
              : `Story by Claude${drawnAt === undefined ? '' : ` ${atTime(drawnAt, Date.now())}`} · code from git`}
          </footer>
        )}
      </div>
    </article>
      {zoom > 1 && (
        <div className="tale-zoom" role="group" aria-label="Size of the board">
          <button type="button" aria-label="Smaller" onClick={() => by(-1)}>
            −
          </button>
          <span role="status">{Math.round(zoom * 100)}%</span>
          <button type="button" aria-label="Larger" aria-disabled={zoom === MOST_ZOOM} onClick={() => by(1)}>
            +
          </button>
          <button type="button" onClick={reset}>
            Fit
          </button>
        </div>
      )}
    </div>
  )
}
