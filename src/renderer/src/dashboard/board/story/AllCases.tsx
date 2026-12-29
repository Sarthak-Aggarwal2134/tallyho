// "All cases": what is another one now, what can go wrong now, and what is as before, each with what follows from it, how often it happens where somebody has
// counted, and whether a test covers it. A press tells a case as the first view tells its own.
import { useCallback, useContext, useEffect, useRef, type JSX, type MouseEvent } from 'react'
import type { Board, BoardCase } from '@shared/board'
import { plainText } from '@shared/sanitize'
import { Icon } from '../../../shell/Icon'
import { useMeasured } from '../useMeasured'
import type { BoardWords } from '../words'
import { Place } from '../Place'
import { casesOf, subjectOf, whenOf, type CasePart, type CaseRow } from './caseParts'
import { Arrows, measureFork, Sign } from './Fork'
import { StoryLook } from './storyLook'

/** What takes the room, one after the other. The cases themselves always stand there. */
export const CASES_ORDER = ['part', 'told', 'note', 'watch', 'why', 'ways', 'asof', 'last'] as const

/** How it ends, by a sign and in words. */
const Ends = ({ how, text }: { how: 'good' | 'bad' | undefined; text: string }): JSX.Element => (
  <span className={`case-end${how ? ` is-${how}` : ''}`}>
    <Sign how={how} />
    <span dir="auto">{text}</span>
  </span>
)
const Test = ({ test, isExample }: { test: BoardCase['test']; isExample: boolean }): JSX.Element | null => (test === undefined ? null : test === 'none' ? <b>none</b> : <Place {...test} isExample={isExample} isCut />)

