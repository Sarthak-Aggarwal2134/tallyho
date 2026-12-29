// What main tells of Claude's memory of each ticket. A ticket is asked for when it is first on screen; after that main says what changes.
import { useEffect } from 'react'
import { create } from 'zustand'
import type { TdApi } from '@shared/ipc'
import type { TicketMemory } from '@shared/memory'
import { getApi } from '../api'

const memoryStore = create<Record<string, TicketMemory>>(() => ({}))
/** For tests: as after a start of the app. */
export const resetMemory = (): void => memoryStore.setState({}, true)

export const forgetMemory = (ticketId: string): void => memoryStore.setState((s) => Object.fromEntries(Object.entries(s).filter(([id]) => id !== ticketId)), true)

const put = (m: TicketMemory): void => memoryStore.setState({ [m.ticketId]: m })
export const listenForMemory = (api: Pick<TdApi, 'memory'>): (() => void) => api.memory.onChanged(put)

/** Undefined until main has answered. */
export function useMemory(ticketId: string): TicketMemory | undefined {
  const memory = memoryStore((s) => s[ticketId])
  const isKnown = memory !== undefined
  useEffect(() => {
    if (isKnown) return
    getApi()
      .memory.read(ticketId)
      // What was told meanwhile is newer.
      .then((m) => memoryStore.getState()[ticketId] === undefined && put(m))
      .catch(() => undefined)
  }, [ticketId, isKnown])
  return memory
}

/** At once here, whatever becomes of the file. */
export function markRead(ticketId: string, id: string): void {
  const m = memoryStore.getState()[ticketId]
  if (m) put({ ...m, checkpoints: m.checkpoints.map((c) => (c.id === id ? { ...c, isRead: true } : c)) })
  getApi().memory.seen(ticketId, id)
}
