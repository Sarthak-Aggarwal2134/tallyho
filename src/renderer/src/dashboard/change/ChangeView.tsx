import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import type { ChangePicture } from '@shared/changePicture'
import type { ChangeResult } from '@shared/ipc'
import { plainText } from '@shared/sanitize'
import type { TicketSummary } from '@shared/summary'
import { useLeadsToApp } from '../../popout/onlyReads'
import { useUi } from '../../store'
import { changeStaleness } from '../staleness'
import { useChange, usePicture, useRoots } from '../useChange'
import { useSummary } from '../useSummary'
import { useEdits } from '../useEdits'
import { ChangedList } from './ChangedList'
import { FoundList } from './FoundList'
import { Files, plural } from './parts'
import { useIsLow } from './inView'
import { Places } from './Places'
import { Story, useScenes } from './Story'
import { StoryEntrance } from './StoryEntrance'
import { noteOpened } from './StoryMark'

const NO_EVENTS: never[] = []
const NO_STORY = 'null'

/** What happens now that did not happen before, what else feels it, and the code behind it. Keyed by ticket id by its parent. */
export function ChangeView({ ticketId }: { ticketId: string }): JSX.Element {
  const { result, error, isReading, retry } = useChange(ticketId)
  const { summary, isLoaded, hasFailed, retry: readWords } = useSummary(ticketId)
  const roots = useRoots(ticketId, result)
  const picture = usePicture(result, summary, roots)
  const edits = useEdits(ticketId)
  const scenes = useScenes(summary?.story, picture, roots)
  const events = useUi((s) => s.events[ticketId]) ?? NO_EVENTS
  const stale = useMemo(() => changeStaleness(summary, events), [summary, events])
  const base = useUi((s) => s.tickets[ticketId]?.worktreePath ?? s.tickets[ticketId]?.repoPath)
  const setTab = useUi((s) => s.setTab)
  const leadsToApp = useLeadsToApp()
  const [openError, setOpenError] = useState<string | null>(null)
  const files = useMemo(() => ({ base, onError: setOpenError }), [base])
  const [view, setView] = useState<HTMLDivElement | null>(null)
  const isLow = useIsLow(view)

  // Which story was there when the tab was opened: any other one came while the user was reading. Nobody knows until it could be read.
  const knowsWords = isLoaded && !(hasFailed && summary === null)
  const story = JSON.stringify(summary?.story ?? null)
  const atFirst = useRef<string | null>(null)
  useEffect(() => {
    if (knowsWords) atFirst.current ??= story
  }, [knowsWords, story])

  // Before the settings are there, this is only the first guess, and another page may take its place.
  const isChosen = useUi((s) => s.settings !== null)
  const told = summary?.story
  const canPlay = scenes.length > 0
  useEffect(() => {
    if (isChosen && told && canPlay) noteOpened(ticketId, told)
  }, [isChosen, told, canPlay, ticketId])

  if (result?.kind === 'empty' && result.why !== undefined) {
    return (
      <div className="change is-empty">
        <h2>The app can see no change here</h2>
        <p className="muted">{result.why}</p>
      </div>
    )
  }
  if (picture === null) {
    return (
      <div className="change is-empty">
        <h2>This ticket hasn&apos;t started</h2>
        <p className="muted">Start it to see what it changes and what that affects.</p>
      </div>
    )
  }
  // What Claude said needs no git, and stays once all of it is merged.
  const hasWords = scenes.length > 0 || (picture.checked?.length ?? 0) > 0 || picture.notChanged.length > 0
  if (!isLoaded || (result === null && !hasWords)) {
    return error === null || !isLoaded ? (
      <p className="change is-empty muted" aria-busy="true">
        Reading the change…
      </p>
    ) : (
      <div className="change is-empty" role="alert">
        <h2>Couldn&apos;t read the change</h2>
        <p className="muted">{error}</p>
        <button type="button" className="btn" onClick={retry}>
          Retry
        </button>
      </div>
    )
  }

  const git = result?.kind === 'ok' ? result : null
  const isNothing = git?.files.length === 0
  return (
    <Files.Provider value={files}>
      <div ref={setView} className={`change${isLow ? ' is-low' : ''}`}>
        {error !== null && (
          <p className="why-error" role="alert">
            Couldn&apos;t read the change{git && ' again'}: {error}{' '}
            <button type="button" className="btn btn-small" onClick={retry}>
              Retry
            </button>
          </p>
        )}
        {hasFailed && (
          <p className="why-error" role="alert">
            Couldn&apos;t load what Claude wrote.{' '}
            <button type="button" className="btn btn-small" onClick={readWords}>
              Retry
            </button>
          </p>
        )}
        {openError && (
          <p className="why-error" role="alert">
            {openError}
          </p>
        )}
        {git && isNothing && (
          <div className="change-nothing">
            <h2>{git.sameAs !== undefined ? `Everything here is already in ${git.sameAs}.` : 'Nothing changed yet'}</h2>
            {git.sameAs === undefined && <p className="muted">Once this ticket changes a file, it appears here with what it affects.</p>}
          </div>
        )}
        {(!isNothing || hasWords) && (
          <>
            <Headline summary={summary} picture={picture} files={git && git.files.length} isReading={git !== null && isReading}>
              {stale && (
                <div className="change-stale">
                  <span className="why-stale small">
                    Code changed since{isLow ? '' : ` Claude ${stale.what}`} ({plural(stale.changesSince, 'edit')})
                  </span>
                  <button type="button" className="btn btn-small" aria-label="Refresh it in Why / Impact" onClick={() => (leadsToApp ? leadsToApp('why') : setTab('why'))}>
                    {isLow ? 'Refresh' : 'Refresh it in Why / Impact'}
                  </button>
                </div>
              )}
            </Headline>
            {scenes.length > 0 ? (
              <Story id={`${ticketId}\n${story}`} scenes={scenes} picture={picture} cameLater={atFirst.current !== null && atFirst.current !== story && (atFirst.current === NO_STORY ? 'first' : 'another')} isLow={isLow} />
            ) : (
              knowsWords && (
                <section className="change-part" aria-labelledby="change-affects">
                  {summary?.story ? (
                    <p className="story-none">Nobody would notice a difference: Claude found no situation in which something works differently.</p>
                  ) : (
                    <StoryEntrance ticketId={ticketId} hasChange={git !== null && !isNothing} isLow={isLow} />
                  )}
                  <h2 id="change-affects">What it affects</h2>
                  <Places checked={picture.checked} />
                </section>
              )
            )}
            {git === null && error === null && (
              <p className="change-none" aria-busy="true">
                Reading the change…
              </p>
            )}
            {git && (!isNothing || picture.notChanged.length > 0) && <ChangedList picture={picture} edits={edits} />}
            {git?.graph.kind === 'ok' && !isNothing && <FoundList picture={picture} />}
          </>
        )}
        {git && !isNothing && <GraphLine graph={git.graph} />}
      </div>
    </Files.Provider>
  )
}

