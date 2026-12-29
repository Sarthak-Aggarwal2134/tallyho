// Claude's plans of each ticket, as main tells of them, and which of them the tab Plan shows. The tab never opens by itself.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { TdApi } from '@shared/ipc'
import { unsentOf, type TicketPlan } from '@shared/plans'
import { getApi } from '../api'
import { askForTab } from './askTab'

interface Plans {
  /** The latest of each ticket. */
  plans: Record<string, TicketPlan>
  /** Those before it, oldest first, as far as they are known: main has them all. */
  earlier: Record<string, TicketPlan[]>
  /** The id of the earlier one that is on screen. Absent: the latest. */
  chosen: Record<string, string>
  /** The ticket whose plan is on screen. */
  open: string | null
}
const NOTHING: Plans = { plans: {}, earlier: {}, chosen: {}, open: null }
const NONE: TicketPlan[] = []
const usePlans = create<Plans>(() => NOTHING)

export const usePlan = (ticketId: string | undefined): TicketPlan | undefined => usePlans((s) => (ticketId === undefined ? undefined : s.plans[ticketId]))
export const useEarlier = (ticketId: string): TicketPlan[] => usePlans((s) => s.earlier[ticketId]) ?? NONE
/** The earlier plan that the user reads now. Undefined: the tab shows the latest. */
export const useChosen = (ticketId: string | undefined): TicketPlan | undefined => usePlans((s) => (ticketId === undefined ? undefined : s.earlier[ticketId]?.find((p) => p.id === s.chosen[ticketId])))

const without = <T,>(all: Record<string, T>, id: string): Record<string, T> => Object.fromEntries(Object.entries(all).filter(([key]) => key !== id))
/** By its id, or the latest. */
export const choosePlan = (ticketId: string, planId?: string): void =>
  usePlans.setState((s) => ({ chosen: planId === undefined ? without(s.chosen, ticketId) : { ...s.chosen, [ticketId]: planId } }))
/** The user pressed for the plan of this ticket: its page opens at the latest one. */
export function showPlan(ticketId: string): void {
  choosePlan(ticketId)
  askForTab(ticketId, 'plan')
}

/** The tab is on screen for as long as the caller is. The next time it begins with the latest plan, and it reads which ones were before. */
export function useOpenPlan(ticketId: string): void {
  useEffect(() => {
    usePlans.setState({ open: ticketId })
    return () => {
      usePlans.setState({ open: null })
      choosePlan(ticketId)
    }
  }, [ticketId])
  // What becomes of a comment on an earlier one is told only with the latest.
  const latest = usePlans((s) => {
    const plan = s.plans[ticketId]
    return plan && [plan.id, plan.state, ...unsentOf(plan.comments).map((c) => c.id)].join(' ')
  })
  useEffect(() => {
    if (latest === undefined) return
    let isOver = false
    getApi()
      .plans.earlier(ticketId)
      .then((kept) => !isOver && usePlans.setState((s) => {
        // The one that he reads stays, also when main keeps it no longer.
        const read = s.earlier[ticketId]?.find((p) => p.id === s.chosen[ticketId] && !kept.some((k) => k.id === p.id))
        return { earlier: { ...s.earlier, [ticketId]: read ? [read, ...kept] : kept } }
      }))
      // Then those that this window has seen are what there is to read.
      .catch(() => undefined)
    return () => {
      isOver = true
    }
  }, [ticketId, latest])
}

/** A changed version takes the place of the one that is being read. The first of another plan does not: nobody has asked for that one. */
const put = (plan: TicketPlan): void =>
  usePlans.setState((s) => {
    const { ticketId } = plan
    const was = s.plans[ticketId]
    const plans = { ...s.plans, [ticketId]: plan }
    if (!was || was.id === plan.id) return { plans }
    const known = s.earlier[ticketId] ?? NONE
    const isRead = plan.version === 1 && s.open === ticketId && s.chosen[ticketId] === undefined
    return {
      plans,
      ...(!known.some((p) => p.id === was.id) && { earlier: { ...s.earlier, [ticketId]: [...known, was] } }),
      ...(isRead && { chosen: { ...s.chosen, [ticketId]: was.id } })
    }
  })
/** For tests: as after a start of the app. */
export const resetPlans = (): void => usePlans.setState(NOTHING, true)

export function listenForPlans(api: Pick<TdApi, 'plans'>): () => void {
  /** What was told while the list was on its way is newer than the list. */
  const told = new Set<string>()
  const off = api.plans.onChanged((plan) => {
    told.add(plan.ticketId)
    put(plan)
  })
  api.plans
    .list()
    .then((list) => list.filter((plan) => !told.has(plan.ticketId)).forEach(put))
    .catch(() => undefined)
  return off
}
