import { deriveAgentTree } from '@shared/agents'
import type { TdEvent } from '@shared/events'
import type { TicketStatus } from '@shared/status'
import { stateWords } from '../dashboard/TicketHeader'

/**
 * A session's state in the words of the chip in the ticket's header ("Working · 1 helper", "Done"): one state has one name everywhere.
 * `isDone`: the ticket is, and no session of it runs (selectDone).
 */
export const statusWords = (status: TicketStatus, events: readonly TdEvent[], isDone: boolean): string =>
  stateWords({ done: isDone }, status, deriveAgentTree(events).filter((n) => n.parentId !== null && n.status === 'running').length)
