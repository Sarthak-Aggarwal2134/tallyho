// What Claude found out, and what the app saw it check: beside each other, and never mixed.
import { useMemo, useState } from 'react'
import type { TdEvent } from '@shared/events'
import { editsSince, seenIn, wasSeen, type Finding, type Findings, type Looked } from '@shared/exploration'
import { FileChip } from '../dashboard/why/FileChip'
import { Some } from '../shell/Some'
import { useUi } from '../store'
import { shortDate } from '../util/time'
import { useNow } from '../watcher/useNow'

const NO_EVENTS: TdEvent[] = []
const FIRST = 12

const WORDS: Record<Finding['state'], string> = { confirmed: 'Confirmed', likely: 'Likely', unsure: 'Unsure', 'ruled-out': 'Ruled out' }
const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

/** The number on the tab, with what it counts for a screen reader. */
export const FindingsMark = ({ count }: { count: number }) => (
  <span className="tab-count">
    {count}
    <span className="sr-only"> {count === 1 ? 'finding' : 'findings'}</span>
  </span>
)

const times = (l: Looked): string => (l.times > 1 ? ` ${l.times}x` : '')

function Looks({ title, list }: { title: string; list: Looked[] }) {
  if (list.length === 0) return null
  return (
    <section>
      <h4>{title}</h4>
      <Some first={FIRST} list={list} className="seen-list" label={title}>
        {(l) => (
          <li key={l.text}>
            <code>
              {l.text}
              {times(l)}
            </code>
            <span className="seen-who">{l.who.join(', ')}</span>
          </li>
        )}
      </Some>
    </section>
  )
}

export function ExplorationTab({ ticketId, findings }: { ticketId: string; findings: Findings | null }) {
  const now = useNow()
  const events = useUi((s) => s.events[ticketId]) ?? NO_EVENTS
  const folder = useUi((s) => s.tickets[ticketId]?.worktreePath)
  const base = useUi((s) => s.tickets[ticketId]?.worktreePath ?? s.tickets[ticketId]?.repoPath)
  const isOff = useUi((s) => s.settings?.claudeNotes) === false
  const [error, setError] = useState<string | null>(null)
  const seen = useMemo(() => seenIn(events, folder), [events, folder])
  const edits = findings ? editsSince(events, findings.updatedAt) : 0
  const isNothing = seen.files + seen.commands + seen.helpers + seen.searches.length + seen.web.length + seen.connectors.length === 0

  return (
    <div className="exploration">
      <section className="says" aria-labelledby="claude-says">
        <h3 id="claude-says">Claude says</h3>
        {findings && findings.list.length > 0 ? (
          <>
            <p className="muted small">
              Claude wrote this at {shortDate(findings.updatedAt, now)}.{edits > 0 && ` ${plural(edits, 'edit')} since.`}
            </p>
            {findings.question && <p className="says-question">{findings.question}</p>}
            {error && (
              <p className="why-error" role="alert">
                {error}
              </p>
            )}
            <ul className="says-list">
              {findings.list.map((f, i) => (
                <li key={i}>
                  <span className="says-state">{WORDS[f.state]}</span>
                  <span className="says-what">
                    <span>{f.text}</span>
                    {f.file !== undefined && (
                      <span className="says-file">
                        <FileChip link={{ kind: 'file', path: f.file, ...(f.line !== undefined && { line: f.line }) }} base={base} onError={setError} />
                        {!wasSeen(f.file, events, folder) && <span className="says-unseen">not seen open</span>}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="muted">{isOff ? 'Claude is not asked for its findings. You can change that in Settings, under General.' : 'Claude has not written down what it found out. It does that when it looks into something.'}</p>
        )}
      </section>
      <section className="seen" aria-labelledby="app-saw">
        <h3 id="app-saw">Seen by the app</h3>
        {isNothing ? (
          <p className="muted">Nothing yet. Files, searches and web pages appear here as Claude opens them.</p>
        ) : (
          <p className="muted small">
            {plural(seen.files, 'file')} opened, {plural(seen.commands, 'command')}, {plural(seen.helpers, 'helper')}
          </p>
        )}
        {seen.folders.length > 0 && (
          <section>
            <h4>Files</h4>
            <Some first={FIRST} list={seen.folders} className="seen-folders" label="Files">
              {({ folder: name, files }) => (
                <li key={name}>
                  <code>{name}</code>
                  <span>
                    {files.map((f, i) => (
                      <span key={f.text} title={f.who.join(', ')}>
                        {i > 0 && ', '}
                        {f.text}
                        <span className="seen-who">{times(f)}</span>
                      </span>
                    ))}
                  </span>
                </li>
              )}
            </Some>
          </section>
        )}
        <Looks title="Searches and looks" list={seen.searches} />
        <Looks title="Web pages" list={seen.web} />
        <Looks title="Connectors" list={seen.connectors} />
        {seen.reports.length > 0 && (
          <section>
            <h4>Reports of helpers</h4>
            {seen.reports.map((r) => (
              <details key={r.id} className="seen-report">
                <summary>Helper &quot;{r.name}&quot;</summary>
                <p>{r.text}</p>
              </details>
            ))}
          </section>
        )}
      </section>
    </div>
  )
}
