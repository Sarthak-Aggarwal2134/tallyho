// "Send your review": everything that will stand on GitHub, before it goes there. The press on its button is the only one in the window
// that sends anything (tests/reviewCallers.test.ts), and what goes is the very text that is shown.
import { useMemo, useRef, useState, type JSX, type KeyboardEvent, type MouseEvent } from 'react'
import type { ReadBody } from '@shared/diff'
import type { Pull } from '@shared/pulls'
import { fitsGitHub, headOf, linesText, MAX_REVIEW_CHARS, payloadOf, placed, reviewProblem, type PlacedComment, type ReviewComment, type ReviewEvent, type ReviewMark, type ReviewNotes, type ReviewResult, type ReviewState, type SendResult } from '@shared/review'
import { plainText, showUnseenLine } from '@shared/sanitize'
import { errorMessage, getApi } from '../../api'
import { cameByItself, hasJustCome } from '../../popout/front'
import { noRepeat } from '../../terminal/presses'
import { Dialog } from '../../tickets/Dialog'
import { relativeTime } from '../../util/time'
import { useNow } from '../../watcher/useNow'
import { plural } from '../change/parts'
import { readPull } from './pullStore'

const EVENTS: Array<{ id: ReviewEvent; label: string; what: string; button: string }> = [
  { id: 'COMMENT', label: 'Comment', what: 'Says something, and decides nothing.', button: 'Send your review' },
  { id: 'APPROVE', label: 'Approve', what: 'Says that it can go in.', button: 'Send and approve' },
  { id: 'REQUEST_CHANGES', label: 'Request changes', what: 'Says that it cannot go in like this.', button: 'Send and request changes' }
]
const STATE: Record<ReviewState, string> = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes requested', COMMENTED: 'commented' }
/** A press so soon after the button came, or says something else, was meant for what stood there before. */
const ARM_MS = 500

/** The lines of the files that have comments. The whole file is asked for where the parts do not say which line a comment means. */
export async function linesFor(ticketId: string, on: string, comments: readonly ReviewComment[]): Promise<Map<string, ReadBody>> {
  const { diff } = getApi()
  const paths = [...new Set(comments.map((c) => c.path))]
  return new Map(
    await Promise.all(
      paths.map(async (path) => {
        const body = await diff.file(ticketId, on, path, true)
        if (body.is !== 'lines' || !placed(comments.filter((c) => c.path === path), body.hunks, body.after).some((c) => c.isUnsure)) return [path, body] as const
        const after = await diff.after(ticketId, on, path).catch(() => null)
        return [path, after ? { ...body, after } : body] as const
      })
    )
  )
}

/** What a review is opened for: this pull request at this commit, and these comments on these lines. It stays that, whatever is read meanwhile. */
export interface Opened {
  pull: Pull
  /** Those that are not on GitHub, with the lines of their files. */
  comments: readonly ReviewComment[]
  bodies: ReadonlyMap<string, ReadBody>
  text: string
}
export interface ReviewDialogProps {
  ticketId: string
  opened: Opened
  /** The one that stands behind it by now. */
  shown: Pull
  onClose(): void
}

