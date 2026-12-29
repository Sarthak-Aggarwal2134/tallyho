// The changed lines of one file, in green and red, with their numbers of now. They come from git, and never from Claude.
import { useEffect, useState, type JSX } from 'react'
import type { BoardStory } from '@shared/board'
import type { ReadBody } from '@shared/diff'
import { errorMessage } from '../../../api'
import { plural } from '../../change/parts'
import type { StorySource } from './source'
import { codeOf } from './storyParts'

export type Read = { is: 'reading' } | { is: 'failed'; why: string } | ReadBody

/** One file of the change, read when it is wanted and after each turn. */
export function useLines(source: StorySource, path: string | undefined, turns: number): Read | undefined {
  const [read, setRead] = useState<{ path: string; body: Read } | undefined>()
  useEffect(() => {
    if (path === undefined) return
    let isOver = false
    void source.file(path).then(
      (body) => isOver || setRead({ path, body }),
      (err: unknown) => isOver || setRead({ path, body: { is: 'failed', why: errorMessage(err) } })
    )
    return () => {
      isOver = true
    }
  }, [source, path, turns])
  return path === undefined ? undefined : read?.path === path ? read.body : { is: 'reading' }
}

const NOTHING = { empty: 'This file is empty.', renamed: 'This file only has another name now.', rights: 'Only the rights of this file changed.', gone: 'This file is not among the changes any more.' }
function whyNot(read: Exclude<Read, { is: 'lines' }>): string {
  switch (read.is) {
    case 'reading':
      return 'Reading the lines…'
    case 'failed':
      return `Couldn't read the lines: ${read.why}`
    case 'held':
    case 'too-large':
      return 'This file is too large to show here. The tab Changes can.'
    case 'binary':
      return 'This file has no text.'
    case 'nothing':
      return NOTHING[read.why]
  }
}

/** Keyed by its file: another one begins folded. */
export function Code({ read, file, explains, at, to }: { read: Read | undefined; file: string | undefined; explains: BoardStory['explains']; at: number | undefined; to?: number | undefined }): JSX.Element {
  const [isAll, setAll] = useState(false)
  if (read?.is !== 'lines') return <p className="tale-no-code">{read === undefined ? 'Claude named no place in the code for this.' : whyNot(read)}</p>
  return (
    <div className="tale-lines" role="group" aria-label="The changed lines" tabIndex={0}>
      {codeOf(read.hunks, explains, { file, at, to, isAll }).map((part, i) =>
        'hidden' in part ? (
          <div key={i} className="tale-gap">
            {part.hidden === 0 ? (
              <span aria-hidden="true">···</span>
            ) : (
              <button type="button" onClick={() => setAll(true)}>
                ··· <span>{plural(part.hidden, 'more changed line')}</span>
              </button>
            )}
          </div>
        ) : (
          part.rows.map((r, k) => (
            <div key={`${i}-${k}`} className={`tale-line ${r.sign === '+' ? 'is-added' : 'is-removed'}`}>
              <span className="tale-number">{r.at}</span>
              <span className="tale-sign-of" aria-hidden="true">
                {r.sign === '+' ? '+' : '−'}
              </span>
              <code>
                <span className="sr-only">{r.sign === '+' ? 'Added: ' : 'Removed: '}</span>
                {r.text}
              </code>
            </div>
          ))
        )
      )}
    </div>
  )
}
