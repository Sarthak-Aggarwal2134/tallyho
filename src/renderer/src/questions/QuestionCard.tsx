// One question of one session: who asks, what, and what can be done. The card belongs to that question (its parent keys it by the id), and
// its buttons to the one request that Claude Code holds open.
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { MAIN } from '@shared/helpersAtWork'
import { SOMEONE } from '@shared/openQuestions'
import { MAX_WHY_CHARS, TOO_MUCH, type QuestionResult } from '@shared/questions'
import { seenName } from '@shared/sanitize'
import { isTakenOver, takenPlace } from '@shared/ticket'
import { ticketLabel } from '@shared/slackThread'
import { errorMessage, getApi } from '../api'
import { useArrivals } from '../popout/front'
import { openPageOf } from '../dashboard/askTab'
import { showPlan } from '../dashboard/planStore'
import { useUi } from '../store'
import { goToTerminal } from '../terminal/openTerminal'
import { ignoreHeldKey, noRepeat } from '../terminal/presses'
import { relativeTime, timeInFull } from '../util/time'
import { saysOf } from './callParts'
import { CallView } from './CallView'
import type { Waiting } from './questionsStore'
import { useArmed } from './useArmed'

/** Where the keyboard goes when the card that had it is gone. */
export const THE_PAGE = '.questions'
const SENT = { yes: 'Sent: you allowed it once. This card goes when Claude is done with it.', no: 'Sent: you said No. Claude Code has not confirmed it. This card goes when Claude goes on.' }

function whoAsks({ asker, agentType }: Waiting['q']): string {
  if (asker === MAIN || asker === SOMEONE) return 'Claude'
  return agentType === undefined ? 'A helper' : `The helper ${seenName(agentType)}`
}

/** Its page opens at the plan, with the keyboard, but on no button of it. */
function readPlan(ticketId: string): void {
  ignoreHeldKey()
  // The page is there, and here only its place.
  if (useUi.getState().whole.includes(ticketId)) return getApi().popouts.show(ticketId, { part: 'plan' })
  flushSync(() => {
    openPageOf(ticketId)
    // That press was for no terminal.
    useUi.getState().rest()
    showPlan(ticketId)
  })
  document.querySelector<HTMLElement>('.plan-card')?.focus()
}

/** Why there is no button to answer with. */
function whyNot({ asker, tool }: Waiting['q']): string {
  if (tool === undefined) return 'Look in the terminal.'
  if (asker !== MAIN) return 'What a helper asks is answered in the terminal.'
  return tool === 'AskUserQuestion' ? 'Choose in the terminal.' : 'Answer it in the terminal.'
}

