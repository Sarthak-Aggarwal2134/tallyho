// The path of a case: the functions in the order in which they run, and how far the case came at each, before and now. Small in the first view, where a press
// on a step opens it, and as a list to walk along beside the code of the chosen one. That a step is there, where, and whose it is comes from the files; the
// order and the marks are Claude's.
import { useContext, useRef, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import type { StepMark, StoryPath, StoryStep } from '@shared/board'
import { fileNameOf } from '@shared/changePicture'
import { plainText, showUnseenName } from '@shared/sanitize'
import { Icon } from '../../../shell/Icon'
import { plural } from '../../change/parts'
import { CutPlace } from '../Place'
import { By } from './By'
import { bandsOf, numbersOf, smallOf } from './pathParts'
import { StoryLook } from './storyLook'

const MARKS: Record<StepMark, string> = { ran: 'ran', stopped: 'stopped here', skipped: 'not reached', absent: 'was not there' }
const Mark = ({ is, when }: { is: StepMark; when: 'Before' | 'Now' }): JSX.Element => (
  <span className={`trail-mark is-${is}`}>
    <span className="sr-only">
      {' '}
      {when}: {MARKS[is]}.
    </span>
    {is === 'stopped' ? <Icon name="x" size={14} strokeWidth={3} /> : <i aria-hidden="true" />}
  </span>
)
const Heads = (): JSX.Element => (
  <>
    <span aria-hidden="true">before</span>
    <span aria-hidden="true">now</span>
  </>
)

export const libraryText = ({ name, version }: NonNullable<StoryStep['library']>): string => plainText(version === undefined ? name : `${name} ${version}`)

/** What stands in the row of a step. A place in the same file as the one above it is only its line. */
function Words({ steps, at, isInside, passed = 0 }: { steps: readonly StoryStep[]; at: number; isInside: boolean; passed?: number }): JSX.Element {
  const s = steps[at]!
  const isSameFile = at > 0 && passed === 0 && steps[at - 1]!.file === s.file
  return (
    <>
      <span className="trail-number">{numbersOf(steps)[at]}</span>
      <span className="trail-name">
        <span className="trail-what" dir="auto">
          {plainText(s.as ?? s.name)}
        </span>{' '}
        <code>
          <CutPlace name={isSameFile ? '' : plainText(fileNameOf(s.file))} line={s.line} />
        </code>
        {s.isChanged && <span className="sr-only">, changed</span>}
        {isInside && !s.library && <span className="trail-ours"> ours</span>}
      </span>
      <Mark is={s.before} when="Before" />
      <Mark is={s.now} when="Now" />
    </>
  )
}
const classOf = (s: StoryStep): string => `trail-step${s.isChanged ? ' is-changed' : ''}`
const titleOf = (s: StoryStep): string => `${showUnseenName(s.file)}:${s.line}`
const Passed = ({ n }: { n: number | undefined }): JSX.Element | null => (n === undefined ? null : <span className="trail-passed">{plural(n, 'step')} passed through</span>)

/** The steps, those of a library in its frame. A step without a row stands nowhere, and neither does a frame without one. */
function Bands({ steps, row }: { steps: readonly StoryStep[]; row(s: StoryStep, isInside: boolean): ReactNode }): JSX.Element {
  return (
    <>
      {bandsOf(steps).map(({ library, steps: its }, i) => {
        const rows = its.flatMap((s) => row(s, library !== undefined) ?? [])
        return library === undefined || rows.length === 0 ? (
          rows
        ) : (
          <div key={`band ${i}`} role="group" aria-label={`${libraryText(library)}, a library`} className="trail-band">
            <span className="trail-library" aria-hidden="true">
              {libraryText(library)} · a library
            </span>
            {rows}
          </div>
        )
      })}
    </>
  )
}

/** Claude told one. It is never gone without a word. */
export const PathLost = (): JSX.Element => <p className="tale-quiet">The path is left out: the app could not find the change on it.</p>

/** Small, for the first view: with the `most` steps that say most. */
export function SmallPath({ path: { steps }, most }: { path: StoryPath; most?: number }): JSX.Element {
  const { onOpen } = useContext(StoryLook)
  const small = smallOf(steps, most)
  return (
    <div className="band-path">
      <div className="trail-heads">
        <Heads />
      </div>
      <Bands
        steps={steps}
        row={(s, isInside) => {
          const its = small.find((x) => x.step === s)
          return (
            its && (
              <div key={its.at} role="presentation">
                {its.passed > 0 && <span className="trail-passed">{its.passed} more</span>}{' '}
                <button type="button" className={classOf(s)} title={titleOf(s)} onClick={() => onOpen('now', { step: its.at })}>
                  <Words steps={steps} at={its.at} isInside={isInside} passed={its.passed} />
                </button>
              </div>
            )
          )
        }}
      />
    </div>
  )
}

interface Props {
  path: StoryPath
  chosen: number
  onChoose(at: number): void
  /** What of the change is not on it: "tests +93". */
  off: readonly string[]
}
/** Beside the code. The arrows up and down walk along it. */
export function Path({ path: { steps, caught }, chosen, onChoose, off }: Props): JSX.Element {
  const list = useRef<HTMLDivElement>(null)
  const onKey = (e: KeyboardEvent): void => {
    const next = { ArrowDown: chosen + 1, ArrowUp: chosen - 1, Home: 0, End: steps.length - 1 }[e.key]
    if (next === undefined || e.metaKey || e.ctrlKey || e.altKey) return
    // Also at its end: else what is behind it would move.
    e.preventDefault()
    if (next < 0 || next >= steps.length) return
    onChoose(next)
    list.current?.querySelector<HTMLElement>(`[data-step="${next}"]`)?.focus()
  }
  const has = (mark: StepMark): boolean => steps.some((s) => s.before === mark || s.now === mark)
  const number = caught === undefined ? undefined : numbersOf(steps)[caught]
  const caughtIn = number === undefined ? undefined : number === '+' ? plainText(steps[caught!]!.name) : `step ${number}`
  return (
    <section className="tale-trail">
      <header>
        <h3>
          Path of this case <By />
        </h3>
        <Heads />
      </header>
      <div ref={list} role="listbox" aria-label="Path of this case" className="trail-list" onKeyDown={onKey}>
        <Bands
          steps={steps}
          row={(s, isInside) => {
            const at = steps.indexOf(s)
            return (
              <div key={at} role="presentation">
                <Passed n={s.passed} />
                <div role="option" data-step={at} aria-selected={at === chosen} tabIndex={at === chosen ? 0 : -1} className={classOf(s)} title={titleOf(s)} onClick={() => onChoose(at)}>
                  <Words steps={steps} at={at} isInside={isInside} />
                </div>
              </div>
            )
          }}
        />
      </div>
      {(has('stopped') || has('skipped')) && (
        <p className="trail-legend">
          {has('stopped') && (
            <span>
              <Icon name="x" size={12} strokeWidth={3} /> stopped here{caughtIn !== undefined && `, caught in ${caughtIn}`}
            </span>
          )}
          {has('skipped') && (
            <span className="trail-mark is-skipped">
              <i aria-hidden="true" /> not reached
            </span>
          )}
        </p>
      )}
      {off.length > 0 && <p className="trail-off">Also changed: {off.join(', ')}</p>}
    </section>
  )
}
