// The tab Plan: Claude's latest plan, one before it to read again, or what a plan is good for while there is none.
import { useState } from 'react'
import type { TdEvent } from '@shared/events'
import type { PlanState, TicketPlan } from '@shared/plans'
import { selectRunning, useUi } from '../store'
import { noRepeat } from '../terminal/presses'
import { StartDialog } from '../tickets/StartDialog'
import { clockOrDate } from '../util/time'
import { AskClaude } from './AskClaude'
import { EXAMPLE_PLAN } from './examplePlan'
import { endsTurn } from './turns'
import { planAsker, useWhyNoPlan } from './planAsk'
import { PlanCard } from './PlanCard'
import { PlanRead } from './PlanRead'
import { choosePlan, useChosen, useEarlier, useOpenPlan, usePlan } from './planStore'

const NO_EVENTS: never[] = []
/** Behind "Once", of a request that was made. */
const THEN = 'it has a plan, it stands here'
/** What became of one that has another one after it. */
const BECAME: Record<PlanState, string> = {
  open: 'not answered',
  approving: 'not answered',
  approved: 'approved',
  'not-taken': 'not answered',
  sent: 'sent back',
  unanswered: 'sent back',
  closed: 'not answered'
}
/** With its time, as the count begins anew after an approval. */
const nameOf = (p: TicketPlan, is: string): string => `Version ${p.version}, ${clockOrDate(p.at, Date.now())}, ${is}`

/** Beside the tabs, while there is an earlier plan: which one is shown. */
export function PlanVersions({ ticketId }: { ticketId: string }) {
  const plan = usePlan(ticketId)
  const earlier = useEarlier(ticketId)
  const chosen = useChosen(ticketId)
  if (!plan || earlier.length === 0) return null
  return (
    <select className="plan-versions" aria-label="Which plan is shown" value={chosen?.id ?? ''} onChange={(e) => choosePlan(ticketId, e.target.value || undefined)}>
      {earlier.map((p) => (
        <option key={p.id} value={p.id}>
          {nameOf(p, BECAME[p.state])}
        </option>
      ))}
      <option value="">{nameOf(plan, 'the latest')}</option>
    </select>
  )
}

/** On the tab while a plan waits for the user: the sign of all that needs them, and not only a colour. */
export const PlanMark = () => (
  <>
    <span className="row-dot dot-needs-you" aria-hidden="true" />
    <span className="sr-only">, one waits for you</span>
  </>
)

/** Its parent keys it by the ticket. */
export function PlanTab({ ticketId }: { ticketId: string }) {
  useOpenPlan(ticketId)
  const plan = usePlan(ticketId)
  const chosen = useChosen(ticketId)
  if (!plan) return <NoPlan ticketId={ticketId} />
  if (chosen) return <PlanRead key={chosen.id} plan={chosen} title={`Claude\u2019s plan, version ${chosen.version}`} says={`An earlier plan from ${clockOrDate(chosen.at, Date.now())}, ${BECAME[chosen.state]}. It can only be read.`} />
  return (
    <>
      <PlanCard key={plan.id} plan={plan} />
      {(plan.state === 'approved' || plan.state === 'closed') && <AnotherPlan ticketId={ticketId} />}
    </>
  )
}

/** Under a plan that Claude does not wait with any more. */
function AnotherPlan({ ticketId }: { ticketId: string }) {
  return (
    <div className="plan-another">
      <AskClaude ticketId={ticketId} by={planAsker} name="Ask Claude for a new plan" then={THEN} why={useWhyNoPlan(ticketId)} isPlain />
    </div>
  )
}

/**
 * This process was started in plan mode, with a new conversation, and its first turn is not over: a plan may come without asking. That is
 * read in the log, as a ticket says only what was wished for once, and a Resume or /clear can have come since.
 */
function planningNow(events: readonly TdEvent[]): 'to-send' | 'at-work' | undefined {
  const at = events.findLastIndex((e) => e.kind === 'session-launched')
  const launch = events[at]
  if (launch?.kind !== 'session-launched' || launch.mode !== 'new' || !launch.inPlanMode) return undefined
  const since = events.slice(at + 1)
  if (since.some(endsTurn)) return undefined
  return since.some((e) => e.kind === 'prompt' && !e.fromHelper) ? 'at-work' : 'to-send'
}

/** What a plan is good for, the way to one, and an example. There before Claude has done anything. */
function NoPlan({ ticketId }: { ticketId: string }) {
  const ticket = useUi((s) => s.tickets[ticketId])
  const claudeProblem = useUi((s) => s.claudeProblem)
  const isStarting = useUi((s) => ticketId in s.startingSince)
  const isRunning = useUi((s) => selectRunning(s, ticketId)) === true
  const planning = useUi((s) => planningNow(s.events[ticketId] ?? NO_EVENTS))
  const why = useWhyNoPlan(ticketId)
  const [isAsking, setAsking] = useState(false)
  const [isOpen, setOpen] = useState(false)
  if (!ticket) return null
  const isNew = ticket.sessionId === undefined
  const comes = isRunning && !isNew && why === null ? planning : undefined
  return (
    <section className="no-plan" aria-labelledby="no-plan">
      <h2 id="no-plan">See what Claude will do before it does it</h2>
      <p>Claude can write its plan first, as numbered steps, and wait. You comment on a step and send it back, or approve the plan, and only then does Claude change anything.</p>
      {(comes || (isNew && isStarting)) && (
        <p className="no-plan-comes" role="status">
          {comes === 'to-send'
            ? 'This session was started in plan mode. Send the ticket in the terminal: once Claude has a plan, it stands here.'
            : comes === 'at-work'
              ? 'This session was started in plan mode, and Claude is working on the ticket. Once it has a plan, it stands here.'
              : 'Claude Code is starting.'}
        </p>
      )}
      <div className="no-plan-ways">
        {isNew && !isStarting && (
          <button type="button" className="btn btn-primary" disabled={claudeProblem !== null || why !== null} title={claudeProblem ?? undefined} onKeyDown={noRepeat} onClick={() => setAsking(true)}>
            Start with a plan
          </button>
        )}
        {isNew && !isStarting && why !== null && <p className="ask-why">{why}</p>}
        {!isNew && !comes && <AskClaude ticketId={ticketId} by={planAsker} name="Ask Claude for a plan" then={THEN} why={why} />}
        <button type="button" className="btn" aria-expanded={isOpen} onKeyDown={noRepeat} onClick={() => setOpen(!isOpen)}>
          {isOpen ? 'Close the example' : 'See an example'}
        </button>
      </div>
      {isOpen && (
        <div className="plan-invented">
          <PlanRead plan={EXAMPLE_PLAN} title="An example" says="Invented, with two comments. In a real plan you write them, and answer it below the steps." />
        </div>
      )}
      {isAsking && <StartDialog ticket={ticket} withPlan onClose={() => setAsking(false)} />}
    </section>
  )
}
