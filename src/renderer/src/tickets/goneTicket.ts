// A ticket whose file was deleted while the app runs: main does not know it any more, and the window hears of it with the next press.
import type { Ticket } from '@shared/ticket'
import { errorMessage } from '../api'
import { say } from '../notices/noticeStore'
import { useUi } from '../store'

/**
 * Why a press on this ticket did not work. When its file is gone it leaves the list, as with the next start of the app: those that are joined to it
 * have their own rows again, and can be marked done there. One that only cannot be read now fails in other words, and stays.
 */
export function whyFailed(err: unknown, { id, key }: Pick<Ticket, 'id' | 'key'>): string {
  const message = errorMessage(err)
  if (message !== `Unknown ticket: ${id}`) return message
  const words = `${key} is not there any more: its file is gone.`
  useUi.getState().dropTickets([id])
  // Its page and row go with it, and what they would say.
  say([words])
  return words
}
