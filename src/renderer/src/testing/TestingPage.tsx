// The Testing tab with what the user can do there: tick a step by hand, and ask Claude for a plan or to run what is left of it. The app runs nothing.
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import type { StepView, Testing } from '@shared/testing/judge'
import { errorMessage, getApi } from '../api'
import { selectRunning, useUi } from '../store'
import { usePrefillPending, useQueuedWords } from '../terminal/usePrefillPending'
import { setNotes, useTestingStore } from './testingStore'
import { TestingTab } from './TestingTab'

/** Its parent keys it by the ticket, so a note of one never stands with another. */
export function TestingPage({ ticketId, testing, top }: { ticketId: string; testing: Testing; top?: ReactNode }) {
  const [problem, setProblem] = useState<string | null>(null)
  const [isQueued, setQueued] = useState(false)
  const queued = useQueuedWords(ticketId)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const canPlan = useUi((s) => s.settings?.claudeNotes) !== false
  /** There is a session to ask, or to resume. */
  const isStarted = useUi((s) => s.tickets[ticketId]?.sessionId !== undefined && s.tickets[ticketId]?.done === false)
  /** Until then nobody knows that there is no plan. */
  const isRead = useTestingStore((s) => s.notes[ticketId] !== undefined)
  const hintId = useId()
  const running = useUi((s) => selectRunning(s, ticketId)) === true
  const [isAsking, setIsAsking] = useState(false)
  const { pending, recheck } = usePrefillPending(ticketId, running)
  // The next key is the Enter that sends the request. Left on the button, the keyboard would press it again.
  const noteRef = useRef<HTMLParagraphElement | null>(null)
  useEffect(() => {
    if (isQueued) noteRef.current?.focus()
  }, [isQueued])
  const { hasPlan } = testing
  // What was asked for is there.
  useEffect(() => {
    if (hasPlan) setQueued(false)
  }, [hasPlan])
  // The app gave up typing the request, and its notice says so.
  useEffect(() => getApi().system?.onNotice((id) => id === ticketId && setQueued(false)), [ticketId])

  const tick = (step: StepView, on: boolean): void => {
    if (busyKey !== null) return
    setBusyKey(step.key)
    setProblem(null)
    getApi()
      .testing.tick(ticketId, step.key, on)
      .then((r) => ('refused' in r ? setProblem(r.refused) : setNotes(ticketId, r)))
      .catch((e: unknown) => setProblem(`That could not be saved: ${errorMessage(e)}`))
      .finally(() => setBusyKey(null))
  }
  const ask = (send: (id: string) => Promise<void>): void => {
    setIsAsking(true)
    setProblem(null)
    setQueued(false)
    send(ticketId)
      .then(() => {
        setQueued(true)
        recheck()
      })
      .catch((e: unknown) => {
        const message = errorMessage(e)
        setProblem(message === 'Session not running' ? `${message}. Resume it first.` : message)
      })
      .finally(() => setIsAsking(false))
  }

  const isOff = isAsking || pending
  const whyOff = pending ? 'Waiting for the terminal to accept the earlier paste' : undefined
  const isLeft = hasPlan && testing.steps.some((s) => s.command !== undefined && (s.state === 'waiting' || s.state === 'failed' || s.state === 'old' || s.state === 'unclear'))
  return (
    <TestingTab
      ticketId={ticketId}
      testing={testing}
      top={top}
      actions={
        isLeft ? (
          <button type="button" className="btn btn-small" disabled={isOff} title={whyOff} onClick={() => ask((id) => getApi().testing.askRuns(id))}>
            Ask Claude to run what is left
          </button>
        ) : hasPlan || !isStarted ? null : !canPlan ? (
          <span className="muted test-hint">Claude writes one only with "Let Claude write the test plan and findings" on in Settings.</span>
        ) : isRead && (
          <>
            {!running && (
              <span id={hintId} className="muted test-hint">
                Resume the session first: this is typed into it.
              </span>
            )}
            {/* It stays where it is without a session, and says there what comes first. */}
            <button type="button" className="btn btn-small" disabled={isOff} aria-disabled={!running} aria-describedby={running ? undefined : hintId} title={whyOff} onClick={() => running && ask((id) => getApi().testing.askTestPlan(id))}>
              Ask Claude for a test plan
            </button>
          </>
        )
      }
      stepAction={(s) => {
        if (s.command !== undefined) return undefined
        const isTicked = s.tickedAt !== undefined && s.state !== 'old'
        return (
          <button type="button" className="btn btn-small" aria-label={`${isTicked ? 'Take the tick back' : 'I checked it'}: ${s.name}`} aria-disabled={busyKey !== null} onClick={() => tick(s, !isTicked)}>
            {isTicked ? 'Take the tick back' : 'I checked it'}
          </button>
        )
      }}
      note={
        <>
          {problem && (
            <p className="test-note why-error" role="alert">
              {problem}
            </p>
          )}
          {isQueued && (
            <p ref={noteRef} tabIndex={-1} className="test-note muted">
              {queued}
            </p>
          )}
        </>
      }
    />
  )
}
