// The words of a plan, step by step, with what stands beside each step: the same for the plan that can be answered (PlanCard.tsx) and for
// one that can only be read (PlanRead.tsx).
import type { ReactNode } from 'react'
import type { TicketPlan } from '@shared/plans'
import type { PlanParts, PlanStep } from '@shared/planSteps'
import { PlanText, Words } from './PlanText'

/** A step's number, or null for the whole plan. */
export type Place = number | null
/** Beside a step's title, and under its words. */
export interface Beside {
  add?: ReactNode
  comments: ReactNode
}

/** `beside` without a step: for the whole plan, which has a place of its own at the end when `hasWhole`. */
export function PlanBody({ plan, parts, beside, hasWhole }: { plan: Pick<TicketPlan, 'isCut' | 'hadHidden'>; parts: PlanParts; beside(step?: PlanStep): Beside; hasWhole: boolean }) {
  const whole = beside()
  return (
    // A stop for Tab, so that the keys scroll it.
    <div className="plan-body" role="region" aria-label="The plan" tabIndex={0}>
      {plan.isCut && <p className="plan-note">This plan is too long to show all of it here: its end is missing. The terminal has the whole plan.</p>}
      {plan.hadHidden && <p className="plan-note">This plan has hidden characters that can change how text looks. They are not shown here.</p>}
      <PlanText text={parts.before} />
      {parts.steps.length > 0 && (
        <ol className="plan-steps">
          {parts.steps.map((step) => {
            const { add, comments } = beside(step)
            return (
              <li key={step.n} data-place={step.n}>
                <div className="plan-step">
                  {parts.kind === 'list' && <span className="plan-number">{step.n}</span>}
                  <h3>
                    <Words text={step.title} />
                  </h3>
                  {add}
                </div>
                <div className="plan-details">
                  <PlanText text={step.body} />
                  {comments}
                </div>
              </li>
            )
          })}
        </ol>
      )}
      <PlanText text={parts.after} />
      {hasWhole && (
        <div className="plan-whole" data-place="whole">
          <div className="plan-step">
            <h3>On the whole plan</h3>
            {whole.add}
          </div>
          {whole.comments}
        </div>
      )}
    </div>
  )
}
