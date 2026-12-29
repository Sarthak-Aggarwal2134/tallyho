// Which file of the Changes tab is open, for as long as the window lives: the user looks at another tab or ticket, and comes back.
import { create } from 'zustand'

interface OpenPaths {
  /** By ticket and by whose lines they are. */
  paths: Record<string, string>
  open(ticketId: string, on: string, path: string): void
}
const keyOf = (ticketId: string, on: string): string => `${ticketId}\n${on}`
export const openPaths = create<OpenPaths>()((set) => ({
  paths: {},
  open: (ticketId, on, path) => set((s) => ({ paths: { ...s.paths, [keyOf(ticketId, on)]: path } }))
}))
export const useOpenPath = (ticketId: string, on: string): string | undefined => openPaths((s) => s.paths[keyOf(ticketId, on)])
