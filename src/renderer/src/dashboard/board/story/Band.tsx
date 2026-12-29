// The second band of the first view, below the two lanes: the way through the code, what goes in and out, and where the change is and how it is tested. Each
// of the three stands there whole when it has the room, and else as its heading, which leads to the same below the box that changed. The way through the code
// has a short form between the two.
import { useContext, type JSX, type ReactNode } from 'react'
import type { BoardPlace, BoardService, BoardStory } from '@shared/board'
import { fileNameOf } from '@shared/changePicture'
import { plainText, showUnseenName } from '@shared/sanitize'
import { Icon } from '../../../shell/Icon'
import { plural } from '../../change/parts'
import { PathLost, SmallPath } from './Path'
import { MOST_SHORT } from './pathParts'
import type { StoryFacts } from './source'
import { StoryLook } from './storyLook'
import { filesOf, valuesOf, type ChangedFileRow, type ValueRow } from './storyParts'

/** So many places in the code, where there is no path of the case. */
const MOST_PLACES = 3

/**
 * `kind`: by which it is measured. `count`: what the heading says of it where not all of it is there. It stands there always, as the measuring changes
 * classes and nothing else, and so do both forms of a part with a longer one (`more`): the style shows one of them.
 */
function Part({ kind, title, count, more, children }: { kind: string; title: string; count: string; more?: { kind: string; its: ReactNode } | undefined; children: ReactNode }): JSX.Element {
  const { fit, onOpen } = useContext(StoryLook)
  const isWhole = more !== undefined && fit(more.kind)
  return (
    <section className={`band-part is-${kind}`} aria-label={title}>
      <h3>
        <button type="button" onClick={() => onOpen('now')}>
          {title} <span className="band-count">· {count} ›</span>
        </button>
      </h3>
      {more && (
        <div data-fit={more.kind} className={`is-long${isWhole ? ' is-in' : ''}`} aria-hidden={!isWhole || undefined}>
          {more.its}
        </div>
      )}
      <div data-fit={kind} className={`${more ? 'is-brief' : ''}${fit(kind) ? ' is-in' : ''}`.trim()} aria-hidden={isWhole || undefined}>
        {children}
      </div>
    </section>
  )
}

const placeText = ({ file, line }: BoardPlace): string => `${plainText(fileNameOf(file ?? ''))}${line === undefined ? '' : `:${line}`}`

function Places({ explains }: { explains: BoardStory['explains'] }): JSX.Element {
  const { onOpen } = useContext(StoryLook)
  return (
    <ul className="band-places">
      {explains.slice(0, MOST_PLACES).map((e, i) => (
        <li key={i}>
          <button type="button" title={showUnseenName(e.file)} onClick={() => onOpen('now', { file: e.file, line: e.line })}>
            <code>{placeText(e)}</code> <span dir="auto">{plainText(e.text)}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function Values({ rows: all }: { rows: readonly ValueRow[] }): JSX.Element {
  const changed = all.filter((r) => !r.isSame)
  /** Then a column of "not there" says nothing, and one sentence says all. */
  const isNew = changed.every((r) => r.before === undefined)
  const rows = isNew ? changed : all
  return (
    <table className={`band-values${isNew ? ' is-new' : ''}`}>
      {isNew && <caption>None of these was there before.</caption>}
      <thead>
        <tr>
          <th scope="col">
            <span className="sr-only">What</span>
          </th>
          {!isNew && <th scope="col">Before</th>}
          <th scope="col">Now</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i} className={r.isSame && 'is-same'}>
            <th scope="row">{r.who === undefined ? <span dir="auto">{r.name}</span> : <><span dir="auto">{r.who}</span> <code dir="auto">{r.name}</code></>}</th>
            {!isNew && (
              <td className={r.fails ? 'is-bad' : undefined}>
                {r.fails && <Icon name="x" size={12} strokeWidth={3} />}
                <span dir="auto">{r.before === undefined ? 'not there' : r.before || '(empty)'}</span>
              </td>
            )}
            <td className="is-now" dir="auto">
              {r.now === undefined ? 'not there' : r.now || '(empty)'}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

/** "+13 −2". A side without lines is not there. */
export const Lines = ({ added = 0, removed = 0 }: Pick<ChangedFileRow, 'added' | 'removed'>): JSX.Element => (
  <>
    {added > 0 && <span className="is-good"> +{added.toLocaleString('en-US')}</span>}
    {removed > 0 && <span className="is-bad"> −{removed.toLocaleString('en-US')}</span>}
  </>
)
function Where({ facts, story: { tests, now } }: { facts: StoryFacts; story: BoardStory }): JSX.Element {
  const { shown, comments, more } = filesOf(facts.files ?? [], { place: now.file, onlyComments: facts.onlyComments })
  const rest = [comments > 0 && plural(comments, 'comment'), more > 0 && plural(more, 'more file')].filter(Boolean).join(' and ')
  return (
    <div className="band-where">
      {shown.length > 0 && (
        <ul>
          {shown.map((f, i) => (
            <li key={f.path} title={showUnseenName(f.path)}>
              <code>{plainText(fileNameOf(f.path))}</code>
              <Lines {...f} />
              {i === shown.length - 1 && rest !== '' && <span className="tale-quiet"> and {rest}</span>}
            </li>
          ))}
        </ul>
      )}
      {tests.length === 0 ? (
        <p className="tale-quiet">Claude named no test for this case.</p>
      ) : (
        <ul>
          {tests.map((t, i) => (
            <li key={i}>
              <span className="tale-quiet">tests</span> <span dir="auto">{plainText(t.says)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export function Band({ story, service, facts }: { story: BoardStory; service: BoardService; facts: StoryFacts }): JSX.Element | null {
  const { fit } = useContext(StoryLook)
  const rows = valuesOf(service)
  const { explains, tests, path, isPathLost } = story
  const files = facts.files?.length ?? 0
  const hasWhere = files > 0 || tests.length > 0
  if (!path && !isPathLost && explains.length === 0 && rows.length === 0 && !hasWhere) return null
  const counted = [files > 0 && plural(files, 'file'), tests.length > 0 && plural(tests.length, 'test')].filter(Boolean).join(', ')
  return (
    <div data-fit="band" data-play={6} className={`tale-band${fit('band') ? ' is-in' : ''}`}>
      {(path || isPathLost || explains.length > 0) && (
        <Part kind="short" title="Through the code" count={path ? plural(path.steps.length, 'step') : explains.length > 0 ? plural(Math.min(MOST_PLACES, explains.length), 'place') : 'no path'} more={path && path.steps.length > MOST_SHORT ? { kind: 'way', its: <SmallPath path={path} /> } : undefined}>
          {path ? (
            <SmallPath path={path} most={MOST_SHORT} />
          ) : (
            <>
              {explains.length > 0 && <Places explains={explains} />}
              {isPathLost && <PathLost />}
            </>
          )}
        </Part>
      )}
      {rows.length > 0 && (
        <Part kind="values" title={rows.every((r) => r.who === undefined) ? 'What is set' : 'What goes in and out'} count={plural(rows.length, 'value')}>
          <Values rows={rows} />
        </Part>
      )}
      {hasWhere && (
        <Part kind="where" title="Where, and how it is tested" count={counted}>
          <Where facts={facts} story={story} />
        </Part>
      )}
    </div>
  )
}
