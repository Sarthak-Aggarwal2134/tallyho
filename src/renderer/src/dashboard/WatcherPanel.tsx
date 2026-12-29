import { useRef, useState } from 'react'
import type { LeftOutMessages, OlderAnswer, WatcherRun, WatcherStatus } from '@shared/ipc'
import { getApi } from '../api'
import { EmptyState } from '../onboarding/EmptyState'
import { useUi } from '../store'
import { relativeTime } from '../util/time'
import { lastCheckOf, openQuestion } from '../watcher/slackQuestion'
import { useNow } from '../watcher/useNow'
import { useWatcherSwitch } from '../watcher/useWatcherSwitch'
import { canCheckNow, copiesText, lastCheckText, nextCheckText, olderText, readOlderText, stateLabel } from '../watcher/watcherText'
import { CheckModel } from './CheckModel'
import { TeamsPart } from './TeamsPart'
import { panelSentence, useWhatIsRead } from '../watcher/whatIsRead'

const OUTCOME: Record<WatcherRun['outcome'], string> = {
  running: 'running',
  success: 'finished',
  'ok-with-denials': 'finished; tools refused',
  failed: 'failed',
  timeout: 'timed out',
  cancelled: 'stopped'
}

const MCP_TOOL = /^mcp__.+?__(.+)$/