/** What is different now, in one sentence, and how much there is to it. */
function Headline({ summary, picture, files, isReading, children }: { summary: TicketSummary | null; picture: ChangePicture; /** Null until git has answered. */ files: number | null; isReading: boolean; children: ReactNode }): JSX.Element {
  const says = plainText(summary?.story?.headline ?? '') || plainText(summary?.what.short ?? '') || 'What this ticket changed'
  const { checked } = picture
  const open = checked?.filter((c) => c.effect === 'unclear').length ?? 0
  const counts = [
    files !== null && `${plural(files, 'file')} changed`,
    checked !== null && `${plural(checked.length, 'place')} checked`,
    open > 0 && (open === 1 ? '1 needs a look' : `${open} need a look`)
  ].filter(Boolean)
  return (
    <header className="change-head">
      <h2>{says}</h2>
      <div>
        <p>{counts.join(' · ')}</p>
        {isReading && (
          <p className="change-reading" title="Until then the numbers are from before">
            Reading again…<span className="sr-only"> Until then the numbers are from before.</span>
          </p>
        )}
        {children}
      </div>
    </header>
  )
}

/** What of the finds is missing, and why. Nothing when the graph is there and fits. */
function GraphLine({ graph }: { graph: Extract<ChangeResult, { kind: 'ok' }>['graph'] }): JSX.Element | null {
  const says =
    graph.kind === 'none'
      ? 'The app knows no language in this repository, so only what Claude names stands here.'
      : graph.kind === 'making'
        ? 'Reading the code. What relies on the change comes when that is done.'
        : graph.kind === 'unreadable'
          ? `The code graph could not be read: ${plainText(graph.message)}`
          : graph.approximate
            ? 'Some lines are matched roughly, so some finds may be missing or wrong.'
            : null
  return says === null ? null : (
    <div className="change-graph">
      <p>{says}</p>
    </div>
  )
}
