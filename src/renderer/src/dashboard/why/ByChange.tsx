import { useMemo, useState, type JSX } from 'react'
import { affectedBy, repoPath, type ChangedCard, type ChangePicture } from '@shared/changePicture'
import { plainText } from '@shared/sanitize'
import type { FileChange, TicketSummary } from '@shared/summary'
import { Some } from '../../shell/Some'
import { FileNotes } from '../change/ChangedList'
import { EFFECT, Files, FileState, Fold, plural, UsingFiles } from '../change/parts'
import type { ReadChange } from '../useChange'
import { FileChip } from './FileChip'

const FIRST_OTHERS = 12

const Words = ({ words }: { words: readonly FileChange[] }): JSX.Element => (
  <>
    {words.map((c, i) => (
      <div key={i}>
        <p className="bc-what">{plainText(c.what)}</p>
        {c.why && <p className="bc-why">{plainText(c.why)}</p>}
        {c.sideEffects && (
          <p className="bc-side">
            <span className="bc-label">Side effect</span> {plainText(c.sideEffects)}
          </p>
        )}
      </div>
    ))}
  </>
)

/** What this one file affects: the places that Claude checked, beside them the files that were found in the code, and those that may be. */
function Affects({ picture, card }: { picture: ChangePicture; card: ChangedCard }): JSX.Element | null {
  const { places, files, maybe } = useMemo(() => affectedBy(picture, card.path), [picture, card.path])
  if (places.length + files.length + maybe.length === 0) return null
  return (
    <div className="bc-affects">
      <span className="bc-label">Affects</span>
      {places.length > 0 && (
        <ul aria-label="Affects">
          {places.map((p, i) => (
            <li key={i}>
              {plainText(p.place)} <span className={`effect is-${p.effect}`}>{EFFECT[p.effect].word}</span>
            </li>
          ))}
        </ul>
      )}
      {files.length > 0 && (
        <Fold label={`${plural(files.length, 'file')} found in the code, not checked`}>
          <UsingFiles files={files} label="Found in the code, not checked" withFolder />
        </Fold>
      )}
      {maybe.length > 0 && (
        <Fold label={`${plural(maybe.length, 'file')} may be affected`}>
          <UsingFiles files={maybe} label="May be affected" withFolder />
        </Fold>
      )}
    </div>
  )
}

/** What of the change could not be read, or not yet: without it the list would look whole. */
function Missing({ change: { result, error, isReading, retry } }: { change: ReadChange }): JSX.Element | null {
  const graph = result?.kind === 'ok' ? result.graph : null
  if (error !== null) {
    return (
      <p className="why-error small" role="alert">
        Couldn&apos;t read the change{result && ' again'}: {error}. {result ? 'This is from before.' : 'Only the files that Claude described stand here.'}{' '}
        <button type="button" className="btn btn-small" onClick={retry}>
          Retry
        </button>
      </p>
    )
  }
  const says = [
    result === null ? 'Reading the change… Until then only the files that Claude described stand here.' : isReading && 'Reading again… Until then the numbers are from before.',
    graph?.kind === 'none' && 'The app knows no language in this repository, so only what Claude names is said to be affected.',
    graph?.kind === 'making' && 'Reading the code. Until that is done, only what Claude names is said to be affected.',
    graph?.kind === 'unreadable' && `The code graph could not be read, so only what Claude names is said to be affected: ${plainText(graph.message)}`
  ].filter((s): s is string => typeof s === 'string')
  return says.length > 0 ? (
    <p className="bc-missing small" aria-busy={result === null || isReading}>
      {says.join(' ')}
    </p>
  ) : null
}

/**
 * A summary strip (why, impact, side effects), then one row per changed file: chip, what changed, why, side effects, and what it affects.
 * The files that Claude did not describe follow. `picture`: with Claude's words alone while git has
 * not answered, or cannot, which `change` says.
 */
export function ByChange({ summary, picture, change, roots, base, onShowOverview }: { summary: TicketSummary; picture: ChangePicture | null; change: ReadChange; roots: readonly string[]; base: string | undefined; onShowOverview(): void }): JSX.Element {
  const [error, setError] = useState<string | null>(null)
  const files = useMemo(() => ({ base, onError: setError }), [base])
  const changes = summary.changes ?? []
  const cards = picture?.changed ?? []
  if (changes.length === 0 && cards.length === 0) {
    return (
      <div className="by-change">
        <Missing change={change} />
        <p className="empty-note">Claude hasn&apos;t listed per-file changes yet</p>
        <p className="why-empty-actions">
          <button type="button" className="btn btn-small" onClick={onShowOverview}>
            Show the overview
          </button>
        </p>
      </div>
    )
  }
  const strip = [
    ['Why', summary.why.short],
    ['Impact', summary.impact.short],
    ['Side effects', summary.sideEffects.short]
  ] as const
  // From the root: an absolute path of Claude can lead into the main folder, where the file is not the ticket's.
  const chip = (path: string): JSX.Element => <FileChip link={{ kind: 'file', path: repoPath(path, roots) ?? path }} base={base} onError={setError} />
  // With nothing changed any more, as after a merge, all of them would be marked.
  const words = cards.length === 0 ? changes : (picture?.notChanged ?? [])
  const others = cards.filter((c) => c.words.length === 0)
  const row = (card: ChangedCard): JSX.Element => (
    <li key={card.path} className="bc-row">
      <div className="bc-file">
        {card.state === 'deleted' ? <span className="chip is-gone">{plainText(card.path)}</span> : chip(card.path)}
        <FileState file={card} />
        <FileNotes card={card} />
      </div>
      <div className="bc-text">
        {card.words.length > 0 ? <Words words={card.words} /> : <p className="bc-why">Claude has not described this file yet.</p>}
        {picture && <Affects picture={picture} card={card} />}
      </div>
    </li>
  )
  return (
    <Files.Provider value={files}>
      <div className="by-change">
        <section className="bc-strip" aria-label="Summary">
          {strip.map(([label, text]) => (
            <div key={label} className="bc-strip-item">
              <span className="bc-label">{label}</span>
              <p>{plainText(text) || "Claude hasn't written this yet"}</p>
            </div>
          ))}
        </section>
        {error && (
          <p className="why-error small" role="alert">
            {error}
          </p>
        )}
        <Missing change={change} />
        <ul className="bc-rows" aria-label="Files that Claude described">
          {cards.filter((c) => c.words.length > 0).map(row)}
          {words.map((c, i) => (
            <li key={i} className="bc-row">
              <div className="bc-file">
                {chip(c.file)}
                {cards.length > 0 && <span className="file-state">Git does not list it as changed</span>}
              </div>
              <div className="bc-text">
                <Words words={[c]} />
              </div>
            </li>
          ))}
        </ul>
        {others.length > 0 && (
          <Some list={others} first={FIRST_OTHERS} className="bc-rows" label="Files that Claude has not described yet">
            {row}
          </Some>
        )}
      </div>
    </Files.Provider>
  )
}
