// The message that a search led to: its conversation opens there, and it glows once.
import { create } from 'zustand'
import { glowMs } from '../notices/noticeStore'
import { openPageOf } from '../dashboard/askTab'
import { useUi } from '../store'

export interface FoundAt {
  ticketId: string
  /** The keys of its thread (`slackThreads`) and of its entry there (`slackConversation`). */
  thread: string
  entry: string
  since: number
}

export const foundStore = create<{ found: FoundAt | null }>()(() => ({ found: null }))

/** What the search led to on this ticket, for as long as it glows. */
export const useFoundOn = (ticketId: string | undefined): FoundAt | null => foundStore((s) => (s.found && s.found.ticketId === ticketId ? s.found : null))

/** Opens the ticket, at a message when one was found: then on its page, also where columns are on screen. */
export function openFound(ticketId: string, at?: Pick<FoundAt, 'thread' | 'entry'>): void {
  // What another search led to a moment ago is over.
  foundStore.setState({ found: null })
  if (at) openPageOf(ticketId)
  else {
    useUi.getState().setView('dashboard')
    useUi.getState().select(ticketId)
    return
  }
  const found: FoundAt = { ticketId, thread: at.thread, entry: at.entry, since: Date.now() }
  foundStore.setState({ found })
  setTimeout(() => {
    if (foundStore.getState().found === found) foundStore.setState({ found: null })
  }, glowMs())
}
