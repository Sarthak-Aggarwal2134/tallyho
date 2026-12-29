import { useCallback, useEffect } from 'react'
import type { SideChat } from '@shared/sideChat'
import { errorMessage, getApi } from '../../api'
import { selectRunning, useUi } from '../../store'
import { readSide, useSide, watchSide } from './sideStore'

/** Asks Claude Code itself: main keeps its answer for a minute, and after an update that is the old one. */
async function lookAtClaude(): Promise<void> {
  const { setClaudeProblem } = useUi.getState()
  await getApi()
    .system.claudeInfo(true)
    .then(
      (info) => setClaudeProblem(info.problem ?? null),
      (err: unknown) => setClaudeProblem(errorMessage(err))
    )
}

/**
 * The chat of a ticket, kept up to date while its page is open. It is read again whenever the main session begins, ends, or has a turn
 * more, as each can change whether something can be asked and how far the chat is behind.
 */
export function useSideChat(ticketId: string): { chat: SideChat | undefined; unread: string | undefined; again(): Promise<void> } {
  const chat = useSide((s) => s.chats[ticketId])
  const unread = useSide((s) => s.unread[ticketId])
  const session = useUi((s) => `${s.tickets[ticketId]?.sessionId ?? ''} ${selectRunning(s, ticketId)} ${s.claudeProblem ?? ''}`)
  const turns = useUi((s) => (s.events[ticketId] ?? []).filter((e) => e.kind === 'turn-stop' || (e.kind === 'prompt' && !e.fromHelper)).length)
  useEffect(() => watchSide(ticketId), [ticketId, session, turns])
  // Whatever stood in the way may be put right in another window, as an update of Claude Code is.
  const isStuck = chat?.cannot !== undefined || unread !== undefined
  const again = useCallback(async (): Promise<void> => {
    const cannot = useSide.getState().chats[ticketId]?.cannot
    if (cannot === 'no-claude' || cannot === 'old-claude') await lookAtClaude()
    await readSide(ticketId)
  }, [ticketId])
  useEffect(() => {
    if (!isStuck) return
    const look = (): void => void again()
    window.addEventListener('focus', look)
    return () => window.removeEventListener('focus', look)
  }, [isStuck, again])
  return { chat, unread, again }
}
