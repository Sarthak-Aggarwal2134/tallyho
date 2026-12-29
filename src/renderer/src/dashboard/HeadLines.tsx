// What a ticket has to say under its header, in one place: the most urgent line whole, and how many more there are, which opens the others. Every
// kind of line has its rank here. Each line more would take from the tab below.
import { useId, useLayoutEffect, useRef, useState, type JSX, type MouseEvent, type ReactNode } from 'react'
import { SETTLES_MS } from '../meetings/useStrip'
import { Icon } from '../shell/Icon'
import { noRepeat } from '../terminal/presses'

/** The most urgent first. One that failed, or that is not sure, comes right behind the first of these, whatever its kind (`rankOf()`). */
const ORDER = [
  /** Jira may have made an issue for this ticket: nothing begins before that is said. */
  'doubt',
  /** He has just marked it done, and its folder goes in seconds. */
  'done-folder',
  /** It waits for the user. */
  'plan',
  /** The next merge will stop at it. */
  'same-lines',
  /** A session that was taken over: he closes it there, and then presses Resume. */
  'elsewhere',
  /** Claude does not know of a ticket that was joined to this one. */
  'joined',
  /** Something is new in a ticket that is kept side by side with this one, and Claude has not heard of it. */
  'beside-news',
  /** The port is another one than before. */
  'port',
  'memory',
  /** Another ticket changes the same file, on other lines or on lines that nobody can tell. */
  'same-file',
  /** Another ticket may be about the same work. */
  'match',
  /** One that is kept side by side with it. Nothing is to be done. */
  'beside',
  'note',
  /** Claude is at it, and nobody has to do anything. */
  'plan-going'
] as const
export type LineKind = (typeof ORDER)[number]

/**
 * What one line says and does. It is data and no component, and what it keeps for itself stays in the hook that makes it: a line comes and goes, and changes
 * its place.
 */
export interface HeadLine {
  /** It stays the same line when its kind changes. Its class is `<id>-line`. */
  id: string
  kind: LineKind
  /** What it is about, when its buttons are for that one thing: with another one it is as if another line had come. */
  about?: string | undefined
  words: ReactNode
  icon?: ReactNode
  /** What can be done about it, behind the words. */
  ways?: ReactNode
  /** Opens under it. */
  below?: ReactNode
  problem?: string | null
  /** Nobody knows how something went, or it did not go. */
  isUnsure?: boolean
  tour?: string
  /** The user has read it. Without this it goes by itself, once there is nothing to say any more. */
  onPutAway?(): void
  /** Where the keyboard goes when this was the last line. */
  backTo?: string
}

const TAB = '.tab[aria-selected="true"]'
/** Main has answered by then, or the user is at something else. */
const LEAVES_MS = 10_000

/** What failed, or may have, comes right behind a question that stops all else. */
const rankOf = (line: HeadLine): number => (line.isUnsure && line.kind !== 'doubt' ? 0.5 : ORDER.indexOf(line.kind))
const needsLook = (line: HeadLine): boolean => line.isUnsure === true || line.problem != null

function Line({ line, id, isShown, isBeside, onPutAway }: { line: HeadLine; id: string; isShown: boolean; isBeside: boolean; onPutAway(line: HeadLine): void }): JSX.Element {
  const { words, icon, ways, below, problem, tour, isUnsure } = line
  return (
    <div id={id} data-line={line.id} data-tour={isShown ? tour : undefined} hidden={!isShown} className={`head-line ${line.id}-line${isUnsure ? ' is-unsure' : ''}${isBeside ? ' has-more' : ''}`}>
      <div className="head-row">
        <div className="head-words">
          {icon}
          <p role="status">{words}</p>
        </div>
        {ways}
        {line.onPutAway && (
          <button type="button" className="btn btn-small btn-ghost head-cross" aria-label="Put this line away" title="Put this line away" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && onPutAway(line)}>
            <Icon name="x" size={12} />
          </button>
        )}
      </div>
      {problem != null && (
        <p className="inline-error small" role="alert">
          {problem}
        </p>
      )}
      {below}
    </div>
  )
}

