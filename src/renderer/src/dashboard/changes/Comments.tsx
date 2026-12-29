// A comment beside its lines: being written, or as it stands there, with what became of it.
import { useEffect, useLayoutEffect, useRef, useState, type JSX, type KeyboardEvent, type RefObject } from 'react'
import { headOf, linesText, MAX_COMMENT_CHARS, type CommentInput, type PlacedComment, type ReviewComment } from '@shared/review'
import { showUnseen } from '@shared/sanitize'
import { errorMessage, getApi } from '../../api'
import { Icon } from '../../shell/Icon'
import { relativeTime } from '../../util/time'
import { useNow } from '../../watcher/useNow'
import { beginDraft, endDraft, inputOf, removeComment, reviews, writeDraft, type Draft } from './reviewStore'

const isMac = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform || navigator.userAgent)

/** How high it is inside. With that the outside has a height of its own, and what changes within the same lines moves no line of the file. */
function useHeight(): [ref: RefObject<HTMLDivElement | null>, height: number | undefined] {
  const ref = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState<number>()
  useLayoutEffect(() => {
    if (!ref.current || typeof ResizeObserver !== 'function') return
    const el = ref.current
    const measure = (): void => setHeight(Math.ceil(el.getBoundingClientRect().height))
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, height]
}

/** `at`: the lines as they are numbered now. `onEnd`: the keyboard goes back to the lines. */
function CommentField({ ticketId, draft, at, onEnd }: { ticketId: string; draft: Draft; at: { start: number; end: number }; onEnd(): void }): JSX.Element {
  const { input, problem, isKnown } = draft
  const field = useRef<HTMLTextAreaElement>(null)
  const [failed, setFailed] = useState<string | null>(null)
  // The field has its words itself: React would write each letter into the page once more, and the browser then looks at every line again.
  const [first] = useState(input.text)
  const [inside, height] = useHeight()
  useEffect(() => {
    const el = field.current
    el?.focus({ preventScroll: true })
    el?.setSelectionRange(el.value.length, el.value.length)
    el?.scrollIntoView?.({ block: 'nearest' })
  }, [])
  const isEmpty = input.text.trim() === ''
  /** It stays open while it is not saved: nothing that was written may go. */
  const done = async (): Promise<void> => {
    if (isEmpty) return remove()
    if (!(await writeDraft(ticketId, input))) return
    endDraft(ticketId, input.id)
    onEnd()
  }
  const remove = async (): Promise<void> => {
    const r = await removeComment(ticketId, input)
    if (!r.ok) return setFailed(r.reason)
    onEnd()
  }
  const onKey = (e: KeyboardEvent): void => {
    if (e.key !== 'Escape' && !(e.key === 'Enter' && (isMac ? e.metaKey : e.ctrlKey))) return
    e.preventDefault()
    e.stopPropagation()
    if (!e.repeat) void done()
  }
  return (
    <div className="line-comment is-open">
      <div className={height === undefined ? undefined : 'line-comment-frame'} style={{ height }}>
        <div ref={inside}>
          <textarea
            ref={field}
            defaultValue={first}
            aria-label={`Your comment on ${linesText(at, input.side)}`}
            placeholder={`Comment on ${linesText(at, input.side)}`}
            maxLength={MAX_COMMENT_CHARS}
            rows={3}
            aria-invalid={problem !== undefined}
            onChange={(e) => void writeDraft(ticketId, { ...input, text: e.target.value })}
            onKeyDown={onKey}
          />
          <div className="line-comment-foot">
            {(problem ?? failed) !== null && (problem ?? failed) !== undefined && (
              <p className="inline-error small" role="alert">
                {problem ?? failed}
              </p>
            )}
            <button type="button" className="btn btn-small btn-ghost" onClick={() => void remove()}>
              {isEmpty && !isKnown ? 'Cancel' : 'Remove'}
            </button>
            <button type="button" className="btn btn-small" disabled={isEmpty} title={isMac ? '⌘Enter' : 'Ctrl+Enter'} onClick={() => void done()}>
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}

/** `lost`: it stands above the lines with the words of its own, as these have changed, are not among the parts that are shown, or their file is not in the list any more. */
function CommentCard({ ticketId, placed: { comment, place }, lost }: { ticketId: string; placed: PlacedComment; lost?: 'changed' | 'unseen' | 'file' }): JSX.Element {
  const now = useNow()
  const [failed, setFailed] = useState<string | null>(null)
  const [isCopied, setCopied] = useState(false)
  const copy = (): void =>
    void getApi()
      .diff.copy(ticketId, comment.id)
      .then(
        (r) => {
          setCopied(r.ok)
          setFailed(r.ok ? null : r.reason)
        },
        (err: unknown) => setFailed(errorMessage(err))
      )
  const lines = linesText(place ?? comment, comment.side)
  const again = (): void =>
    void getApi()
      .diff.again(ticketId, comment.id)
      .then((r) => setFailed(r.ok ? null : r.reason), (err: unknown) => setFailed(errorMessage(err)))
  return (
    <div className="line-comment" data-comment={comment.id}>
      {lost && (
        <div className="line-comment-lost">
          <p>{lost === 'file' ? `${headOf({ comment, place })}:` : lost === 'changed' ? `The lines have changed. This was ${lines}:` : `Not among the lines that are shown: ${lines}.`}</p>
          <pre>{comment.lines.slice(0, 6).map(showUnseen).join('\n')}{comment.lines.length > 6 ? '\n…' : ''}</pre>
        </div>
      )}
      <p className="line-comment-text">{comment.text}</p>
      <div className="line-comment-foot">
        {failed !== null && (
          <p className="inline-error small" role="alert">
            {failed}
          </p>
        )}
        <span className="line-comment-state">
          {comment.sentIn !== undefined ? 'On GitHub' : comment.toClaudeAt !== undefined ? `Put into the terminal ${relativeTime(Math.min(comment.toClaudeAt, now), now)}` : place && place.start !== place.end ? lines.replace(/^./, (c) => c.toUpperCase()) : ''}
        </span>
        {lost && (
          <button type="button" className="btn btn-small btn-ghost" aria-label={`Copy your comment on ${lines}`} onClick={copy}>
            <span role="status">{isCopied ? 'Copied' : 'Copy'}</span>
          </button>
        )}
        {comment.sentIn === undefined && (
          <>
            {comment.toClaudeAt !== undefined && (
              <button type="button" className="btn btn-small btn-ghost" title="It goes along the next time that you put your comments into the terminal" aria-label={`Use your comment on ${lines} again`} onClick={again}>
                Use again
              </button>
            )}
            <button type="button" className="btn btn-small btn-ghost" aria-label={`Edit your comment on ${lines}`} onClick={() => beginDraft(ticketId, inputOf(comment), true)}>
              Edit
            </button>
          </>
        )}
        <button
          type="button"
          className="btn btn-small btn-ghost"
          aria-label={`Remove your comment on ${lines}`}
          onClick={() => void removeComment(ticketId, inputOf(comment) satisfies CommentInput).then((r) => setFailed(r.ok ? null : r.reason))}
        >
          Remove
        </button>
      </div>
    </div>
  )
}

/** One comment, as it stands there or as it is being written. It listens for itself, so that a letter in it draws nothing else again. */
export function CommentAt({ ticketId, placed: its, lost, onEnd = nowhere }: { ticketId: string; placed: PlacedComment; lost?: 'changed' | 'unseen' | 'file'; onEnd?(): void }): JSX.Element {
  const { id, path } = its.comment
  const draft = reviews((s) => s.drafts[ticketId]?.[id])
  const saved = reviews((s) => s.notes[ticketId]?.comments.find((c) => c.id === id))
  if (draft) return <CommentField ticketId={ticketId} draft={draft} at={its.place ?? its.comment} onEnd={onEnd} />
  // Its file can have another name by now.
  return <CommentCard ticketId={ticketId} placed={saved ? { ...its, comment: { ...saved, path } } : its} {...(lost && { lost })} />
}
const nowhere = (): void => undefined

/** Above the files: comments whose file is not in the list, or that have no list at all. Nobody could find them there else. */
export function LostComments({ ticketId, comments, title = 'On lines that are no longer here' }: { ticketId: string; comments: readonly ReviewComment[]; title?: string }): JSX.Element | null {
  const [isOpen, setOpen] = useState(true)
  if (comments.length === 0) return null
  return (
    <section className="changes-lost" aria-label={title}>
      <button type="button" className="btn btn-small btn-ghost" aria-expanded={isOpen} onClick={() => setOpen(!isOpen)}>
        {title} ({comments.length}) <Icon name="chevron-down" {...(isOpen && { className: 'is-up' })} />
      </button>
      {isOpen && (
        <div className="line-comments is-lost">
          {comments.map((comment) => (
            <CommentAt key={comment.id} ticketId={ticketId} placed={{ comment, place: null }} lost="file" />
          ))}
        </div>
      )}
    </section>
  )
}
