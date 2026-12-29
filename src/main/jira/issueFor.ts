// An issue in Jira for a ticket that is there, on the user's one press: made by the service that makes every new one (newIssues.ts), then joined with
// the ticket by the desk that joins (docs/architecture/joined.md). What fails in between is said, and nothing is made or joined a second time: an issue
// that is there, and is not joined, is a match that the user is asked about (shared/matches.ts, `madeFor`).
import type { IssueForResult } from '@shared/ipc'
import { askedFor } from '@shared/issueFor'
import { partsOf } from '@shared/joined'
import type { IssueFor, NewIssueRequest } from '@shared/newTicket'
import type { JoinDesk } from '../joined/joinDesk'
import { rowIn } from '../joined/rowBook'
import type { TicketStore } from '../store/ticketStore'
import type { NewIssueService } from './newIssues'

export interface IssueForDesk {
  /** Only the window's click calls this (tests/newTicketCallers.test.ts). */
  create(r: NewIssueRequest, it: IssueFor): Promise<IssueForResult>
  /** Looks for the issue that a press before has asked for, and joins it when it is there. Creates nothing. */
  look(it: IssueFor): Promise<IssueForResult>
}

const refused = (reason: string): IssueForResult => ({ ok: false, reason })
const GONE = 'That ticket is not there any more, so nothing went to Jira.'
const NOT_JOINED = 'A file could not be written, so the two are not joined.'

export function createIssueFor(d: { store: Pick<TicketStore, 'listAll'>; issues: Pick<NewIssueService, 'createIssue' | 'look'>; join: JoinDesk['join'] }): IssueForDesk {
  /** The issue is there, whatever comes of this. Main works out again who leads: with another one by now than was said, nothing is joined. */
  async function joined(made: IssueForResult, { ticketId, leads }: IssueFor): Promise<IssueForResult> {
    if (!made.ok) return made
    const { id } = made.ticket
    const join = await d.join(ticketId, id, leads ?? id).catch((err: unknown) => {
      console.error(`${id} was not joined to ${ticketId}`, err)
      return { refused: NOT_JOINED }
    })
    return { ...made, joined: join }
  }

  return {
    async create(r, it) {
      const tickets = await d.store.listAll()
      const row = rowIn(tickets, it.ticketId)
      if (!row) return refused(GONE)
      const issue = partsOf(row).find((t) => t.source === 'jira')
      if (issue) return refused(`${row === issue ? issue.key : `${issue.key} is joined with it`} by now, so nothing went to Jira.`)
      const { waits, made } = askedFor(row, tickets)
      if (waits) return { ok: false, reason: `Jira may have made one for it already: ${waits.key} waits for that. So nothing went to Jira.`, ticket: waits }
      if (made) return refused(`${made.key} was made for it already, so nothing went to Jira.`)
      return joined(await d.issues.createIssue(r, it.ticketId), it)
    },

    async look(it) {
      const tickets = await d.store.listAll()
      const row = rowIn(tickets, it.ticketId)
      if (!row) return refused(GONE)
      const { waits, made } = askedFor(row, tickets)
      if (waits) return joined(await d.issues.look(waits.id), it)
      // Found meanwhile, by a list or by the app's own look at its start, or not joined by the press that made it.
      return made ? joined({ ok: true, ticket: made }, it) : refused('No ticket waits for an issue any more.')
    }
  }
}
