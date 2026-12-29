// Under the ticket's header: another ticket at work changes a file of this one. The user reads it, looks at the other one, or puts the line away.
// Nothing here tells Claude of it.
import { useId, useState, type JSX } from 'react'
import { inOrder, isTold, linesWords, type OtherTicket, type PutAway } from '@shared/sameFile'
import { showUnseenName } from '@shared/sanitize'
import { errorMessage, getApi } from '../api'
import { plural } from '../dashboard/change/parts'
import type { HeadLine } from '../dashboard/HeadLines'
import { useProblemOf } from '../dashboard/useProblemOf'
import { isOwnWindow } from '../popout/ownWindow'
import { Icon } from '../shell/Icon'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { openBeside } from '../terminal/rest'
import { useSame } from './sameStore'

/** Generated code can be thousands of files, and nobody reads them here. */
const DRAWN = 200

/** `it`: how the other ticket is called on the button. */
function OpenOther({ ticketId, other, it, onError }: { ticketId: string; other: string; it: string; onError(message: string): void }): JSX.Element {
  const isWhole = useUi((s) => s.whole.includes(other))
  const isBeside = useUi((s) => s.room > 1 && !s.out.includes(other))
  const words = isOwnWindow() ? `Open ${it} in the app` : isWhole ? `Show the window of ${it}` : isBeside ? `Open ${it} beside` : `Open ${it}`
  const open = (): void => {
    // Another ticket is for the app to show.
    if (isOwnWindow()) return void getApi().sameFile.openOther(ticketId, other).catch((err: unknown) => onError(errorMessage(err)))
    if (isWhole) return getApi().popouts.show(other, {})
    if (isBeside) return openBeside(other)
    useUi.getState().select(other)
  }
  return (
    <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={(e) => e.detail <= 1 && open()}>
      {words}
    </button>
  )
}

function moreWords(others: readonly OtherTicket[]): string | undefined {
  const [first] = others
  const paths = new Set(others.flatMap((o) => o.files.map((f) => f.path)))
  const said = [paths.size > 1 && plural(paths.size - 1, 'more file'), first && others.length > 1 && plural(others.length - 1, 'more ticket')].filter(Boolean)
  return said.length > 0 ? `and ${said.join(' and ')}` : undefined
}

export function useSameLine(ticketId: string): HeadLine | undefined {
  const others = inOrder(useSame(ticketId))
  const [isOpen, setOpen] = useState(false)
  const listId = useId()
  const [first] = others
  const about = first && [first.ticketId, first.files[0]?.path, first.files[0]?.lines].join(' ')
  const [problem, setProblem] = useProblemOf(about)
  if (!first || !isTold({ ticketId, others })) return undefined
  const [file] = first.files
  const more = moreWords(others)
  const putAway = (): void => {
    const shown = others.flatMap((o) => o.files.map((f): PutAway => ({ ticketId: o.ticketId, path: f.path, ...(f.lines && { lines: f.lines }) })))
    setProblem(null)
    getApi().sameFile.putAway(ticketId, shown).catch(() => setProblem('That could not be saved.'))
  }
  return {
    id: 'same',
    kind: file!.lines === 'same' ? 'same-lines' : 'same-file',
    about,
    tour: 'same-file',
    icon: <Icon name="files" className={file!.lines === 'same' ? 'is-same' : undefined} />,
    words: (
      <>
        <b>{first.key}</b> also changes <code>{showUnseenName(file!.path)}</code>
        {linesWords(file!.lines)}.
      </>
    ),
    ways: (
      <>
        {more !== undefined && (
          <button type="button" className="same-more" aria-expanded={isOpen} aria-controls={listId} onClick={() => setOpen(!isOpen)}>
            {more}
          </button>
        )}
        <OpenOther ticketId={ticketId} other={first.ticketId} it="it" onError={setProblem} />
      </>
    ),
    problem,
    below: (
      <div id={listId} hidden={!isOpen || more === undefined}>
        {isOpen && more !== undefined && <SameList ticketId={ticketId} others={others} onError={setProblem} />}
      </div>
    ),
    onPutAway: putAway
  }
}

function SameList({ ticketId, others, onError }: { ticketId: string; others: readonly OtherTicket[]; onError(message: string): void }): JSX.Element {
  return (
    <ul className="same-list">
      {others.map((o, i) => (
        <li key={o.ticketId}>
          <div className="same-other">
            <b>{o.key}</b>
            {i > 0 && <OpenOther ticketId={ticketId} other={o.ticketId} it={o.key} onError={onError} />}
          </div>
          <ul>
            {o.files.slice(0, DRAWN).map((f) => (
              <li key={f.path}>
                <code>{showUnseenName(f.path)}</code>
                {linesWords(f.lines)}
              </li>
            ))}
            {o.files.length > DRAWN && <li>and {plural(o.files.length - DRAWN, 'more file')}</li>}
          </ul>
        </li>
      ))}
    </ul>
  )
}
