// Microsoft Teams in the Watcher panel. Its checks are apart from those of Slack and Jira above it: times, trouble and button of its own.
import { useId, useState } from 'react'
import { errorMessage, getApi } from '../api'
import { BetaTag } from '../shell/BetaTag'
import { useUi } from '../store'
import { canCheckTeams, teamsLastRead, teamsNextCheck, teamsSays } from '../watcher/teamsText'
import { useNow } from '../watcher/useNow'

/** For somebody who tries Teams out and sends what came of it. Main makes the text, copies it and gives it back, so what is shown is what was copied. */
function TestReport({ isThere }: { isThere: boolean }) {
  const [copied, setCopied] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const copy = (): void => {
    setError(null)
    setCopied(null)
    getApi()
      .teams.copyReport()
      .then(setCopied, (err: unknown) => setError(`The report could not be copied: ${errorMessage(err)}`))
  }
  return (
    <div className="teams-report">
      <p className="muted small">
        Teams has not been tried with a real account yet. The test report says how the last checks went, for whoever builds this app. It holds no text, name, address, id or time of a message.
        {!isThere && ' It can be copied after the first check.'}
      </p>
      <button type="button" className="btn btn-small" disabled={!isThere} onClick={copy}>
        Copy test report
      </button>
      <div role="status">{copied !== null && <p className="small">Copied. Nothing was sent.</p>}</div>
      {copied !== null && (
        <details>
          <summary className="muted small">Show what was copied</summary>
          <pre tabIndex={0} role="region" aria-label="Test report">
            {copied}
          </pre>
        </details>
      )}
      {error && (
        <p className="inline-error small" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export function TeamsPart() {
  const status = useUi((s) => s.teams)
  const now = useNow()
  const nameId = useId()
  const canCheck = canCheckTeams(status)
  const isTrouble = status.state === 'stopped' || status.last === 'failed'
  return (
    <section className="watcher-teams" aria-labelledby={nameId}>
      <div className="beta-head">
        <h2 id={nameId} className="section-title">
          Microsoft Teams
        </h2>
        <BetaTag />
      </div>
      {/* Always there: a screen reader hears only what changes in it. */}
      <div role="status">
        <p>{teamsSays(status)}</p>
        {status.message && <p className={isTrouble ? 'watcher-alert' : 'muted'}>{status.message}</p>}
      </div>
      <dl className="watcher-facts">
        <dt>Last read in full</dt>
        <dd>{teamsLastRead(status, now)}</dd>
        <dt>Next check</dt>
        <dd>{teamsNextCheck(status, now)}</dd>
      </dl>
      <div className="watcher-buttons">
        <button type="button" className="btn" aria-disabled={!canCheck || undefined} onClick={() => canCheck && getApi().teams.checkNow()}>
          Check Teams now
        </button>
      </div>
      <TestReport isThere={status.last !== undefined} />
    </section>
  )
}
