// What was tested, where no plan says what there is to test: one entry for each thing, by its short command, and a press shows its runs. No chain: that
// is the picture of a plan.
import { useId, useState } from 'react'
import type { StepView } from '@shared/testing/judge'
import { Some } from '../shell/Some'
import { TurnClock } from '../dashboard/TurnClock'
import { Runs, type WhoRan } from './Runs'
import { TestNode } from './TestNode'
import { alsoLine, isEnd, sayStep, spokenEntry, STATE_WORDS, whenLine } from './testingWords'

const FIRST = 12

function Entry({ ticketId, entry, isOpen, onPress, now, whoRan }: { ticketId: string; entry: StepView; isOpen: boolean; onPress(): void; now: number; whoRan: WhoRan }) {
  const id = useId()
  const { state, run, runs, last, also } = entry
  return (
    <li className="test-row">
      <button type="button" className="test-line test-entry" aria-label={spokenEntry(entry)} aria-expanded={isOpen} aria-controls={id} onClick={onPress}>
        <TestNode state={state} isSmall />
        <span className="test-what">
          <code>{entry.name}</code>
          {entry.note !== undefined && <span className="test-how">{entry.note}</span>}
        </span>
        <span className="test-result">
          <span className={`test-word is-${state}`}>{STATE_WORDS[state]}</span>
          {isEnd(state) && ` · ${entry.why.charAt(0).toLowerCase()}${entry.why.slice(1)}`}
        </span>
        <span className="test-when">
          {runs.length > 1 && `${runs.length} runs · `}
          {state === 'running' && run ? <TurnClock since={run.startedAt} /> : whenLine(entry, now)}
        </span>
      </button>
      {!isEnd(state) && state !== 'running' && <p className="test-why">{sayStep(entry)}</p>}
      {last && <p className="test-why">{alsoLine('The last run', last, now)}</p>}
      {also && <p className="test-why">{alsoLine('An earlier run', also, now)}</p>}
      <div id={id} hidden={!isOpen} className="test-details">
        {isOpen && <Runs ticketId={ticketId} runs={runs} now={now} whoRan={whoRan} />}
      </div>
    </li>
  )
}

export function TestedList({ ticketId, entries, label, opensFailed = false, now, whoRan }: { ticketId: string; entries: StepView[]; label: string; /** The first that failed is open, until one is chosen. */ opensFailed?: boolean; now: number; whoRan: WhoRan }) {
  /** Null until one was chosen by hand; '' when that one was closed again. */
  const [chosen, setChosen] = useState<string | null>(null)
  const open = chosen ?? (opensFailed ? entries.find((e) => e.state === 'failed')?.key : undefined)
  return (
    // They stand first, and none of them is among those that are left out.
    <Some list={entries} first={Math.max(FIRST, entries.filter((e) => e.tellsFailure).length)} className="test-list" label={label}>
      {(e) => <Entry key={e.key} ticketId={ticketId} entry={e} isOpen={e.key === open} onPress={() => setChosen(e.key === open ? '' : e.key)} now={now} whoRan={whoRan} />}
    </Some>
  )
}
