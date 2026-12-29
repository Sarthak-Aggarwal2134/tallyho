// The Changes tab: what the work of this ticket changed, or a pull request (docs/architecture/changes-tab.md).
import { useEffect, useMemo, useRef, useState, type JSX } from 'react'
import { ON_TICKET, type DiffFile, type DiffList } from '@shared/diff'
import type { PeoplePlace } from '@shared/people'
import { pullsIn } from '@shared/pulls'
import { plainText } from '@shared/sanitize'
import { hasNoRepo } from '@shared/ticket'
import { getApi } from '../../api'
import { useUi } from '../../store'
import { useReading } from '../useChange'
import { openLinkedFile } from '../why/FileChip'
import { openPaths } from './changesStore'
import { LostComments } from './Comments'
import { Files, sorted, ToClaude } from './Files'
import { PeopleBand } from './people/PeopleBand'
import { PeopleList } from './people/PeopleList'
import { see, usePeople, useSeen } from './people/usePeople'
import { chooseSource, pullStore, type Source } from './pullStore'
import { PullField, PullPart } from './PullPart'
import { useReview } from './reviewStore'

const readList = (ticketId: string): Promise<DiffList> => getApi().diff.list(ticketId)
const NO_FILES: DiffFile[] = []

export function ChangesTab({ ticketId }: { ticketId: string }): JSX.Element {
  const { result: list, error, isReading, retry } = useReading(ticketId, readList)
  const review = useReview(ticketId)
  const ticket = useUi((s) => s.tickets[ticketId])
  const named = useMemo(() => (ticket ? pullsIn(ticket)[0] : undefined), [ticket])
  const chosen = pullStore((s) => s.source[ticketId])
  const its = useMemo(() => review.comments.filter((c) => c.on === ON_TICKET), [review.comments])
  const files = list?.kind === 'ok' ? list.files : NO_FILES
  const { here, lost } = useMemo(() => sorted(review, ON_TICKET, files), [review.comments, review.drafts, files])
  // A ticket that names a pull request and has no work of its own is there to look at that one.
  const opensOnPull = named !== undefined && list !== null && files.length === 0 && review.isRead && here.length + lost.length === 0
  /** What "Pull request" reads by itself: that of the ticket's branch, or the one that is named when the ticket has no work of its own. */
  const hasFolder = ticket?.worktreePath !== undefined && !hasNoRepo(ticket)
  const isNoWork = !hasFolder || (list !== null && files.length === 0)
  const first = list === null && error === null ? undefined : ((isNoWork ? named?.url : undefined) ?? (hasFolder ? null : undefined))
  const source: Source = chosen ?? (opensOnPull ? 'pull' : 'ticket')
  // It stays there, also when Claude changes a file meanwhile.
  useEffect(() => {
    if (chosen === undefined && opensOnPull) chooseSource(ticketId, 'pull')
  }, [ticketId, chosen, opensOnPull])
  const people = usePeople(ticketId)
  const hasList = people.state !== null && people.state.now !== null
  const isListOpen = useSeen(ticketId).isOpen && hasList && source === 'ticket'
  const [problem, setProblem] = useState<string | null>(null)
  const root = useRef<HTMLDivElement>(null)
  /** The keyboard was in the list, and goes to the button that opens it. */
  const isBack = useRef(false)
  useEffect(() => {
    if (isListOpen || !isBack.current) return
    isBack.current = false
    root.current?.querySelector<HTMLElement>('.people-band [data-does="open"]')?.focus({ preventScroll: true })
  }, [isListOpen])
  const toPlace = ({ file, line }: PeoplePlace): void => {
    setProblem(null)
    // What this ticket did not change has no lines here: it opens in the user's editor.
    if (!files.some((f) => f.path === file && f.state !== 'deleted')) return openLinkedFile({ path: file, ...(line !== undefined && { line }) }, ticket?.worktreePath, setProblem)
    openPaths.getState().open(ticketId, ON_TICKET, file, line)
    see(ticketId, { isOpen: false })
  }
  return (
    <div ref={root} className="changes">
      {problem !== null && (
        <p className="changes-problem inline-error small" role="alert">
          {plainText(problem)}
        </p>
      )}
      {review.failed !== undefined && (
        <p className="changes-problem inline-error small" role="alert">
          Your comments could not be read: {plainText(review.failed)}
        </p>
      )}
      {source === 'pull' ? (
        <PullPart ticketId={ticketId} first={first} review={review} />
      ) : isListOpen ? (
        <PeopleList
          ticketId={ticketId}
          people={people}
          onPlace={toPlace}
          onBack={() => {
            isBack.current = true
            see(ticketId, { isOpen: false })
          }}
        />
      ) : (
        <>
          {(files.length > 0 || hasList) && <PeopleBand people={people} onOpen={() => see(ticketId, { isOpen: true })} />}
          {error !== null && (
            <p className="changes-problem inline-error small" role="alert">
              The changes could not be read: {plainText(error)}{' '}
              <button type="button" className="btn btn-small btn-ghost" onClick={retry}>
                Try again
              </button>
            </p>
          )}
          {(list !== null || error !== null) && <LostComments ticketId={ticketId} comments={lost} {...(list === null && { title: 'Your comments' })} />}
          {files.length > 0 ? (
            <Files ticketId={ticketId} on={ON_TICKET} files={files} version={list} comments={here} />
          ) : (
            <NothingYet ticketId={ticketId} list={list} isReading={isReading || (list === null && error === null)} />
          )}
          {its.length > 0 && <ToClaude ticketId={ticketId} on={ON_TICKET} comments={its} />}
        </>
      )}
    </div>
  )
}

function NothingYet({ ticketId, list, isReading }: { ticketId: string; list: DiffList | null; isReading: boolean }): JSX.Element {
  if (list === null) return <div className="changes-empty">{isReading && <p role="status">Reading what changed…</p>}</div>
  const branch = list.kind === 'ok' ? list.sameAs : undefined
  if (list.kind === 'empty' && list.why !== undefined) {
    return (
      <div className="changes-empty">
        <h2>The app can see no change here</h2>
        <p>{list.why}</p>
        <p>You can read and comment on a pull request here:</p>
        <PullField ticketId={ticketId} onRead={() => chooseSource(ticketId, 'pull')} />
      </div>
    )
  }
  return (
    <div className="changes-empty">
      <h2>{list.kind === 'ok' ? 'No line is different yet' : 'Nothing has begun here yet'}</h2>
      <p>
        {list.kind === 'ok' ? (branch === undefined ? 'The folder of this ticket is as it was committed. ' : `The folder of this ticket is the same as ${plainText(branch)}. `) : ''}
        Every line that is changed in this ticket will stand here, committed or not, as it was beside as it is.
      </p>
      <p>You can also read and comment on a pull request here:</p>
      <PullField ticketId={ticketId} onRead={() => chooseSource(ticketId, 'pull')} />
    </div>
  )
}
