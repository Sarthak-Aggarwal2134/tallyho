// The runs of one check, the last one first: what came of each, by whom and when.
import type { CheckRun } from '@shared/testing/judge'
import { Some } from '../shell/Some'
import { Command } from './Command'
import { TestNode } from './TestNode'
import { sayRun, STATE_WORDS, timesOf } from './testingWords'

const FIRST = 8
/** Who ran it: "Main", or a helper by what it was asked. */
export type WhoRan = (r: CheckRun) => string

/** `title`: absent for the only list of its place. */
export function Runs({ ticketId, title, runs, now, whoRan }: { ticketId: string; title?: string; runs: CheckRun[]; now: number; whoRan: WhoRan }) {
  if (runs.length === 0) return null
  return (
    <>
      {title !== undefined && <h4>{title}</h4>}
      <Some list={runs} first={FIRST} className="test-runs" label={title ?? 'Its runs'}>
        {(r) => (
          <li key={r.id}>
            {/* Nobody asks it anything any more. */}
            {r.isBefore ? <span /> : <TestNode state={r.state} isSmall />}
            <div className="test-run-what">
              <span>
                {!r.isBefore && `${STATE_WORDS[r.state]}. `}
                {sayRun(r).replace(/[^.]$/, '$&.')}
              </span>
              <Command ticketId={ticketId} run={r} when={timesOf(r, now)} />
            </div>
            <span className="test-when">
              {whoRan(r)} · {timesOf(r, now)}
            </span>
          </li>
        )}
      </Some>
    </>
  )
}
