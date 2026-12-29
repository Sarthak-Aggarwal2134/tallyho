import * as z from 'zod'
import type { Ticket } from './ticket'

/** `https://<name>.atlassian.net`, nothing else (no path, port or credentials). Trailing slashes are dropped. */
export const jiraSiteSchema = z
  .string()
  .trim()
  .transform((s) => s.replace(/\/+$/, ''))
  .pipe(z.string().regex(/^https:\/\/[a-z0-9][a-z0-9-]*\.atlassian\.net$/i, 'Use your Jira address, like https://yourteam.atlassian.net'))

export const jiraCredentialsSchema = z.object({
  site: jiraSiteSchema,
  email: z.string().trim().max(254).pipe(z.email('Enter the email address you sign in to Jira with')),
  token: z.string().trim().min(1, 'Paste your API token').max(1000)
})

export interface JiraCredentials {
  site: string
  email: string
  token: string
}

/** What the window may know about the connection. Never carries the token. */
export interface JiraStatus {
  configured: boolean
  site?: string
  email?: string
  lastSyncAt?: number
  /** How many issues of that sync could not be read; absent when all could. */
  unreadable?: number
  error?: string
}

/** Whether `sourceStatus` can be shown as what Jira says: not after a change from the app whose end nobody saw. */
export const isStatusKnown = ({ jiraChange }: Pick<Ticket, 'jiraChange'>): boolean => !jiraChange?.isOpen && !jiraChange?.isLost

/** What a ticket's status says that the last list did not have (NOT_IN_JIRA_LIST in watcher/inbox.ts), and what a row has room for. */
const NOT_IN_LIST = 'Not in your open Jira list'
export const jiraStatusShort = (sourceStatus: string): string => (sourceStatus === NOT_IN_LIST ? 'Not listed' : sourceStatus)

/** While an issue cannot be read, the list is not whole, so a ticket that is missing from it proves nothing (applyJiraSync). */
export function unreadableNote({ unreadable = 0 }: JiraStatus): string | undefined {
  if (unreadable === 0) return undefined
  return `${unreadable} ${unreadable === 1 ? 'issue' : 'issues'} could not be read, so missing tickets are not marked.`
}
