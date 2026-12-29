// Which file of the Changes tab is open, for as long as the window lives: the user looks at another tab or ticket, and comes back.
import { create } from 'zustand'

interface OpenPaths {
  /** By ticket and by whose lines they are. */
  paths: Record<string, string>
  /** `line`: of the file as it is now, where the lines begin once they are there. */
  open(ticketId: string, on: string, path: string, line?: number): void
  goal: { key: string; path: string; line: number } | null
  reached(): void
}
const keyOf = (ticketId: string, on: string): string => `${ticketId}\n${on}`
export const openPaths = create<OpenPaths>()((set) => ({
  paths: {},
  goal: null,
  open: (ticketId, on, path, line) => set((s) => ({ paths: { ...s.paths, [keyOf(ticketId, on)]: path }, goal: line === undefined ? null : { key: keyOf(ticketId, on), path, line } })),
  reached: () => set({ goal: null })
}))
export const useOpenPath = (ticketId: string, on: string): string | undefined => openPaths((s) => s.paths[keyOf(ticketId, on)])
export const useGoal = (ticketId: string, on: string, path: string): number | undefined => openPaths((s) => (s.goal?.key === keyOf(ticketId, on) && s.goal.path === path ? s.goal.line : undefined))
