// A plan that can be read and not answered: one before the latest, or an invented one. Nothing here can be pressed.
import { useMemo, type ReactNode } from 'react'
import { placeOf, type TicketPlan } from '@shared/plans'
import { planParts, type PlanStep } from '@shared/planSteps'
import { PlanBody } from './PlanBody'

/** `title` and `says` stand over it: whose plan it is, and what became of it. */
export function PlanRead({ plan, title, says }: { plan: Pick<TicketPlan, 'text' | 'comments' | 'isCut' | 'hadHidden'>; title: string; says: ReactNode }) {
  const parts = useMemo(() => planParts(plan.text), [plan.text])
  const commentsAt = (step?: PlanStep) => plan.comments.filter((c) => placeOf(c, parts.steps) === (step?.n ?? null))
  return (
    <section className="plan-card is-read" aria-label={title} tabIndex={-1}>
      <header className="plan-head">
        <h2>{title}</h2>
        <span className="plan-state">{says}</span>
      </header>
      <PlanBody
        plan={plan}
        parts={parts}
        hasWhole={commentsAt().length > 0}
        beside={(step) => ({
          comments: commentsAt(step).map((c) => (
            <div key={c.id} className="plan-comment">
              <p>
                <span className="plan-who">{c.sentWith === undefined ? 'You:' : 'You said:'}</span> {c.text}
                {c.sentWith === undefined && <span className="plan-from">Not sent.</span>}
              </p>
            </div>
          ))
        })}
      />
    </section>
  )
}