interface Props {
  board: Board
  /** The case that the first view tells: it is told there. */
  told: number | null
  words: BoardWords
  isExample: boolean
  onOpen(at: number): void
}
export function AllCases({ board: { cases, casesOf: subject, oftenIn, watch }, told, words, isExample, onOpen }: Props): JSX.Element {
  const { fit } = useContext(StoryLook)
  const parts = casesOf(cases)
  const [hasOften, hasTests] = [cases.some((c) => c.often !== undefined), cases.some((c) => c.test !== undefined)]
  const its = (part: string, className = ''): { 'data-fit': string; className: string } => ({ 'data-fit': part, className: `${className}${fit(part) ? ' is-in' : ''}`.trim() })
  const press = (e: MouseEvent<HTMLElement>, at: number): void => {
    if (e.target instanceof Element && (e.target.closest('.board-place') || (e.target.closest('button') === null && window.getSelection()?.toString()))) return
    onOpen(at)
  }
  const row = ({ its: c, at, now }: CaseRow, is: CasePart['is'], order: number): JSX.Element => (
    <tr key={at} data-play={order} onClick={(e) => press(e, at)}>
      <th scope="row">
        <span className="case-when">
          {is === 'risk' && <Icon name="triangle-alert" size={14} />}
          <button type="button" data-case={at} title={told === at ? 'The first view tells this one' : 'Tell it as in the first view'}>
            <span dir="auto">{plainText(c.when)}</span>
          </button>
        </span>
        {told === at && <span {...its('told case', 'case-told')}>told in “What changed”</span>}
      </th>
      <td data-label="Before">{c.before === undefined ? <span className="tale-quiet">not told</span> : <Ends how={c.was} text={plainText(c.before)} />}</td>
      <td data-label="Now">
        {now === undefined ? <span className="tale-quiet">the same</span> : <Ends how={c.is} text={now} />}
        {c.note !== undefined && (
          <span {...its(`note case-${at}`, 'case-note')} dir="auto">
            {plainText(c.note)}
          </span>
        )}
      </td>
      {hasOften && <td data-label={oftenIn === undefined ? 'How often' : plainText(oftenIn)}>{c.often !== undefined ? plainText(c.often) : is !== 'same' && <span className="tale-quiet">not known</span>}</td>}
      {hasTests && (
        <td data-label="Test">
          <Test test={c.test} isExample={isExample} />
        </td>
      )}
    </tr>
  )
  let order = 0
  return (
    <>
      {parts.length === 0 ? (
        <p className="tale-none">Claude named no case.</p>
      ) : (
        <table className="cases">
          <thead>
            <tr>
              <th scope="col">{subject === undefined ? 'When' : <span dir="auto">When {subjectOf(subject)} …</span>}</th>
              <th scope="col">Before</th>
              <th scope="col">Now</th>
              {hasOften && (
                <th scope="col" className="is-often">
                  <span dir="auto">{oftenIn === undefined ? 'How often' : plainText(oftenIn)}</span>
                </th>
              )}
              {hasTests && (
                <th scope="col" className="is-test">
                  Test
                </th>
              )}
            </tr>
          </thead>
          {parts.map(({ is, title, rows }) => (
            <tbody key={is} className={`is-${is}`}>
              <tr {...its(`part ${is}`, 'case-part')}>
                <th scope="colgroup" colSpan={3 + Number(hasOften) + Number(hasTests)}>
                  {title}
                </th>
              </tr>
              {rows.map((r) => row(r, is, ++order))}
            </tbody>
          ))}
        </table>
      )}
      {(watch !== undefined || words.why !== undefined || words.ways.length > 0) && (
        <div className="tale-foot is-cases">
          {watch !== undefined && (
            <section {...its('watch it')}>
              <h3>
                <Icon name="eye" size={15} /> Watch out
              </h3>
              <p dir="auto">{plainText(watch)}</p>
            </section>
          )}
          {words.why !== undefined && (
            <section {...its('why it')}>
              <h3>Why</h3>
              <p dir="auto">{words.why}</p>
            </section>
          )}
          {words.ways.length > 0 && (
            <section {...its('ways it')}>
              <h3>Not chosen</h3>
              <ul>
                {words.ways.map((w, i) => (
                  <li key={i} dir="auto">
                    <b>{w.name}</b>
                    {w.gist !== '' && `: ${w.gist}`}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </>
  )
}

/** One case as the first view tells its own, as far as its parts are known. Nothing of it can be opened: a case has no code of its own. */
export function OneCase({ board: { casesOf: subject, oftenIn }, its: c, isExample, onBack }: { board: Board; its: BoardCase; isExample: boolean; onBack(): void }): JSX.Element {
  const field = useRef<HTMLDivElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const arrows = useMeasured(field, useCallback((el: HTMLElement) => measureFork(el), []), [])
  useEffect(() => back.current?.focus({ preventScroll: true }), [])
  const [row] = casesOf([c]).flatMap((p) => p.rows)
  const isSame = row?.now === undefined
  return (
    <>
      <div className="case-head">
        <button ref={back} type="button" className="btn btn-small" onClick={onBack}>
          ‹ All cases
        </button>
        {c.isRisk && (
          <span>
            <Icon name="triangle-alert" size={15} /> This can go wrong now
          </span>
        )}
      </div>
      <div ref={field} className={`fork has-0${c.before === undefined ? ' has-no-before' : ''}`}>
        <Arrows arrows={arrows} />
        <div className="tale-box is-start" data-box="start" data-play={1}>
          <span className="tale-text" dir="auto">
            {whenOf(c.when, subject)}
          </span>
          {c.often !== undefined && (
            <span className="tale-note" dir="auto">
              {plainText(c.often)} {oftenIn === undefined ? 'times' : plainText(oftenIn)}
            </span>
          )}
        </div>
        {c.before !== undefined && (
          <section className="fork-lane is-before" aria-label="Before">
            <span className="fork-side">Before</span>
            <div data-box="before" data-play={2} className={`tale-box is-end${c.was ? ` is-${c.was}` : ''}`}>
              <span className="tale-text">
                <Sign how={c.was} />
                <span dir="auto">{plainText(c.before)}</span>
              </span>
            </div>
          </section>
        )}
        <section className="fork-lane is-now" aria-label="Now">
          <span className="fork-side">Now</span>
          <div data-box="now" data-play={3} className={`tale-box is-end${c.is ? ` is-${c.is}` : ''}${isSame ? ' is-missing' : ''}`}>
            <span className="tale-text">
              <Sign how={c.is} />
              <span dir="auto">{row?.now ?? 'The same as before'}</span>
            </span>
            {c.note !== undefined && (
              <span className="tale-note" dir="auto">
                {plainText(c.note)}
              </span>
            )}
            {c.test !== undefined && <span className="tale-real is-place">{c.test === 'none' ? <b>No test covers this.</b> : <>Test: <Place {...c.test} isExample={isExample} /></>}</span>}
          </div>
        </section>
      </div>
    </>
  )
}
