// What became of a new ticket outside the app, as lines under its header: the note to oneself in Slack, and an issue that Jira may have made.
import { useState } from 'react'
import { othersIn } from '@shared/joined'
import { NOTE_MAY_BE_THERE, type NewIssueMark, type NewIssueResult, type NoteMark } from '@shared/newTicket'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { cameByItself } from '../popout/front'
import { useUi } from '../store'
import type { HeadLine } from './HeadLines'
import { useProblemOf } from './useProblemOf'

function open(url: string, setProblem: (problem: string | null) => void): void {
  setProblem(null)
  getApi()
    .system.openLink(url)
    .catch((err: unknown) => setProblem(errorMessage(err)))
}

function noteWords({ how, isOpen, failed }: NoteMark): string {
  if (failed !== undefined) return `The note did not go to Slack. ${failed}`
  if (isOpen) return `${NOTE_MAY_BE_THERE}. Look in your messages to yourself before you write it again.`
  return how === 'draft' ? 'The note waits in Slack as a draft, in your messages to yourself. Press Enter there to send it.' : 'The note is in Slack, in your messages to yourself.'
}

/** `of`: the key of the ticket, when it is one that is joined to that of the page. */
function useNoteLine(ticketId: string, note: NoteMark | undefined, of?: string): HeadLine | undefined {
  const [problem, setProblem] = useProblemOf(note && String(note.at))
  if (!note || note.isRead) return undefined
  const read = (): void => {
    setProblem(null)
    getApi()
      .newTicket.noteRead(ticketId)
      .then((t) => useUi.getState().upsertTicket(t))
      .catch((err: unknown) => setProblem(errorMessage(err)))
  }
  return {
    id: of === undefined ? 'note' : 'other-note',
    kind: 'note',
    about: `${note.at} ${note.isOpen === true || note.failed !== undefined}`,
    isUnsure: note.isOpen === true || note.failed !== undefined,
    words: `${of === undefined ? '' : `${of}: `}${noteWords(note)}`,
    ways: note.url !== undefined && (
      <button type="button" className="btn btn-small" onClick={() => open(note.url!, setProblem)}>
        Open in Slack
      </button>
    ),
    problem,
    onPutAway: read
  }
}

/** The user's own issues in the project, the latest first: there he sees whether it is one of them. */
const listOf = ({ site, key }: NewIssueMark): string => `https://${site}/issues/?jql=${encodeURIComponent(`project = "${key}" AND creator = currentUser() ORDER BY created DESC`)}`

function doubtWords({ maybe = [], failed }: NewIssueMark): string {
  if (failed !== undefined) return `No issue was made in Jira. ${failed}`
  if (maybe.length === 0) return 'Jira may have made an issue for this ticket: no answer came that says so. The app does not create it again by itself. Jira\'s search can lag behind: wait a minute, and press "Look again" before you say that it is not there.'
  return maybe.length === 1 ? 'Jira has an issue with this title. Is it this one?' : 'Jira has issues with this title. Is it one of these?'
}

const isInDoubt = ({ isOpen, maybe = [], failed }: NewIssueMark): boolean => isOpen === true || maybe.length > 0 || failed !== undefined

function useDoubtLine(ticketId: string, mark: NewIssueMark | undefined): HeadLine | undefined {
  const [problem, setProblem] = useProblemOf(mark && String(mark.at))
  const [busy, setBusy] = useState<'looking' | 'saving' | null>(null)
  if (!mark || !isInDoubt(mark)) return undefined
  const { maybe = [], failed } = mark
  const ask = (what: 'looking' | 'saving', run: () => Promise<NewIssueResult>): void => {
    if (busy || (what === 'saving' && cameByItself())) return
    setBusy(what)
    setProblem(null)
    void run()
      .catch((err: unknown): NewIssueResult => ({ ok: false, reason: errorMessage(err) }))
      .then((r) => {
        setBusy(null)
        if (r.ticket) useUi.getState().upsertTicket(r.ticket)
        if (!r.ok) setProblem(r.reason)
      })
  }
  const { lookForIssue, takeIssue, issueNotThere } = getApi().newTicket
  const notThere = (): void => ask('saving', () => issueNotThere(ticketId))
  return {
    id: 'doubt',
    kind: 'doubt',
    // Once Jira has answered, "It is SHOP-12" stands where "Look again" was.
    about: [mark.at, failed !== undefined, ...maybe].join(' '),
    isUnsure: true,
    words: doubtWords(mark),
    ways: failed === undefined && (
      <span className="reply-choices">
        {maybe.map((key) => (
          <span key={key} className="made-choice">
            <button type="button" className="btn btn-small" aria-disabled={busy !== null || undefined} onClick={() => ask('saving', () => takeIssue(ticketId, key))}>
              {`It is ${key}`}
            </button>
            <button type="button" className="btn btn-small btn-ghost" onClick={() => open(`https://${mark.site}/browse/${key}`, setProblem)}>
              {`Open ${key}`}
            </button>
          </span>
        ))}
        {maybe.length === 0 && (
          <>
            <button type="button" className="btn btn-small" aria-busy={busy === 'looking' || undefined} aria-disabled={busy !== null || undefined} onClick={() => ask('looking', () => lookForIssue(ticketId))}>
              {busy === 'looking' ? 'Looking in Jira…' : 'Look again'}
            </button>
            <button type="button" className="btn btn-small" onClick={() => open(listOf(mark), setProblem)}>
              Open Jira
            </button>
          </>
        )}
        <button type="button" className="btn btn-small" aria-disabled={busy !== null || undefined} onClick={notThere}>
          {maybe.length === 0 ? 'It is not there' : maybe.length === 1 ? 'No, it is another one' : 'None of these'}
        </button>
      </span>
    ),
    problem,
    // Nothing is left to say about it. Otherwise only an answer ends the question.
    ...(failed !== undefined && { onPutAway: notThere })
  }
}

export const useMadeLines = ({ id, note, jiraNew }: Ticket): Array<HeadLine | undefined> => [useDoubtLine(id, jiraNew), useNoteLine(id, note)]

/**
 * The note of a ticket that is joined to that of the page, the first of those that have one to read: with that read the next one has its turn. Whether
 * Jira has made an issue for one of them is said before it can be joined.
 */
export function useOtherNoteLine(ticket: Ticket): HeadLine | undefined {
  const its = othersIn(ticket).find((t) => t.note !== undefined && !t.note.isRead)
  return useNoteLine(its?.id ?? '', its?.note, its?.key)
}
