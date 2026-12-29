// Claude's latest plan in the tab Plan, step by step, with the user's comments under the steps. What is written is saved in main with
// each letter. The card belongs to one plan (its parent keys it by the id): what a new plan brings is a new card.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { canSendAgain, forTerminal, MAX_COMMENT_CHARS, onlyInTerminal, placeOf, unsentOf, type Approval, type PlanComment, type PlanResult, type TicketPlan } from '@shared/plans'
import { planParts, quotedTitle, type PlanStep } from '@shared/planSteps'
import { errorMessage, getApi } from '../api'
import { hasJustCome, useArrivals } from '../popout/front'
import { useUi } from '../store'
import { openTerminalOf } from '../terminal/openTerminal'
import { ignoreHeldKey, noRepeat } from '../terminal/presses'
import { notSent } from './PlanLine'
import { PlanBody, type Beside, type Place } from './PlanBody'

const keyOf = (place: Place): string => String(place ?? 'whole')

/** A comment that is being written. */
interface Draft {
  id: string
  text: string
  problem?: string
}

const STATE_WORDS: Record<TicketPlan['state'], string> = {
  open: 'Waits for you.',
  approving: 'Your approval is on its way to Claude Code.',
  approved: 'Approved.',
  'not-taken': 'Claude Code did not take this. Look in the terminal.',
  sent: 'Sent. Claude is changing the plan.',
  unanswered: 'Sent, but Claude has ended its turn without a new plan.',
  closed: 'This plan is no longer open.'
}

/** Nothing in the card: then the card itself has the keyboard. */
const THE_CARD = '.plan-card'

/** How long a plan stands there before it can be approved: a click may be on its way to what stood in the same place. */
const ARM_MS = 1000


/** The ticket whose card has just gone with the keyboard in it: the card that takes its place gets it. */
let hadKeyboard: string | undefined

/** "version 1", "versions 1 and 2": where these comments were written. */
function versionsOf(comments: readonly PlanComment[]): string {
  const all = [...new Set(comments.map((c) => c.version))].sort((a, b) => a - b)
  return all.length === 1 ? `version ${all[0]}` : `versions ${all.slice(0, -1).join(', ')} and ${all.at(-1)}`
}
const countOf = (n: number): string => `${n} ${n === 1 ? 'comment' : 'comments'}`