/** "slack_search_public_and_private ×2, add_to_inbox": bare tool names in first-seen order, with repeats counted. */
function toolSummary(tools: string[]): string {
  const counts = new Map<string, number>()
  for (const t of tools) {
    const name = MCP_TOOL.exec(t)?.[1] ?? t
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(', ')
}

function duration(ms: number): string {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${s % 60} s`
}

const clock = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

const LIST = new Intl.ListFormat('en-GB')

/** "Left out: 3 messages from apps (Calendar App)". Undefined when nothing was. */
function leftOutText({ fromApps, byHand }: WatcherRun): string | undefined {
  const part = (said: LeftOutMessages | undefined, one: string, many: string): string[] =>
    said ? [`${said.messages} message${said.messages === 1 ? '' : 's'} from ${said.names.length === 1 ? one : many} (${said.names.join(', ')})`] : []
  const parts = [...part(fromApps, 'an app', 'apps'), ...part(byHand, 'a conversation that you leave out', 'conversations that you leave out')]
  return parts.length === 0 ? undefined : `Left out: ${parts.join(', ')}`
}

const closedText = (keys: string[]): string => `${LIST.format(keys)} went to Done: ${keys.length === 1 ? 'only an app had written in it' : 'only apps had written in them'}`

function RunRow({ run, now }: { run: WatcherRun; now: number }) {
  const tools = toolSummary(run.tools)
  const leftOut = leftOutText(run)
  return (
    <li className={`watcher-run watcher-run-${run.outcome}`}>
      <div className="watcher-run-head">
        <span className="watcher-run-outcome">{OUTCOME[run.outcome]}</span>
        <span className="muted small">
          {clock(run.startedAt)} ({relativeTime(Math.min(run.startedAt, now), now)})
          {run.durationMs !== undefined && `, took ${duration(run.durationMs)}`}
        </span>
      </div>
      <p className="small">
        Slack: {run.slackItems} · Jira: {run.jiraTickets}
        {tools && <span className="muted"> · {tools}</span>}
      </p>
      {run.leftOut !== undefined && (
        <p className="muted small">
          {run.leftOut === 1 ? '1 thread that does not mention you was left out' : `${run.leftOut} threads that do not mention you were left out`}
        </p>
      )}
      {leftOut !== undefined && <p className="muted small">{leftOut}</p>}
      {run.closed !== undefined && <p className="muted small">{closedText(run.closed)}</p>}
      {run.result && <p className="watcher-run-result small">{run.result}</p>}
      {run.warning && <p className="watcher-run-warning small">{run.warning}</p>}
      {run.error && <p className="watcher-run-error small">{run.error}</p>}
    </li>
  )
}

/** The days of a long absence that are not read yet: the watcher asks first, for each one is a check. */
function OlderDays({ status: { state, older } }: { status: WatcherStatus }) {
  const line = useRef<HTMLParagraphElement>(null)
  const [last, setLast] = useState(older)
  const [isLeft, setLeft] = useState(false)
  const [end, setEnd] = useState('')
  if (last !== older) {
    setLast(older)
    if (older) setLeft(false)
    setEnd(older ? '' : last?.reading && !isLeft ? 'The older days are read.' : last ? 'The older days stay unread.' : end)
  }
  const isOff = state === 'off' || state === 'stopped'
  const answer = (a: OlderAnswer): void => {
    setLeft(a === 'leave')
    getApi().watcher.olderDays(a)
    // The button may be gone after it.
    line.current?.focus()
  }
  return (
    <div className="watcher-older">
      {/* Always there: a screen reader hears only what changes in it. */}
      <p ref={line} role="status" tabIndex={-1} data-testid="older-days">
        {older ? olderText(older) : end}
      </p>
      {older && (
        <div className="watcher-buttons">
          {!older.reading && (
            <button type="button" className="btn" disabled={isOff} onClick={() => answer('read')}>
              {readOlderText(older.days)}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => answer('leave')}>
            {(older.reading?.of ?? older.days) === 1 ? 'Leave it' : 'Leave them'}
          </button>
        </div>
      )}
      {older && !older.reading && <p className="muted small">By itself the watcher goes back three days. Each older day is a check of its own, and none is read that is older than 14 days.</p>}
    </div>
  )
}

/** Shown instead of the dashboard tabs when the pinned Watcher item is selected: status and a read-only log of checks. */
export function WatcherPanel() {
  const status = useUi((s) => s.watcher)
  const runs = useUi((s) => s.watcherRuns)
  const now = useNow()
  const sw = useWatcherSwitch()
  const { scope, jira, hasTeams } = useWhatIsRead()
  const alert = status.state === 'error' || status.state === 'stopped'

  return (
    <div className="dashboard watcher-panel">
      <header className="dash-header">
        <h1 className="dash-title">Watcher</h1>
        <span className={`watcher-state watcher-${status.state}`}>
          <span className="watcher-dot" aria-hidden="true" />
          {stateLabel(status)}
        </span>
      </header>
      <div className="watcher-body">
        <p>
          {panelSentence(scope, jira, hasTeams)}
          {!status.hasNothing &&
            ' Each check runs Claude Code in the background with read-only tools and no terminal, so it never waits for you. It runs while you are online and active, and pauses when you are offline, locked or away.'}
        </p>
        {status.message && !status.hasNothing && (
          <p className={alert ? 'watcher-alert' : 'muted'} role={alert ? 'alert' : 'status'}>
            {status.message}
          </p>
        )}
        {status.copies?.map((of) => (
          <p key={of} className="muted" data-testid="watcher-copies">
            {copiesText(of)}
          </p>
        ))}
        <dl className="watcher-facts">
          <dt>Last check</dt>
          <dd>{lastCheckText(lastCheckOf(status, scope), now)}</dd>
          <dt>Next check</dt>
          <dd>{nextCheckText(status, now)}</dd>
        </dl>
        <OlderDays status={status} />
        <CheckModel />
        <div className="watcher-buttons">
          {status.asks && (
            <button type="button" className="btn btn-primary" aria-haspopup="dialog" onClick={openQuestion}>
              Answer
            </button>
          )}
          {status.errorKind === 'denied' && (
            <button type="button" className="btn" onClick={() => useUi.getState().setView('settings')}>
              Open Settings
            </button>
          )}
          <button type="button" className={status.asks ? 'btn' : 'btn btn-primary'} onClick={() => getApi().watcher.checkNow()} disabled={!canCheckNow(status)}>
            Check now
          </button>
          {/* The same switch as the status bar's (Ruling P28): disabled while this launch holds the watcher off. */}
          <button type="button" className="btn btn-ghost" disabled={sw.held !== null} onClick={sw.toggle}>
            {sw.on ? 'Pause watcher' : 'Resume watcher'}
          </button>
        </div>
        {sw.error && (
          <p className="inline-error" role="alert">
            {sw.error}
          </p>
        )}
        {hasTeams && <TeamsPart />}
        <section className="watcher-log">
          <h2 className="section-title">{hasTeams ? 'Recent checks of Slack and Jira' : 'Recent checks'}</h2>
          {runs.length === 0 ? (
            <EmptyState
              compact
              title="No checks yet."
              body={status.asks ? 'The first one runs when you have answered.' : status.hasNothing ? 'With your settings now none runs.' : 'The first one runs soon after the watcher starts.'}
              action={canCheckNow(status) ? { label: 'Run a check', onClick: () => void getApi().watcher.checkNow() } : undefined}
            />
          ) : (
            <ol className="watcher-runs" aria-label="Recent checks">
              {runs.map((r) => (
                <RunRow key={r.id} run={r} now={now} />
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  )
}
