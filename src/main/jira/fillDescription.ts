// With a Jira token the description of an issue is read before Claude hears of its ticket, so that Claude need not use the connector.
import type { TicketStore } from '../store/ticketStore'
import { issueOf } from './jiraMoves'
import type { JiraService } from './jiraService'

/** Best effort, and never longer than `timeoutMs`: without it the ticket stays as it is. */
export async function fillJiraDescription(d: { store: Pick<TicketStore, 'get' | 'update'>; jira: Pick<JiraService, 'describe'> | undefined; timeoutMs?: number | undefined }, ticketId: string): Promise<void> {
  const t = await d.store.get(ticketId)
  const issue = t && issueOf(t)
  if (!issue || !d.jira) return
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), d.timeoutMs ?? 5000)
  })
  const text = await Promise.race([d.jira.describe(issue).catch(() => null), timeout]).finally(() => clearTimeout(timer))
  if (text) await d.store.update(ticketId, (cur) => ({ ...cur, description: text }))
}