export function QuestionCard({ waiting, now, arrangement }: { waiting: Waiting; now: number; arrangement: string }) {
  const { ticket, q, held } = waiting
  const card = useRef<HTMLElement>(null)
  const arrivals = useArrivals()
  const { isArmed, begins, isMeant } = useArmed(card, `${arrivals} ${arrangement}`)
  const [why, setWhy] = useState('')
  const [isBusy, setBusy] = useState(false)
  /** What main took, until the log has it too. */
  const [sent, setSent] = useState<'yes' | 'no'>()
  const [problem, setProblem] = useState<string>()
  /** As it came, also once Claude Code does not hold it open any more. */
  const whole = useRef<string | undefined>(undefined)
  if (held?.json !== undefined) whole.current = held.json
  const id = useId()

  useLayoutEffect(() => {
    const el = card.current
    return () => {
      if (!el?.contains(document.activeElement)) return
      queueMicrotask(() => document.activeElement === document.body && document.querySelector<HTMLElement>(THE_PAGE)?.focus())
    }
  }, [])
  const said = q.answered?.said ?? sent
  const canAnswer = held !== undefined && said === undefined
  // The buttons go, and with them the keyboard: it stays on the card, and goes into no terminal.
  const hadButtons = useRef(canAnswer)
  useEffect(() => {
    if (hadButtons.current && !canAnswer && document.activeElement === document.body) card.current?.focus()
    hadButtons.current = canAnswer
  }, [canAnswer])

  /** The user's click on this very question. */
  const answer = async (click: { detail: number }, what: 'yes' | 'no', send: () => Promise<QuestionResult>): Promise<void> => {
    if (!isMeant(click) || isBusy) return
    ignoreHeldKey()
    card.current?.focus()
    setBusy(true)
    setProblem(undefined)
    const r = await send().catch((err: unknown): QuestionResult => ({ ok: false, reason: errorMessage(err) }))
    if (r.ok) setSent(what)
    else setProblem(r.reason)
    setBusy(false)
  }
  const allowOnce = (click: { detail: number }): void => void answer(click, 'yes', () => getApi().questions.allowOnce(ticket.id, held!.id))
  const sayNo = (click: { detail: number }): void => void answer(click, 'no', () => getApi().questions.sayNo(ticket.id, held!.id, why))

  const isWritten = why.trim() !== ''
  const isWhole = held?.json !== undefined
  const button = { type: 'button' as const, className: 'btn btn-small', 'aria-disabled': !isArmed || isBusy, onPointerDown: () => begins(), onKeyDown: (e: KeyboardEvent) => (begins(e.repeat), noRepeat(e)) }

  return (
    <article ref={card} className={`question-card${said ? ' is-sent' : ''}`} aria-labelledby={`${id}-title`} tabIndex={-1}>
      <header className="question-head">
        <h2 id={`${id}-title`}>
          <span className="question-key">{ticket.key}</span> <span className="question-title">{ticketLabel(ticket)}</span>
        </h2>
        <time dateTime={new Date(q.since).toISOString()} title={timeInFull(q.since, now)}>
          {relativeTime(q.since, now)}
        </time>
      </header>
      <p className="question-says">
        <strong className="question-does">{whoAsks(q)}</strong> <span className="question-does">{saysOf(q.tool)}</span>
      </p>
      {ticket.startMode === 'no-copy' && canAnswer && <p className="call-note">This session works in your main folder, not in a copy.</p>}
      {isTakenOver(ticket) && canAnswer && <p className="call-note">This session works in {takenPlace(ticket) === 'main' ? 'your main folder, not in a copy' : 'your own folder, not in one that the app made'}.</p>}
      {q.tool !== undefined && q.tool !== 'ExitPlanMode' && <CallView tool={q.tool} input={q.input} json={whole.current} />}
      <footer className="question-foot">
        {problem !== undefined && (
          <p className="inline-error small" role="alert">
            {problem}
          </p>
        )}
        {canAnswer && (
          <>
            {isWhole && (
              <button {...button} aria-disabled={button['aria-disabled'] || isWritten} aria-describedby={isWritten ? `${id}-why` : undefined} onClick={(e) => !isWritten && allowOnce(e)}>
                Allow once
              </button>
            )}
            <span className="question-no">
              <button {...button} onClick={sayNo}>
                No
              </button>
              <textarea aria-label="Tell Claude why" placeholder="Tell Claude why, if you like" rows={1} maxLength={MAX_WHY_CHARS} value={why} onChange={(e) => setWhy(e.target.value)} />
            </span>
          </>
        )}
        {q.tool === 'ExitPlanMode' && (
          <button type="button" className="btn btn-small" onKeyDown={noRepeat} onClick={() => readPlan(ticket.id)}>
            Read the plan
          </button>
        )}
        <button type="button" className={`btn btn-small${canAnswer || q.tool === 'ExitPlanMode' ? ' btn-ghost' : ''}`} onKeyDown={noRepeat} onClick={() => goToTerminal(ticket.id)}>
          Open the terminal
        </button>
        <p id={`${id}-why`} className="question-why" role="status">
          {said !== undefined ? SENT[said] : !canAnswer ? (q.tool === 'ExitPlanMode' ? '' : whyNot(q)) : !isWhole ? TOO_MUCH : isWritten ? 'You wrote why not. Press No, or empty the field to allow it.' : ''}
        </p>
        {!canAnswer && said === undefined && isWritten && (
          <p className="question-why">
            Not sent: <q>{why}</q>
          </p>
        )}
      </footer>
    </article>
  )
}
