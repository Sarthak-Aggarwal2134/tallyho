import { flushSync } from 'react-dom'
import { isOutstanding, stepsOf, unsentOf, type TicketPlan } from '@shared/plans'
import { ignoreHeldKey, noRepeat } from '../terminal/presses'
import type { HeadLine } from './HeadLines'
import { showPlan, usePlan } from './planStore'

/** Of one that Claude no longer waits with. Empty: none is left. */
export const notSent = (n: number): string => (n === 0 ? '' : ` ${n === 1 ? 'Your comment is' : `Your ${n} comments are`} not sent.`)

function lineOf(plan: TicketPlan): string {
  if (plan.state === 'open') {
    const steps = stepsOf(plan)
    return `Claude has a plan for you${steps === '' ? '' : `: ${steps}`}`
  }
  if (plan.state === 'approving') return 'Your approval is on its way to Claude Code.'
  if (plan.state === 'not-taken') return 'Claude Code did not take your approval. Look in the terminal.'
  if (plan.state === 'sent') return 'Sent. Claude is changing the plan.'
  if (plan.state === 'unanswered') return 'Claude has ended its turn without a new plan.'
  if (plan.isTyped) return 'Your comments are in the terminal. Press Enter there to send them.'
  const what = plan.state === 'approved' ? 'is approved' : 'is no longer open'
  return `Claude's plan ${what}.${notSent(unsentOf(plan.comments).length)}`
}

/** Under the ticket's header, while there is something to do or to know about Claude's plan. It leads to the tab Plan. `isRead`: that is open at it already. */
export function usePlanLine(ticketId: string, isRead: boolean): HeadLine | undefined {
  const plan = usePlan(ticketId)
  if (!plan || isRead || !isOutstanding(plan)) return undefined
  const read = (): void => {
    ignoreHeldKey()
    flushSync(() => showPlan(ticketId))
    // The button is gone. No button of the plan gets the keyboard by itself.
    document.querySelector<HTMLElement>('.plan-card')?.focus()
  }
  return {
    id: 'plan',
    // On its way to Claude, nobody has to do anything about it.
    kind: plan.state === 'approving' || plan.state === 'sent' ? 'plan-going' : 'plan',
    tour: 'plan',
    words: lineOf(plan),
    ways: (
      <button type="button" className="btn btn-small btn-primary" onKeyDown={noRepeat} onClick={read}>
        Read it
      </button>
    )
  }
}
