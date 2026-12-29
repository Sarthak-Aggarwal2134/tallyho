// The code of a step that did not change, as it is now, with the lines that matter for the case marked. And who uses a function, by the code graph.
import { useEffect, useState, type JSX } from 'react'
import type { StepCode, StepUse } from '@shared/board'
import { plainText } from '@shared/sanitize'
import { plural } from '../../change/parts'
import { Place } from '../Place'
import type { StorySource } from './source'

export type ReadStep = StepCode | { is: 'reading' }
/** Read when it is chosen, and after each turn. */
export function useStep(source: StorySource, service: number, step: number | undefined, turns: number): ReadStep | undefined {
  const [read, setRead] = useState<{ source: StorySource; service: number; step: number; code: StepCode } | undefined>()
  useEffect(() => {
    if (step === undefined) return
    let isOver = false
    const take = (code: StepCode): void => void (isOver || setRead({ source, service, step, code }))
    void source.step(service, step).then(take, () => take({ is: 'unread' }))
    return () => {
      isOver = true
    }
  }, [source, service, step, turns])
  if (step === undefined) return undefined
  return read?.source === source && read.service === service && read.step === step ? read.code : { is: 'reading' }
}

export function StepLines({ read }: { read: ReadStep }): JSX.Element {
  if (read.is !== 'lines') return <p className="tale-no-code">{{ reading: 'Reading the lines…', gone: 'This function is not there any more.', unread: 'Its code cannot be read now.' }[read.is]}</p>
  return (
    <div className="tale-lines" role="group" aria-label="The code as it is" tabIndex={0}>
      {read.rows.map(({ at, text, isKey }, i) => (
        <div key={at} role="presentation">
          {i > 0 && read.rows[i - 1]!.at !== at - 1 && (
            <div className="tale-gap" aria-hidden="true">
              ···
            </div>
          )}
          <div className={`tale-line${isKey ? ' is-key' : ''}`}>
            <span className="tale-number">{at}</span>
            <span className="tale-sign-of" aria-hidden="true">
              {isKey ? '›' : ''}
            </span>
            <code>
              {isKey && <span className="sr-only">This matters: </span>}
              {text}
            </code>
          </div>
        </div>
      ))}
    </div>
  )
}

const List = ({ title, its: { count, some }, isExample }: { title: string; its: { count: number; some: StepUse[] }; isExample: boolean }): JSX.Element => (
  <details className="trail-uses">
    <summary title="By the code graph of this repo">{title}</summary>
    <ul>
      {some.map((u, i) => (
        <li key={i}>
          <span dir="auto">{plainText(u.name)}</span> <Place file={u.file} {...(u.line !== undefined && { line: u.line })} isExample={isExample} />
        </li>
      ))}
      {count > some.length && <li className="tale-quiet">and {count - some.length} more</li>}
    </ul>
  </details>
)
/** Nothing where the graph does not know the function: that nobody uses it would be made up. */
export function Uses({ read, isExample }: { read: ReadStep | undefined; isExample: boolean }): JSX.Element | null {
  if (read?.is !== 'lines' || (!read.usedBy && !read.uses)) return null
  const { usedBy, uses } = read
  return (
    <>
      {usedBy && <List title={`Used in ${plural(usedBy.count, 'place')}`} its={usedBy} isExample={isExample} />}
      {uses && <List title={uses.count === 1 ? `Builds on ${plainText(uses.some[0]!.name)}` : `Builds on ${plural(uses.count, 'function')}`} its={uses} isExample={isExample} />}
    </>
  )
}
