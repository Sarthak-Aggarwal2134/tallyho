// The one request for a plan, from the tab Plan. The user sends it.
import { useEffect, useState } from 'react'
import { holdsPlanRequest, PLAN_NOTICE, spoilsPlanRequest } from '@shared/planRequest'
import { getApi } from '../api'
import { selectRunning, useUi } from '../store'
import { createAsker } from './claudeAsk'

export const planAsker = createAsker({ send: (id) => getApi().plans.ask(id), holds: holdsPlanRequest, spoils: spoilsPlanRequest, notice: PLAN_NOTICE })

/** Why the app would hear of no plan of this ticket, as its Claude Code is too old. Null when it would, and while nobody knows. */
export function useWhyNoPlan(ticketId: string): string | null {
  // Another process can be of another version.
  const isRunning = useUi((s) => selectRunning(s, ticketId))
  const [why, setWhy] = useState<string | null>(null)
  useEffect(() => {
    let isOver = false
    Promise.resolve()
      .then(() => getApi().plans.whyNotAsk(ticketId))
      .then((answer) => !isOver && setWhy(answer), () => undefined)
    return () => {
      isOver = true
    }
  }, [ticketId, isRunning])
  return why
}
