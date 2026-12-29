// "Create a Jira ticket" for a ticket that is there (docs/architecture/new-tickets.md): what stands in its form, the press, and what comes of it. Kept
// here and not in the dialog, as that of the page goes with the row once the two are joined, and Jira takes some seconds.
import { create } from 'zustand'
import type { IssueForResult, StartOptions } from '@shared/ipc'
import { firstDescription } from '@shared/issueFor'
import { partsOf } from '@shared/joined'
import type { NewIssueRequest } from '@shared/newTicket'
import type { Ticket } from '@shared/ticket'
import type { Leads } from '@shared/whoLeads'
import { errorMessage, getApi } from '../api'
import { cameByItself } from '../popout/front'
import { shownFor, ticketWith, useUi } from '../store'
import { noteJoin } from './joinTickets'
import { createTicketForm, doubtId, emptyForm, issueRequest, keepChoice, newTicketProblem, tellNews, type TicketForm } from './newTicketStore'

/** The dialog that stands in the app itself, and not on the page of a ticket. */
export interface JiraFlow {
  ticketId: string
  /**
   * `start`: "Start" comes after it. `page`: it was opened from the page, or from the menu of the row. `join`: "Join with …" with `other` chosen, as
   * "Use KEY" of the Start dialog would not join without a question (ThreadKeys.tsx).
   */
  is: 'start' | 'page' | 'join'
  other?: { id: string; key: string; url?: string | undefined }
  /** What was chosen in the Start dialog. */
  options?: StartOptions
  /** They are joined, and this is the Start dialog of the one that leads. */
  made?: { lead: string; words: string; url: string | undefined }
}
const flowStore = create<{ flow: JiraFlow | null }>(() => ({ flow: null }))
export const useJiraFlow = flowStore
export const openJiraFlow = (flow: JiraFlow): void => flowStore.setState({ flow })
export const closeJiraFlow = (): void => flowStore.setState({ flow: null })

/** By ticket. What was typed stays until the issue is there, or the app is closed. */
const forms = new Map<string, TicketForm>()
/** For tests: as after a start of the app. */
export function resetJiraFirst(): void {
  forms.clear()
  closeJiraFlow()
}

export function formFor(ticket: Ticket): TicketForm {
  const known = forms.get(ticket.id)
  if (known) return known
  // The title stays empty: others read it, and nobody but the user knows what may stand there.
  const form = createTicketForm(() => ({ ...emptyForm(), where: 'jira', description: firstDescription(ticket) }))
  forms.set(ticket.id, form)
  return form
}
/** The tick is set. Only now anything is read: each read through Claude Code is a run. */
export async function readFor({ set, get, pickProject }: TicketForm): Promise<void> {
  if (get().ways.jira?.ok) return
  const jira = await getApi().newTicket.issueWay().catch((err: unknown) => ({ ok: false as const, reason: errorMessage(err) }))
  set((s) => ({ ways: { ...s.ways, jira } }))
  // The first is the one that most of the user's tickets have.
  if (jira.ok && !get().project && jira.projects[0]) pickProject(jira.projects[0])
}

const JOINED = (key: string, withKey: string): string => `${key} is in Jira, and joined with ${withKey}.`
export const NOT_JOINED = (key: string, withKey: string): string => `${key} is in Jira, and not joined with ${withKey}.`

/** `on`: the one that goes on leading, as the dialog has said. The issue does without it. */
async function run(ticket: Ticket, on: Leads | undefined, ask: () => Promise<IssueForResult>, r?: NewIssueRequest): Promise<void> {
  const form = formFor(ticket)
  form.set({ going: { where: 'jira', at: Date.now() }, said: null })
  const end = await ask().catch((err: unknown): IssueForResult => ({ ok: false, reason: errorMessage(err) }))
  const ui = useUi.getState()
  // Main tells of each ticket before it answers, and what it told last is newer than what the answer has.
  if (end.ticket && !ticketWith(ui, end.ticket.id)) ui.upsertTicket(end.ticket)
  const isOpen = flowStore.getState().flow?.ticketId === ticket.id
  const over = (said: string): void => {
    form.set({ going: null, said })
    if (!isOpen) tellNews(end.ok || !end.ticket ? said : `${end.ticket.key}: ${said}`, true)
  }
  if (!end.ok) {
    const { looksUntil } = end
    if (r && looksUntil !== undefined) form.set((s) => ({ looksUntil: { ...s.looksUntil, [doubtId(r.project, r.title)]: looksUntil } }))
    if (end.ticket || isOpen) return over(end.reason)
    form.set({ going: null, said: end.reason })
    return tellNews(`${end.reason} What you filled in is still in the dialog of ${ticket.key}.`, true)
  }
  if (r) keepChoice(r)
  const lead = on?.lead ?? end.ticket
  const reason = end.joined && noteJoin(end.joined, lead, on ? [end.ticket] : partsOf(ticket))
  if (reason !== undefined) return over(isOpen ? reason : `${NOT_JOINED(end.ticket.key, ticket.key)} ${reason}`)
  // All that it was for is done.
  forms.delete(ticket.id)
  const words = JOINED(end.ticket.key, ticket.key)
  const { flow } = flowStore.getState()
  if (flow?.ticketId !== ticket.id) return tellNews(words, false)
  if (flow.is === 'start') return openJiraFlow({ ...flow, made: { lead: lead.id, words, url: end.ticket.url } })
  closeJiraFlow()
  const now = useUi.getState()
  const shown = shownFor(now, lead.id)
  if (shown !== null) now.select(shown)
}

/** Only for the click on "Create in Jira", or its key there (tests/newTicketCallers.test.ts). */
export async function createFor(ticket: Ticket, on: Leads | undefined): Promise<void> {
  const s = formFor(ticket).get()
  const it = issueRequest(s)
  if (s.going || !it || newTicketProblem(s) !== undefined || cameByItself()) return
  await run(ticket, on, () => getApi().newTicket.createIssueFor(it.r, itsIds(ticket, on)), it.r)
}
/** "Look again", and "Join" for one that is there and was not joined. Creates nothing. */
export async function lookFor(ticket: Ticket, on: Leads | undefined): Promise<void> {
  if (formFor(ticket).get().going || cameByItself()) return
  await run(ticket, on, () => getApi().newTicket.lookForIssueFor(itsIds(ticket, on)))
}
const itsIds = (ticket: Ticket, on: Leads | undefined): { ticketId: string; leads?: string } => ({ ticketId: ticket.id, ...(on && { leads: on.lead.id }) })