export function ReviewDialog({ ticketId, opened: { pull, comments, bodies, text: saved }, shown, onClose }: ReviewDialogProps): JSX.Element {
  const [text, setText] = useState(saved)
  const [event, setEvent] = useState<ReviewEvent>('COMMENT')
  const [isBusy, setBusy] = useState(false)
  const [said, setSaid] = useState<Extract<SendResult, { ok: false }> | null>(null)
  const [textProblem, setTextProblem] = useState<string | null>(null)
  const changedAt = useRef(performance.now())
  const saving = useRef<Promise<unknown>>(Promise.resolve())

  const linesOf = (path: string) => {
    const body = bodies.get(path)
    return body?.is === 'lines' ? body : undefined
  }
  const of = (path: string) => linesOf(path)?.hunks ?? []
  const all = useMemo(() => comments.flatMap((c): PlacedComment[] => placed([c], of(c.path), linesOf(c.path)?.after)), [comments, bodies])
  /** What was asked of Claude is not meant for GitHub, and one that has no line any more is looked at first: these go when the user says so. */
  const [out, setOut] = useState<ReadonlySet<string>>(() => new Set(all.filter((c) => c.comment.toClaudeAt !== undefined || !c.place).map((c) => c.comment.id)))
  const chosen = all.filter((c) => !out.has(c.comment.id))
  const payload = payloadOf({ commit: pull.commit, event, text, comments: chosen, of })
  const problem = reviewProblem(payload)
  const name = plainText(pull.name)
  const newer =
    shown.on !== pull.on
      ? `${plainText(shown.name)} was read meanwhile. This is still your review of ${name}, and it does not go while another one is open. Close it, and read ${name} again.`
      : shown.commit !== pull.commit
        ? 'This pull request was read again meanwhile, and has another commit. Nothing goes to lines that you have not seen: close this, look at your comments, and open your review again.'
        : null
  const isNewer = useRef(false)
  isNewer.current = newer !== null
  const button = EVENTS.find((e) => e.id === event)!.button

  const write = (next: string): void => {
    setText(next)
    saving.current = getApi()
      .diff.text(ticketId, pull.on, next)
      .catch((err: unknown): ReviewResult => ({ ok: false, reason: errorMessage(err) }))
      .then((r) => setTextProblem(r.ok ? null : r.reason))
  }
  const press = async (e: MouseEvent): Promise<void> => {
    if (isBusy || hasJustCome() || e.detail > 1 || problem !== undefined || textProblem !== null || newer !== null || performance.now() - changedAt.current < ARM_MS) return
    setBusy(true)
    setSaid(null)
    // Main sends what it has saved, and only when that is what stands here.
    await saving.current
    if (isNewer.current) return setBusy(false)
    const r = await getApi()
      .diff.sendReview(ticketId, { on: pull.on, commit: pull.commit, event, comments: chosen.map((c) => c.comment.id), shown: JSON.stringify(payload) })
      .catch((err: unknown): SendResult => ({ ok: false, reason: errorMessage(err) }))
    setBusy(false)
    // What nobody knows stands above the files, with what to do about it.
    if (r.ok || r.isUnsure) onClose()
    else setSaid(r)
  }
  const fault = newer ?? said?.reason ?? textProblem ?? undefined
  return (
    <Dialog title={`Your review of ${name}`} onClose={() => !isBusy && onClose()}>
      <div className="review">
        <p className="review-of">{showUnseenLine(pull.title)}</p>
        <label className="review-label" htmlFor="review-text">
          What stands above your comments
        </label>
        <textarea id="review-text" data-first value={text} rows={3} maxLength={MAX_REVIEW_CHARS} readOnly={isBusy} aria-invalid={textProblem !== null} onChange={(e) => write(e.target.value)} />
        <fieldset className="review-events" disabled={isBusy}>
          <legend className="review-label">What it says</legend>
          {EVENTS.map((e) => (
            <label key={e.id}>
              <input
                type="radio"
                name="review-event"
                checked={event === e.id}
                onChange={() => {
                  changedAt.current = performance.now()
                  setEvent(e.id)
                }}
              />
              <span>
                <strong>{e.label}</strong> {e.what}
              </span>
            </label>
          ))}
        </fieldset>
        {all.length > 0 && (
          <fieldset className="review-comments" disabled={isBusy}>
            <legend className="review-label">Your comments on lines</legend>
            {all.map((c) => (
              <label key={c.comment.id}>
                <input
                  type="checkbox"
                  checked={!out.has(c.comment.id)}
                  onChange={(e) =>
                    setOut((was) => {
                      const next = new Set(was)
                      if (e.target.checked) next.delete(c.comment.id)
                      else next.add(c.comment.id)
                      return next
                    })
                  }
                />
                <span>
                  <code>{headOf(c)}</code>
                  <code className="review-line">{firstOf(c.comment.lines)}</code>
                  <span className="review-words">{c.comment.text}</span>
                  {whereWords(c) !== undefined && <small className={c.place ? undefined : 'is-lost'}>{whereWords(c)}</small>}
                  {c.comment.toClaudeAt !== undefined && <small>You gave this one to Claude.</small>}
                  {!out.has(c.comment.id) && !fitsGitHub(c, of(c.comment.path)) && <small>GitHub takes no comment on this line, so it goes into the text above, with its file and line.</small>}
                </span>
              </label>
            ))}
          </fieldset>
        )}
        <p className="review-goes">
          {`One review with ${chosen.length === 0 ? 'no comment on a line' : plural(chosen.length, 'comment')} goes to ${name}. Everybody who can see it there can read it, and it cannot be taken back from here.`}
        </p>
        {(fault ?? problem) !== undefined && (
          <p className={fault !== undefined ? 'inline-error small' : 'review-hint'} role={fault !== undefined ? 'alert' : 'status'}>
            {plainText(fault ?? problem ?? '')}
          </p>
        )}
        <div className="dialog-actions">
          {said?.hasMoved && newer === null && (
            <button
              type="button"
              className="btn"
              onClick={() => {
                void readPull(ticketId, pull.on)
                onClose()
              }}
            >
              Read it again
            </button>
          )}
          <button type="button" className="btn btn-ghost" disabled={isBusy} onClick={onClose}>
            Not now
          </button>
          <button type="button" className="btn btn-primary" disabled={isBusy || problem !== undefined || textProblem !== null || newer !== null || said?.hasMoved === true} onKeyDown={(e: KeyboardEvent) => noRepeat(e)} onClick={(e) => void press(e)}>
            {isBusy ? 'Sending…' : button}
          </button>
        </div>
      </div>
    </Dialog>
  )
}

