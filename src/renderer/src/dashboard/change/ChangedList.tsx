import { useMemo, useRef, useState, type JSX } from 'react'
import { byFolder, fileNameOf, type ChangedCard, type ChangePicture } from '@shared/changePicture'
import { plainText } from '@shared/sanitize'
import type { FileChange } from '@shared/summary'
import { Some } from '../../shell/Some'
import type { Edits } from '../useEdits'
import { useArrival, useNewcomers } from './arrive'
import { FileName, FileState, Fold, FolderLabel, plural } from './parts'

/** So many cards with Claude's words before "Show all", and so many without words before they go into folders. */
const FIRST_CARDS = 12
const SINGLE = 6
const FIRST_FOLDERS = 10

function Words({ words }: { words: FileChange[] }): JSX.Element {
  const [whys, effects] = [words.flatMap((w) => plainText(w.why ?? '') || []), words.flatMap((w) => plainText(w.sideEffects ?? '') || [])]
  const label = [whys.length > 0 && 'Why', effects.length > 0 && 'Side effect'].filter(Boolean).join(' and ').replace('and Side', 'and side')
  return (
    <>
      {words.map((w, i) => (
        <p key={i} className="card-what">
          {plainText(w.what)}
        </p>
      ))}
      {label && (
        <Fold label={label}>
          {whys.map((text, i) => (
            <p key={`w${i}`} className="card-why">
              {text}
            </p>
          ))}
          {effects.map((text, i) => (
            <p key={`s${i}`} className="card-side">
              <span className="card-label">Side effect</span> {text}
            </p>
          ))}
        </Fold>
      )}
    </>
  )
}

/** What git and the graph add to a file, in words. */
export function FileNotes({ card }: { card: ChangedCard }): JSX.Element | null {
  const notes = [
    card.isInGraph === false && 'Not in the code graph',
    card.isUnsure && 'The code graph cannot place what changed here',
    card.reliesOn.length > 0 && `Also uses ${card.reliesOn.map((p) => plainText(fileNameOf(p))).join(', ')}`
  ].filter((n): n is string => typeof n === 'string')
  return notes.length > 0 ? (
    <ul className="card-notes" aria-label="Notes">
      {notes.map((n) => (
        <li key={n}>{n}</li>
      ))}
    </ul>
  ) : null
}

/** One changed file. It glows when Claude has edited it while it is on screen, and says so while Claude is at it. */
function Row({ card, edits, isNew, since }: { card: ChangedCard; edits: Edits; isNew: boolean; since: number }): JSX.Element {
  const row = useRef<HTMLLIElement>(null)
  // The numbers change with every edit, and the glow says that. What moves is a row that is new, or that says something new.
  useArrival(row, card.words.map((w) => w.what).join('\n'), isNew)
  // The events of an older edit may come only after the files.
  const times = edits.done.get(card.path)?.filter((at) => at >= since).length ?? 0
  return (
    <li ref={row} className="file-row" data-card={card.path}>
      {times > 0 && <span key={times} className="file-glow" aria-hidden="true" />}
      <FileName path={card.path} isGone={card.state === 'deleted'} />
      <div className="file-says">
        {card.words.length > 0 ? <Words words={card.words} /> : <p className="card-none">Claude has not described this file yet.</p>}
        <FileNotes card={card} />
      </div>
      <FileState file={card} isLive={edits.now.has(card.path)} />
    </li>
  )
}

/** The changed files: those that Claude described, then the others, by folder when they are many. */
export function ChangedList({ picture, edits }: { picture: ChangePicture; edits: Edits }): JSX.Element {
  const described = picture.changed.filter((c) => c.words.length > 0)
  const others = picture.changed.filter((c) => c.words.length === 0)
  const cards = others.length <= SINGLE ? [...described, ...others] : described
  const isNew = useNewcomers(useMemo(() => picture.changed.map((c) => c.path), [picture]))
  const [since] = useState(() => Date.now())
  return (
    <section className="change-part" aria-labelledby="change-what">
      <h2 id="change-what">
        The code behind it <span className="change-count">{plural(picture.changed.length, 'file')}</span>
      </h2>
      {cards.length > 0 && (
        <Some list={cards} first={FIRST_CARDS} className="file-rows" label="Changed files">
          {(card) => <Row key={card.path} card={card} edits={edits} isNew={isNew(card.path)} since={since} />}
        </Some>
      )}
      {others.length > SINGLE && (
        <>
          <h3>{described.length > 0 ? `${plural(others.length, 'more file')} that Claude has not described yet` : 'Claude has not described these files yet'}</h3>
          <Some list={byFolder(others)} first={FIRST_FOLDERS} className="folder-cards" label="Changed folders" more={`Show all ${byFolder(others).length} folders`}>
            {({ folder, files }) => (
              <li key={folder} className="folder-card">
                <Fold label={<FolderLabel folder={folder} count={files.length} />}>
                  <Some list={files} first={25} className="using-files" label={`Files in ${folder || 'the top folder'}`}>
                    {(f) => (
                      <li key={f.path}>
                        <FileName path={f.path} isGone={f.state === 'deleted'} withFolder={false} />
                        <FileState file={f} />
                      </li>
                    )}
                  </Some>
                </Fold>
              </li>
            )}
          </Some>
        </>
      )}
      {picture.notChanged.length > 0 && (
        <Fold className="change-lost" label={`Claude described ${plural(picture.notChanged.length, 'file')} that git does not list as changed`}>
          <ul className="using-files">
            {picture.notChanged.map((c, i) => (
              <li key={i}>
                <span className="file-lost">{plainText(c.file)}</span>
                <span>{plainText(c.what)}</span>
              </li>
            ))}
          </ul>
        </Fold>
      )}
    </section>
  )
}
