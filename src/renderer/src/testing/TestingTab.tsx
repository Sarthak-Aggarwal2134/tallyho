// Is this ticket tested, and on which code? The states come from judgeTesting(); here they are only drawn.
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { StepView, Testing } from '@shared/testing/judge'
import { shownCommand } from '@shared/testing/command'
import { shorten } from '@shared/text'
import { deriveAgentTree } from '@shared/agents'
import { useUi } from '../store'
import { shortDate } from '../util/time'
import { TurnClock } from '../dashboard/TurnClock'
import { useNow } from '../watcher/useNow'
import { Runs, type WhoRan } from './Runs'
import { RunsBefore } from './RunsBefore'
import { TestedList } from './TestedList'
import { TestNode } from './TestNode'
import { alsoLine, countLine, isEnd, nameInFull, OVERALL_WORDS, sayStep, signOf, spokenStep, STATE_WORDS, whenLine } from './testingWords'

/** Of a line of its own. All of it stands with its run, below. */
const MAX_COMMAND = 160

const When = ({ step, now }: { step: StepView; now: number }) => (
  <span className="test-when">{step.state === 'running' && step.run ? <TurnClock since={step.run.startedAt} /> : whenLine(step, now)}</span>
)

function Pipeline({ steps, chosen, onChoose, now, detailsId }: { steps: StepView[]; chosen: number; onChoose(i: number): void; now: number; detailsId: string }) {
  const refs = useRef<Array<HTMLButtonElement | null>>([])
  const [at, setAt] = useState(0)
  const stop = Math.min(at, steps.length - 1)
  function onKey(e: KeyboardEvent, i: number): void {
    const last = steps.length - 1
    const next = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? Math.min(i + 1, last) : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? Math.max(i - 1, 0) : e.key === 'Home' ? 0 : e.key === 'End' ? last : null
    if (next === null) return
    e.preventDefault()
    refs.current[next]?.focus()
  }
  return (
    <ol className={`test-pipe${steps.length > 7 ? ' is-many' : ''}`} aria-label="Steps">
      {steps.map((s, i) => (
        <li key={s.key} className={s.state === 'passed' && steps[i + 1]?.state === 'passed' ? 'to-passed' : undefined}>
          <button
            ref={(el) => {
              refs.current[i] = el
            }}
            type="button"
            className={`test-step${i === chosen ? ' is-chosen' : ''}`}
            tabIndex={i === stop ? 0 : -1}
            aria-label={spokenStep(s, i, steps.length)}
            aria-expanded={i === chosen}
            aria-controls={`${detailsId}-${i}`}
            onFocus={() => setAt(i)}
            onKeyDown={(e) => onKey(e, i)}
            onClick={() => onChoose(i === chosen ? -1 : i)}
          >
            <TestNode state={s.state} />
            <b>{s.name}</b>
            <span className={`test-word is-${s.state}`}>{STATE_WORDS[s.state]}</span>
            <When step={s} now={now} />
          </button>
        </li>
      ))}
    </ol>
  )
}

function StepRow({ ticketId, step, isOpen, id, now, action, whoRan }: { ticketId: string; step: StepView; isOpen: boolean; id: string; now: number; action?: ReactNode; whoRan: WhoRan }) {
  const ends = isEnd(step.state)
  return (
    <li className="test-row">
      <div className="test-line">
        <TestNode state={step.state} isSmall />
        <span className="test-what">
          <b>{step.name}</b>
          {step.command !== undefined ? <code>{shownCommand(step.command)}</code> : step.how !== undefined && <span className="test-how">{step.how}</span>}
        </span>
        <span className="test-result">
          <span className={`test-word is-${step.state}`}>{STATE_WORDS[step.state]}</span>
          {ends && ` · ${step.why.charAt(0).toLowerCase()}${step.why.slice(1)}`}
        </span>
        {action ?? <When step={step} now={now} />}
      </div>
      {!ends && (step.state !== 'waiting' || step.run) && step.state !== 'hand' && step.state !== 'running' && step.state !== 'ticked' && <p className="test-why">{sayStep(step)}</p>}
      {step.also && <p className="test-why">{alsoLine('An earlier run', step.also, now)}</p>}
      {step.isClaimed && <p className="test-why">Claude says it passed. The app saw no run.</p>}
      <div id={id} hidden={!isOpen} className="test-details">
        {isOpen && (
          <>
            {step.runs.length + step.parts.length === 0 && <p className="muted small">{step.command === undefined ? 'Only a person can do this step.' : 'The app has seen no run of this command.'}</p>}
            <Runs ticketId={ticketId} title="Its runs" runs={step.runs} now={now} whoRan={whoRan} />
            <Runs ticketId={ticketId} title="A part of it, or with other options" runs={step.parts} now={now} whoRan={whoRan} />
          </>
        )}
      </div>
    </li>
  )
}

