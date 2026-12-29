// "From a Claude Code session" in New ticket: the sessions that the user had begun himself. Claude Code is asked when this opens and by "Look again",
// never by itself. A press on one makes a ticket of it, on this Mac alone; nothing of it is started or ended.
import { useCallback, useEffect, useRef, useState } from 'react'
import { isClaudesPlace, KEEP_WORKTREE } from '@shared/ipc'
import type { OpenSession, OpenSessions } from '@shared/newTicket'
import type { Ticket } from '@shared/ticket'
import { errorMessage, getApi } from '../api'
import { SETTLES_MS } from '../dashboard/SlackReply'
import { useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { clockOrDate } from '../util/time'

const STATUS: Record<NonNullable<OpenSession['status']>, string> = { busy: 'At work', waiting: 'Waits for you', idle: 'At rest' }
const stateOf = (s: OpenSession): string[] => [...(s.status ? [STATUS[s.status]] : []), ...(s.isInBackground ? ['In the background'] : [])]

export function SessionPicker({ onMade, onClose }: { onMade(ticket: Ticket): void; onClose(): void }) {
  const [list, setList] = useState<OpenSessions | null>(null)
  const [taking, setTaking] = useState<string | null>(null)
  const [said, setSaid] = useState<string | null>(null)
  const settledAt = useRef(0)
  /** The latest question alone is answered, and none once this is gone. */
  const asked = useRef(0)

  const look = useCallback(() => {
    const mine = ++asked.current
    setList(null)
    setSaid(null)
    void Promise.resolve()
      .then(() => getApi().newTicket.sessions())
      .catch((err: unknown): OpenSessions => ({ ok: false, reason: errorMessage(err) }))
      .then((found) => {
        if (mine !== asked.current) return
        settledAt.current = Date.now()
        setList(found)
      })
  }, [])
  useEffect(() => {
    look()
    return () => void asked.current++
  }, [look])

  async function take(sessionId: string): Promise<void> {
    // The list has just come under the pointer.
    if (taking !== null || Date.now() - settledAt.current < SETTLES_MS) return
    setTaking(sessionId)
    setSaid(null)
    try {
      const r = await getApi().newTicket.takeOver(sessionId)
      if (!r.ok) return setSaid(r.reason)
      const ui = useUi.getState()
      ui.upsertTicket(r.ticket)
      onMade(r.ticket)
      // Where its terminal will be, once that is on screen. Nothing has failed, so it is said nowhere else.
      if (r.says !== undefined) useUi.getState().setStartProblem(r.ticket.id, { message: r.says })
    } catch (err) {
      setSaid(errorMessage(err))
    } finally {
      setTaking(null)
    }
  }

  const reason = said ?? (list?.ok === false ? list.reason : null)
  return (
    <div className="sessions">
      <p className="muted small">Sessions that you began yourself in a terminal. A press makes a ticket with that name, folder and conversation. Close the session there before you resume it here: one conversation belongs in one place.</p>
      {list === null && <p role="status">Asking Claude Code…</p>}
      {list?.ok && list.sessions.length === 0 && <p role="status">Claude Code knows of no session that has no ticket yet.</p>}
      {list?.ok && list.sessions.length > 0 && (
        <ul className="session-list" aria-label="Sessions">
          {list.sessions.map((s) => (
            <li key={s.sessionId}>
              <button type="button" className="session-row" aria-disabled={taking !== null || undefined} aria-busy={taking === s.sessionId || undefined} onKeyDown={noRepeat} onClick={() => void take(s.sessionId)}>
                <span className="session-name">{s.name}</span>
                <span className="session-folder" title={s.folder}>
                  {s.folder}
                </span>
                <span className="session-since">{[`Since ${clockOrDate(s.since, Date.now())}`, ...stateOf(s)].join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {list?.ok && list.sessions.some((s) => isClaudesPlace(s.folder)) && <p className="note">One of these works in .claude/worktrees, where Claude Code makes its own worktrees. {KEEP_WORKTREE}</p>}
      {list?.ok && !list.isWhole && <p className="muted small">Claude Code lists some that this version of the app cannot read.</p>}
      {reason !== null && (
        <p className="inline-error" role="alert">
          {reason}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn" disabled={list === null || taking !== null} onClick={look}>
          Look again
        </button>
      </div>
    </div>
  )
}
