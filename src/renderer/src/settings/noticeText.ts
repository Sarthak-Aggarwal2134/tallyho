import { TICKET_NOT_SHOWN } from '@shared/ipc'
import type { Ticket } from '@shared/ticket'

/**
 * A notice of main's, as the window says it. Main leaves a ticket whose file it cannot read out of the list, but the window
 * goes on showing the one it had.
 */
export function noticeText(notice: string, tickets: Record<string, Ticket>): string {
  const id = /^tickets\/([^/]+)\/ticket\.json /.exec(notice)?.[1]
  if (id === undefined || !(id in tickets) || !notice.endsWith(TICKET_NOT_SHOWN)) return notice
  return `${notice.slice(0, -TICKET_NOT_SHOWN.length)}It may be out of date.`
}
