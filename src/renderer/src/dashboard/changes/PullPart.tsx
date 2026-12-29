// A pull request in the Changes tab: the way to one, what it says of itself, and its files. Everything in it was written by others.
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type JSX } from 'react'
import { plainText, showUnseen, showUnseenLine, showUnseenName } from '@shared/sanitize'
import { pullsIn, shortName, type Pull } from '@shared/pulls'
import { hasNoRepo } from '@shared/ticket'
import { errorMessage, getApi } from '../../api'
import { Icon } from '../../shell/Icon'
import { useUi } from '../../store'
import { LostComments } from './Comments'
import { Files, sorted, ToClaude } from './Files'
import { pullStore, readPull } from './pullStore'
import { linesFor, ReviewDialog, ReviewNote, type Opened } from './ReviewDialog'
import type { Review } from './reviewStore'

const NO_FILES: Pull['files'] = []
const STATE: Record<Pull['state'], string> = { open: 'Open', draft: 'Draft', closed: 'Closed', merged: 'Merged' }

/** The field for a link or a number, with those that the ticket names beside it. */
export function PullField({ ticketId, onRead }: { ticketId: string; onRead?(): void }): JSX.Element {
  const ticket = useUi((s) => s.tickets[ticketId])
  const named = useMemo(() => (ticket ? pullsIn(ticket) : []), [ticket])
  const hasBranch = ticket?.worktreePath !== undefined && !hasNoRepo(ticket)
  const isReading = pullStore((s) => ticketId in s.reading)
  const [typed, setTyped] = useState('')
  const id = useId()
  const read = (what: string | null): void => {
    onRead?.()
    void readPull(ticketId, what)
  }
  const submit = (e: FormEvent): void => {
    e.preventDefault()
    if (typed.trim() !== '' && !isReading) read(typed.trim())
  }
  return (
    <form className="pull-field" onSubmit={submit}>
      <label htmlFor={id}>Link or number of a pull request</label>
      <span className="pull-row">
        <input id={id} type="text" value={typed} placeholder="https://github.com/…/pull/12" spellCheck={false} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
        <button type="submit" className="btn btn-small" disabled={isReading || typed.trim() === ''}>
          Read it
        </button>
      </span>
      {(named.length > 0 || hasBranch) && (
        <span className="pull-named">
          {named.slice(0, 4).map((p) => (
            <button key={p.url} type="button" className="btn btn-small btn-ghost" disabled={isReading} onClick={() => read(p.url)}>
              {shortName(p)}
            </button>
          ))}
          {hasBranch && (
            <button type="button" className="btn btn-small btn-ghost" disabled={isReading} onClick={() => read(null)}>
              The one of this ticket&rsquo;s branch
            </button>
          )}
        </span>
      )}
    </form>
  )
}

function PullHead({ ticketId, pull }: { ticketId: string; pull: Pull }): JSX.Element {
  const isReading = pullStore((s) => ticketId in s.reading)
  const [isTextOpen, setTextOpen] = useState(false)
  const [isFieldOpen, setFieldOpen] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const body = showUnseen(pull.body.replace(/\r\n?/g, '\n')).trim()
  const title = showUnseenLine(pull.title)
  return (
    <header className="pull-head">
      <div className="pull-line">
        <div className="pull-title">
          <h2 title={title}>{title}</h2>
          <p>
            <span className={`pull-state is-${pull.state}`}>{STATE[pull.state]}</span>
            <span>{showUnseenName(pull.name)}</span>
            {pull.author !== '' && <span>by {showUnseenLine(pull.author)}</span>}
            <span>
              {showUnseenName(pull.head)} into {showUnseenName(pull.base)}
            </span>
          </p>
        </div>
        <div className="pull-tools">
          {body !== '' && (
            <button type="button" className="btn btn-small btn-ghost" aria-expanded={isTextOpen} onClick={() => setTextOpen(!isTextOpen)}>
              Description <Icon name="chevron-down" {...(isTextOpen && { className: 'is-up' })} />
            </button>
          )}
          <button type="button" className="btn btn-small btn-ghost" onClick={() => void getApi().system.openLink(pull.on).then(() => setProblem(null), (err: unknown) => setProblem(errorMessage(err)))}>
            Open on GitHub
          </button>
          <button type="button" className="btn btn-small btn-ghost" disabled={isReading} onClick={() => void readPull(ticketId, pull.on)}>
            {isReading ? 'Reading…' : 'Read again'}
          </button>
          <button type="button" className="btn btn-small btn-ghost" aria-expanded={isFieldOpen} onClick={() => setFieldOpen(!isFieldOpen)}>
            Another one
          </button>
        </div>
      </div>
      {isFieldOpen && <PullField ticketId={ticketId} />}
      {isTextOpen && (
        <div className="pull-body" role="region" aria-label="Description" tabIndex={0}>
          {body}
        </div>
      )}
      {problem !== null && (
        <p className="inline-error small" role="alert">
          {plainText(problem)}
        </p>
      )}
    </header>
  )
}