/** Its parent keys it by the ticket. */
export function HeadLines({ lines }: { lines: ReadonlyArray<HeadLine | undefined> }): JSX.Element | null {
  const [isOpen, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const baseId = useId()
  const all = lines.filter((line) => line !== undefined).sort((a, b) => rankOf(a) - rankOf(b))
  const [first, ...rest] = all
  // What has the keyboard before the lines change. The page is asked, as no event tells of it while the window is behind another one.
  const withKeyboard = document.activeElement instanceof HTMLElement && root.current?.contains(document.activeElement) ? document.activeElement : undefined
  // Nothing takes a line out of his hands: when another one comes before it, all are shown.
  if (!isOpen && withKeyboard && rest.some((line) => line.id === withKeyboard.closest<HTMLElement>('[data-line]')?.dataset['line'])) setOpen(true)

  const ids = all.map((line) => line.id).join(' ')
  const shown = isOpen ? ids : (first?.id ?? '')
  const said = (isOpen ? all : all.slice(0, 1)).map((line) => JSON.stringify([line.id, line.about])).join('\n')
  /** The line whose cross was pressed, until it is gone: main may have to hear of it first. */
  const leaving = useRef<{ line: HeadLine; at: number } | undefined>(undefined)
  const stood = useRef<string[] | undefined>(undefined)
  const movedAt = useRef(-Infinity)
  useLayoutEffect(() => {
    const now = said.split('\n').filter(Boolean)
    const before = stood.current
    stood.current = now
    // One that comes behind the others moves nothing.
    if (before && now.some((line, i) => i < before.length && line !== before[i])) movedAt.current = performance.now()
  }, [said])
  useLayoutEffect(() => {
    const isNowhere = document.activeElement === null || document.activeElement === document.body
    const gone = leaving.current
    if (gone && !ids.split(' ').includes(gone.line.id)) {
      leaving.current = undefined
      // Whoever has gone elsewhere meanwhile stays there.
      if (!isNowhere || performance.now() - gone.at > LEAVES_MS) return
      const next = root.current?.querySelector<HTMLElement>('.head-line:not([hidden]) .head-cross, .head-more') ?? document.querySelector<HTMLElement>(gone.line.backTo ?? TAB) ?? document.querySelector<HTMLElement>(TAB)
      next?.focus()
    } else if (isNowhere && withKeyboard?.isConnected) {
      // Its line has only got another place, and the browser lets go of the keyboard for that.
      withKeyboard.focus()
    }
    // Only when the lines change, and not when the keyboard goes from one to another.
  }, [ids, shown])
  useLayoutEffect(() => {
    // It did not go, and says why.
    if (all.find((line) => line.id === leaving.current?.line.id)?.problem != null) leaving.current = undefined
  })

  const putAway = (line: HeadLine): void => {
    leaving.current = { line, at: performance.now() }
    line.onPutAway?.()
  }
  /** What he pressed for was where this line is now. It never comes back once it is put away. */
  const waitForLines = (e: MouseEvent): void => {
    if (performance.now() - movedAt.current >= SETTLES_MS || (e.target as Element).closest('.head-more')) return
    e.preventDefault()
    e.stopPropagation()
  }
  if (!first) return null

  const looks = rest.filter(needsLook).length
  const look = looks === 0 ? '' : `, ${looks === 1 ? 'one needs' : `${looks} need`} a look`
  const moreWords = `${rest.length} more ${rest.length === 1 ? 'line' : 'lines'} about this ticket${look}`
  const lineOf = (line: HeadLine, isShown: boolean): JSX.Element => <Line key={line.id} id={`${baseId}${line.id}`} line={line} isShown={isShown} isBeside={line === first && rest.length > 0} onPutAway={putAway} />
  // One list: a line that gets another place stays the same one.
  return (
    <div ref={root} className={`head-lines${isOpen ? ' is-open' : ''}`} data-tour="head-lines" onClickCapture={waitForLines}>
      {[
        lineOf(first, true),
        rest.length > 0 && (
          <button
            key=" more"
            type="button"
            className={`btn btn-small btn-ghost head-more${looks > 0 ? ' needs-look' : ''}`}
            aria-expanded={isOpen}
            aria-controls={rest.map((line) => `${baseId}${line.id}`).join(' ')}
            aria-label={moreWords}
            onKeyDown={noRepeat}
            onClick={() => setOpen(!isOpen)}
          >
            {looks > 0 && <i className="row-dot dot-needs-you" aria-hidden="true" />}
            {rest.length} more{look} <Icon name="chevron-down" size={12} />
          </button>
        ),
        // A line that comes behind the first one is not read out by itself.
        rest.length > 0 && !isOpen && (
          <span key=" said" className="sr-only" role="status">
            {moreWords}
          </span>
        ),
        ...rest.map((line) => lineOf(line, isOpen))
      ]}
    </div>
  )
}