export function PlanCard({ plan }: { plan: TicketPlan }) {
  const { ticketId } = plan
  const parts = useMemo(() => planParts(plan.text), [plan.text])
  const [drafts, setDrafts] = useState<Record<string, Draft | undefined>>({})
  const card = useRef<HTMLElement>(null)
  /** What gets the keyboard once it is drawn, after the button that had it is gone. */
  const next = useRef<string | undefined>(undefined)
  const [isArmed, setArmed] = useState(false)
  /** An answer is on its way to main. */
  const [isBusy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string>()
  /** The comments on older versions about which the card asks before it sends them, as they were when Send was pressed. */
  const [askedAbout, setAskedAbout] = useState<string>()
  /** What main says of an answer that it took. */
  const [note, setNote] = useState<string>()

  // Anew when the window comes to the front by itself, as the next window can lie over the same place.
  const arrivals = useArrivals()
  useLayoutEffect(() => {
    setArmed(false)
    const timer = setTimeout(() => setArmed(true), ARM_MS)
    return () => clearTimeout(timer)
  }, [arrivals])

  useLayoutEffect(() => {
    const el = card.current
    if (hadKeyboard === ticketId) {
      hadKeyboard = undefined
      el?.focus()
    }
    return () => {
      if (!el?.contains(document.activeElement)) return
      hadKeyboard = ticketId
      queueMicrotask(() => {
        // No other card came: the line that leads to the plan is what is left of it, or its tab. Not when the columns lie over the page.
        const left = document.querySelector<HTMLElement>('.plan-line:not([hidden]) button, .tab.is-active')
        if (hadKeyboard === ticketId && useUi.getState().selectedId === ticketId && document.activeElement === document.body && !left?.closest('[inert]')) left?.focus()
        hadKeyboard = undefined
      })
    }
  }, [ticketId])
  useEffect(() => {
    if (next.current === undefined) return
    const el = card.current?.querySelector<HTMLElement>(next.current) ?? card.current
    next.current = undefined
    if (isHere()) el?.focus()
  })

  /** The user is still at this card, or at a button of it that is gone. */
  const isHere = (): boolean => document.activeElement === document.body || card.current?.contains(document.activeElement) === true
  /** The buttons change places under a key that is still down. */
  const handOn = (place: Place, to: string): void => {
    ignoreHeldKey()
    next.current = `[data-place="${keyOf(place)}"] ${to}`
  }
  const setDraft = (place: Place, draft: Draft | undefined): void => setDrafts((all) => ({ ...all, [keyOf(place)]: draft }))
  const save = async (place: Place, { id, text }: Draft): Promise<PlanResult> => {
    const r = await getApi()
      .plans.comment(ticketId, { id, planId: plan.id, step: place, text })
      .catch((err: unknown): PlanResult => ({ ok: false, reason: errorMessage(err) }))
    setDrafts((all) => {
      const now = all[keyOf(place)]
      return now?.id === id ? { ...all, [keyOf(place)]: { id, text: now.text, ...(!r.ok && { problem: r.reason }) } } : all
    })
    return r
  }
  const write = (place: Place, draft: Draft): void => {
    setDraft(place, draft)
    void save(place, draft)
  }
  /** It stays open while it is not saved: nothing that was written may go. */
  const done = async (place: Place, draft: Draft): Promise<void> => {
    if (!(await save(place, draft)).ok) return
    handOn(place, draft.text.trim() === '' ? '.plan-add' : `[data-comment="${draft.id}"] .plan-edit`)
    setDraft(place, undefined)
  }
  const remove = async (place: Place, id: string): Promise<void> => {
    const r = await save(place, { id, text: '' })
    setProblem(r.ok ? undefined : r.reason)
    if (!r.ok) return
    handOn(place, '.plan-add')
    setDraft(place, undefined)
  }

  const sendAgain = async (place: Place, id: string): Promise<void> => {
    const r = await getApi()
      .plans.unsend(ticketId, id)
      .catch((err: unknown): PlanResult => ({ ok: false, reason: errorMessage(err) }))
    setProblem(r.ok ? undefined : r.reason)
    if (!r.ok) return
    handOn(place, `[data-comment="${id}"] .plan-edit:not(:disabled)`)
    // Main has told of the change already, so this draws once more.
    setDrafts((all) => ({ ...all }))
  }

  const isOpen = plan.state === 'open'
  const isWritten = (d: Draft | undefined): d is Draft => d !== undefined && d.text.trim() !== ''
  const written = Object.values(drafts).filter(isWritten)
  // A field can hold what main does not have, as when it could not be saved.
  const unsent = new Set([...unsentOf(plan.comments).map((c) => c.id), ...written.map((d) => d.id)]).size

  /** The user's click on this plan. The later clicks of a double click and a key that repeats are none. */
  const answer = async (detail: number, send: () => Promise<PlanResult>): Promise<void> => {
    if (detail > 1 || isBusy || hasJustCome()) return
    ignoreHeldKey()
    setBusy(true)
    setProblem(undefined)
    const r = await send().catch((err: unknown): PlanResult => ({ ok: false, reason: errorMessage(err) }))
    // The buttons go with the answer. The keyboard stays on the card, and goes into no terminal.
    if (r.ok) {
      next.current = THE_CARD
      setNote(r.note)
    } else setProblem(r.reason)
    setBusy(false)
  }
  const approve = (detail: number, how: Approval): void => void answer(detail, () => getApi().plans.approve(ticketId, plan.id, how))
  const sendBack = (detail: number): void => {
    if (older.length > 0 && !isAsking) {
      if (detail <= 1) setAskedAbout(olderNow)
      return
    }
    void answer(detail, async () => {
      const r = await getApi().plans.sendBack(ticketId, plan.id)
      if (r.ok) setDrafts({})
      return r
    })
  }
  /** The way out once the plan is closed. Here the terminal is what was asked for, so the keyboard goes along: Enter there sends it. */
  const toTerminal = (detail: number): void =>
    void answer(detail, async () => {
      const r = await getApi().plans.toTerminal(ticketId, plan.id)
      if (r.ok) {
        setDrafts({})
        if (isHere()) openTerminalOf(ticketId)
      }
      return r
    })
  const canType = forTerminal(plan).length > 0
  const elsewhere = onlyInTerminal(plan)
  // They may mean a step that is another one by now.
  const older = unsentOf(plan.comments).filter((c) => c.planId !== plan.id)
  const olderNow = JSON.stringify(older.map((c) => [c.id, c.text]))
  const isAsking = older.length > 0 && askedAbout === olderNow
  const count = `${countOf(unsent)}${older.length === 0 ? '' : `${older.length === unsent ? '' : `, ${older.length}`} from ${versionsOf(older)}`}`

  const nameOf = (step: PlanStep | undefined): string => (step === undefined ? 'the whole plan' : parts.kind === 'list' ? `step ${step.n}` : quotedTitle(step.title))
  const commentsAt = (place: Place): PlanComment[] => plan.comments.filter((c) => placeOf(c, parts.steps) === place)

  const place = (step?: PlanStep): Beside => {
    const at: Place = step?.n ?? null
    const name = nameOf(step)
    const draft = drafts[keyOf(at)]
    const canAdd = isOpen && draft === undefined && !commentsAt(at).some((c) => c.planId === plan.id)
    return {
      add: canAdd && (
        <button
          type="button"
          className="btn btn-small plan-add"
          aria-label={`Comment on ${name}`}
          onClick={() => {
            handOn(at, 'textarea')
            setDraft(at, { id: crypto.randomUUID(), text: '' })
          }}
        >
          Comment
        </button>
      ),
      comments: (
        <>
          {commentsAt(at)
            .filter((c) => c.id !== draft?.id)
            .map((c) => (
              <div key={c.id} className="plan-comment" data-comment={c.id}>
                <p>
                  <span className="plan-who">{c.sentWith !== undefined && c.sentWith !== plan.id ? 'You said:' : 'You:'}</span> {c.text}
                  {c.sentWith === undefined && c.planId !== plan.id && <span className="plan-from">{`Written on version ${c.version}${c.title === '' ? '' : `, ${quotedTitle(c.title)}`}. Not sent.`}</span>}
                </p>
                {c.sentWith === undefined && (
                  <button
                    type="button"
                    className="btn btn-small btn-ghost plan-edit"
                    aria-label={`Edit your comment on ${name}`}
                    disabled={draft !== undefined}
                    onClick={() => {
                      handOn(at, 'textarea')
                      setDraft(at, { id: c.id, text: c.text })
                    }}
                  >
                    Edit
                  </button>
                )}
                {canSendAgain(plan, c) && (
                  <button type="button" className="btn btn-small btn-ghost" aria-label={`Send your comment on ${name} again`} onClick={() => void sendAgain(at, c.id)}>
                    Send again
                  </button>
                )}
                <button type="button" className="btn btn-small btn-ghost" aria-label={`Remove your comment on ${name}`} onClick={() => void remove(at, c.id)}>
                  Remove
                </button>
              </div>
            ))}
          {draft && (
            <div className="plan-draft">
              <textarea
                value={draft.text}
                aria-label={`Your comment on ${name}`}
                maxLength={MAX_COMMENT_CHARS}
                rows={2}
                aria-invalid={draft.problem !== undefined}
                onChange={(e) => write(at, { ...draft, text: e.target.value })}
              />
              <button type="button" className="btn btn-small" onClick={() => void done(at, draft)}>
                Done
              </button>
              {draft.problem !== undefined && (
                <p className="inline-error small" role="alert">
                  {draft.problem}
                </p>
              )}
            </div>
          )}
        </>
      )
    }
  }

  return (
    <section ref={card} className="plan-card" id="plan-card" aria-labelledby="plan-title" tabIndex={-1}>
      <header className="plan-head">
        <h2 id="plan-title">Claude&rsquo;s plan, version {plan.version}</h2>
        <span className="plan-state" role="status">
          {plan.isTyped ? 'Your comments are in the terminal. Press Enter there to send them.' : `${STATE_WORDS[plan.state]}${plan.state === 'approved' || plan.state === 'closed' ? notSent(unsent) : ''}`}
        </span>
      </header>
      <PlanBody plan={plan} parts={parts} beside={place} hasWhole={isOpen || drafts['whole'] !== undefined || commentsAt(null).length > 0} />
      {(isOpen || canType || problem !== undefined || note !== undefined) && (
        <footer className="plan-foot">
          {problem !== undefined && (
            <p className="inline-error small" role="alert">
              {problem}
            </p>
          )}
          {note !== undefined && (
            <p className="plan-why" role="status">
              {note}
            </p>
          )}
          {canType && (
            <button type="button" className="btn btn-small" disabled={isBusy || written.some((d) => d.problem !== undefined)} onKeyDown={noRepeat} onClick={(e) => toTerminal(e.detail)}>
              {`Put your ${forTerminal(plan).length === 1 ? 'comment' : 'comments'} into the terminal`}
            </button>
          )}
          {isOpen && (
            <>
              {isAsking && (
                <p className="plan-asks" role="status">
                  {`${countOf(older.length)} ${older.length === 1 ? 'was' : 'were'} written on ${versionsOf(older)}. ${older.length === 1 ? 'Does it' : 'Do they'} still fit this plan?`}
                </p>
              )}
              <button type="button" className="btn btn-small plan-send" disabled={isBusy || unsent === 0 || written.some((d) => d.problem !== undefined)} onKeyDown={noRepeat} onClick={(e) => sendBack(e.detail)}>
                {unsent === 0 ? 'Send comments' : `${isAsking ? 'Yes, send' : 'Send'} ${count}`}
              </button>
              {isAsking && (
                <button
                  type="button"
                  className="btn btn-small btn-ghost"
                  onKeyDown={noRepeat}
                  onClick={() => {
                    ignoreHeldKey()
                    next.current = '.plan-send'
                    setAskedAbout(undefined)
                  }}
                >
                  Not yet
                </button>
              )}
              {/* They are off anyway while a comment is not sent, and the question needs the room on a phone. */}
              {elsewhere === undefined && !isAsking && (
                <>
                  <button type="button" className="btn btn-small" disabled={isBusy || !isArmed || unsent > 0} aria-describedby="plan-why" onKeyDown={noRepeat} onClick={(e) => approve(e.detail, 'ask')}>
                    Approve, ask before each edit
                  </button>
                  <button type="button" className="btn btn-small" disabled={isBusy || !isArmed || unsent > 0} aria-describedby="plan-why" onKeyDown={noRepeat} onClick={(e) => approve(e.detail, 'edit')}>
                    Approve, edit without asking
                  </button>
                </>
              )}
              <p id="plan-why" className="plan-why">
                {elsewhere ?? (unsent > 0 && !isAsking ? `Send or remove your ${unsent === 1 ? 'comment' : 'comments'} first.` : '')}
              </p>
            </>
          )}
        </footer>
      )}
    </section>
  )
}
