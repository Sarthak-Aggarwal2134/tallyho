import { useRef, useState, type MouseEvent } from 'react'
import type { SlackScope } from '@shared/settings'
import { errorMessage } from '../api'
import { saveSettings } from '../settings/saveSettings'
import { usePhone } from '../shell/usePhone'
import { useUi } from '../store'
import { Dialog } from '../tickets/Dialog'
import { answers, closeQuestion, howFarBack, QUESTION, questionStore } from './slackQuestion'
import { useMeantPress } from './useMeantPress'
import { besideTeams, useWhatIsRead } from './whatIsRead'

/** Shown while it is open and main still waits for the answer. App renders it once. */
export function SlackQuestionDialog() {
  const open = questionStore((s) => s.open)
  const asks = useUi((s) => s.watcher.asks === true)
  return open && asks ? <Question /> : null
}

function Question() {
  const everyMin = useUi((s) => s.settings?.watcherIntervalMin ?? 20)
  const olderTickets = useUi((s) => s.watcher.olderTickets)
  const { jira, hasTeams } = useWhatIsRead()
  // There is no status bar below 900 px.
  const waysBack = usePhone() ? 'the Watcher panel leads' : 'the Watcher panel and the status bar lead'
  const [error, setError] = useState<string | null>(null)
  const isSaving = useRef(false)
  const content = useRef<HTMLDivElement>(null)
  const { isLocked, isLockedNow, isMeant } = useMeantPress(useRef(questionStore.getState().byItself).current, content)
  const [isTooSoon, setTooSoon] = useState(false)
  /** Closed unread, it would not come back in this launch. */
  const close = (): void => {
    if (!isLockedNow()) closeQuestion()
  }

  function answer(slackScope: SlackScope, click: MouseEvent): void {
    if (isSaving.current) return
    if (!isMeant(click)) return setTooSoon(true)
    setTooSoon(false)
    isSaving.current = true
    setError(null)
    // Not before main has saved it: then main stops asking, and that closes this. A failure leaves the question as it was.
    saveSettings({ slackScope }, { optimistic: false })
      .then(closeQuestion)
      .catch((err: unknown) => setError(errorMessage(err)))
      .finally(() => (isSaving.current = false))
  }

  return (
    // The focus is on the text: this opens by itself, and a key that was meant for something else must not answer it.
    <Dialog title={QUESTION} onClose={close} describedBy="slack-question" focusOn="text">
      <div ref={content} className="slack-question">
        <div id="slack-question" className="slack-question-text">
          <p>To find what waits for an answer from you, the app has your Claude Code look into Slack in the background. Such a check reads:</p>
          <ul>
            {/* What the searches of a check look for, no more and no less, and in their order (checkPrompt.ts). */}
            <li>messages that mention you, or a Slack group that you say is yours, in channels and in group conversations,</li>
            <li>your direct messages,</li>
            <li>what you wrote yourself,</li>
            <li>the whole thread around such a message, with what others wrote in it.</li>
          </ul>
          <p>{howFarBack(olderTickets)}</p>
          <p>Your Claude Code reads them through your Slack connector. So they go to Anthropic, like anything that Claude Code reads.</p>
          <p>
            A check runs every {everyMin} minutes while you are active, and each one costs like any other Claude Code run.
            {jira === 'checks' && ' It also brings in your Jira tickets.'} Until you have answered, none runs.
          </p>
        </div>
        <div className="slack-answers">
          {answers(jira, hasTeams).map((a) => (
            <button key={a.scope} type="button" className="slack-answer" aria-describedby={`slack-answer-${a.scope}`} aria-label={a.label} aria-disabled={isLocked} onClick={(e) => answer(a.scope, e)}>
              <span className="slack-answer-label">{a.label}</span>
              <span id={`slack-answer-${a.scope}`} className="muted small">
                {a.means}
              </span>
            </button>
          ))}
        </div>
        {error && (
          <p className="inline-error" role="alert">
            {besideTeams('Your answer could not be saved, so no check runs', hasTeams)}: {error}
          </p>
        )}
        <div className="slack-question-end">
          {/* One in the place of the other: a line more would move the answers, and the same click again would hit the next one. */}
          <p className={isTooSoon ? 'small' : 'muted small'} role="status">
            {isTooSoon
              ? 'That came too soon, so it does not count: it may have been meant for something else. Wait a second and try again.'
              : `You can change your answer in Settings. If you close this, ${waysBack} back to it.`}
          </p>
          <button type="button" className="btn btn-ghost" aria-disabled={isLocked} onClick={close}>
            Not now
          </button>
        </div>
      </div>
    </Dialog>
  )
}
