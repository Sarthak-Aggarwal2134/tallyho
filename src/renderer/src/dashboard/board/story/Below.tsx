// What stands below a box that was opened: why the change is here, its lines with what they do, what goes in and out, the tests for this case, and
// what to know before one changes it. Whatever is Claude's word says so; the lines, their numbers and their count are git's.
import type { JSX, ReactNode } from 'react'
import type { BoardService, BoardStory, StoryStep } from '@shared/board'
import { fileNameOf } from '@shared/changePicture'
import { showUnseenName, plainText } from '@shared/sanitize'
import { Icon } from '../../../shell/Icon'
import { noRepeat } from '../../../terminal/presses'
import { Place } from '../Place'
import { By, byOf } from './By'
import { Code, useLines } from './Code'
import { Chip } from './Fork'
import { libraryText, Path, PathLost } from './Path'
import { explainsOf, firstStepOf, offPath, testedText } from './pathParts'
import type { StoryFacts, StorySource } from './source'
import { StepLines, Uses, useStep } from './StepLines'
import type { LookAt } from './storyLook'
import { placedIn, placeOf, valuesOf, type BoxId, type Placed } from './storyParts'

/** What the lines do, each sentence with its own, and what happened at the step before and now. */
function Does({ explains, step, uses }: { explains: Placed[]; step?: StoryStep | undefined; uses: JSX.Element }): JSX.Element {
  const words: Array<[head: string | undefined, text: string | undefined]> = [[undefined, explains.length > 0 ? undefined : step?.says], ...explains.map((e): [string, string] => [`Line ${e.line}${e.isLost ? ', when it was drawn' : ''}:`, e.text]), ['Before:', step?.was], ['Now:', step?.is]]
  const said = words.flatMap(([head, text]) => (text === undefined ? [] : [{ head, text }]))
  return (
    <section className="tale-does">
      <h3>
        What it does <By />
      </h3>
      {said.length === 0 ? (
        <p className="tale-quiet">Claude said nothing of {step ? 'this step' : 'these lines'}.</p>
      ) : (
        <ul>
          {said.map(({ head, text }, i) => (
            <li key={i} dir="auto">
              {head !== undefined && <b>{head}</b>} {plainText(text)}
            </li>
          ))}
        </ul>
      )}
      {uses}
    </section>
  )
}

/** The code in the middle: of the step that is chosen, or of the place that the box names. */
function Middle({ name, step, file, isChanged, children }: { name: string; step?: StoryStep | undefined; file: string | undefined; isChanged: boolean | undefined; children: ReactNode }): JSX.Element {
  const [where, what] = step?.library ? [`${libraryText(step.library)} · ${fileNameOf(step.file)}`, 'not our code'] : [file, isChanged === undefined ? undefined : isChanged ? 'changed' : 'not changed']
  return (
    <section className="tale-file">
      <h3>
        <span dir="auto">{name}</span>
        {where !== undefined && (
          <span className="tale-path" title={file && showUnseenName(file)}>
            {' '}
            {showUnseenName(where)}
            {what !== undefined && ` · ${what}`}
          </span>
        )}
      </h3>
      {children}
    </section>
  )
}

