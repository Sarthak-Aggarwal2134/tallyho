import { useEffect, useState } from 'react'
import type { Checkpoint, KeptCommand } from '@shared/memory'
import { errorMessage, getApi } from '../api'
import { Fold } from '../dashboard/change/parts'
import { Dialog } from '../tickets/Dialog'
import { clock } from '../util/time'
import { useMinuteClock } from '../util/useMinuteClock'
import { markRead } from './memoryStore'
import { cutWords, END, headWords, LEFT_OUT, leftWords, whyWords } from './memoryWords'

function Command({ command: c }: { command: KeptCommand }) {
  const { word, sign } = END[c.end]
  return (
    <li className={`kept-command is-${c.end}`}>
      <span className="kept-sign" aria-hidden="true">
        {sign}
      </span>
      <code>
        {c.command}
        {c.isCut && '…'}
      </code>
      <span className="kept-end">
        {clock(c.at)} · {word}
        {c.error !== undefined && `: ${c.error}`}
        {c.helper !== undefined && ` · by the helper ${c.helper}`}
      </span>
    </li>
  )
}

/** Text of Claude and of others, always as plain text. */
function Kept({ kept: c }: { kept: Checkpoint }) {
  return (
    <>
      <p className="muted small">{whyWords(c)}</p>
      <h3>Commands</h3>
      {c.commands.length === 0 ? (
        <p className="muted">None ran in this conversation, as far as the app saw.</p>
      ) : (
        // A list without marks is none to Safari's reader unless it says so.
        <ol role="list">
          {c.commands.map((x, i) => (
            <Command key={i} command={x} />
          ))}
        </ol>
      )}
      {c.left > 0 && <p className="muted small">{leftWords(c.left)}</p>}
      {c.ways.length > 0 && (
        <>
          <h3>{c.noneTaken ? 'Ways, none of them marked as taken' : 'Ways that were not taken'}</h3>
          <dl>
            {c.ways.map((w, i) => (
              <div key={i}>
                <dt>{w.name}</dt>
                <dd>{w.con ?? w.gist}</dd>
                {w.isLate && <dd className="muted small">Claude thought of it only afterwards.</dd>}
              </div>
            ))}
          </dl>
        </>
      )}
      {c.ideas.length > 0 && (
        <>
          <h3>Ideas</h3>
          <dl>
            {c.ideas.map((x, i) => (
              <div key={i}>
                <dt>{x.name}</dt>
                <dd>{x.what}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
      {c.leftOut && <p className="muted small">{LEFT_OUT}</p>}
      {c.summary === undefined ? (
        c.endedAt !== undefined && <p className="muted small">Claude Code did not say what Claude kept.</p>
      ) : (
        <Fold label="What Claude kept">
          <p className="kept-summary">{c.summary}</p>
          {c.summaryChars !== undefined && <p className="muted small">{cutWords(c.summary.length, c.summaryChars)}</p>}
        </Fold>
      )}
    </>
  )
}

/** What Claude knew before its memory was made shorter. Nothing in it goes to Claude. */
export function CheckpointDialog({ ticketId, id, onClose }: { ticketId: string; id: string; onClose(): void }) {
  const now = useMinuteClock()
  const [kept, setKept] = useState<Checkpoint | null | undefined>(undefined)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let isOver = false
    getApi()
      .memory.checkpoint(ticketId, id)
      .then((c) => {
        if (isOver) return
        setKept(c)
        if (c) markRead(ticketId, id)
      })
      .catch((err: unknown) => !isOver && setError(errorMessage(err)))
    return () => void (isOver = true)
  }, [ticketId, id])
  return (
    <Dialog title={kept ? headWords(kept, now) : 'What Claude knew'} onClose={onClose} focusOn="text">
      <div className="checkpoint">
        {kept && <Kept kept={kept} />}
        {kept === null && <p>This is not kept any more.</p>}
        {error !== null && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="dialog-actions">
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
      </div>
    </Dialog>
  )
}