/** Says a change once, and not what the app is only looking at. */
function Announcer({ testing }: { testing: Testing }) {
  const said = useRef<Map<string, string> | null>(null)
  const [text, setText] = useState('')
  useEffect(() => {
    const now = new Map([
      ...testing.steps.map((s) => [s.key, s.state === 'looking' ? (said.current?.get(s.key) ?? '') : `${nameInFull(s)}: ${STATE_WORDS[s.state]}`] as const),
      ...testing.outside.map((o) => [`outside ${o.command}`, `Failed outside the plan: ${shorten(shownCommand(o.command), MAX_COMMAND)}`] as const)
    ])
    const news = said.current ? [...now].filter(([key, words]) => words !== '' && said.current?.get(key) !== words).map(([, words]) => words) : []
    said.current = now
    if (news.length > 0) setText(news.join('. '))
  }, [testing])
  return (
    <p className="sr-only" role="status">
      {text}
    </p>
  )
}

export function TestingTab({ ticketId, testing, top, actions, stepAction, note }: { ticketId: string; testing: Testing; top?: ReactNode; actions?: ReactNode; stepAction?(s: StepView): ReactNode; note?: ReactNode }) {
  const now = useNow()
  const detailsId = useId()
  const events = useUi((s) => s.events[ticketId])
  /** Null until a step was chosen by hand: the first failed one is open then. */
  const [chosenKey, setChosenKey] = useState<string | null>(null)
  const { steps, others, before, takenOut, outside } = testing
  const chosen = chosenKey === null ? steps.findIndex((s) => s.state === 'failed') : steps.findIndex((s) => s.key === chosenKey)
  const helpers = new Map(deriveAgentTree(events ?? []).map((n) => [n.id, n.description || n.agentType]))
  const whoRan: WhoRan = (r) => (r.agentId === undefined ? 'Main' : `Helper "${helpers.get(r.agentId) ?? 'unknown'}"`)

  return (
    <div className="testing-tab">
      {top}
      <div className="test-sum">
        <h2 className={`test-overall is-${signOf(testing)}`}>{OVERALL_WORDS[testing.overall]}</h2>
        <span className="muted">{countLine(testing, now)}</span>
        {actions}
      </div>
      <Announcer testing={testing} />
      {note}
      {takenOut.map((t) => (
        <p key={t.name} className="test-gone">
          <TestNode state="failed" isSmall />
          Claude took out: {t.name} (failed {shortDate(t.failedAt, now)})
        </p>
      ))}
      {outside.map((o) => (
        <p key={o.command} className="test-gone">
          <TestNode state="failed" isSmall />
          <span>
            Failed outside the plan: <code>{shorten(shownCommand(o.command), MAX_COMMAND)}</code> ({shortDate(o.failedAt, now)})
          </span>
        </p>
      ))}
      {steps.length === 0 ? before.length === 0 && (
        <p className="empty-note">When Claude checks types, runs tests, a linter or a build, it appears here, with the code that it ran on.</p>
      ) : !testing.hasPlan ? (
        <TestedList ticketId={ticketId} entries={steps} label="What was tested" opensFailed now={now} whoRan={whoRan} />
      ) : (
        <>
          <Pipeline steps={steps} chosen={chosen} onChoose={(i) => setChosenKey(steps[i]?.key ?? '')} now={now} detailsId={detailsId} />
          <ul className="test-list" aria-label="The plan">
            {steps.map((s, i) => (
              <StepRow key={s.key} ticketId={ticketId} step={s} isOpen={i === chosen} id={`${detailsId}-${i}`} now={now} action={stepAction?.(s)} whoRan={whoRan} />
            ))}
          </ul>
        </>
      )}
      {others.length > 0 && (
        <section>
          <h3>Seen by the app, and not in the plan</h3>
          <TestedList ticketId={ticketId} entries={others} label="Not in the plan" now={now} whoRan={whoRan} />
        </section>
      )}
      <RunsBefore ticketId={ticketId} runs={before} now={now} whoRan={whoRan} />
    </div>
  )
}

/** The small node with its words for a screen reader, for the tab. */
export const TestMark = ({ testing }: { testing: Testing }) => (
  <>
    <TestNode state={signOf(testing)} isSmall />
    <span className="sr-only">, {OVERALL_WORDS[testing.overall].toLowerCase()}</span>
  </>
)
