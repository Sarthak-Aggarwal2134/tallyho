// What is typed on a ticket's page and sent nowhere yet, as one parcel that goes with the page from window to window (src/shared/pageWords.ts).
// The way of it is that of the chat: why/sideStore.ts here, src/main/side/sideMoves.ts in main.
import { hasWords, withoutSent, type PageWords } from '@shared/pageWords'
import { useUi } from '../store'
import { putOpenComments, resetReviews, reviews, takeOpenComments } from './changes/reviewStore'
import { putReplies, startWithoutReplies, takeReplies, useReplies } from './replyStore'

/** Takes them out of this window. Undefined when there are none. `isLate`: the page is in the other window already, and something has come in here. */
export function takeFromPage(ticketId: string, isLate = false): PageWords | undefined {
  const ticket = useUi.getState().tickets[ticketId]
  const words: PageWords = { replies: ticket ? takeReplies(ticket, isLate) : [], lines: takeOpenComments(ticketId), heard: useReplies.getState().heard }
  return hasWords(words) ? words : undefined
}
export function putOnPage(ticketId: string, page: PageWords): void {
  const { replies, lines } = withoutSent(page, useReplies.getState().sent)
  putReplies(replies)
  putOpenComments(ticketId, lines)
}

/** In the window with the whole ticket: all of them, as they are now. It has those of no other ticket. */
export const wordsHere = (ticketId: string): PageWords => ({ replies: Object.values(useReplies.getState().kept), lines: Object.values(reviews.getState().drafts[ticketId] ?? {}), heard: useReplies.getState().heard })
export const onWordsHere = (cb: () => void): (() => void) => {
  const offs = [useReplies.subscribe(cb), reviews.subscribe(cb)]
  return () => offs.forEach((off) => off())
}
/** Its page is in another window from now on. */
export function forgetPage(): void {
  startWithoutReplies()
  resetReviews()
}
