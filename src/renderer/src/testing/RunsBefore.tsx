// Runs from before the app kept how a run ended. No answer can come any more, so they are one quiet line without a sign, and a press shows them.
import { useId, useState } from 'react'
import type { CheckRun } from '@shared/testing/judge'
import { readCommand } from '@shared/testing/command'
import { testedIn } from '@shared/testing/tested'
import { Icon } from '../shell/Icon'
import { Some } from '../shell/Some'
import { Command } from './Command'
import type { WhoRan } from './Runs'
import { beforeLine, timesOf } from './testingWords'

const FIRST = 12

/** What it tested, and behind a press how that was typed. */
function Before({ ticketId, run, now, whoRan }: { ticketId: string; run: CheckRun; now: number; whoRan: WhoRan }) {
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  return (
    <li>
      <button type="button" className="test-before-run" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)}>
        <code>{testedIn(readCommand(run.command)).map((t) => t.name).join(', ')}</code>
        <span className="test-when">
          {whoRan(run)} · {timesOf(run, now)}
        </span>
      </button>
      <div id={id} hidden={!isOpen}>
        {isOpen && <Command ticketId={ticketId} run={run} when={timesOf(run, now)} />}
      </div>
    </li>
  )
}

export function RunsBefore({ ticketId, runs, now, whoRan }: { ticketId: string; runs: CheckRun[]; now: number; whoRan: WhoRan }) {
  const [isOpen, setOpen] = useState(false)
  const id = useId()
  if (runs.length === 0) return null
  return (
    <div className="test-before">
      <button type="button" className="test-before-line" aria-expanded={isOpen} aria-controls={id} onClick={() => setOpen(!isOpen)}>
        <Icon name="chevron-down" size={12} className="test-chevron" />
        {beforeLine(runs, now)}
      </button>
      <div id={id} hidden={!isOpen}>
        {isOpen && (
          <Some list={runs} first={FIRST} className="test-before-runs" label="Runs without a result">
            {(r) => <Before key={r.id} ticketId={ticketId} run={r} now={now} whoRan={whoRan} />}
          </Some>
        )}
      </div>
    </div>
  )
}
