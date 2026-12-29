// Changing the status of a Jira issue from the app (real-data design, section 12). Only a click in the window does it.
import type { Ticket } from './ticket'

export type JiraStatusCategory = 'todo' | 'in-progress' | 'done'

/** One status change Jira allows on an issue now. Its names are Jira's: they are shown as text, and go nowhere else. */
export interface JiraMove {
  id: string
  /** The move's own name, often another word than the status: "Send back" leads to "In Progress". */
  name: string
  /** The status it leads to. Two moves can lead to the same one. */
  to: string
  category?: JiraStatusCategory
  /** Jira wants a field filled in first, such as a resolution: only its own page can do that. */
  needsFields: boolean
  /** It has a screen, and nobody asked what has to be filled in there. If something must be, Jira refuses the move. */
  mayNeedFields?: true
}

/** How the app reaches Jira: with the user's token, or through the Jira connector of the user's Claude Code. */
export type JiraVia = 'api' | 'claude'
export type JiraRoute = { ok: true; via: JiraVia } | { ok: false; reason: string }
export type JiraMoves = { ok: true; via: JiraVia; current: string; moves: JiraMove[] } | { ok: false; reason: string }
/**
 * `ticket` has the status that Jira gave after the change. `said`: what else is known, when that status alone does not show that
 * the change was made. `opensJira`: the rest is to be seen, or done, in Jira itself.
 */
export type JiraMoveResult = { ok: true; ticket: Ticket; said?: string } | { ok: false; reason: string; opensJira?: true }

/** Whole strings, in ASCII: nothing else goes into a request, onto a command line or past the guard. */
export const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]+-[0-9]+$/
export const MOVE_ID_PATTERN = /^[0-9]+$/

/** How long a list of changes is good for, and only while the ticket still has the status it was read with. */
export const LIST_KEEPS_MS = 5 * 60_000
export const OUT_OF_DATE = 'The list is out of date. Choose again.'

export const NO_ROUTE = 'Add a Jira token in Settings, or the Jira connector in Claude Code'
export const NO_MOVES = 'Jira allows you no status change on this issue'
export const MAY_HAVE_GONE_THROUGH = 'The change may have gone through'
export const NOT_FOUND_OUT = 'The app could not find out: look in Jira.'