function Values({ service }: { service: BoardService }): JSX.Element {
  const rows = valuesOf(service).filter((r) => !r.isSame)
  return (
    <section>
      <h3>
        What goes in and out <By />
      </h3>
      {rows.length === 0 ? (
        <p className="tale-quiet">Claude named no value that is another one now.</p>
      ) : (
        <ul className="tale-values">
          {rows.map((r, i) => (
            <li key={i}>
              {r.who !== undefined && (
                <span className="tale-quiet" dir="auto">
                  {r.who}{' '}
                </span>
              )}
              <code dir="auto">{r.name}</code>{' '}
              <span className={r.fails ? 'is-bad' : 'tale-quiet'}>
                {r.fails && <Icon name="x" size={12} strokeWidth={3} />}
                <span className="sr-only">Before: </span>
                <span dir="auto">{r.before === undefined ? 'not there' : r.before || '(empty)'}</span>
              </span>{' '}
              <span aria-hidden="true">→</span>{' '}
              <span className="is-now">
                <span className="sr-only">Now: </span>
                <span dir="auto">{r.now === undefined ? 'not there' : r.now || '(empty)'}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

interface Props {
  id: BoxId
  /** What was chosen in the code, where it is something else than what the box tells of. */
  lookAt?: LookAt | undefined
  onLookAt(at: LookAt): void
  story: BoardStory
  service: BoardService
  /** Which of the board's services it is. */
  at: number
  source: StorySource
  facts: StoryFacts
  turns: number
  isExample: boolean
  onClose(): void
  /** Opens the tab Changes at this file. Absent where there is none. */
  onDiff?: ((path: string) => void) | undefined
}

export function Below({ id, lookAt, onLookAt, story, service, at, source, facts, turns, isExample, onClose, onDiff }: Props): JSX.Element {
  const { path } = story
  const chosen = path && (lookAt && 'step' in lookAt && path.steps[lookAt.step] ? lookAt.step : firstStepOf(path, story, id))
  const step = chosen === undefined ? undefined : path?.steps[chosen]
  const { file, line } = step ?? (lookAt && !('step' in lookAt) ? lookAt : placeOf(story, id))
  /** Claude can name a file that did not change: then there are no changed lines, and nothing is said in their place. */
  const isChanged = step && !step.isChanged ? false : file === undefined || facts.paths === undefined || facts.paths.has(file)
  const read = useLines(source, isChanged ? file : undefined, turns)
  const who = plainText((id === 'before' ? story.before?.who : undefined) ?? story.now.who ?? service.name)
  const code = useStep(source, at, chosen, turns)
  const said = step && path ? (isChanged ? explainsOf(path.steps, step, story.explains) : []) : story.explains.filter((e) => e.file === file)
  const explains: Placed[] = read?.is === 'lines' ? placedIn(read.hunks, said) : said
  /** Where the step is now, as lines can have come before it. */
  const [from, to] = step && code?.is === 'lines' && code.to !== undefined ? [code.rows[0]?.at, code.to] : [line, step?.to]
  const { risk, tests, know, whyHere } = story
  const tested = path && testedText(path)
  const isUntested = risk !== undefined && risk !== 'none' && risk.test === 'none'
  return (
    <div className="tale-below" role="region" aria-label={`The code of ${who}`}>
      <header>
        <h3>
          {whyHere === undefined ? (
            <span dir="auto">{who}</span>
          ) : (
            <>
              <span dir="auto">{plainText(whyHere)}</span> <By />
            </>
          )}
        </h3>
        {onDiff && file !== undefined && (isChanged || (step?.isUnsure && facts.paths?.has(file))) && (
          <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={() => onDiff(file)}>
            See the whole diff
          </button>
        )}
        <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={onClose}>
          Close <Icon name="x" size={12} />
        </button>
      </header>
      <div className={`tale-middle${path ? ' has-path' : ''}`}>
        {path && chosen !== undefined && <Path path={path} chosen={chosen} onChoose={(n) => onLookAt({ step: n })} off={offPath(facts.files, path.steps)} />}
        <Middle name={step ? plainText(step.name) : who} step={step} file={file} isChanged={step?.isUnsure || (!step && facts.paths === undefined) ? undefined : isChanged}>
          {story.isPathLost && <PathLost />}
          {isChanged && code?.is !== 'gone' ? <Code key={`${file}:${chosen}`} file={file} read={read} explains={explains.filter((e) => !e.isLost)} at={from} to={to} /> : code ? <StepLines read={code} /> : <p className="tale-no-code">This change has no line in that file.</p>}
        </Middle>
        <Does explains={explains} step={step} uses={<Uses read={code} isExample={isExample} />} />
      </div>
      <div className="tale-three">
        <Values service={service} />
        <section>
          <h3>
            {tested === undefined ? 'Tests for this case' : 'What the tests run'} <By />
          </h3>
          {tested !== undefined && <p dir="auto">{tested}</p>}
          {tests.length === 0 ? (
            <p className="tale-quiet">Claude named none.</p>
          ) : (
            <ul>
              {tests.map((t, i) => (
                <li key={i}>
                  <span dir="auto">{plainText(t.says)}</span> <Place {...t} isExample={isExample} />
                </li>
              ))}
            </ul>
          )}
        </section>
        <section>
          {know && (
            <>
              <h3>
                Know before you change it <By who={byOf(know.by)} />
              </h3>
              <p dir="auto">{plainText(know.text)}</p>
            </>
          )}
          {risk !== undefined && (
            <>
              <h3>
                <Icon name="triangle-alert" size={15} />
                What can go wrong <By />
              </h3>
              <p dir="auto">
                {risk === 'none' ? (
                  'Claude has looked, and found nothing.'
                ) : (
                  <>
                    {plainText(risk.text)} {risk.example !== undefined && <Chip chip={{ text: risk.example }} />} {isUntested && <b>No test covers this.</b>}
                  </>
                )}
              </p>
            </>
          )}
        </section>
      </div>
    </div>
  )
}