/** The words of the first line, by which the user knows that it is the right one. */
const firstOf = (lines: readonly string[]): string => `${showUnseenLine(lines[0] ?? '').slice(0, 200)}${lines.length > 1 ? ' …' : ''}`
/** What the user has to know of its place before it goes. */
function whereWords({ comment, place, isUnsure }: PlacedComment): string | undefined {
  if (place) return place.start === comment.start ? undefined : `You wrote it at ${linesText(comment, comment.side)}. It went along with its lines.`
  return isUnsure ? 'Nobody can say where this line is now: GitHub does not give the whole file.' : 'The lines have changed since you wrote it.'
}

/** What became of the last review of this pull request. */
export function ReviewNote({ ticketId, mark, name }: { ticketId: string; mark: ReviewNotes['reviews'][number]; name: string }): JSX.Element {
  const now = useNow()
  const [problem, setProblem] = useState<string | null>(null)
  const settle = (isThere: boolean): void => {
    if (cameByItself()) return
    void getApi()
      .diff.settle(ticketId, mark.on, isThere)
      .then((r) => setProblem(r.ok ? null : r.reason), (err: unknown) => setProblem(errorMessage(err)))
  }
  const look = (): void => void getApi().system.openLink(mark.on).catch((err: unknown) => setProblem(errorMessage(err)))
  if (mark.isSending) return <p className="review-note" role="status">Your review is on its way to {plainText(name)}…</p>
  return (
    <div className={`review-note${mark.isOpen ? ' is-unsure' : ''}`}>
      <p role={mark.isOpen ? 'alert' : 'status'}>{wordsOf(mark, relativeTime(Math.min(mark.at, now), now))}</p>
      {mark.isOpen && (
        <span className="review-choices">
          <button type="button" className="btn btn-small" onClick={look}>
            Look on GitHub
          </button>
          <button type="button" className="btn btn-small btn-ghost" onClick={() => settle(true)}>
            It is there
          </button>
          <button type="button" className="btn btn-small btn-ghost" onClick={() => settle(false)}>
            It is not there
          </button>
        </span>
      )}
      {problem !== null && (
        <p className="inline-error small" role="alert">
          {plainText(problem)}
        </p>
      )}
    </div>
  )
}
function wordsOf(mark: ReviewMark, when: string): string {
  if (mark.isOpen) return `You sent a review ${when}, and nobody knows whether it arrived. Look on GitHub, and say here what you found. Until then no other one goes.`
  return mark.state ? `GitHub has your review from ${when}: ${STATE[mark.state]}.` : `Your review from ${when} is on GitHub, as you said.`
}
