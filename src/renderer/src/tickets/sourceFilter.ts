// The pills above the list and those of the search: where a ticket is from. Teams is one of them, though a ticket of it has the source of one
// from Slack. There are only those that this user has.
import { useMemo } from 'react'
import { appNames, ownAppName } from '@shared/appName'
import { partsOf } from '@shared/joined'
import { WATCHER_TICKET_ID, type Ticket, type TicketSource } from '@shared/ticket'
import { useUi } from '../store'

export type SourceFilter = 'all' | TicketSource | 'teams'

/** A ticket with an attached thread of Slack or Teams is found under that app as well as under its own source. So is a row under that of each ticket in it. */
export const isFrom = (t: Ticket, source: SourceFilter): boolean => source === 'all' || partsOf(t).some((x) => isItselfFrom(x, source))
/** Without those that are joined to it. */
export function isItselfFrom(t: Ticket, source: SourceFilter): boolean {
  if (source === 'all') return true
  if (source !== 'slack' && source !== 'teams') return t.source === source
  const app = source === 'teams' ? 'Teams' : 'Slack'
  return (t.source === 'slack' && ownAppName(t) === app) || appNames(t.linked ?? []).includes(app)
}

/** Which of them the app has read at least once and may read now: what is allowed and was never reached is not connected. */
export type Connected = Record<'slack' | 'teams' | 'jira', boolean>

export type Source = Exclude<SourceFilter, 'all'>
/**
 * The pills that there are. An app has one while it is connected, or as long as an open ticket of it is there. The user's own tickets count when
 * they are done too, or their pill would come and go with the last one.
 */
export function sourcesShown(tickets: readonly Ticket[], connected: Connected): Source[] {
  const open = tickets.filter((t) => !t.done)
  return [
    ...(['slack', 'teams', 'jira'] as const).filter((s) => connected[s] || open.some((t) => isFrom(t, s))),
    ...(tickets.some((t) => isFrom(t, 'manual')) ? (['manual'] as const) : [])
  ]
}
/** With one alone there is nothing to choose, and so no pill. */
export const pillsOf = (sources: readonly Source[]): SourceFilter[] => (sources.length > 1 ? ['all', ...sources] : [])

export function useSourcesShown(): Source[] {
  const tickets = useUi((s) => s.tickets)
  const slack = useUi((s) => (s.settings?.slackScope === 'all' || s.settings?.slackScope === 'public') && s.watcher.lastCheckAt !== undefined)
  const teams = useUi((s) => s.settings?.teamsEnabled === true && s.teams.lastReadAt !== undefined)
  const jira = useUi((s) => s.jira.configured || s.watcher.lastJiraSyncAt !== undefined)
  return useMemo(() => sourcesShown(Object.values(tickets).filter((t) => t.id !== WATCHER_TICKET_ID), { slack, teams, jira }), [tickets, slack, teams, jira])
}
