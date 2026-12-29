// All of one line: what goes in and comes back, before and now, what happens when it goes wrong, and the places in the code.
import type { JSX } from 'react'
import { hasChanged, type BoardNeighbour, type BoardValue } from '@shared/board'
import { plainText } from '@shared/sanitize'
import { Icon } from '../../shell/Icon'
import { noRepeat } from '../../terminal/presses'
import { Dialog } from '../../tickets/Dialog'
import { EMPTY, lineOf } from './boardView'
import { Place } from './Place'

const SAMPLE = { test: 'The values are examples from a test.', code: 'The values are examples from the code.', 'made-up': 'The values are examples that Claude made up.' } as const

const Said = ({ word, text, tone }: { word: string; text: string | undefined; tone?: string | undefined }): JSX.Element => (
  <div className={tone}>
    <dt>{word}</dt>
    <dd dir="auto">
      {tone === 'is-fails' && <Icon name="x" size={13} strokeWidth={3} />}
      {text === undefined ? <span className="board-none">not there</span> : <bdi>{plainText(text) || EMPTY}</bdi>}
    </dd>
  </div>
)

function Values({ title, values, isNew }: { title: string; values: readonly BoardValue[]; isNew: boolean }): JSX.Element | null {
  if (values.length === 0) return null
  return (
    <section>
      <h3>{title}</h3>
      <ul className="line-values">
        {values.map((v, i) => (
          <li key={i}>
            <span className="board-name">
              <code dir="auto">{plainText(v.name)}</code>
              {v.type !== undefined && <span className="board-type">{plainText(v.type)}</span>}
            </span>
            {(v.before !== undefined || v.now !== undefined) && (
              <dl>
                {!hasChanged(v) ? (
                  <Said word="Before and now" text={v.now} />
                ) : (
                  <>
                    {!isNew && <Said word="Before" text={v.before} tone={v.fails ? 'is-fails' : undefined} />}
                    <Said word="Now" text={v.now} tone={isNew ? undefined : 'is-changed'} />
                  </>
                )}
              </dl>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

export function LineDialog({ neighbour: n, service, isCaller, isExample, onClose }: { neighbour: BoardNeighbour; service: string; isCaller: boolean; isExample: boolean; onClose(): void }): JSX.Element {
  const [name, main] = [plainText(n.name), plainText(service)]
  const line = lineOf(n)
  return (
    <Dialog title={isCaller ? `${name} and ${main}` : `${main} and ${name}`} onClose={onClose}>
      <div className="line-all">
        <button type="button" className="btn btn-ghost line-close" onKeyDown={noRepeat} onClick={onClose}>
          Close
        </button>
        {n.does !== undefined && <p dir="auto">{plainText(n.does)}</p>}
        {line !== 'there' && <p>{line === 'new' ? 'This line is new: nothing went over it before.' : 'Nothing goes over this line any more.'}</p>}
        {n.howBefore !== undefined ? (
          <section>
            <h3>The call</h3>
            <ul className="line-values is-code">
              <li>
                <dl>
                  <Said word="Before" text={n.howBefore} />
                  <Said word="Now" text={n.how} tone="is-changed" />
                </dl>
              </li>
            </ul>
          </section>
        ) : (
          n.how !== undefined && <code className="line-how">{plainText(n.how)}</code>
        )}
        <Values title="What goes in" values={n.in} isNew={line === 'new'} />
        <Values title="What comes back" values={n.out} isNew={line === 'new'} />
        {n.wrong.length > 0 && (
          <section>
            <h3>When it goes wrong</h3>
            <ul className="line-wrong">
              {n.wrong.map((w, i) => (
                <li key={i} dir="auto">
                  {plainText(w)}
                </li>
              ))}
            </ul>
          </section>
        )}
        {n.file !== undefined && (
          <section>
            <h3>In the code</h3>
            <Place {...n} isExample={isExample} isWhole />
          </section>
        )}
        {n.sample !== undefined && <p className="line-sample">{SAMPLE[n.sample]}</p>}
      </div>
    </Dialog>
  )
}