/** `first`: what is asked when nothing was read yet: one that the ticket names, or that of its branch. Undefined: the user says it. */
export function PullPart({ ticketId, first, review }: { ticketId: string; first: string | null | undefined; review: Review }): JSX.Element {
  const { comments, drafts, notes } = review
  const read = pullStore((s) => s.read[ticketId])
  const reading = pullStore((s) => s.reading[ticketId])
  // One that was read stays on screen while another one cannot be.
  const [shown, setShown] = useState<Pull | null>(null)
  if (read?.result.ok && read.result.pull !== shown) setShown(read.result.pull)
  useEffect(() => {
    const { read: known, reading: asked, again } = pullStore.getState()
    const next = again[ticketId] ?? first
    if (next !== undefined && !known[ticketId] && !asked[ticketId]) void readPull(ticketId, next, true)
  }, [ticketId, first])

  const its = useMemo(() => comments.filter((c) => c.on === shown?.on), [comments, shown?.on])
  const files = shown?.files ?? NO_FILES
  const { here, lost } = useMemo(() => sorted(review, shown?.on ?? '', files), [comments, drafts, shown])
  const mark = shown && notes.reviews.find((m) => m.on === shown.on)
  const waiting = useMemo(() => [...here, ...lost].filter((c) => c.at > 0 && c.sentIn === undefined && drafts[c.id] === undefined).toSorted((a, b) => a.at - b.at), [here, lost, drafts])
  const isWriting = its.some((c) => drafts[c.id] !== undefined) || Object.values(drafts).some((d) => d.input.on === shown?.on && d.input.text.trim() !== '')
  /** What the open review was opened for. Nothing that arrives later changes it. */
  const [opened, setOpened] = useState<Opened | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const live = useRef(shown)
  live.current = shown
  const openReview = async (pull: Pull): Promise<void> => {
    const asked = { pull, comments: waiting, text: notes.texts[pull.on] ?? '' }
    try {
      const bodies = await linesFor(ticketId, pull.on, waiting)
      const isOther = live.current !== pull || ticketId in pullStore.getState().reading
      setProblem(isOther ? 'The pull request was read again meanwhile. Look at it, then open your review again.' : null)
      if (!isOther) setOpened({ ...asked, bodies })
    } catch (err) {
      setProblem(errorMessage(err))
    }
  }
  const refusal = read && !read.result.ok && !reading ? read.result : undefined
  /** Nothing went wrong. */
  const isCalm = refusal?.why === 'none' || refusal?.why === 'waits'
  if (!shown) {
    return (
      <div className="changes-empty">
        <h2>{reading ? 'Reading the pull request…' : 'Read a pull request here'}</h2>
        {refusal ? (
          <p role="alert" className={isCalm ? undefined : 'pull-refusal'}>
            {refusal.reason}
          </p>
        ) : (
          <p role="status">{reading ? 'GitHub is asked for it. This takes some seconds.' : 'Its lines, what it says of itself, and a place for your comments. Nothing is checked out, and nothing of it runs.'}</p>
        )}
        {refusal && !isCalm && (
          <button type="button" className="btn btn-small" onClick={() => void readPull(ticketId, read!.typed)}>
            Try again
          </button>
        )}
        <PullField ticketId={ticketId} />
      </div>
    )
  }
  return (
    <>
      {/* Not the key of its files: of two with the same one the first would never go. */}
      <PullHead key={`head ${shown.on}`} ticketId={ticketId} pull={shown} />
      {mark && <ReviewNote ticketId={ticketId} mark={mark} name={shown.name} />}
      {refusal && (
        <p className="changes-problem inline-error small" role="alert">
          {refusal.reason}
        </p>
      )}
      <LostComments key={`lost ${shown.on}`} ticketId={ticketId} comments={lost} />
      {files.length > 0 ? <Files key={shown.on} ticketId={ticketId} on={shown.on} files={files} version={shown} comments={here} /> : <div className="changes-empty"><p>This pull request changes no file.</p></div>}
      <ToClaude ticketId={ticketId} on={shown.on} comments={its}>
        {problem !== null && <span className="inline-error small" role="alert">{plainText(problem)}</span>}
        {isWriting && <span className="changes-hint">Finish the comment that you are writing first.</span>}
        <button type="button" className="btn btn-small btn-primary" disabled={isWriting || reading !== undefined || mark?.isOpen === true} onClick={() => void openReview(shown)}>
          Send your review…
        </button>
      </ToClaude>
      {opened && <ReviewDialog ticketId={ticketId} opened={opened} shown={shown} onClose={() => setOpened(null)} />}
    </>
  )
}
