// "Create a Jira ticket" for a ticket that is there: what was asked of Jira for it before, who leads once the two are joined, and what goes into the
// description. The window says it before the press, and main works out again what it goes by (main/jira/issueFor.ts).
import { partsOf, whereRowsStand } from './joined'
import { appOf } from './slackLink'
import { slackAbout, slackMessage } from './slackThread'
import { WATCHER_TICKET_ID, type Ticket } from './ticket'
import { leadWords, whoLeads, type Leads } from './whoLeads'

/** From Slack or Teams, or made here, with none from Jira in its row, and none of which Jira may have made one already. */
export const canHaveIssue = (row: Ticket): boolean => row.id !== WATCHER_TICKET_ID && !partsOf(row).some((t) => t.source === 'jira' || t.jiraNew?.isOpen)

/** `waits`: nobody knows whether Jira made it. `made`: it is there, and in another row. One that is done was over for the user. */
export function askedFor(row: Ticket, tickets: readonly Ticket[]): { waits?: Ticket; made?: Ticket } {
  const ids = new Set(partsOf(row).map((t) => t.id))
  const { rowOf } = whereRowsStand(tickets)
  const its = tickets.filter((t) => !t.done && t.mergedInto === undefined && !ids.has(t.id))
  const waits = its.find((t) => t.jiraNew?.isOpen && ids.has(t.jiraNew.for ?? ''))
  const made = its.findLast((t) => t.source === 'jira' && ids.has(t.madeFor ?? '') && rowOf.get(t.id) !== rowOf.get(row.id))
  return { ...(waits && { waits }), ...(made && { made }) }
}

/** The one of the row that goes on leading, as it has a session or a folder already. Undefined when the new issue will lead. */
export function leadsOn(row: Ticket, isRunning: (ticketId: string) => boolean): Leads | undefined {
  const who = whoLeads(partsOf(row), isRunning)
  return 'lead' in who && ['picked', 'session', 'folder', 'oldest-folder'].includes(who.why) ? who : undefined
}
/** What the press will do with the two, before it. */
export function becomesWords(on: Leads | undefined): string {
  if (!on) return 'The two become one row, and Claude works under the key.'
  const its = on.lead.branch === undefined ? '' : ' Its branch keeps its name.'
  return `The two become one row. ${leadWords(on)}${its}${on.lead.sessionId === undefined ? '' : ' Claude hears of the key only by a text in its prompt that you send, or by “Tell Claude”.'}`
}

const isWeb = (url: string): boolean => URL.canParse(url) && ['https:', 'http:'].includes(new URL(url).protocol)
/** What stands in the description before anybody has written in it: where it came from, and nothing that somebody else wrote. */
export function firstDescription(t: Ticket): string {
  if (t.source !== 'slack' || !t.slack) return ''
  const url = t.slack.permalink || (t.url ?? '')
  return isWeb(url) ? `From ${appOf(t.slack) === 'teams' ? 'Teams' : 'Slack'}: ${url}` : ''
}
/** The message that the ticket is about, each line of it marked as quoted, so that none reads like the user's own. Undefined where there is none. */
export function quotedMessage(t: Ticket): string | undefined {
  const text = t.source === 'slack' ? slackMessage(t) : ''
  if (text === '') return undefined
  const author = slackAbout(t)?.author
  return `${author === undefined ? 'The message' : `${author} wrote`}:\n${text.split('\n').map((line) => `> ${line}`.trimEnd()).join('\n')}`
}
